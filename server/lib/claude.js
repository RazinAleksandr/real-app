// Thin wrappers around the `claude` CLI (background sessions) and <config dir>/sessions/*.json.
// Every call takes the account's config dir (`configDir`, null = the default ~/.claude): each account has its own
// login and its own background-session service, so a session is listed, resumed, stopped and attached to under the
// account that runs it.
import fs from 'node:fs';
import path from 'node:path';
import { claudeGone } from './accounts.js';
import { offerAccept } from './accept.js';
import { IS_WINDOWS, notFound } from './launch.js';
import { CLAUDE_BIN, CLAUDE_DIR, HOME, HttpError, claudeEnv, pidAlive, run, sleep } from './util.js';

const claude = (args, { configDir = null, cwd = HOME, timeout = 20000 } = {}) =>
  run(CLAUDE_BIN, args, { cwd, timeout, env: claudeEnv(configDir) });

// A start of a session: the same, or the error that says what the user has to do first: install Claude Code, or accept
// its warning.
async function start(args, opts) {
  const r = await claude(args, { ...opts, timeout: 30000 });
  if (notFound(r) && fs.existsSync(opts.cwd)) throw claudeGone(opts.configDir);
  const output = r.stdout + r.stderr;
  if (!parseBackgrounded(output) && /disclaimer/i.test(output) && output.includes(SKIP_PERMISSIONS)) throw notAccepted(opts, output);
  return r;
}

// Claude Code starts without permission questions (Full Access, permissions.js) only after the user has accepted its
// warning about it, once per settings file and only in its own window. Real never accepts it for them: the error has
// `accept`, the key of a terminal in Real that shows the warning (accept.js), and the command that shows it elsewhere,
// both for the account the chat runs on.
const SKIP_PERMISSIONS = '--dangerously-skip-permissions';
// `claude` as the user types it, on the account of `configDir`; `where`: the program to type it in.
export function claudeByHand(configDir, args = '') {
  const dir = claudeEnv(configDir, {}).CLAUDE_CONFIG_DIR;
  const env = !dir ? '' : IS_WINDOWS ? `$env:CLAUDE_CONFIG_DIR = '${dir.replace(/'/g, "''")}'; ` : `CLAUDE_CONFIG_DIR='${dir.replace(/'/g, "'\\''")}' `;
  return { command: `${env}claude${args && ` ${args}`}`, where: IS_WINDOWS ? 'PowerShell' : 'a terminal' };
}
function notAccepted({ configDir, cwd }, output) {
  const { command, where } = claudeByHand(configDir, SKIP_PERMISSIONS);
  return new HttpError(409, {
    error: 'permissions_not_accepted', agent: 'claude', where, command, accept: offerAccept(configDir, cwd),
    message: `Claude Code has a warning for you to accept first. With Full Access it edits files and runs commands without asking. On the computer with Real, run this in ${where}, accept if you agree, then try again: ${command}`,
    output: output.trim().slice(0, 500),
  });
}

// One `claude agents` run costs about a tenth of a CPU second, and the registry asks every account every 2 s: with
// five accounts that kept a quarter of a core busy while nothing happened. Claude builds the list from files that
// change when a session does (<config dir>/sessions/<pid>.json holds its status, jobs/<id>/state.json its job) and
// from which of its processes are alive. So an account's last list is kept while those files and pids stay the same,
// and asked for again at least every LIST_MAX_AGE_MS in case Claude learns something another way.
const LIST_MAX_AGE_MS = 30_000;
const lists = new Map(); // configDir|'' -> {sig, at, list, alive}

// Names, times and sizes of the files `claude agents` reads: a stat each, no reading.
function listSignature(configDir) {
  const base = configDir || CLAUDE_DIR;
  const parts = [];
  for (const [sub, inner] of [['sessions', ''], ['jobs', 'state.json']]) {
    let names;
    try { names = fs.readdirSync(path.join(base, sub)).sort(); } catch { parts.push(`${sub}:none`); continue; }
    for (const n of names) {
      try {
        const st = fs.statSync(path.join(base, sub, n, inner));
        parts.push(`${n}:${st.mtimeMs}:${st.size}`);
      } catch {
        parts.push(`${n}:none`);
      }
    }
  }
  return parts.join('|');
}

