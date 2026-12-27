#!/usr/bin/env node
// Shared lists for real (lib/lists.js, relay/src/lists.js): the relay in `wrangler dev` with a storage folder of its
// own, and two Reals with scratch homes. Ben's Real reaches the relay through a small proxy here, so the test can take
// its network away or cut it in the middle of an answer. A relay that lies: test/lists.mjs. Not in CI (it needs
// relay/node_modules); nothing touches the user's own Real or the relay people use.
//
//   node test/lists-relay.mjs         (LISTS_TEST_PORT, default 47841; also the next three)
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { decodeInvite, inviteIdentity, newId, newKey, sha } from '../lib/list-crypto.js';
import { SharedList } from '../lib/shared-list.js';
import { startDevRelay } from './dev-relay.mjs';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const RELAY_DIR = path.join(path.dirname(SERVER_DIR), 'relay');
const PORT = Number(process.env.LISTS_TEST_PORT || 47841);
const [P_RELAY, P_PROXY, P_A, P_B] = [PORT, PORT + 1, PORT + 2, PORT + 3];
const RELAY = `http://127.0.0.1:${P_RELAY}`;
const PROXY = `http://127.0.0.1:${P_PROXY}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-lists-test-'));
const STORE = path.join(TMP, 'relay');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).slice(0, 260)}` : ''}`);
}
async function waitFor(fn, ms = 15000, step = 100) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    let v = null;
    try { v = await fn(); } catch {}
    if (v) return v;
    await sleep(step);
  }
  return null;
}

// ---- the relay, the proxy, the servers

let relay = null;
async function startRelay() {
  const log = fs.openSync(path.join(TMP, 'relay.log'), 'a');
  const args = ['dev', '--config', 'wrangler.lists.jsonc', '--port', String(P_RELAY), '--ip', '127.0.0.1', '--inspector-port', '0', '--persist-to', STORE, '--var', 'LISTS_STATS:1', '--var', 'MAX_LISTS:23', '--var', 'LIST_LOG_BYTES:300000'];
  relay = spawn(path.join(RELAY_DIR, 'node_modules', '.bin', 'wrangler'), args, { cwd: RELAY_DIR, detached: true, stdio: ['ignore', log, log], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  if (!(await waitFor(async () => (await (await fetch(`${RELAY}/relay/health`)).json()).lists === 1, 60000, 250))) throw new Error(`the relay did not start: ${fs.readFileSync(path.join(TMP, 'relay.log'), 'utf8').slice(-800)}`);
}
async function killRelay() {
  try { process.kill(-relay.pid, 'SIGKILL'); } catch {}
  await waitFor(async () => { try { await fetch(`${RELAY}/relay/health`); return false; } catch { return true; } });
}

const wire = { up: true, cutAfter: Infinity, cuts: 0, pairs: new Set() };
const proxy = net.createServer((c) => {
  if (!wire.up) return c.destroy();
  const r = net.connect(P_RELAY, '127.0.0.1');
  const pair = { end() { c.destroy(); r.destroy(); wire.pairs.delete(pair); } };
  wire.pairs.add(pair);
  for (const s of [c, r]) s.on('error', () => {}).on('close', () => pair.end());
  c.on('data', (d) => r.write(d));
  // cutAfter: bytes to Ben's Real until the connection breaks, in the middle of whatever is being sent
  r.on('data', (d) => {
    if (d.length < wire.cutAfter) { wire.cutAfter -= d.length; return void c.write(d); }
    c.write(d.subarray(0, wire.cutAfter));
    wire.cutAfter = Infinity;
    wire.cuts += 1;
    pair.end();
  });
});
const offline = () => { wire.up = false; for (const p of [...wire.pairs]) p.end(); };
const online = () => { wire.up = true; };

const env0 = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_') && k !== 'CLAUDE_CONFIG_DIR'));
const servers = {};
const homeOf = (n) => path.join(TMP, n);
async function start(n, port, on = true) {
  const dir = homeOf(n);
  fs.mkdirSync(path.join(dir, 'orbit'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
  const ctx = path.join(dir, 'orbit', 'contexts.json');
  fs.writeFileSync(ctx, JSON.stringify({ contexts: { desk: { title: 'Desk', folders: [path.join(dir, 'work')] } } }));
  fs.writeFileSync(path.join(dir, 'orbit', 'config.json'), JSON.stringify({ port, activeDays: 1, remote: { enabled: false }, ...(on && { sharedLists: true }) }));
  const env = {
    ...env0, HOME: dir, ORBIT_HOME: path.join(dir, 'orbit'), ORBIT_CONTEXTS_FILE: ctx, ORBIT_PORT: String(port), ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1',
    ORBIT_RELAY_URL: RELAY, ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CTX_BIN: '/usr/bin/true', ORBIT_CODEX_BIN: path.join(TMP, 'no-codex'),
  };
  const log = fs.openSync(path.join(TMP, `${n}.log`), 'a');
  servers[n] = { port, p: spawn(process.execPath, [path.join(SERVER_DIR, 'index.js')], { env, stdio: ['ignore', log, log] }) };
  if (!(await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok))) throw new Error(`server ${n} did not start: ${fs.readFileSync(path.join(TMP, `${n}.log`), 'utf8').slice(-800)}`);
}
async function kill(n, signal = 'SIGKILL') {
  const { p } = servers[n];
  if (p.exitCode !== null || p.signalCode) return;
  const gone = new Promise((r) => p.once('exit', r));
  p.kill(signal);
  await gone;
}
async function call(n, method, p, body) {
  const res = await fetch(`http://127.0.0.1:${servers[n].port}${p}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const A = (...a) => call('a', ...a);
