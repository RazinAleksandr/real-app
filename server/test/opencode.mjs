// OpenCode end to end with a local stand-in (the database and status reports of opencode 2.6), an isolated HOME and
// the chat's whole life: a new chat under the id Real picks with its first prompt, status from OSC 7501, Real's copy of
// its messages (only finished replies), history, search, stop (which interrupts the turn in the OpenCode service),
// resume, chats made in another terminal, and a chat closed before its first message.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { opencodeMessage, readMessages } from '../lib/chat.js';

// ---- the copy's records, without a server ----
assert.deepEqual(opencodeMessage({ type: 'user', ts: 5, text: 'Fix the build', seq: 1 }), { role: 'user', ts: 5, text: 'Fix the build' });
assert.equal(opencodeMessage({ type: 'tool', ts: 5, name: 'shell', title: 'pwd', status: 'ok', seq: 2 }), null);
const sample = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'real-opencode-rec-')), 'ses.jsonl');
fs.writeFileSync(sample, [
  { type: 'user', ts: 1, text: 'run pwd', seq: 1 },
  { type: 'tool', ts: 2, name: 'shell', title: 'Print the folder', status: 'ok', output: '/Users/dev/acme', seq: 2 },
  { type: 'assistant', ts: 3, text: 'You are in acme.', seq: 2 },
].map((o) => JSON.stringify(o)).join('\n') + '\n');
const page = await readMessages(sample, { format: 'opencode' });
assert.deepEqual(page.messages.map((m) => [m.role, m.text || `${m.tool.title} ${m.tool.status} ${m.tool.output}`]),
  [['user', 'run pwd'], ['tool', 'Print the folder ok /Users/dev/acme'], ['assistant', 'You are in acme.']]);
fs.rmSync(path.dirname(sample), { recursive: true, force: true });
console.log('PASS OpenCode: chat records');

