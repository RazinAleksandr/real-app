// "Enjoying Real?": an honest ask for a GitHub star, shaped like Orca's. It comes at a good moment, when a chat has just
// finished its work and you are not typing, and only after some use: 5 finished replies, an hour after the first.
// "Star on GitHub" stars the repository through your own `gh` (the server checks first whether you already did, and
// then never asks); without gh it opens the repository in the browser. "Later" (or ×) asks again after 2 days and 15
// more replies; "Don't ask again" ends it, and so does the fifth time the card shows. What's New ends with one line
// that asks the same until you star or choose "Don't ask again". The counters live in localStorage, apart for the
// fixture worlds.
import { useSyncExternalStore } from 'react';
import { api, isFixtures } from './api.js';
import { store } from './lib.js';

export const REPO_URL = 'https://github.com/RazinAleksandr/real-app';
const HOUR = 3600 * 1000;
const FIRST_ASK = 5; // finished replies before the first ask
const MIN_AGE = HOUR; // and at least an hour after the first one
const AGAIN = 15; // after Later: this many more replies
const LATER_MS = 48 * HOUR; // and two days
const MAX_ASKS = 5; // the card shows at most this many times
const QUIET_MS = 1500; // no keys for this long before the card shows

const key = () => (isFixtures() ? 'starAsk.fixtures' : 'starAsk');
// Version 2 of the counters (asks, no doubling). A stored state from before keeps turns, firstAt, done and never; a
// Later pressed then (it doubled `step` from 20 and waited 3 days) moves to the new rhythm, counted from that Later.
const OLD_FIRST = 20;
const OLD_LATER_MS = 72 * HOUR;
function migrate(v) {
  if (v.v === 2) return v;
  const out = { ...v, v: 2, asks: 0 };
  if (!v.step || v.step <= OLD_FIRST) out.next = FIRST_ASK; // never pressed Later
  else {
    out.asks = Math.round(Math.log2(v.step / OLD_FIRST)); // one Later per doubling, each after a show
    out.next = v.next - v.step + AGAIN;
    out.until = v.until ? v.until - OLD_LATER_MS + LATER_MS : 0;
  }
  delete out.step;
  return out;
}
const fresh = () => ({ v: 2, turns: 0, firstAt: 0, next: FIRST_ASK, until: 0, asks: 0, done: false });
const load = () => {
  const v = store.get(key(), null);
  return v ? { ...fresh(), ...migrate(v) } : fresh();
};
function save(patch) {
  const v = { ...load(), ...patch };
  store.set(key(), v);
  return v;
}
const isDue = (v, now) =>
  !v.done && v.asks < MAX_ASKS && v.turns >= v.next && now >= v.until && now - v.firstAt >= MIN_AGE;

// ---- the card's state ------------------------------------------------------------------------------------------
let ui = { open: false, mode: 'gh', busy: false, thanks: false };
const subs = new Set();
const set = (patch) => {
  ui = { ...ui, ...patch };
  subs.forEach((f) => f());
};
export const useStarAsk = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => ui);

let lastKeyAt = 0;
if (typeof window !== 'undefined') window.addEventListener('keydown', () => { lastKeyAt = Date.now(); }, true);

let waiting = false;
/** A chat finished its reply. canShow() says whether the page may show the card now (no dialog, not the phone). */
export function noteFinishedTurn(canShow = () => true) {
  const now = Date.now();
  const before = load();
  const v = save({ turns: before.turns + 1, firstAt: before.firstAt || now });
  if (!isDue(v, now) || ui.open || waiting) return;
  waiting = true;
  let tries = 20;
  const tick = () => {
    if (document.visibilityState !== 'visible' || !canShow() || --tries < 0) return void (waiting = false);
    if (Date.now() - lastKeyAt < QUIET_MS) return void setTimeout(tick, QUIET_MS);
    waiting = false;
    ask();
  };
  setTimeout(tick, QUIET_MS);
}

async function ask() {
  let starred = null;
  try {
    ({ starred } = await api.starStatus());
  } catch { /* unknown: offer the browser */ }
  if (starred === true) return void save({ done: true }); // already starred: never ask
  const v = load();
  if (v.done || ui.open) return;
  // A show counts, and sets the next one as Later would (the card may be left open, or the window closed under it).
  save({ asks: v.asks + 1, next: v.turns + AGAIN, until: Date.now() + LATER_MS });
  set({ open: true, mode: starred === false ? 'gh' : 'web', busy: false, thanks: false });
}

function close() {
  set({ open: false, busy: false, thanks: false });
}

/** Star with gh; if gh cannot, the button turns into "Open GitHub". */
export async function starFromCard() {
  if (ui.busy) return;
  if (ui.mode === 'web') return openRepo();
  set({ busy: true });
  let ok = false;
  try {
    ({ ok } = await api.star());
  } catch { /* fall back to the browser */ }
  if (!ok) return set({ busy: false, mode: 'web' });
  save({ done: true });
  set({ busy: false, thanks: true });
  setTimeout(close, 2500);
}

export function starLater() {
  if (ui.busy) return;
  save({ next: load().turns + AGAIN, until: Date.now() + LATER_MS });
  close();
}

export function starNever() {
  if (ui.busy) return;
  save({ done: true, never: true });
  close();
}

/** Settings → About: star now with gh, without the card. false: gh could not (offer openRepo). */
export async function starNow() {
  let ok = false;
  try {
    ({ ok } = await api.star());
  } catch { /* gh missing or signed out */ }
  if (ok) {
    save({ done: true });
    if (ui.open) close();
  }
  return ok;
}

/** What's New's last line, asked when the dialog opens: null (hidden: starred or "Don't ask again"), 'gh' (star with
 * gh) or 'web' (gh is missing or signed out: open the repository). */
export async function starLineMode() {
  if (load().done) return null;
  let starred = null;
  try {
    ({ starred } = await api.starStatus());
  } catch { /* unknown: offer the browser */ }
  if (starred === true) {
    save({ done: true });
    return null;
  }
  return load().done ? null : starred === false ? 'gh' : 'web';
}

/** The line's button, as the card's: true once starred (or the repository opened), else 'web' (gh could not). */
export async function starFromLine(mode) {
  if (mode === 'web') {
    openRepo();
    return true;
  }
  return (await starNow()) || 'web';
}

/** Help and a word to the author, also about an agent's answer that should not be there (the Microsoft Store asks for it). */
export const openSupport = () => window.open('https://real-agents.dev/support/', '_blank', 'noopener');

/** The repository in the browser (from a click: WebKit opens windows only on a user gesture). */
export function openRepo() {
  window.open(REPO_URL, '_blank', 'noopener');
  save({ done: true });
  if (ui.open) close();
}
