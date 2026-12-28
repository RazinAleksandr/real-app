// Accounts, one config folder each, per coding agent:
//   claude: a Claude config dir (CLAUDE_CONFIG_DIR): the default ~/.claude, every folder in ~/.claude-accounts, and any
//           other one a Space names in contexts.json ("claude_config_dir", managed with `ctx account`). Settings,
//           skills, plugins, memory and chat history are shared (symlinks); the login (Claude Code keys its Keychain
//           entry to the folder) and the background-session service are per account.
//   codex:  a Codex home (CODEX_HOME): the default ~/.codex, every folder in ~/.codex-accounts, and any other one a
//           Space names in contexts.json ("codex_home", written here). config.toml, AGENTS.md, skills, plugins, prompts
//           and rules are symlinks to ~/.codex; the login and the sessions are per account.
//   antigravity: the Google login managed by agy on this computer, shared by every Space.
//   qwen:   Qwen Code's own setup in ~/.qwen (a key or a plan, chosen with /auth in its terminal), shared by every Space.
//   kimi:   Kimi Code's own setup in ~/.kimi-code (/login in its terminal, or a provider's key in config.toml), shared
//           by every Space.
//   opencode: OpenCode's own setup (its free models, or providers connected with /connect in its terminal), shared by
//           every Space.
//   orbit:  Orbit's own setup in ~/.orbit-agent: the ChatGPT plan Codex is signed in to, or an API key; shared by every
//           Space.
// Every account is listed whether a Space uses it or not, so one person can stay signed in to several logins, and to
// several organizations of one login (each sign-in picks its organization in the browser), at once.
//
// This module lists the accounts with their sign-in state (cached `claude auth status` / `codex login status`),
// changes a Space's account, adds an account, and runs the agent's login command in a PTY for the sign-in flow.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  AGY_BIN, CLAUDE_ACCOUNTS_DIR, CLAUDE_BIN, CLAUDE_DIR, CODEX_ACCOUNTS_DIR, CODEX_BIN, CODEX_DIR, CONTEXTS_FILE, CTX_BIN, HOME, HttpError, ORBIT_HOME,
  QWEN_BIN, QWEN_DIR, KIMI_BIN, KIMI_DIR, OPENCODE_BIN, OPENCODE_CONFIG_DIR, ORBIT_AGENT_BIN, ORBIT_AGENT_DIR,
  claudeEnv, codexEnv, readJson, renameReplacing, run, stripAnsi, writeJsonAtomic,
} from './util.js';
import { getSpace, loadSpaces, OTHER_SPACE } from './spaces.js';
import { spawnPty } from './pty.js';
import { HEADLESS, hasCtx } from './host.js';
import { IS_WINDOWS, notFound } from './launch.js';

const STATUS_TTL_MS = 5 * 60 * 1000;
const MISSING_TTL_MS = 5000; // a CLI that is not there: one installed while Real runs is found within seconds
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

export const AGENT_TITLES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', qwen: 'Qwen Code', kimi: 'Kimi Code', opencode: 'OpenCode', orbit: 'Orbit' };
export const AGENT_KINDS = Object.keys(AGENT_TITLES);
// Agents with one sign-in on this computer, kept by their CLI and shared by every Space. Real lists it but never
// switches it; the account's id is the agent's.
export const SHARED_KINDS = new Set(['antigravity', 'qwen', 'kimi', 'opencode', 'orbit']);
// "Claude Code, Codex, Antigravity, Qwen Code, Kimi Code, OpenCode or Orbit": the agents an error offers.
export function agentChoices() {
  const titles = Object.values(AGENT_TITLES);
  return `${titles.slice(0, -1).join(', ')} or ${titles.at(-1)}`;
}

const KINDS = {
  // agy manages one local Google sign-in itself. It is never a target of Real's account switcher.
  antigravity: { defaultDir: path.join(HOME, '.gemini', 'antigravity-cli'), label: 'Google account' },
  // Qwen Code is set up in its own terminal (/auth): signIn 'terminal' tells the client there is no sign-in to start.
  qwen: { defaultDir: QWEN_DIR, label: 'Qwen Code', signIn: 'terminal', signInCommand: '/auth' },
  kimi: { defaultDir: KIMI_DIR, label: 'Kimi Code', signIn: 'terminal', signInCommand: '/login' },
  opencode: { defaultDir: OPENCODE_CONFIG_DIR, label: 'OpenCode', signIn: 'terminal', signInCommand: '/connect' },
  // Orbit has no sign-in of its own: it runs on the ChatGPT plan Codex is signed in to, or on an API key.
  orbit: { defaultDir: ORBIT_AGENT_DIR, label: 'Orbit', signIn: 'terminal' },
  claude: {
    defaultDir: CLAUDE_DIR,
    accountsDir: CLAUDE_ACCOUNTS_DIR,
    spaceDir: (s) => s.claudeConfigDir,
    idOf: (dir) => (dir ? path.basename(dir).replace(/^\.claude-?/, '') || 'account' : 'default'),
  },
  codex: {
    defaultDir: CODEX_DIR,
    accountsDir: CODEX_ACCOUNTS_DIR,
    spaceDir: (s) => s.codexHome,
    idOf: (dir) => (dir ? `codex-${path.basename(dir).replace(/^\.codex-?/, '') || 'account'}` : 'codex'),
  },
};

// Items of ~/.codex a separate Codex account links to (about the user, not the login).
const CODEX_SHARED = ['config.toml', 'AGENTS.md', 'skills', 'plugins', 'prompts', 'rules'];
// Items of ~/.claude a separate Claude account links to, and the keys of ~/.claude.json that belong to one login (the
// rest is copied, so a new account starts set up). The same lists as ctx's `ctx account --new`.
const CLAUDE_SHARED = ['projects', 'skills', 'plugins', 'agents', 'commands', 'output-styles', 'ide', 'plans', 'file-history',
  'settings.json', 'CLAUDE.md', 'keybindings.json', 'history.jsonl'];
