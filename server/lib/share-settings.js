// Portable harness preferences. Account credentials, executable hooks, MCP launch commands and permissions stay local.
import fs from 'node:fs/promises';
import path from 'node:path';
import { CLAUDE_DIR, CODEX_DIR } from './util.js';
import { withCodexServer } from './share-session.js';
import { fail } from './share-workspace.js';

const preferences = {
  codex: ['model', 'model_reasoning_effort', 'model_reasoning_summary', 'model_verbosity', 'personality', 'service_tier', 'developer_instructions', 'compact_prompt'],
  claude: ['model', 'effortLevel', 'language', 'alwaysThinkingEnabled', 'outputStyle'],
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
    if (typeof v === 'string' && v.length <= 64000 || typeof v === 'boolean') values[k] = v;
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
  const instructions = kind === 'codex'
    ? await smallText(path.join(home, 'AGENTS.override.md')) || await smallText(path.join(home, 'AGENTS.md'))
    : await smallText(path.join(home, 'CLAUDE.md'));
  const services = Object.keys(config.mcp_servers || config.mcpServers || {});
  return { values: select(kind, config), instructions, services, available };
}
export function normalizeSettings(kind, settings = {}) {
  if (typeof settings?.instructions !== 'string' || Buffer.byteLength(settings.instructions) > 256 * 1024) fail('Invalid shared instruction file.');
  return { values: select(kind, settings.values), instructions: settings.instructions,
    services: Array.isArray(settings.services) ? settings.services.filter(x => typeof x === 'string' && x.length < 200).slice(0, 100) : [],
    available: settings.available === true };
}
export async function installSettings(kind, raw, dir, turn) {
  const settings = normalizeSettings(kind, raw);
  const values = settings.values;
  if (turn.model) values.model = turn.model;
  if (turn.effort && kind === 'codex') values.model_reasoning_effort = turn.effort;
  const args = [];
  if (kind === 'codex') {
    // Keep the sender's user instructions in an instruction file in the import's private directory.
    // Codex reads this via its user-instructions override on subsequent native resumes.
    if (settings.instructions) values.instructions = settings.instructions;
    for (const [k,v] of Object.entries(values)) args.push('-c', k + '=' + JSON.stringify(v));
  } else {
    const file = path.join(dir,'claude-settings.json');
    await fs.writeFile(file, JSON.stringify(values), { mode: 0o600 });
    args.push('--settings', file);
    if (settings.instructions) {
      const file = path.join(dir, 'shared-instructions.md');
      await fs.writeFile(file, settings.instructions, { mode: 0o600 });
      args.push('--append-system-prompt-file', file);
    }
  }
  return args;
}
