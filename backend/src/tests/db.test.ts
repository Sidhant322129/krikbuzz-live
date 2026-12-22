import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { buildPoolConfig, checkDatabaseReady, type PgPool, type PgPoolClient } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { createLogger } from '../utils/logger.js';

const silentLogger = createLogger('silent');

describe('PostgreSQL pool TLS & configuration', () => {
  it('enforces rejectUnauthorized: true and loads CA certificate when SUPABASE_CA_CERT_PATH is set', () => {
    const tmpCert = path.join(os.tmpdir(), `krikbuzz-test-ca-${Date.now()}.crt`);
    fs.writeFileSync(tmpCert, '-----BEGIN CERTIFICATE-----\nFAKECA\n-----END CERTIFICATE-----\n');

    try {
      const cfg = buildPoolConfig({
        databaseUrl: 'postgresql://user:pass@aws-0-ap-south-1.pooler.supabase.com:5432/postgres',
        caCertPath: tmpCert,
        max: 4,
        connectionTimeoutMillis: 3000,
        idleTimeoutMillis: 15_000,
      });

      expect(cfg.max).toBe(4);
      expect(cfg.connectionTimeoutMillis).toBe(3000);
      expect(cfg.idleTimeoutMillis).toBe(15_000);
      expect(cfg.ssl).toEqual(
        expect.objectContaining({
          rejectUnauthorized: true,
          ca: expect.stringContaining('BEGIN CERTIFICATE'),
        }),
      );
    } finally {
      fs.unlinkSync(tmpCert);
    }
  });

  it('enforces strict TLS for non-local URLs even without custom CA path', () => {
    const cfg = buildPoolConfig({
      databaseUrl: 'postgresql://user:pass@db.example.com:5432/postgres',
    });
    expect(cfg.ssl).toEqual({ rejectUnauthorized: true });
  });

  it('rejects missing CA certificate file and invalid DATABASE_URL safely', () => {
    expect(() =>
      buildPoolConfig({
        databaseUrl: 'postgresql://user:pass@db.example.com:5432/postgres',
        caCertPath: './certs/does-not-exist-ca.crt',
      }),
    ).toThrow(/CA certificate file not found/);

    expect(() =>
      buildPoolConfig({
        databaseUrl: 'not-a-valid-url',
      }),
    ).toThrow(/not a valid PostgreSQL connection URL/);
  });
});

describe('Transaction helper & client release', () => {
  function createMockPool(queryImpl: (sql: string) => Promise<unknown>) {
    const release = vi.fn();
    const client = {
      query: vi.fn(queryImpl),
      release,
    } as unknown as PgPoolClient;

    const pool = {
      connect: vi.fn(async () => client),
      query: vi.fn(queryImpl),
    } as unknown as PgPool;

    return { pool, client, release };
  }

  it('commits on success and always releases the client', async () => {
    const { pool, client, release } = createMockPool(async () => ({ rows: [] }));

    const result = await withTransaction(pool, async (c) => {
      await c.query('SELECT 1');
      return 'ok';
    });

    expect(result).toBe('ok');
    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query).toHaveBeenNthCalledWith(2, 'SELECT 1');
    expect(client.query).toHaveBeenNthCalledWith(3, 'COMMIT');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back on error and still releases the client', async () => {
    const { pool, client, release } = createMockPool(async (sql) => {
      if (sql === 'FAIL') throw new Error('boom');
      return { rows: [] };
    });

    await expect(
      withTransaction(pool, async (c) => {
        await c.query('FAIL');
      }),
    ).rejects.toThrow('boom');

    expect(client.query).toHaveBeenCalledWith('BEGIN');
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('Database readiness endpoint (GET /api/health/ready)', () => {
  it('checkDatabaseReady returns false for null pool and failing pool', async () => {
    expect(await checkDatabaseReady(null)).toBe(false);

    const failingPool = {
      query: vi.fn(async () => {
        throw new Error('password authentication failed for secret-user');
      }),
    } as unknown as PgPool;
    expect(await checkDatabaseReady(failingPool)).toBe(false);
  });

  it('returns 503 safe response when database is unavailable and preserves /api/health', async () => {
    const app = createApp({ nodeEnv: 'production', logger: silentLogger, dbPool: null });

    const live = await request(app).get('/api/health');
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: 'ok' });

    const ready = await request(app).get('/api/health/ready');
    expect(ready.status).toBe(503);
    expect(ready.body).toEqual({ status: 'unavailable' });
  });

  it('returns 200 { status: "ready" } when database responds to SELECT 1', async () => {
    const healthyPool = {
      query: vi.fn(async () => ({ rows: [{ '?column?': 1 }] })),
    } as unknown as PgPool;

    const app = createApp({ nodeEnv: 'production', logger: silentLogger, dbPool: healthyPool });
    const res = await request(app).get('/api/health/ready');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready' });
  });
});

describe('Initial SQL migration contract', () => {
  const sqlPath = path.resolve(process.cwd(), 'src/db/migrations/001_initial_schema.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  it('declares all required tables, constraints, RLS, and least-privilege revokes', () => {
    const tables = [
      'schema_migrations',
      'users',
      'teams',
      'players',
      'matches',
      'match_cycles',
      'innings',
      'balls',
      'predictions',
      'chat_messages',
      'ball_commentary',
      'innings_summaries',
      'push_subscriptions',
    ];

    for (const table of tables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }

    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower');
    expect(sql).toContain("CHECK (role IN ('fan', 'admin'))");
    expect(sql).toContain('UNIQUE (match_id, seq)');
    expect(sql).toContain('UNIQUE (innings_id, over_number, delivery_index)');
    expect(sql).toContain("CHECK (bucket IN ('0-5', '6-10', '11+'))");
    expect(sql).toContain('CHECK (awarded_points IS NULL OR awarded_points IN (0, 3, 10))');
    expect(sql).toContain('UNIQUE (user_id, match_cycle_id, innings_number, over_number)');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('REVOKE ALL ON TABLE');
    expect(sql.toLowerCase()).not.toContain('rejectunauthorized: false');
  });
});
