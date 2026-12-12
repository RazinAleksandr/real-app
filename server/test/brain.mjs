#!/usr/bin/env node
// The proactive brain (lib/brain.js), without a model call. First its pieces (detector, gate, learning, levels) and
// the Brain with a stand-in judge and registry; then a server of its own on SMOKE_BRAIN_PORT with a stand-in `claude`:
// the feature flag (off → 404), levels, a run, the suggestion event, the click, dismiss and a rating, and the judge's
// command line (haiku, no session, no tools, every hook off). Everything lives in .sandbox/brain; the user's chats,
// notes and accounts are never touched.
//
//   node test/brain.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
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
// A stand-in claude: signed in; the judge's call (-p with a schema) records its arguments and suggests one idea.
import fs from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, email: 'dev@example.com' })); process.exit(0); }
if (args[0] === 'agents') { process.stdout.write('[]'); process.exit(0); }
if (!args.includes('-p') || !args.includes('--json-schema')) process.exit(1);
let prompt = '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(CALLS)}, JSON.stringify({ args, cwd: process.cwd(), promptStart: prompt.slice(0, 200) }) + '\\n');
  const out = { suggestions: [{ kind: 'idea', chat: null, project: 'alpha', title: 'Try the slower retry in alpha', body: 'The last run timed out twice', evidence: 'timed out', draft: 'Try a slower retry and tell me if the timeouts stop.', confidence: 0.6 }], silent_reason: 'Nothing else is new.' };
  process.stdout.write(JSON.stringify({ type: 'result', structured_output: out, total_cost_usd: 0.0042, duration_ms: 12, modelUsage: { 'claude-haiku-test': {} } }));
});
`);
fs.chmodSync(FAKE, 0o755);

// ---- pieces --------------------------------------------------------------------------------------------------------

async function unitChecks() {
  process.env.ORBIT_HOME = UNIT_HOME;
  const B = await import('../lib/brain.js');
  const { Brain, detect, gate, levelOf, learn, decayed, reward, sampleBeta, inQuietHours, bindSuggestions, buildPrompt } = B;
  const levels = { spaces: { acme: 'light' }, projects: { 'acme/api': 'medium', 'acme/web': 'off' } };
  check('levels: a project\'s own level wins, else its Space\'s, else off', levelOf(levels, 'acme', 'api') === 'medium' && levelOf(levels, 'acme', 'web') === 'off'
    && levelOf(levels, 'acme', 'docs') === 'light' && levelOf(levels, 'acme', null) === 'light' && levelOf(levels, 'other', 'x') === 'off');

  const now = Date.UTC(2026, 11, 10, 12);
  const chat = (o) => ({ id: `${o.n}0000000-0000-4000-8000-000000000000`, short: `${o.n}0000000`, name: o.n, spaceId: 'acme', projectId: 'api', status: 'idle', lastActive: now - 3600e3, archived: false, ...o });
  const agents = [
    chat({ n: 'a', status: 'needs_input', lastActive: now - 20 * 60e3 }),
    chat({ n: 'b', status: 'needs_input', lastActive: now - 5 * 60e3 }),
    chat({ n: 'c', status: 'failed' }),
    chat({ n: 'd', projectId: 'web', status: 'failed' }),
    chat({ n: 'e', status: 'idle' }),
    chat({ n: 'f', status: 'needs_input', lastActive: now - 3600e3, archived: true }),
  ];
  const done = new Map([[agents[4].id, { at: now - 60e3, workedMs: 5 * 60e3 }]]);
  const sig = detect(agents, { levels, now, done });
  check('detector: waiting ≥ 15 min, failed and a finished turn of real work, only where the brain is on, never archived',
    sig.map((s) => `${s.name}:${s.signal}`).sort().join(',') === 'a:waiting,c:failed,e:finished', sig.map((s) => `${s.name}:${s.signal}`).join(','));

  const base = { id: 's1', spaceId: 'acme', projectId: 'api', kind: 'unfinished', agentId: agents[4].id, key: `unfinished:${agents[4].id}`, createdAt: now, confidence: 0.5 };
  const noon = new Date(2026, 11, 10, 12).getTime();
  const night = new Date(2026, 11, 10, 23).getTime();
  const g = (s, o = {}) => gate({ ...base, ...s }, { levels, agent: agents[4], now: noon, ...o });
  check('gate: delivers a fresh suggestion in the day', g({ createdAt: noon }).decision === 'deliver');
  check('gate: quiet hours (22–9) wait for the morning', g({ createdAt: night }, { now: night }).reason === 'quiet_hours' && inQuietHours(new Date(2026, 0, 1, 8).getTime()) && !inQuietHours(new Date(2026, 0, 1, 9).getTime()));
  check('gate: a kind the level does not have is dropped (light has no next_step)', gate({ ...base, projectId: 'docs', kind: 'next_step', createdAt: noon }, { levels, agent: { ...agents[4], projectId: 'docs' }, now: noon }).reason === 'kind_not_in_light');
  check('gate: a project switched off drops it', g({ projectId: 'web', createdAt: noon }).reason === 'level_off');
  check('gate: a working target chat is not interrupted', g({ createdAt: noon }, { agent: { ...agents[4], status: 'working' } }).reason === 'chat_working');
  check('gate: over 80 % of the 5-hour window it stays silent', g({ createdAt: noon }, { usedPct: 91 }).reason === 'budget_91pct');
  check('gate: older than 3 days is stale', g({ createdAt: noon - 4 * 86400e3 }).reason === 'expired');
  const hist = (o) => [{ ...base, id: 'old', ...o }];
  check('gate: the same suggestion within 3 days is a repeat', g({ createdAt: noon }, { history: hist({ status: 'delivered', deliveredAt: noon - 86400e3 }) }).reason === 'repeat');
  check('gate: after "no" it does not come back for two weeks', g({ createdAt: noon }, { history: hist({ status: 'dismissed', dismissedAt: noon - 5 * 86400e3 }) }).reason === 'dismissed_before');
  const deliveredToday = (n, gapH) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, key: `k${i}`, spaceId: 'acme', status: 'delivered', deliveredAt: noon - (gapH + i) * 3600e3, createdAt: noon - 86400e3 }));
  check('gate: the daily cap of the level (medium: 3) waits', g({ createdAt: noon }, { history: deliveredToday(3, 0.1).map((h, i) => ({ ...h, deliveredAt: new Date(2026, 11, 10, 9 + i).getTime() })) }).reason === 'daily_cap');
  check('gate: the gap since the last one (medium: 2 h) waits', g({ createdAt: noon }, { history: deliveredToday(1, 1) }).reason === 'gap' && g({ createdAt: noon }, { history: deliveredToday(1, 2.5) }).decision === 'deliver');
  check('gate: a kind the reactions taught is useless is not shown', g({ createdAt: noon }, { sample: () => 0.1 }).reason === 'learned_not_useful');

  let e = null;
  for (let i = 0; i < 6; i++) e = learn(e, reward('dismissed'), now);
  const bad = e.a / (e.a + e.b);
  e = learn(null, reward(null, 5), now);
  check('learning: "no" lowers usefulness, a 5 raises it; a 2–3 is half', bad < 0.3 && e.a / (e.a + e.b) > 0.5 && reward(null, 3) === 0.5 && reward(null, 1) === 0 && reward('opened') === 1 && reward('delivered') === null, `${bad.toFixed(2)}`);
  const faded = decayed({ a: 3, b: 15, at: now }, now + 21 * 86400e3);
  check('learning: what was learned fades toward the prior (half in 3 weeks)', Math.abs(faded.b - 9) < 0.01 && Math.abs(faded.a - 3) < 0.01, JSON.stringify(faded));
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const draws = Array.from({ length: 4000 }, () => sampleBeta(3, 9, rand));
  const mean = draws.reduce((x, y) => x + y, 0) / draws.length;
  check('Beta sampling has the right mean (3/12)', Math.abs(mean - 0.25) < 0.02, mean.toFixed(3));

  const bound = bindSuggestions({ suggestions: [
    { kind: 'unfinished', chat: 'e0000000', project: 'x', title: 'Finish e', body: 'b', evidence: 'q', draft: 'Go on', confidence: 0.7 },
    { kind: 'owed', chat: 'zzzzzzzz', project: null, title: 'Unknown chat', body: '', evidence: '', draft: 'x', confidence: 0.9 },
    { kind: 'idea', chat: 'e0000000', project: 'api', title: 'Idea', body: '', evidence: '', draft: 'Try it', confidence: 0.4 },
    { kind: 'idea', chat: null, project: 'nope', title: 'Idea 2', body: '', evidence: '', draft: 'Try it', confidence: 0.4 },
  ] }, { space: { id: 'acme' }, chats: [{ agent: agents[4], messages: [] }], projectIds: ['api'], now });
  check('the judge\'s answer: at most 3 read; bound to known chats; an unknown chat is dropped; an idea never targets a chat',
    bound.length === 2 && bound[0].agentId === agents[4].id && bound[0].projectId === 'api' && bound[1].agentId === null && bound[1].projectId === 'api', JSON.stringify(bound.map((b) => [b.kind, b.agentId, b.projectId])));
  const general = bindSuggestions({ suggestions: [{ kind: 'idea', chat: null, project: 'nope', title: 'Idea 2', body: '', evidence: '', draft: 'Try it', confidence: 0.4 }] }, { space: { id: 'acme' }, chats: [], projectIds: ['api'], now });
  check('an idea for an unknown project goes to the Space\'s General', general.length === 1 && general[0].projectId === null);
  const prompt = buildPrompt({ space: { id: 'acme', title: 'Acme' }, chats: [{ agent: { ...agents[4], branchOf: 'aaaa1111' }, messages: [{ role: 'user', text: 'fix the retry' }, { role: 'assistant', text: 'Fixed, not verified yet.' }] }],
    signals: [{ signal: 'finished', agentId: agents[4].id, name: 'e' }], facts: [{ projectId: 'api', branch: 'main', dirty: 2, commits: ['Retry slower'] }], notes: [{ title: 'Retry', text: 'check retries', projectId: 'api' }],
    recent: [{ createdAt: now, kind: 'owed', title: 'Old one', status: 'dismissed' }], profile: '- no articles please', now });
  check('the judge\'s prompt: signals, chats with status and continuation, git facts, notes, its own recent suggestions, the user\'s words; never answer for the user',
    ['finished: chat e0000000', 'continues aaaa1111', 'agent\'s last reply (end): Fixed, not verified yet.', 'branch main, 2 uncommitted', 'Retry slower', '[api] Retry: check retries', 'owed "Old one" → dismissed', '- no articles please', 'never answer or decide for them', 'Zero suggestions is a good'].every((x) => prompt.includes(x)), prompt.slice(0, 200));

  // the Brain with a stand-in registry and judge
  const reg = Object.assign(new (await import('node:events')).EventEmitter(), {
    agents: [chat({ n: 'g', status: 'idle', lastActive: Date.now() - 3600e3 })],
    list({ space } = {}) { return this.agents.filter((a) => !space || a.spaceId === space); },
    get(id) { return this.agents.find((a) => a.id === id) || null; },
  });
  const state = { proactive: { spaces: {}, projects: {} } };
  let judged = 0;
  const brain = new Brain({
    registry: reg, state, saveState: () => {}, home: UNIT_HOME, random: () => 0.5,
    now: () => new Date(2026, 11, 10, 12).getTime(),
    judge: async ({ prompt }) => {
      judged++;
      return { out: { suggestions: [{ kind: 'unfinished', chat: 'g0000000', project: 'api', title: 'Finish g', body: 'It stopped', evidence: 'stopped', draft: 'Finish it', confidence: 0.6 }], silent_reason: 'rest is fine' }, model: 'stub', costUsd: 0.005, ms: 3, prompt };
    },
    context: async (spaceId, inScope) => ({ space: { title: 'Acme' }, chats: inScope.map((a) => ({ agent: a, messages: [] })), facts: [], notes: [], projectIds: ['api'] }),
  });
  const events = [];
  brain.on('suggestion', (s) => events.push(s));
  const off = await brain.run('acme', { signals: [] });
  check('a Space where the brain is off: no judge call', off.skipped === 'nothing_on' && judged === 0);
  brain.setLevel({ spaceId: 'acme', projectId: 'api', level: 'light' });
  let threw = null;
  try { brain.setLevel({ spaceId: 'acme', level: 'high' }); } catch (err) { threw = err; }
  check('levels: off, light and medium only', threw?.status === 400 && threw.body?.error === 'bad_level' && state.proactive.projects['acme/api'] === 'light');
  const r1 = await brain.run('acme', { signals: [{ key: 'k', signal: 'finished', agentId: reg.agents[0].id, name: 'g' }] });
  check('a run: one judge call, the suggestion passes the gate and is delivered as an event', judged === 1 && r1.suggestions.length === 1 && r1.suggestions[0].status === 'delivered' && events.length === 1 && events[0].draft === 'Finish it', JSON.stringify(r1).slice(0, 200));
  const r2 = await brain.run('acme', {});
  check('a second run within 20 min is skipped (one judge per Space, not too often)', r2.skipped === 'judge_gap' && judged === 1);
  const opened = brain.open(events[0].id);
  check('the click: open that chat with the draft, nothing sent; the outcome is "opened" and teaches "useful"', opened.action === 'chat' && opened.agentId === reg.agents[0].id && opened.draft === 'Finish it' && brain.find(events[0].id).status === 'opened' && brain.learning['acme/unfinished'].a === 4, JSON.stringify(opened).slice(0, 160));
  brain.feedback(events[0].id, { rating: 1, comment: 'Not when the chat is a scratch one' });
  check('a rating 0–5 and a comment: kept on the suggestion; the comment goes to the Space\'s profile the judge reads',
    brain.find(events[0].id).rating === 1 && brain.profile('acme').includes('Not when the chat is a scratch one'));
  let bad5 = null;
  try { brain.feedback(events[0].id, { rating: 7 }); } catch (err) { bad5 = err; }
  check('a rating outside 0–5 → 400 bad_rating', bad5?.body?.error === 'bad_rating');
  check('a notification closed unopened is a weak "not now" (0.25), not a "no"', reward('closed') === 0.25 && reward('ignored') === 0);
  const logLines = fs.readFileSync(path.join(UNIT_HOME, 'brain', 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const types = new Set(logLines.map((l) => l.type));
  check('the log says why: level, skip, judge (cost, silent reason), gate, outcome, feedback',
    ['level', 'skip', 'judge', 'gate', 'outcome', 'feedback'].every((t) => types.has(t)) && logLines.find((l) => l.type === 'judge').costUsd === 0.005 && logLines.find((l) => l.type === 'judge').silentReason === 'rest is fine', [...types].join(','));
  check('suggestions and learning are kept in ORBIT_HOME/brain', fs.existsSync(path.join(UNIT_HOME, 'brain', 'suggestions.json')) && fs.existsSync(path.join(UNIT_HOME, 'brain', 'learning.json')));
  brain.stop();
}

// ---- a server of its own -------------------------------------------------------------------------------------------

let server = null;
const api = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
};

async function startServer(features) {
  fs.writeFileSync(path.join(SERVER_HOME, 'config.json'), JSON.stringify({ port: PORT, features }));
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.ORBIT_PARENT_PID;
  const log = fs.openSync(path.join(SANDBOX, 'server.log'), 'a');
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, ORBIT_HOME: SERVER_HOME, ORBIT_CONTEXTS_FILE: CTX_FILE, ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: FAKE, ORBIT_CODEX_BIN: '/usr/bin/false' },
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
  await startServer({});
  const health = await api('GET', '/api/health');
  const offGet = await api('GET', '/api/proactive');
  const offPut = await api('PUT', '/api/proactive/level', { spaceId: 'bdemo', level: 'light' });
  check('flag off (the default): health says proactive false; every /api/proactive route answers 404 feature_off',
    health.data.features.proactive === false && offGet.status === 404 && offGet.data.error === 'feature_off' && offPut.status === 404, JSON.stringify([health.data.features, offGet.status, offPut.status]));
  await stopServer();

  await startServer({ proactive: true });
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/events`);
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(String(d))); } catch {} });
  await new Promise((r) => ws.once('open', r));
  check('flag on: health says proactive true', (await api('GET', '/api/health')).data.features.proactive === true);
  const bad = await api('PUT', '/api/proactive/level', { spaceId: 'bdemo', level: 'loud' });
  const put = await api('PUT', '/api/proactive/level', { spaceId: 'bdemo', projectId: 'alpha', level: 'medium' });
  check('PUT /api/proactive/level: a project\'s level is kept in state.json and broadcast; a wrong level → 400',
    bad.status === 400 && bad.data.error === 'bad_level' && put.data.levels.projects['bdemo/alpha'] === 'medium'
    && JSON.parse(fs.readFileSync(path.join(SERVER_HOME, 'state.json'), 'utf8')).proactive.projects['bdemo/alpha'] === 'medium'
    && !!(await waitFor(() => frames.find((f) => f.type === 'proactive'), 2000)), JSON.stringify(put.data));
  const noSpace = await api('POST', '/api/proactive/run', { spaceId: 'nope' });
  const run = await api('POST', '/api/proactive/run', { spaceId: 'bdemo' });
  const sug = run.data?.suggestions?.[0];
  const call = JSON.parse(fs.readFileSync(CALLS, 'utf8').trim().split('\n').pop());
  const has = (...xs) => xs.every((x) => call.args.includes(x));
  check('the judge\'s command: haiku, structured output, no session saved, no tools, no MCP, every hook off, in its own folder',
    has('-p', '--model', 'haiku', '--json-schema', '--no-session-persistence', '--strict-mcp-config', '--tools') && call.args[call.args.indexOf('--settings') + 1] === '{"disableAllHooks":true}'
    && call.cwd.endsWith(path.join('brain', 'judge')) && call.promptStart.startsWith('You are the proactive layer of Real'), JSON.stringify(call).slice(0, 300));
  const quiet = new Date().getHours() >= 22 || new Date().getHours() < 9;
  check('POST /api/proactive/run: an unknown Space → 400; a run returns the idea for project alpha, its cost and the model; delivered (or waiting in quiet hours)',
    noSpace.status === 400 && sug && sug.kind === 'idea' && sug.projectId === 'alpha' && sug.agentId === null && run.data.costUsd === 0.0042 && run.data.model === 'claude-haiku-test'
    && (quiet ? sug.waiting === 'quiet_hours' : sug.status === 'delivered'), JSON.stringify(run.data).slice(-400));
  if (!quiet) check('a delivered suggestion is broadcast as {type:"suggestion"}', !!(await waitFor(() => frames.find((f) => f.type === 'suggestion' && f.suggestion.id === sug.id), 2000)));
  const open = await api('POST', `/api/proactive/suggestions/${sug.id}/open`);
  check('the click on an idea: the New chat form in its project with the draft, nothing created',
    open.data.action === 'new_chat' && open.data.projectId === 'alpha' && open.data.draft.startsWith('Try a slower retry') && open.data.name === 'Try the slower retry in alpha', JSON.stringify(open.data).slice(0, 200));
  const closed = await api('POST', `/api/proactive/suggestions/${sug.id}/close`);
  check('closed after it was opened: stays opened (closing a notification only counts while unopened)', closed.data.status === 'opened', JSON.stringify(closed.data));
  const rate = await api('POST', `/api/proactive/suggestions/${sug.id}/feedback`, { rating: 5, comment: 'Good one' });
  const dis = await api('POST', `/api/proactive/suggestions/${sug.id}/dismiss`, {});
  const list = await api('GET', '/api/proactive?space=bdemo');
  check('feedback and dismiss: kept; GET /api/proactive lists levels, suggestions and what was learned',
    rate.data.rating === 5 && dis.data.status === 'dismissed' && list.data.suggestions[0].id === sug.id && list.data.levels.projects['bdemo/alpha'] === 'medium' && 'bdemo/idea' in list.data.learned, JSON.stringify(list.data).slice(0, 300));
  const missing = await api('POST', '/api/proactive/suggestions/nope/open');
  check('an unknown suggestion → 404 not_found', missing.status === 404 && missing.data.error === 'not_found');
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
