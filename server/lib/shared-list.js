// One person's copy of a shared list, with no network and no files: what lib/lists.js keeps and syncs, and what the
// tests run against a relay that lies. The scheme and what it protects from: docs/shared-lists.md.
//
// A list is one chain of events. Each says the hash of the one before it, is signed by its author and is encrypted with
// the list's key. The relay takes an event only on top of the last one, so everyone has the same events in the same
// order, and the same events give the same list. Kinds:
//   edit   changes to items ("ops", each signed on its own, so a later snapshot cannot put words in anyone's mouth)
//   snap   the whole list as of the event before it; the relay drops what is older. Only the owner's may change the
//          people or the key ("epoch")
//   join   an invited person and their keys, signed with the invitation's
//   leave · seen (nothing new, still here) · close (the owner stopped sharing)
//
// An event that is not valid (not signed by someone in the list, not in its key) changes nothing, but it stays in the
// chain and is counted (skipped): it cannot stop the list. A chain that does not follow from the copy we have raises an
// alarm and the copy stays as it is.
import { ID, decodeInvite, encodeInvite, inviteIdentity, isKey, listIdOf, newId, newIdentity, newKey, open, seal, sha, sign, unseal, unwrapKey, wrapKey } from './list-crypto.js';

export const LIMITS = { people: 5, items: 500, title: 500, text: 10000, name: 60, event: 64 * 1024, snapshot: 1024 * 1024 };
export const INVITE_TTL = 7 * 864e5;
const SNAP_EVERY = 200; // events
const HASHES = 1000; // of the last events, kept to see a fork
const KEPT = 4; // versions of a text two people wrote at once
const YEAR = 366 * 864e5;
const TWO_VERSIONS = new Set(['title', 'text']);
const FIELDS = {
  title: (v) => typeof v === 'string' && v.length <= LIMITS.title,
  text: (v) => typeof v === 'string' && v.length <= LIMITS.text,
  done: (v) => typeof v === 'boolean',
  who: (v) => v === null || ID.test(v),
  due: (v) => v === null || Number.isSafeInteger(v),
  deleted: (v) => typeof v === 'boolean',
};

export class ListError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const short = (h) => h.slice(0, 22); // of a hash, where only an event we already have is told apart
const adOf = (e) => ['real-list/1/event', e.l, e.q, e.p, e.e, e.a, e.k].join('|');
// An event as it travels: "<signature>.<body>". Its hash covers both.
export const eventBody = (raw) => JSON.parse(raw.slice(raw.indexOf('.') + 1));
const eventRecord = (raw) => ({ s: raw.slice(0, raw.indexOf('.')), b: raw.slice(raw.indexOf('.') + 1) });
const person = ({ id, signPub, dhPub, name }) => ({ id, sign: signPub, dh: dhPub, ...(name !== undefined && { name }) });
const validPerson = (p) => !!p && ID.test(p.id) && isKey(p.sign) && isKey(p.dh) && typeof p.name === 'string' && p.name.length <= LIMITS.name;
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name) || 'Someone';
const access = (who, extra) => ({ id: who.id, hash: sha(who.access), ...extra });

export class SharedList {
  // s: the saved state, plain JSON. now: the clock, for tests.
  constructor(s, now = Date.now) {
    this.s = s;
    this.now = now;
    this.parsed = new Map(); // op id → its body
    for (const [id, rec] of Object.entries(s.ops)) this.parsed.set(id, JSON.parse(rec.b));
  }

  static blank(id, me, relay) {
    return {
      v: 1, id, relay, me, invite: null, pin: null, key: null, epoch: 0, head: { q: 0, h: '' }, hashes: {}, roster: null, ring: null, joins: [], left: [],
      ops: {}, heads: {}, max: 0, seen: {}, pending: [], sinceSnap: 0, needSnap: false, skipped: 0, alarm: null, state: 'open',
    };
  }