const CLAUDE_ACCOUNT_KEYS = new Set(['oauthAccount', 'knownAccounts', 'userID', 'metricsStatusCacheByPrincipal', 'modelAccessCache',
  'orgModelDefaultCache', 'apiCreditLinkStatusCache', 'cachedExtraUsageDisabledReason', 'additionalModelCostsCache',
  'additionalModelOptionsCache', 'managedSettingsNoticeSeenOrg']);

const status = new Map(); // "<kind>:<dir>" -> {loggedIn, email, orgId, orgName, authMethod, plan, problem, checkedAt, savedLogin}
const checking = new Map(); // "<kind>:<dir>" -> Promise
const expired = new Map(); // "codex:<dir>" -> when Codex said the saved login no longer works
const logins = new Map(); // loginId -> login

// 'changed': a sign-in state changed outside a request (the Space chips should refresh).
export const accountEvents = new EventEmitter();

const kindOf = (k) => AGENT_KINDS.includes(k) ? k : 'claude';
const key = (configDir, kind = 'claude') => `${kind}:${configDir || ''}`;
const tilde = (p) => (p && p.startsWith(HOME + path.sep) ? '~' + p.slice(HOME.length) : p);

// The agent's CLI is not on this computer: the error says how to install it (Claude Code's own installer puts it in
// ~/.local/bin, which util.js adds to PATH).
const NOT_INSTALLED = {
  claude: IS_WINDOWS
    ? 'Claude Code is not installed. Install it in PowerShell: irm https://claude.ai/install.ps1 | iex'
    : 'Claude Code is not installed. Install it in a terminal: curl -fsSL https://claude.ai/install.sh | bash',
  codex: 'The Codex CLI is not installed (npm i -g @openai/codex, or brew install codex).',
  antigravity: 'Install the Antigravity CLI (agy) to sign in.',
  qwen: 'Qwen Code is not installed (npm i -g @qwen-code/qwen-code).',
  kimi: 'Kimi Code is not installed (npm i -g @moonshot-ai/kimi-code).',
  opencode: 'OpenCode is not installed (npm i -g @opencode/cli).',
  orbit: 'Orbit is not installed (npm i -g github:RazinAleksandr/orbit-agent).',
};
const notInstalled = (kind) => new HttpError(400, { error: 'not_installed', agent: kind, message: NOT_INSTALLED[kind] });

// Claude Code was removed since its last check: the same error, and the accounts say so too.
export function claudeGone(configDir) {
  refreshStatus(configDir, 'claude');
  return notInstalled('claude');
}

// Where Claude Code keeps a config dir's state (its login's e-mail and organization, model prices…; no token).
export const claudeStateFile = (configDir) => (configDir ? path.join(configDir, '.claude.json') : path.join(HOME, '.claude.json'));

// The login a Claude folder has now: the e-mail and organization in its .claude.json, which `claude auth status`
// reports too. Comparing it costs a stat (and a read when the file changed), so Real sees a /login made in a chat at
// once without running `claude`. A sign-in writes the organization's name last, after the token, so a status checked in
// the middle of one is checked again.
const savedLogins = new Map(); // configDir|'' -> {mtimeMs, size, login}
function savedLogin(configDir) {
  const file = claudeStateFile(configDir);
  const k = configDir || '';
  let st;
  try { st = fs.statSync(file); } catch { return ''; }
  const seen = savedLogins.get(k);
  if (seen && seen.mtimeMs === st.mtimeMs && seen.size === st.size) return seen.login;
  const state = readJson(file, null);
  if (!state) return seen?.login || ''; // being written
  const o = state.oauthAccount;
  const login = o ? [o.emailAddress, o.organizationUuid, o.organizationName].join('\n') : '';
  savedLogins.set(k, { mtimeMs: st.mtimeMs, size: st.size, login });
  return login;
}

// The status was read for another login than the folder has now (or never read). Codex has no such record of its login.
function loginMoved(configDir, kind) {
  const st = status.get(key(configDir, kind));
  return !st || (kind === 'claude' && st.savedLogin !== savedLogin(configDir));
}
function statusOld(configDir, kind) {
  if (loginMoved(configDir, kind)) return true;
  const st = status.get(key(configDir, kind));
  return Date.now() - st.checkedAt > (st.problem === 'not_installed' ? MISSING_TTL_MS : STATUS_TTL_MS);
}

