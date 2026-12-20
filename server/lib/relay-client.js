// The client side of the Real relay (relay/, server/lib/relay.js), shared by the phone's web page (web/src/relay.js)
// and a Real server that reaches other machines through it (lib/machines.js). One WebSocket to the relay; a Noise NK
// handshake against the host's key from the pairing link; then the device token (or, the first time, the one-time
// secret from the link); then HTTP requests and WebSockets multiplexed inside the encrypted session (relay-wire.js).
// The relay sees only ciphertext. Plain JavaScript with no Node or browser imports: the caller passes the Noise
// implementation (noise-node.js or web/src/noise-web.js) and a WebSocket class.

import { encodeMessage, Reassembler, fromB64url, toB64, fromB64, prologue } from './relay-wire.js';

const EMPTY = new Uint8Array(0);
const te = new TextEncoder();
const FATAL = new Set(['unknown_device', 'offer_expired', 'bad_secret', 'too_many_devices', 'auth_required']);
const REQUEST_TIMEOUT = 45000;
const PING_EVERY = 20000;

export class RelayClient {
  // base: the relay's http(s) origin; hostId, key: from the offer; auth: { token } or { pair, label }
  constructor({ base, hostId, key, auth, noise, WebSocketImpl = globalThis.WebSocket, onState = () => {}, onPaired = () => {} }) {
    this.noise = noise;
    this.base = base.replace(/\/+$/, '');
    this.hostId = hostId;
    this.key = fromB64url(key);
    this.auth = auth;
    this.WS = WebSocketImpl;
    this.onState = onState;
    this.onPaired = onPaired;
    this.state = 'idle'; // idle · connecting · waiting (Mac offline) · handshake · auth · ready · failed · stopped
    this.error = null;
    this.mac = null;
    this.device = null;
    this.ws = null;
    this.attempt = 0;
    this.nextId = 1;
    this.pending = new Map(); // id → { resolve, reject, timer }
    this.sockets = new Map(); // id → RelaySocket
    this.waiters = [];
  }

  setState(state, error = this.error) {
    this.state = state;
    this.error = error;
    if (state === 'ready' || state === 'failed' || state === 'stopped') {
      for (const w of this.waiters.splice(0)) w();
    }
    this.onState(state, error);
  }

  start() {
    if (this.state !== 'idle' && this.state !== 'stopped') return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.drop('stopped');
    this.setState('stopped');
  }

  // Reconnect now (the page came back to the foreground) instead of waiting out the backoff.
  kick() {
    if (this.stopped || this.state === 'failed') return;
    if (this.state === 'ready' && this.ws?.readyState === 1) {
      this.ws.send('ping');
      return;
    }
    clearTimeout(this.retry);
    if (!this.ws) this.connect();
  }

