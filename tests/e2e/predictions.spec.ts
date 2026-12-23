import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots/phase-4');

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test('guest leaderboard view, authenticated prediction UI, themes, and responsive layout', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  // Guest sees leaderboard and sign-in prompt to predict
  await expect(page.getByRole('heading', { name: 'Match Leaderboard' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to predict' })).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'guest-1440.png'), fullPage: true });

  // Mobile 320px overflow check for guest
  await page.setViewportSize({ width: 320, height: 700 });
  const guestOverflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(guestOverflow320).toBe(false);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'guest-320.png'), fullPage: true });

  // Sign up a fresh disposable fan
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/signup');
  const uniqueEmail = `e2e-pred-${Date.now()}@krikbuzz.test`;
  await page.getByLabel('Full name').fill('Playwright Fan');
  await page.getByLabel('Email').fill(uniqueEmail);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('TestPassword123!');
  await page.getByRole('textbox', { name: 'Confirm password' }).fill('TestPassword123!');
  await page.getByRole('button', { name: /create account/i }).click();

  await expect(page).toHaveURL('/');
  await expect(
    page.getByRole('heading', {
      name: /Innings \d+ · Over \d+|Innings Complete — Awaiting Next Over/i,
    }),
  ).toBeVisible();

  // Dark theme screenshot at 1440px
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'predict-dark-1440.png'),
    fullPage: true,
  });

  // Check overflow at 320, 375, 768, 1440
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasOverflow, `Horizontal overflow detected at ${width}px`).toBe(false);
  }

  // Toggle light theme at 375px and capture screenshot
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: /switch to light theme/i }).click();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'predict-light-375.png'),
    fullPage: true,
  });

  // Logout returns to guest state (on 375px mobile, switch to Predict tab first)
  await page.getByRole('button', { name: /sign out/i }).click();
  await page.getByRole('button', { name: 'Predict', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in to predict' })).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