// The account folders in an accounts dir (~/.claude-accounts, ~/.codex-accounts), by name. Not accounts: hidden
// entries, files, and the `<name>.lock` folder Claude Code makes next to a config dir while it writes to it. Running claude with such a folder would make it a config dir of its own (claude writes .claude.json there),
// and the lock could not be released.
function accountFolders(root) {
  let list;
  try {
    list = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return list
    .filter((e) => !e.name.startsWith('.') && !/\.lock$/i.test(e.name))
    .map((e) => path.join(root, e.name))
    .filter(isDir)
    .sort();
}
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// [{id, agent, configDir, isDefault, path, label, loggedIn, email, orgId, orgName, authMethod, plan, problem, spaces}]:
// every Claude account (the default first, then the ones Spaces use, then the other folders of the accounts dir),
// then every Codex account the same way, then the shared Google login if installed.
export function listAccounts(kind) {
  const used = new Set(SHARED_KINDS);
  const out = [];
  const spaces = loadSpaces();
  for (const k of AGENT_KINDS) {
    if (SHARED_KINDS.has(k)) {
      if (!kind || kind === k) {
        const a = describe(k, k, null, spaces.map(s => s.id));
        if (a.problem !== 'not_installed') out.push(a);
      }
      continue;
    }
    if (SHARED_KINDS.has(kind)) continue;
    const byDir = new Map([['', { configDir: null, spaces: [] }]]);
    for (const s of spaces) {
      const dir = KINDS[k].spaceDir(s);
      if (!byDir.has(dir || '')) byDir.set(dir || '', { configDir: dir, spaces: [] });
      byDir.get(dir || '').spaces.push(s.id);
    }
    for (const dir of accountFolders(KINDS[k].accountsDir)) {
      if (!byDir.has(dir)) byDir.set(dir, { configDir: dir, spaces: [] });
    }
    for (const a of byDir.values()) {
      const base = KINDS[k].idOf(a.configDir);
      let id = base;
      for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
      used.add(id);
      if (!kind || kind === k) out.push(describe(k, id, a.configDir, a.spaces));
    }
  }
  distinctLabels(out);
  return out;
}

// Who a signed-in account is: agent, e-mail and organization id (org names are not unique). Null when unknown.
export const identityOf = (a) => (a.loggedIn !== false && a.email
  ? `${a.agent}\n${String(a.email).toLowerCase()}\n${a.orgId || a.orgName || ''}`
  : null);

// Accounts that are different logins but would read the same get what tells them apart: two people of one
// organization show their e-mail; one person in two organizations of the same name shows the start of the org id.
// Folders signed in to the same login and organization keep one label (Usage shows them as one card).
function distinctLabels(list) {
  const base = new Map(list.map((a) => [a, a.label]));
  for (const a of list) {
    const me = identityOf(a);
    if (!me) continue;
    const twins = list.filter((b) => b !== a && b.agent === a.agent && base.get(b) === base.get(a) && identityOf(b) && identityOf(b) !== me);
    if (!twins.length) continue;
    const email = String(a.email).toLowerCase();
    const otherPerson = twins.some((b) => String(b.email).toLowerCase() !== email);
    const otherOrg = twins.some((b) => String(b.email).toLowerCase() === email);
    let label = otherPerson ? a.email : base.get(a);
    if (otherOrg && a.orgId) label += ` · org ${a.orgId.slice(0, 8)}`;
    a.label = label;
  }
}

// A Claude account on another provider: its settings.json sets ANTHROPIC_BASE_URL for Claude Code (often with a key and
// a model, as Chinese model services document it). Real reads only the address and the model; the key stays there.
export function claudeProvider(configDir) {
  const env = readJson(path.join(configDir || CLAUDE_DIR, 'settings.json'), null)?.env;
  const url = typeof env?.ANTHROPIC_BASE_URL === 'string' ? env.ANTHROPIC_BASE_URL.trim() : '';
  if (!url) return null;
  let host = url;
  try { host = new URL(url).host || url; } catch {}
  const model = typeof env.ANTHROPIC_MODEL === 'string' && env.ANTHROPIC_MODEL.trim() ? env.ANTHROPIC_MODEL.trim() : null;
  return { host, model };
}

function describe(kind, id, configDir, spaces) {
  const st = status.get(key(configDir, kind));
  if (statusOld(configDir, kind)) refreshStatus(configDir, kind);
  const provider = kind === 'claude' ? claudeProvider(configDir) : null;
  const fallback = KINDS[kind].label || (configDir ? path.basename(configDir) : 'Default');
  const label = provider ? [provider.model, provider.host].filter(Boolean).join(' · ')
    : kind === 'codex' ? st?.email || fallback : st?.orgName || st?.email || st?.label || fallback;
  return {
    id,
    agent: kind,
    configDir,
    isDefault: !configDir,
    path: tilde(configDir || KINDS[kind].defaultDir),
    label,
    loggedIn: st ? st.loggedIn : null,
    email: st?.email || null,
    orgId: st?.orgId || null,
    orgName: st?.orgName || null,
    authMethod: st?.authMethod || null,
    plan: st?.plan || null,
    problem: st?.problem || null,
    ...(provider && { provider }),
    spaces,
    ...(KINDS[kind].signIn && { signIn: KINDS[kind].signIn }),
  };
}

export function getAccount(id) {
  return listAccounts().find((a) => a.id === id) || null;
}

// The account of a Space for one agent (the default for unknown Spaces and for "other").
export function accountForSpace(spaceId, kind = 'claude') {
  if (SHARED_KINDS.has(kind)) return describe(kind, kind, null, []);
  kind = kindOf(kind);
  const space = spaceId && spaceId !== OTHER_SPACE ? getSpace(spaceId) : null;
  const dir = (space && KINDS[kind].spaceDir(space)) || null;
  return listAccounts(kind).find((a) => (a.configDir || '') === (dir || '')) || describe(kind, KINDS[kind].idOf(null), null, []);
}

export function accountIdForDir(configDir, kind = 'claude') {
  if (SHARED_KINDS.has(kind)) return kind;
  kind = kindOf(kind);
  return listAccounts(kind).find((a) => (a.configDir || '') === (configDir || ''))?.id || KINDS[kind].idOf(configDir);
}

// Account dirs of one agent, the default (null) first.
export function accountDirs(kind = 'claude') {
  return listAccounts(kindOf(kind)).map((a) => a.configDir);
}

// How long Claude Code keeps a chat nobody uses (its own setting cleanupPeriodDays, 30 days unless the user changed it).
// The accounts share the chats, so the shortest one counts. Real only says it; the setting is the user's.
let keepDays = { at: 0, days: 30 };
export function claudeKeepDays(now = Date.now()) {
  if (now - keepDays.at > 60_000) {
    const own = accountDirs('claude').map((dir) => readJson(path.join(dir || CLAUDE_DIR, 'settings.json'), null)?.cleanupPeriodDays);
    keepDays = { at: now, days: Math.min(...own.map((d) => (Number.isFinite(d) && d >= 1 ? d : 30)), Infinity) };
    if (!Number.isFinite(keepDays.days)) keepDays.days = 30;
  }
  return keepDays.days;
}

// The Claude accounts with the login each folder has now: one that changed since its last check is checked first (the
// list alone shows the old one until a check in the background ends). `claude` runs only for those.
export async function claudeAccountsNow() {
  await Promise.all(accountDirs('claude').map(async (dir) => {
    // Twice at most: a check that was already running may have started before the change.
    for (let i = 0; i < 2 && loginMoved(dir, 'claude'); i++) await refreshStatus(dir, 'claude');
  }));
  return listAccounts('claude');
}

// What open windows show of a sign-in state: they are told when it changes, not at every check.
const shown = (st) => JSON.stringify(st && [st.loggedIn, st.email, st.orgId, st.orgName, st.plan, st.label, st.problem].map((v) => v ?? null));

// Sign-in state of one account; concurrent calls share one run.
export function refreshStatus(configDir, kind = 'claude') {
  kind = kindOf(kind);
  if (SHARED_KINDS.has(kind)) configDir = null;
  const k = key(configDir, kind);
  if (checking.has(k)) return checking.get(k);
  const login = kind === 'claude' ? savedLogin(configDir) : ''; // before the check: one saved during it is checked again
  const check = { antigravity: antigravityStatus, qwen: qwenStatus, kimi: kimiStatus, opencode: opencodeStatus, orbit: orbitStatus, codex: codexStatus }[kind] || claudeStatus;
  const p = check(configDir)
    .then((st) => {
      const before = shown(status.get(k));
      if (st) status.set(k, { ...st, checkedAt: Date.now(), savedLogin: login });
      if (st && kind === 'claude') noteLogin(configDir, st); // first: the list the windows load names the change
      if (shown(status.get(k)) !== before) accountEvents.emit('changed'); // the first check too: until it nothing is known
      return status.get(k) || null;
    })
    .finally(() => checking.delete(k));
  checking.set(k, p);
  return p;
}

async function antigravityStatus() {
  const r = await run(AGY_BIN, ['login', '--status'], { timeout: 10000 });
  if (notFound(r)) return { loggedIn: false, problem: 'not_installed' };
  if (r.code !== 0 && r.code !== 1) return { loggedIn: null, problem: 'unavailable' };
  const email = stripAnsi(r.stdout + r.stderr).match(/Signed in as ([^\s()]+@[^\s()]+)/i)?.[1];
  return { loggedIn: r.code === 0, email: r.code === 0 ? email || null : null, authMethod: r.code === 0 ? 'google' : null };
}

// Qwen Code has no sign-in check: it is set up when its settings name a way to sign in (/auth writes it). The model it
// runs names the account.
async function qwenStatus() {
  const r = await run(QWEN_BIN, ['--version'], { timeout: 10000 });
  if (notFound(r)) return { loggedIn: false, problem: 'not_installed' };
  const settings = readJson(path.join(QWEN_DIR, 'settings.json'), null);
  const type = settings?.security?.auth?.selectedType;
  const model = settings?.model?.name;
  return { loggedIn: typeof type === 'string' && !!type, authMethod: typeof type === 'string' ? type : null, label: typeof model === 'string' && model ? model : null };
}

// Kimi Code has no sign-in check either: it is signed in with a saved /login (credentials/) or a provider's key in
// config.toml. Its default model names the account.
async function kimiStatus() {
  const r = await run(KIMI_BIN, ['--version'], { timeout: 10000 });
  if (notFound(r)) return { loggedIn: false, problem: 'not_installed' };
  let config = '';
  try { config = fs.readFileSync(path.join(KIMI_DIR, 'config.toml'), 'utf8'); } catch {}
  let saved = [];
  try { saved = fs.readdirSync(path.join(KIMI_DIR, 'credentials')).filter((n) => n.endsWith('.json')); } catch {}
  const key = /^\s*api_key(?:_env)?\s*=\s*"[^"]+"/m.test(config);
  const model = config.match(/^\s*default_model\s*=\s*"([^"]+)"/m)?.[1] || null;
  return { loggedIn: saved.length > 0 || key, authMethod: saved.length ? 'kimi' : key ? 'api_key' : null, label: model };
}

