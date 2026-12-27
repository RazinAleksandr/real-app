// The Mac side of the Real relay (relay/): reach Real from a phone on any network, with no Tailscale, port forwarding
// or account. Real keeps one outbound WebSocket to the relay; each phone that connects gets a Noise NK session
// (lib/noise.js) keyed to this Mac's static key from the QR code, so the relay sees only ciphertext.
//
// Inside a session the phone proves itself with a device token (or, the first time, the one-time secret from the QR
// code, which gets it one), then sends HTTP requests and WebSocket frames (lib/relay-wire.js). Real replays them
// against its own server on 127.0.0.1 with a per-process secret header, so every route, check and WebSocket works
// as it does for a local page; such requests count as remote (see authorize() in index.js).
//
// State: ORBIT_HOME/relay.json (mode 0600): enabled, url (optional, else the default relay), the host secret
// (hostId = its SHA-256), this Mac's X25519 key, and paired devices (token hashes only).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import QRCode from 'qrcode';
import { ORBIT_HOME, HttpError, renameReplacing } from './util.js';
import { noise, nodePrims } from './noise-node.js';
import { encodeMessage, encodeOffer, prologue, Reassembler, toB64url } from './relay-wire.js';
import { pairingText } from './pair-text.js';

// The relay Real uses unless relay.json or ORBIT_RELAY_URL names another (a self-hosted copy of relay/).
export const DEFAULT_RELAY_URL = 'https://real-relay.real-agents.workers.dev';

const FILE = path.join(ORBIT_HOME, 'relay.json');
const OFFER_TTL = 10 * 60 * 1000;
const OFFER_TRIES = 5;
const MAX_DEVICES = 20;
const MAX_REQUESTS = 24; // in flight per phone
const MAX_SOCKETS = 24; // open WebSockets per phone
const AUTH_TIMEOUT = 15000;
const PING_EVERY = 25000;
const EMPTY = new Uint8Array(0);

// Requests that came through the relay carry this header; only this process knows it.
const INTERNAL = toB64url(crypto.randomBytes(32));
export function internalOk(value) {
  const v = String(value || '');
  return v.length === INTERNAL.length && crypto.timingSafeEqual(Buffer.from(v), Buffer.from(INTERNAL));
}

// ---- state ----------------------------------------------------------------------------------

let data = null;

function load() {
  if (data) return data;
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    data = {};
  }
  let dirty = false;
  if (!/^[A-Za-z0-9_-]{43}$/.test(data.secret || '')) {
    data.secret = toB64url(crypto.randomBytes(32));
    dirty = true;
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(data.key || '')) {
    data.key = toB64url(nodePrims.randomPriv());
    dirty = true;
  }
  data.devices = Array.isArray(data.devices) ? data.devices : [];
  data.enabled = !!data.enabled;
  if (dirty) save();
  return data;
}

