import { defineConfig } from '@playwright/test';

const port = process.env.PLAYWRIGHT_LIVE_PORT?.trim() || '3125';
const baseURL = `http://127.0.0.1:${port}`;
const dbUrl =
  process.env.DATABASE_URL?.trim() ||
  'postgresql://krikbuzz_test:krikbuzz_local_test_pw_only@127.0.0.1:55432/krikbuzz_test';

export default defineConfig({
  testDir: './tests/e2e-live',
  timeout: 45_000,
  retries: 0,
  use: {
    baseURL,
    browserName: 'chromium',
    headless: true,
  },
  webServer: {
    command: 'node backend/dist/server.js',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 15_000,
    env: {
      NODE_ENV: 'production',
      PORT: port,
      HOST: '127.0.0.1',
      DATABASE_URL: dbUrl,
      SUPABASE_CA_CERT_PATH: '',
      REDIS_URL: '',
      JWT_SECRET: process.env.JWT_SECRET ?? 'playwright-live-isolated-jwt-secret-32-chars',
      AI_ENABLED: 'false',
      SIMULATOR_ENABLED: 'true',
      SIMULATOR_INTERVAL_MS: '600',
    },
  },
});
