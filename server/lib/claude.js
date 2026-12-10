// Thin wrappers around the `claude` CLI (background sessions) and <config dir>/sessions/*.json.
// Every call takes the account's config dir (`configDir`, null = the default ~/.claude): each account has its own
// login and its own background-session service, so a session is listed, resumed, stopped and attached to under the
// account that runs it.
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_BIN, CLAUDE_DIR, HOME, HttpError, claudeEnv, pidAlive, run, sleep } from './util.js';
import { PtyRuntime } from './pty.js';

const claude = (args, { configDir = null, cwd = HOME, timeout = 20000 } = {}) =>
  run(CLAUDE_BIN, args, { cwd, timeout, env: claudeEnv(configDir) });

// `claude agents --json --all` (cwd = $HOME) for one account; entries carry `configDir`.
// Returns null on failure so callers keep the last good list.
export async function listAgents(configDir = null) {
  const r = await claude(['agents', '--json', '--all'], { configDir, timeout: 10000 });
  if (r.code !== 0) return null;
  try {
    const data = JSON.parse(r.stdout);
    return Array.isArray(data) ? data.map((e) => ({ ...e, configDir })) : null;
  } catch {
    return null;
  }
}

// Live interactive/background session files written by Claude Code, from every account; entries carry `configDir`.
export function readSessionFiles(configDirs = [null]) {
  const out = [];
  for (const configDir of configDirs) {
    const dir = path.join(configDir || CLAUDE_DIR, 'sessions');
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const f of files) {
      if (!/^\d+\.json$/.test(f)) continue;
      try {
        const o = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (o && o.sessionId) out.push({ ...o, configDir });
      } catch {}
    }
  }
  return out;
}

function untrustedError(cwd, output) {
  return new HttpError(409, {
    error: 'untrusted',
    path: cwd,
    message: `Claude Code does not trust ${cwd} yet. Confirm with the user, then POST /api/trust {path}.`,
    output: output.trim().slice(0, 500),
  });
}

function notSignedIn(output) {
  return new HttpError(401, {
    error: 'not_signed_in',
    message: 'This Space\'s Claude account is not signed in. Sign in from the Space header, then try again.',
    output: output.trim().slice(0, 500),
  });
}

function parseBackgrounded(output) {
  const m = output.match(/backgrounded\s*·\s*([0-9a-f]{8})/);
  return m ? m[1] : null;
}

// Wait until `claude agents --json` lists the session with a live pid.
async function waitForSession(match, configDir, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const list = await listAgents(configDir);
    const hit = list?.find((e) => e.pid && match(e));
    if (hit) return hit;
    await sleep(400);
  }
  return null;
}

function positional(prompt) {
  // A prompt that starts with "-" would be parsed as an option.
  return prompt.startsWith('-') ? ['--', prompt] : [prompt];
}

// claude --bg -n <name> [...args] [--append-system-prompt-file F] [prompt]; returns the agents-list entry.
export async function createBackground({ cwd, name, args = [], promptFile, prompt, configDir = null }) {
  const argv = ['--bg', '-n', name, ...args];
  if (promptFile) argv.push('--append-system-prompt-file', promptFile);
  if (prompt) argv.push(...positional(prompt));
  const r = await claude(argv, { configDir, cwd, timeout: 30000 });
  const output = r.stdout + r.stderr;
  if (/workspace not trusted/i.test(output)) throw untrustedError(cwd, output);
  if (/not logged in|please run \/login|log in to/i.test(output) && !parseBackgrounded(output)) throw notSignedIn(output);
  const id8 = parseBackgrounded(output);
  if (!id8) throw new HttpError(500, { error: 'create_failed', message: 'claude --bg did not report a session id', output: output.trim().slice(0, 1000) });
  const entry = await waitForSession((e) => e.id === id8 || (e.sessionId || '').startsWith(id8), configDir);
  if (!entry) throw new HttpError(504, { error: 'create_timeout', message: `session ${id8} did not appear in claude agents`, id8 });
  return entry;
}

