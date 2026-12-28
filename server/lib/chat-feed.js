// What a guest sees of a chat (lib/chat-share.js): messages made from its transcript, cleaned (lib/redact.js) and
// numbered on their own, so neither an id nor a cursor tells how much is hidden. It only ever adds to what was allowed:
//
//   whole chat         the newest messages, older ones when asked for
//   from now on        nothing from before the moment of sharing. The feed knows that moment (from: file, cursor, the bytes
//                      before it) and every message that was there then; when the transcript is written anew (a rewind,
//                      another account's copy) it shows only what is later and was not there. Not sure: it is paused.
//
// rev grows with every new or changed item, so a guest who was away gets what they miss, once.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { eachMessage, markAt, readMessages } from './chat.js';

const PAGE = 200;
const ITEMS = 3000;
const TEXT = 100000;
const EMPTY = crypto.createHash('sha256').update('').digest('base64url').slice(0, 22); // the mark of a file's start

const sha = (s) => crypto.createHash('sha256').update(s).digest('base64url').slice(0, 16);
const keyOf = (m) => sha(JSON.stringify([m.role, m.text ?? m.question?.text ?? [m.tool?.name, m.tool?.title]]));
// A text as it was sent, whatever the CLI did to it on the way (a paste gets tags around it).
export const textKey = (s) => sha(String(s).replace(/<\/?pasted_content[^>]*>/g, '').replace(/\s+/g, ' ').trim());
const offsetOf = (id) => Number(/^m(\d+)/.exec(id)?.[1]);
const at = (cursor) => Number(String(cursor).split(':').pop());
const cut = (s, n = TEXT) => (String(s || '').length > n ? `${String(s).slice(0, n)}…` : String(s || ''));

// Where "from now on" begins.
export async function borderAt(file, format, now = Date.now()) {
  const { cursor } = await readMessages(file, { limit: 1, format, index: new Map() });
  return { file, format, cursor, mark: await markAt(file, cursor), since: now };
}

export class ChatFeed {
  // clean: lib/redact.js cleaner(). reports(): textKey of the messages this Real knows must not leave (a closed Space's).
  constructor({ file, format, clean, from = null, reports = () => [] }) {
    Object.assign(this, { file, format, clean, from, reports, secret: new Set(), paused: null, chain: Promise.resolve() });
    this.blank();
  }
  blank() {
    this.id = crypto.randomBytes(9).toString('base64url');
    Object.assign(this, { rev: 0, items: new Map(), high: 0, low: 1, more: false, cursor: null, mark: null });
    this.forget();
  }
  // Of the transcript: message ids mean something in one file only.
  forget() {
    Object.assign(this, { index: new Map(), numbers: new Map(), secret: new Set(), oldest: null, stat: null });
  }
  async read(file, q) {
    const keys = new Set(this.reports());
    // Told by its own words, which cleaning may have changed: so before it.
    if (keys.size) {
      const raw = await readMessages(file, { ...q, format: this.format, index: new Map() });
      for (const m of raw.messages) if (m.role === 'user' && keys.has(textKey(m.text))) this.secret.add(m.id);
    }
    return readMessages(file, { ...q, format: this.format, clean: this.clean.record, index: this.index });
  }

  // One at a time: a guest's question and the clock may both ask.
  run(fn) {
    const job = this.chain.then(fn);
    this.chain = job.catch(() => {});
    return job;
  }
  open() {
    return this.run(() => this.begin(this.file));
  }
  // What is new in the transcript; file: where it is now.
  poll(file = this.file) {
    return this.run(() => this.look(file));
  }

  async begin(file) {
    this.file = file;
    if (this.from) {
      if (!(await this.learn())) return this.pause('lost');
      if (file !== this.from.file || (await markAt(file, this.from.cursor)) !== this.from.mark) return this.anew(file);
      Object.assign(this, { cursor: this.from.cursor, mark: this.from.mark });
      return this.look(file);
    }
    const page = await this.read(file, { limit: PAGE });
    page.messages.forEach((m) => this.add(m));
    this.more = page.hasMore;
    this.oldest = page.messages[0]?.id || null;
    await this.at(page.cursor);
  }
  async at(cursor) {
    this.cursor = cursor;
    this.mark = await markAt(this.file, cursor);
  }
  pause(why) {
    this.paused = why;
    this.rev += 1;
  }

  // Every message that was there before the border, by its words: they stay hidden wherever they turn up again.
  async learn() {
    const f = this.from;
    if (f.hidden) return true;
    if ((await markAt(f.file, f.cursor)) !== f.mark) return false;
    const hidden = new Set();
    await eachMessage(f.file, { to: f.cursor, format: f.format }, (m) => hidden.add(keyOf(m)));
    f.hidden = hidden;
    return true;
  }

