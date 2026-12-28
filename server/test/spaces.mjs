#!/usr/bin/env node
// Space names and live project discovery, with scratch folders and stand-in agents only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mock } from 'node:test';
import WebSocket from 'ws';

// On Windows the temp folder may come as an 8.3 name (C:\\Users\\RUNNER~1), which Git spells out in full.
const tmp = (process.platform === 'win32' ? fs.realpathSync.native : (p) => p)(fs.mkdtempSync(path.join(os.tmpdir(), 'real-space-names-')));
process.env.ORBIT_HOME = path.join(tmp, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
const { createSpace, renameSpace, loadSpaces, locate, discoverProjects, startProjectPolling, findProject, projectIdIn, inspectFolder, parseCtxList } = await import('../lib/spaces.js');
const original = {
  version: 1,
  contexts: {
    acme: { title: 'Acme', folders: [path.join(tmp, 'acme')], chrome_profile: 'Profile 1', claude_config_dir: path.join(tmp, 'account'), projects: { api: { title: 'API' } } },
    research: { title: 'Research', folders: [path.join(tmp, 'research')] },
  },
};
const read = () => JSON.parse(fs.readFileSync(process.env.ORBIT_CONTEXTS_FILE, 'utf8'));
const rejects = (fn, status, code) => assert.throws(fn, (e) => e.status === status && e.body?.error === code);
let passed = 0, failed = 0;
function check(name, run) {
  fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify(original));
  try { run(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
}
try {
  check('create rejects duplicate titles, case and whitespace variants, before creating a folder', () => {
    for (const title of ['Acme', ' acme ', 'ACME', 'Ａｃｍｅ']) {
      rejects(() => createSpace({ title, root: path.join(tmp, 'duplicate') }), 409, 'title_exists');
      assert.deepEqual(read(), original);
      assert.equal(fs.existsSync(path.join(tmp, 'duplicate')), false);
    }
  });
  check('rename rejects a duplicate title without changing the saved Space', () => {
    for (const title of ['Acme', ' acme ', 'ACME', 'Ａｃｍｅ']) {
      rejects(() => renameSpace('research', title), 409, 'title_exists');
      assert.deepEqual(read(), original);
    }
  });
  check('create and rename reject empty and long names', () => {
    for (const [title, code] of [['  ', 'title_required'], ['x'.repeat(61), 'bad_title']]) {
      rejects(() => createSpace({ title, root: path.join(tmp, 'invalid') }), 400, code);
      rejects(() => renameSpace('acme', title), 400, code);
    }
    assert.deepEqual(read(), original);
  });
  check('Other is reserved for the virtual Space; an unknown Space cannot be renamed', () => {
    rejects(() => createSpace({ title: ' other ', root: path.join(tmp, 'other') }), 409, 'title_exists');
    rejects(() => renameSpace('acme', 'OTHER'), 409, 'title_exists');
    rejects(() => renameSpace('other', 'Renamed'), 404, 'not_found');
    rejects(() => renameSpace('missing', 'Renamed'), 404, 'not_found');
    assert.deepEqual(read(), original);
  });
  check('rename preserves the id, folder, account, projects and other config fields; lookup sees the new title', () => {
    assert.deepEqual(renameSpace('acme', '  Acme Team  '), { id: 'acme' });
    const expected = structuredClone(original);
    expected.contexts.acme.title = 'Acme Team';
    assert.deepEqual(read(), expected);
    assert.equal(loadSpaces().find((s) => s.id === 'acme').title, 'Acme Team');
    assert.equal(locate(path.join(tmp, 'acme')).spaceId, 'acme');
  });
  check('saving the same name or changing only its case does not collide with itself', () => {
    renameSpace('acme', 'Acme');
    renameSpace('acme', 'ACME');
    assert.equal(read().contexts.acme.title, 'ACME');
  });
  check('the old name is available after renaming, with a different stable id', () => {
    renameSpace('acme', 'Acme Team');
    const created = createSpace({ title: 'Acme', root: path.join(tmp, 'new-acme') });
    assert.equal(created.id, 'acme-2');
    assert.equal(read().contexts.acme.title, 'Acme Team');
    assert.equal(read().contexts['acme-2'].title, 'Acme');
  });
  check('a Space whose folder is a link keeps the chats that run in it: agents record the resolved folder', () => {
    const disk = path.join(fs.realpathSync(tmp), 'disk', 'work');
    const link = path.join(tmp, 'linked');
    fs.mkdirSync(path.join(disk, 'shop', 'src'), { recursive: true });
    fs.symlinkSync(disk, link, process.platform === 'win32' ? 'junction' : 'dir');
    const { id } = createSpace({ title: 'Linked', root: link });
    assert.deepEqual(locate(path.join(link, 'shop')), { spaceId: id, projectId: 'shop' });
    assert.deepEqual(locate(path.join(disk, 'shop', 'src')), { spaceId: id, projectId: 'shop' });
    assert.deepEqual(locate(disk), { spaceId: id, projectId: null });
    assert.equal(locate(path.join(path.dirname(disk), 'elsewhere')).spaceId, 'other');
  });
  check('a project that is a link keeps the chats that run in it', () => {
    const blog = path.join(fs.realpathSync(tmp), 'disk', 'blog');
    fs.mkdirSync(blog, { recursive: true });
    const { id } = createSpace({ title: 'Mixed', root: path.join(tmp, 'mixed') });
    fs.symlinkSync(blog, path.join(tmp, 'mixed', 'blog'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.deepEqual(locate(path.join(blog, 'posts')), { spaceId: id, projectId: 'blog' });
  });
  check('ctx list: windows by desktop, the desktop shown now and the windows Close left open', () => {
    const out = JSON.stringify({ contexts: [
      { name: 'acme', live: { chrome_windows: 1, vscode_open: true, window_count: 3 }, saved_at: 't', mode: 'desktops', desktops: [1, 2], here: 2,
        windows: [
          { desktop: 1, kind: 'chrome', title: 'Chrome', detail: '4 tabs', wid: 10, key: 'chrome:7', open: false, tabs: [{ title: 'A', url: 'https://a.example/' }] },
          { desktop: 2, kind: 'code', title: 'api', detail: 'VS Code', folder: '/w/api', wid: 11 },
          { desktop: 2, kind: 'slack', title: 'Slack' },
        ],
        need: [{ kind: 'code', app: 'VS Code', folder: '/w/api', title: 'api', files: ['a.ts'] }] },
      { name: 'research', live: { chrome_windows: 0, vscode_open: false } },
    ] });
    const m = parseCtxList(out);
    const a = m.get('acme');
    assert.equal(a.mode, 'desktops');
    assert.deepEqual(a.desktops, [1, 2]);
    assert.equal(a.here, 2);
    assert.equal(a.windowCount, 3);
    assert.deepEqual(a.list.map((w) => [w.desktop, w.kind, w.wid || null]), [[1, 'chrome', 10], [2, 'code', 11]]);
    assert.deepEqual([a.list[0].key, a.list[0].open, a.list[0].tabs, 'open' in a.list[1]], ['chrome:7', false, [{ title: 'A', url: 'https://a.example/' }], false]);
    assert.deepEqual(a.need[0].files, ['a.ts']);
    const r = m.get('research');
    assert.deepEqual([r.mode, r.desktops, r.here, r.list, r.need], ['single', [], null, [], []]);
  });
  check('an API read cannot consume a project change; unchanged polls and stopped polling stay quiet', () => {
    const root = path.join(tmp, 'polling');
    const { id } = createSpace({ title: 'Polling', root });
    const space = loadSpaces().find(s => s.id === id);
    const events = [];
    mock.timers.enable({ apis: ['setInterval'] });
    const stop = startProjectPolling(() => events.push(discoverProjects(space).map(p => p.id)));
    try {
      fs.mkdirSync(path.join(root, 'first'));
      discoverProjects(space, true); // Another consumer refreshes the cache before polling.
      mock.timers.tick(2000);
      assert.deepEqual(events, [['first']]);
      mock.timers.tick(2000);
      assert.equal(events.length, 1);
      stop();
      fs.mkdirSync(path.join(root, 'second'));
      mock.timers.tick(2000);
      assert.equal(events.length, 1);
    } finally { stop(); mock.timers.reset(); }
  });
  copiesOfOneRepository();
  await liveProjects();
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exitCode = failed ? 1 : 0;

// The copies of one repository are one project, wherever they are: a clone with worktrees beside it, a folder that
// holds a bare repository and its worktrees, and a worktree another app made outside the Space.
function copiesOfOneRepository() {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.example', '-c', 'init.defaultBranch=main', ...args], { cwd, stdio: 'pipe' });
  const root = path.join(tmp, 'copies');
  const elsewhere = path.join(tmp, 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  // A clone with two worktrees beside it, one made by an agent inside it, one outside the Space; a plain folder.
  fs.mkdirSync(path.join(root, 'web'), { recursive: true });
  git(path.join(root, 'web'), 'init', '-q');
  git(path.join(root, 'web'), 'commit', '-q', '--allow-empty', '-m', 'init');
  git(path.join(root, 'web'), 'worktree', 'add', '-q', '-b', 'feat/x', '../web-feat-x');
  git(path.join(root, 'web'), 'worktree', 'add', '-q', '-b', 'fix/y', '../web-fix-y');
  git(path.join(root, 'web'), 'worktree', 'add', '-q', '-b', 'agent', '.claude/worktrees/agent');
  git(path.join(root, 'web'), 'worktree', 'add', '-q', '-b', 'codex', path.join(elsewhere, 'web-codex'));
  fs.mkdirSync(path.join(root, 'notes'));
  // A folder with a bare repository and its worktrees in it (the default branch: main).
  git(tmp, 'init', '-q', '--bare', path.join(root, 'api', '.git'));
  git(root, 'clone', '-q', path.join(root, 'api', '.git'), path.join(tmp, 'api-seed'));
  git(path.join(tmp, 'api-seed'), 'commit', '-q', '--allow-empty', '-m', 'init');
  git(path.join(tmp, 'api-seed'), 'push', '-q', 'origin', 'HEAD:main');
  git(path.join(root, 'api', '.git'), 'worktree', 'add', '-q', '-b', 'fix', '../api-fix', 'main');
  git(path.join(root, 'api', '.git'), 'worktree', 'add', '-q', '../api-main', 'main');
  fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: { co: { title: 'Copies', folders: [root] } } }));
  const space = loadSpaces().find((s) => s.id === 'co');
  const run = (name, fn) => { try { fn(); passed++; console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } };
  const projects = discoverProjects(space, true);
  const web = projects.find((p) => p.id === 'web');
  const api = projects.find((p) => p.id === 'api');
  run('a clone and its worktrees beside it are one project, named after the clone; a plain folder stays a project', () => {
    assert.deepEqual(projects.map((p) => p.id).sort(), ['api', 'notes', 'web']);
    assert.equal(web.path, path.join(root, 'web'));
    assert.deepEqual(web.aliases.sort(), ['web-feat-x', 'web-fix-y']);
    assert.equal(projects.find((p) => p.id === 'notes').checkouts, undefined);
  });
  run('its copies to run in: the clone first (main), then the worktrees by path with their branches; an agent\'s hidden ones are left out', () => {
    const real = (p) => fs.realpathSync(p);
    assert.deepEqual(web.checkouts.map((c) => [real(c.path), c.branch, c.main]), [
      [real(path.join(root, 'web')), 'main', true],
      [real(path.join(root, 'web-feat-x')), 'feat/x', false],
      [real(path.join(root, 'web-fix-y')), 'fix/y', false],
      [real(path.join(elsewhere, 'web-codex')), 'codex', false],
    ]);
  });
  run('a folder holding a bare repository and its worktrees is one project; the copy on the default branch is its main one', () => {
    assert.equal(api.path, path.join(root, 'api'));
    assert.deepEqual(api.checkouts.map((c) => [path.basename(c.path), c.branch, c.main]), [['api-main', 'main', true], ['api-fix', 'fix', false]]);
  });
  run('locate: a chat in any copy belongs to the project, also in a worktree outside the Space; plain folders as before', () => {
    assert.deepEqual(locate(path.join(root, 'web-feat-x', 'src')), { spaceId: 'co', projectId: 'web' });
    assert.deepEqual(locate(path.join(root, 'web', '.claude', 'worktrees', 'agent')), { spaceId: 'co', projectId: 'web' });
    assert.deepEqual(locate(path.join(elsewhere, 'web-codex')), { spaceId: 'co', projectId: 'web' });
    assert.deepEqual(locate(path.join(root, 'api', 'api-fix')), { spaceId: 'co', projectId: 'api' });
    assert.deepEqual(locate(path.join(root, 'notes')), { spaceId: 'co', projectId: 'notes' });
    assert.deepEqual(locate(path.join(tmp, 'api-seed')), { spaceId: 'other', projectId: null }); // a separate clone
  });
  run('New Space folder check: a repository, a folder of one repository\'s copies, a Space with copies in it', () => {
    const at = (p) => { const r = inspectFolder(p); return [r.exists, r.repository, r.holdsCopies, r.copies]; };
    assert.deepEqual(at(path.join(root, 'web')), [true, true, false, []]);
    assert.deepEqual(at(path.join(root, 'web', '.claude')), [true, true, false, []]);
    assert.deepEqual(at(path.join(root, 'api')), [true, false, true, [['api-main', 'api-fix']]]);
    assert.deepEqual(at(root), [true, false, false, [['web', 'web-feat-x', 'web-fix-y']]]);
    fs.mkdirSync(path.join(tmp, 'only-copies'));
    for (const n of ['web', 'web-feat-x']) fs.symlinkSync(path.join(root, n), path.join(tmp, 'only-copies', n));
    assert.deepEqual(at(path.join(tmp, 'only-copies')), [true, false, true, [['web', 'web-feat-x']]]);
    assert.deepEqual(at(path.join(root, 'notes')), [true, false, false, []]);
    assert.equal(inspectFolder(path.join(tmp, 'missing')).exists, false);
  });
  run('a copy\'s old project id (a chat moved there before) leads to the grouped project', () => {
    assert.equal(projectIdIn(space, 'web-fix-y'), 'web');
    assert.equal(projectIdIn(space, 'notes'), 'notes');
    assert.equal(findProject(space, 'web-feat-x').id, 'web');
  });
}

// Exercise the real HTTP/WebSocket wiring: discovery must update an idle client without a chat changing.
async function liveProjects() {
  const root = path.join(tmp, 'work');
  const outside = path.join(tmp, 'shared');
  const slow = path.join(tmp, 'slow');
  const entered = path.join(tmp, 'entered');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: {
    demo: { folders: [root], ignore: ['ignored'], projects: { api: { title: 'API' } } },
  } }));
  const fake = path.join(tmp, 'agent');
  fs.writeFileSync(fake, `#!${process.execPath}
import fs from 'node:fs';
if (process.argv[2] === 'agents' && fs.existsSync(${JSON.stringify(slow)})) {
  fs.writeFileSync(${JSON.stringify(entered)}, '');
  setTimeout(() => console.log('[]'), 8000);
} else console.log(process.argv[2] === 'agents' ? '[]' : '{"loggedIn":false,"contexts":[]}');
`, { mode: 0o755 });
  const portServer = net.createServer();
  portServer.listen(0, '127.0.0.1');
  await once(portServer, 'listening');
  const port = portServer.address().port;
  await new Promise(resolve => portServer.close(resolve));
  const child = spawn(process.execPath, ['index.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOME: path.join(tmp, 'home'), USERPROFILE: path.join(tmp, 'home'), ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(port), ORBIT_PARENT_PID: '',
      ORBIT_CLAUDE_BIN: fake, ORBIT_CODEX_BIN: fake, ORBIT_CTX_BIN: fake,
      ORBIT_CLAUDE_ACCOUNTS_DIR: path.join(tmp, 'claude-accounts'), ORBIT_CODEX_ACCOUNTS_DIR: path.join(tmp, 'codex-accounts'),
      ORBIT_NO_AUTOSAVE: '1', ORBIT_NO_OSNOTIFY: '1' },
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const until = async (fn, message, timeout = 5000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) { if (await fn()) return; await sleep(50); }
    throw new Error(message);
  };
  const sockets = [];
  const counts = [0, 0];
  const projects = async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/spaces`, { signal: AbortSignal.timeout(5000) });
    assert.equal(res.status, 200);
    return (await res.json()).find(s => s.id === 'demo').projects;
  };
  const test = async (name, fn) => {
    await fn(); passed++; console.log(`PASS ${name}`);
  };
  const changed = async (mutate, expected) => {
    const before = [...counts];
    mutate();
    await until(() => counts.every((n, i) => n > before[i]), 'no spaces event after an external folder change');
    assert.deepEqual((await projects()).map(p => p.id).sort(), [...expected].sort());
  };
  try {
    await until(() => log.includes('listening on'), 'test server did not start');
    assert.deepEqual(await projects(), []); // Warm the cache before making a folder outside Real.
    for (let i = 0; i < counts.length; i++) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/events`);
      sockets.push(ws);
      ws.on('message', data => { if (JSON.parse(data).type === 'spaces') counts[i]++; });
      await once(ws, 'open');
    }
    await test('external folder appears in both idle clients while the agent scan is delayed', async () => {
      fs.writeFileSync(slow, '');
      // The registry asks `claude agents` again only when a session file changes: a session that changes makes it.
      fs.mkdirSync(path.join(tmp, 'home', '.claude', 'sessions'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'home', '.claude', 'sessions', '1.json'), '{}');
      await until(() => fs.existsSync(entered), 'stand-in agent was not polled');
      await changed(() => fs.mkdirSync(path.join(root, 'api')), ['api']);
      assert.equal((await projects())[0].title, 'API');
      fs.rmSync(slow);
    });
    await test('a local git clone appears without recreating the Space', async () => {
      const source = path.join(tmp, 'source.git');
      execFileSync('git', ['init', '--bare', source], { stdio: 'ignore' });
      await changed(() => execFileSync('git', ['clone', source, path.join(root, 'cloned')], { stdio: 'ignore' }), ['api', 'cloned']);
    });
    await test('renaming and deleting empty project folders updates clients', async () => {
      await changed(() => fs.renameSync(path.join(root, 'cloned'), path.join(root, 'renamed')), ['api', 'renamed']);
      await changed(() => fs.rmSync(path.join(root, 'renamed'), { recursive: true }), ['api']);
    });
    await test('hidden folders, ignored folders, files and project contents send no spaces events', async () => {
      const before = [...counts];
      fs.mkdirSync(path.join(root, '.hidden'));
      fs.mkdirSync(path.join(root, 'ignored'));
      fs.mkdirSync(path.join(root, 'api', 'src'));
      fs.writeFileSync(path.join(root, 'README.md'), 'test');
      await sleep(2500);
      assert.deepEqual(counts, before);
      assert.deepEqual((await projects()).map(p => p.id), ['api']);
    });
    await test('directory symlinks are projects, and a missing root can recover', async () => {
      await changed(() => fs.symlinkSync(outside, path.join(root, 'shared')), ['api', 'shared']);
      await changed(() => fs.renameSync(root, root + '-away'), []);
      await changed(() => fs.renameSync(root + '-away', root), ['api', 'shared']);
    });
  } catch (e) {
    failed++; console.log(`FAIL live project discovery: ${e.message}`);
  } finally {
    for (const ws of sockets) ws.terminate();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
  }
}
