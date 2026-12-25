import { defineConfig } from '@playwright/test';

const port = process.env.PLAYWRIGHT_PORT?.trim() || '3105';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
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
      DATABASE_URL: process.env.DATABASE_URL ?? '',
      SUPABASE_CA_CERT_PATH: process.env.SUPABASE_CA_CERT_PATH ?? '',
      REDIS_URL: process.env.REDIS_URL ?? '',
      JWT_SECRET: process.env.JWT_SECRET ?? 'playwright-isolated-jwt-secret-32-chars-min',
      SIMULATOR_ENABLED: process.env.SIMULATOR_ENABLED ?? 'false',
    },
  },
});
