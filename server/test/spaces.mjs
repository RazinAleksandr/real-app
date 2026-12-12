#!/usr/bin/env node
// Space names, and the copies of one repository as one project, in scratch folders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-space-names-'));
process.env.ORBIT_HOME = path.join(tmp, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
const { createSpace, renameSpace, loadSpaces, locate, discoverProjects, findProject, projectIdIn, inspectFolder, parseCtxList } = await import('../lib/spaces.js');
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
  check('ctx list: windows by desktop, the desktop shown now and the windows Close left open', () => {
    const out = JSON.stringify({ contexts: [
      { name: 'acme', live: { chrome_windows: 1, vscode_open: true, window_count: 3 }, saved_at: 't', mode: 'desktops', desktops: [1, 2], here: 2,
        windows: [
          { desktop: 1, kind: 'chrome', title: 'Chrome', detail: '4 tabs', wid: 10 },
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
    assert.deepEqual(a.need[0].files, ['a.ts']);
    const r = m.get('research');
    assert.deepEqual([r.mode, r.desktops, r.here, r.list, r.need], ['single', [], null, [], []]);
  });
  copiesOfOneRepository();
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
  const projects = discoverProjects(space);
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