// OpenCode needs no sign-in (it has free models), and Real runs only OpenCode 2 (1.x prints a bare version). The
// model in its settings names the account.
async function opencodeStatus() {
  const r = await run(OPENCODE_BIN, ['--version'], { timeout: 10000 });
  if (notFound(r)) return { loggedIn: false, problem: 'not_installed' };
  const major = Number(String(r.stdout).match(/(\d+)\.\d+\.\d+/)?.[1]);
  if (major < 2) return { loggedIn: false, problem: 'outdated' };
  let model = null;
  for (const n of ['opencode.jsonc', 'opencode.json', 'config.json']) {
    let text = '';
    try { text = fs.readFileSync(path.join(OPENCODE_CONFIG_DIR, n), 'utf8'); } catch { continue; }
    model = text.match(/^\s*"model"\s*:\s*"([^"]+)"/m)?.[1] || null;
    if (model) break;
  }
  return { loggedIn: true, authMethod: null, label: model };
}

// `orbit-agent status` prints {signedIn, provider, model, …} without a request to the provider. The model names the account.
async function orbitStatus() {
  const r = await run(ORBIT_AGENT_BIN, ['status'], { timeout: 10000 });
  if (notFound(r)) return { loggedIn: false, problem: 'not_installed' };
  let s = null;
  try { s = JSON.parse(r.stdout); } catch {}
  if (typeof s?.signedIn !== 'boolean') return { loggedIn: null, problem: 'unavailable' };
  return { loggedIn: s.signedIn, authMethod: s.signedIn && typeof s.provider === 'string' ? s.provider : null, label: typeof s.model === 'string' && s.model ? s.model : null };
}

