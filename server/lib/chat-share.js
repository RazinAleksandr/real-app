// A chat shown to other people, live and read only (docs/shared-chats.md): the owner's half, which makes the feed and
// sends it, and the guest's, which keeps what came. Both over lib/people.js; nothing is stored at the relay.
//
// Owner → guest:  chat.list { chats: [{ id, title, status }] }  all this person may see now; what is not in it is over
//                 chat.items { chat, feed, title, status, paused, more, items }   status alone when there is nothing new
// Guest → owner:  chat.watch { chat, feed, rev } · chat.unwatch · chat.older · chat.leave { chat }
//
// Before each packet the owner's Real asks lib/share-policy.js, and looks up which chat it is now: it may have moved.
//
// ORBIT_HOME/chat-shares.json (0600): what is shared with whom, no words of the chats. ORBIT_HOME/shared-chats.json: the
// chats shown here, by their name and place. Their messages stay in memory: an ended share leaves nothing on the disk,
// and they are not among the registry's agents, so no search, agent, map or tidy-up of this Real meets them.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { HttpError, ORBIT_HOME, renameReplacing } from './util.js';
import { ChatFeed, borderAt, textKey } from './chat-feed.js';
import { MASK, cleaner, envSecrets } from './redact.js';
import { readMessages } from './chat.js';

export const GUESTS = 5; // of one chat, invitations included
const TICK = 1000;
const GAP = 10000; // without a look at the chats: what its terminal did meanwhile is not known
const ENV_EVERY = 15000;
const SETTLE = 10000;
const AWAY = 120000; // a chat Real does not find: deleted, or its list is not read yet
const PACKET = 300 * 1024;
const WATCH = 30000; // a page asks at least this often while it shows the chat
const VIEW_ITEMS = 4000;
const VIEW_BYTES = 30 * 1024 * 1024;
const STATUS = { working: 'working', needs_input: 'needs_input', idle: 'open', live_elsewhere: 'open' };
const ROLES = new Set(['owner', 'agent', 'step', 'question', 'note']);
const ID = /^[\w-]{12}$/;

const words = (list) => (Array.isArray(list) ? list : []).filter((w) => typeof w === 'string' && w.trim().length >= 3).map((w) => w.trim().slice(0, 500)).slice(0, 50);
const newId = () => crypto.randomBytes(9).toString('base64url');
function load(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}
function store(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
  renameReplacing(tmp, file);
}

// ---- the owner's half --------------------------------------------------------------------------------------------

export class ChatShares extends EventEmitter {
  // chat(id) → { id, title, status, spaceId, folderSpaceId, cwd, machine, kind, file, job, branchOf } or null. runs(job): the
  // session a terminal shows now. It changes with /clear, /branch and /resume, and the chat left behind loses its job:
  // so the share remembers it.
  constructor({ people, policy, chat, runs = () => null, dir = ORBIT_HOME, now = Date.now, tick = TICK, settle = SETTLE, away = AWAY, makeCleaner = cleaner }) {
    super();
    Object.assign(this, { people, policy, chat, runs, now, every: tick, settle, away, makeCleaner, file: path.join(dir, 'chat-shares.json') });
    this.list = [];
    this.reports = [];
    this.late = new Set(); // people whose list waits for a chat Real does not find yet
    this.live = new Map(); // share id → { feed, watchers: Map(person → { feed, rev, said }), seen }
  }
  start() {
    const d = load(this.file, {});
    this.list = d.shares || [];
    this.reports = d.reports || [];
    this.last = 0; // the terminals were not watched while Real was off
    const p = this.people;
    this.heard = [];
    const on = (ev, fn) => { p.on(ev, fn); this.heard.push([ev, fn]); };
    on('online', (id) => this.offer(id));
    on('offline', (id) => { for (const l of this.live.values()) l.watchers.delete(id); });
    on('gone', (id) => { for (const s of [...this.list]) if (s.people.includes(id)) this.drop(s, id, 'gone'); });
    for (const x of p.info()) if (x.online) this.offer(x.id);
    this.timer = setInterval(() => this.look().catch((e) => console.error('[orbit] shared chats:', e.message)), this.every);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
    for (const [ev, fn] of this.heard || []) this.people.off(ev, fn);
    this.live.clear();
  }
  save() {
    store(this.file, { shares: this.list, reports: this.reports });
    this.emit('changed');
  }

