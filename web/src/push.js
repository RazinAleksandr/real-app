// Web Push on the phone: the service worker (public/sw.js), this device's subscription, and its state.
// Push needs a secure context (the Tailscale https address; plain LAN http has none) and, on iPhone,
// Real added to the Home Screen and opened from its icon.

import { api } from './api.js';

const swOk = () => window.isSecureContext && 'serviceWorker' in navigator;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// Register sw.js (main page only, never in fixtures mode). A tapped notification while Real is open
// arrives as {type:'open-agent', agentId} (a reminder: {type:'open-note', noteId}; a moment: {type:'open-suggestion',
// suggestionId}); with Real closed sw.js opens ./?agent=<id> (./?note=<id>, ./?suggestion=<id>) instead.
export function registerServiceWorker(onOpenAgent, onOpenNote, onOpenSuggestion) {
  if (!swOk()) return;
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'open-agent' && e.data.agentId) onOpenAgent(e.data.agentId);
    if (e.data?.type === 'open-note' && e.data.noteId) onOpenNote?.(e.data.noteId);
    if (e.data?.type === 'open-suggestion' && e.data.suggestionId) onOpenSuggestion?.(e.data.suggestionId);
  });
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
}

// { state: 'unsupported' (reason 'https' | 'browser') | 'install' | 'denied' | 'off' | 'on', sub }
export async function pushStatus() {
  if (!swOk()) return { state: 'unsupported', reason: 'https' };
  if (isIOS() && !navigator.standalone) return { state: 'install' };
  if (!('PushManager' in window) || !('Notification' in window)) return { state: 'unsupported', reason: 'browser' };
  if (Notification.permission === 'denied') return { state: 'denied' };
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && Notification.permission === 'granted' ? await reg.pushManager.getSubscription() : null;
  return { state: sub ? 'on' : 'off', sub };
}

// Call straight from the tap: iOS shows the permission prompt only for a user gesture, so
// requestPermission() comes first. publicKey: GET /api/push, loaded before the tap when possible.
export async function enablePush(publicKey) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  await navigator.serviceWorker.register('./sw.js', { scope: './' });
  await subscribeWith(await navigator.serviceWorker.ready, publicKey || (await api.push()).publicKey);
  return 'on';
}

// This device's subscription, made with this computer's key, told to it. One made with another computer's key is
// replaced: the push service refuses what this computer would send to it.
async function subscribeWith(reg, key) {
  const want = b64urlToBytes(key);
  let sub = await reg.pushManager.getSubscription();
  const has = sub?.options?.applicationServerKey;
  if (has && String(new Uint8Array(has)) !== String(want)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  await api.pushSubscribe(sub.toJSON(), deviceLabel());
}

// Notifications are on here, but the computer may not know this phone (it was paired with another one since, or its
// Real was set up anew): tell it again, once per start.
export async function renewPush() {
  if ((await pushStatus()).state !== 'on') return;
  await subscribeWith(await navigator.serviceWorker.ready, (await api.push()).publicKey);
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  if (!sub) return;
  await api.pushUnsubscribe(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

export function b64urlToBytes(s) {
  const b64 = (s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// Shown on the Mac next to the subscription.
export function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (isIOS() && /Macintosh/.test(ua))) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Browser';
}
