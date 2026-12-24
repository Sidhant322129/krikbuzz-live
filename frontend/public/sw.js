/* global self, caches, fetch, URL */
/* Krikbuzz Live — Versioned Service Worker (Phase 8.1 / B1)
 * Caches ONLY the public application shell and static assets.
 * Strictly NEVER caches /api/*, /ws, non-GET requests, or authenticated responses.
 */
const CACHE_VERSION = 'krikbuzz-shell-v3';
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
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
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

// Reserved hook for background Web Push wicket alerts (Phase 8.2 / B2).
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
        url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/',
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
  const targetUrl =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';
  event.waitUntil(self.clients.openWindow(targetUrl));
});
