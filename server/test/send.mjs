// `orbit send` from a chat to another chat, against the real server with a stand-in `claude`: node test/send.mjs
// A chat is found by name in every Space (--space by id or title; an ambiguous name lists the matches with their Space
// and project), a stopped chat is started by the send (`claude attach` wakes it, as the composer's send does), a working
// one gets the message typed in (Claude queues it), and the command says what happened. The `orbit` command Real
// writes into ORBIT_HOME/bin reaches this server without ORBIT_PORT or ORBIT_URL. No account, no model call.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-send-')));
const home = path.join(tmp, 'user');
const orbitHome = path.join(tmp, 'orbit');
const STATE = path.join(tmp, 'jobs.json');
const TYPED = path.join(tmp, 'typed');
const personal = path.join(tmp, 'personal');
const work = path.join(tmp, 'work');
for (const d of [path.join(home, '.claude'), path.join(personal, 'site'), path.join(work, 'site'), TYPED]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(tmp, 'contexts.json'), JSON.stringify({ contexts: {
  personal: { title: 'Personal', folders: [personal] },
  work: { title: 'Work', folders: [work] },
} }));

// The chats: two named "notes" (one per Space), a stopped one and a working one. A running job's pid is this test's.
const sid = (id8) => `${id8}-0000-4000-8000-000000000001`;
fs.writeFileSync(STATE, JSON.stringify({
  '1111aaaa': { name: 'site-chat', cwd: path.join(personal, 'site'), running: false },
  '2222bbbb': { name: 'notes', cwd: path.join(personal, 'site'), running: true, pid: process.pid, status: 'idle' },
  '3333cccc': { name: 'notes', cwd: path.join(work, 'site'), running: false },
  '4444dddd': { name: 'busy-chat', cwd: path.join(work, 'site'), running: true, pid: process.pid, status: 'busy' },
}));

// `claude attach <job>` wakes a stopped job (as Claude Code does: "Waking session…", then its prompt) and records what
// is typed into it.
const fake = path.join(tmp, 'claude');
fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const argv = process.argv.slice(2);
const STATE = ${JSON.stringify(STATE)};
const jobs = JSON.parse(fs.readFileSync(STATE, 'utf8'));
if (argv[0] === 'auth') console.log(JSON.stringify({ loggedIn: true, email: 'dev@personal.example', authMethod: 'claude.ai' }));
else if (argv[0] === 'agents') {
  console.log(JSON.stringify(Object.entries(jobs).map(([id, j]) => ({
    id, kind: 'background', sessionId: id + '-0000-4000-8000-000000000001', cwd: j.cwd, name: j.name, startedAt: Date.now() - 60000,
    ...(j.running ? { pid: j.pid, status: j.status, state: 'done' } : { state: 'done' }),
  }))));
} else if (argv[0] === 'attach') {
  const j = jobs[argv[1]];
  const woke = !j.running;
  if (woke) Object.assign(j, { running: true, pid: process.pid, status: 'idle' });
  fs.writeFileSync(STATE, JSON.stringify(jobs));
  if (woke) process.stdout.write('Waking session…\\r\\n');
  setTimeout(() => process.stdout.write('\\u276f '), 300);
  process.stdin.setRawMode?.(true);
  process.stdin.on('data', (d) => fs.appendFileSync(path.join(${JSON.stringify(TYPED)}, argv[1]), d));
  setInterval(() => {}, 1000);
}
`, { mode: 0o755 });

const portServer = net.createServer().listen(0, '127.0.0.1');
await once(portServer, 'listening');
const { port } = portServer.address();
await new Promise((r) => portServer.close(r));
const { ORBIT_PARENT_PID: _p, ORBIT_URL: _u, ORBIT_AGENT_ID: _a, CLAUDE_CODE_SESSION_ID: _s, CLAUDE_CONFIG_DIR: _c, ...base } = process.env;
const server = spawn(process.execPath, ['index.js'], {
  cwd: SERVER_DIR,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...base, HOME: home, USERPROFILE: home, ORBIT_HOME: orbitHome, ORBIT_CONTEXTS_FILE: path.join(tmp, 'contexts.json'),
    ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1',
    ORBIT_CLAUDE_BIN: fake, ORBIT_CODEX_BIN: path.join(tmp, 'none'), ORBIT_CTX_BIN: path.join(tmp, 'none'),
    ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(home, '.claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(home, '.codex-accounts'),
  },
});
let log = '';
server.stdout.on('data', (d) => { log += d; });
server.stderr.on('data', (d) => { log += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, timeout = 10000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}\n${log.slice(-1500)}`);
    await sleep(100);
  }
};
// The CLI as a chat runs it: no ORBIT_PORT, ORBIT_URL or ORBIT_HOME of this server (unless given).
const orbit = (args, { bin = [process.execPath, path.join(SERVER_DIR, 'bin', 'orbit.js')], env = { ORBIT_URL: `http://127.0.0.1:${port}` } } = {}) =>
  new Promise((resolve) => {
    const { ORBIT_PORT: _port, ORBIT_HOME: _home, ...clean } = base;
    execFile(bin[0], [...bin.slice(1), ...args], { env: { ...clean, ...env }, timeout: 60000 }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code ?? 1 : 0, out: stdout.trim(), err: stderr.trim() }));
  });
const typed = (id8) => { try { return fs.readFileSync(path.join(TYPED, id8), 'utf8'); } catch { return ''; } };

