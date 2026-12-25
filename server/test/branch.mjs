// A chat after /branch in Claude Code, against a fake `claude` that does what Claude Code 2.1.341 was seen doing
// (test/branch-live.mjs checks the same on the real CLI):
// - /branch in a background job: the job keeps its id (the first chat's id8) and runs the branch; `claude agents`
//   lists the job with the branch's session id and name. Every line copied into the branch carries `forkedFrom`.
// - stopped, the job is listed with the first chat's session id again, yet waking it (attach, `--resume <first> --bg`)
//   continues `resumeSessionId` from its state file: the branch.
// - `--resume <first> --bg` while the job runs the branch: a copy under a new id. With flags while the job is stopped:
//   a copy too ("keeps its own saved options").
// - `claude rm <job>` frees the id: `--resume <first> --bg -n <name> …` then continues the first chat under its own id,
//   and `--resume <branch> --bg -n <name> …` the branch under its own.
// - interactive `--resume <first>` (never used by Real): runs it but names it after the job, writing the branch's name
//   into its transcript.
// Scratch HOME and ORBIT_HOME: node test/branch.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Resolved, so it is the path Git records (on Windows also without 8.3 names such as RUNNER~1).
const tmp = (process.platform === 'win32' ? fs.realpathSync.native : fs.realpathSync)(fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-branch-')));
const LOG = path.join(tmp, 'log');
const STATE = path.join(tmp, 'jobs.json'); // the fake service's jobs
const CWD = path.join(tmp, 'work');
fs.mkdirSync(CWD);
const FIRST = '1111aaaa-0000-4000-8000-000000000001'; // the chat /branch was run in
const BRANCH = '2222bbbb-0000-4000-8000-000000000002'; // the branch; job 1111aaaa runs it
const GONE = '3333cccc-0000-4000-8000-000000000003'; // a chat Claude cannot resume
const JOB = FIRST.slice(0, 8);
const FLAGS = ['--dangerously-skip-permissions', '--model', 'opus-test']; // the job's saved options

const projects = path.join(tmp, '.claude', 'projects', CWD.replace(/[^a-zA-Z0-9]/g, '-'));
fs.mkdirSync(projects, { recursive: true });
const line = (sid, text, extra = {}) => JSON.stringify({ type: 'user', sessionId: sid, cwd: CWD, timestamp: new Date().toISOString(), message: { role: 'user', content: text }, ...extra });
const named = (sid, name) => [JSON.stringify({ type: 'custom-title', customTitle: name, sessionId: sid }), JSON.stringify({ type: 'agent-name', agentName: name, sessionId: sid })];

let COPIED_UNTIL = 0;
// world: 'running' (the job runs the branch) or 'stopped' (the job is stopped; waking it continues the branch).
function setup(world) {
  fs.rmSync(path.join(tmp, '.claude', 'jobs'), { recursive: true, force: true });
  fs.rmSync(LOG, { force: true });
  // The first chat's transcript ends with the branch's name: an interactive `claude --resume` (Fix 1) put it there.
  fs.writeFileSync(path.join(projects, `${FIRST}.jsonl`), [...named(FIRST, 'first-chat'), line(FIRST, 'plan the work'), line(FIRST, 'go on'), ...named(FIRST, 'branch')].join('\n') + '\n');
  const fork = { forkedFrom: { sessionId: FIRST, messageUuid: 'm1' } };
  // the copies keep the first chat's times; the branch's own line is newer
  const at = (h) => ({ timestamp: new Date(Date.now() - h * 3600e3).toISOString() });
  fs.writeFileSync(path.join(projects, `${BRANCH}.jsonl`), [line(BRANCH, 'plan the work', { ...fork, ...at(3) }), line(BRANCH, 'go on', { ...fork, ...at(2) }), ...named(BRANCH, 'branch'), line(BRANCH, 'try the other way', at(1))].join('\n') + '\n');
  COPIED_UNTIL = Date.parse(at(2).timestamp);
  fs.writeFileSync(path.join(projects, `${GONE}.jsonl`), [line(GONE, 'a'), line(GONE, 'b')].join('\n') + '\n');
  writeJobs({ [JOB]: { sessionId: FIRST, resume: BRANCH, name: 'branch', flags: ['-n', 'first-chat', ...FLAGS], running: world === 'running' } });
}
function writeJobs(jobs) {
  fs.writeFileSync(STATE, JSON.stringify(jobs));
  for (const [id, j] of Object.entries(jobs)) {
    fs.mkdirSync(path.join(tmp, '.claude', 'jobs', id), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.claude', 'jobs', id, 'state.json'), JSON.stringify({ sessionId: j.sessionId, resumeSessionId: j.resume, name: j.name, respawnFlags: j.flags }));
  }
}

const fake = path.join(tmp, 'claude');
fs.writeFileSync(
  fake,
  `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const argv = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(LOG)}, argv.join(' ') + '\\n');
fs.appendFileSync(${JSON.stringify(LOG + '.cwd')}, process.cwd() + '\\n');
// A copy Claude does not trust yet stops a start that adds it (Claude Code 2.1.346).
const added = argv.indexOf('--add-dir');
if (added >= 0 && fs.existsSync(${JSON.stringify(path.join(tmp, 'distrust'))})) {
  console.error('Added folder not trusted: ' + argv[added + 1] + ' (part of the repository at …). Leave out its --add-dir or, if you trust it, start \`claude\` there once.');
  process.exit(1);
}
const STATE = ${JSON.stringify(STATE)};
const JOBS = ${JSON.stringify(path.join(tmp, '.claude', 'jobs'))};
const jobs = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const save = () => {
  fs.writeFileSync(STATE, JSON.stringify(jobs));
  for (const [id, j] of Object.entries(jobs)) {
    fs.mkdirSync(path.join(JOBS, id), { recursive: true });
    fs.writeFileSync(path.join(JOBS, id, 'state.json'), JSON.stringify({ sessionId: j.sessionId, resumeSessionId: j.resume, name: j.name, respawnFlags: j.flags }));
  }
};
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const nameOf = (flags) => { const i = flags.indexOf('-n'); return i >= 0 ? flags[i + 1] : null; };
if (argv[0] === 'agents') {
  console.log(JSON.stringify(Object.entries(jobs).map(([id, j]) => ({
    id, kind: 'background', cwd: ${JSON.stringify(CWD)}, name: j.name, startedAt: 1,
    sessionId: j.running ? j.resume : j.sessionId, // a stopped job is listed under the session it started with
    ...(j.running ? { pid: ${process.pid}, status: 'idle', state: 'done' } : { state: 'done' }),
  }))));
} else if (argv[0] === 'auth') {
  console.log('{"loggedIn":true}');
} else if (argv[0] === 'stop') {
  if (jobs[argv[1]]) jobs[argv[1]].running = false;
  save();
  console.log('stopped ' + argv[1]);
} else if (argv[0] === 'rm') {
  delete jobs[argv[1]];
  fs.rmSync(path.join(JOBS, argv[1]), { recursive: true, force: true });
  save();
  console.log('removed ' + argv[1]);
} else if (argv.includes('--fork-session')) {
  // Branch…: a new session with a copy of the conversation and a job of its own; the source's job is untouched.
  const src = argv[1];
  const flags = argv.slice(argv.indexOf('--bg') + 1);
  const id = 'dddddddd-0000-4000-8000-00000000000d';
  const lines = fs.readFileSync(${JSON.stringify(projects)} + '/' + src + '.jsonl', 'utf8').trim().split('\\n').map((l) => JSON.stringify({ ...JSON.parse(l), sessionId: id }));
  if (nameOf(flags)) lines.push(JSON.stringify({ type: 'custom-title', customTitle: nameOf(flags), sessionId: id }));
  fs.writeFileSync(${JSON.stringify(projects)} + '/' + id + '.jsonl', lines.join('\\n') + '\\n');
  jobs.dddddddd = { sessionId: id, resume: id, name: nameOf(flags) || (jobs[src.slice(0, 8)] || {}).name || 'fork', flags, running: true };
  save();
  console.log('backgrounded · dddddddd');
} else if (argv[0] === '--bg') {
  // A new chat: no -n, no prompt → Claude lists it under its id8 until its first message names it.
  const id = 'eeeeeeee-0000-4000-8000-00000000000e';
  jobs.eeeeeeee = { sessionId: id, resume: id, name: nameOf(argv) || 'eeeeeeee', flags: argv.slice(1), running: true };
  save();
  console.log('backgrounded · eeeeeeee' + (nameOf(argv) ? ' · ' + nameOf(argv) : '') + ' (idle — send a prompt to start)');
} else if (argv[0] === '--resume' && argv.includes('--bg')) {
  const id = argv[1];
  const id8 = id.slice(0, 8);
  if (id === ${JSON.stringify(GONE)}) { console.log('No conversation found with session ID: ' + id); process.exit(1); }
  const extra = argv.length > 3;
  const copy = (why) => {
    jobs.cccccccc = { sessionId: 'cccccccc-0000-4000-8000-00000000000c', resume: 'cccccccc-0000-4000-8000-00000000000c', name: nameOf(argv) || 'copy', flags: [], running: true };
    save();
    console.error('note: ' + why + ', so this started a copy as cccccccc.');
    console.log('backgrounded · cccccccc (idle — send a prompt to start)');
  };
  const j = jobs[id8];
  if (j && j.running) copy('session ' + id8 + ' is already running in the background');
  else if (j && extra) copy('background session ' + id8 + ' keeps its own saved options');
  else if (j) {
    j.running = true; // waking continues resumeSessionId, whatever was asked
    save();
    console.error('note: woke session ' + id8 + ' with its saved options.');
    console.log('backgrounded · ' + id8 + ' · ' + j.name + ' (idle — send a prompt to start)');
  } else {
    const flags = argv.slice(3);
    jobs[id8] = { sessionId: id, resume: id, name: nameOf(flags) || id8, flags, running: true };
    save();
    if (nameOf(flags)) fs.appendFileSync(${JSON.stringify(projects)} + '/' + id + '.jsonl', JSON.stringify({ type: 'custom-title', customTitle: nameOf(flags), sessionId: id }) + '\\n');
    console.log('backgrounded · ' + id8 + (nameOf(flags) ? ' · ' + nameOf(flags) : '') + ' (idle — send a prompt to start)');
  }
} else if (argv[0] === '--resume') {
  // interactive: named after the job that has its id (the branch)
  const j = jobs[argv[1].slice(0, 8)];
  if (j) fs.appendFileSync(${JSON.stringify(projects)} + '/' + argv[1] + '.jsonl', JSON.stringify({ type: 'custom-title', customTitle: j.name, sessionId: argv[1] }) + '\\n');
  process.stdout.write('\\u276f ');
  setInterval(() => {}, 1000);
}
`,
);
fs.chmodSync(fake, 0o755);
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // os.homedir() on Windows
process.env.ORBIT_CLAUDE_BIN = fake;
process.env.ORBIT_HOME = path.join(tmp, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, '{}');

const { Registry } = await import('../lib/registry.js');
const { Agents, withClaudeBrief } = await import('../lib/agents.js');

const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean) : []);
// What Real asked Claude to do (listing and auth checks aside).
const actions = (from = 0) => calls().slice(from).filter((c) => !/^(agents|auth)\b/.test(c));
let failed = 0;
let total = 0;
const check = (name, ok, info = '') => {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${info}`}`);
};
const config = { claudeArgs: ['--dangerously-skip-permissions'], activeDays: 21 };
const fresh = async () => {
  const registry = new Registry({ config, state: { agents: {}, links: {} } });
  await registry.refresh(true);
  return { registry, agents: new Agents({ registry, config }) };
};
const errOf = (p) => p.then(() => null, (e) => e);

