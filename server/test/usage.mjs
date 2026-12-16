#!/usr/bin/env node
// The Usage page's server side, without a server or a real account: transcripts and rollouts in a scratch folder,
// a stand-in `claude` that answers get_usage (and, for the sign-in states of lib/accounts.js, `auth status`).
//   node test/usage.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const results = [];
function check(name, ok, evidence = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-usage-'));
const USER = path.join(T, 'user'); // the home folder of the sign-in checks at the end
const LOGINS = path.join(T, 'fake-logins.cjs');
Object.assign(process.env, {
  HOME: USER, USERPROFILE: USER, ORBIT_HOME: path.join(T, 'home'), ORBIT_CONTEXTS_FILE: path.join(T, 'contexts.json'),
  ORBIT_CLAUDE_BIN: LOGINS, ORBIT_CODEX_BIN: path.join(T, 'no-codex'),
  ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(USER, '.claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(USER, '.codex-accounts'),
});
const { Usage, dayKey, parseAntigravityUsage } = await import('../lib/usage.js');
const { claudeAccountsNow, claudeStateFile } = await import('../lib/accounts.js');

const quota = parseAntigravityUsage({ command: { data: { groups: [
  { name: 'Gemini', buckets: [{ remaining_fraction: 0, window: 'daily' }, { remaining_fraction: 1, window: 'weekly' }, { remaining_fraction: null }] },
] } } });
check('Google quota is shown as used, ignoring unknown values', quota.available && quota.more.length === 2
  && quota.more[0].pct === 100 && quota.more[1].pct === 0 && !parseAntigravityUsage({}).available);

// The server keys its cache by the resolved path; on Windows that also expands 8.3 names (RUNNER~1).
const realpath = process.platform === 'win32' ? fs.realpathSync.native : fs.realpathSync;
const claudeDir = path.join(T, 'claude');
const projects = path.join(claudeDir, 'projects', '-Users-dev-acme');
const codexHome = path.join(T, 'codex');
const rollouts = path.join(codexHome, 'sessions', '2026', '01', '01');
fs.mkdirSync(projects, { recursive: true });
fs.mkdirSync(path.join(projects, 'sess-1', 'subagents'), { recursive: true });
fs.mkdirSync(rollouts, { recursive: true });

const now = Date.now();
const iso = (t) => new Date(t).toISOString();
const asst = (id, model, usage, t = now) => JSON.stringify({ type: 'assistant', timestamp: iso(t), message: { id, model, usage, content: [] } });
const transcript = path.join(projects, 'sess-1.jsonl');
fs.writeFileSync(transcript, [
  JSON.stringify({ type: 'user', cwd: '/Users/dev/acme', timestamp: iso(now), message: { role: 'user', content: 'hi' } }),
  // one message in two lines (two content blocks): counted once, with the final output count
  asst('m1', 'claude-test', { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0 }),
  asst('m1', 'claude-test', { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0 }),
  asst('m2', 'claude-test-20260101', { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 100000, cache_creation_input_tokens: 3000,
    cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 1000 } }),
  asst('m3', '<synthetic>', { input_tokens: 0, output_tokens: 0 }),
  asst('m0', 'claude-test', { input_tokens: 5000, output_tokens: 5000 }, now - 3 * 86400e3), // 3 days ago: week only
  '',
].join('\n'));
fs.writeFileSync(path.join(projects, 'sess-1', 'subagents', 'agent-1.jsonl'), `${asst('s1', 'claude-unknown', { input_tokens: 7, output_tokens: 3 })}\n`);
const pricesFile = path.join(T, '.claude.json');
fs.writeFileSync(pricesFile, JSON.stringify({ additionalModelCostsCache: {
  'claude-test': { inputTokens: 2, outputTokens: 10, promptCacheWriteTokens: 2.5, promptCacheWrite1hTokens: 4, promptCacheReadTokens: 0.2 },
} }));

const rollout = path.join(rollouts, 'rollout-2026-01-01T00-00-00-abc.jsonl');
const tc = (total, t, rl) => JSON.stringify({ type: 'event_msg', timestamp: iso(t), payload: { type: 'token_count', info: total ? { total_token_usage: total, last_token_usage: total } : null, rate_limits: rl } });
fs.writeFileSync(rollout, [
  JSON.stringify({ type: 'turn_context', timestamp: iso(now), payload: { model: 'gpt-test' } }),
  tc({ input_tokens: 100, cached_input_tokens: 20, output_tokens: 10 }, now - 60e3, null),
  tc({ input_tokens: 300, cached_input_tokens: 50, output_tokens: 30 }, now - 30e3, {
    primary: { used_percent: 40, window_minutes: 300, resets_at: Math.floor((now + 3600e3) / 1000) },
    secondary: { used_percent: 10, window_minutes: 10080, resets_at: Math.floor((now - 60e3) / 1000) }, // reset since
    plan_type: 'plus',
  }),
  tc(null, now - 20e3, null),
  '',
].join('\n'));

// A stand-in claude: checks it runs without user settings or a saved session, then answers get_usage.
const FAKE = path.join(T, 'fake-claude.cjs');
fs.writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2).join(' ');
fs.appendFileSync(${JSON.stringify(path.join(T, 'probe.log'))}, args + ' cfg=' + (process.env.CLAUDE_CONFIG_DIR || '') + '\\n');
if (process.env.CLAUDE_CONFIG_DIR && process.env.CLAUDE_CONFIG_DIR.endsWith('broken')) { console.error('boom'); process.exit(3); }
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  const line = buf.split('\\n')[0];
  if (!buf.includes('\\n')) return;
  const req = JSON.parse(line);
  const resp = { subscription_type: 'max', rate_limits_available: true, rate_limits: {
    five_hour: { utilization: 13, utilization_precise: 12.6, resets_at: '2030-01-01T10:00:00Z' },
    seven_day: { utilization: 21, utilization_precise: 20.4, resets_at: '2030-01-05T10:00:00Z' },
    limits: [{ kind: 'weekly_scoped', percent: 3, percent_precise: 2.5, resets_at: '2030-01-05T10:00:00Z', scope: { model: { display_name: 'Opus' } } }] } };
  process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init' }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: req.request_id, response: resp } }) + '\\n');
});
process.stdin.on('end', () => process.exit(0));
`);
fs.chmodSync(FAKE, 0o755);

const accounts = [
  { id: 'acme', label: 'Acme', configDir: claudeDir, loggedIn: true, spaces: ['acme'] },
  { id: 'out', label: 'Signed out', configDir: path.join(T, 'out'), loggedIn: false, spaces: [] },
  { id: 'broken', label: 'Broken', configDir: path.join(T, 'broken'), loggedIn: true, spaces: [] },
];
const cacheFile = path.join(T, 'home', 'usage-cache.json');
const make = () => new Usage({
  claudeAccounts: () => accounts,
  codexAccounts: () => [{ id: 'codex', label: 'dev@personal.example', configDir: codexHome, loggedIn: true, spaces: [] }],
  claudeProjectsDir: (dir) => path.join(dir, 'projects'),
  claudePricesFile: (dir) => (dir === claudeDir ? pricesFile : path.join(dir, '.claude.json')),
  codexSessionsDir: (home) => path.join(home, 'sessions'),
  claudeEnv: (dir) => ({ ...process.env, CLAUDE_CONFIG_DIR: dir }),
  claudeBin: FAKE,
  probeDir: path.join(T, 'probe'),
  cacheFile,
  accountOfClaudeFile: ({ sessionId }) => (sessionId === 'sess-1' ? 'acme' : 'nobody'), // a subagent counts for its chat
});

try {
  const u = make();
  const r = await u.report();
  const acme = r.accounts.find((a) => a.id === 'acme');
  // m1: 1000 in × 2 + 500 out × 10 = 7000; m2: 10×2 + 100×10 + 2000×2.5 + 1000×4 + 100000×0.2 = 30020 (per million)
  const todayCost = (7000 + 30020) / 1e6;
  check('Claude: one message written in several lines counts once, with its final output; <synthetic> is skipped',
    Math.abs(acme.today.cost - todayCost) < 1e-9, `${acme.today.cost} vs ${todayCost}`);
  check('… a dated model id uses its base price; a model without a price is counted apart (subagent transcripts too)',
    acme.today.unpricedTokens === 10 && acme.today.models.some((m) => m.model === 'claude-test-20260101' && m.cost > 0), JSON.stringify(acme.today.models));
  check('… the chat\'s folder is read for the account lookup', u.cache.files[realpath(transcript)]?.cwd === '/Users/dev/acme');
  check('… the week includes earlier days, today does not', Math.abs(acme.week.cost - (todayCost + (5000 * 2 + 5000 * 10) / 1e6)) < 1e-9, `${acme.week.cost}`);
  check('Claude limits from get_usage: 5 hours, week and a model-scoped week; plan',
    acme.limits.fiveHour?.pct === 12.6 && acme.limits.week?.pct === 20.4 && acme.limits.more[0]?.label === 'Opus this week' && acme.plan === 'max',
    JSON.stringify(acme.limits));
  const log = fs.readFileSync(path.join(T, 'probe.log'), 'utf8');
  check('… asked without user settings, MCP servers or a saved session, with the account\'s config dir',
    /--setting-sources project/.test(log) && /--no-session-persistence/.test(log) && /--strict-mcp-config/.test(log) && log.includes(`cfg=${claudeDir}`),
    log.split('\n')[0]);
  const out = r.accounts.find((a) => a.id === 'out');
  const broken = r.accounts.find((a) => a.id === 'broken');
  check('… a signed-out account is not asked; a failing one says why', out.limits.signedOut === true && !log.includes(`cfg=${path.join(T, 'out')}`)
    && /exited \(3\)/.test(broken.limits.error || ''), `${JSON.stringify(out.limits)} ${broken.limits.error}`);
  const cx = r.accounts.find((a) => a.id === 'codex');
  check('Codex: tokens are the growth of the session total (input 300 + output 30); the model from turn_context',
    cx.today.tokens === 330 && cx.today.cached === 50 && cx.today.models[0]?.model === 'gpt-test', JSON.stringify(cx.today));
  check('… limits of the last turn: 5 hours 40%; a week that has reset since shows 0', cx.limits.fiveHour?.pct === 40 && cx.limits.week?.pct === 0
    && cx.limits.week.resetsAt === null && cx.plan === 'plus' && cx.limits.source === 'last turn', JSON.stringify(cx.limits));

  // Appended lines are read on the next refresh, a half-written line only once it is complete.
  const sizeBefore = fs.statSync(transcript).size;
  const half = asst('m4', 'claude-test', { input_tokens: 1000000, output_tokens: 0 });
  fs.appendFileSync(transcript, half.slice(0, 40));
  const r2 = await u.report({ refresh: true });
  check('a half-written line is left for later', Math.abs(r2.accounts[0].today.cost - todayCost) < 1e-9, `${r2.accounts[0].today.cost}`);
  fs.appendFileSync(transcript, `${half.slice(40)}\n`);
  const r3 = await u.report({ refresh: true });
  check('… and counted once complete (only the new bytes are read)', Math.abs(r3.accounts[0].today.cost - (todayCost + 2)) < 1e-9
    && u.cache.files[realpath(transcript)].offset > sizeBefore, `${r3.accounts[0].today.cost}`);

  // A new server reads nothing it has read before: totals come from usage-cache.json.
  const again = make();
  await again.report();
  const entry = again.cache.files[realpath(transcript)];
  check('the totals are kept in usage-cache.json: a restart reads no file again', entry && entry.offset === fs.statSync(transcript).size
    && Math.abs((await again.report()).accounts[0].today.cost - (todayCost + 2)) < 1e-9, `${entry?.offset}/${fs.statSync(transcript).size}`);
  const cached = fs.readFileSync(cacheFile, 'utf8');
  check('… which holds counts only, no message text', !cached.includes('"content"') && !cached.includes('"role"'), `${cached.length} bytes`);
  check('dayKey is the local date', dayKey(new Date(2026, 0, 2, 0, 30).getTime()) === '2026-01-02');

  // Two config dirs signed in as the same person (another Space's login to the same team): one card, the limits
  // asked once, the costs added up, and what each dir used kept apart.
  const twinDir = path.join(T, 'twin');
  const twinProjects = path.join(twinDir, 'projects', '-Users-dev-acme-api');
  fs.mkdirSync(twinProjects, { recursive: true });
  fs.writeFileSync(path.join(twinProjects, 'sess-2.jsonl'), `${asst('t1', 'claude-test', { input_tokens: 0, output_tokens: 100000 })}\n`); // $1
  fs.rmSync(path.join(T, 'probe.log'), { force: true });
  const same = new Usage({
    ...make().o,
    cacheFile: path.join(T, 'home', 'usage-cache-2.json'),
    claudeAccounts: () => [
      { id: 'acme', label: 'Acme team', configDir: claudeDir, loggedIn: true, email: 'dev@acme.example', orgId: 'org-a1', orgName: 'Acme', path: '~/.claude', spaces: ['acme'] },
      { id: 'twin', label: 'Acme team', configDir: twinDir, loggedIn: true, email: 'Dev@Acme.example', orgId: 'org-a1', orgName: 'Acme', path: '~/.claude-accounts/api', spaces: ['api'] },
      { id: 'other-org', label: 'Other team', configDir: path.join(T, 'other-org'), loggedIn: true, email: 'dev@acme.example', orgId: 'org-o1', orgName: 'Other', spaces: [] },
      // the same login in a second team whose name reads the same: a card of its own, its limits asked apart
      { id: 'team-2', label: 'Acme team · org org-a2', configDir: path.join(T, 'team-2'), loggedIn: true, email: 'dev@acme.example', orgId: 'org-a2', orgName: 'Acme', spaces: [] },
    ],
    accountOfClaudeFile: ({ sessionId }) => (sessionId === 'sess-1' ? 'acme' : sessionId === 'sess-2' ? 'twin' : 'nobody'),
  });
  const rs = await same.report();
  const card = rs.accounts.find((a) => a.id === 'acme');
  const probes = fs.readFileSync(path.join(T, 'probe.log'), 'utf8');
  check('one card per signed-in account: two config dirs with the same email and organization id share it; another team of the same login (same org name) has its own',
    rs.accounts.filter((a) => a.agent === 'claude').map((a) => a.id).join() === 'acme,other-org,team-2' && probes.includes(`cfg=${path.join(T, 'team-2')}`) && !rs.accounts.some((a) => a.id === 'twin')
      && card.ids?.join() === 'acme,twin' && card.spaces.join() === 'acme,api', rs.accounts.map((a) => `${a.id}:${a.ids || ''}`).join(' '));
  check('… its limits are asked once; the costs add up; each config dir\'s part is kept',
    !probes.includes(`cfg=${twinDir}`) && Math.abs(card.today.cost - (todayCost + 2 + 1)) < 1e-9
      && card.parts?.map((x) => `${x.path}=${x.today.cost.toFixed(4)}`).join(' ') === `~/.claude=${(todayCost + 2).toFixed(4)} ~/.claude-accounts/api=1.0000`,
    `${card.today.cost} ${JSON.stringify(card.parts)}`);

  // /login in a chat signs its account folder in to another login, outside Real. The stand-in reads the login where
  // Claude Code keeps it (.claude.json) and answers with that organization's own percentage, so a card with one
  // login's name and another's limits shows. `next.json` in a folder is a /login made while its limits are asked.
  const PCT = { Northwind: 100, 'Blue Team': 17, Harbor: 40 };
  const runsFile = path.join(T, 'logins.log');
  fs.writeFileSync(LOGINS, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.CLAUDE_CONFIG_DIR;
const state = dir ? path.join(dir, '.claude.json') : ${JSON.stringify(path.join(USER, '.claude.json'))};
const login = () => JSON.parse(fs.readFileSync(state, 'utf8')).oauthAccount;
const status = process.argv[2] === 'auth';
fs.appendFileSync(${JSON.stringify(runsFile)}, (status ? 'status ' : 'limits ') + path.basename(dir || 'default') + '\\n');
if (status) {
  const l = login();
  console.log(JSON.stringify(l ? { loggedIn: true, authMethod: 'claude.ai', email: l.emailAddress, orgId: l.organizationUuid, orgName: l.organizationName } : { loggedIn: false, authMethod: 'none' }));
  process.exit(0);
}
process.stdin.once('data', (d) => {
  try { fs.renameSync(path.join(dir, 'next.json'), state); } catch {}
  const pct = ${JSON.stringify(PCT)}[login()?.organizationName];
  const response = { subscription_type: 'team', rate_limits_available: true, rate_limits: { five_hour: { utilization: pct, resets_at: '2030-01-01T10:00:00Z' } } };
  console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: JSON.parse(d).request_id, response } }));
});
process.stdin.on('end', () => process.exit(0));
`);
  fs.chmodSync(LOGINS, 0o755);
  const research = path.join(USER, '.claude-accounts', 'research');
  const account1 = path.join(USER, '.claude-accounts', 'account-1');
  for (const d of [research, account1]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(T, 'contexts.json'), JSON.stringify({ contexts: {} }));
  const signIn = (dir, org, file = claudeStateFile(dir)) => fs.writeFileSync(file, JSON.stringify({
    numStartups: 1, ...(org ? { oauthAccount: { emailAddress: 'dev@personal.example', organizationUuid: `org-${org}`, organizationName: org } } : {}),
  }));
  signIn(null, 'Harbor');
  signIn(research, 'Northwind');
  signIn(account1, 'Northwind');
  const runs = (what) => fs.readFileSync(runsFile, 'utf8').split('\n').filter((l) => l.startsWith(what)).length;
  const live = new Usage({
    ...make().o,
    claudeBin: LOGINS,
    cacheFile: path.join(T, 'home', 'usage-cache-3.json'),
    claudeAccounts: () => claudeAccountsNow(),
    claudePricesFile: (dir) => claudeStateFile(dir),
    claudeProjectsDir: (dir) => path.join(dir || path.join(USER, '.claude'), 'projects'),
    claudeEnv: (dir) => ({ ...process.env, CLAUDE_CONFIG_DIR: dir || '' }),
  });
  // → "<folders> <name> <5-hour %>" of every Claude card, and whether each name has its own limits
  const cards = async (opts) => {
    const list = (await live.report(opts)).accounts.filter((a) => a.agent === 'claude');
    return {
      text: list.map((a) => `${(a.ids || [a.id]).join('+')} ${a.label} ${a.limits.signedOut ? 'signed out' : a.limits.fiveHour?.pct}`).join(' | '),
      own: list.every((a) => a.limits.signedOut || a.limits.fiveHour?.pct === PCT[a.label]),
    };
  };
  let c = await cards();
  check('two folders of one login: one card with that login\'s limits', c.own && c.text === 'default Harbor 40 | account-1+research Northwind 100', c.text);
  signIn(account1, 'Blue Team');
  c = await cards({ refresh: true });
  check('a /login in a chat: the very next report has the folder on a card of its own, the new name with the new login\'s limits',
    c.own && c.text === 'default Harbor 40 | account-1 Blue Team 17 | research Northwind 100', c.text);
  signIn(account1, 'Northwind');
  c = await cards();
  check('… the limits kept for the old login are not shown for the new one', c.own && c.text === 'default Harbor 40 | account-1+research Northwind 100', c.text);
  signIn(account1, 'Blue Team', path.join(account1, 'next.json'));
  c = await cards({ refresh: true });
  check('… nor when the /login comes while the limits are asked', c.own && c.text === 'default Harbor 40 | account-1 Blue Team 17 | research Northwind 100', c.text);
  signIn(research, null);
  c = await cards();
  check('… a /logout in a chat shows as signed out', c.own && /research research signed out$/.test(c.text), c.text);
  // Claude Code writes .claude.json all the time: only another login in it makes Real run `claude` again.
  const asked = [runs('status'), runs('limits')];
  for (let i = 2; i < 5; i++) {
    fs.writeFileSync(claudeStateFile(account1), JSON.stringify({ ...JSON.parse(fs.readFileSync(claudeStateFile(account1), 'utf8')), numStartups: i }));
    await cards();
  }
  check('… with the same logins, the next reports run neither `claude auth status` nor get_usage', [runs('status'), runs('limits')].join() === asked.join(),
    `${asked} → ${[runs('status'), runs('limits')]}`);
} finally {
  // A probe's stand-in may still be running in its folder; Windows keeps that folder busy until it exits. The async
  // rm retries a busy folder (rmSync does not).
  await fs.promises.rm(T, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
