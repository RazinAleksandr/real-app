// Shared lists on this computer: each list's copy (lib/shared-list.js) in ORBIT_HOME/lists/<id>.json (0600: it holds
// the list's keys), and its connection to the relay (relay/src/lists.js). A change is saved here first and sent when
// the relay answers, so nothing is lost without a network, in a restart or when a connection breaks halfway.
//
// A probe: off unless config.sharedLists is true, no page shows it, and the relay people use does not have it.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { HttpError, ORBIT_HOME, renameReplacing } from './util.js';
import { newKey } from './list-crypto.js';
import { ListError, SharedList } from './shared-list.js';

const DIR = path.join(ORBIT_HOME, 'lists');
const PING = 45000; // protocol pings: the relay's object sleeps through them, and they cost nothing
const ANSWER = 15000;
const BEAT = 864e5; // something signed at least once a day (status(): quiet)
const RETRY = [500, 1000, 2000, 5000, 15000, 30000, 60000];
// What a new connection may put right: it starts again from what we have. The others need a person.
const SOFT = new Set(['gap', 'bad_snapshot']);
const REFUSED = { invite_used: 'Someone has used this link. Ask for a new one.', invite_expired: 'This link is too old. Ask for a new one.', not_in_list: 'You are not in this list any more.', no_list: 'This list is not on the relay any more.' };

const httpError = (e) => (e instanceof ListError ? new HttpError(e.code === 'not_found' ? 404 : 400, { error: e.code, message: e.message }) : e);

