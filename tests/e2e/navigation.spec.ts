import { expect, test } from '@playwright/test';

const SCORECARD = {
  matchId: 'demo',
  cycleId: 'cycle-1',
  title: 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)',
  status: 'live',
  oversPerInnings: 20,
  inningsNumber: 1,
  totalRuns: 64,
  wickets: 2,
  legalBalls: 30,
  overs: '5.0',
  runRate: 12.8,
  remainingLegalBalls: 90,
  targetRuns: null,
  requiredRunRate: null,
  lastSeq: 25,
  result: null,
  recentBalls: [
    { seq: 25, batterRuns: 4, extraRuns: 0, extraType: 'none', totalRuns: 4, isWicket: false },
  ],
  innings: [
    {
      inningsNumber: 1,
      status: 'live',
      battingTeam: {
        id: 't1',
        shortCode: 'MUM',
        name: 'Mumbai Mariners',
        primaryColor: '#00875a',
      },
      bowlingTeam: {
        id: 't2',
        shortCode: 'BLR',
        name: 'Bengaluru Blaze',
        primaryColor: '#ff655d',
      },
      totalRuns: 64,
      wickets: 2,
      legalBalls: 30,
      overs: '5.0',
      runRate: 12.8,
      targetRuns: null,
      extras: { total: 2, wides: 2, noBalls: 0, byes: 0, legByes: 0 },
      batting: [
        {
          playerId: 'b1',
          name: 'R. Sharma',
          role: 'batter',
          runs: 41,
          ballsFaced: 20,
          fours: 5,
          sixes: 2,
          strikeRate: 205,
          status: 'batting',
          dismissalText: 'batting',
        },
      ],
      yetToBat: [],
      bowling: [],
      fallOfWickets: [],
      partnerships: [],
      overSummaries: [],
      reconciliation: {
        batterRuns: 62,
        extrasTotal: 2,
        computedTotal: 64,
        matchesTotal: true,
      },
    },
  ],
};

async function installApiMocks(page: import('@playwright/test').Page) {
  await page.route('**/api/health', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' });
  });
  await page.route('**/api/matches/demo/scorecard', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(SCORECARD),
    });
  });
  await page.route('**/api/matches/demo/commentary**', async (route) => {
    const url = new URL(route.request().url());
    const beforeSeq = Number(url.searchParams.get('beforeSeq') ?? '0');
    const items =
      beforeSeq === 28
        ? [
            {
              seq: 27,
              matchId: 'demo',
              cycleId: 'cycle-1',
              inningsNumber: 1,
              overNumber: 4,
              legalBallCount: 3,
              totalRuns: 6,
              isWicket: false,
              boundaryType: 'six',
              text: 'Massive six on missed seq 27.',
              source: 'fallback',
              status: 'fallback',
              modelName: null,
              bowledAt: new Date().toISOString(),
            },
          ]
        : [
            {
              seq: 30,
              matchId: 'demo',
              cycleId: 'cycle-1',
              inningsNumber: 1,
              overNumber: 5,
              legalBallCount: 0,
              totalRuns: 4,
              isWicket: false,
              boundaryType: 'four',
              text: 'Driven through cover for four.',
              source: 'fallback',
              status: 'fallback',
              modelName: null,
              bowledAt: new Date().toISOString(),
            },
          ];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ matchId: 'demo', cycleId: 'cycle-1', items, nextBeforeSeq: null }),
    });
  });
  await page.route('**/api/matches/demo/ask', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        answer: 'R. Sharma has 41 runs.',
        intent: 'top_scorer',
        source: 'direct_db',
        evidence: {
          matchId: 'demo',
          cycleId: 'cycle-1',
          inningsNumber: 1,
          verifiedThroughSeq: 25,
          toolName: 'get_top_scorer',
          refs: ['batting:r-sharma'],
        },
      }),
    });
  });
  await page.route('**/api/matches/demo/catch-up**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        matchId: 'demo',
        fromSeq: 26,
        toSeq: 30,
        ballsMissed: 4,
        runsScored: 14,
        wicketsFallen: 0,
        boundaries: 2,
        sixes: 1,
        summaryText: '4 balls missed: 14 runs',
        segments: [],
        settlements: [],
        missedDeliverySeqs: [27, 28, 29, 30],
      }),
    });
  });
  await page.route('**/api/matches/demo/chat**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"messages":[],"nextCursor":null}',
    });
  });
  await page.route('**/api/matches/demo/leaderboard**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"matchId":"demo","cycleNumber":1,"leaderboard":[]}',
    });
  });
  await page.route('**/api/matches/demo/summaries**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"summaries":[]}',
    });
  });
  await page.route('**/api/push/config', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{"enabled":false,"publicKey":null}',
    });
  });
}

