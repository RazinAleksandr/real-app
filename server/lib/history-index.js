// The chat search index: the prompts and replies of local Claude and Codex chats in SQLite (FTS5), in
// ORBIT_HOME/cache/chat-search.sqlite. A transcript is read from where the last pass stopped (byte offset), through one
// fixed buffer, and only its conversation text is kept (no tool output, no thinking). So a pass costs what was added
// since the last one, and memory does not depend on how much history there is. Used by the search worker only
// (history-worker.js); node:sqlite ships with Node 22 and needs no native module.
import fs from 'node:fs';
import path from 'node:path';
import { codexAgentText, codexUserText } from './codex.js';
import { antigravityMessage, kimiMessage, opencodeMessage, orbitMessage, qwenMessage } from './chat.js';
import { promptText } from './transcripts.js';
import { PREFIX_MIN, indexColumns, snippet } from './history-text.js';
import { rankChats } from './history-rank.js';

// Bump when what is stored changes (the stemmer, the columns): the index is then built again.
const VERSION = 5;
const CHUNK = 1 << 20; // read size; also the one buffer a pass uses
const MAX_LINE = 4 << 20; // longer records (pasted images, huge outputs) are skipped
const MAX_PARSE = 1 << 20; // and records with more than this left after their images: a prompt is never that long
const PART = 3000; // long messages are stored in parts of about this many characters, so a snippet finds its match
const MAX_TEXT = 60000; // and only this much of one message
const DATA = Buffer.from('"data":"');
export const COPIED = -1; // a file's `skip`: leave out the records copied from the chat it branched from

// A row's id says where it is from, so a search counts in SQL without lookups: file · 2^32 + message · 64 + part · 2 +
// role (a message has at most MAX_TEXT / PART + 1 < 32 parts). rowid >> 6 is the message, >> 32 the file.
const rowId = (file, message, part, role) => file * 2 ** 32 + message * 64 + part * 2 + role;

// node:sqlite says it is experimental once, on first use; that is not news for the server log.
async function sqlite() {
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (String(w?.message || w).includes('SQLite') ? undefined : emit.call(process, w, ...rest));
  try { return await import('node:sqlite'); } finally { process.emitWarning = emit; }
}

export async function openIndex(file) {
  const { DatabaseSync } = await sqlite();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let db = new DatabaseSync(file);
  if (db.prepare('PRAGMA user_version').get().user_version !== VERSION) {
    db.close();
    for (const f of [file, file + '-wal', file + '-shm']) fs.rmSync(f, { force: true });
    db = new DatabaseSync(file);
  }
  return new HistoryIndex(db);
}

