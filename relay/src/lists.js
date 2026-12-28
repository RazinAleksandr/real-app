// Shared lists at the relay (docs/shared-lists.md): one Durable Object per list keeps its events, sealed, so a change
// arrives when its author's computer is off. The relay knows a list's id, how many people it has, when they connect and
// how much they write; never its name, people or items. It takes an event only on top of the last one and only from
// someone the owner let in; it cannot check or make one, the computers do that (server/lib/shared-list.js).
//
//   POST /relay/list/create                    x-real-host-id, x-real-host-secret: the computer that makes it (to count
//                                              its lists). { list, slot: { id, hash }, raw: the first event }
//   GET  /relay/list/<id>/ws?slot=<id>&from=N  a WebSocket for someone in the list. x-list-access: their secret (the
//                                              relay keeps its SHA-256). from: the last event they have (-1: start from
//                                              the newest snapshot).
//
// Relay → computer: {t:'hi', q, h}, then every event after `from` and each new one as {t:'ev', raw}.
// Computer → relay: {t:'add', n, raw, slot?, slots?} → {t:'ok', n, q} · {t:'moved', n, q}: someone was first, take
// theirs and try again · {t:'no', n, error}.
import { DurableObject } from 'cloudflare:workers';

const ID = /^[A-Za-z0-9_-]{22}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const DAY = 864e5;
export const LIMITS = {
  slots: 12, // people and invitations
  sockets: 10,
  event: 64 * 1024,
  snapshot: 1024 * 1024,
  log: 2000, // events since the last snapshot
  logBytes: 8 * 1024 * 1024, // and their size (LIST_LOG_BYTES)
  day: 3000, // events a day in one list
  dayBytes: 32 * 1024 * 1024,
  minute: 120, // from one person
  idle: 90 * DAY, // nobody opened it: it is deleted
  closed: 30 * DAY,
  perHost: 20, // lists made by one computer
};
// Kept outside the objects, for the probe only (LISTS_STATS): what each list's object did, whether it slept.
export const stats = new Map();
const statsOf = (id) => stats.get(id) || stats.set(id, { made: 0, requests: 0, messages: 0, sent: 0, read: 0, written: 0, ms: 0 }).get(id);

