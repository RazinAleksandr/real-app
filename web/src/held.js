// What this window holds, for Tidy Up (server lib/tidy.js): chats in a tab or on a Wall, with unsent text, or finished
// and not looked at yet are never archived by it. The server keeps the last report, so they stay also while this window
// is closed.
import { api, ApiError } from './api.js';
import { IN_DEMO } from './lib.js';
import { getState, subscribeState, activeTabKey, wallOf, focusedSpaceId } from './state.js';

const EVERY_MS = 5 * 60e3; // a window that says nothing for a while is taken for closed when another one of its app does
const DRAFT = 'orbit.chatDraft.';
const agentOf = (key) => (key?.startsWith('agent:') ? key.slice(6) : null);

// client: this app or browser; window: this page, the same after a reload.
const idIn = (store, key) => {
  try {
    let v = store.getItem(key);
    if (!v) store.setItem(key, (v = crypto.randomUUID()));
    return v;
  } catch {
    return 'none'; // private mode
  }
};

export function heldNow(s = getState()) {
  const ids = new Set(Object.keys(s.done));
  for (const screen of [{ groups: s.groups }, ...Object.values(s.screens)]) for (const g of screen.groups || []) for (const k of g.tabs) if (agentOf(k)) ids.add(agentOf(k));
  for (const w of Object.values(s.walls)) for (const id of w.tiles) ids.add(id);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith(DRAFT) && localStorage.getItem(k).trim()) ids.add(k.slice(DRAFT.length));
    }
  } catch {}
  const viewing = new Set();
  if (document.visibilityState === 'visible') {
    if (s.isMobile && s.mobile.screen === 'agent' && s.mobile.agentId) viewing.add(s.mobile.agentId);
    if (!s.isMobile) {
      for (const g of s.groups) if (agentOf(g.active)) viewing.add(agentOf(g.active));
      if (activeTabKey(s) === 'wall') for (const id of wallOf(focusedSpaceId(s), s).tiles) viewing.add(id);
    }
  }
  return { ids: [...ids].sort(), viewing: [...viewing].sort() };
}

let sent = '';
let sentAt = 0;
let off = IN_DEMO; // also a server without Tidy Up; the demo has no server and leaves the user's own keys alone
let timer = null;

// Tell the server now if something changed (`force`: anyway). Never fails.
export async function reportHeld(force = false) {
  clearTimeout(timer);
  timer = null;
  if (off || getState().boot !== 'ready') return;
  const held = heldNow();
  const text = JSON.stringify(held);
  if (!force && text === sent && Date.now() - sentAt < EVERY_MS - 1000) return;
  sent = text;
  sentAt = Date.now();
  try {
    await api.held({ client: idIn(localStorage, 'orbit.clientId'), window: idIn(sessionStorage, 'orbit.windowId'), ...held });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) off = true;
    else sent = ''; // no connection: said again at the next change or after the wait
  }
}
export const heldSoon = () => { timer ||= setTimeout(reportHeld, 1000); };

export function startHeld() {
  let was = null;
  subscribeState(() => {
    const s = getState();
    const now = [s.boot, s.groups, s.screens, s.walls, s.done, s.mobile, s.events];
    if (was && now.every((x, i) => x === was[i])) return;
    if (was && s.events === 'open' && was[6] !== 'open') sent = ''; // the server may be a new one
    was = now;
    heldSoon();
  });
  document.addEventListener('visibilitychange', heldSoon);
  setInterval(reportHeld, EVERY_MS);
  heldSoon();
}
