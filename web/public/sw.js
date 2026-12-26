// Real's service worker: only Web Push (no fetch handler, no offline cache; relay/build.mjs adds those for the phone
// page the relay serves, relay/src/offline-sw.js).
// Payload from the server: { title, body, agentId, kind: 'needs_input'|'done'|'test', url: './?agent=<id>' }, or a
// note's reminder: { title, body, noteId, kind: 'reminder', url: './?note=<id>' }, or a moment of the proactive layer:
// { title, body, kind: 'moment', suggestionId, agentId, url: './?suggestion=<id>' }.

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
      tag: data.suggestionId ? `suggestion-${data.suggestionId}` : data.agentId || (data.noteId && `note-${data.noteId}`) || data.kind || 'real',
      data: { url, agentId: data.agentId || null, suggestionId: data.suggestionId || null, noteId: data.noteId || null },
      icon: 'icon-192.png',
      badge: 'icon-192.png',
    }),
  );
});

// Tap: focus an open Real window and ask it to open the agent (or the note); else open a new one at its URL.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url = './', agentId = null, suggestionId = null, noteId = null } = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((c) => new URL(c.url).origin === self.location.origin && !/[?&]palette=1/.test(c.url));
      if (win) {
        if (suggestionId) win.postMessage({ type: 'open-suggestion', suggestionId });
        else if (agentId) win.postMessage({ type: 'open-agent', agentId });
        else if (noteId) win.postMessage({ type: 'open-note', noteId });
        return win.focus();
      }
      return self.clients.openWindow(new URL(url, self.registration.scope).href);
    })(),
  );
});
