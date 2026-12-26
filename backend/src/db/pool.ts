import fs from 'node:fs';
import pg from 'pg';
import { resolveBackendPath, type AppEnv } from '../config/env.js';
import type { Logger } from '../utils/logger.js';

const { Pool } = pg;

export type PgPool = pg.Pool;
export type PgPoolClient = pg.PoolClient;

export interface BuildPoolConfigOptions {
  databaseUrl: string;
  caCertPath?: string;
  max?: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
}

function isLocalhostUrl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1'
    );
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL');
  }
}

/**
 * Builds a pg.PoolConfig enforcing strict TLS verification (rejectUnauthorized: true)
 * for all non-local connections and whenever SUPABASE_CA_CERT_PATH is provided.
 * Never disables TLS certificate validation.
 */
export function buildPoolConfig(options: BuildPoolConfigOptions): pg.PoolConfig {
  const isLocal = isLocalhostUrl(options.databaseUrl);
  let ssl: pg.PoolConfig['ssl'];

  if (options.caCertPath) {
    const resolvedPath = resolveBackendPath(options.caCertPath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Supabase CA certificate file not found at configured path`);
    }
    const ca = fs.readFileSync(resolvedPath, 'utf8');
    ssl = {
      ca,
      rejectUnauthorized: true,
    };
  } else if (!isLocal) {
    // Require strict TLS even if using system root CAs; never set rejectUnauthorized: false.
    ssl = {
      rejectUnauthorized: true,
    };
  }

  return {
    connectionString: options.databaseUrl,
    max: options.max ?? 5,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5000,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ...(ssl ? { ssl } : {}),
  };
}

export function createPool(env: AppEnv, logger: Logger): PgPool | null {
  if (!env.DATABASE_URL) {
    return null;
  }

  const config = buildPoolConfig({
    databaseUrl: env.DATABASE_URL,
    caCertPath: env.SUPABASE_CA_CERT_PATH,
    max: env.PG_POOL_MAX,
    connectionTimeoutMillis: env.PG_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: env.PG_IDLE_TIMEOUT_MS,
  });

  const pool = new Pool(config);

  pool.on('error', (err) => {
    logger.error('Unexpected PostgreSQL pool error', {
      code: (err as { code?: string }).code,
      message: err.message,
    });
  });

  return pool;
}

/**
 * Safe readiness check executed by GET /api/health/ready.
 * Returns boolean only — never leaks connection strings or internal DB errors.
 */
export async function checkDatabaseReady(pool: PgPool | null): Promise<boolean> {
  if (!pool) return false;
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closePool(pool: PgPool | null, logger: Logger): Promise<void> {
  if (!pool) return;
  try {
    await pool.end();
    logger.info('PostgreSQL pool closed cleanly');
  } catch (err) {
    logger.error('Error closing PostgreSQL pool', {
      message: err instanceof Error ? err.message : 'Unknown error',
    });
  }
}
