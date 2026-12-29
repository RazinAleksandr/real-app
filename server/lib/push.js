// Web Push to the phone (the installed Real web app): VAPID keys and subscriptions in ORBIT_HOME/push.json.
// Payloads are encrypted for the device, so the push service (Apple, Google, Mozilla) cannot read them.
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import webpush from 'web-push';
import { ORBIT_HOME, HttpError } from './util.js';

const FILE = path.join(ORBIT_HOME, 'push.json');
const SUBJECT = 'mailto:real-app@example.com';
const MAX_SUBS = 20;
// Tests send to a local https endpoint with a self-signed certificate.
const agent = process.env.ORBIT_PUSH_INSECURE_TLS ? new https.Agent({ rejectUnauthorized: false }) : undefined;

let data = null;

function load() {
  if (data) return data;
  try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = {}; }
  if (!data.vapid?.publicKey || !data.vapid?.privateKey) {
    data.vapid = webpush.generateVAPIDKeys();
    data.subscriptions = [];
    save();
  }
  data.subscriptions ||= [];
  return data;
}

function save() {
  fs.mkdirSync(ORBIT_HOME, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export function pushInfo() {
  const d = load();
  return { publicKey: d.vapid.publicKey, subscriptions: d.subscriptions.length };
}

// `device`: the paired phone it came from (through the relay), so that removing the phone ends its notifications too.
export function subscribe(sub, label, device) {
  const endpoint = sub?.endpoint;
  if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
    throw new HttpError(400, { error: 'bad_subscription', message: 'Expected a PushSubscription with an https endpoint and keys.' });
  }
  const d = load();
  d.subscriptions = d.subscriptions.filter((s) => s.endpoint !== endpoint);
  d.subscriptions.push({ endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, label: String(label || '').slice(0, 60), ...(device ? { device } : {}), createdAt: Date.now() });
  d.subscriptions = d.subscriptions.slice(-MAX_SUBS);
  save();
  return { ok: true, subscriptions: d.subscriptions.length };
}

export function unsubscribe(endpoint) {
  const d = load();
  const before = d.subscriptions.length;
  d.subscriptions = d.subscriptions.filter((s) => s.endpoint !== endpoint);
  if (d.subscriptions.length !== before) save();
  return { ok: true, subscriptions: d.subscriptions.length };
}

// A paired phone was removed: nothing more goes to it, also before it hears of that.
export function forgetDevice(device) {
  if (!fs.existsSync(FILE)) return;
  const d = load();
  const left = d.subscriptions.filter((s) => s.device !== device);
  if (left.length === d.subscriptions.length) return;
  d.subscriptions = left;
  save();
}

// Send one payload to every subscription (or one endpoint). Gone subscriptions (404/410) are dropped.
export async function sendPush(payload, { endpoint } = {}) {
  const d = load();
  const targets = d.subscriptions.filter((s) => !endpoint || s.endpoint === endpoint);
  const body = JSON.stringify(payload);
  const gone = new Set();
  let sent = 0;
  const errors = [];
  await Promise.all(targets.map(async (s) => {
    try {
      await webpush.sendNotification(s, body, {
        TTL: 3600, urgency: 'high', topic: payload.agentId ? String(payload.agentId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) : undefined,
        vapidDetails: { subject: SUBJECT, publicKey: d.vapid.publicKey, privateKey: d.vapid.privateKey },
        agent, timeout: 10000,
      });
      sent += 1;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) gone.add(s.endpoint);
      errors.push(`${e.statusCode || e.code || 'error'} ${String(e.body || e.message).slice(0, 120)}`);
    }
  }));
  if (gone.size) {
    d.subscriptions = d.subscriptions.filter((s) => !gone.has(s.endpoint));
    save();
  }
  if (errors.length) console.error('[orbit] push failed:', errors.join('; '));
  return { sent, failed: targets.length - sent, removed: gone.size, errors };
}

export function hasSubscriptions() {
  return load().subscriptions.length > 0;
}

// Notification text for a registry notify event.
// A note's reminder: tapping it opens the note.
export function reminderPayload(note) {
  const title = note.title || String(note.text || '').trim().split('\n')[0].slice(0, 80) || 'Note';
  const body = (note.title ? note.text : '') || 'Reminder';
  return { title: `Reminder: ${title}`, body: String(body).replace(/\s+/g, ' ').trim().slice(0, 180), noteId: note.id, kind: 'reminder', url: `./?note=${encodeURIComponent(note.id)}` };
}

export function notifyPayload(ev) {
  const title = ev.kind === 'needs_input' ? `${ev.name} needs input` : `${ev.name} is done`;
  const text = (ev.kind === 'needs_input' ? ev.reply || ev.prompt : ev.reply) || '';
  return { title, body: text.replace(/\s+/g, ' ').trim().slice(0, 180), agentId: ev.agentId, kind: ev.kind, url: `./?agent=${encodeURIComponent(ev.agentId)}` };
}
