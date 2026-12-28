#!/usr/bin/env node
// A shared chat between two whole Reals (lib/people.js, lib/chat-share.js in index.js): two servers with scratch homes, a
// stand-in Codex and a stand-in relay. What the in-process test (shared-chat.mjs) cannot see: that a guest's Real shows
// the chat nowhere but among the shared ones, that its agents' `orbit` does not find it, and restarts.
//   node test/shared-chat-servers.mjs            (SHARED_TEST_PORT, default 47841; the guest on the next port)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startDevRelay } from './dev-relay.mjs';
import { RelayClient } from '../lib/relay-client.js';
import { decodeOffer } from '../lib/relay-wire.js';
import { noise } from '../lib/noise-node.js';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FAKE_CODEX = path.join(SERVER_DIR, 'test', 'fake-codex.mjs');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-shared-servers-')));
const PORT = Number(process.env.SHARED_TEST_PORT || 47841);
const results = [];
const check = (name, ok, evidence = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 240)}` : ''}`);
};
async function until(fn, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
}
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORBIT_|CLAUDE|CODEX_)/.test(k)));
const relay = await startDevRelay();

class Real {
  constructor(name, port) {
    Object.assign(this, { name, port, dir: path.join(TMP, name) });
    this.work = path.join(this.dir, 'work');
    this.home = path.join(this.dir, 'orbit');
    fs.mkdirSync(path.join(this.work, 'atlas'), { recursive: true });
    fs.mkdirSync(this.home, { recursive: true });
    fs.writeFileSync(path.join(this.home, 'contexts.json'), JSON.stringify({ contexts: { desk: { title: 'Desk', folders: [this.work] } } }));
    fs.writeFileSync(path.join(this.home, 'config.json'), JSON.stringify({ port, activeDays: 1, people: true }));
    this.env = { ...baseEnv, HOME: this.dir, ORBIT_HOME: this.home, ORBIT_CONTEXTS_FILE: path.join(this.home, 'contexts.json'), ORBIT_PORT: String(port), ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1',
      ORBIT_RELAY_URL: relay.url, ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CTX_BIN: '/usr/bin/true', ORBIT_CODEX_BIN: FAKE_CODEX, FAKE_CODEX_TURN_MS: '300',
      ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(this.dir, 'claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(this.dir, 'codex-accounts') };
  }
  async call(method, p, body, headers = {}) {
    const res = await fetch(`http://127.0.0.1:${this.port}${p}`, { method, headers: { ...(body && { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
    const text = await res.text();
    try { return { status: res.status, data: JSON.parse(text) }; } catch { return { status: res.status, data: text }; }
  }
  async start() {
    const log = fs.openSync(path.join(TMP, `${this.name}.log`), 'a');
    this.server = spawn(process.execPath, [path.join(SERVER_DIR, 'index.js')], { env: this.env, stdio: ['ignore', log, log] });
    if (!(await until(async () => (await this.call('GET', '/api/health')).status === 200, 15000))) throw new Error(`${this.name} did not start: ${fs.readFileSync(path.join(TMP, `${this.name}.log`), 'utf8').slice(-600)}`);
  }
  async stop() {
    if (!this.server || this.server.exitCode !== null) return;
    this.server.kill('SIGTERM');
    await new Promise((r) => this.server.once('exit', r));
  }
  orbit(...args) {
    return new Promise((r) => execFile(process.execPath, [path.join(SERVER_DIR, 'bin', 'orbit.js'), ...args], { env: { ...this.env, ORBIT_URL: `http://127.0.0.1:${this.port}` }, timeout: 15000 }, (e, out, err) => r({ ok: !e, text: `${out}${err}` })));
  }
}
const maya = new Real('maya', PORT);
const ben = new Real('ben', PORT + 1);
const M = (...a) => maya.call(...a);
const B = (...a) => ben.call(...a);

try {
  fs.chmodSync(FAKE_CODEX, 0o755);
  await Promise.all([maya.start(), ben.start()]);
  const made = await M('POST', '/api/agents', { spaceId: 'desk', projectId: 'atlas', runIn: 'root', name: 'zebra-chat', prompt: 'hello QUOKKA', agentKind: 'codex' });
  const chat = await until(async () => (await M('GET', '/api/agents')).data.find((a) => a.name === 'zebra-chat' && !a.pending && a.userCount));
  check('Maya has a chat', made.status === 200 && chat, chat?.id);
  const at = `/api/agents/${chat.id}/share`;
  const nameless = await M('POST', '/api/people/invite', {});
  check('the first invitation asks for her name', nameless.status === 409 && nameless.data.error === 'name_needed' && !(await M('GET', '/api/people')).data.people.length);
  const inv = (await M('POST', '/api/people/invite', { name: 'Maya' })).data;
  const shared = await until(async () => { const r = await M('POST', at, { person: inv.id }); return r.status === 200 && r; });
  check('she shares it with an invitation', shared?.data.shared && shared.data.people[0].invite, JSON.stringify(shared?.data));
  const look = await B('POST', '/api/people/look', { link: inv.link });
  check('Ben looks at the link: who and which chat', look.data.what?.title === 'zebra-chat' && look.data.name === 'Maya' && !JSON.stringify(look.data).includes(os.hostname().split('.')[0]), JSON.stringify(look.data));
  const events = [];
  const ws = new WebSocket(`ws://127.0.0.1:${ben.port}/ws/events`);
  ws.on('message', (d) => events.push(JSON.parse(d.toString())));
  await new Promise((r) => ws.once('open', r));
  check('and joins', (await B('POST', '/api/people/join', { link: inv.link, name: 'Ben' })).data.online === true);
  const mine = await until(async () => (await B('GET', '/api/shared')).data[0]);
  const read = async () => (await B('GET', `/api/shared/${mine.id}/messages`)).data;
  const first = await until(async () => { const r = await read(); return /QUOKKA/.test(JSON.stringify(r.items)) && r; });
  check('he reads it', first?.items.length > 0 && first.state === 'live', JSON.stringify(first?.items).slice(0, 160));
  await M('POST', `/api/agents/${chat.id}/send`, { text: 'again WOMBAT', submit: true });
  const t0 = Date.now();
  check('what comes next comes by itself', await until(async () => /WOMBAT/.test(JSON.stringify((await read()).items))), `${Date.now() - t0} ms`);

  // ---- 1.4 nowhere else in Ben's Real ----
  await new Promise((r) => setTimeout(r, 2500)); // a round of the registry
  const [agents, all, search, spaces, health] = [await B('GET', '/api/agents'), await B('GET', '/api/agents?all=1'), await B('POST', '/api/agents/search', { q: 'QUOKKA' }), await B('GET', '/api/spaces'), await B('GET', '/api/health')];
  check('1.4 not among his chats, not in search, not in his Spaces', agents.data.length === 0 && all.data.length === 0 && !/zebra|QUOKKA/.test(JSON.stringify([search.data, spaces.data, health.data])) && search.status === 200, `${search.status} ${JSON.stringify(search.data).slice(0, 100)}`);
  const ids = [mine.id, mine.id.split('.')[1], chat.id, 'zebra-chat'];
  const routes = ids.flatMap((id) => [['GET', `/api/agents/${id}`], ['GET', `/api/agents/${id}/messages`], ['POST', `/api/agents/${id}/send`, { text: 'x', submit: true }], ['POST', `/api/agents/${id}/resume`, {}], ['POST', `/api/agents/${id}/branch`, {}], ['PATCH', `/api/agents/${id}`, { archived: true }]]);
  const statuses = [];
  for (const r of routes) statuses.push((await B(...r)).status);
  check('1.4 by its id or name his API knows no such chat', statuses.every((s) => s >= 400 && s < 500), [...new Set(statuses)].join());
  const [list, tail, send] = [await ben.orbit('agents', '--all'), await ben.orbit('tail', 'zebra-chat'), await ben.orbit('send', 'zebra-chat', 'hi')];
  check('1.4 orbit agents, tail and send do not find it', !/zebra|QUOKKA/.test(list.text) && !tail.ok && !send.ok && !/QUOKKA/.test(tail.text), `${tail.text.trim()} · ${send.text.trim()}`);
  const said = JSON.stringify(events);
  check('1.4 events to his pages: that something is new, never the words', events.some((e) => e.type === 'shared') && !/QUOKKA|WOMBAT|zebra/.test(said), [...new Set(events.map((e) => e.type))].join());
  const disk = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : e.isFile() && disk.push(path.join(d, e.name)); };
  walk(ben.dir);
  check('1.4 nothing of its words on his disk', !disk.some((f) => /QUOKKA|WOMBAT/.test(fs.readFileSync(f, 'latin1'))), `${disk.length} files`);
  check('1.4 Maya’s sending was his reading only: the chat got two messages', (await M('GET', `/api/agents/${chat.id}/messages`)).data.messages.filter((x) => x.role === 'user').length === 2);

  // ---- restarts of whole Reals ----
  await maya.stop();
  check('1.7 Maya’s Real is off: Ben sees whose computer it is', await until(async () => (await read()).state === 'owner_offline'));
  await maya.start();
  check('1.7 it is on again: live, the same messages', await until(async () => { const r = await read(); return r.state === 'live' && r.items.filter((i) => i.role === 'owner').length === 2; }, 20000));
  await ben.stop();
  await ben.start();
  check('1.7 Ben’s restarts: the same', await until(async () => { const r = await read(); return r.state === 'live' && r.items?.filter((i) => i.role === 'owner').length === 2; }, 20000));

  // ---- 1.8 the rule, by the API alone ----
  await M('POST', '/api/relay', { enabled: true });
  const pair = decodeOffer((await M('POST', '/api/relay/pair')).data.pair.link.split('#pair=')[1]);
  const phone = new RelayClient({ base: relay.url, hostId: pair.hostId, key: pair.key, auth: { pair: pair.secret, label: 'Phone' }, noise, WebSocketImpl: WebSocket });
  phone.start();
  await phone.whenSettled();
  const ask = async (method, url, body) => (await phone.request(method, url, body && { body: JSON.stringify(body) })).status;
  check('1.8 Maya’s phone sees the rule and the people, and shares; the rule and joining are for the computer', (await ask('GET', '/api/share-policy/desk')) === 200 && (await ask('GET', '/api/people')) === 200 && (await ask('GET', at)) === 200
    && (await ask('PUT', '/api/share-policy/desk', { allowed: false })) === 403 && (await ask('POST', '/api/people/join', { link: inv.link })) === 403 && (await M('GET', '/api/share-policy/desk')).data.allowed === true);
  phone.stop();
  await M('POST', '/api/relay', { enabled: false });
  check('1.8 Maya closes the Space', (await M('PUT', '/api/share-policy/desk', { allowed: false })).data.allowed === false);
  check('1.8 Ben has it no more', await until(async () => (await B('GET', '/api/shared')).data.length === 0) && (await B('GET', `/api/shared/${mine.id}/messages`)).data.error === 'not_shared');
  const p = (await M('GET', '/api/people')).data.people[0].id;
  check('1.8 sharing by a direct request → 403 sharing_off', (await M('POST', at, { person: p })).data.error === 'sharing_off');
  await M('DELETE', '/api/spaces/desk');
  check('1.8 the Space is removed from Real, the chat is in Other: still 403', (await M('POST', at, { person: p })).data.error === 'sharing_off', (await M('GET', `/api/agents/${chat.id}`)).data.spaceId);
  check('1.8 the rule for Other cannot be set', (await M('PUT', '/api/share-policy/other', { allowed: true })).status === 404);

  // ---- off by default ----
  await maya.stop();
  fs.writeFileSync(path.join(maya.home, 'config.json'), JSON.stringify({ port: maya.port, activeDays: 1 }));
  await maya.start();
  check('without people in config.json there is none of it', (await M('GET', '/api/people')).status === 404 && (await M('GET', at)).status === 404 && (await until(async () => !relay.rooms.size || [...relay.rooms.values()].every((r) => !r.host))));
  ws.terminate();
} catch (e) {
  check('the test ran to its end', false, e.stack);
} finally {
  await Promise.all([maya.stop(), ben.stop()]);
  await relay.close();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
}
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
