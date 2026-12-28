#!/usr/bin/env node
// The proactive layer (lib/brain.js), without a paid model call. First its pieces (levels, quiet hours, detector, gate,
// learning, the judge's prompt and a recorded answer in test/fixtures/brain-judge.json) and the Brain with a stand-in
// judge and registry; then a server of its own on SMOKE_BRAIN_PORT with a stand-in `claude`: the feature switch
// (off → 404), levels and quiet hours, a look, the `proactive` frame, Yes / Later / No and a rating, and the judge's
// command line (haiku, no session, no tools, every hook off). Everything lives in .sandbox/brain; the user's chats,
// notes and accounts are never touched.
//
//   node test/brain.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = path.dirname(SERVER_DIR);
const SANDBOX = path.join(REPO, '.sandbox', 'brain');
const WORK = path.join(SANDBOX, 'work');
const UNIT_HOME = path.join(SANDBOX, 'unit-home');
const SERVER_HOME = path.join(SANDBOX, 'server-home');
const CTX_FILE = path.join(SANDBOX, 'contexts.json');
const FAKE = path.join(SANDBOX, 'fake-claude.mjs');
const CALLS = path.join(SANDBOX, 'calls.log');
const PORT = Number(process.env.SMOKE_BRAIN_PORT || 47807);
const BASE = `http://127.0.0.1:${PORT}`;
const RECORDED = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'test', 'fixtures', 'brain-judge.json'), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  [${String(evidence).slice(0, 300)}]`}`);
}
async function waitFor(fn, ms = 5000, step = 50) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

fs.rmSync(SANDBOX, { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'alpha'), { recursive: true });
fs.mkdirSync(UNIT_HOME, { recursive: true });
fs.mkdirSync(SERVER_HOME, { recursive: true });
fs.writeFileSync(CTX_FILE, JSON.stringify({ contexts: { bdemo: { title: 'Brain demo (sandbox)', folders: [WORK] } } }, null, 2));
fs.writeFileSync(FAKE, `#!/usr/bin/env node
// A stand-in claude: signed in; the judge's call (-p with a schema) records its arguments and proposes one idea.
import fs from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, email: 'dev@example.com' })); process.exit(0); }
if (args[0] === 'agents') { process.stdout.write('[]'); process.exit(0); }
if (!args.includes('-p') || !args.includes('--json-schema')) process.exit(1);
let prompt = '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify({ args, cwd: process.cwd(), promptStart: prompt.slice(0, 200), kinds: (prompt.match(/Kinds allowed in this Space now: ([^.]+)\\./) || [])[1] }) + '\\n');
  const out = { moments: [{ kind: 'idea', chat: null, project: 'alpha', title: 'Try the slower retry in alpha', why: 'The last run timed out twice', evidence: 'timed out', draft: 'Try a slower retry and tell me if the timeouts stop.', confidence: 0.6 }], silent_reason: 'Nothing else is new.' };
  process.stdout.write(JSON.stringify({ type: 'result', structured_output: out, total_cost_usd: 0.0042, duration_ms: 12, modelUsage: { 'claude-haiku-test': {} } }));
});
`);
fs.chmodSync(FAKE, 0o755);

// ---- pieces --------------------------------------------------------------------------------------------------------