  // → { list, raw, slot }: a new list, its first event and the owner's place at the relay.
  static create({ title, name, relay }, now = Date.now) {
    const me = newIdentity();
    const list = new SharedList(SharedList.blank(listIdOf(me.signPub), me, relay), now);
    me.name = cleanName(name);
    const { raw } = list.ownerSnap({ title: String(title || '').trim().slice(0, LIMITS.title) || 'Shared list', members: [person(me)], gone: [], invites: [], rotate: true });
    return { list, raw, slot: access(me) };
  }

  // Someone with a link, before they join. invite: who they are at the relay until then.
  static fromInvite(link, name, now = Date.now) {
    const inv = decodeInvite(link);
    if (!inv) throw new ListError('bad_link', 'This is not a whole invitation link. Copy it again.');
    const me = newIdentity();
    me.name = cleanName(name);
    const s = SharedList.blank(inv.list, me, inv.relay);
    s.invite = inviteIdentity(inv.seed);
    s.pin = { q: inv.q, h: inv.h };
    return new SharedList(s, now);
  }

  // ---- people --------------------------------------------------------------------------------------------------

  get roster() {
    return this.s.roster ? JSON.parse(this.s.roster.b) : { v: 0, title: '', members: [], gone: [], invites: [] };
  }
  get joined() {
    return this.s.joins.map((r) => JSON.parse(r.b));
  }
  // In the list now: the owner's roster, who joined since, without who left.
  people() {
    return [...this.roster.members, ...this.joined.map((j) => j.m)].filter((p) => !this.s.left.includes(p.id));
  }
  everyone() {
    const r = this.roster;
    return [...r.members, ...r.gone, ...this.joined.map((j) => j.m)];
  }
  get owner() {
    return this.roster.members[0] || null;
  }
  get mine() {
    return !this.s.invite && this.owner?.id === this.s.me.id;
  }

  // ---- the chain -----------------------------------------------------------------------------------------------

  fail(kind) {
    this.s.alarm = { kind, at: this.now() };
    return false;
  }

  // One event from the relay (or our own, taken by it). → false when it does not follow from this copy: s.alarm says why.
  apply(raw) {
    const s = this.s;
    if (s.alarm) return false;
    let e;
    try {
      e = eventBody(raw);
    } catch {
      return this.fail('broken');
    }
    if (!Number.isSafeInteger(e?.q) || typeof e.p !== 'string' || e.l !== s.id) return this.fail('broken');
    const h = sha(raw);
    if (e.q <= s.head.q) return !s.hashes[e.q] || s.hashes[e.q] === short(h) ? true : this.fail('forked'); // sent twice
    const next = e.q === s.head.q + 1;
    if (next && e.p !== s.head.h) return this.fail('forked');
    if (!next && e.k !== 'snap') return this.fail('gap');
    const was = s.head;
    const valid = this.take(e, eventRecord(raw), next && !!s.roster);
    if (!valid) {
      if (s.alarm) return false;
      if (!next || !s.roster) return this.fail('bad_snapshot');
      s.skipped += 1;
    }
    s.head = { q: e.q, h };
    if (!next) s.hashes[e.q - 1] = short(e.p);
    s.hashes[e.q] = short(h);
    for (const q of Object.keys(s.hashes)) if (Number(q) <= e.q - HASHES) delete s.hashes[q];
    s.sinceSnap = valid && e.k === 'snap' ? 0 : s.sinceSnap + 1;
    s.lastBy = e.a;
    if (valid && e.k === 'snap' && e.a === s.me.id) s.needSnap = false;
    // Joined by a link that says how far the list had come: this copy must have come at least as far, the same way.
    if (s.pin && was.q < s.pin.q && s.head.q >= s.pin.q) {
      if (s.hashes[s.pin.q] !== short(s.pin.h)) return this.fail('forked');
      s.pin = null;
    }
    return true;
  }

