// A chat after /branch in Claude Code: its background job keeps its id and runs the branch, so the first chat can no
// longer come back as `claude --resume <id> --bg` (Claude starts a copy under another id). Runs against a fake
// `claude` in a scratch HOME and ORBIT_HOME: node test/branch.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-branch-')));
const LOG = path.join(tmp, 'log');
const CWD = path.join(tmp, 'work');
fs.mkdirSync(CWD);
const FIRST = '1111aaaa-0000-4000-8000-000000000001'; // the chat /branch was run in
const BRANCH = '2222bbbb-0000-4000-8000-000000000002'; // the branch; job 1111aaaa runs it now
const GONE = '3333cccc-0000-4000-8000-000000000003'; // a chat Claude cannot resume
const JOB = FIRST.slice(0, 8);

// Transcripts: two prompts each; the branch's lines say where they were copied from.
const projects = path.join(tmp, '.claude', 'projects', CWD.replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(projects, { recursive: true });
const line = (sid, text, extra = {}) => JSON.stringify({ type: 'user', sessionId: sid, cwd: CWD, timestamp: new Date().toISOString(), message: { role: 'user', content: text }, ...extra });
const named = (sid, name) => [JSON.stringify({ type: 'custom-title', customTitle: name, sessionId: sid }), JSON.stringify({ type: 'agent-name', agentName: name, sessionId: sid })];
const transcript = (sid, extra, name) => fs.writeFileSync(path.join(projects, `${sid}.jsonl`), [line(sid, 'plan the work', extra), line(sid, 'go on', extra), ...(name ? named(sid, name) : [])].join('\n') + '\n');
transcript(FIRST, {}, 'first-chat');
transcript(BRANCH, { forkedFrom: { sessionId: FIRST, messageUuid: 'm1' } }, 'branch');
transcript(GONE);

const fake = path.join(tmp, 'claude');
fs.writeFileSync(
  fake,
  `#!/usr/bin/env node
const fs = require('fs');
const argv = process.argv.slice(2);
const log = (s) => fs.appendFileSync(${JSON.stringify(LOG)}, s + '\\n');
log(argv.join(' '));
if (argv[0] === 'agents') {
  console.log(JSON.stringify([{ id: ${JSON.stringify(JOB)}, sessionId: ${JSON.stringify(BRANCH)}, pid: ${process.pid}, kind: 'background', status: 'busy', state: 'working', cwd: ${JSON.stringify(CWD)}, name: 'branch', startedAt: Date.now() }]));
} else if (argv[0] === 'auth') {
  console.log('{"loggedIn":true}');
} else if (argv[0] === '--resume' && argv.includes('--bg')) {
  if (argv[1] === ${JSON.stringify(GONE)}) { console.log('No conversation found with session ID: ' + argv[1]); process.exit(1); }
  console.log('note: session ' + argv[1].slice(0, 8) + ' is already running in the background, so this started a copy as 9999eeee.');
  console.log('backgrounded · 9999eeee (idle — send a prompt to start)');
} else if (argv[0] === '--resume') {
  // interactive: as Claude does, it names the chat after the job with that id (the branch), then shows its prompt
  fs.appendFileSync(${JSON.stringify(projects)} + '/' + argv[1] + '.jsonl', ${JSON.stringify(named('ID', 'branch').join('\n') + '\n')}.replaceAll('ID', argv[1]));
  process.stdin.setRawMode(true);
  process.stdin.on('data', (d) => log('input ' + JSON.stringify(String(d))));
  process.on('SIGHUP', () => { log('exit ' + argv[1]); process.exit(0); });
  process.stdout.write('\\u276f ');
  setInterval(() => {}, 1000);
}
`,
);
fs.chmodSync(fake, 0o755);
process.env.HOME = tmp;
process.env.ORBIT_CLAUDE_BIN = fake;
process.env.ORBIT_HOME = path.join(tmp, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, '{}');

const { Registry } = await import('../lib/registry.js');
const { Agents } = await import('../lib/agents.js');
const { claudeRuntime } = await import('../lib/claude.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n') : []);
let failed = 0;
let total = 0;
const check = (name, ok, info = '') => {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${info}`}`);
};

