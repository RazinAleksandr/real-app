#!/usr/bin/env node
// The Swift phone client (realkit-check e2e) against a real Real server: a scratch ORBIT_HOME, the local stand-in
// relay (server/test/dev-relay.mjs), relay turned on, its QR link handed to Swift. Nothing touches the user's own
// server or sessions. RELAY_TEST_URL=https://… runs it against a deployed relay instead.
// Run from ios/RealKit: node scripts/e2e.mjs
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(pkg, '..', '..');
const PORT = Number(process.env.E2E_PORT) || 47813;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (method, p, body) =>
  (await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();

execFileSync('swift', ['build'], { cwd: pkg, stdio: 'ignore' });
const { startDevRelay } = await import(path.join(repo, 'server', 'test', 'dev-relay.mjs'));
const relay = process.env.RELAY_TEST_URL ? { url: process.env.RELAY_TEST_URL.replace(/\/+$/, ''), close: async () => {} } : await startDevRelay({});

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-ios-e2e-'));
const home = path.join(TMP, 'orbit');
fs.mkdirSync(home);
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false }, classifyNotes: false }));
fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: {} }));
// Not ORBIT_PARENT_PID: run from a terminal inside Real, the scratch server would stop with that Real.app.
const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
const server = spawn(process.execPath, ['index.js'], {
  cwd: path.join(repo, 'server'),
  stdio: 'ignore',
  env: { ...env, ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'), ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_RELAY_URL: relay.url },
});

let code = 1;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await api('GET', '/api/health')).ok) break;
    } catch {}
    await sleep(250);
  }
  await api('POST', '/api/relay', { enabled: true });
  let link = null;
  for (let i = 0; i < 80 && !link; i++) {
    const r = await api('GET', '/api/relay');
    if (r.status === 'online') link = r.pair?.link;
    else await sleep(150);
  }
  if (!link) throw new Error('the scratch Mac did not get online at the relay');
  const swift = spawn(path.join(pkg, '.build', 'debug', 'realkit-check'), ['e2e', link], { stdio: 'inherit' });
  code = await new Promise((r) => swift.on('exit', r));
  const devices = (await api('GET', '/api/relay')).devices || [];
  const ok = devices.length === 1 && devices[0].label === 'iPhone';
  console.log(`${ok ? 'PASS' : 'FAIL'}  the Mac lists the Swift phone as a paired device  — ${devices.map((d) => d.label).join(', ')}`);
  if (!ok) code = 1;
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
