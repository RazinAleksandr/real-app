// Claude accounts per Space. An account is a Claude config dir (CLAUDE_CONFIG_DIR): the default ~/.claude, or one
// a Space names in contexts.json ("claude_config_dir", managed with `ctx account`). Each account has its own login and
// background-session service; settings, skills, plugins, memory and chat history are shared (symlinks made by ctx).
//
// This module lists the accounts with their sign-in state (cached `claude auth status`), changes a Space's account
// through ctx, and runs `claude auth login` in a PTY for the sign-in flow.
import crypto from 'node:crypto';
import path from 'node:path';
import { CLAUDE_BIN, CLAUDE_DIR, CONTEXTS_FILE, CTX_BIN, HOME, HttpError, claudeEnv, run, stripAnsi } from './util.js';
import { getSpace, loadSpaces, OTHER_SPACE } from './spaces.js';
import { spawnPty } from './pty.js';

const STATUS_TTL_MS = 5 * 60 * 1000;
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

const status = new Map(); // configDir|'' -> {loggedIn, email, orgName, authMethod, checkedAt}
const checking = new Map(); // configDir|'' -> Promise
const logins = new Map(); // loginId -> login

const key = (configDir) => configDir || '';
const tilde = (p) => (p && p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p);

function accountId(configDir) {
  if (!configDir) return 'default';
  return path.basename(configDir).replace(/^\.claude-?/, '') || 'account';
}

// [{id, configDir, isDefault, label, loggedIn, email, orgName, authMethod, spaces}] with the default first.
export function listAccounts() {
  const byDir = new Map([['', { configDir: null, spaces: [] }]]);
  for (const s of loadSpaces()) {
    const k = key(s.claudeConfigDir);
    if (!byDir.has(k)) byDir.set(k, { configDir: s.claudeConfigDir, spaces: [] });
    byDir.get(k).spaces.push(s.id);
  }
  const used = new Set();
  return [...byDir.values()].map((a) => {
    let id = accountId(a.configDir);
    for (let i = 2; used.has(id); i++) id = `${accountId(a.configDir)}-${i}`;
    used.add(id);
    return describe(id, a.configDir, a.spaces);
  });
}

function describe(id, configDir, spaces) {
  const st = status.get(key(configDir));
  if (!st || Date.now() - st.checkedAt > STATUS_TTL_MS) refreshStatus(configDir);
  const label = st?.orgName || st?.email || (configDir ? path.basename(configDir) : 'Default');
  return {
    id,
    configDir,
    isDefault: !configDir,
    path: tilde(configDir || CLAUDE_DIR),
    label,
    loggedIn: st ? st.loggedIn : null,
    email: st?.email || null,
    orgName: st?.orgName || null,
    authMethod: st?.authMethod || null,
    spaces,
  };
}

export function getAccount(id) {
  return listAccounts().find((a) => a.id === id) || null;
}

// The account of a Space (the default for unknown Spaces and for "other").
export function accountForSpace(spaceId) {
  const space = spaceId && spaceId !== OTHER_SPACE ? getSpace(spaceId) : null;
  const dir = space?.claudeConfigDir || null;
  return listAccounts().find((a) => key(a.configDir) === key(dir)) || describe('default', null, []);
}

export function accountIdForDir(configDir) {
  return listAccounts().find((a) => key(a.configDir) === key(configDir))?.id || accountId(configDir);
}

// Config dirs of every account, the default (null) first.
export function accountDirs() {
  return listAccounts().map((a) => a.configDir);
}

// `claude auth status --json` for one account; concurrent calls share one run.
export function refreshStatus(configDir) {
  const k = key(configDir);
  if (checking.has(k)) return checking.get(k);
  const p = (async () => {
    const r = await run(CLAUDE_BIN, ['auth', 'status', '--json'], { env: claudeEnv(configDir), timeout: 20000 });
    let st = null;
    try { st = JSON.parse(r.stdout); } catch {}
    if (st) {
      status.set(k, {
        loggedIn: !!st.loggedIn,
        email: st.email || null,
        orgName: st.orgName || null,
        authMethod: st.authMethod || null,
        checkedAt: Date.now(),
      });
    }
    return status.get(k) || null;
  })().finally(() => checking.delete(k));
  checking.set(k, p);
  return p;
}

// choice: 'default' | '<accountId>' | 'new'. Runs `ctx account`, which writes contexts.json and links a new account.
export async function setSpaceAccount(spaceId, choice) {
  const space = getSpace(spaceId);
  if (!space || spaceId === OTHER_SPACE) throw new HttpError(404, { error: 'not_found', message: `no Space ${spaceId}` });
  let args;
  if (choice === 'default') args = ['--default'];
  else if (choice === 'new') args = ['--new'];
  else {
    const acc = getAccount(choice);
    if (!acc) throw new HttpError(400, { error: 'bad_account', message: `no account ${choice}` });
    args = acc.configDir ? ['--set', acc.configDir] : ['--default'];
  }
  // ctx must edit the same contexts.json the server reads (a test server points ORBIT_CONTEXTS_FILE elsewhere).
  const env = { ...process.env };
  if (CONTEXTS_FILE !== path.join(HOME, '.config', 'contexts', 'contexts.json')) env.CONTEXTS_HOME = path.dirname(CONTEXTS_FILE);
  const r = await run(CTX_BIN, ['account', space.id, ...args], { timeout: 60000, env });
  if (r.code !== 0) throw new HttpError(500, { error: 'ctx_failed', message: (r.stderr || r.stdout).trim() });
  loadSpaces(); // contexts.json changed
  const acc = accountForSpace(space.id);
  await refreshStatus(acc.configDir);
  return accountForSpace(space.id);
}

