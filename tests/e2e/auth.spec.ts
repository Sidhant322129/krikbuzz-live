import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'docs/screenshots/phase-2-2');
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

test('signup, refresh persistence, logout, invalid login, and responsive screenshots', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // Mock auth endpoints cleanly in browser E2E so no permanent users touch production Supabase
  const users = new Map<
    string,
    { id: string; email: string; name: string; role: 'fan'; password: string }
  >();
  let currentTokenUser: { id: string; email: string; name: string; role: 'fan' } | null = null;

  await page.route('**/api/auth/signup', async (route) => {
    const body = route.request().postDataJSON() as {
      email: string;
      name: string;
      password: string;
    };
    const key = body.email.trim().toLowerCase();
    if (users.has(key)) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'An account with this email already exists' }),
      });
      return;
    }
    const user = {
      id: '11111111-1111-4111-8111-111111111111',
      email: key,
      name: body.name.trim(),
      role: 'fan' as const,
    };
    users.set(key, { ...user, password: body.password });
    currentTokenUser = user;
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'mock-jwt-token', user }),
    });
  });

  await page.route('**/api/auth/login', async (route) => {
    const body = route.request().postDataJSON() as { email: string; password: string };
    const found = users.get(body.email.trim().toLowerCase());
    if (!found || found.password !== body.password) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Invalid email or password' }),
      });
      return;
    }
    currentTokenUser = { id: found.id, email: found.email, name: found.name, role: found.role };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'mock-jwt-token', user: currentTokenUser }),
    });
  });

  await page.route('**/api/auth/me', async (route) => {
    if (!currentTokenUser) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Authentication required' }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ user: currentTokenUser }),
    });
  });

  // Visit /login and capture dark/light screenshots + overflow check
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: /sign in to krikbuzz live/i })).toBeVisible();

  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth, `Login overflow at ${vp.width}px`).toBeLessThanOrEqual(
      overflow.clientWidth,
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'login-light-1440.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: /switch to dark theme/i }).click();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'login-dark-1440.png'), fullPage: true });
  await page.getByRole('button', { name: /switch to light theme/i }).click();

  // Navigate to /signup and verify mobile layout + password toggle + signup flow
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole('link', { name: /create an account/i }).click();
  await expect(page.getByRole('heading', { name: /create your account/i })).toBeVisible();
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, 'signup-dark-375.png'),
    fullPage: true,
  });

  await page.getByLabel(/full name/i).fill('Demo Fan');
  await page.getByLabel(/email address/i).fill('demo.fan@example.com');
  await page.getByLabel(/^password$/i).fill('SafePass123!');
  await page.getByLabel(/confirm password/i).fill('SafePass123!');

  // Toggle password visibility
  await page.getByRole('button', { name: /show password/i }).click();
  await expect(page.getByLabel(/^password$/i)).toHaveAttribute('type', 'text');

  await page.getByRole('button', { name: /create account/i }).click();
  await expect(page.getByRole('button', { name: /demo fan/i })).toBeVisible();

  // Session persists across refresh via sessionStorage + /api/auth/me
  await page.reload();
  await expect(page.getByRole('button', { name: /demo fan/i })).toBeVisible();

  // Logout via account dropdown menu
  await page.getByRole('button', { name: /demo fan/i }).click();
  await page.getByRole('menuitem', { name: /sign out/i }).click();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();

  // Invalid login feedback
  await page.goto('/login');
  await page.getByLabel(/email address/i).fill('demo.fan@example.com');
  await page.getByLabel(/^password$/i).fill('WrongPassword!');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page.getByRole('alert')).toContainText(/invalid email or password/i);

  // Filter out the expected 401 console log from the intentional invalid-login assertion
  const unexpectedErrors = consoleErrors.filter((e) => !e.includes('401'));
  expect(unexpectedErrors).toEqual([]);
});
