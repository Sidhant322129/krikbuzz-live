/* global document, innerWidth, caches */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const requireFromRepo = createRequire(resolve('package.json'));
const { chromium } = requireFromRepo('@playwright/test');

const rawBaseUrl = process.env.SMOKE_BASE_URL ?? '';
const rawAllowedHosts = process.env.SMOKE_ALLOWED_HOSTS ?? '';
const allowLocalHttp = process.env.ALLOW_LOCAL_HTTP === 'true';

if (!rawBaseUrl) {
  console.error('Missing SMOKE_BASE_URL');
  process.exit(1);
}

const baseUrl = new URL(rawBaseUrl);
const allowedHosts = new Set(
  rawAllowedHosts
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);
if (!allowedHosts.has(baseUrl.hostname.toLowerCase())) {
  console.error(`ALLOWLIST ABORT: "${baseUrl.hostname}" not in SMOKE_ALLOWED_HOSTS`);
  process.exit(1);
}
if (baseUrl.protocol !== 'https:' && !allowLocalHttp) {
  console.error('HTTPS required (set ALLOW_LOCAL_HTTP=true only for local loopback verification)');
  process.exit(1);
}

const origin = baseUrl.origin;
const routes = [
  '/',
  '/matches/demo',
  '/matches/demo/scorecard',
  '/matches/demo/commentary',
  '/matches/demo/analytics',
  '/matches/demo/predictions',
  '/matches/demo/leaderboard',
  '/matches/demo/chat',
  '/matches/demo/ask',
  '/login',
  '/signup',
];

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: 'PASS', detail: detail ?? null });
  } catch (err) {
    results.push({
      name,
      status: 'FAIL',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    // 1. Mobile, tablet & desktop guest navigation + overflow safety
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
      await check(`guest_navigation_overflow_${width}px`, async () => {
        const ctx = await browser.newContext({
          viewport: { width, height: 844 },
          serviceWorkers: 'block',
        });
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(e.message));
        for (const route of routes) {
          const res = await page.goto(`${origin}${route}`, {
            waitUntil: 'domcontentloaded',
            timeout: 15_000,
          });
          assert.equal(res?.status(), 200, `${route} returned HTTP ${res?.status()}`);
          await page.waitForSelector('h1', { timeout: 10_000 });
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          );
          assert.ok(overflow <= 2, `${route} overflow ${overflow}px at ${width}px`);
        }
        await ctx.close();
        assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join('; ')}`);
        return { routesChecked: routes.length };
      });
    }

    // 2. Match Time Machine snapshot + pinned Ask + uninterrupted Return to live
    await check('match_time_machine_moment_and_return_to_live', async () => {
      const sc = await (await fetch(`${origin}/api/matches/demo/scorecard`)).json();
      const comm = await (await fetch(`${origin}/api/matches/demo/commentary?limit=50`)).json();
      const target =
        (comm.items ?? []).find((b) => b.isWicket && b.seq < sc.lastSeq) ??
        (comm.items ?? []).find((b) => b.seq < sc.lastSeq);
      assert.ok(target, 'No historical delivery found for Time Machine check');

      const snap = await (
        await fetch(`${origin}/api/matches/demo/snapshot?seq=${target.seq}`)
      ).json();
      const expectedScore = `${snap.totalRuns}/${snap.wickets}`;

      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        serviceWorkers: 'block',
      });
      const page = await ctx.newPage();
      let wsCount = 0;
      let liveAfterReturn = 0;
      let returned = false;
      page.on('websocket', (ws) => {
        if (new URL(ws.url()).pathname !== '/ws') return;
        wsCount += 1;
        ws.on('framereceived', ({ payload }) => {
          try {
            const msg = JSON.parse(String(payload));
            if (msg.type === 'ball' && msg.replayed === false && returned) liveAfterReturn += 1;
          } catch {
            // ignore
          }
        });
      });

      await page.goto(`${origin}/matches/demo/commentary?seq=${target.seq}`, {
        waitUntil: 'domcontentloaded',
      });
      const region = page.getByRole('region', {
        name: `Match Time Machine snapshot at delivery #${target.seq}`,
      });
      await region.waitFor({ state: 'visible', timeout: 10_000 });
      await region.getByText(expectedScore).first().waitFor({ state: 'visible', timeout: 8_000 });
      await region.getByRole('button', { name: 'What is the score?', exact: true }).click();
      await region
        .getByText(`Verified through seq #${target.seq}`, { exact: false })
        .waitFor({ state: 'visible', timeout: 10_000 });
      const text = await region.innerText();
      assert.ok(text.includes(expectedScore), `Pinned Ask missing ${expectedScore}`);

      returned = true;
      await region.getByRole('button', { name: /Return to live/i }).click();
      const deadline = Date.now() + 9_000;
      while (liveAfterReturn < 1 && Date.now() < deadline) await page.waitForTimeout(200);
      await ctx.close();
      assert.equal(wsCount, 1, `Expected 1 WebSocket connection, got ${wsCount}`);
      return { pinnedSeq: target.seq, expectedScore, wsCount, liveAfterReturn };
    });

    // 3. Offline PWA scorecard cold-start & no /api cached
    await check('offline_pwa_scorecard_no_api_cached', async () => {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        serviceWorkers: 'allow',
      });
      const page = await ctx.newPage();
      await page.goto(`${origin}/matches/demo`, { waitUntil: 'networkidle' });
      await page.locator('#live-match-heading').waitFor({ state: 'visible', timeout: 10_000 });
      await page.evaluate(async () => {
        if ('serviceWorker' in navigator) await navigator.serviceWorker.ready;
      });
      const cacheKeys = await page.evaluate(async () => {
        const names = await caches.keys();
        const urls = [];
        for (const n of names) {
          const c = await caches.open(n);
          for (const req of await c.keys()) urls.push(new URL(req.url).pathname);
        }
        return urls;
      });
      const cachedApi = cacheKeys.filter((u) => u.startsWith('/api') || u.startsWith('/ws'));
      assert.equal(cachedApi.length, 0, `SW must never cache /api or /ws: ${cachedApi.join(', ')}`);

      await ctx.setOffline(true);
      await ctx.route('**/api/**', (route) => route.abort('internetdisconnected'));
      await page.close();

      const offlinePage = await ctx.newPage();
      await offlinePage.goto(`${origin}/matches/demo`, { waitUntil: 'domcontentloaded' });
      await offlinePage
        .getByText(/Offline — showing cached public scorecard snapshot/i)
        .waitFor({ state: 'visible', timeout: 10_000 });
      await offlinePage
        .locator('#live-match-heading')
        .waitFor({ state: 'visible', timeout: 10_000 });
      await ctx.close();
      return { cachedAssetCount: cacheKeys.length, cachedApiCount: 0 };
    });
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(
    JSON.stringify(
      {
        scope: 'deployed-browser-verification',
        origin,
        summary: { passed: results.length - failed, failed },
        results,
      },
      null,
      2,
    ),
  );
  if (failed > 0) process.exitCode = 1;
}

await main();