  whenSettled(timeoutMs = 10000) {
    if (this.state === 'ready' || this.state === 'failed') return Promise.resolve(this.state);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(this.state), timeoutMs);
      this.waiters.push(() => {
        clearTimeout(t);
        resolve(this.state);
      });
    });
  }

  connect() {
    if (this.stopped) return;
    const url = `${this.base.replace(/^http/, 'ws')}/relay/client?id=${encodeURIComponent(this.hostId)}`;
    const ws = new this.WS(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.hs = null;
    this.tx = null;
    this.rx = null;
    this.reasm = new Reassembler();
    this.lastSeen = Date.now();
    this.setState('connecting');
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastSeen = Date.now();
      try {
        this.frame(ev.data);
      } catch (e) {
        this.error = `session: ${e.message}`;
        ws.close();
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.drop('closed');
      if (this.stopped || this.state === 'failed') return;
      this.attempt++;
      const wait = Math.min(15000, 400 * 2 ** Math.min(this.attempt - 1, 5)) + Math.random() * 300;
      this.setState('connecting');
      this.retry = setTimeout(() => this.connect(), wait);
    };
    ws.onerror = () => {};
    clearInterval(this.pinger);
    this.pinger = setInterval(() => {
      if (this.ws !== ws) return clearInterval(this.pinger);
      if (Date.now() - this.lastSeen > PING_EVERY * 3.5) return ws.close();
      if (ws.readyState === 1) ws.send('ping');
    }, PING_EVERY);
  }

  // The connection is gone: fail what waits on it, close the virtual sockets (their owners reconnect).
  drop(why) {
    const ws = this.ws;
    this.ws = null;
    clearInterval(this.pinger);
    if (ws) {
      ws.onmessage = ws.onclose = null;
      try {
        ws.close();
      } catch {}
    }
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(`relay: ${why}`));
      this.pending.delete(id);
    }
    for (const s of this.sockets.values()) s._closed(1006, why);
    this.sockets.clear();
  }

  frame(data) {
    if (typeof data === 'string') {
      if (data === 'pong') return;
      const m = JSON.parse(data);
      if (m.t !== 'host') return;
      if (!m.online) return this.setState('waiting');
      if (this.state === 'waiting' || this.state === 'connecting') {
        this.hs = this.noise.initiator({ remoteStatic: this.key, prologue: prologue(this.hostId) });
        this.ws.send(this.hs.writeMessage1(te.encode(JSON.stringify({ v: 1 }))));
        this.setState('handshake');
      }
      return;
    }
    const bytes = new Uint8Array(data);
    if (this.state === 'handshake') {
      const r = this.hs.readMessage2(bytes);
      this.hs = null;
      this.tx = r.send;
      this.rx = r.recv;
      this.setState('auth');
      this.send(this.auth.token ? { t: 'auth', token: this.auth.token } : { t: 'pair', secret: this.auth.pair, label: this.auth.label });
      return;
    }
    if (!this.rx) return;
    const msg = this.reasm.push(this.rx.decrypt(EMPTY, bytes));
    if (msg) this.message(msg);
  }

  send(obj) {
    if (!this.tx || this.ws?.readyState !== 1) return false;
    for (const chunk of encodeMessage(obj)) this.ws.send(this.tx.encrypt(EMPTY, chunk));
    return true;
  }

  message(m) {
    if (m.t === 'auth-ok') {
      this.attempt = 0;
      this.mac = m.mac || null;
      this.device = m.device || null;
      if (m.token) {
        this.auth = { token: m.token };
        this.onPaired({ token: m.token, device: m.device, mac: m.mac });
      }
      this.setState('ready', null);
      for (const s of this.sockets.values()) s._send(); // sockets opened while connecting
      return;
    }
    if (m.t === 'auth-fail') {
      this.setState(FATAL.has(m.error) ? 'failed' : this.state, m.error);
      if (this.state === 'failed') this.drop(m.error);
      return;
    }
    if (m.t === 'res') {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      p.resolve({ status: m.s, ct: m.ct || '', body: m.b64 != null ? fromB64(m.b64) : te.encode(m.b || '') });
      return;
    }
    const s = this.sockets.get(m.id);
    if (!s) return;
    if (m.t === 'wsopen') s._open();
    else if (m.t === 'wsm') s._message(m.b64 != null ? fromB64(m.b64).buffer : m.d);
    else if (m.t === 'wsclose') {
      this.sockets.delete(m.id);
      s._closed(m.code || 1000, '');
    }
  }

  // → { status, ct, body: Uint8Array }. Waits for the session (up to the timeout) when it is not ready yet.
  async request(method, path, { ct, body } = {}) {
    if (this.state !== 'ready') await this.whenSettled(REQUEST_TIMEOUT);
    if (this.state !== 'ready') throw new Error(this.error ? `relay: ${this.error}` : 'relay: the Mac is not reachable');
    const id = this.nextId++;
    const msg = { t: 'req', id, m: method, p: path };
    if (body != null) {
      msg.ct = ct || 'application/json';
      if (typeof body === 'string') msg.b = body;
      else msg.b64 = toB64(body instanceof Uint8Array ? body : new Uint8Array(body));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('relay: the Mac did not answer'));
      }, REQUEST_TIMEOUT);
      this.pending.set(id, { resolve, reject, timer });
      if (!this.send(msg)) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('relay: connection lost'));
      }
    });
  }

  socket(path) {
    const s = new RelaySocket(this, this.nextId++, path);
    this.sockets.set(s.id, s);
    if (this.state === 'ready') s._send();
    else {
      // Not connected now: give up after a while so the owner's own retry loop takes over.
      setTimeout(() => {
        if (s.readyState === 0 && !s.sent) {
          this.sockets.delete(s.id);
          s._closed(1006, 'not connected');
        }
      }, 12000);
    }
    return s;
  }
}

// Enough of the WebSocket interface for api.js, terminals.js and the events stream.
export class RelaySocket {
  constructor(client, id, path) {
    this.client = client;
    this.id = id;
    this.path = path;
    this.readyState = 0;
    this.binaryType = 'arraybuffer';
    this.onopen = this.onmessage = this.onclose = this.onerror = null;
    this.sent = false;
  }
  _send() {
    if (this.sent || this.readyState !== 0) return;
    this.sent = this.client.send({ t: 'wso', id: this.id, p: this.path });
  }
  _open() {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.onopen?.({ type: 'open' });
  }
  _message(data) {
    if (this.readyState === 1) this.onmessage?.({ type: 'message', data });
  }
  _closed(code, reason) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ type: 'close', code, reason, wasClean: code === 1000 });
  }
  send(data) {
    if (this.readyState !== 1) return;
    if (typeof data === 'string') this.client.send({ t: 'wsm', id: this.id, d: data });
    else this.client.send({ t: 'wsm', id: this.id, b64: toB64(data instanceof Uint8Array ? data : new Uint8Array(data.buffer || data)) });
  }
  close() {
    if (this.readyState >= 2) return;
    const wasOpen = this.readyState === 1 || this.sent;
    this.readyState = 2;
    if (wasOpen) this.client.send({ t: 'wsc', id: this.id });
    this.client.sockets.delete(this.id);
    this._closed(1000, 'closed');
  }
}
