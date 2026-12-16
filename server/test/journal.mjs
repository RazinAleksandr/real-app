#!/usr/bin/env node
// The journal (lib/journal.js), without a model call: a stand-in `claude` answers the placing call from words in the
// note ("beta" → the beta project, a chat's name → its project, "FAIL" → an error, so the local guess takes over).
// First the Journal class with a stand-in registry, then a server of its own on SMOKE_JOURNAL_PORT (API, events,
// attachments with byte ranges, the orbit CLI). Everything lives in .sandbox/journal; the user's notes, sessions and
// accounts are never touched.
//
//   node test/journal.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = path.dirname(SERVER_DIR);
const SANDBOX = path.join(REPO, '.sandbox', 'journal');
const WORK = path.join(SANDBOX, 'work');
const UNIT_HOME = path.join(SANDBOX, 'unit-home');
const SERVER_HOME = path.join(SANDBOX, 'server-home');
const CTX_FILE = path.join(SANDBOX, 'contexts.json');
const FAKE = path.join(SANDBOX, 'fake-claude.mjs');
const PROMPTS = path.join(SANDBOX, 'prompts.log');
const PORT = Number(process.env.SMOKE_JOURNAL_PORT || 47806);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ids0 = (o) => o.notes.map((n) => n.id);

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
}
async function waitFor(fn, ms, step = 100) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

// ---- sandbox ------------------------------------------------------------------------------------------------------

fs.rmSync(SANDBOX, { recursive: true, force: true });
for (const d of ['alpha', 'beta']) fs.mkdirSync(path.join(WORK, d), { recursive: true });
fs.mkdirSync(UNIT_HOME, { recursive: true });
fs.mkdirSync(SERVER_HOME, { recursive: true });
fs.writeFileSync(CTX_FILE, JSON.stringify({ contexts: { jdemo: { title: 'Journal demo (sandbox)', folders: [WORK] } } }, null, 2));
fs.writeFileSync(FAKE, `#!/usr/bin/env node
// A stand-in claude: only the journal's placing call (-p) answers; everything else fails like /usr/bin/false.
import fs from 'node:fs';
const args = process.argv.slice(2);
if (!args.includes('-p')) process.exit(1);
let prompt = '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(PROMPTS)}, prompt + '\\n=====\\n');
  const note = prompt.slice(prompt.lastIndexOf('\\nNote'));
  if (/FAIL/.test(note)) process.exit(2);
  let out = { spaceId: 'jdemo', projectId: null, confidence: 0.6, reason: 'Belongs to the demo Space' };
  if (/beta/i.test(note)) out = { spaceId: 'jdemo', projectId: 'beta', confidence: 0.9, reason: 'About the beta project' };
  if (/alpha-fix/.test(note)) out = { spaceId: 'jdemo', projectId: 'alpha', confidence: 0.95, reason: 'Continues alpha-fix' };
  if (/nowhere/.test(note)) out = { spaceId: null, projectId: null, confidence: 0.1, reason: 'Fits no Space' };
  process.stdout.write(JSON.stringify({ type: 'result', structured_output: out }));
});
`);
fs.chmodSync(FAKE, 0o755);

// ---- the Journal class --------------------------------------------------------------------------------------------

