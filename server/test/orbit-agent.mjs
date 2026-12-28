// Orbit end to end with a local stand-in (the records, status reports and open-chat files of orbit-agent 0.1), an
// isolated HOME and the chat's whole life: a new chat with Real's session id, status from OSC 7501, history, search,
// /new in the terminal, stop, resume, a chat open in another terminal, and a chat closed before its first message.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { orbitMessage, readMessages } from '../lib/chat.js';
import { listCommands } from '../lib/commands.js';

// ---- the records, without a server ----
const ts = Date.parse('2026-12-20T15:55:36.690Z');
const rec = (message) => ({ type: 'message', ts, message });
assert.deepEqual(orbitMessage(rec({ role: 'user', text: '<context/>\nFix the build', shown: 'Fix the build' })), { role: 'user', ts, text: 'Fix the build' });
assert.equal(orbitMessage(rec({ role: 'user', text: 'Orbit’s note to the model' })), null);
assert.deepEqual(orbitMessage(rec({ role: 'assistant', text: 'Done.', calls: [] })), { role: 'assistant', ts, text: 'Done.' });
assert.equal(orbitMessage(rec({ role: 'assistant', text: '', calls: [{ id: 'c', name: 'bash', args: {} }] })), null);
assert.equal(orbitMessage(rec({ role: 'tool', id: 'c', name: 'bash', text: 'output' })), null);
assert.equal(orbitMessage({ type: 'usage', ts, usage: {} }), null);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-orbit-agent-rec-'));
const sample = path.join(dir, 'chat.jsonl');
fs.writeFileSync(sample, [
  { type: 'session', ts, id: 's', cwd: '/Users/dev/acme' },
  rec({ role: 'user', text: 'run pwd', shown: 'run pwd' }),
  rec({ role: 'assistant', text: 'Looking.', calls: [{ id: 'c1', name: 'bash', args: { command: 'pwd' } }, { id: 'c2', name: 'read', args: { path: 'missing.md' } }] }),
  rec({ role: 'tool', id: 'c1', name: 'bash', text: '/Users/dev/acme' }),
  rec({ role: 'tool', id: 'c2', name: 'read', text: 'No such file', error: true }),
  { type: 'usage', ts, usage: { input: 1 } },
  { type: 'compact', ts, summary: 'never shown' },
  rec({ role: 'assistant', text: 'You are in acme.', calls: [] }),
].map((o) => JSON.stringify(o)).join('\n') + '\n');
const page = await readMessages(sample, { format: 'orbit' });
assert.deepEqual(page.messages.map((m) => [m.role, m.text || `${m.tool.title} ${m.tool.status} ${m.tool.output}`]),
  [['user', 'run pwd'], ['assistant', 'Looking.'], ['tool', 'pwd ok /Users/dev/acme'], ['tool', 'missing.md error No such file'], ['assistant', 'You are in acme.']]);
fs.rmSync(dir, { recursive: true, force: true });
const { commands } = listCommands({ agentKind: 'orbit' });
assert.ok(commands.find((c) => c.name === 'remember')?.args && commands.every((c) => c.kind === 'builtin'));
console.log('PASS Orbit: chat records and its "/" list');

