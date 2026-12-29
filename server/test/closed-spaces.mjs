// Closed Spaces (lib/closed-spaces.js, caller.js, routes.js) against the real server with a stand-in `claude`:
// node test/closed-spaces.mjs. Each chat is a real process, and what it asks runs under it, so the server has to find
// out who asks by itself. No account, no model call.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { ROUTES, routeOf } from '../lib/routes.js';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(SERVER_DIR, 'bin', 'orbit.js');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-closed-')));
const home = path.join(tmp, 'user');
const orbitHome = path.join(tmp, 'orbit');
const contexts = path.join(tmp, 'contexts.json');
const STATE = path.join(tmp, 'jobs.json');
const TYPED = path.join(tmp, 'typed');
const acme = path.join(tmp, 'acme');
const side = path.join(tmp, 'side');
for (const d of [path.join(home, '.claude'), path.join(acme, 'api'), path.join(side, 'site'), TYPED]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(contexts, JSON.stringify({ contexts: { acme: { title: 'Acme', folders: [acme] }, side: { title: 'Side project', folders: [side] } } }));

const byName = process.platform === 'win32'; // no processes there: only the name counts
let failed = 0;
let total = 0;
const test = async (name, fn) => {
  total++;
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} (${e.message.split('\n').slice(0, 8).join(' | ')})`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sid = (id8) => `${id8}-0000-4000-8000-000000000001`;

// ---- every route has a decision ------------------------------------------------------------------------------------

// The paths index.js answers, from its source: `p === '/api/x'` and the regular expressions, each alternative.
function pathsInSource() {
  const src = fs.readFileSync(path.join(SERVER_DIR, 'index.js'), 'utf8');
  const out = new Set();
  for (const m of src.matchAll(/(?:\bp|url\.pathname) (?:===|!==) '(\/(?:api|ws)\/[^']*)'/g)) out.add(m[1]);
  for (const m of src.matchAll(/match\(\/\^((?:\\.|[^/\\]|\[[^\]]*\])+)\$\//g)) {
    let list = [m[1].replace(/\\\//g, '/').replace(/\(\[\^\/\]\+\)/g, 'x')];
    for (let again = true; again;) {
      again = false;
      list = list.flatMap((s) => {
        const g = /\((\?:)?([^()]*)\)(\?)?/.exec(s);
        if (!g) return [s];
        again = true;
        const parts = g[2] === '/.*' ? [''] : [...g[2].split('|'), ...(g[3] ? [''] : [])];
        return parts.map((x) => s.replace(g[0], x));
      });
    }
    for (const s of list) out.add(s);
  }
  return [...out].filter((p) => /^\/(api|ws)\//.test(p));
}

await test('every route of index.js has its line in lib/routes.js', () => {
  const paths = pathsInSource();
  assert.ok(paths.length > 60, `only ${paths.length} routes read from the source`);
  assert.ok(paths.includes('/api/agents/x/send') && paths.includes('/api/notes/x/files/x') && paths.includes('/ws/term'), 'the source is read wrong');
  const missing = paths.filter((p) => !ROUTES.some(([, re]) => re.test(p)) && !['/api/agents/x', '/api/spaces/x'].includes(p));
  assert.deepEqual(missing, [], 'decide in lib/routes.js what these touch');
  assert.equal(routeOf('POST', '/api/something/new'), null);
});

// ---- the server ----------------------------------------------------------------------------------------------------

// A chat: a process that runs what it is told (a line of JSON) and gives back what came out.
const RUNNER = `
const { spawn } = require('child_process');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const { n, args, env, ask } = JSON.parse(l);
  if (ask) return void fetch(...ask).then(async (r) => console.log(JSON.stringify({ n, out: JSON.stringify({ status: r.status, data: await r.json() }) })), (e) => console.log(JSON.stringify({ n, err: String(e.cause || e) })));
  const c = spawn(process.execPath, args, { env: { ...process.env, ...env } });
  let out = '', err = '';
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
  c.on('close', (code) => console.log(JSON.stringify({ n, code, out: out.trim(), err: err.trim() })));
}).on('close', () => process.exit());`;
// The person's program: left by the process that started it, since this test may itself run in an agent's chat.
const ORPHAN = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(RUNNER)}], { stdio: [3, 'inherit', 'inherit'], detached: true }).unref();`;
const { ORBIT_PARENT_PID: _p, ORBIT_URL: _u, ORBIT_AGENT_ID: _a, CLAUDE_CODE_SESSION_ID: _s, CODEX_THREAD_ID: _t, CLAUDE_CONFIG_DIR: _c, ...base } = process.env;
function shell(id = null, argv0, code = RUNNER) {
  const c = spawn(argv0 || process.execPath, ['-e', code], { env: { ...base, ...(id && { CLAUDE_CODE_SESSION_ID: id }) }, stdio: ['pipe', 'pipe', 'inherit', 'pipe'] });
  const input = code === ORPHAN ? c.stdio[3] : c.stdin; // Node closes stdin of a process that has ended
  const waiting = new Map();
  let buf = '';
  let n = 0;
  c.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { const r = JSON.parse(buf.slice(0, i)); waiting.get(r.n)(r); }
  });
  const tell = (what) => new Promise((resolve, reject) => { waiting.set(++n, resolve); setTimeout(() => reject(new Error('no answer in 20 s')), 20000).unref(); input.write(`${JSON.stringify({ n, ...what })}\n`); });
  const exec = (args, env = {}) => tell({ args, env });
  return {
    pid: c.pid, kill: () => input.end(),
    orbit: (...args) => exec([CLI, ...args], { ORBIT_URL: url }),
    // plain HTTP with no name at all, as curl
    http: async (method, p, body) => {
      const headers = { 'content-type': 'application/json', ...(byName && id && { 'x-real-chat': id }) };
      const r = await tell({ ask: [url + p, { method, headers, body: body && JSON.stringify(body) }] });
      if (!r.out) throw new Error(r.err);
      return JSON.parse(r.out);
    },
    script: async (code) => JSON.parse((await exec(['-e', code])).out),
  };
}
const portServer = net.createServer().listen(0, '127.0.0.1');
await once(portServer, 'listening');
const { port } = portServer.address();
await new Promise((r) => portServer.close(r));
const url = `http://127.0.0.1:${port}`;

