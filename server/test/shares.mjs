// A recipient restores a selected native turn, unpublished commit, both index states and an explicitly chosen file.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'real-share-'));
const home = path.join(root, 'recipient');
await fs.mkdir(home);
process.env.HOME = home;
process.env.ORBIT_HOME = path.join(home, 'orbit');
process.env.ORBIT_CONTEXTS_FILE = path.join(home, 'contexts.json');
process.env.ORBIT_CLAUDE_BIN = process.execPath; // Only --version is needed to import this Claude fixture.
process.env.ORBIT_CODEX_BIN = '/usr/bin/false';
const { captureWorkspace, packWorkspace, restoreWorkspace } = await import('../lib/share-workspace.js');
const { nativeTurns, restoreNative } = await import('../lib/share-session.js');
const { ChatShares } = await import('../lib/shares.js');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();
const pass = msg => console.log('PASS ' + msg);
try {
  const { normalizeSettings, sharedLaunchArgs, captureSettings } = await import('../lib/share-settings.js');
  const profile = path.join(home, '.claude');
  await fs.mkdir(profile, {recursive: true});
  await fs.writeFile(path.join(profile, 'CLAUDE.md'), 'personal fixture preferences');
  const settings = await captureSettings({cwd: home, agentKind: 'claude'});
  assert(!JSON.stringify(settings).includes('personal fixture preferences'));
  const old = { instructions: 'old fixture preferences', values: { model: 'test-model', developer_instructions: 'old fixture preferences' } };
  assert.deepEqual(normalizeSettings('codex', old).values, { model: 'test-model' });
  assert.equal(normalizeSettings('claude', old).instructions, undefined);
  const legacy = { sharedArgs: ['--model', 'old-model'] };
  assert.deepEqual(sharedLaunchArgs('codex', legacy, ['--model', 'local']), ['--sandbox','workspace-write','--ask-for-approval','on-request']);
  assert.deepEqual(sharedLaunchArgs('claude', {sharedPreferences:{model:'test'}}, ['--model','local']), ['--permission-mode','default','--setting-sources','user','--settings','{"model":"test"}']);
  assert.deepEqual(sharedLaunchArgs('claude', {}, ['--model','local']), ['--model','local']);
  pass('new and legacy handoffs use explicit approvals and portable preferences only');
  const sender = path.join(root, 'sender'), recipient = path.join(root, 'clone'), remote = path.join(root, 'origin.git');
  const storage = path.join(root, 'checkpoints'), imports = path.join(root, 'workspaces');
  await fs.mkdir(sender);
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(sender, 'init', '-q', '-b', 'main');
  git(sender, 'config', 'user.email', 'test@acme.example'); git(sender, 'config', 'user.name', 'Test');
  await fs.writeFile(path.join(sender, 'invoice.txt'), 'base\n');
  await fs.writeFile(path.join(sender, '.gitignore'), '.env\n');
  git(sender, 'add', '.'); git(sender, 'commit', '-qm', 'Base'); git(sender, 'remote', 'add', 'origin', remote);
  git(sender, 'push', '-q', '-u', 'origin', 'HEAD');
  const base = git(sender, 'rev-parse', 'HEAD');
  git(root, 'clone', '-q', remote, recipient);
  assert.equal(git(recipient, 'rev-parse', 'HEAD'), base);
  await fs.writeFile(path.join(recipient, 'invoice.txt'), 'recipient changes\n');
  const remoteRefs = git(root, '--git-dir=' + remote, 'show-ref');
  await fs.writeFile(path.join(sender, 'local.txt'), 'unpublished\n');
  git(sender, 'add', 'local.txt'); git(sender, 'commit', '-qm', 'Local commit');
  await fs.writeFile(path.join(sender, 'invoice.txt'), 'stage\n'); git(sender, 'add', 'invoice.txt');
  await fs.writeFile(path.join(sender, 'invoice.txt'), 'working\n');
  await fs.writeFile(path.join(sender, 'test.bin'), Buffer.from([1, 0, 255]));
  await fs.writeFile(path.join(sender, 'notes'), 'private notes');
  await fs.writeFile(path.join(sender, '.env'), 'private configuration');
  const originalIndex = git(sender, 'write-tree');
  const snap = await captureWorkspace(sender);
  assert.equal(snap.base, base);
  assert.deepEqual(snap.added.map(f => f.name).sort(), ['notes', 'test.bin']);
  await fs.writeFile(path.join(sender, 'invoice.txt'), 'later change\n');
  const packed = await packWorkspace(snap, ['test.bin']);
  assert(!JSON.stringify(packed).includes('private notes'));
  const restored = await restoreWorkspace(packed, recipient, imports);
  assert.equal(git(restored.cwd, 'rev-parse', 'HEAD'), git(sender, 'rev-parse', 'HEAD'));
  assert.equal(git(restored.cwd, 'write-tree'), originalIndex);
  assert.equal(git(restored.cwd, 'show', ':invoice.txt'), 'stage');
  assert.equal(await fs.readFile(path.join(restored.cwd, 'invoice.txt'), 'utf8'), 'working\n');
  assert.deepEqual(await fs.readFile(path.join(restored.cwd, 'test.bin')), Buffer.from([1, 0, 255]));
  await assert.rejects(fs.stat(path.join(restored.cwd, 'notes')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(recipient, 'invoice.txt'), 'utf8'), 'recipient changes\n');
  assert.equal(git(root, '--git-dir=' + remote, 'show-ref'), remoteRefs);
  pass('separate checkout reproduces unpublished commits, staged/unstaged changes and binary new files without touching either repository');
  const dirty = structuredClone(packed);
  dirty.blobs[dirty.added[0].hash] = 'aGk=';
  await assert.rejects(restoreWorkspace(dirty, recipient, imports), /integrity/);
  const escape = structuredClone(packed);
  escape.added[0].name = '../outside';
  await assert.rejects(restoreWorkspace(escape, recipient, imports), /file name/);
  assert.equal((await fs.readdir(imports)).length, 1);
  pass('corrupt data and invalid file paths roll back the new checkout');
  const id = randomUUID(), turn = randomUUID();
  const record = (type, payload) => ({ timestamp: new Date().toISOString(), type, payload });
  const jsonl = rows => Buffer.from(rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  const codex = jsonl([
    record('session_meta', { id, base_instructions:{ text:'private fixture rules' } }),
    record('response_item', { type:'message',role:'developer',content:[{type:'input_text',text:'private fixture rules'}] }), record('event_msg', { type:'task_started', turn_id:turn }),
    record('event_msg', { type:'user_message', message:'why?' }),
    record('response_item', { type:'function_call', call_id:'c1', name:'exec_command', arguments:'{}' }),
    record('response_item', { type:'function_call_output', call_id:'c1', output:'result marker' }),
    record('event_msg', { type:'task_complete', turn_id:turn, last_agent_message:'the reply' }),
    record('event_msg', { type:'task_started', turn_id:randomUUID() }), record('event_msg', { type:'user_message', message:'later only' })]);
  const first = nativeTurns(codex, 'codex');
  assert(first.active); assert.equal(first.turns.length, 1);
  assert(codex.subarray(0, first.turns[0].end).includes('result marker')); assert(!codex.subarray(0, first.turns[0].end).includes('later only'));
  const sid = randomUUID(), uid = randomUUID(), aid = randomUUID();
  const tx = jsonl([
    { type:'user', uuid:uid, parentUuid:null, sessionId:sid, cwd:sender, message:{role:'user',content:'why?'} },
    { type:'assistant', uuid:aid, parentUuid:uid, sessionId:sid, cwd:sender, message:{role:'assistant',model:'test-model',stop_reason:'end_turn',content:[{type:'text',text:'the reply'}]} }]);
  const claudeTurn = nativeTurns(tx, 'claude').turns[0];
  const accountHome = path.join(home, 'work-account');
  const accountChat = await restoreNative({kind:'claude',history:tx.toString('base64'),turn:claudeTurn.key}, restored.dir, restored.cwd, accountHome);
  const accountTranscript = path.join(accountHome, 'projects', restored.cwd.replace(/[^a-zA-Z0-9]/g, '-'), accountChat + '.jsonl');
  assert((await fs.stat(accountTranscript)).isFile(), 'the selected account owns the imported transcript');
  const { scanTranscripts } = await import('../lib/transcripts.js');
  assert.equal((await scanTranscripts([null, accountHome])).get(accountChat)?.file, accountTranscript);
  pass('a custom Claude account owns the imported chat and its history is discoverable');
  const cid = await restoreNative({kind:'claude',history:tx.toString('base64'),turn:claudeTurn.key}, restored.dir, restored.cwd);
  const restoredTx = await fs.readFile(path.join(home,'.claude','projects',restored.cwd.replace(/[^a-zA-Z0-9]/g,'-'),cid+'.jsonl'),'utf8');
  assert.notEqual(sid,cid); assert(restoredTx.includes(cid)); assert(restoredTx.includes(aid)); assert(restoredTx.includes(uid)); assert(!restoredTx.includes(sender));
  pass('native tool records survive the selected cutoff and Claude message UUIDs survive the new session identity');
  const file=path.join(root,'native.jsonl'); await fs.writeFile(file,codex);
  const registry={ get:()=>({id,name:'Invoice',agentKind:'codex',cwd:sender}),meta:new Map([[id,{transcript:file}]]) };
  const handoffs=new ChatShares(registry,{storage,downloads:path.join(root,'Downloads'),workspaces:imports});
  const plan=await handoffs.prepare(id,first.turns[0].key,sender);
  assert.equal(plan.historical,false);
  const result=await handoffs.export(plan.token,[]);
  const pkg=JSON.parse(await fs.readFile(result.path));
  assert.equal(pkg.historical,false); assert(!Buffer.from(pkg.session.history,'base64').includes('later only'));
  assert(!Buffer.from(pkg.session.history,'base64').includes('private fixture rules'));
  assert.equal((await handoffs.inspect(pkg)).prompt,'why?');
  pass('export freezes the reviewed files, identifies historical fallback and omits later native records');

  // The chat runs above several worktrees. A Git directory at HOME must not become the project.
  git(home, 'init', '-q');
  const parent = path.join(home, 'projects');
  await fs.mkdir(parent);
  const nested = path.join(parent, 'billing');
  git(parent, 'clone', '-q', '--', recipient, nested);
  await fs.writeFile(path.join(nested, 'invoice.txt'), 'chosen worktree\n');
  const group = { id: sid, name: 'Invoice', agentKind: 'claude', cwd: parent };
  await fs.writeFile(file, tx);
  const flags = new Map();
  const grouped = new ChatShares({ get: () => group, meta: new Map([[sid, { transcript: file }]]),
    setFlags: (id, value) => flags.set(id, value), async refresh() {} }, { storage, downloads: path.join(root, 'Downloads'), workspaces: imports });
  assert.equal((await grouped.turns(sid)).repository, null);
  const prepare = repository => grouped.prepare(sid, claudeTurn.key, repository);
  assert.equal((await prepare()).repository, null);
  const only = await prepare(null);
  const chatOnly = JSON.parse(await fs.readFile((await grouped.export(only.token, [])).path));
  assert.equal(chatOnly.version, 2);
  assert.equal(chatOnly.workspace, null);
  assert.equal((await grouped.inspect(chatOnly)).repository, null);
  await assert.rejects(grouped.inspect({ ...chatOnly, version: 1 }), /supported/);
  await assert.rejects(grouped.inspect({ ...pkg, version: 2 }), /supported/);
  const empty = await restoreWorkspace(chatOnly.workspace, undefined, imports);
  assert.deepEqual(await fs.readdir(empty.cwd), []);
  const fresh = await restoreNative(chatOnly.session, empty.dir, empty.cwd);
  assert.notEqual(fresh, sid);
  pass('a parent-folder chat exports and restores native history without a Git repository');
  await assert.rejects(prepare(parent), /Choose a Git repository/);
  const chosen = await prepare(nested);
  assert.equal(chosen.historical, false);
  assert.equal(chosen.repository, 'billing');
  const withFiles = JSON.parse(await fs.readFile((await grouped.export(chosen.token, [])).path));
  const checkout = await restoreWorkspace(withFiles.workspace, recipient, imports);
  assert.equal(await fs.readFile(path.join(checkout.cwd, 'invoice.txt'), 'utf8'), 'chosen worktree\n');
  pass('the sender can attach one chosen worktree to a parent-folder chat');

  // Both commonly used hosted transports are redirected to a separate disposable bare repository.
  const mailbox = path.join(root, 'handoffs.git');
  git(root, 'clone', '--bare', '-q', '--', remote, mailbox);
  const gitlab = 'git@gitlab.example:teams/tools/handoffs.git';
  const https = 'https://gitlab.example/teams/tools/handoffs.git';
  const github = 'https://github.example/org/handoffs.git';
  for (const url of [gitlab, https, github]) git(home, 'config', '--global', '--add', 'url.' + mailbox + '.insteadOf', url);
  const defaultRef = git(root, '--git-dir=' + mailbox, 'rev-parse', 'main');
  const { GitHandoffs, parseGitLink } = await import('../lib/share-git.js');
  const receiverGit = new GitHandoffs(path.join(root, 'receiver-settings'));
  await fs.writeFile(process.env.ORBIT_CONTEXTS_FILE, JSON.stringify({ contexts: { team: { root: parent } } }));
  for (const [plan, address, recipientAddress] of [[chosen, gitlab, https], [only, github, github]]) {
    const { link } = await grouped.publish(plan.token, [], address);
    assert.equal((await grouped.publish(plan.token, [], address)).link, link);
    const parsed = parseGitLink(link);
    const raw = git(root, '--git-dir=' + mailbox, 'ls-tree', '--name-only', parsed.commit);
    assert.equal(raw, 'part-000');
    const payload = await receiverGit.read(link, recipientAddress);
    assert.equal(payload.session.history, tx.toString('base64'));
    assert.equal(payload.workspace?.head || null, plan.head || null);
    const destination = { spaceId: 'team', projectId: plan.head ? 'billing' : null };
    const requestId = randomUUID();
    const before = await fs.readdir(imports);
    await assert.rejects(grouped.receive(payload, recipient, requestId, { ...destination, projectId: 'missing' }), /selected Space/);
    await assert.rejects(grouped.receive(payload, recipient, requestId, { spaceId: 'missing' }), /available Space/);
    assert.deepEqual(await fs.readdir(imports), before);
    const imported = await grouped.receive(payload, recipient, requestId, destination);
    assert.equal(flags.get(imported.id).spaceSet, 'team');
    assert.equal(flags.get(imported.id).projectSet, destination.projectId || '__general__');
    assert.notEqual(imported.cwd, nested);
    assert.deepEqual(await grouped.receive(payload, recipient, requestId, destination), imported);
    await assert.rejects(receiverGit.read(link, address === gitlab ? github : https), /repository shown/);
    const wrongKey = new URL(link); wrongKey.hash = 'A'.repeat(43);
    await assert.rejects(receiverGit.read(wrongKey.href, recipientAddress), /complete link/);
    const receipt = path.join(grouped.git.sent, parsed.id + '.json');
    const entry = JSON.parse(await fs.readFile(receipt));
    await fs.writeFile(receipt, JSON.stringify({ ...entry, expires: 0 }));
    await grouped.git.cleanup();
    assert.equal(git(root, '--git-dir=' + mailbox, 'for-each-ref', '--format=%(refname)', 'refs/heads/real-handoffs'), '');
  }
  assert.equal(git(root, '--git-dir=' + mailbox, 'rev-parse', 'main'), defaultRef);
  assert.equal(git(root, '--git-dir=' + remote, 'show-ref'), remoteRefs);
  await assert.rejects(grouped.publish(chosen.token, [], recipient), /separate private/);
  pass('Git links round-trip over GitLab-style SSH and HTTPS and GitHub-style HTTPS with immutable commits, independent destinations and scoped cleanup');
} finally { await fs.rm(root,{recursive:true,force:true}); }