class Sync {
  constructor(all, list) {
    this.all = all;
    this.list = list;
    this.file = path.join(DIR, `${list.s.id}.json`);
    this.link = 'offline'; // offline · connecting · live
    this.since = Date.now(); // of this link state
    this.refused = null;
    this.tries = 0;
    this.sending = null;
    this.acts = []; // the owner's changes waiting for the relay: { act, done, failed }
    this.n = 0;
  }
  save() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.list.s), { mode: 0o600 });
    renameReplacing(tmp, this.file);
  }
  set(link) {
    if (this.link !== link) this.since = Date.now();
    this.link = link;
  }

  start() {
    this.stopped = false;
    this.connect();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.drop();
  }
  drop() {
    const ws = this.ws;
    this.ws = null;
    clearInterval(this.pinger);
    clearTimeout(this.answer);
    this.sending = null;
    this.set('offline');
    ws?.terminate();
  }
  again() {
    this.drop();
    if (this.stopped || this.refused || this.list.s.state !== 'open') return;
    clearTimeout(this.retry);
    const wait = RETRY[Math.min(this.tries++, RETRY.length - 1)];
    this.retry = setTimeout(() => this.connect(), wait * (0.75 + Math.random() / 2));
    this.retry.unref?.();
  }

  // as: who to be at the relay; someone joining is their invitation until the relay has taken them in.
  connect(as) {
    const s = this.list.s;
    if (this.stopped || s.state !== 'open') return;
    if (s.alarm && !SOFT.has(s.alarm.kind)) return;
    s.alarm = null;
    // Joining was sent and no answer came: the relay may have taken it.
    const who = as || (s.invite && !s.joinSent ? s.invite : s.me);
    this.set('connecting');
    const url = `${s.relay.replace(/^http/, 'ws')}/relay/list/${s.id}/ws?slot=${who.id}&from=${s.head.q || -1}`;
    const ws = (this.ws = new WebSocket(url, { headers: { 'x-list-access': who.access }, handshakeTimeout: ANSWER, maxPayload: 4 * 1024 * 1024 }));
    let alive = true;
    ws.on('unexpected-response', (_req, res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        if (this.ws !== ws) return;
        let error = null;
        try {
          error = JSON.parse(body).error;
        } catch {}
        if (error === 'not_in_list' && s.invite && who === s.me) return void this.connect(s.invite); // it had not
        if (REFUSED[error]) this.refused = error;
        this.again();
        this.changed();
      });
    });
    ws.on('open', () => {
      this.pinger = setInterval(() => {
        if (!alive) return this.ws === ws && this.again();
        alive = false;
        ws.ping();
        this.beat();
      }, PING);
      this.pinger.unref?.();
    });
    ws.on('pong', () => (alive = true));
    ws.on('message', (d) => this.ws === ws && this.message(d));
    ws.on('close', (code) => {
      if (this.ws !== ws) return;
      if (code === 4403 && s.state === 'open') this.refused = 'not_in_list';
      this.again();
      this.changed();
    });
    ws.on('error', () => {}); // 'close' follows
  }

  message(data) {
    const s = this.list.s;
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return this.again();
    }
    if (m.t === 'hi') {
      // The relay is behind what it has already given us: it lost events, or shows us an old copy.
      if (m.q < s.head.q || (m.q === s.head.q && m.h !== s.head.h) || (s.pin && m.q < s.pin.q)) return this.alarm(m.q === s.head.q ? 'forked' : 'rolled_back');
      this.upTo = m.q;
      if (m.q === s.head.q) this.ready();
      return;
    }
    if (m.t === 'ev') {
      if (typeof m.raw !== 'string') return this.again();
      this.take(m.raw);
      if (this.ws && this.link !== 'live' && s.head.q >= this.upTo) this.ready();
      else this.send();
      return;
    }
    const sent = this.sending;
    if (!sent || m.n !== sent.n) return;
    clearTimeout(this.answer);
    this.sending = null;
    if (m.t === 'ok') {
      this.take(sent.raw);
      sent.act?.done();
      return this.send();
    }
    if (m.t === 'moved') {
      if (sent.act) this.acts.unshift(sent.act);
      if (m.q > s.head.q) return this.again(); // it was first with an event it has not given us
      return this.send();
    }
    if (m.error === 'needs_snapshot' && !sent.act) {
      this.list.s.needSnap = true;
      return this.send();
    }
    if (m.error === 'closed' || m.error === 'not_in_list') this.refused = 'not_in_list';
    sent.act?.failed(new HttpError(502, { error: m.error, message: 'The relay did not take this change.' }));
    this.problem = m.error;
    this.again();
    this.changed();
  }

  alarm(kind) {
    this.list.s.alarm ||= { kind, at: Date.now() };
    this.save();
    this.drop();
    this.changed();
  }
  take(raw) {
    if (!this.list.apply(raw)) {
      const { kind } = this.list.s.alarm;
      this.save();
      if (SOFT.has(kind)) this.again();
      else this.drop();
      return this.changed();
    }
    this.save();
    if (this.list.s.state !== 'open') this.drop();
    this.changed();
  }
  ready() {
    this.set('live');
    this.tries = 0;
    this.problem = null;
    this.send();
    this.changed();
  }

  // One event at a time: the next one is written on top of it.
  send() {
    const { list, ws } = this;
    const s = list.s;
    if (this.link !== 'live' || this.sending || ws?.readyState !== 1) return;
    let act = this.acts.shift() || null;
    let out;
    try {
      if (!act && list.untidy) act = { act: { tidy: true }, done() {}, failed() {} };
      out = act ? (typeof act.act === 'function' ? act.act() : list.ownerEvent(act.act)) : list.next();
    } catch (e) {
      act?.failed(e);
      return this.send();
    }
    if (!out) return;
    if (s.invite) {
      s.joinSent = true;
      this.save();
    }
    const n = (this.n += 1);
    this.sending = { n, raw: out.raw, act };
    ws.send(JSON.stringify({ t: 'add', n, ...out }));
    this.answer = setTimeout(() => {
      act?.failed(new HttpError(504, { error: 'relay_timeout', message: 'The relay did not answer. Try again.' }));
      this.again();
    }, ANSWER);
  }
  // An owner's change, or leaving: done when the relay has it.
  act(act, ms = ANSWER) {
    return new Promise((done, failed) => {
      const item = { act, done, failed };
      this.acts.push(item);
      setTimeout(() => {
        this.acts = this.acts.filter((a) => a !== item);
        failed(new HttpError(503, { error: 'relay_offline', message: 'The relay cannot be reached now. Try again when you are online.' }));
      }, ms).unref?.();
      this.send();
    });
  }
  beat(now = Date.now()) {
    const { s } = this.list;
    if (!s.invite && s.state === 'open' && !this.sending && now - (s.seen[s.me.id] || 0) > BEAT) this.act(() => this.list.seenEvent()).catch(() => {});
  }

  changed() {
    this.all.emit('list', this.list.s.id);
  }
  info() {
    return { ...this.list.status(), link: this.link, since: this.since, joining: !!this.list.s.invite, refused: this.refused, message: REFUSED[this.refused] || null, problem: this.problem || null };
  }
}

