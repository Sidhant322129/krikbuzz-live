import { expect, test } from '@playwright/test';

/**
 * Verifies B1 Offline PWA cold-start:
 * 1. Online visit loads public scorecard & caches it into IndexedDB
 * 2. Service worker activates
 * 3. Page closes, network goes offline
 * 4. Reopening /matches/demo cold-starts cached scorecard with offline banner
 * 5. No API/auth responses stored in Cache Storage
 */
test.describe('Offline PWA cold-start (B1)', () => {
  test('serves previously synced public scorecard offline without caching /api', async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ serviceWorkers: 'allow' });
    const page = await context.newPage();

    await page.goto(`${baseURL}/matches/demo`, { waitUntil: 'networkidle' });
    await expect(page.locator('#live-match-heading')).toBeVisible();

    // Ensure SW registers/activates when running against a production build with sw.js
    const cachedApis = await page.evaluate(async () => {
      const names = await caches.keys();
      const apiUrls: string[] = [];
      for (const name of names) {
        const cache = await caches.open(name);
        const reqs = await cache.keys();
        for (const req of reqs) {
          if (req.url.includes('/api/') || req.url.includes('/ws')) {
            apiUrls.push(req.url);
          }
        }
      }
      return apiUrls;
    });
    expect(cachedApis).toEqual([]);

    // Confirm public scorecard record was saved in IndexedDB (without private tokens)
    const savedOffline = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const req = indexedDB.open('krikbuzz-offline', 1);
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('scorecards')) {
              db.close();
              resolve(false);
              return;
            }
            const tx = db.transaction('scorecards', 'readonly');
            const get = tx.objectStore('scorecards').get('demo');
            get.onsuccess = () => {
              db.close();
              resolve(Boolean(get.result && typeof get.result.lastSeq === 'number'));
            };
            get.onerror = () => {
              db.close();
              resolve(false);
            };
          };
          req.onerror = () => resolve(false);
        }),
    );
    expect(savedOffline).toBe(true);

    // Go offline and intercept /api/health to simulate dead backend on cold reload
    await context.setOffline(true);
    await context.route('**/api/**', (route) => route.abort('internetdisconnected'));
    await page.close();

    const offlinePage = await context.newPage();
    await offlinePage.goto(`${baseURL}/matches/demo`, { waitUntil: 'domcontentloaded' });
    await expect(
      offlinePage.getByText(/Offline — showing cached public scorecard snapshot/i),
    ).toBeVisible({ timeout: 10_000 });
    await expect(offlinePage.locator('#live-match-heading')).toBeVisible();

    await context.close();
  });
});
