// Qwen Code end to end with a local stand-in (the records and status reports of qwen 0.30), an isolated HOME and the
// chat's whole life: a new chat with Real's session id, status from OSC 7501, history, search, stop, resume, a chat
// open in another terminal, and a chat closed before its first message.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseProgramStatus, programStatus } from '../lib/pty.js';
import { qwenMessage, readMessages } from '../lib/chat.js';

// ---- the status report and the records, without a server ----
assert.deepEqual(parseProgramStatus('state=blocked:kind=permission:app=qwen-code:msg=UGVybWlzc2lvbg=='),
  { state: 'blocked', kind: 'permission', app: 'qwen-code', msg: 'UGVybWlzc2lvbg==' });
assert.equal(programStatus(parseProgramStatus('state=working:app=qwen-code')), 'working');
assert.equal(programStatus(parseProgramStatus('state=blocked:kind=permission:app=qwen-code')), 'needs_input');
assert.equal(programStatus(parseProgramStatus('state=done:app=qwen-code')), 'idle');
assert.equal(programStatus(parseProgramStatus('state=error:app=qwen-code')), 'failed');
assert.equal(programStatus(parseProgramStatus('state=working:id=sub-1:app=kimi-code')), null); // a sub-agent's
assert.equal(programStatus(parseProgramStatus('state=clear')), null);
const at = '2026-12-20T15:55:36.690Z';
const rec = (o) => ({ uuid: 'u', parentUuid: null, sessionId: 's', timestamp: at, cwd: '/Users/dev/acme', version: '0.30.8', ...o });
assert.deepEqual(qwenMessage(rec({ type: 'user', provenance: 'real_user', message: { role: 'user', parts: [{ text: 'Fix the build' }] } })),
  { role: 'user', ts: Date.parse(at), text: 'Fix the build' });
assert.deepEqual(qwenMessage(rec({ type: 'assistant', message: { role: 'model', parts: [{ text: 'Thinking', thought: true }, { text: 'Done.' }] } })),
  { role: 'assistant', ts: Date.parse(at), text: 'Done.' });
assert.equal(qwenMessage(rec({ type: 'system', subtype: 'permission_context_snapshot', message: { role: 'user', parts: [{ text: '<system-reminder>' }] } })), null);
assert.equal(qwenMessage(rec({ type: 'user', subtype: 'notification', message: { role: 'user', parts: [{ text: 'Background task done' }] } })), null);
assert.equal(qwenMessage(rec({ type: 'assistant', isSidechain: true, message: { role: 'model', parts: [{ text: 'sub-agent' }] } })), null);
assert.equal(qwenMessage(rec({ type: 'user', message: { role: 'user', parts: [{ text: 'raw' }] }, systemPayload: { displayText: '/review' } })).text, '/review');
const sample = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'real-qwen-rec-')), 'chat.jsonl');
fs.writeFileSync(sample, [
  rec({ type: 'user', message: { role: 'user', parts: [{ text: 'run pwd' }] } }),
  rec({ type: 'system', subtype: 'file_history_snapshot', systemPayload: { snapshots: [] } }),
  rec({ type: 'assistant', message: { role: 'model', parts: [{ functionCall: { id: 'call_1', name: 'run_shell_command', args: { command: 'pwd', description: 'Print the folder' } } }] } }),
  rec({ type: 'tool_result', message: { role: 'user', parts: [{ functionResponse: { id: 'call_1', name: 'run_shell_command', response: { output: '/Users/dev/acme' } } }] }, toolCallResult: { callId: 'call_1', status: 'success' } }),
  rec({ type: 'assistant', message: { role: 'model', parts: [{ text: 'You are in acme.' }] } }),
].map((o) => JSON.stringify(o)).join('\n') + '\n');
const page = await readMessages(sample, { format: 'qwen' });
assert.deepEqual(page.messages.map((m) => [m.role, m.text || `${m.tool.title} ${m.tool.status} ${m.tool.output}`]),
  [['user', 'run pwd'], ['tool', 'Print the folder ok /Users/dev/acme'], ['assistant', 'You are in acme.']]);
fs.rmSync(path.dirname(sample), { recursive: true, force: true });
console.log('PASS Qwen Code: status reports and chat records');

