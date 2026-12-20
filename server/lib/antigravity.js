// Google Antigravity's interactive terminal. A session-only title command receives the native
// conversation id and activity, including approval prompts and tasks that outlive the main turn.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PtyRuntime } from './pty.js';
import { AGY_BIN, HOME, HttpError } from './util.js';
import { refreshStatus } from './accounts.js';
import { readMessages } from './chat.js';

const conversationId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function antigravityStatus(event) {
  if (event.tool_confirmation_pending || event.agent_state === 'reviewing') return 'needs_input';
  if (event.agent_state === 'error') return 'failed';
  if (event.agent_state === 'working' || event.agent_state === 'tool_use' || event.task_count > 0 ||
      event.pending_input_count > 0 || (Array.isArray(event.subagents) && event.subagents.some(s => s?.status === 'running'))) return 'working';
  return event.agent_state === 'idle' ? 'idle' : 'unknown';
}

// Some CLI builds report the app's transcript path even though they write in antigravity-cli.
// Resolve only a registered UUID under either known root, never a path supplied by a terminal.
const summaries = new Map();
async function summary(id) {
  if (!conversationId.test(id)) return null;
  for (const product of ['antigravity-cli', 'antigravity']) {
    const root = path.join(HOME, '.gemini', product);
    // 'agy conversations clean' removes the conversation database but leaves its transcript behind.
    // Never resurrect a deleted chat from those leftover logs on the next scan.
    const store = path.join(root, 'conversations', id);
    const present = await fs.promises.stat(store + '.db').catch(() => fs.promises.stat(store + '.pb').catch(() => null));
    if (!present?.isFile()) continue;
    const logs = path.join(root, 'brain', id, '.system_generated', 'logs');
    // Recent versions truncate long messages and JSON-quote tool arguments in the short log.
    const full = path.join(logs, 'transcript_full.jsonl');
    const file = await fs.promises.access(full).then(() => full, () => path.join(logs, 'transcript.jsonl'));
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile()) return {};
    const prev = summaries.get(id);
    if (prev?.file === file && prev.size === stat.size && prev.mtime === stat.mtimeMs) return prev;
    const append = prev?.file === file && prev.size < stat.size && prev.ino === stat.ino;
    const info = append ? { ...prev } : { file, userCount: 0 };
    const page = await readMessages(file, { format: 'antigravity', after: info.cursor, limit: 500 });
    for (const m of page.messages) {
      if (m.role === 'user') {
        info.firstPrompt ||= m.text;
        info.lastPrompt = m.text;
        info.userCount++;
      } else if (m.role === 'assistant') info.lastReply = m.text;
      if (m.ts) info.lastActive = m.ts;
    }
    Object.assign(info, { cursor: page.cursor, size: stat.size, mtime: stat.mtimeMs, ino: stat.ino });
    return info;
  }
  return null;
}

export async function scanAntigravity(flags) {
  const ids = Object.keys(flags).filter(id => flags[id].antigravity);
  const found = new Map();
  await Promise.all(ids.map(async id => {
    const info = await summary(id).catch(() => summaries.get(id));
    if (!info) return summaries.delete(id);
    summaries.set(id, info);
    found.set(id, info);
  }));
  return found;
}

class AntigravityRuntime extends PtyRuntime {
  constructor() {
    super({ bin: AGY_BIN, env: () => process.env, ready: () => false, label: 'Antigravity' });
    this.on('exit', proc => proc.cleanup());
  }

  stopAll() {
    // The server can finish shutting down before the PTY delivers its exit event.
    for (const proc of this.procs.values()) proc.cleanup();
    super.stopAll();
  }

  async start({ cwd, id, prompt, startedAt }) {
    if (id && this.get(id)) return this.get(id);
    if (id && !conversationId.test(id)) throw new HttpError(400, { error: 'bad_agent', message: 'Invalid Antigravity conversation ID.' });
    if (!fs.existsSync(cwd)) throw new HttpError(400, { error: 'bad_root', message: 'This chat’s folder no longer exists.' });
    const status = await refreshStatus(null, 'antigravity');
    if (status?.problem === 'not_installed') throw new HttpError(400, { error: 'not_installed', message: 'Install the Antigravity CLI (agy) to open this chat.' });
    if (id && this.get(id)) return this.get(id);
    // Each PTY gets a private channel. Never guess from the newest file in a shared working folder.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-agy-'));
    const file = path.join(dir, 'status');
    const command = process.platform === 'win32'
      ? 'more > "%REAL_AGY_STATUS%" && echo Antigravity'
      : 'cat > "$REAL_AGY_STATUS" && printf Antigravity';
    const args = ['--settings', JSON.stringify({ title: { type: 'command', command } })];
    if (id) args.push('--conversation', id);
    // One argument with '=', so a prompt that starts with a dash stays the prompt, not one of agy's flags.
    if (prompt?.trim()) args.push(`--prompt-interactive=${prompt}`);
    let watch, proc;
    const cleanup = () => {
      watch?.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    };
    try {
      watch = fs.watch(dir, () => {
        if (!proc?.alive) return;
        let ev;
        try { ev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; } // a second event follows a partial write
        if (ev && typeof ev.agent_state === 'string') this.report(proc, ev);
      });
      watch.on('error', () => watch.close());
      proc = this.spawn(args, { cwd, env: { REAL_AGY_STATUS: file } });
    } catch (e) {
      cleanup();
      throw new HttpError(502, { error: 'start_failed', message: `Could not start Antigravity. ${e.message}` });
    }
    Object.assign(proc, { id: id || randomUUID(), pending: !id, startedAt: startedAt || Date.now(), status: 'unknown', cleanup });
    this.procs.set(proc.id, proc);
    // agy can finish first-time sign-in inside the terminal, outside the Accounts dialog.
    if (!status?.loggedIn) proc.ready.then(ready => {
      if (ready) refreshStatus(null, 'antigravity');
    });
    return proc;
  }

  report(proc, ev) {
    const id = ev.conversation_id;
    if (typeof id === 'string' && conversationId.test(id) && (proc.pending || proc.id !== id)) {
      const from = proc.id;
      const pending = proc.pending;
      this.procs.delete(from);
      const existing = this.get(id);
      if (existing && existing !== proc) {
        this.kill(proc);
        this.emit('renamed', { from, to: id, pending });
        return;
      }
      proc.id = id;
      proc.pending = false;
      this.procs.set(id, proc);
      this.emit('renamed', { from, to: id, pending });
    }
    const before = proc.status;
    proc.status = antigravityStatus(ev);
    if (ev.agent_state === 'idle') proc.setReady(true);
    if (before === proc.status) return;
    if ((proc.status === 'working' || proc.status === 'needs_input') && !proc.turn) proc.turn = { turnId: randomUUID(), since: Date.now() };
    this.emit('activity', proc);
    if (proc.turn && ['idle', 'needs_input'].includes(proc.status)) {
      this.emit('notice', { agentId: proc.id, kind: proc.status === 'idle' ? 'done' : 'needs_input',
        turnId: proc.turn.turnId, workedMs: Date.now() - proc.turn.since });
    }
    if (proc.status === 'idle' || proc.status === 'failed') proc.turn = null;
  }
}

export const antigravityRuntime = new AntigravityRuntime();
