// Unit test for which entry the registry keeps when two accounts' services list one session: node test/registry.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-registry-'));
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // os.homedir() on Windows
const testHomes = path.join(tmp, '.config', 'orbit', 'smoke-tests');
process.env.ORBIT_HOME = path.join(testHomes, 'own');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, '{}');
// A stand-in `claude` that counts its `agents` runs and prints the list in FAKE_LIST (the idle polling check below).
const fakeClaude = path.join(tmp, 'claude');
fs.writeFileSync(fakeClaude, `#!/usr/bin/env node
const fs = require('fs');
if (process.argv[2] === 'agents') fs.appendFileSync(process.env.FAKE_CALLS, 'run\\n');
process.stdout.write(fs.readFileSync(process.env.FAKE_LIST, 'utf8'));
`, { mode: 0o755 });
process.env.ORBIT_CLAUDE_BIN = fakeClaude;
process.env.FAKE_CALLS = path.join(tmp, 'calls');
process.env.FAKE_LIST = path.join(tmp, 'list.json');
const { Registry } = await import('../lib/registry.js');
const { Agents } = await import('../lib/agents.js');

const SID = '1111aaaa-0000-4000-8000-000000000001';
const A = '/Users/dev/.claude-accounts/a';
const B = '/Users/dev/.claude-accounts/b';
const LIVE1 = process.pid;
const LIVE2 = process.ppid;
const DEAD = spawnSync('true').pid; // has exited
const entry = (o) => ({ kind: 'background', cwd: '/Users/dev/acme', sessionId: SID, name: 'feature', startedAt: 1000, ...o });
const sessionFile = (o) => ({ kind: 'bg', cwd: '/Users/dev/acme', sessionId: SID, name: 'feature', startedAt: 1000, ...o });
const build = (live, sessions = [], flags = {}) => {
  const r = new Registry({ config: {}, state: { agents: flags } });
  r.build(live, sessions, new Map());
  return r.agents.get(SID);
};

// The chat still working in account A and an idle copy resumed later in account B (e.g. after A hit its limit).
const working = entry({ pid: LIVE1, id: '2222bbbb', status: 'busy', state: 'working', configDir: A });
const staleCopy = entry({ pid: LIVE2, id: '3333cccc', status: 'idle', state: 'blocked', configDir: B, startedAt: 2000 });

const cases = [
  ['working in A, idle copy in B: shows working, attaches to A', build([working, staleCopy]),
    { status: 'working', configDir: A, job: '2222bbbb', pid: LIVE1 }],
  ['the same, accounts listed the other way round', build([staleCopy, working]),
    { status: 'working', configDir: A, job: '2222bbbb', pid: LIVE1 }],
  ['waiting for input beats idle', build([entry({ pid: LIVE1, id: '2222bbbb', status: 'waiting', configDir: A }), staleCopy]),
    { status: 'needs_input', configDir: A }],
  ['both idle: the newest start', build([staleCopy, entry({ pid: LIVE1, id: '2222bbbb', status: 'idle', configDir: A })]),
    { status: 'idle', configDir: B, job: '3333cccc' }],
  ['moved between accounts: the live one', build([staleCopy, entry({ pid: DEAD, id: '2222bbbb', status: 'busy', configDir: A, startedAt: 3000 })]),
    { status: 'idle', configDir: B, attachable: true }],
  ['turn over, only a shell it left still runs (session file "shell"): not working',
    build([entry({ pid: LIVE1, id: '2222bbbb', status: 'busy', state: 'done', configDir: A })], [sessionFile({ pid: LIVE1, jobId: '2222bbbb', status: 'shell', configDir: A })]),
    { status: 'idle' }],
  ['a new turn while state still says done from the last one: working',
    build([entry({ pid: LIVE1, id: '2222bbbb', status: 'busy', state: 'done', configDir: A })], [sessionFile({ pid: LIVE1, jobId: '2222bbbb', status: 'busy', configDir: A })]),
    { status: 'working' }],
  ['/clear or compaction gave the job a new session id: attach by the job id', build([entry({ pid: LIVE1, id: '4444dddd', status: 'idle', configDir: A })]),
    { short: '1111aaaa', job: '4444dddd' }],
  ['session files only (no `claude agents`): the busy one, with its job id',
    build([], [sessionFile({ pid: LIVE1, jobId: '5555eeee', status: 'busy', configDir: A }), sessionFile({ pid: LIVE2, jobId: '6666ffff', status: 'idle', configDir: B, startedAt: 2000 })]),
    { status: 'working', configDir: A, job: '5555eeee' }],
];

