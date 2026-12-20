#!/usr/bin/env node
// Move here finds a chat's Claude Code process from its session file (lib/takeover.js claudeProcess): node test/takeover.mjs
// It uses this test's own process as the "chat" and never signals anything (on Windows, a copy of node named claude.exe
// that it starts and ends itself).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-takeover-'));
process.env.ORBIT_HOME = path.join(tmp, 'home');
const { claudeProcess } = await import('../lib/takeover.js');

let failed = 0;
const check = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail}`}`);
};

const dir = path.join(tmp, 'acct');
fs.mkdirSync(path.join(dir, 'sessions'), { recursive: true });
const total = 4;

if (process.platform === 'win32') {
  // Windows has no ps: the process must be named claude and have started before the session did. A copy of node
  // named claude.exe stands in for Claude Code; it is ended at the end of the test.
  const exe = path.join(tmp, 'claude.exe');
  fs.copyFileSync(process.execPath, exe);
  const child = spawn(exe, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true });
  await new Promise((r) => setTimeout(r, 1500));
  const write = (pid, startedAt) => fs.writeFileSync(path.join(dir, 'sessions', `${pid}.json`),
    JSON.stringify({ pid, sessionId: 'sess-1', kind: 'interactive', status: 'idle', startedAt }));
  write(child.pid, Date.now());
  check('Claude Code that started before its session → found', (await claudeProcess('sess-1', [dir])) === child.pid);
  write(child.pid, Date.now() - 3600_000);
  check('a process that started after the session (a reused pid) → not found', (await claudeProcess('sess-1', [dir])) === null);
  check('another session → not found', (await claudeProcess('sess-2', [dir])) === null);
  fs.rmSync(path.join(dir, 'sessions', `${child.pid}.json`));
  write(process.pid, Date.now());
  check('a process that is not Claude Code (this node) → not found', (await claudeProcess('sess-1', [dir])) === null);
  child.kill();
  await new Promise((r) => child.once('exit', r));
} else {
  const lstart = (tz) => execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], { env: { ...process.env, TZ: tz } }).toString().trim();
  const write = (procStart) => fs.writeFileSync(path.join(dir, 'sessions', `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, sessionId: 'sess-1', kind: 'interactive', status: 'idle', procStart }));

  // Claude Code writes the start time in UTC; the Mac's clock is elsewhere (this test runs ps as if it were UTC+2).
  process.env.TZ = 'Europe/Sofia';
  write(lstart('UTC'));
  check('start time in UTC, Mac in another time zone → found', (await claudeProcess('sess-1', [dir])) === process.pid, `${lstart('UTC')} vs local ${lstart('Europe/Sofia')}`);
  write(lstart('Europe/Sofia'));
  check('start time in local time → found', (await claudeProcess('sess-1', [dir])) === process.pid);
  write('Mon Jan  1 00:00:00 2024');
  check('another start time (a reused pid) → not found', (await claudeProcess('sess-1', [dir])) === null);
  check('another session → not found', (await claudeProcess('sess-2', [dir])) === null);
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
