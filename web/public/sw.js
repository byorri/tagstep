// Tagstep service worker: keeps the app usable during short connection drops.
// - app shell: network first, cached copy when offline
// - /assets/*: immutable, cache first
// - /files/*: images are content-addressed and never change, cache first (pasted offline images are put here by the app)
// - /api/*: never cached here; the app keeps its own drafts in IndexedDB
// a new name drops the old shell cache (old asset bundles and icons) on activation
const SHELL = 'lp-shell-v7';
const FILES = 'lp-files';
// written last by fillShell(): without it the cache holds only what was fetched since (see healShell)
const COMPLETE = '/lp-shell-complete';

async function fillShell() {
  const c = await caches.open(SHELL);
  const res = await fetch('/', { cache: 'no-cache' });
  if (!res.ok) throw new Error('App-Seite nicht geladen: ' + res.status);
  // the bundles this page starts with, so the app also opens offline right after an update
  const assets = [...new Set((await res.clone().text()).match(/\/assets\/[^"']+\.(?:js|css)/g) ?? [])];
  await c.addAll(['/icon-192.png', '/manifest.webmanifest', ...assets]);
  await c.put('/', res);
  await c.put(COMPLETE, new Response(''));
}

self.addEventListener('install', (e) => {
  e.waitUntil(fillShell().then(() => self.skipWaiting()));
});

// also after activation: the previous worker may still answer a request of the open page and so create its
// cache again; every navigation removes such a leftover. Only older ones: the next version's cache stays.
const shellVersion = (name) => Number(name.slice('lp-shell-v'.length)) || 0;
const dropOldShells = () =>
  caches
    .keys()
    .then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('lp-shell-') && shellVersion(k) < shellVersion(SHELL))
          .map((k) => caches.delete(k)),
      ),
    );

// The 0.5 worker drops every shell cache but its own on each navigation it still answers, also this one while
// the update happens. Then this cache holds only what was fetched since; it is filled again, once online.
const healShell = () =>
  caches
    .open(SHELL)
    .then((c) => c.match(COMPLETE))
    .then((hit) => hit || fillShell())
    // offline (TypeError) or the server not answering right now: the next navigation tries again
    .catch((err) => {
      if (!(err instanceof TypeError)) console.warn('Tagstep: Offline-Kopie unvollständig,', err.message);
    });

self.addEventListener('activate', (e) => {
  e.waitUntil(dropOldShells().then(() => self.clients.claim()));
});

// The copy is taken before the response goes to the page: once the page reads the body, clone() throws.
// waitUntil keeps the worker alive until the copy is stored.
// Offline and not in the cache: the same failed load the page would see without this worker, but as a
// response; a rejected respondWith() also logs "Uncaught (in promise) TypeError: Failed to fetch".
const offline = () => Response.error();

function decodedPath(url) {
  try {
    return decodeURIComponent(url.pathname);
  } catch (err) {
    // a malformed escape: the server answers it with an error, not with a page
    if (err instanceof URIError) return url.pathname;
    throw err;
  }
}

function keepCopy(e, cacheName, key, res) {
  if (!res.ok) return;
  const copy = res.clone();
  e.waitUntil(caches.open(cacheName).then((c) => c.put(key, copy)));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/files/')) {
    e.respondWith(
      caches.open(FILES).then(async (c) => {
        const hit = await c.match(url.pathname);
        if (hit) return hit;
        const res = await fetch(req).catch(offline);
        keepCopy(e, FILES, url.pathname, res);
        return res;
      }),
    );
    return;
  }
  if (url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.open(SHELL).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req).catch(offline);
        keepCopy(e, SHELL, req, res);
        return res;
      }),
    );
    return;
  }

  // the app page is stored under '/': for every navigation of the window, but never for a frame. A frame's page
  // under that key would start in place of the app offline. (The playground's sandbox.html never comes here: the
  // browser does not send the navigation of an opaque frame through a service worker; it uses its HTTP cache.)
  // /sandbox.html opened directly is not the app either, also spelled /%73andbox.html or /SANDBOX.HTML: the server
  // decodes the path, and the Windows file system ignores case; the licence texts (.txt) are opened in a tab too
  const appPage =
    req.mode === 'navigate' &&
    req.destination !== 'iframe' &&
    req.destination !== 'frame' &&
    !/(sandbox\.html|\.txt)$/.test(decodedPath(url).toLowerCase());
  if (
    appPage ||
    url.pathname === '/' ||
    url.pathname.endsWith('.webmanifest') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png')
  ) {
    const key = appPage ? '/' : req;
    e.respondWith(
      fetch(req).then(
        (res) => {
          keepCopy(e, SHELL, key, res);
          if (appPage) e.waitUntil(dropOldShells().then(healShell));
          return res;
        },
        // only this version's shell: an older one left behind would start the old app
        async () => (await (await caches.open(SHELL)).match(key)) || Response.error(),
      ),
    );
  }
});