// Give this registry synthetic sessions in its own test workspace, its router, a different test run,
// the former smoke cache and an ordinary user project. Only visible sessions can produce a notification.
{
  const reg = new Registry({ config: {}, state: { agents: {} } });
  const folders = {
    own: path.join(process.env.ORBIT_HOME, 'workspaces', 'demo', 'alpha'),
    router: path.join(process.env.ORBIT_HOME, 'router'),
    peer: path.join(testHomes, 'peer', 'workspaces', 'demo'),
    former: path.join(tmp, '.cache', 'real', 'smoke', 'another-checkout', 'demo'),
    user: path.join(tmp, 'projects', 'demo'),
  };
  const records = Object.entries(folders).map(([sessionId, cwd]) => ({ ...working, cwd, sessionId, name: 'smoke-example' }));
  const notifications = [];
  reg.on('notify', (msg) => notifications.push(msg.agentId));
  reg.build(records, [], new Map());
  reg.build(records.map((a) => ({ ...a, status: 'idle', state: 'done' })), [], new Map());
  cases.push(['only personal chats and this test server’s own test chats are listed and can notify',
    { listed: reg.list({ all: true }).map((a) => a.id).sort().join(), notified: notifications.sort().join() },
    { listed: 'own,user', notified: 'own,user' }]);
}

// Order in a project: the last message, not when the process started. Opening (resuming) a chat starts its process
// now; it must keep its place.
const opened = entry({ pid: LIVE1, id: '2222bbbb', status: 'idle', configDir: A, startedAt: 9000 });
cases.push(
  ['opened (process started now), last message earlier: keeps the message time',
    (() => { const r = new Registry({ config: {}, state: { agents: {} } }); r.build([opened], [sessionFile({ pid: LIVE1, jobId: '2222bbbb', status: 'idle', configDir: A, startedAt: 9000, statusUpdatedAt: 9500 })], new Map([[SID, { sessionId: SID, cwd: '/Users/dev/acme', file: '/x.jsonl', lastActive: 500, userCount: 3 }]])); return r.agents.get(SID); })(),
    { lastActive: 500 }],
  ['a new chat with no messages yet: from its start', build([opened]), { lastActive: 9000 }],
);

{
  // What Claude writes when it only starts (resume: title, hook context, system line) is not activity.
  const { readTranscript } = await import('../lib/transcripts.js');
  const f = path.join(tmp, 'resumed.jsonl');
  const at = (s) => `2026-12-10T10:00:${s}.000Z`;
  fs.writeFileSync(f, [
    { type: 'user', sessionId: SID, cwd: '/Users/dev/acme', timestamp: at('01'), message: { role: 'user', content: 'hi' } },
    { type: 'assistant', sessionId: SID, timestamp: at('02'), message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }] } },
    { type: 'custom-title', customTitle: 'feature', sessionId: SID },
    { type: 'user', isMeta: true, sessionId: SID, timestamp: at('30'), message: { role: 'user', content: 'SessionStart hook' } },
    { type: 'system', sessionId: SID, timestamp: at('31'), content: 'resumed' },
  ].map((o) => JSON.stringify(o)).join('\n') + '\n');
  const t = await readTranscript(f);
  cases.push(['a resumed transcript: activity is the last message, not the lines resume wrote', t, { lastActive: Date.parse(at('02')) }]);
}

