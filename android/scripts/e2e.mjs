#!/usr/bin/env node
// Real for Android against a real Real server: a scratch HOME and ORBIT_HOME, the local stand-in relay
// (server/test/dev-relay.mjs) and a stand-in `claude`, so nothing touches your own server, chats or sessions.
//   node scripts/e2e.mjs            the core module (E2eTest) pairs and talks through the relay
//   node scripts/e2e.mjs --serve    keeps the server up for the app in the emulator and prints a pairing link
//                                   (with `adb reverse` for the relay's port); Ctrl-C ends and cleans up
// Two computers at once: a second --serve with its own E2E_PORT and E2E_NAME.
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const android = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// E2E_SERVER: another checkout whose server to run, for features this branch's server does not have yet
const repo = process.env.E2E_SERVER || path.resolve(android, '..');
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
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false, pushWhen: 'always' }, classifyNotes: false }));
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
if (serve) world();
fs.chmodSync(FAKE, 0o755);
// Proactive's question to the model goes to the server's own stand-in, where it has one
const judge = path.join(repo, 'server', 'test', 'claude-with-moments', 'judge.mjs');
const CLAUDE = serve && fs.existsSync(judge) ? path.join(TMP, 'claude-with-moments') : FAKE;
if (CLAUDE !== FAKE) fs.writeFileSync(CLAUDE, `#!/bin/sh\ncase "$*" in *silent_reason*) exec node '${judge}' ;; *) exec '${FAKE}' "$@" ;; esac\n`, { mode: 0o755 });

/** --serve: a computer to try every screen on: a running chat, two asleep (one in a folder its agent does not trust yet),
 * a project in Git with worktrees, and files of each kind the chat names. */
function world() {
  fs.copyFileSync(path.join(android, 'scripts', 'fake-claude.cjs'), FAKE);
  const acme = path.dirname(WORK);
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@acme.example', ...a], { cwd, stdio: 'ignore' });
  const api = path.join(acme, 'api');
  const old = path.join(acme, 'old');
  for (const d of [api, old]) fs.mkdirSync(d, { recursive: true });
  git(api, 'init', '-q', '-b', 'main');
  git(api, 'commit', '-q', '--allow-empty', '-m', 'Start');
  // more than six: the list gets a search
  for (const w of ['login', 'docs', 'search', 'cache', 'limits', 'errors', 'dark']) git(api, 'worktree', 'add', '-q', `../api-${w}`, '-b', `feat/${w}`);
  fs.writeFileSync(path.join(TMP, '.claude.json'), JSON.stringify({ projects: Object.fromEntries([acme, WORK, api].map((p) => [p, { hasTrustDialogAccepted: true }])) }));
  fs.writeFileSync(path.join(TMP, 'sessions.json'), JSON.stringify([{ sessionId: SESSION, id: SESSION.slice(0, 8), cwd: WORK, name: 'e2e-term', startedAt: Date.now() }]));
  const chat = (cwd, id, ask, answer) => {
    const f = path.join(TMP, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), id + '.jsonl');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const row = (type, content, n) => JSON.stringify({ type, uuid: `${id}-${n}`, cwd, sessionId: id, timestamp: new Date(Date.now() - 36e5 + n).toISOString(), message: { role: type, content } }) + '\n';
    // a chat of one prompt is not listed
    fs.writeFileSync(f, row('user', 'Hello.', 1) + row('assistant', [{ type: 'text', text: 'Hello.' }], 2) + row('user', ask, 3) + row('assistant', [{ type: 'text', text: answer }], 4));
  };
  chat(WORK, '0e2e0002-0000-4000-8000-000000000002', 'Where are the files?', 'A picture `chart.png`, a report report.pdf, a sound done.wav, a clip demo.mp4, an archive data.zip and code in src/app.ts:3. Outside: /etc/hosts.');
  chat(old, '0e2e0003-0000-4000-8000-000000000003', 'Is anyone there?', 'Yes, in a folder that is not trusted yet.');
  fs.mkdirSync(path.join(WORK, 'src'));
  fs.writeFileSync(path.join(WORK, 'src', 'app.ts'), 'const a = 1\nconst b = 2\nexport const c = a + b\n');
  fs.writeFileSync(path.join(WORK, 'data.zip'), Buffer.from('504b0506' + '00'.repeat(18), 'hex'));
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R 3 0 R]/Count 2>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>',
    '<</Length 44>>stream\nBT /F 32 Tf 72 720 Td (Latency report) Tj ET\nendstream', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let pdf = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const n = pdf.length; pdf += `${i + 1} 0 obj${o}endobj\n`; return n; });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  fs.writeFileSync(path.join(WORK, 'report.pdf'), pdf);
  // ffmpeg draws the picture and the clip; without it they are missing, and are no links
  for (const a of [['testsrc2=size=1600x1000', '-frames:v', '1', 'chart.png'], ['testsrc2=size=640x360:duration=3', '-pix_fmt', 'yuv420p', 'demo.mp4'], ['sine=frequency=440:duration=3', 'done.wav']]) {
    try { execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', ...a], { cwd: WORK, stdio: 'ignore' }); } catch {}
  }
}

// This computer's name stays out of screenshots and logs.
const bin = path.join(TMP, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'scutil'), `#!/bin/sh\necho "${process.env.E2E_NAME || 'MacBook Pro'}"\n`, { mode: 0o755 });

// Nothing of the Real this runs inside: with its ORBIT_PARENT_PID the scratch server would stop with that Real.app.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_') && k !== 'CLAUDE_CONFIG_DIR'));
const server = spawn(process.execPath, ['index.js'], {
  cwd: path.join(repo, 'server'), stdio: 'ignore',
  env: {
    ...env, HOME: TMP, PATH: `${bin}:${env.PATH}`, ORBIT_CLAUDE_BIN: CLAUDE, ORBIT_CODEX_BIN: path.join(TMP, 'no-codex'), ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'),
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
