// What "/" offers in a chat (GET /api/agents/:id/commands), as the agent's own terminal lists it:
//   claude: its built-in commands, custom commands (<config>/commands, <project>/.claude/commands), skills
//           (<config>/skills, <project>/.claude/skills, the ones synced from claude.ai), and the commands and skills of
//           the plugins enabled in settings.json (<plugin>:<name>). <config> is the chat's account (CLAUDE_CONFIG_DIR).
//   codex:  its skills, which a message names as $<name> (<repo>/.agents/skills up to the git root, ~/.agents/skills,
//           <CODEX_HOME>/skills and its .system folder), custom prompts (<CODEX_HOME>/prompts → prompts:<name>) and its
//           built-in commands. A Codex skill carries trigger "$": the phone puts "$name" in the message, not "/name".
//   orbit:  its built-in commands.
// Names only, with the description and argument hint from each file's front matter; nothing is run. Read-only, cached
// for a few seconds per account and folder.
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_DIR, CODEX_DIR, HOME } from './util.js';

const CLAUDE_BUILTINS = [
  ['add-dir', 'Add a working directory', '<path>'],
  ['agents', 'Manage subagents'],
  ['clear', 'Start over: clear the conversation'],
  ['compact', 'Clear the conversation but keep a summary in context', '[instructions]'],
  ['config', 'Open settings'],
  ['context', 'Show what fills the context window'],
  ['cost', 'Show the cost and duration of this session'],
  ['doctor', 'Check the Claude Code installation'],
  ['export', 'Export the conversation'],
  ['help', 'Show help and the commands'],
  ['hooks', 'Manage hooks'],
  ['init', 'Write a CLAUDE.md for this project'],
  ['mcp', 'Manage MCP servers'],
  ['memory', 'Edit memory files'],
  ['model', 'Choose the model', '[model]'],
  ['permissions', 'Manage tool permissions'],
  ['plugin', 'Manage plugins'],
  ['review', 'Review a pull request', '[pr]'],
  ['rewind', 'Go back to an earlier point of the conversation'],
  ['security-review', 'Review the pending changes for security issues'],
  ['status', 'Show the version, model and account'],
  ['todos', 'Show the todo list'],
  ['usage', 'Show plan usage limits'],
];

const CODEX_BUILTINS = [
  ['model', 'Choose the model and reasoning effort'],
  ['approvals', 'Choose what Codex may do without asking'],
  ['review', 'Review the current changes'],
  ['new', 'Start a new conversation'],
  ['init', 'Write an AGENTS.md for this project'],
  ['compact', 'Summarize the conversation to free context'],
  ['diff', 'Show the git diff'],
  ['mention', 'Mention a file', '<file>'],
  ['status', 'Show the session configuration and token usage'],
  ['mcp', 'List the MCP tools'],
];

// Orbit's (its lib/tui.js), without the ones that only leave the terminal.
const ORBIT_BUILTINS = [
  ['help', 'Show what you can do'],
  ['new', 'Start a new chat in this folder'],
  ['resume', 'List the chats of this folder, or open one', '[number]'],
  ['model', 'Show or change the model', '[model]'],
  ['effort', 'Show or change the effort', 'low|medium|high|xhigh'],
  ['mode', 'Show or change what it may do without asking', 'ask|auto|full'],
  ['compact', 'Shorten the context now'],
  ['lessons', 'Show what it learned about you'],
  ['remember', 'Give it a rule for every chat', '<rule>'],
  ['forget', 'Drop a rule', '<id>'],
  ['remind', 'Do something at a time', '15:00|20m <what>'],
  ['every', 'Do something each day', '9:00 <what>'],
  ['tasks', 'Show what is scheduled'],
  ['proactive', 'Speak up when something needs you', 'off|on|prepare'],
  ['critic', 'Take a second look at finished work', 'on|off'],
  ['usage', 'Show the tokens of this chat'],
];

const MAX = 400;
const TTL_MS = 5000;
const cache = new Map();

