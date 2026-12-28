#!/usr/bin/env node
// File links (lib/files.js): which paths in a chat are files, and GET /api/files, read-only and only inside a Space.
// First the functions, then a server of its own on SMOKE_FILES_PORT with remote access on (a token), as a phone or a
// browser off this Mac sees it. Everything lives in .sandbox/files; nothing of the user's is read.
//
//   node test/files.mjs
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SANDBOX = path.join(path.dirname(SERVER_DIR), '.sandbox', 'files');
const WORK = path.join(SANDBOX, 'work');
const OUTSIDE = path.join(SANDBOX, 'outside');
const HOME_DIR = path.join(SANDBOX, 'home');
const CTX_FILE = path.join(SANDBOX, 'contexts.json');
const PORT = Number(process.env.SMOKE_FILES_PORT || 47807);
const TOKEN = 'files-test-token-0123456789';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 200)}` : ''}`);
}

fs.rmSync(SANDBOX, { recursive: true, force: true });
fs.mkdirSync(path.join(WORK, 'alpha', 'src'), { recursive: true });
fs.mkdirSync(OUTSIDE, { recursive: true });
fs.mkdirSync(HOME_DIR, { recursive: true });
fs.writeFileSync(path.join(WORK, 'alpha', 'src', 'app.js'), 'export const answer = 42;\n');
fs.writeFileSync(path.join(WORK, 'alpha', 'README.md'), '# Alpha\n<script>alert(1)</script>\n');
fs.writeFileSync(path.join(WORK, 'alpha', 'page.html'), '<script>alert(1)</script>');
fs.writeFileSync(path.join(WORK, 'alpha', 'blob.bin'), Buffer.from([0, 1, 2, 3]));
fs.writeFileSync(path.join(OUTSIDE, 'secret.txt'), 'not for the phone');
fs.symlinkSync(path.join(OUTSIDE, 'secret.txt'), path.join(WORK, 'alpha', 'escape.txt'));
fs.writeFileSync(CTX_FILE, JSON.stringify({ contexts: { fdemo: { title: 'Files demo (sandbox)', folders: [WORK] } } }, null, 2));
process.env.ORBIT_HOME = HOME_DIR;
process.env.ORBIT_CONTEXTS_FILE = CTX_FILE;
// A stand-in for VS Code's `code` that succeeds: /usr/bin/true, or on Windows a script Real runs with Node.
let codeStandIn = '/usr/bin/true';
if (process.platform === 'win32') {
  codeStandIn = path.join(HOME_DIR, 'code.mjs');
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.writeFileSync(codeStandIn, 'process.exit(0);\n');
}
process.env.ORBIT_CODE_BIN = codeStandIn;

const { checkPaths, spaceFile } = await import('../lib/files.js');
const cwd = path.join(WORK, 'alpha');
const links = checkPaths(['src/app.js:12:3', './README.md', 'src/missing.js', 'src', path.join(OUTSIDE, 'secret.txt'), 'escape.txt', 'blob.bin', 42], cwd);
const by = Object.fromEntries(links.map((l) => [l.text, l]));
check('relative paths from the chat\'s folder, with :line:col', by['src/app.js:12:3']?.path === path.join(cwd, 'src/app.js') && by['src/app.js:12:3'].line === 12 && by['src/app.js:12:3'].col === 3 && by['./README.md']?.line === null, JSON.stringify(links.map((l) => l.text)));
check('only what exists: no missing file; a folder in a Space is a link too (dir)', !by['src/missing.js'] && by.src?.dir === true && by.src.path === path.join(cwd, 'src') && by['./README.md']?.dir === false && links.length === 6, links.length);
check('outside a Space (or a link out of it): a file, but not for the phone', by[path.join(OUTSIDE, 'secret.txt')]?.space === false && by['escape.txt']?.space === false && by['src/app.js:12:3'].space === true, '');
check('code: text in a Space with VS Code; not a binary file, not outside', by['src/app.js:12:3'].code === true && by['./README.md'].code === true && by['blob.bin'].code === false && by['escape.txt'].code === false, '');

