#!/usr/bin/env node
// Real for Android against a real Real server: a scratch HOME and ORBIT_HOME, the local stand-in relay
// (server/test/dev-relay.mjs) and a stand-in `claude`, so nothing touches your own server, chats or sessions.
//   node scripts/e2e.mjs            the core module (E2eTest) pairs and talks through the relay
//   node scripts/e2e.mjs --serve    keeps the server up for the app in the emulator and prints a pairing link
//                                   (with `adb reverse` for the relay's port); Ctrl-C ends and cleans up
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const android = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(android, '..');
const serve = process.argv.includes('--serve');
const PORT = Number(process.env.E2E_PORT) || 47853;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, p, body) =>
  (await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();

const { startDevRelay } = await import(path.join(repo, 'server', 'test', 'dev-relay.mjs'));
const relay = await startDevRelay({ port: Number(process.env.E2E_RELAY_PORT) || 0 });

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-android-e2e-')));
const home = path.join(TMP, 'orbit');
const WORK = path.join(TMP, 'work', 'acme', 'web');
fs.mkdirSync(home);
fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false }, classifyNotes: false }));
fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: {} }));

// One running chat with a transcript. `claude attach` prints its size, says what it was typed, and adds a typed line
// to the transcript with an answer, as an agent would.
const SESSION = '0e2e0000-0000-4000-8000-000000000001';
const TYPED = path.join(TMP, 'typed.log');
const transcript = path.join(TMP, '.claude', 'projects', WORK.replace(/[^a-zA-Z0-9]/g, '-'), SESSION + '.jsonl');
fs.mkdirSync(path.dirname(transcript), { recursive: true });
const line = (type, content, n = 0) =>
  JSON.stringify({ type, uuid: `${type}-${Date.now()}-${n}`, cwd: WORK, sessionId: SESSION, timestamp: new Date().toISOString(), message: { role: type, content } }) + '\n';
fs.writeFileSync(transcript, line('user', 'Say hello.') + line('assistant', [{ type: 'text', text: 'Hello from **the scratch computer**.' }]));
const FAKE = path.join(TMP, 'claude');
fs.writeFileSync(FAKE, `#!/usr/bin/env node
const fs = require('node:fs');
const [cmd] = process.argv.slice(2);
const line = ${line.toString().replace('WORK', JSON.stringify(WORK)).replace('SESSION', JSON.stringify(SESSION))};
if (cmd === 'agents') {
  console.log(JSON.stringify([{ sessionId: ${JSON.stringify(SESSION)}, id: 'e2ejob01', kind: 'background', pid: process.ppid,
    cwd: ${JSON.stringify(WORK)}, status: 'idle', name: 'e2e-term', startedAt: ${Date.now()} }]));
} else if (cmd === 'attach') {
  const size = () => process.stdout.columns + 'x' + process.stdout.rows;
  process.stdout.write('\\x1b[32m\\u23fa\\x1b[0m attached ' + size() + '\\r\\n\\u276f ');
  process.on('SIGWINCH', () => process.stdout.write('\\r\\n\\u23fa resized ' + size() + '\\r\\n'));
  process.on('SIGHUP', () => process.exit(0));
  process.stdin.setRawMode(true);
  let draft = '';
  process.stdin.on('data', (d) => {
    const s = String(d);
    fs.appendFileSync(${JSON.stringify(TYPED)}, s);
    process.stdout.write('\\r\\n\\u23fa got ' + JSON.stringify(s) + '\\r\\n');
    draft += s;
    if (!draft.endsWith('\\r')) return;
    const text = draft.replace(/\\x1b\\[20[01]~/g, '').trim();
    draft = '';
    if (text) fs.appendFileSync(${JSON.stringify(transcript)}, line('user', text) + line('assistant', [{ type: 'text', text: 'Heard: ' + text }], 1));
  });
  setInterval(() => {}, 1000);
}
`);
fs.chmodSync(FAKE, 0o755);

// Nothing of the Real this runs inside: with its ORBIT_PARENT_PID the scratch server would stop with that Real.app.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_') && k !== 'CLAUDE_CONFIG_DIR'));
const server = spawn(process.execPath, ['index.js'], {
  cwd: path.join(repo, 'server'), stdio: 'ignore',
  env: {
    ...env, HOME: TMP, ORBIT_CLAUDE_BIN: FAKE, ORBIT_CODEX_BIN: path.join(TMP, 'no-codex'), ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'),
    ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_RELAY_URL: relay.url, ORBIT_FEEDBACK_URL: 'off',
  },
});

const link = async () => {
  for (let i = 0; i < 80; i++) {
    const r = await api('GET', '/api/relay').catch(() => ({}));
    if (r.status === 'online' && r.pair?.link) return r.pair.link;
    await sleep(150);
  }
  throw new Error('the scratch computer did not get online at the relay');
};

let code = 1;
const check = (name, ok, evidence = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  — ${evidence}`);
  if (!ok) code = 1;
};
try {
  for (let i = 0; i < 60; i++) {
    if ((await api('GET', '/api/health').catch(() => ({}))).ok) break;
    await sleep(250);
  }
  await api('POST', '/api/spaces', { title: 'Acme', root: '~/work/acme' });
  await api('POST', '/api/relay', { enabled: true });
  const offer = await link();
  if (serve) {
    const { port } = new URL(relay.url);
    console.log(`adb reverse tcp:${port} tcp:${port}\n${offer}`);
    await new Promise((r) => { process.on('SIGINT', r); process.on('SIGTERM', r); });
    code = 0;
  } else {
    const test = spawn('./gradlew', [':core:test', '--rerun', '--tests', 'realkit.E2eTest', '--console=plain', '-q'], { cwd: android, stdio: 'inherit', env: { ...env, E2E_LINK: offer } });
    code = await new Promise((r) => test.on('exit', r));
    const { devices = [] } = await api('GET', '/api/relay');
    check('the computer lists the phone as a paired device', devices.length === 1 && devices[0].label === 'Android phone', devices.map((d) => d.label).join(', '));
    const typed = fs.existsSync(TYPED) ? fs.readFileSync(TYPED, 'utf8') : '';
    check('the chat got the allowed message once, and nothing before permission', typed.split('allowed').length === 2 && !typed.includes('held back'), JSON.stringify(typed));
    check('the relay saw only ciphertext', !relay.stats?.seen?.some((f) => String(f).includes('e2e-term')), `${relay.stats?.bytes ?? '?'} bytes`);
  }
} catch (e) {
  console.log(`FAIL  ${e.message}`);
  code = 1;
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => (server.exitCode !== null ? r() : server.on('exit', r)));
  await relay.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
process.exit(code);