  // follows: the event comes right after what we have (else it is a snapshot to start from). → is it valid?
  take(e, rec, follows) {
    const s = this.s;
    if (e.k === 'snap') return this.takeSnap(e, rec, follows);
    if (e.e !== s.epoch) return false;
    const invite = e.k === 'join' && this.roster.invites.find((i) => i.id === e.a);
    const author = invite || this.people().find((p) => p.id === e.a);
    if (!author || !open('event', s.id, author.sign, rec)) return false;
    const c = unseal(s.key, adOf(e), e);
    if (!c) return false;
    if (e.k === 'join') return this.takeJoin(invite, c);
    if (e.k === 'edit') {
      if (!Array.isArray(c.ops)) return false;
      const ops = c.ops.map((r) => this.checkOp(r, [author])).filter(Boolean);
      if (ops.length !== c.ops.length) return false;
      for (const o of ops) this.put(s, o);
      const ids = new Set(ops.map((o) => o.op.i));
      if (e.a === s.me.id) s.pending = s.pending.filter((r) => !ids.has(JSON.parse(r.b).i));
    } else if (e.k === 'leave') {
      if (e.a === this.owner.id) return false;
      s.left.push(e.a);
      if (e.a === s.me.id) s.state = 'left';
    } else if (e.k === 'close') {
      if (e.a !== this.owner.id) return false;
      s.state = 'closed';
    } else if (e.k !== 'seen') return false;
    s.seen[e.a] = Math.max(s.seen[e.a] || 0, Number(c.at) || 0);
    return true;
  }

  takeJoin(invite, rec) {
    const s = this.s;
    const j = open('join', s.id, invite.sign, rec);
    const last = Math.max(0, ...Object.values(s.seen)); // the latest time anyone here has signed
    if (!j || j.i !== invite.id || !validPerson(j.m) || invite.exp < last) return false;
    if (this.joined.some((x) => x.i === invite.id) || this.everyone().some((p) => p.id === j.m.id)) return false; // once
    s.joins.push(rec);
    s.seen[j.m.id] = Number(j.at) || 0;
    if (j.m.id === s.me.id) s.invite = null;
    return true;
  }

