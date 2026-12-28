#!/usr/bin/env node
// People (lib/people.js): two Reals, a stand-in relay (test/dev-relay.mjs) and people who misbehave. In one process,
// scratch files, no server and no chats.   node test/people.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-people-test-'));
process.env.ORBIT_HOME = path.join(TMP, 'home');
const { startDevRelay } = await import('./dev-relay.mjs');
const { People, parseLink, cleanName } = await import('../lib/people.js');
const { RelayClient } = await import('../lib/relay-client.js');
const { noise } = await import('../lib/noise-node.js');

const results = [];
const check = (name, ok, evidence = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).slice(0, 200)}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await fn()) return true;
  return false;
}
const fails = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e.body?.error || e.message;
  }
};

const code2 = (fn) => fails(Promise.resolve().then(fn));

const relay = await startDevRelay();
const url = relay.url || `http://127.0.0.1:${relay.port}`;
let clock = 0;
const now = () => Date.now() + clock;
const make = (name) => {
  const p = new People({ file: path.join(TMP, `${name}.json`), name, now });
  p.got = [];
  p.handle('test', (id, m) => void p.got.push([id, m]));
  p.start();
  return p;
};
let maya = make('Maya');
let ben = make('Ben');
const chloe = make('Chloe');
// A client that says what it likes at a door: with a real token, as its owner's changed Real would.
async function rogue(rec, first, then = []) {
  const c = new RelayClient({ base: rec.relay, hostId: rec.door, key: rec.pub, auth: { token: rec.token }, noise, WebSocketImpl: WebSocket });
  const said = [];
  c.message = (m) => {
    said.push(m);
    if (m.t === 'auth-ok') then.forEach((x) => c.send(x));
  };
  const send = c.send.bind(c);
  c.send = (o) => send(o.t === 'auth' ? first || o : o);
  c.start();
  await sleep(400);
  const closed = c.ws?.readyState !== 1 || c.attempt > 0;
  c.stop();
  return { said, closed };
}

