#!/usr/bin/env node
// One Real with another machine in it (lib/machines.js), end to end and offline: a local stand-in relay
// (test/dev-relay.mjs), a headless Real "B" with a stand-in Codex (test/fake-codex.mjs) and a Real "A" as on a Mac,
// both with scratch homes. A pairs with B from B's link, lists B's Spaces and chats under `<id>~<m>`, starts and drives
// a chat there, streams its terminal, reads a file; B goes offline and comes back without pairing again; A removes B.
// New Space on B from A (Where). Then Add Computer…: A reads its ~/.ssh/config and pairs with B over a stand-in ssh, no link pasted.
// No model calls; nothing touches the user's own Real or sessions.
//
//   node test/machines.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startDevRelay } from './dev-relay.mjs';
import { startServer } from './start-server.mjs';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ports = {}; // of the servers a and b, set when they start
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-machines-test-'));
const FAKE_CODEX = path.join(SERVER_DIR, 'test', 'fake-codex.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
}

async function waitFor(fn, ms, step = 200) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    let v = null;
    try { v = await fn(); } catch {}
    if (v) return v;
    await sleep(step);
  }
  return null;
}

let tokenB = null;
async function call(port, method, p, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(port === ports.b && tokenB ? { 'x-orbit-token': tokenB } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
const A = (...a) => call(ports.a, ...a);
const B = (...a) => call(ports.b, ...a);

const { ORBIT_PARENT_PID: _p, CLAUDE_CONFIG_DIR: _c, ...baseEnv } = process.env;
let relay;
const servers = {};
const exits = []; // the exit code of each server stopped

function home(name) {
  const dir = path.join(TMP, name);
  const work = path.join(dir, 'work');
  fs.mkdirSync(path.join(work, 'alpha'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'orbit'), { recursive: true });
  return { dir, work, orbit: path.join(dir, 'orbit'), ctx: path.join(dir, 'orbit', 'contexts.json') };
}
const HA = home('a');
const HB = home('b');
const FAKE_SSH = path.join(TMP, 'ssh');
const BIN = path.join(TMP, 'bin');
fs.mkdirSync(BIN);
fs.writeFileSync(FAKE_SSH, `#!/bin/sh
# stand-in ssh: skip the options, then run the remote command here as the host
while [ $# -gt 0 ]; do case "$1" in -T) shift;; -o) shift 2;; *) break;; esac; done
host=$1; shift
case "$host" in
  nokey) echo "dev@nokey: Permission denied (publickey)." >&2; exit 255;;
  bare) exec env -i HOME='${TMP}/nobody' PATH=/usr/bin:/bin sh -c "$1";;
  lab-box) exec env -i HOME='${TMP}/nobody' PATH='${BIN}':/usr/bin:/bin sh -c "$1";;
  *) echo "ssh: Could not resolve hostname $host" >&2; exit 255;;
esac
`, { mode: 0o755 });

async function start(name) {
  const isB = name === 'b';
  const h = isB ? HB : HA;
  if (!fs.existsSync(h.ctx)) {
    fs.writeFileSync(h.ctx, JSON.stringify({ contexts: { [isB ? 'lab' : 'desk']: { title: isB ? 'Lab' : 'Desk', folders: [h.work] } } }, null, 2));
    fs.writeFileSync(path.join(h.orbit, 'config.json'), JSON.stringify({ activeDays: 1 }));
  }
  const env = {
    ...baseEnv, HOME: h.dir, ORBIT_HOME: h.orbit, ORBIT_CONTEXTS_FILE: h.ctx, ORBIT_FEEDBACK_URL: 'off', ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1',
    ORBIT_RELAY_URL: relay.url, ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CTX_BIN: '/usr/bin/true', ORBIT_SSH_BIN: FAKE_SSH,
    ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(h.dir, 'claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(h.dir, 'codex-accounts'),
    ...(isB ? { ORBIT_HEADLESS: '1', ORBIT_HOST: '127.0.0.1', ORBIT_CODEX_BIN: FAKE_CODEX, FAKE_CODEX_TURN_MS: '600', FAKE_CODEX_VERSION_FILE: path.join(h.dir, 'version') } : { ORBIT_CODEX_BIN: path.join(TMP, 'no-codex') }),
  };
  const { child, port } = await startServer({ env, log: path.join(TMP, `${name}.log`), port: ports[name] });
  servers[name] = child;
  ports[name] = port;
  if (isB) fs.writeFileSync(path.join(BIN, 'orbit'), `#!/bin/sh\nORBIT_HOME='${HB.orbit}' ORBIT_PORT=${port} exec '${process.execPath}' '${path.join(SERVER_DIR, 'bin', 'orbit.js')}' "$@"\n`, { mode: 0o755 });
  if (isB) tokenB = JSON.parse(fs.readFileSync(path.join(h.orbit, 'config.json'), 'utf8')).remote.token;
}

async function stop(name) {
  const s = servers[name];
  if (!s || s.exitCode !== null) return;
  s.kill('SIGTERM');
  exits.push(await new Promise((r) => s.once('exit', r)));
}

const machine = async () => (await A('GET', '/api/machines')).data[0];

async function main() {
  fs.chmodSync(FAKE_CODEX, 0o755);
  relay = await startDevRelay();
  await start('b');
  await start('a');

  // B: relay on, a pairing link (what `orbit pair` prints)
  await B('POST', '/api/relay', { enabled: true });
  const linkB = (await B('POST', '/api/relay/pair')).data.pair?.link;
  check('B gives a pairing link', /#pair=v1\./.test(linkB || ''));

  check('a link that is not one → 400 bad_link', (await A('POST', '/api/machines', { link: 'https://relay.example/#nothing' })).data.error === 'bad_link');
  await A('POST', '/api/relay', { enabled: true });
  const linkA = (await A('POST', '/api/relay/pair')).data.pair?.link;
  check('A\'s own link → 400 own_machine', (await A('POST', '/api/machines', { link: linkA })).data.error === 'own_machine');

  const events = [];
  const ev = new WebSocket(`ws://127.0.0.1:${ports.a}/ws/events`);
  ev.on('message', (d) => events.push(JSON.parse(d.toString())));
  await new Promise((r) => ev.once('open', r));

  const added = await A('POST', '/api/machines', { link: linkB });
  const m = added.data.short;
  check('A pairs with B from the link: online, an 8-character short id', added.status === 200 && added.data.status === 'online' && /^[A-Za-z0-9_-]{8}$/.test(m || ''),
    `${added.status} ${JSON.stringify(added.data)}`);
  check('it says what B runs on (the page shows that computer\'s install command)', await waitFor(async () => (await machine()).host === 'server', 5000, 100), JSON.stringify(await machine()));
  check('the same link again → refused (one use)', (await A('POST', '/api/machines', { link: linkB })).status === 400);
  const file = path.join(HA.orbit, 'machines.json');
  const listed = (await A('GET', '/api/machines')).data;
  check('machines.json is 0600; GET /api/machines shows no token', (fs.statSync(file).mode & 0o777) === 0o600 && !JSON.stringify(listed).includes(JSON.parse(fs.readFileSync(file, 'utf8')).machines[0].token));
  const devicesB = (await B('GET', '/api/relay')).data.devices || [];
  check('on B, A is a device named "Real on …"', devicesB.some((d) => /^Real on /.test(d.label)), devicesB.map((d) => d.label).join(', '));

  const spaces = (await waitFor(async () => {
    const s = (await A('GET', '/api/spaces')).data;
    return s.some((x) => x.id === `lab~${m}`) ? s : null;
  }, 8000)) || [];
  const lab = spaces.find((x) => x.id === `lab~${m}`);
  check('A lists B\'s Space as lab~m with machine m; its own Space unchanged; one Other', lab?.machine === m && lab.title === 'Lab' && spaces.some((x) => x.id === 'desk' && !x.machine)
    && spaces.filter((x) => x.id.startsWith('other')).length === 1,
    spaces.map((x) => x.id).join(', '));
  check('… its projects keep their own ids', lab?.projects?.some((p) => p.id === 'alpha'));

  // New Space's Where: the folder picker, the folder check and New Space itself run on B, asked through A
  const dirsB = await A('GET', `/api/dirs?path=${encodeURIComponent('~/work')}&machine=${m}`);
  check('Where: Choose… lists B\'s folders (B\'s home), through A', dirsB.status === 200 && dirsB.data.path === fs.realpathSync(HB.work) && dirsB.data.dirs.includes('alpha'),
    `${dirsB.status} ${JSON.stringify(dirsB.data).slice(0, 160)}`);
  fs.mkdirSync(path.join(HB.dir, 'new-space', 'web'), { recursive: true });
  const folderB = await A('GET', `/api/folder?path=${encodeURIComponent(path.join(HB.dir, 'new-space'))}&machine=${m}`);
  check('… the folder check runs on B', folderB.status === 200 && folderB.data.exists === true, JSON.stringify(folderB.data));
  check('… an unknown computer → 404 unknown_machine', (await A('GET', `/api/dirs?path=~&machine=nosuch12`)).data.error === 'unknown_machine');
  const made = await A('POST', '/api/spaces', { title: 'Remote new', root: path.join(HB.dir, 'new-space'), machine: m });
  const madeId = made.data.space?.id || '';
  check('… New Space on B: made there, its id ends with ~m, its project is the folder on B', made.status === 200 && madeId.endsWith(`~${m}`) && made.data.space.machine === m
    && made.data.space.projects.some((p) => p.id === 'web') && JSON.parse(fs.readFileSync(HB.ctx, 'utf8')).contexts[madeId.split('~')[0]]?.title === 'Remote new',
    `${made.status} ${JSON.stringify(made.data).slice(0, 200)}`);
  check('… A lists it as soon as the answer comes; A\'s own contexts.json is untouched', (await A('GET', '/api/spaces')).data.some((x) => x.id === madeId)
    && !Object.values(JSON.parse(fs.readFileSync(HA.ctx, 'utf8')).contexts).some((c) => c.title === 'Remote new'));
  await A('DELETE', `/api/spaces/${encodeURIComponent(madeId)}`);
  check('… and Remove Space removes it on B', !!(await waitFor(async () => !(await A('GET', '/api/spaces')).data.some((x) => x.id === madeId), 5000))
    && !JSON.parse(fs.readFileSync(HB.ctx, 'utf8')).contexts[madeId.split('~')[0]]);

  // A chat on B, started from A
  const cr = await A('POST', '/api/agents', { spaceId: `lab~${m}`, projectId: 'alpha', runIn: 'root', name: 'remote-cx', prompt: 'hello', agentKind: 'codex' });
  const chatId = () => cr.data.id;
  check('a Codex chat on B starts from A, its id ends with ~m', cr.status === 200 && cr.data.id?.endsWith(`~${m}`) && cr.data.spaceId === `lab~${m}` && cr.data.machine === m,
    `${cr.status} ${JSON.stringify(cr.data).slice(0, 200)}`);
  check('… a chat of B cannot move into a Space of A → 400 other_machine', (await A('PATCH', `/api/agents/${encodeURIComponent(chatId())}`, { spaceId: 'desk' })).data.error === 'other_machine');

  const term = new WebSocket(`ws://127.0.0.1:${ports.a}/ws/term?agent=${encodeURIComponent(chatId())}&cols=100&rows=30`);
  let screen = '';
  term.on('message', (d) => { screen += d.toString(); });
  await new Promise((r, j) => { term.once('open', r); term.once('error', j); });
  check('its terminal streams through A (first reply)', !!(await waitFor(async () => /PONG: hello/.test(screen), 12000)), screen.slice(-120));
  term.send('again\r');
  check('… and takes input typed on A', !!(await waitFor(async () => /PONG: again/.test(screen), 12000)), screen.slice(-120));
  term.close();

  // The Codex chat got its real id on B: A follows it (agent_renamed, then the list).
  const inList = await waitFor(async () => {
    const list = (await A('GET', '/api/agents')).data;
    return list.find((a) => a.machine === m && a.name === 'remote-cx');
  }, 10000);
  check('A\'s chat list has it, with machine m', !!inList && inList.id.endsWith(`~${m}`), inList?.id);
  const id = inList?.id || chatId();
  // Tidy Up: each computer tidies its own chats, and learns what a window elsewhere holds of them
  const ownId = id.slice(0, -(m.length + 1));
  const heldPut = await A('PUT', '/api/tidy/held', { client: 'test-client', window: 'w1', ids: [id], viewing: [] });
  const bTidy = () => JSON.parse(fs.readFileSync(path.join(HB.orbit, 'state.json'), 'utf8')).tidy;
  check('Tidy Up: a tab on A with a chat of B is reported to B, by B\'s own id', heldPut.status === 200
    && !!(await waitFor(async () => Object.values(bTidy()?.windows || {}).some((w) => w.ids.includes(ownId)), 5000)), `${heldPut.status} ${JSON.stringify(bTidy())}`);
  const tidyA = await A('POST', '/api/tidy/archive', { ids: [id] });
  check('… and A never archives a chat of B', !tidyA.data.archived?.length && !(await A('GET', '/api/tidy?look=1')).data.items.some((x) => x.id === id)
    && !(await A('GET', '/api/agents')).data.find((x) => x.id === id)?.archived, JSON.stringify(tidyA.data).slice(0, 200));
  check('/ws/events on A carried B\'s chats', events.some((e) => e.type === 'agents' && e.agents.some((a) => a.machine === m)));
  // B finds the chat's file at its next look at the disk, a moment after the reply is on the screen.
  let msgs;
  await waitFor(async () => {
    msgs = await A('GET', `/api/agents/${encodeURIComponent(id)}/messages`);
    return JSON.stringify(msgs.data).includes('PONG: hello');
  }, 5000);
  const texts = JSON.stringify(msgs.data);
  check('its messages come through A, the page names the ~m id', msgs.status === 200 && texts.includes('PONG: hello') && msgs.data.agentId === id, `${msgs.status} ${texts.slice(0, 120)}`);
  check('… a turn\'s end reached A as notify with the ~m id', !!(await waitFor(async () => events.find((e) => e.type === 'notify' && e.agentId?.endsWith(`~${m}`)), 8000)),
    events.filter((e) => e.type !== 'agents').map((e) => e.type).join(','));
  const st = await A('POST', `/api/agents/${encodeURIComponent(id)}/stop`);
  const re = await A('POST', `/api/agents/${encodeURIComponent(id)}/resume`, {});
  check('stop and resume through A', st.status === 200 && re.status === 200 && re.data.id?.endsWith(`~${m}`), `${st.status} ${re.status}`);
  await A('POST', `/api/agents/${encodeURIComponent(id)}/stop`);

  // Files: inside B's Spaces only, with the safe headers
  fs.writeFileSync(path.join(HB.work, 'alpha', 'notes.md'), '# From B\n');
  const f = await A('GET', `/api/m/${m}/files?path=${encodeURIComponent(path.join(HB.work, 'alpha', 'notes.md'))}`);
  check('a file in B\'s Space through A, sandboxed', f.status === 200 && String(f.data).includes('# From B') && /sandbox/.test(f.headers.get('content-security-policy') || '') && f.headers.get('x-content-type-options') === 'nosniff',
    `${f.status} ${f.headers.get('content-security-policy')}`);
  const outside = await A('GET', `/api/m/${m}/files?path=${encodeURIComponent(path.join(HB.orbit, 'config.json'))}`);
  check('… a file outside B\'s Spaces → refused by B', outside.status === 403 && !String(JSON.stringify(outside.data)).includes(tokenB), `${outside.status}`);

  // Offline and back
  await stop('b');
  const off = await waitFor(async () => (await machine()).status === 'offline', 20000);
  check('B stops → A shows it offline', !!off, (await machine()).status);
  const cached = (await A('GET', '/api/agents')).data.some((a) => a.machine === m);
  const offCall = await A('GET', `/api/agents/${encodeURIComponent(id)}`);
  check('… its chats stay listed; a request for one → 503 machine_offline', cached && offCall.status === 503 && offCall.data.error === 'machine_offline', `${cached} ${offCall.status}`);
  const offTerm = await new Promise((r) => {
    const w = new WebSocket(`ws://127.0.0.1:${ports.a}/ws/term?agent=${encodeURIComponent(id)}`);
    w.on('close', (code) => r(code));
    w.on('error', () => {});
  });
  check('… its terminal closes at once (4503)', offTerm === 4503, offTerm);
  fs.writeFileSync(path.join(HB.dir, 'version'), '0.134.0');
  await start('b');
  const back = await waitFor(async () => (await machine()).status === 'online', 30000, 300);
  check('B back → online again, no pairing', !!back, (await machine()).status);
  check('… and its chat answers again', (await A('GET', `/api/agents/${encodeURIComponent(id)}`)).status === 200);
  const resume = () => A('POST', `/api/agents/${encodeURIComponent(id)}/resume`, {});
  const old = await resume();
  check('B needs a Codex update before resume', old.data.error === 'codex_update_required' && old.data.updateId?.endsWith(`~${m}`), JSON.stringify(old.data));
  const update = await A('POST', '/api/codex/update', { updateId: old.data.updateId });
  const retried = await resume();
  check('A updates Codex on B and resumes the same chat', update.data.ok && retried.data.id === id && retried.data.attachable, JSON.stringify(update.data));
  await A('POST', `/api/agents/${encodeURIComponent(id)}/stop`);

  check('rename', (await A('PATCH', `/api/machines/${encodeURIComponent((await machine()).id)}`, { name: 'Lab box' })).data.name === 'Lab box');
  await stop('a');
  await start('a');
  const restarted = await waitFor(async () => (await machine())?.status === 'online' && (await machine()), 20000, 300);
  check('a server that is stopped ends by itself, with no error', exits.length === 2 && exits.every((c) => c === 0), exits.join());
  check('A restarts → B is back from machines.json, with its name', restarted?.name === 'Lab box', JSON.stringify(restarted));

  const rm = await A('DELETE', `/api/machines/${encodeURIComponent(restarted?.id || '')}`);
  const after = (await A('GET', '/api/agents')).data.some((a) => a.machine === m) || (await A('GET', '/api/spaces')).data.some((s) => s.machine === m);
  const devicesAfter = (await B('GET', '/api/relay')).data.devices || [];
  check('Remove: B\'s Spaces and chats are gone from A, and A is off B\'s devices', rm.status === 200 && !after && !devicesAfter.some((d) => /^Real on /.test(d.label)),
    devicesAfter.map((d) => d.label).join(', '));

  // Connect a Server… (lib/ssh.js): A's ~/.ssh/config, and a stand-in ssh that runs the remote command here, as the
  // host: "lab-box" is B (its orbit on PATH), "bare" has no Real, "nokey" refuses the key.
  const sshDir = path.join(HA.dir, '.ssh');
  fs.mkdirSync(path.join(sshDir, 'config.d'), { recursive: true });
  fs.writeFileSync(path.join(sshDir, 'config'), [
    'Include config.d/*', 'Host *', '  ServerAliveInterval 30', 'Host lab-box', '  HostName 10.0.0.7', '  User dev',
    'Host bare nokey', '  HostName bare.example', 'Host *.internal !skip', '  User nobody', 'Host gh-work', '  HostName github.com', '  User git', ''].join('\n'));
  fs.writeFileSync(path.join(sshDir, 'config.d', 'work'), 'Host=build\n  HostName build.example\nHost build2\n');
  check('the hosts of ~/.ssh/config (Include too), no patterns, no GitHub', (await A('GET', '/api/machines/hosts')).data.map((h) => `${h.host}:${h.hostName || ''}:${h.user || ''}`).join(' ')
    === 'build:build.example: build2:: lab-box:10.0.0.7:dev bare:bare.example: nokey:bare.example:', JSON.stringify((await A('GET', '/api/machines/hosts')).data));
  const connect = (host) => A('POST', '/api/machines/connect', { host });
  check('a host that looks like an option → 400 bad_host, no ssh run', (await connect('-oProxyCommand=touch')).data.error === 'bad_host');
  const nokey = await connect('nokey');
  check('the key refused → 401 ssh_auth, keys only, never a password', nokey.status === 401 && nokey.data.error === 'ssh_auth' && /never a password/.test(nokey.data.message), JSON.stringify(nokey.data));
  const bare = await connect('bare');
  check('no Real there → 404 no_real with the self-hosting docs', bare.status === 404 && bare.data.error === 'no_real' && /self-hosting\.md$/.test(bare.data.docs || ''), JSON.stringify(bare.data));
  const viaSsh = await connect('lab-box');
  check('lab-box: Real fetches the link over SSH (orbit pair --json) and pairs: online, named after the host', viaSsh.status === 200 && viaSsh.data.status === 'online'
    && viaSsh.data.name === 'lab-box' && viaSsh.data.ssh === 'lab-box', `${viaSsh.status} ${JSON.stringify(viaSsh.data)}`);
  check('… the host list marks it connected; its Space is in A as the answer comes (the page opens it at once)', (await A('GET', '/api/machines/hosts')).data.find((h) => h.host === 'lab-box')?.machine === viaSsh.data.id
    && (await A('GET', '/api/spaces')).data.some((x) => x.id === `lab~${m}`));
  await A('DELETE', `/api/machines/${encodeURIComponent(viaSsh.data.id || '')}`);
  ev.close();
}

main()
  .catch((e) => check('test ran to the end', false, e.stack || e.message))
  .finally(async () => {
    await stop('a').catch(() => {});
    await stop('b').catch(() => {});
    await relay?.close();
    if (results.some((ok) => !ok)) for (const n of ['a', 'b']) console.log(`--- ${n}.log\n${fs.readFileSync(path.join(TMP, `${n}.log`), 'utf8').slice(-1500)}`);
    fs.rmSync(TMP, { recursive: true, force: true });
    const failed = results.filter((ok) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  });