  async look(file) {
    if (this.paused) return;
    let st;
    try {
      st = await fs.promises.stat(file);
    } catch {
      return; // not there now: moved or being written
    }
    const stat = `${file} ${st.size} ${st.mtimeMs} ${st.ino}`;
    if (stat === this.stat) return;
    if ((await markAt(file, this.cursor)) !== this.mark) return this.rewritten(file);
    this.file = file;
    const before = at(this.cursor);
    const page = await this.read(file, { after: this.cursor });
    if (page.reset) return this.rewritten(file);
    if (this.born && page.messages.some((m) => !this.numbers.has(m.id) && !(m.ts > this.born))) return this.pause('moved');
    // A step from before the border may get its result now: it is not ours to show.
    for (const m of page.messages) if (this.numbers.has(m.id) || offsetOf(m.id) >= before) this.add(m);
    await this.at(page.cursor);
    this.stat = stat;
  }

  // The transcript is not the one we read: a rewind, or a copy.
  async rewritten(file) {
    this.blank();
    if (this.from) await this.anew(file);
    else await this.begin(file);
    if (!this.paused) this.note('rewound');
  }
  // "From now on" in another file: only what is later than the border and was not there then.
  async anew(file) {
    const raw = await readMessages(file, { limit: 500, format: this.format, index: new Map() });
    const ok = new Set(raw.messages.filter((m) => m.ts > this.from.since && !this.from.hidden.has(keyOf(m))).map((m) => m.id));
    this.file = file;
    const page = await this.read(file, { limit: 500 });
    for (const m of page.messages) if (ok.has(m.id)) this.add(m);
    await this.at(page.cursor);
  }
  // /clear: the same terminal goes on in a new transcript. Only one whose every message is later than `born` (when the
  // terminal still showed this one): with an older one in it, it is another chat, or a branch. → did it follow? An empty
  // transcript does not tell yet.
  follow(file, born) {
    return this.run(async () => {
      if (this.paused) return false;
      const raw = await readMessages(file, { limit: 500, format: this.format, index: new Map() });
      if (!raw.messages.length || raw.hasMore || raw.messages.some((m) => !(m.ts > born))) return false;
      this.forget();
      Object.assign(this, { file, born, cursor: '0', mark: EMPTY, more: false });
      if (this.from) this.from = { ...this.from, file, cursor: '0', mark: EMPTY };
      this.note('cleared');
      await this.look(file);
      return true;
    });
  }

  // Older messages of a whole chat.
  older() {
    return this.run(async () => {
      if (this.from || this.paused || !this.more || !this.oldest || this.items.size >= ITEMS) return;
      const page = await this.read(this.file, { before: this.oldest, limit: PAGE });
      for (const m of [...page.messages].reverse()) this.add(m, true);
      this.more = page.hasMore && page.messages.length > 0;
      this.oldest = page.messages[0]?.id || this.oldest;
    });
  }

  shape(m) {
    if (m.role === 'user') return this.secret.has(m.id) ? { role: 'owner', hidden: true } : { role: 'owner', text: cut(m.text) };
    if (m.role === 'assistant') return { role: 'agent', text: cut(m.text) };
    if (m.role === 'question') {
      const q = m.question;
      return { role: 'question', header: cut(q.header, 200), text: cut(q.text, 5000), options: (q.options || []).slice(0, 20).map((o) => ({ label: cut(o.label, 500), description: cut(o.description, 1000) })), answered: !!q.answered, answer: q.answer ? cut(q.answer, 500) : null };
    }
    return { role: 'step', name: cut(m.tool.name, 80), title: cut(m.tool.title, 200), status: m.tool.status || null, ...(m.tool.output && { output: cut(m.tool.output, 700) }) };
  }
  add(m, older = false) {
    const body = { ts: m.ts || 0, ...this.shape(m) };
    let n = this.numbers.get(m.id);
    if (n === undefined) this.numbers.set(m.id, (n = older ? --this.low : ++this.high));
    this.put(n, body);
  }
  note(what) {
    this.put(++this.high, { ts: Date.now(), role: 'note', what });
  }
  put(n, body) {
    const was = this.items.get(n);
    const text = JSON.stringify(body);
    if (was?.json === text) return;
    this.items.set(n, { n, rev: ++this.rev, body, json: text });
    if (this.items.size > ITEMS) {
      const first = Math.min(...this.items.keys());
      this.items.delete(first);
    }
  }
  since(rev) {
    return [...this.items.values()].filter((i) => i.rev > rev).sort((a, b) => a.rev - b.rev).map(({ n, rev: r, body }) => ({ n, rev: r, ...body }));
  }
}