try {
  // ---- a name of one's own ----
  const nobody = new People({ file: path.join(TMP, 'nobody.json') });
  nobody.start();
  const { hostname } = os;
  const asked = await code2(() => nobody.invite(url));
  const spaces = await code2(() => nobody.invite(url, { name: ' \u200B ' }));
  check('an invitation without a name: asked for one, nothing is made; the computer’s name is not used', asked === 'name_needed' && spaces === 'name_needed' && !nobody.list.length && nobody.name === null);
  const first = nobody.invite(url, { name: 'Maya' });
  const shown = await ben.look(first.link);
  nobody.invite(url);
  check('said once: whoever looks sees it, the next time it is not asked, and it is kept', shown.name === 'Maya' && nobody.list.length === 2 && JSON.parse(fs.readFileSync(path.join(TMP, 'nobody.json'), 'utf8')).name === 'Maya' && !JSON.stringify([shown, nobody.info(), fs.readFileSync(path.join(TMP, 'nobody.json'), 'utf8')]).includes(hostname().replace(/\.local$/, '')));
  const quiet = new People({ file: path.join(TMP, 'quiet.json') });
  quiet.start();
  check('the same for the one who joins', (await fails(quiet.join(first.link))) === 'name_needed' && !quiet.list.length);
  nobody.stop();
  quiet.stop();

  // ---- the invitation ----
  const inv = maya.invite(url);
  check('a link: the part after # holds the door, its key and one secret, and no name', parseLink(inv.link)?.relay === url && !/Maya|chat/i.test(inv.link), inv.link.length);
  maya.about = () => ({ kind: 'chat', title: 'atlas' });
  check('looking at the link shows who and what, and uses nothing up', JSON.stringify(await ben.look(inv.link)) === JSON.stringify({ name: 'Maya', what: { kind: 'chat', title: 'atlas' } }) && maya.info()[0].invite && !ben.list.length);
  const cut = inv.link.slice(0, -1);
  const wrongKey = inv.link.replace(/(v1\.[\w-]{22}\.)(.)/, (_, a, b) => a + (b === 'A' ? 'B' : 'A'));
  const wrongSecret = inv.link.replace(/.$/, (c) => (c === 'A' ? 'Q' : 'A'));
  check('a cut link, one with another secret or another key: not taken', (await fails(ben.join(cut, 'Ben'))) === 'bad_link' && (await fails(ben.join(wrongSecret, 'Ben'))) === 'bad_secret'
    && (await fails(ben.ask(ben.open({ id: 'x', relay: url, door: parseLink(wrongKey).hostId, pub: parseLink(wrongKey).key, token: 'T'.repeat(43) }, 'S'.repeat(22)), () => false, 1200))) !== null && !!maya.info()[0].invite);
  ben.links.get('x')?.stop();
  ben.links.delete('x');
  const b = await ben.join(inv.link, 'Ben\u202E\u0007\n x');
  const m = maya.info()[0];
  check('Ben is in: both see the other’s name, cleaned, and that they are online', b.name === 'Maya' && b.online && m.name === 'Ben x' && m.online && !m.invite, `${m.name}`);
  check('the link again: refused to another, the same person for Ben', (await fails(chloe.join(inv.link, 'Chloe'))) === 'offer_expired' && (await ben.join(inv.link, 'Ben')).id === b.id && maya.list.length === 1);
  const own = maya.invite(url);
  check('one’s own link', (await fails(maya.join(own.link, 'Maya'))) === 'own_link');
  maya.disconnect(own.id);
  await sleep(50);
  check('a cancelled invitation: gone at once', maya.list.length === 1 && (await fails(ben.look(own.link))) !== null);
  const old = maya.invite(url);
  clock += 864e5 + 1000;
  check('after 24 hours: too old', (await fails(ben.join(old.link, 'Ben'))) === 'offer_expired');
  maya.tidy();
  check('and forgotten', maya.list.length === 1);

  // ---- both ways ----
  const [mid, bid] = [m.id, b.id];
  check('either one can speak', maya.send(mid, { k: 'test.a', x: 1 }) && ben.send(bid, { k: 'test.b', x: 2 }) && (await until(() => maya.got.length && ben.got.length)) && ben.got[0][1].x === 1 && maya.got[0][1].x === 2);
  const big = 'я'.repeat(200000);
  ben.send(bid, { k: 'test.big', big });
  check('a message of 400 KB arrives whole', (await until(() => maya.got.length === 2)) && maya.got[1][1].big === big);

  // ---- restarts ----
  maya.stop();
  check('Maya’s Real is off: Ben sees it is hers, not his own connection', await until(() => !ben.online(bid) && ben.links.get(bid).state === 'waiting') && ben.info()[0].here);
  maya = make('Maya');
  check('it comes back: they are connected again, nothing typed', await until(() => ben.online(bid) && maya.online(mid)));
  ben.stop();
  ben = make('Ben');
  check('the same with Ben’s', await until(() => ben.online(bid) && maya.online(mid)));

  // ---- a person who misbehaves ----
  const rec = { ...ben.get(bid) };
  ben.stop();
  let hits = 0;
  const trap = http.createServer((_q, r) => { hits += 1; r.end(); }).listen(0, '127.0.0.1');
  const before = maya.got.length;
  const kinds = [{ t: 'req', id: 1, m: 'GET', p: '/api/agents' }, { t: 'wso', id: 1, p: '/ws/term?id=x' }, { t: 'p', k: 'http.get', p: '/api/agents' }, { t: 'p', k: 'constructor' }, { t: 'p' }, { t: 'pair', secret: 'x' }];
  const answers = [];
  for (const k of kinds) answers.push(await rogue(rec, null, [k]));
  check('an HTTP request, a terminal, an unknown kind, a second pairing: the session ends, nothing is answered', answers.every((a) => a.closed && a.said.every((x) => x.t === 'auth-ok')) && maya.got.length === before && hits === 0, answers.map((a) => a.said.length).join());
  trap.close();
  const unAuth = await rogue(rec, { t: 'p', k: 'test.x' });
  const other = await rogue({ ...rec, token: 'Z'.repeat(43) });
  check('without a token, or with another: refused before anything', unAuth.said[0]?.error === 'auth_required' && other.said[0]?.error === 'unknown_device' && maya.got.length === before);
  const huge = await rogue(rec, null, [{ t: 'p', k: 'test.huge', big: 'x'.repeat(1100000) }]);
  check('a message over 1 MB: the session ends', huge.closed && maya.got.length === before);
  const flood = await rogue(rec, null, Array.from({ length: 700 }, (_, i) => ({ t: 'p', k: 'test.f', i })));
  check('more than 600 messages a minute: the session ends', flood.closed && maya.got.length - before <= 600, maya.got.length - before);
  maya.counts.clear();

  // Someone who fills their own door: another person is not touched.
  const inv2 = maya.invite(url);
  await chloe.join(inv2.link, 'Chloe');
  const cid = chloe.info()[0].id;
  const jam = Array.from({ length: 14 }, () => new WebSocket(`${url.replace('http', 'ws')}/relay/client?id=${rec.door}`));
  jam.forEach((w) => w.on('error', () => {}));
  await sleep(400);
  maya.got.length = 0;
  check('Ben fills his door with connections: Chloe goes on', chloe.online(cid) && chloe.send(cid, { k: 'test.c' }) && (await until(() => maya.got.length === 1)));
  jam.forEach((w) => w.terminate());

  // ---- the answer is lost ----
  const inv3 = maya.invite(url);
  const cutOnce = maya.links.get(inv3.id);
  const real = cutOnce.send;
  const visitProto = Object.getPrototypeOf(maya.links.get(maya.list.find((r) => r.name === 'Chloe').id).visit);
  const out = visitProto.send;
  let lost = 0;
  visitProto.send = function send(o) { if (o.t === 'auth-ok' && !lost++) { this.end(true); return false; } return out.call(this, o); };
  const dan = make('Dan');
  const d = await dan.join(inv3.link, 'Dan');
  visitProto.send = out;
  check('the connection breaks as Maya’s Real answers: Dan is in once', lost === 2 && d.online && maya.list.filter((r) => r.name === 'Dan').length === 1, `answers ${lost}`);
  void real;

  // ---- disconnecting ----
  ben = make('Ben');
  await until(() => ben.online(bid));
  const goneAt = [];
  ben.on('gone', (id) => goneAt.push(id));
  maya.disconnect(mid);
  check('Maya disconnects Ben: he hears it, both forget the keys, Chloe stays', (await until(() => !ben.list.length && !maya.list.some((r) => r.id === mid))) && goneAt[0] === bid && chloe.online(cid));
  check('his old token opens nothing', (await rogue(rec)).said.length === 0);
  const danAt = maya.list.find((r) => r.name === 'Dan').id;
  dan.stop();
  await until(() => !maya.online(danAt));
  maya.disconnect(danAt);
  check('disconnected while his computer was off: not shown any more', !maya.info().some((p) => p.id === danAt) && !maya.send(danAt, { k: 'test.x' }));
  const dan2 = make('Dan');
  check('when it is on again he hears it too', (await until(() => !dan2.list.length)) && (await until(() => !maya.list.some((r) => r.id === danAt))));
  chloe.disconnect(cid);
  check('Chloe leaves Maya: the same from the other side', await until(() => !maya.list.some((r) => r.name === 'Chloe') && !chloe.list.length));

  // ---- the files and the relay ----
  const eve = make('Eve');
  const inv4 = maya.invite(url);
  const secret = parseLink(inv4.link).secret;
  const waiting = fs.readFileSync(path.join(TMP, 'Maya.json'), 'utf8');
  await eve.join(inv4.link, 'SECRETNAME');
  const token = eve.list[0].token;
  const kept = fs.readFileSync(path.join(TMP, 'Maya.json'), 'utf8');
  check('Maya’s file: neither the link’s secret nor Eve’s token, and only she reads it', !waiting.includes(secret) && !kept.includes(token) && (process.platform === 'win32' || (fs.statSync(path.join(TMP, 'Maya.json')).mode & 0o777) === 0o600));
  maya.send(maya.list[0].id, { k: 'test.s', x: 'SECRETWORDS' });
  await sleep(100);
  // Long words only: three letters turn up in megabytes of sealed bytes by chance.
  const seen = JSON.stringify(relay.stats.seen.map((x) => Buffer.from(x.bytes || x).toString('latin1')));
  check('what the relay passed holds no names or words', relay.stats.seen.length > 0 && !/SECRETNAME|SECRETWORDS|auth-ok/.test(seen), `${relay.stats.seen.length} frames`);
  fs.writeFileSync(path.join(TMP, 'broken.json'), '{"people": [');
  const broken = new People({ file: path.join(TMP, 'broken.json'), name: 'X' });
  let threw = false;
  try { broken.start(); } catch { threw = true; }
  check('a people.json that does not parse is not written over', threw && fs.readFileSync(path.join(TMP, 'broken.json'), 'utf8') === '{"people": [');
  check('names: no control, invisible or direction characters', cleanName('a\u200Bb\u001b[31m\u2066c\n d') === 'a b [31m c d', cleanName('a\u200Bb\u001b[31m\u2066c\n d'));
  for (const p of [maya, ben, chloe, dan2, eve]) p.stop();
} catch (e) {
  check('the test ran to its end', false, e.stack);
} finally {
  await relay.close?.();
  fs.rmSync(TMP, { recursive: true, force: true });
}
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