async function claudeStatus(configDir) {
  const r = await run(CLAUDE_BIN, ['auth', 'status', '--json'], { env: claudeEnv(configDir), timeout: 20000 });
  if (notFound(r)) return { loggedIn: false, problem: 'not_installed' };
  let st = null;
  try { st = JSON.parse(r.stdout); } catch {}
  if (!st) return null;
  return {
    loggedIn: !!st.loggedIn,
    email: st.email || null,
    // The organization's id tells two teams of one login apart (their names may be the same).
    orgId: st.orgId || st.storedLoginOrganizationUuid || null,
    orgName: st.orgName || null,
    authMethod: st.authMethod || null,
  };
}

// The e-mail and plan of a ChatGPT login, from the id token Codex saved (its claims, not verified: display only).
function codexIdentity(home) {
  const auth = readJson(path.join(home || CODEX_DIR, 'auth.json'), null);
  const tok = auth?.tokens?.id_token;
  if (typeof tok !== 'string') return {};
  try {
    const claims = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8'));
    return { email: claims.email || null, plan: claims['https://api.openai.com/auth']?.chatgpt_plan_type || null };
  } catch {
    return {};
  }
}

function authSavedAt(home) {
  try { return fs.statSync(path.join(home || CODEX_DIR, 'auth.json')).mtimeMs; } catch { return 0; }
}

// `codex login status` says whether a login is saved, not whether it still works: when Codex has reported that its
// token cannot be refreshed (markCodexExpired), the account counts as signed out until auth.json is written again.
async function codexStatus(home) {
  const r = await run(CODEX_BIN, ['login', 'status'], { env: codexEnv(home), timeout: 20000 });
  const out = `${r.stdout}\n${r.stderr}`;
  if (notFound(r)) return { loggedIn: false, problem: 'not_installed' };
  if (r.code === -1) return null; // timed out: keep the last state
  const loggedIn = r.code === 0 && /logged in/i.test(out) && !/not logged in/i.test(out);
  const since = expired.get(key(home, 'codex'));
  if (since && authSavedAt(home) > since) expired.delete(key(home, 'codex'));
  const stale = loggedIn && expired.has(key(home, 'codex'));
  return {
    loggedIn: loggedIn && !stale,
    authMethod: /api key/i.test(out) ? 'api_key' : /chatgpt/i.test(out) ? 'chatgpt' : null,
    ...(loggedIn ? codexIdentity(home) : {}),
    problem: stale ? 'expired' : null,
  };
}

// Codex printed that its saved login no longer works (the refresh token was used or revoked).
export function markCodexExpired(home) {
  const k = key(home, 'codex');
  if (expired.has(k)) return;
  expired.set(k, Date.now());
  const st = status.get(k);
  status.set(k, { ...(st || {}), loggedIn: false, problem: 'expired', checkedAt: Date.now() });
  accountEvents.emit('changed');
}

// choice: 'default' | '<accountId>' | 'new'.
export async function setSpaceAccount(spaceId, choice, kind = 'claude') {
  if (SHARED_KINDS.has(kind)) throw new HttpError(400, { error: 'bad_account', message: `${AGENT_TITLES[kind]} uses the same sign-in in every Space.` });
  kind = kindOf(kind);
  const space = getSpace(spaceId);
  if (!space || spaceId === OTHER_SPACE) throw new HttpError(404, { error: 'not_found', message: `no Space ${spaceId}` });
  if (kind === 'codex') return setCodexAccount(space, choice);
  if (!hasCtx()) return setClaudeAccountDirect(space, choice);
  let args;
  if (choice === 'default') args = ['--default'];
  else if (choice === 'new') args = ['--new'];
  else {
    const acc = getAccount(choice);
    if (!acc || acc.agent !== 'claude') throw new HttpError(400, { error: 'bad_account', message: `no Claude account ${choice}` });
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

// Link a shared item into an account folder. On Windows a folder becomes a junction (no special rights needed) and a
// file a symbolic link, which Windows allows only with Developer Mode on or as an administrator; without them the file
// is copied, so that account starts with the same settings but keeps its own from then on.
function linkShared(src, dst) {
  if (!IS_WINDOWS) return fs.symlinkSync(src, dst);
  if (fs.statSync(src).isDirectory()) return fs.symlinkSync(src, dst, 'junction');
  try {
    fs.symlinkSync(src, dst, 'file');
  } catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
    fs.copyFileSync(src, dst);
  }
}

// Link the shared items of ~/.codex into a separate account (items ~/.codex does not have are skipped).
function linkCodexShared(home) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const made = [];
  for (const name of CODEX_SHARED) {
    const src = path.join(CODEX_DIR, name);
    const dst = path.join(home, name);
    let exists = false;
    try { fs.lstatSync(dst); exists = true; } catch {}
    if (exists || !fs.existsSync(src)) continue;
    linkShared(src, dst);
    made.push(name);
  }
  return made;
}

// A new Claude account folder: the shared items of ~/.claude linked, ~/.claude.json copied without the login.
// `except`: items the account keeps its own copy of.
function linkClaudeShared(dir, except = []) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of CLAUDE_SHARED) {
    if (except.includes(name)) continue;
    const src = path.join(CLAUDE_DIR, name);
    const dst = path.join(dir, name);
    let exists = false;
    try { fs.lstatSync(dst); exists = true; } catch {}
    if (!exists && fs.existsSync(src)) linkShared(src, dst);
  }
  const state = claudeStateFile(dir);
  if (!fs.existsSync(state)) {
    const base = readJson(claudeStateFile(null), {}) || {};
    const kept = Object.fromEntries(Object.entries(base).filter(([k]) => !CLAUDE_ACCOUNT_KEYS.has(k)));
    fs.writeFileSync(state, JSON.stringify(kept, null, 2), { mode: 0o600 });
  }
}

