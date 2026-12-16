// What the proactive layer (lib/brain.js) needs from the machine: the judge (one model call through the user's own
// CLI, with the Space's account) and the digest of a Space (recent turns of its chats, git facts, AJournal notes and
// their reminders).
// Kept apart from brain.js so its tests run on a stand-in judge and context.
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_BIN, CODEX_BIN, ORBIT_HOME, claudeEnv, codexEnv, run } from './util.js';
import { accountForSpace } from './accounts.js';
import { discoverProjects, getSpace } from './spaces.js';
import { readMessages } from './chat.js';
import { JUDGE_SCHEMA } from './brain.js';

const JUDGE_DIR = path.join(ORBIT_HOME, 'brain', 'judge'); // the call's cwd: no project files, no CLAUDE.md around it
const TIMEOUT_MS = 120e3;
const ACTIVE_MS = 7 * 86400e3;
const MAX_CHATS = 20;

// The schema in the strict form OpenAI's structured outputs want (every object closed); Claude accepts it too.
function strict(schema) {
  if (Array.isArray(schema)) return schema.map(strict);
  if (!schema || typeof schema !== 'object') return schema;
  const out = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, strict(v)]));
  if (out.type === 'object') out.additionalProperties = false;
  return out;
}
const SCHEMA = strict(JUDGE_SCHEMA);

// The cheapest model the Codex account lists (its models_cache.json), or Codex's default.
function cheapCodexModel(home) {
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(home || path.join(process.env.HOME, '.codex'), 'models_cache.json'), 'utf8'));
    const list = cache.models || cache;
    return (list.find((m) => /affordable|cheap|mini/i.test(`${m.slug} ${m.description}`) && !/review/.test(m.slug)) || {}).slug || null;
  } catch {
    return null;
  }
}

// judge({space, prompt}) → {out, model, costUsd, ms} or {skip}. Claude first (haiku, `claude -p` with every hook off,
// no session saved, no tools); the Space's Codex account (`codex exec --ephemeral`, read-only sandbox) when its Claude
// account is not signed in.
export async function judge({ space, prompt }) {
  fs.mkdirSync(JUDGE_DIR, { recursive: true });
  const claude = accountForSpace(space.id, 'claude');
  if (claude.loggedIn !== false && !claude.problem) return judgeClaude(claude, prompt);
  const codex = accountForSpace(space.id, 'codex');
  if (codex.loggedIn !== false && !codex.problem) return judgeCodex(codex, prompt);
  return { skip: 'no_signed_in_agent' };
}

async function judgeClaude(account, prompt) {
  const t0 = Date.now();
  const r = await run(
    CLAUDE_BIN,
    ['-p', '--model', 'haiku', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
      '--no-session-persistence', '--strict-mcp-config', '--tools', '', '--settings', '{"disableAllHooks":true}'],
    { cwd: JUDGE_DIR, env: claudeEnv(account.configDir), timeout: TIMEOUT_MS, input: prompt },
  );
  if (r.timedOut) return { skip: 'judge_timeout' };
  let data;
  try { data = JSON.parse(r.stdout); } catch {}
  let out = data?.structured_output || null;
  if (!out && typeof data?.result === 'string') { try { out = JSON.parse(data.result); } catch {} }
  if (!out) return { skip: `judge_failed: ${String(r.stderr || r.stdout).trim().slice(0, 200)}` };
  const model = Object.keys(data.modelUsage || {})[0] || 'haiku';
  return { out, model, costUsd: data.total_cost_usd ?? null, ms: data.duration_ms ?? Date.now() - t0 };
}

async function judgeCodex(account, prompt) {
  const t0 = Date.now();
  const schemaFile = path.join(JUDGE_DIR, 'schema.json');
  const outFile = path.join(JUDGE_DIR, `codex-${process.pid}-${t0}.json`);
  fs.writeFileSync(schemaFile, JSON.stringify(SCHEMA));
  const model = cheapCodexModel(account.configDir);
  const args = ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '-c', 'model_reasoning_effort="low"',
    ...(model ? ['-m', model] : []), '--output-schema', schemaFile, '-o', outFile, '-'];
  const r = await run(CODEX_BIN, args, { cwd: JUDGE_DIR, env: codexEnv(account.configDir), timeout: TIMEOUT_MS, input: prompt });
  let out = null;
  try { out = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch {}
  fs.rmSync(outFile, { force: true });
  if (r.timedOut) return { skip: 'judge_timeout' };
  if (!out) return { skip: `judge_failed: ${String(r.stderr || r.stdout).trim().slice(-200)}` };
  return { out, model: model || 'codex', costUsd: null, ms: Date.now() - t0 };
}

// A short git look at a folder: branch, uncommitted files, commits not pushed, this week's commits with their age.
// null when it is no repository. Only reads (no fetch).
export async function gitFacts(dir) {
  // GIT_OPTIONAL_LOCKS=0: a background `git status` must not take the index lock an agent's own git command needs.
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  const g = (args) => run('git', ['-C', dir, ...args], { timeout: 5000, env });
  const head = await g(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (head.code !== 0) return null;
  const st = await g(['status', '--porcelain']);
  const log = await g(['log', '--since=7.days', '--format=%ar: %s', '-n', '8']);
  const ahead = await g(['rev-list', '--count', '@{upstream}..HEAD']);
  return {
    branch: head.stdout.trim(),
    dirty: st.stdout.split('\n').filter(Boolean).length,
    ahead: ahead.code === 0 ? Number(ahead.stdout.trim()) || 0 : 0,
    commits: log.stdout.split('\n').map((s) => s.trim()).filter(Boolean),
  };
}

// context(spaceId, agents in scope) → {space, chats, facts, notes, projectIds}.
export function makeContext({ registry, journal }) {
  return async (spaceId, agents) => {
    const sp = getSpace(spaceId);
    const projects = sp ? discoverProjects(sp) : [];
    const now = Date.now();
    const recent = agents.filter((a) => now - (a.lastActive || 0) < ACTIVE_MS).sort((a, b) => b.lastActive - a.lastActive).slice(0, MAX_CHATS);
    const chats = [];
    for (const a of recent) {
      const file = registry.meta?.get(a.id)?.transcript;
      let messages = [];
      if (file) {
        try {
          const page = await readMessages(file, { limit: 40, format: a.agentKind === 'codex' ? 'codex' : 'claude' });
          messages = page.messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text).map((m) => ({ role: m.role, text: m.text }));
        } catch {}
      }
      chats.push({ agent: a, messages });
    }
    const scopeProjects = [...new Set(agents.map((a) => a.projectId || null))];
    const facts = [];
    for (const pid of scopeProjects) {
      const dir = pid ? projects.find((p) => p.id === pid)?.path : sp?.root;
      if (!dir) continue;
      const f = await gitFacts(dir).catch(() => null);
      if (f) facts.push({ projectId: pid, ...f });
    }
    // AJournal: the notes of these projects, those with a reminder first (a reminder that came is something owed).
    let notes = [];
    try {
      notes = journal.list({ spaceId, limit: 40 }).notes
        .filter((n) => scopeProjects.includes(n.projectId || null))
        .sort((x, y) => (y.remindAt ? 1 : 0) - (x.remindAt ? 1 : 0))
        .slice(0, 12)
        .map((n) => ({ title: n.title, text: n.text, projectId: n.projectId || null, remindAt: n.remindAt || null, ageMs: n.createdAt ? now - n.createdAt : null }));
    } catch {}
    return { space: { title: sp?.title || spaceId }, chats, facts, notes, projectIds: projects.map((p) => p.id) };
  };
}