const A1 = sid('aaaa1111'); // Acme, the lead
const A2 = sid('aaaa2222'); // Acme, its helper
const S1 = sid('bbbb1111'); // Side project
const inA1 = shell(A1);
const inA2 = shell(A2);
const inS1 = shell(S1);
const person = shell(null, null, ORPHAN);
fs.writeFileSync(STATE, JSON.stringify({
  aaaa1111: { name: 'acme-lead', cwd: acme, pid: inA1.pid },
  aaaa2222: { name: 'acme-api', cwd: path.join(acme, 'api'), pid: inA2.pid },
  bbbb1111: { name: 'side-lead', cwd: path.join(side, 'site'), pid: inS1.pid },
}));
// The list changes with a job's file, as Claude Code's do: Real asks for it again only then.
const save = (jobs) => {
  fs.writeFileSync(STATE, JSON.stringify(jobs));
  const dir = path.join(home, '.claude', 'jobs', 'aaaa2222');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ detail: String(Date.now()) }));
};
const fake = path.join(tmp, 'claude');
fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs');
const argv = process.argv.slice(2);
const jobs = JSON.parse(fs.readFileSync(${JSON.stringify(STATE)}, 'utf8'));
if (argv[0] === 'auth') console.log(JSON.stringify({ loggedIn: true, email: 'dev@personal.example', authMethod: 'claude.ai' }));
else if (argv[0] === 'agents') console.log(JSON.stringify(Object.entries(jobs).map(([id, j]) => ({ id, kind: 'background', sessionId: id + '-0000-4000-8000-000000000001', cwd: j.cwd, name: j.name, startedAt: Date.now() - 60000, pid: j.state ? undefined : j.pid, status: j.state ? undefined : 'idle', state: j.state || 'done' }))));
else if (argv[0] === 'attach') {
  setTimeout(() => process.stdout.write('\\u276f '), 300);
  process.stdin.setRawMode?.(true);
  process.stdin.on('data', (d) => fs.appendFileSync(require('path').join(${JSON.stringify(TYPED)}, argv[1]), d));
  setInterval(() => {}, 1000);
}
`, { mode: 0o755 });

let log = '';
let server;
async function startServer() {
  log = '';
  server = spawn(process.execPath, ['index.js'], {
    cwd: SERVER_DIR, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...base, HOME: home, USERPROFILE: home, ORBIT_HOME: orbitHome, ORBIT_CONTEXTS_FILE: contexts, ORBIT_FEEDBACK_URL: 'off',
      ORBIT_PORT: String(port), ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_REPORT_MS: '1500,1500', ORBIT_RELAY_URL: 'http://127.0.0.1:9',
      ORBIT_CLAUDE_BIN: fake, ORBIT_CODEX_BIN: path.join(tmp, 'none'), ORBIT_CTX_BIN: path.join(tmp, 'none'),
      ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(home, '.claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(home, '.codex-accounts'),
    },
  });
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  await until(() => log.includes('listening on'), 'the server did not start');
  await until(async () => (await api('GET', '/api/agents?all=1').catch(() => null))?.data.length === 3, 'the three chats listed');
}
async function until(fn, what, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}\n${log.slice(-1500)}`);
    await sleep(100);
  }
}
const api = person.http;
const typed = (id8) => { try { return fs.readFileSync(path.join(TYPED, id8), 'utf8'); } catch { return ''; } };
const close = (closed) => api('PATCH', '/api/spaces/acme', { closed });
const refused = (r, error = 'space_closed') => { assert.equal(r.status, 403, JSON.stringify(r)); assert.equal(r.data.error, error); };