  takeSnap(e, rec, follows) {
    const s = this.s;
    // The key ring and the roster are the owner's, whoever wrote the snapshot; the owner's key is known by the list's id.
    let owner = this.owner;
    const ring = e.r;
    let key = s.key;
    let ringBody;
    try {
      ringBody = JSON.parse(ring.b);
    } catch {
      return false;
    }
    const newRing = !s.ring || ring.s !== s.ring.s || ring.b !== s.ring.b;
    if (ringBody.e !== e.e || e.e < s.epoch) return false;
    if (newRing) {
      const [mine, wrapped] = [s.me, s.invite].filter(Boolean).map((k) => [k, ringBody.w?.[k.id]]).find((x) => x[1]) || [];
      if (!mine) {
        // Not for us any more. Only the owner can say so.
        if (owner && open('ring', s.id, owner.sign, ring) && e.e > s.epoch) s.state = 'removed';
        return false;
      }
      key = unwrapKey(s.id, e.e, mine.id, mine.dh, wrapped);
      if (!key) return false;
      if (s.key && e.e === s.epoch && key !== s.key) return false;
    }
    const c = unseal(key, adOf(e), e);
    if (!c) return false;
    let roster;
    try {
      roster = JSON.parse(c.roster.b);
    } catch {
      return false;
    }
    owner = roster.members?.[0];
    if (!owner || listIdOf(owner.sign) !== s.id || !open('roster', s.id, owner.sign, c.roster) || !open('ring', s.id, owner.sign, ring)) return false;
    if (roster.e !== e.e || roster.v < this.roster.v || !roster.members.every(validPerson)) return false;
    const byOwner = e.a === owner.id;
    // While we follow the chain, only the owner changes the people or the key.
    if (follows && !byOwner && (newRing || c.roster.s !== s.roster.s || JSON.stringify(c.joins) !== JSON.stringify(s.joins) || JSON.stringify(c.left) !== JSON.stringify(s.left))) return this.wrongSnap();
    const joined = [];
    for (const r of c.joins) {
      const inv = roster.invites.find((i) => i.id === JSON.parse(r.b).i);
      const j = inv && open('join', s.id, inv.sign, r);
      if (!j || !validPerson(j.m)) return false;
      joined.push(j.m);
    }
    const left = Array.isArray(c.left) ? c.left : [];
    const now = [...roster.members, ...joined].filter((p) => !left.includes(p.id));
    const author = now.find((p) => p.id === e.a);
    if (!author || !open('event', s.id, author.sign, rec)) return false;
    const all = [...roster.members, ...roster.gone, ...joined];
    // The items, each from the ops their authors signed.
    const next = { ops: {}, heads: {} };
    const ops = new Map();
    for (const r of c.ops) {
      const o = this.checkOp(r, all);
      if (!o) return follows ? this.wrongSnap() : false;
      ops.set(o.op.i, o);
    }
    for (const [item, fields] of Object.entries(c.heads)) {
      next.heads[item] = {};
      for (const [f, ids] of Object.entries(fields)) {
        if (!(FIELDS[f] || f === 'born') || !ids.every((i) => ops.get(i)?.op.t === item && (f === 'born' ? ops.get(i).op.n : f in ops.get(i).op.f))) return false;
        next.heads[item][f] = ids;
        for (const i of ids) next.ops[i] = ops.get(i).rec;
      }
    }
    if (follows) {
      // We saw everything it stands for: it must say the same. If it does not, ours is written again for the others.
      this.trim(s);
      if (digest(next) !== digest(s)) this.wrongSnap();
    } else {
      // The last events we know are in its history too, else the relay has shown us and them two different lists.
      if (s.head.q && c.hashes[s.head.q] && c.hashes[s.head.q] !== short(s.head.h)) return this.fail('forked');
      if (s.pin && e.q > s.pin.q) {
        if (c.hashes[s.pin.q] && c.hashes[s.pin.q] !== short(s.pin.h)) return this.fail('forked');
        s.pin = null;
      }
      Object.assign(s, next, { max: Number(c.max) || 0, seen: c.seen || {} });
      this.parsed = new Map([...ops].map(([id, o]) => [id, o.op]));
      s.hashes = c.hashes;
    }
    Object.assign(s, { roster: c.roster, ring, key, epoch: e.e, joins: c.joins, left });
    s.seen[e.a] = Math.max(s.seen[e.a] || 0, Number(c.at) || 0);
    if (joined.some((p) => p.id === s.me.id) || roster.members.some((p) => p.id === s.me.id)) s.invite = null;
    return true;
  }
  // Someone's snapshot leaves out or changes what we saw. Ours stays, and we write it again.
  wrongSnap() {
    this.s.needSnap = true;
    return false;
  }

  // ---- items ---------------------------------------------------------------------------------------------------

  checkOp(rec, authors) {
    let a;
    try {
      a = JSON.parse(rec.b).a;
    } catch {
      return null;
    }
    const author = authors.find((p) => p.id === a);
    const op = author && open('op', this.s.id, author.sign, rec);
    if (!op || !ID.test(op.i) || !ID.test(op.t) || !op.f || typeof op.f !== 'object' || !Object.keys(op.f).length) return null;
    if (!Object.entries(op.f).every(([f, v]) => FIELDS[f]?.(v)) || !Number.isSafeInteger(op.c)) return null;
    if (op.g !== undefined && (typeof op.g !== 'string' || op.g.length > LIMITS.name)) return null;
    return { op, rec: { b: rec.b, s: rec.s } };
  }