// --- Sign-in ------------------------------------------------------------------------------------------------------

const URL_RE = /https:\/\/[^\s"'<>\x00-\x1f\x7f]+/g;
const OSC8_RE = /\x1b\]8;[^;\x07\x1b]*;(https:\/\/[^\x07\x1b]+)/g; // terminal hyperlink targets

function loginView(l) {
  return {
    id: l.id,
    state: l.state,
    url: l.url,
    needsCode: l.needsCode,
    output: l.output.slice(-2000),
    account: l.state === 'done' ? getAccount(l.accountId) : null,
  };
}

export function startLogin(accountIdArg, { email, sso } = {}) {
  const acc = getAccount(accountIdArg);
  if (!acc) throw new HttpError(404, { error: 'not_found', message: `no account ${accountIdArg}` });
  for (const l of logins.values()) if (l.accountId === acc.id && (l.state === 'starting' || l.state === 'waiting')) finish(l, 'cancelled');
  const args = ['auth', 'login'];
  if (sso) args.push('--sso');
  if (email && /^[^\s@]+@[^\s@]+$/.test(email)) args.push('--email', email);
  const id = crypto.randomBytes(6).toString('hex');
  const l = { id, accountId: acc.id, configDir: acc.configDir, state: 'starting', url: null, needsCode: false, output: '', startedAt: Date.now() };
  // Wide enough that the long sign-in URL is printed on one line.
  l.pty = spawnPty(CLAUDE_BIN, args, { cwd: HOME, cols: 1000, rows: 40, env: claudeEnv(acc.configDir) });
  l.raw = '';
  l.pty.onData((d) => {
    l.raw = (l.raw + d).slice(-16000);
    l.output = (l.output + stripAnsi(d)).slice(-8000);
    const links = [...l.raw.matchAll(OSC8_RE)].map((m) => m[1]);
    const urls = links.length ? links : l.output.match(URL_RE);
    if (urls?.length) l.url = urls[urls.length - 1];
    if (l.state === 'starting') l.state = 'waiting';
    if (/paste|enter (the )?code|authorization code/i.test(l.output.slice(-600))) l.needsCode = true;
  });
  l.pty.onExit(async () => {
    l.pty = null;
    if (l.state === 'done' || l.state === 'cancelled' || l.state === 'failed') return;
    const st = await refreshStatus(l.configDir);
    finish(l, st?.loggedIn ? 'done' : 'failed');
  });
  // The CLI saves the login before it exits; poll too, in case it keeps waiting after the browser step.
  l.poll = setInterval(async () => {
    if (Date.now() - l.startedAt > LOGIN_TIMEOUT_MS) return finish(l, 'failed');
    const st = await refreshStatus(l.configDir);
    if (st?.loggedIn && l.state !== 'done' && Date.now() - l.startedAt > 3000 && st.checkedAt > l.startedAt) {
      // Only a change counts: a dir that was already signed in would look "done" at once.
      if (l.wasLoggedIn === false) finish(l, 'done');
    }
  }, 2000);
  refreshStatus(acc.configDir).then((st) => { l.wasLoggedIn = !!st?.loggedIn; });
  logins.set(id, l);
  setTimeout(() => logins.delete(id), LOGIN_TIMEOUT_MS * 2).unref?.();
  return { loginId: id };
}

function finish(l, state) {
  l.state = state;
  clearInterval(l.poll);
  if (l.pty) { try { l.pty.kill(); } catch {} l.pty = null; }
}

export function getLogin(id) {
  const l = logins.get(id);
  if (!l) throw new HttpError(404, { error: 'not_found', message: 'no such sign-in' });
  return loginView(l);
}

export function sendLoginCode(id, code) {
  const l = logins.get(id);
  if (!l || !l.pty) throw new HttpError(409, { error: 'not_running', message: 'the sign-in is not waiting for a code' });
  l.pty.write(String(code).trim() + '\r');
  l.needsCode = false;
  return { ok: true };
}

export function cancelLogin(id) {
  const l = logins.get(id);
  if (l && (l.state === 'starting' || l.state === 'waiting')) finish(l, 'cancelled');
  return { ok: true };
}

export function stopAllLogins() {
  for (const l of logins.values()) if (l.pty) finish(l, 'cancelled');
}

// Throws 401 when the account is known to be signed out: `claude --bg` would start a session that only waits.
export async function requireSignedIn(configDir) {
  let st = status.get(key(configDir));
  if (!st || Date.now() - st.checkedAt > STATUS_TTL_MS) st = await refreshStatus(configDir);
  if (st && st.loggedIn === false) {
    const acc = listAccounts().find((a) => key(a.configDir) === key(configDir));
    throw new HttpError(401, {
      error: 'not_signed_in',
      account: acc?.id || accountId(configDir),
      message: `Claude account ${acc?.path || tilde(configDir || CLAUDE_DIR)} is not signed in. Sign in from the Space header first.`,
    });
  }
}
