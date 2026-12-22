import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:3105',
    browserName: 'chromium',
    headless: true,
  },
  webServer: {
    command: 'node backend/dist/server.js',
    url: 'http://127.0.0.1:3105/api/health',
    reuseExistingServer: false,
    timeout: 15_000,
    env: {
      NODE_ENV: 'production',
      PORT: '3105',
      HOST: '127.0.0.1',
    },
  },
});