  // ---- what the pages ask ----
  of(chatId) {
    return this.list.find((s) => s.chat === chatId) || null;
  }
  info(chatId) {
    const s = this.of(chatId);
    const c = this.chat(chatId);
    if (!s) return { shared: false, allowed: this.policy.maySend(c) };
    const l = this.live.get(s.id);
    const people = this.people.info();
    return { shared: true, id: s.id, range: s.from ? 'now' : 'all', paused: s.paused || null, hide: s.hide.length, found: l?.feed?.clean.found ?? null,
      people: s.people.map((id) => ({ ...people.find((p) => p.id === id), watching: !!l?.watchers.has(id) })).filter((p) => p.id) };
  }
  // Every chat shown to someone, for the marks in the list: { chat, people: [names] }
  mine() {
    const names = new Map(this.people.info().map((p) => [p.id, p.name]));
    return this.list.map((s) => ({ chat: s.chat, paused: s.paused || null, people: s.people.map((id) => names.get(id)).filter(Boolean) }));
  }
  // What looks like a key in the chat, for the owner to see before sharing: where, and the words before it. hide: words
  // they want hidden that are not saved yet.
  async keys(chatId, { hide = [] } = {}) {
    const c = this.chat(chatId);
    if (!c) throw new HttpError(404, { error: 'not_found', message: 'no such chat' });
    this.policy.require(c);
    if (!c.file || !fs.existsSync(c.file)) return { count: 0, list: [] };
    const clean = this.makeCleaner({ cwd: c.cwd, hide: [...(this.of(chatId)?.hide || []), ...words(hide)] });
    const { messages } = await readMessages(c.file, { limit: 500, format: c.kind, clean: clean.record, index: new Map() });
    const list = [];
    for (const m of messages) {
      const step = m.tool && m.role === 'tool';
      for (const [part, t] of step ? [['step', m.tool.title], ['output', m.tool.output]] : [['text', m.text ?? m.question?.text]]) {
        const lines = String(t || '').split('\n');
        for (const line of lines) for (let i = line.indexOf(MASK); i >= 0; i = line.indexOf(MASK, i + MASK.length)) {
          list.push({ who: m.role === 'user' ? 'owner' : step ? 'step' : 'agent', part, step: step ? `${m.tool.name} ${m.tool.title || ''}`.trim().slice(0, 80) : null, ts: m.ts || null, sample: `${line.slice(Math.max(0, i - 28), i).trimStart()}${MASK}` });
        }
      }
    }
    return { count: list.length, list: list.slice(-50).reverse() };
  }
  // person: someone Real knows, or an invitation nobody has used yet
  async share(chatId, { person, range = 'all', hide = [] }) {
    const c = this.chat(chatId);
    if (!c) throw new HttpError(404, { error: 'not_found', message: 'no such chat' });
    this.policy.require(c);
    this.people.require(person);
    if (!['all', 'now'].includes(range)) throw new HttpError(400, { error: 'bad_range', message: 'Choose the whole chat or from now on.' });
    if (!c.file || !fs.existsSync(c.file)) throw new HttpError(409, { error: 'empty_chat', message: 'Send the first message, then share the chat.' });
    let s = this.of(chatId);
    if (!s) {
      const from = range === 'now' ? await borderAt(c.file, c.kind, this.now()) : null;
      s = { id: newId(), chat: chatId, job: c.job || null, from, people: [], hide: words(hide), at: this.now() };
      this.list.push(s);
    } else if ((s.from ? 'now' : 'all') !== range) throw new HttpError(409, { error: 'other_range', message: 'Everyone sees the same part of a chat. Stop sharing it first.' });
    if (!s.people.includes(person)) {
      if (s.people.length >= GUESTS) throw new HttpError(409, { error: 'too_many_guests', message: `Up to ${GUESTS} people can see a chat.` });
      s.people.push(person);
    }
    this.save();
    // The border's words are read now, while the transcript is surely the same.
    if (s.from) await this.feed(s, c);
    this.offer(person);
    return this.info(chatId);
  }
  remove(chatId, person) {
    const s = this.of(chatId);
    if (!s || !s.people.includes(person)) throw new HttpError(404, { error: 'not_found', message: 'This person does not see the chat.' });
    this.drop(s, person, 'removed');
    if (this.people.get(person)?.invite) this.people.disconnect(person);
    return this.info(chatId);
  }
  end(s, why = 'stopped') {
    this.list = this.list.filter((x) => x !== s);
    this.live.delete(s.id);
    this.save();
    for (const id of s.people) {
      this.offer(id);
      if (this.people.get(id)?.invite) this.people.disconnect(id);
    }
    this.emit('ended', s.chat, why);
  }
  stopSharing(chatId) {
    const s = this.of(chatId);
    if (s) this.end(s);
    return this.info(chatId);
  }
  hide(chatId, text) {
    const s = this.of(chatId);
    if (!s) throw new HttpError(404, { error: 'not_found', message: 'This chat is not shared.' });
    if (typeof text !== 'string' || text.trim().length < 3) throw new HttpError(400, { error: 'bad_text', message: 'Write what to hide, three characters at least.' });
    if (!s.hide.includes(text.trim())) s.hide.push(text.trim());
    this.save();
    const l = this.live.get(s.id);
    if (l) l.feed = null; // made again without it, and everyone gets it anew
    return this.info(chatId);
  }
  drop(s, person, why) {
    s.people = s.people.filter((id) => id !== person);
    this.live.get(s.id)?.watchers.delete(person);
    if (s.people.length) this.save();
    else this.end(s, why);
    this.offer(person); // they hear it, also when they were the only one
  }
  // A chat of a closed Space sent its report to another chat (agents.js send): whoever sees that one does not see it.
  report(text) {
    this.reports = [...this.reports.filter((k) => k !== textKey(text)), textKey(text)].slice(-2000);
    this.save();
  }

