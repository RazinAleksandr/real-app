// What a new chat may do without asking: Ask (the agent asks before edits and commands), Auto (it does routine actions
// itself and asks about risky ones) or Full Access (it asks nothing). One default for new chats (config.json
// `permissions`), another for one chat in the New chat form. Each agent has its own words for them. An agent that has no
// such choice at its start (OpenCode: its rules are in its own config) is started as it is.
//
// Where Auto is not available (the account, the plan, the model, a policy), Claude Code and Antigravity start in their
// asking mode by themselves; Codex refuses, and Real starts it with Ask (codex.js).
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_FILE, CONTEXTS_FILE, HttpError, KIMI_DIR, ORBIT_HOME, readJson, writeJsonAtomic } from './util.js';

export const MODES = ['ask', 'auto', 'full'];

const ARGS = {
  claude: {
    ask: ['--permission-mode', 'default'], // Manual; without a flag Claude Code starts in auto mode
    auto: ['--permission-mode', 'auto'],
    full: ['--dangerously-skip-permissions'],
  },
  // Codex asks to leave its sandbox: Ask may only read, Auto also writes in the folder and a reviewer answers for the user.
  codex: {
    ask: ['-s', 'read-only', '-a', 'on-request', '-c', 'approvals_reviewer="user"'],
    auto: ['--approve-for-me'],
    full: ['--dangerously-bypass-approvals-and-sandbox'],
  },
  // toolPermission: the user's own "always proceed" would win over both modes.
  antigravity: {
    ask: ['--settings', JSON.stringify({ agentMode: '', toolPermission: 'request-review' })],
    auto: ['--settings', JSON.stringify({ agentMode: 'auto', toolPermission: 'request-review' })],
    full: ['--dangerously-skip-permissions'],
  },
  qwen: { ask: ['--approval-mode', 'default'], auto: ['--approval-mode', 'auto'], full: ['--approval-mode', 'yolo'] },
  // Kimi's names mean other things: its --yolo still asks about risky actions, its --auto never asks. Asking about
  // everything is its default and has no flag.
  kimi: { ask: [], auto: ['--yolo'], full: ['--auto'] },
  orbit: { ask: ['--mode', 'ask'], auto: ['--mode', 'auto'], full: ['--mode', 'full'] },
};
export const modeArgs = (kind, mode) => ARGS[kind]?.[mode] || [];

// config.json's own arguments for an agent: they are used as they are, and Real offers no choice for it.
const ownArgs = (config, kind) => (kind === 'claude' ? config.claudeArgs : kind === 'codex' ? config.codexArgs : null) || null;

// The modes an agent can be started in here. Kimi's own config may start it in another mode than asking.
function modesFor(config, kind) {
  if (!ARGS[kind] || ownArgs(config, kind)) return [];
  if (kind !== 'kimi') return MODES;
  let toml = '';
  try { toml = fs.readFileSync(path.join(KIMI_DIR, 'config.toml'), 'utf8'); } catch {}
  return /^\s*default_permission_mode\s*=\s*["'](?!manual)/m.test(toml) ? ['auto', 'full'] : MODES;
}

// The default for an agent's new chats, or null: as the agent itself is set up. Someone who used Real before it had this
// choice, and has not made it since, keeps what they had: Full Access for Claude Code and Codex, nothing for the others.
export function defaultMode(config, kind) {
  const modes = modesFor(config, kind);
  const mode = config.permissions === 'kept' ? (kind === 'claude' || kind === 'codex' ? 'full' : null) : config.permissions || 'full';
  return modes.includes(mode) ? mode : null;
}

// The mode a new chat starts in: the one asked for, else the default.
export function pickMode(config, kind, wanted) {
  if (wanted == null || wanted === '') return defaultMode(config, kind);
  if (!modesFor(config, kind).includes(wanted)) throw new HttpError(400, { error: 'bad_permissions', message: 'This agent cannot start with these permissions here. Pick another in the New chat form.' });
  return wanted;
}

export const startArgs = (config, kind, mode) => ownArgs(config, kind) || modeArgs(kind, mode);

// GET /api/permissions: the default, and per agent its modes, its default and whether config.json has its own arguments.
export function permissionsPayload(config) {
  const agents = {};
  for (const kind of [...Object.keys(ARGS), 'opencode']) {
    agents[kind] = { modes: modesFor(config, kind), mode: defaultMode(config, kind), ...(ownArgs(config, kind) && { custom: true }) };
  }
  return { mode: config.permissions === 'kept' ? 'full' : config.permissions, agents };
}

function save(mode) {
  writeJsonAtomic(CONFIG_FILE, { ...readJson(CONFIG_FILE, {}), permissions: mode });
}

export function setDefaultMode(config, mode) {
  if (!MODES.includes(mode)) throw new HttpError(400, { error: 'bad_permissions', message: 'Choose Ask, Auto or Full Access.' });
  save(mode);
  config.permissions = mode;
}

// Real was used here before: anything of its own in its folder besides the logs, which the apps write before the server
// first starts, or a Space.
function usedBefore() {
  let names = [];
  try { names = fs.readdirSync(ORBIT_HOME); } catch {}
  if (names.some((n) => !n.endsWith('.log') && !n.startsWith('.'))) return true;
  return Object.keys(readJson(CONTEXTS_FILE, {})?.contexts || {}).length > 0;
}

// Once, at the first start of a Real that has this choice, before the server writes anything: Auto for someone new, and
// no change for everyone else.
export function initPermissions(config) {
  if (MODES.includes(config.permissions) || config.permissions === 'kept') return;
  config.permissions = usedBefore() ? 'kept' : 'auto';
  try { save(config.permissions); } catch (e) { console.error('[orbit] permissions:', e.message); }
}