const B = (...a) => call('b', ...a);
const saved = (n, id) => JSON.parse(fs.readFileSync(path.join(homeOf(n), 'orbit', 'lists', `${id}.json`), 'utf8'));
const stats = async (id) => (await fetch(`${RELAY}/relay/list/${id}/stats`)).json();
const minus = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] - b[k]]));

// A bare connection to a list: what a changed Real could do.
function raw(list, slot, access, from = 0) {
  return new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${P_RELAY}/relay/list/${list}/ws?slot=${slot}&from=${from}`, { headers: { 'x-list-access': access } });
    const got = [];
    const c = {
      ws, got, closed: null,
      async send(m) { const at = got.length; ws.send(JSON.stringify({ t: 'add', n: 1, ...m })); return waitFor(() => got.slice(at).find((x) => x.t !== 'ev') || (c.closed && { t: 'closed', code: c.closed }), 5000, 20); },
    };
    ws.on('message', (d) => got.push(JSON.parse(d)));
    ws.on('close', (code) => (c.closed = code));
    ws.on('error', () => {});
    ws.once('message', () => done(c)); // 'hi'
    ws.on('unexpected-response', (_q, res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => done({ status: res.statusCode, error: JSON.parse(b || '{}').error })); });
  });
}

async function main() {
  await new Promise((r) => proxy.listen(P_PROXY, '127.0.0.1', r));
  await Promise.all([startRelay(), start('a', P_A, false), start('b', P_B)]);
  const off = await A('GET', '/api/lists');
  check('without config.sharedLists there is no such API', off.status === 404, `HTTP ${off.status}`);
  await kill('a', 'SIGTERM');
  await start('a', P_A);

  process.env.ORBIT_HOME = path.join(TMP, 'none');
  const older = await startDevRelay({ port: 0 });
  const { Lists } = await import('../lib/lists.js');
  const no = await new Lists().create({ title: 'x', name: 'M' }, { relay: older.url, host: { hostId: 'x', secret: 'x' } }).catch((e) => e);
  await older.close();
  check('a relay without lists (today’s): says so, sends it nothing', no.status === 501 && no.body?.error === 'no_lists', no.body?.message);

  // ---- a list and its links
  const made = await A('POST', '/api/lists', { title: 'SENTINEL-LIST', name: 'SENTINEL-MAYA' });
  const id = made.data?.id;
  if (!id) throw new Error(`no list: ${JSON.stringify(made)}`);
  const L = `/api/lists/${id}`;
  const get = async (n) => (await call(n, 'GET', L)).data;
  const live = (n) => waitFor(async () => (await get(n)).link === 'live');
  const same = (ms) => waitFor(async () => { const [a, b] = [await get('a'), await get('b')]; return a.digest === b.digest && !a.waiting && !b.waiting && a.event === b.event && a; }, ms);
  const title = (l) => l.items.map((i) => i.title);
  await live('a');
  const viaProxy = (link) => link.replace(RELAY, PROXY);

  const short = (await A('POST', `${L}/invite`, { ttl: 1500 })).data.link;
  await sleep(1700);
  await B('POST', '/api/lists', { link: viaProxy(short), name: 'SENTINEL-BEN' });
  const refused = await waitFor(async () => { const l = await get('b'); return l.refused && l; });
  check('a link that ran out is refused, with words', refused?.refused === 'invite_expired', refused?.message);

  const inv = (await A('POST', `${L}/invite`)).data;
  await kill('a', 'SIGTERM'); // the owner's computer is off
  await B('POST', '/api/lists', { link: viaProxy(inv.link), name: 'SENTINEL-BEN' });
  const joined = await waitFor(async () => { const l = await get('b'); return l.link === 'live' && !l.joining && l; });
  check('Ben joins while the owner’s computer is off', joined?.people.length === 2);
  const seed = decodeInvite(inv.link).seed;
  const again = inviteIdentity(seed);
  const used = await raw(id, again.id, again.access);
  check('the same link a second time: the relay refuses it', used.status === 410 && used.error === 'invite_used', `${used.status} ${used.error}`);
  await start('a', P_A);
  await live('a');
  const tidy = await waitFor(async () => { const l = await get('a'); return l.people.length === 2 && !l.invites.length && l; });
  await same();
  const after = await raw(id, again.id, again.access);
  check('the owner’s Real is back: takes Ben in, changes the key; the link is gone', tidy && saved('a', id).key === saved('b', id).key && after.status === 403, `epoch ${tidy?.epoch}, link: ${after.status} ${after.error}`);

  // ---- away, offline, the same item
  const add = async (n, fields) => (await call(n, 'POST', `${L}/items`, { fields })).data;
  const set = (n, item, fields, more) => call(n, 'PATCH', `${L}/items/${item}`, { fields, ...more });
  const one = await add('a', { title: 'SENTINEL-ONE', text: 'SENTINEL-TEXT' });
  await same();
  await kill('b', 'SIGTERM');
  for (let i = 0; i < 12; i++) await add('a', { title: `while Ben was away ${i}` });
  await start('b', P_B);
  const caught = await same();
  check('Ben’s computer was off for 12 changes, then has them all', caught?.items.length === 13);

  offline();
  await waitFor(async () => (await get('b')).link !== 'live');
  await kill('a', 'SIGTERM');
  await killRelay(); // nobody has a network
  await start('a', P_A);
  await set('a', one.id, { done: true, text: 'Maya’s words' });
  await add('a', { title: 'offline Maya' });
  await sleep(30);
  await set('b', one.id, { due: 1800000000000, text: 'Ben’s words' });
  const mineNow = await add('b', { title: 'offline Ben' });
  const shown = await get('b');
  check('without a network a change shows at once, as not sent, and the link says so', mineNow.waiting && shown.waiting === 2 && shown.link !== 'live', `${shown.waiting} waiting, ${shown.link}`);
  await kill('b');
  await start('b', P_B);
  check('and is still there after the server is killed', title(await get('b')).includes('offline Ben') && (await get('b')).waiting === 2);
  await startRelay();
  online();
  const both = await same(75000);
  const item = both?.items.find((i) => i.id === one.id);
  check('back online: both people’s changes are in both copies, different fields of one item too', both && title(both).includes('offline Maya') && title(both).includes('offline Ben') && item.done && item.due === 1800000000000);
  check('one text by both: the later one, and the other kept beside it', item?.text === 'Ben’s words' && item.versions?.text?.[0]?.value === 'Maya’s words');

  // ---- broken in the middle
  await live('a'); await live('b');
  let n = 0;
  for (const cut of [40, 700, 1500, 90, 2600, 10]) {
    wire.cutAfter = cut;
    for (let i = 0; i < 3; i++) await add('b', { title: `cut ${n++}` });
    await add('a', { title: `other ${n}` });
    await waitFor(() => wire.cutAfter === Infinity, 3000, 20);
    wire.cutAfter = Infinity;
  }
  let l = await same(30000);
  const cuts = l ? title(l).filter((t) => t.startsWith('cut ')) : [];
  check('the connection breaks in the middle of answers: every change arrives, each once', cuts.length === n && new Set(cuts).size === n, `${wire.cuts} cuts, ${cuts.length}/${n} items`);

  n = 0;
  for (let r = 0; r < 3; r++) {
    const burst = Array.from({ length: 6 }, () => add('b', { title: `kill ${n++}` }));
    await Promise.all(burst); // answered: it is on the disk
    await kill('b');
    await start('b', P_B);
  }
  l = await same(30000);
  let kills = l ? title(l).filter((t) => t.startsWith('kill ')) : [];
  check('the server is killed (SIGKILL) while it sends, 3 times: nothing lost, nothing twice', kills.length === n && new Set(kills).size === n, `${kills.length}/${n}`);

  n = 0;
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < 5; i++) await Promise.all([add('a', { title: `relay ${n++}` }), add('b', { title: `relay ${n++}` })]);
    await killRelay();
    await Promise.all([add('a', { title: `relay ${n++}` }), add('b', { title: `relay ${n++}` })]);
    await startRelay();
  }
  l = await same(90000);
  kills = l ? title(l).filter((t) => t.startsWith('relay ')) : [];
  check('the relay is killed (SIGKILL) while it writes, 2 times: nothing lost, nothing twice, no alarm', l && kills.length === n && new Set(kills).size === n && !l.alarm && !(await get('b')).alarm, `${kills.length}/${n}`);

  // ---- what it costs, and whether it sleeps
  await live('a'); await live('b');
  await sleep(300);
  const s0 = await stats(id);
  for (let i = 0; i < 20; i++) { await set(i % 2 ? 'a' : 'b', one.id, { text: `a text of a usual length, version ${i}` }); await same(5000); }
  const perEdit = minus(await stats(id), s0);
  const size = Object.keys(perEdit).length && fs.statSync(path.join(homeOf('a'), 'orbit', 'lists', `${id}.json`)).size;
  check('20 changes: one message in, one event out to the other, one row written each', perEdit.messages === 20 && perEdit.written === 20 && perEdit.requests === 0, JSON.stringify(perEdit));
  const s1 = await stats(id);
  const me = saved('a', id).me;
  const idle = await raw(id, me.id, me.access, 1e9);
  let pongs = 0;
  idle.ws?.on('pong', () => pongs++);
  const s2 = await stats(id);
  for (let i = 0; i < 8; i++) { idle.ws?.ping(); await sleep(2500); }
  const s3 = await stats(id);
  await set('a', one.id, { text: 'after the sleep' });
  const woke = await same(8000);
  const s4 = await stats(id);
  idle.ws?.close();
  check('20 idle seconds with pings: the object sleeps, the connections stay, the pings are answered', pongs === 8 && s3.made === s2.made && s4.made === s2.made + 1 && s3.messages === s2.messages && s4.requests === s2.requests && woke, `pongs ${pongs}, made ${s2.made} → ${s3.made} → ${s4.made}`);
  console.log(`METER ${JSON.stringify({ perEdit20: perEdit, connect: minus(s2, s1), wake: minus(s4, s3), listFile: size })}`);
  const c0 = await stats(id);
  await kill('b', 'SIGTERM'); await start('b', P_B); await live('b'); await sleep(300);
  console.log(`METER reconnect ${JSON.stringify(minus(await stats(id), c0))}`);

  for (let i = 0; i < 24; i++) await set('b', one.id, { text: `${i} ${'long '.repeat(1900)}` });
  const long = await same(20000);
  const kept = relayRows(id).log.reduce((n, r) => n + r.raw.length, 0);
  check('the relay holds a list to a size: at it, a snapshot is written and the changes go on', long?.items.find((i) => i.id === one.id).text.startsWith('23 ') && kept < 700000, `${kept} bytes kept`);

  // ---- Ben is taken out
  const was = saved('b', id);
  const benId = was.me.id;
  offline();
  await waitFor(async () => (await get('b')).link !== 'live');
  await add('b', { title: 'Ben, too late' });
  const out = await A('DELETE', `${L}/people/${benId}`);
  await add('a', { title: 'SENTINEL-AFTER' });
  await waitFor(async () => !(await get('a')).waiting);
  online();
  const outB = await waitFor(async () => { const x = await get('b'); return x.refused && x; }, 30000);
  check('Ben is taken out: their Real is told, reads nothing new and sends nothing', out.status === 200 && outB?.refused === 'not_in_list' && !title(outB).includes('SENTINEL-AFTER') && !title(await get('a')).includes('Ben, too late'), outB?.message);
  const old = await raw(id, benId, was.me.access);
  check('an old Real with Ben’s keys: the relay does not let it in', old.status === 403, `${old.status} ${old.error}`);
  const now = saved('a', id);
  check('the key is new', now.epoch > was.epoch && now.key !== was.key, `epoch ${was.epoch} → ${now.epoch}`);
  // Even with the relay's whole storage, Ben's old copy opens nothing after it.
  const log = relayRows(id).log;
  const ghost = new SharedList(was);
  for (const r of log) if (JSON.parse(r.raw.slice(r.raw.indexOf('.') + 1)).q > was.head.q) ghost.apply(r.raw);
  check('and Ben’s old copy with the relay’s whole storage still reads nothing new', log.length > 0 && !JSON.stringify(ghost.items()).includes('SENTINEL-AFTER'), `state ${ghost.s.state}`);

  // ---- what the relay keeps
  await A('POST', `${L}/items`, { fields: { title: 'last' } });
  await waitFor(async () => !(await get('a')).waiting);
  const files = fs.readdirSync(STORE, { recursive: true }).map((f) => path.join(STORE, f)).filter((f) => fs.statSync(f).isFile());
  const all = Buffer.concat(files.map((f) => fs.readFileSync(f)));
  const secrets = [seed, now.key, was.key, now.me.sign, now.me.dh, now.me.access, was.me.access];
  const found = [...['SENTINEL', 'Maya’s words', 'offline Ben', 'while Ben was away'], ...secrets].filter((s) => all.includes(s));
  check('the relay’s storage has the list (its id is there) and no word, name, key or secret of it', all.includes(id) && !found.length, `${files.length} files, ${all.length} bytes; tables: ${relayRows(id).tables.join(', ')}`);
  const listLog = [relay && path.join(TMP, 'relay.log'), path.join(TMP, 'a.log'), path.join(TMP, 'b.log')].map((f) => fs.readFileSync(f, 'utf8')).join('');
  check('nor have the logs', !listLog.includes('SENTINEL') && !secrets.some((s) => listLog.includes(s)));
  const mode = fs.statSync(path.join(homeOf('a'), 'orbit', 'lists', `${id}.json`)).mode & 0o777;
  check('the copy with the keys is readable by its user only', mode === 0o600, mode.toString(8));

  // ---- limits
  const big = await raw(id, now.me.id, now.me.access, 1e9);
  const c = new SharedList(saved('a', id));
  const huge = c.event('edit', { ops: [], pad: 'x'.repeat(60000) });
  const tooBig = await big.send({ raw: huge });
  const notNext = await big.send({ raw: c.event('seen', { at: 1 }).replace(`"q":${c.s.head.q + 1}`, `"q":${c.s.head.q}`) });
  const crowd = await big.send({ raw: c.event('seen', { at: 1 }), slots: { add: Array.from({ length: 13 }, () => ({ id: newId(), hash: sha(newKey()), invite: true, exp: Date.now() + 1000 })), drop: [] } });
  check('the relay refuses an event over 64 KB, one that is not the next, and more than 12 places', tooBig?.error === 'too_large' && notNext?.t === 'moved' && crowd?.error === 'too_many_people', `${tooBig?.error}, ${notNext?.t}, ${crowd?.error}`);
  big.ws.close();
  const none = await raw(newId(), newId(), newKey());
  check('an address someone made up: no list, and nothing is stored for it', none.status === 404 && none.error === 'no_list');

  let last;
  let count = 1;
  for (; count < 25; count++) { last = await A('POST', '/api/lists', { title: 'x', name: 'M' }); if (last.status !== 200) break; }
  check('one computer makes up to 20 lists', count === 20 && last.data.error === 'too_many_lists', `${count}, then ${last.status} ${last.data.error}`);
  for (; count < 30; count++) { last = await B('POST', '/api/lists', { title: 'x', name: 'M' }); if (last.status !== 200) break; }
  check('and the relay holds as many as its owner set (23 here)', count === 23 && last.data.error === 'relay_full', `${count}, then ${last.status} ${last.data.error}`);
  const closed = await A('POST', `${L}/leave`);
  const freed = await B('POST', '/api/lists', { title: 'x', name: 'M' });
  check('the owner stops sharing: the list is closed and its place is free again', closed.data?.state === 'closed' && freed.status === 200 && relayRows(id).log.length === 1, `${relayRows(id).log.length} event left`);
  const flood = await raw(id, now.me.id, now.me.access, 1e9);
  let fast = null;
  for (let i = 0; i < 130 && fast?.error !== 'too_fast'; i++) fast = await flood.send({ raw: huge });
  check('the relay takes no more than 120 events a minute from one person, refused ones included', fast?.error === 'too_fast');
  flood.ws.close();
  for (let i = 0; i < 12 && last.data.error !== 'too_many_requests'; i++) last = await B('POST', '/api/lists', { title: 'x', name: 'M' });
  check('one address makes no more than 30 tries a minute', last.data.error === 'too_many_requests');
}

// The list's own storage at the relay, read from the disk.
function relayRows(id) {
  for (const f of fs.readdirSync(STORE, { recursive: true }).filter((x) => x.endsWith('.sqlite'))) {
    const db = new DatabaseSync(path.join(STORE, f), { readOnly: true });
    try {
      if (db.prepare('SELECT id FROM list').get()?.id !== id) continue;
      return { log: db.prepare('SELECT * FROM log ORDER BY q').all(), tables: db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name) };
    } catch {} finally { db.close(); }
  }
  return { log: [], tables: [] };
}

let failed = null;
try {
  await main();
} catch (e) {
  failed = e;
  console.error('FAIL  the test stopped:', e);
}
for (const n of Object.keys(servers)) await kill(n);
if (relay) await killRelay();
proxy.close();
for (const p of [...wire.pairs]) p.end();
const ok = results.filter(Boolean).length;
if (failed || ok !== results.length || process.env.KEEP) console.log(`logs: ${TMP}`);
else fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${ok}/${results.length} passed`);
process.exit(!failed && ok === results.length ? 0 : 1);
