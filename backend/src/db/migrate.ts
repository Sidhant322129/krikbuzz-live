import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createLogger } from '../utils/logger.js';
import { closePool, createPool, type PgPool } from './pool.js';
import { withTransaction } from './transaction.js';

const MIGRATION_LOCK_KEY = 42_026_001;

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const DIST_MIGRATIONS_DIR = path.resolve(THIS_DIR, 'migrations');
const SRC_MIGRATIONS_DIR = path.resolve(THIS_DIR, '../../src/db/migrations');
const DEFAULT_MIGRATIONS_DIR = fs.existsSync(DIST_MIGRATIONS_DIR)
  ? DIST_MIGRATIONS_DIR
  : SRC_MIGRATIONS_DIR;

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Runs ordered SQL migrations inside per-file transactions under a PostgreSQL
 * advisory lock so concurrent invocations cannot race.
 * Rejects modified already-applied SQL files via SHA-256 checksum verification.
 */
export async function runMigrations(
  pool: PgPool,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<MigrationResult> {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const applied: string[] = [];
  const skipped: string[] = [];

  const lockClient = await pool.connect();
  try {
    await lockClient.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    await lockClient.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const existingRows = await lockClient.query<{ filename: string; checksum: string }>(
      'SELECT filename, checksum FROM schema_migrations',
    );
    const existing = new Map(existingRows.rows.map((r) => [r.filename, r.checksum]));

    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const checksum = sha256(sql);
      const recorded = existing.get(file);

      if (recorded) {
        if (recorded !== checksum) {
          throw new Error(
            `Migration checksum mismatch for ${file}. Already-applied migrations must not be modified.`,
          );
        }
        skipped.push(file);
        continue;
      }

      await withTransaction(pool, async (client) => {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
      });
      applied.push(file);
    }

    return { applied, skipped };
  } finally {
    try {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    } catch {
      // Ignore unlock error if session already dropped.
    }
    lockClient.release();
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const pool = createPool(env, logger);

  if (!pool) {
    logger.error('DATABASE_URL is required to run migrations');
    process.exit(1);
  }

  runMigrations(pool)
    .then((result) => {
      logger.info('Database migrations completed', {
        appliedCount: result.applied.length,
        skippedCount: result.skipped.length,
        applied: result.applied,
      });
    })
    .catch((err: unknown) => {
      logger.error('Database migration failed', {
        message: err instanceof Error ? err.message : 'Unknown error',
      });
      process.exitCode = 1;
    })
    .finally(async () => {
      await closePool(pool, logger);
    });
}
