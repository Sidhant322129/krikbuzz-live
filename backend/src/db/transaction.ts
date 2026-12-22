import type { PgPool, PgPoolClient } from './pool.js';

/**
 * Runs a callback inside a PostgreSQL transaction.
 * Guarantees ROLLBACK on error and client release in every execution path.
 */
export async function withTransaction<T>(
  pool: PgPool,
  fn: (client: PgPoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve the original error if rollback itself fails (e.g., dropped socket).
    }
    throw error;
  } finally {
    client.release();
  }
}
