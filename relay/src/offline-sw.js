
// ---- added by relay/build.mjs: the phone page opens without a network (its own "No internet connection" screen, then
// it connects by itself), as an app should; Real for Android has to. Only the page's own files, from the last visit;
// everything of the user's goes through the relay's WebSocket and is never kept here.
const SHELL = __SHELL__;
const SHELL_CACHE = 'real-shell-__HASH__';

self.addEventListener('install', (event) => event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL))));
self.addEventListener('activate', (event) =>
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith('real-shell-') && n !== SHELL_CACHE).map((n) => caches.delete(n))))));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const shell = async (key) => (await caches.open(SHELL_CACHE)).match(key);
  if (request.mode === 'navigate') event.respondWith(fetch(request).catch(async () => (await shell('./')) || Response.error()));
  else if (SHELL.includes(`.${url.pathname}`)) event.respondWith(fetch(request).catch(async () => (await shell(`.${url.pathname}`)) || Response.error()));
});