export class HistoryIndex {
  constructor(db) {
    this.db = db;
    // A small page cache and no memory-mapped file: the index lives on disk, not in the server's memory.
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-2048; PRAGMA mmap_size=0;
      PRAGMA temp_store=FILE; PRAGMA busy_timeout=2000; PRAGMA auto_vacuum=INCREMENTAL;
      CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, chat TEXT NOT NULL, kind TEXT NOT NULL,
        skip INTEGER NOT NULL DEFAULT 0, ino INTEGER, size INTEGER NOT NULL DEFAULT 0, mtime REAL, offset INTEGER NOT NULL DEFAULT 0,
        users INTEGER NOT NULL DEFAULT 0, replies INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS rows(id INTEGER PRIMARY KEY, file INTEGER NOT NULL, msg INTEGER NOT NULL, role INTEGER NOT NULL,
        at INTEGER, text TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS rows_file ON rows(file);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(s, lat, cyr, content='', contentless_delete=1,
        tokenize='unicode61 remove_diacritics 0');
      PRAGMA user_version=${VERSION};`);
    this.q = {
      files: db.prepare('SELECT * FROM files'),
      addFile: db.prepare('INSERT INTO files(path, chat, kind, skip) VALUES (?, ?, ?, ?)'),
      resetFile: db.prepare('UPDATE files SET chat = ?, kind = ?, skip = ?, ino = NULL, size = 0, mtime = NULL, offset = 0, users = 0, replies = 0 WHERE id = ?'),
      progress: db.prepare('UPDATE files SET offset = ?, users = users + ?, replies = replies + ?, ino = ?, size = ?, mtime = ? WHERE id = ?'),
      dropFts: db.prepare('DELETE FROM fts WHERE rowid IN (SELECT id FROM rows WHERE file = ?)'),
      dropRows: db.prepare('DELETE FROM rows WHERE file = ?'),
      dropFile: db.prepare('DELETE FROM files WHERE id = ?'),
      addRow: db.prepare('INSERT INTO rows(id, file, msg, role, at, text) VALUES (?, ?, ?, ?, ?, ?)'),
      addFts: db.prepare('INSERT INTO fts(rowid, s, lat, cyr) VALUES (?, ?, ?, ?)'),
      message: db.prepare('SELECT id, role, at, msg, text FROM rows WHERE id BETWEEN ? AND ? ORDER BY id'),
    };
    // A search counts and picks in SQL, through a temporary table on disk, so its memory does not grow with the
    // number of matches.
    db.exec('CREATE TEMP TABLE hits(msg INTEGER NOT NULL, bit INTEGER NOT NULL, w REAL NOT NULL)');
    Object.assign(this.q, {
      count: db.prepare(`SELECT rowid >> 32 AS file, rowid & 1 AS role, count(DISTINCT rowid >> 6) AS n
        FROM fts WHERE fts MATCH ? GROUP BY 1, 2`),
      hit: db.prepare('INSERT INTO temp.hits SELECT DISTINCT rowid >> 6, ?, ? FROM fts WHERE fts MATCH ?'),
      best: db.prepare(`SELECT msg, mask FROM (SELECT msg, mask, row_number() OVER (PARTITION BY msg >> 26 ORDER BY w DESC, msg DESC) AS n
        FROM (SELECT msg, sum(bit) AS mask, sum(w) AS w FROM temp.hits GROUP BY msg)) WHERE n = 1`),
      clearHits: db.prepare('DELETE FROM temp.hits'),
    });
    this.buf = Buffer.allocUnsafe(CHUNK);
  }

  close() { this.db.close(); }

  clear(id) {
    this.q.dropFts.run(id);
    this.q.dropRows.run(id);
  }

  // Bring the index up to date with these transcripts: [{path, chat, kind: claude|codex, skip}]. skip says which
  // records belong to the chat this one branched from: COPIED (Claude marks the records /branch copied), or a time
  // (Codex: the records before it). Files no longer listed leave the index. `progress({done,
  // total})` in bytes; awaits between chunks, so searches can run on what is indexed so far.
  async sync(list, progress = () => {}) {
    const wanted = new Map(list.filter((f) => f.path).map((f) => [f.path, f]));
    const known = new Map(this.q.files.all().map((r) => [r.path, r]));
    let removed = false;
    for (const [p, r] of known) {
      if (wanted.has(p)) continue;
      this.tx(() => { this.clear(r.id); this.q.dropFile.run(r.id); });
      removed = true;
    }
    const work = [];
    for (const f of wanted.values()) {
      let st;
      try { st = fs.statSync(f.path); } catch { st = null; }
      let row = known.get(f.path);
      if (!st) {
        if (row) { this.tx(() => { this.clear(row.id); this.q.dropFile.run(row.id); }); removed = true; }
        continue;
      }
      const skip = f.skip || 0;
      if (!row) {
        row = { id: Number(this.q.addFile.run(f.path, f.chat, f.kind, skip).lastInsertRowid), offset: 0, chat: f.chat, kind: f.kind, skip };
      } else if (row.chat !== f.chat || row.kind !== f.kind || row.skip !== skip || row.ino !== st.ino || st.size < row.offset) {
        // Another chat, another reading of it, or the file was replaced or cut: read it again from the start.
        const id = row.id;
        this.tx(() => { this.clear(id); this.q.resetFile.run(f.chat, f.kind, skip, id); });
        row = { id, offset: 0, chat: f.chat, kind: f.kind, skip };
        removed = true;
      } else if (row.size === st.size && row.mtime === st.mtimeMs) continue;
      row.messages = (row.users || 0) + (row.replies || 0);
      work.push({ row, st, path: f.path });
    }
    if (removed) this.db.exec('PRAGMA incremental_vacuum');
    const total = work.reduce((s, w) => s + w.st.size - w.row.offset, 0);
    let done = 0;
    for (const w of work) {
      done = await this.ingest(w, (n) => progress({ done: done + n, total })) + done;
    }
    return { files: work.length, bytes: total };
  }

  tx(fn) {
    this.db.exec('BEGIN');
    try { fn(); this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  // Read one transcript from its offset to its current size; only whole lines count (a record still being written
  // waits for its newline). Returns the bytes read.
  async ingest({ row, st, path: file }, progress) {
    const fd = fs.openSync(file, 'r');
    const buf = this.buf;
    let pos = row.offset, committed = row.offset;
    // A record longer than the buffer is gathered in `long` (grown as needed, up to MAX_LINE, for this pass only).
    let long = null, longLen = 0, longAt = 0, skipping = false;
    try {
      while (pos < st.size) {
        const n = fs.readSync(fd, buf, 0, Math.min(CHUNK, st.size - pos), pos);
        if (!n) break;
        const view = buf.subarray(0, n);
        const found = [];
        let start = 0;
        for (let nl; (nl = view.indexOf(10, start)) !== -1; start = nl + 1) {
          if (!skipping) {
            let line, at;
            if (longLen) {
              if (longLen + nl - start > MAX_LINE) line = null;
              else { long = gather(long, longLen, buf, start, nl); line = long.subarray(0, longLen + nl - start); }
              at = longAt;
            } else { line = view.subarray(start, nl); at = pos + start; }
            const rec = line && this.record(line, row);
            if (rec) found.push({ ...rec, msg: at });
          }
          longLen = 0; skipping = false;
          committed = pos + nl + 1;
        }
        if (start < n && !skipping) {
          if (longLen + n - start > MAX_LINE) { skipping = true; longLen = 0; } else {
            if (!longLen) longAt = pos + start;
            long = gather(long, longLen, buf, start, n);
            longLen += n - start;
          }
        }
        pos += n;
        this.store(row, found, committed, st);
        progress(pos - row.offset);
        await new Promise((r) => setImmediate(r));
      }
      return pos - row.offset;
    } finally { fs.closeSync(fd); }
  }

  store(row, found, committed, st) {
    let users = 0, replies = 0;
    this.tx(() => {
      for (const { role, at, text, msg } of found) {
        const n = (row.messages || 0) + users + replies;
        if (role) replies++; else users++;
        parts(text).forEach((part, i) => {
          const id = rowId(row.id, n, i, role);
          this.q.addRow.run(id, row.id, msg, role, at || null, part);
          const c = indexColumns(part);
          this.q.addFts.run(id, c.stems, c.lat, c.cyr);
        });
      }
      this.q.progress.run(committed, users, replies, st.ino, st.size, st.mtimeMs, row.id);
    });
    row.messages = (row.messages || 0) + users + replies;
  }

  // One JSONL record → {role: 0 user | 1 assistant, at, text} or null. Cheap byte checks first: most records are
  // tool calls and their output, which never become search text. (Inside a JSON string a quote is escaped, so these
  // quoted keys only match the record's own fields.)
  record(line, row) {
    if (row.kind === 'codex') {
      if (!line.includes('"event_msg"') || !(line.includes('_message"') || line.includes('Message"'))) return null;
    } else if (row.kind === 'antigravity') {
      if (!line.includes('"USER_INPUT"') && !line.includes('"PLANNER_RESPONSE"')) return null;
    } else if (row.kind === 'qwen') {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return null;
    } else if (row.kind === 'kimi') {
      if (!line.includes('"context.append_message"') && !line.includes('"content.part"')) return null;
    } else if (row.kind === 'orbit') {
      if (!line.includes('"role":"user"') && !line.includes('"role":"assistant"')) return null;
    } else if (row.kind === 'opencode') {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return null;
    } else {
      const user = line.includes('"type":"user"');
      if (user ? line.includes('"tool_result"') : !(line.includes('"type":"assistant"') && line.includes('"type":"text"'))) return null;
    }
    const json = withoutBase64(line);
    if (json.length > MAX_PARSE) return null;
    let o;
    try { o = JSON.parse(json.toString('utf8')); } catch { return null; }
    if (!o || typeof o !== 'object') return null;
    let text = null, role = 0;
    if (row.kind === 'codex') {
      text = codexUserText(o);
      if (!text) { text = codexAgentText(o); role = 1; }
    } else if (row.kind === 'antigravity' || row.kind === 'qwen' || row.kind === 'kimi' || row.kind === 'opencode' || row.kind === 'orbit') {
      const msg = { antigravity: antigravityMessage, qwen: qwenMessage, kimi: kimiMessage, opencode: opencodeMessage, orbit: orbitMessage }[row.kind](o);
      if (!msg) return null;
      return { role: msg.role === 'user' ? 0 : 1, at: msg.ts, text: msg.text.slice(0, MAX_TEXT) };
    } else if (o.type === 'user') {
      text = promptText(o);
    } else if (o.type === 'assistant' && !o.isSidechain && Array.isArray(o.message?.content)) {
      text = o.message.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
      role = 1;
    }
    if (!text || !text.trim()) return null;
    const at = Date.parse(o.timestamp) || 0;
    if (row.skip === COPIED ? o.forkedFrom : row.skip && at && at < row.skip) return null;
    return { role, at, text: text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text };
  }

  // Rank the chats in `scope` ([{id, label, name, lastActive}]) for these terms; → [{id, nameRanges, snippet}].
  search(terms, scope, { latest = false, limit = 20 } = {}) {
    if (!terms.length) return [];
    const chatOf = new Map();
    const stats = new Map();
    for (const f of this.q.files.all()) {
      chatOf.set(f.id, f.chat);
      const s = stats.get(f.chat) || { user: 0, assistant: 0 };
      s.user += f.users; s.assistant += f.replies;
      stats.set(f.chat, s);
    }
    const exprs = terms.map(matchExpr);
    const counts = new Map(); // chat → [{user, assistant}] per term
    exprs.forEach((expr, i) => {
      for (const { file, role, n } of this.q.count.all(expr)) {
        const chat = chatOf.get(file);
        let per = counts.get(chat);
        if (!per) counts.set(chat, (per = terms.map(() => ({ user: 0, assistant: 0 }))));
        per[i][role ? 'assistant' : 'user'] += n;
      }
    });
    const best = (weights) => {
      const out = new Map();
      this.tx(() => {
        exprs.forEach((expr, i) => this.q.hit.run(1 << i, weights[i], expr));
        for (const { msg, mask } of this.q.best.all()) {
          const chat = chatOf.get(Math.floor(msg / 2 ** 26));
          const prev = out.get(chat);
          const w = weights.reduce((s, x, i) => s + (mask & (1 << i) ? x : 0), 0);
          if (!prev || w > prev.w) out.set(chat, { key: msg, mask, w });
        }
        this.q.clearHits.run();
      });
      return out;
    };
    const chats = scope.map((c) => ({ ...c, ...(stats.get(c.id) || { user: 0, assistant: 0 }) }));
    return rankChats(terms, chats, { counts, best }, { latest, limit }).map((r) => {
      let snip = null;
      if (r.best != null) {
        // The part of the message with the most terms.
        let top = null, topCount = -1;
        for (const row of this.q.message.all(r.best * 64, r.best * 64 + 63)) {
          const { terms: count, ...m } = snippet(row.text, terms);
          if (count > topCount) { top = { ...m, role: row.role ? 'assistant' : 'user', at: row.at || null, msg: row.msg }; topCount = count; }
        }
        snip = top;
      }
      return { id: r.id, nameRanges: r.nameRanges, snippet: snip };
    });
  }
}

// Append buf[from, to) to the long-record buffer `into` (holding `len` bytes), growing it by doubling.
function gather(into, len, buf, from, to) {
  const need = len + to - from;
  if (!into || into.length < need) {
    const bigger = Buffer.allocUnsafe(Math.min(MAX_LINE, Math.max(need, (into?.length || CHUNK) * 2)));
    if (into) into.copy(bigger, 0, 0, len);
    into = bigger;
  }
  buf.copy(into, len, from, to);
  return into;
}

// A prompt with a pasted image is mostly the image, base64 inside "data": cut those out, in place (the record's bytes
// are not needed after it), so a big record costs its text, not its picture.
function withoutBase64(line) {
  if (line.length < 65536) return line;
  let out = 0, from = 0, cut = false;
  for (let p = line.indexOf(DATA); p !== -1; p = line.indexOf(DATA, from)) {
    const body = p + DATA.length;
    const end = line.indexOf(34, body); // the closing quote: base64 has none
    if (end === -1) break;
    const image = end - body >= 512;
    out += line.copy(line, out, from, image ? body : end);
    cut ||= image;
    from = end;
  }
  if (!cut) return line;
  out += line.copy(line, out, from, line.length);
  return line.subarray(0, out);
}

function parts(text) {
  if (text.length <= PART * 1.5) return [text];
  const out = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + PART);
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end);
      if (space > start + PART / 2) end = space;
    }
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}

// A term as an FTS5 query over the stems, with the cross-alphabet key in the other alphabet's column.
export function matchExpr(t) {
  const q = (s) => `"${s}"`;
  if (t.tokens.length > 1) return `s : ${q(t.tokens.join(' '))}${t.open ? '*' : ''}`; // "a b"*: b is a prefix
  const ors = new Set();
  for (const a of t.alts) ors.add(a.length >= PREFIX_MIN ? q(a) + '*' : q(a));
  if (t.prefix) ors.add(q(t.prefix) + '*');
  let expr = `s : (${[...ors].join(' OR ')})`;
  if (t.cross) expr += ` OR ${t.cross.script === 'cyr' ? 'lat' : 'cyr'} : ${q(t.cross.key)}`;
  return expr;
}
