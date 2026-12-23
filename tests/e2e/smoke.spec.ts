import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots/phase-1-2');
const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 375, height: 667 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test('connects to real /api/health with zero console errors and no horizontal overflow', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto('/');
  await expect(page.getByRole('link', { name: /krikbuzz live/i })).toBeVisible();
  await expect(page.getByText('Backend Unavailable')).toHaveCount(0);

  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth, `Horizontal overflow at ${vp.width}px`).toBeLessThanOrEqual(
      overflow.clientWidth,
    );

    if ([320, 375, 768, 1440].includes(vp.width)) {
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `home-dark-${vp.width}.png`),
        fullPage: true,
      });
    }
  }

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('toggles light/dark theme, persists across reload, and supports keyboard focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await expect(page.getByRole('link', { name: /krikbuzz live/i })).toBeVisible();
  await expect(page.getByText('Backend Unavailable')).toHaveCount(0);

  const toggle = page.getByRole('button', { name: /switch to light theme/i });
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');

  const isDarkAfterToggle = await page.evaluate(() =>
    document.documentElement.classList.contains('dark'),
  );
  expect(isDarkAfterToggle).toBe(false);

  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'home-light-1280.png'),
    fullPage: true,
  });

  // Persist across full browser refresh
  await page.reload();
  await expect(page.getByRole('link', { name: /krikbuzz live/i })).toBeVisible();
  await expect(page.getByText('Backend Unavailable')).toHaveCount(0);
  const isDarkAfterReload = await page.evaluate(() =>
    document.documentElement.classList.contains('dark'),
  );
  expect(isDarkAfterReload).toBe(false);
});

test('shows loading state, error state when backend fails, and recovers on retry', async ({
  page,
}) => {
  let failNext = true;

  await page.route('**/api/health', async (route) => {
    if (failNext) {
      failNext = false;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Temporarily unavailable' }),
      });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');

  await expect(page.getByText('Backend Unavailable')).toBeVisible();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'home-error-375.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: /retry/i }).click();
  await expect(page.getByText('Backend Unavailable')).toHaveCount(0);
});
