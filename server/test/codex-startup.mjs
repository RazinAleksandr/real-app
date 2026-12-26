// A Codex trust prompt arrives before the thread exists. On Windows a second kill of the same ConPTY can
// crash the server before it returns the prompt to the user. Keep the terminal alive until after the response.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import pty from 'node-pty';

process.env.ORBIT_CODEX_BIN = fileURLToPath(new URL('./fake-codex.mjs', import.meta.url));
const { codexRuntime } = await import('../lib/codex.js');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'real-codex-startup-'));
const kill = mock.fn();
let exit;
mock.method(pty, 'spawn', () => ({
  onData(fn) { queueMicrotask(() => fn('Trust this folder?')); },
  onExit(fn) { exit = fn; },
  kill,
}));

try {
  await assert.rejects(codexRuntime.createEmpty({ cwd: home, home }), e =>
    e.status === 409 && e.body.error === 'untrusted' && e.body.agent === 'codex' && e.body.path === home);
  assert.equal(kill.mock.callCount(), 1, 'close the untrusted terminal once before it reports exit');
} finally {
  exit?.();
  mock.restoreAll();
  codexRuntime.stopAll();
  await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
assert.equal(codexRuntime.starting.size, 0);
console.log('PASS Codex returns the folder trust prompt and closes its terminal once');