  // Puts an op into a list's items ({ ops, heads, max }). The latest change of a field wins; of a title or a text, one
  // written without having seen the other is kept beside it.
  put(to, { op, rec }) {
    if (to.max && op.c > to.max + YEAR) return; // a clock far ahead would win for ever
    const isNew = !to.heads[op.t];
    if (isNew && (!op.n || typeof op.f.title !== 'string')) return; // an item that is gone, or never was
    if (isNew && Object.keys(to.heads).length >= LIMITS.items * 2) return;
    const item = (to.heads[op.t] ||= { born: [op.i] }); // born: who added it, kept when all they wrote is changed
    this.parsed.set(op.i, op);
    const dropped = new Set([op.i]);
    for (const f of Object.keys(op.f)) {
      const had = item[f] || [];
      if (had.includes(op.i)) continue;
      const over = new Set([].concat(op.b?.[f] || []));
      const all = [...had.filter((id) => !(TWO_VERSIONS.has(f) && over.has(id))), op.i].sort((x, y) => this.later(x, y));
      item[f] = all.slice(0, TWO_VERSIONS.has(f) ? KEPT : 1);
      for (const id of had) dropped.add(id);
    }
    to.ops[op.i] = rec;
    const used = new Set(Object.values(item).flat());
    for (const id of dropped) if (!used.has(id)) delete to.ops[id];
    to.max = Math.max(to.max, op.c);
  }
  later(x, y) {
    const [a, b] = [this.parsed.get(x), this.parsed.get(y)];
    return b.c - a.c || (x < y ? 1 : -1);
  }

  // The items with our changes the relay does not have yet on top.
  view() {
    const s = this.s;
    const v = { ops: { ...s.ops }, heads: structuredClone(s.heads), max: s.max };
    for (const rec of s.pending) this.put(v, { op: JSON.parse(rec.b), rec });
    return v;
  }
  items() {
    const v = this.view();
    const names = Object.fromEntries(this.everyone().map((p) => [p.id, p.name]));
    const waiting = new Set(s_ids(this.s.pending));
    return Object.entries(v.heads).filter(([, f]) => !(f.deleted && this.parsed.get(f.deleted[0]).f.deleted)).map(([id, f]) => {
      const op = (k) => f[k] && this.parsed.get(f[k][0]);
      const by = (o) => o && { id: o.a, name: names[o.a] || 'Someone', at: o.c, ...(o.g && { agent: o.g }) };
      const versions = {};
      for (const k of TWO_VERSIONS) if (f[k]?.length > 1) versions[k] = f[k].slice(1).map((i) => ({ id: i, value: this.parsed.get(i).f[k], by: by(this.parsed.get(i)) }));
      return {
        id, title: op('title').f.title, text: op('text')?.f.text || '', done: !!op('done')?.f.done, who: op('who')?.f.who || null, due: op('due')?.f.due || null,
        addedBy: by(op('born')), changedBy: { title: by(op('title')), text: by(op('text')), done: by(op('done')) },
        ...(Object.keys(versions).length && { versions }), waiting: Object.values(f).flat().some((i) => waiting.has(i)),
      };
    });
  }

  // A change made here: signed now, sent when the relay answers. item null: a new one. agent: the agent that made it.
  // resolve: also drops the other versions of the texts it sets. → the item's id
  edit(item, fields, { agent, resolve = false } = {}) {
    const s = this.s;
    if (s.state !== 'open') throw new ListError('list_closed', 'This list is no longer shared with you.');
    const v = this.view();
    if (item && !v.heads[item]) throw new ListError('not_found', 'no such item');
    if (!item && (typeof fields.title !== 'string' || !fields.title.trim())) throw new ListError('bad_item', 'Write what to do first.');
    if (!item && this.items().length >= LIMITS.items) throw new ListError('list_full', `A shared list holds ${LIMITS.items} items. Delete some first.`);
    for (const [f, val] of Object.entries(fields)) if (!FIELDS[f]?.(val)) throw new ListError('bad_item', `Cannot set ${f} to that.`);
    if (!Object.keys(fields).length) return item;
    const t = item || newId();
    const heads = v.heads[t] || {};
    const b = {};
    for (const f of Object.keys(fields)) if (TWO_VERSIONS.has(f) && heads[f]) b[f] = resolve ? heads[f] : [heads[f][0]];
    // The time, but always after what we have seen: someone's fast clock does not beat our later change.
    const c = Math.max(this.now(), v.max + 1);
    const op = { i: newId(), t, a: s.me.id, c, f: fields, ...(Object.keys(b).length && { b }), ...(!item && { n: 1 }), ...(agent && { g: String(agent).slice(0, LIMITS.name) }) };
    const rec = sign('op', s.id, s.me.sign, op);
    if (JSON.stringify(rec).length * 1.4 > LIMITS.event) throw new ListError('too_large', 'This text is too long for a shared list.');
    if (JSON.stringify([s.ops, s.pending]).length + rec.b.length > LIMITS.snapshot * 0.65) throw new ListError('list_full', 'This list is full. Delete some items first.');
    s.pending.push(rec);
    return t;
  }

