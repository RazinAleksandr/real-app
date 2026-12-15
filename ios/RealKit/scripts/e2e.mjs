#!/usr/bin/env node
// The Swift phone client (realkit-check e2e) against a real Real server: a scratch ORBIT_HOME, the local stand-in
// relay (server/test/dev-relay.mjs), relay turned on, its QR link handed to Swift. The server runs with a scratch HOME
// and a stand-in `claude`, so nothing touches the user's own server, chats or sessions. RELAY_TEST_URL=https://… runs it against a deployed relay instead.
// Run from ios/RealKit: node scripts/e2e.mjs
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(pkg, '..', '..');
const simulator = process.env.E2E_JOURNAL_SIMULATOR;
const PORT = Number(process.env.E2E_PORT) || 47813;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, p, body) =>
  (await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();

execFileSync('swift', ['build'], { cwd: pkg, stdio: 'ignore' });
const { startDevRelay } = await import(path.join(repo, 'server', 'test', 'dev-relay.mjs'));
// A stand-in Apple behind the local relay, for the notification check.
const { startFakeApns } = await import(path.join(repo, 'server', 'test', 'fake-apns.mjs'));
const apple = await startFakeApns();
const relay = process.env.RELAY_TEST_URL ? { url: process.env.RELAY_TEST_URL.replace(/\/+$/, ''), close: async () => {} } : await startDevRelay({ apns: apple.relay });

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-ios-e2e-'));
const home = path.join(TMP, 'orbit');
fs.mkdirSync(home);
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false }, classifyNotes: false }));
fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: {} }));
// A stand-in `claude` in a scratch HOME, so the scratch Mac sees no real chats: one running background chat
// ("e2e-term"), whose `claude attach` prints its size and ⏺ lines for what it is typed and for a resize.
const WORK = path.join(TMP, 'work');
fs.mkdirSync(WORK);
const transcriptDir = path.join(TMP, '.claude', 'projects', WORK.replace(/[^a-zA-Z0-9]/g, '-'));
const sourceId = '0e2e0000-0000-4000-8000-000000000002';
const targetFile = path.join(transcriptDir, '0e2e0000-0000-4000-8000-000000000001.jsonl');
if (simulator) {
  fs.mkdirSync(transcriptDir, { recursive: true });
  const reply = { type: 'assistant', cwd: WORK, sessionId: sourceId, timestamp: new Date().toISOString(),
    message: { content: [{ type: 'text', text: 'Keep the waiting count visible.' }] } };
  const prompts = ['Review the Map.', 'What should stay visible?'].map((content) => ({ ...reply, type: 'user', message: { content } }));
  fs.writeFileSync(path.join(transcriptDir, sourceId + '.jsonl'), [...prompts, reply].map((m) => JSON.stringify(m)).join('\n') + '\n');
}
const FAKE = path.join(TMP, 'claude');
// What the running chat was typed, and the message of the moment that is sent to it.
const TYPED = path.join(TMP, 'typed.log');
const DRAFT = 'Run the whole suite once more.';
const LOOKED = path.join(TMP, 'looked');
fs.writeFileSync(
  FAKE,
  `#!/usr/bin/env node
const [cmd] = process.argv.slice(2);
if (cmd === 'agents') {
  console.log(JSON.stringify([{ sessionId: '0e2e0000-0000-4000-8000-000000000001', id: 'e2ejob01', kind: 'background', pid: process.ppid,
    cwd: ${JSON.stringify(WORK)}, status: 'idle', name: 'e2e-term', startedAt: ${Date.now()} }]));
} else if (cmd === '-p' && process.argv.some((a) => a.includes('silent_reason'))) {
  // the proactive layer's model (one moment a chat): its first look finds an idea and something owed in the running
  // chat, the second one a step to send there, the third nothing
  const fs = require('node:fs');
  fs.appendFileSync(${JSON.stringify(LOOKED)}, '.');
  const look = fs.statSync(${JSON.stringify(LOOKED)}).size;
  const m = (kind, title, draft, chat) => ({ kind, chat, project: null, title, why: 'It stopped yesterday.', evidence: 'attached', draft, confidence: 0.6 });
  const out = { moments: look === 1 ? [m('owed', 'Check the build', 'Checked the build: …', '0e2e0000'), m('idea', 'Measure the start', 'Measure the cold start.', null)]
    : look === 2 ? [m('next_step', 'Run the suite', ${JSON.stringify(DRAFT)}, '0e2e0000')] : [], silent_reason: 'All handled.' };
  process.stdin.resume();
  process.stdin.on('end', () => setTimeout(() => console.log(JSON.stringify({ structured_output: out, total_cost_usd: 0.001, duration_ms: 5, modelUsage: { 'stand-in': {} } })), 150));
} else if (cmd === 'attach') {
  process.stdin.on('data', (d) => require('node:fs').appendFileSync(${JSON.stringify(TYPED)}, String(d)));
  const size = () => process.stdout.columns + 'x' + process.stdout.rows;
  process.stdout.write('\\x1b[32m\\u23fa\\x1b[0m attached ' + size() + '\\r\\n\\u276f ');
  process.on('SIGWINCH', () => process.stdout.write('\\r\\n\\u23fa resized ' + size() + '\\r\\n'));
  process.stdin.setRawMode(true);
  if (process.env.JOURNAL_TEST_TRANSCRIPT) {
    let draft = '';
    process.stdin.on('data', (d) => {
      draft += d.toString();
      if (draft.endsWith('\\r')) {
        require('node:fs').appendFileSync(process.env.JOURNAL_TEST_TRANSCRIPT, JSON.stringify({
          cwd: process.cwd(), timestamp: new Date().toISOString(), type: 'user', message: { content: draft.trim() }
        }) + '\\n');
        draft = '';
      }
    });
  }
  process.stdin.on('data', (d) => process.stdout.write('\\r\\n\\u23fa got ' + JSON.stringify(String(d)) + '\\r\\n'));
  process.on('SIGHUP', () => process.exit(0));
  setInterval(() => {}, 1000);
}
`,
);
fs.chmodSync(FAKE, 0o755);
// Not ORBIT_PARENT_PID: run from a terminal inside Real, the scratch server would stop with that Real.app.
const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
const server = spawn(process.execPath, ['index.js'], {
  cwd: path.join(repo, 'server'),
  stdio: 'ignore',
  env: {
    ...env, ...(simulator ? { JOURNAL_TEST_TRANSCRIPT: targetFile } : {}), HOME: TMP, ORBIT_CLAUDE_BIN: FAKE, ORBIT_CODEX_BIN: path.join(TMP, 'no-codex'),
    ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'), ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_RELAY_URL: relay.url,
  },
});

