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
// On a simulator instead of the Swift client: AJournal's offline test, or the question before the first message.
const journalSim = process.env.E2E_JOURNAL_SIMULATOR;
const consentSim = process.env.E2E_CONSENT_SIMULATOR;
const simulator = journalSim || consentSim;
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

// its real path: the stand-in `claude` sees /private/var/… as its folder, the server the path it was given
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-ios-e2e-')));
const home = path.join(TMP, 'orbit');
fs.mkdirSync(home);
// The Journal checks use Work on this (on by default); chat search is off here, to check what the phone gets then.
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false }, classifyNotes: false,
  features: { journalActions: true, sessionSearch: false } }));
fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: {} }));
// A stand-in `claude` in a scratch HOME, so the scratch Mac sees no real chats: one running background chat
// ("e2e-term"), whose `claude attach` prints its size and ⏺ lines for what it is typed and for a resize. `claude --bg`
// refuses a folder it has not trusted ("workspace not trusted", as Claude Code does); `claude` alone there asks "Do you
// trust the files in this folder?" and Down, Enter records it in ~/.claude.json, as POST /api/trust answers it.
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
const STARTED = path.join(TMP, 'started.json');
// What the running chat was typed, and the message of the moment that is sent to it.
const TYPED = path.join(TMP, 'typed.log');
const DRAFT = 'Run the whole suite once more.';
const LOOKED = path.join(TMP, 'looked');
fs.writeFileSync(
  FAKE,
  `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const args = process.argv.slice(2);
const [cmd] = args;
const TRUST = path.join(os.homedir(), '.claude.json');
const STARTED = ${JSON.stringify(STARTED)};
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const trusted = () => !!(read(TRUST, {}).projects || {})[process.cwd()]?.hasTrustDialogAccepted;
if (cmd === 'agents') {
  console.log(JSON.stringify([{ sessionId: '0e2e0000-0000-4000-8000-000000000001', id: 'e2ejob01', kind: 'background', pid: process.ppid,
    cwd: ${JSON.stringify(WORK)}, status: 'idle', name: 'e2e-term', startedAt: ${Date.now()} }, ...read(STARTED, [])]));
} else if (args.includes('--bg')) {
  if (!trusted()) {
    console.error('Error: workspace not trusted. Run claude in this folder first and accept the trust dialog.');
    process.exit(1);
  }
  const list = read(STARTED, []);
  const id = 'e2e0000' + (list.length + 2);
  const name = args.includes('-n') ? args[args.indexOf('-n') + 1] : id;
  list.push({ sessionId: id.slice(0, 8) + '-0000-4000-8000-000000000000', id, kind: 'background', pid: process.ppid, cwd: process.cwd(), status: 'idle', name, startedAt: Date.now() });
  fs.writeFileSync(STARTED, JSON.stringify(list));
  console.log('backgrounded \u00b7 ' + id);
} else if (args.length === 0) {
  process.stdout.write('Do you trust the files in this folder?\\r\\n\\u276f 1. No, exit\\r\\n  2. Yes, I trust this folder\\r\\n');
  let down = false;
  process.stdin.setRawMode(true);
  process.stdin.on('data', (d) => {
    const s = String(d);
    if (s.includes('\\x03')) process.exit(0);
    if (s.includes('\\x1b[B')) down = true;
    if (s.includes('\\r') && down) {
      const cfg = read(TRUST, {});
      cfg.projects = { ...cfg.projects, [process.cwd()]: { hasTrustDialogAccepted: true } };
      fs.writeFileSync(TRUST, JSON.stringify(cfg));
      process.stdout.write('\\r\\n? for shortcuts\\r\\n');
    }
  });
  process.on('SIGHUP', () => process.exit(0));
} else if (cmd === '-p' && args.some((a) => a.includes('silent_reason'))) {
  // the proactive layer's model (one moment a chat): its first look finds an idea and something owed in the running
  // chat, the second one a step to send there, the third nothing
  fs.appendFileSync(${JSON.stringify(LOOKED)}, '.');
  const look = fs.statSync(${JSON.stringify(LOOKED)}).size;
  const m = (kind, title, draft, chat) => ({ kind, chat, project: null, title, why: 'It stopped yesterday.', evidence: 'attached', draft, confidence: 0.6 });
  const out = { moments: look === 1 ? [m('owed', 'Check the build', 'Checked the build: …', '0e2e0000'), m('idea', 'Measure the start', 'Measure the cold start.', null)]
    : look === 2 ? [m('next_step', 'Run the suite', ${JSON.stringify(DRAFT)}, '0e2e0000')] : [], silent_reason: 'All handled.' };
  process.stdin.resume();
  process.stdin.on('end', () => setTimeout(() => console.log(JSON.stringify({ structured_output: out, total_cost_usd: 0.001, duration_ms: 5, modelUsage: { 'stand-in': {} } })), 150));
} else if (cmd === 'attach') {
  process.stdin.on('data', (d) => fs.appendFileSync(${JSON.stringify(TYPED)}, String(d)));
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
    ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'), ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_RELAY_URL: relay.url,
  },
});

// A second machine for the same phone: Real as a headless server (its own scratch HOME and token), on the same relay.
const PORT_B = PORT + 1;
const TOKEN_B = 'b'.repeat(64);
const homeB = path.join(TMP, 'server');
fs.mkdirSync(path.join(homeB, 'orbit'), { recursive: true });
fs.writeFileSync(path.join(homeB, 'orbit', 'config.json'), JSON.stringify({ port: PORT_B, activeDays: 1, remote: { enabled: true, token: TOKEN_B }, classifyNotes: false }));
fs.writeFileSync(path.join(homeB, 'contexts.json'), JSON.stringify({ contexts: {} }));
// Only the second machine has an old Codex. Its fake updater changes this file in the scratch home.
const versionFile = path.join(homeB, 'codex-version');
fs.writeFileSync(versionFile, '0.134.0');
const startServerB = () =>
  spawn(process.execPath, ['index.js'], {
    cwd: path.join(repo, 'server'),
    stdio: 'ignore',
    env: {
      ...env, HOME: homeB, ORBIT_HEADLESS: '1', ORBIT_HOST: '127.0.0.1', ORBIT_CLAUDE_BIN: FAKE,
      ORBIT_CODEX_BIN: path.join(repo, 'server', 'test', 'fake-codex.mjs'), FAKE_CODEX_VERSION_FILE: versionFile,
      ORBIT_HOME: path.join(homeB, 'orbit'), ORBIT_CONTEXTS_FILE: path.join(homeB, 'contexts.json'), ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT_B),
      ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_RELAY_URL: relay.url,
    },
  });
let serverB = startServerB();
const apiB = async (method, p, body) =>
  (await fetch(`http://127.0.0.1:${PORT_B}${p}`, { method, headers: { 'content-type': 'application/json', 'x-orbit-token': TOKEN_B }, body: body ? JSON.stringify(body) : undefined })).json();
const stopB = () => new Promise((r) => (serverB.exitCode !== null ? r() : (serverB.on('exit', r), serverB.kill('SIGTERM'))));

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
  // On a simulator: one test through xcodebuild; else the Swift client, with a second machine
  let test;
  if (simulator) {
    test = spawn('xcodebuild', ['-project', 'Real.xcodeproj', '-scheme', 'Real', '-destination', 'id=' + simulator,
        '-derivedDataPath', '.build/Journal', '-parallel-testing-enabled', 'NO',
        journalSim ? '-only-testing:JournalTests/JournalOfflineTests/testDisconnectedQuoteThroughPairedMac'
          : '-only-testing:RealUITests/ConsentUITests/testAPairedChatAsksOnceBeforeTheFirstMessage',
        ...(process.env.E2E_RESULTS ? ['-resultBundlePath', process.env.E2E_RESULTS] : []), 'test'],
        { cwd: path.join(repo, 'ios'), stdio: 'inherit', env: { ...env, [journalSim ? 'TEST_RUNNER_JOURNAL_TEST_OFFER' : 'TEST_RUNNER_CONSENT_TEST_OFFER']: link } });
  } else {
    await apiB('POST', '/api/relay', { enabled: true });
    let linkB = null;
    for (let i = 0; i < 80 && !linkB; i++) {
      try {
        const r = await apiB('GET', '/api/relay');
        if (r.status === 'online') linkB = r.pair?.link;
      } catch {}
      if (!linkB) await sleep(150);
    }
    if (!linkB) throw new Error('the headless server did not get online at the relay');
    const swift = (test = spawn(path.join(pkg, '.build', 'debug', 'realkit-check'), ['e2e', link, linkB], { stdio: ['ignore', 'pipe', 'inherit'] }));
    // "@@ stop-server" / "@@ start-server" from the Swift side: the second machine goes away and comes back
    let out = '';
    swift.stdout.on('data', async (d) => {
      process.stdout.write(d);
      out += d;
      const lines = out.split('\n');
      out = lines.pop();
      for (const l of lines) {
        if (l === '@@ stop-server') await stopB();
        if (l === '@@ start-server' && swift.exitCode === null) serverB = startServerB();
      }
    });
  }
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
  if (consentSim) {
    const typed = fs.existsSync(TYPED) ? fs.readFileSync(TYPED, 'utf8') : '';
    const once = typed.split('CONSENT-UI').length === 2 && typed.split('AGAIN').length === 2 && !typed.includes('q');
    console.log(`${once ? 'PASS' : 'FAIL'}  the chat got the message once, after Allow, and nothing typed before  — ${JSON.stringify(typed)}`);
    if (!once) code = 1;
  }
  if (!simulator && !process.env.RELAY_TEST_URL) {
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
  await stopB();
  server.kill('SIGTERM');
  await new Promise((r) => (server.exitCode !== null ? r() : server.on('exit', r)));
  await relay.close();
  await apple.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
process.exit(code);