  // ---- events to send ------------------------------------------------------------------------------------------

  event(kind, body, { as = this.s.me, key = this.s.key, epoch = this.s.epoch, ring } = {}) {
    const s = this.s;
    const e = { v: 1, l: s.id, q: s.head.q + 1, p: s.head.h, e: epoch, a: as.id, k: kind };
    const rec = sign('event', s.id, as.sign, { ...e, ...seal(key, adOf(e), body), ...(ring && { r: ring }) });
    return `${rec.s}.${rec.b}`;
  }

  // What to send next, on top of the last event we have: { raw, slots? } or null.
  next() {
    const s = this.s;
    if (s.alarm || s.state !== 'open' || !s.key) return null;
    if (s.invite) {
      if (s.pin) return null; // the relay has not shown us all of it yet
      const rec = sign('join', s.id, s.invite.sign, { i: s.invite.id, m: person(s.me), at: this.now() });
      return { raw: this.event('join', rec, { as: s.invite }), slot: access(s.me) };
    }
    // The one who wrote last does it, so that not everyone does at once; anybody when they do not.
    if (s.needSnap || (s.sinceSnap >= SNAP_EVERY && s.lastBy === s.me.id) || s.sinceSnap >= SNAP_EVERY * 2) return { raw: this.snap() };
    if (!s.pending.length) return null;
    const ops = [];
    let size = 0;
    for (const r of s.pending) {
      size += JSON.stringify(r).length * 1.4 + 100;
      if (ops.length && (size > LIMITS.event || ops.length === 20)) break;
      ops.push(r);
    }
    return { raw: this.event('edit', { ops, at: this.now() }) };
  }
  seenEvent() {
    return { raw: this.event('seen', { at: this.now() }) };
  }
  leaveEvent() {
    return { raw: this.event('leave', { at: this.now() }) };
  }
  closeEvent() {
    return { raw: this.event('close', { at: this.now() }) };
  }

  snapBody(roster, joins, left) {
    const s = this.s;
    const { heads, ops } = this.trim({ heads: { ...s.heads }, ops: { ...s.ops }, max: s.max });
    return { roster, joins, left, heads, ops: Object.values(ops), hashes: s.hashes, max: s.max, seen: s.seen, at: this.now() };
  }
  // An item deleted a month before the list's last change is forgotten: with a snapshot, by everyone alike.
  trim(of) {
    for (const [item, f] of Object.entries(of.heads)) {
      const del = f.deleted && this.parsed.get(f.deleted[0]);
      if (!del?.f.deleted || del.c > of.max - 30 * 864e5) continue;
      for (const id of new Set(Object.values(f).flat())) delete of.ops[id];
      delete of.heads[item];
    }
    return of;
  }
  snap() {
    const s = this.s;
    return this.event('snap', this.snapBody(s.roster, s.joins, s.left), { ring: s.ring });
  }

