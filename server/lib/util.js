// Paths, config/state persistence and small helpers shared by the server and the CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { IS_WINDOWS, commandFor } from './launch.js';

export const HOME = os.homedir();
export const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// Orbit.app bundles the UI next to the server and passes its path.
export const WEB_DIST = process.env.ORBIT_WEB_DIST || path.join(SERVER_DIR, '..', 'web', 'dist');
// The orbit command as a chat can run it anywhere: the app does not put `orbit` on PATH, so by its full path.
export const ORBIT_COMMAND = `"${process.execPath}" "${path.join(SERVER_DIR, 'bin', 'orbit.js')}"`;
export const VERSION = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'package.json'), 'utf8')).version;

// ORBIT_HOME / ORBIT_CONTEXTS_FILE let tests run against a throwaway config.
export const REAL_ORBIT_HOME = path.join(HOME, '.config', 'orbit');
export const SMOKE_TEST_HOMES = path.join(REAL_ORBIT_HOME, 'smoke-tests');
export const ORBIT_HOME = process.env.ORBIT_HOME ? path.resolve(process.env.ORBIT_HOME) : REAL_ORBIT_HOME;
export const CONTEXTS_FILE = process.env.ORBIT_CONTEXTS_FILE
  ? path.resolve(process.env.ORBIT_CONTEXTS_FILE)
  : path.join(HOME, '.config', 'contexts', 'contexts.json');
export const CLAUDE_DIR = path.join(HOME, '.claude');
export const CODEX_DIR = path.join(HOME, '.codex');

// Environment for a `claude` command run with one account: its CLAUDE_CONFIG_DIR, or none for the default.
export function claudeEnv(configDir, base = process.env) {
  const env = { ...base };
  delete env.CLAUDE_CONFIG_DIR;
  if (configDir && path.resolve(configDir) !== CLAUDE_DIR) env.CLAUDE_CONFIG_DIR = configDir;
  return env;
}
// Environment for a `codex` command run with one account: its CODEX_HOME, or none for the default ~/.codex.
export function codexEnv(home, base = process.env) {
  const env = { ...base };
  delete env.CODEX_HOME;
  if (home && path.resolve(home) !== CODEX_DIR) env.CODEX_HOME = home;
  return env;
}
export const CTX_BIN = process.env.ORBIT_CTX_BIN || path.join(HOME, '.local', 'bin', 'ctx');
export const CLAUDE_BIN = process.env.ORBIT_CLAUDE_BIN || 'claude';
export const CODEX_BIN = process.env.ORBIT_CODEX_BIN || 'codex';
export const AGY_BIN = process.env.ORBIT_AGY_BIN || 'agy';
export const QWEN_BIN = process.env.ORBIT_QWEN_BIN || 'qwen';
// Qwen Code's own folder: settings, sign-in and chat history (QWEN_HOME moves it, as it does for qwen).
export const QWEN_DIR = process.env.QWEN_HOME ? path.resolve(process.env.QWEN_HOME) : path.join(HOME, '.qwen');
export const KIMI_BIN = process.env.ORBIT_KIMI_BIN || 'kimi';
// Kimi Code's own folder: config.toml, sign-in, sessions and their locks (KIMI_CODE_HOME moves it, as it does for kimi).
export const KIMI_DIR = process.env.KIMI_CODE_HOME ? path.resolve(process.env.KIMI_CODE_HOME) : path.join(HOME, '.kimi-code');
export const OPENCODE_BIN = process.env.ORBIT_OPENCODE_BIN || 'opencode';
// OpenCode's folders, which follow the XDG variables as opencode does: its database (chats, sign-ins) under data, the
// shared OpenCode service's registration under state, its settings under config.
const xdg = (name, fallback) => (process.env[name] ? path.resolve(process.env[name]) : path.join(HOME, fallback));
export const OPENCODE_DATA_DIR = path.join(xdg('XDG_DATA_HOME', '.local/share'), 'opencode');
export const OPENCODE_STATE_DIR = path.join(xdg('XDG_STATE_HOME', '.local/state'), 'opencode');
export const OPENCODE_CONFIG_DIR = process.env.OPENCODE_CONFIG_DIR ? path.resolve(process.env.OPENCODE_CONFIG_DIR) : path.join(xdg('XDG_CONFIG_HOME', '.config'), 'opencode');
export const ORBIT_AGENT_BIN = process.env.ORBIT_AGENT_BIN || 'orbit-agent';
// Orbit's own folder: settings, chats, what it learned (ORBIT_AGENT_HOME moves it, as it does for orbit-agent). Not
// ORBIT_HOME, which is Real's.
export const ORBIT_AGENT_DIR = process.env.ORBIT_AGENT_HOME ? path.resolve(process.env.ORBIT_AGENT_HOME) : path.join(HOME, '.orbit-agent');
// Separate Claude accounts live here, one config dir each (ctx reads the same CLAUDE_ACCOUNTS_DIR).
export const CLAUDE_ACCOUNTS_DIR = path.resolve(process.env.ORBIT_CLAUDE_ACCOUNTS_DIR || process.env.CLAUDE_ACCOUNTS_DIR || path.join(HOME, '.claude-accounts'));
// Separate Codex accounts are created here (one folder per Space), like ctx's ~/.claude-accounts.
export const CODEX_ACCOUNTS_DIR = process.env.ORBIT_CODEX_ACCOUNTS_DIR
  ? path.resolve(process.env.ORBIT_CODEX_ACCOUNTS_DIR)
  : path.join(HOME, '.codex-accounts');
