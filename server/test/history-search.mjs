// Chat search (POST /api/agents/search) over synthetic Claude and Codex transcripts: what is found and what is not,
// how chats rank, Russian and English words, and how the index on disk follows the files as they grow and change.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseQuestion } from '../../web/src/questions.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-history-'));
process.env.ORBIT_HOME = tmp;
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
process.env.ORBIT_CLAUDE_BIN = '/usr/bin/false';
const { searchChats, stopSearch } = await import('../lib/history-search.js');
const { Router } = await import('../lib/router.js');
const { queryTerms, stem, crossKey, snippet } = await import('../lib/history-text.js');
const { searchMessages } = await import('../lib/history-rank.js');

const rows = new Map(), meta = new Map();
const registry = {
  list() { return [...rows.values()].sort((a, b) => b.lastActive - a.lastActive); },
  get: (id) => rows.get(id),
  meta,
};
const at = (n) => new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString();
const user = (text, extra = {}) => ({ type: 'user', timestamp: at(1), message: { role: 'user', content: text }, ...extra });
const reply = (text, extra = {}) => ({ type: 'assistant', timestamp: at(2), message: { role: 'assistant', content: [{ type: 'text', text }] }, ...extra });
const codexUser = (text) => ({ type: 'event_msg', timestamp: at(1), payload: { type: 'user_message', message: text } });
const codexReply = (text) => ({ type: 'event_msg', timestamp: at(2), payload: { type: 'item_completed', item: { type: 'AgentMessage', content: [{ text }] } } });
const line = (r) => JSON.stringify(r) + '\n';
function add(id, records, { kind = 'claude', lastActive = 1, spaceId = 'sample', name = id, branchOf = null } = {}) {
  const file = path.join(tmp, id + '.jsonl');
  fs.writeFileSync(file, records.map(line).join(''));
  rows.set(id, { id, short: id.slice(0, 8), name, spaceId, projectId: 'sample', agentKind: kind, lastActive, branchOf, lastPrompt: 'Thanks', lastReply: 'Done' });
  meta.set(id, { transcript: file });
  return file;
}
const find = async (q, opts = {}) => (await searchChats(registry, { q, ...opts }, { wait: 20_000 })).results;
const ids = async (q, opts) => (await find(q, opts)).map((r) => r.agent.id);