function save() {
  fs.mkdirSync(ORBIT_HOME, { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameReplacing(tmp, FILE);
}

const b64urlToBytes = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const hostIdOf = (secret) => crypto.createHash('sha256').update(secret).digest('base64url').slice(0, 22);
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest();

export function relayUrl() {
  const u = process.env.ORBIT_RELAY_URL || load().url || DEFAULT_RELAY_URL;
  return u ? u.replace(/\/+$/, '') : null;
}

function keys() {
  const d = load();
  const priv = b64urlToBytes(d.key);
  return { priv, pub: toB64url(nodePrims.pub(priv)), hostId: hostIdOf(d.secret) };
}

let macName = os.hostname().replace(/\.local$/, '');
if (process.platform === 'darwin') {
  execFile('scutil', ['--get', 'ComputerName'], { timeout: 2000 }, (err, out) => {
    if (!err && out.trim()) macName = out.trim();
  });
}

// This Real as the relay knows it: its hostId, and the name other machines and phones see.
export const hostIdentity = () => ({ hostId: keys().hostId, name: macName });
// And what proves it to the relay (lib/lists.js).
export const hostCredentials = () => ({ hostId: keys().hostId, secret: load().secret });

// ---- pairing offers (the QR code) -----------------------------------------------------------

let offer = null;

function currentOffer() {
  if (!offer || offer.expiresAt <= Date.now() || offer.tries >= OFFER_TRIES) {
    offer = { secret: toB64url(crypto.randomBytes(16)), expiresAt: Date.now() + OFFER_TTL, tries: 0 };
  }
  return offer;
}

export function newOffer() {
  offer = null;
  return currentOffer();
}

// → 'ok' | 'bad_secret' | 'expired'
function redeemOffer(secret) {
  if (!offer || offer.expiresAt <= Date.now() || offer.tries >= OFFER_TRIES) return 'expired';
  const got = Buffer.from(String(secret || ''));
  const want = Buffer.from(offer.secret);
  if (got.length === want.length && crypto.timingSafeEqual(got, want)) {
    offer = null;
    return 'ok';
  }
  offer.tries += 1;
  return 'bad_secret';
}

export function pairLink() {
  const url = relayUrl();
  if (!url) return null;
  const { hostId, pub } = keys();
  return `${url}/#pair=${encodeOffer({ hostId, key: pub, secret: currentOffer().secret })}`;
}

// ---- devices --------------------------------------------------------------------------------

function cleanLabel(s) {
  const t = String(s || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
  return t || 'Phone';
}

function addDevice(label) {
  const d = load();
  if (d.devices.length >= MAX_DEVICES) return null;
  const token = toB64url(crypto.randomBytes(32));
  const device = { id: toB64url(crypto.randomBytes(6)), label: cleanLabel(label), hash: hashToken(token).toString('hex'), created: Date.now(), lastSeen: Date.now() };
  d.devices.push(device);
  save();
  return { device, token };
}

function deviceByToken(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const h = hashToken(token);
  return load().devices.find((dv) => {
    const want = Buffer.from(dv.hash, 'hex');
    return want.length === h.length && crypto.timingSafeEqual(want, h);
  }) || null;
}

let seenTimer = null;
function touch(device) {
  device.lastSeen = Date.now();
  clearTimeout(seenTimer);
  seenTimer = setTimeout(save, 2000);
  seenTimer.unref?.();
}

// ---- one phone's session --------------------------------------------------------------------

class Session {
  constructor(link, c) {
    this.link = link;
    this.c = c;
    this.stage = 'handshake';
    this.device = null;
    this.reasm = new Reassembler();
    this.requests = new Map(); // id → http.ClientRequest
    this.sockets = new Map(); // id → { ws, queue }
    this.authTimer = setTimeout(() => this.close('auth timeout'), AUTH_TIMEOUT);
    this.authTimer.unref?.();
  }

  frame(bytes) {
    if (this.closed) return;
    try {
      if (this.stage === 'handshake') {
        const { priv, hostId } = keys();
        const hs = noise.responder({ staticPriv: priv, prologue: prologue(hostId) });
        hs.readMessage1(bytes);
        const r = hs.writeMessage2(new TextEncoder().encode(JSON.stringify({ v: 1 })));
        this.tx = r.send;
        this.rx = r.recv;
        this.stage = 'auth';
        this.link.sendFrame(this.c, r.message);
        return;
      }
      const msg = this.reasm.push(this.rx.decrypt(EMPTY, bytes));
      if (msg) this.message(msg);
    } catch (e) {
      this.close(`bad frame: ${e.message}`);
    }
  }

  send(obj) {
    if (this.closed || !this.tx) return;
    for (const chunk of encodeMessage(obj)) this.link.sendFrame(this.c, this.tx.encrypt(EMPTY, chunk));
  }

  message(msg) {
    if (this.stage === 'auth') return this.auth(msg);
    if (this.stage !== 'ready') return;
    if (msg.t === 'req') return this.request(msg);
    if (msg.t === 'wso') return this.openSocket(msg);
    if (msg.t === 'wsm') return this.socketMessage(msg);
    if (msg.t === 'wsc') return this.sockets.get(msg.id)?.ws.close();
  }

  auth(msg) {
    clearTimeout(this.authTimer);
    const ok = (device, token) => {
      this.device = device;
      this.stage = 'ready';
      touch(device);
      this.send({ t: 'auth-ok', device: { id: device.id, label: device.label }, token, mac: macName });
      this.link.emit('change');
    };
    const fail = (error) => {
      this.send({ t: 'auth-fail', error });
      setTimeout(() => this.close(error), 100);
    };
    if (msg.t === 'auth') {
      const device = deviceByToken(msg.token);
      return device ? ok(device) : fail('unknown_device');
    }
    if (msg.t === 'pair') {
      const r = redeemOffer(msg.secret);
      if (r !== 'ok') return fail(r === 'expired' ? 'offer_expired' : 'bad_secret');
      const added = addDevice(msg.label);
      if (!added) return fail('too_many_devices');
      console.log(`[orbit] relay: paired "${added.device.label}"`);
      return ok(added.device, added.token);
    }
    fail('auth_required');
  }

  request(msg) {
    const reply = (s, obj) => this.send({ t: 'res', id: msg.id, s, ct: 'application/json; charset=utf-8', b: JSON.stringify(obj) });
    if (typeof msg.id !== 'number') return;
    const p = String(msg.p || '');
    const method = String(msg.m || 'GET').toUpperCase();
    if (!/^\/api\/[^\s#]*$/.test(p) || p.length > 4096 || p.includes('//')) return reply(400, { error: 'bad_path' });
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return reply(405, { error: 'method_not_allowed' });
    if (this.requests.size >= MAX_REQUESTS) return reply(429, { error: 'too_many_requests' });
    const body = msg.b64 != null ? Buffer.from(String(msg.b64), 'base64') : msg.b != null ? Buffer.from(String(msg.b)) : null;
    // x-real-device: which paired phone asks (trusted only together with INTERNAL), for its push registration.
    const headers = { host: 'relay.real', 'x-real-relay': INTERNAL, 'x-real-device': this.device.id, accept: 'application/json' };
    if (body) {
      headers['content-type'] = String(msg.ct || 'application/json');
      headers['content-length'] = body.length;
    }
    const req = http.request({ host: '127.0.0.1', port: this.link.port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        this.requests.delete(msg.id);
        const buf = Buffer.concat(chunks);
        const ct = String(res.headers['content-type'] || '');
        const text = /json|text|javascript|xml|svg/.test(ct);
        this.send({ t: 'res', id: msg.id, s: res.statusCode, ct, ...(text ? { b: buf.toString('utf8') } : { b64: buf.toString('base64') }) });
      });
    });
    req.on('error', (e) => {
      this.requests.delete(msg.id);
      reply(502, { error: 'mac_error', message: e.message });
    });
    req.setTimeout(120000, () => req.destroy(new Error('timeout')));
    this.requests.set(msg.id, req);
    req.end(body || undefined);
  }

  openSocket(msg) {
    const { id } = msg;
    const closed = (code) => this.send({ t: 'wsclose', id, code });
    if (typeof id !== 'number' || this.sockets.has(id)) return;
    let u;
    try {
      u = new URL(String(msg.p || ''), 'http://relay.real');
    } catch {
      return closed(4400);
    }
    if (u.pathname !== '/ws/events' && u.pathname !== '/ws/term') return closed(4404);
    if (this.sockets.size >= MAX_SOCKETS) return closed(4429);
    u.searchParams.delete('client'); // never a VS Code delivery channel
    u.searchParams.delete('token');
    const ws = new WebSocket(`ws://127.0.0.1:${this.link.port}${u.pathname}${u.search}`, {
      headers: { host: 'relay.real', 'x-real-relay': INTERNAL },
      perMessageDeflate: false,
    });
    const entry = { ws, queue: [] };
    this.sockets.set(id, entry);
    ws.on('open', () => {
      this.send({ t: 'wsopen', id });
      for (const m of entry.queue) ws.send(m);
      entry.queue = [];
    });
    ws.on('message', (d, isBinary) => this.send(isBinary ? { t: 'wsm', id, b64: Buffer.from(d).toString('base64') } : { t: 'wsm', id, d: d.toString() }));
    ws.on('close', (code) => {
      if (this.sockets.get(id) !== entry) return;
      this.sockets.delete(id);
      closed(code);
    });
    ws.on('unexpected-response', (_req, res) => {
      this.sockets.delete(id);
      closed(4000 + (res.statusCode || 0));
      ws.terminate();
    });
    ws.on('error', () => {});
  }

  socketMessage(msg) {
    const entry = this.sockets.get(msg.id);
    if (!entry) return;
    const out = msg.b64 != null ? Buffer.from(String(msg.b64), 'base64') : String(msg.d ?? '');
    if (entry.ws.readyState === WebSocket.OPEN) entry.ws.send(out);
    else if (entry.queue.length < 256) entry.queue.push(out);
  }

  close(why) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.authTimer);
    for (const r of this.requests.values()) r.destroy();
    for (const { ws } of this.sockets.values()) ws.terminate();
    this.requests.clear();
    this.sockets.clear();
    this.link.drop(this.c, why);
  }
}

// ---- the link to the relay ------------------------------------------------------------------

class RelayLink extends EventEmitter {
  constructor() {
    super();
    this.port = 0;
    this.ws = null;
    this.sessions = new Map();
    this.status = 'off'; // off · unconfigured · connecting · online · offline
    this.error = null;
    this.attempt = 0;
    this.timer = null;
    this.pinger = null;
    this.running = false;
  }

  start(port) {
    this.port = port || this.port;
    if (this.running) return;
    this.running = true;
    this.connect();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.teardown();
    this.setStatus('off');
  }

  setStatus(status, error = null) {
    if (this.status === status && this.error === error) return;
    this.status = status;
    this.error = error;
    this.emit('change');
  }

  connect() {
    if (!this.running) return;
    const url = relayUrl();
    if (!url) return this.setStatus('unconfigured');
    const { hostId } = keys();
    this.setStatus('connecting', this.error);
    const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/relay/host?id=${hostId}`, {
      headers: { 'x-real-host-secret': load().secret },
      perMessageDeflate: false,
      handshakeTimeout: 15000,
    });
    this.ws = ws;
    let lastPong = Date.now();
    ws.on('open', () => {
      this.attempt = 0;
      this.setStatus('online');
      console.log(`[orbit] relay: online at ${url}`);
      this.pinger = setInterval(() => {
        if (Date.now() - lastPong > PING_EVERY * 3) return ws.terminate();
        if (ws.readyState === WebSocket.OPEN) ws.send('ping');
      }, PING_EVERY);
      this.pinger.unref?.();
    });
    ws.on('message', (d, isBinary) => {
      if (!isBinary) {
        const s = d.toString();
        if (s === 'pong') return void (lastPong = Date.now());
        let m = null;
        try {
          m = JSON.parse(s);
        } catch {}
        if (m?.t === 'open' && Number.isInteger(m.c)) {
          this.sessions.get(m.c)?.close('reopened');
          this.sessions.set(m.c, new Session(this, m.c));
        } else if (m?.t === 'close' && Number.isInteger(m.c)) {
          const s2 = this.sessions.get(m.c);
          this.sessions.delete(m.c); // so close() does not echo a close back
          s2?.close('phone left');
        }
        return;
      }
      lastPong = Date.now();
      if (d.length < 4) return;
      const c = d.readUInt32BE(0);
      const s = this.sessions.get(c);
      if (s) s.frame(new Uint8Array(d.buffer, d.byteOffset + 4, d.length - 4));
      else if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'close', c }));
    });
    ws.on('unexpected-response', (_req, res) => {
      this.error = `relay answered ${res.statusCode}`;
      ws.terminate();
    });
    ws.on('error', (e) => {
      this.error = e.message;
    });
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.teardown();
      if (!this.running) return;
      this.attempt++;
      const wait = Math.min(60000, 1000 * 2 ** Math.min(this.attempt - 1, 6)) + Math.random() * 500;
      this.setStatus('offline', this.error);
      this.timer = setTimeout(() => this.connect(), wait);
      this.timer.unref?.();
    });
  }

  teardown() {
    clearInterval(this.pinger);
    const ws = this.ws;
    this.ws = null;
    for (const s of [...this.sessions.values()]) s.close('relay gone');
    this.sessions.clear();
    if (ws) ws.terminate();
    this.emit('change');
  }

  sendFrame(c, bytes) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const out = Buffer.allocUnsafe(bytes.length + 4);
    out.writeUInt32BE(c, 0);
    out.set(bytes, 4);
    ws.send(out);
  }

  // A session ended on this side: tell the relay to hang up on the phone.
  drop(c, why) {
    if (this.sessions.get(c)) {
      this.sessions.delete(c);
      if (why && !/phone left|relay gone/.test(why)) console.log(`[orbit] relay: closed a session (${why})`);
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'close', c }));
      this.emit('change');
    }
  }

  devicesOnline() {
    const on = new Set();
    for (const s of this.sessions.values()) if (s.device) on.add(s.device.id);
    return on;
  }
}

const link = new RelayLink();

// ---- API for index.js -----------------------------------------------------------------------

export function onRelayChange(fn) {
  link.on('change', fn);
}

export function relayEnabled() {
  return load().enabled;
}

export function startRelay(port) {
  if (load().enabled) link.start(port);
  else link.port = port;
}

export function stopRelay() {
  link.stop();
}

export function setRelayEnabled(enabled) {
  const d = load();
  d.enabled = !!enabled;
  save();
  if (d.enabled) {
    newOffer();
    link.start();
  } else link.stop();
  return relayInfo({ local: true });
}

// A server's first start (headless, no phone or computer paired yet): the relay goes on and the log shows the
// pairing QR, so the install ends with something to scan (docker compose logs, journalctl, orbit serve). Later starts
// print nothing; `orbit pair` makes a new code.
export async function firstStartPairing(print = console.log) {
  const d = load();
  if (d.devices.length || !relayUrl()) return false;
  if (!d.enabled) setRelayEnabled(true);
  print(await pairingText(pairLink()));
  return true;
}

let qrCache = { link: null, svg: null };

// local: the caller is a page on this Mac (only it gets the pairing link: a paired phone does not need it).
export async function relayInfo({ local = false } = {}) {
  const d = load();
  const url = relayUrl();
  const online = link.devicesOnline();
  const out = {
    enabled: d.enabled,
    url,
    status: d.enabled ? link.status : 'off',
    error: d.enabled && link.status !== 'online' ? link.error : null,
    devices: d.devices.map((dv) => ({ id: dv.id, label: dv.label, created: dv.created, lastSeen: dv.lastSeen, online: online.has(dv.id), push: !!dv.push })),
    pair: null,
  };
  if (local && d.enabled && url) {
    const l = pairLink();
    if (qrCache.link !== l) qrCache = { link: l, svg: await QRCode.toString(l, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
    out.pair = { link: l, qrSvg: qrCache.svg, expiresAt: offer.expiresAt };
  }
  return out;
}

export function revokeDevice(id) {
  const d = load();
  const i = d.devices.findIndex((dv) => dv.id === id);
  if (i < 0) throw new HttpError(404, { error: 'unknown_device' });
  const [gone] = d.devices.splice(i, 1);
  save();
  for (const s of [...link.sessions.values()]) if (s.device?.id === gone.id) s.close('revoked');
  console.log(`[orbit] relay: removed "${gone.label}"`);
  link.emit('change');
  return { ok: true };
}

// ---- notifications to the Real iPhone app ---------------------------------------------------
// The app registers its APNs device token and a key of its own (32 random bytes, kept in its Keychain). A notification
// is sealed with that key (ChaCha20-Poly1305; nonce ‖ ciphertext ‖ tag, as CryptoKit's ChaChaPoly combined form) and
// sent to the relay, which holds the APNs key and passes it to Apple. Neither sees the chat's name or text: the
// phone's Notification Service Extension opens it.

const APNS_TOKEN = /^[0-9a-f]{64,200}$/i;
const TOPIC = /^[A-Za-z0-9.-]{1,155}$/;
let pushWarned = false;

export function setDevicePush(deviceId, b) {
  const d = load();
  const dv = d.devices.find((x) => x.id === deviceId);
  if (!dv) throw new HttpError(403, { error: 'relay_only', message: 'Only the Real iPhone app, paired through the relay, can turn on its notifications.' });
  const key = Buffer.from(String(b?.key || ''), 'base64');
  if (!APNS_TOKEN.test(String(b?.token || '')) || !TOPIC.test(String(b?.topic || '')) || key.length !== 32) {
    throw new HttpError(400, { error: 'bad_push_registration', message: 'Expected an APNs device token, the app id and a 32-byte key.' });
  }
  dv.push = { token: b.token.toLowerCase(), topic: b.topic, sandbox: !!b.sandbox, key: key.toString('base64') };
  // The same iPhone paired again (its old entry still listed): one notification, not two.
  for (const o of d.devices) if (o !== dv && o.push?.token === dv.push.token) delete o.push;
  save();
  link.emit('change');
  return { ok: true };
}

export function clearDevicePush(deviceId) {
  const d = load();
  const dv = d.devices.find((x) => x.id === deviceId);
  if (dv?.push) {
    delete dv.push;
    save();
    link.emit('change');
  }
  return { ok: true };
}

export function hasPushDevices() {
  return load().devices.some((dv) => dv.push);
}

export function sealPush(keyB64, obj, nonce = crypto.randomBytes(12)) {
  const c = crypto.createCipheriv('chacha20-poly1305', Buffer.from(keyB64, 'base64'), nonce, { authTagLength: 16 });
  const ct = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]);
  return Buffer.concat([nonce, ct, c.getAuthTag()]).toString('base64');
}

// payload: { title, body, agentId, kind } (push.js notifyPayload). To every iPhone with notifications, or one device.
export async function pushToDevices(payload, { deviceId } = {}) {
  const d = load();
  const url = relayUrl();
  const targets = d.devices.filter((dv) => dv.push && (!deviceId || dv.id === deviceId));
  if (!url || !targets.length) return { sent: 0, failed: 0, removed: 0, errors: [] };
  const msg = { t: String(payload.title || 'Real').slice(0, 120), b: String(payload.body || '').slice(0, 180) };
  if (payload.agentId) msg.a = String(payload.agentId);
  if (payload.kind) msg.k = String(payload.kind);
  // which machine: a phone paired with several opens the chat on the one that sent it
  msg.h = keys().hostId;
  let sent = 0;
  const gone = new Set();
  const errors = [];
  await Promise.all(targets.map(async (dv) => {
    try {
      const res = await fetch(`${url}/relay/push?id=${keys().hostId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-host-secret': d.secret },
        body: JSON.stringify({ token: dv.push.token, topic: dv.push.topic, sandbox: dv.push.sandbox, e: sealPush(dv.push.key, msg) }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) return void (sent += 1);
      const err = await res.json().catch(() => ({}));
      if (res.status === 410) gone.add(dv.id);
      if (res.status === 501 && !pushWarned) console.error('[orbit] relay: this relay has no APNs key; iPhone notifications are off');
      if (res.status === 501) pushWarned = true;
      errors.push(`${res.status} ${err.error || ''} ${err.reason || ''}`.trim());
    } catch (e) {
      errors.push(e.message);
    }
  }));
  if (gone.size) {
    for (const dv of d.devices) if (gone.has(dv.id)) delete dv.push;
    save();
    link.emit('change');
  }
  if (errors.length && !errors.every((e) => e.startsWith('501'))) console.error('[orbit] iPhone push failed:', errors.join('; '));
  return { sent, failed: targets.length - sent, removed: gone.size, errors };
}
