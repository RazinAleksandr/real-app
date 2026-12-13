// Search older Claude and Codex sessions by remembered work, using only synthetic local transcripts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseQuestion } from '../../web/src/questions.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'real-history-'));
process.env.ORBIT_HOME = tmp;
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
process.env.ORBIT_CLAUDE_BIN = '/usr/bin/false';
const { searchSessions } = await import('../lib/history-search.js');
const { indexPrefix } = await import('../lib/rollouts.js');
const { Router } = await import('../lib/router.js');
const rows = new Map(), meta = new Map();
const registry = {
  list() { return [...rows.values()].sort((a, b) => b.lastActive - a.lastActive); },
  get: id => rows.get(id), meta,
};
const claude = text => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const codex = text => ({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', content: [{ text }] } } });
const line = r => JSON.stringify(r) + '\n';
function add(id, agentKind, records, lastActive, spaceId = 'sample') {
  const file = path.join(tmp, id + '.jsonl');
  fs.writeFileSync(file, records.map(line).join(''));
  rows.set(id, { id, short: id.slice(0, 8), name: id, spaceId, projectId: 'sample', agentKind, lastActive, lastPrompt: 'Thank you', lastReply: 'All done' });
  meta.set(id, { transcript: file });
  return file;
}
const lookup = async (topic, options) => searchSessions(registry, { topic, ...options });
try {
  const history = { history: true };
  const q = parseQuestion('session where I managed to create termina tasks for shell bench 4.1', history);
  assert(q && q.kind === 'about' && q.topic.endsWith('4.1') && !q.latest);
  assert.equal(parseQuestion('implement a history command', history), null);
  assert.equal(parseQuestion('Найди сессию, где я создал задачи', history).kind, 'about');
  assert(parseQuestion('open the last chat about first-token latency', history).latest);
  // Session search off (the default while on hold): only the questions the palette answered from the chat list before.
  assert.equal(parseQuestion('session where I managed to create termina tasks for shell bench 4.1'), null);
  assert.equal(parseQuestion('Найди сессию, где я создал задачи'), null);
  assert.equal(parseQuestion('open the last chat about first-token latency').kind, 'about');
  const target = add('older-work', 'codex', [codex('Planning the run'), codex('Created twelve terminal tasks for Shell-Bench v4.1. All validation checks passed.'), codex('Published the notes')], 1);
  add('other-release', 'claude', [claude('Created terminal tasks for Shell-Bench 4.10.')], 5);
  add('wrong-context', 'claude', [claude('Terminal font preferences'), claude('Meal planner 4.1')], 7);
  add('hidden', 'claude', [claude('Created twelve terminal tasks for Shell-Bench 4.1.')], 9, 'other');
  const query = 'I managed to create termina tasks for shell bench 4.1';
  const hits = await lookup(query);
  assert.deepEqual(hits.map(h => h.agent.id), ['older-work']);
  assert.match(hits[0].detail, /validation checks passed/);
  assert((await lookup(query, { includeOther: true, latest: true }))[0].agent.id === 'hidden');
  const plan = add('newer-plan', 'codex', [{ type: 'event_msg', payload: { type: 'user_message', message: 'Please create terminal tasks for Shell Bench 4.1.' } }], 20);
  assert.equal((await lookup(query))[0].agent.id, 'older-work');
  fs.unlinkSync(plan);
  add('two-turns', 'claude', [{type:'user',message:{content:'How is the Acorn 3.2 release going?'}}, claude('Completed the migration and verified invoices.')], 3);
  assert.equal((await lookup('Acorn 3.2 invoice migration'))[0].agent.id, 'two-turns');
  const file = add('claude-history', 'claude', [claude('Migrated the invoice ledger'), {type:'assistant', message:{content:[{type:'thinking',thinking:'hidden unicorn evidence'}]}}, {type:'user', message:{content:[{type:'tool_result', content:'hidden unicorn evidence'}]}}], 2);
  assert.equal((await lookup('invoice ledger'))[0].agent.id, 'claude-history');
  assert.equal((await lookup('hidden unicorn evidence')).length, 0);
  const append = line(claude('Fixed the midnight rounding discrepancy'));
  fs.appendFileSync(file, append.slice(0, -2));
  assert.equal((await lookup('midnight rounding')).length, 0);
  fs.appendFileSync(file, append.slice(-2));
  assert.equal((await lookup('midnight rounding'))[0].agent.id, 'claude-history');
  fs.writeFileSync(file, line(claude('New content')));
  assert.equal((await lookup('midnight rounding')).length, 0);
  const previous = path.join(tmp, 'previous.jsonl');
  const kept = line({ type: 'session_meta', payload: { id: 'continued' } }) + line(codex('Reviewed the quarterly inventory'));
  fs.writeFileSync(previous, kept + line(codex('Discarded shipment reminder')));
  const current = add('continued', 'codex', [
    { type: 'session_meta', payload: { id: 'continued', history_base: { thread_id: 'continued', end_byte_offset: Buffer.byteLength(kept) } } },
    codex('Packed the blue suitcase'),
  ], 2);
  await indexPrefix('continued', { file: current, segment: 'next', files: new Map([['continued', previous], ['next', current]]) });
  assert.equal((await lookup('quarterly inventory'))[0]?.agent.id, 'continued');
  assert.equal((await lookup('blue suitcase'))[0]?.agent.id, 'continued');
  assert.equal((await lookup('shipment reminder')).length, 0);
  // Off: the router neither searches (the registry's transcripts are not touched) nor names a history match.
  let transcriptsRead = 0;
  const watched = { ...registry, get meta() { transcriptsRead++; return meta; } };
  const off = await new Router({ registry: watched, config: { features: { sessionSearch: false } }, state: { routerExamples: [] } })
    .route({ text: query, agentId: 'wrong-context' });
  assert.equal(transcriptsRead, 0);
  assert.equal(off.target.id, 'wrong-context');
  assert.doesNotMatch(off.reason, /history/);
  const router = new Router({ registry, config: { features: { sessionSearch: true } }, state: { routerExamples: [] } });
  const result = await router.route({ text: query, agentId: 'wrong-context' });
  assert.equal(result.target.id, 'older-work');
  assert.match(result.reason, /history/);
  fs.unlinkSync(target);
  const related = await lookup(query);
  assert.equal(related[0].agent.id, 'other-release');
  assert(related.every(hit => hit.related && hit.agent.id !== 'older-work'));
  console.log('PASS history search: natural phrasing, earlier turns, versions, scope, updates, and removal; off by default');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