// `claude agents --json --all` (cwd = $HOME) for one account; entries carry `configDir`.
// Returns null on failure so callers keep the last good list. `fresh` always runs it: after the user's own action, or
// while waiting for a session just started.
// A stopped job is listed under the session it started with, but waking it (`claude attach`, `--resume --bg`)
// continues the session it ran last (`resumeSessionId` in its state file): after /branch or /clear inside it, another
// conversation. Such an entry is given that session, so the chat that opens it is the one that comes back.
export async function listAgents(configDir = null, { fresh = false } = {}) {
  const key = configDir || '';
  const sig = listSignature(configDir);
  const kept = lists.get(key);
  if (!fresh && kept && kept.sig === sig && Date.now() - kept.at < LIST_MAX_AGE_MS &&
    kept.list.every((e, i) => (e.pid ? pidAlive(e.pid) : false) === kept.alive[i])) return kept.list;
  const r = await claude(['agents', '--json', '--all'], { configDir, timeout: 10000 });
  if (r.code !== 0) return null;
  try {
    const data = JSON.parse(r.stdout);
    if (!Array.isArray(data)) return null;
    const list = data.map((e) => {
      const next = e.kind === 'background' && e.id && !(e.pid && pidAlive(e.pid)) ? readJob(e.id, configDir)?.resumeSessionId : null;
      return { ...e, ...(next && next !== e.sessionId ? { sessionId: next } : {}), configDir };
    });
    lists.set(key, { sig, at: Date.now(), list, alive: list.map((e) => (e.pid ? pidAlive(e.pid) : false)) });
    return list;
  } catch {
    return null;
  }
}

// A background job's state file (<config dir>/jobs/<id>/state.json): `resumeSessionId` (the session waking it
// continues) and `respawnFlags` (the options it was started with), or null.
export function readJob(id, configDir = null) {
  if (!/^[0-9a-f]{8}$/.test(id || '')) return null;
  try {
    const o = JSON.parse(fs.readFileSync(path.join(configDir || CLAUDE_DIR, 'jobs', id, 'state.json'), 'utf8'));
    return { resumeSessionId: o.resumeSessionId || null, respawnFlags: Array.isArray(o.respawnFlags) ? o.respawnFlags : null };
  } catch {
    return null;
  }
}

// What a background job is doing now, while it works: the `detail` line of its state file ("Running npm test",
// "Reading src/app.ts"), or null. Claude Code writes a reply to the transcript only when a block of it is complete, so
// this line is what a chat can show in between.
export function jobActivity(id, configDir = null) {
  if (!/^[0-9a-f]{8}$/.test(id || '')) return null;
  try {
    const o = JSON.parse(fs.readFileSync(path.join(configDir || CLAUDE_DIR, 'jobs', id, 'state.json'), 'utf8'));
    const d = o.state === 'working' && typeof o.detail === 'string' ? o.detail.replace(/\s+/g, ' ').trim() : '';
    return d ? (d.length > 140 ? d.slice(0, 139) + '…' : d) : null;
  } catch {
    return null;
  }
}

// Whether a job left something running (a command, a subagent, a monitor) that will start its next turn.
export function backgroundWork(id, configDir = null) {
  if (!/^[0-9a-f]{8}$/.test(id || '')) return false;
  try {
    const { inFlight: f } = JSON.parse(fs.readFileSync(path.join(configDir || CLAUDE_DIR, 'jobs', id, 'state.json'), 'utf8'));
    return !!(f?.tasks || f?.queued || f?.drainableMonitors);
  } catch {
    return false;
  }
}

// A job's options without its name (-n/--name), to start a session with them under another name.
export function jobArgs(id, configDir = null) {
  const flags = readJob(id, configDir)?.respawnFlags;
  if (!flags) return null;
  const out = [];
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === '-n' || flags[i] === '--name') i++;
    else if (!/^--name=/.test(flags[i])) out.push(flags[i]);
  }
  return out;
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
    message: `Claude Code does not trust ${cwd} yet. Start the chat in Real and choose Trust there, or run claude in that folder once and choose Yes.`,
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
    const list = await listAgents(configDir, { fresh: true });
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

