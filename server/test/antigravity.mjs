// Antigravity end to end with a local stand-in, an isolated HOME and two PTYs in one project.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { antigravityStatus } from '../lib/antigravity.js';

for (const state of ['working', 'tool_use']) assert.equal(antigravityStatus({ agent_state: state }), 'working');
for (const work of [{ task_count: 1 }, { pending_input_count: 1 }, { subagents: [{ status: 'running' }] }]) {
  assert.equal(antigravityStatus({ ...work, agent_state: 'idle' }), 'working');
  assert.equal(antigravityStatus({ ...work, agent_state: 'working', tool_confirmation_pending: true }), 'needs_input');
}
assert.equal(antigravityStatus({ agent_state: 'initializing' }), 'unknown');
assert.equal(antigravityStatus({ agent_state: 'idle', subagents: [{ status: 'completed' }] }), 'idle');
assert.equal(antigravityStatus({ agent_state: 'error' }), 'failed');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'real-agy-test-'));
const work = path.join(home, 'work');
const orbit = path.join(home, 'orbit');
const bin = path.join(home, 'fake-agy.mjs');
const contexts = path.join(orbit, 'contexts.json');
const port = Number(process.env.SMOKE_AGY_PORT || 47823);
const base = `http://127.0.0.1:${port}`;
const sockets = [];
let server;
async function waitFor(fn) {
  for (let i = 0; i < 120; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(70);
  }
  throw new Error(`Timed out waiting for ${fn}`);
}
async function request(url, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(base + '/api/' + url, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  const result = await res.json();
  assert.equal(res.status, 200, JSON.stringify(result));
  return result;
}
async function start() {
  const { ORBIT_PARENT_PID, ORBIT_LIFELINE, ORBIT_WEB_DIST, ORBIT_APP, ...env } = process.env;
  server = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'index.js')], {
    env: { ...env, HOME: home, ORBIT_HOME: orbit, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_CONTEXTS_FILE: contexts,
      ORBIT_AGY_BIN: bin, ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false', ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await waitFor(async () => {
    assert.equal(server.exitCode, null);
    return request('health').catch(() => null);
  });
}
async function open(url) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + url);
  sockets.push(ws);
  ws.frames = [];
  ws.on('message', data => ws.frames.push(data.toString()));
  await once(ws, 'open');
  return ws;
}
async function quit() {
  for (const ws of sockets.splice(0)) ws.close();
  if (server?.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
try {
  fs.mkdirSync(path.join(work, 'sample'), { recursive: true });
  fs.mkdirSync(orbit);
  fs.writeFileSync(path.join(orbit, 'config.json'), JSON.stringify({ features: { sessionSearch: true } }));
  fs.writeFileSync(contexts, JSON.stringify({ contexts: { demo: { title: 'Demo', folders: [work] } } }));
  fs.writeFileSync(bin, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
// A flag's value as a yargs-style parser reads it: --name=value, or --name value when the value does not start with a dash.
const flag = name => {
  const eq = args.find(a => a.startsWith(name + '='));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('-') ? args[i + 1] : null;
};
const signedIn = path.join(process.env.HOME, 'google-signed-in');
if (args.join(' ') === 'login --status') {
  if (!fs.existsSync(signedIn)) process.exit(1);
  console.log('Signed in as dev@example.org (Google OAuth).');
  process.exit(0);
}
if (args.join(' ') === 'login') {
  console.log('Sign in at https://accounts.example/login');
  setTimeout(() => fs.writeFileSync(signedIn, 'yes'), 200);
} else if (args.join(' ') === 'usage --json') {
  if (!fs.existsSync(signedIn)) process.exit(1);
  console.log(JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [
    { name: 'Weekly Limit Remaining', remaining_fraction: 0.75, reset_time: '2031-02-01T10:00:00Z' },
  ] }] } } }));
} else {
if (args[0] !== '--settings' || !JSON.parse(args[1]).title.command.includes('REAL_AGY_STATUS')) process.exit(1);
let id = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : '';
const report = (state, more = {}) => fs.writeFileSync(process.env.REAL_AGY_STATUS, JSON.stringify({
  conversation_id: id, agent_state: state, transcript_path: '/untrusted/path', ...more,
}));
function send(text) {
  if (text === 'approve') return report('tool_use', { tool_confirmation_pending: true });
  if (text === 'background') return report('idle', { task_count: 1 });
  if (text === 'finish') return report('idle');
  id ||= randomUUID();
  const store = path.join(process.env.HOME, '.gemini', 'antigravity-cli', 'conversations');
  fs.mkdirSync(store, { recursive: true });
  fs.writeFileSync(path.join(store, id + '.db'), '');
  const logs = path.join(process.env.HOME, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const write = o => fs.appendFileSync(path.join(logs, 'transcript.jsonl'), JSON.stringify({ created_at: new Date().toISOString(), ...o }) + '\\n');
  write({ type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>' + text + '</USER_REQUEST>editor context' });
  write({ type: 'PLANNER_RESPONSE', source: 'MODEL', tool_calls: [{ name: 'run_command', args: { CommandLine: 'pwd' } }], thinking: 'hidden' });
  write({ type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'Echo ' + text });
  console.log('reply', text);
  report('working');
}
if (!fs.existsSync(signedIn)) fs.writeFileSync(signedIn, 'interactive');
console.log('Antigravity', id || 'empty');
report('idle');
if (flag('--prompt-interactive')) send(flag('--prompt-interactive'));
process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
let buf = '';
process.stdin.on('data', data => {
  buf += data;
  if (buf.endsWith('\\r')) { send(buf.slice(0, -1).replace(/\\x1b\\[20[01]~/g, '')); buf = ''; }
});
}
`, { mode: 0o755 });
  await start();
  const google = async () => (await request('accounts')).accounts.filter(a => a.agent === 'antigravity');
  const [account] = await google();
  assert.equal(account.loggedIn, false);
  assert.deepEqual(account.spaces, ['demo']);
  const quota = async () => (await request('usage?refresh=1')).accounts.find(a => a.agent === 'antigravity');
  assert.equal((await quota()).limits.signedOut, true);
  const login = await request('accounts/antigravity/login', {});
  assert.equal(login.accountId, 'antigravity');
  await waitFor(async () => (await request('logins/' + login.loginId)).state === 'done');
  const accounts = await google();
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].email, 'dev@example.org');
  assert.equal(accounts[0].loggedIn, true);
  const usage = await quota();
  assert.deepEqual(usage.limits.more, [{ label: 'Gemini Models · Weekly', pct: 25, resetsAt: Date.parse('2031-02-01T10:00:00Z') }]);
  assert.equal(usage.today, undefined);
  const switchGoogle = await fetch(base + '/api/spaces/demo/account', { method: 'PUT', body: JSON.stringify({ agent: 'antigravity', account: 'new' }) });
  assert.equal(switchGoogle.status, 400);
  assert.equal((await request('spaces')).find(s => s.id === 'demo').accounts.claude.id, 'default');
  console.log('PASS Antigravity: Google browser login, one account across Spaces and live quota format');
  const events = await open('/ws/events');
  fs.unlinkSync(path.join(home, 'google-signed-in'));
  assert.equal((await google())[0].loggedIn, false);
  const list = () => request('agents?space=demo');
  const options = { spaceId: 'demo', projectId: 'sample', agentKind: 'antigravity' };
  const blank = await request('agents', { ...options, name: 'Invoices' });
  assert.ok(blank.pending && blank.attachable && !blank.job);
  assert.equal(blank.projectId, 'sample');
  await waitFor(async () => (await request('spaces')).find(s => s.id === 'demo').accounts.antigravity.email === 'dev@example.org');
  assert.equal(fs.readFileSync(path.join(home, 'google-signed-in'), 'utf8'), 'interactive');
  console.log('PASS Antigravity: signing in inside the terminal updates Space status');
  const first = await open('/ws/term?agent=' + blank.id);
  await waitFor(() => first.frames.join('').includes('Antigravity empty'));
  // A first prompt that starts with a dash is the prompt, not one of agy's flags.
  const other = await request('agents', { ...options, prompt: '--yolo: other session' });
  await waitFor(async () => (await list()).some(a => a.name === '--yolo: other session'));
  first.send('invoice review\r');
  const renamed = await waitFor(() => events.frames.map(f => JSON.parse(f)).find(e => e.type === 'agent_renamed' && e.from === blank.id));
  const id = renamed.to;
  const url = 'agents/' + id;
  const current = () => request(url);
  await waitFor(async () => (await current()).lastReply === 'Echo invoice review');
  const a = await current();
  assert.equal(a.name, 'Invoices');
  assert.equal(a.agentKind, 'antigravity');
  assert.ok(a.status === 'working' && !a.pending && a.id !== other.id && a.id !== blank.id);
  assert.equal((await list()).length, 2);
  const page = await request(url + '/messages');
  assert.deepEqual(page.messages.map(m => m.text || m.tool.title), ['invoice review', 'pwd', 'Echo invoice review']);
  const search = q => request('agents/search', { q });
  await waitFor(async () => (await search('invoice review')).results.some(r => r.agent.id === id && r.snippet));
  assert.equal((await search('editor context')).results.length, 0);
  assert.equal((await search('hidden')).results.length, 0);
  const second = await open('/ws/term?agent=' + id);
  await waitFor(() => second.frames.join('').includes('reply invoice review'));
  first.close();
  second.send('approve\r');
  await waitFor(async () => (await current()).status === 'needs_input');
  second.send('background\r');
  await waitFor(async () => (await current()).status === 'working');
  assert.ok(!events.frames.some(f => JSON.parse(f).kind === 'done'));
  second.send('finish\r');
  await waitFor(async () => (await current()).status === 'idle');
  assert.equal(events.frames.filter(f => JSON.parse(f).kind === 'done').length, 1);
  await request(url + '/stop', {});
  assert.equal((await current()).status, 'dormant');
  await quit();
  await start();
  await waitFor(async () => (await list()).some(a => a.id === id && a.name === 'Invoices'));
  const resumed = await Promise.all([request(url + '/resume', {}), request(url + '/resume', {})]);
  assert.equal(resumed[0].pid, resumed[1].pid);
  const reopened = await open('/ws/term?agent=' + id);
  await waitFor(() => reopened.frames.join('').includes('Antigravity ' + id));
  await request(url + '/send', { text: 'Follow up', submit: true });
  await waitFor(async () => (await current()).userCount === 2);
  assert.equal((await request(url + '/messages?after=' + page.cursor)).messages[0].text, 'Follow up');
  await request(url, { archived: true }, 'PATCH');
  assert.ok((await current()).archived && !(await current()).attachable);
  fs.unlinkSync(path.join(home, '.gemini', 'antigravity-cli', 'conversations', id + '.db'));
  await waitFor(async () => !(await list()).some(a => a.id === id)); // CLI leaves the log behind
  const empty = await request('agents', options);
  await request('agents/' + empty.id + '/stop', {});
  assert.ok(!(await list()).some(a => a.id === empty.id));
  fs.unlinkSync(bin);
  assert.deepEqual(await google(), []);
  const missing = await fetch(base + '/api/agents', { method: 'POST', body: JSON.stringify(options) });
  assert.equal((await missing.json()).error, 'not_installed');
  console.log('PASS Antigravity: two terminals, stable identity, history, approvals, background work, restart, resume, send and archive');
} finally {
  await quit();
  fs.rmSync(home, { recursive: true, force: true });
}
