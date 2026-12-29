// OpenCode (2.x): its interactive terminal and its chat history. Every OpenCode terminal is a client of one OpenCode
// service per user, where the chats run and are stored (one SQLite database), so a chat may be open in several
// terminals at once, and closing a terminal does not end the turn it runs: Stop asks the service to interrupt it first.
// Real picks a new chat's id (`--session`), as for Qwen Code. OpenCode reports its activity through OSC 7501 (pty.js);
// it works without a sign-in (its free models), and providers are connected inside its terminal (/connect).
//
// The rest of Real reads chats as append-only JSONL (the chat view, search, notifications, the brain), so each OpenCode
// chat gets a copy of its finished messages in ORBIT_HOME/cache/opencode/<id>.jsonl, added to as the chat goes on.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { PtyRuntime } from './pty.js';
import { HttpError, OPENCODE_BIN, OPENCODE_DATA_DIR, OPENCODE_STATE_DIR, ORBIT_HOME, readJson } from './util.js';
import { refreshStatus } from './accounts.js';
import { argsTitle, transcriptSummary } from './chat.js';

export const opencodeSessionId = /^ses_[0-9A-Za-z]{20,40}$/;
const OUTPUT_MAX = 600;
const MIRROR_DIR = path.join(ORBIT_HOME, 'cache', 'opencode');

// OPENCODE_DB moves the database, as it does for opencode (a bare name stays in its data folder).
export function opencodeDb() {
  const f = process.env.OPENCODE_DB;
  if (f && f !== ':memory:') return path.isAbsolute(f) ? f : path.join(OPENCODE_DATA_DIR, f);
  return path.join(OPENCODE_DATA_DIR, 'opencode.db');
}

// A new session id shaped like OpenCode's own (time descending, then random), so chats sort as opencode sorts them.
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export function newSessionId(now = Date.now()) {
  const time = (~(BigInt(now) * 0x1000n) & 0xffffffffffffn).toString(16).padStart(12, '0');
  return `ses_${time}${[...randomBytes(14)].map((b) => B62[b % 62]).join('')}`;
}

let sqlite = null;
async function openDb(file) {
  if (!sqlite) {
    // node:sqlite says it is experimental once, on first use; that is not news for the server log.
    const emit = process.emitWarning;
    process.emitWarning = () => {};
    try { sqlite = await import('node:sqlite'); } finally { process.emitWarning = emit; }
  }
  return new sqlite.DatabaseSync(file, { readOnly: true });
}

const parse = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };
const clip = (s) => (s.length > OUTPUT_MAX ? s.slice(0, OUTPUT_MAX) + '…' : s);
const textOf = (content) => (Array.isArray(content) ? content : []).filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n').trim();

// One part of a reply → a mirror record (thinking and unknown parts → null).
function partRecord(p, ts, seq) {
  if (p?.type === 'text' && typeof p.text === 'string' && p.text.trim()) return { type: 'assistant', ts, text: p.text.trim(), seq };
  if (p?.type !== 'tool' || typeof p.name !== 'string') return null;
  const st = p.state || {};
  const output = textOf(st.content) || (typeof st.error?.message === 'string' ? st.error.message : '');
  return { type: 'tool', ts: Number(p.time?.created) || ts, name: p.name, title: argsTitle(st.input || {}), status: st.status === 'error' ? 'error' : 'ok', ...(output && { output: clip(output) }), seq };
}