async function unitChecks() {
  process.env.ORBIT_HOME = UNIT_HOME;
  process.env.ORBIT_CONTEXTS_FILE = CTX_FILE;
  process.env.ORBIT_CLAUDE_BIN = FAKE;
  const { Journal, JOURNAL_DIR } = await import('../lib/journal.js');
  const chat = { id: 'abcd1234-0000-4000-8000-000000000001', short: 'abcd1234', name: 'alpha-fix', spaceId: 'jdemo', projectId: 'alpha', status: 'idle', lastActive: Date.now(), lastPrompt: 'fix the alpha crash', archived: false };
  const registry = {
    list: () => [chat],
    get: (id) => (id === chat.id || id === chat.short ? chat : null),
  };
  const j = new Journal({ registry, config: {} }).load();
  const settled = (id) => waitFor(() => !j.notes.get(id)?.placing && j.notes.get(id), 5000);

  const a = j.create({ text: 'Remember the alpha rollout window', spaceId: 'jdemo', projectId: 'alpha' });
  const md = fs.readFileSync(a.mdPath, 'utf8');
  check('a note with a place: saved as meta.json and note.md, placed by the user', a.placedBy === 'user' && !a.placing && fs.existsSync(path.join(JOURNAL_DIR, a.id, 'meta.json')) && md.includes('Remember the alpha rollout window') && md.includes('Place: Journal demo (sandbox) › alpha'), md.split('\n')[2]);

  const kept = j.create({ text: 'written offline', spaceId: 'jdemo', createdAt: Date.UTC(2026, 0, 2) });
  const future = j.create({ text: 'from the future', spaceId: 'jdemo', createdAt: Date.now() + 86400000 });
  check('createdAt: a phone\'s kept note keeps when it was written; a future time is ignored', kept.createdAt === Date.UTC(2026, 0, 2) && kept.updatedAt > kept.createdAt && future.createdAt <= Date.now(), JSON.stringify({ c: kept.createdAt, f: future.createdAt }));
  j.remove(kept.id);
  j.remove(future.id);

  const b = j.create({ text: 'The beta build needs a changelog' });
  const b2 = await settled(b.id);
  check('no place: placing, then haiku puts it in a project', b.placing === true && b2.spaceId === 'jdemo' && b2.projectId === 'beta' && b2.placedBy === 'auto' && b2.reason === 'About the beta project', JSON.stringify({ p: b.placing, s: b2.spaceId, pr: b2.projectId, by: b2.placedBy }));

  const c = await settled(j.create({ text: 'alpha-fix: try the slower retry', context: { spaceId: 'jdemo' } }).id);
  check('about a chat\'s work → that chat\'s project, never the chat itself', c.spaceId === 'jdemo' && c.projectId === 'alpha' && !('agentId' in c) && !('agentName' in c), JSON.stringify(c).slice(0, 160));
  const prompt = fs.readFileSync(PROMPTS, 'utf8').split('\n=====\n').filter(Boolean).pop();
  check('the placing prompt: Spaces, projects, recent chats as hints of a project\'s work, where the user was; no chat to pick', prompt.includes('- jdemo (Journal demo (sandbox)): alpha, beta') && prompt.includes('jdemo/alpha | alpha-fix |') && prompt.includes('while in Space "jdemo"') && !prompt.includes('id8') && prompt.includes('organised as Space → project.'), prompt.slice(0, 120));
  const viaChat = j.create({ text: 'from the CLI', agentId: chat.short });
  check('a chat given as the place (orbit note --chat) → its project, no chat kept', viaChat.spaceId === 'jdemo' && viaChat.projectId === 'alpha' && viaChat.placedBy === 'user' && !('agentId' in viaChat), JSON.stringify(viaChat).slice(0, 160));
  const guessed = await settled(j.create({ text: 'FAIL: alpha-fix needs a look' }).id);
  check('the local guess: a chat\'s name → its project', guessed.spaceId === 'jdemo' && guessed.projectId === 'alpha' && !('agentId' in guessed), `${guessed.projectId} ${guessed.reason}`);

  const d = await settled(j.create({ text: 'FAIL: the beta flag again' }).id);
  check('haiku fails → the local guess: a project the note names', d.spaceId === 'jdemo' && d.projectId === 'beta' && d.placedBy === 'auto' && d.confidence === 0.4, `${d.spaceId} ${d.projectId} ${d.reason}`);
  const e = await settled(j.create({ text: 'FAIL: buy milk', context: { spaceId: 'jdemo' } }).id);
  check('…else the Space the user was in (General)', e.spaceId === 'jdemo' && e.projectId === null && e.reason === 'Where you were when you wrote it', `${e.spaceId} ${e.reason}`);
  const f = await settled(j.create({ text: 'FAIL: buy milk' }).id);
  check('…else Unsorted', f.spaceId === null && f.placedBy === null && !f.placing, `${f.spaceId} ${f.placedBy}`);
  const g = await settled(j.create({ text: 'Somewhere nowhere' }).id);
  check('haiku says it fits no Space → Unsorted', g.spaceId === null && g.placedBy === null, g.reason);
  const h = j.create({ text: '', context: { spaceId: 'jdemo' } });
  check('no text (attachments to come): where the user was, no model call', h.spaceId === 'jdemo' && !h.placing && h.placedBy === 'auto', `${h.spaceId} ${h.placing}`);

  const moved = j.update(f.id, { spaceId: 'jdemo', projectId: 'alpha' });
  const examples = JSON.parse(fs.readFileSync(path.join(JOURNAL_DIR, 'examples.json'), 'utf8'));
  check('moved by hand: placed by the user, kept as an example', moved.placedBy === 'user' && moved.projectId === 'alpha' && examples.at(-1)?.text === 'FAIL: buy milk' && examples.at(-1)?.projectId === 'alpha', JSON.stringify(examples.at(-1)));
  await settled(j.create({ text: 'one more about beta' }).id);
  const p2 = fs.readFileSync(PROMPTS, 'utf8').split('\n=====\n').filter(Boolean).pop();
  check('the next placing prompt carries the example', p2.includes('Notes the user placed by hand') && p2.includes('"FAIL: buy milk" → jdemo / alpha'), '');
  j.update(a.id, { spaceId: 'jdemo', projectId: 'beta' });
  check('moving a note the user placed adds no example', JSON.parse(fs.readFileSync(path.join(JOURNAL_DIR, 'examples.json'), 'utf8')).length === examples.length, '');
  let bad = null;
  try { j.update(a.id, { spaceId: 'nope' }); } catch (err) { bad = err; }
  check('an unknown Space is refused (400 bad_place)', bad?.status === 400 && bad.body?.error === 'bad_place', bad?.message);

  // attachments
  const body = (buf) => Object.assign(Readable.from([buf]), { headers: { 'content-length': String(buf.length) } });
  await j.addFile(a.id, body(Buffer.from('png-bytes')), 'shot.png');
  const twice = await j.addFile(a.id, body(Buffer.from('png-bytes-2')), 'shot.png');
  const src = path.join(SANDBOX, 'memo.m4a');
  fs.writeFileSync(src, 'audio-bytes');
  const withAudio = j.importFile(a.id, src);
  const names = withAudio.attachments.map((x) => `${x.name}:${x.kind}`).join(',');
  check('attachments: image, the same name again, a file by path (audio)', names === 'shot.png:image,shot-2.png:image,memo.m4a:audio' && twice.attachments[1].path.endsWith(path.join(a.id, 'shot-2.png')), names);
  const md2 = fs.readFileSync(withAudio.mdPath, 'utf8');
  check('note.md lists the attachments by path', md2.includes(`- image: ${path.join(JOURNAL_DIR, a.id, 'shot.png')}`) && md2.includes(`- audio: ${path.join(JOURNAL_DIR, a.id, 'memo.m4a')}`), '');
  // A note for a chat's message, as a file: note.md (written again), or a part of it in excerpts/, by a ~/… path.
  const forWhole = j.forChat(a.id);
  const forPart = j.forChat(a.id, { text: '  alpha rollout  ' });
  const forSame = j.forChat(a.id, { text: 'alpha rollout' });
  const pmd = fs.readFileSync(forPart.path, 'utf8');
  const short = (p) => (p.startsWith(os.homedir() + path.sep) ? '~' + p.slice(os.homedir().length) : p);
  check('for a chat: the note as note.md, a selection as excerpts/<hash>.md (the same words, the same file), each by ~/…',
    forWhole.path === withAudio.mdPath && !forWhole.excerpt && forWhole.chatPath === short(forWhole.path) && forPart.excerpt &&
    path.dirname(forPart.path) === path.join(JOURNAL_DIR, a.id, 'excerpts') && forSame.path === forPart.path && forPart.chatPath === short(forPart.path) &&
    pmd.includes('\n\nalpha rollout\n') && pmd.includes(`The whole note: ${withAudio.mdPath}`) && pmd.includes('Place: Journal demo (sandbox) › beta'), pmd.split('\n')[0]);
  let noWords = null;
  try { j.forChat(a.id, { text: '  ' }); } catch (err) { noWords = err; }
  check('for a chat: an empty selection → 400 empty_excerpt', noWords?.status === 400 && noWords.body?.error === 'empty_excerpt', noWords?.message);
  const clash = j.attach(a.id, j.freeName(j.notes.get(a.id), 'excerpts'), 1);
  check('an attachment named excerpts does not take the excerpts folder', clash.attachments.at(-1).name === 'excerpts-2', clash.attachments.at(-1).name);
  j.removeFile(a.id, 'excerpts-2');
  const without = j.removeFile(a.id, 'shot-2.png');
  check('an attachment removed', without.attachments.length === 2 && !fs.existsSync(path.join(JOURNAL_DIR, a.id, 'shot-2.png')), without.attachments.length);
  let empty = null;
  try { await j.addFile(a.id, body(Buffer.alloc(0)), 'x.png'); } catch (err) { empty = err; }
  // A file sent again: the page did not hear the answer, or was loaded again while the first was still coming in.
  const [k1, k2] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  const held = j.create({ text: 'files sent twice', spaceId: 'jdemo' });
  await j.addFile(held.id, body(Buffer.from('one')), 'photo.png', k1);
  const againOne = await j.addFile(held.id, body(Buffer.from('one')), 'photo.png', k1);
  await Promise.all([j.addFile(held.id, body(Buffer.from('two!')), 'photo.png', k2), j.addFile(held.id, body(Buffer.from('two!')), 'photo.png', k2), j.addFile(held.id, body(Buffer.from('three')), 'photo.png')]);
  j.importFile(held.id, src, 'finder-drop-1');
  const onceEach = j.importFile(held.id, src, 'finder-drop-1').attachments.map((f) => `${f.name}:${f.size}`);
  const onDisk = onceEach.every((x) => fs.statSync(path.join(JOURNAL_DIR, held.id, x.split(':')[0])).size === Number(x.split(':')[1]));
  check('a file sent again with its key is attached once, also while the first one is coming in; files of one name at once keep their own bytes',
    againOne.attachments.length === 1 && [...onceEach].sort().join() === 'memo.m4a:11,photo-2.png:4,photo-3.png:5,photo.png:3' && onDisk, onceEach.join());
  let late = null;
  const coming = j.addFile(held.id, body(Buffer.from('late')), 'late.png').catch((err) => { late = err; });
  j.remove(held.id);
  await coming;
  check('a note deleted while its file comes in: 404, and neither the file nor its folder is left',
    late?.status === 404 && !fs.existsSync(path.join(JOURNAL_DIR, held.id)) && !fs.readdirSync(path.join(JOURNAL_DIR, '.parts')).length, late?.message);
  check('an empty upload is refused, nothing left behind', empty?.status === 400 && !fs.existsSync(path.join(JOURNAL_DIR, a.id, 'x.png')), empty?.message);

  // Words kept from a chat: a replayed phone save keeps one note; Add to Chat offers the chat it quotes and remembers
  // where the note went.
  const source = { agentId: chat.id, messageId: 'm99.1', role: 'assistant', quote: 'Keep both\nlines.' };
  const entry = j.create({ id: '00000000-0000-4000-8000-000000000022', source, text: source.quote, spaceId: 'jdemo', projectId: 'alpha' });
  check('a replay preserves the offline ID, original quote and edits', j.update(entry.id, { title: 'Edited' }).source.quote === source.quote && j.create({ id: entry.id }).title === 'Edited');
  const loose = j.create({ source: { agentId: chat.id, quote: 'From the terminal' }, spaceId: 'jdemo', projectId: 'alpha' });
  const qmd = fs.readFileSync(loose.mdPath, 'utf8');
  check('words from a terminal (no message id) are a quote too, in note.md and the search', loose.source.quote === 'From the terminal' && !('messageId' in loose.source) &&
    qmd.includes('Quoted from a chat:\n> From the terminal') && ids0(j.list({ q: 'from the terminal' })).includes(loose.id), qmd.split('\n').slice(-4).join(' | '));
  let badQuote = null;
  try { j.create({ source: { agentId: chat.id, quote: '  ' } }); } catch (e) { badQuote = e; }
  check('a quote without words → 400 bad_source', badQuote?.status === 400 && badQuote.body?.error === 'bad_source', badQuote?.message);
  j.remove(loose.id);
  const { JournalWork } = await import('../lib/journal-work.js');
  const work = new JournalWork(j);
  check('Add to Chat: the chat the note quotes comes first', work.plan(entry.id).matches.join() === chat.id);
  const alternate = { ...chat, id: 'alternate' };
  const withoutSource = j.create({ text: 'alpha fix', spaceId: 'jdemo', projectId: 'alpha' });
  const unrelated = j.create({ text: 'Microphone calibration', spaceId: 'jdemo', projectId: 'alpha' });
  const list = registry.list;
  registry.list = () => [chat, alternate, { ...chat, id: 'wrong-project', projectId: 'beta' }];
  check('Add to Chat: a tie offers both project chats; a new topic none', work.plan(withoutSource.id).matches.length === 2 && !work.plan(unrelated.id).matches.length);
  registry.list = list;
  j.remove(withoutSource.id);
  j.remove(unrelated.id);
  let badChat = null;
  try { work.handoff(entry.id, 'no-such-chat'); } catch (e) { badChat = e; }
  const handed = work.handoff(entry.id, chat.id);
  check('Add to Chat: the note remembers the chat it went to (an unknown chat → 400 bad_chat)', badChat?.status === 400 && badChat.body?.error === 'bad_chat' &&
    handed.work.agentId === chat.id && Number.isFinite(handed.work.at), JSON.stringify(handed.work));
  work.rename(chat.id, 'final-chat');
  const loaded = new Journal({ registry, config: {} }).load().require(entry.id);
  check('a renamed chat: the quote and the handoff follow it, also after a reload', loaded.source.agentId === 'final-chat' && loaded.source.messageId === 'm99.1' && loaded.work.agentId === 'final-chat');
  j.remove(entry.id);

  // Remind Me: a time on the note; when it comes, the note is announced once ('reminder') and stays due until Done.
  const fired = [];
  j.on('reminder', (n) => fired.push(n.id));
  const later = Date.now() + 3600_000;
  const r1 = j.create({ text: 'Ask the lab about the A100', spaceId: 'jdemo', projectId: 'alpha', remindAt: later });
  let badRemind = null;
  try { j.update(r1.id, { remindAt: 'tomorrow' }); } catch (e) { badRemind = e; }
  check('a reminder is kept on the note; a time that is not one → 400 bad_reminder', r1.remindAt === later && badRemind?.status === 400 && badRemind.body?.error === 'bad_reminder', badRemind?.message);
  j.startReminders();
  check('a reminder still to come is not announced', j.fireReminders() === 0 && !fired.length);
  const past = Date.now() - 1000;
  j.update(r1.id, { remindAt: past });
  await waitFor(() => fired.length, 2000, 20);
  const r2 = j.require(r1.id);
  check('a reminder that came: announced once, marked reminded, still on the note (due)', fired.join() === r1.id && r2.reminded === past && r2.remindAt === past && j.fireReminders() === 0, fired.join());
  const r3 = j.update(r1.id, { remindAt: Date.now() + 60_000 });
  check('Later: a new time, not reminded yet', r3.remindAt > Date.now() && !('reminded' in r3));
  const r4 = j.update(r1.id, { remindAt: null });
  check('Done: the reminder is off the note', !('remindAt' in r4) && !('reminded' in r4));
  j.stopReminders();
  const missedMeta = path.join(JOURNAL_DIR, r1.id, 'meta.json');
  fs.writeFileSync(missedMeta, JSON.stringify({ ...JSON.parse(fs.readFileSync(missedMeta, 'utf8')), remindAt: past }));
  const woke = new Journal({ registry, config: {} }).load();
  const missed = [];
  woke.on('reminder', (n) => missed.push(n.id));
  woke.startReminders();
  await waitFor(() => missed.length, 2000, 20);
  woke.stopReminders();
  check('a reminder that came while Real was off is announced when it starts', missed.join() === r1.id && woke.require(r1.id).reminded === past, missed.join());
  j.remove(r1.id);

  // lists
  const ids = ids0;
  const all = j.list();
  check('list: newest first', all.notes[0].createdAt >= all.notes.at(-1).createdAt && all.total === j.notes.size, all.total);
  check('list by project, by chat (its project\'s notes), General, Unsorted', ids(j.list({ spaceId: 'jdemo', projectId: 'alpha' })).includes(f.id) && ids(j.list({ agentId: chat.short })).join() === ids(j.list({ spaceId: 'jdemo', projectId: 'alpha' })).join() && ids(j.list({ agentId: chat.short })).includes(c.id) &&
    ids(j.list({ spaceId: 'jdemo', projectId: 'general' })).includes(e.id) && ids(j.list({ spaceId: 'unsorted' })).includes(g.id), '');
  check('list by folder (cwd of a project) and by text', ids(j.list({ cwd: path.join(WORK, 'beta') })).includes(b.id) && !ids(j.list({ cwd: path.join(WORK, 'beta') })).includes(f.id) &&
    ids(j.list({ q: 'CHANGELOG' })).join() === b.id, '');

  j.remove(g.id);
  check('a note removed with its folder', !j.notes.has(g.id) && !fs.existsSync(path.join(JOURNAL_DIR, g.id)), '');
  const meta = path.join(JOURNAL_DIR, h.id, 'meta.json');
  fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), placing: true }));
  const oldMeta = path.join(JOURNAL_DIR, c.id, 'meta.json');
  fs.writeFileSync(oldMeta, JSON.stringify({ ...JSON.parse(fs.readFileSync(oldMeta, 'utf8')), agentId: chat.id, agentName: 'alpha-fix' }));
  const again = new Journal({ registry, config: {} }).load();
  const old = again.view(again.notes.get(c.id));
  check('loaded again from disk: every note, a cut-short placing no longer pending', again.notes.size === j.notes.size && again.notes.get(h.id).placing === false && again.examples.length === examples.length, again.notes.size);
  check('a note kept in a chat before: in that chat\'s project now, the chat dropped', old.projectId === 'alpha' && !('agentId' in old) && !('agentName' in old), JSON.stringify(old).slice(0, 160));
  // Written in a Space's journal: in that Space at once, then its project; never another Space.
  const w1 = j.create({ text: 'The beta deploy needs a rollback plan', within: 'jdemo' });
  const w2 = await settled(w1.id);
  const wp = fs.readFileSync(PROMPTS, 'utf8').split('\n=====\n').filter(Boolean).pop();
  check('within a Space: in it while placing, then its project', w1.placing === true && w1.spaceId === 'jdemo' && w2.projectId === 'beta' && w2.placedBy === 'auto' && wp.includes('journal of Space "jdemo"'), JSON.stringify({ p: w1.placing, s: w1.spaceId, pr: w2.projectId }));
  const w3 = await settled(j.create({ text: 'nowhere to be found', within: 'jdemo' }).id);
  check('within a Space: haiku finds no place → that Space\'s General, not Unsorted', w3.spaceId === 'jdemo' && w3.projectId === null && w3.placedBy === 'auto', `${w3.spaceId} ${w3.reason}`);
  const w4 = await settled(j.create({ text: 'FAIL nowhere', within: 'jdemo' }).id);
  check('within a Space, haiku fails → its General', w4.spaceId === 'jdemo' && w4.projectId === null, `${w4.spaceId} ${w4.reason}`);
  let wbad = null;
  try { j.create({ text: 'x', within: 'no-such-space' }); } catch (e) { wbad = e; }
  check('within an unknown Space → 400 bad_place', wbad?.status === 400 && wbad.body?.error === 'bad_place', wbad?.message);
  // A title: kept, changed, in note.md and the search; a note with only a title is placed by it.
  const t1 = await settled(j.create({ title: '  Beta launch  ', text: '' }).id);
  const tmd = fs.readFileSync(j.view(t1).mdPath, 'utf8');
  check('a title alone: kept (trimmed), in note.md, placed by it', t1.title === 'Beta launch' && tmd.startsWith('# Beta launch\n\nJournal note · ') && t1.projectId === 'beta' && t1.placedBy === 'auto', `${t1.title} ${t1.projectId}`);
  const t2 = j.update(t1.id, { title: 'Beta launch notes' });
  check('a title changed; found by a search for it', t2.title === 'Beta launch notes' && ids(j.list({ q: 'launch notes' })).includes(t1.id) && j.view(a).title === '', t2.title);
  let tbad = null;
  try { j.create({ title: 'x'.repeat(501) }); } catch (e) { tbad = e; }
  check('a title over 500 characters → 413', tbad?.status === 413, tbad?.message);
  const off = new Journal({ registry, config: { classifyNotes: false } }).load();
  const quiet = off.create({ text: 'beta beta' });
  check('classifyNotes: false → nothing placed automatically', quiet.placing === false && quiet.spaceId === null, '');
  const { JournalVoice } = await import('../lib/journal-voice.js');
  const voiceJournal = new Journal({ registry, config: { classifyNotes: false } });
  const recording = voiceJournal.create({ title: 'Field memo', spaceId: 'jdemo', projectId: 'alpha' });
  const dir = path.join(WORK, 'alpha');
  execFileSync('git', ['init', '-q'], {cwd: dir});
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs/invoice.pdf'), 'project version one');
  fs.writeFileSync(path.join(WORK, 'beta/invoice.pdf'), 'other project');
  fs.symlinkSync(path.join(WORK, 'beta/invoice.pdf'), path.join(dir, 'outside-invoice.pdf'));
  await voiceJournal.addFile(recording.id, body(Buffer.from('included')), 'receipt.pdf');
  let recognitions = 0, drafts = 0;
  const engine = new JournalVoice(voiceJournal, {
    recognize: async () => { recognitions++; return [{ start: 0, end: 4, text: 'Attach the invoice PDF.' }, { start: 5, end: 8, text: 'Water the seedlings tomorrow.' }]; },
    draft: async () => {
      if (++drafts === 1) throw Error('Agent offline');
      return { title: 'Invoice and seedlings', entries: [{ first: 0, last: 0, topic: 'Billing', title: 'Check invoice', text: 'Review the invoice.', requestedFiles: ['invoice.pdf'], files: ['receipt.pdf', 'invented.pdf'] },
        { first: 1, last: 1, topic: 'Garden', title: 'Water seedlings', text: 'Water them tomorrow.', files: [] }] };
    },
    excerpt: async (_source, dest, start, end) => fs.writeFileSync(dest, `audio ${start} to ${end}`),
  });
  const voice = () => voiceJournal.require(recording.id).attachments.find((f) => f.name === 'memo.wav').voice;
  await voiceJournal.addFile(recording.id, body(Buffer.from('audio')), 'memo.wav');
  await engine.queue;
  check('voice: search the original transcript even if the drafting agent fails', voice().status === 'error' && voiceJournal.list({q:'seedlings tomorrow'}).notes.some((n) => n.id === recording.id));
  engine.start(recording.id, 'memo.wav');
  await engine.queue;
  const [bill, garden] = voice().entries;
  check('voice: retry reuses transcription; only existing attachments and matching files in this project are suggested',
    recognitions === 1 && drafts === 2 && bill.files.join() === 'receipt.pdf' && bill.projectFiles.join() === 'docs/invoice.pdf' && !garden.projectFiles.length);
  const accept = (choice) => engine.accept(recording.id, 'memo.wav', [choice]);
  let badSelection;
  try { await accept({...bill, selectedProjectFiles:['../beta/invoice.pdf']}); } catch (e) { badSelection = e; }
  check('voice: reject project paths outside the reviewed suggestions', badSelection?.status === 400 && !voiceJournal.notes.has(bill.id));
  fs.renameSync(path.join(dir, 'docs/invoice.pdf'), path.join(dir, 'docs/original'));
  fs.symlinkSync(path.join(WORK, 'beta/invoice.pdf'), path.join(dir, 'docs/invoice.pdf'));
  let stale;
  try { await accept({...bill, selectedProjectFiles:['docs/invoice.pdf']}); } catch (e) { stale = e; }
  check('voice: a suggested file replaced by a link cannot be copied', stale?.status === 409 && !voiceJournal.notes.has(bill.id));
  fs.unlinkSync(path.join(dir, 'docs/invoice.pdf'));
  fs.renameSync(path.join(dir, 'docs/original'), path.join(dir, 'docs/invoice.pdf'));
  const selected = {...bill, title: 'Edited billing headline', selectedProjectFiles:['docs/invoice.pdf']};
  await accept(selected);
  await accept(selected);
  fs.writeFileSync(path.join(dir, 'docs/invoice.pdf'), 'project version two');
  const split = voiceJournal.require(bill.id);
  check('voice: keep the original and the reviewed entry with its exact clip and independent file snapshot',
    voiceJournal.notes.has(recording.id) && !voiceJournal.notes.has(garden.id) && split.title === selected.title && split.topic === 'Billing' &&
    split.recording.noteId === recording.id && split.recording.quote === 'Attach the invoice PDF.' && split.projectId === 'alpha' &&
    fs.readFileSync(voiceJournal.filePath(bill.id, 'excerpt.m4a').file, 'utf8') === 'audio 0 to 4' && fs.readFileSync(voiceJournal.filePath(bill.id, 'invoice.pdf').file, 'utf8') === 'project version one');
  const memo = voiceJournal.require(recording.id).attachments.find((f) => f.name === 'memo.wav');
  const savedAt = Date.now() - 2 * 3600e3;
  memo.addedAt = savedAt; // recorded two hours ago, split now
  await accept(garden);
  const gardenAt = voiceJournal.require(garden.id).createdAt;
  check('voice: a split idea keeps when it was said (the recording\'s time, and 5 s into the 8 s memo), not when it was split',
    Math.abs(gardenAt - (savedAt - 8000 + 5000)) < 1000, new Date(gardenAt).toISOString());
  check('voice: a later topic gets only its passage and confirmed files', voiceJournal.require(garden.id).attachments.length === 1 && voice().entries.every((e) => e.saved) &&
    fs.readFileSync(voiceJournal.filePath(garden.id, 'excerpt.m4a').file, 'utf8') === 'audio 5 to 8');

  // A recording in a blank note: its ideas are offered (the note takes the first); one idea fills the note in.
  const recordInBlank = async (file = 'ideas.wav', extra = {}) => {
    const n = voiceJournal.create({ spaceId: 'jdemo', projectId: 'alpha', ...extra });
    await voiceJournal.addFile(n.id, body(Buffer.from('audio')), file);
    await engine.queue;
    return voiceJournal.require(n.id);
  };
  const ideasOf = (n) => n.attachments.find((f) => f.voice).voice;
  const total = voiceJournal.notes.size;
  const first = await recordInBlank();
  const offer = ideasOf(first);
  check('a blank note: two ideas are offered, not split by themselves; the note takes the first', voiceJournal.notes.size === total + 1 && offer.status === 'ready' &&
    offer.entries.length === 2 && offer.entries[0].id === first.id && !offer.entries.some((e) => e.saved) && !first.title, JSON.stringify(offer.entries.map((e) => e.id === first.id)));
  check('the file the speaker asked for is found in the project (attached when the idea is saved)', offer.entries[0].spokenFiles.join() === 'docs/invoice.pdf' && !offer.entries[1].spokenFiles.length);
  await engine.accept(first.id, 'ideas.wav', offer.entries);
  const filled = voiceJournal.require(first.id);
  const second = voiceJournal.require(offer.entries[1].id);
  check('Split: the note becomes the first idea with its file; the second is a new note with its own clip; the offer is answered',
    filled.title === 'Check invoice' && filled.attachments.some((f) => f.projectPath === 'docs/invoice.pdf') && !filled.attachments.some((f) => f.excerpt) &&
    second.recording.noteId === first.id && second.attachments.length === 1 && second.attachments[0].excerpt && ideasOf(filled).kept === true &&
    ideasOf(filled).entries.every((e) => e.saved), JSON.stringify(filled.attachments.map((f) => f.name)));
  const keepOne = await recordInBlank('keep.wav');
  const keptOne = await engine.keep(keepOne.id, 'keep.wav');
  check('Keep One Note: a blank note takes every idea\'s words; no new notes', keptOne.title === 'Invoice and seedlings' && keptOne.text === 'Review the invoice.\n\nWater them tomorrow.' &&
    !voiceJournal.notes.has(ideasOf(keptOne).entries[1].id) && ideasOf(keptOne).kept === true, `${keptOne.title} | ${keptOne.text}`);
  const written = await recordInBlank('written.wav', { text: 'My own words' });
  check('a note with words keeps them: the ideas are only offered as new notes', ideasOf(written).entries.every((e) => e.id !== written.id) && written.text === 'My own words');
  fs.writeFileSync(path.join(dir, 'invoice.pdf'), 'another invoice');
  const ambiguous = await recordInBlank('ambiguous.wav');
  await engine.accept(ambiguous.id, 'ambiguous.wav', ideasOf(ambiguous).entries);
  const amb = voiceJournal.require(ambiguous.id);
  check('two files with the asked-for name stay suggestions', amb.suggestedFiles.paths.length === 2 && !amb.attachments.some((f) => f.projectPath));
  engine.attachSuggested(ambiguous.id, 'invoice.pdf');
  engine.attachSuggested(ambiguous.id, 'invoice.pdf');
  check('confirming a suggested file twice attaches one copy', voiceJournal.require(ambiguous.id).attachments.filter((f) => f.projectPath === 'invoice.pdf').length === 1);
  const { projectIndex, requestedProjectFiles } = await import('../lib/voice-files.js');
  fs.writeFileSync(path.join(dir, 'Makefile'), 'all:');
  const index = await projectIndex(amb);
  const requested = requestedProjectFiles(index, ['Makefile', 'invoice'], 'Attach the Makefile and the invoice.');
  check('an exact extensionless filename attaches; an incomplete name asks which of the matching files', requested.exact.join() === 'Makefile' &&
    requested.suggestions.includes('invoice.pdf') && requested.suggestions.includes('docs/invoice.pdf'));
  const oldDraft = engine.draft;
  engine.draft = async () => ({ title: 'Billing', entries: [{first: 0, last: 1, title: 'Billing', topic: 'Invoice', text: 'Read the invoice.', files: []}] });
  const beforeSingle = voiceJournal.notes.size;
  const single = await recordInBlank('single.wav');
  check('one idea fills the blank note in, keeps its recording; a mention alone never attaches a project file', voiceJournal.notes.size === beforeSingle + 1 &&
    single.title === 'Billing' && single.topic === 'Invoice' && single.attachments.length === 1 && single.attachments[0].kind === 'audio' && ideasOf(single).status === 'ready');
  engine.draft = oldDraft;
  const excerpt = engine.excerpt;
  engine.excerpt = async () => { throw Error('Audio encoder unavailable'); };
  const partial = await recordInBlank('partial.wav');
  const retryIds = ideasOf(partial).entries.map((e) => e.id);
  let splitError = null;
  try { await engine.accept(partial.id, 'partial.wav', ideasOf(partial).entries); } catch (e) { splitError = e; }
  const beforeRetry = voiceJournal.notes.size;
  engine.excerpt = excerpt;
  await engine.accept(partial.id, 'partial.wav', ideasOf(voiceJournal.require(partial.id)).entries);
  const resumed = ideasOf(voiceJournal.require(partial.id));
  check('Split again after a failure finishes the rest with the same ideas', splitError && resumed.entries[0].saved && resumed.entries.every((e, i) => e.saved && e.id === retryIds[i]) &&
    voiceJournal.notes.size === beforeRetry + 1, splitError?.message);

  // Stop: transcribing stops, the recording stays; Transcribe starts again.
  let heard, release;
  const listening = new Promise((resolve) => { heard = resolve; });
  const hold = new Promise((resolve) => { release = resolve; });
  const recognize = engine.recognize;
  engine.recognize = async (file, signal) => { heard(signal); await hold; return recognize(file, signal); };
  const slow = voiceJournal.create({ title: 'Slow memo', spaceId: 'jdemo', projectId: 'alpha' });
  await voiceJournal.addFile(slow.id, body(Buffer.from('audio')), 'slow.wav');
  const jobSignal = await listening;
  const stopped = engine.stop(slow.id, 'slow.wav');
  release();
  await engine.queue;
  check('Stop: the job is aborted, the recording stays, not transcribed', jobSignal.aborted && ideasOf(stopped).status === 'stopped' &&
    ideasOf(voiceJournal.require(slow.id)).status === 'stopped' && voiceJournal.require(slow.id).attachments.length === 1);
  engine.recognize = recognize;
  engine.start(slow.id, 'slow.wav');
  await engine.queue;
  check('Transcribe after Stop: heard and its ideas offered', ideasOf(voiceJournal.require(slow.id)).status === 'ready' && ideasOf(voiceJournal.require(slow.id)).entries.length === 2);

  // What the speaker asked to attach: found by name in the project, the Desktop, Downloads, Documents or among the newest
  // screenshots; attached, offered or missing, as the note shows it; the user swaps, adds or dismisses in one tap.
  const HOME_DIR = path.join(SANDBOX, 'home');
  // os.homedir() reads HOME on macOS and Linux, USERPROFILE on Windows.
  const realHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = HOME_DIR;
  process.env.ORBIT_NO_SCREENCAPTURE_PREFS = '1';
  for (const d of ['Desktop', 'Downloads', 'Documents']) fs.mkdirSync(path.join(HOME_DIR, d), { recursive: true });
  const older = path.join(HOME_DIR, 'Desktop', 'Screenshot 2026-12-14 at 10.00.00.png');
  const newer = path.join(HOME_DIR, 'Desktop', 'Screenshot 2026-12-14 at 10.05.00.png');
  fs.writeFileSync(older, 'older shot');
  fs.writeFileSync(newer, 'newer shot');
  fs.utimesSync(older, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  fs.utimesSync(newer, new Date(Date.now() - 1000), new Date(Date.now() - 1000)); // before the recording, not in the same millisecond
  // taken after the recording (a transcription may run later): offered, not attached
  const afterRecording = path.join(HOME_DIR, 'Desktop', 'Screenshot 2026-12-14 at 10.20.00.png');
  fs.writeFileSync(afterRecording, 'later shot');
  fs.utimesSync(afterRecording, new Date(Date.now() + 10 * 60_000), new Date(Date.now() + 10 * 60_000));
  fs.writeFileSync(path.join(HOME_DIR, 'Downloads', 'invoice.txt'), 'invoice from downloads');
  fs.writeFileSync(path.join(HOME_DIR, 'Documents', 'budget-2026.xlsx'), 'budget');
  fs.writeFileSync(path.join(WORK, 'outside.txt'), 'outside');
  fs.symlinkSync(path.join(WORK, 'outside.txt'), path.join(HOME_DIR, 'Downloads', 'secret-link.txt'));
  const asked = 'Note the lab budget. Attach invoice.txt, quarterly-report.pdf, the budget sheet, secret-link.txt and the screenshot from my desktop.';
  engine.recognize = async () => [{ start: 0, end: 6, text: asked }];
  engine.draft = async () => ({ title: 'Lab budget', entries: [{ first: 0, last: 0, title: 'Lab budget', topic: 'Budget', text: 'Note the lab budget.', files: [],
    requestedFiles: ['invoice.txt', 'quarterly-report.pdf', 'budget sheet', 'secret-link.txt', 'ghost.txt'], requestedScreenshots: 1 }] });
  const budget = await recordInBlank('budget.wav');
  const req = (said) => voiceJournal.require(budget.id).fileRequests.find((r) => r.said === said);
  const content = (name) => fs.readFileSync(voiceJournal.filePath(budget.id, name).file, 'utf8');
  check('requests: a name found once is attached (Downloads), the newest screenshot taken by the end of the recording is attached with the others to swap to',
    req('invoice.txt')?.status === 'attached' && content(req('invoice.txt').attached) === 'invoice from downloads' &&
    req('screenshot')?.status === 'attached' && content(req('screenshot').attached) === 'newer shot' &&
    req('screenshot').candidates.map((c) => c.name.slice(-12)).join() === '10.05.00.png,10.00.00.png,10.20.00.png',
    JSON.stringify(voiceJournal.require(budget.id).fileRequests?.map((r) => [r.said, r.status, r.attached])));
  check('requests: a near name waits for a tap, a name found nowhere and a link out of the folder are missing, a name not said is not a request',
    req('budget sheet')?.status === 'choose' && !req('budget sheet').attached && req('budget sheet').candidates[0].name === 'budget-2026.xlsx' &&
    req('quarterly-report.pdf')?.status === 'missing' && req('secret-link.txt')?.status === 'missing' && !req('ghost.txt'));
  const shown = JSON.stringify(voiceJournal.view(voiceJournal.require(budget.id)).fileRequests);
  check('requests: the API shows where a file is, never a path outside the project', !shown.includes(HOME_DIR) && shown.includes('"where":"Desktop"'), shown.slice(0, 200));
  const firstShot = req('screenshot').attached;
  await engine.answerRequest(budget.id, req('screenshot').id, { pick: 1 });
  check('requests: another screenshot swaps in, the first one leaves the note', content(req('screenshot').attached) === 'older shot' &&
    !voiceJournal.require(budget.id).attachments.some((f) => f.name === firstShot) && !fs.existsSync(voiceJournal.filePath(budget.id, req('screenshot').attached).file.replace(req('screenshot').attached, firstShot)));
  await engine.answerRequest(budget.id, req('budget sheet').id, { pick: 0 });
  await voiceJournal.addFile(budget.id, body(Buffer.from('my report')), 'report.pdf');
  await engine.answerRequest(budget.id, req('quarterly-report.pdf').id, { attachment: 'report.pdf' });
  const invoiceFile = req('invoice.txt').attached;
  await engine.answerRequest(budget.id, req('invoice.txt').id, { dismiss: true });
  check('requests: a near match picked, a file the user added answers a missing one, Dismiss removes the file it attached',
    req('budget sheet').status === 'attached' && content(req('budget sheet').attached) === 'budget' && req('quarterly-report.pdf').attached === 'report.pdf' &&
    req('invoice.txt').status === 'dismissed' && !voiceJournal.require(budget.id).attachments.some((f) => f.name === invoiceFile));
  voiceJournal.removeFile(budget.id, req('screenshot').attached);
  let badPick = null, gone = null;
  try { await engine.answerRequest(budget.id, req('budget sheet').id, { pick: 9 }); } catch (e) { badPick = e; }
  try { await engine.answerRequest(budget.id, 'nope', { dismiss: true }); } catch (e) { gone = e; }
  const { copyUserFile } = await import('../lib/voice-requests.js');
  const outside = await copyUserFile('/etc/hosts', path.join(SANDBOX, 'hosts-copy'));
  const viaLink = await copyUserFile(path.join(HOME_DIR, 'Downloads', 'secret-link.txt'), path.join(SANDBOX, 'link-copy'));
  check('requests: removing an asked-for file dismisses it; a file not found for it, an unknown request, a path outside the folders or a link are refused',
    req('screenshot').status === 'dismissed' && badPick?.status === 400 && gone?.status === 404 && outside === null && viaLink === null && !fs.existsSync(path.join(SANDBOX, 'hosts-copy')));
  engine.recognize = recognize;
  engine.draft = oldDraft;
  for (const [k, v] of Object.entries(realHome)) if (v === undefined) delete process.env[k]; else process.env[k] = v;

  // Ideas recorded with the old Record button: a note like the others; a recording it was cancelling is kept, stopped.
  const legacy = voiceJournal.create({ spaceId: 'jdemo', projectId: 'alpha' });
  await voiceJournal.addFile(legacy.id, body(Buffer.from('audio')), 'old.wav');
  await engine.queue;
  const legacyMeta = path.join(JOURNAL_DIR, legacy.id, 'meta.json');
  const lm = JSON.parse(fs.readFileSync(legacyMeta, 'utf8'));
  lm.dictation = true;
  lm.dictationContext = { spaceId: 'jdemo', within: null };
  lm.attachments[0].voice.status = 'cancelling';
  fs.writeFileSync(legacyMeta, JSON.stringify(lm));
  const reloaded = new Journal({ registry, config: { classifyNotes: false } }).load();
  new JournalVoice(reloaded, { recognize: async () => [], draft: async () => [], excerpt: async () => {} });
  const migrated = reloaded.require(legacy.id);
  check('an old dictation loads as a note; its cancelled recording stays, stopped', !('dictation' in migrated) && !('dictationContext' in migrated) &&
    migrated.placeLater?.spaceId === 'jdemo' && migrated.attachments[0].voice.status === 'stopped', JSON.stringify(migrated).slice(0, 200));
}

