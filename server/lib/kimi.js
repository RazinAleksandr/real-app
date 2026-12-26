// Kimi Code's interactive terminal and its chat history. Kimi starts a session at its first message and takes no id
// from the caller, so a new chat has a temporary id until then (pending, as in Antigravity). Its real id comes from
// the lock Kimi holds for an open session, <KIMI_CODE_HOME>/locks/sessions/<id>.lock, which names the process: the
// PTY's own pid, never a guess from the folder. Kimi reports its activity through OSC 7501 (pty.js), and signs in
// inside its own terminal (/login, or a provider's key in config.toml).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PtyRuntime } from './pty.js';
import { HttpError, KIMI_BIN, KIMI_DIR, pidAlive, readJson } from './util.js';
import { refreshStatus } from './accounts.js';
import { transcriptSummary } from './chat.js';

export const kimiSessionId = /^session_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOCK_FILE = /^(session_[0-9a-f-]{36})\.lock$/;

// Open sessions: id -> pid of the Kimi process that holds it.
function openSessions() {
  const dir = path.join(KIMI_DIR, 'locks', 'sessions');
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const id = n.match(LOCK_FILE)?.[1];
    const pid = id && readJson(path.join(dir, n), null)?.pid;
    if (Number.isInteger(pid) && pid > 0 && pidAlive(pid)) out.set(id, pid);
  }
  return out;
}

// Chats open in a Kimi Code that Real did not start (callers check Real's own first).
export const kimiElsewhere = openSessions;

const summaries = new Map(); // session folder -> summary
// Every Kimi chat on this computer, from <KIMI_CODE_HOME>/sessions/<folder key>/<id>/: state.json has the folder, the
// title and whether Kimi archived it; agents/main/wire.jsonl the conversation. id -> {sessionId, cwd, startedAt, name,
// file, firstPrompt, lastPrompt, lastReply, userCount, lastActive}.
export async function scanKimi() {
  const root = path.join(KIMI_DIR, 'sessions');
  let keys = [];
  try { keys = await fs.promises.readdir(root); } catch {}
  const dirs = [];
  await Promise.all(keys.map(async (key) => {
    let names = [];
    try { names = await fs.promises.readdir(path.join(root, key)); } catch { return; }
    for (const n of names) if (kimiSessionId.test(n)) dirs.push(path.join(root, key, n));
  }));
  const found = new Map();
  const seen = new Set();
  await Promise.all(dirs.map(async (dir) => {
    seen.add(dir);
    const state = readJson(path.join(dir, 'state.json'), null);
    if (!state || state.archived || typeof state.cwd !== 'string') return;
    const prev = summaries.get(dir);
    const info = await transcriptSummary(path.join(dir, 'agents', 'main', 'wire.jsonl'), 'kimi', prev).catch(() => prev);
    if (!info) return summaries.delete(dir);
    summaries.set(dir, info);
    const id = path.basename(dir);
    const name = state.isCustomTitle && typeof state.title === 'string' && state.title.trim() ? state.title.trim() : null;
    found.set(id, { ...info, sessionId: id, cwd: state.cwd, startedAt: Number(state.createdAt) || null, name });
  }));
  for (const dir of summaries.keys()) if (!seen.has(dir)) summaries.delete(dir);
  return found;
}

class KimiRuntime extends PtyRuntime {
  constructor() {
    super({
      bin: KIMI_BIN,
      // Kimi updates itself at start unless told not to; Real leaves updates to the user, as it does for Codex.
      env: () => ({ ...process.env, PI_PROGRAM_STATUS: '1', KIMI_CODE_NO_AUTO_UPDATE: '1', KIMI_CLI_NO_AUTO_UPDATE: '1' }),
      ready: (text, proc) => proc.status === 'idle',
      label: 'Kimi Code',
      programStatus: true,
    });
  }

  // A new chat (`id` unset) or one to continue (`id`, in the folder it ran in). Kimi has no flag for a first message:
  // Real types it once Kimi's prompt takes input (after the folder trust question, if Kimi asks it).
  async start({ cwd, id, prompt, startedAt, args = [] }) {
    if (id && this.get(id)) return this.get(id);
    if (id && !kimiSessionId.test(id)) throw new HttpError(400, { error: 'bad_agent', message: 'Invalid Kimi Code session ID.' });
    if (!cwd || !fs.existsSync(cwd)) throw new HttpError(400, { error: 'bad_root', message: 'This chat’s folder no longer exists.' });
    const status = await refreshStatus(null, 'kimi');
    if (status?.problem === 'not_installed') throw new HttpError(400, { error: 'not_installed', agent: 'kimi', message: 'Install Kimi Code to open this chat (npm i -g @moonshot-ai/kimi-code).' });
    if (id && this.get(id)) return this.get(id);
    let proc;
    try {
      proc = this.spawn(id ? ['--session', id] : args, { cwd }); // a session keeps its permissions
    } catch (e) {
      throw new HttpError(502, { error: 'start_failed', message: `Could not start Kimi Code. ${e.message}` });
    }
    Object.assign(proc, { id: id || randomUUID(), pending: !id, startedAt: startedAt || Date.now(), status: 'unknown' });
    this.procs.set(proc.id, proc);
    if (!id && prompt?.trim()) this.send(proc.id, prompt, true, { patient: true }).catch(() => {});
    // A sign-in made in the terminal (/login) shows in the account chip.
    proc.ready.then((ready) => { if (ready && !status?.loggedIn) refreshStatus(null, 'kimi'); });
    return proc;
  }

  // Each report may follow a session change: the first message starts the session, /new or /resume in the terminal
  // switch to another one. The tab follows the session its process holds.
  onProgramStatus(proc, report) {
    if (proc.alive) this.follow(proc);
    super.onProgramStatus(proc, report);
    // The first message's lock may come a moment after Kimi reports the turn: look again before the turn ends.
    if (proc.pending && proc.status === 'working') setTimeout(() => proc.alive && this.follow(proc), 1000);
  }

  follow(proc) {
    let id = null;
    for (const [sid, pid] of openSessions()) if (pid === proc.pid) id = sid;
    if (!id || id === proc.id) return;
    const from = proc.id;
    const pending = proc.pending;
    this.procs.delete(from);
    proc.id = id;
    proc.pending = false;
    this.procs.set(id, proc);
    this.emit('renamed', { from, to: id, pending });
  }
}

export const kimiRuntime = new KimiRuntime();
