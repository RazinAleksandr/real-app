// New feature: one small window for a large new feature, shown once. A feature is one entry in intros.json (the iPhone
// app reads the same file):
//   id · version (the release it came in) · title · text (one sentence) · image (public/intros/) · button (Try It) ·
//   action (ACTIONS in components/Intro.jsx) · clients: mac, windows, phone, web, iphone · needs (optional): what
//   the server (/api/health capabilities) or this app must have
//
// At most one per launch, only the newest, and once it was on screen it never comes back by itself. Never for someone
// new: they have the tour, and all that exists then counts as seen. It waits for a quiet moment (`quiet`, Intro.jsx).
// One window per launch, in this order: the tour, What's New, this, the star card. A launch that had one of them shows
// no other by itself. Kept on this device; nothing is sent or counted.
import { useSyncExternalStore } from 'react';
import { store as ls } from './lib.js';
import ENTRIES from './intros.json';

const START_MS = 20_000; // after the start, so it never opens over what you came for
const QUIET_MS = 4_000; // no keys and no clicks for this long

const test = globalThis.__orbitIntros; // the smoke test's { list, start, quiet }, with the fixture worlds only
const known = globalThis.localStorage ? ls.get('gettingStarted', null) !== null : true; // before the tour writes its record
let key = 'introsSeen';
let list = () => []; // what this client has now
let shown = null; // the entry on screen
let used = false; // this launch had its window
const subs = new Set();
const set = (v) => {
  shown = v;
  subs.forEach((f) => f());
};
export const useIntro = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => shown);

/** Another window of its own accord (the tour, What's New, the star card) was on screen: no intro in this launch. */
export const holdIntros = () => { used = true; };
let introduced = false;
/** This launch showed one: the star card waits for another. */
export const introShown = () => introduced;

const seen = () => ls.get(key, []);
const markSeen = (ids) => ls.set(key, [...new Set([...seen(), ...ids])]);

const later = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
/** The entries this client and its server have, the newest first (Settings → About lists them too). */
export const introsFor = (client, caps = {}, entries = ENTRIES) =>
  entries.filter((i) => i.clients.includes(client) && (!i.needs || caps?.[i.needs])).sort((a, b) => later(b.version, a.version));
export const knownIntros = () => list();

let lastInput = 0;
if (typeof window !== 'undefined') {
  for (const e of ['keydown', 'pointerdown']) window.addEventListener(e, () => { lastInput = Date.now(); }, true);
}

/** Once, after the first load. Returns what stops the wait. */
export function startIntros({ fixtures, client, caps, quiet }) {
  if (fixtures) globalThis.__orbitOpenIntro = openIntro; // for the smoke test's walk of its keys
  if (fixtures && !test) return undefined; // the demo shows none
  key = fixtures ? 'introsSeen.fixtures' : 'introsSeen';
  const t = fixtures ? test : null;
  const entries = t?.list || ENTRIES;
  list = () => introsFor(client, caps(), entries); // asked each time: an app may say what it has after the start
  if (!known && !t?.known) return void markSeen(entries.map((i) => i.id));
  const next = () => list().slice(0, 1).find((i) => !seen().includes(i.id));
  if (entries.every((i) => seen().includes(i.id))) return undefined;
  const started = Date.now();
  const timer = setInterval(() => {
    if (used) return clearInterval(timer);
    const now = Date.now();
    if (now - started < (t?.start ?? START_MS) || now - lastInput < (t?.quiet ?? QUIET_MS)) return undefined;
    if (document.visibilityState !== 'visible' || !quiet() || used) return undefined;
    const intro = next();
    if (!intro) return undefined; // nothing, or another window of Real has shown it meanwhile
    clearInterval(timer);
    openIntro(intro);
    return undefined;
  }, t ? 100 : 1000);
  return () => clearInterval(timer);
}

export function openIntro(intro) {
  used = true;
  introduced = true;
  markSeen([intro.id]); // when it opens: a window closed under it does not bring it back
  set(intro);
}
export const closeIntro = () => set(null);
