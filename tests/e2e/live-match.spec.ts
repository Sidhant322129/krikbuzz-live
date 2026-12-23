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
  await expect(page.getByLabel('48/2')).toBeVisible();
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

test('renders full batting and bowling scorecard with innings switch and mobile overflow safety', async ({
  page,
}) => {
  const phase6Dir = path.resolve(process.cwd(), 'docs/screenshots/phase-6');
  fs.mkdirSync(phase6Dir, { recursive: true });

  await page.route('**/api/matches/demo/scorecard', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        matchId: 'demo',
        title: 'Mumbai Mariners vs Bengaluru Blaze (Simulated Demo)',
        status: 'live',
        oversPerInnings: 20,
        inningsNumber: 2,
        totalRuns: 52,
        wickets: 1,
        legalBalls: 30,
        overs: '5.0',
        runRate: 10.4,
        remainingLegalBalls: 90,
        targetRuns: 165,
        requiredRunRate: 7.53,
        lastSeq: 155,
        result: null,
        recentBalls: [
          {
            seq: 155,
            batterRuns: 4,
            extraRuns: 0,
            extraType: 'none',
            totalRuns: 4,
            isWicket: false,
          },
        ],
        innings: [
          {
            inningsNumber: 1,
            status: 'completed',
            battingTeam: {
              id: 't1',
              shortCode: 'MUM',
              name: 'Mumbai Mariners',
              primaryColor: '#10b981',
            },
            bowlingTeam: {
              id: 't2',
              shortCode: 'BLR',
              name: 'Bengaluru Blaze',
              primaryColor: '#ef4444',
            },
            totalRuns: 164,
            wickets: 6,
            legalBalls: 120,
            overs: '20.0',
            runRate: 8.2,
            targetRuns: null,
            extras: { total: 10, wides: 6, noBalls: 1, byes: 2, legByes: 1 },
            batting: [
              {
                playerId: 'm1',
                name: 'R. Sharma',
                role: 'batter',
                runs: 68,
                ballsFaced: 42,
                fours: 7,
                sixes: 3,
                strikeRate: 161.9,
                status: 'out',
                dismissalText: 'c (fielder not recorded) b J. Yadav',
              },
            ],
            yetToBat: [],
            bowling: [
              {
                playerId: 'b1',
                name: 'J. Yadav',
                role: 'bowler',
                legalBalls: 24,
                overs: '4.0',
                maidens: 0,
                runsConceded: 29,
                wickets: 2,
                economy: 7.25,
                wides: 1,
                noBalls: 0,
              },
            ],
            fallOfWickets: [
              {
                wicketNumber: 1,
                score: 98,
                overs: '11.4',
                playerId: 'm1',
                playerName: 'R. Sharma',
                dismissalType: 'caught',
                seq: 72,
              },
            ],
            partnerships: [
              {
                wicketNumber: 1,
                batter1Id: 'm1',
                batter1Name: 'R. Sharma',
                batter2Id: 'm2',
                batter2Name: 'I. Kishan',
                runs: 98,
                balls: 70,
                isCurrent: false,
              },
            ],
            reconciliation: {
              batterRuns: 154,
              extrasTotal: 10,
              computedTotal: 164,
              matchesTotal: true,
            },
          },
          {
            inningsNumber: 2,
            status: 'live',
            battingTeam: {
              id: 't2',
              shortCode: 'BLR',
              name: 'Bengaluru Blaze',
              primaryColor: '#ef4444',
            },
            bowlingTeam: {
              id: 't1',
              shortCode: 'MUM',
              name: 'Mumbai Mariners',
              primaryColor: '#10b981',
            },
            totalRuns: 52,
            wickets: 1,
            legalBalls: 30,
            overs: '5.0',
            runRate: 10.4,
            targetRuns: 165,
            extras: { total: 4, wides: 2, noBalls: 1, byes: 1, legByes: 0 },
            batting: [
              {
                playerId: 'v1',
                name: 'V. Kohli',
                role: 'batter',
                runs: 34,
                ballsFaced: 18,
                fours: 4,
                sixes: 1,
                strikeRate: 188.89,
                status: 'batting',
                dismissalText: 'batting',
              },
            ],
            yetToBat: [
              { playerId: 'v2', name: 'G. Maxwell', role: 'all_rounder', jerseyNumber: 32 },
            ],
            bowling: [
              {
                playerId: 'm9',
                name: 'J. Bumrah',
                role: 'bowler',
                legalBalls: 12,
                overs: '2.0',
                maidens: 1,
                runsConceded: 8,
                wickets: 1,
                economy: 4.0,
                wides: 0,
                noBalls: 0,
              },
            ],
            fallOfWickets: [
              {
                wicketNumber: 1,
                score: 21,
                overs: '2.1',
                playerId: 'v0',
                playerName: 'F. du Plessis',
                dismissalType: 'bowled',
                seq: 136,
              },
            ],
            partnerships: [
              {
                wicketNumber: 2,
                batter1Id: 'v1',
                batter1Name: 'V. Kohli',
                batter2Id: 'v3',
                batter2Name: 'R. Patidar',
                runs: 31,
                balls: 17,
                isCurrent: true,
              },
            ],
            reconciliation: {
              batterRuns: 48,
              extrasTotal: 4,
              computedTotal: 52,
              matchesTotal: true,
            },
          },
        ],
      }),
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Full Scorecard' })).toBeVisible();
  await expect(
    page.locator('#section-scorecard table').first().getByText('V. Kohli'),
  ).toBeVisible();
  await expect(
    page.locator('#section-scorecard table').nth(1).getByText('J. Bumrah'),
  ).toBeVisible();
  await expect(page.getByText('Reconciled', { exact: true })).toBeVisible();
  await expect(page.getByText(/Yet to bat:/i)).toBeVisible();
  await page.locator('#section-scorecard').screenshot({
    path: path.join(phase6Dir, 'scorecard-dark-1440.png'),
  });

  // Switch to completed 1st innings tab
  await page.getByRole('tab', { name: /MUM 164\/6/i }).click();
  await expect(
    page.locator('#section-scorecard table').first().getByText('R. Sharma'),
  ).toBeVisible();
  await expect(page.getByText('c (fielder not recorded) b J. Yadav')).toBeVisible();

  // Verify no horizontal overflow at 375px mobile width (open Scorecard tab on mobile)
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole('button', { name: 'Scorecard', exact: true }).click();
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(hasOverflow).toBe(false);
  await page.locator('#section-scorecard').screenshot({
    path: path.join(phase6Dir, 'scorecard-dark-375.png'),
  });
});
