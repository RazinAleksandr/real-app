#!/usr/bin/env node
// The folder picker's GET /api/dirs (lib/dirs.js) in a scratch home: folder names only, the home folder and the
// Spaces' folders only, `..` and links cannot lead outside, hidden folders on request; over HTTP on a headless server,
// the access token like the rest of the API.
//
//   node test/dirs.mjs            (DIRS_TEST_PORT, default 47807)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.DIRS_TEST_PORT || 47807);
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-dirs-test-')));
const HOME = path.join(TMP, 'home');
const OUT = path.join(TMP, 'outside');
const SPACE = path.join(TMP, 'space-elsewhere');
const ORBIT = path.join(TMP, 'orbit');
for (const d of ['work/acme/api', 'work/acme/web', 'work/Beta', '.config/secret', 'Docs']) fs.mkdirSync(path.join(HOME, d), { recursive: true });
fs.writeFileSync(path.join(HOME, 'work', 'notes.txt'), 'a file, never listed');
fs.mkdirSync(path.join(OUT, 'private'), { recursive: true });
fs.mkdirSync(path.join(SPACE, 'proj'), { recursive: true });
fs.mkdirSync(ORBIT, { recursive: true });
fs.symlinkSync(OUT, path.join(HOME, 'work', 'link-out')); // a link inside home to a folder outside
fs.symlinkSync(path.join(HOME, 'Docs'), path.join(HOME, 'work', 'link-in')); // a link that stays inside
fs.symlinkSync(SPACE, path.join(HOME, 'work', 'link-space')); // a link to a Space's folder outside home
const ctxFile = path.join(ORBIT, 'contexts.json');
fs.writeFileSync(ctxFile, JSON.stringify({ contexts: { far: { title: 'Far', folders: [SPACE] } } }));

process.env.HOME = HOME;
process.env.ORBIT_HOME = ORBIT;
process.env.ORBIT_CONTEXTS_FILE = ctxFile;
const { listDirs } = await import('../lib/dirs.js');

let passed = 0;
let failed = 0;
function check(name, run) {
  try {
    const evidence = run();
    passed++;
    console.log(`PASS ${name}${evidence ? `  — ${evidence}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}
const eq = (a, b, what) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
};
const refuses = (fn, status, code) => {
  try {
    fn();
  } catch (e) {
    if (e.status === status && e.body?.error === code) return `${status} ${code}`;
    throw new Error(`got ${e.status} ${e.body?.error || e.message}, expected ${status} ${code}`);
  }
  throw new Error(`no error, expected ${status} ${code}`);
};

check('no path: the home folder, its folders only (no files, no hidden), no parent above home', () => {
  const r = listDirs('');
  eq(r.path, HOME, 'path');
  eq(r.dirs, ['Docs', 'work'], 'dirs');
  eq(r.parent, null, 'parent');
  return r.dirs.join(', ');
});
check('~/work: folders sorted, files left out; links inside allowed folders kept, a link outside left out', () => {
  const r = listDirs('~/work');
  eq(r.dirs, ['acme', 'Beta', 'link-in', 'link-space'], 'dirs');
  eq(r.parent, HOME, 'parent');
  return r.dirs.join(', ');
});
check('hidden folders only with hidden', () => {
  eq(listDirs('').dirs.includes('.config'), false, 'without');
  eq(listDirs('', { hidden: true }).dirs, ['.config', 'Docs', 'work'], 'with');
});
check('a full path outside home → 403 outside_home', () => refuses(() => listDirs(OUT), 403, 'outside_home'));
check('.. out of home → 403', () => refuses(() => listDirs('~/work/../..'), 403, 'outside_home'));
check('through a link inside home that points outside → 403 (the real path counts)', () => refuses(() => listDirs('~/work/link-out'), 403, 'outside_home'));
check('/ and /etc → 403', () => {
  refuses(() => listDirs('/'), 403, 'outside_home');
  return refuses(() => listDirs('/etc'), 403, 'outside_home');
});
check("a Space's folder outside home can be browsed, not above it", () => {
  const r = listDirs(SPACE);
  eq(r.dirs, ['proj'], 'dirs');
  eq(r.parent, null, 'parent');
});
check('a link to an allowed folder opens at its real path', () => eq(listDirs('~/work/link-in').path, path.join(HOME, 'Docs'), 'path'));
check('missing → 404, a file → 400, a relative path → 400', () => {
  refuses(() => listDirs('~/nope'), 404, 'not_found');
  refuses(() => listDirs('~/work/notes.txt'), 400, 'not_a_folder');
  return refuses(() => listDirs('work'), 400, 'bad_path');
});

// Over HTTP on a headless server: the token like the rest of the API.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.writeFileSync(path.join(ORBIT, 'config.json'), JSON.stringify({ port: PORT }));
const { ORBIT_PARENT_PID: _p, CLAUDE_CONFIG_DIR: _c, ...env } = process.env;
const server = spawn(process.execPath, [path.join(SERVER_DIR, 'index.js')], {
  stdio: 'ignore',
  env: {
    ...env, HOME, ORBIT_HEADLESS: '1', ORBIT_HOST: '127.0.0.1', ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_AUTOSAVE: '1',
    ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false', ORBIT_RELAY_URL: 'https://relay.invalid',
  },
});
try {
  const get = (p, token) => fetch(`http://127.0.0.1:${PORT}${p}`, { headers: token ? { 'x-orbit-token': token } : {} });
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    up = await get('/api/health').then((r) => r.ok, () => false);
    if (!up) await sleep(200);
  }
  const token = JSON.parse(fs.readFileSync(path.join(ORBIT, 'config.json'), 'utf8')).remote?.token;
  const without = await get('/api/dirs?path=~/work');
  const withTok = await get('/api/dirs?path=~/work', token);
  const body = await withTok.json();
  const outside = await get(`/api/dirs?path=${encodeURIComponent(OUT)}`, token);
  check('HTTP: without the token → 401; with it → the folders; outside → 403', () => {
    eq(without.status, 401, 'without');
    eq(withTok.status, 200, 'with');
    eq(body.dirs, ['acme', 'Beta', 'link-in', 'link-space'], 'dirs');
    eq(outside.status, 403, 'outside');
    return `${without.status} / ${withTok.status} / ${outside.status}`;
  });
} finally {
  server.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