export const CONFIG_FILE = path.join(ORBIT_HOME, 'config.json');
export const STATE_FILE = path.join(ORBIT_HOME, 'state.json');

// Where the agents' own installers put their commands. A daemon started outside a login shell may lack them on PATH, and
// the PATH Real.app and Real for Windows give it is read once, at the start: an agent installed while Real runs is found
// only in a folder listed here. ~/.local/bin: Claude Code, Codex, Antigravity (and Claude Code on Windows). Also npm's
// global folder on Windows, where `codex` lives. process.env is case-insensitive on Windows, so this sets the Path the
// system gave.
// Last: Real's own `orbit` (writeCliCommand), for the chats and terminals Real starts.
export function extraPath({ windows = IS_WINDOWS, home = HOME, env = process.env } = {}) {
  const { join } = windows ? path.win32 : path.posix;
  const all = [join(home, '.local', 'bin'), join(home, '.gemini', 'bin'), join(home, '.opencode', 'bin'), join(home, '.kimi-code', 'bin')];
  return windows
    ? [...all, env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin'), env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'agy', 'bin'), env.APPDATA && join(env.APPDATA, 'npm')].filter(Boolean)
    : [...all, '/opt/homebrew/bin', '/usr/local/bin'];
}
for (const dir of [...extraPath(), path.join(ORBIT_HOME, 'bin')]) {
  const parts = (process.env.PATH || '').split(path.delimiter);
  const has = IS_WINDOWS ? parts.some((p) => p.toLowerCase() === dir.toLowerCase()) : parts.includes(dir);
  if (!has) process.env.PATH = [...parts, dir].filter(Boolean).join(path.delimiter);
}

// `orbit` as a command of its own in ORBIT_HOME/bin, so a chat can run it without Node on PATH (Real.app bundles
// Node) and without a link in ~/.local/bin. It runs this server's orbit.js with this Node and reaches this server's
// address and its ORBIT_HOME (where a headless server's token is). Written at every start (index.js), so it follows
// the app when it moves or updates. Chats find it on PATH (above) or by its path in their brief (agents.js chatBrief):
// a chat Claude's background service starts gets the environment of whoever started that service, not Real's.
export const CLI_COMMAND = path.join(ORBIT_HOME, 'bin', IS_WINDOWS ? 'orbit.cmd' : 'orbit');
export function writeCliCommand(port, host = '127.0.0.1') {
  const url = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
  const script = path.join(SERVER_DIR, 'bin', 'orbit.js');
  const sq = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const text = IS_WINDOWS
    ? `@echo off\r\nrem Real's command line for chats (orbit help), written by the Real server at start.\r\nsetlocal\r\nif not defined ORBIT_URL set "ORBIT_URL=${url}"\r\nif not defined ORBIT_HOME set "ORBIT_HOME=${ORBIT_HOME}"\r\n"${process.execPath}" "${script}" %*\r\n`
    : `#!/bin/sh\n# Real's command line for chats (orbit help), written by the Real server at start.\n[ -n "$ORBIT_URL" ] || ORBIT_URL=${sq(url)}\n[ -n "$ORBIT_HOME" ] || ORBIT_HOME=${sq(ORBIT_HOME)}\nexport ORBIT_URL ORBIT_HOME\nexec ${sq(process.execPath)} ${sq(script)} "$@"\n`;
  try {
    if (fs.readFileSync(CLI_COMMAND, 'utf8') === text) return;
  } catch {}
  try {
    fs.mkdirSync(path.dirname(CLI_COMMAND), { recursive: true });
    const tmp = `${CLI_COMMAND}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text, { mode: 0o755 });
    renameReplacing(tmp, CLI_COMMAND);
  } catch (e) {
    console.error(`[orbit] could not write ${CLI_COMMAND}: ${e.message}`);
  }
}

export class HttpError extends Error {
  constructor(status, body) {
    super(typeof body === 'string' ? body : body?.message || body?.error || `HTTP ${status}`);
    this.status = status;
    this.body = typeof body === 'string' ? { error: body } : body;
  }
}

export function expandHome(p) {
  if (!p) return p;
  if (p === '~') return HOME;
  if (p.startsWith('~/') || (IS_WINDOWS && p.startsWith('~\\'))) return path.join(HOME, p.slice(2));
  return path.resolve(p);
}

// A path with its symlinks resolved. On Windows the native call is used: it also expands 8.3 short names
// (C:\Users\RUNNER~1) and normalizes the drive letter, so two spellings of one folder compare equal.
export const realPath = IS_WINDOWS ? (p) => fs.realpathSync.native(p) : (p) => fs.realpathSync(p);

export function isUnder(child, parent) {
  if (!child || !parent) return false;
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameReplacing(tmp, file);
}

// fs.renameSync over an existing file. On Windows the rename fails (EPERM, EACCES, EBUSY) while another process has
// the target open for a moment (an antivirus scan, a reader, the indexer), so it is tried again for up to ~1 s.
export function renameReplacing(from, to) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (!IS_WINDOWS || i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) {
        try { fs.unlinkSync(from); } catch { /* already gone */ }
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

// ---- config.json -------------------------------------------------------------------------

const CONFIG_DEFAULTS = {
  port: 47800,
  activeDays: 21,
  autosaveSeconds: 15, // ctx autosave interval for Spaces with open windows; 0 turns it off
  remote: { enabled: false, token: null },
  // Features with a switch: on, unless config.json turns one off ("features": {"journalActions": false}).
  // journalActions: AJournal captures from chats (⇧⌘J, Remember This…), Work on this, reminders.
  // sessionSearch: the chat search (⌘K, Go to Chat, the iPhone) and the router's history matches.
  // proactive: the proactive layer (lib/brain.js): the orb, its moments in their chats, the levels.
  features: { journalActions: true, sessionSearch: true, proactive: true },
};

export function loadConfig() {
  const file = readJson(CONFIG_FILE, {});
  const cfg = { ...CONFIG_DEFAULTS, ...file, remote: { ...CONFIG_DEFAULTS.remote, ...(file.remote || {}) } };
  cfg.features = Object.fromEntries(Object.entries(CONFIG_DEFAULTS.features).map(([k, on]) => [k, typeof file.features?.[k] === 'boolean' ? file.features[k] : on]));
  if (process.env.ORBIT_PORT) cfg.port = Number(process.env.ORBIT_PORT);
  // the user's own arguments for an agent, or null: what the chat's permissions say (lib/permissions.js)
  if (!Array.isArray(cfg.claudeArgs)) cfg.claudeArgs = null;
  if (!Array.isArray(cfg.codexArgs)) cfg.codexArgs = null;
  return cfg;
}

// Persist only the remote section, so env overrides (e.g. ORBIT_PORT) never leak into the file.
export function saveRemoteConfig(remote) {
  const file = readJson(CONFIG_FILE, {});
  file.remote = { ...(file.remote || {}), ...remote };
  writeJsonAtomic(CONFIG_FILE, file);
}

// A feature that is off answers like a route that is not there.
export function requireFeature(config, name) {
  if (!config.features?.[name]) throw new HttpError(404, { error: 'feature_off', message: 'This feature is off in this version of Real.' });
}

export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

// ---- state.json --------------------------------------------------------------------------

export function loadState() {
  const s = readJson(STATE_FILE, {});
  return {
    agents: s.agents && typeof s.agents === 'object' ? s.agents : {},
    settings: s.settings && typeof s.settings === 'object' ? s.settings : {},
    routerExamples: Array.isArray(s.routerExamples) ? s.routerExamples : [],
    links: s.links && typeof s.links === 'object' ? s.links : {},
    // Tidy Up (lib/tidy.js): the period, whether it runs by itself, the last batch, what the windows hold
    tidy: s.tidy && typeof s.tidy === 'object' ? s.tidy : {},
    // the proactive layer: its level per Space and project, the kinds muted per Space ("No more like this") and quiet
    // hours ({from, to}, null for none; absent means the default)
    proactive: {
      spaces: s.proactive?.spaces && typeof s.proactive.spaces === 'object' ? s.proactive.spaces : {},
      projects: s.proactive?.projects && typeof s.proactive.projects === 'object' ? s.proactive.projects : {},
      muted: s.proactive?.muted && typeof s.proactive.muted === 'object' ? s.proactive.muted : {},
      ...(s.proactive?.quiet === null || (s.proactive?.quiet && typeof s.proactive.quiet === 'object') ? { quiet: s.proactive.quiet } : {}),
    },
  };
}

export function saveState(state) {
  writeJsonAtomic(STATE_FILE, state);
}

// ---- processes ---------------------------------------------------------------------------

// Run a command without a shell; stdin is /dev/null unless `input` is given. On Windows the program is found by
// launch.js (claude.exe, the script behind codex.cmd) and runs without a console window of its own.
export function run(cmd, args, { cwd = HOME, timeout = 15000, input, env, signal } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let done = false;
    let child;
    try {
      const c = commandFor(cmd, args);
      child = spawn(c.file, c.args, {
        signal,
        cwd,
        env: env || process.env,
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String(e), timedOut: false });
      return;
    }
    const timer = setTimeout(() => {
      if (done) return;
      try { child.kill('SIGKILL'); } catch {}
      finish(-1, true);
    }, timeout);
    function finish(code, timedOut = false) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    }
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { stderr += String(e); finish(-1); });
    child.on('close', (code) => finish(code ?? -1));
    if (input !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });
}

export function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function relTime(ms, now = Date.now()) {
  if (!ms) return 'never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function stripAnsi(s) {
  return String(s)
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, ' ')
    .replace(/\x1b[@-_]/g, '');
}