try {
  await startServer();
  const note = (await api('POST', '/api/notes', { text: 'the acme secret', spaceId: 'acme' })).data;
  const board = (await api('POST', '/api/boards', { title: 'Acme plan', spaceId: 'acme' })).data;

  await test('open, as every Space is at first: other Spaces\' chats see it and write there', async () => {
    assert.equal((await api('GET', '/api/spaces')).data.find((s) => s.id === 'acme').closed, false);
    assert.match((await inS1.orbit('agents', '--all')).out, /acme-lead/);
    const r = await inS1.orbit('send', 'acme-api', 'hello from side');
    assert.equal(r.code, 0, r.err);
    await until(() => typed('aaaa2222').includes('hello from side'), 'typed into the open Space\'s chat');
  });

  // what the person's map and Proactive are made of; only `closed` may change
  const personSees = async () => JSON.stringify(await Promise.all(['/api/graph', '/api/proactive', '/api/spaces', '/api/agents?all=1'].map(async (p) => (await api('GET', p)).data)),
    (k, v) => (['closed', 'savedAt', 'scanMs', 'lastActive', 'at', 'today'].includes(k) ? undefined : v));
  const before = await personSees();

  await test('an agent cannot close or open a Space; the person can', async () => {
    refused(await inS1.http('PATCH', '/api/spaces/acme', { closed: true }), 'person_only');
    const r = await close(true);
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.data.space.closed, true);
    assert.equal(r.data.space.title, 'Acme');
    assert.equal(await personSees(), before, 'the person\'s map, Proactive and lists changed');
    refused(await inA1.http('PATCH', '/api/spaces/acme', { closed: false }), 'person_only');
    refused(await inS1.http('PATCH', '/api/spaces/side', { closed: true }), 'person_only');
  });

  await test('closed: the lists of another Space\'s chat leave it out', async () => {
    for (const p of ['/api/spaces', '/api/agents?all=1', '/api/graph', '/api/notes', '/api/boards']) {
      const { status, data } = await inS1.http('GET', p);
      assert.equal(status, 200, p);
      assert.doesNotMatch(JSON.stringify(data), /acme/i, p);
      assert.match(JSON.stringify((await api('GET', p)).data), /acme/i, `${p}: the person sees it`);
    }
    assert.doesNotMatch((await inS1.orbit('agents', '--all')).out, /acme/);
    const found = await inS1.http('POST', '/api/agents/search', { q: 'acme-lead' });
    assert.deepEqual(found.data.results, []);
  });

  await test('closed: no way in by id, by name or by path, whatever the route', async () => {
    refused(await inS1.http('GET', `/api/agents/${A2}`));
    refused(await inS1.http('GET', `/api/agents/${A2}/messages`));
    refused(await inS1.http('POST', `/api/agents/${A2}/send`, { text: 'psst', submit: true }));
    refused(await inS1.http('POST', '/api/agents', { spaceId: 'acme', name: 'x' }));
    refused(await inS1.http('POST', '/api/agents', { spaceId: 'Acme', name: 'x' }));
    refused(await inS1.http('PATCH', `/api/agents/${S1}`, { spaceId: 'acme' }));
    refused(await inS1.http('GET', `/api/notes/${note.id}`));
    refused(await inS1.http('PATCH', `/api/notes/${note.id}`, { text: 'x' }));
    refused(await inS1.http('POST', '/api/notes', { text: 'x', spaceId: 'acme' }));
    refused(await inS1.http('POST', '/api/notes', { text: 'x', agentId: A1 }));
    refused(await inS1.http('GET', `/api/notes?cwd=${encodeURIComponent(path.join(acme, 'api'))}`));
    refused(await inS1.http('GET', '/api/agents?space=acme'));
    refused(await inS1.http('GET', `/api/boards/${board.id}`));
    assert.equal((await inS1.http('GET', '/api/boards/Acme%20plan')).status, 404);
    refused(await inS1.http('POST', '/api/spaces', { title: 'Inside', root: path.join(acme, 'api') }));
    refused(await inS1.http('GET', `/api/files?path=${encodeURIComponent(path.join(acme, 'api', 'x'))}`));
    refused(await inS1.http('DELETE', '/api/spaces/acme'));
    for (const p of ['/api/usage', '/api/remote', '/api/relay', '/api/accounts']) refused(await inS1.http('GET', p), 'person_only');
    refused(await inS1.http('POST', '/api/codex/update', { updateId: 'offer' }), 'person_only');
    refused(await inS1.http('GET', '/api/not/decided'));
    assert.equal((await inS1.http('POST', '/api/agents', { spaceId: 'side', name: 'x', parent: 'acme-lead' })).data.error, 'bad_parent');
    assert.doesNotMatch(typed('aaaa2222'), /psst/);
  });

  await test('closed: the orbit command says so when the Space is named, and does not give a chat away', async () => {
    const named = await inS1.orbit('send', 'acme-api', 'psst', '--space', 'Acme');
    assert.match(named.err, /closed to chats of other Spaces/);
    assert.match((await inS1.orbit('send', 'acme-api', 'psst')).err, /no chat matches "acme-api"/);
    assert.match((await inS1.orbit('new', '--space', 'acme', '--name', 'x')).err, /closed to chats of other Spaces/);
  });

  await test('its own chats go on as before, with each other and outward', async () => {
    const list = (await inA1.orbit('agents', '--all')).out;
    for (const n of ['acme-lead', 'acme-api', 'side-lead']) assert.ok(list.includes(n), list);
    assert.equal((await inA1.orbit('send', 'acme-api', 'from the lead')).code, 0);
    await until(() => typed('aaaa2222').includes('from the lead'), 'typed inside');
    assert.equal((await inA2.orbit('send', 'side-lead', 'the report')).code, 0);
    await until(() => typed('bbbb1111').includes('the report'), 'typed outside');
    assert.equal((await inA1.http('GET', `/api/notes/${note.id}`)).data.text, 'the acme secret');
    refused(await inA1.http('PATCH', `/api/agents/${A2}`, { spaceId: 'side' }));
  });

  await test('a lead inside gives work and gets the reports; "did not report back" stays inside too', async () => {
    assert.equal((await inA1.orbit('send', 'acme-api', 'task for the api')).code, 0);
    await until(() => typed('aaaa2222').includes('task for the api'), 'the task typed');
    assert.equal((await inA2.orbit('send', 'acme-lead', 'the api is done')).code, 0);
    await until(() => typed('aaaa1111').includes('the api is done'), 'the report typed');
    // asked again, one inside and one outside; both fail without a word
    assert.equal((await inA1.orbit('send', 'acme-api', 'second task')).code, 0);
    assert.equal((await inA1.orbit('send', 'side-lead', 'a task outside')).code, 0);
    const jobs = JSON.parse(fs.readFileSync(STATE, 'utf8'));
    const failedJobs = structuredClone(jobs);
    failedJobs.aaaa2222.state = failedJobs.bbbb1111.state = 'failed';
    save(failedJobs);
    try {
      await until(() => /acme-api failed/.test(typed('aaaa1111')), 'the lead is told about the helper inside', 20000);
      await sleep(3000);
      assert.doesNotMatch(typed('aaaa1111'), /side-lead failed/);
    } finally { save(jobs); }
    await until(async () => (await api('GET', `/api/agents/${A2}`)).data.status === 'idle', 'the helper is back');
  });

  await test('the person, in a terminal or on the page, sees everything', async () => {
    assert.match((await person.orbit('agents', '--all')).out, /acme-lead/);
    assert.match((await person.orbit('spaces')).out, /Acme/);
    assert.equal((await api('GET', `/api/agents/${A2}`)).data.name, 'acme-api');
  });

  if (!byName) {
    await test('another chat\'s name does not help, and an agent Real does not know is in no Space', async () => {
      const lied = await inS1.script(`fetch(${JSON.stringify(`${url}/api/agents?all=1`)}, { headers: { 'x-real-chat': ${JSON.stringify(A1)} } }).then(async (r) => console.log(JSON.stringify({ data: await r.json() })))`);
      assert.doesNotMatch(JSON.stringify(lied.data), /acme/);
      const bin = path.join(tmp, 'codex');
      fs.copyFileSync(process.execPath, bin);
      fs.chmodSync(bin, 0o755);
      const stranger = shell(null, bin);
      const asLead = shell(A1, bin);
      try {
        assert.doesNotMatch(JSON.stringify((await stranger.http('GET', '/api/spaces')).data), /acme/i);
        assert.match((await asLead.orbit('spaces')).out, /Acme/, 'a backend of many chats: the name tells which');
      } finally { stranger.kill(); asLead.kill(); }
    });
  }

  await test('a note an agent leaves for Real to place never lands there', async () => {
    const r = await inS1.http('POST', '/api/notes', { text: 'acme-api: the api of Acme needs a look' });
    assert.equal(r.status, 200, JSON.stringify(r));
    const placed = await until(async () => { const n = (await api('GET', `/api/notes/${r.data.id}`)).data; return !n.placing && n; }, 'placed');
    assert.notEqual(placed.spaceId, 'acme');
    const mine = (await api('POST', '/api/notes', { text: 'acme-api: the api of Acme needs a look' })).data;
    const byPerson = await until(async () => { const n = (await api('GET', `/api/notes/${mine.id}`)).data; return !n.placing && n; }, 'placed');
    assert.equal(byPerson.spaceId, 'acme');
  });

  await test('a chat moved here by the person is closed at once, and open again when moved away', async () => {
    assert.equal((await api('PATCH', `/api/agents/${A2}`, { spaceId: 'side' })).status, 200);
    assert.match((await inS1.orbit('agents', '--all')).out, /acme-api/);
    assert.equal((await api('PATCH', `/api/agents/${A2}`, { spaceId: 'auto' })).status, 200);
    assert.doesNotMatch((await inS1.orbit('agents', '--all')).out, /acme-api/);
  });

  await test('sharing, the archive and Tidy Up: the person\'s while a Space is closed', async () => {
    for (const [m, p] of [['GET', '/api/archive'], ['POST', '/api/archive/delete'], ['GET', '/api/tidy'], ['POST', '/api/tidy/archive'], ['GET', `/api/shares/turns?id=${A2}`],
      ['POST', '/api/shares/prepare'], ['POST', '/api/shares/import'], ['GET', '/api/people'], ['GET', `/api/agents/${A2}/share`], ['GET', '/api/shared'], ['POST', '/api/feedback']]) {
      const r = await inS1.http(m, p, m === 'POST' ? { ids: [A2], id: A2 } : undefined);
      assert.equal(r.status, 403, `${m} ${p}: ${JSON.stringify(r)}`);
    }
    refused(await inS1.http('POST', '/api/spaces/acme/windows/edit', {}));
    assert.equal((await api('GET', '/api/archive')).status, 200);
  });

  await test('/ws/events is not for another Space\'s chat', async () => {
    const code = `const w = new WebSocket(${JSON.stringify(`${url.replace('http', 'ws')}/ws/events`)}); w.onopen = () => { console.log(JSON.stringify({ status: 101, data: null })); w.close(); }; w.onerror = () => { console.log(JSON.stringify({ status: 403, data: null })); process.exit(); };`;
    if (!byName) assert.equal((await inS1.script(code)).status, 403);
    assert.equal((await person.script(code)).status, 101);
  });

  await test('it stays closed after a restart and after the Space is removed from Real', async () => {
    server.kill('SIGTERM');
    await once(server, 'exit');
    await startServer();
    assert.doesNotMatch((await inS1.orbit('agents', '--all')).out, /acme/);
    assert.equal((await api('DELETE', '/api/spaces/acme')).status, 200);
    assert.doesNotMatch((await inS1.orbit('agents', '--all')).out, /acme/);
    refused(await inS1.http('GET', `/api/notes/${note.id}`));
    const again = (await api('POST', '/api/spaces', { title: 'Acme', root: acme })).data.space;
    assert.equal(again.closed, true);
    assert.equal((await api('PATCH', `/api/spaces/${again.id}`, { closed: false })).data.space.closed, false);
    assert.match((await inS1.orbit('agents', '--all')).out, /acme-lead/);
  });

  await test('a file of closed Spaces that does not read closes every Space to agents, not to the person', async () => {
    server.kill('SIGTERM');
    await once(server, 'exit');
    fs.writeFileSync(path.join(orbitHome, 'closed-spaces.json'), '{ broken');
    await startServer();
    const seen = (await inS1.orbit('agents', '--all')).out;
    assert.ok(seen.includes('side-lead') && !seen.includes('acme'), seen);
    assert.match((await person.orbit('agents', '--all')).out, /acme-lead/);
  });
} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
} finally {
  if (server && server.exitCode === null) { server.kill('SIGTERM'); await Promise.race([once(server, 'exit'), sleep(5000)]); }
  for (const c of [inA1, inA2, inS1, person]) c.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${total - failed}/${total} checks passed`);
process.exit(failed ? 1 : 0);
