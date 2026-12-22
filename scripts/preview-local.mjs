import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

const DEFAULT_DB_URL =
  'postgresql://krikbuzz_test:krikbuzz_local_test_pw_only@127.0.0.1:55432/krikbuzz_test';
const rawUrl = process.env.PREVIEW_DATABASE_URL?.trim() || DEFAULT_DB_URL;
const parsed = new URL(rawUrl);
const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1']);
const dbName = parsed.pathname.replace(/^\//, '');
const port = parsed.port || '5432';

if (!allowedHosts.has(parsed.hostname) || port !== '55432' || dbName !== 'krikbuzz_test') {
  console.error(
    `SAFETY GUARD ABORT: preview:local only allows loopback:55432/krikbuzz_test (got ${parsed.hostname}:${port}/${dbName}).`,
  );
  process.exit(1);
}

const appPort = process.env.PREVIEW_PORT?.trim() || '3001';
const aiEnabled = process.env.PREVIEW_AI_ENABLED === 'true' ? 'true' : 'false';

const safeEnv = {
  ...process.env,
  NODE_ENV: 'production',
  HOST: '127.0.0.1',
  PORT: appPort,
  DATABASE_URL: rawUrl,
  SUPABASE_CA_CERT_PATH: '',
  JWT_SECRET: process.env.PREVIEW_JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex'),
  AI_ENABLED: aiEnabled,
  SIMULATOR_ENABLED: 'true',
  SIMULATOR_INTERVAL_MS: process.env.PREVIEW_INTERVAL_MS?.trim() || '2500',
  DEMO_FAN_EMAIL: 'demofan@krikbuzz.test',
  DEMO_FAN_PASSWORD: 'TestPassword123!',
  DEMO_FAN_NAME: 'Demo Fan',
  ADMIN_SEED_EMAIL: 'admin@krikbuzz.test',
  ADMIN_SEED_PASSWORD: 'AdminTestPassword123!',
  ADMIN_SEED_NAME: 'Test Admin',
};

// Apply approved migrations (001, 002) and non-destructive seed idempotently
execFileSync(process.execPath, ['backend/dist/db/migrate.js'], {
  env: safeEnv,
  stdio: 'inherit',
});
execFileSync(process.execPath, ['backend/dist/db/seed.js'], {
  env: safeEnv,
  stdio: 'inherit',
});

console.log(
  `Starting isolated Krikbuzz Live preview at http://127.0.0.1:${appPort} (DB=krikbuzz_test@127.0.0.1:55432, AI_ENABLED=${aiEnabled})`,
);

const child = spawn(process.execPath, ['backend/dist/server.js'], {
  env: safeEnv,
  stdio: 'inherit',
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    child.kill(sig);
  });
}

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
