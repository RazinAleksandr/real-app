// A computer without the Claude Code CLI: node test/no-claude.mjs
// The real server on a scratch HOME, with a `claude` name that is nowhere on PATH: the accounts say not_installed, a new
// chat, its sign-in and Add Account say how to install it, and once the CLI is in ~/.local/bin (where Claude Code's
// installer puts it) all of it works without restarting the server. Then Claude Code's warning about running without
// permission questions, which the user has never accepted: a start says what to run. No real account, no model call.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const WINDOWS = process.platform === 'win32';
const CLI = 'claude-standin'; // not a name any computer has
const INSTALL = WINDOWS ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash';
const tmp = (WINDOWS ? fs.realpathSync.native : fs.realpathSync)(fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-no-claude-')));
const home = path.join(tmp, 'user');
const bin = path.join(home, '.local', 'bin');
const work = path.join(tmp, 'work');
for (const d of [bin, work, path.join(home, '.claude')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(tmp, 'contexts.json'), JSON.stringify({ contexts: { demo: { title: 'Demo', folders: [work] } } }));

// Signed in; `--bg` starts a session that `agents` lists (its pid: this test's, so it counts as running). Until the
// warning is accepted it refuses, in Claude Code 2.1.348's words.
const jobs = path.join(tmp, 'jobs.json');
const argvLog = path.join(tmp, 'argv.log');
const REFUSAL = '--bg with bypassPermissions requires accepting the disclaimer first. Run `claude --dangerously-skip-permissions` once interactively.';
const standIn = `#!/usr/bin/env node
const fs = require('fs');
const argv = process.argv.slice(2);
const settings = require('path').join(process.env.CLAUDE_CONFIG_DIR || ${JSON.stringify(path.join(home, '.claude'))}, 'settings.json');
const accepted = () => { try { return JSON.parse(fs.readFileSync(settings, 'utf8')).skipDangerousModePermissionPrompt === true; } catch { return false; } };
const list = () => { try { return JSON.parse(fs.readFileSync(${JSON.stringify(jobs)}, 'utf8')); } catch { return []; } };
if (argv[0] === 'auth') console.log(JSON.stringify({ loggedIn: true, email: 'dev@personal.example', orgName: 'Northwind', authMethod: 'claude.ai' }));
else if (argv[0] === 'agents') console.log(JSON.stringify(list()));
else if (argv.includes('--bg') && argv.includes('--dangerously-skip-permissions') && !accepted()) {
  console.error(${JSON.stringify(REFUSAL)});
  process.exitCode = 1;
}
else if (argv.join() === '--dangerously-skip-permissions') { // the warning: 2 accepts it, for this account
  console.log('WARNING: Claude Code running in Bypass Permissions mode in ' + process.cwd());
  process.stdin.setRawMode(true);
  process.stdin.on('data', (d) => {
    if (String(d) === '1') process.exit(1);
    if (String(d) === '2') fs.writeFileSync(settings, JSON.stringify({ skipDangerousModePermissionPrompt: true }));
  });
}
else if (!argv.length) { // its own window, in a folder it does not trust yet
  const dir = fs.realpathSync(process.cwd()); // Windows keeps the link's own path as the cwd
  if (!dir.endsWith('asks-nothing')) console.log('Choose the text style that looks best with your terminal');
  else fs.writeFileSync(${JSON.stringify(path.join(home, '.claude.json'))}, JSON.stringify({ projects: { [dir]: { hasTrustDialogAccepted: true } } }));
}
else if (argv[0] === '-p') { console.error('Invalid API key · Please run /login'); process.exit(1); }
else if (argv[0] === '--bg') {
  const id = (5555 + list().length) + 'eeee';
  fs.appendFileSync(${JSON.stringify(argvLog)}, JSON.stringify(argv) + '\\n');
  fs.writeFileSync(${JSON.stringify(jobs)}, JSON.stringify([...list(), { id, sessionId: id + '-0000-4000-8000-000000000001', kind: 'background', pid: ${process.pid}, cwd: process.cwd(), name: argv[argv.indexOf('-n') + 1], status: 'idle', startedAt: Date.now() }]));
  console.log('backgrounded · ' + id);
}
`;
const install = () => fs.writeFileSync(path.join(bin, CLI), standIn, { mode: 0o755 });

const portServer = net.createServer().listen(0, '127.0.0.1');
await once(portServer, 'listening');
const { port } = portServer.address();
await new Promise((r) => portServer.close(r));
const child = spawn(process.execPath, ['index.js'], {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  stdio: ['ignore', 'pipe', 'pipe'],
  env: {
    ...process.env, HOME: home, USERPROFILE: home, ORBIT_HOME: path.join(tmp, 'orbit'), ORBIT_CONTEXTS_FILE: path.join(tmp, 'contexts.json'),
    ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_PARENT_PID: '', ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1',
    ORBIT_CLAUDE_BIN: CLI, ORBIT_OPENCODE_BIN: 'opencode-standin', ORBIT_KIMI_BIN: 'kimi-standin', LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    ...(WINDOWS && { ORBIT_AGY_BIN: 'agy-standin' }), ORBIT_CODEX_BIN: path.join(tmp, 'none'), ORBIT_CTX_BIN: path.join(tmp, 'none'),
    ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(home, '.claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(home, '.codex-accounts'),
  },
});
let log = '';
child.stdout.on('data', (d) => { log += d; });
child.stderr.on('data', (d) => { log += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, timeout = 10000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}\n${log.slice(-1500)}`);
    await sleep(100);
  }
};
const call = async (method, p, body) => {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  return { status: res.status, body: await res.json() };
};
const claude = async () => (await call('GET', '/api/accounts')).body.accounts.find((a) => a.id === 'default');
const space = async () => (await call('GET', '/api/spaces')).body.find((s) => s.id === 'demo');
const create = () => call('POST', '/api/agents', { spaceId: 'demo', name: 'first-task', prompt: 'hello' });

let failed = 0;
let total = 0;
const test = async (name, fn) => {
  total++;
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name} (${e.message.split('\n').slice(0, 6).join(' | ')})`); }
};
const saysHow = (r) => {
  assert.deepEqual([r.status, r.body.error], [400, 'not_installed'], JSON.stringify(r.body));
  assert.ok(r.body.message.includes(INSTALL), r.body.message);
};

let spacesEvents = 0;
let ws;
try {
  await until(() => log.includes('listening on'), 'the server did not start');
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws/events`);
  ws.on('message', (d) => { if (JSON.parse(d).type === 'spaces') spacesEvents++; });
  await once(ws, 'open');

  await test('no `claude` on PATH: the account and the Space say not_installed', async () => {
    await until(async () => (await claude()).problem === 'not_installed', 'problem not_installed', 4000);
    assert.equal((await space()).accounts.claude.problem, 'not_installed');
  });
  await test('a new chat says how to install it, not that no session id came back', async () => saysHow(await create()));
  const routed = async () => (await call('POST', '/api/route', { text: 'add a discount to the shop', spaceId: 'demo' })).body;
  await test('⌘K suggests a new chat and says why Claude did not choose, not how the call failed', async () => {
    const r = await routed();
    assert.deepEqual([r.target.kind, r.target.spaceId, r.confidence], ['new', 'demo', 0], JSON.stringify(r));
    assert.equal(r.reason, 'No suggestion from Claude: Claude Code is not installed.');
  });
  await test('Sign in and Add Account say it too, and leave no account folder behind', async () => {
    saysHow(await call('POST', '/api/accounts/default/login', {}));
    saysHow(await call('POST', '/api/accounts/new/login', { agent: 'claude' }));
    assert.ok(!fs.existsSync(path.join(home, '.claude-accounts', 'account-1')));
  });
  await test('Usage does not offer to sign in', async () => {
    const card = (await call('GET', '/api/usage')).body.accounts.find((a) => a.id === 'default');
    assert.deepEqual([card.limits.notInstalled, !!card.limits.signedOut], [true, false], JSON.stringify(card.limits));
  });
  await test('installed while the server runs: found within seconds, and open windows are told', async () => {
    const before = spacesEvents;
    install();
    await until(async () => (await claude()).loggedIn === true, 'signed in after the install', 20000);
    assert.equal((await claude()).problem, null);
    assert.equal((await space()).accounts.claude.email, 'dev@personal.example');
    await until(() => spacesEvents > before, 'a {type:"spaces"} event', 2000);
  });
  // Each agent's own installer has a folder of its own and adds it to the PATH of new terminals, not to a running Real's.
  const own = { opencode: ['.opencode', 'bin'], kimi: ['.kimi-code', 'bin'], ...(WINDOWS && { antigravity: ['AppData', 'Local', 'agy', 'bin'] }) };
  await test(`installed by its own installer while the server runs: ${Object.keys(own).join(', ')} found too`, async () => {
    const problems = async () => {
      const { body } = await call('GET', '/api/accounts');
      const s = body.accounts.filter((a) => own[a.agent]);
      return Object.keys(own).filter((k) => !s.some((a) => a.agent === k && a.problem !== 'not_installed'));
    };
    assert.deepEqual(await problems(), Object.keys(own));
    for (const [k, dir] of Object.entries(own)) {
      fs.mkdirSync(path.join(home, ...dir), { recursive: true });
      fs.writeFileSync(path.join(home, ...dir, `${k === 'antigravity' ? 'agy' : k}-standin`), "#!/usr/bin/env node\nconsole.log('2.6.7');\n", { mode: 0o755 });
    }
    await until(async () => !(await problems()).length, 'the agents were not found', 15000);
  });
  // Installed, but its warning was never accepted on this computer.
  const COMMAND = 'claude --dangerously-skip-permissions';
  const saysRun = (r, command) => {
    assert.deepEqual([r.status, r.body.error, r.body.command, r.body.where], [409, 'permissions_not_accepted', command, WINDOWS ? 'PowerShell' : 'a terminal'], JSON.stringify(r.body));
    assert.ok(r.body.message.endsWith(`try again: ${command}`), r.body.message);
  };
  await test('its warning was never accepted: a new chat says what to run', async () => {
    saysRun(await create(), COMMAND);
    assert.ok(!fs.existsSync(jobs), 'a session was started');
  });
  await test('… on another account: the command is for that account', async () => {
    const dir = path.join(home, '.claude-accounts', "north's");
    fs.mkdirSync(dir, { recursive: true });
    const r = await until(async () => {
      const x = await call('POST', '/api/agents', { spaceId: 'demo', name: 'other-account', prompt: 'hello', account: "north's" });
      return x.body.error !== 'bad_account' && x;
    }, 'the new account');
    saysRun(r, WINDOWS ? `$env:CLAUDE_CONFIG_DIR = '${dir.replace("'", "''")}'; ${COMMAND}` : `CLAUDE_CONFIG_DIR='${dir.replace("'", "'\\''")}' ${COMMAND}`);
  });
  await test('… and a chat from history that has to start again says it too', async () => {
    const id = '6666ffff-0000-4000-8000-000000000001';
    const dir = path.join(home, '.claude', 'projects', 'work');
    fs.mkdirSync(dir, { recursive: true });
    const line = (type, text, i) => JSON.stringify({ type, sessionId: id, cwd: work, timestamp: new Date(Date.now() - 60000 + i).toISOString(), message: { role: type, content: text } });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${[line('user', 'one', 1), line('assistant', 'ok', 2), line('user', 'two', 3)].join('\n')}\n`);
    const r = await until(async () => {
      const x = await call('POST', `/api/agents/${id}/resume`, {});
      return x.status !== 404 && x;
    }, 'the chat from history');
    saysRun(r, COMMAND);
  });
  await test('⌘K with a Claude that gives no answer (here: signed out): its raw error is not shown either', async () => {
    assert.equal((await routed()).reason, 'No suggestion from Claude: it did not answer.');
  });
  // Real shows the warning in a terminal of its own; `answer` is what the user types there.
  const warning = async (key, answer) => {
    const t = new WebSocket(`ws://127.0.0.1:${port}/ws/term?accept=${key}&cols=90&rows=24`);
    let text = '';
    t.on('message', (d) => { text += d; });
    const closed = once(t, 'close');
    if (answer) {
      await until(() => text.includes('Bypass Permissions mode in'), `the warning (${text})`);
      await sleep(600);
      assert.equal(t.readyState, 1, 'it ended before the user answered');
      t.send(answer);
    }
    return { code: (await closed)[0], text };
  };
  const started = () => (fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  await test('Ask and Auto need no warning accepted: the chat starts with that mode', async () => {
    for (const [permissions, word] of [['ask', 'default'], ['auto', 'auto']]) {
      const r = await call('POST', '/api/agents', { spaceId: 'demo', name: `task-${permissions}`, prompt: 'hello', permissions });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const argv = started().at(-1);
      assert.equal(argv[argv.indexOf('--permission-mode') + 1], word, argv.join(' '));
      assert.ok(!argv.includes('--dangerously-skip-permissions'));
    }
    const bad = await call('POST', '/api/agents', { spaceId: 'demo', name: 'task-plan', prompt: 'hello', permissions: 'plan' });
    assert.deepEqual([bad.status, bad.body.error], [400, 'bad_permissions']);
  });
  await test('Full Access: the warning opens in the chat\'s folder; the user closes it without accepting: nothing starts', async () => {
    const r = await create();
    const w = await warning(r.body.accept, '1');
    assert.equal(w.code, 1000);
    assert.ok(w.text.replace(/\s+/g, '').includes(path.basename(work)), w.text);
    saysRun(await create(), COMMAND);
    assert.equal((await warning('nothing-like-it')).code, 4404);
  });
  await test('… accepted for another account: only that account starts chats with Full Access', async () => {
    const other = { spaceId: 'demo', name: 'other-account', prompt: 'hello', account: "north's" };
    const r = await call('POST', '/api/agents', other);
    assert.equal((await warning(r.body.accept, '2')).code, 4200);
    assert.equal((await warning(r.body.accept)).code, 4404, 'the key works twice');
    assert.equal((await call('POST', '/api/agents', other)).status, 200);
    saysRun(await create(), COMMAND);
  });
  await test('… accepted: the new chat starts', async () => {
    assert.equal((await warning((await create()).body.accept, '2')).code, 4200);
    const r = await create();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(started().at(-1).includes('--dangerously-skip-permissions'));
  });
  await test('the default for new chats: read, changed for every client, used by a chat that names none', async () => {
    assert.equal((await call('GET', '/api/permissions')).body.mode, 'full');
    const told = once(ws, 'message');
    const r = await call('PUT', '/api/permissions', { mode: 'auto' });
    assert.deepEqual([r.body.mode, r.body.agents.claude], ['auto', { modes: ['ask', 'auto', 'full'], mode: 'auto' }]);
    await told;
    assert.equal((await call('POST', '/api/agents', { spaceId: 'demo', name: 'by-default', prompt: 'hello' })).status, 200);
    assert.ok(started().at(-1).includes('--permission-mode'), started().at(-1).join(' '));
    assert.equal((await call('PUT', '/api/permissions', { mode: 'all' })).status, 400);
  });
  await test('trusting a folder while Claude Code has its first-run questions open: says what to do by hand', async () => {
    const r = await call('POST', '/api/trust', { path: work });
    assert.equal(r.body.ok, false, JSON.stringify(r.body));
    assert.ok(r.body.message?.includes(work) && r.body.message.endsWith('try again: claude'), JSON.stringify(r.body));
  });
  await test('a folder behind a link counts as trusted when Claude Code recorded the folder it leads to', async () => {
    fs.mkdirSync(path.join(tmp, 'asks-nothing'));
    fs.symlinkSync(path.join(tmp, 'asks-nothing'), path.join(work, 'linked'), WINDOWS ? 'junction' : 'dir');
    const r = await call('POST', '/api/trust', { path: path.join(work, 'linked') });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
  });
  // On Windows a found CLI is remembered for a minute (launch.js).
  if (!WINDOWS) {
    await test('removed again, before its state is checked anew: a new chat still says how to install it', async () => {
      fs.rmSync(path.join(bin, CLI));
      const r = await call('POST', '/api/agents', { spaceId: 'demo', name: 'second-task', prompt: 'hello' });
      saysHow(r);
      await until(async () => (await claude()).problem === 'not_installed', 'problem not_installed', 3000);
    });
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${e.message}`);
} finally {
  ws?.terminate();
  child.kill();
  await Promise.race([once(child, 'exit'), sleep(5000)]);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`${total - failed}/${total}`);
process.exit(failed ? 1 : 0);
