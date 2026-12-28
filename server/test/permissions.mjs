#!/usr/bin/env node
// The permissions of a new chat (lib/permissions.js): what each agent is started with for Ask, Auto and Full Access,
// the default for someone new and for someone who used Real before, and config.json's own arguments. Only stand-ins,
// under a throwaway folder. The warning of Claude Code's Full Access is in no-claude.mjs, Codex's fallback in codex.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-permissions-test-'));
const orbit = path.join(tmp, 'orbit');
const kimiHome = path.join(tmp, 'kimi');
fs.mkdirSync(kimiHome);
process.env.ORBIT_HOME = orbit;
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
process.env.KIMI_CODE_HOME = kimiHome;
process.env.ORBIT_AGENT_HOME = path.join(tmp, 'orbit-agent');
for (const k of ['QWEN', 'KIMI', 'AGY', 'AGENT']) { // found, never run
  process.env[`ORBIT_${k}_BIN`] = path.join(tmp, `${k.toLowerCase()}-standin`);
  fs.writeFileSync(path.join(tmp, `${k.toLowerCase()}-standin`), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
}
const { defaultMode, initPermissions, modeArgs, permissionsPayload, pickMode, setDefaultMode, startArgs } = await import('../lib/permissions.js');
const { Agents } = await import('../lib/agents.js');
const { loadConfig } = await import('../lib/util.js');
const { qwenRuntime } = await import('../lib/qwen.js');
const { orbitRuntime } = await import('../lib/orbit-agent.js');
const { kimiRuntime } = await import('../lib/kimi.js');
const { antigravityRuntime } = await import('../lib/antigravity.js');

let failed = 0;
let total = 0;
const test = async (name, fn) => {
  total++;
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} (${e.message.split('\n').slice(0, 8).join(' | ')})`); }
};
const CONFIG = path.join(orbit, 'config.json');
const saved = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
// Real's folder as a start finds it: { file: content }; then the start.
const start = (files, spaces) => {
  fs.rmSync(orbit, { recursive: true, force: true });
  fs.mkdirSync(orbit, { recursive: true });
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(orbit, f), typeof v === 'string' ? v : JSON.stringify(v));
  fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: spaces || {} }));
  return again();
};
const again = () => { const c = loadConfig(); initPermissions(c); return c; };
const modes = (c) => Object.fromEntries(['claude', 'codex', 'antigravity', 'qwen', 'kimi', 'opencode', 'orbit'].map((k) => [k, defaultMode(c, k)]));
const AUTO = { claude: 'auto', codex: 'auto', antigravity: 'auto', qwen: 'auto', kimi: 'auto', opencode: null, orbit: 'auto' };
const KEPT = { claude: 'full', codex: 'full', antigravity: null, qwen: null, kimi: null, opencode: null, orbit: null };

try {
  await test('someone new: Auto, also with the logs the apps write before the first start, and after a restart', () => {
    assert.deepEqual(modes(start({})), AUTO);
    assert.deepEqual(modes(start({ 'server.log': 'x', 'windows-app.log': 'x' })), AUTO);
    fs.writeFileSync(path.join(orbit, 'state.json'), '{}'); // written since
    assert.deepEqual(modes(again()), AUTO);
  });
  await test('someone who used Real before: Claude Code and Codex keep Full Access, the others keep being started as they are', () => {
    for (const files of [{ 'state.json': { agents: {} } }, { 'config.json': { port: 47801 } }, { 'journal.json': {} }]) {
      assert.deepEqual(modes(start(files)), KEPT, JSON.stringify(files));
      assert.deepEqual(modes(again()), KEPT);
    }
    assert.deepEqual(modes(start({}, { demo: { title: 'Demo', folders: [tmp] } })), KEPT, 'a Space');
    assert.equal(permissionsPayload(start({ 'state.json': {} })).mode, 'full');
  });
  await test('a default they choose is kept, next to the other settings, and is every agent\'s', () => {
    const c = start({ 'config.json': { port: 47801 } });
    setDefaultMode(c, 'ask');
    assert.deepEqual([saved().port, saved().permissions], [47801, 'ask']);
    assert.deepEqual(modes(again()), { ...AUTO, claude: 'ask', codex: 'ask', antigravity: 'ask', qwen: 'ask', kimi: 'ask', orbit: 'ask' });
    assert.throws(() => setDefaultMode(c, 'kept'), /Choose Ask/);
  });
  await test('config.json\'s own arguments are used as they are, and that agent has no choice', () => {
    const own = ['--permission-mode', 'acceptEdits', '--model', 'haiku'];
    const c = start({ 'config.json': { claudeArgs: own, permissions: 'auto' } });
    assert.deepEqual(startArgs(c, 'claude', pickMode(c, 'claude', null)), own);
    assert.throws(() => pickMode(c, 'claude', 'full'), /cannot start with these permissions/);
    const { claude, codex } = permissionsPayload(c).agents;
    assert.deepEqual([claude, codex], [{ modes: [], mode: null, custom: true }, { modes: ['ask', 'auto', 'full'], mode: 'auto' }]);
    assert.deepEqual(startArgs(start({ 'config.json': { codexArgs: [], permissions: 'full' } }), 'codex', null), []);
  });
  await test('one chat can differ from the default; an unknown mode is refused, any mode for OpenCode too', () => {
    const c = start({});
    assert.equal(pickMode(c, 'claude', 'ask'), 'ask');
    assert.throws(() => pickMode(c, 'claude', 'plan'), /cannot start/);
    assert.throws(() => pickMode(c, 'opencode', 'full'), /cannot start/);
    assert.equal(pickMode(c, 'opencode', undefined), null);
  });
  await test('Claude Code and Codex: their arguments', () => {
    assert.deepEqual(['ask', 'auto', 'full'].map((m) => modeArgs('claude', m).join(' ')), ['--permission-mode default', '--permission-mode auto', '--dangerously-skip-permissions']);
    assert.deepEqual(['ask', 'auto', 'full'].map((m) => modeArgs('codex', m).join(' ')),
      ['-s read-only -a on-request -c approvals_reviewer="user"', '--approve-for-me', '--dangerously-bypass-approvals-and-sandbox']);
  });

  // What the CLI is run with: the runtime's spawn stopped before it runs anything.
  const run = async (runtime, options) => {
    let got;
    runtime.spawn = (args) => { got = args; throw new Error('stopped'); };
    await runtime.start({ cwd: tmp, ...options }).catch((e) => { if (!e.message.includes('stopped')) throw e; });
    delete runtime.spawn;
    return got;
  };
  await test('Qwen Code: --approval-mode, again at a resume; none when nothing was chosen', async () => {
    for (const [mode, word] of [['ask', 'default'], ['auto', 'auto'], ['full', 'yolo']]) {
      const args = await run(qwenRuntime, { prompt: 'hi', args: modeArgs('qwen', mode) });
      assert.equal(args[args.indexOf('--approval-mode') + 1], word, args.join(' '));
    }
    assert.ok(!(await run(qwenRuntime, { prompt: 'hi', args: modeArgs('qwen', null) })).includes('--approval-mode'));
    assert.deepEqual((await run(qwenRuntime, { id: '1111aaaa-0000-4000-8000-000000000001', args: modeArgs('qwen', 'auto') })).slice(-2), ['--approval-mode', 'auto']);
  });
  await test('Orbit: --mode, again at a resume; none when nothing was chosen', async () => {
    const id = '1111aaaa-0000-4000-8000-000000000001';
    for (const mode of ['ask', 'auto', 'full']) assert.deepEqual(await run(orbitRuntime, { id, args: modeArgs('orbit', mode) }), ['--resume', id, '--mode', mode]);
    assert.ok(!(await run(orbitRuntime, { prompt: '--mode full', args: modeArgs('orbit', null) })).includes('--mode'));
  });
  await test('Kimi Code: its --yolo is Auto and its --auto is Full Access; a session keeps its own', async () => {
    assert.deepEqual(await run(kimiRuntime, { args: modeArgs('kimi', 'ask') }), []);
    assert.deepEqual(await run(kimiRuntime, { args: modeArgs('kimi', 'auto') }), ['--yolo']);
    assert.deepEqual(await run(kimiRuntime, { args: modeArgs('kimi', 'full') }), ['--auto']);
  });
  await test('Kimi Code set up to start in another mode: Ask is not offered, and it is not the default', () => {
    const c = start({ 'config.json': { permissions: 'ask' } });
    fs.writeFileSync(path.join(kimiHome, 'config.toml'), 'default_permission_mode = "auto"\n');
    assert.deepEqual(permissionsPayload(c).agents.kimi, { modes: ['auto', 'full'], mode: null });
    fs.writeFileSync(path.join(kimiHome, 'config.toml'), 'default_permission_mode = "manual"\n');
    assert.deepEqual(permissionsPayload(c).agents.kimi, { modes: ['ask', 'auto', 'full'], mode: 'ask' });
  });
  await test('Antigravity: the mode is in the one --settings Real passes, Full Access is a flag', async () => {
    for (const [mode, agentMode] of [['ask', ''], ['auto', 'auto'], ['full', undefined], [null, undefined]]) {
      const args = await run(antigravityRuntime, { prompt: 'hi', args: modeArgs('antigravity', mode) });
      assert.equal(args.filter((a) => a === '--settings').length, 1, args.join(' '));
      const s = JSON.parse(args[args.indexOf('--settings') + 1]);
      assert.equal(s.title.type, 'command');
      assert.deepEqual([s.agentMode, s.toolPermission], [agentMode, agentMode === undefined ? undefined : 'request-review']);
      assert.equal(args.includes('--dangerously-skip-permissions'), mode === 'full');
    }
  });
  await test('a Claude chat whose job is gone: Full Access is asked for again, Ask and Auto are left to its transcript', () => {
    const agents = new Agents({ registry: { state: { agents: { a: { permissions: 'ask' }, b: { permissions: 'auto' }, c: { permissions: 'full' } } } }, config: start({ 'state.json': {} }) });
    const args = (id) => agents.transcriptArgs({ id }).join(' ');
    assert.deepEqual([args('a'), args('b'), args('c'), args('older')], ['', '', '--dangerously-skip-permissions', '--dangerously-skip-permissions']);
    setDefaultMode(agents.config, 'auto');
    assert.equal(args('older'), '');
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