// `home`: the user's home folder (~/.agents/skills); the tests give their sandbox.
export function listCommands(agent, { home = HOME } = {}) {
  if (agent.agentKind === 'orbit') return { commands: ORBIT_BUILTINS.map(([name, description, args]) => ({ name, description, kind: 'builtin', source: 'builtin', args: args || null })) };
  // Antigravity and Qwen Code show their own command list in the terminal.
  if (agent.agentKind !== 'claude' && agent.agentKind !== 'codex' && agent.agentKind) return { commands: [] };
  const kind = agent.agentKind === 'codex' ? 'codex' : 'claude';
  const key = `${kind}\0${agent.configDir || ''}\0${agent.cwd || ''}\0${home}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return { commands: hit.commands };
  const commands = kind === 'codex' ? codexCommands(agent, home) : claudeCommands(agent);
  cache.set(key, { at: Date.now(), commands });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return { commands };
}

function claudeCommands(agent) {
  const config = agent.configDir || CLAUDE_DIR;
  const projects = projectDirs(agent.cwd);
  const out = new Map();
  const add = (c) => {
    if (c && c.name && !out.has(c.name) && out.size < MAX) out.set(c.name, c);
  };
  // the project's first (they win over the account's of the same name), then the account's
  for (const dir of projects) for (const c of commandFiles(path.join(dir, '.claude', 'commands'), 'project')) add(c);
  for (const dir of projects) for (const c of skillDirs(path.join(dir, '.claude', 'skills'), 'project')) add(c);
  for (const c of commandFiles(path.join(config, 'commands'), 'user')) add(c);
  for (const c of skillDirs(path.join(config, 'skills'), 'user')) add(c);
  for (const c of pluginCommands(config, projects)) add(c);
  for (const c of syncedSkills(config)) add(c);
  for (const [name, description, args] of CLAUDE_BUILTINS) add({ name, description, kind: 'builtin', source: 'builtin', args: args || null });
  return [...out.values()];
}

function codexCommands(agent, userHome) {
  const home = agent.configDir || CODEX_DIR;
  const out = new Map();
  const add = (c) => {
    if (c && c.name && !out.has(c.name) && out.size < MAX) out.set(c.name, c);
  };
  // skills: the repo's first (they win over yours of the same name), then yours, then the ones Codex ships
  const skill = (c) => add({ ...c, trigger: '$' });
  for (const dir of projectDirs(agent.cwd)) for (const c of skillDirs(path.join(dir, '.agents', 'skills'), 'project')) skill(c);
  for (const c of skillDirs(path.join(userHome, '.agents', 'skills'), 'user')) skill(c);
  for (const c of skillDirs(path.join(home, 'skills'), 'user')) skill(c);
  for (const c of skillDirs(path.join(home, 'skills', '.system'), 'system')) skill(c);
  for (const c of commandFiles(path.join(home, 'prompts'), 'user', false)) add({ ...c, name: `prompts:${c.name}`, kind: 'prompt' });
  for (const [name, description, args] of CODEX_BUILTINS) add({ name, description, kind: 'builtin', source: 'builtin', args: args || null });
  return [...out.values()];
}

// The chat's folder and the ones above it, up to its git root (never above the home folder).
function projectDirs(cwd) {
  const out = [];
  if (!cwd) return out;
  let dir = path.resolve(cwd);
  for (let i = 0; i < 12; i++) {
    if (dir === HOME || dir === path.dirname(dir)) break;
    out.push(dir);
    if (exists(path.join(dir, '.git'))) break;
    dir = path.dirname(dir);
  }
  return out;
}

// <dir>/**/*.md → /<file name>; a subfolder only groups them (Claude Code's custom commands).
function commandFiles(dir, source, deep = true, prefix = '') {
  const out = [];
  const walk = (d, depth) => {
    for (const e of entries(d)) {
      const p = path.join(d, e.name);
      if (e.name.startsWith('.')) continue;
      if (isDir(e, p)) {
        if (deep && depth < 3) walk(p, depth + 1);
      } else if (e.name.endsWith('.md')) {
        const fm = frontMatter(p);
        out.push({
          name: prefix + e.name.slice(0, -3),
          description: fm.description || fm.firstLine || null,
          kind: 'command',
          source,
          args: fm['argument-hint'] || null,
        });
      }
    }
  };
  walk(dir, 0);
  return out.sort(byName);
}

// <dir>/<skill>/SKILL.md → /<name>
function skillDirs(dir, source, prefix = '') {
  const out = [];
  for (const e of entries(dir)) {
    const p = path.join(dir, e.name);
    if (e.name.startsWith('.') || !isDir(e, p)) continue;
    const file = path.join(p, 'SKILL.md');
    if (!exists(file)) continue;
    const fm = frontMatter(file);
    if (String(fm['user-invocable']).toLowerCase() === 'false') continue;
    out.push({ name: prefix + (fm.name || e.name), description: fm.description || null, kind: 'skill', source, args: fm['argument-hint'] || null });
  }
  return out.sort(byName);
}

// Plugins enabled in the account's settings.json (or the project's): their commands and skills, as <plugin>:<name>.
function pluginCommands(config, projects) {
  const installed = readJson(path.join(config, 'plugins', 'installed_plugins.json'))?.plugins;
  if (!installed || typeof installed !== 'object') return [];
  const enabled = { ...(readJson(path.join(config, 'settings.json'))?.enabledPlugins || {}) };
  for (const dir of [...projects].reverse()) {
    for (const f of ['settings.json', 'settings.local.json']) Object.assign(enabled, readJson(path.join(dir, '.claude', f))?.enabledPlugins || {});
  }
  const out = [];
  for (const [id, on] of Object.entries(enabled)) {
    if (on !== true) continue;
    const list = Array.isArray(installed[id]) ? installed[id] : installed[id] ? [installed[id]] : [];
    const entry = list.find((x) => x?.scope === 'user' || !x?.projectPath) ||
      list.find((x) => projects.some((d) => d === path.resolve(String(x.projectPath))));
    if (!entry?.installPath) continue;
    const root = entry.installPath;
    const name = readJson(path.join(root, '.claude-plugin', 'plugin.json'))?.name || id.split('@')[0];
    const source = name;
    for (const c of commandFiles(path.join(root, 'commands'), source, true, `${name}:`)) out.push(c);
    for (const c of skillDirs(path.join(root, 'skills'), source, `${name}:`)) out.push(c);
  }
  return out;
}

// Skills synced from claude.ai (<config>/skills/synced/<bucket>/manifest.json): anthropic-skills:<name>.
function syncedSkills(config) {
  const dir = path.join(config, 'skills', 'synced');
  const out = new Map();
  for (const e of entries(dir)) {
    if (e.name.startsWith('.')) continue;
    for (const s of readJson(path.join(dir, e.name, 'manifest.json'))?.skills || []) {
      if (!s?.name || out.has(s.name)) continue;
      out.set(s.name, { name: `anthropic-skills:${s.name}`, description: oneLine(s.description), kind: 'skill', source: 'claude.ai', args: null });
    }
  }
  return [...out.values()].sort(byName);
}

// ---- files -------------------------------------------------------------------------------------------------------

// The front matter's `key: value` lines (a folded `>` / `|` value joined into one line), and the first line of text.
function frontMatter(file) {
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    text = buf.subarray(0, n).toString('utf8');
  } catch {
    return {};
  }
  const out = {};
  let body = text;
  const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(text);
  if (m) {
    body = text.slice(m[0].length);
    const lines = m[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]);
      if (!kv) continue;
      let v = kv[2].trim();
      if (v === '' || /^[>|][+-]?$/.test(v)) {
        const more = [];
        while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) more.push(lines[++i].trim());
        v = more.join(' ');
      }
      out[kv[1]] = oneLine(v.replace(/^(['"])(.*)\1$/, '$2'));
    }
  }
  const first = body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l && !l.startsWith('<!--'));
  if (first) out.firstLine = oneLine(first);
  return out;
}

function oneLine(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t ? (t.length > 160 ? `${t.slice(0, 157)}…` : t) : null;
}

function entries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).slice(0, 500);
  } catch {
    return [];
  }
}

function isDir(e, p) {
  if (e.isDirectory()) return true;
  if (!e.isSymbolicLink()) return false;
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

const byName = (a, b) => a.name.localeCompare(b.name);