// Where a relative path is looked for: the chat's folder, its project's folder, its Space's root (in that order), and
// for a bare file name also the folders named in the same message. A chat in a subfolder of the project "proposals"
// names a path from the Space root, as agents do.
const EX = 'world-model/baselines/echo/results/examples';
fs.mkdirSync(path.join(WORK, EX), { recursive: true });
fs.mkdirSync(path.join(WORK, 'proposals', 'duplex', 'notes'), { recursive: true });
fs.mkdirSync(path.join(WORK, 'proposals', 'notes'), { recursive: true });
for (const f of ['exp003_s00_tavern.mp4', 'exp003_s07_park.mp4', 'exp005_forge_A.mp4', 'exp005_forge_B.mp4']) fs.writeFileSync(path.join(WORK, EX, f), 'mp4');
fs.writeFileSync(path.join(WORK, 'proposals', 'notes', 'plan.md'), '# Plan\n');
fs.writeFileSync(path.join(WORK, 'proposals', 'duplex', 'notes', 'plan.md'), '# the chat\'s own\n');
fs.writeFileSync(path.join(WORK, 'proposals', 'budget.md'), '# Budget\n');
fs.writeFileSync(path.join(OUTSIDE, 'clip.mp4'), 'mp4');
const { fallbackDirs } = await import('../lib/files.js');
const chat = { spaceId: 'fdemo', projectId: 'proposals', cwd: path.join(WORK, 'proposals', 'duplex') };
const fallback = fallbackDirs(chat);
check('fallbackDirs: the chat\'s project folder, then the Space root', fallback.join('|') === [path.join(WORK, 'proposals'), WORK].join('|') && fallbackDirs({ spaceId: 'other' }).length === 0, fallback.join('|'));
const message = `6 examples: ${EX}/ — two scenes (exp003_s00_tavern.mp4, exp003_s07_park.mp4), the forge (exp005_forge_A.mp4, _B, _C)`;
const texts = [`${EX}/`, EX, 'exp003_s00_tavern.mp4', 'exp003_s07_park.mp4', 'exp005_forge_A.mp4', '_B', 'budget.md', 'notes/plan.md', '../outside/secret.txt', '../outside/', OUTSIDE, 'clip.mp4', 'world-model:3'];
const near = Object.fromEntries(checkPaths(texts, chat.cwd, { fallback, named: [`${EX}/`, '../outside/', OUTSIDE] }).map((l) => [l.text, l]));
check('a folder ("dir/" and "dir") is a link, found from the Space root', near[`${EX}/`]?.dir === true && near[`${EX}/`].path === path.join(WORK, EX) && near[EX]?.dir === true && near[EX].space === true && near[EX].code === false, message);
check('a file from the project folder when the chat runs in a subfolder', near['budget.md']?.path === path.join(WORK, 'proposals', 'budget.md') && near['budget.md'].dir === false, near['budget.md']?.path);
check('the chat\'s own folder comes first', near['notes/plan.md']?.path === path.join(chat.cwd, 'notes', 'plan.md'), near['notes/plan.md']?.path);
check('bare file names from a folder named in the same message', ['exp003_s00_tavern.mp4', 'exp003_s07_park.mp4', 'exp005_forge_A.mp4'].every((t) => near[t]?.path === path.join(WORK, EX, t) && near[t].space) && !near._B, Object.keys(near).join('|'));
check('nothing outside the Space through the other places: no ../ out of the root, no folder outside, no named folder outside', !near['../outside/secret.txt'] && !near['../outside/'] && !near[OUTSIDE] && !near['clip.mp4'], Object.keys(near).join('|'));
check('a folder with a :line is not a link', !near['world-model:3'], '');
const bare = checkPaths(['exp003_s00_tavern.mp4'], chat.cwd, { fallback });
check('…and without the named folder a bare name is not found', bare.length === 0, bare.length);
// A file name with spaces and Cyrillic (a whole inline code span, a file:// link's decoded path) is one path.
fs.mkdirSync(path.join(WORK, 'reports'), { recursive: true });
fs.writeFileSync(path.join(WORK, 'reports', 'Проактивный мозг Real — фреймворки.md'), '# Report\n');
const spaced = Object.fromEntries(checkPaths(['reports/Проактивный мозг Real — фреймворки.md', path.join(WORK, 'reports') + '/'], chat.cwd, { fallback }).map((l) => [l.text, l]));
check('a path with spaces and Cyrillic, from the Space root; a folder from a file:// link', spaced['reports/Проактивный мозг Real — фреймворки.md']?.path === path.join(WORK, 'reports', 'Проактивный мозг Real — фреймворки.md') && spaced[path.join(WORK, 'reports') + '/']?.dir === true, Object.keys(spaced).join('|'));

