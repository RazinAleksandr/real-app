// /branch on the real Claude Code CLI, end to end: what test/branch.mjs fakes, checked against `claude` itself.
// Starts one background session in .sandbox/branch-live (haiku, one tiny prompt), runs /branch in it through
// `claude attach`, then drives Real's registry and resume on it. Every session it made is stopped and removed after,
// and the sandbox's transcripts are deleted. Needs a signed-in Claude: node test/branch-live.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { removeSandboxTranscripts } from './sandbox-cleanup.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SANDBOX = path.join(REPO, '.sandbox', 'branch-live');
const CWD = path.join(SANDBOX, 'w');
fs.rmSync(SANDBOX, { recursive: true, force: true });
fs.mkdirSync(CWD, { recursive: true });
const SB = fs.realpathSync(SANDBOX);
process.env.ORBIT_HOME = path.join(SB, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(SB, 'contexts.json');
fs.mkdirSync(process.env.ORBIT_HOME, { recursive: true });
fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, '{}');

const pty = createRequire(import.meta.url)('node-pty');
const { Registry } = await import('../lib/registry.js');
const { Agents } = await import('../lib/agents.js');
const { stripAnsi } = await import('../lib/util.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Real runs Claude on its default account (~/.claude) unless a Space says otherwise: so does this test, also from a
// shell whose CLAUDE_CONFIG_DIR points to another account.
const ENV = { ...process.env };
delete ENV.CLAUDE_CONFIG_DIR;
const claude = (args) => execFileSync('claude', args, { env: ENV, cwd: CWD, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
// Background sessions of this test only: every one whose folder is in the sandbox.
const ours = () => JSON.parse(execFileSync('claude', ['agents', '--json', '--all'], { env: ENV, cwd: os.homedir(), encoding: 'utf8' }))
  .filter((e) => e.cwd && (e.cwd === SB || e.cwd.startsWith(`${SB}/`)));
let failed = 0;
let total = 0;
const check = (name, ok, info = '') => {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${info}`}`);
};
const until = async (fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(500); }
  return null;
};

// Stops and removes this test's sessions and transcripts: after the run, before it (a run that was killed left them)
// and when it is stopped by a signal.
async function clean() {
  for (const e of ours()) {
    // An interactive one (a Real that ran `claude --resume` in a PTY) ends with its PTY; background ones are stopped.
    if (e.kind === 'interactive') { try { process.kill(e.pid, 'SIGHUP'); } catch {} continue; }
    for (const cmd of ['stop', 'rm']) try { execFileSync('claude', [cmd, e.id || e.sessionId.slice(0, 8)], { env: ENV, cwd: os.homedir(), stdio: 'ignore', timeout: 20000 }); } catch {}
  }
  await sleep(1000);
  removeSandboxTranscripts(SB);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { clean().finally(() => process.exit(1)); });
await clean();

try {
  const out = claude(['--bg', '-n', 'live-first', '--model', 'haiku', '--dangerously-skip-permissions', 'Reply with exactly: ONE']);
  const job = out.match(/backgrounded\s*·\s*([0-9a-f]{8})/)?.[1];
  const started = await until(() => ours().find((e) => e.id === job && e.state === 'done'), 90000);
  if (!started) throw new Error(`the session did not finish its first turn: ${out}`);
  const FIRST = started.sessionId;

  // Branch… from Real (`--fork-session`): a new session with a job of its own. Unlike /branch, the first chat keeps its
  // id and its job, so it still stops and resumes as itself. The branch is removed again before /branch below.
  {
    const config = { claudeArgs: ['--dangerously-skip-permissions', '--model', 'haiku'], activeDays: 21 };
    const registry = new Registry({ config, state: { agents: { [FIRST]: { pinned: Date.now() } }, links: {} } });
    const agents = new Agents({ registry, config });
    await registry.refresh(true);
    const forked = await agents.branch(FIRST);
    await registry.refresh(true);
    let first = registry.agents.get(FIRST);
    let now = ours();
    const fj = now.find((e) => e.sessionId === forked.id);
    check('Branch…: a new session id on a new job, named as Claude names it (the first chat\'s name), branched from it',
      forked.id !== FIRST && forked.attachable && fj?.pid && fj.id !== job && forked.name === 'live-first' && forked.branchOf === FIRST, JSON.stringify({ forked, fj }));
    check('Branch…: the first chat keeps its id and its job, running, held by nothing',
      first?.attachable && first.job === job && !registry.heldBy?.(first) && now.some((e) => e.id === job && e.sessionId === FIRST && e.pid), JSON.stringify(now.map((e) => `${e.id}:${e.sessionId.slice(0, 8)}:${e.name}`)));
    await agents.stop(FIRST);
    const again = await agents.resume(FIRST).then((x) => x, (e) => e);
    now = ours();
    check('Branch…: stopped and resumed, the first chat comes back under its own id and job (no job_taken, no copy)',
      again?.id === FIRST && again.attachable && now.filter((e) => e.pid).length === 2 && now.some((e) => e.id === job && e.sessionId === FIRST && e.pid),
      again instanceof Error ? again.message : JSON.stringify(now.map((e) => `${e.id}:${e.sessionId.slice(0, 8)}:${e.name}:${e.pid ? 'on' : 'off'}`)));
    for (const cmd of ['stop', 'rm']) try { execFileSync('claude', [cmd, fj.id], { env: ENV, cwd: os.homedir(), stdio: 'ignore', timeout: 20000 }); } catch {}
    await until(() => !ours().some((e) => e.id === fj.id), 15000);
  }

  // /branch, typed into the session through `claude attach`.
  const t = pty.spawn('claude', ['attach', job], { cwd: CWD, cols: 120, rows: 40, name: 'xterm-256color', env: { ...ENV, TERM: 'xterm-256color' } });
  let screen = '';
  t.onData((d) => { screen += d; });
  await until(() => stripAnsi(screen).includes('❯'), 30000);
  await sleep(2500);
  for (const ch of '/branch live-copy') { t.write(ch); await sleep(15); }
  await sleep(800);
  t.write('\r');
  const branched = await until(() => ours().find((e) => e.id === job && e.sessionId !== FIRST), 30000);
  t.kill();
  check('/branch: the job keeps its id and runs the branch under the branch\'s name', branched?.name === 'live-copy', JSON.stringify(branched));
  if (!branched) throw new Error('no branch');
  const BRANCH = branched.sessionId;

  const config = { claudeArgs: ['--dangerously-skip-permissions', '--model', 'haiku'], activeDays: 21 };
  // Real lists a chat from history once it has two prompts or a flag: one prompt keeps the test cheap, a pin lists it.
  const registry = new Registry({ config, state: { agents: { [FIRST]: { pinned: Date.now() } }, links: {} } });
  const agents = new Agents({ registry, config });
  await registry.refresh(true);
  let first = registry.agents.get(FIRST);
  let branch = registry.agents.get(BRANCH);
  check('Real: the branch is a running chat on that job, named as itself, branched from the first', branch?.attachable && branch.job === job && branch.name === 'live-copy' && branch.branchOf === FIRST, JSON.stringify(branch));
  check('Real: the first chat keeps its name, is not running and is held by the branch', first?.name === 'live-first' && !first.attachable && registry.heldBy?.(first)?.agent?.id === BRANCH, JSON.stringify(first));

  const n = ours().length;
  const err = await agents.resume(FIRST).then(() => null, (e) => e);
  check('resume without confirmation: 409 job_taken, and no copy appears', err?.body?.error === 'job_taken' && ours().length === n, `${err?.message} | sessions ${n} → ${ours().length}`);

  await agents.resume(FIRST, { free: true });
  await registry.refresh(true);
  first = registry.agents.get(FIRST);
  branch = registry.agents.get(BRANCH);
  const live = ours();
  check('confirmed: the first chat runs under its own id and name', first?.attachable && first.job === job && live.some((e) => e.sessionId === FIRST && e.name === 'live-first' && e.pid), JSON.stringify(live));
  check('confirmed: the branch runs under its own id and name', branch?.attachable && branch.job === BRANCH.slice(0, 8) && live.some((e) => e.sessionId === BRANCH && e.name === 'live-copy' && e.pid), JSON.stringify(live));
  check('confirmed: exactly these two sessions, no copies', live.length === 2, JSON.stringify(live.map((e) => `${e.id}:${e.name}`)));

} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
} finally {
  await clean();
  fs.rmSync(SANDBOX, { recursive: true, force: true });
  console.log(`cleanup: sessions left ${ours().length}`);
}
console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
