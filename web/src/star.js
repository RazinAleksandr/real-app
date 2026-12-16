// "Enjoying Real?": an honest ask for a GitHub star, shaped like Orca's. It comes at a good moment, when a chat has just
// finished its work and you are not typing, and only after real use: 20 finished replies, and not on the first day.
// "Star on GitHub" stars the repository through your own `gh` (the server checks first whether you already did, and
// then never asks); without gh it opens the repository in the browser. "Later" (or ×) waits 3 days and twice as many
// replies as last time; "Don't ask again" ends it. The counters live in localStorage, apart for the fixture worlds.
import { useSyncExternalStore } from 'react';
import { api, isFixtures } from './api.js';
import { store } from './lib.js';

export const REPO_URL = 'https://github.com/RazinAleksandr/real-app';
const FIRST_ASK = 20; // finished replies before the first ask
const MIN_AGE = 24 * 3600 * 1000; // and not on the first day
const LATER_MS = 3 * 24 * 3600 * 1000;
const QUIET_MS = 1500; // no keys for this long before the card shows

const key = () => (isFixtures() ? 'starAsk.fixtures' : 'starAsk');
const load = () => ({ turns: 0, firstAt: 0, step: FIRST_ASK, next: FIRST_ASK, until: 0, done: false, ...store.get(key(), {}) });
function save(patch) {
  const v = { ...load(), ...patch };
  store.set(key(), v);
  return v;
}
const isDue = (v, now) => !v.done && v.turns >= v.next && now >= v.until && now - v.firstAt >= MIN_AGE;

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
  if (!load().done) set({ open: true, mode: starred === false ? 'gh' : 'web', busy: false, thanks: false });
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
  const v = load();
  const step = v.step * 2;
  save({ step, next: v.turns + step, until: Date.now() + LATER_MS });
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

/** Help and a word to the author, also about an agent's answer that should not be there (the Microsoft Store asks for it). */
export const openSupport = () => window.open('https://real-agents.dev/support/', '_blank', 'noopener');

/** The repository in the browser (from a click: WebKit opens windows only on a user gesture). */
export function openRepo() {
  window.open(REPO_URL, '_blank', 'noopener');
  save({ done: true });
  if (ui.open) close();
}
