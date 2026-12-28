// Kimi Code end to end with a local stand-in (the files and status reports of kimi 2.9), an isolated HOME and the
// chat's whole life: a new chat that waits for the folder trust question before Real types its first message, the
// session id it gets from Kimi's lock, status from OSC 7501, history, search, stop, resume, a chat open in another
// terminal, and a chat closed before its first message.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { kimiMessage, readMessages } from '../lib/chat.js';

// ---- the records, without a server ----
const rec = (o) => ({ agentId: 'main', time: 1797783195500, ...o });
const user = (text, origin = { kind: 'user' }) => rec({ type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text }], toolCalls: [], id: 'msg_1', origin } });
const loop = (event) => rec({ type: 'context.append_loop_event', event: { turnId: '0', step: 1, ...event } });
assert.deepEqual(kimiMessage(user('Fix the build')), { role: 'user', ts: 1797783195500, text: 'Fix the build' });
assert.equal(kimiMessage(user('<system-reminder>date</system-reminder>', { kind: 'injection', variant: 'date_change' })), null);
assert.equal(kimiMessage(rec({ type: 'turn.prompt', input: [{ type: 'text', text: 'Fix the build' }], origin: { kind: 'user' } })), null);
assert.deepEqual(kimiMessage(loop({ type: 'content.part', part: { type: 'text', text: 'Done.' } })), { role: 'assistant', ts: 1797783195500, text: 'Done.' });
assert.equal(kimiMessage(loop({ type: 'content.part', part: { type: 'think', think: 'hmm' } })), null);
const sample = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'real-kimi-rec-')), 'wire.jsonl');
fs.writeFileSync(sample, [
  { type: 'metadata', protocol_version: '1.5' },
  user('run pwd'),
  user('<system-reminder>date</system-reminder>', { kind: 'injection' }),
  loop({ type: 'tool.call', toolCallId: 'call_1', name: 'Bash', args: { command: 'pwd', description: 'Print the folder' } }),
  loop({ type: 'tool.result', toolCallId: 'call_1', result: { output: [{ type: 'text', text: '/Users/dev/acme' }], isError: false } }),
  loop({ type: 'content.part', part: { type: 'text', text: 'You are in acme.' } }),
  rec({ type: 'turn.ended', turnId: 0, reason: 'completed' }),
].map((o) => JSON.stringify(o)).join('\n') + '\n');
const page = await readMessages(sample, { format: 'kimi' });
assert.deepEqual(page.messages.map((m) => [m.role, m.text || `${m.tool.title} ${m.tool.status} ${m.tool.output}`]),
  [['user', 'run pwd'], ['tool', 'Print the folder ok /Users/dev/acme'], ['assistant', 'You are in acme.']]);
fs.rmSync(path.dirname(sample), { recursive: true, force: true });
console.log('PASS Kimi Code: chat records');

