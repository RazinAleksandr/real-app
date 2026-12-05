// A background session has one screen size for all its `claude attach` clients (the last one to attach or resize
// sets it), so /send must not attach a second client next to an open terminal, and a terminal shown again takes
// its size back. Runs against a fake `claude`: node test/term-size.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-term-size-'));
const LOG = path.join(dir, 'log');
const fake = path.join(dir, 'claude');
fs.writeFileSync(
  fake,
  `#!/usr/bin/env node
const fs = require('fs');
const log = (s) => fs.appendFileSync(${JSON.stringify(LOG)}, process.pid + ' ' + s + '\\n');
log('spawn ' + process.stdout.columns + 'x' + process.stdout.rows);
process.on('SIGWINCH', () => log('winch ' + process.stdout.columns + 'x' + process.stdout.rows));
process.on('SIGHUP', () => { log('exit'); process.exit(0); });
process.stdin.setRawMode(true);
process.stdin.on('data', (d) => log('input ' + JSON.stringify(String(d))));
process.stdout.write('\\u276f ');
setInterval(() => {}, 1000);
`,
);
fs.chmodSync(fake, 0o755);
process.env.ORBIT_CLAUDE_BIN = fake;
process.env.ORBIT_HOME = dir;
const { spawnAttach, addViewer, refit, sendText, closeAllSenders } = await import('../lib/pty.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n') : []);
const byPid = (pid) => lines().filter((l) => l.startsWith(`${pid} `)).map((l) => l.slice(String(pid).length + 1));
const spawns = () => lines().filter((l) => / spawn /.test(l)).length;
let failed = 0;
const check = (name, ok, info = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${info}`}`);
};

const agent = { id: 'sess-1', short: 'sess-1', cwd: dir, configDir: null, pid: process.pid };
try {
  // 1. no terminal open: /send attaches its own pooled client
  await sendText(agent, 'one', true);
  await sleep(200);
  const sender = lines().find((l) => / spawn /.test(l))?.split(' ')[0];
  check('no viewer: /send attaches a pooled client', sender && byPid(sender).includes('input "one"'), lines().join(' | '));

  // 2. a terminal opens: the pooled client goes away (its size would fight the terminal's)
  const viewer = spawnAttach(agent, { cols: 50, rows: 30 });
  const drop = addViewer(agent.id, viewer);
  await sleep(600);
  check('a viewer opens: the pooled client exits', byPid(sender).includes('exit'), byPid(sender).join(' | '));
  check('the viewer runs at its own size', byPid(viewer.pid)[0] === 'spawn 50x30', byPid(viewer.pid).join(' | '));

  // 3. /send now types into the open terminal; no new attach client
  const before = spawns();
  await sendText(agent, 'two', true);
  await sleep(200);
  check('with a viewer: /send types into it', byPid(viewer.pid).includes('input "two"'), byPid(viewer.pid).join(' | '));
  check('with a viewer: no new attach client', spawns() === before, `spawns ${before} → ${spawns()}`);

  // 4. refit: the same size again still reaches the session (a row down and back = two SIGWINCH)
  refit(viewer, 50, 30);
  await sleep(400);
  const w = byPid(viewer.pid).filter((l) => l.startsWith('winch'));
  check('refit sends the size again', w.join(',') === 'winch 50x29,winch 50x30', w.join(','));

  // 5. the terminal closes: /send attaches its own client again
  drop();
  viewer.kill();
  await sleep(200);
  await sendText(agent, 'three', true);
  await sleep(200);
  check('viewer gone: /send attaches again', spawns() === before + 1, `spawns ${spawns()}`);
} finally {
  closeAllSenders();
  await sleep(200);
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
