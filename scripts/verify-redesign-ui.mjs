/* global document, window */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';

const DIST_DIR = path.resolve(process.cwd(), 'frontend/dist');
const OUT_DIR = path.resolve(process.cwd(), 'docs/screenshots/frontend-redesign/after');
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
};

const SCORECARD_FIXTURE = {
  matchId: 'demo',
  cycleId: 'cycle-demo-1',
  title: 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)',
  status: 'live',
  inningsNumber: 2,
  totalRuns: 124,
  wickets: 3,
  legalBalls: 82,
  overs: '13.4',
  runRate: 9.07,
  remainingLegalBalls: 38,
  targetRuns: 174,
  requiredRunRate: 7.89,
  lastSeq: 206,
  homeTeam: { id: 't1', shortCode: 'MUM', name: 'Mumbai Mariners', primaryColor: '#24D69A' },
  awayTeam: { id: 't2', shortCode: 'BLR', name: 'Bengaluru Blaze', primaryColor: '#FB5B68' },
  result: null,
  recentBalls: [
    { seq: 201, batterRuns: 0, extraRuns: 0, extraType: 'none', totalRuns: 0, isWicket: false },
    { seq: 202, batterRuns: 1, extraRuns: 0, extraType: 'none', totalRuns: 1, isWicket: false },
    { seq: 203, batterRuns: 4, extraRuns: 0, extraType: 'none', totalRuns: 4, isWicket: false },
    { seq: 204, batterRuns: 0, extraRuns: 1, extraType: 'wide', totalRuns: 1, isWicket: false },
    { seq: 205, batterRuns: 6, extraRuns: 0, extraType: 'none', totalRuns: 6, isWicket: false },
    { seq: 206, batterRuns: 0, extraRuns: 0, extraType: 'none', totalRuns: 0, isWicket: true },
  ],
  innings: [
    {
      inningsNumber: 1,
      status: 'completed',
      battingTeam: { id: 't2', shortCode: 'BLR', name: 'Bengaluru Blaze', primaryColor: '#FB5B68' },
      bowlingTeam: { id: 't1', shortCode: 'MUM', name: 'Mumbai Mariners', primaryColor: '#24D69A' },
      totalRuns: 173,
      wickets: 6,
      legalBalls: 120,
      overs: '20.0',
      runRate: 8.65,
      targetRuns: null,
      extras: { total: 9, wides: 5, noBalls: 1, byes: 2, legByes: 1 },
      batting: [
        {
          playerId: 'b1',
          name: 'V. Kohli',
          role: 'batter',
          runs: 68,
          ballsFaced: 44,
          fours: 7,
          sixes: 2,
          strikeRate: 154.5,
          status: 'out',
          dismissalText: 'c (fielder not recorded) b J. Bumrah',
        },
      ],
      yetToBat: [],
      bowling: [
        {
          playerId: 'm1',
          name: 'J. Bumrah',
          role: 'bowler',
          legalBalls: 24,
          overs: '4.0',
          maidens: 0,
          runsConceded: 26,
          wickets: 3,
          economy: 6.5,
          wides: 1,
          noBalls: 0,
        },
      ],
      fallOfWickets: [
        {
          wicketNumber: 1,
          score: 48,
          overs: '6.1',
          playerId: 'b1',
          playerName: 'V. Kohli',
          dismissalType: 'caught',
          seq: 37,
        },
      ],
      partnerships: [
        {
          wicketNumber: 1,
          batter1Id: 'b1',
          batter1Name: 'V. Kohli',
          batter2Id: 'b2',
          batter2Name: 'R. Patidar',
          runs: 48,
          balls: 37,
          isCurrent: false,
        },
      ],
      overSummaries: Array.from({ length: 14 }, (_, i) => ({
        overNumber: i,
        runs: 6 + ((i * 5) % 9),
        cumulativeRuns: (i + 1) * 9,
        wickets: i === 5 || i === 11 ? 1 : 0,
        boundaries: (i % 2) + 1,
        extras: i % 3 === 0 ? 1 : 0,
        runRate: 8.5 + (i % 3) * 0.2,
        momentumRuns: 10 + ((i * 4) % 12),
      })),
      reconciliation: {
        batterRuns: 164,
        extrasTotal: 9,
        computedTotal: 173,
        matchesTotal: true,
      },
    },
    {
      inningsNumber: 2,
      status: 'live',
      battingTeam: { id: 't1', shortCode: 'MUM', name: 'Mumbai Mariners', primaryColor: '#24D69A' },
      bowlingTeam: { id: 't2', shortCode: 'BLR', name: 'Bengaluru Blaze', primaryColor: '#FB5B68' },
      totalRuns: 124,
      wickets: 3,
      legalBalls: 82,
      overs: '13.4',
      runRate: 9.07,
      targetRuns: 174,
      extras: { total: 6, wides: 4, noBalls: 0, byes: 1, legByes: 1 },
      batting: [
        {
          playerId: 'p1',
          name: 'R. Sharma',
          role: 'batter',
          runs: 58,
          ballsFaced: 35,
          fours: 6,
          sixes: 3,
          strikeRate: 165.7,
          status: 'batting',
          dismissalText: 'batting',
        },
        {
          playerId: 'p2',
          name: 'S. Yadav',
          role: 'batter',
          runs: 31,
          ballsFaced: 21,
          fours: 3,
          sixes: 1,
          strikeRate: 147.6,
          status: 'batting',
          dismissalText: 'batting',
        },
      ],
      yetToBat: [{ playerId: 'p3', name: 'H. Pandya', role: 'all_rounder', jerseyNumber: 33 }],
      bowling: [
        {
          playerId: 'bw1',
          name: 'M. Siraj',
          role: 'bowler',
          legalBalls: 16,
          overs: '2.4',
          maidens: 0,
          runsConceded: 24,
          wickets: 2,
          economy: 9.0,
          wides: 2,
          noBalls: 0,
        },
      ],
      fallOfWickets: [
        {
          wicketNumber: 1,
          score: 36,
          overs: '4.1',
          playerId: 'p9',
          playerName: 'I. Kishan',
          dismissalType: 'bowled',
          seq: 145,
        },
        {
          wicketNumber: 3,
          score: 124,
          overs: '13.4',
          playerId: 'p8',
          playerName: 'T. Varma',
          dismissalType: 'caught',
          seq: 206,
        },
      ],
      partnerships: [
        {
          wicketNumber: 1,
          batter1Id: 'p1',
          batter1Name: 'R. Sharma',
          batter2Id: 'p9',
          batter2Name: 'I. Kishan',
          runs: 36,
          balls: 25,
          isCurrent: false,
        },
        {
          wicketNumber: 4,
          batter1Id: 'p1',
          batter1Name: 'R. Sharma',
          batter2Id: 'p2',
          batter2Name: 'S. Yadav',
          runs: 52,
          balls: 31,
          isCurrent: true,
        },
      ],
      overSummaries: Array.from({ length: 14 }, (_, i) => ({
        overNumber: i,
        runs: 5 + ((i * 7) % 11),
        cumulativeRuns: Math.min(124, (i + 1) * 9),
        wickets: i === 3 || i === 8 || i === 13 ? 1 : 0,
        boundaries: (i % 3) + 1,
        extras: i % 4 === 0 ? 1 : 0,
        runRate: 9.07,
        momentumRuns: 12 + ((i * 5) % 14),
      })),
      reconciliation: {
        batterRuns: 118,
        extrasTotal: 6,
        computedTotal: 124,
        matchesTotal: true,
      },
    },
  ],
};

