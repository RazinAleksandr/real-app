#!/usr/bin/env node
// When a phone notification waits because someone is at the computer (lib/idle.js): node test/idle.mjs
// The rule runs on stand-in answers of ioreg and PowerShell. On Windows the real time is read too, and in CI a key press
// (Shift) must bring it back to zero; elsewhere the test presses nothing.
import { idleSeconds, someoneHere } from '../lib/idle.js';
import { run } from '../lib/util.js';

let failed = 0;
let total = 0;
const check = (name, ok, detail = '') => {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? `  — ${detail}` : ''}`);
};
const says = (stdout) => async () => ({ code: 0, stdout, stderr: '', timedOut: false });
const here = (platform, stdout) => someoneHere({ platform, exec: says(stdout) });

const answer = {
  darwin: (s) => `    "HIDIdleTime" = ${s * 1e9}\n`,
  win32: (s) => `idle-ms=${s * 1000}\r\n`,
};
for (const [platform, idle] of Object.entries(answer)) {
  check(`${platform}: input just now → someone is here`, await here(platform, idle(0)) === true);
  check(`${platform}: input 119 s ago → someone is here`, await here(platform, idle(119)) === true);
  check(`${platform}: input 120 s ago → away`, await here(platform, idle(120)) === false);
  check(`${platform}: no answer → away, so the phone is told`, await here(platform, '') === false);
  check(`${platform}: the program fails → away`, await someoneHere({ platform, exec: async () => { throw new Error('ENOENT'); } }) === false);
}
check('win32: Windows does not know → away', await here('win32', 'idle-ms=unknown\r\n') === false);
check('linux: away', await here('linux', '') === false);

if (process.platform === 'win32') {
  const started = Date.now();
  const before = await idleSeconds();
  check('Windows tells the real idle time', Number.isFinite(before), `${before} s, read in ${Date.now() - started} ms`);
  if (process.env.CI) {
    const key = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Namespace Real -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);'
[Real.Keys]::keybd_event(0x10, 0, 0, [UIntPtr]::Zero); [Real.Keys]::keybd_event(0x10, 0, 2, [UIntPtr]::Zero)`], { timeout: 20000 });
    const after = await idleSeconds();
    check('A key press on Windows: someone is here', after < 15, `${after} s after it, ${before} s before${key.stderr && `; ${key.stderr.trim()}`}`);
  }
}

console.log(`${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