async function unitChecks() {
  process.env.ORBIT_HOME = UNIT_HOME;
  const B = await import('../lib/brain.js');
  const { Brain, detect, gate, levelOf, spaceLevel, learn, decayed, reward, usefulness, inQuietHours, afterQuiet, bindMoments, buildPrompt, actionOf, nameChats, LEVEL_RULES } = B;
  const levels = { spaces: { acme: 'light' }, projects: { 'acme/api': 'medium', 'acme/web': 'off', 'acme/lab': 'high' } };
  check('levels: a project\'s own level wins, else its Space\'s, else off; a Space looks as far as its highest project', levelOf(levels, 'acme', 'api') === 'medium' && levelOf(levels, 'acme', 'web') === 'off'
    && levelOf(levels, 'acme', 'docs') === 'light' && levelOf(levels, 'acme', null) === 'light' && levelOf(levels, 'other', 'x') === 'off' && spaceLevel(levels, 'acme') === 'high' && spaceLevel(levels, 'none') === 'off');
  check('levels: Light shows only what is stuck and never notifies; Medium adds next steps and notifies a question you owe; High adds ideas, never as a notification',
    LEVEL_RULES.light.kinds.join() === 'owed,unfinished' && !LEVEL_RULES.light.notify.length && LEVEL_RULES.medium.kinds.includes('next_step') && LEVEL_RULES.medium.notify.join() === 'owed'
    && LEVEL_RULES.high.kinds.includes('idea') && !LEVEL_RULES.high.notify.includes('idea') && LEVEL_RULES.light.perDay < LEVEL_RULES.medium.perDay && LEVEL_RULES.medium.perDay < LEVEL_RULES.high.perDay);

  const at = (h, m = 0, d = 10) => new Date(2026, 11, d, h, m).getTime();
  check('quiet hours (22–9 by default): inside wait for 9:00, outside are themselves; other hours or none',
    inQuietHours(at(23)) && inQuietHours(at(8)) && !inQuietHours(at(9)) && afterQuiet(at(23)) === at(9, 0, 11) && afterQuiet(at(7, 30)) === at(9) && afterQuiet(at(12)) === at(12)
    && inQuietHours(at(13), { from: 12, to: 14 }) && !inQuietHours(at(23), null) && afterQuiet(at(23), null) === at(23));

  const now = Date.UTC(2026, 11, 10, 12);
  const chat = (o) => ({ id: `${o.n}0000000-0000-4000-8000-000000000000`, short: `${o.n}0000000`, name: o.n, spaceId: 'acme', projectId: 'api', status: 'idle', lastActive: now - 3600e3, archived: false, ...o });
  const agents = [
    chat({ n: 'a', status: 'needs_input', lastActive: now - 70 * 60e3 }),
    chat({ n: 'b', status: 'needs_input', lastActive: now - 20 * 60e3 }),
    chat({ n: 'c', status: 'failed' }),
    chat({ n: 'd', projectId: 'web', status: 'failed' }),
    chat({ n: 'e', status: 'idle' }),
    chat({ n: 'f', status: 'needs_input', lastActive: now - 3 * 3600e3, archived: true }),
    chat({ n: '1', status: 'idle', lastActive: now - 30 * 3600e3, lastReply: 'Fixed two of three. The third one is not verified yet.' }),
    chat({ n: '2', status: 'idle', lastActive: now - 30 * 3600e3, lastReply: 'All done, merged and green.' }),
    chat({ n: '3', status: 'idle', lastActive: now - 2 * 3600e3, lastReply: 'You hit your usage limit. It resets at 5pm.' }),
    chat({ n: '4', status: 'working', lastActive: now - 30 * 3600e3, lastReply: 'Should I go on?' }),
    chat({ n: '5', status: 'idle', lastActive: now - 20 * 86400e3, lastReply: 'Should I go on?' }),
  ];
  const done = new Map([[agents[4].id, { at: now - 60e3, workedMs: 5 * 60e3 }]]);
  const sig = detect(agents, { levels, now, done }).map((s) => `${s.name}:${s.signal}`).sort().join(',');
  check('detector: waiting an hour (Needs you shows it before), failed, a finished turn of real work, quiet on an open loop for a day, stopped on a limit; never archived, working, too old or where it is off',
    sig === '1:quiet,3:limit,a:waiting,c:failed,e:finished', sig);

  const noon = at(12);
  const target = { ...agents[4], lastActive: noon - 3600e3 };
  const base = { id: 'm1', spaceId: 'acme', projectId: 'api', kind: 'unfinished', agentId: target.id, key: `unfinished:${target.id}`, createdAt: noon, confidence: 0.5, basisActive: target.lastActive };
  const g = (m, o = {}) => gate({ ...base, ...m }, { levels, agent: target, now: noon, ...o });
  check('gate: shows a fresh moment in the day; Medium does not notify an unfinished one, only a question you owe', g({}).decision === 'deliver' && g({}).notify === false && g({ kind: 'owed', key: 'owed:x' }).notify === true);
  check('gate: quiet hours wait for the morning', g({ createdAt: at(23) }, { now: at(23) }).reason === 'quiet_hours');
  check('gate: a kind the level does not have is dropped (Light has no next_step)', gate({ ...base, projectId: 'docs', kind: 'next_step' }, { levels, agent: { ...target, projectId: 'docs' }, now: noon }).reason === 'kind_not_in_light');
  check('gate: a project switched off drops it; a kind the user muted too', g({ projectId: 'web' }).reason === 'level_off' && g({}, { muted: ['unfinished'] }).reason === 'kind_muted');
  check('gate: a working chat is not interrupted (it waits); a chat that moved on since the look resolves the moment',
    g({}, { agent: { ...target, status: 'working' } }).decision === 'defer' && g({}, { agent: { ...target, lastActive: noon - 60e3 } }).decision === 'resolve');
  check('gate: older than 3 days is stale; a snoozed one counts from when it comes back', g({ createdAt: noon - 4 * 86400e3 }).reason === 'expired' && g({ createdAt: noon - 4 * 86400e3, snoozedUntil: noon - 3600e3 }).decision === 'deliver');
  const hist = (o) => [{ ...base, id: 'old', ...o }];
  check('gate: the same moment within 3 days is a repeat; after "no" it does not come back for two weeks',
    g({}, { history: hist({ status: 'shown', shownAt: noon - 86400e3 }) }).reason === 'repeat' && g({}, { history: hist({ status: 'dismissed', answeredAt: noon - 5 * 86400e3 }) }).reason === 'dismissed_before');
  const shownToday = (n, o = {}) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, key: `k${i}`, spaceId: 'acme', status: 'accepted', shownAt: at(9 + i), createdAt: noon - 86400e3, ...o }));
  check('gate: the daily cap of the level (Medium: 4) waits for tomorrow', g({}, { history: shownToday(4) }).reason === 'daily_cap' && g({}, { history: shownToday(3) }).decision === 'deliver');
  const owed = { kind: 'owed', key: 'owed:y' };
  check('gate: a notification at most once per gap (Medium: 2 h); inside it the moment is shown without one',
    g(owed, { history: [{ id: 'n', key: 'n', spaceId: 'acme', shownAt: noon - 3600e3, notified: true, status: 'accepted', createdAt: noon }] }).notify === false
    && g(owed, { history: [{ id: 'n', key: 'n', spaceId: 'acme', shownAt: noon - 3 * 3600e3, notified: true, status: 'accepted', createdAt: noon }] }).notify === true);
  check('gate: what the answers taught: a weak kind is shown quietly, a useless one is dropped',
    g(owed, { learned: () => ({ mean: 0.3, n: 5 }) }).notify === false && g({}, { learned: () => ({ mean: 0.1, n: 8 }) }).reason === 'learned_not_useful' && g({}, { learned: () => ({ mean: 0.1, n: 2 }) }).decision === 'deliver');

  let e = null;
  for (let i = 0; i < 6; i++) e = learn(e, reward('not_useful'), now);
  const bad = usefulness(e, now).mean;
  e = learn(null, reward(null, 5), now);
  check('learning: No lowers usefulness, Yes and a 5 raise it; Later is half, "already done" mostly blames the facts, an unseen expired moment says nothing',
    bad < 0.3 && usefulness(e, now).mean > 0.5 && reward('accepted') === 1 && reward('later') === 0.5 && reward('later_again') === 0.3 && reward('done_already') === 0.3 && reward(null, 3) === 0.5 && reward(null, 1) === 0 && reward('expired') === null, bad.toFixed(2));
  const faded = decayed({ a: 3, b: 15, at: now }, now + 21 * 86400e3);
  check('learning: what was learned fades toward the prior (half in 3 weeks)', Math.abs(faded.b - 9) < 0.01 && Math.abs(faded.a - 3) < 0.01, JSON.stringify(faded));

  check('what Yes does: an idea opens a new chat; a draft ending on a blank is only typed in; the rest, a question you owe too, is sent',
    actionOf('idea', 'x') === 'new_chat' && actionOf('owed', 'Back to the drop: what do you need from me?') === 'send' && actionOf('unfinished', 'Checked it: …') === 'draft' && actionOf('next_step', 'Run the suite.') === 'send');

  // The recorded answer, bound to stand-in chats with its ids.
  const rchats = RECORDED.chats.map((c) => ({ agent: { ...c, spaceId: 'acme', lastActive: now - 86400e3 }, messages: [] }));
  const bound = bindMoments(RECORDED.answer, { space: { id: 'acme' }, chats: rchats, projectIds: ['api', 'web', 'docs'], now, model: 'haiku' });
  check('the recorded answer: at most 3 read, each bound to its chat with its action and why; the owed ones only typed',
    bound.length === 3 && bound[0].agentId === RECORDED.chats[0].id && bound[0].action === 'send' && bound[0].why.startsWith('The session hit') && bound[1].kind === 'owed' && bound[1].action === 'draft' && bound[2].agentId === RECORDED.chats[3].id && bound[2].action === 'draft'
    && bound.every((m) => m.basisActive === now - 86400e3 && m.status === 'pending'), JSON.stringify(bound.map((b) => [b.kind, b.agentId?.slice(0, 8), b.action])));
  check('a chat id the judge let slip into a text the person reads becomes the chat\'s name',
    nameChats(RECORDED.answer.silent_reason, rchats) === '“docs-guide” is working; the rest is done and merged.' && nameChats('ffffffff stays', rchats) === 'ffffffff stays'
    && bindMoments({ moments: [{ kind: 'next_step', chat: 'a1b2c3d4', title: 'After a1b2c3d4', why: 'Same as d4e5f6a7', evidence: '', draft: 'Go on.', confidence: 0.5 }] }, { space: { id: 'acme' }, chats: rchats, projectIds: [], now })[0].why === 'Same as “release-notes”');
  const odd = bindMoments({ suggestions: [
    { kind: 'unfinished', chat: 'a1b2c3d4', project: 'x', title: 'One', body: 'b', evidence: 'q', draft: 'Go on', confidence: 0.7 },
    { kind: 'next_step', chat: 'a1b2c3d4', project: 'x', title: 'Two for the same chat', why: '', evidence: '', draft: 'More', confidence: 0.7 },
    { kind: 'owed', chat: 'zzzzzzzz', project: null, title: 'Unknown chat', why: '', evidence: '', draft: 'x', confidence: 0.9 },
  ] }, { space: { id: 'acme' }, chats: rchats, projectIds: ['api'], now });
  const idea = bindMoments({ moments: [{ kind: 'idea', chat: 'a1b2c3d4', project: 'nope', title: 'Idea', why: '', evidence: '', draft: 'Try it', confidence: 0.4 }] }, { space: { id: 'acme' }, chats: rchats, projectIds: ['api'], now });
  check('binding: one moment per chat, an unknown chat dropped, the first brain\'s answer shape read; an idea never targets a chat and an unknown project is General',
    odd.length === 1 && odd[0].why === 'b' && idea.length === 1 && idea[0].agentId === null && idea[0].projectId === null && idea[0].action === 'new_chat', JSON.stringify([odd.length, idea[0]?.projectId]));
  const prompt = buildPrompt({ space: { id: 'acme', title: 'Acme' }, chats: [{ agent: { ...agents[4], branchOf: 'aaaa1111' }, messages: [{ role: 'user', text: 'fix the retry' }, { role: 'assistant', text: 'Fixed, not verified yet.' }] }],
    signals: [{ signal: 'quiet', agentId: agents[4].id, name: 'e' }, { signal: 'daily' }], facts: [{ projectId: 'api', branch: 'main', dirty: 2, ahead: 3, commits: ['2 days ago: Retry slower'] }],
    notes: [{ title: 'Retry', text: 'check retries', projectId: 'api', remindAt: now - 3600e3, ageMs: 2 * 86400e3 }],
    recent: [{ createdAt: now, kind: 'owed', title: 'Old one', status: 'dismissed', answer: 'done' }], profile: '- no articles please', kinds: ['owed', 'unfinished'], now });
  check('the judge\'s prompt: allowed kinds, signals in words, chats with status and continuation, git facts with unpushed commits, notes with reminders, its own recent moments with answers, the user\'s words; never answer for the user',
    ['Kinds allowed in this Space now: owed, unfinished.', 'chat e0000000 (e) went quiet on an open question', '- the first look of the day', 'continues aaaa1111', 'agent\'s last reply (end): Fixed, not verified yet.', '3 commit(s) not pushed', '2 days ago: Retry slower', '(reminder came', '2.0 d old', 'owed "Old one" → dismissed (done)', '- no articles please', 'never answer or decide for them', 'Zero moments is a good'].every((x) => prompt.includes(x)),
    prompt.slice(0, 300));

  // ---- the Brain with a stand-in registry and judge
  let clock = at(12);
  const reg = Object.assign(new EventEmitter(), {
    agents: [chat({ n: 'g', status: 'idle', lastActive: clock - 3600e3 }), chat({ n: 'h', status: 'needs_input', lastActive: clock - 3600e3 })],
    list({ space } = {}) { return this.agents.filter((a) => !space || a.spaceId === space); },
    get(id) { return this.agents.find((a) => a.id === id) || null; },
    marked: [],
    markProactive(id) { this.marked.push(id); },
  });
  const state = { proactive: { spaces: {}, projects: {} } };
  let judged = 0;
  let judgeMs = 0;
  let answer = { moments: [{ kind: 'unfinished', chat: 'g0000000', project: 'api', title: 'Finish g', why: 'It stopped', evidence: 'stopped', draft: 'Finish it', confidence: 0.6 }], silent_reason: 'rest is fine' };
  const brain = new Brain({
    registry: reg, state, saveState: () => {}, home: UNIT_HOME, now: () => clock,
    judge: async () => {
      judged++;
      await sleep(judgeMs);
      return { out: answer, model: 'stub', costUsd: 0.005, ms: 3 };
    },
    context: async (spaceId, inScope) => ({ space: { title: 'Acme' }, chats: inScope.map((a) => ({ agent: a, messages: [] })), facts: [], notes: [], projectIds: ['api'] }),
  });
  const notified = [];
  let changes = 0;
  brain.on('notify', (m) => notified.push(m));
  brain.on('changed', () => changes++);
  const off = await brain.run('acme', { signals: [] });
  check('a Space where it is off: no judge call', off.skipped === 'nothing_on' && judged === 0);
  let threw = null;
  try { brain.setLevel({ spaceId: 'acme', level: 'loud' }); } catch (err) { threw = err; }
  brain.setLevel({ spaceId: 'acme', projectId: 'api', level: 'high' });
  brain.setLevel({ spaceId: 'acme', projectId: 'api', level: null });
  const followsSpace = !('acme/api' in state.proactive.projects);
  brain.setLevel({ spaceId: 'acme', level: 'light' });
  check('levels: off, light, medium, high; a project\'s null follows its Space again; a wrong one → 400 bad_level', threw?.status === 400 && threw.body?.error === 'bad_level' && followsSpace && state.proactive.spaces.acme === 'light');
  const r1 = await brain.run('acme', { signals: [{ key: 'k', signal: 'finished', agentId: reg.agents[0].id, name: 'g' }] });
  await sleep(80);
  check('a look: one judge call; the moment is shown (in the orb and its chat), at Light without a notification; the windows hear of it',
    judged === 1 && r1.moments.length === 1 && r1.moments[0].status === 'shown' && !r1.moments[0].notified && !notified.length && changes > 0 && brain.list()[0].id === r1.moments[0].id, JSON.stringify(r1).slice(0, 200));
  check('the day\'s looks and their cost are counted', brain.looks('acme').looks === 1 && brain.looks('acme').costUsd === 0.005);
  const r2 = await brain.run('acme', {});
  check('a second look within 20 min is skipped (one judge per Space, not too often)', r2.skipped === 'judge_gap' && judged === 1);
  const id1 = r1.moments[0].id;
  const plan = brain.plan(id1);
  check('Yes on an unfinished moment: send its draft to its chat', plan.action === 'send' && plan.agentId === reg.agents[0].id && plan.draft === 'Finish it');
  check('Yes with Edit First: only typed in', brain.plan(id1, { edit: true }).action === 'draft');
  reg.agents[0].status = 'needs_input';
  check('Yes while the chat waits on a question of its own: only typed in (it must not answer that question)', brain.plan(id1).action === 'draft');
  reg.agents[0].status = 'working';
  check('Yes while the chat works: sent all the same (the chat takes it as it takes a message from the composer then)', brain.plan(id1).action === 'send');
  reg.agents[0].status = 'idle';
  brain.seen(id1);
  // The phone's connection dropped during a Yes and the user tapped it again while the chat was still waking up.
  {
    const sent = [];
    let wake;
    const first = brain.sendOnce(id1, () => new Promise((r) => { wake = () => { sent.push('first'); r(); }; }));
    let second = null;
    try { await brain.sendOnce(id1, async () => sent.push('second')); } catch (err) { second = err; }
    wake();
    await first;
    let failed = null;
    try { await brain.sendOnce(id1, async () => { throw new Error('no chat'); }); } catch (err) { failed = err; }
    await brain.sendOnce(id1, async () => sent.push('again'));
    check('a second Yes while the first is still on its way sends nothing; after a failed send it can be said again',
      second?.status === 409 && second.body?.error === 'answering' && failed?.message === 'no chat' && sent.join() === 'first,again', JSON.stringify([second?.body, sent]));
  }
  // Yes while the chat works: sent the composer's way (the route passes agents.send with submit), and the chat is marked
  // as Proactive's. Before, a working chat refused it (409) and an "owed" moment was only typed in, never sent.
  reg.agents[0].status = 'working';
  const sends = [];
  const yes = await brain.yes(id1, {}, async (agentId, text) => sends.push([agentId, text]));
  reg.agents[0].status = 'idle';
  check('Yes on a chat at work: its draft is sent into the chat once and the chat is marked as Proactive\'s',
    yes.action === 'send' && sends.length === 1 && sends[0][0] === reg.agents[0].id && sends[0][1] === 'Finish it' && reg.marked.join() === reg.agents[0].id, JSON.stringify([yes.action, sends, reg.marked]));
  check('an "owed" moment kept from before as "draft" (typed only) is sent now; one ending on a blank "…" is still typed in',
    brain.view({ kind: 'owed', action: 'draft', draft: 'Back to the drop: what do you need from me?' }).action === 'send' && brain.view({ kind: 'owed', action: 'draft', draft: 'Checked it: …' }).action === 'draft');
  const accepted = yes.moment;
  let again = null;
  try { brain.plan(id1); } catch (err) { again = err; }
  check('accepted: answered once, it teaches "useful"; a second Yes → 409 answered', accepted.status === 'accepted' && accepted.answer === 'sent' && brain.learning['acme/unfinished'].a === 4 && again?.body?.error === 'answered');

  // Later, back at its time; a chat that moved on resolves it.
  clock += 3 * 3600e3;
  answer = { moments: [{ kind: 'owed', chat: 'h0000000', project: 'api', title: 'Answer h', why: 'It asked', evidence: 'asked', draft: 'About your question: …', confidence: 0.6 }], silent_reason: '' };
  const r3 = await brain.run('acme', { force: true });
  const id3 = r3.moments[0].id;
  const later = brain.later(id3, { until: clock + 3600e3 });
  check('Later: hidden until its time', later.status === 'snoozed' && later.snoozedUntil === clock + 3600e3 && !brain.list().some((m) => m.id === id3 && m.status === 'shown'));
  clock += 3601e3;
  await brain.regate();
  check('Later: back in the list at its time', brain.find(id3).status === 'shown');
  const owedB = brain.learning['acme/owed']?.b ?? 0;
  brain.later(id3, { until: clock + 60e3 });
  check('a second Later on the same moment is a soft no (0.3)', Math.abs(brain.learning['acme/owed'].b - owedB - 0.7) < 0.01, JSON.stringify(brain.learning['acme/owed']));
  clock += 61e3;
  await brain.regate();
  reg.agents[1].lastActive = clock - 1000;
  await brain.regate();
  check('a chat that moved on (the user answered there) resolves its moment by itself', brain.find(id3).status === 'resolved' && brain.find(id3).closedReason === 'chat_moved_on');
  let badTime = null;
  try { brain.later(id1, { until: clock - 1 }); } catch (err) { badTime = err; }
  check('Later on an answered moment → 409', badTime?.status === 409);

  // No, with its reasons.
  clock += 25 * 60e3;
  reg.agents.push(chat({ n: 'k', status: 'idle', lastActive: clock - 3600e3 }));
  answer = { moments: [{ kind: 'unfinished', chat: 'k0000000', project: 'api', title: 'Finish k', why: 'It stopped', evidence: 'stopped', draft: 'Finish k', confidence: 0.6 }], silent_reason: '' };
  const id4 = (await brain.run('acme', { force: true })).moments[0].id;
  brain.dismiss(id4, { reason: 'mute', comment: 'Scratch chats are fine half-done' });
  check('No → "no more like this": the kind is muted in this Space; the comment goes to the profile the judge reads',
    brain.find(id4).status === 'dismissed' && state.proactive.muted.acme.includes('unfinished') && brain.profile('acme').includes('Scratch chats are fine half-done') && brain.profile('acme').includes('No more "unfinished"'));
  brain.unmute('acme', 'unfinished');
  let badReason = null;
  try { brain.dismiss(id4, { reason: 'meh' }); } catch (err) { badReason = err; }
  check('a muted kind can come back; No on an answered moment is a no-op', !state.proactive.muted.acme.includes('unfinished') && !badReason);
  brain.feedback(id4, { rating: 1, comment: 'Not when the chat is a scratch one' });
  let bad5 = null;
  try { brain.feedback(id4, { rating: 7 }); } catch (err) { bad5 = err; }
  check('a rating 0–5 and a comment: kept; a rating outside 0–5 → 400 bad_rating', brain.find(id4).rating === 1 && brain.profile('acme').includes('rated 1/5') && bad5?.body?.error === 'bad_rating');

  // A shown moment its level no longer allows leaves: the Space turned down, a kind muted, the Space turned off.
  const shownMo = (n, kind) => ({ id: `drop-${n}`, key: `drop-${n}`, spaceId: 'acme', projectId: 'api', agentId: null, kind, title: n, why: n, status: 'shown', shownAt: clock, createdAt: clock, confidence: 0.6 });
  brain.setLevel({ spaceId: 'acme', level: 'high' });
  brain.moments.push(shownMo('a', 'idea'), shownMo('b', 'owed'), shownMo('c', 'owed'), shownMo('d', 'unfinished'));
  brain.setLevel({ spaceId: 'acme', level: 'medium' });
  await sleep(20);
  const downIdea = { ...brain.find('drop-a') };
  brain.dismiss('drop-b', { reason: 'mute' });
  await sleep(20);
  const mutedOther = { ...brain.find('drop-c') };
  const kept = brain.find('drop-d').status;
  brain.unmute('acme', 'owed');
  brain.setLevel({ spaceId: 'acme', level: 'off' });
  await sleep(20);
  check('a shown moment its level no longer allows leaves: an idea when the Space goes down to Medium, the other moments of a muted kind, all of them when the Space is turned off',
    downIdea.status === 'dropped' && downIdea.closedReason === 'kind_not_in_medium' && brain.find('drop-b').status === 'dismissed' && mutedOther.status === 'dropped'
    && mutedOther.closedReason === 'kind_muted' && kept === 'shown' && brain.find('drop-d').status === 'dropped' && brain.find('drop-d').closedReason === 'level_off',
    JSON.stringify([downIdea.status, downIdea.closedReason, mutedOther.status, mutedOther.closedReason, kept, brain.find('drop-d').closedReason]));
  brain.setLevel({ spaceId: 'acme', level: 'light' });

  // The day's cap of looks, quiet hours for a look.
  brain.setQuiet({ from: 12, to: 14 });
  let badQuiet = null;
  try { brain.setQuiet({ from: 3, to: 3 }); } catch (err) { badQuiet = err; }
  check('quiet hours: set, kept with the levels; two equal hours → 400 bad_quiet', brain.quiet.from === 12 && brain.settings().quiet.to === 14 && badQuiet?.body?.error === 'bad_quiet');
  brain.setQuiet(null);
  check('quiet hours: none', brain.quiet === null && brain.settings().quiet === null);
  brain.setQuiet({ from: 22, to: 9 });
  brain.day.spaces.acme.looks = LEVEL_RULES.light.looksPerDay;
  clock += 25 * 60e3;
  const capped = await brain.run('acme', {});
  check('the looks a day of the level (Light: 4) stop the judge until tomorrow', capped.skipped === 'looks_per_day');
  // A look that finds nothing changes no moment: the windows must still hear that it is over.
  {
    answer = { moments: [], silent_reason: 'All handled.' };
    judgeMs = 90;
    const pictures = [];
    const heard = () => pictures.push(brain.snapshot());
    brain.on('changed', heard);
    const before = brain.looks('acme').looks;
    const none = await brain.run('acme', { force: true });
    await sleep(90);
    brain.off('changed', heard);
    judgeMs = 0;
    check('a look without a find: the windows hear it start and end, with the day\'s looks counted',
      none.moments.length === 0 && pictures[0]?.looking.join() === 'acme' && pictures.length === 2 && pictures[1].looking.length === 0 && pictures[1].today.spaces.acme.looks === before + 1,
      JSON.stringify(pictures.map((x) => x.looking)));
  }

  const logLines = fs.readFileSync(path.join(UNIT_HOME, 'brain', 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const types = new Set(logLines.map((l) => l.type));
  check('the log says why: level, quiet, skip, judge (cost, silent reason), gate, outcome, feedback',
    ['level', 'quiet', 'skip', 'judge', 'gate', 'outcome', 'feedback'].every((t) => types.has(t)) && logLines.find((l) => l.type === 'judge').costUsd === 0.005 && logLines.find((l) => l.type === 'judge').silentReason === 'rest is fine', [...types].join(','));
  // The stand-in for trying cards on live chats by hand reads this prompt: it must keep finding the chats in it.
  {
    const free = chat({ n: 'g', status: 'idle', lastActive: clock - 3600e3 });
    const works = chat({ n: 'h', status: 'working', lastActive: clock });
    const pchats = [free, works].map((a) => ({ agent: a, messages: [{ role: 'assistant', text: 'Two ways are open.' }] }));
    const prompt = buildPrompt({ space: { title: 'Acme' }, chats: pchats, signals: [], now: clock });
    const said = JSON.parse(execFileSync(process.execPath, [path.join(SERVER_DIR, 'test', 'claude-with-moments', 'judge.mjs')], { input: prompt, encoding: 'utf8', env: { ...process.env, MOMENTS_KIND: '', MOMENTS_CHATS: '' } }));
    const bound = bindMoments(said.structured_output, { space: { id: 'acme' }, chats: pchats, projectIds: [], now: clock });
    check('the stand-in of claude-with-moments: a moment in the free chat, none in the working one, and an idea',
      bound.length === 2 && bound[0].agentId === free.id && bound[0].action === 'send' && bound[1].kind === 'idea', JSON.stringify(bound.map((m) => [m.kind, m.agentId])));
  }
  check('moments, learning and the day are kept in ORBIT_HOME/brain', ['moments.json', 'learning.json', 'today.json'].every((f) => fs.existsSync(path.join(UNIT_HOME, 'brain', f))));
  brain.stop();

  // Mutes and quiet hours outlive a restart (state.json is read back through loadState).
  const U = await import('../lib/util.js');
  U.saveState({ agents: {}, settings: {}, routerExamples: [], links: {}, proactive: { spaces: { acme: 'high' }, projects: {}, muted: { acme: ['idea'] }, quiet: null } });
  const back = U.loadState().proactive;
  U.saveState({ agents: {}, settings: {}, routerExamples: [], links: {}, proactive: { spaces: {}, projects: {} } });
  const fresh = U.loadState().proactive;
  check('a restart keeps the muted kinds and "no quiet hours"; no quiet hours saved means the default',
    back.spaces.acme === 'high' && back.muted.acme[0] === 'idea' && back.quiet === null && !('quiet' in fresh) && JSON.stringify(fresh.muted) === '{}', JSON.stringify(back));

  // The first brain's suggestions.json comes in as moments.
  const oldHome = path.join(SANDBOX, 'old-home');
  fs.mkdirSync(path.join(oldHome, 'brain'), { recursive: true });
  fs.writeFileSync(path.join(oldHome, 'brain', 'suggestions.json'), JSON.stringify([{ id: 'o1', spaceId: 'acme', kind: 'unfinished', title: 'Old', body: 'Why', draft: 'Go', status: 'delivered', deliveredAt: 5, createdAt: 1, confidence: 0.5 }]));
  const migrated = new Brain({ registry: reg, state: { proactive: {} }, saveState: () => {}, home: oldHome, judge: async () => ({}), context: async () => ({}) });
  const o1 = migrated.find('o1');
  check('the first brain\'s suggestions come in as moments (delivered → shown, body → why)', o1?.status === 'shown' && o1.why === 'Why' && o1.shownAt === 5 && o1.action === 'send', JSON.stringify(o1));
}

// ---- a server of its own -------------------------------------------------------------------------------------------

let server = null;
const api = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
};

