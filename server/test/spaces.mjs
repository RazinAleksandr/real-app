#!/usr/bin/env node
// Space names are unique; renaming changes only the title in this test's scratch contexts.json.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-space-names-'));
process.env.ORBIT_HOME = path.join(tmp, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
const { createSpace, renameSpace, loadSpaces, locate } = await import('../lib/spaces.js');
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
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${passed}/${passed + failed} passed`);
process.exitCode = failed ? 1 : 0;
