#!/usr/bin/env node
// A chat shown to other people (lib/chat-share.js, chat-feed.js, redact.js, share-policy.js): Maya's Real and Ben's in one
// process over a stand-in relay, made-up transcripts, scratch files. No agent, no server.   node test/shared-chat.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-shared-chat-')));
const HOME = path.join(TMP, 'users', 'maya-secret-home');
fs.mkdirSync(HOME, { recursive: true });
Object.assign(process.env, { HOME, USERPROFILE: HOME, ORBIT_HOME: path.join(HOME, '.config', 'orbit') });
const { startDevRelay } = await import('./dev-relay.mjs');
const { People } = await import('../lib/people.js');
const { ChatShares, SharedChats, connect } = await import('../lib/chat-share.js');
const { SharePolicy } = await import('../lib/share-policy.js');
const { cleaner, envSecrets, MASK } = await import('../lib/redact.js');
const { indexPrefix } = await import('../lib/rollouts.js');
const { readMessages } = await import('../lib/chat.js');

const results = [];
const check = (name, ok, evidence = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 260)}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) if (await fn()) return true;
  return false;
}
const code = async (fn) => {
  try {
    await fn();
    return null;
  } catch (e) {
    return e.body?.error || e.message;
  }
};

// ---- Maya's chats: transcripts as Claude Code and Codex write them ----
const WORK = path.join(HOME, 'work', 'atlas');
fs.mkdirSync(path.join(WORK, '.git'), { recursive: true });
let tick = 0;
const stamp = (ms = Date.now() + tick++) => new Date(ms).toISOString();
const rec = (o) => `${JSON.stringify(o)}\n`;
const say = (text, ts) => rec({ type: 'user', timestamp: ts || stamp(), message: { role: 'user', content: text } });
const reply = (text, ts) => rec({ type: 'assistant', timestamp: ts || stamp(), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const run = (id, name, input, ts) => rec({ type: 'assistant', timestamp: ts || stamp(), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const got = (id, content, ts) => rec({ type: 'user', timestamp: ts || stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
const OLD = Date.now() - 36e5;
const chats = new Map();
const jobs = new Map(); // which chat each terminal shows; the one it left has no job any more, as in the registry
const leave = (id) => (chats.get(id).job = null);
function chat(id, lines, extra = {}) {
  const file = path.join(TMP, `${id}.jsonl`);
  fs.writeFileSync(file, lines.join(''));
  chats.set(id, { id, title: id, status: 'idle', spaceId: 'work', folderSpaceId: 'work', cwd: WORK, kind: 'claude', file, job: `job-${id}`, branchOf: null, ...extra });
  jobs.set(chats.get(id).job, id);
  return chats.get(id);
}
const more = (id, ...lines) => fs.appendFileSync(chats.get(id).file, lines.join(''));

// ---- two Reals ----
const spaces = new Map([['work', { id: 'work', root: path.join(HOME, 'work'), folders: [path.join(HOME, 'work')] }], ['home', { id: 'home', root: path.join(HOME, 'home'), folders: [] }]]);
const relay = await startDevRelay();
const all = [];
function real(name) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  const people = new People({ file: path.join(dir, 'people.json'), name });
  const policy = new SharePolicy({ file: path.join(dir, 'policy.json'), space: (id) => spaces.get(id) });
  const shares = new ChatShares({ people, policy, chat: (id) => chats.get(id) || null, runs: (job) => jobs.get(job) || null, dir, tick: 40, settle: 300, away: 600 });
  const shared = new SharedChats({ people, dir });
  connect(people, shares, shared);
  people.start();
  shares.start();
  shared.start();
  const r = { name, dir, people, policy, shares, shared, stop() { shares.stop(); shared.stop(); people.stop(); } };
  all.push(r);
  return r;
}
let maya = real('Maya');
let ben = real('Ben');
const chloe = real('Chloe');
async function meet(a, b) {
  const { id, link } = a.people.invite(relay.url);
  await b.people.join(link, b.name);
  return id;
}
// What a guest's page has: it asks again and again, as the page does.
const view = (r, title) => r.shared.all().find((v) => v.title === title);
const items = (r, title) => {
  const v = view(r, title);
  return v ? r.shared.messages(v.id).items : [];
};
const text = (r, title) => JSON.stringify(items(r, title));
const words = (r, title) => items(r, title).map((i) => i.text || i.title || i.what || (i.hidden ? 'HIDDEN' : '')).join('|');

try {
  const benId = await meet(maya, ben);
  const chloeId = await meet(maya, chloe);

  // ---- 1.1 keys, wherever a cut falls ----
  const KEY = `sk-ant-api03-${'Ab1'.repeat(30)}`;
  const ENV = 'plainlookingvalue77';
  const kind = ['RSA PRIVATE', 'KEY'].join(' '); // made up, and in two parts so that no scan takes it for a real one
  const PEM = `-----BEGIN ${kind}-----\n${'MIIEpAIBAAKCAQEA7'.repeat(20)}\n-----END ${kind}-----`;
  fs.writeFileSync(path.join(WORK, '.env'), `PORT=3000\nNODE_ENV=production\nATLAS_SECRET="${ENV}"\nDATABASE_URL=postgres://atlas:hunter2hunter@db/atlas\nMODE=staging\n`);
  const near = [];
  for (let i = 560; i <= 620; i += 4) near.push(run(`o${i}`, 'Bash', { command: 'cat log' }), got(`o${i}`, `${'x'.repeat(i)} ${KEY} ${ENV}`));
  for (let i = 96; i <= 150; i += 3) near.push(run(`t${i}`, 'Bash', { command: `${'y'.repeat(i)} ${ENV} ${KEY}` }), got(`t${i}`, 'ok'));
  chat('keys', [
    say('Hello'), ...near,
    run('p', 'Bash', { command: 'cat key.pem' }), got('p', `${'z'.repeat(500)}${PEM}`),
    run('u', 'Update', { file_path: path.join(WORK, 'src', `${ENV}.ts`) }), got('u', 'ok'),
    reply(`The database is postgres://atlas:hunter2hunter@db/atlas and the token: "password": "s3cretpw99", Bearer abcdef123456789. In production I read ${path.join(HOME, 'notes', 'x.md')} and ${path.join(WORK, 'src', 'a.ts')}.`),
    run('q', 'AskUserQuestion', { questions: [{ header: ENV, question: `Use ${KEY}?`, options: [{ label: ENV, description: KEY }] }] }),
  ], { title: `atlas ${ENV}` });
  await maya.shares.share('keys', { person: benId });
  const title = `atlas ${MASK}`;
  await until(() => items(ben, title).length === 40);
  const seen = text(ben, title);
  // even eight characters of a key's start would tell which one it is
  const leaks = [KEY.slice(0, 16), ENV.slice(0, 8), 'MIIEpAIB', 'hunter2', 's3cretpw', 'abcdef1234', 'maya-secret-home', TMP].filter((k) => seen.includes(k) || view(ben, title).title.includes(k));
  check('1.1 keys at every cut of 600 and 140, .env values, a private key, passwords, the home folder: not even their start; titles, step names and questions too', items(ben, title).length === 40 && !leaks.length, leaks.join() || `${items(ben, title).length} items, ${seen.split(MASK).length - 1} hidden`);
  check('1.1 the rest is still readable: src/a.ts, ~/notes, production', /src\/a\.ts/.test(seen) && /~\/notes\/x\.md/.test(seen) && /In production I read/.test(seen) && !seen.includes('work/atlas'));
  const own = await readMessages(chats.get('keys').file, { limit: 500 });
  check('1.1 the owner’s own Chat view is not cleaned by it', JSON.stringify(own.messages).includes(KEY.slice(0, 30)) && JSON.stringify(own.messages).includes('maya-secret-home') && JSON.stringify(own.messages).includes(ENV));
  const found = await maya.shares.keys('keys');
  const some = await maya.shares.keys('keys', { hide: ['Hello'] });
  check('1.1 the owner sees what is hidden and where, without the keys', found.count > 30 && found.list.some((k) => k.who === 'step' && k.part === 'output') && found.list.some((k) => k.who === 'agent') && found.list.every((k) => k.sample.endsWith(MASK)) && !/sk-ant|plainlooking|hunter2/.test(JSON.stringify(found)) && some.count === found.count + 1, `${found.count}`);
  check('the chats shown to others, by their people’s names', JSON.stringify(maya.shares.mine()) === JSON.stringify([{ chat: 'keys', paused: null, people: ['Ben'] }]));
  maya.shares.hide('keys', 'Hello');
  check('1.1 the owner adds a word: it goes from what the guest already has', (await until(() => items(ben, title)[0]?.text === MASK)) && !text(ben, title).includes('Hello'));
  fs.appendFileSync(path.join(WORK, '.env'), 'LATER_TOKEN=addedlater55\n');
  check('1.1 .env is read with its folder and those above, not samples', envSecrets(WORK).has('addedlater55') && !envSecrets(WORK).has('3000') && !envSecrets(WORK).has('production') && !envSecrets(WORK).has('staging'));
  check('1.1 JSON inside a string stays JSON', JSON.parse(cleaner({ secrets: [ENV] }).text(JSON.stringify({ command: `x ${ENV} "a"`, token: KEY, pem: PEM }))).command === `x ${MASK} "a"`);
  maya.shares.stopSharing('keys');
  check('1.6 Stop Sharing: it is gone from the guest', await until(() => !view(ben, title)));

  // ---- 1.2 from now on ----
  const before = [say('OLD question', stamp(OLD)), reply('OLD answer', stamp(OLD + 1)), run('w', 'Bash', { command: 'OLD step' }, stamp(OLD + 2))];
  chat('now', [...before]);
  await maya.shares.share('now', { person: benId, range: 'now' });
  await until(() => view(ben, 'now'));
  items(ben, 'now');
  more('now', got('w', 'OLD step done'), say('new one'), reply('new answer'));
  await until(() => items(ben, 'now').length === 2);
  check('1.2 only what comes after; an old step’s result does not bring it', words(ben, 'now') === 'new one|new answer', words(ben, 'now'));
  check('1.3 the guest’s numbers start at 1 and say nothing of the size', items(ben, 'now').map((i) => i.n).join() === '1,2' && !/m\d{2,}|cursor|offset/.test(text(ben, 'now')));
  ben.shared.messages(view(ben, 'now').id, { older: 1 });
  await sleep(150);
  check('1.2 asking for older ones gives nothing', items(ben, 'now').length === 2);
  // a rewind that writes the transcript anew, and one with new times on old words
  const again = stamp(Date.now() + 5000);
  fs.writeFileSync(chats.get('now').file, [say('OLD question', again), reply('OLD answer', stamp(OLD + 1)), say('new one'), reply('after the rewind')].join(''));
  await until(() => words(ben, 'now').includes('after the rewind'));
  check('1.2 the transcript written anew: old words stay hidden, also with new times', words(ben, 'now') === 'new one|after the rewind|rewound' && !text(ben, 'now').includes('OLD'), words(ben, 'now'));
  // the same after Maya's Real restarts, when the border cannot be found any more
  maya.stop();
  maya = real('Maya');
  await until(() => maya.people.online(benId));
  more('now', reply('while unsure'));
  await until(() => view(ben, 'now')?.paused || words(ben, 'now').includes('while unsure'));
  check('1.2 after a restart the border is not found: paused, nothing more is shown', view(ben, 'now').paused === 'lost' && !text(ben, 'now').includes('while unsure') && maya.shares.info('now').paused === 'lost');
  maya.shares.stopSharing('now');

  chat('keep', [say('OLD a', stamp(OLD)), reply('OLD b', stamp(OLD + 1))]);
  await maya.shares.share('keep', { person: benId, range: 'now' });
  more('keep', say('after'));
  maya.stop();
  more('keep', reply('while off'));
  maya = real('Maya');
  await until(() => words(ben, 'keep') === 'after|while off');
  check('1.2 a restart with the transcript as it was: goes on, the old stays hidden', words(ben, 'keep') === 'after|while off', words(ben, 'keep'));
  // Resume in another account: the same transcript in another folder
  const copy = path.join(TMP, 'copy.jsonl');
  fs.copyFileSync(chats.get('keep').file, copy);
  chats.get('keep').file = copy;
  more('keep', reply('from the copy'));
  await until(() => words(ben, 'keep').includes('from the copy'));
  check('1.2 resumed in another account, a copy of the file: goes on without a break', words(ben, 'keep') === 'after|while off|from the copy', words(ben, 'keep'));

  // /clear, /branch, /resume: the terminal shows another session
  await until(() => maya.shares.last);
  await sleep(100);
  chat('cleared', [say('after clear'), reply('fresh')], { job: 'job-keep', title: 'keep' });
  leave('keep');
  await until(() => words(ben, 'keep').includes('fresh'));
  check('1.2 /clear: goes on in the new transcript', words(ben, 'keep') === 'after|while off|from the copy|cleared|after clear|fresh', words(ben, 'keep'));
  // as it is with Claude Code: the terminal shows the branch first, its file fills after, the registry learns last
  chat('branch', [], { job: 'job-keep' });
  await sleep(120);
  more('branch', say('after clear', stamp(OLD)), reply('BRANCH words'));
  await sleep(120);
  chats.get('branch').branchOf = 'cleared';
  leave('cleared');
  more('cleared', reply('still here'));
  await until(() => words(ben, 'keep').includes('still here'));
  more('branch', reply('BRANCH more'));
  await sleep(200);
  check('1.2 /branch: the guest stays with the first chat', !view(ben, 'keep').paused && words(ben, 'keep').endsWith('fresh|still here') && !text(ben, 'keep').includes('BRANCH'));
  chat('private', [say('PRIVATE chat', stamp(OLD)), reply('PRIVATE answer')], { job: 'job-keep' });
  await until(() => view(ben, 'keep').paused);
  check('1.2 /resume of another chat in the same terminal: paused, not a word of it', view(ben, 'keep').paused === 'moved' && !text(ben, 'keep').includes('PRIVATE'));
  maya.shares.stopSharing('cleared');

  // Codex: a rewind goes on in a new file that names how much of the first it keeps
  const T = '0199aaaa-0000-7000-8000-000000000001';
  const S = '0199bbbb-0000-7000-8000-000000000002';
  const meta = (extra) => rec({ timestamp: stamp(), type: 'session_meta', payload: { id: T, ...extra } });
  const cu = (t, ts) => rec({ timestamp: ts || stamp(), type: 'event_msg', payload: { type: 'user_message', message: t } });
  const ca = (t, ts) => rec({ timestamp: ts || stamp(), type: 'event_msg', payload: { type: 'agent_message', message: t } });
  const f1 = path.join(TMP, `rollout-2026-12-28T10-00-00-${T}.jsonl`);
  const f2 = path.join(TMP, `rollout-2026-12-28T10-00-00-${T}_${S}.jsonl`);
  const kept = meta() + cu('OLD codex', stamp(OLD)) + ca('OLD codex answer', stamp(OLD));
  fs.writeFileSync(f1, kept);
  chat('codex', [], { kind: 'codex', file: f1 });
  await maya.shares.share('codex', { person: benId, range: 'now' });
  fs.appendFileSync(f1, cu('codex new') + ca('codex answer'));
  await until(() => words(ben, 'codex') === 'codex new|codex answer');
  const okBefore = words(ben, 'codex');
  fs.writeFileSync(f2, meta({ history_base: { thread_id: T, end_byte_offset: Buffer.byteLength(kept) } }) + cu('codex other way'));
  await indexPrefix(T, { file: f2, segment: S, files: new Map([[T, f1], [S, f2]]) });
  chats.get('codex').file = f2;
  await until(() => words(ben, 'codex').includes('codex other way'));
  check('1.2 Codex, a rewind into a new rollout: only what is new', okBefore === 'codex new|codex answer' && words(ben, 'codex') === 'codex other way|rewound' && !text(ben, 'codex').includes('OLD'), `${okBefore} → ${words(ben, 'codex')}`);
  maya.shares.stopSharing('codex');

  // ---- 1.5 a guest who asks for more ----
  chat('open', [say('open chat')]);
  chat('mine', [say('MINE')]);
  await maya.shares.share('open', { person: benId });
  await maya.shares.share('mine', { person: chloeId });
  await until(() => items(ben, 'open').length && items(chloe, 'mine').length);
  const mineId = maya.shares.of('mine').id;
  const caught = [];
  const take = ben.shared.take.bind(ben.shared);
  ben.shared.take = (p, m) => (caught.push(m), take(p, m));
  const up = ben.people.list[0].id;
  for (const chatId of [mineId, 'mine', '../mine', '']) for (const k of ['chat.watch', 'chat.older']) ben.people.send(up, { k, chat: chatId, rev: 0 });
  await sleep(300); // time for an answer, before leaving would stop it
  ben.people.send(up, { k: 'chat.leave', chat: mineId });
  await sleep(150);
  check('1.5 another person’s chat by its real id, by name, by path: only his own list comes back', caught.length > 0 && caught.every((m) => m.k === 'chat.list' && m.chats.length === 1 && m.chats[0].title === 'open') && items(chloe, 'mine').length === 1 && maya.shares.of('mine').people.length === 1);
  let ended = 0;
  ben.people.on('offline', () => { ended += 1; });
  for (const m of [{ k: 'chat.send', chat: maya.shares.of('open').id, text: 'rm -rf' }, { k: 'chat.watch' }, { k: 'chat.items', chat: 'x' }, { k: 'chat.list', chats: 'x' }]) {
    await until(() => ben.people.online(up));
    ben.people.send(up, m);
    await sleep(120);
  }
  check('1.5 a message for the agent, broken ones: the session ends, nothing is done', ended >= 3 && fs.readFileSync(chats.get('open').file, 'utf8').split('\n').length === 2, `ended ${ended}`);
  ben.shared.take = take;
  await until(() => ben.people.online(up));

  // ---- 1.6 taken out while watching ----
  await maya.shares.share('open', { person: chloeId });
  await until(() => words(chloe, 'open') === 'open chat');
  maya.shares.remove('open', benId);
  more('open', reply('AFTER REMOVE'));
  await until(() => words(chloe, 'open').includes('AFTER REMOVE'));
  await sleep(100);
  check('1.6 Ben is taken out while he watches: it goes from his Real, Chloe goes on', !view(ben, 'open') && (await code(() => ben.shared.messages(`${up}.${maya.shares.of('open').id}`))) === 'not_shared');
  chloe.shared.leave(view(chloe, 'open').id);
  check('1.6 Chloe leaves: nobody sees it, sharing is over', await until(() => !maya.shares.of('open')));

  chat('only', [say('only one')]);
  await maya.shares.share('only', { person: benId });
  await until(() => words(ben, 'only') === 'only one');
  maya.shares.remove('only', benId);
  check('1.6 the only guest is taken out: it goes from his Real too', await until(() => !view(ben, 'only')));

  // ---- 1.7 cuts and restarts ----
  chat('long', Array.from({ length: 450 }, (_, i) => (i % 2 ? reply(`answer ${i}`) : say(`ask ${i}`))));
  await maya.shares.share('long', { person: benId });
  await until(() => items(ben, 'long').length === 200);
  const newest = items(ben, 'long').length === 200 && items(ben, 'long').at(-1).text === 'answer 449';
  for (let i = 0; i < 4 && view(ben, 'long') && ben.shared.messages(view(ben, 'long').id).more; i++) { ben.shared.messages(view(ben, 'long').id, { older: 1 }); await sleep(150); }
  const inOrder = () => items(ben, 'long').filter((i) => i.role !== 'note').map((i) => Number(i.text.split(' ')[1]));
  await until(() => inOrder().length === 450);
  check('1.7 a long chat: the newest 200, older ones when asked, all in order', newest && inOrder().every((x, i) => x === i) && inOrder().length === 450, inOrder().length);
  let i = 450;
  const door = () => maya.people.links.get(benId);
  const send = Object.getPrototypeOf(door()).send;
  for (let round = 0; round < 6; round++) {
    more('long', ...Array.from({ length: 5 }, () => (i++ % 2 ? reply(`answer ${i - 1}`) : say(`ask ${i - 1}`))));
    await sleep(50);
    if (round % 2) relay.kickHost(door().id);
    else [...relay.rooms.get(door().id).clients.values()].forEach((w) => w.terminate());
    more('long', say(`ask ${i++}`));
    await until(() => ben.people.online(up) && maya.people.online(benId), 6000);
  }
  void send;
  await until(() => inOrder().length === i, 8000);
  check('1.7 the connection cut six times while it goes on, from both ends: nothing lost, nothing twice', inOrder().length === i && inOrder().every((x, k) => x === k), `${inOrder().length} of ${i}`);
  ben.stop();
  const files = fs.readdirSync(ben.dir).map((f) => fs.readFileSync(path.join(ben.dir, f), 'utf8')).join('');
  const mayas = fs.readdirSync(maya.dir).map((f) => fs.readFileSync(path.join(maya.dir, f), 'utf8')).join('');
  check('1.7 on the guest’s disk: no words of a chat; on the owner’s, none in what she keeps of sharing', !/ask \d|answer \d|open chat/.test(files) && !/ask \d|answer \d|OLD/.test(mayas) && files.includes('long'));
  ben = real('Ben');
  await until(() => inOrder().length >= 200);
  check('1.7 Ben’s Real restarts: the chat is there again', view(ben, 'long') && inOrder().at(-1) === i - 1);
  // Long words only: short ones turn up in sealed bytes by chance.
  const crowd = relay.stats.seen.map((b) => b.toString('latin1')).join('');
  check('what the relay passed holds no words', !/still here|after clear|after the rewind|from the copy|open chat|chat\.items/.test(crowd));

  // ---- 1.8 a closed Space ----
  const open = async (id, o = {}, extra = {}) => { chat(id, [say(`${id} words`)], extra); return code(() => maya.shares.share(id, { person: benId, ...o })); };
  check('1.8 a Space is open until it is closed', (await open('p1')) === null && await until(() => words(ben, 'p1') === 'p1 words'));
  maya.policy.set('work', false);
  more('p1', reply('AFTER CLOSE'));
  await until(() => !view(ben, 'p1'));
  check('1.8 closing it ends what is open in it, without another word', !view(ben, 'p1') && !maya.shares.of('p1') && !maya.shares.of('long'));
  const { id: waiting } = maya.people.invite(relay.url);
  check('1.8 a new one is refused, for a person and for an invitation', (await open('p2')) === 'sharing_off' && (await open('p3', { person: waiting })) === 'sharing_off' && maya.shares.info('p2').allowed === false);
  const at = (o) => ({ spaceId: 'home', folderSpaceId: 'home', cwd: path.join(HOME, 'home', 'x'), ...o });
  fs.mkdirSync(path.join(HOME, 'home', 'x'), { recursive: true });
  check('1.8 moved out by hand: its folder’s Space still says no; moved in: the Space it is in', (await open('p4', {}, { spaceId: 'home' })) === 'sharing_off' && (await open('p5', {}, at({ spaceId: 'work' }))) === 'sharing_off');
  fs.symlinkSync(WORK, path.join(TMP, 'link'));
  check('1.8 the Space is removed from Real: its folders stay closed, also through a link', (await open('p6', {}, { spaceId: 'other', folderSpaceId: 'other' })) === 'sharing_off' && (await open('p7', {}, { spaceId: 'other', folderSpaceId: 'other', cwd: path.join(TMP, 'link') })) === 'sharing_off');
  check('1.8 an open Space next to it goes on', (await open('p8', {}, at())) === null && await until(() => words(ben, 'p8') === 'p8 words'));
  const no = [at({ spaceId: null }), at({ folderSpaceId: undefined }), at({ spaceId: 'unknown' }), at({ cwd: null }), at({ cwd: '' }), at({ machine: 'abc' })];
  check('1.8 not clear is no: no Space, an unknown one, no folder, another computer’s chat, no chat', no.every((c) => !maya.policy.maySend(c)) && !maya.policy.maySend(null) && maya.policy.maySend(at()));
  // the file of the rule breaks while a chat is shown
  const rule = path.join(maya.dir, 'policy.json');
  const kept8 = fs.readFileSync(rule, 'utf8');
  for (const [name, broken] of [['cut', '{"closed": ['], ['of another shape', '{"closed": {"id": "work"}}'], ['a rule without folders', '{"closed": [{"id": "work"}]}']]) {
    fs.writeFileSync(rule, broken);
    check(`1.8 the rule’s file is ${name}: no to everything`, !maya.policy.maySend(at()));
  }
  more('p8', reply('WHILE BROKEN'));
  await sleep(200);
  check('1.8 … and nothing more goes out', !text(ben, 'p8').includes('WHILE BROKEN') && !maya.shares.of('p8'));
  fs.writeFileSync(rule, kept8);
  // the check itself fails, between two packets
  await open('p9', {}, at());
  await until(() => words(ben, 'p9') === 'p9 words');
  const sent = [];
  const go = maya.people.send.bind(maya.people);
  maya.people.send = (id, m) => (sent.push(m), go(id, m));
  maya.policy.space = () => { if (sent.filter((m) => m.items?.length).length >= 2) throw new Error('boom'); return spaces.get('home'); };
  more('p9', ...Array.from({ length: 40 }, () => reply(`BIG ${'w'.repeat(60000)}`)));
  await until(() => !maya.shares.of('p9'));
  const bigs = sent.filter((m) => m.k === 'chat.items' && m.items.length).length;
  check('1.8 the check throws in the middle of a long answer: the rest does not go', !maya.shares.of('p9') && bigs === 2 && await until(() => !view(ben, 'p9')), `${bigs} packets, then none`);
  maya.policy.space = (id) => spaces.get(id);
  maya.people.send = go;
  // a closed Space's chat sends its report to a shared one
  maya.shares.report('Report: the WORKSECRET plan is ready');
  chat('p10', [say('hi'), say('<pasted_content id="1">\nReport: the WORKSECRET plan\n is ready\n</pasted_content id="1">'), reply('Thanks')], at());
  await maya.shares.share('p10', { person: benId });
  await until(() => items(ben, 'p10').length === 3);
  check('1.8 a closed Space’s report in an open chat: “hidden” in its place', words(ben, 'p10') === 'hi|HIDDEN|Thanks' && !text(ben, 'p10').includes('WORKSECRET'), words(ben, 'p10'));
  maya.policy.set('work', true);
  check('1.8 opened again: sharing works, what was open is not', (await open('p11')) === null && !maya.shares.of('p1'));
  chat('long2', [say('long2 words')]);
  await maya.shares.share('long2', { person: benId });
  await until(() => items(ben, 'long2').length);

  // Real starts, and its list of chats is not read yet
  maya.stop();
  const later = new Map(chats);
  chats.clear();
  maya = real('Maya');
  await until(() => ben.people.online(up));
  await sleep(300);
  const meanwhile = [!!maya.shares.of('long2'), !!view(ben, 'long2')];
  for (const [k, v] of later) chats.set(k, v);
  more('long2', reply('after the start'));
  await until(() => words(ben, 'long2').includes('after the start'));
  check('1.7 Maya’s Real starts and does not know its chats yet: sharing waits, it does not end', meanwhile.every(Boolean) && words(ben, 'long2') === 'long2 words|after the start', `${meanwhile} ${words(ben, 'long2')}`);
  chats.get('p11').status = 'working';
  chats.get('p11').title = 'p11 renamed';
  check('a chat that is not open there: its state and name are right in the list', await until(() => view(ben, 'p11 renamed')?.status === 'working'));
  chats.get('p11').title = 'p11';
  await until(() => view(ben, 'p11'));
  chats.delete('p11');
  await until(() => !maya.shares.of('p11'));
  check('1.7 a chat that stays away is not shared any more', !maya.shares.of('p11') && await until(() => !view(ben, 'p11')));

  // whose computer is it
  maya.stop();
  await until(() => view(ben, 'long2').state === 'owner_offline');
  const theirs = view(ben, 'long2');
  check('Maya’s computer is off: he is told so and keeps what he saw', theirs.state === 'owner_offline' && theirs.until && items(ben, 'long2').length === 2);
  maya = real('Maya');
  await until(() => view(ben, 'long2').state === 'live');
  await relay.close();
  check('no relay: it is his own connection', await until(() => view(ben, 'long2').state === 'you_offline', 6000), view(ben, 'long2').state);
} catch (e) {
  check('the test ran to its end', false, e.stack);
} finally {
  for (const r of all) r.stop();
  await relay.close().catch(() => {});
  fs.rmSync(TMP, { recursive: true, force: true });
}
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
