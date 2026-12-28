// People: other persons' Reals this one knows, to share chats and lists with (docs/people.md). A person is a pair of
// Reals. The one who invites opens a door for them at the relay: an address of its own (a hostId like the one phones
// use, relay/src/worker.js) with its own key, so removing one person never touches another, and nothing said at a door
// comes near the phones' code (lib/relay.js) or the HTTP API. The other one connects to it; both can talk.
//
// Inside is the relay's Noise NK session and wire (relay-wire.js). The first message proves who it is: the link's
// one-time secret, or the token the guest made when joining (kept here only as a hash). After that every message is
// { t: 'p', k: <kind>, … } for the module that asked for the kind (handle), and anything else ends the session.
//
// State: ORBIT_HOME/people.json (0600). host: we made the door { secret, key, invite, hash }; guest: we were invited
// { door, pub, token }. bye: disconnected here; kept a month so that the other Real hears it, then forgotten.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { HttpError, ORBIT_HOME, renameReplacing } from './util.js';
import { noise, nodePrims } from './noise-node.js';
import { RelayClient } from './relay-client.js';
import { decodeOffer, encodeMessage, encodeOffer, prologue, Reassembler, toB64url } from './relay-wire.js';

export const INVITE_TTL = 864e5;
const BYE_KEPT = 30 * 864e5;
const MAX_PEOPLE = 50; // invitations included
const MAX_MESSAGE = 1024 * 1024;
const PER_MINUTE = 600; // messages from one person
const AUTH_TIMEOUT = 15000;
const PING = 25000;
const EMPTY = new Uint8Array(0);

const FILE = path.join(ORBIT_HOME, 'people.json');
const random = (n) => toB64url(crypto.randomBytes(n));
const raw = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('base64url');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const doorOf = (secret) => sha(secret).slice(0, 22);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
// A name comes from the other person: no control, invisible or direction-changing characters.
export const cleanName = (s) => String(s || '').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

const LINK = /^(https?:\/\/[^/#\s]+)\/?#join=(v1\.[\w.-]+)$/;
export function parseLink(link) {
  const m = LINK.exec(String(link || '').trim());
  const offer = m && decodeOffer(m[2]);
  return offer && { relay: m[1], ...offer };
}

// ---- the door of a person we invited --------------------------------------------------------------------------

class Door {
  constructor(people, rec) {
    this.people = people;
    this.rec = rec;
    this.id = doorOf(rec.secret);
    this.sessions = new Map(); // the relay's connection id → Visit
    this.visit = null; // the one that proved to be this person
    this.online = false; // our connection to the relay
    this.tries = 0;
  }
  start() {
    this.running = true;
    const ws = (this.ws = new WebSocket(`${this.rec.relay.replace(/^http/, 'ws')}/relay/host?id=${this.id}`, { headers: { 'x-real-host-secret': this.rec.secret }, handshakeTimeout: AUTH_TIMEOUT, maxPayload: 256 * 1024 }));
    let pong = Date.now();
    ws.on('open', () => {
      this.tries = 0;
      this.online = true;
      this.pinger = setInterval(() => (Date.now() - pong > PING * 3 ? ws.terminate() : ws.send('ping')), PING);
      this.pinger.unref?.();
      this.people.changed();
    });
    ws.on('message', (d, binary) => {
      pong = Date.now();
      if (binary) {
        if (d.length < 4) return;
        const c = d.readUInt32BE(0);
        const s = this.sessions.get(c);
        if (s) s.frame(new Uint8Array(d.subarray(4)));
        else this.hangUp(c);
        return;
      }
      let m = null;
      try {
        m = JSON.parse(d.toString());
      } catch {}
      if (!Number.isInteger(m?.c)) return;
      this.sessions.get(m.c)?.end();
      if (m.t === 'open') this.sessions.set(m.c, new Visit(this, m.c));
    });
    ws.on('unexpected-response', () => ws.terminate());
    ws.on('error', () => {});
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.down();
      if (!this.running) return;
      this.retry = setTimeout(() => this.start(), Math.min(60000, 1000 * 2 ** Math.min(this.tries++, 6)) + Math.random() * 500);
      this.retry.unref?.();
    });
  }
  down() {
    clearInterval(this.pinger);
    const { ws } = this;
    this.ws = null;
    this.online = false;
    for (const s of [...this.sessions.values()]) s.end();
    ws?.terminate();
    this.people.changed();
  }
  stop() {
    this.running = false;
    clearTimeout(this.retry);
    this.down();
  }
  hangUp(c) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ t: 'close', c }));
  }
  get ready() {
    return !!this.visit;
  }
  send(msg) {
    return !!this.visit?.send(msg);
  }
}

