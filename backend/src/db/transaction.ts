import type { PgPool, PgPoolClient } from './pool.js';

/**
 * Runs a callback inside a PostgreSQL transaction.
 * Guarantees ROLLBACK on error, safe handling of mid-transaction socket resets
 * (e.g. Supabase pooler ECONNRESET), and proper client release/eviction.
 */
export async function withTransaction<T>(
  pool: PgPool,
  fn: (client: PgPoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let socketError: Error | null = null;
  const onClientError = (err: Error) => {
    socketError = err;
  };
  const hasEvents = typeof client.on === 'function' && typeof client.removeListener === 'function';
  if (hasEvents) {
    client.on('error', onClientError);
  }

  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      if (!socketError) {
        await client.query('ROLLBACK');
      }
    } catch {
      // Preserve the original error if rollback itself fails (e.g., dropped socket).
    }
    throw error;
  } finally {
    if (hasEvents) {
      client.removeListener('error', onClientError);
    }
    // Pass error to destroy the client if its socket broke so it is never reused.
    client.release(socketError ?? undefined);
  }
}