  // ---- what goes out ----
  // The rule has changed: what is open in a closed Space ends now.
  enforce() {
    for (const s of [...this.list]) if (this.chat(s.chat) && !this.allowed(s)) this.end(s, 'sharing_off');
  }
  allowed(s) {
    return this.policy.maySend(this.chat(s.chat));
  }
  offer(person) {
    const all = this.list.filter((s) => s.people.includes(person));
    // The guest forgets what is not in the list: so none while it is not known which chats there are.
    if (all.some((s) => !this.chat(s.chat))) return void this.late.add(person);
    this.late.delete(person);
    const chats = all.filter((s) => this.allowed(s)).map((s) => ({ id: s.id, title: this.title(s), status: this.status(s) }));
    this.people.send(person, { k: 'chat.list', chats });
  }
  status(s) {
    return STATUS[this.chat(s.chat)?.status] || 'stopped';
  }
  title(s) {
    const c = this.chat(s.chat);
    const clean = this.live.get(s.id)?.feed?.clean || this.makeCleaner({ cwd: c?.cwd, hide: s.hide });
    return clean.text(c?.title || 'Chat').slice(0, 200);
  }
  about(person) {
    const s = this.list.find((x) => x.people.includes(person) && this.allowed(x));
    return s ? { kind: 'chat', title: this.title(s) } : null;
  }

  state(s) {
    if (!this.live.has(s.id)) this.live.set(s.id, { feed: null, watchers: new Map() });
    return this.live.get(s.id);
  }
  async feed(s, c) {
    const l = this.state(s);
    if (!l.feed) {
      const feed = new ChatFeed({ file: c.file, format: c.kind, from: s.from && { ...s.from }, clean: this.makeCleaner({ cwd: c.cwd, hide: s.hide }), reports: () => this.reports });
      l.feed = feed;
      await feed.open();
    }
    return l.feed;
  }