class Visit {
  constructor(door, c) {
    this.door = door;
    this.c = c;
    this.reasm = new Reassembler(MAX_MESSAGE);
    this.timer = setTimeout(() => this.end(true), AUTH_TIMEOUT);
    this.timer.unref?.();
  }
  end(hangUp = false) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    this.door.sessions.delete(this.c);
    if (hangUp) this.door.hangUp(this.c);
    if (this.door.visit === this) {
      this.door.visit = null;
      this.door.people.left(this.door.rec);
    }
  }
  out(bytes) {
    const { ws } = this.door;
    if (ws?.readyState !== 1) return;
    const b = Buffer.allocUnsafe(bytes.length + 4);
    b.writeUInt32BE(this.c, 0);
    b.set(bytes, 4);
    ws.send(b);
  }
  frame(bytes) {
    if (this.ended) return;
    try {
      if (!this.rx) {
        const hs = noise.responder({ staticPriv: raw(this.door.rec.key), prologue: prologue(this.door.id) });
        hs.readMessage1(bytes);
        const r = hs.writeMessage2(new TextEncoder().encode(JSON.stringify({ v: 1 })));
        this.tx = r.send;
        this.rx = r.recv;
        return this.out(r.message);
      }
      const msg = this.reasm.push(this.rx.decrypt(EMPTY, bytes));
      if (!msg) return;
      if (this.door.visit !== this) this.auth(msg);
      else if (!this.door.people.take(this.door.rec, msg)) this.end(true);
    } catch {
      this.end(true);
    }
  }
  send(obj) {
    if (this.ended || !this.tx) return false;
    for (const chunk of encodeMessage(obj)) this.out(this.tx.encrypt(EMPTY, chunk));
    return true;
  }
  // 'look' says what the link is for and uses nothing up. 'pair' joins: the guest made the token, so when our answer is
  // lost the same 'pair' again finds itself in, and the link still works for one person only.
  auth(msg) {
    const { rec, people } = this.door;
    const fail = (error) => {
      this.send({ t: 'auth-fail', error });
      setTimeout(() => this.end(true), 100).unref?.();
    };
    const known = rec.hash && TOKEN.test(msg.token || '') && same(sha(msg.token), rec.hash);
    if (rec.bye) {
      if (known) setTimeout(() => people.forget(rec.id), 300); // they have heard it
      return fail('unknown_device');
    }
    if (!known) {
      if (msg.t === 'auth') return fail('unknown_device');
      if (msg.t !== 'pair' && msg.t !== 'look') return fail('auth_required');
      const inv = rec.invite;
      if (!inv || inv.exp <= people.now()) return fail('offer_expired');
      if (!same(sha(msg.secret), inv.hash)) return fail('bad_secret');
      if (msg.t === 'look') return this.send({ t: 'look', name: people.name, what: people.about(rec.id) });
      if (!TOKEN.test(msg.token || '')) return fail('bad_secret');
      Object.assign(rec, { hash: sha(msg.token), name: cleanName(msg.label) || 'Someone', since: people.now(), invite: null });
      people.save();
      people.emit('joined', rec.id);
    }
    clearTimeout(this.timer);
    this.door.visit?.end(true); // their Real connected again before the relay saw the old connection go
    this.door.visit = this;
    this.send({ t: 'auth-ok', mac: people.name });
    people.came(rec);
  }
}

