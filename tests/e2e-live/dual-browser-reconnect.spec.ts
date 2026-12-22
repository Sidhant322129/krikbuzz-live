import { expect, test } from '@playwright/test';

async function readDisplayedSeq(page: import('@playwright/test').Page): Promise<number> {
  const txt = await page.locator('text=/seq #\\d+/i').first().textContent();
  const match = txt?.match(/seq #(\d+)/i);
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
    await expect(pageA.locator('text=/seq #\\d+/i').first()).toBeVisible({ timeout: 10_000 });
    await expect(pageB.locator('text=/seq #\\d+/i').first()).toBeVisible({ timeout: 10_000 });

    const startSeqA = await readDisplayedSeq(pageA);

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

    const finalSeqA = await readDisplayedSeq(pageA);
    const scorecard = await pageA.evaluate(async () => {
      const res = await fetch('/api/matches/demo/scorecard', { cache: 'no-store' });
      return (await res.json()) as { lastSeq: number };
    });

    expect(finalSeqA).toBeGreaterThanOrEqual(startSeqA + 6);
    expect(scorecard.lastSeq).toBeGreaterThanOrEqual(finalSeqA);
    expect(errorsA).toEqual([]);
    expect(errorsB).toEqual([]);

    await test.info().attach('reconnect-metrics', {
      body: JSON.stringify({
        startSeqA,
        missedAtLeast: seqBBeforeReconnect - startSeqA,
        seqBBeforeReconnect,
        finalSeqA,
        authoritativeLastSeq: scorecard.lastSeq,
      }),
      contentType: 'application/json',
    });
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