const digest = async (s) => {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return btoa(String.fromCharCode(...d)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fail = (status, error) => Response.json({ error }, { status });

// worker.js hands over everything under /relay/list/.
export async function lists(req, env, url, hostSecretOk) {
  if (!env.LISTS) return fail(404, 'no_lists');
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  if (url.pathname === '/relay/list/create') {
    if (req.method !== 'POST') return fail(405, 'post');
    if (env.LIST_CREATE && !(await env.LIST_CREATE.limit({ key: ip })).success) return fail(429, 'too_many_requests');
    const host = req.headers.get('x-real-host-id') || '';
    if (!ID.test(host) || !(await hostSecretOk(host, req.headers.get('x-real-host-secret') || ''))) return fail(403, 'forbidden');
    if (Number(req.headers.get('content-length') || Infinity) > LIMITS.event * 2) return fail(413, 'too_large');
    let b = null;
    try {
      b = await req.json();
    } catch {}
    if (!ID.test(b?.list) || !goodSlot(b.slot) || typeof b.raw !== 'string' || b.raw.length > LIMITS.event) return fail(400, 'bad_list');
    const e = bodyOf(b.raw);
    if (e?.l !== b.list || e.q !== 1 || e.p !== '' || e.k !== 'snap' || e.a !== b.slot.id) return fail(400, 'bad_list');
    const all = env.LIST_REGISTRY.get(env.LIST_REGISTRY.idFromName('all'));
    const full = await all.add(b.list, host, Number(env.MAX_LISTS) || 10000);
    if (full) return fail(full === 'exists' ? 409 : 429, full);
    const error = await env.LISTS.get(env.LISTS.idFromName(b.list)).create(b.list, b.slot, b.raw);
    if (error) return fail(409, error);
    return Response.json({ ok: true });
  }
  const m = /^\/relay\/list\/([A-Za-z0-9_-]{22})\/(ws|stats)$/.exec(url.pathname);
  if (!m) return fail(404, 'not_found');
  if (m[2] === 'stats') return env.LISTS_STATS ? Response.json(statsOf(m[1])) : fail(404, 'not_found');
  if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('expected a WebSocket', { status: 426 });
  if (env.LIST_CONNECT && !(await env.LIST_CONNECT.limit({ key: ip })).success) return fail(429, 'too_many_requests');
  return env.LISTS.get(env.LISTS.idFromName(m[1])).fetch(req);
}

const goodSlot = (s) => ID.test(s?.id) && KEY.test(s?.hash);
function bodyOf(raw) {
  try {
    return JSON.parse(raw.slice(raw.indexOf('.') + 1));
  } catch {
    return null;
  }
}

export class SharedListRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.minutes = new Map();
    this.st = env.LISTS_STATS ? statsOf(this.ctx.id.name || 'unnamed') : null;
    if (this.st) this.st.made += 1;
  }

  sql(query, ...args) {
    const c = this.ctx.storage.sql.exec(query, ...args);
    const rows = c.toArray();
    if (this.st) {
      this.st.read += c.rowsRead;
      this.st.written += c.rowsWritten;
    }
    return rows;
  }
  meta() {
    try {
      return this.sql('SELECT * FROM list')[0] || null;
    } catch {
      return null; // no such list: nothing is written for an address someone made up
    }
  }

  async create(id, slot, raw) {
    if (this.meta()) return 'exists';
    const h = await digest(raw);
    this.ctx.storage.transactionSync(() => {
      // snap: the newest snapshot; opened: the day someone last connected
      this.sql('CREATE TABLE list (id TEXT, owner TEXT, snap INTEGER, opened INTEGER, closed INTEGER)');
      this.sql('CREATE TABLE slots (id TEXT PRIMARY KEY, hash TEXT, invite INTEGER, exp INTEGER, used INTEGER) WITHOUT ROWID');
      // day, n, bytes: how much the list has got that day, with this event; since: bytes after the last snapshot
      this.sql('CREATE TABLE log (q INTEGER PRIMARY KEY, h TEXT, raw TEXT, day INTEGER, n INTEGER, bytes INTEGER, since INTEGER)');
      this.sql('INSERT INTO list VALUES (?, ?, 1, ?, 0)', id, slot.id, today());
      this.sql('INSERT INTO slots VALUES (?, ?, 0, 0, 0)', slot.id, slot.hash);
      this.sql('INSERT INTO log VALUES (1, ?, ?, ?, 1, ?, 0)', h, raw, today(), raw.length);
    });
    await this.ctx.storage.setAlarm(Date.now() + LIMITS.idle);
    return null;
  }

  async fetch(req) {
    const t0 = Date.now();
    if (this.st) this.st.requests += 1;
    const url = new URL(req.url);
    const id = url.searchParams.get('slot') || '';
    const from = Number(url.searchParams.get('from'));
    const hash = await digest(req.headers.get('x-list-access') || '');
    const list = this.meta();
    if (!list) return fail(404, 'no_list');
    const slot = this.sql('SELECT * FROM slots WHERE id = ?', id)[0];
    if (!slot || slot.hash !== hash) return fail(403, 'not_in_list');
    if (slot.used) return fail(410, 'invite_used');
    if (slot.invite && slot.exp < Date.now()) return fail(410, 'invite_expired');
    const open = this.ctx.getWebSockets().filter((w) => w.readyState === 1);
    const mine = open.filter((w) => w.deserializeAttachment()?.slot === id);
    if (mine.length > 1) mine[0].close(4001, 'replaced'); // a computer that lost its connection, more than once
    if (open.length >= LIMITS.sockets) return fail(429, 'too_many_connections');
    if (list.opened !== today()) this.sql('UPDATE list SET opened = ?', today());
    const head = this.head();
    const [outside, inside] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(inside);
    inside.serializeAttachment({ slot: id, invite: !!slot.invite });
    this.send(inside, { t: 'hi', q: head.q, h: head.h });
    const first = this.sql('SELECT q FROM log ORDER BY q LIMIT 1')[0].q;
    const start = from < 0 || from < first - 1 ? list.snap : from + 1;
    for (const e of this.sql('SELECT raw FROM log WHERE q >= ? ORDER BY q', start)) this.send(inside, { t: 'ev', raw: e.raw });
    if (this.st) this.st.ms += Date.now() - t0;
    return new Response(null, { status: 101, webSocket: outside });
  }
  head() {
    return this.sql('SELECT q, h, day, n, bytes, since FROM log ORDER BY q DESC LIMIT 1')[0];
  }
  send(ws, msg) {
    if (this.st) this.st.sent += 1;
    try {
      ws.send(JSON.stringify(msg));
    } catch {}
  }

  async webSocketMessage(ws, text) {
    const t0 = Date.now();
    if (this.st) this.st.messages += 1;
    const who = ws.deserializeAttachment();
    let m = null;
    try {
      m = typeof text === 'string' && text.length <= LIMITS.snapshot + 8192 ? JSON.parse(text) : null;
    } catch {}
    if (m?.t !== 'add' || typeof m.raw !== 'string') return ws.close(4000, 'bad message');
    const h = await digest(m.raw);
    // From here on nothing waits: what is checked is what is written.
    const r = this.add(ws, who, m, h);
    this.send(ws, { ...r, n: m.n });
    if (this.st) this.st.ms += Date.now() - t0;
  }

  add(ws, who, m, h) {
    const no = (error) => ({ t: 'no', error });
    const list = this.meta();
    const slot = list && this.sql('SELECT * FROM slots WHERE id = ?', who.slot)[0];
    if (!slot || slot.used || (slot.invite && slot.exp < Date.now())) {
      ws.close(4403, 'not in the list');
      return no('not_in_list');
    }
    const minute = Math.floor(Date.now() / 60000);
    const had = this.minutes.get(slot.id);
    const rate = had?.minute === minute ? had : { minute, n: 0 };
    this.minutes.set(slot.id, rate);
    if (++rate.n > LIMITS.minute) return no('too_fast');
    const e = bodyOf(m.raw);
    const owner = slot.id === list.owner;
    if (!e || e.l !== list.id || !Number.isSafeInteger(e.q) || typeof e.p !== 'string' || e.a !== slot.id) return no('bad_event');
    if (!!slot.invite !== (e.k === 'join') || (e.k === 'join' && !goodSlot(m.slot))) return no('bad_event');
    if ((m.slots || e.k === 'close') && !owner) return no('not_owner');
    if (m.raw.length > (e.k === 'snap' ? LIMITS.snapshot : LIMITS.event)) return no('too_large');
    const head = this.head();
    if (e.q <= head.q && this.sql('SELECT h FROM log WHERE q = ?', e.q)[0]?.h === h) return { t: 'ok', q: e.q }; // sent again: the answer was lost
    if (list.closed) return no('closed');
    if (e.q !== head.q + 1 || e.p !== head.h) return { t: 'moved', q: head.q };
    const same = head.day === today();
    const [n, bytes] = same ? [head.n + 1, head.bytes + m.raw.length] : [1, m.raw.length];
    if (n > LIMITS.day || bytes > LIMITS.dayBytes) return no('too_much_today');
    const since = e.k === 'snap' ? 0 : head.since + m.raw.length;
    if (e.k !== 'snap' && (e.q - list.snap >= LIMITS.log || since > (Number(this.env.LIST_LOG_BYTES) || LIMITS.logBytes))) return no('needs_snapshot');

    let gone = [];
    let error = null;
    this.ctx.storage.transactionSync(() => {
      if (e.k === 'join') {
        if (this.sql('SELECT id FROM slots WHERE id = ?', m.slot.id).length) return (error = 'bad_event');
        this.sql('UPDATE slots SET used = 1 WHERE id = ?', slot.id);
        this.sql('INSERT INTO slots VALUES (?, ?, 0, 0, 0)', m.slot.id, m.slot.hash);
      }
      if (m.slots) {
        const add = Array.isArray(m.slots.add) ? m.slots.add : [];
        gone = (Array.isArray(m.slots.drop) ? m.slots.drop : []).filter((id) => ID.test(id) && id !== list.owner).slice(0, 50);
        const now = this.sql('SELECT id FROM slots').map((s) => s.id).filter((id) => !gone.includes(id));
        if (!add.every((s) => goodSlot(s) && s.invite === true && Number.isSafeInteger(s.exp) && !now.includes(s.id)) || now.length + add.length > LIMITS.slots) return (error = 'too_many_people');
        for (const id of gone) this.sql('DELETE FROM slots WHERE id = ?', id);
        for (const s of add) this.sql('INSERT INTO slots VALUES (?, ?, 1, ?, 0)', s.id, s.hash, Math.min(s.exp, Date.now() + 30 * DAY));
      }
      if (e.k === 'leave') this.sql('DELETE FROM slots WHERE id = ?', (gone = [slot.id])[0]);
      this.sql('INSERT INTO log VALUES (?, ?, ?, ?, ?, ?, ?)', e.q, h, m.raw, today(), n, bytes, since);
      // A snapshot stands for all before it. The ones since the snapshot before stay, so that whoever was away for a
      // short time can still follow the chain event by event.
      if (e.k === 'snap') {
        this.sql('DELETE FROM log WHERE q < ?', list.snap);
        this.sql('UPDATE list SET snap = ?', e.q);
      }
      if (e.k === 'close') {
        this.sql('DELETE FROM log WHERE q < ?', e.q);
        this.sql('UPDATE list SET closed = ?', Date.now());
      }
    });
    if (error) return no(error);
    if (e.k === 'close') {
      this.ctx.storage.setAlarm(Date.now() + LIMITS.closed);
      this.ctx.waitUntil(this.registry().drop(list.id));
    }
    if (e.k === 'join') ws.serializeAttachment({ slot: m.slot.id, invite: false });
    for (const w of this.ctx.getWebSockets()) {
      if (w === ws || w.readyState !== 1) continue;
      if (gone.includes(w.deserializeAttachment()?.slot)) w.close(4403, 'not in the list');
      else this.send(w, { t: 'ev', raw: m.raw });
    }
    return { t: 'ok', q: e.q };
  }

  registry() {
    return this.env.LIST_REGISTRY.get(this.env.LIST_REGISTRY.idFromName('all'));
  }
  webSocketClose(ws, code) {
    try {
      ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000, 'closed');
    } catch {}
  }

  // Nobody opened it for 90 days, or its owner closed it a month ago: nothing of it stays here.
  async alarm() {
    const list = this.meta();
    if (!list) return;
    const until = list.closed ? list.closed + LIMITS.closed : (list.opened + 1) * DAY + LIMITS.idle;
    if (Date.now() < until && !this.env.LISTS_EXPIRE_NOW) return this.ctx.storage.setAlarm(until);
    for (const w of this.ctx.getWebSockets()) w.close(4404, 'deleted');
    await this.registry().drop(list.id);
    await this.ctx.storage.deleteAll();
  }
}

const today = () => Math.floor(Date.now() / DAY);

// One object for all lists: how many there are, and how many one computer made. It holds down what a stranger can make
// the relay's owner pay for.
export class ListRegistry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, host TEXT) WITHOUT ROWID');
    ctx.storage.sql.exec('CREATE INDEX IF NOT EXISTS by_host ON lists (host)');
  }
  add(id, host, max) {
    const { sql } = this.ctx.storage;
    if (sql.exec('SELECT id FROM lists WHERE id = ?', id).toArray().length) return 'exists';
    if (sql.exec('SELECT COUNT(*) AS n FROM lists WHERE host = ?', host).one().n >= LIMITS.perHost) return 'too_many_lists';
    if (sql.exec('SELECT COUNT(*) AS n FROM lists').one().n >= max) return 'relay_full';
    sql.exec('INSERT INTO lists VALUES (?, ?)', id, host);
    return null;
  }
  drop(id) {
    this.ctx.storage.sql.exec('DELETE FROM lists WHERE id = ?', id);
  }
}