// ---- a server with a stand-in orbit-agent ----
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-orbit-agent-test-')));
const work = path.join(home, 'work');
const orbit = path.join(home, 'orbit');
const agentHome = path.join(home, '.orbit-agent');
const bin = path.join(home, 'fake-orbit-agent.mjs');
const contexts = path.join(orbit, 'contexts.json');
const port = Number(process.env.SMOKE_ORBIT_AGENT_PORT || 47848);
const base = `http://127.0.0.1:${port}`;
let server;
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
async function start() {
  const { ORBIT_PARENT_PID, ORBIT_LIFELINE, ORBIT_WEB_DIST, ORBIT_APP, ORBIT_AGENT_HOME, ...env } = process.env;
  server = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'index.js')], {
    env: { ...env, HOME: home, ORBIT_HOME: orbit, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_CONTEXTS_FILE: contexts, ORBIT_AGENT_BIN: bin,
      ORBIT_QWEN_BIN: path.join(home, 'no-qwen'), ORBIT_KIMI_BIN: path.join(home, 'no-kimi'), ORBIT_OPENCODE_BIN: path.join(home, 'no-opencode'),
      ORBIT_AGY_BIN: '/usr/bin/false', ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false', ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await waitFor(async () => {
    assert.equal(server.exitCode, null);
    return request('health').catch(() => null);
  }, 'the server');
}
async function quit() {
  if (server?.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
try {
  fs.mkdirSync(path.join(work, 'sample'), { recursive: true });
  fs.mkdirSync(orbit);
  fs.writeFileSync(contexts, JSON.stringify({ contexts: { demo: { title: 'Demo', folders: [work] } } }));
  fs.writeFileSync(bin, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
const { values: f, positionals } = parseArgs({ allowPositionals: true, options: { resume: { type: 'string' }, 'session-id': { type: 'string' }, mode: { type: 'string' }, 'prompt-interactive': { type: 'string' } } });
const home = path.join(process.env.HOME, '.orbit-agent');
fs.mkdirSync(path.join(home, 'open'), { recursive: true });
fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
if (positionals[0] === 'status') {
  console.log(JSON.stringify({ signedIn: fs.existsSync(path.join(home, 'signed-in')), provider: 'codex', model: 'gpt-6-luna', effort: 'high', mode: 'auto' }));
  process.exit(0);
}
fs.appendFileSync(path.join(home, 'starts.jsonl'), JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env).filter((k) => k.startsWith('ORBIT_')) }) + '\\n');
let id;
const fileOf = (x) => path.join(home, 'sessions', x + '.jsonl');
const mark = path.join(home, 'open', process.pid + '.json');
const open = (x) => { id = x; fs.writeFileSync(mark, JSON.stringify({ sessionId: id })); };
if (f.resume && !fs.existsSync(fileOf(f.resume))) { console.error('No chat ' + f.resume); process.exit(1); }
open(f.resume || f['session-id'] || randomUUID());
const write = (message) => {
  if (!fs.existsSync(fileOf(id))) fs.appendFileSync(fileOf(id), JSON.stringify({ type: 'session', ts: Date.now(), id, cwd: process.cwd(), version: 1 }) + '\\n');
  fs.appendFileSync(fileOf(id), JSON.stringify({ ts: Date.now(), type: 'message', message }) + '\\n');
};
const report = (state) => process.stdout.write('\\x1b]7501;state=' + state + '\\x07');
let blocked = false;
// At an approval Enter alone does nothing and a key in the first 500 ms is dropped; pasted words and Enter answer it.
function answer(yes) {
  blocked = false;
  report('working');
  write({ role: 'assistant', text: yes ? 'Approved' : 'Refused', calls: [] });
  report('idle');
}
function send(text) {
  if (blocked) {
    if (!text) return;
    answer(/^(y|yes)$/i.test(text));
    if (/^(y|yes|n|no)$/i.test(text)) return;
  }
  if (text === '/new') { open(randomUUID()); return console.log('A new chat.'); }
  write({ role: 'user', text: 'secret context ' + text, shown: text });
  report('working');
  if (text === 'approve') { blocked = true; return report('blocked:kind=approval'); }
  setTimeout(() => {
    write({ role: 'user', text: 'a hidden reminder' });
    write({ role: 'assistant', text: 'Echo ' + text, calls: [] });
    console.log('reply', text);
    report('idle');
  }, 150);
}
process.stdout.write('Orbit ' + id + '\\r\\n\\x1b]75');
setTimeout(() => {
  process.stdout.write('01;state=idle\\x07');
  if (f['prompt-interactive']) send(f['prompt-interactive']);
  else if (f.resume) report('blocked:kind=question'); // something it noticed meanwhile: the prompt still takes a message
}, 100);
process.on('exit', () => fs.rmSync(mark, { force: true }));
process.on('SIGHUP', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
let buf = '';
process.stdin.on('data', (data) => {
  buf += data;
  if (buf.endsWith('\\r')) { send(buf.slice(0, -1).replace(/\\x1b\\[20[01]~/g, '')); buf = ''; }
});
`, { mode: 0o755 });
  await start();
  const accounts = async () => (await request('accounts')).accounts.filter((a) => a.agent === 'orbit');
  let [account] = await accounts();
  assert.equal(account.id, 'orbit');
  assert.equal(account.loggedIn, false);
  assert.equal(account.signIn, 'terminal');
  assert.deepEqual(account.spaces, ['demo']);
  const login = await (await fetch(base + '/api/accounts/orbit/login', { method: 'POST', body: '{}' })).json();
  assert.equal(login.error, 'sign_in_in_terminal');
  assert.match(login.message, /codex login/);
  const switched = await fetch(base + '/api/spaces/demo/account', { method: 'PUT', body: JSON.stringify({ agent: 'orbit', account: 'new' }) });
  assert.equal(switched.status, 400);
  fs.writeFileSync(path.join(agentHome, 'signed-in'), '');
  console.log('PASS Orbit: one setup for every Space, no sign-in of its own');

  const list = () => request('agents?space=demo');
  const options = { spaceId: 'demo', projectId: 'sample', agentKind: 'orbit' };
  const starts = () => fs.readFileSync(path.join(agentHome, 'starts.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const chat = await request('agents', { ...options, prompt: 'Fix the invoice export', name: 'Invoices', permissions: 'ask' });
  assert.match(chat.id, /^[0-9a-f-]{36}$/);
  assert.ok(chat.attachable && !chat.pending && !chat.job);
  assert.equal(chat.agentKind, 'orbit');
  assert.equal(chat.account, 'orbit');
  const url = 'agents/' + chat.id;
  const current = () => request(url);
  await waitFor(async () => (await current()).lastReply === 'Echo Fix the invoice export', 'the first reply');
  await waitFor(async () => (await current()).status === 'idle', 'idle after the first turn');
  const a = await current();
  assert.equal(a.name, 'Invoices');
  assert.equal(a.projectId, 'sample');
  assert.equal(a.userCount, 1);
  assert.deepEqual(starts()[0].args, ['--session-id', chat.id, '--mode', 'ask', '--prompt-interactive=Fix the invoice export']);
  assert.deepEqual(starts()[0].env.filter((k) => k !== 'ORBIT_CODEX_BIN' && !k.startsWith('ORBIT_AGENT_')), []);
  [account] = await accounts();
  assert.equal(account.loggedIn, true);
  assert.equal(account.label, 'gpt-6-luna');
  const messages = await request(url + '/messages');
  assert.deepEqual(messages.messages.map((m) => m.text), ['Fix the invoice export', 'Echo Fix the invoice export']);
  const search = (q) => request('agents/search', { q });
  await waitFor(async () => (await search('invoice export')).results.some((r) => r.agent.id === chat.id && r.snippet), 'search');
  assert.equal((await search('hidden')).results.length, 0);
  assert.equal((await search('secret')).results.length, 0);
  console.log('PASS Orbit: a new chat has its id at once, its mode, its first prompt, history and search');

  // A first prompt that starts with a dash is the prompt, not one of Orbit's flags.
  const dashed = await request('agents', { ...options, prompt: '--mode full' });
  await waitFor(async () => (await request('agents/' + dashed.id)).lastReply === 'Echo --mode full', 'the reply to a dash-led prompt');
  await request('agents/' + dashed.id + '/stop', {});
  console.log('PASS Orbit: a first prompt that starts with a dash');

  // The first turn stops for an approval before the prompt was ever free: the answer still goes in.
  const asks = await request('agents', { ...options, prompt: 'approve' });
  await waitFor(async () => (await request('agents/' + asks.id)).status === 'needs_input', 'an approval in the first turn');
  await request('agents/' + asks.id + '/send', { text: 'y', submit: true });
  await waitFor(async () => (await request('agents/' + asks.id)).lastReply === 'Approved', 'the approved turn');
  // Any other words are not a yes: the action is refused, and they go in as a message.
  for (const [text, reply] of [['no', 'Refused'], ['Not this file', 'Echo Not this file']]) {
    await request('agents/' + asks.id + '/send', { text: 'approve', submit: true });
    await waitFor(async () => (await request('agents/' + asks.id)).status === 'needs_input', 'the next approval');
    await request('agents/' + asks.id + '/send', { text, submit: true });
    await waitFor(async () => (await request('agents/' + asks.id)).lastReply === reply, `the reply to "${text}"`);
  }
  const answered = (await request('agents/' + asks.id + '/messages')).messages.map((m) => m.text);
  assert.deepEqual(answered, ['approve', 'Approved', 'approve', 'Refused', 'approve', 'Refused', 'Not this file', 'Echo Not this file']);
  await request('agents/' + asks.id + '/stop', {});

  await request(url + '/send', { text: 'approve', submit: true });
  await waitFor(async () => (await current()).status === 'needs_input', 'needs input');
  await request(url + '/send', { text: '', submit: true });
  assert.equal((await current()).status, 'needs_input');
  await request(url + '/send', { text: 'yes', submit: true });
  await waitFor(async () => (await current()).status === 'idle', 'idle after the approval');
  await request(url + '/stop', {});
  assert.equal((await current()).status, 'dormant');
  await request(url + '/send', { text: 'Follow up', submit: true }); // resumes it, waits for its prompt, then types
  await waitFor(async () => (await current()).lastReply === 'Echo Follow up', 'the reply after resume');
  assert.deepEqual(starts().at(-1).args, ['--resume', chat.id, '--mode', 'ask']);
  const after = await request(url + '/messages?after=' + messages.cursor);
  assert.ok(after.messages.some((m) => m.text === 'Follow up'));
  console.log('PASS Orbit: approvals (only a plain yes approves), stop, and a message that resumes the chat, also when it asks something first');

  // /new in the terminal: the next message is in another chat, and Real follows it there.
  await request(url + '/send', { text: '/new', submit: true });
  await request(url + '/send', { text: 'Second task', submit: true });
  const second = await waitFor(async () => (await list()).find((x) => x.lastReply === 'Echo Second task'), 'the new chat');
  assert.ok(second.attachable && second.id !== chat.id);
  assert.equal((await current()).status, 'dormant');
  assert.equal((await current()).name, 'Invoices');
  assert.equal((await current()).lastReply, 'Echo Follow up');
  await request('agents/' + second.id + '/stop', {});
  console.log('PASS Orbit: /new in the terminal moves the tab to the new chat');

  // Open in another terminal: listed as running there; Move here ends it there and continues it in Real.
  const other = spawn(bin, ['--resume', chat.id], { cwd: path.join(work, 'sample'), env: { ...process.env, HOME: home }, stdio: ['pipe', 'ignore', 'ignore'] });
  others.push(other);
  await waitFor(async () => (await current()).status === 'live_elsewhere', 'live elsewhere');
  const resumeThere = await fetch(base + '/api/' + url + '/resume', { method: 'POST', body: '{}' });
  assert.equal(resumeThere.status, 409);
  const moved = await request(url + '/take-over', {});
  assert.ok(moved.attachable);
  await waitFor(() => other.exitCode !== null || other.signalCode !== null, 'the other terminal to close');
  console.log('PASS Orbit: a chat open in another terminal, and Move here');

  const blank = await request('agents', { ...options, name: 'Empty' });
  assert.ok(blank.attachable);
  assert.ok((await list()).some((x) => x.id === blank.id && x.name === 'Empty'));
  await request('agents/' + blank.id + '/stop', {});
  await waitFor(async () => !(await list()).some((x) => x.id === blank.id), 'the empty chat to go');
  await quit();
  await start();
  await waitFor(async () => (await list()).some((x) => x.id === chat.id && x.name === 'Invoices' && x.userCount === 3), 'the chat after a restart');
  fs.unlinkSync(bin);
  await waitFor(async () => (await accounts()).length === 0, 'the account to go with the CLI');
  const missing = await fetch(base + '/api/agents', { method: 'POST', body: JSON.stringify(options) });
  assert.equal((await missing.json()).error, 'not_installed');
  console.log('PASS Orbit: an empty chat goes when closed, history after a restart, and a missing CLI');
} finally {
  for (const p of others) if (p.exitCode === null) p.kill();
  await quit();
  fs.rmSync(home, { recursive: true, force: true });
}
