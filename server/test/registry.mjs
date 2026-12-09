// Unit test for which entry the registry keeps when two accounts' services list one session: node test/registry.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-registry-'));
process.env.HOME = tmp;
const testHomes = path.join(tmp, '.config', 'orbit', 'smoke-tests');
process.env.ORBIT_HOME = path.join(testHomes, 'own');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, '{}');
const { Registry } = await import('../lib/registry.js');

const SID = '1111aaaa-0000-4000-8000-000000000001';
const A = '/Users/dev/.claude-accounts/a';
const B = '/Users/dev/.claude-accounts/b';
const LIVE1 = process.pid;
const LIVE2 = process.ppid;
const DEAD = spawnSync('true').pid; // has exited
const entry = (o) => ({ kind: 'background', cwd: '/Users/dev/acme', sessionId: SID, name: 'feature', startedAt: 1000, ...o });
const sessionFile = (o) => ({ kind: 'bg', cwd: '/Users/dev/acme', sessionId: SID, name: 'feature', startedAt: 1000, ...o });
const build = (live, sessions = []) => {
  const r = new Registry({ config: {}, state: { agents: {} } });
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

let failed = 0;
for (const [name, got, want] of cases) {
  const bad = Object.entries(want).filter(([k, v]) => got?.[k] !== v);
  if (bad.length) failed++;
  console.log(`${bad.length ? 'FAIL' : 'PASS'} ${name}${bad.length ? ` (${bad.map(([k, v]) => `${k}: ${JSON.stringify(got?.[k])}, want ${JSON.stringify(v)}`).join('; ')})` : ''}`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${cases.length - failed}/${cases.length}`);
process.exit(failed ? 1 : 0);