export class Lists extends EventEmitter {
  constructor() {
    super();
    this.all = new Map();
  }
  start() {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    for (const f of fs.readdirSync(DIR)) {
      if (!f.endsWith('.json')) continue;
      try {
        this.open(new SharedList(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))));
      } catch (e) {
        console.error('[orbit] shared list not read:', f, e.message);
      }
    }
  }
  stop() {
    for (const x of this.all.values()) x.stop();
  }
  open(list) {
    const x = new Sync(this, list);
    this.all.set(list.s.id, x);
    x.start();
    return x;
  }
  require(id) {
    const x = this.all.get(id);
    if (!x) throw new HttpError(404, { error: 'not_found', message: 'no such list' });
    return x;
  }

  // host: this computer at the relay ({ hostId, secret }), so the relay can count the lists it makes.
  async create({ title, name }, { relay, host }) {
    const { list, raw, slot } = SharedList.create({ title, name, relay });
    let res;
    try {
      const has = await (await fetch(`${relay}/relay/health`, { signal: AbortSignal.timeout(ANSWER) })).json();
      if (!has.lists) throw new HttpError(501, { error: 'no_lists', message: 'This relay has no shared lists.' });
      res = await fetch(`${relay}/relay/list/create`, {
        method: 'POST', signal: AbortSignal.timeout(ANSWER), headers: { 'content-type': 'application/json', 'x-real-host-id': host.hostId, 'x-real-host-secret': host.secret },
        body: JSON.stringify({ list: list.s.id, slot, raw }),
      });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(503, { error: 'relay_offline', message: 'The relay cannot be reached now. Try again when you are online.' });
    }
    if (!res.ok) throw new HttpError(res.status, { error: (await res.json().catch(() => ({}))).error || 'relay_error', message: 'The relay did not make the list.' });
    list.apply(raw);
    const x = new Sync(this, list);
    x.save();
    return this.open(list).info();
  }
  join(link, name) {
    let list;
    try {
      list = SharedList.fromInvite(link, name);
    } catch (e) {
      throw httpError(e);
    }
    const had = this.all.get(list.s.id);
    if (had && !had.refused && had.list.s.state === 'open') throw new HttpError(409, { error: 'in_list', message: 'This list is already here.' });
    had?.stop();
    new Sync(this, list).save();
    return this.open(list).info();
  }

  edit(id, item, fields, by) {
    const x = this.require(id);
    try {
      const made = x.list.edit(item, fields, by);
      x.save();
      x.send();
      x.changed();
      return x.list.items().find((i) => i.id === made) || { id: made, deleted: true };
    } catch (e) {
      throw httpError(e);
    }
  }
  mine(id) {
    const x = this.require(id);
    if (!x.list.mine) throw new HttpError(403, { error: 'not_owner', message: 'Only the person who shared the list can do this.' });
    return x;
  }
  async invite(id, ttl) {
    const x = this.mine(id);
    const seed = newKey();
    try {
      await x.act({ invite: seed, ttl });
    } catch (e) {
      throw httpError(e);
    }
    return { link: x.list.inviteLink(seed), until: x.list.roster.invites.at(-1).exp };
  }
  async remove(id, person) {
    const x = this.mine(id);
    if (person === x.list.s.me.id) throw new HttpError(400, { error: 'bad_person', message: 'Stop sharing the list instead.' });
    if (![...x.list.people(), ...x.list.roster.invites].some((p) => p.id === person)) throw new HttpError(404, { error: 'not_found', message: 'no such person' });
    await x.act({ remove: person });
    return x.info();
  }
  // The owner stops sharing; anyone else leaves.
  async leave(id) {
    const x = this.require(id);
    await x.act(() => (x.list.mine ? x.list.closeEvent() : x.list.leaveEvent()));
    return x.info();
  }

  // The API's half: /api/lists…, for this computer only (index.js checks). → undefined: no such route
  async route(m, p, body, relay) {
    const mm = /^\/api\/lists(?:\/([\w-]{22}))?(?:\/(items|people|invite|leave)(?:\/([\w-]{22}))?)?$/.exec(p);
    if (!mm) return undefined;
    const [, id, what, sub] = mm;
    if (!id) {
      if (m === 'GET') return [...this.all.values()].map((x) => x.info());
      if (m === 'POST') return body.link ? this.join(body.link, body.name) : this.create(body, relay());
    } else if (!what && m === 'GET') return { ...this.require(id).info(), items: this.require(id).list.items() };
    else if (what === 'items' && (m === 'POST') === !sub && ['POST', 'PATCH'].includes(m)) return this.edit(id, sub || null, body.fields || {}, { agent: body.agent, resolve: !!body.resolve });
    else if (what === 'invite' && m === 'POST') return this.invite(id, Number(body.ttl) || undefined);
    else if (what === 'people' && sub && m === 'DELETE') return this.remove(id, sub);
    else if (what === 'leave' && m === 'POST') return this.leave(id);
    return undefined;
  }
}
export const lists = new Lists();
