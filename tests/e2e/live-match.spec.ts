import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots/phase-3-2');

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test('renders live match preview from scorecard snapshot and captures responsive screenshots', async ({
  page,
}) => {
  await page.route('**/api/matches/demo/scorecard', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        matchId: 'demo',
        title: 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)',
        status: 'live',
        totalRuns: 48,
        wickets: 2,
        legalBalls: 27,
        overs: '4.3',
        runRate: 10.67,
        lastSeq: 30,
        recentBalls: [
          {
            seq: 27,
            batterRuns: 1,
            extraRuns: 0,
            extraType: 'none',
            totalRuns: 1,
            isWicket: false,
          },
          {
            seq: 28,
            batterRuns: 4,
            extraRuns: 0,
            extraType: 'none',
            totalRuns: 4,
            isWicket: false,
          },
          {
            seq: 29,
            batterRuns: 0,
            extraRuns: 1,
            extraType: 'wide',
            totalRuns: 1,
            isWicket: false,
          },
          {
            seq: 30,
            batterRuns: 6,
            extraRuns: 0,
            extraType: 'none',
            totalRuns: 6,
            isWicket: false,
          },
        ],
      }),
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByText('48/2', { exact: true })).toBeVisible();
  await expect(page.getByText('seq #30')).toBeVisible();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'live-dark-1440.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: /switch to light theme/i }).click();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'live-light-1440.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: /switch to dark theme/i }).click();
  await page.setViewportSize({ width: 375, height: 667 });
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'live-dark-375.png'),
    fullPage: true,
  });
});
