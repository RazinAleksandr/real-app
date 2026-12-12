// Real's service worker: only Web Push (no fetch handler, no offline cache).
// Payload from the server: { title, body, agentId, kind: 'needs_input'|'done'|'test', url: './?agent=<id>' }, or a
// suggestion of the proactive brain: { title, body, kind: 'suggestion', suggestionId, url: './?suggestion=<id>' }.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const url = data.url || (data.agentId ? `./?agent=${encodeURIComponent(data.agentId)}` : './');
  event.waitUntil(
    self.registration.showNotification(data.title || 'Real', {
      body: data.body || '',
      tag: data.suggestionId ? `suggestion-${data.suggestionId}` : data.agentId || data.kind || 'real',
      data: { url, agentId: data.agentId || null, suggestionId: data.suggestionId || null },
      icon: 'icon-192.png',
      badge: 'icon-192.png',
    }),
  );
});

// Tap: focus an open Real window and ask it to open the agent; else open a new one at the agent's URL.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url = './', agentId = null, suggestionId = null } = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((c) => new URL(c.url).origin === self.location.origin && !/[?&]palette=1/.test(c.url));
      if (win) {
        if (suggestionId) win.postMessage({ type: 'open-suggestion', suggestionId });
        else if (agentId) win.postMessage({ type: 'open-agent', agentId });
        return win.focus();
      }
      return self.clients.openWindow(new URL(url, self.registration.scope).href);
    })(),
  );
});