const COMMENTARY_FIXTURE = {
  cycleId: 'cycle-demo-1',
  nextBeforeSeq: null,
  items: [
    {
      cycleId: 'cycle-demo-1',
      seq: 206,
      inningsNumber: 2,
      overNumber: 13,
      legalBallCount: 4,
      totalRuns: 0,
      isWicket: true,
      boundaryType: 'none',
      source: 'ai',
      status: 'generated',
      text: 'WICKET! Sharp short ball from M. Siraj induces the top edge — massive breakthrough in the chase.',
    },
    {
      cycleId: 'cycle-demo-1',
      seq: 205,
      inningsNumber: 2,
      overNumber: 13,
      legalBallCount: 3,
      totalRuns: 6,
      isWicket: false,
      boundaryType: 'six',
      source: 'fallback',
      status: 'fallback',
      text: '13.3: SIX! S. Yadav launches it over long-on for a maximum.',
    },
    {
      cycleId: 'cycle-demo-1',
      seq: 203,
      inningsNumber: 2,
      overNumber: 13,
      legalBallCount: 2,
      totalRuns: 4,
      isWicket: false,
      boundaryType: 'four',
      source: 'fallback',
      status: 'fallback',
      text: '13.2: FOUR! Crisp cover drive finds the gap effortlessly.',
    },
  ],
};

