// `orbit tail` reads any chat Real can show: node test/tail.mjs
// A Claude Code chat (stopped, transcript only) and a Codex chat (rollout only) both print their last messages.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-tail-')));
const home = path.join(tmp, 'user');
const orbitHome = path.join(tmp, 'orbit');
const project = path.join(tmp, 'personal', 'site');
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
fs.mkdirSync(orbitHome, { recursive: true });
fs.writeFileSync(path.join(tmp, 'contexts.json'), JSON.stringify({ contexts: {
  personal: { title: 'Personal', folders: [path.join(tmp, 'personal')] },
} }));

const claudeId = 'aaaaaaaa-1111-4000-8000-000000000001';
const codexId = 'cccccccc-0000-7000-8000-000000000002';
const emptyId = 'eeeeeeee-1111-4000-8000-000000000003';
const slug = project.replace(/[^a-zA-Z0-9]/g, '-');
const transcript = path.join(home, '.claude', 'projects', slug);
fs.mkdirSync(transcript, { recursive: true });
const ts = (n) => new Date(Date.UTC(2026, 11, 6, 10, 0, n)).toISOString();
const rec = (o) => JSON.stringify(o) + '\n';
fs.writeFileSync(path.join(transcript, `${claudeId}.jsonl`), [
  rec({ type: 'user', timestamp: ts(1), sessionId: claudeId, cwd: project, message: { role: 'user', content: 'Add a dark mode toggle' } }),
  rec({ type: 'assistant', timestamp: ts(2), sessionId: claudeId, cwd: project, message: { role: 'assistant', content: [{ type: 'text', text: 'Looking at the header.' }] } }),
  rec({ type: 'assistant', timestamp: ts(3), sessionId: claudeId, cwd: project, message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }] } }),
  rec({ type: 'user', timestamp: ts(4), sessionId: claudeId, cwd: project, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'all 9 pass', is_error: false }] } }),
  rec({ type: 'assistant', timestamp: ts(5), sessionId: claudeId, cwd: project, message: { role: 'assistant', content: [{ type: 'text', text: 'Done: the toggle is in the header.' }] } }),
].join(''));
fs.writeFileSync(path.join(transcript, `${emptyId}.jsonl`), [
  rec({ type: 'custom-title', customTitle: 'empty chat', sessionId: emptyId }),
].join(''));

const codexHome = path.join(home, '.codex');
const codexDir = path.join(codexHome, 'sessions', '2026', '01', '01');
fs.mkdirSync(codexDir, { recursive: true });
const codexRollout = path.join(codexDir, `rollout-2026-01-01T10-00-00-${codexId}.jsonl`);
const item = (it, n) => rec({ timestamp: ts(n), type: 'event_msg', payload: { type: 'item_completed', item: it } });
fs.writeFileSync(codexRollout, [
  rec({ timestamp: ts(1), type: 'session_meta', payload: { id: codexId, cwd: project } }),
  item({ type: 'UserMessage', content: [{ type: 'text', text: 'What does main.go do?' }] }, 2),
  item({ type: 'CommandExecution', command: ['/bin/zsh', '-lc', 'cat main.go'], parsed_cmd: [{ cmd: 'cat main.go' }], status: 'completed', aggregated_output: 'package main', exit_code: 0 }, 3),
  item({ type: 'AgentMessage', content: [{ type: 'output_text', text: 'It starts the server.' }], phase: 'final_answer' }, 4),
].join(''));

const fake = path.join(tmp, 'claude');
fs.writeFileSync(fake, `#!/usr/bin/env node
const a = process.argv[2];
if (a === 'auth') console.log(JSON.stringify({ loggedIn: true, email: 'dev@personal.example', authMethod: 'claude.ai' }));
else if (a === 'agents') console.log('[]');
else console.log('{}');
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
    ORBIT_PORT: String(port), ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1',
    ORBIT_CLAUDE_BIN: fake, ORBIT_CODEX_BIN: path.join(tmp, 'none-codex'), ORBIT_CTX_BIN: path.join(tmp, 'none-ctx'),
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
const orbit = (args, env = { ORBIT_URL: `http://127.0.0.1:${port}` }) =>
  new Promise((resolve) => {
    const { ORBIT_PORT: _port, ORBIT_HOME: _home, ...clean } = base;
    execFile(process.execPath, [path.join(SERVER_DIR, 'bin', 'orbit.js'), ...args], { env: { ...clean, ...env }, timeout: 60000 }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code ?? 1 : 0, out: stdout.trim(), err: stderr.trim() }));
  });

let failed = 0;
let total = 0;
const test = async (name, fn) => {
  total++;
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} (${e.message.split('\n').slice(0, 8).join(' | ')})`); }
};

try {
  await until(() => log.includes('listening on'), 'the server did not start');
  await until(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/api/agents?all=1`)).json();
    return list.some((a) => a.id === claudeId) && list.some((a) => a.id === codexId) && list.some((a) => a.id === emptyId);
  }, 'claude, codex and empty chats listed');

  await test('a stopped Claude Code chat prints its messages, oldest first, and exits 0', async () => {
    const r = await orbit(['tail', claudeId.slice(0, 8)]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /\[you\] Add a dark mode toggle/);
    assert.match(r.out, /Looking at the header\./);
    assert.match(r.out, /\[tool\] Bash: Run the tests — all 9 pass/);
    assert.match(r.out, /Done: the toggle is in the header\./);
    assert.ok(r.out.indexOf('Add a dark mode toggle') < r.out.indexOf('Done: the toggle is in the header.'), r.out);
  });

  await test('a Codex chat prints its messages and exits 0', async () => {
    const r = await orbit(['tail', codexId.slice(-8)]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /\[you\] What does main.go do\?/);
    assert.match(r.out, /\[tool\] Bash: cat main.go — package main/);
    assert.match(r.out, /\[assistant\] It starts the server\./);
  });

  await test('--json returns the messages as the server returns them', async () => {
    const r = await orbit(['tail', claudeId.slice(0, 8), '--json']);
    assert.equal(r.code, 0, r.err);
    const msgs = JSON.parse(r.out);
    assert.ok(Array.isArray(msgs));
    assert.equal(msgs[0].role, 'user');
    assert.equal(msgs[0].text, 'Add a dark mode toggle');
    assert.equal(msgs[msgs.length - 1].role, 'assistant');
  });

  await test('--limit N limits how many messages are printed', async () => {
    const r = await orbit(['tail', claudeId.slice(0, 8), '--json', '--limit', '2']);
    assert.equal(r.code, 0, r.err);
    const msgs = JSON.parse(r.out);
    assert.equal(msgs.length, 2);
    assert.equal(msgs[msgs.length - 1].role, 'assistant');
    assert.equal(msgs[msgs.length - 1].text, 'Done: the toggle is in the header.');
  });

  await test('a chat without messages gets a short line and exits 0', async () => {
    const r = await orbit(['tail', emptyId.slice(0, 8)]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '(no messages)');
  });

  await test('an unknown chat is an error', async () => {
    const r = await orbit(['tail', 'no-such-chat']);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /no chat matches/);
  });
} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
} finally {
  server.kill('SIGTERM');
  await Promise.race([once(server, 'exit'), sleep(5000)]);
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