async function startServer(config = {}) {
  fs.writeFileSync(path.join(SERVER_HOME, 'config.json'), JSON.stringify({ port: PORT, ...config }));
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.ORBIT_PARENT_PID;
  const log = fs.openSync(path.join(SANDBOX, 'server.log'), 'a');
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, ORBIT_HOME: SERVER_HOME, ORBIT_CONTEXTS_FILE: CTX_FILE, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: FAKE, ORBIT_CODEX_BIN: '/usr/bin/false' },
    stdio: ['ignore', log, log],
  });
  if (!(await waitFor(async () => (await api('GET', '/api/health').catch(() => ({}))).status === 200, 15000, 200))) throw new Error('server did not start');
}
async function stopServer() {
  if (!server) return;
  server.kill('SIGTERM');
  await waitFor(() => server.exitCode !== null, 5000);
  server = null;
}

async function serverChecks() {
  await startServer({ features: { proactive: false } });
  const offGet = await api('GET', '/api/proactive');
  const offPut = await api('PUT', '/api/proactive/level', { spaceId: 'bdemo', level: 'light' });
  check('a server that has it off: every /api/proactive route answers 404 feature_off', offGet.status === 404 && offGet.data.error === 'feature_off' && offPut.status === 404, JSON.stringify([offGet.status, offPut.status]));
  await stopServer();

  await startServer({ features: { proactive: true } });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/events`);
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(String(d))); } catch {} });
  await new Promise((r) => ws.once('open', r));
  const first = await api('GET', '/api/proactive');
  check('GET /api/proactive: off everywhere at first, quiet 22–9, no moments, nothing looked at today',
    first.status === 200 && !Object.keys(first.data.spaces).length && !Object.keys(first.data.projects).length && first.data.quiet.from === 22 && first.data.moments.length === 0 && first.data.today.spaces && Array.isArray(first.data.looking), JSON.stringify(first.data));
  const bad = await api('PUT', '/api/proactive/level', { spaceId: 'bdemo', level: 'loud' });
  const put = await api('PUT', '/api/proactive/level', { spaceId: 'bdemo', level: 'high' });
  const frame = await waitFor(() => frames.find((f) => f.type === 'proactive' && f.proactive?.spaces?.bdemo === 'high'), 2000);
  check('PUT /api/proactive/level: kept in state.json, every window gets a `proactive` frame with the whole picture; a wrong level → 400',
    bad.status === 400 && bad.data.error === 'bad_level' && put.data.spaces.bdemo === 'high'
    && JSON.parse(fs.readFileSync(path.join(SERVER_HOME, 'state.json'), 'utf8')).proactive.spaces.bdemo === 'high' && !!frame && Array.isArray(frame.proactive.moments), JSON.stringify(put.data));
  const quietPut = await api('PUT', '/api/proactive/quiet', { quiet: { from: 23, to: 7 } });
  const quietBad = await api('PUT', '/api/proactive/quiet', { quiet: { from: 25, to: 7 } });
  check('PUT /api/proactive/quiet: kept; a wrong hour → 400 bad_quiet', quietPut.data.quiet.from === 23 && quietBad.status === 400 && quietBad.data.error === 'bad_quiet');
  await api('PUT', '/api/proactive/quiet', { quiet: null });
  const noSpace = await api('POST', '/api/proactive/run', { spaceId: 'nope' });
  const run = await api('POST', '/api/proactive/run', { spaceId: 'bdemo' });
  const mo = run.data?.moments?.[0];
  const call = JSON.parse(fs.readFileSync(CALLS, 'utf8').trim().split('\n').pop());
  const has = (...xs) => xs.every((x) => call.args.includes(x));
  check('the judge\'s command: haiku, structured output, no session saved, no tools, no MCP, every hook off, in its own folder; told the kinds High allows',
    has('-p', '--model', 'haiku', '--json-schema', '--no-session-persistence', '--strict-mcp-config', '--tools') && call.args[call.args.indexOf('--settings') + 1] === '{"disableAllHooks":true}'
    && call.cwd.endsWith(path.join('brain', 'judge')) && call.promptStart.startsWith('You are the proactive layer of Real') && call.kinds === 'owed, unfinished, next_step, idea', JSON.stringify(call).slice(0, 300));
  check('POST /api/proactive/run: an unknown Space → 400; a look returns the idea for project alpha, shown, with its cost and model',
    noSpace.status === 400 && mo && mo.kind === 'idea' && mo.projectId === 'alpha' && mo.agentId === null && mo.action === 'new_chat' && mo.status === 'shown' && run.data.costUsd === 0.0042 && run.data.model === 'claude-haiku-test', JSON.stringify(run.data).slice(-400));
  const snap = await api('GET', '/api/proactive');
  check('the day\'s looks and cost are in the picture', snap.data.today.spaces.bdemo.looks === 1 && snap.data.today.spaces.bdemo.costUsd === 0.0042, JSON.stringify(snap.data.today));
  const seen = await api('POST', `/api/proactive/moments/${mo.id}/seen`);
  const yes = await api('POST', `/api/proactive/moments/${mo.id}/yes`, {});
  const waits = (await api('GET', '/api/proactive')).data.moments.find((x) => x.id === mo.id);
  check('Yes on an idea: the New chat form in its project with the draft, nothing created; the idea still waits (Cancel in the form keeps it)',
    seen.data.seenAt > 0 && yes.data.action === 'new_chat' && yes.data.projectId === 'alpha' && yes.data.draft.startsWith('Try a slower retry') && yes.data.name === 'Try the slower retry in alpha' && yes.data.moment.status === 'shown' && waits?.status === 'shown', JSON.stringify(yes.data).slice(0, 200));
  const taken = await api('POST', `/api/proactive/moments/${mo.id}/yes`, { started: 'c0ffee00-new-chat' });
  check('the idea is taken once its chat starts, and that chat is where its rating is asked',
    taken.data.moment.status === 'accepted' && taken.data.moment.answer === 'new_chat' && taken.data.moment.agentId === 'c0ffee00-new-chat', JSON.stringify(taken.data.moment).slice(0, 200));
  const twice = await api('POST', `/api/proactive/moments/${mo.id}/yes`, {});
  const later = await api('POST', `/api/proactive/moments/${mo.id}/later`, {});
  check('an answered moment: Yes and Later again → 409 answered', twice.status === 409 && twice.data.error === 'answered' && later.status === 409);
  const rate = await api('POST', `/api/proactive/moments/${mo.id}/feedback`, { rating: 5, comment: 'Good one' });
  const closed = await api('POST', `/api/proactive/moments/${mo.id}/closed`);
  const no = await api('POST', `/api/proactive/moments/${mo.id}/no`, { reason: 'nope' });
  check('a rating kept; closing its notification after the answer changes nothing; No with an unknown reason → 400', rate.data.rating === 5 && closed.data.status === 'accepted' && no.status === 400 && no.data.error === 'bad_reason');
  const missing = await api('POST', '/api/proactive/moments/nope/yes');
  check('an unknown moment → 404 not_found', missing.status === 404 && missing.data.error === 'not_found');
  const log = fs.readFileSync(path.join(SERVER_HOME, 'brain', 'log.jsonl'), 'utf8');
  check('the server writes the decisions to ORBIT_HOME/brain/log.jsonl', log.includes('"type":"judge"') && log.includes('"costUsd":0.0042'));
  ws.close();
  await stopServer();
}

try {
  await unitChecks();
  await serverChecks();
} catch (e) {
  check('no exception', false, e.stack);
} finally {
  await stopServer();
}
const passed = results.filter(Boolean).length;
console.log(`\nbrain: ${passed}/${results.length}`);
if (passed === results.length) fs.rmSync(SANDBOX, { recursive: true, force: true });
process.exit(passed === results.length ? 0 : 1);