const config = { claudeArgs: ['--dangerously-skip-permissions'], activeDays: 21 };
const registry = new Registry({ config, state: { agents: {}, links: {} } });
const agents = new Agents({ registry, config });
try {
  await registry.refresh(true);
  const first = registry.agents.get(FIRST);
  const branch = registry.agents.get(BRANCH);
  check('the branch names the chat it was branched from', branch?.parent === FIRST && branch?.branchOf === FIRST, JSON.stringify({ parent: branch?.parent, branchOf: branch?.branchOf }));
  check('the branch attaches by the job that runs it', branch?.job === JOB && branch?.attachable, JSON.stringify({ job: branch?.job }));
  check('the first chat has its own name', first?.name === 'first-chat', first?.name);
  check('the first chat is not running and has no job', first && !first.attachable && first.job === null, JSON.stringify(first));
  check('the registry knows the job runs the branch now', first && registry.jobTakenBy?.(first) === BRANCH, String(first && registry.jobTakenBy?.(first)));

  // Opening the first chat: it comes back in Real's PTY under its own id; the branch is not touched.
  let err = null;
  const before = calls().length;
  const back = await agents.resume(FIRST).catch((e) => { err = e; return null; });
  const made = calls().slice(before);
  check('the first chat opens while the branch runs', back?.attachable && !err, err ? `${err.message} | ${made.join(' | ')}` : JSON.stringify(back));
  check('no --bg copy is started or removed', !made.some((c) => c.includes('--bg') || /^(stop|rm) /.test(c)), made.join(' | '));
  check('it runs as claude --resume <id> in a PTY', made.some((c) => c.startsWith(`--resume ${FIRST} `) && !c.includes('--bg')), made.join(' | '));
  check('it is not given the branch\'s job', back?.job === null, String(back?.job));
  await registry.refresh(true);
  const tail = fs.readFileSync(path.join(projects, `${FIRST}.jsonl`), 'utf8').trim().split('\n').pop();
  check('Claude wrote the branch\'s name into it (the fake does as Claude does)', tail.includes('"branch"'), tail);
  check('it keeps its own name, not the branch\'s', registry.agents.get(FIRST)?.name === 'first-chat', registry.agents.get(FIRST)?.name);
  // A Real that never saw it before the rename (no name kept): the name before the branch's still counts.
  const fresh = new Registry({ config, state: { agents: {}, links: {} } });
  await fresh.refresh(true);
  check('with nothing kept, the name before the branch\'s counts', fresh.agents.get(FIRST)?.name === 'first-chat', fresh.agents.get(FIRST)?.name);

  // A message from the chat view is typed into that PTY.
  if (back) {
    await agents.send(FIRST, 'next step', true);
    await sleep(300);
    check('a message reaches the first chat', calls().some((c) => c.startsWith('input ') && c.includes('next step')), calls().slice(-4).join(' | '));
  } else check('a message reaches the first chat', false, 'not resumed');

  // Stop ends the PTY only; the branch's job gets no stop.
  if (back) {
    await agents.stop(FIRST);
    await sleep(200);
    check('stop ends the first chat only', calls().includes(`exit ${FIRST}`) && !calls().some((c) => /^(stop|rm) /.test(c)), calls().slice(-4).join(' | '));
  } else check('stop ends the first chat only', false, 'not resumed');

  // A resume that fails says what Claude said.
  let gone = null;
  await agents.resume(GONE).catch((e) => { gone = e; });
  check('a failed resume shows Claude\'s words', /No conversation found/.test(gone?.message || ''), gone?.message || 'no error');
} finally {
  claudeRuntime?.stopAll();
  await sleep(100);
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