// ---- the way to a person who invited us -------------------------------------------------------------------------

class Way extends RelayClient {
  constructor(people, rec, { secret, look } = {}) {
    super({
      base: rec.relay, hostId: rec.door, key: rec.pub, noise, WebSocketImpl: WebSocket,
      auth: secret ? { pair: secret, label: rec.me } : { token: rec.token },
      onState: (s, e) => this.changed(s, e),
    });
    Object.assign(this, { people, rec, looking: look });
  }
  connect() {
    super.connect();
    this.reasm = new Reassembler(MAX_MESSAGE);
  }
  send(obj) {
    if (obj.t === 'pair') return super.send(this.looking ? { t: 'look', secret: obj.secret } : { ...obj, token: this.rec.token });
    return super.send(obj);
  }
  message(m) {
    if (m.t === 'look' && this.looking) return this.looking(m);
    if (m.t === 'p' && this.state === 'ready') return void (this.people.take(this.rec, m) || this.ws?.close());
    if (m.t === 'auth-ok') {
      if (this.looking) return;
      this.auth = { token: this.rec.token };
      if (cleanName(m.mac)) this.rec.name = cleanName(m.mac);
    } else if (m.t !== 'auth-fail') return;
    super.message(m);
  }
  changed(state, error) {
    if (this.looking) return;
    const was = this.was;
    this.was = state;
    if (state === 'ready') this.people.came(this.rec);
    else if (was === 'ready') this.people.left(this.rec);
    if (state === 'failed' && error === 'unknown_device') setTimeout(() => this.people.gone(this.rec), 0);
    this.people.changed();
  }
  get ready() {
    return this.state === 'ready';
  }
}

const REFUSED = {
  offer_expired: 'This invitation was used or is too old. Ask for a new one.',
  bad_secret: 'This invitation was used or is too old. Ask for a new one.',
  unknown_device: 'This invitation was cancelled. Ask for a new one.',
};
const notLink = () => new HttpError(400, { error: 'bad_link', message: 'This is not a whole invitation link. Copy it again.' });

export class People extends EventEmitter {
  // name: what this person is called by the others. Theirs to say the first time they invite or join; never the computer's
  // name, which often holds the whole name of its owner.
  constructor({ file = FILE, now = Date.now, name = null } = {}) {
    super();
    Object.assign(this, { file, now, name, list: [], links: new Map(), kinds: new Map(), counts: new Map(), tried: new Map() });
    this.about = () => null; // what an invitation is for, for whoever looks at its link (lib/chat-share.js sets it)
  }
  // kind: the first word of `k` (chat.items → chat). fn(person id, message)
  handle(kind, fn) {
    this.kinds.set(kind, fn);
  }

