// Send Feedback (lib/feedback.js): what leaves this computer, and the answers, with a stand-in for the author's Worker
// on 127.0.0.1; then the two routes on a scratch server: node test/feedback.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail}`}`);
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-feedback-'));
process.env.ORBIT_HOME = path.join(tmp, 'orbit');
delete process.env.ORBIT_FEEDBACK_URL;
const { feedbackUrl, sendFeedback } = await import('../lib/feedback.js');

const got = [];
let answer = 200;
const stand = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    got.push({ method: req.method, headers: req.headers, body });
    res.writeHead(answer, { 'content-type': 'application/json', ...(answer === 302 && { location: '/elsewhere' }) }).end('{}');
  });
});
await new Promise((r) => stand.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${stand.address().port}/`;
const m = { id: 'a1b2c3d4e5f6', text: 'The Map is great.', email: 'dev@northwind.example', about: 'Real 0.13.0, macOS 15.6, arm64' };
const refusal = (body = m) => sendFeedback(body).then(() => null, (e) => e);
const code = (e) => e && `${e.status} ${e.body?.error}`;

check('the address: https, or http on this computer only', feedbackUrl('https://feedback.example') === 'https://feedback.example/' && feedbackUrl(url) === url
  && [feedbackUrl('http://feedback.example'), feedbackUrl('file:///etc/hosts'), feedbackUrl('nothing'), feedbackUrl('')].every((x) => x === null));
check("without a setting: the author's Worker", feedbackUrl() === 'https://feedback.real-agents.dev/');
for (const off of ['', 'off']) {
  process.env.ORBIT_FEEDBACK_URL = off;
  check(`'${off}' turns it off`, code(await refusal()) === '404 feedback_off');
}

// No test may write to the author: each start of a server in the repository's tests and scripts has its own
// ORBIT_FEEDBACK_URL, and so do the native self-tests, the container's test and CI.
const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const count = (text, re) => (text.match(re) || []).length;
const scripts = execFileSync('git', ['ls-files', '*.mjs'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const starts = scripts.map((file) => [file, read(file)]).map(([file, text]) => [file,
  count(text, /\b(?:spawn|fork|execFile|spawnSync|execFileSync)\([^\n]*(?:index\.js|\bINDEX\b)/g), count(text, /ORBIT_FEEDBACK_URL\b['"]?\]?\s*[:=]/g)]).filter(([, n]) => n);
const open = starts.filter(([, n, set]) => set < n).map(([file]) => file);
check(`every server a test starts (${starts.length} files) has ORBIT_FEEDBACK_URL`, starts.length > 15 && !open.length, `add ORBIT_FEEDBACK_URL: 'off' in ${open.join(', ')}`);
const OFF = { 'app/Sources/SelfTest.swift': /setenv\("ORBIT_FEEDBACK_URL", "off", 1\)/, 'windows/Sources/SelfTest.cs': /SetEnvironmentVariable\("ORBIT_FEEDBACK_URL", "off"\)/,
  'contrib/self-host/smoke.mjs': /ORBIT_FEEDBACK_URL: 'off'/, '.github/workflows/checks.yml': /^env:\n {2}ORBIT_FEEDBACK_URL: 'off'$/m, '.github/workflows/windows.yml': /^env:\n {2}ORBIT_FEEDBACK_URL: 'off'$/m };
const loose = Object.keys(OFF).filter((file) => !OFF[file].test(read(file)));
check('so have the self-tests, the container and CI', !loose.length, loose.join(', '));

process.env.ORBIT_FEEDBACK_URL = url;
const sent = await sendFeedback({ ...m, path: '/Users/dev/northwind', chats: ['secret'] });
check('sent: exactly the four fields, whatever else the page gave', sent.ok && JSON.stringify(JSON.parse(got[0].body)) === JSON.stringify(m), got[0]?.body);
check('no header tells about this computer', got[0].headers['user-agent'] === 'Real' && !got[0].headers.origin && !got[0].headers.cookie
  && !JSON.stringify(got[0].headers).includes(os.userInfo().username), JSON.stringify(got[0].headers));
got.length = 0;
check('nothing written, or too much: refused here, nothing sent', code(await refusal({ ...m, text: ' ' })) === '400 feedback_empty' && code(await refusal(null)) === '400 feedback_empty'
  && code(await refusal({ ...m, text: 'x'.repeat(5001) })) === '400 feedback_too_long' && !got.length);
for (const [status, want] of [[429, '429 feedback_too_many'], [503, '502 feedback_unreachable'], [400, '400 feedback_refused'], [302, '502 feedback_unreachable']]) {
  answer = status;
  check(`the Worker answers ${status}: ${want}`, code(await refusal()) === want);
}
answer = 200;

// The routes, on a server of its own
const port = 47861;
const start = async (feedback) => {
  const { ORBIT_PARENT_PID: _p, ...env } = process.env;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../index.js', import.meta.url))], { stdio: 'ignore', env: {
    ...env, HOME: tmp, ORBIT_HOME: path.join(tmp, 'orbit'), ORBIT_PORT: String(port), ORBIT_NO_AUTOSAVE: '1', ORBIT_CONTEXTS_FILE: path.join(tmp, 'contexts.json'),
    ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false', ORBIT_CTX_BIN: '/usr/bin/false', ORBIT_FEEDBACK_URL: feedback,
  } });
  let health = null;
  for (let i = 0; i < 100 && !health; i++) {
    health = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json(), () => null);
    if (!health) await new Promise((r) => setTimeout(r, 100));
  }
  return { child, health, stop: () => new Promise((r) => (child.on('exit', r), child.kill('SIGKILL'))) };
};
const post = (body) => fetch(`http://127.0.0.1:${port}/api/feedback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
got.length = 0;
const on = await start(url);
check('health: the server says it can send feedback', on.health?.capabilities?.feedback === true, JSON.stringify(on.health?.capabilities));
const ok = await post(m);
check('POST /api/feedback passes it on', ok.status === 200 && (await ok.json()).ok && got.length === 1);
await on.stop();
const off = await start('off');
check('without an address: not offered, and refused', off.health?.capabilities?.feedback === false && (await post(m)).status === 404 && got.length === 1);
await off.stop();
stand.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