// Add a Claude account on another provider (an Anthropic-compatible address and its key), or change one (`id`; the key
// is kept when none is given). It is a folder in ~/.claude-accounts like any other, except that its settings.json is
// its own: a copy of ~/.claude/settings.json whose env points Claude Code at the provider. Claude Code then runs on it
// wherever it starts with that folder, in Real, a terminal or the background service.
export function saveProviderAccount({ id, name, baseUrl, token, model } = {}) {
  const bad = (message) => new HttpError(400, { error: 'bad_provider', message });
  let url;
  try { url = new URL(String(baseUrl || '').trim()); } catch {}
  if (!url || !/^https?:$/.test(url.protocol)) throw bad('Enter the provider’s address for Claude Code, such as https://api.example.com/anthropic.');
  const apiKey = typeof token === 'string' ? token.trim() : '';
  if (/\s/.test(apiKey)) throw bad('The API key cannot contain spaces.');
  let dir;
  if (id) {
    // The id the account list gives it, which is not always its folder's name (listAccounts).
    const acc = getAccount(String(id));
    dir = acc?.agent === 'claude' ? acc.configDir : null;
    if (!dir || path.dirname(dir) !== CLAUDE_ACCOUNTS_DIR || !claudeProvider(dir)) throw new HttpError(404, { error: 'not_found', message: 'No such provider account.' });
  } else {
    if (!apiKey) throw bad('Enter the API key the provider gave you.');
    const parts = url.hostname.split('.').filter((x) => x && x !== 'api' && x !== 'www');
    const base = String(name || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
      || (parts.length > 1 ? parts[parts.length - 2] : parts[0]) || 'provider';
    fs.mkdirSync(CLAUDE_ACCOUNTS_DIR, { recursive: true, mode: 0o700 });
    // A folder named like an agent (api.kimi.com → kimi) or another account would be listed under another id: skip it.
    const taken = new Set([...AGENT_KINDS, ...listAccounts().map((a) => a.id)]);
    for (let i = 1; ; i++) {
      dir = path.join(CLAUDE_ACCOUNTS_DIR, i === 1 ? base : `${base}-${i}`);
      if (taken.has(KINDS.claude.idOf(dir))) continue;
      try {
        fs.mkdirSync(dir, { mode: 0o700 }); // fails if it exists: never reuses someone's folder
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    linkClaudeShared(dir, ['settings.json']);
  }
  const file = path.join(dir, 'settings.json');
  const settings = readJson(file, null) || readJson(path.join(CLAUDE_DIR, 'settings.json'), null) || {};
  const env = { ...(settings.env || {}) };
  // A key of Anthropic's own would be sent instead of the provider's.
  delete env.ANTHROPIC_API_KEY;
  env.ANTHROPIC_BASE_URL = url.href.replace(/\/$/, '');
  if (apiKey) env.ANTHROPIC_AUTH_TOKEN = apiKey;
  const m = typeof model === 'string' ? model.trim() : '';
  if (m) env.ANTHROPIC_MODEL = m;
  else delete env.ANTHROPIC_MODEL;
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...settings, env }, null, 2) + '\n', { mode: 0o600 }); // it holds the key
  renameReplacing(tmp, file);
  status.delete(key(dir));
  accountEvents.emit('changed');
  refreshStatus(dir, 'claude');
  return listAccounts('claude').find((a) => a.configDir === dir) || describe('claude', KINDS.claude.idOf(dir), dir, []);
}