  // The owner's snapshot: new people, and with rotate a new key only they get.
  ownerSnap({ title, members, gone, invites, rotate }) {
    const s = this.s;
    const epoch = rotate ? s.epoch + 1 : s.epoch;
    const key = rotate ? newKey() : s.key;
    const was = this.roster;
    const roster = sign('roster', s.id, s.me.sign, { v: was.v + 1, e: epoch, title: title ?? was.title, members, gone, invites });
    const w = Object.fromEntries([...members, ...invites].map((p) => [p.id, wrapKey(s.id, epoch, p.id, p.dh, key)]));
    const ring = sign('ring', s.id, s.me.sign, { e: epoch, w });
    return { raw: this.event('snap', this.snapBody(roster, [], []), { key, epoch, ring }) };
  }

  // The owner's changes: { invite: seed } or { remove: person id } or { tidy: true }. Every one also takes in who joined
  // or left and drops the invitations used and past. Someone new or gone, or a link nobody may use any more: a new key.
  ownerEvent(act) {
    const r = this.roster;
    const joined = this.joined;
    const out = new Set([...this.s.left, ...(act.remove ? [act.remove] : [])]);
    const all = [...r.members, ...joined.map((j) => j.m)];
    const members = all.filter((p) => !out.has(p.id));
    const gone = [...r.gone, ...all.filter((p) => out.has(p.id)).map(({ id, sign: k, name }) => ({ id, sign: k, name }))];
    const used = new Set(joined.map((j) => j.i));
    const invites = r.invites.filter((i) => !used.has(i.id) && i.exp > this.now() && i.id !== act.remove);
    const over = r.invites.filter((i) => !invites.includes(i));
    const slots = { add: [], drop: [...out, ...over.map((i) => i.id)] };
    if (act.invite) {
      if (members.length + invites.length >= LIMITS.people) throw new ListError('list_people', `A shared list is for up to ${LIMITS.people} people, invitations included.`);
      const inv = inviteIdentity(act.invite);
      const exp = this.now() + (act.ttl || INVITE_TTL);
      invites.push({ ...person(inv), exp });
      slots.add.push(access(inv, { invite: true, exp }));
    }
    return { ...this.ownerSnap({ members, gone, invites, rotate: out.size > 0 || over.length > 0 }), slots };
  }
  get untidy() {
    return this.mine && this.s.state === 'open' && !this.s.alarm && (this.s.joins.length > 0 || this.s.left.length > 0 || this.roster.invites.some((i) => i.exp <= this.now()));
  }
  inviteLink(seed) {
    const s = this.s;
    return encodeInvite(s.relay, { list: s.id, seed, q: s.head.q, h: s.head.h });
  }

  // ---- how fresh it is -----------------------------------------------------------------------------------------

  // Everyone's Real signs something at least once a day while it runs (beat). Nothing for two days: their computer is
  // off, or the relay is holding their changes back. We cannot tell which, so we show it.
  status({ quietAfter = 2 * 864e5 } = {}) {
    const s = this.s;
    return {
      id: s.id, title: this.roster.title, state: s.state, alarm: s.alarm, waiting: s.pending.length, skipped: s.skipped, event: s.head.q, digest: digest(s), epoch: s.epoch,
      owner: this.owner?.id || null, me: s.me.id,
      people: this.people().map((p) => ({ id: p.id, name: p.name, last: Math.min(s.seen[p.id] || 0, this.now()) || null, quiet: p.id !== s.me.id && this.now() - (s.seen[p.id] || 0) > quietAfter })),
      invites: this.roster.invites.filter((i) => !this.joined.some((j) => j.i === i.id)).map((i) => ({ id: i.id, until: i.exp })),
    };
  }
}

const s_ids = (recs) => recs.map((r) => JSON.parse(r.b).i);
// Two copies with the same digest show the same items.
export const digest = (s) => sha(JSON.stringify(Object.keys(s.heads).sort().map((t) => [t, Object.keys(s.heads[t]).sort().map((f) => [f, s.heads[t][f]])]))).slice(0, 12);
