#!/usr/bin/env node
// The hosts of the user's ssh config (lib/ssh.js), as New Space → Where and Add Computer… list them: concrete Host
// names in the file's order, Include'd files too, no patterns, no Match blocks, no Git hosting; read from the file, ssh
// never runs for it. Then GET /api/machines/hosts on a scratch server pointed at the same fixture (ORBIT_SSH_CONFIG).
//
//   node test/ssh.mjs            (SSH_TEST_PORT, default 47809)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.SSH_TEST_PORT || 47809);
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-ssh-test-')));
const HOME = path.join(TMP, 'home');
const ORBIT = path.join(TMP, 'orbit');
const FIX = path.join(TMP, 'fixture'); // not HOME/.ssh: the config comes from ORBIT_SSH_CONFIG
const RAN = path.join(TMP, 'ssh-ran');
for (const d of [HOME, ORBIT, path.join(FIX, 'conf.d'), path.join(HOME, '.ssh')]) fs.mkdirSync(d, { recursive: true });
const CONFIG = path.join(FIX, 'config');
fs.writeFileSync(CONFIG, [
  '# the fixture of a user\'s ~/.ssh/config',
  'Include conf.d/*.conf',
  'Include ~/more.conf',
  'Host *',
  '  ServerAliveInterval 30',
  'Host build-box',
  '  HostName build.example',
  '  User dev   # a comment after a value',
  'Host gpu gpu-?? *.internal !skip',
  '  HostName gpu.example',
  'Match host lab exec "true"',
  '  User nobody',
  'Host = nas',
  '  HostName=nas.example',
  'Host gh-work',
  '  HostName github.com',
  '  User git',
  'Host build-box',
  '  User someone-else',
  'Host -oProxyCommand=x',
  '',
].join('\n'));
fs.writeFileSync(path.join(FIX, 'conf.d', 'b.conf'), 'Host lab\n  HostName 10.0.0.7\n  User real\nInclude ../config\n');
fs.writeFileSync(path.join(FIX, 'conf.d', 'a.conf'), 'host office-mac\n');
fs.writeFileSync(path.join(FIX, 'conf.d', 'skip.txt'), 'Host not-included\n');
fs.writeFileSync(path.join(HOME, 'more.conf'), 'Host home-only\n');
fs.writeFileSync(path.join(HOME, '.ssh', 'config'), 'Host from-the-real-home\n');
// a stand-in ssh: if anything ran it, this file says so
const FAKE_SSH = path.join(TMP, 'fake-ssh');
fs.writeFileSync(FAKE_SSH, `#!/bin/sh\necho "$@" >> ${JSON.stringify(RAN)}\nexit 255\n`);
fs.chmodSync(FAKE_SSH, 0o755);

process.env.HOME = HOME;
process.env.ORBIT_SSH_CONFIG = CONFIG;
process.env.ORBIT_SSH_BIN = FAKE_SSH;
const { sshHosts, validHost } = await import('../lib/ssh.js');

let passed = 0;
let failed = 0;
async function check(name, run) {
  try {
    const evidence = await run();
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
const line = (list) => list.map((h) => `${h.host}:${h.hostName || ''}:${h.user || ''}`).join(' ');

const EXPECTED = 'office-mac:: lab:10.0.0.7:real home-only:: build-box:build.example:dev gpu:gpu.example: nas:nas.example:';

try {
  await check('the fixture file, not ~/.ssh/config; Include (relative, a * in the name, ~) in place, in order', () => {
    const list = sshHosts();
    eq(line(list), EXPECTED, 'hosts');
    return line(list);
  });
  await check('no patterns (* ? !), no Match block, no Git hosting, nothing that reads as an option', () => {
    const names = sshHosts().map((h) => h.host);
    for (const bad of ['*', 'gpu-??', '*.internal', '!skip', 'gh-work', '-oProxyCommand=x', 'not-included', 'from-the-real-home']) {
      if (names.includes(bad)) throw new Error(`${bad} is listed`);
    }
    return `${names.length} hosts`;
  });
  await check('the first block of a host wins (ssh takes the first value); an Include that loops is read once', () => {
    eq(sshHosts().find((h) => h.host === 'build-box')?.user, 'dev', 'build-box user');
    eq(sshHosts().filter((h) => h.host === 'lab').length, 1, 'lab once');
  });
  await check('a host name: an alias or user@host, never an option', () => {
    eq([validHost('grace'), validHost('dev@build.example'), validHost('-oProxyCommand=x'), validHost('a b'), validHost('x;y')], [true, true, false, false, false], 'validHost');
  });
  await check('reading the hosts never runs ssh', () => {
    sshHosts();
    eq(fs.existsSync(RAN), false, 'ssh ran');
  });

  // Over HTTP: a scratch server as on a Mac (loopback is the owner), its own ORBIT_HOME, the same fixture.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  fs.writeFileSync(path.join(ORBIT, 'config.json'), JSON.stringify({ port: PORT }));
  fs.writeFileSync(path.join(ORBIT, 'contexts.json'), JSON.stringify({ contexts: {} }));
  const { ORBIT_PARENT_PID: _p, CLAUDE_CONFIG_DIR: _c, ...env } = process.env;
  const server = spawn(process.execPath, [path.join(SERVER_DIR, 'index.js')], {
    stdio: 'ignore',
    env: {
      ...env, HOME, ORBIT_HOME: ORBIT, ORBIT_CONTEXTS_FILE: path.join(ORBIT, 'contexts.json'), ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT),
      ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1', ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_BIN: '/usr/bin/false',
      ORBIT_CTX_BIN: '/usr/bin/true', ORBIT_RELAY_URL: 'https://relay.invalid',
    },
  });
  try {
    const get = (p) => fetch(`http://127.0.0.1:${PORT}${p}`);
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      up = await get('/api/health').then((r) => r.ok, () => false);
      if (!up) await sleep(200);
    }
    await check('GET /api/machines/hosts: the same hosts, none added yet (machine: null); ssh did not run', async () => {
      const r = await get('/api/machines/hosts');
      const list = await r.json();
      eq(r.status, 200, 'status');
      eq(line(list), EXPECTED, 'hosts');
      eq(list.every((h) => h.machine === null), true, 'machine');
      eq(fs.existsSync(RAN), false, 'ssh ran');
      return `${list.length} hosts`;
    });
  } finally {
    server.kill();
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
