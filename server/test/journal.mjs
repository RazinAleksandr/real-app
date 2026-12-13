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
  check('attachments: image, the same name again, a file by path (audio)', names === 'shot.png:image,shot-2.png:image,memo.m4a:audio' && twice.attachments[1].path.endsWith(`${a.id}/shot-2.png`), names);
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
  check('an empty upload is refused, nothing left behind', empty?.status === 400 && !fs.existsSync(path.join(JOURNAL_DIR, a.id, 'x.png')), empty?.message);

  // A retried phone save and a separate, concurrent work send keep one note and one sent turn.
  const source = { agentId: chat.id, messageId: 'm99.1', role: 'assistant', quote: 'Keep both\nlines.' };
  const entry = j.create({ id: '00000000-0000-4000-8000-000000000022', source, text: source.quote, spaceId: 'jdemo', projectId: 'alpha' });
  check('a replay preserves the offline ID, original quote and edits', j.update(entry.id, { title: 'Edited' }).source.quote === source.quote && j.create({ id: entry.id }).title === 'Edited');
  const { JournalWork } = await import('../lib/journal-work.js');
  const sent = [];
  const work = new JournalWork(j, {
    messages: async (_, q) => q.after ? { messages: sent } : { cursor: '100' },
    send: async (_, text) => { sent.push({ id: 'm101', role: 'user', text }); },
  });
  const plan = work.plan(entry.id);
  check('planning suggests the source chat without sending', plan.matches.join() === chat.id && plan.draft.includes(source.quote) && !sent.length);
  const alternate = { ...chat, id: 'alternate' };
  const withoutSource = j.create({ text: 'alpha fix', spaceId: 'jdemo', projectId: 'alpha' });
  const unrelated = j.create({ text: 'Microphone calibration', spaceId: 'jdemo', projectId: 'alpha' });
  const list = registry.list;
  registry.list = () => [chat, alternate, { ...chat, id: 'wrong-project', projectId: 'beta' }];
  check('a tie asks which project chat; a new topic offers a fresh draft', work.plan(withoutSource.id).matches.length === 2 && !work.plan(unrelated.id).matches.length);
  registry.list = list;
  j.remove(withoutSource.id);
  j.remove(unrelated.id);
  const delivery = work.send(entry.id, { agentId: 'another-chat', text: 'Start here.' });
  const duplicate = await work.send(entry.id, { agentId: 'another-chat', text: 'Start here.' }).catch((e) => e.status);
  const result = await delivery;
  await work.send(entry.id, { agentId: 'another-chat', text: 'Start here.' });
  work.rename('another-chat', 'final-chat');
  const link = await work.link(entry.id);
  check('concurrent and repeated sends deliver once; a renamed work chat retains its turn', duplicate === 409 && sent.length === 1 && result.work && link.agentId === 'final-chat' && link.messageId === 'm101');
  const loaded = new Journal({ registry, config: {} }).load().require(entry.id);
  check('reload preserves independent source and work links', loaded.source.messageId === 'm99.1' && loaded.source.agentId === chat.id && loaded.work.messageId === 'm101');
  j.remove(entry.id);

  // lists
  const ids = (o) => o.notes.map((n) => n.id);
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
      return [{ first: 0, last: 0, topic: 'Billing', title: 'Check invoice', text: 'Review the invoice.', requestedFiles: ['invoice.pdf'], files: ['receipt.pdf', 'invented.pdf'] },
        { first: 1, last: 1, topic: 'Garden', title: 'Water seedlings', text: 'Water them tomorrow.', files: [] }];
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
  await accept(garden);
  check('voice: a later topic gets only its passage and confirmed files', voiceJournal.require(garden.id).attachments.length === 1 && voice().entries.every((e) => e.saved) &&
    fs.readFileSync(voiceJournal.filePath(garden.id, 'excerpt.m4a').file, 'utf8') === 'audio 5 to 8');

  const dictate = async () => {
    const n = voiceJournal.create({ dictation: true, spaceId: 'jdemo', projectId: 'alpha' });
    await voiceJournal.addFile(n.id, body(Buffer.from('audio')), 'ideas.wav');
    await engine.queue;
    return voiceJournal.require(n.id);
  };
  const total = voiceJournal.notes.size;
  const first = await dictate();
  check('dictation: two spoken ideas produce exactly two entries without review', voiceJournal.notes.size === total + 2 && first.title === 'Check invoice' && first.attachments.some((f) => f.excerpt) &&
    first.attachments[0].voice.entries.every((e) => e.saved) && first.attachments[0].voice.status === 'ready');
  check('dictation: one explicitly named project file is attached only to its topic', first.attachments.some((f) => f.projectPath === 'docs/invoice.pdf') &&
    voiceJournal.require(first.attachments[0].voice.entries[1].id).attachments.length === 1);
  fs.writeFileSync(path.join(dir, 'invoice.pdf'), 'another invoice');
  const ambiguous = await dictate();
  check('dictation: duplicate basenames stay suggestions on an already saved entry', ambiguous.suggestedFiles.paths.length === 2 &&
    !ambiguous.attachments.some((f) => f.projectPath));
  engine.attachSuggested(ambiguous.id, 'invoice.pdf');
  engine.attachSuggested(ambiguous.id, 'invoice.pdf');
  check('dictation: confirming a suggested file twice attaches one copy', voiceJournal.require(ambiguous.id).attachments.filter((f) => f.projectPath === 'invoice.pdf').length === 1);
  const { projectIndex, requestedProjectFiles } = await import('../lib/voice-files.js');
  fs.writeFileSync(path.join(dir, 'Makefile'), 'all:');
  const index = await projectIndex(ambiguous);
  const requested = requestedProjectFiles(index, ['Makefile', 'invoice'], 'Attach the Makefile and the invoice.');
  check('dictation: an exact extensionless filename attaches; an incomplete name asks which of the matching files', requested.exact.join() === 'Makefile' &&
    requested.suggestions.includes('invoice.pdf') && requested.suggestions.includes('docs/invoice.pdf'));
  const oldDraft = engine.draft;
  engine.draft = async () => [{first: 0, last: 1, title: 'Billing', topic: 'Invoice', text: 'Read the invoice.', files: []}];
  const beforeSingle = voiceJournal.notes.size;
  const single = await dictate();
  check('dictation: a single idea creates one entry and keeps its recording; a mention alone never attaches a project file', voiceJournal.notes.size === beforeSingle + 1 &&
    single.topic === 'Invoice' && single.attachments.length === 1 && single.attachments[0].kind === 'audio');
  engine.draft = oldDraft;
  const excerpt = engine.excerpt;
  engine.excerpt = async (source, dest, start, end) => {
    if (start > 0) throw Error('Audio encoder unavailable');
    return excerpt(source, dest, start, end);
  };
  const partial = await dictate();
  const retryIds = partial.attachments[0].voice.entries.map((e) => e.id);
  const beforeRetry = voiceJournal.notes.size;
  engine.excerpt = excerpt;
  engine.start(partial.id, 'ideas.wav');
  await engine.queue;
  const resumed = voiceJournal.require(partial.id).attachments[0].voice;
  check('dictation: retry finishes the remaining entry using the original topic IDs', partial.attachments[0].voice.status === 'error' &&
    resumed.status === 'ready' && resumed.entries.every((e, i) => e.saved && e.id === retryIds[i]) && voiceJournal.notes.size === beforeRetry + 1);

  let arrived, unblock;
  const started = new Promise((resolve) => { arrived = resolve; });
  const slowClip = new Promise((resolve) => { unblock = resolve; });
  engine.excerpt = async (source, dest, start, end, signal) => {
    if (start > 0) { arrived(signal); await slowClip; }
    await excerpt(source, dest, start, end);
  };
  const cancelCount = voiceJournal.notes.size;
  const cancelled = voiceJournal.create({ dictation: true, spaceId: 'jdemo', projectId: 'alpha' });
  await voiceJournal.addFile(cancelled.id, body(Buffer.from('audio')), 'cancel.wav');
  const jobSignal = await started;
  engine.cancel(cancelled.id);
  engine.cancel(cancelled.id);
  unblock();
  await engine.queue;
  check('cancel while publishing aborts the job and leaves no partial topic entries', jobSignal.aborted && voiceJournal.notes.size === cancelCount &&
    !voiceJournal.notes.has(cancelled.id));
  let finishedError;
  try { engine.cancel(single.id); } catch (e) { finishedError = e; }
  check('a late cancellation keeps the completed entry', finishedError?.status === 409 && voiceJournal.notes.has(single.id));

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

