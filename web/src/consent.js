// Permission to send what you write, pick and record on the phone to your agents' AI services, as on the iPhone
// (ios/RealKit Consent.swift; keep the two in step): asked once, before the first such thing leaves the phone.
// `needsConsent` and `isPassive` say which messages of a relay session need it; the relay client (relay.js) holds those
// back until it is given, whatever screen they come from. Reading, pairing, notifications and marks don't need it.
// It is asked on Android (Real for Android is this page), never in the demo, which sends nothing.
import { useSyncExternalStore } from 'react';
import { IN_DEMO } from './lib.js';

// Goes up when what is sent, or the services it goes to, change: everyone is asked again.
export const CONSENT_VERSION = 2; // 2: Orbit
const KEY = 'real.aiConsent'; // one answer for every computer, outside the settings the demo keeps of its own

const asksHere = typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent || '') && import.meta.env?.MODE === 'relay';
export const consentApplies = () => asksHere;

function read() {
  try {
    return Number(localStorage.getItem(KEY)) === CONSENT_VERSION;
  } catch {
    return false;
  }
}

let snap = { allowed: !asksHere || read(), asking: false };
let waiting = null; // { promise, resolve } while the question is open
const listeners = new Set();
const onAllow = new Set();
function set(patch) {
  snap = { ...snap, ...patch };
  for (const fn of listeners) fn();
}
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const useConsent = () => useSyncExternalStore(subscribe, () => snap);

export const maySend = () => snap.allowed || IN_DEMO;

// True at once when allowed; else shows the question (ConsentSheet) and waits for the answer.
export function askToSend() {
  if (maySend()) return Promise.resolve(true);
  if (!waiting) {
    waiting = {};
    waiting.promise = new Promise((resolve) => (waiting.resolve = resolve));
    set({ asking: true });
  }
  return waiting.promise;
}

// Allow or Not Now in the question. Not Now is not remembered: the next thing to send asks again.
export function answerConsent(yes) {
  const w = waiting;
  waiting = null;
  if (yes) setConsent(true);
  set({ asking: false });
  w?.resolve(yes);
}

// The switch in About Real → AI Services: off, nothing more is sent.
export function setConsent(allowed) {
  try {
    if (allowed) localStorage.setItem(KEY, String(CONSENT_VERSION));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: for this visit only */
  }
  set({ allowed });
  if (allowed) for (const fn of onAllow) fn();
}
// What waited for the permission (a note kept on the phone) can go now.
export const whenAllowed = (fn) => onAllow.add(fn);

// → an error every caller already treats as "the user said no": no message, what was typed stays
export const notAllowed = () => Object.assign(new Error('Nothing was sent: this phone may not send to AI services yet.'), { cancelled: true });

// ---- the rules ----------------------------------------------------------------------------

const FREE = [
  // this phone's notifications; the search, which the computer does itself; a folder trusted for an agent
  /^POST \/api\/push\/(subscribe|unsubscribe|test|apns)$/,
  /^POST \/api\/agents\/search$/,
  /^POST \/api\/trust$/,
  // a chat opened, started again, taken over, stopped, its files looked up
  /^POST \/api\/agents\/[^/]+\/(seen|resume|take-over|stop|paths)$/,
  // where a note went; its file on the computer
  /^POST \/api\/notes\/[^/]+\/(work|suggested-files)$/,
  // Send Feedback: to Real's author, on the person's own Send, not to an AI
  /^POST \/api\/feedback$/,
  // Tidy Up and the archive: chats put away, brought back, deleted; which ones this page holds
  /^PUT \/api\/tidy(\/held)?$/,
  /^POST \/api\/tidy\/(snooze|archive|undo)$/,
  /^POST \/api\/archive\/(restore|delete)$/,
  // Proactive: quiet hours, a kind wanted again, answers that send nothing
  /^PUT \/api\/proactive\/quiet$/,
  /^POST \/api\/proactive\/unmute$/,
  /^POST \/api\/proactive\/moments\/[^/]+\/(later|seen|closed)$/,
];

// Does the call carry something of yours to an AI, or have the computer send it to one? The calls that don't are
// listed; anything else needs consent, so a call added later does too until it is listed here.
export function needsConsent(method, path, body) {
  if (method === 'GET' || (method === 'DELETE' && body == null)) return false; // reading and deleting carry nothing
  const p = path.split('?')[0];
  const call = `${method} ${p}`;
  if (FREE.some((re) => re.test(call))) return false;
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {}
  if (!json || typeof json !== 'object' || Array.isArray(json)) json = {};
  const has = (key) => typeof json[key] === 'string' && json[key] !== '';
  const only = (...keys) => Object.keys(json).length > 0 && Object.keys(json).every((k) => keys.includes(k));
  // a chat with nothing written yet (its name goes along in the lists Real gives an AI)
  if (call === 'POST /api/agents') return has('prompt') || has('name');
  if (/^POST \/api\/agents\/[^/]+\/branch$/.test(call)) return has('name');
  if (/^PATCH \/api\/agents\/[^/]+$/.test(call)) return !only('pinned', 'archived');
  // a note's reminder and place
  if (/^PATCH \/api\/notes\/[^/]+$/.test(call)) return !only('remindAt', 'spaceId', 'projectId', 'within');
  if (/^POST \/api\/notes\/[^/]+\/for-chat$/.test(call)) return has('text');
  if (call === 'PUT /api/proactive/level') return json.level !== 'off';
  const moment = /^POST \/api\/proactive\/moments\/[^/]+\/(yes|no|feedback)$/.exec(call)?.[1];
  if (moment === 'yes') return json.edit !== true && !has('started');
  if (moment) return json.comment != null;
  return true;
}

// What a terminal sends without anyone typing: its new size, that it has the keyboard or lost it, a swipe as the mouse
// wheel, and its own answers to the program's questions (its kind, colours, where the cursor is). Keys, pastes and taps are not.
const END = String.raw`(?:\x07|\x1b\\)`;
const PARTS = [
  String.raw`\x1b\[<6[45];\d+;\d+[Mm]`, String.raw`\x1b\[9[67];\d+;\d+M`, String.raw`\x1b\[M[\x60a][\s\S]{2}`, // the wheel: SGR, urxvt, X10
  String.raw`\x1b\[[IO]`, String.raw`\x1b\[[?>]?[\d;]*[cnt]`, String.raw`\x1b\[\??\d+;\d+(?:;\d+)?R`, String.raw`\x1b\[\??[\d;]*\$y`, String.raw`\x1b\[0\*\{`,
  String.raw`\x1b\](?:4;\d+|1\d);rgb:[0-9A-Fa-f/]+${END}`, String.raw`\x1b\][Ll]${END}`,
  String.raw`\x1bP[01]\$r[\d;:?<>= "'$|A-Za-z]{0,40}\x1b\\`, String.raw`\x1bP\d+!~[0-9A-Fa-f]*\x1b\\`,
];
const RESIZE = String.raw`\{"type":"resize","cols":\d+,"rows":\d+(?:,"refit":true)?\}`;
const PASSIVE = new RegExp(`^(?:${RESIZE}|(?:${PARTS.join('|')})+)$`);
export const isPassive = (text) => PASSIVE.test(text);