test('Ask evidence navigation, back/forward, 1–5 shortcuts, single WS, and typing guard', async ({
  page,
}) => {
  const wsConnections: string[] = [];
  await installApiMocks(page);
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    wsConnections.push(ws.url());
    ws.onMessage(() => {});
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/matches/demo/ask');

  await expect(page.getByRole('heading', { level: 1, name: /ask the match/i })).toBeVisible();
  const initialSockets = wsConnections.length;
  expect(initialSockets).toBe(1);

  const input = page.getByLabel('Ask a factual question about the match');
  await input.fill('Who is top scorer?');
  await page.getByRole('button', { name: 'Ask question' }).click();
  await expect(page.getByText('R. Sharma has 41 runs.')).toBeVisible();

  await page.getByRole('button', { name: /view evidence/i }).click();
  await expect(page.getByText('Snapshot seq: #25')).toBeVisible();
  await page.getByRole('link', { name: 'batting:r-sharma' }).click();

  await expect(page.getByRole('heading', { level: 1, name: /full scorecard/i })).toBeVisible();
  await expect(page.locator('#scorecard-heading')).toBeFocused();
  await expect(page.getByText(/cited snapshot/i)).toBeVisible();
  expect(wsConnections.length).toBe(initialSockets);

  // Back returns to Ask AI with preserved answer
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: /ask the match/i })).toBeVisible();
  await page.waitForTimeout(100);
  await expect(page.getByText('R. Sharma has 41 runs.')).toBeVisible();

  // Keyboard shortcuts ignored while typing, active outside inputs
  await input.click();
  await input.fill('');
  await input.pressSequentially('12345');
  expect(new URL(page.url()).pathname).toBe('/matches/demo/ask');
  await expect(input).toHaveValue('12345');

  await page.locator('h1').click();
  await page.keyboard.press('5');
  await expect(page).toHaveURL(/\/matches\/demo\/chat$/);
  await page.keyboard.press('3');
  await expect(page).toHaveURL(/\/matches\/demo\/analytics$/);
  await page.keyboard.press('1');
  await expect(page).toHaveURL(/\/$/);
  expect(wsConnections.length).toBe(initialSockets);
});

test('off-home reconnect banner supports missed delivery chip and Return to live', async ({
  page,
}) => {
  await installApiMocks(page);
  let wsCount = 0;
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    wsCount += 1;
    if (wsCount === 1) {
      // Simulate initial live delivery 26 followed by unexpected disconnect
      setTimeout(() => {
        ws.send(
          JSON.stringify({
            type: 'ball',
            matchId: 'demo',
            cycleId: 'cycle-1',
            seq: 26,
            inningsNumber: 1,
            overNumber: 4,
            deliveryIndex: 2,
            legalBallCount: 2,
            strikerId: 'b1',
            nonStrikerId: 'b2',
            bowlerId: 'bw1',
            batterRuns: 1,
            extraRuns: 0,
            extraType: 'none',
            totalRuns: 1,
            isLegalDelivery: true,
            isWicket: false,
            wicketType: null,
            dismissedPlayerId: null,
            boundaryType: 'none',
            freeHitDelivery: false,
            bowledAt: new Date().toISOString(),
            replayed: false,
            score: {
              inningsNumber: 1,
              totalRuns: 50,
              wickets: 2,
              legalBalls: 26,
              overs: '4.2',
              runRate: 11.54,
            },
          }),
        );
        ws.close({ code: 1006, reason: 'simulated drop' });
      }, 200);
    } else {
      // Reconnect delivers replay 27..30 to trigger What Did I Miss banner
      setTimeout(() => {
        for (const seq of [27, 28, 29, 30]) {
          ws.send(
            JSON.stringify({
              type: 'ball',
              matchId: 'demo',
              cycleId: 'cycle-1',
              seq,
              inningsNumber: 1,
              overNumber: 4,
              deliveryIndex: seq - 24,
              legalBallCount: Math.min(6, seq - 24),
              strikerId: 'b1',
              nonStrikerId: 'b2',
              bowlerId: 'bw1',
              batterRuns: seq === 27 ? 6 : 2,
              extraRuns: 0,
              extraType: 'none',
              totalRuns: seq === 27 ? 6 : 2,
              isLegalDelivery: true,
              isWicket: false,
              wicketType: null,
              dismissedPlayerId: null,
              boundaryType: seq === 27 ? 'six' : 'none',
              freeHitDelivery: false,
              bowledAt: new Date().toISOString(),
              replayed: true,
              score: {
                inningsNumber: 1,
                totalRuns: 50 + (seq - 26) * 3,
                wickets: 2,
                legalBalls: seq,
                overs: `4.${Math.min(6, seq - 24)}`,
                runRate: 12.1,
              },
            }),
          );
        }
      }, 150);
    }
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/matches/demo/chat');
  const banner = page.getByRole('region', { name: 'What Did I Miss' });
  await expect(banner).toBeVisible({ timeout: 10_000 });

  // Open missed delivery chip #27 -> lands on Commentary?seq=27 with highlighted delivery
  await banner.getByRole('button', { name: /view missed deliveries/i }).click();
  await banner.getByRole('link', { name: 'View delivery #27 in commentary' }).click();
  await expect(page).toHaveURL(/\/matches\/demo\/commentary\?seq=27$/);
  await expect(page.getByText('Massive six on missed seq 27.')).toBeVisible();
  await expect(page.locator('#delivery-seq-27')).toHaveAttribute('data-delivery-seq', '27');

  // Return to live navigates back to overview and focuses hero heading
  await banner.getByRole('button', { name: /return to live/i }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('#live-match-heading')).toBeFocused();
  await expect(banner).toHaveCount(0);
});

test('mobile More menu navigation and overflow checks across required viewports', async ({
  page,
}) => {
  await installApiMocks(page);
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    ws.onMessage(() => {});
  });

  for (const width of [320, 390, 768, 1100, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('#live-match-heading')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(2);
  }

  // Test mobile More bottom sheet at 390px
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const mobileNav = page.getByRole('navigation', { name: 'Mobile match navigation' });
  await mobileNav.getByRole('button', { name: 'More', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'More match views' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('link', { name: 'Ask AI' }).click();
  await expect(page).toHaveURL(/\/matches\/demo\/ask$/);
});