let bad = null;
try { checkPaths([], cwd, { named: 'x' }); } catch (e) { bad = e; }
check('bases must be a list → 400 bad_paths', bad?.status === 400 && bad.body.error === 'bad_paths', bad?.message);

let err = null;
try { spaceFile(path.join(WORK, 'alpha', 'escape.txt')); } catch (e) { err = e; }
check('spaceFile: a link pointing out of the Space → 403 outside_space', err?.status === 403 && err.body.error === 'outside_space', err?.message);
check('spaceFile: HTML goes out as plain text, sandboxed', spaceFile(path.join(cwd, 'page.html')).headers['content-type'] === 'text/plain; charset=utf-8' && /sandbox/.test(spaceFile(path.join(cwd, 'page.html')).headers['content-security-policy']), '');

// ---- a server, as a phone sees it -----------------------------------------------------------------------------------
fs.writeFileSync(path.join(HOME_DIR, 'config.json'), JSON.stringify({ port: PORT, remote: { enabled: true, token: TOKEN } }));
const { ORBIT_PARENT_PID: _p, ...env } = process.env;
const log = fs.openSync(path.join(SANDBOX, 'server.log'), 'w');
const server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
  env: { ...env, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false' },
  stdio: ['ignore', log, log],
});
// A request from off this Mac: a foreign Host on loopback counts as remote (index.js authorize).
// (fetch() would not send another Host, so node:http.) → { status, headers: { get }, text(), json() }
function remote(p, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { ...headers, host: 'phone.example' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: { get: (k) => res.headers[k.toLowerCase()] || null }, text: async () => text, json: async () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
try {
  for (let i = 0; i < 50; i++) {
    if ((await fetch(`http://127.0.0.1:${PORT}/api/health`).catch(() => null))?.ok) break;
    await sleep(200);
  }
  const q = (p) => `/api/files?path=${encodeURIComponent(p)}`;
  const noToken = await remote(q(path.join(cwd, 'src/app.js')));
  check('GET /api/files without the token → 401', noToken.status === 401, noToken.status);
  const ok = await remote(`${q(path.join(cwd, 'src/app.js'))}&token=${TOKEN}`);
  check('…with it: the file, as text, read-only', ok.status === 200 && (await ok.text()) === 'export const answer = 42;\n' && ok.headers.get('content-type').startsWith('text/plain') && ok.headers.get('x-content-type-options') === 'nosniff', ok.status);
  const out = await remote(q(path.join(OUTSIDE, 'secret.txt')), { headers: { 'x-orbit-token': TOKEN } });
  check('a file outside every Space → 403, not its bytes', out.status === 403 && (await out.json()).error === 'outside_space', out.status);
  const dots = await remote(q(`${cwd}/../../outside/secret.txt`), { headers: { 'x-orbit-token': TOKEN } });
  check('…nor through ../', dots.status === 403, dots.status);
  const local = await fetch(`http://127.0.0.1:${PORT}${q(path.join(OUTSIDE, 'secret.txt'))}`);
  check('…but a page on this Mac (the Markdown preview) may read it', local.status === 200 && (await local.text()) === 'not for the phone', local.status);
  const cross = await fetch(`http://127.0.0.1:${PORT}${q(path.join(OUTSIDE, 'secret.txt'))}`, { headers: { 'sec-fetch-site': 'cross-site' } });
  check('…not for another site\'s page on this Mac', cross.status === 403, cross.status);
  const code = await remote('/api/files/vscode', { method: 'POST', headers: { 'x-orbit-token': TOKEN, 'content-type': 'application/json' }, body: JSON.stringify({ path: path.join(cwd, 'src/app.js') }) });
  check('Open in VS Code from off this Mac → 403 local_only', code.status === 403 && (await code.json()).error === 'local_only', code.status);
  const here = await fetch(`http://127.0.0.1:${PORT}/api/files/vscode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: path.join(cwd, 'src/app.js'), line: 3 }) });
  check('…on this Mac: code --goto (a stand-in here)', here.status === 200, here.status);
} finally {
  server.kill();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