// ---- the server ---------------------------------------------------------------------------------------------------

let server;
async function api(method, p, body, headers = {}) {
  const res = await fetch(BASE + p, { method, headers: body && !(body instanceof Buffer) ? { 'content-type': 'application/json', ...headers } : headers, body: body instanceof Buffer ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

// The test server, with these "features" in config.json, or none.
async function startServer(features) {
  fs.writeFileSync(path.join(SERVER_HOME, 'config.json'), JSON.stringify({ port: PORT, remote: { enabled: false }, ...(features && { features }) }));
  const log = fs.openSync(path.join(SANDBOX, 'server.log'), 'a');
  const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, ORBIT_HOME: SERVER_HOME, ORBIT_CONTEXTS_FILE: CTX_FILE, ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: FAKE, ORBIT_CODEX_BIN: '/usr/bin/false' },
    stdio: ['ignore', log, log],
  });
  if (!(await waitFor(async () => (await api('GET', '/api/health').catch(() => ({}))).status === 200, 10000, 200))) throw new Error('server did not start');
}

async function stopServer() {
  const exited = new Promise((resolve) => server.once('exit', resolve));
  server.kill('SIGTERM');
  await exited;
  server = null;
}

async function serverChecks() {
  await startServer();
  const fresh = await api('GET', '/api/health');
  check('a new install has every feature: /api/health features { journalActions, sessionSearch, proactive } are true',
    ['journalActions', 'sessionSearch', 'proactive'].every((k) => fresh.data.features?.[k] === true), JSON.stringify(fresh.data.features));
  await stopServer();
  await startServer({ journalActions: false, sessionSearch: false });
  // Turned off in config.json: the health payload says so, their routes are not there,
  // and an entry saved with a quotation while they were on still opens as a note.
  const health = await api('GET', '/api/health');
  check('turned off in config.json: /api/health features { journalActions: false, sessionSearch: false }',
    health.data.features?.journalActions === false && health.data.features?.sessionSearch === false, JSON.stringify(health.data.features));
  const quoted = await api('POST', '/api/notes', { text: 'Keep this', spaceId: 'jdemo', projectId: 'alpha',
    source: { agentId: 'some-chat', messageId: 'm1', role: 'assistant', quote: 'Keep this' } });
  const off = await Promise.all([
    api('GET', `/api/notes/${quoted.data.id}/work`), api('POST', `/api/notes/${quoted.data.id}/work`, { agentId: 'some-chat' }),
    api('PATCH', `/api/notes/${quoted.data.id}`, { remindAt: Date.now() + 3600000 }),
    api('POST', '/api/notes', { text: 'Later', spaceId: 'jdemo', projectId: 'alpha', remindAt: Date.now() + 3600000 }),
    api('POST', '/api/agents/search', { topic: 'keep this' }),
  ]);
  check('off: Add to Chat, Remind Me and session search answer 404 feature_off', off.every((r) => r.status === 404 && r.data.error === 'feature_off'),
    off.map((r) => `${r.status}:${r.data.error}`).join(' '));
  const cleared = await api('PATCH', `/api/notes/${quoted.data.id}`, { remindAt: null });
  check('off: a reminder set before can still be cleared', cleared.status === 200 && !cleared.data.remindAt, cleared.status);
  const reopened = await api('GET', `/api/notes/${quoted.data.id}`);
  check('off: an entry with a quotation opens as a note', reopened.status === 200 && reopened.data.text === 'Keep this' && !reopened.data.work, reopened.status);
  await api('DELETE', `/api/notes/${quoted.data.id}`);
  await stopServer();
  // The rest runs as a new install does.
  await startServer();
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/events`);
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(d.toString())); } catch {} });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });

  const made = await api('POST', '/api/notes', { text: 'Fix the beta build script', context: { spaceId: 'jdemo' } });
  check('POST /api/notes → the note, placing', made.status === 200 && made.data.placing === true && /^[a-z0-9]{8,24}$/.test(made.data.id), JSON.stringify(made.data).slice(0, 160));
  const id = made.data.id;
  const placed = await waitFor(() => frames.find((f) => f.type === 'note' && f.note?.id === id && !f.note.placing), 5000);
  check('an event brings the placed note to every page', placed?.note.projectId === 'beta' && placed.note.placedBy === 'auto', JSON.stringify(placed?.note || frames.at(-1)).slice(0, 160));
  // A note saved while it is typed (AJournal saves as you write): placed by its whole words when it is done, not by its first.
  const typing = await api('POST', '/api/notes', { text: 'Fix the', context: { spaceId: 'jdemo' }, writing: true });
  check('POST /api/notes while it is written (writing): no model call yet, where the user was', typing.status === 200 && typing.data.placing === false && typing.data.spaceId === 'jdemo' && typing.data.projectId === null, JSON.stringify(typing.data).slice(0, 160));
  await api('PATCH', `/api/notes/${typing.data.id}`, { text: 'Fix the beta build script' });
  const typed = await api('POST', `/api/notes/${typing.data.id}/place`, { context: { spaceId: 'jdemo' } });
  check('…then Place puts it by its whole words', typed.status === 200 && typed.data.projectId === 'beta' && typed.data.placedBy === 'auto' && !typed.data.placing, JSON.stringify(typed.data).slice(0, 160));
  await api('DELETE', `/api/notes/${typing.data.id}`);

  const audio = Buffer.from('0123456789');
  const up = await api('POST', `/api/notes/${id}/files?name=${encodeURIComponent('voice note.m4a')}`, audio, { 'content-type': 'audio/mp4' });
  check('POST …/files?name= → an attachment', up.status === 200 && up.data.attachments?.[0]?.name === 'voice note.m4a' && up.data.attachments[0].kind === 'audio', JSON.stringify(up.data).slice(0, 160));
  const part = await fetch(`${BASE}/api/notes/${id}/files/${encodeURIComponent('voice note.m4a')}`, { headers: { range: 'bytes=2-5' } });
  check('GET …/files/<name> answers a byte range (audio in WebKit)', part.status === 206 && part.headers.get('content-type') === 'audio/mp4' && (await part.text()) === '2345' && part.headers.get('content-range') === 'bytes 2-5/10', part.status);
  const whole = await fetch(`${BASE}/api/notes/${id}/files/${encodeURIComponent('voice note.m4a')}`);
  check('…and the whole file', whole.status === 200 && (await whole.text()) === '0123456789', whole.status);
  const missing = await api('GET', `/api/notes/${id}/files/nope.png`);
  check('an unknown attachment → 404', missing.status === 404, missing.status);
  const src = path.join(SANDBOX, 'photo.jpg');
  fs.writeFileSync(src, 'jpeg');
  const imp = await api('POST', `/api/notes/${id}/files/import`, { path: src });
  check('POST …/files/import copies a file by path (from this Mac)', imp.status === 200 && imp.data.attachments.length === 2 && fs.existsSync(path.join(SERVER_HOME, 'journal', id, 'photo.jpg')), imp.status);
  const fc = await api('POST', `/api/notes/${id}/for-chat`, { text: 'beta build' });
  check('POST …/for-chat with text → an excerpt file for the chat', fc.status === 200 && fc.data.excerpt === true && fs.readFileSync(fc.data.path, 'utf8').includes('\n\nbeta build\n'), JSON.stringify(fc.data).slice(0, 160));

  const mv = await api('PATCH', `/api/notes/${id}`, { text: 'Fix the beta build script (and the docs)', spaceId: 'jdemo', projectId: null });
  check('PATCH text and place → placed by the user', mv.status === 200 && mv.data.projectId === null && mv.data.placedBy === 'user' && mv.data.text.endsWith('(and the docs)'), JSON.stringify(mv.data).slice(0, 120));
  const listed = await api('GET', '/api/notes?space=jdemo&project=');
  check('GET /api/notes?space=&project= (General)', listed.status === 200 && listed.data.notes.some((n) => n.id === id), listed.data.total);
  const bad = await api('POST', '/api/notes', { text: 'x', spaceId: 'nope' });
  check('POST with an unknown Space → 400 bad_place', bad.status === 400 && bad.data.error === 'bad_place', bad.status);

  // the CLI, as an agent would run it in a project folder
  const cli = (args, cwd = WORK) => execFileSync('node', [path.join(SERVER_DIR, 'bin', 'orbit.js'), ...args], { cwd, env: { ...process.env, ORBIT_URL: BASE }, encoding: 'utf8' });
  const added = cli(['note', 'Ask about the alpha deadline', '--space', 'jdemo', '--project', 'alpha']);
  check('orbit note "…" --space --project', /^noted \([a-z0-9]+\) in jdemo\/alpha/.test(added), added.trim());
  const here = cli(['notes'], path.join(WORK, 'alpha'));
  check('orbit notes in a project folder → that project\'s notes, attachments by path', here.includes('Ask about the alpha deadline') && !here.includes('beta build'), here.split('\n')[0]);
  fs.writeFileSync(path.join(WORK, 'alpha', 'invoice-q4.txt'), 'q4 invoice');
  fs.writeFileSync(path.join(WORK, 'alpha', 'receipt.txt'), 'receipt');
  const withFile = cli(['note', 'The Q4 invoice', '--space', 'jdemo', '--project', 'alpha', '--attach', 'invoice-q4.txt'], path.join(WORK, 'alpha'));
  const fileNote = withFile.match(/\(([a-z0-9]+)\)/)?.[1];
  const more = fileNote && cli(['note', '--to', fileNote, '--attach', 'receipt.txt', '--attach', 'invoice-q4.txt'], path.join(WORK, 'alpha'));
  const filed = fileNote && (await api('GET', `/api/notes/${fileNote}`)).data;
  check('orbit note --attach copies a file into the new note; --to adds files to a note (as an agent putting files in the journal)',
    /with 1 file in jdemo\/alpha/.test(withFile) && /added 2 files/.test(more || '') && filed?.attachments.map((f) => f.name).join() === 'invoice-q4.txt,receipt.txt,invoice-q4-2.txt' &&
    fs.readFileSync(path.join(SERVER_HOME, 'journal', fileNote, 'receipt.txt'), 'utf8') === 'receipt', `${withFile.trim()} | ${filed?.attachments.map((f) => f.name)}`);
  // A chat that gets a note must be able to write in it: the command in note.md works as it stands, with no orbit on PATH.
  const noteMd = fs.readFileSync(path.join(SERVER_HOME, 'journal', fileNote, 'note.md'), 'utf8');
  const told = noteMd.match(/run (".+?" ".+?") note --to (\S+)/);
  const wrote = told && execFileSync('sh', ['-c', `${told[1]} note --to ${told[2]} "Paid on Friday"`], { env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, ORBIT_URL: BASE }, encoding: 'utf8' });
  const written = (await api('GET', `/api/notes/${fileNote}`)).data;
  check('note.md says how to write in the note; that command, run as it is, adds text and keeps the rest', /^added text to /.test(wrote || '') && written.text === 'The Q4 invoice\n\nPaid on Friday' && written.attachments.length === 3, wrote || noteMd.slice(-300));
  const every = cli(['notes', '--all']);
  check('orbit notes --all', every.includes('Fix the beta build script (and the docs)') && every.includes(`image: ${path.join(SERVER_HOME, 'journal', id, 'photo.jpg')}`), '');

  // Remind Me over HTTP: the reminder comes as a 'reminder' event (Real.app and the phone notify from it).
  const soon = await api('POST', '/api/notes', { title: 'Book the A100', text: 'For the vocoder tests', spaceId: 'jdemo', projectId: 'alpha', remindAt: Date.now() + 400 });
  const rang = await waitFor(() => frames.find((f) => f.type === 'reminder' && f.note?.id === soon.data.id), 4000, 50);
  check('POST /api/notes with remindAt → a reminder event when it comes', soon.status === 200 && rang?.note.reminded === soon.data.remindAt, JSON.stringify(rang?.note || soon.data).slice(0, 160));
  const done = await api('PATCH', `/api/notes/${soon.data.id}`, { remindAt: null });
  const badTime = await api('PATCH', `/api/notes/${soon.data.id}`, { remindAt: 'soon' });
  check('PATCH remindAt: null → Done; a time that is not one → 400 bad_reminder', done.status === 200 && !('remindAt' in done.data) && badTime.status === 400 && badTime.data.error === 'bad_reminder', badTime.status);
  const noRequest = await api('POST', `/api/notes/${soon.data.id}/file-requests/nope`, { dismiss: true });
  check('a file request the note does not have → 404 not_found', noRequest.status === 404 && noRequest.data.error === 'not_found', noRequest.status);
  const noChat = await api('POST', `/api/notes/${soon.data.id}/work`, { agentId: 'nope' });
  const noRecording = await api('DELETE', `/api/notes/${soon.data.id}/voice?name=nope.m4a`);
  check('Add to Chat with an unknown chat → 400 bad_chat; Stop on no recording → 400 bad_voice_topic', noChat.status === 400 && noChat.data.error === 'bad_chat' &&
    noRecording.status === 400 && noRecording.data.error === 'bad_voice_topic', `${noChat.status} ${noRecording.status}`);
  await api('DELETE', `/api/notes/${soon.data.id}`);

  const del = await api('DELETE', `/api/notes/${id}`);
  const gone = await waitFor(() => frames.find((f) => f.type === 'note' && f.id === id && f.deleted), 3000);
  check('DELETE → removed, an event tells the pages', del.status === 200 && gone && !fs.existsSync(path.join(SERVER_HOME, 'journal', id)), del.status);
  ws.close();
}

try {
  await unitChecks();
  await serverChecks();
} catch (e) {
  check('journal test run completed', false, e.stack || e.message);
} finally {
  if (server) {
    server.kill('SIGTERM');
    await sleep(400);
  }
  fs.rmSync(SANDBOX, { recursive: true, force: true });
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
