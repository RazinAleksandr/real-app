// Portable harness preferences. Account credentials, executable hooks, MCP launch commands and permissions stay local.
import fs from 'node:fs/promises';
import path from 'node:path';
import { CLAUDE_DIR, CODEX_DIR } from './util.js';
import { withCodexServer } from './share-session.js';

const preferences = {
  codex: ['model', 'model_reasoning_effort', 'model_reasoning_summary', 'model_verbosity', 'personality', 'service_tier'],
  claude: ['model', 'effortLevel', 'language', 'alwaysThinkingEnabled'],
};
async function smallText(file) {
  try {
    const st = await fs.lstat(file);
    if (!st.isFile() || st.size > 256 * 1024) return '';
    return await fs.readFile(file, 'utf8');
  } catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
}
function select(kind, input) {
  const values = {};
  for (const k of preferences[kind]) {
    const v = input?.[k];
    if (typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._:/-]{0,149}$/u.test(v) || typeof v === 'boolean') values[k] = v;
  }
  return values;
}
export async function captureSettings(agent) {
  const kind = agent.agentKind || 'claude';
  const home = agent.configDir || (kind === 'codex' ? CODEX_DIR : CLAUDE_DIR);
  let config = {}, available = true;
  if (kind === 'codex') {
    try { config = (await withCodexServer(agent.cwd, home, req => req('config/read', { cwd: agent.cwd, includeLayers: false }))).config || {}; }
    catch { available = false; }
  } else {
    for (const file of [path.join(home, 'settings.json'), path.join(agent.cwd, '.claude', 'settings.json'), path.join(agent.cwd, '.claude', 'settings.local.json')]) {
      try { Object.assign(config, JSON.parse(await smallText(file) || '{}')); } catch { available = false; }
    }
  }
  const services = Object.keys(config.mcp_servers || config.mcpServers || {});
  return { values: select(kind, config), services, available };
}
export function normalizeSettings(kind, settings = {}) {
  return { values: select(kind, settings?.values),
    services: Array.isArray(settings?.services) ? settings.services.filter(x => typeof x === 'string' && x.length < 200).slice(0, 100) : [],
    available: settings?.available === true };
}
export function sharedCodexOptions(flags) {
  if (!flags?.sharedPreferences && !Array.isArray(flags?.sharedArgs)) return null;
  return { approvalPolicy: 'on-request', sandbox: 'workspace-write', config: select('codex', flags.sharedPreferences) };
}
// A handoff starts with ordinary approval prompts even when Real normally starts local chats unattended.
// Legacy imports stored arbitrary CLI arguments. Their presence identifies the import, but none are reused.
export function sharedLaunchArgs(kind, flags, localArgs) {
  if (!flags?.sharedPreferences && !Array.isArray(flags?.sharedArgs)) return localArgs;
  const values = select(kind, flags.sharedPreferences);
  if (kind === 'claude') return ['--permission-mode', 'default', '--setting-sources', 'user', '--settings', JSON.stringify(values)];
  const { sandbox, approvalPolicy } = sharedCodexOptions(flags);
  const args = ['--sandbox', sandbox, '--ask-for-approval', approvalPolicy];
  for (const [key, value] of Object.entries(values)) args.push('-c', key + '=' + JSON.stringify(value));
  return args;
}