let code = 1;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await api('GET', '/api/health')).ok) break;
    } catch {}
    await sleep(250);
  }
  await api('POST', '/api/relay', { enabled: true });
  let link = null;
  for (let i = 0; i < 80 && !link; i++) {
    const r = await api('GET', '/api/relay');
    if (r.status === 'online') link = r.pair?.link;
    else await sleep(150);
  }
  if (!link) throw new Error('the scratch Mac did not get online at the relay');
  const test = simulator
    ? spawn('xcodebuild', ['-project', 'Real.xcodeproj', '-scheme', 'Real', '-destination', 'id=' + simulator,
      '-derivedDataPath', '.build/Journal', '-parallel-testing-enabled', 'NO',
      '-only-testing:JournalTests/JournalOfflineTests/testDisconnectedQuoteThroughPairedMac', 'test'],
      { cwd: path.join(repo, 'ios'), stdio: 'inherit', env: { ...env, TEST_RUNNER_JOURNAL_TEST_OFFER: link } })
    : spawn(path.join(pkg, '.build', 'debug', 'realkit-check'), ['e2e', link], { stdio: 'inherit' });
  code = await new Promise((r) => test.on('exit', r));
  const devices = (await api('GET', '/api/relay')).devices || [];
  const ok = devices.length === 1 && devices[0].label === 'iPhone';
  console.log(`${ok ? 'PASS' : 'FAIL'}  the Mac lists the Swift phone as a paired device  — ${devices.map((d) => d.label).join(', ')}`);
  if (!ok) code = 1;
  if (!simulator) {
    const typed = fs.existsSync(TYPED) ? fs.readFileSync(TYPED, 'utf8') : '';
    const times = typed.split(DRAFT).length - 1;
    const once = times === 1 && !typed.includes('Checked the build') && !typed.includes('cold start');
    console.log(`${once ? 'PASS' : 'FAIL'}  the Yes typed its message into the chat once; nothing else was sent  — ${times} time(s)`);
    if (!once) code = 1;
  }
  if (!process.env.RELAY_TEST_URL) {
    const push = apple.pushes.at(-1);
    const sent = push && JSON.parse(push.body);
    const pushOk = apple.pushes.length === 1 && push.host === 'sandbox' && push.jwtOk && sent.aps?.['mutable-content'] === 1 && typeof sent.e === 'string';
    console.log(`${pushOk ? 'PASS' : 'FAIL'}  Apple got the Swift phone's test: sandbox, signed, sealed  — ${apple.pushes.length} push(es)`);
    if (!pushOk) code = 1;
  }
} catch (e) {
  console.log(`FAIL  ${e.message}`);
  code = 1;
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => (server.exitCode !== null ? r() : server.on('exit', r)));
  await relay.close();
  await apple.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
process.exit(code);
