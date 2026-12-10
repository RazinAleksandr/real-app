#!/usr/bin/env node
// Move here finds a chat's Claude Code process from its session file (lib/takeover.js claudeProcess): node test/takeover.mjs
// It uses this test's own process as the "chat" and never signals anything.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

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

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${4 - failed}/4 checks passed`);
process.exit(failed ? 1 : 0);
