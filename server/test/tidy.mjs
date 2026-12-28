// Tidy Up and the archive (lib/tidy.js, lib/chat-delete.js): node test/tidy.mjs
// First the rules on a made-up chat list, then the real server on a scratch HOME with 220 chats of its own (Claude
// transcripts and Codex rollouts written here, test/fake-codex.mjs for `codex delete`): no account, no model call, and
// never a chat of the person who runs it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-tidy-')));
const HOME = path.join(TMP, 'home');
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.ORBIT_HOME = path.join(TMP, 'orbit');
process.env.ORBIT_CONTEXTS_FILE = path.join(TMP, 'contexts.json');
const { Tidy, unsentAfter, folderGone, archivedFlags, NOT_ARCHIVED } = await import('../lib/tidy.js');

const DAY = 86400e3;
const NOW = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`PASS  ${name}`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.stack}`); }
}

// ---- the rules -----------------------------------------------------------------------------------------------------

const WORK = path.join(TMP, 'work');
fs.mkdirSync(WORK, { recursive: true });

// A registry of plain objects with the flags handling Tidy uses.
function world(list, { state = { agents: {} }, clock = { t: NOW }, ...deps } = {}) {
  const registry = new EventEmitter();
  const make = (id, days, o = {}) => ({ id, name: id, status: 'dormant', attachable: false, cwd: WORK, userCount: 5, lastPrompt: `p-${id}`, lastActive: days === null ? 0 : clock.t - days * DAY, agentKind: 'claude', archived: false, pinned: false, parent: null, ...o });
  registry.agents = new Map(list.map((x) => { const a = make(...x); return [a.id, a]; }));
  registry.list = () => [...registry.agents.values()];
  registry.refresh = async () => { await deps.onRefresh?.(registry); };
  registry.writes = 0;
  registry.setFlagsMany = (l) => {
    registry.writes++;
    for (const [id, patch] of l) {
      const cur = { ...state.agents[id] };
      for (const [k, v] of Object.entries(patch)) if (v === null) delete cur[k]; else cur[k] = v;
      state.agents[id] = cur;
      const a = registry.agents.get(id);
      if (a) a.archived = !!cur.archived;
    }
    deps.disk?.(state);
    registry.emit('agents');
  };
  const stopped = [];
  const tidy = new Tidy({ registry, state, now: () => clock.t, saveState: (s) => deps.disk?.(s), stop: async (id) => { stopped.push(id); Object.assign(registry.agents.get(id), { attachable: false, status: 'dormant' }); return { ok: true }; }, ...deps });
  return { tidy, registry, state, clock, stopped, a: (id) => registry.agents.get(id), reasons: async () => Object.fromEntries((await tidy.items()).map((x) => [x.id, x.reason])) };
}

await test('what goes: quiet for 14 days, one message for 3 days, a folder gone for 3 days', async () => {
  const gone = path.join(TMP, 'no-such-folder');
  const w = world([['old', 15], ['recent', 13], ['try', 4, { userCount: 1 }], ['new-try', 2, { userCount: 1 }], ['gone', 4, { cwd: gone }], ['just-gone', 2, { cwd: gone }], ['no-date', null], ['drive', 5, { cwd: '/Volumes/NoSuchDrive/x' }]]);
  assert.deepEqual(await w.reasons(), { old: 'quiet', try: 'try', gone: 'folder' });
  assert.equal(folderGone('/Volumes/NoSuchDrive/x'), false);
});
await test('the period: 7, 30, never; anything else is refused', async () => {
  const w = world([['d8', 8], ['d20', 20], ['d31', 31], ['try', 5, { userCount: 1 }]]);
  w.tidy.set({ days: 7 });
  assert.deepEqual(Object.keys(await w.reasons()), ['d8', 'd20', 'd31', 'try']);
  w.tidy.set({ days: 30 });
  assert.deepEqual(await w.reasons(), { d31: 'quiet', try: 'try' });
  w.tidy.set({ days: 0 });
  assert.deepEqual((await w.tidy.view()).items, []);
  assert.deepEqual((await w.tidy.view({ look: true })).items.map((x) => x.id), ['try']);
  assert.throws(() => w.tidy.set({ days: 3 }), /Choose/);
});
await test('what never goes: pinned, at work, waiting, open elsewhere, a reminder, a live card, a live child chat', async () => {
  const w = world([['pinned', 40, { pinned: true }], ['working', 40, { status: 'working', attachable: true }], ['waiting', 40, { status: 'needs_input', attachable: true }], ['elsewhere', 40, { status: 'live_elsewhere' }],
    ['reminder', 40], ['card', 40], ['parent', 40], ['child', 1, { parent: 'parent', attachable: true, status: 'idle' }], ['codex-open', 40, { agentKind: 'codex', status: 'unknown' }], ['codex', 40, { agentKind: 'codex', status: 'unknown' }], ['parent-of-old', 40], ['old-child', 40, { parent: 'parent-of-old' }]],
  { reminders: () => ['reminder'], moments: () => ['card'], elsewhere: async (l) => l.filter((a) => a.id === 'codex-open').map((a) => a.id) });
  assert.deepEqual(Object.keys(await w.reasons()), ['codex', 'parent-of-old', 'old-child']);
});
await test('what the windows hold stays, also with every window closed and after a restart', async () => {
  const w = world([['tab', 40], ['draft', 40], ['free', 40]]);
  w.tidy.report({ client: 'mac', window: 'w1', ids: ['tab', 'draft'] });
  assert.deepEqual(Object.keys(await w.reasons()), ['free']);
  const again = world([['tab', 40], ['draft', 40], ['free', 40]], { state: JSON.parse(JSON.stringify(w.state)) });
  assert.deepEqual(Object.keys(await again.reasons()), ['free']);
  // two windows: each holds its own; one that is closed lets go a quarter of an hour after the other reported alone
  w.tidy.report({ client: 'mac', window: 'w2', ids: ['free'] });
  assert.deepEqual(await w.reasons(), {});
  w.clock.t += 16 * 60e3;
  w.tidy.report({ client: 'mac', window: 'w2', ids: ['free'] });
  assert.deepEqual(Object.keys(await w.reasons()), ['tab', 'draft']);
  w.tidy.report({ client: 'browser', window: 'b1', ids: ['tab'] }); // another browser says nothing about the Mac's
  assert.deepEqual(Object.keys(await w.reasons()), ['draft']);
  assert.throws(() => w.tidy.report({ client: 'x/y', window: 'w', ids: [] }), /window report/);
});
await test('a finished turn nobody looked at stays until it is on a screen', async () => {
  const w = world([['a', 40]]);
  w.registry.emit('notify', { kind: 'done', agentId: 'a' });
  assert.deepEqual(await w.reasons(), {});
  w.tidy.report({ client: 'mac', window: 'w1', viewing: ['a'] });
  w.tidy.report({ client: 'mac', window: 'w1', ids: [] });
  assert.deepEqual(await w.reasons(), { a: 'quiet' });
});
await test('text typed in a terminal and not sent', async () => {
  for (const [input, want] of [['h', true], ['hello\r', false], ['one\rtwo', true], ['\x1b[A', null], ['\x1b[1;1R', null], ['\x1b]11;rgb:0000/0000/0000\x1b\\', null], ['\x1b[<0;10;5M', null], ['\x1b[I', null], ['\x03', false], ['line\x1b\r', true], ['\x1b[200~pasted\x1b[201~', true], ['\x7f', null]]) {
    assert.equal(unsentAfter(input), want, JSON.stringify(input));
  }
  const w = world([['a', 40, { attachable: true, status: 'idle' }]]);
  w.tidy.typed('a', 'half a thought');
  assert.deepEqual(await w.reasons(), {});
  w.a('a').attachable = false; // its process ended, the text with it
  assert.deepEqual(await w.reasons(), { a: 'quiet' });
});
await test('archive: one write for the chats at rest, running ones are stopped first, when and why are kept', async () => {
  const w = world([['a', 40], ['b', 41], ['idle', 42, { attachable: true, status: 'idle' }]]);
  w.registry.writes = 0;
  const r = await w.tidy.archive(['a', 'b', 'idle']);
  assert.equal(r.last.count, 3);
  assert.equal(r.skipped, 0);
  assert.deepEqual(w.stopped, ['idle']);
  assert.equal(w.registry.writes, 2);
  assert.equal(w.state.agents.a.archivedWhy, 'quiet');
  assert.equal(w.state.agents.a.archivedAt, NOW);
  assert.equal((await w.tidy.view()).last.count, 3);
});
await test('a chat that woke up during the tidy stays', async () => {
  const w = world([['a', 40], ['b', 40], ['c', 40, { attachable: true, status: 'idle' }]], {
    onRefresh: (reg) => Object.assign(reg.agents.get('a'), { lastActive: NOW, status: 'working' }),
    // the first stop takes a moment; meanwhile nothing else may slip in
  });
  const r = await w.tidy.archive(['a', 'b', 'c']);
  assert.deepEqual(r.archived.sort(), ['b', 'c']);
  assert.equal(r.skipped, 1);
  assert.equal(w.a('a').archived, false);
});
await test('a chat that starts to work while others are being stopped is neither stopped nor archived', async () => {
  const ids = Array.from({ length: 6 }, (_, i) => `r${i}`);
  const w = world(ids.map((id) => [id, 40, { attachable: true, status: 'idle' }]));
  w.tidy.stop = async (id) => { w.stopped.push(id); await sleep(5); w.a('r5').status = 'working'; Object.assign(w.a(id), { attachable: false, status: 'dormant' }); return { ok: true }; };
  const r = await w.tidy.archive(ids);
  assert.equal(r.last.count, 5);
  assert.ok(!w.stopped.includes('r5'));
});
await test('a chat that could not be stopped stays in the list', async () => {
  const w = world([['a', 40, { attachable: true, status: 'idle' }], ['b', 40]]);
  w.tidy.stop = async () => ({ ok: false, output: 'no' });
  assert.deepEqual((await w.tidy.archive(['a', 'b'])).archived, ['b']);
});
await test('two windows at once: one batch, one Undo', async () => {
  const w = world([['a', 40], ['b', 40], ['c', 40]]);
  const [one, two] = await Promise.all([w.tidy.archive(['a', 'b', 'c']), w.tidy.archive(['a', 'b', 'c'])]);
  assert.equal(one.last.count, 3);
  assert.equal(two.last, null);
  assert.equal(two.skipped, 0); // they are archived: nothing "was in use"
  assert.equal((await w.tidy.view()).last.id, one.last.id);
  await Promise.all([w.tidy.undo(one.last.id), w.tidy.undo(one.last.id)]);
  assert.ok(['a', 'b', 'c'].every((id) => !w.a(id).archived));
  await assert.rejects(w.tidy.undo('something-else'), (e) => e.status === 409 && e.body.error === 'undo_gone');
});
await test('kept by the user (Undo, Unarchive, unticked): not again until used and quiet for the whole period', async () => {
  const w = world([['a', 40], ['b', 40], ['c', 40, { userCount: 1 }]]);
  const r = await w.tidy.archive(['a'], { keep: ['b'] });
  await w.tidy.undo(r.last.id);
  await w.tidy.archive(['c']);
  await w.tidy.restore(['c']);
  w.clock.t += 100 * DAY;
  assert.deepEqual(await w.reasons(), {});
  w.a('a').lastActive = w.clock.t - 13 * DAY;
  w.a('c').lastActive = w.clock.t - 13 * DAY; // one message, but the user kept it: 3 days are not enough
  assert.deepEqual(await w.reasons(), {});
  w.clock.t += 2 * DAY;
  assert.deepEqual(await w.reasons(), { a: 'quiet', c: 'try' });
});
await test('a restart in the middle of a batch: what is archived is in the batch, and Undo brings back exactly that', async () => {
  const file = path.join(TMP, 'state-cut.json');
  const ids = Array.from({ length: 12 }, (_, i) => `x${i}`);
  const make = (state) => world(ids.map((id, i) => [id, 40, i > 5 && { attachable: true, status: 'idle' }]), { state, disk: (s) => fs.writeFileSync(file, JSON.stringify(s)) });
  const w = make({ agents: {} });
  let n = 0;
  w.tidy.stop = (id) => (++n > 3 ? new Promise(() => {}) : (Object.assign(w.a(id), { attachable: false, status: 'dormant' }), Promise.resolve({ ok: true })));
  w.tidy.archive(ids); // never ends: the server is gone here
  await sleep(30);
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const archived = Object.keys(state.agents).filter((id) => state.agents[id].archived).sort();
  assert.equal(archived.length, 9);
  assert.deepEqual([...state.tidy.batch.ids].sort(), archived);
  const after = make(state);
  for (const id of archived) after.a(id).archived = true;
  const { last } = await after.tidy.view();
  assert.equal(last.count, 9);
  await after.tidy.undo(last.id);
  assert.ok(ids.every((id) => !after.state.agents[id]?.archived));
});
await test('by itself: only when turned on, once a day, and it goes on in its batch after a restart', async () => {
  const w = world([['a', 40], ['b', 40]]);
  assert.equal(await w.tidy.tick(), null);
  w.tidy.set({ auto: true });
  assert.deepEqual((await w.tidy.view()).items, []); // no question any more
  let looks = 0;
  w.tidy.elsewhere = async () => { looks++; await sleep(20); return []; };
  const [one, two] = await Promise.all([w.tidy.tick(), w.tidy.tick()]);
  assert.equal(one.last.auto, true);
  assert.ok(one === two && looks === 2, `${looks} looks`); // one run (it looks again right before), never two at once
  w.registry.agents.set('c', { ...w.a('a'), id: 'c', archived: false });
  assert.equal(await w.tidy.tick(), null);
  w.clock.t += DAY;
  w.state.tidy.batch.open = true; // cut short yesterday
  assert.equal((await w.tidy.tick()).last.count, 3);
  w.tidy.set({ days: 0 });
  w.clock.t += 2 * DAY;
  assert.equal(await w.tidy.tick(), null);
});
await test('the last batch is there to undo while one of its chats is still archived', async () => {
  const w = world([['a', 40], ['b', 40]]);
  await w.tidy.archive(['a', 'b'], { auto: true });
  await w.tidy.restore(['a']);
  assert.equal((await w.tidy.view()).last?.count, 2);
  await w.tidy.restore(['b']);
  assert.equal((await w.tidy.view()).last, null);
});
await test('a new message brings an archived chat back; opening or stopping it does not', async () => {
  const w = world([['a', 40], ['b', 1]]);
  await w.tidy.archive(['a']);
  w.state.agents.b = archivedFlags(w.a('b'), 'you', NOW);
  w.a('b').archived = true;
  w.a('a').lastActive = NOW + 5; // opened: the time may move, the message is the same
  w.registry.emit('agents');
  await sleep(1);
  assert.equal(w.a('a').archived, true);
  Object.assign(w.a('a'), { lastActive: NOW + 9, userCount: 6, lastPrompt: 'back to work' });
  w.registry.emit('agents');
  await sleep(1);
  assert.equal(w.a('a').archived, false);
  assert.ok(Object.keys(NOT_ARCHIVED).every((k) => !(k in w.state.agents.a)));
  assert.equal(w.a('b').archived, true);
});
await test('Not Now: a month', async () => {
  const w = world([['a', 40]]);
  w.tidy.snooze();
  assert.equal((await w.tidy.view()).snoozedUntil, NOW + 30 * DAY);
});

// ---- the server, 220 chats -----------------------------------------------------------------------------------------

const PORT = Number(process.env.TIDY_PORT || 47837);
const BASE = `http://127.0.0.1:${PORT}`;
const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PROJECT = path.join(WORK, 'alpha');
const CODEX = path.join(HOME, '.codex', 'sessions', '2026', '01', '01');
const projectDir = path.join(HOME, '.claude', 'projects', PROJECT.replace(/[^A-Za-z0-9]/g, '-'));
for (const d of [PROJECT, projectDir, CODEX, process.env.ORBIT_HOME, path.join(HOME, 'bin')]) fs.mkdirSync(d, { recursive: true });
const cid = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const xid = (n) => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const claudeFile = (n) => path.join(projectDir, `${cid(n)}.jsonl`);
function claudeChat(n, days, messages = 3) {
  const lines = [];
  for (let i = 0; i < messages; i++) {
    const timestamp = new Date(Date.now() - days * DAY + i * 1000).toISOString();
    lines.push({ type: 'user', uuid: `${cid(n)}-${i}`, sessionId: cid(n), cwd: PROJECT, timestamp, message: { role: 'user', content: `chat ${n} message ${i}` } });
  }
  fs.writeFileSync(claudeFile(n), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const t = (Date.now() - days * DAY) / 1000;
  fs.utimesSync(claudeFile(n), t, t);
}
const codexFile = (n) => path.join(CODEX, `rollout-2026-01-01T10-00-00-${xid(n)}.jsonl`);
function codexChat(n, days, meta = {}) {
  const at = new Date(Date.now() - days * DAY).toISOString();
  const say = (i) => ({ timestamp: at, type: 'event_msg', payload: { type: 'user_message', message: `codex ${n} message ${i}`, kind: 'plain' } });
  fs.writeFileSync(codexFile(n), [{ timestamp: at, type: 'session_meta', payload: { id: xid(n), timestamp: at, cwd: PROJECT, originator: 'codex_cli_rs', cli_version: '0.177.3', source: 'cli', ...meta } }, say(1), say(2)].map((l) => JSON.stringify(l)).join('\n') + '\n');
}
for (let n = 1; n <= 200; n++) claudeChat(n, 15 + (n % 5));
claudeChat(201, 1);
for (let n = 1; n <= 19; n++) codexChat(n, 16);
codexChat(20, 16, { source: { subagent: { thread_spawn: { parent_thread_id: xid(1), depth: 1 } } } }); // under 1
codexChat(21, 16, { source: { subagent: { thread_spawn: { parent_thread_id: xid(20), depth: 2 } } } }); // under 20
codexChat(22, 1, { forked_from_id: xid(2), history_base: { thread_id: xid(2), end_byte_offset: fs.statSync(codexFile(2)).size } }); // its beginning is in 2
fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: { demo: { title: 'Demo', folders: [WORK] } } }));
fs.writeFileSync(path.join(process.env.ORBIT_HOME, 'config.json'), JSON.stringify({ port: PORT, activeDays: 60, features: { proactive: false } }));
const FAKE = path.join(SERVER_DIR, 'test', 'fake-codex.mjs');
const STATE = path.join(process.env.ORBIT_HOME, 'state.json');
const readState = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const archivedIn = (s) => Object.keys(s.agents).filter((id) => s.agents[id].archived);