// A session the background supervisor already knows keeps its saved options: it must be resumed with no
// extra flags, or Claude starts a copy under a new id. Plain transcripts get -n, claudeArgs and the prompt file.
//   known:   claude --resume <sessionId> --bg
//   unknown: claude --resume <sessionId> --bg -n <name> [...args] [--append-system-prompt-file F]
// Right after `claude stop` the supervisor may still count the session as running and start a copy instead;
// such a copy is stopped and removed at once, and the resume is retried.
export async function resumeBackground({ sessionId, cwd, name, args = [], promptFile, known, configDir = null }) {
  const argv = ['--resume', sessionId, '--bg'];
  if (!known) {
    argv.push('-n', name, ...args);
    if (promptFile) argv.push('--append-system-prompt-file', promptFile);
  }
  const want = sessionId.slice(0, 8);
  let output = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(1500 * attempt);
    const r = await claude(argv, { configDir, cwd, timeout: 30000 });
    output = r.stdout + r.stderr;
    if (/workspace not trusted/i.test(output)) throw untrustedError(cwd, output);
    const got = parseBackgrounded(output);
    if (!got) break;
    if (got !== want) {
      await claude(['stop', got], { configDir });
      await claude(['rm', got], { configDir });
      continue;
    }
    const entry = await waitForSession((e) => e.sessionId === sessionId, configDir);
    if (!entry) throw new HttpError(504, { error: 'resume_timeout', message: `session ${want} did not come back` });
    return entry;
  }
  if (/not logged in|please run \/login|log in to/i.test(output)) throw notSignedIn(output);
  throw new HttpError(500, { error: 'resume_failed', message: resumeFailed(want, output), output: output.trim().slice(0, 1000) });
}

// What Claude said, for the user: its first line (the error), not just "failed".
function resumeFailed(id8, output, how = ' --bg') {
  const said = output.split('\n').map((l) => l.trim()).find(Boolean);
  return said ? `Claude could not resume ${id8}: ${said.slice(0, 300)}` : `claude --resume ${id8}${how} failed with no output`;
}

// A chat whose background job runs another session now (after /branch the job keeps its id and runs the branch):
// `claude --resume <id> --bg` would only start a copy under a new id. Real runs it as `claude --resume <id>` in a PTY
// of its own instead, so the chat goes on under its own id next to the branch.
class ClaudeRuntime extends PtyRuntime {
  constructor() {
    // Ready: its ❯ prompt, and no dialog on screen (a dialog's ❯ marks an option; text typed there picks one).
    super({ bin: CLAUDE_BIN, env: claudeEnv, ready: (text) => text.includes('\u276f') && !/enter\s*to\s*confirm/i.test(text.slice(-800)), label: 'Claude' });
  }

  // The process that runs this chat: by its session id, or by pid (a /clear inside gives it a new session id).
  find(a) {
    const byId = this.get(a.id);
    if (byId) return byId;
    return (a.pid && [...this.procs.values()].find((p) => p.alive && p.pid === a.pid)) || null;
  }

  running() {
    return [...this.procs.values()].filter((p) => p.alive);
  }

  async resume({ id, cwd, configDir, args = [] }) {
    const cur = this.get(id);
    if (cur) return cur;
    const proc = this.spawn(['--resume', id, ...args], { cwd, home: configDir });
    proc.id = id;
    this.procs.set(id, proc);
    this.emit('started', proc);
    // A missing session or a failed login exits at once.
    await Promise.race([proc.ready, sleep(10000)]);
    if (!proc.alive) {
      const output = proc.text.trim().slice(-600);
      if (/not logged in|please run \/login|log in to/i.test(output)) throw notSignedIn(output);
      throw new HttpError(500, { error: 'resume_failed', message: resumeFailed(id.slice(0, 8), output, ''), output });
    }
    return proc;
  }
}

export const claudeRuntime = new ClaudeRuntime();

// claude stop <id8>, then wait (up to 6 s) for the old process to exit so a resume right after works.
export async function stopSession(id8, pid, configDir = null) {
  const r = await claude(['stop', id8], { configDir });
  if (pid) {
    const until = Date.now() + 6000;
    while (Date.now() < until && pidAlive(pid)) await sleep(200);
  }
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}
