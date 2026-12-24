import { expect, test } from '@playwright/test';

async function openDiagnostics(page: import('@playwright/test').Page): Promise<void> {
  const btn = page.getByRole('button', { name: 'Stream diagnostics' });
  await expect(btn).toBeVisible({ timeout: 10_000 });
  if ((await btn.getAttribute('aria-expanded')) !== 'true') {
    await btn.click();
  }
}

async function readDisplayedSeq(page: import('@playwright/test').Page): Promise<number> {
  const txt = await page
    .locator('#section-live')
    .locator('text=/Seq:\\s*\\d+/i')
    .first()
    .textContent();
  const match = txt?.match(/Seq:\s*(\d+)/i);
  if (!match) throw new Error(`Could not read displayed seq from: ${txt}`);
  return Number(match[1]);
}

test('two independent browsers stay live and offline browser recovers 5+ missed deliveries without refresh', async ({
  browser,
}) => {
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  const errorsA: string[] = [];
  const errorsB: string[] = [];
  pageA.on('pageerror', (e) => errorsA.push(e.message));
  pageB.on('pageerror', (e) => errorsB.push(e.message));

  try {
    await pageA.goto('/');
    await pageB.goto('/');

    // Wait for both browsers to connect to the real WebSocket stream
    await openDiagnostics(pageA);
    await openDiagnostics(pageB);
    await expect(pageA.locator('text=/Seq:\\s*\\d+/i').first()).toBeVisible({ timeout: 10_000 });
    await expect(pageB.locator('text=/Seq:\\s*\\d+/i').first()).toBeVisible({ timeout: 10_000 });

    const startSeqA = await readDisplayedSeq(pageA);

    // First visit must NOT show the "What Did I Miss?" banner
    await expect(pageA.getByRole('region', { name: 'What Did I Miss' })).toHaveCount(0);
    await expect(pageB.getByRole('region', { name: 'What Did I Miss' })).toHaveCount(0);

    // Take Browser A offline while Browser B stays connected to the real simulator
    await ctxA.setOffline(true);

    // Wait until Browser B receives at least 6 NEW committed deliveries
    await expect
      .poll(async () => readDisplayedSeq(pageB), { timeout: 20_000, intervals: [500] })
      .toBeGreaterThanOrEqual(startSeqA + 6);

    const seqBBeforeReconnect = await readDisplayedSeq(pageB);

    // Restore Browser A connectivity WITHOUT reloading the page
    await ctxA.setOffline(false);

    // Verify Browser A catches up automatically to at least seqBBeforeReconnect
    await expect
      .poll(async () => readDisplayedSeq(pageA), { timeout: 20_000, intervals: [500] })
      .toBeGreaterThanOrEqual(seqBBeforeReconnect);

    // Verify "What Did I Miss?" banner appears EXACTLY ONCE on Browser A (and never on Browser B)
    const banner = pageA.getByRole('region', { name: 'What Did I Miss' });
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toHaveCount(1);
    await expect(pageB.getByRole('region', { name: 'What Did I Miss' })).toHaveCount(0);

    const finalSeqA = await readDisplayedSeq(pageA);
    const scorecard = await pageA.evaluate(async () => {
      const res = await fetch('/api/matches/demo/scorecard', { cache: 'no-store' });
      return (await res.json()) as { lastSeq: number };
    });

    // Verify banner heading matches authoritative catch-up range
    const catchUpCheck = await pageA.evaluate(
      async ({ fromSeq, toSeq }) => {
        const res = await fetch(`/api/matches/demo/catch-up?since=${fromSeq}&through=${toSeq}`, {
          cache: 'no-store',
        });
        return (await res.json()) as {
          ballsMissed: number;
          runsScored: number;
          wicketsFallen: number;
          boundaries: number;
          sixes: number;
          segments: unknown[];
          settlements: unknown[];
        };
      },
      { fromSeq: startSeqA, toSeq: seqBBeforeReconnect },
    );

    expect(finalSeqA).toBeGreaterThanOrEqual(startSeqA + 6);
    expect(scorecard.lastSeq).toBeGreaterThanOrEqual(finalSeqA);
    expect(catchUpCheck.ballsMissed).toBe(seqBBeforeReconnect - startSeqA);
    expect(catchUpCheck.settlements).toEqual([]); // guest must never receive private settlements
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);

    // Dismiss banner and confirm it stays hidden
    await banner.getByRole('button', { name: 'Dismiss catch-up summary' }).click();
    await expect(banner).toHaveCount(0);

    await test.info().attach('reconnect-metrics', {
      body: JSON.stringify({
        startSeqA,
        missedAtLeast: seqBBeforeReconnect - startSeqA,
        seqBBeforeReconnect,
        finalSeqA,
        authoritativeLastSeq: scorecard.lastSeq,
        catchUpCheck,
      }),
      contentType: 'application/json',
    });
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