// Pin order: the saved flag keeps the time of pinning; pinning again keeps it, unpinning clears it.
const idle = entry({ pid: LIVE1, id: '2222bbbb', status: 'idle', configDir: A });
cases.push(
  ['an old pin (saved as true): pinned, no time', build([idle], [], { [SID]: { pinned: true } }), { pinned: true, pinnedAt: null }],
  ['a pin saved with its time', build([idle], [], { [SID]: { pinned: 1234 } }), { pinned: true, pinnedAt: 1234 }],
);
{
  const reg = new Registry({ config: {}, state: { agents: {}, links: {} } });
  reg.build([idle], [], new Map());
  const agents = new Agents({ registry: reg, config: {} });
  const t0 = Date.now();
  const p1 = { ...(await agents.patch(SID, { pinned: true })) }; // a copy: the registry's object changes below
  cases.push(['PATCH pinned:true records when', p1, { pinned: true, pinnedAt: p1.pinnedAt >= t0 ? p1.pinnedAt : -1 }]);
  const at = p1.pinnedAt;
  await new Promise((r) => setTimeout(r, 5));
  cases.push(['PATCH pinned:true again keeps the time', { ...(await agents.patch(SID, { pinned: true })) }, { pinnedAt: at }]);
  cases.push(['PATCH pinned:false clears it', await agents.patch(SID, { pinned: false }), { pinned: false, pinnedAt: null }]);
}

// Proactive's mark: set when its Yes sent a message; a look before the turn started keeps it, so does one while it
// works; a look after the turn clears it; a chat that never started clears after 2 minutes.
{
  const reg = new Registry({ config: {}, state: { agents: {}, links: {} } });
  const busy = entry({ pid: LIVE1, id: '2222bbbb', status: 'busy', configDir: A });
  reg.build([idle], [], new Map());
  const t0 = Date.now();
  reg.markProactive(SID, t0);
  const marked = { proactiveAt: reg.get(SID).proactiveAt, listed: reg.list()[0]?.proactiveAt };
  const early = reg.seenProactive(SID)?.proactiveAt;
  reg.build([busy], [], new Map());
  const working = reg.seenProactive(SID)?.proactiveAt;
  reg.build([idle], [], new Map());
  const after = { ...reg.seenProactive(SID) };
  reg.markProactive(SID, t0);
  const never = { early: reg.seenProactive(SID, t0 + 60e3)?.proactiveAt, late: reg.seenProactive(SID, t0 + 121e3)?.proactiveAt };
  cases.push(['Proactive mark: set by its send, kept while the turn has not started or still works, cleared by a look after it',
    { marked: marked.proactiveAt === t0 && marked.listed === t0, early, working, after: after.proactiveAt, never: `${never.early}/${never.late}` },
    { marked: true, early: t0, working: t0, after: null, never: `${t0}/null` }]);
}

// Messages between chats, for the Map's teams: when, never what; a chat that gets its real id keeps them.
{
  const B = '4444dddd-0000-4000-8000-000000000004';
  const two = [idle, { ...idle, pid: LIVE1, id: '4444dddd', sessionId: B }];
  const reg = new Registry({ config: {}, state: { agents: { [B]: { parent: SID } }, links: { [`${B}>${SID}`]: 500 } } });
  reg.build(two, [], new Map());
  const talks = [];
  reg.on('talk', (t) => talks.push(t));
  cases.push(['links: a file from an older Real has the last time only', reg.links()[0], { from: B, to: SID, first: null, last: 500 }]);
  reg.addLink(SID, B, 1000);
  reg.addLink(SID, B, 2000);
  reg.addLink(B, SID, 3000);
  reg.addLink(SID, 'nobody', 4000);
  reg.addLink(SID, SID, 4000);
  const of = (from, to) => reg.links().find((l) => l.from === from && l.to === to);
  cases.push(
    ['links: the first and the last message', of(SID, B), { first: 1000, last: 2000 }],
    ['links: an old one stays without a first time', of(B, SID), { first: null, last: 3000 }],
    ['links: one event per message, none for an unknown chat or itself', { n: talks.length, last: JSON.stringify(talks.at(-1)) }, { n: 3, last: JSON.stringify({ source: B, target: SID, at: 3000 }) }],
  );
  reg.moveFlags(SID, 'real-id');
  cases.push(['a chat with a new id keeps its messages and the chats it made', { links: reg.links().map((l) => `${l.from}>${l.to}`).sort().join(), last: of('real-id', B)?.last, parent: reg.state.agents[B].parent },
    { links: [`${B}>real-id`, `real-id>${B}`].sort().join(), last: 2000, parent: 'real-id' }]);
}

