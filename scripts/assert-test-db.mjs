import assert from 'node:assert/strict';

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const ALLOWED_TEST_DB_NAME = 'krikbuzz_test';
const ALLOWED_TEST_DB_PORT = '55432';

/**
 * Fail-closed guard for every local destructive or fixture-writing database script.
 * Requires explicit loopback host, port 55432, and database name "krikbuzz_test".
 */
export function assertSafeLocalTestDbUrl(rawUrl, label = 'TEST_DATABASE_URL') {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error(
      `SAFETY GUARD ABORT: ${label} is required (refusing implicit fallback to cloud or backend/.env).`,
    );
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`SAFETY GUARD ABORT: ${label} is not a valid PostgreSQL URL.`);
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`SAFETY GUARD ABORT: ${label} must use postgres:// or postgresql://.`);
  }
  const dbName = parsed.pathname.replace(/^\//, '');
  const port = parsed.port || '5432';
  if (
    !ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname) ||
    port !== ALLOWED_TEST_DB_PORT ||
    dbName !== ALLOWED_TEST_DB_NAME
  ) {
    throw new Error(
      `SAFETY GUARD ABORT: Refusing to touch host="${parsed.hostname}" port="${port}" db="${dbName}". Must be loopback:${ALLOWED_TEST_DB_PORT}/${ALLOWED_TEST_DB_NAME}.`,
    );
  }
  return rawUrl.trim();
}

/**
 * Verifies the actual connected PostgreSQL database name matches krikbuzz_test
 * BEFORE any fixture mutation or deletion runs.
 */
export async function assertConnectedDatabaseIsTest(pool) {
  const res = await pool.query('SELECT current_database() AS db_name');
  const dbName = res.rows[0]?.db_name;
  assert.equal(
    dbName,
    ALLOWED_TEST_DB_NAME,
    `SAFETY GUARD ABORT: Connected database is "${dbName}", expected "${ALLOWED_TEST_DB_NAME}".`,
  );
}

/**
 * Self-test confirming non-loopback, wrong-port, wrong-db, and missing URLs fail closed.
 */
export function runGuardSelfTest() {
  assertSafeLocalTestDbUrl('postgresql://u:p@127.0.0.1:55432/krikbuzz_test');
  assertSafeLocalTestDbUrl('postgresql://u:p@localhost:55432/krikbuzz_test');
  assert.throws(() => assertSafeLocalTestDbUrl(''), /required/i);
  assert.throws(
    () =>
      assertSafeLocalTestDbUrl(
        'postgresql://u:p@aws-0-ap-south-1.pooler.supabase.com:5432/postgres',
      ),
    /SAFETY GUARD ABORT/,
  );
  assert.throws(
    () => assertSafeLocalTestDbUrl('postgresql://u:p@127.0.0.1:5432/krikbuzz_test'),
    /SAFETY GUARD ABORT/,
  );
  assert.throws(
    () => assertSafeLocalTestDbUrl('postgresql://u:p@127.0.0.1:55432/postgres'),
    /SAFETY GUARD ABORT/,
  );
  console.log('assert-test-db self-test passed (all unsafe targets rejected).');
}

if (process.argv.includes('--self-test')) {
  runGuardSelfTest();
}
