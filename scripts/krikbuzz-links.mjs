/* global document, innerWidth */
// Run from the Krikbuzz repository root with Node 22+ and the repo's Playwright.
// Read-only guest checks. No sign-up, chat, predictions, simulation or API writes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const requireFromRepo = createRequire(resolve('package.json'));
const selfTest = process.argv.includes('--self-test');
const origin = 'http://127.0.0.1:3029';
const base = '/matches/demo';
const pages = new Map([
  ['/', null],
  [base, null],
  [base + '/scorecard', 'Full scorecard'],
  [base + '/commentary', 'Ball-by-ball commentary'],
  [base + '/analytics', 'Match analytics'],
  [base + '/predictions', 'Over predictions'],
  [base + '/leaderboard', 'Live leaderboard'],
  [base + '/chat', 'Fan chat'],
  [base + '/ask', 'Ask the Match'],
  ['/login', 'Sign in to Krikbuzz Live'],
  ['/signup', 'Create your account'],
]);
const errors = new Set();
const report = (name, err) => {
  const message = name + ' — ' + String(err.message || err).split('\n')[0];
  if (!errors.has(message)) console.error('FAIL', message);
  errors.add(message);
};
async function check(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (err) {
    report(name, err);
  }
}
function contiguous(rows, since, through) {
  assert(Array.isArray(rows), 'Missing array');
  assert(rows.length >= through - since, 'Missing rows through known sequence ' + through);
  rows.forEach((b, i) =>
    assert.equal(b.seq, since + i + 1, 'Expected sequence ' + (since + i + 1)),
  );
}
function verifyURL(path, href, ids) {
  const url = new URL(href, origin + path);
  assert.equal(url.origin, origin, 'Unexpected external destination');
  assert(pages.has(url.pathname), 'Unknown destination ' + url.pathname);
  if (url.pathname === path && url.hash)
    assert(ids.includes(decodeURIComponent(url.hash.slice(1))), 'Missing ' + url.hash);
}
async function json(path) {
  const res = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(7000) });
  assert.equal(res.status, 200, path + ' returned HTTP ' + res.status);
  return res.json();
}
async function inspect(page, path) {
  const heading = pages.get(path);
  const target = heading
    ? page.getByRole('heading', { level: 1, name: heading, exact: true })
    : page.locator('#live-match-heading');
  await target.first().waitFor({ state: 'visible', timeout: 9000 });
  assert.equal(new URL(page.url()).pathname, path);
  const { links, ids, overflow } = await page.evaluate(() => ({
    links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')),
    ids: [...document.querySelectorAll('[id]')].map((e) => e.id),
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  for (const href of links) verifyURL(path, href, ids);
  assert(overflow <= 2, 'Horizontal overflow ' + overflow + 'px');
}
async function run() {
  if (selfTest) {
    assert.equal(pages.size, 11);
    contiguous([{ seq: 4 }, { seq: 5 }], 3, 5);
    assert.throws(() => contiguous([], 3, 5));
    assert.throws(() => contiguous([{ seq: 4 }, { seq: 6 }], 3, 5));
    assert.throws(() => verifyURL(base + '/ask', '#section-scorecard', []));
    verifyURL(base + '/chat', base + '/predictions', []);
    verifyURL(base + '/chat', '#main-content', ['main-content']);
    assert.throws(() => verifyURL('/', '/missing', []));
    console.log('Helper checks passed. No app contacted.');
    return;
  }
  let health;
  try {
    health = await json('/api/health');
  } catch {
    throw new Error(
      'Cannot read ' + origin + '/api/health. Start your preview on port 3029 and retry.',
    );
  }
  await check('Health', async () => assert.deepEqual(health, { status: 'ok' }));
  await check('DB readiness', async () =>
    assert.equal((await json('/api/health/ready')).status, 'ready'),
  );
  await check('Demo listed', async () => {
    const data = await json('/api/matches');
    assert((data.matches ?? data).some((m) => m.id === 'demo'));
  });
  const api = '/api' + base;
  await check('Scorecard and contiguous recent history', async () => {
    const { lastSeq } = await json(api + '/scorecard');
    assert(Number.isSafeInteger(lastSeq) && lastSeq > 0, 'No committed balls yet');
    const since = Math.max(0, lastSeq - 10);
    contiguous((await json(api + '/balls?since=' + since)).balls, since, lastSeq);
    await json(api + '/catch-up?since=' + since + '&through=' + lastSeq);
  });
  for (const path of [
    api + '/commentary?limit=12',
    api + '/chat?limit=10',
    api + '/leaderboard',
    api + '/summaries',
    '/api/push/config',
  ]) {
    await check('GET ' + path, async () => {
      const body = await json(path);
      if (path === '/api/push/config') console.log('Push enabled:', Boolean(body.enabled));
    });
  }
  let chromium;
  try {
    ({ chromium } = requireFromRepo('@playwright/test'));
  } catch {
    throw new Error('Run from the repository root with its dev dependencies installed.');
  }
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1440]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        serviceWorkers: 'block',
      });
      await ctx.route('**/*', (r) => {
        const req = r.request();
        if (req.url().startsWith(origin + '/') && ['GET', 'HEAD'].includes(req.method()))
          return r.continue();
        return r.abort();
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(5000);
      page.on('pageerror', (e) => report(width + ' page error ' + new URL(page.url()).pathname, e));
      page.on('response', (r) => {
        if (r.status() >= 400)
          report(width + ' ' + new URL(r.url()).pathname, 'HTTP ' + r.status());
      });
      let sockets = 0;
      const frames = [];
      page.on('websocket', (ws) => {
        if (new URL(ws.url()).pathname !== '/ws') return;
        sockets++;
        ws.on('framereceived', ({ payload }) => {
          try {
            const m = JSON.parse(payload.toString());
            if (m.type === 'ball') frames.push(m);
          } catch {
            report('WS', 'Invalid JSON');
          }
        });
      });
      for (const path of pages.keys()) {
        await check(width + ' direct ' + path, async () => {
          const response = await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
          assert.equal(response?.status(), 200);
          await inspect(page, path);
        });
      }
      await check(width + ' live navigation and stream', async () => {
        frames.length = 0;
        await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
        await inspect(page, '/');
        const nav = page.locator(
          width < 1024
            ? 'nav[aria-label="Mobile match navigation"]'
            : 'nav[aria-label="Match centre pages"]',
        );
        const until = Date.now() + 10000;
        while (frames.filter((f) => f.replayed === false).length < 2 && Date.now() < until)
          await page.waitForTimeout(150);
        const live = frames.filter((f) => f.replayed === false);
        assert(live.length >= 2, 'Expected at least two live deliveries within 10 seconds');
        assert(Number.isSafeInteger(live[0].seq));
        contiguous(live, live[0].seq - 1, live.at(-1).seq);
        const initial = sockets;
        for (const p of [...pages.keys()].filter((p) => p.startsWith(base + '/')).concat('/')) {
          let area = nav;
          if (
            width < 1024 &&
            !['/', base + '/scorecard', base + '/predictions', base + '/chat'].includes(p)
          ) {
            await nav.getByRole('button', { name: 'More', exact: true }).click();
            area = page.getByRole('dialog', { name: 'More match views' });
          }
          await area
            .locator('a[href="' + p + '"]:visible')
            .first()
            .click();
          await inspect(page, p);
          assert.equal(sockets, initial, 'Extra socket opened on ' + p);
        }
      });
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  console.log('Finished. Unique issues:', errors.size);
  console.log(
    'Scope: guest navigation, JSON reads and live frames. Offline reload, account actions, AI and 50-client latency require separate tests.',
  );
  if (errors.size) process.exitCode = 1;
}
run().catch((e) => {
  report('Stopped', e);
  process.exitCode = 1;
});