// ---- a server with a stand-in opencode ----
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-opencode-test-')));
const work = path.join(home, 'work');
const orbit = path.join(home, 'orbit');
const bin = path.join(home, 'fake-opencode.mjs');
const contexts = path.join(orbit, 'contexts.json');
const dbFile = path.join(home, '.local', 'share', 'opencode', 'opencode.db');
const envFile = path.join(home, 'opencode-env.json');
const port = Number(process.env.SMOKE_OPENCODE_PORT || 47826);
const servicePort = port + 1;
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
async function type(id, data) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/term?agent=${encodeURIComponent(id)}&cols=100&rows=30`);
  await once(ws, 'open');
  await sleep(200);
  ws.send(data);
  await sleep(200);
  ws.close();
}
async function start() {
  const { ORBIT_PARENT_PID, ORBIT_LIFELINE, ORBIT_WEB_DIST, ORBIT_APP, XDG_DATA_HOME, XDG_STATE_HOME, XDG_CONFIG_HOME, OPENCODE_DB, OPENCODE_CONFIG_DIR, ...env } = process.env;
  server = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'index.js')], {
    env: { ...env, HOME: home, ORBIT_HOME: orbit, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_CONTEXTS_FILE: contexts, ORBIT_OPENCODE_BIN: bin,
      ORBIT_QWEN_BIN: path.join(home, 'no-qwen'), ORBIT_KIMI_BIN: path.join(home, 'no-kimi'), ORBIT_AGY_BIN: '/usr/bin/false',
      ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false', ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1' },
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
// The OpenCode service, as far as Real talks to it: Stop interrupts the chat's turn there.
const interrupts = [];
const service = http.createServer((req, res) => {
  interrupts.push({ url: req.url, auth: req.headers.authorization });
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end('{"data":{"interrupted":true}}');
});
try {
  fs.mkdirSync(path.join(work, 'sample'), { recursive: true });
  fs.mkdirSync(orbit);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.writeFileSync(contexts, JSON.stringify({ contexts: { demo: { title: 'Demo', folders: [work] } } }));
  service.listen(servicePort, '127.0.0.1');
  await once(service, 'listening');
  fs.mkdirSync(path.join(home, '.local', 'state', 'opencode'), { recursive: true });
  fs.writeFileSync(path.join(home, '.local', 'state', 'opencode', 'service.json'), JSON.stringify({ id: 'x', version: '2.6.6', url: `http://127.0.0.1:${servicePort}`, pid: process.pid, password: 'pw' }));
  // The stand-in keeps what opencode 2.6 keeps: sessions in session_v2 under the id given with --session, made at the
  // first message; user, assistant and idle messages in session_message; a reply's text, thinking and tools in
  // session_part (the reply is complete once time.completed is set); OSC 7501 reports with and without the session id.
  fs.writeFileSync(bin, `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log(fs.existsSync(${JSON.stringify(path.join(home, 'v1'))}) ? '1.19.6' : 'opencode v2.6.6'); process.exit(0); }
fs.writeFileSync(${JSON.stringify(envFile)}, JSON.stringify(process.env));
const id = args[args.indexOf('--session') + 1];
const prompt = args.find((a) => a.startsWith('--prompt='))?.slice(9);
const db = new DatabaseSync(${JSON.stringify(dbFile)});
const now = () => Date.now();
let seq = db.prepare('SELECT max(seq) AS s FROM session_message WHERE session_id = ?').get(id)?.s ?? 0;
const msg = (type, data) => {
  const mid = 'msg_' + Math.random().toString(36).slice(2);
  db.prepare('INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, ?, ?, ?, ?)').run(mid, id, type, ++seq, now(), JSON.stringify(data));
  db.prepare('UPDATE session_v2 SET time_updated = ? WHERE id = ?').run(now(), id);
  return mid;
};
const part = (mid, ordinal, data) => db.prepare('INSERT INTO session_part (message_id, session_id, ordinal, type, data) VALUES (?, ?, ?, ?, ?)').run(mid, id, ordinal, data.type, JSON.stringify(data));
const report = (s) => process.stdout.write('\\x1b]7501;' + s + '\\x07');
let waiting = null;
function finish(mid, text) {
  part(mid, 2, { type: 'text', text });
  db.prepare('UPDATE session_message SET data = ? WHERE id = ?').run(JSON.stringify({ time: { created: now(), completed: now() }, content: [], finish: 'stop' }), mid);
  msg('idle', { outcome: 'succeeded' });
  console.log('reply', text);
  report('state=clear:id=' + id);
  report('state=idle:app=opencode');
}
function send(text) {
  if (waiting) { const w = waiting; waiting = null; report('state=working:app=opencode'); return finish(w, 'Approved'); }
  if (!db.prepare('SELECT 1 FROM session_v2 WHERE id = ?').get(id)) {
    db.prepare('INSERT INTO session_v2 (id, directory, time_created, time_updated) VALUES (?, ?, ?, ?)').run(id, process.cwd(), now(), now());
  }
  msg('user', { text, files: [] });
  report('state=working:app=opencode');
  report('state=working:id=' + id + ':app=opencode');
  const mid = msg('assistant', { time: { created: now() }, content: [] });
  part(mid, 0, { type: 'reasoning', text: 'thinking hard' });
  if (text === 'run pwd') part(mid, 1, { type: 'tool', name: 'shell', state: { status: 'completed', input: { command: 'pwd', description: 'Print the folder' }, content: [{ type: 'text', text: '/Users/dev/acme' }] } });
  if (text === 'approve') { waiting = mid; return report('state=blocked:id=' + id + ':kind=permission:app=opencode'), report('state=blocked:kind=permission:app=opencode'); }
  if (text === 'slow') return; // runs until interrupted
  setTimeout(() => finish(mid, 'Echo ' + text), 150);
}
process.stdout.write('OpenCode\\r\\n');
setTimeout(() => { report('state=idle:app=opencode'); if (prompt) setTimeout(() => send(prompt), 50); }, 100);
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
  // The database as opencode 2 makes it, with chats from another terminal: one finished, one archived, a sub-agent's.
  // In WAL mode, as opencode keeps it: the server's scans read it while the stand-in writes, and with the default
  // journal a read at that moment made the stand-in's write fail ("database is locked") and the stand-in quit.
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER,
      time_archived INTEGER, time_busy INTEGER, time_idle INTEGER, idle_outcome TEXT);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT);
    CREATE TABLE session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, type TEXT, call_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);`);
  const old = 'ses_d6ba9c915ffeSQisE6BdTItgkn';
  const addOld = (id, extra = {}) => {
    db.prepare('INSERT INTO session_v2 (id, directory, time_created, time_updated, parent_id, time_archived) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, path.join(work, 'sample'), 1797785007851, 1797785008171, extra.parent || null, extra.archived || null);
    db.prepare("INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, 'user', 1, 1797785007858, ?)").run(id + 'u', id, JSON.stringify({ text: `Plan the release (${id.slice(-4)})` }));
    db.prepare("INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, 'synthetic', 2, 1797785007859, ?)").run(id + 's', id, JSON.stringify({ text: 'The server restarted' }));
    db.prepare("INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, 'assistant', 3, 1797785007864, ?)").run(id + 'a', id, JSON.stringify({ time: { completed: 1797785008171 }, content: [] }));
    db.prepare("INSERT INTO session_part (message_id, session_id, ordinal, type, data) VALUES (?, ?, 0, 'text', ?)").run(id + 'a', id, JSON.stringify({ type: 'text', text: 'Three steps.' }));
    db.prepare("INSERT INTO session_message (id, session_id, type, seq, time_created, data) VALUES (?, ?, 'idle', 4, 1797785008173, ?)").run(id + 'i', id, '{"outcome":"succeeded"}');
  };
  addOld(old);
  addOld('ses_d6ba9ff54ffejWr9XcKsZRJJrD', { archived: 1797785009000 });
  addOld('ses_d6baa15eeffe72CoBBL705di4P', { parent: old });
  db.close();
  fs.mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'opencode', 'opencode.json'), '{\n  "model": "deepseek/deepseek-chat"\n}\n');

  await start();
  const accounts = async () => (await request('accounts')).accounts.filter((a) => a.agent === 'opencode');
  const [account] = await waitFor(async () => { const l = await accounts(); return l[0]?.loggedIn != null && l; }, 'the account');
  assert.equal(account.id, 'opencode');
  assert.equal(account.loggedIn, true);
  assert.equal(account.label, 'deepseek/deepseek-chat');
  assert.equal(account.signIn, 'terminal');
  const login = await fetch(base + '/api/accounts/opencode/login', { method: 'POST', body: '{}' });
  assert.match((await login.json()).message, /\/connect/);
  console.log('PASS OpenCode: one setup for every Space, its model from opencode.json');

  const list = () => request('agents?space=demo');
  const byId = async (id) => (await list()).find((x) => x.id === id);
  const listed = await waitFor(() => byId(old), 'a chat from another terminal');
  assert.equal(listed.agentKind, 'opencode');
  assert.equal(listed.projectId, 'sample');
  assert.equal(listed.name, 'Plan the release (tgkn)');
  assert.equal(listed.status, 'dormant');
  assert.deepEqual((await request('agents/' + old + '/messages')).messages.map((m) => m.text), ['Plan the release (tgkn)', 'Three steps.']);
  const all = await list();
  assert.ok(!all.some((x) => x.id === 'ses_d6ba9ff54ffejWr9XcKsZRJJrD'), 'an archived chat is left out');
  assert.ok(!all.some((x) => x.id === 'ses_d6baa15eeffe72CoBBL705di4P'), 'a sub-agent is left out');
  console.log('PASS OpenCode: chats from another terminal, without archived ones and sub-agents');

  const options = { spaceId: 'demo', projectId: 'sample', agentKind: 'opencode' };
  const created = await request('agents', { ...options, prompt: '-n Fix the invoice export', name: 'Invoices' });
  assert.match(created.id, /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/);
  assert.ok(created.attachable && !created.pending);
  assert.equal(created.account, 'opencode');
  const id = created.id;
  const url = 'agents/' + id;
  const current = () => request(url);
  await waitFor(async () => (await current()).lastReply === 'Echo -n Fix the invoice export', 'the first reply');
  await waitFor(async () => (await current()).status === 'idle', 'idle after the first turn');
  const a = await current();
  assert.equal(a.name, 'Invoices');
  assert.equal(a.userCount, 1);
  const env = JSON.parse(fs.readFileSync(envFile, 'utf8'));
  assert.equal(env.OPENCODE_DISABLE_AUTOUPDATE, '1');
  assert.deepEqual(Object.keys(env).filter((k) => k.startsWith('ORBIT_')), [], 'Real’s variables stay out of the OpenCode service');
  await request(url + '/send', { text: 'run pwd', submit: true });
  await waitFor(async () => (await current()).lastReply === 'Echo run pwd', 'the reply with a tool');
  const messages = (await request(url + '/messages')).messages;
  assert.deepEqual(messages.map((m) => m.text || `${m.tool.name}: ${m.tool.title} ${m.tool.status} ${m.tool.output}`),
    ['-n Fix the invoice export', 'Echo -n Fix the invoice export', 'run pwd', 'shell: Print the folder ok /Users/dev/acme', 'Echo run pwd']);
  const search = (q) => request('agents/search', { q });
  await waitFor(async () => (await search('invoice export')).results.some((r) => r.agent.id === id && r.snippet), 'search');
  assert.equal((await search('thinking')).results.length, 0);
  console.log('PASS OpenCode: a new chat under the id Real picks, its first prompt, tools, search');

  await request(url + '/send', { text: 'approve', submit: true });
  await waitFor(async () => (await current()).status === 'needs_input', 'needs input');
  await sleep(600);
  assert.ok(!(await request(url + '/messages')).messages.some((m) => m.text === 'Approved'), 'an unfinished reply is not copied');
  await type(id, '\r');
  await waitFor(async () => (await current()).lastReply === 'Approved', 'the reply after the approval');
  await request(url + '/send', { text: 'slow', submit: true });
  await waitFor(async () => (await current()).status === 'working', 'working');
  await request(url + '/stop', {});
  assert.equal((await current()).status, 'dormant');
  assert.deepEqual(interrupts, [{ url: `/api/session/${id}/interrupt`, auth: `Basic ${Buffer.from('opencode:pw').toString('base64')}` }]);
  await request(url + '/send', { text: 'Follow up', submit: true }); // resumes it, waits for its prompt, then types
  await waitFor(async () => (await current()).lastReply === 'Echo Follow up', 'the reply after resume');
  assert.ok((await current()).attachable);
  assert.equal(interrupts.length, 1);
  await request(url + '/stop', {});
  assert.equal(interrupts.length, 1, 'an idle chat is closed without an interrupt');
  console.log('PASS OpenCode: approvals, stop interrupts the turn in the OpenCode service, a message resumes the chat');

  const blank = await request('agents', { ...options, name: 'Empty' });
  assert.ok(blank.attachable);
  await request('agents/' + blank.id + '/stop', {});
  await waitFor(async () => !(await list()).some((x) => x.id === blank.id), 'the empty chat to go');
  await quit();
  await start();
  await waitFor(async () => (await list()).some((x) => x.id === id && x.name === 'Invoices' && x.userCount === 5), 'the chat after a restart');
  // Taken back in OpenCode (/undo): Real's copy follows.
  const db2 = new DatabaseSync(dbFile);
  db2.prepare("DELETE FROM session_message WHERE session_id = ? AND seq > (SELECT min(seq) FROM session_message WHERE session_id = ? AND type = 'idle')").run(id, id);
  db2.prepare('UPDATE session_v2 SET time_updated = ? WHERE id = ?').run(Date.now(), id);
  db2.close();
  await waitFor(async () => (await current()).userCount === 1, 'the copy after /undo');
  const fake = fs.readFileSync(bin);
  fs.unlinkSync(bin);
  await waitFor(async () => (await accounts()).length === 0, 'the account to go with the CLI');
  const missing = await fetch(base + '/api/agents', { method: 'POST', body: JSON.stringify(options) });
  assert.equal((await missing.json()).error, 'not_installed');
  // OpenCode 1 (a bare version) is not run: Real says to update it.
  fs.writeFileSync(path.join(home, 'v1'), '');
  fs.writeFileSync(bin, fake, { mode: 0o755 });
  await waitFor(async () => (await accounts())[0]?.problem === 'outdated', 'OpenCode 1 to show');
  const outdated = await (await fetch(base + '/api/agents', { method: 'POST', body: JSON.stringify(options) })).json();
  assert.equal(outdated.error, 'not_installed');
  assert.match(outdated.message, /OpenCode 2/);
  console.log('PASS OpenCode: an empty chat goes when closed, history after a restart and after /undo, OpenCode 1, a missing CLI');
} finally {
  for (const p of others) if (p.exitCode === null) p.kill();
  await quit();
  service.close();
  fs.rmSync(home, { recursive: true, force: true });
}