const LEADERBOARD_FIXTURE = {
  matchId: 'demo',
  cycleNumber: 21,
  leaderboard: [
    {
      userId: 'u1',
      displayName: 'Aarav S.',
      rank: 1,
      totalPoints: 63,
      exactPredictions: 5,
      settledPredictions: 8,
      accuracyPercentage: 63,
    },
    {
      userId: 'u2',
      displayName: 'Priya K.',
      rank: 2,
      totalPoints: 56,
      exactPredictions: 4,
      settledPredictions: 8,
      accuracyPercentage: 50,
    },
    {
      userId: 'u3',
      displayName: 'Rohan M.',
      rank: 3,
      totalPoints: 49,
      exactPredictions: 3,
      settledPredictions: 8,
      accuracyPercentage: 38,
    },
  ],
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({ headless: true });
const viewports = [
  { width: 320, height: 568 },
  { width: 360, height: 800 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 414, height: 896 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

const results = [];

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(baseUrl) && !url.startsWith('data:') && !url.startsWith('blob:')) {
      externalRequests.push(url);
    }
  });
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('WebSocket')) consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.route('**/api/health', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ok' }),
    }),
  );
  await page.route('**/api/matches/demo/scorecard', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(SCORECARD_FIXTURE),
    }),
  );
  await page.route('**/api/matches/demo/commentary**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(COMMENTARY_FIXTURE),
    }),
  );
  await page.route('**/api/matches/demo/leaderboard', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(LEADERBOARD_FIXTURE),
    }),
  );
  await page.route('**/api/matches/demo/summaries', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        summaries: [
          {
            inningsId: 'inn-1',
            inningsNumber: 1,
            totalRuns: 173,
            wickets: 6,
            overs: '20.0',
            source: 'fallback',
            summaryText: 'Innings 1 finished at 173/6 in 20.0 overs (RR 8.65).',
            highlights: [
              'Team total: 173/6 in 20.0 overs (RR 8.65).',
              'Top batter: V. Kohli with 68 runs off 44 balls.',
              'Top bowler: J. Bumrah took 3/26 in 4.0 overs.',
            ],
          },
        ],
      }),
    }),
  );
  await page.route('**/api/matches/demo/chat**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        messages: [
          {
            id: 'c1',
            userId: 'u1',
            displayName: 'Aarav S.',
            text: 'What a chase this is turning into!',
            createdAt: new Date().toISOString(),
          },
          {
            id: 'c2',
            userId: 'u2',
            displayName: 'Priya K.',
            text: 'Siraj brought Bengaluru right back into it.',
            createdAt: new Date().toISOString(),
          },
        ],
        nextCursor: null,
      }),
    }),
  );
  await page.route('**/api/push/config', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, publicKey: null }),
    }),
  );

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('#live-match-heading');
  await page.waitForTimeout(700);

  // Check overflow across all 8 required viewports (warm light default)
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(250);
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    results.push({
      vp: `${vp.width}x${vp.height}`,
      overflow: metrics.scrollWidth > metrics.clientWidth + 1,
      scrollWidth: metrics.scrollWidth,
      clientWidth: metrics.clientWidth,
    });
    if ([375, 768, 1440].includes(vp.width)) {
      await page.screenshot({
        path: path.join(OUT_DIR, `live-light-${vp.width}.png`),
        fullPage: true,
      });
    }
    if (vp.width === 375) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(OUT_DIR, 'hero-light-375.png') });
    }
  }

  // Hero above-the-fold capture at 1440x900 (warm light default)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT_DIR, 'hero-light-1440.png') });

  // Switch to dark theme and capture desktop
  await page.getByRole('button', { name: /switch to dark theme/i }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT_DIR, 'live-dark-1440.png'), fullPage: true });
  await page.screenshot({ path: path.join(OUT_DIR, 'hero-dark-1440.png') });
  await page.getByRole('button', { name: /switch to light theme/i }).click();
  await page.waitForTimeout(150);

  // Analytics & Scorecard focused captures (light)
  await page.locator('#section-scorecard').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page
    .locator('#section-scorecard')
    .screenshot({ path: path.join(OUT_DIR, 'scorecard-light-1440.png') });

  await page.locator('#section-analytics').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page
    .locator('#section-analytics')
    .screenshot({ path: path.join(OUT_DIR, 'analytics-overs-light-1440.png') });

  await page.getByRole('tab', { name: 'Total' }).click();
  await page.waitForTimeout(150);
  await page
    .locator('#section-analytics')
    .screenshot({ path: path.join(OUT_DIR, 'analytics-worm-light-1440.png') });

  // Verify self-hosted fonts loaded with zero external font requests
  const loadedFonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
  });

  // Automated lightweight DOM accessibility checks
  const a11yChecks = await page.evaluate(() => {
    const buttonsWithoutName = [...document.querySelectorAll('button')].filter(
      (b) => !b.getAttribute('aria-label') && !b.textContent?.trim(),
    ).length;
    const imgsWithoutAlt = [...document.querySelectorAll('img')].filter(
      (img) => !img.hasAttribute('alt'),
    ).length;
    const unlabeledInputs = [...document.querySelectorAll('input, textarea, select')].filter(
      (el) => {
        const id = el.getAttribute('id');
        const hasLabel = id ? Boolean(document.querySelector(`label[for="${id}"]`)) : false;
        return !hasLabel && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby');
      },
    ).length;
    const hasSkipLink = Boolean(document.querySelector('a[href="#main-content"]'));
    const hasH1 = Boolean(document.querySelector('h1'));
    const duplicateIds = (() => {
      const seen = new Set();
      const dups = [];
      for (const el of document.querySelectorAll('[id]')) {
        if (seen.has(el.id)) dups.push(el.id);
        seen.add(el.id);
      }
      return dups;
    })();
    return {
      buttonsWithoutName,
      imgsWithoutAlt,
      unlabeledInputs,
      hasSkipLink,
      hasH1,
      duplicateIds,
    };
  });

  // Login page capture
  await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(OUT_DIR, 'login-light-1440.png'), fullPage: true });

  console.log(
    JSON.stringify(
      {
        viewports: results,
        loadedFonts: [...new Set(loadedFonts)],
        externalRequests,
        a11yChecks,
        consoleErrors,
        pageErrors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  server.close();
}
