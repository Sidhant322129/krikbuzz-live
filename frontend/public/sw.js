/* global self, caches, fetch, URL */
/* Krikbuzz Live — Versioned Service Worker (B1 offline PWA + B2 push click deep-link)
 * Caches ONLY the public application shell, self-hosted fonts, and versioned static
 * JS/CSS/Scorecard chunks listed in /sw-assets.json.
 * Strictly NEVER caches /api/*, /ws, non-GET requests, or authenticated responses.
 */
const CACHE_VERSION = 'krikbuzz-shell-v5';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/fonts/dm-sans-latin-wght-normal.woff2',
  '/fonts/plus-jakarta-sans-latin-wght-normal.woff2',
];

function shouldIgnoreRequest(request) {
  if (request.method !== 'GET') return true;
  if (request.headers.has('authorization')) return true;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith('/api/')) return true;
  if (url.pathname === '/api') return true;
  if (url.pathname.startsWith('/ws')) return true;
  if (url.pathname === '/sw-assets.json') return true;
  return false;
}

async function precacheBuildAssets(cache) {
  await cache.addAll(APP_SHELL);
  try {
    const manifestRes = await fetch('/sw-assets.json', { cache: 'no-store' });
    if (!manifestRes.ok) return;
    const manifest = await manifestRes.json();
    const assets = Array.isArray(manifest.assets)
      ? manifest.assets.filter(
          (u) => typeof u === 'string' && u.startsWith('/assets/') && !u.includes('..'),
        )
      : [];
    if (assets.length > 0) {
      await Promise.allSettled(assets.map((assetUrl) => cache.add(assetUrl)));
    }
  } catch {
    // Dev mode without sw-assets.json still installs cleanly.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => precacheBuildAssets(cache))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (shouldIgnoreRequest(request)) return;

  // Navigation requests: network-first, fall back to cached app shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            void caches.open(CACHE_VERSION).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('/index.html').then((cached) => cached || caches.match('/'))),
    );
    return;
  }

  // Same-origin static assets: cache-first, populate cache on miss.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          void caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});

// Background Web Push wicket alerts (B2).
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = {
    title: 'Krikbuzz Live',
    body: 'Match update available.',
    url: '/',
    tag: 'krikbuzz-match-update',
  };
  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed.title === 'string' && typeof parsed.body === 'string') {
      data = {
        title: parsed.title,
        body: parsed.body,
        url:
          typeof parsed.url === 'string' &&
          parsed.url.startsWith('/') &&
          !parsed.url.startsWith('//')
            ? parsed.url
            : '/',
        tag: typeof parsed.tag === 'string' ? parsed.tag : 'krikbuzz-match-update',
      };
    }
  } catch {
    // Use default safe message.
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: data.tag,
      data: { url: data.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';
  const targetUrl = raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
  event.waitUntil(self.clients.openWindow(targetUrl));
});