let server;
let ws;
let events = [];
async function start(extra = {}) {
  // on a busy port another server would answer, and the test would change what is there
  if (await fetch(BASE).then(() => true, () => false)) { console.error(`FAIL  port ${PORT} is busy: set TIDY_PORT`); process.exit(1); }
  const log = fs.openSync(path.join(TMP, 'server.log'), 'a');
  const { ORBIT_PARENT_PID: _p, CLAUDE_CONFIG_DIR: _c, CODEX_HOME: _x, ...env } = process.env;
  const none = path.join(HOME, 'bin', 'none');
  server = spawn(process.execPath, [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: none, ORBIT_CODEX_BIN: FAKE, ORBIT_AGY_BIN: none, ORBIT_QWEN_BIN: none, ORBIT_KIMI_BIN: none, ORBIT_OPENCODE_BIN: none,
      ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(HOME, '.claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(HOME, '.codex-accounts'), ...extra },
    stdio: ['ignore', log, log],
  });
  for (let i = 0; i < 100; i++) { if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break; await sleep(100); }
  events = [];
  ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws/events`);
  ws.on('message', (d) => events.push(JSON.parse(d)));
  ws.on('error', () => {});
  await new Promise((r) => ws.once('open', r));
}
async function stop(signal = 'SIGTERM') {
  const gone = new Promise((r) => server.once('exit', r));
  server.kill(signal);
  await gone;
}
async function call(method, p, body) {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
}
const chat = async (id) => (await call('GET', `/api/agents/${id}`)).data;
const until = async (fn, ms = 10000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await fn(); if (v) return v; } return null; };

try {
  await start();
  let ids;
  await test('220 chats: the old ones are suggested, with Proactive off; the pinned one and the one with a draft are not', async () => {
    assert.equal((await call('GET', '/api/agents')).data.length, 221); // 201 of Claude, 20 of Codex; no sub-agents
    await call('PATCH', `/api/agents/${cid(1)}`, { pinned: true });
    await call('PUT', '/api/tidy/held', { client: 'mac', window: 'w1', ids: [cid(2)], viewing: [] }); // unsent text
    const { data } = await call('GET', '/api/tidy');
    ids = data.items.map((x) => x.id);
    assert.equal(ids.length, 217);
    assert.ok(![cid(1), cid(2), cid(201), xid(20), xid(21), xid(22)].some((id) => ids.includes(id)));
    assert.equal(data.auto, false);
  });
  let last;
  await test('Archive 217: one answer, one update for the windows, and a chat that woke up stays', async () => {
    fs.appendFileSync(claudeFile(3), JSON.stringify({ type: 'user', uuid: 'new', sessionId: cid(3), cwd: PROJECT, timestamp: new Date().toISOString(), message: { role: 'user', content: 'I am back' } }) + '\n');
    events.length = 0;
    const t = Date.now();
    const { status, data } = await call('POST', '/api/tidy/archive', { ids, keep: [cid(4)] });
    console.log(`      took ${Date.now() - t} ms`);
    assert.equal(status, 200);
    assert.equal(data.last.count, 215);
    assert.equal(data.skipped, 1);
    last = data.last;
    assert.ok(data.agents.length === 221 && data.agents.filter((a) => a.archived).length === 215);
    await sleep(200);
    // not one per chat; the usual scans add a few on a busy machine
    assert.ok(events.filter((e) => e.type === 'agents').length <= 10, `${events.filter((e) => e.type === 'agents').length} updates`);
    assert.ok(events.some((e) => e.type === 'tidy'));
    const a = await chat(cid(5));
    assert.equal(a.archivedWhy, 'quiet');
    assert.ok(Date.now() - a.archivedAt < 60e3);
    assert.equal((await chat(cid(3))).archived, false);
  });
  await test('Undo after a restart brings back the whole batch, and none of it is suggested again', async () => {
    await stop();
    await start();
    assert.equal((await call('GET', '/api/tidy')).data.last.count, 215);
    const { data } = await call('POST', '/api/tidy/undo', { id: last.id });
    assert.equal(data.agents.filter((a) => a.archived).length, 0);
    assert.deepEqual(data.tidy.items, []);
    assert.equal(data.tidy.last, null);
    assert.equal((await call('POST', '/api/tidy/undo', { id: 'other' })).status, 409);
  });
  await test('the server killed at any point of a batch: the archived chats and the batch agree, Undo works', async () => {
    let partly = 0;
    for (const ms of [0, 100, 250, 350, 450, 700]) {
      await stop();
      const s = readState();
      for (const f of Object.values(s.agents)) delete f.keptAt;
      fs.writeFileSync(STATE, JSON.stringify(s));
      await start();
      const items = (await call('GET', '/api/tidy')).data.items.map((x) => x.id);
      assert.ok(items.length > 200);
      const asked = call('POST', '/api/tidy/archive', { ids: items }).catch(() => null);
      await sleep(ms);
      await stop('SIGKILL');
      await asked;
      const cut = readState(); // whole JSON, never half a file
      assert.deepEqual([...(cut.tidy.batch?.ids || [])].sort(), archivedIn(cut).sort());
      if (archivedIn(cut).length) partly++;
      await start();
      if (cut.tidy.batch) await call('POST', '/api/tidy/undo', { id: cut.tidy.batch.id });
      assert.equal(archivedIn(readState()).length, 0);
    }
    console.log(`      ${partly} of 6 kills came after the write`);
  });
  await test('two windows archive and undo at the same time', async () => {
    await stop();
    const s = readState();
    for (const f of Object.values(s.agents)) delete f.keptAt;
    fs.writeFileSync(STATE, JSON.stringify(s));
    await start();
    const items = (await call('GET', '/api/tidy')).data.items.map((x) => x.id);
    const both = await Promise.all([1, 2].map(() => call('POST', '/api/tidy/archive', { ids: items })));
    assert.deepEqual(both.map((r) => r.status), [200, 200]);
    assert.deepEqual(both.map((r) => r.data.skipped), [0, 0]);
    assert.equal(both.filter((r) => r.data.last).length, 1);
    assert.equal((await call('GET', '/api/tidy')).data.last.count, items.length);
  });
  await test('writing in an archived chat brings it back; Unarchive keeps it from being suggested', async () => {
    fs.appendFileSync(claudeFile(6), JSON.stringify({ type: 'user', uuid: 'n6', sessionId: cid(6), cwd: PROJECT, timestamp: new Date().toISOString(), message: { role: 'user', content: 'one more thing' } }) + '\n');
    assert.ok(await until(async () => !(await chat(cid(6))).archived));
    const { data } = await call('POST', '/api/archive/restore', { ids: [cid(7), cid(8)] });
    assert.ok(!data.agents.some((a) => a.archived && [cid(7), cid(8)].includes(a.id)));
    assert.ok(!data.tidy.items.some((x) => [cid(7), cid(8)].includes(x.id)));
  });
  await test('archived by hand: when and "by you"', async () => {
    const { data } = await call('PATCH', `/api/agents/${cid(201)}`, { archived: true });
    assert.equal(data.archivedWhy, 'you');
    assert.ok(data.archivedAt);
  });
  await test('the archive: which chats can be deleted, their sub-agents, and why one cannot', async () => {
    await call('PATCH', `/api/agents/${xid(3)}`, { pinned: true });
    const { data } = await call('GET', '/api/archive');
    const by = new Map(data.chats.map((a) => [a.id, a]));
    assert.equal(data.claudeDays, 30);
    assert.deepEqual([by.get(cid(9)).canDelete, by.get(cid(9)).why], [false, null]); // Claude has no command
    assert.deepEqual([by.get(xid(1)).canDelete, by.get(xid(1)).subs], [true, 2]);
    assert.match(by.get(xid(2)).why, /branched from it/);
    assert.match(by.get(xid(3)).why, /pinned/);
    assert.equal(data.chats.filter((a) => a.canDelete).length, 17);
  });
  await test('delete: the sub-agents go too, failures are named, everything else stays', async () => {
    const codexFiles = () => fs.readdirSync(CODEX).length;
    const before = codexFiles();
    const { data } = await call('POST', '/api/archive/delete', { ids: [xid(1), xid(2), xid(3), xid(4), cid(9), xid(22)] });
    assert.deepEqual(data.deleted.sort(), [xid(1), xid(4)]);
    assert.deepEqual(data.failed.map((f) => f.id).sort(), [cid(9), xid(2), xid(22), xid(3)].sort());
    assert.ok(data.failed.every((f) => f.name && f.message));
    assert.equal(codexFiles(), before - 4); // 1, its two sub-agents, 4
    assert.ok(fs.existsSync(claudeFile(9)));
    assert.ok(!data.agents.some((a) => [xid(1), xid(4)].includes(a.id)));
    assert.ok(!readState().agents[xid(1)]);
    fs.writeFileSync(path.join(HOME, '.codex', 'no-delete'), '');
    const bad = (await call('POST', '/api/archive/delete', { ids: [xid(5)] })).data;
    assert.deepEqual([bad.deleted, bad.failed.length, bad.failed[0].message], [[], 1, 'Error: failed to delete session']);
    assert.ok(readState().agents[xid(5)].archived);
    fs.rmSync(path.join(HOME, '.codex', 'no-delete'));
  });
  await test('a Codex chat open in another terminal is neither suggested nor deleted', async () => {
    const name = path.join(HOME, 'bin', 'codex');
    fs.writeFileSync(name, "require('fs').openSync(process.argv[2], 'a'); setInterval(() => {}, 1e3);");
    const other = spawn(process.execPath, [name, codexFile(6)], { stdio: 'ignore' });
    try {
      await sleep(400);
      const r = (await call('POST', '/api/archive/delete', { ids: [xid(6)] })).data;
      assert.match(r.failed[0]?.message || '', /open in another terminal/);
    } finally { other.kill(); }
  });
  await test('by itself, in the running server', async () => {
    await stop();
    const s = readState();
    for (const f of Object.values(s.agents)) { delete f.keptAt; if (f.archived && !f.pinned) for (const k of Object.keys(f)) if (/^archived/.test(k)) delete f[k]; }
    delete s.tidy.batch;
    fs.writeFileSync(STATE, JSON.stringify(s));
    await start({ ORBIT_TIDY_TICK_MS: '300' });
    await sleep(1000);
    assert.equal((await call('GET', '/api/tidy')).data.last, null); // off: nothing happens
    await call('PUT', '/api/tidy', { auto: true });
    const v = await until(async () => { const x = (await call('GET', '/api/tidy')).data; return x.last && x; });
    assert.equal(v.last.auto, true);
    assert.ok(v.last.count > 200);
    assert.deepEqual(v.items, []);
  });
  await test('what is not a list of ids, a period or a report is refused', async () => {
    assert.equal((await call('POST', '/api/tidy/archive', {})).status, 400);
    assert.equal((await call('PUT', '/api/tidy', { days: 5 })).status, 400);
    assert.equal((await call('PUT', '/api/tidy/held', { client: '' })).status, 400);
    assert.equal((await call('GET', '/api/tidy/nothing')).status, 404);
  });
} finally {
  ws?.close();
  if (server && server.exitCode === null && server.signalCode === null) await stop('SIGKILL').catch(() => {});
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