// ---- a server with a stand-in qwen ----
// qwen records its folder with symlinks resolved, as Codex does (the temp folder is one on a Mac).
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-qwen-test-')));
const work = path.join(home, 'work');
const orbit = path.join(home, 'orbit');
const bin = path.join(home, 'fake-qwen.mjs');
const contexts = path.join(orbit, 'contexts.json');
const port = Number(process.env.SMOKE_QWEN_PORT || 47824);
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
  const { ORBIT_PARENT_PID, ORBIT_LIFELINE, ORBIT_WEB_DIST, ORBIT_APP, QWEN_HOME, QWEN_RUNTIME_DIR, ...env } = process.env;
  server = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'index.js')], {
    env: { ...env, HOME: home, ORBIT_HOME: orbit, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_CONTEXTS_FILE: contexts, ORBIT_QWEN_BIN: bin, ORBIT_KIMI_BIN: path.join(home, 'no-kimi'), ORBIT_OPENCODE_BIN: path.join(home, 'no-opencode'),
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
  // The stand-in writes what qwen 0.30 writes: one record per line under projects/<folder>/chats, a session file per
  // running process, and OSC 7501 reports (the first one cut in two, as a terminal may deliver it).
  fs.writeFileSync(bin, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
// Flags as qwen's parser (yargs) reads them: --name=value, or --name value when the value does not start with a dash.
const flag = (name) => {
  const eq = args.find((a) => a.startsWith(name + '='));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('-') ? args[i + 1] : null;
};
if (args[0] === '--version') { console.log('0.30.8'); process.exit(0); }
const qwen = path.join(process.env.HOME, '.qwen');
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
const id = resume || (args.includes('--session-id') ? args[args.indexOf('--session-id') + 1] : randomUUID());
const chats = path.join(qwen, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), 'chats');
const file = path.join(chats, id + '.jsonl');
if (resume && !fs.existsSync(file)) { console.error('No saved session found with ID ' + id); process.exit(1); }
fs.mkdirSync(path.join(qwen, 'sessions'), { recursive: true });
fs.writeFileSync(path.join(qwen, 'sessions', process.pid + '.json'), JSON.stringify({ pid: process.pid, sessionId: id, cwd: process.cwd() }));
const write = (o) => {
  fs.mkdirSync(chats, { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ uuid: randomUUID(), sessionId: id, timestamp: new Date().toISOString(), cwd: process.cwd(), version: '0.30.8', ...o }) + '\\n');
};
const report = (state) => process.stdout.write('\\x1b]7501;state=' + state + ':app=qwen-code\\x07');
let blocked = false;
function send(text) {
  if (blocked) { blocked = false; report('working'); write({ type: 'assistant', message: { role: 'model', parts: [{ text: 'Approved' }] } }); return report('done'); }
  write({ type: 'user', provenance: 'real_user', message: { role: 'user', parts: [{ text }] } });
  write({ type: 'system', subtype: 'permission_context_snapshot', message: { role: 'user', parts: [{ text: '<system-reminder>hidden</system-reminder>' }] } });
  report('working');
  if (text === 'approve') { blocked = true; return report('blocked:kind=permission'); }
  setTimeout(() => {
    write({ type: 'assistant', message: { role: 'model', parts: [{ text: 'thinking', thought: true }, { text: 'Echo ' + text }] } });
    console.log('reply', text);
    report('done');
  }, 150);
}
process.stdout.write('Qwen Code ' + (resume ? 'resumed ' : 'new ') + id + '\\r\\n\\x1b]75');
setTimeout(() => {
  process.stdout.write('01;state=idle:app=qwen-code\\x07');
  const prompt = flag('--prompt-interactive');
  if (prompt) send(prompt);
}, 100);
process.on('exit', () => { try { fs.unlinkSync(path.join(qwen, 'sessions', process.pid + '.json')); } catch {} });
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
  const accounts = async () => (await request('accounts')).accounts.filter((a) => a.agent === 'qwen');
  let [account] = await accounts();
  assert.equal(account.id, 'qwen');
  assert.equal(account.loggedIn, false);
  assert.equal(account.signIn, 'terminal');
  assert.deepEqual(account.spaces, ['demo']);
  const login = await fetch(base + '/api/accounts/qwen/login', { method: 'POST', body: '{}' });
  assert.equal((await login.json()).error, 'sign_in_in_terminal');
  const switched = await fetch(base + '/api/spaces/demo/account', { method: 'PUT', body: JSON.stringify({ agent: 'qwen', account: 'new' }) });
  assert.equal(switched.status, 400);
  fs.mkdirSync(path.join(home, '.qwen'), { recursive: true });
  fs.writeFileSync(path.join(home, '.qwen', 'settings.json'), JSON.stringify({ security: { auth: { selectedType: 'openai' } }, model: { name: 'qwen3-coder-plus' } }));
  console.log('PASS Qwen Code: one sign-in for every Space, set up in its terminal');

  const list = () => request('agents?space=demo');
  const options = { spaceId: 'demo', projectId: 'sample', agentKind: 'qwen' };
  const chat = await request('agents', { ...options, prompt: 'Fix the invoice export', name: 'Invoices' });
  assert.match(chat.id, /^[0-9a-f-]{36}$/);
  assert.ok(chat.attachable && !chat.pending && !chat.job);
  assert.equal(chat.agentKind, 'qwen');
  assert.equal(chat.account, 'qwen');
  const url = 'agents/' + chat.id;
  const current = () => request(url);
  await waitFor(async () => (await current()).lastReply === 'Echo Fix the invoice export', 'the first reply');
  await waitFor(async () => (await current()).status === 'idle', 'idle after the first turn');
  let a = await current();
  assert.equal(a.name, 'Invoices');
  assert.equal(a.projectId, 'sample');
  assert.equal(a.userCount, 1);
  [account] = await accounts();
  assert.equal(account.loggedIn, true);
  assert.equal(account.label, 'qwen3-coder-plus');
  const messages = await request(url + '/messages');
  assert.deepEqual(messages.messages.map((m) => m.text), ['Fix the invoice export', 'Echo Fix the invoice export']);
  const search = (q) => request('agents/search', { q });
  await waitFor(async () => (await search('invoice export')).results.some((r) => r.agent.id === chat.id && r.snippet), 'search');
  assert.equal((await search('hidden')).results.length, 0);
  assert.equal((await search('thinking')).results.length, 0);
  console.log('PASS Qwen Code: a new chat has its id at once, its first prompt, history and search');

  // A first prompt that starts with a dash is the prompt, not one of qwen's flags (--yolo would skip every approval).
  const dashed = await request('agents', { ...options, prompt: '--yolo' });
  await waitFor(async () => (await request('agents/' + dashed.id)).lastReply === 'Echo --yolo', 'the reply to a dash-led prompt');
  await request('agents/' + dashed.id + '/stop', {});
  console.log('PASS Qwen Code: a first prompt that starts with a dash');

  await request(url + '/send', { text: 'approve', submit: true });
  await waitFor(async () => (await current()).status === 'needs_input', 'needs input');
  await request(url + '/send', { text: '', submit: true });
  await waitFor(async () => (await current()).status === 'idle', 'idle after the approval');
  await request(url + '/stop', {});
  assert.equal((await current()).status, 'dormant');
  await request(url + '/send', { text: 'Follow up', submit: true }); // resumes it, waits for its prompt, then types
  await waitFor(async () => (await current()).lastReply === 'Echo Follow up', 'the reply after resume');
  assert.ok((await current()).attachable);
  const after = await request(url + '/messages?after=' + messages.cursor);
  assert.ok(after.messages.some((m) => m.text === 'Follow up'));
  await request(url + '/stop', {});
  console.log('PASS Qwen Code: approvals, stop, and a message that resumes the chat');

  // Open in another terminal: listed as running there; Move here ends it there and continues it in Real.
  const other = spawn(bin, ['--resume', chat.id], { cwd: path.join(work, 'sample'), env: { ...process.env, HOME: home }, stdio: ['pipe', 'ignore', 'ignore'] });
  others.push(other);
  await waitFor(async () => (await current()).status === 'live_elsewhere', 'live elsewhere');
  const resumeThere = await fetch(base + '/api/' + url + '/resume', { method: 'POST', body: '{}' });
  assert.equal(resumeThere.status, 409);
  const moved = await request(url + '/take-over', {});
  assert.ok(moved.attachable);
  await waitFor(() => other.exitCode !== null || other.signalCode !== null, 'the other terminal to close');
  console.log('PASS Qwen Code: a chat open in another terminal, and Move here');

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
  console.log('PASS Qwen Code: an empty chat goes when closed, history after a restart, and a missing CLI');
} finally {
  for (const p of others) if (p.exitCode === null) p.kill();
  await quit();
  fs.rmSync(home, { recursive: true, force: true });
}