let failed = 0;
for (const [name, got, want] of cases) {
  const bad = Object.entries(want).filter(([k, v]) => got?.[k] !== v);
  if (bad.length) failed++;
  console.log(`${bad.length ? 'FAIL' : 'PASS'} ${name}${bad.length ? ` (${bad.map(([k, v]) => `${k}: ${JSON.stringify(got?.[k])}, want ${JSON.stringify(v)}`).join('; ')})` : ''}`);
}
// Exercise the PATCH service and reload state from disk, with a live Claude session and an older Codex chat.
const { loadState } = await import('../lib/util.js');
const codexId = '3333bbbb-0000-4000-8000-000000000003';
const rollout = { sessionId: codexId, name: 'Previous title', cwd: '/Users/dev/acme', userCount: 2, lastPrompt: 'Review the tests' };
const rebuild = () => {
  const reg = new Registry({ config: {}, state: loadState() });
  reg.build([working], [], new Map(), new Map([[codexId, rollout]]));
  return reg;
};
const registry = rebuild();
const actions = new Agents({ config: {}, registry });
const events = [];
registry.on('agents', agents => events.push(agents.find(a => a.id === SID)?.name));
const renamed = await actions.patch(SID, { name: '  Evaluation notes  ' });
assert.equal(renamed.name, 'Evaluation notes');
assert.equal(events.at(-1), renamed.name);
assert.equal(renamed.pid, LIVE1);
await assert.rejects(actions.patch(codexId, { name: 'Evaluation notes' }), e => e.status === 409 && e.body.error === 'name_taken');
await assert.rejects(actions.patch(codexId, { name: '   ' }), e => e.status === 400 && e.body.error === 'bad_name');
await actions.patch(codexId, { name: 'Rollout notes' });
const restored = rebuild();
assert.equal(restored.get(SID).name, 'Evaluation notes');
assert.equal(restored.get(codexId).name, 'Rollout notes');
assert.equal(restored.get(codexId).lastPrompt, rollout.lastPrompt);
console.log('PASS rename updates open clients, preserves session identity and history, rejects collisions and persists for Claude and Codex');
// The copies of one repository are one project: a chat in a worktree belongs to it, and a chat the user moved to a
// copy's folder name before (projectSet) stays in the project that copy is part of now. Nothing is lost.
{
  const work = path.join(tmp, 'work');
  const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.example', '-c', 'init.defaultBranch=main', ...args], { cwd });
  fs.mkdirSync(path.join(work, 'web'), { recursive: true });
  git(path.join(work, 'web'), 'init', '-q');
  git(path.join(work, 'web'), 'commit', '-q', '--allow-empty', '-m', 'init');
  git(path.join(work, 'web'), 'worktree', 'add', '-q', '-b', 'feat', '../web-feat');
  fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: { co: { title: 'Copies', folders: [work] } } }));
  fs.utimesSync(process.env.ORBIT_CONTEXTS_FILE, new Date(), new Date(Date.now() + 5000));
  const inCopy = build([entry({ pid: LIVE1, id: '2222bbbb', status: 'idle', cwd: path.join(work, 'web-feat') })]);
  const moved = build([entry({ pid: LIVE1, id: '2222bbbb', status: 'idle', cwd: work })], [], { [SID]: { projectSet: 'web-feat' } });
  const state = { agents: { [codexId]: { projectSet: 'missing' } } };
  const reg = new Registry({ config: {}, state });
  reg.build([], [], new Map(), new Map([[codexId, { ...rollout, cwd: path.join(work, 'web') }]]));
  assert.equal(reg.get(codexId).projectId, 'web');
  assert.equal(reg.get(codexId).projectSource, 'folder');
  assert.equal(state.agents[codexId].projectSet, 'missing'); // the folder may come back
  assert.equal(build([entry({ pid: LIVE1, cwd: work })], [], { [SID]: { projectSet: 'missing' } }).projectId, null);
  assert.equal(build([entry({ pid: LIVE1, cwd: work })], [], { [SID]: { projectSet: '__general__' } }).projectSource, 'manual');
  console.log('PASS missing manual projects fall back to the folder or General without erasing the choice');
  const ok = inCopy?.projectId === 'web' && inCopy.spaceId === 'co' && moved?.projectId === 'web' && moved.projectSource === 'manual';
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} a chat in a worktree belongs to the grouped project; one moved to a copy's old id stays with it: ${inCopy?.projectId} ${moved?.projectId}`);
}
{
  // A chat started with one prompt that worked on its own (in tmux, say): listed if it has a name or Move here took it.
  const one = (t, flags = {}) => { const r = new Registry({ config: {}, state: { agents: flags } }); r.build([], [], new Map([[SID, { sessionId: SID, cwd: '/Users/dev/acme', file: '/x.jsonl', lastActive: Date.now(), userCount: 1, ...t }]])); return r.agents.get(SID); };
  const ok = !one({}) && !!one({ name: 'AIML-2975' }) && !!one({}, { [SID]: { movedHere: true } });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} a one-prompt chat: hidden, listed when named or moved here`);
}
{
  // Idle polling: `claude agents` runs again only when the files it reads change, a listed process ends, the list is
  // 30 s old, or the caller wants it fresh. Before, every 2 s poll ran it for every account.
  const { listAgents } = await import('../lib/claude.js');
  const base = path.join(tmp, '.claude');
  fs.mkdirSync(path.join(base, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(base, 'jobs', 'aaaabbbb'), { recursive: true });
  fs.writeFileSync(path.join(base, 'jobs', 'aaaabbbb', 'state.json'), '{}');
  const child = (await import('node:child_process')).spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
  fs.writeFileSync(process.env.FAKE_LIST, JSON.stringify([
    { id: 'aaaabbbb', kind: 'background', pid: LIVE1, sessionId: SID, cwd: '/Users/dev/acme' },
    { id: 'ccccdddd', kind: 'background', pid: child.pid, sessionId: '4444dddd-0000-4000-8000-000000000004', cwd: '/Users/dev/acme' },
  ]));
  fs.rmSync(process.env.FAKE_CALLS, { force: true }); // runs by the checks above do not count
  const calls = () => (fs.existsSync(process.env.FAKE_CALLS) ? fs.readFileSync(process.env.FAKE_CALLS, 'utf8').split('\n').filter(Boolean).length : 0);
  const steps = [];
  const step = async (what, act, want) => { await act(); steps.push([what, calls(), want]); };
  const realNow = Date.now;
  await step('first list', () => listAgents(null), 1);
  await step('nothing changed', () => listAgents(null), 1);
  await step('again, still nothing', () => listAgents(null), 1);
  await step('a session file changed', () => { fs.writeFileSync(path.join(base, 'sessions', '123.json'), '{"status":"busy"}'); return listAgents(null); }, 2);
  await step('a job state changed', () => { fs.utimesSync(path.join(base, 'jobs', 'aaaabbbb', 'state.json'), new Date(), new Date(realNow() + 5000)); return listAgents(null); }, 3);
  await step('asked fresh', () => listAgents(null, { fresh: true }), 4);
  await step('a listed process ended', async () => { child.kill('SIGKILL'); await new Promise((r) => child.once('exit', r)); return listAgents(null); }, 5);
  await step('30 s later', () => { Date.now = () => realNow() + 31_000; return listAgents(null); }, 6);
  Date.now = realNow;
  const reg = new Registry({ config: {}, state: { agents: {} } });
  await step('registry poll', () => reg.refresh(), 6);
  await step('registry refresh after an action', () => reg.refresh(true), 7);
  const bad = steps.filter(([, got, want]) => got !== want);
  if (bad.length) failed++;
  console.log(`${bad.length ? 'FAIL' : 'PASS'} claude agents runs only when its files or processes change${bad.map(([w, g, x]) => `; ${w}: ${g} runs, want ${x}`).join('')}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${cases.length + 5 - failed}/${cases.length + 5}`);
process.exit(failed ? 1 : 0);