// claude --bg [-n <name>] [...args] [--append-system-prompt-file F] [prompt]; returns the agents-list entry. With no
// name Claude names the chat itself (from its first message; until then its id8).
export async function createBackground({ cwd, name, args = [], promptFile, prompt, configDir = null }) {
  const argv = ['--bg', ...(name ? ['-n', name] : []), ...args];
  if (promptFile) argv.push('--append-system-prompt-file', promptFile);
  // --add-dir takes any number of folders: the prompt after it needs `--`, or it is read as one more.
  if (prompt) argv.push(...(argv.includes('--add-dir') ? ['--', prompt] : positional(prompt)));
  const r = await start(argv, { configDir, cwd });
  const output = r.stdout + r.stderr;
  if (/workspace not trusted/i.test(output)) throw untrustedError(cwd, output);
  if (/added folder not trusted/i.test(output)) throw new HttpError(409, { error: 'added_untrusted', message: output.trim().split('\n')[0].slice(0, 300), output: output.trim().slice(0, 1000) });
  if (/not logged in|please run \/login|log in to/i.test(output) && !parseBackgrounded(output)) throw notSignedIn(output);
  const id8 = parseBackgrounded(output);
  if (!id8) {
    const said = output.split('\n').map((l) => l.trim()).find(Boolean);
    throw new HttpError(500, { error: 'create_failed', message: said ? `Claude could not start the chat: ${said.slice(0, 300)}` : 'claude --bg ended without starting a session', output: output.trim().slice(0, 1000) });
  }
  const entry = await waitForSession((e) => e.id === id8 || (e.sessionId || '').startsWith(id8), configDir);
  if (!entry) throw new HttpError(504, { error: 'create_timeout', message: `session ${id8} did not appear in claude agents`, id8 });
  return entry;
}

// Branch: claude --resume <sessionId> --fork-session --bg [-n <name>] [...args]. Claude copies the conversation into
// a new session with a new job of its own, so the first chat keeps its id and its job (unlike /branch inside a job,
// see SPEC). With no name the copy keeps the first chat's name, as Claude does. Returns the new agents-list entry.
export async function forkBackground({ sessionId, cwd, name, args = [], configDir = null }) {
  const argv = ['--resume', sessionId, '--fork-session', '--bg', ...(name ? ['-n', name] : []), ...args];
  const r = await start(argv, { configDir, cwd });
  const output = r.stdout + r.stderr;
  if (/workspace not trusted/i.test(output)) throw untrustedError(cwd, output);
  const id8 = parseBackgrounded(output);
  if (!id8 || id8 === sessionId.slice(0, 8)) {
    if (/not logged in|please run \/login|log in to/i.test(output)) throw notSignedIn(output);
    const said = output.split('\n').map((l) => l.trim()).find(Boolean);
    throw new HttpError(500, { error: 'branch_failed', message: said ? `Claude could not branch ${sessionId.slice(0, 8)}: ${said.slice(0, 300)}` : 'claude --fork-session did not report a new session', output: output.trim().slice(0, 1000) });
  }
  const entry = await waitForSession((e) => e.id === id8 || (e.sessionId || '').startsWith(id8), configDir);
  if (!entry) throw new HttpError(504, { error: 'create_timeout', message: `session ${id8} did not appear in claude agents`, id8 });
  return entry;
}

// A session the background supervisor already knows keeps its saved options: it must be resumed with no
// extra flags, or Claude starts a copy under a new id. Plain transcripts get -n, the arguments and the prompt file.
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
    const r = await start(argv, { configDir, cwd });
    output = r.stdout + r.stderr;
    if (/workspace not trusted/i.test(output)) throw untrustedError(cwd, output);
    if (/added folder not trusted/i.test(output)) throw new HttpError(409, { error: 'added_untrusted', message: output.trim().split('\n')[0].slice(0, 300) });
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
function resumeFailed(id8, output) {
  const said = output.split('\n').map((l) => l.trim()).find(Boolean);
  return said ? `Claude could not resume ${id8}: ${said.slice(0, 300)}` : `claude --resume ${id8} --bg failed with no output`;
}

// claude stop <id8>, then wait (up to 6 s) for the old process to exit so a resume right after works.
export async function stopSession(id8, pid, configDir = null) {
  const r = await claude(['stop', id8], { configDir });
  if (pid) {
    const until = Date.now() + 6000;
    while (Date.now() < until && pidAlive(pid)) await sleep(200);
  }
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}

// claude rm <id8>: the job leaves the list (and its job folder goes); its conversation stays.
export async function removeSession(id8, configDir = null) {
  const r = await claude(['rm', id8], { configDir });
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}
