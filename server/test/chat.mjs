#!/usr/bin/env node
// Transcript → chat messages (lib/chat.js) on a synthetic Claude Code transcript. No sessions, no server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readMessages } from '../lib/chat.js';
import { jobActivity } from '../lib/claude.js';

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-chat-test-'));
const file = path.join(dir, 'session.jsonl');
const ts = (n) => new Date(Date.UTC(2026, 11, 6, 10, 0, n)).toISOString();
const rec = (o) => JSON.stringify(o) + '\n';
const assistant = (n, content) => rec({ type: 'assistant', timestamp: ts(n), message: { role: 'assistant', content } });
const user = (n, content, extra = {}) => rec({ type: 'user', timestamp: ts(n), message: { role: 'user', content }, ...extra });

fs.writeFileSync(file, [
  rec({ type: 'permission-mode', mode: 'bypass' }),
  user(1, 'Add a dark mode toggle'),
  user(2, '<system-reminder>ignore me</system-reminder>', { isMeta: true }),
  assistant(3, [{ type: 'thinking', thinking: 'hmm' }]),
  assistant(4, [{ type: 'text', text: 'Looking at the header.' }]),
  assistant(5, [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }]),
  user(6, [{ type: 'tool_result', tool_use_id: 't1', content: 'all 9 pass', is_error: false }]),
  assistant(7, [{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: path.join(os.homedir(), 'w/site/Header.tsx') } }]),
  user(8, [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'no match' }], is_error: true }]),
  rec({ type: 'assistant', isSidechain: true, timestamp: ts(9), message: { content: [{ type: 'text', text: 'subagent chatter' }] } }),
  assistant(10, [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ header: 'Theme', question: 'Follow the system?', multiSelect: false, options: [{ label: 'Yes', description: 'system' }, { label: 'No' }] }] } }]),
].join(''));

const first = await readMessages(file, { limit: 50 });
const roles = first.messages.map((m) => m.role).join(',');
check('roles in order; meta, thinking and sidechain left out', roles === 'user,assistant,tool,tool,question', roles);
const [, , bash, edit, q] = first.messages;
check('tool titles + results (ok / error, output)', bash.tool.title === 'Run the tests' && bash.tool.status === 'ok' && bash.tool.output === 'all 9 pass' && edit.tool.title === path.join('~', 'w', 'site', 'Header.tsx') && edit.tool.status === 'error',
  `${bash.tool.title}/${bash.tool.status} ${edit.tool.title}/${edit.tool.status}`);
check('question card: header, text, options; not answered yet', q.question.header === 'Theme' && q.question.options.length === 2 && q.question.options[0].description === 'system' && !q.question.answered,
  JSON.stringify(q.question));
check('ids are stable byte offsets; cursor = file size', first.messages.every((m) => /^m\d+(\.\d+)?$/.test(m.id)) && Number(first.cursor) === fs.statSync(file).size, first.cursor);

// The answer arrives later, plus a reply, plus a half-written line.
const sizeBefore = fs.statSync(file).size;
fs.appendFileSync(file, user(11, [{ type: 'tool_result', tool_use_id: 'q1', content: 'User has answered your questions: "Follow the system?"="Yes". You can now continue with the user\'s answers in mind.' }])
  + assistant(12, [{ type: 'text', text: 'Done: it follows the system.' }])
  + '{"type":"assistant","message":{"content":[{"type":"text","text":"partial');
const next = await readMessages(file, { after: first.cursor });
const updated = next.messages.find((m) => m.id === q.id);
check('after: the question comes back answered (same id) with the picked label', updated?.question.answered === true && updated.question.answer === 'Yes', JSON.stringify(updated?.question));
check('after: new reply only; the half-written line waits', next.messages.filter((m) => m.role === 'assistant').map((m) => m.text).join('|') === 'Done: it follows the system.' && Number(next.cursor) < fs.statSync(file).size && Number(next.cursor) > sizeBefore,
  `cursor ${next.cursor} of ${fs.statSync(file).size}`);
fs.appendFileSync(file, ' text"}]}}\n');
const done = await readMessages(file, { after: next.cursor });
check('the line is read once complete', done.messages.length === 1 && done.messages[0].text === 'partial text', JSON.stringify(done.messages.map((m) => m.text)));

const older = await readMessages(file, { before: first.messages[2].id, limit: 50 });
check('before: older page, cursor null', older.messages.map((m) => m.role).join(',') === 'user,assistant' && older.cursor === null && !older.hasMore, `${older.messages.length} msgs hasMore=${older.hasMore}`);
const anchor = await readMessages(file, { at: first.messages[1].id });
check('exact turn is independent of page size, including a content block id', anchor.messages.length === 1 && anchor.messages[0].text === first.messages[1].text && anchor.cursor === null);
const absent = await readMessages(file, { at: 'm9999999' });
check('missing turn does not open a different message', !absent.messages.length);
const reset = await readMessages(file, { after: String(10 ** 9) });
check('cursor past the end → reset with the newest page', reset.reset === true && reset.messages.length > 0);
const none = await readMessages(path.join(dir, 'missing.jsonl'), {});
check('missing transcript → empty', none.messages.length === 0 && none.cursor === '0');

// A record longer than the read window must not stall paging.
const big = path.join(dir, 'big.jsonl');
fs.writeFileSync(big, user(1, 'start') + user(2, [{ type: 'tool_result', tool_use_id: 'x', content: 'y'.repeat(1.5 * 1024 * 1024) }]) + assistant(3, [{ type: 'text', text: 'after the big one' }]));
const t = Date.now();
const b = await readMessages(big, { limit: 10 });
check('a >1 MB record is skipped quickly, paging still reaches the start', b.messages.map((m) => m.text).join('|') === 'start|after the big one' && Date.now() - t < 2000, `${Date.now() - t} ms`);

// Claude Code wraps pasted text in <pasted_content id="…"> tags: the chat shows what was pasted, so it matches the
// message Real sent (else the sent bubble stays as a second copy).
const pasted = path.join(dir, 'pasted.jsonl');
fs.writeFileSync(pasted, user(1, '\n\n<pasted_content id="e9b4">\nfirst line\nsecond line\n</pasted_content id="e9b4">') + user(2, 'see <pasted_content id="7">x</pasted_content> ok'));
const pm = (await readMessages(pasted, {})).messages.map((m) => m.text);
check('pasted text shows without its <pasted_content> tags', pm[0] === 'first line\nsecond line' && pm[1] === 'see x ok', JSON.stringify(pm));

// While a chat works, its job's state file says what it does now (`live.detail` of GET /api/agents/:id/messages)
const jobs = path.join(dir, 'cfg', 'jobs');
const job = (id, o) => { fs.mkdirSync(path.join(jobs, id), { recursive: true }); fs.writeFileSync(path.join(jobs, id, 'state.json'), JSON.stringify(o)); };
job('0a1b2c3d', { state: 'working', detail: '  Running   npm test ' });
job('0a1b2c3e', { state: 'done', detail: 'Finished' });
job('0a1b2c3f', { state: 'working', detail: 'x'.repeat(300) });
const cfg = path.join(dir, 'cfg');
const acts = ['0a1b2c3d', '0a1b2c3e', '0a1b2c3f', '0a1b2c40', '../etc'].map((id) => jobActivity(id, cfg));
check('a working job tells what it does now; done, missing or bad ids say nothing; long lines are cut',
  acts[0] === 'Running npm test' && acts[1] === null && acts[2].length === 140 && acts[2].endsWith('…') && acts[3] === null && acts[4] === null, JSON.stringify(acts.map((a) => a && a.slice(0, 20))));

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
