// Bump with the URLs in index.html and manifest.webmanifest on each shell release.
const VERSION = 3;
const PREFIX = 'dongwang-course-player-v';
const CACHE = PREFIX + VERSION;
const ROOT = self.registration.scope;
const urlFor = (path) => new URL(path, ROOT).href;
const ENTRY = urlFor('index.html?v=' + VERSION);
const ASSETS = new Set([
  ...['styles.css', 'id3.js', 'markdown.js', 'app.js', 'manifest.webmanifest']
    .map((path) => urlFor(path + '?v=' + VERSION)),
  urlFor('icon.svg'),
  urlFor('apple-touch-icon.png'),
]);

async function installShell() {
  // Never replace a working offline copy with a partial deployment or stale HTML.
  const response = await fetch(ENTRY, { cache: 'no-store' });
  if (!response.ok || !(await response.clone().text()).includes('src="./app.js?v=' + VERSION + '"')) {
    throw new Error('Course Player release is not ready');
  }
  const cache = await caches.open(CACHE);
  await cache.addAll([...ASSETS].map((url) => new Request(url, { cache: 'reload' })));
  await cache.put(ENTRY, response);
  await self.skipWaiting();
}

async function retireOldPlayers() {
  // This origin is shared with other sites. Keep their caches and all reading progress.
  const keys = await caches.keys();
  await Promise.all(keys.filter((key) => {
    if (!key.startsWith(PREFIX)) return false;
    const version = key.slice(PREFIX.length);
    return /^\d+$/.test(version) && Number(version) < VERSION;
  }).map((key) => caches.delete(key)));
}

self.addEventListener('install', (event) => event.waitUntil(installShell()));
self.addEventListener('activate', (event) => {
  event.waitUntil(retireOldPlayers().then(() => self.clients.claim()));
});

async function readShell(url) {
  const cache = await caches.open(CACHE);
  return (await cache.match(url)) || fetch(url, { cache: 'no-store' });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const home = url.origin + url.pathname;
  if (req.mode === 'navigate' && (home === ROOT || home === urlFor('index.html'))) {
    // A newer release link must be able to bypass this worker on its first visit.
    if (Number(url.searchParams.get('v')) > VERSION) return;
    // A late background download by a retired worker can recreate its old cache.
    event.waitUntil(retireOldPlayers());
    event.respondWith(readShell(ENTRY));
  } else if (ASSETS.has(req.url)) {
    event.respondWith(readShell(req.url));
  }
});