// ---- a server with a stand-in kimi ----
// kimi records its folder with symlinks resolved (the temp folder is one on a Mac).
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-kimi-test-')));
const work = path.join(home, 'work');
const orbit = path.join(home, 'orbit');
const bin = path.join(home, 'fake-kimi.mjs');
const contexts = path.join(orbit, 'contexts.json');
const port = Number(process.env.SMOKE_KIMI_PORT || 47825);
const base = `http://127.0.0.1:${port}`;
let server, events;
const renames = [];
const others = [];
async function waitFor(fn, what = fn) {
  for (let i = 0; i < 150; i++) {
    const value = await fn();
    if (value) return value;
    await sleep(80);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
async function request(url, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(base + '/api/' + url, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  const result = await res.json();
  assert.equal(res.status, 200, JSON.stringify(result));
  return result;
}
// What the user types in the chat's terminal.
async function type(id, data) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/term?agent=${encodeURIComponent(id)}&cols=100&rows=30`);
  await once(ws, 'open');
  await sleep(200);
  ws.send(data);
  await sleep(200);
  ws.close();
}
async function start() {
  const { ORBIT_PARENT_PID, ORBIT_LIFELINE, ORBIT_WEB_DIST, ORBIT_APP, KIMI_CODE_HOME, ...env } = process.env;
  server = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'index.js')], {
    env: { ...env, HOME: home, ORBIT_HOME: orbit, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_CONTEXTS_FILE: contexts, ORBIT_KIMI_BIN: bin,
      ORBIT_QWEN_BIN: path.join(home, 'no-qwen'), ORBIT_OPENCODE_BIN: path.join(home, 'no-opencode'), ORBIT_AGY_BIN: '/usr/bin/false', ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false',
      ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await waitFor(async () => {
    assert.equal(server.exitCode, null);
    return request('health').catch(() => null);
  }, 'the server');
  events = new WebSocket(`ws://127.0.0.1:${port}/ws/events`);
  events.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'agent_renamed') renames.push(m); });
  await once(events, 'open');
}
async function quit() {
  events?.close();
  if (server?.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
try {
  fs.mkdirSync(path.join(work, 'sample'), { recursive: true });
  fs.mkdirSync(orbit);
  fs.writeFileSync(contexts, JSON.stringify({ contexts: { demo: { title: 'Demo', folders: [work] } } }));
  // The stand-in writes what kimi 2.9 writes: a session made at the first message under sessions/<key>/<id>/ (state.json
  // and agents/main/wire.jsonl), a lock naming its process while it is open, OSC 7501 reports, and the folder trust
  // question until the folder is trusted.
  fs.writeFileSync(bin, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.9.1'); process.exit(0); }
const kimi = path.join(process.env.HOME, '.kimi-code');
const trustFile = path.join(kimi, 'workspace-trust', process.cwd().replace(/[^a-zA-Z0-9]/g, '_'));
let id = args[0] === '--session' ? args[1] : null;
const dir = () => path.join(kimi, 'sessions', 'wd_' + path.basename(process.cwd()), id);
if (id && !fs.existsSync(dir())) { console.error('Session not found: ' + id); process.exit(1); }
const lock = () => path.join(kimi, 'locks', 'sessions', id + '.lock');
const hold = () => {
  fs.mkdirSync(path.dirname(lock()), { recursive: true });
  fs.writeFileSync(lock(), JSON.stringify({ version: 1, token: process.pid + ':x', pid: process.pid, hostname: 'Mac', startedAt: Date.now(), clientIdentity: 'kimi_code_cli' }));
};
if (id) hold();
const write = (o) => fs.appendFileSync(path.join(dir(), 'agents', 'main', 'wire.jsonl'), JSON.stringify({ agentId: 'main', time: Date.now(), ...o }) + '\\n');
const report = (state) => process.stdout.write('\\x1b]7501;state=' + state + ':app=kimi-code\\x07');
let mode = fs.existsSync(trustFile) ? 'ready' : 'trust';
function send(text) {
  if (mode === 'trust') { fs.mkdirSync(path.dirname(trustFile), { recursive: true }); fs.writeFileSync(trustFile, '{}'); mode = 'ready'; return report('idle'); }
  if (mode === 'approve') { mode = 'ready'; report('working'); write({ type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'text', text: 'Approved' } } }); return report('done'); }
  if (!id) {
    id = 'session_' + randomUUID();
    fs.mkdirSync(path.join(dir(), 'agents', 'main'), { recursive: true });
    fs.writeFileSync(path.join(dir(), 'state.json'), JSON.stringify({ id, cwd: process.cwd(), archived: false, title: text, isCustomTitle: false, createdAt: Date.now(), updatedAt: Date.now() }));
    write({ type: 'metadata', protocol_version: '1.5' });
  }
  report('working');
  write({ type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text }], origin: { kind: 'user' } } });
  write({ type: 'context.append_message', message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>hidden</system-reminder>' }], origin: { kind: 'injection' } } });
  // The lock comes a moment after the turn starts, as kimi writes it.
  setTimeout(() => {
    if (!fs.existsSync(lock())) hold();
    if (text === 'approve') { mode = 'approve'; return report('blocked:kind=permission'); }
    write({ type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'think', think: 'thinking' } } });
    write({ type: 'context.append_loop_event', event: { type: 'content.part', part: { type: 'text', text: 'Echo ' + text } } });
    console.log('reply', text);
    report('done');
  }, 150);
}
process.stdout.write('Kimi Code\\r\\n');
setTimeout(() => {
  report('idle');
  if (mode === 'trust') report('blocked:kind=permission');
}, 100);
const bye = () => { try { if (id && JSON.parse(fs.readFileSync(lock(), 'utf8')).pid === process.pid) fs.unlinkSync(lock()); } catch {} process.exit(0); };
process.on('SIGHUP', bye);
process.on('SIGTERM', bye);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
let buf = '';
process.stdin.on('data', (data) => {
  buf += data;
  if (buf.endsWith('\\r')) { send(buf.slice(0, -1).replace(/\\x1b\\[20[01]~/g, '')); buf = ''; }
});
`, { mode: 0o755 });
  await start();
  const accounts = async () => (await request('accounts')).accounts.filter((a) => a.agent === 'kimi');
  let [account] = await accounts();
  assert.equal(account.id, 'kimi');
  assert.equal(account.loggedIn, false);
  assert.equal(account.signIn, 'terminal');
  const login = await fetch(base + '/api/accounts/kimi/login', { method: 'POST', body: '{}' });
  assert.match((await login.json()).message, /\/login/);
  fs.mkdirSync(path.join(home, '.kimi-code'), { recursive: true });
  fs.writeFileSync(path.join(home, '.kimi-code', 'config.toml'), 'default_model = "kimi-k2"\n\n[providers.moonshot]\ntype = "kimi"\napi_key = "sk-test"\n');
  console.log('PASS Kimi Code: one sign-in for every Space, set up in its terminal');

  const list = () => request('agents?space=demo');
  const options = { spaceId: 'demo', projectId: 'sample', agentKind: 'kimi' };
  const created = await request('agents', { ...options, prompt: 'Fix the invoice export', name: 'Invoices' });
  assert.ok(created.attachable && created.pending);
  assert.equal(created.account, 'kimi');
  // Kimi asks whether to trust the folder first: the first message waits for the answer.
  const byId = async (id) => (await list()).find((x) => x.id === id);
  await waitFor(async () => (await byId(created.id))?.status === 'needs_input', 'the trust question');
  await sleep(1000);
  assert.ok((await byId(created.id)).pending, 'nothing typed into the trust question');
  await type(created.id, '\r');
  await waitFor(() => renames.length, 'the session id');
  assert.equal(renames[0].from, created.id);
  assert.match(renames[0].to, /^session_[0-9a-f-]{36}$/);
  const id = renames[0].to;
  const url = 'agents/' + id;
  const current = () => request(url);
  await waitFor(async () => (await current()).lastReply === 'Echo Fix the invoice export', 'the first reply');
  await waitFor(async () => (await current()).status === 'idle', 'idle after the first turn');
  let a = await current();
  assert.equal(a.name, 'Invoices');
  assert.equal(a.projectId, 'sample');
  assert.equal(a.userCount, 1);
  assert.ok(!a.pending);
  assert.ok(!(await byId(created.id)), 'the temporary id is gone');
  [account] = await accounts();
  assert.equal(account.loggedIn, true);
  assert.equal(account.label, 'kimi-k2');
  const messages = await request(url + '/messages');
  assert.deepEqual(messages.messages.map((m) => m.text), ['Fix the invoice export', 'Echo Fix the invoice export']);
  const search = (q) => request('agents/search', { q });
  await waitFor(async () => (await search('invoice export')).results.some((r) => r.agent.id === id && r.snippet), 'search');
  assert.equal((await search('hidden')).results.length, 0);
  assert.equal((await search('thinking')).results.length, 0);
  console.log('PASS Kimi Code: the first message waits for the trust question, then the chat takes its session id');

  await request(url + '/send', { text: 'approve', submit: true });
  await waitFor(async () => (await current()).status === 'needs_input', 'needs input');
  await type(id, '\r');
  await waitFor(async () => (await current()).status === 'idle', 'idle after the approval');
  await request(url + '/stop', {});
  assert.equal((await current()).status, 'dormant');
  await request(url + '/send', { text: 'Follow up', submit: true }); // resumes it, waits for its prompt, then types
  await waitFor(async () => (await current()).lastReply === 'Echo Follow up', 'the reply after resume');
  assert.ok((await current()).attachable);
  assert.equal(renames.length, 1, 'a resumed chat keeps its id');
  await request(url + '/stop', {});
  console.log('PASS Kimi Code: approvals, stop, and a message that resumes the chat');

  // Open in another terminal: listed as running there; Move here ends it there and continues it in Real.
  const other = spawn(bin, ['--session', id], { cwd: path.join(work, 'sample'), env: { ...process.env, HOME: home }, stdio: ['pipe', 'ignore', 'ignore'] });
  others.push(other);
  await waitFor(async () => (await current()).status === 'live_elsewhere', 'live elsewhere');
  assert.equal((await current()).pid, other.pid);
  const moved = await request(url + '/take-over', {});
  assert.ok(moved.attachable);
  await waitFor(() => other.exitCode !== null || other.signalCode !== null, 'the other terminal to close');
  console.log('PASS Kimi Code: a chat open in another terminal, and Move here');

  // made from another chat with a first message (`orbit new`): the graph has when, also once it has its real id
  const helper = await request('agents', { ...options, parent: id, prompt: 'Check the totals', name: 'Totals' });
  await waitFor(() => renames.find((r) => r.from === helper.id), 'the helper\'s session id');
  const helperId = renames.at(-1).to;
  const asked = (await request('graph')).edges.find((e) => e.type === 'delegates' && e.target === helperId);
  assert.equal(asked?.source, id);
  assert.ok(asked.since && asked.since === asked.at, JSON.stringify(asked));
  await request('agents/' + helperId + '/stop', {});
  const blank = await request('agents', { ...options, name: 'Empty' });
  assert.ok(blank.attachable && blank.pending);
  await request('agents/' + blank.id + '/stop', {});
  await waitFor(async () => !(await list()).some((x) => x.id === blank.id), 'the empty chat to go');
  await quit();
  await start();
  await waitFor(async () => (await list()).some((x) => x.id === id && x.name === 'Invoices' && x.userCount === 3), 'the chat after a restart');
  fs.unlinkSync(bin);
  await waitFor(async () => (await accounts()).length === 0, 'the account to go with the CLI');
  const missing = await fetch(base + '/api/agents', { method: 'POST', body: JSON.stringify(options) });
  assert.equal((await missing.json()).error, 'not_installed');
  console.log('PASS Kimi Code: an empty chat goes when closed, history after a restart, and a missing CLI');
} finally {
  for (const p of others) if (p.exitCode === null) p.kill();
  await quit();
  fs.rmSync(home, { recursive: true, force: true });
}