// The last record's seq of a mirror (−1: none yet).
function lastSeq(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, 256 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').trimEnd().split('\n');
    return Number(parse(lines[lines.length - 1]).seq ?? -1);
  } catch { return -1; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// Add a session's messages finished since the mirror's last one. A reply is copied once it is complete with its tools'
// results, or once its turn ended (stopped half way): the mirror only grows, as a transcript does.
function syncMirror(db, id, m) {
  const max = db.prepare('SELECT max(seq) AS seq FROM session_message WHERE session_id = ?').get(id)?.seq ?? -1;
  if (max < m.seq) {
    // Messages were taken back (/undo): the copy starts again, as a new file, so search reads it again too.
    const tmp = `${m.file}.tmp`;
    fs.writeFileSync(tmp, '');
    fs.renameSync(tmp, m.file);
    m.seq = -1;
  }
  const rows = db.prepare('SELECT id, type, seq, time_created, data FROM session_message WHERE session_id = ? AND seq > ? ORDER BY seq').all(id, m.seq);
  if (!rows.length) return true;
  const parts = new Map();
  for (const p of db.prepare('SELECT message_id, ordinal, data FROM session_part WHERE session_id = ? AND message_id IN (SELECT id FROM session_message WHERE session_id = ? AND seq > ?) ORDER BY ordinal').all(id, id, m.seq)) {
    if (!parts.has(p.message_id)) parts.set(p.message_id, []);
    parts.get(p.message_id).push(parse(p.data));
  }
  const ended = Math.max(-1, ...rows.filter((r) => r.type === 'idle').map((r) => r.seq));
  const out = [];
  let complete = true;
  for (const r of rows) {
    const d = parse(r.data);
    const ts = Number(r.time_created) || 0;
    if (r.type === 'user') {
      if (typeof d.text === 'string' && d.text.trim()) out.push({ type: 'user', ts, text: d.text.trim(), seq: r.seq });
    } else if (r.type === 'assistant') {
      const items = parts.get(r.id) || (Array.isArray(d.content) ? d.content : []);
      const done = (d.time?.completed || d.error) && items.every((p) => p?.type !== 'tool' || p.state?.status === 'completed' || p.state?.status === 'error');
      if (!done && r.seq > ended) { complete = false; break; }
      for (const p of items) { const rec = partRecord(p, ts, r.seq); if (rec) out.push(rec); }
    } else if (r.type === 'shell' && typeof d.command === 'string') {
      // A command the user ran with !
      const output = typeof d.output === 'string' ? d.output.trim() : '';
      out.push({ type: 'tool', ts, name: 'shell', title: d.command, status: d.exit === 0 ? 'ok' : 'error', ...(output && { output: clip(output) }), seq: r.seq });
    }
    m.seq = r.seq;
  }
  if (out.length) fs.appendFileSync(m.file, out.map((o) => JSON.stringify(o)).join('\n') + '\n');
  return complete;
}

const mirrors = new Map(); // id -> {file, seq, updated, info}
// Every OpenCode chat on this computer (not a sub-agent's, not archived): id -> {sessionId, cwd, startedAt, name, file,
// firstPrompt, lastPrompt, lastReply, userCount, lastActive}.
export async function scanOpenCode() {
  const found = new Map();
  const file = opencodeDb();
  if (!fs.existsSync(file)) return found;
  let db;
  try {
    db = await openDb(file);
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_v2'").get()) return found; // OpenCode 1.x only
    const rows = db.prepare('SELECT id, directory, time_created, time_updated FROM session_v2 WHERE parent_id IS NULL AND time_archived IS NULL').all();
    fs.mkdirSync(MIRROR_DIR, { recursive: true });
    const ids = new Set();
    for (const r of rows) {
      if (!opencodeSessionId.test(r.id) || typeof r.directory !== 'string') continue;
      ids.add(r.id);
      let m = mirrors.get(r.id);
      if (!m) {
        const f = path.join(MIRROR_DIR, `${r.id}.jsonl`);
        m = { file: f, seq: lastSeq(f), updated: null, info: null };
        if (m.seq < 0) fs.writeFileSync(f, '');
        mirrors.set(r.id, m);
      }
      if (m.updated !== r.time_updated) {
        try {
          // A reply still being written is copied on a later pass.
          m.updated = syncMirror(db, r.id, m) ? r.time_updated : null;
        } catch { m.updated = null; }
      }
      m.info = await transcriptSummary(m.file, 'opencode', m.info).catch(() => m.info);
      if (m.info) found.set(r.id, { ...m.info, sessionId: r.id, cwd: r.directory, startedAt: Number(r.time_created) || null, name: null });
    }
    // Chats deleted or archived in OpenCode: their copies go.
    for (const id of mirrors.keys()) if (!ids.has(id)) mirrors.delete(id);
    for (const n of fs.readdirSync(MIRROR_DIR)) if (n.endsWith('.jsonl') && !ids.has(n.slice(0, -6))) fs.rmSync(path.join(MIRROR_DIR, n), { force: true });
  } catch {
    // The database is being migrated or replaced: the next pass reads it.
  } finally {
    db?.close();
  }
  return found;
}

// The sub-agents' chats under this one, which `opencode session delete` deletes with it.
export async function opencodeSubs(id) {
  if (!fs.existsSync(opencodeDb())) return [];
  const db = await openDb(opencodeDb());
  try {
    return db.prepare('WITH RECURSIVE under(id) AS (SELECT id FROM session_v2 WHERE parent_id = ? UNION SELECT s.id FROM session_v2 s JOIN under u ON s.parent_id = u.id) SELECT id FROM under').all(id).map((r) => r.id);
  } finally { db.close(); }
}

// Interrupt a chat's turn in the OpenCode service (closing its terminal would leave it running there).
async function interrupt(id) {
  const service = readJson(path.join(OPENCODE_STATE_DIR, 'service.json'), null);
  if (typeof service?.url !== 'string' || typeof service.password !== 'string') return;
  await fetch(`${service.url.replace(/\/$/, '')}/api/session/${encodeURIComponent(id)}/interrupt`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`opencode:${service.password}`).toString('base64')}` },
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

class OpenCodeRuntime extends PtyRuntime {
  constructor() {
    super({
      bin: OPENCODE_BIN,
      // The first terminal starts the OpenCode service with its environment, which then serves the user's own
      // terminals too: Real's own variables stay out. Updates are the user's, as for the other agents.
      env: () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_'))), OPENCODE_DISABLE_AUTOUPDATE: '1' }),
      ready: (text, proc) => proc.status === 'idle',
      label: 'OpenCode',
      programStatus: true,
    });
  }

  // A new chat (`id` unset: Real picks it) or one to continue (`id`). OpenCode submits the first prompt itself once its
  // models are loaded; a session is made at the first message, under the id given.
  async start({ cwd, id, prompt, startedAt }) {
    if (id && this.get(id)) return this.get(id);
    if (id && !opencodeSessionId.test(id)) throw new HttpError(400, { error: 'bad_agent', message: 'Invalid OpenCode session ID.' });
    if (!cwd || !fs.existsSync(cwd)) throw new HttpError(400, { error: 'bad_root', message: 'This chat’s folder no longer exists.' });
    const status = await refreshStatus(null, 'opencode');
    if (status?.problem === 'not_installed') throw new HttpError(400, { error: 'not_installed', agent: 'opencode', message: 'Install OpenCode to open this chat (npm i -g @opencode/cli).' });
    if (status?.problem === 'outdated') throw new HttpError(400, { error: 'not_installed', agent: 'opencode', message: 'Real runs OpenCode 2: update it (npm i -g @opencode/cli).' });
    if (id && this.get(id)) return this.get(id);
    const sessionId = id || newSessionId();
    const args = ['--session', sessionId];
    if (!id && prompt?.trim()) args.push(`--prompt=${prompt}`);
    let proc;
    try {
      proc = this.spawn(args, { cwd });
    } catch (e) {
      throw new HttpError(502, { error: 'start_failed', message: `Could not start OpenCode. ${e.message}` });
    }
    Object.assign(proc, { id: sessionId, startedAt: startedAt || Date.now(), status: 'unknown', fresh: !id });
    this.procs.set(sessionId, proc);
    return proc;
  }

  async stop(id) {
    const proc = this.get(id);
    if (proc && (proc.status === 'working' || proc.status === 'needs_input')) await interrupt(id);
    return super.stop(id);
  }
}

export const opencodeRuntime = new OpenCodeRuntime();

// A chat Real started has a session once it got its first message.
export async function opencodeHasHistory(proc) {
  if (mirrors.has(proc.id)) return true;
  let db;
  try {
    db = await openDb(opencodeDb());
    return !!db.prepare('SELECT 1 FROM session_v2 WHERE id = ?').get(proc.id);
  } catch { return false; } finally { db?.close(); }
}