  start() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.list = Array.isArray(d.people) ? d.people : [];
      if (cleanName(d.name)) this.name = cleanName(d.name);
    } catch (e) {
      // A file that does not parse is kept as it is: writing over it would lose everyone.
      if (e.code !== 'ENOENT') throw e;
    }
    this.running = true;
    this.tidy();
    for (const rec of this.list) this.open(rec);
    this.timer = setInterval(() => this.tidy(), 36e5);
    this.timer.unref?.();
  }
  stop() {
    this.running = false;
    clearInterval(this.timer);
    for (const l of this.links.values()) l.stop();
    this.links.clear();
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, name: this.name, people: this.list }, null, 1), { mode: 0o600 });
    renameReplacing(tmp, this.file);
  }
  tidy() {
    const now = this.now();
    for (const r of [...this.list]) if ((r.bye && now - r.bye > BYE_KEPT) || (r.invite && r.invite.exp <= now)) this.forget(r.id);
  }
  open(rec, secret) {
    this.links.get(rec.id)?.stop();
    const l = rec.secret ? new Door(this, rec) : new Way(this, rec, { secret });
    this.links.set(rec.id, l);
    l.start();
    return l;
  }
  changed() {
    this.emit('people');
  }

  // ---- what the links say ----
  came(rec) {
    if (rec.bye) {
      // Disconnected here while they were away. A door says so by refusing them (auth); to a door we say it.
      this.links.get(rec.id).send({ t: 'p', k: 'bye' });
      return void setTimeout(() => this.forget(rec.id), 300);
    }
    rec.seen = this.now();
    this.save();
    this.emit('online', rec.id);
    this.changed();
  }
  left(rec) {
    if (rec.bye || !this.list.includes(rec)) return;
    rec.seen = this.now();
    this.emit('offline', rec.id);
    this.changed();
  }
  // They disconnected from us.
  gone(rec) {
    if (!this.list.includes(rec)) return;
    this.forget(rec.id);
    this.emit('gone', rec.id);
  }
  // → false: not something a person may say; the session ends.
  take(rec, m) {
    const minute = Math.floor(Date.now() / 60000);
    const c = this.counts.get(rec.id);
    const n = c?.minute === minute ? c : { minute, n: 0 };
    this.counts.set(rec.id, n);
    if (++n.n > PER_MINUTE || m.t !== 'p' || typeof m.k !== 'string' || rec.bye) return false;
    if (m.k === 'bye') return this.gone(rec), true;
    const fn = this.kinds.get(m.k.split('.')[0]);
    if (!fn) return false;
    return fn(rec.id, m) !== false;
  }

  // ---- for the rest of Real ----
  get(id) {
    return this.list.find((r) => r.id === id && !r.bye) || null;
  }
  require(id) {
    const r = this.get(id);
    if (!r) throw new HttpError(404, { error: 'unknown_person', message: 'Real does not know this person any more.' });
    return r;
  }
  send(id, msg) {
    return !!this.get(id) && !!this.links.get(id)?.send({ t: 'p', ...msg });
  }
  online(id) {
    return !!this.get(id) && !!this.links.get(id)?.ready;
  }
  info() {
    return this.list.filter((r) => !r.bye).map((r) => ({
      id: r.id, name: r.name || null, since: r.since || null, seen: r.seen || null, online: this.online(r.id), invite: r.invite ? { until: r.invite.exp } : null,
      // For whoever we were invited by: is it their computer that is off, or are we not connected?
      here: r.secret ? !!this.links.get(r.id)?.online : ['ready', 'waiting', 'handshake', 'auth'].includes(this.links.get(r.id)?.state),
    }));
  }
  room() {
    if (this.list.filter((r) => !r.bye).length >= MAX_PEOPLE) throw new HttpError(409, { error: 'too_many_people', message: `Real keeps up to ${MAX_PEOPLE} people. Disconnect someone first.` });
  }
  // Said once, kept, and sent with every invitation after.
  setName(name) {
    const n = cleanName(name);
    if (n) this.name = n;
    if (!this.name) throw new HttpError(409, { error: 'name_needed', message: 'Write your name first: the other person sees who invites them.' });
    this.save();
    return this.name;
  }
  invite(relay, { ttl = INVITE_TTL, name } = {}) {
    if (!relay) throw new HttpError(400, { error: 'no_relay', message: 'No relay is set.' });
    this.room();
    this.setName(name);
    const secret = random(16);
    const rec = { id: random(9), relay, secret: random(32), key: toB64url(nodePrims.randomPriv()), invite: { hash: sha(secret), exp: this.now() + ttl } };
    this.list.push(rec);
    this.save();
    this.open(rec);
    this.changed();
    return { id: rec.id, until: rec.invite.exp, link: `${relay}/#join=${encodeOffer({ hostId: doorOf(rec.secret), key: toB64url(nodePrims.pub(raw(rec.key))), secret })}` };
  }
  // Runs a Way until `done` gives something or it fails.
  async ask(way, done, ms = 15000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const v = done();
      if (v) return v;
      if (way.state === 'failed') throw new HttpError(410, { error: way.error, message: REFUSED[way.error] || 'This invitation does not work.' });
      await new Promise((r) => setTimeout(r, 50));
    }
    const theirs = way.state === 'waiting';
    throw new HttpError(503, theirs ? { error: 'person_offline', message: 'Their computer is off or not connected. Try again when it is on.' } : { error: 'relay_offline', message: 'The relay cannot be reached now. Try again when you are online.' });
  }
  async look(link) {
    const o = parseLink(link);
    if (!o) throw notLink();
    let seen = null;
    const way = new Way(this, { relay: o.relay, door: o.hostId, pub: o.key }, { secret: o.secret, look: (m) => (seen = { name: cleanName(m.name) || 'Someone', what: m.what || null }) });
    way.start();
    try {
      return await this.ask(way, () => seen);
    } finally {
      way.stop();
    }
  }
  async join(link, name) {
    const o = parseLink(link);
    if (!o) throw notLink();
    if (this.list.some((r) => r.secret && doorOf(r.secret) === o.hostId)) throw new HttpError(400, { error: 'own_link', message: 'This is your own invitation. Send it to someone.' });
    const had = this.list.find((r) => r.door === o.hostId && !r.bye);
    if (had) return this.info().find((p) => p.id === had.id);
    this.room();
    this.setName(name);
    const rec = { id: random(9), relay: o.relay, door: o.hostId, pub: o.key, token: this.tried.get(o.hostId) || random(32), me: this.name, name: null, since: this.now() };
    // Saved before it is sent: if the answer is lost, the next start is still this person.
    this.list.push(rec);
    this.save();
    this.tried.set(o.hostId, rec.token); // no answer came: the same link again is still this person
    try {
      const way = this.open(rec, o.secret);
      await this.ask(way, () => way.ready);
    } catch (e) {
      this.forget(rec.id);
      throw e;
    }
    this.save();
    this.emit('joined', rec.id);
    return this.info().find((p) => p.id === rec.id);
  }
  // Ends everything with this person, on both sides; an invitation nobody used is just dropped.
  disconnect(id) {
    const rec = this.require(id);
    this.emit('gone', id);
    const l = this.links.get(id);
    if (rec.invite || l?.ready) {
      l?.send({ t: 'p', k: 'bye' });
      rec.bye = this.now();
      this.save();
      setTimeout(() => this.forget(id), rec.invite ? 0 : 300);
    } else {
      rec.bye = this.now();
      this.save();
    }
    this.changed();
  }
  forget(id) {
    this.links.get(id)?.stop();
    this.links.delete(id);
    this.counts.delete(id);
    this.list = this.list.filter((r) => r.id !== id);
    this.save();
    this.changed();
  }

  // /api/people… (index.js says who may ask). → undefined: no such route
  async route(m, p, body, { relay, local }) {
    const mm = /^\/api\/people(?:\/([\w-]+))?$/.exec(p);
    if (!mm) return undefined;
    const [, id] = mm;
    if (m === 'GET' && !id) return { name: this.name, people: this.info() };
    if (m === 'POST' && id === 'invite') return this.invite(relay(), { name: body.name });
    // Letting this Real into someone else's is for this computer only.
    if (m === 'POST' && (id === 'look' || id === 'join')) {
      if (!local) throw new HttpError(403, { error: 'local_only', message: 'Open the invitation in Real on your computer.' });
      return id === 'look' ? this.look(body.link) : this.join(body.link, body.name);
    }
    if (m === 'DELETE' && id) return this.disconnect(id), { ok: true };
    return undefined;
  }
}
export const people = new People();