let failed = 0;
let total = 0;
const test = async (name, fn) => {
  total++;
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} (${e.message.split('\n').slice(0, 8).join(' | ')})`); }
};

try {
  await until(() => log.includes('listening on'), 'the server did not start');
  await until(async () => (await (await fetch(`http://127.0.0.1:${port}/api/agents?all=1`)).json()).length === 4, 'the four chats listed');

  await test('sent from inside a chat: the graph has who, to whom and when, windows hear of it, and no text is kept or sent', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/events`);
    const heard = [];
    ws.on('message', (d) => heard.push(JSON.parse(d)));
    await once(ws, 'open');
    const t0 = Date.now();
    const say = (from, to, text) => orbit(['send', to, text], { env: { ORBIT_URL: `http://127.0.0.1:${port}`, ORBIT_AGENT_ID: sid(from) } });
    for (const [from, to, text] of [['4444dddd', '2222bbbb', 'collect the figures'], ['2222bbbb', '4444dddd', 'figures are ready']]) {
      const r = await say(from, to, text);
      assert.equal(r.code, 0, r.err);
    }
    const talks = await until(() => { const t = heard.filter((m) => m.type === 'talk'); return t.length === 2 && t; }, 'two talk events', 5000);
    ws.close();
    assert.deepEqual(Object.keys(talks[0]).sort(), ['at', 'source', 'target', 'type']);
    const { edges } = await (await fetch(`http://127.0.0.1:${port}/api/graph`)).json();
    const [there, back] = [['4444dddd', '2222bbbb'], ['2222bbbb', '4444dddd']].map(([a, b]) => edges.find((e) => e.type === 'delegates' && e.source === sid(a) && e.target === sid(b)));
    assert.ok(there.since >= t0 && there.since === there.at && back.since > there.since, JSON.stringify([there, back]));
    assert.ok(!/figures/.test(fs.readFileSync(path.join(orbitHome, 'state.json'), 'utf8')), 'the text is in state.json');
    for (const id of ['2222bbbb', '4444dddd']) fs.rmSync(path.join(TYPED, id), { force: true });
  });

  await test('a stopped chat, by name from another Space\'s chat: started and sent, and the command says so', async () => {
    const r = await orbit(['send', 'site-chat', 'Here are the instructions: ship it.']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, 'Sent to «site-chat» (Personal · site); it was stopped, now running.');
    const job = JSON.parse(fs.readFileSync(STATE, 'utf8'))['1111aaaa'];
    assert.ok(job.running, 'the job was not woken');
    await until(() => typed('1111aaaa').includes('Here are the instructions: ship it.\r'), 'the text typed and submitted', 5000);
  });

  await test('a name in two Spaces: an error that lists both with Space · project and status, and sends nothing', async () => {
    const r = await orbit(['send', 'notes', 'hello']);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /"notes" matches 2 chats; give its id, or --space:/);
    assert.match(r.err, /2222bbbb {2}notes {2}\(Personal · site, idle\)/);
    assert.match(r.err, /3333cccc {2}notes {2}\(Work · site, dormant\)/);
    assert.equal(typed('2222bbbb') + typed('3333cccc'), '');
  });

  await test('…--space by title picks one (here the stopped one in Work, which starts)', async () => {
    const r = await orbit(['send', 'notes', 'from personal', '--space', 'Work']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, 'Sent to «notes» (Work · site); it was stopped, now running.');
    await until(() => typed('3333cccc').includes('from personal\r'), 'typed into the Work chat', 5000);
    assert.equal(typed('2222bbbb'), '');
  });

  await test('…--space by id, and a Space that does not exist is named with the ones that do', async () => {
    const r = await orbit(['send', 'notes', 'by id', '--space', 'personal']);
    assert.equal(r.out, 'Sent to «notes» (Personal · site).', r.err);
    const bad = await orbit(['send', 'notes', 'x', '--space', 'Nowhere']);
    assert.equal(bad.err, 'orbit: no Space "Nowhere"; the Spaces: Personal, Work');
  });

  await test('a working chat: the message is typed in (Claude queues it) and the command says it waits', async () => {
    const r = await orbit(['send', 'busy-chat', 'when you are done, run the tests']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, 'Sent to «busy-chat» (Work · site); it is working, so the message waits in its queue until it can take it.');
    await until(() => typed('4444dddd').includes('when you are done, run the tests\r'), 'typed into the working chat', 5000);
  });

  await test('no such chat: says how to list them', async () => {
    const r = await orbit(['send', 'nobody-here', 'x']);
    assert.equal(r.err, 'orbit: no chat matches "nobody-here" (orbit agents --all lists them)');
  });

  if (process.platform !== 'win32') {
    await test('ORBIT_HOME/bin/orbit: Real\'s own command reaches this server with no ORBIT_PORT or ORBIT_URL', async () => {
      const cmd = path.join(orbitHome, 'bin', 'orbit');
      assert.ok(fs.statSync(cmd).mode & 0o100, 'not executable');
      const r = await orbit(['agents', '--all'], { bin: [cmd], env: {} });
      assert.equal(r.code, 0, r.err);
      for (const n of ['site-chat', 'notes', 'busy-chat']) assert.ok(r.out.includes(n), r.out);
    });
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
} finally {
  server.kill('SIGTERM');
  await Promise.race([once(server, 'exit'), sleep(5000)]);
  // The attach stand-ins this test started (pooled senders), if the server left any.
  for (const j of Object.values(JSON.parse(fs.readFileSync(STATE, 'utf8')))) if (j.pid && j.pid !== process.pid) try { process.kill(j.pid); } catch {}
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
