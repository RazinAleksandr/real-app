// Orbit (https://github.com/RazinAleksandr/orbit-agent), the small proactive agent made for Real: its interactive
// terminal and its chat history. Real picks a new chat's session id (--session-id); Orbit reports its activity through
// OSC 7501 (pty.js). Its history is one append-only file per chat, ~/.orbit-agent/sessions/<id>.jsonl, whose first line
// names the chat's folder, so chats started in any terminal are listed too. A running Orbit says which chat it has open
// in ~/.orbit-agent/open/<pid>.json. It has no sign-in of its own: it uses the one of Codex, or an API key.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PtyRuntime } from './pty.js';
import { HttpError, ORBIT_AGENT_BIN, ORBIT_AGENT_DIR, pidAlive, readJson } from './util.js';
import { refreshStatus } from './accounts.js';
import { transcriptSummary } from './chat.js';

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSIONS = path.join(ORBIT_AGENT_DIR, 'sessions');

// The first line: {type: 'session', ts, id, cwd}. Null while it is still being written.
async function firstRecord(file) {
  let fh;
  try {
    fh = await fs.promises.open(file, 'r');
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(16 * 1024), 0, 16 * 1024, 0);
    const o = JSON.parse(buffer.toString('utf8', 0, bytesRead).split('\n')[0]);
    return o.type === 'session' ? o : null;
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

const summaries = new Map(); // file -> summary
// Every Orbit chat on this computer: id -> {sessionId, cwd, startedAt, file, firstPrompt, lastPrompt, lastReply,
// userCount, lastActive}.
export async function scanOrbit() {
  let names = [];
  try { names = await fs.promises.readdir(SESSIONS); } catch {}
  const files = names.filter((n) => n.endsWith('.jsonl') && SESSION_ID.test(n.slice(0, -6))).map((n) => path.join(SESSIONS, n));
  const found = new Map();
  await Promise.all(files.map(async (file) => {
    const prev = summaries.get(file);
    let info = await transcriptSummary(file, 'orbit', prev).catch(() => prev);
    if (!info) return summaries.delete(file);
    if (!info.cwd) {
      const head = await firstRecord(file);
      info = { ...info, sessionId: path.basename(file, '.jsonl').toLowerCase(), cwd: head?.cwd || null, startedAt: Number(head?.ts) || null };
    }
    summaries.set(file, info);
    if (info.cwd) found.set(info.sessionId, info);
  }));
  const seen = new Set(files);
  for (const file of summaries.keys()) if (!seen.has(file)) summaries.delete(file);
  return found;
}

// The chats open in a running Orbit: id -> pid. Real's own are among them, so callers check Real's first.
export function orbitElsewhere() {
  const dir = path.join(ORBIT_AGENT_DIR, 'open');
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const pid = Number(n.replace(/\.json$/, ''));
    if (!Number.isInteger(pid) || pid <= 0 || !pidAlive(pid)) continue;
    const id = readJson(path.join(dir, n), null)?.sessionId;
    if (typeof id === 'string') out.set(id.toLowerCase(), pid);
  }
  return out;
}

// Real's own ORBIT_* variables stay out of it; the ones that say where Orbit and its Codex are go through.
const environment = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_') || k.startsWith('ORBIT_AGENT_') || k === 'ORBIT_CODEX_BIN'));

class OrbitRuntime extends PtyRuntime {
  constructor() {
    super({ bin: ORBIT_AGENT_BIN, env: environment, ready: () => false, label: 'Orbit', programStatus: true });
  }

  // A new chat (`id` unset: Real picks it) or one to continue (`id`). Orbit submits the first prompt itself once it is
  // ready; a resumed chat gets one through send().
  async start({ cwd, id, prompt, startedAt, args: extra = [] }) {
    if (id && this.get(id)) return this.get(id);
    if (id && !SESSION_ID.test(id)) throw new HttpError(400, { error: 'bad_agent', message: 'Invalid Orbit session ID.' });
    if (!cwd || !fs.existsSync(cwd)) throw new HttpError(400, { error: 'bad_root', message: 'This chat’s folder no longer exists.' });
    const status = await refreshStatus(null, 'orbit');
    if (status?.problem === 'not_installed') throw new HttpError(400, { error: 'not_installed', agent: 'orbit', message: 'Install Orbit to open this chat (npm i -g github:RazinAleksandr/orbit-agent).' });
    if (id && this.get(id)) return this.get(id);
    const sessionId = id ? id.toLowerCase() : randomUUID();
    const args = [id ? '--resume' : '--session-id', sessionId, ...extra];
    // One argument with '=', so a prompt that starts with a dash stays the prompt, not one of Orbit's flags.
    if (!id && prompt?.trim()) args.push(`--prompt-interactive=${prompt}`);
    let proc;
    try {
      proc = this.spawn(args, { cwd });
    } catch (e) {
      throw new HttpError(502, { error: 'start_failed', message: `Could not start Orbit. ${e.message}` });
    }
    Object.assign(proc, { id: sessionId, startedAt: startedAt || Date.now(), status: 'unknown', fresh: !id });
    this.procs.set(sessionId, proc);
    return proc;
  }

  // Each report may follow a session change (/new or /resume in the terminal): the tab follows the chat its process has
  // open. Orbit takes keys from its first report on, also while it works or asks something, so an answer to an approval in
  // the first turn is not held back.
  onProgramStatus(proc, report) {
    if (proc.alive) this.follow(proc);
    super.onProgramStatus(proc, report);
    proc.approval = report.state === 'blocked' && report.kind === 'approval';
    proc.setReady(true);
  }

  // An approval is answered with a key: y, n or a (yes to all). Enter means yes there whatever was pasted before it, so
  // a text is never typed at it: anything but a plain yes refuses the action, and other words then go in as a message.
  async send(id, text, submit, options) {
    const proc = this.get(id);
    const answer = String(text || '').trim().toLowerCase();
    if (!proc?.approval || !answer) return super.send(id, text, submit, options);
    const key = ['y', 'yes', 'да'].includes(answer) ? 'y' : answer === 'a' ? 'a' : 'n';
    proc.approval = false;
    proc.p.write(key);
    if (key === 'n' && !['n', 'no', 'нет'].includes(answer)) return super.send(id, text, submit, options);
  }

  follow(proc) {
    let id = null;
    for (const [sid, pid] of orbitElsewhere()) if (pid === proc.pid) id = sid;
    if (!id || id === proc.id || this.procs.has(id)) return;
    const from = proc.id;
    const empty = proc.fresh && !orbitHasHistory(proc);
    this.procs.delete(from);
    proc.id = id;
    proc.fresh = true;
    this.procs.set(id, proc);
    this.emit('renamed', { from, to: id, empty });
  }
}

export const orbitRuntime = new OrbitRuntime();

// A chat Real started has a history file once it got its first message.
export const orbitHasHistory = (proc) => fs.existsSync(path.join(SESSIONS, `${proc.id}.jsonl`));