  async look() {
    if (this.looking) return;
    this.looking = true;
    try {
      const t = this.now();
      const watched = this.last && t - this.last < GAP;
      const since = this.last;
      this.last = t;
      for (const s of [...this.list]) await this.lookAt(s, watched ? since : null);
      for (const id of [...this.late]) this.offer(id);
      // Its name or state changed: also for those who do not have it open.
      for (const s of this.list) {
        const l = this.state(s);
        const now = `${this.status(s)} ${this.chat(s.chat)?.title}`;
        if (l.told && l.told !== now) s.people.forEach((id) => this.offer(id));
        l.told = now;
      }
    } finally {
      this.looking = false;
    }
  }
  // since: when the terminals were last looked at; null: not for a while
  async lookAt(s, since) {
    const c = this.chat(s.chat);
    const l = this.state(s);
    if (!c) {
      l.lost ||= this.now();
      return void (this.now() - l.lost > this.away && this.end(s, 'gone'));
    }
    l.lost = null;
    if (!this.policy.maySend(c)) return this.end(s, 'sharing_off');
    if (c.job && c.job !== s.job) {
      s.job = c.job; // it was resumed
      this.save();
    }
    const runs = s.job && this.runs(s.job);
    if (!s.paused && runs && runs !== s.chat) {
      const next = this.chat(runs);
      // Its messages say whether it is this chat after /clear. A branch is another one, and the guest stays with this;
      // that it is a branch, the registry may learn a few seconds later than that the terminal shows it.
      if (l.moved?.to !== runs) l.moved = { to: runs, at: this.now(), born: since && since - 2000 };
      const feed = next?.file && next.branchOf !== s.chat && (await this.feed(s, c));
      if (feed && l.moved.born && (await feed.follow(next.file, l.moved.born))) {
        s.chat = next.id;
        if (s.from) s.from = { ...feed.from, hidden: undefined };
        return this.save();
      }
      if (feed && (!l.moved.born || this.now() - l.moved.at > this.settle)) feed.pause('moved');
    } else l.moved = null;
    if (!l.watchers.size) return;
    // A key added to .env while the chat is shown: everything is cleaned again with it.
    if (!(l.env?.at > this.now() - ENV_EVERY)) {
      const key = [...envSecrets(c.cwd)].sort().join('\n');
      if (l.env && l.env.key !== key) l.feed = null;
      l.env = { at: this.now(), key };
    }
    const feed = await this.feed(s, c);
    if (c.file) await feed.poll(c.file);
    if (feed.paused && !s.paused) {
      s.paused = feed.paused;
      this.save();
      this.emit('paused', s.chat);
    }
    for (const [person, w] of l.watchers) this.push(s, person, w, feed);
  }
  push(s, person, w, feed) {
    const l = this.live.get(s.id);
    if (l?.watchers.get(person) !== w || l.feed !== feed) return; // meanwhile taken out, or something more is hidden
    if (w.feed !== feed.id) Object.assign(w, { feed: feed.id, rev: 0 });
    const head = { k: 'chat.items', chat: s.id, feed: feed.id, title: this.title(s), status: this.status(s), paused: s.paused || feed.paused || null, more: feed.more };
    const items = feed.since(w.rev);
    const said = JSON.stringify(head);
    if (!items.length && said === w.said) return;
    do {
      const some = [];
      for (let size = 0; items.length && (!some.length || size < PACKET); ) {
        some.push(items.shift());
        size += JSON.stringify(some.at(-1)).length * 2;
      }
      if (!this.allowed(s)) return void (this.chat(s.chat) && this.end(s, 'sharing_off'));
      if (!this.people.send(person, { ...head, items: some })) return;
      if (some.length) w.rev = some.at(-1).rev;
    } while (items.length);
    w.said = said;
  }

