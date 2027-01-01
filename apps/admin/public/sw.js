/*
 * Helpdock's service worker: web push (M3-07, ADR 0002) and the installed
 * app's offline page (M17-06, ADR 0049).
 *
 * It caches one thing, a small offline page with its own style, script and
 * font, and answers with it only when a page load does not reach Helpdock. Hashed
 * bundles are the HTTP cache's job, and `/api` is never touched, so no ticket,
 * customer or file is ever stored on the device.
 *
 * Plain JavaScript in `public/`, so Vite serves it at `/sw.js` unhashed: a
 * service worker's URL is its identity, and a hashed name would register a new
 * worker on every build.
 */

// The suffix is a digest of the offline files, and a unit test keeps it one: a
// changed page is a changed worker, which installs again and replaces its copy.
const CACHE = 'helpdock-offline-75c3b462';
const CACHE_PREFIX = 'helpdock-';
const OFFLINE_PAGE = '/offline.html';
const OFFLINE_FILES = [OFFLINE_PAGE, '/offline.css', '/offline.js'];
// The api's own unhashed fonts. Without them the page uses the system font.
const FONT_FILES = [
  '/_hd/fonts/ibm-plex-sans-latin-400-normal.woff2',
  '/_hd/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2',
];

/** The admin's own screens. A window anywhere else may be a customer's page. */
const STAFF_AREAS = [
  '/tickets',
  '/contacts',
  '/help-center',
  '/reports',
  '/settings',
  '/search',
  '/notifications',
  '/you',
];
const OPEN_MESSAGE = 'helpdock:open';
const OPENED_MESSAGE = 'helpdock:opened';
// A phone wakes a sleeping window slowly, and a window that answers late would
// be reloaded, which loses an unsent reply (M17-07).
const OPEN_TIMEOUT_MS = 5000;

const precache = async () => {
  const cache = await caches.open(CACHE);
  // Past the HTTP cache, so a new worker never stores the old page.
  const fresh = (path) => new Request(path, { cache: 'reload' });
  await cache.addAll(OFFLINE_FILES.map(fresh));
  await Promise.allSettled(FONT_FILES.map((path) => cache.add(fresh(path))));
  await self.skipWaiting();
};

const dropOldCaches = async () => {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
      .map((name) => caches.delete(name)),
  );
  await self.clients.claim();
};

/**
 * What a reverse proxy (502 to 504) or Cloudflare (520 to 526) answers while
 * the Helpdock server behind it is down. Helpdock's own errors are not these.
 */
const isProxyOutage = ({ status }) =>
  (status >= 502 && status <= 504) || (status >= 520 && status <= 526);

const openPage = async (request) => {
  const response = await networkThenCache(request, OFFLINE_PAGE);
  if (!isProxyOutage(response)) {
    return response;
  }
  return (await caches.match(OFFLINE_PAGE, { cacheName: CACHE })) ?? response;
};

const networkThenCache = async (request, cachedPath) => {
  try {
    return await fetch(request);
  } catch (error) {
    const cached = await caches.match(cachedPath, { cacheName: CACHE });
    if (cached === undefined) {
      throw error;
    }
    return cached;
  }
};

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(dropOldCaches());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/api(\/|$)/.test(url.pathname)) {
    return;
  }

  if (request.mode === 'navigate') {
    // A redirect (OAuth, SSO) comes back as the browser's own opaque redirect.
    event.respondWith(openPage(request));
  } else if (OFFLINE_FILES.includes(url.pathname) || FONT_FILES.includes(url.pathname)) {
    event.respondWith(networkThenCache(request, url.pathname));
  }
});

const setBadge = async (count) => {
  if (!Number.isInteger(count) || count < 0) {
    return;
  }
  try {
    await (count === 0 ? self.navigator.clearAppBadge?.() : self.navigator.setAppBadge?.(count));
  } catch {
    // The number on the icon is a courtesy; the notification still shows.
  }
};

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }

  const title = typeof data.title === 'string' ? data.title : 'Helpdock';
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    tag: typeof data.tag === 'string' ? data.tag : undefined,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge.png',
    data: { url: data.url },
  };

  event.waitUntil(
    Promise.all([self.registration.showNotification(title, options), setBadge(data.badge)]),
  );
});

/** `url` when it is a path on this origin, otherwise the start page. */
const sameOriginPath = (url) => {
  if (typeof url !== 'string' || !url.startsWith('/')) {
    return '/';
  }
  // Parsed rather than matched: `//host` and `/\host` both leave the origin.
  const parsed = new URL(url, self.location.origin);
  return parsed.origin === self.location.origin && !url.startsWith('//')
    ? `${parsed.pathname}${parsed.search}${parsed.hash}`
    : '/';
};

const isStaffWindow = (client) => {
  const { origin, pathname } = new URL(client.url);
  return (
    origin === self.location.origin &&
    (pathname === '/' ||
      STAFF_AREAS.some((area) => pathname === area || pathname.startsWith(`${area}/`)))
  );
};

/** Asks the window to go there itself; false when it does not answer in time. */
const askToOpen = (client, path) =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (opened) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(opened);
    };
    const timer = setTimeout(() => finish(false), OPEN_TIMEOUT_MS);
    channel.port1.onmessage = (event) => finish(event.data?.type === OPENED_MESSAGE);
    client.postMessage({ type: OPEN_MESSAGE, url: path }, [channel.port2]);
  });

const openTicket = async (path) => {
  const windows = (
    await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  ).filter(isStaffWindow);
  const target = windows.find((client) => client.visibilityState === 'visible') ?? windows[0];
  const address = new URL(path, self.location.origin).href;

  if (target === undefined) {
    return self.clients.openWindow(address);
  }

  try {
    // Focus first, while the click still allows it.
    await target.focus();
    // A reload would lose a half-written reply, so the window is asked first.
    if (!(await askToOpen(target, path))) {
      await target.navigate(address);
    }
  } catch {
    // A window this worker does not control cannot be navigated.
    await self.clients.openWindow(address);
  }
};

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openTicket(sameOriginPath(event.notification.data?.url)));
});