async function serverChecks() {
  fs.writeFileSync(path.join(SERVER_HOME, 'config.json'), JSON.stringify({ port: PORT, remote: { enabled: false } }));
  const log = fs.openSync(path.join(SANDBOX, 'server.log'), 'w');
  const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, ORBIT_HOME: SERVER_HOME, ORBIT_CONTEXTS_FILE: CTX_FILE, ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1', ORBIT_CLAUDE_BIN: FAKE, ORBIT_CODEX_BIN: '/usr/bin/false' },
    stdio: ['ignore', log, log],
  });
  if (!(await waitFor(async () => (await api('GET', '/api/health').catch(() => ({}))).status === 200, 10000, 200))) throw new Error('server did not start');
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/events`);
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(d.toString())); } catch {} });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });

  const made = await api('POST', '/api/notes', { text: 'Fix the beta build script', context: { spaceId: 'jdemo' } });
  check('POST /api/notes → the note, placing', made.status === 200 && made.data.placing === true && /^[a-z0-9]{8,24}$/.test(made.data.id), JSON.stringify(made.data).slice(0, 160));
  const id = made.data.id;
  const placed = await waitFor(() => frames.find((f) => f.type === 'note' && f.note?.id === id && !f.note.placing), 5000);
  check('an event brings the placed note to every page', placed?.note.projectId === 'beta' && placed.note.placedBy === 'auto', JSON.stringify(placed?.note || frames.at(-1)).slice(0, 160));

  // Features on hold are off without "features" in config.json: the health payload says so, their routes are not there,
  // and an entry saved with a quotation while they were on still opens as a note.
  const health = await api('GET', '/api/health');
  check('off by default: /api/health features { journalActions: false, sessionSearch: false }',
    health.data.features?.journalActions === false && health.data.features?.sessionSearch === false, JSON.stringify(health.data.features));
  const quoted = await api('POST', '/api/notes', { text: 'Keep this', spaceId: 'jdemo', projectId: 'alpha',
    source: { agentId: 'some-chat', messageId: 'm1', role: 'assistant', quote: 'Keep this' } });
  const off = await Promise.all([
    api('GET', `/api/notes/${quoted.data.id}/work`), api('GET', `/api/notes/${quoted.data.id}/work?link=1`),
    api('POST', `/api/notes/${quoted.data.id}/work`, { text: 'Start here.' }), api('POST', '/api/agents/search', { topic: 'keep this' }),
  ]);
  check('off: Work on this and session search answer 404 feature_off', off.every((r) => r.status === 404 && r.data.error === 'feature_off'),
    off.map((r) => `${r.status}:${r.data.error}`).join(' '));
  const reopened = await api('GET', `/api/notes/${quoted.data.id}`);
  check('off: an entry with a quotation opens as a note', reopened.status === 200 && reopened.data.text === 'Keep this' && !reopened.data.work, reopened.status);
  await api('DELETE', `/api/notes/${quoted.data.id}`);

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
  const every = cli(['notes', '--all']);
  check('orbit notes --all', every.includes('Fix the beta build script (and the docs)') && every.includes(`image: ${path.join(SERVER_HOME, 'journal', id, 'photo.jpg')}`), '');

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