  // From a guest. → false: not a message a guest sends.
  async take(person, m) {
    const s = this.list.find((x) => x.id === m.chat && x.people.includes(person));
    // Someone taken out a moment ago may not know yet: they get the list again, and nothing else.
    if (!s) return this.offer(person);
    const l = this.state(s);
    if (m.k === 'chat.leave') return this.drop(s, person, 'left');
    if (m.k === 'chat.unwatch') return void (l.watchers.delete(person) && this.emit('changed'));
    if (m.k === 'chat.watch' && !l.watchers.has(person)) setImmediate(() => this.emit('changed'));
    if (m.k === 'chat.watch') l.watchers.set(person, { feed: typeof m.feed === 'string' ? m.feed : null, rev: Number.isSafeInteger(m.rev) && m.rev >= 0 ? m.rev : 0 });
    if (m.k === 'chat.older' && l.watchers.has(person) && l.feed && this.allowed(s)) await l.feed.older();
    await this.lookAt(s, this.last && this.now() - this.last < GAP ? this.last : null);
  }
}

// ---- the guest's half ---------------------------------------------------------------------------------------------

export class SharedChats extends EventEmitter {
  constructor({ people, dir = ORBIT_HOME, now = Date.now }) {
    super();
    Object.assign(this, { people, now, file: path.join(dir, 'shared-chats.json') });
    this.views = new Map(); // `<person>.<chat>` → { person, chat, title, spaceId, muted, feed, rev, items, … }
  }
  start() {
    for (const v of load(this.file, [])) this.views.set(`${v.person}.${v.chat}`, this.blank(v));
    const p = this.people;
    this.heard = [];
    const on = (ev, fn) => { p.on(ev, fn); this.heard.push([ev, fn]); };
    on('online', (id) => { for (const v of this.of(id)) if (this.wanted(v)) this.watch(v); });
    on('offline', (id) => { for (const v of this.of(id)) Object.assign(v, { watching: false, until: this.now() }); this.emit('changed'); });
    on('gone', (id) => { for (const v of this.of(id)) this.forget(v); });
    this.timer = setInterval(() => {
      for (const v of this.views.values()) if (v.watching && !this.wanted(v)) {
        v.watching = false;
        this.people.send(v.person, { k: 'chat.unwatch', chat: v.chat });
      }
    }, 5000);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
    for (const [ev, fn] of this.heard || []) this.people.off(ev, fn);
  }
  save() {
    store(this.file, [...this.views.values()].map(({ person, chat, title, spaceId, muted, left }) => ({ person, chat, title, spaceId, muted, ...(left && { left }) })));
  }
  blank(v) {
    return { spaceId: null, muted: false, status: null, paused: null, more: false, ...v, feed: null, rev: 0, items: new Map(), bytes: 0, asked: 0, watching: false, until: null };
  }
  of(person) {
    return [...this.views.values()].filter((v) => v.person === person);
  }
  wanted(v) {
    return this.now() - v.asked < WATCH;
  }
  watch(v) {
    v.watching = this.people.send(v.person, { k: 'chat.watch', chat: v.chat, feed: v.feed, rev: v.rev });
  }
  forget(v) {
    this.views.delete(`${v.person}.${v.chat}`);
    this.save();
    this.emit('changed');
  }

