// Qwen Code's interactive terminal and its chat history. Real picks a new chat's session id (--session-id), so the
// chat has its id from the start; Qwen reports its activity through OSC 7501 (pty.js). Its history is one append-only
// file per chat, <runtime dir>/projects/<cwd with non-alphanumerics as '-'>/chats/<id>.jsonl, every record with the
// chat's folder, so chats started in any terminal are listed too. Qwen signs in inside its own terminal (/auth).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PtyRuntime } from './pty.js';
import { HttpError, QWEN_BIN, QWEN_DIR, pidAlive, readJson } from './util.js';
import { refreshStatus } from './accounts.js';
import { transcriptSummary } from './chat.js';

// --session-id takes a UUID (v1 to v5); a chat file is named after its id.
export const qwenSessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHAT_FILE = /^([0-9a-f-]{36})\.jsonl$/i;
// QWEN_RUNTIME_DIR moves the history (not the settings), as it does for qwen.
const historyRoot = () => process.env.QWEN_RUNTIME_DIR ? path.resolve(process.env.QWEN_RUNTIME_DIR) : QWEN_DIR;

// The first record: the chat's folder and when it started. Read again only when the file is replaced.
async function firstRecord(file) {
  let fh;
  try {
    fh = await fs.promises.open(file, 'r');
    const buf = Buffer.alloc(256 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const line = buf.toString('utf8', 0, bytesRead).split('\n')[0];
    return JSON.parse(line);
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

// A name the user gave the chat (/rename); Qwen's own titles are its first prompt, which Real shows anyway.
function customTitle(file) {
  const t = readJson(file.replace(/\.jsonl$/, '.title.json'), null);
  return t?.source === 'manual' && typeof t.displayName === 'string' && t.displayName.trim() ? t.displayName.trim() : null;
}

const summaries = new Map(); // file -> summary
// Every Qwen chat on this computer: id -> {sessionId, cwd, startedAt, name, file, firstPrompt, lastPrompt, lastReply,
// userCount, lastActive}.
export async function scanQwen() {
  const root = path.join(historyRoot(), 'projects');
  let projects = [];
  try { projects = await fs.promises.readdir(root); } catch {}
  const files = [];
  await Promise.all(projects.map(async (dir) => {
    const chats = path.join(root, dir, 'chats');
    let names = [];
    try { names = await fs.promises.readdir(chats); } catch { return; }
    for (const n of names) if (CHAT_FILE.test(n)) files.push(path.join(chats, n));
  }));
  const found = new Map();
  const seen = new Set();
  await Promise.all(files.map(async (file) => {
    seen.add(file);
    const prev = summaries.get(file);
    let info = await transcriptSummary(file, 'qwen', prev).catch(() => prev);
    if (!info) return summaries.delete(file);
    if (info !== prev || !info.cwd) {
      // The first line may still be half written: it is read again until it names the folder.
      const head = info.ino === prev?.ino && prev?.cwd ? prev : await firstRecord(file);
      info = { ...info, cwd: head?.cwd || null, sessionId: head?.sessionId || path.basename(file, '.jsonl'), startedAt: info.startedAt || Date.parse(head?.timestamp) || null, name: customTitle(file) };
    }
    summaries.set(file, info);
    if (info.cwd && qwenSessionId.test(info.sessionId)) found.set(info.sessionId.toLowerCase(), info);
  }));
  for (const file of summaries.keys()) if (!seen.has(file)) summaries.delete(file);
  return found;
}

// Chats open in a running Qwen Code: qwen registers each session in <QWEN_HOME>/sessions/<pid>.json. Real's own are
// among them (under the pid of qwen's worker process, which may not be the PTY's), so callers check Real's first.
export function qwenElsewhere() {
  const dir = path.join(QWEN_DIR, 'sessions');
  const out = new Map(); // id -> pid
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const pid = Number(n.replace(/\.json$/, ''));
    if (!Number.isInteger(pid) || pid <= 0 || !pidAlive(pid)) continue;
    const s = readJson(path.join(dir, n), null);
    if (typeof s?.sessionId === 'string') out.set(s.sessionId.toLowerCase(), pid);
  }
  return out;
}

class QwenRuntime extends PtyRuntime {
  constructor() {
    // Qwen shows its status in the terminal title too; Real reads the OSC 7501 report, which also says why it waits.
    super({ bin: QWEN_BIN, env: () => ({ ...process.env, PI_PROGRAM_STATUS: '1' }), ready: (text, proc) => proc.status === 'idle', label: 'Qwen Code', programStatus: true });
  }

  // A new chat (`id` unset: Real picks it) or one to continue (`id`). Qwen submits the first prompt itself once it is
  // ready; a resumed chat gets one through send().
  async start({ cwd, id, prompt, startedAt, args: extra = [] }) {
    if (id && this.get(id)) return this.get(id);
    if (id && !qwenSessionId.test(id)) throw new HttpError(400, { error: 'bad_agent', message: 'Invalid Qwen Code session ID.' });
    if (!cwd || !fs.existsSync(cwd)) throw new HttpError(400, { error: 'bad_root', message: 'This chat’s folder no longer exists.' });
    const status = await refreshStatus(null, 'qwen');
    if (status?.problem === 'not_installed') throw new HttpError(400, { error: 'not_installed', agent: 'qwen', message: 'Install Qwen Code to open this chat (npm i -g @qwen-code/qwen-code).' });
    if (id && this.get(id)) return this.get(id);
    const sessionId = id ? id.toLowerCase() : randomUUID();
    const args = id ? ['--resume', sessionId, ...extra] : ['--session-id', sessionId, ...extra];
    // One argument with '=', so a prompt that starts with a dash (--yolo) stays the prompt, not one of qwen's flags.
    if (!id && prompt?.trim()) args.push(`--prompt-interactive=${prompt}`);
    let proc;
    try {
      proc = this.spawn(args, { cwd });
    } catch (e) {
      throw new HttpError(502, { error: 'start_failed', message: `Could not start Qwen Code. ${e.message}` });
    }
    Object.assign(proc, { id: sessionId, startedAt: startedAt || Date.now(), status: 'unknown', fresh: !id });
    this.procs.set(sessionId, proc);
    // A sign-in made in the terminal (/auth) shows in the account chip.
    proc.ready.then((ready) => { if (ready && !status?.loggedIn) refreshStatus(null, 'qwen'); });
    return proc;
  }
}

export const qwenRuntime = new QwenRuntime();

// A chat Real started has a history file once it got its first message.
export function qwenHasHistory(proc) {
  if ([...summaries.values()].some((s) => s.sessionId?.toLowerCase() === proc.id)) return true;
  const file = path.join(historyRoot(), 'projects', String(proc.cwd || '').replace(/[^a-zA-Z0-9]/g, '-'), 'chats', `${proc.id}.jsonl`);
  return fs.existsSync(file);
}
