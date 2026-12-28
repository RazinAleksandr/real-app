// Deleting an archived chat for good, always by the user's hand and always with the agent's own command:
//   Codex        codex delete --force <id>            (its sub-agents go with it)
//   OpenCode     opencode session delete <id>         (its sub-agents go with it)
//   Antigravity  agy conversations clean <id> --yes   (since 1.5.19)
// Claude Code, Qwen Code, Kimi Code and Orbit have no command that deletes one chat, so theirs cannot be deleted here. Real
// never removes an agent's files itself, nor a worktree, code, notes or boards.
import fs from 'node:fs';
import { AGY_BIN, CODEX_BIN, HOME, OPENCODE_BIN, codexEnv, run } from './util.js';
import { codexFamily } from './codex.js';
import { opencodeSubs } from './opencode.js';
import { codexHolder } from './takeover.js';
import { ownsCodexBackend } from './codex-protocol.js';

const COMMANDS = {
  codex: { label: 'Codex', bin: () => CODEX_BIN, args: (id) => ['delete', '--force', id] },
  opencode: { label: 'OpenCode', bin: () => OPENCODE_BIN, args: (id) => ['session', 'delete', id] },
  antigravity: { label: 'Antigravity', bin: () => AGY_BIN, args: (id) => ['conversations', 'clean', id, '--yes'], since: [1, 5, 19] },
};
const AT_ONCE = 3;

const versions = new Map(); // agent kind → { at, ok: promise }
// Whether this agent is here and has the command.
function hasCommand(kind) {
  if (!COMMANDS[kind]) return false;
  const hit = versions.get(kind);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.ok;
  const ok = askVersion(COMMANDS[kind]);
  versions.set(kind, { at: Date.now(), ok });
  return ok;
}
async function askVersion(c) {
  const r = await run(c.bin(), ['--version'], { timeout: 10000 });
  const v = /(\d+)\.(\d+)\.(\d+)/.exec(r.stdout + r.stderr)?.slice(1).map(Number);
  const newer = () => { for (let i = 0; i < 3; i++) if (v[i] !== c.since[i]) return v[i] > c.since[i]; return true; };
  return r.code === 0 && (!c.since || (!!v && newer()));
}

const inUse = (a) => a.attachable || ['working', 'needs_input', 'live_elsewhere'].includes(a.status);

// Can this archived chat be deleted? {canDelete, subs (its sub-agents' chats, which go with it), why (when it can't)}.
export async function deletable(a, registry) {
  const no = (why) => ({ canDelete: false, subs: 0, why });
  if (!(await hasCommand(a.agentKind))) return no(null);
  if (!a.archived) return no('It is not in the archive any more.');
  if (a.pinned) return no('It is pinned. Unpin it first.');
  if (inUse(a)) return no('It is running.');
  let subs = [];
  if (a.agentKind === 'codex') {
    const family = codexFamily(a.id);
    const branch = family.branches.map((id) => registry.agents.get(id)).find(Boolean);
    if (family.branches.length) return no(`${branch ? `“${branch.name}”` : 'Another chat'} was branched from it and would lose its beginning.`);
    subs = family.subs;
  } else if (a.agentKind === 'opencode') subs = (await opencodeSubs(a.id).catch(() => [])).map((id) => ({ id }));
  for (const s of subs) {
    const child = registry.agents.get(s.id);
    if (child?.pinned) return no(`“${child.name}”, a chat under it, is pinned.`);
    if (child && inUse(child)) return no(`“${child.name}”, a chat under it, is running.`);
  }
  return { canDelete: true, subs: subs.length, why: null };
}

// Delete them, each checked again right before. → {deleted: [id], failed: [{id, name, message}]}
export async function deleteChats(ids, registry) {
  const todo = [...new Set(ids)];
  const deleted = [];
  const failed = [];
  const one = async (id) => {
    const a = registry.agents.get(id);
    if (!a) return deleted.push(id); // gone already: deleted in another window
    const fail = (message) => failed.push({ id, name: a.name, message });
    const can = await deletable(a, registry);
    if (!can.canDelete) return fail(can.why || `${COMMANDS[a.agentKind]?.label || 'Its agent'} has no command that deletes one chat.`);
    const file = registry.meta.get(id)?.transcript;
    if (a.agentKind === 'codex') {
      const files = [file, ...codexFamily(id).subs.map((s) => s.file)].filter(Boolean);
      for (const f of files) if (await codexHolder(f, ownsCodexBackend)) return fail('It is open in another terminal.');
    }
    const c = COMMANDS[a.agentKind];
    const r = await run(c.bin(), c.args(id), { cwd: HOME, timeout: 60000, env: a.agentKind === 'codex' ? codexEnv(a.configDir) : undefined });
    const out = (r.stderr || r.stdout).trim().split('\n').pop()?.slice(0, 200);
    if (r.code !== 0) return fail(out || `${c.label} did not delete it.`);
    if (a.agentKind === 'codex' && file && fs.existsSync(file)) return fail('Codex says it is deleted, but its file is still there.');
    registry.dropFlags(id);
    deleted.push(id);
  };
  const next = async () => { for (let id; (id = todo.shift());) await one(id).catch((e) => failed.push({ id, name: registry.agents.get(id)?.name || id, message: e.message })); };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  if (deleted.length) await registry.refresh(true);
  return { deleted, failed };
}