  // From an owner. → false: not a message an owner sends.
  take(person, m) {
    if (m.k === 'chat.list') {
      if (!Array.isArray(m.chats) || m.chats.length > 200 || !m.chats.every((c) => ID.test(c?.id) && typeof c.title === 'string')) return false;
      const now = new Set(m.chats.map((c) => c.id));
      for (const v of this.of(person)) if (!now.has(v.chat)) this.forget(v);
      for (const c of m.chats) {
        const key = `${person}.${c.id}`;
        const v = this.views.get(key);
        if (v?.left) this.people.send(person, { k: 'chat.leave', chat: c.id }); // left while they were off
        else if (v) Object.assign(v, { title: c.title.slice(0, 200), status: String(c.status || '') });
        else {
          this.views.set(key, this.blank({ person, chat: c.id, title: c.title.slice(0, 200), status: String(c.status || '') }));
          this.emit('new', `${person}.${c.id}`);
        }
      }
      this.save();
      this.emit('changed');
      return true;
    }
    const v = this.views.get(`${person}.${m.chat}`);
    if (!v) return true; // left a moment ago
    if (typeof m.feed !== 'string' || !Array.isArray(m.items) || !m.items.every((i) => Number.isSafeInteger(i?.n) && Number.isSafeInteger(i.rev) && ROLES.has(i.role))) return false;
    if (m.feed !== v.feed) Object.assign(v, { feed: m.feed, rev: 0, items: new Map(), bytes: 0 });
    for (const i of m.items) {
      const had = v.items.get(i.n);
      const size = JSON.stringify(i).length;
      v.bytes += size - (had?.size || 0);
      v.items.set(i.n, { item: i, size });
      v.rev = Math.max(v.rev, i.rev);
    }
    if (v.items.size > VIEW_ITEMS || v.bytes > VIEW_BYTES) return false;
    Object.assign(v, { title: String(m.title || v.title).slice(0, 200), status: String(m.status || ''), paused: m.paused || null, more: !!m.more, until: this.now() });
    this.emit('items', `${person}.${m.chat}`);
    return true;
  }

  info(v) {
    const p = this.people.info().find((x) => x.id === v.person);
    // Whose connection is it: theirs (offline) or this computer's (here)?
    const state = p?.online ? 'live' : p?.here ? 'owner_offline' : 'you_offline';
    return { id: `${v.person}.${v.chat}`, person: v.person, owner: p?.name || 'Someone', title: v.title, status: state === 'live' ? v.status : null, paused: v.paused, state, until: state === 'live' ? null : v.until, spaceId: v.spaceId, muted: v.muted };
  }
  all() {
    return [...this.views.values()].filter((v) => !v.left).map((v) => this.info(v));
  }
  require(id) {
    const v = this.views.get(id);
    if (!v || v.left) throw new HttpError(404, { error: 'not_shared', message: 'This chat is no longer shared with you.' });
    return v;
  }
  messages(id, { feed, rev, older } = {}) {
    const v = this.require(id);
    v.asked = this.now();
    if (!v.watching) this.watch(v);
    if (older) this.people.send(v.person, { k: 'chat.older', chat: v.chat });
    const from = feed === v.feed ? Number(rev) || 0 : 0;
    return { ...this.info(v), feed: v.feed, rev: v.rev, more: v.more, items: [...v.items.values()].map((x) => x.item).filter((i) => i.rev > from).sort((a, b) => a.n - b.n) };
  }
  leave(id) {
    const v = this.require(id);
    if (this.people.send(v.person, { k: 'chat.leave', chat: v.chat })) return this.forget(v);
    Object.assign(v, this.blank({ person: v.person, chat: v.chat, title: '', left: true }));
    this.save();
    this.emit('changed');
  }
  patch(id, b) {
    const v = this.require(id);
    if ('muted' in b) v.muted = !!b.muted;
    if ('spaceId' in b) v.spaceId = typeof b.spaceId === 'string' ? b.spaceId : null;
    this.save();
    this.emit('changed');
    return this.info(v);
  }
}

// Both halves on one channel: a person can be an owner and a guest.
export function connect(people, shares, shared) {
  const FROM_GUEST = new Set(['chat.watch', 'chat.unwatch', 'chat.older', 'chat.leave']);
  people.about = (id) => shares.about(id);
  people.handle('chat', (id, m) => {
    if (m.k === 'chat.list' || m.k === 'chat.items') return shared.take(id, m);
    if (!FROM_GUEST.has(m.k) || typeof m.chat !== 'string') return false;
    shares.take(id, m).catch((e) => console.error('[orbit] shared chats:', e.message));
    return true;
  });
}