// A new, empty account folder in the agent's accounts dir (account-1, account-2, …), for "Add Account".
function newAccountDir(kind) {
  const root = KINDS[kind].accountsDir;
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  let dir;
  for (let i = 1; ; i++) {
    dir = path.join(root, `account-${i}`);
    try {
      fs.mkdirSync(dir, { mode: 0o700 }); // fails if it exists: never reuses someone's folder
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  if (kind === 'codex') linkCodexShared(dir);
  else linkClaudeShared(dir);
  return dir;
}

// The same as `ctx account` where there is no ctx (Windows, a server): a Space's own Claude folder is
// ~/.claude-accounts/<space>, set up like an added account; contexts.json gets its claude_config_dir.
async function setClaudeAccountDirect(space, choice) {
  let dir;
  if (choice === 'default') dir = null;
  else if (choice === 'new') {
    dir = path.join(CLAUDE_ACCOUNTS_DIR, space.id.replace(/[^\w.-]+/g, '-'));
    linkClaudeShared(dir);
  } else {
    const acc = getAccount(choice);
    if (!acc || acc.agent !== 'claude') throw new HttpError(400, { error: 'bad_account', message: `no Claude account ${choice}` });
    dir = acc.configDir;
  }
  writeSpaceAccount(space, 'claude_config_dir', dir && path.resolve(dir) !== CLAUDE_DIR ? dir : null);
  const acc = accountForSpace(space.id, 'claude');
  await refreshStatus(acc.configDir);
  return accountForSpace(space.id, 'claude');
}

// contexts.json is shared with ctx, which writes it only in `ctx account` and `ctx init`.
function writeSpaceAccount(space, field, dir) {
  const raw = readJson(CONTEXTS_FILE, null);
  const entry = raw?.contexts?.[space.id];
  if (!entry) throw new HttpError(404, { error: 'not_found', message: `no Space ${space.id} in contexts.json` });
  if (dir) entry[field] = tilde(dir);
  else delete entry[field];
  writeJsonAtomic(CONTEXTS_FILE, raw);
  loadSpaces();
}

async function setCodexAccount(space, choice) {
  let dir;
  if (choice === 'default') dir = null;
  else if (choice === 'new') {
    dir = path.join(CODEX_ACCOUNTS_DIR, space.id.replace(/[^\w.-]+/g, '-'));
    linkCodexShared(dir);
  } else {
    const acc = getAccount(choice);
    if (!acc || acc.agent !== 'codex') throw new HttpError(400, { error: 'bad_account', message: `no Codex account ${choice}` });
    dir = acc.configDir;
  }
  writeSpaceAccount(space, 'codex_home', dir && path.resolve(dir) !== CODEX_DIR ? dir : null);
  const acc = accountForSpace(space.id, 'codex');
  await refreshStatus(acc.configDir, 'codex');
  return accountForSpace(space.id, 'codex');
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
    deviceCode: l.deviceCode || null,
    output: l.output.slice(-2000),
    account: l.state === 'done' ? getAccount(l.accountId) : null,
  };
}

// Who a saved login is, to tell a new login from the one that was there.
const loginOf = (st) => (st?.loggedIn ? [st.email, st.orgName, st.authMethod].join('|') : null);

// accountIdArg 'new' adds an account: a new folder in the accounts dir of `agent`, signed in from scratch. The other
// accounts' folders and logins are never touched. A new folder whose sign-in does not finish is removed again.
export function startLogin(accountIdArg, { email, sso, agent } = {}) {
  let created = null;
  // The Google CLI has one login on this computer, including when opened from Add Account.
  if (accountIdArg === 'new' && SHARED_KINDS.has(agent)) accountIdArg = agent;
  if (accountIdArg === 'orbit') {
    throw new HttpError(400, { error: 'sign_in_in_terminal', agent: 'orbit', message: 'Orbit has no sign-in of its own: sign in to Codex (codex login), or put an API key in ~/.orbit-agent/config.json.' });
  }
  if (KINDS[accountIdArg]?.signIn === 'terminal') {
    throw new HttpError(400, { error: 'sign_in_in_terminal', agent: accountIdArg, message: `${AGENT_TITLES[accountIdArg]} signs in inside its chat: start a ${AGENT_TITLES[accountIdArg]} chat and type ${KINDS[accountIdArg].signInCommand}.` });
  }
  if (accountIdArg === 'new') {
    if (agent && !AGENT_KINDS.includes(agent)) throw new HttpError(400, { error: 'bad_agent', message: `Choose ${agentChoices()}.` });
    if (getAccount(KINDS[kindOf(agent)].idOf(null))?.problem === 'not_installed') throw notInstalled(kindOf(agent));
    created = newAccountDir(kindOf(agent));
  }
  const acc = created ? listAccounts(kindOf(agent)).find((a) => a.configDir === created) : getAccount(accountIdArg);
  if (!acc && accountIdArg === 'antigravity') {
    throw notInstalled('antigravity');
  }
  if (!acc) throw new HttpError(404, { error: 'not_found', message: `no account ${accountIdArg}` });
  const kind = acc.agent;
  if (acc.problem === 'not_installed') throw notInstalled(kind);
  // `codex login` listens on a fixed local port: only one Codex sign-in at a time.
  for (const l of logins.values()) {
    if ((l.accountId === acc.id || (kind === 'codex' && l.kind === 'codex')) && (l.state === 'starting' || l.state === 'waiting')) finish(l, 'cancelled');
  }
  let args;
  let env;
  if (kind === 'antigravity') {
    args = ['login'];
    env = process.env;
  } else if (kind === 'codex') {
    if (acc.configDir) fs.mkdirSync(acc.configDir, { recursive: true, mode: 0o700 });
    // `codex login` finishes through a page on localhost:1455, which a browser on another machine cannot reach: a
    // server signs in with a one-time code typed on OpenAI's page instead.
    args = HEADLESS ? ['login', '--device-auth'] : ['login'];
    env = codexEnv(acc.configDir);
  } else {
    args = ['auth', 'login'];
    if (sso) args.push('--sso');
    if (email && /^[^\s@]+@[^\s@]+$/.test(email)) args.push('--email', email);
    env = claudeEnv(acc.configDir);
  }
  const id = crypto.randomBytes(6).toString('hex');
  const l = { id, kind, accountId: acc.id, configDir: acc.configDir, created: !!created, state: 'starting', url: null, needsCode: false, output: '', startedAt: Date.now() };
  // Wide enough that the long sign-in URL is printed on one line.
  const bin = kind === 'antigravity' ? AGY_BIN : kind === 'codex' ? CODEX_BIN : CLAUDE_BIN;
  l.pty = spawnPty(bin, args, { cwd: HOME, cols: 1000, rows: 40, env });
  l.raw = '';
  l.pty.onData((d) => {
    l.raw = (l.raw + d).slice(-16000);
    l.output = (l.output + stripAnsi(d)).slice(-8000);
    const links = [...l.raw.matchAll(OSC8_RE)].map((m) => m[1]);
    const urls = links.length ? links : l.output.match(URL_RE);
    if (urls?.length) l.url = urls[urls.length - 1];
    if (l.state === 'starting') l.state = 'waiting';
    if (kind === 'claude' && /paste|enter (the )?code|authorization code/i.test(l.output.slice(-600))) l.needsCode = true;
    // codex login --device-auth: "Enter this one-time code … XXXX-XXXXX"
    const dc = kind === 'codex' && /one-time code[^\n]*\n\s*([A-Z0-9]{4,}-[A-Z0-9]{4,})/.exec(l.output);
    if (dc) l.deviceCode = dc[1];
  });
  l.pty.onExit(async ({ exitCode } = {}) => {
    l.pty = null;
    if (l.state === 'done' || l.state === 'cancelled' || l.state === 'failed') return;
    if (kind === 'codex' && exitCode === 0) expired.delete(key(l.configDir, 'codex'));
    const st = await refreshStatus(l.configDir, kind);
    // Signing in again over a working login: the old login still answers "signed in", so only a clean exit counts.
    finish(l, st?.loggedIn && (!l.wasLoggedIn || exitCode === 0) ? 'done' : 'failed');
  });
  // The CLI saves the login before it exits; poll too, in case it keeps waiting after the browser step.
  l.poll = setInterval(async () => {
    if (Date.now() - l.startedAt > LOGIN_TIMEOUT_MS) return finish(l, 'failed');
    const st = await refreshStatus(l.configDir, kind);
    if (st?.loggedIn && l.state !== 'done' && Date.now() - l.startedAt > 3000 && st.checkedAt > l.startedAt) {
      // Only a change counts: a dir that was already signed in would look "done" at once, until another login replaces it.
      if (l.wasLoggedIn === false || (l.wasLoggedIn && loginOf(st) !== l.before)) finish(l, 'done');
    }
  }, 2000);
  refreshStatus(acc.configDir, kind).then((st) => {
    l.wasLoggedIn = !!st?.loggedIn;
    l.before = loginOf(st);
  });
  logins.set(id, l);
  setTimeout(() => logins.delete(id), LOGIN_TIMEOUT_MS * 2).unref?.();
  return { loginId: id, accountId: acc.id, account: acc };
}

function finish(l, state) {
  l.state = state;
  // A sign-in made in Real is the login the user wants for this folder.
  if (state === 'done' && l.kind === 'claude') confirmLogin(l.configDir, status.get(key(l.configDir, 'claude')));
  clearInterval(l.poll);
  if (l.pty) { try { l.pty.kill(); } catch {} l.pty = null; }
  if (l.created && state !== 'done') removeUnfinished(l);
}

// An account added for a sign-in that did not finish: its folder goes, unless a login got saved there after all.
async function removeUnfinished(l) {
  const st = await refreshStatus(l.configDir, l.kind).catch(() => null);
  if (st?.loggedIn || !l.configDir || path.dirname(l.configDir) !== KINDS[l.kind].accountsDir) return;
  fs.rmSync(l.configDir, { recursive: true, force: true }); // the links in it go, not what they point to
  status.delete(key(l.configDir, l.kind));
  accountEvents.emit('changed');
}

// --- A login that changed under Real ---------------------------------------------------------------------------------
// Claude's /login inside a chat signs in the chat's account folder again, for every Space and chat that use it. Real
// keeps the last login it saw (or the user kept) for each Claude folder, without tokens, in account-logins.json, and
// reports a different one (`login_changed`) until the user keeps it or signs the folder in to the old one again. The
// first login seen in a folder is not a change, and neither is a sign-in made in Real.

const KNOWN_FILE = path.join(ORBIT_HOME, 'account-logins.json');
let known = null; // configDir|'' -> {email, orgId, orgName}
const changes = new Map(); // configDir|'' -> change
const whoOf = (st) => ({ email: st.email || null, orgId: st.orgId || null, orgName: st.orgName || null });
// The change of this folder is settled (kept, or the old login is back).
function settle(k) {
  const c = changes.get(k);
  if (!c) return;
  changes.delete(k);
  accountEvents.emit('login_resolved', c.id);
}
const sameLogin = (a, b) => String(a.email).toLowerCase() === String(b.email).toLowerCase() && (a.orgId || a.orgName || '') === (b.orgId || b.orgName || '');

function knownLogins() {
  if (!known) known = readJson(KNOWN_FILE, {}) || {};
  return known;
}

function confirmLogin(configDir, st) {
  const k = configDir || '';
  if (st?.loggedIn && st.email) {
    knownLogins()[k] = whoOf(st);
    writeJsonAtomic(KNOWN_FILE, known);
  }
  settle(k);
}

function noteLogin(configDir, st) {
  if (!st.loggedIn || !st.email) return; // signed out is not another login
  const k = configDir || '';
  const before = knownLogins()[k];
  if (!before) return confirmLogin(configDir, st);
  const now = whoOf(st);
  if (sameLogin(before, now)) return settle(k);
  // Real's own sign-in of this folder: its end decides.
  if ([...logins.values()].some((l) => l.kind === 'claude' && (l.configDir || '') === k && (l.state === 'starting' || l.state === 'waiting'))) return;
  if (changes.has(k) && sameLogin(changes.get(k).to, now)) return;
  const acc = listAccounts('claude').find((a) => (a.configDir || '') === k);
  const id = crypto.createHash('sha1').update(`${k}\n${now.email}\n${now.orgId || now.orgName || ''}`).digest('hex').slice(0, 12);
  const change = { id, accountId: acc?.id || null, label: acc?.label || null, spaces: acc?.spaces || [], from: before, to: now };
  changes.set(k, change);
  accountEvents.emit('login_changed', change);
}

// The logins that changed under Real and are not settled yet.
export function loginChanges() {
  return [...changes.values()];
}

// Keep: the new login is this folder's login from now on.
export function keepLoginChange(id) {
  const entry = [...changes.entries()].find(([, c]) => c.id === id);
  if (!entry) throw new HttpError(404, { error: 'not_found', message: 'That login change is already settled.' });
  const [k, c] = entry;
  knownLogins()[k] = c.to;
  writeJsonAtomic(KNOWN_FILE, known);
  settle(k);
  return { ok: true };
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

// Throws 401 when the account is known to be signed out (the agent would start a session that only waits), 400 when
// the agent's CLI is not installed.
export async function requireSignedIn(configDir, kind = 'claude') {
  kind = kindOf(kind);
  let st = status.get(key(configDir, kind));
  if (statusOld(configDir, kind)) st = await refreshStatus(configDir, kind);
  if (st?.problem === 'not_installed') throw notInstalled(kind);
  if (st && st.loggedIn === false) {
    const acc = listAccounts(kind).find((a) => (a.configDir || '') === (configDir || ''));
    const name = kind === 'claude' ? 'Claude' : AGENT_TITLES[kind];
    throw new HttpError(401, {
      error: 'not_signed_in',
      agent: kind,
      account: acc?.id || KINDS[kind].idOf(configDir),
      message: `${name} account ${acc?.path || tilde(configDir || KINDS[kind].defaultDir)} is ${st.problem === 'expired' ? 'signed out (its login expired)' : 'not signed in'}. Sign in from the Space header first.`,
    });
  }
}