try {
  // ---- the job runs the branch ----
  setup('running');
  let { registry, agents } = await fresh();
  let first = registry.agents.get(FIRST);
  let branch = registry.agents.get(BRANCH);
  check('the branch is a running chat on the job', branch?.attachable && branch.job === JOB && branch.name === 'branch', JSON.stringify(branch));
  check('the branch names its source; parent stays the chat that started it', branch?.branchOf === FIRST && branch.parent === null, JSON.stringify({ branchOf: branch?.branchOf, parent: branch?.parent }));
  check('...and where it branched: the newest copied line (branchedAt), so the chat view marks that spot', Math.abs((branch?.branchedAt || 0) - COPIED_UNTIL) < 1000, `${branch?.branchedAt} vs ${COPIED_UNTIL}`);
  check('the first chat keeps its own name (not the branch\'s Claude wrote into it)', first?.name === 'first-chat', first?.name);
  check('the first chat is not running and is held by the branch', first && !first.attachable && registry.heldBy?.(first)?.agent?.id === BRANCH, JSON.stringify(first && registry.heldBy?.(first)));

  // Opening it does nothing on its own: no copy, no PTY, nothing stopped. It says why and what Resume will do.
  let e = await errOf(agents.resume(FIRST));
  check('resume says the job runs the branch (409 job_taken), naming it', e?.status === 409 && e.body?.error === 'job_taken' && e.message.includes('branch'), e ? `${e.status} ${e.message}` : 'resumed');
  check('...and asks Claude for nothing', actions().length === 0, actions().join(' | '));
  e = await errOf(agents.send(FIRST, 'next step', true));
  check('a message to it is refused the same way and starts nothing', e?.body?.error === 'job_taken' && actions().length === 0, `${e?.message} | ${actions().join(' | ')}`);

  // Confirmed: the branch restarts as its own job and the first chat gets its id back, both with the job's options.
  const back = await agents.resume(FIRST, { free: true }).catch((x) => x);
  const did = actions();
  const want = ['stop 1111aaaa', 'rm 1111aaaa', `--resume ${FIRST} --bg -n first-chat ${FLAGS.join(' ')}`, `--resume ${BRANCH} --bg -n branch ${FLAGS.join(' ')}`];
  check('Resume confirmed: stop the job, remove it, start each under its own id with its own name', JSON.stringify(did) === JSON.stringify(want), did.join(' | '));
  first = registry.agents.get(FIRST);
  branch = registry.agents.get(BRANCH);
  check('the first chat runs as itself', back?.id === FIRST && first?.attachable && first.job === JOB && first.name === 'first-chat', back instanceof Error ? back.message : JSON.stringify(first));
  check('the branch runs as itself, under its own id', branch?.attachable && branch.job === BRANCH.slice(0, 8) && branch.name === 'branch', JSON.stringify(branch));
  check('no copies', !registry.agents.has('cccccccc-0000-4000-8000-00000000000c') && !calls().some((c) => c.includes('cccccccc')), calls().join(' | '));

  // ---- the job is stopped (an hour idle, a reboot, or stopped by hand) ----
  setup('stopped');
  ({ registry, agents } = await fresh());
  first = registry.agents.get(FIRST);
  branch = registry.agents.get(BRANCH);
  check('stopped: the job is the branch\'s (waking it continues the branch)', branch && !branch.attachable && registry.meta.get(BRANCH)?.kind === 'background' && branch.name === 'branch', JSON.stringify(branch));
  check('stopped: the first chat is not on the job and is held', first && registry.meta.get(FIRST)?.kind === 'transcript' && first.name === 'first-chat' && registry.heldBy?.(first)?.agent?.id === BRANCH, JSON.stringify(first));
  const b = await agents.ensureAttachable(BRANCH);
  check('stopped: opening the branch attaches to its job (no resume)', b?.id === BRANCH && actions().length === 0, actions().join(' | '));
  e = await errOf(agents.resume(FIRST));
  check('stopped: opening the first chat wakes nothing (409 job_taken)', e?.body?.error === 'job_taken' && actions().length === 0, `${e?.message} | ${actions().join(' | ')}`);
  await agents.resume(FIRST, { free: true }).catch(() => {});
  check('stopped: Resume confirmed removes the job and starts the first chat only', JSON.stringify(actions()) === JSON.stringify(['rm 1111aaaa', `--resume ${FIRST} --bg -n first-chat ${FLAGS.join(' ')}`]), actions().join(' | '));
  check('stopped: the branch is a plain transcript, resumable under its own id', registry.agents.get(BRANCH)?.status === 'dormant' && !registry.heldBy?.(registry.agents.get(BRANCH)), JSON.stringify(registry.agents.get(BRANCH)));

  // A resume that fails says what Claude said.
  const gone = await errOf(agents.resume(GONE));
  check('a failed resume shows Claude\'s words', /No conversation found/.test(gone?.message || ''), gone?.message || 'no error');

  // ---- Branch… from Real: --fork-session, a new session and a job of its own ----
  const SRC = '4444dddd-0000-4000-8000-000000000004';
  const FORK = 'dddddddd-0000-4000-8000-00000000000d';
  const NEW = 'eeeeeeee-0000-4000-8000-00000000000e';
  const fork = (jobsNow) => {
    for (const id of [FORK, NEW]) fs.rmSync(path.join(projects, `${id}.jsonl`), { force: true });
    fs.writeFileSync(path.join(projects, `${SRC}.jsonl`), [...named(SRC, 'src-chat'), line(SRC, 'plan it'), line(SRC, 'now do it')].join('\n') + '\n');
    writeJobs({ '4444dddd': { sessionId: SRC, resume: SRC, name: 'src-chat', flags: ['-n', 'src-chat', ...FLAGS], running: true }, ...jobsNow });
    fs.rmSync(LOG, { force: true });
  };
  fork({});
  ({ registry, agents } = await fresh());
  const t0 = Date.now();
  let made = await agents.branch(SRC).catch((x) => x);
  check('...branchedAt: when it was made (every copied line is older, every new message newer)', made?.branchedAt >= t0 && made.branchedAt <= Date.now(), `${made?.branchedAt} ${t0}`);
  check('Branch… without a name: --resume <id> --fork-session --bg with the job\'s options, no -n', JSON.stringify(actions()) === JSON.stringify([`--resume ${SRC} --fork-session --bg ${FLAGS.join(' ')}`]), actions().join(' | '));
  check('...a new running chat with the conversation, named as Claude named it (the first chat\'s name), branched from it', made?.id === FORK && made.attachable && made.job === 'dddddddd' && made.name === 'src-chat' && made.branchOf === SRC && made.userCount === 2, made instanceof Error ? made.message : JSON.stringify(made));
  const src = registry.agents.get(SRC);
  check('...the first chat keeps its id, its job and its name, and is not held', src?.attachable && src.job === '4444dddd' && src.name === 'src-chat' && !registry.heldBy?.(src), JSON.stringify(src));

  fork({});
  ({ registry, agents } = await fresh());
  made = await agents.branch(SRC, { name: '  try-b ' }).catch((x) => x);
  check('Branch… with a name: -n <name>', actions()[0] === `--resume ${SRC} --fork-session --bg -n try-b ${FLAGS.join(' ')}` && made?.name === 'try-b', `${actions().join(' | ')} | ${made?.name || made?.message}`);
  e = await errOf(agents.branch(SRC, { name: 'try-b' }));
  check('...a name in use in the Space is refused (409 name_taken) before Claude is asked', e?.body?.error === 'name_taken' && actions().length === 1, `${e?.message} | ${actions().join(' | ')}`);

  fork({ eeeeeeee: { sessionId: NEW, resume: NEW, name: 'eeeeeeee', flags: [], running: true } });
  ({ registry, agents } = await fresh());
  e = await errOf(agents.branch(NEW));
  check('a chat with no messages yet: 409 nothing_to_branch, nothing asked', e?.body?.error === 'nothing_to_branch' && actions().length === 0, `${e?.message} | ${actions().join(' | ')}`);
  check('a chat started with no name and no message shows the folder-id8 stand-in, not a bare id', registry.agents.get(NEW)?.name === `${path.basename(CWD)}-eeeeeeee`, registry.agents.get(NEW)?.name);

  // ---- New chat without a name: the agent names it ----
  fs.mkdirSync(path.join(CWD, 'shop'), { recursive: true }); // a project of the Space (see the Space brief below)
  fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: { demo: { title: 'Demo', chrome_profile: 'Default', folders: [CWD] } } }));
  fork({});
  ({ registry, agents } = await fresh());
  made = await agents.create({ spaceId: 'demo', name: '  ' }).catch((x) => x);
  // Every chat Real starts in a Space is told how the Space is laid out (--append-system-prompt; General: no project).
  const SPACE_BRIEF = `You are working in a Real Space "Demo" (${CWD}): an area of the user's work. Each first-level folder of the Space is a project. Keep everything that belongs to a project (copies of its repository, branches, data, notes) inside that project's folder; do not create new folders at the Space level unless the user asks.`;
  // …and how to reach another chat: Real's command line, by its full path for a chat whose PATH lacks it.
  const CLI = path.join(process.env.ORBIT_HOME, 'bin', process.platform === 'win32' ? 'orbit.cmd' : 'orbit');
  const CLI_BRIEF = ` Real's command line is \`orbit\` (${/\s/.test(CLI) ? `"${CLI}"` : CLI} when it is not on PATH): \`orbit agents --all\` lists the user's chats in every Space (name, Space/project, status); \`orbit send <name|id> "text" [--space S]\` sends one a message and starts it if it is stopped. When the user asks to tell, ask or give something to another chat, send it with these instead of asking the user to paste it. \`orbit help\` lists the rest (Journal notes, boards).`;
  const brief = `--append-system-prompt ${SPACE_BRIEF}${CLI_BRIEF}`;
  check('New chat without a name: claude --bg with no -n, the Space brief (General: no project) with Real\'s command line, and it is created', actions()[0] === `--bg ${brief} ${config.claudeArgs.join(' ')}` && made?.id === NEW, `${actions().join(' | ')} | ${made?.message || made?.id}`);
  e = await errOf(agents.create({ spaceId: 'demo', name: 'src-chat' }));
  check('...a name that is given is still checked (409 name_taken)', e?.body?.error === 'name_taken', e?.message || 'created');

  // ---- the Space brief ----
  fork({});
  ({ registry, agents } = await fresh());
  await agents.create({ spaceId: 'demo', projectId: 'shop', runIn: 'root' }).catch((x) => x);
  check('Space brief: a project\'s chat is told its project and folder (here run in the Space root)', actions()[0] === `--bg --append-system-prompt ${SPACE_BRIEF} This chat belongs to project shop (${path.join(CWD, 'shop')}).${CLI_BRIEF} ${config.claudeArgs.join(' ')}`, actions().join(' | '));
  fork({});
  ({ registry, agents } = await fresh());
  await agents.branch(SRC).catch((x) => x);
  check('Space brief: Branch… of a job started without it adds it', actions()[0] === `--resume ${SRC} --fork-session --bg ${brief} ${FLAGS.join(' ')}`, actions().join(' | '));
  fork({ '4444dddd': { sessionId: SRC, resume: SRC, name: 'src-chat', flags: ['-n', 'src-chat', '--append-system-prompt', SPACE_BRIEF, ...FLAGS], running: true } });
  ({ registry, agents } = await fresh());
  await agents.branch(SRC).catch((x) => x);
  check('Space brief: Branch… of a job that has it (respawnFlags) does not repeat it', actions()[0] === `--resume ${SRC} --fork-session --bg --append-system-prompt ${SPACE_BRIEF} ${FLAGS.join(' ')}`, actions().join(' | '));
  fork({ '4444dddd': { sessionId: SRC, resume: SRC, name: 'src-chat', flags: ['-n', 'src-chat', '--append-system-prompt', SPACE_BRIEF, ...FLAGS], running: false } });
  ({ registry, agents } = await fresh());
  await agents.resume(SRC).catch((x) => x);
  check('Space brief: a job Claude knows resumes with its saved options only (no second brief)', JSON.stringify(actions()) === JSON.stringify([`--resume ${SRC} --bg`]), actions().join(' | '));
  fork({});
  fs.rmSync(path.join(tmp, '.claude', 'jobs', '4444dddd'), { recursive: true, force: true });
  writeJobs({});
  ({ registry, agents } = await fresh());
  await agents.resume(SRC).catch((x) => x);
  check('Space brief: a chat from history (no job) resumes with it: a system prompt, not a message, so nothing repeats', JSON.stringify(actions()) === JSON.stringify([`--resume ${SRC} --bg -n src-chat ${brief} ${config.claudeArgs.join(' ')}`]), actions().join(' | '));
  check('Space brief: left out when claudeArgs set a system prompt of their own, and outside a Space',
    withClaudeBrief(['--append-system-prompt-file', 'mine.md'], 'brief').join(' ') === '--append-system-prompt-file mine.md' && withClaudeBrief(['-x'], null).join(' ') === '-x');

  // ---- Run in: a copy of the project's repository; Claude outside the copies gets the main copy's instructions ----
  const { execFileSync } = await import('node:child_process');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.example', '-c', 'init.defaultBranch=main', ...args], { cwd, stdio: 'pipe' });
  const co = path.join(tmp, 'co');
  const app = path.join(co, 'app');
  git(tmp, 'init', '-q', '--bare', path.join(app, '.git'));
  git(tmp, 'clone', '-q', path.join(app, '.git'), path.join(tmp, 'seed'));
  git(path.join(tmp, 'seed'), 'commit', '-q', '--allow-empty', '-m', 'init');
  git(path.join(tmp, 'seed'), 'push', '-q', 'origin', 'HEAD:main');
  git(path.join(app, '.git'), 'worktree', 'add', '-q', '../app-main', 'main');
  git(path.join(app, '.git'), 'worktree', 'add', '-q', '-b', 'fix', '../app-fix', 'main');
  fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: { co: { title: 'Copies', folders: [co] } } }));
  ({ registry, agents } = await fresh());
  const cwds = () => fs.readFileSync(LOG + '.cwd', 'utf8').trim().split('\n');
  const started = async (opts) => {
    fs.writeFileSync(LOG, '');
    fs.writeFileSync(LOG + '.cwd', '');
    const r = await agents.create({ spaceId: 'co', projectId: 'app', prompt: 'hi', ...opts }).catch((x) => x);
    const i = calls().findIndex((c) => c.startsWith('--bg'));
    return { r, argv: calls()[i] || '', cwd: cwds()[i] };
  };
  const launches = () => calls().map((c, i) => [c, cwds()[i]]).filter(([c]) => c.startsWith('--bg'));
  const instructions = `--add-dir ${path.join(app, 'app-main')} --settings {"env":{"CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD":"1"}}`;
  let run = await started({});
  check('New chat in a project with copies: by default it runs in the main copy, with no added folder', run.cwd === path.join(app, 'app-main') && !run.argv.includes('--add-dir'), `${run.cwd} | ${run.argv} | ${run.r?.message || ''}`);
  run = await started({ runIn: 'checkout', checkout: path.join(app, 'app-fix') });
  check('...Run in another copy: it runs there', run.cwd === path.join(app, 'app-fix') && !run.argv.includes('--add-dir'), `${run.cwd} | ${run.argv}`);
  run = await started({ runIn: 'project' });
  check('...in the folder that holds the copies: Claude gets the main copy and loads its CLAUDE.md; the prompt after --', run.cwd === app && run.argv.includes(instructions) && run.argv.endsWith(' -- hi'), `${run.cwd} | ${run.argv}`);
  run = await started({ runIn: 'root' });
  check('...in the Space root: the same', run.cwd === co && run.argv.includes(instructions), `${run.cwd} | ${run.argv}`);
  fs.writeFileSync(path.join(tmp, 'distrust'), '');
  run = await started({ runIn: 'project' });
  const tries = launches();
  check('...a main copy Claude does not trust yet: the chat starts without it', run.r?.id === NEW && tries.length === 2 && tries[0][0].includes('--add-dir') && !tries[1][0].includes('--add-dir') && tries[1][1] === app, `${run.r?.message || run.r?.id} | ${tries.join(' | ')}`);
  fs.rmSync(path.join(tmp, 'distrust'));
  e = await errOf(agents.create({ spaceId: 'co', projectId: 'app', runIn: 'checkout', checkout: path.join(tmp, 'seed') }));
  check('...a folder that is not one of its copies: 400 bad_checkout', e?.body?.error === 'bad_checkout', e?.message || 'created');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