try {
  // The palette still answers "the last chat about X" itself; the topic is searched like anything typed.
  const q = parseQuestion('open the last chat about first-token latency');
  assert(q && q.kind === 'about' && q.latest && q.topic === 'first-token latency');
  assert.equal(parseQuestion('implement a history command'), null);
  // on hold and off, only the plain "last chat about X" is a question; "the session where …" goes to the router
  assert.equal(parseQuestion('session where I fixed the empty cart'), null);
  assert.equal(parseQuestion('session where I fixed the empty cart', { history: true })?.topic, 'i fixed the empty cart');

  // Words: Russian endings, English plurals, one key for a loanword in either alphabet.
  assert.equal(stem('приложения'), stem('приложение'));
  assert.equal(stem('удалили'), stem('удалить'));
  assert.equal(stem('screenshots'), stem('screenshot'));
  assert.equal(crossKey('скриншот').key, crossKey('screenshot').key);
  assert.equal(crossKey('деплой').key, crossKey('deploy').key);
  // the forms of a word share its key in both alphabets, the way Russian writes English words
  for (const [ru, en] of [['деплой', 'deployed'], ['деплоя', 'deploying'], ['тестирование', 'tested'], ['мониторинг', 'monitoring'],
    ['интерфейс', 'interfaces'], ['интеграция', 'integrations'], ['саджесты', 'suggested'], ['браузер', 'browser'],
    ['версия', 'version'], ['бюджет', 'budget'], ['процесс', 'process']]) assert.equal(crossKey(ru)?.key, crossKey(en)?.key, `${ru} ~ ${en}`);
  assert.notEqual(crossKey('настройки')?.key, crossKey('instructions')?.key, '"-ция" is not any "-к"');
  assert.notEqual(crossKey('поиск')?.key, crossKey('position')?.key);
  assert.deepEqual(queryTerms('где мы делали тур').map((t) => t.text), ['тур'], 'search-intent words are dropped');
  const snip = snippet('a '.repeat(200) + 'the empty cart bug ' + 'b '.repeat(200), queryTerms('empty cart'));
  assert(snip.text.startsWith('…') && snip.text.endsWith('…') && snip.ranges.length === 2);
  assert.equal(snip.text.slice(...snip.ranges[0]), 'empty');

  // What is searched: prompts and replies of Claude and Codex chats; not thinking, tool calls or their output.
  add('checkout', [
    user('Why does the checkout break on an empty cart?'),
    { type: 'assistant', timestamp: at(2), message: { content: [{ type: 'thinking', thinking: 'hidden unicorn evidence' }, { type: 'tool_use', name: 'Read', input: { file_path: 'secret-walrus.txt' } }] } },
    user([{ type: 'tool_result', tool_use_id: 't1', content: 'hidden unicorn evidence' }]),
    reply('Fixed: the empty cart now shows a hint instead of a crash.'),
  ], { lastActive: 10 });
  add('shell-bench', [codexUser('Create the terminal tasks for Shell-Bench 4.1'), codexReply('Created twelve terminal tasks; all validation checks passed.')], { kind: 'codex', lastActive: 5 });
  assert.deepEqual(await ids('empty cart'), ['checkout']);
  assert.equal((await ids('validation checks'))[0], 'shell-bench');
  assert.equal((await ids('terminal tasks shell bench'))[0], 'shell-bench');
  assert.deepEqual(await ids('unicorn evidence'), [], 'thinking and tool output are not searched');
  assert.deepEqual(await ids('walrus'), [], 'tool calls are not searched');
  const [hit] = await find('empty cart crash');
  assert.equal(hit.snippet.role, 'assistant');
  assert.match(hit.snippet.text, /empty cart now shows a hint instead of a crash/);
  assert.deepEqual(hit.snippet.ranges.map((r) => hit.snippet.text.slice(...r)), ['empty', 'cart', 'crash']);
  const [named] = await find('shell');
  assert.equal(named.agent.id, 'shell-bench');
  assert.deepEqual(named.nameRanges.map((r) => 'shell-bench'.slice(...r)), ['shell']);

  // Russian and English: endings, a query in one language about a chat in the other.
  add('disk', [user('Удалили старые файлы kaggle с диска'), reply('Освободили 40 ГБ.')], { lastActive: 3 });
  add('drop', [user('Let me drop a screenshot into the chat'), reply('Dropping images now attaches them.')], { lastActive: 4 });
  add('links', [user('Make file links in replies clickable'), reply('Paths now open the file.')], { lastActive: 6 });
  assert.equal((await ids('удалить файлы'))[0], 'disk');
  assert.equal((await ids('скриншот'))[0], 'drop');
  assert.equal((await ids('ссылки на файлы'))[0], 'links');
  // words of software work, either way: a form of a loanword, a short loanword, a Russian term
  add('ship-notes', [user('Ship the new build to staging'), reply('Deployed to staging; the logs are clean, one bug left.')], { lastActive: 7 });
  add('fix-notes', [user('Посмотри логи после деплоя'), reply('Откатил релиз, в логах был баг кэша.')], { lastActive: 1 });
  for (const q of ['деплой', 'логи', 'баг', 'выкатить']) assert((await ids(q)).includes('ship-notes'), `${q} finds the English chat`);
  for (const q of ['deployed', 'logs', 'bugs', 'cache', 'rollback', 'releases']) assert((await ids(q)).includes('fix-notes'), `${q} finds the Russian chat`);
  // other forms of a dictionary word: a noun's oblique case, a borrowed verb; «выкатить» is a rollout, not a rollback
  add('cache-layer', [user('Plan the deployment of the cache layer'), reply('Caching is on.')], { lastActive: 1 });
  add('rollback', [user('Prepare the rollback of the release'), reply('The rollback of the release is ready.')], { lastActive: 1 });
  for (const q of ['деплоя', 'кэшировать', 'логирование']) assert((await ids(q)).includes(q === 'логирование' ? 'ship-notes' : 'cache-layer'), `${q} finds its English word`);
  assert(!(await ids('выкатить')).includes('rollback'), '«выкатить» does not find a rollback');
  add('ru-ops', [user('Включи логирование и надо кэшировать ответы'), reply('После деплоя воркера всё работает.')], { lastActive: 1 });
  for (const q of ['logs', 'logging', 'caching', 'cache', 'deployment', 'deployments']) assert((await ids(q)).includes('ru-ops'), `${q} finds a Russian derived form`);
  assert.equal((await ids('scre', { prefix: true }))[0], 'drop', 'the last word is a prefix while typing');
  // a name with a hyphen, typed halfway: its last part is a prefix too, in the name and in the conversation
  const [typed] = await find('shell-be', { prefix: true });
  assert.equal(typed?.agent.id, 'shell-bench', 'a hyphenated word typed halfway');
  assert.deepEqual(typed.nameRanges.map((r) => 'shell-bench'.slice(...r)), ['shell-bench']);
  assert.equal((await ids('validation che', { prefix: true }))[0], 'shell-bench');

  // A coordinating chat that mentions everything now and then does not outrank the chat that did the work.
  const topics = ['release notes', 'invoice ledger', 'sprint board', 'design review', 'pricing page', 'onboarding'];
  add('coordinator', Array.from({ length: 60 }, (_, i) => (i % 2 ? reply : user)(`Status of ${topics[i % topics.length]} and ${topics[(i + 3) % topics.length]}: step ${i} moves on.`)), { lastActive: 50, name: 'main' });
  add('billing', [user('Migrate the invoice ledger to the new schema'), reply('The invoice ledger migration is done.'), user('Check the ledger totals'), reply('Ledger totals match.')], { lastActive: 2 });
  assert.equal((await ids('invoice ledger'))[0], 'billing');

  // The Other Space only when asked; "latest" puts the newest chat that has every word first.
  add('hidden', [reply('The invoice ledger, archived copy.')], { lastActive: 90, spaceId: 'other' });
  assert(!(await ids('invoice ledger')).includes('hidden'));
  assert.equal((await ids('invoice ledger', { includeOther: true, latest: true }))[0], 'hidden');

  // The index follows the files: a record counts once its line is complete; a replaced file is read again; a chat
  // whose transcript is gone leaves the results.
  const file = meta.get('checkout').transcript;
  const more = line(reply('Fixed the midnight rounding discrepancy'));
  fs.appendFileSync(file, more.slice(0, -2));
  assert.deepEqual(await ids('midnight rounding'), []);
  fs.appendFileSync(file, more.slice(-2));
  assert.deepEqual(await ids('midnight rounding'), ['checkout']);
  fs.writeFileSync(file, line(user('Rewritten: a note about quokkas')));
  assert.deepEqual(await ids('midnight rounding'), []);
  assert.deepEqual(await ids('quokkas'), ['checkout']);
  fs.unlinkSync(meta.get('links').transcript);
  assert.deepEqual(await ids('clickable'), []);

  // /branch: the records Claude copied belong to the chat they came from, when that one is known.
  add('parent', [user('Plan the alpha migration'), reply('Alpha migration plan ready.')], { lastActive: 7 });
  add('branch', [
    user('Plan the alpha migration', { forkedFrom: { sessionId: 'parent' } }),
    reply('Alpha migration plan ready.', { forkedFrom: { sessionId: 'parent' } }),
    user('Now the beta rollout'),
  ], { lastActive: 8, branchOf: 'parent' });
  const alpha = await ids('alpha migration');
  assert(alpha[0] === 'parent' && !alpha.includes('branch'), alpha.join());
  assert.deepEqual(await ids('beta rollout'), ['branch']);

  // A pasted image is not text, and a record longer than the read buffer does not hide what follows it.
  add('pasted', [
    user([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBOR'.repeat(60_000) } }, { type: 'text', text: 'Look at the gift card form' }]),
    user([{ type: 'tool_result', tool_use_id: 't2', content: 'x'.repeat(3 << 20) }]),
    reply('The gift card form lost its border.'),
  ], { lastActive: 9 });
  assert.deepEqual(await ids('gift card form'), ['pasted']);
  assert.equal((await find('gift card border'))[0].snippet.role, 'assistant');
  assert.deepEqual(await ids('iVBOR'), []);

  // The fixture world ranks with the same code.
  const docs = [
    { chat: { id: 'a', name: 'a', label: 'a', lastActive: 1 }, messages: [{ role: 'user', text: 'Fix the empty cart' }, { role: 'assistant', text: 'Fixed the empty cart crash' }] },
    { chat: { id: 'b', name: 'b', label: 'b', lastActive: 2 }, messages: [{ role: 'user', text: 'The cart page header' }] },
    { chat: { id: 'c', name: 'c', label: 'c', lastActive: 3 }, messages: [{ role: 'user', text: 'Nothing about it here' }] },
  ];
  // a chat without any of the words is not a result
  assert.deepEqual(searchMessages(queryTerms('empty cart'), docs).map((r) => r.id), ['a', 'b']);

  await assert.rejects(searchChats(registry, { q: 'x'.repeat(501) }), (e) => e.status === 400 && e.body.error === 'bad_query');

  // The router puts chats whose history matches the request first; with no answer from the model it picks the best.
  const router = new Router({ registry, config: { features: { sessionSearch: true } }, state: { routerExamples: [] } });
  const routed = await router.route({ text: 'fix the invoice ledger totals again', agentId: 'coordinator' });
  assert.equal(routed.target.id, 'billing');
  assert.match(routed.reason, /history/);
  // on hold: with session search off the router does not look at the history
  const off = await new Router({ registry, config: { features: { sessionSearch: false } }, state: { routerExamples: [] } })
    .route({ text: 'fix the invoice ledger totals again', agentId: 'coordinator' });
  assert.doesNotMatch(off.reason || '', /history/);

  console.log('PASS history search: text, ranking, languages, scope, updates, branches, images, router');
} finally {
  stopSearch();
  fs.rmSync(tmp, { recursive: true, force: true });
}
