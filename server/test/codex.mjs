#!/usr/bin/env node
// Codex end to end, against test/fake-codex.mjs (no OpenAI account, no model calls): Codex accounts per Space,
// sign-in, a new Codex chat, the terminal, send, the chat view, stop/resume, an expired login. Starts its own server
// on SMOKE_CODEX_PORT with a throwaway HOME (the default account's ~/.codex is in it) and ORBIT_HOME, and a contexts file
// that holds only a sandbox Space; `claude` is replaced by /usr/bin/false, so the user's chats and accounts are never
// touched.
//
//   node test/codex.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import pty from 'node-pty';
import { readMessages } from '../lib/chat.js';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = path.dirname(SERVER_DIR);
const SANDBOX = path.join(REPO, '.sandbox', 'codex');
const WORK = path.join(SANDBOX, 'work');
const ARGS_LOG = path.join(SANDBOX, 'codex-args.log'); // every codex command line the fake was run with
const VERSION_FILE = path.join(SANDBOX, 'version');
const USER_HOME = path.join(SANDBOX, 'home'); // HOME of the server and its agents
const HOME_DIR = path.join(SANDBOX, 'orbit-home');
const ACCOUNTS = path.join(SANDBOX, 'codex-accounts');
const PORT = Number(process.env.SMOKE_CODEX_PORT || 47805);
const BASE = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(SERVER_DIR, 'test', 'fake-codex.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (s) => s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, ' ').replace(/\x1b[@-_]/g, '');

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
}

async function api(method, p, body) {
  const res = await fetch(BASE + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function waitFor(fn, ms, step = 200) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

function openWs(p) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}${p}`);
  ws.text = '';
  ws.frames = [];
  ws.on('message', (d) => { const s = d.toString(); ws.text += s; ws.frames.push(s); });
  ws.opened = new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  return ws;
}

// ---- chat view of Codex rollouts (no server) ----------------------------------------------------------------------

async function parserChecks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'real-codex-chat-'));
  const rec = (type, payload, n = 0) => JSON.stringify({ timestamp: new Date(Date.UTC(2026, 11, 6, 10, 0, n)).toISOString(), type, payload }) + '\n';
  const item = (item, n) => rec('event_msg', { type: 'item_completed', item }, n);
  const now = path.join(dir, 'new.jsonl');
  fs.writeFileSync(now, [
    rec('session_meta', { id: 'x', cwd: '/Users/dev/acme' }),
    rec('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…</environment_context>' }] }, 1),
    item({ type: 'UserMessage', content: [{ type: 'text', text: 'Add a dark mode toggle' }] }, 2),
    rec('response_item', { type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: 'ls', internal_chat_message_metadata_passthrough: {} }, 3),
    item({ type: 'CommandExecution', command: ['/bin/zsh', '-lc', 'npm test'], parsed_cmd: [{ cmd: 'npm test' }], status: 'completed', aggregated_output: 'all 9 pass', exit_code: 0 }, 4),
    item({ type: 'CommandExecution', command: ['/bin/zsh', '-lc', 'false'], status: 'failed', aggregated_output: '', exit_code: 1 }, 5),
    item({ type: 'FileChange', changes: { '/Users/dev/acme/Header.tsx': { type: 'update' } }, status: 'completed' }, 6),
    item({ type: 'Reasoning', summary_text: [] }, 7),
    item({ type: 'AgentMessage', content: [{ type: 'output_text', text: 'Done: the toggle is in the header.' }], phase: 'final_answer' }, 8),
  ].join(''));
  const a = await readMessages(now, { format: 'codex', limit: 50 });
  const roles = a.messages.map((m) => m.role).join(',');
  check('codex chat: user, tools, reply in order; context and the response-item copy left out', roles === 'user,tool,tool,tool,assistant', roles);
  const [, ok, bad, edit] = a.messages;
  check('codex chat: command title/status/output, file change', ok.tool.title === 'npm test' && ok.tool.status === 'ok' && ok.tool.output === 'all 9 pass' && bad.tool.status === 'error' && edit.tool.title === '/Users/dev/acme/Header.tsx',
    `${ok.tool.title}/${ok.tool.status}/${ok.tool.output} ${bad.tool.status} ${edit.tool.title}`);
  const old = path.join(dir, 'old.jsonl');
  fs.writeFileSync(old, [
    rec('session_meta', { id: 'y', cwd: '/Users/dev/acme' }),
    rec('event_msg', { type: 'user_message', message: 'What does main.go do?' }, 1),
    rec('response_item', { type: 'function_call', name: 'shell', call_id: 'f1', arguments: JSON.stringify({ command: ['bash', '-lc', 'cat main.go'] }) }, 2),
    rec('response_item', { type: 'function_call_output', call_id: 'f1', output: JSON.stringify({ output: 'package main' }) }, 3),
    rec('event_msg', { type: 'agent_message', message: 'It starts the server.' }, 4),
  ].join(''));
  const b = await readMessages(old, { format: 'codex', limit: 50 });
  check('codex chat: older rollouts (user_message, function_call + output, agent_message)',
    b.messages.map((m) => m.role).join(',') === 'user,tool,assistant' && b.messages[1].tool.title === 'cat main.go' && b.messages[1].tool.output === 'package main',
    b.messages.map((m) => `${m.role}:${m.text || m.tool?.title + '/' + m.tool?.output}`).join(' | '));
  const more = path.join(dir, 'more.jsonl');
  fs.copyFileSync(now, more);
  const c0 = await readMessages(more, { format: 'codex', limit: 50 });
  fs.appendFileSync(more, item({ type: 'UserMessage', content: [{ type: 'text', text: 'and a test' }] }, 9));
  const c1 = await readMessages(more, { format: 'codex', after: c0.cursor });
  check('codex chat: cursor polling returns only the new message', c1.messages.length === 1 && c1.messages[0].text === 'and a test', JSON.stringify(c1.messages.map((m) => m.text)));
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- server -------------------------------------------------------------------------------------------------------

let server;
async function main() {
  await parserChecks();

  fs.rmSync(SANDBOX, { recursive: true, force: true });
  // The Space uses a symlink. Native Codex can resolve it in the fork response only.
  fs.mkdirSync(path.join(SANDBOX, 'physical'), { recursive: true });
  fs.symlinkSync(path.join(SANDBOX, 'physical'), WORK, 'dir');
  fs.mkdirSync(path.join(WORK, 'alpha'), { recursive: true });
  fs.mkdirSync(path.join(WORK, 'beta'), { recursive: true });
  fs.mkdirSync(HOME_DIR, { recursive: true });
  fs.mkdirSync(path.join(USER_HOME, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(USER_HOME, '.codex', 'config.toml'), '');
  const ctxFile = path.join(HOME_DIR, 'contexts.json');
  fs.writeFileSync(ctxFile, JSON.stringify({ contexts: { cxdemo: { title: 'Codex demo (sandbox)', folders: [WORK] } } }, null, 2));
  fs.writeFileSync(path.join(HOME_DIR, 'config.json'), JSON.stringify({ port: PORT, remote: { enabled: false } }));
  fs.chmodSync(FAKE, 0o755);
  const log = fs.openSync(path.join(SANDBOX, 'server.log'), 'w');
  // Not ORBIT_PARENT_PID: run from a terminal inside Real, the test server would watch that Real.app and stop with it.
  const { ORBIT_PARENT_PID: _parent, CODEX_HOME: _codex, ...env } = process.env;
  server = spawn('node', [path.join(SERVER_DIR, 'index.js')], {
    env: { ...env, HOME: USER_HOME, USERPROFILE: USER_HOME, ORBIT_HOME: HOME_DIR, ORBIT_CONTEXTS_FILE: ctxFile, ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1',
      ORBIT_CODEX_BIN: FAKE, ORBIT_CLAUDE_BIN: '/usr/bin/false', ORBIT_CODEX_ACCOUNTS_DIR: ACCOUNTS, FAKE_CODEX_TURN_MS: '1500', FAKE_CODEX_META_MS: '1200', FAKE_CODEX_ARGS_LOG: ARGS_LOG,
      FAKE_CODEX_VERSION_FILE: VERSION_FILE },
    stdio: ['ignore', log, log],
  });
  if (!(await waitFor(async () => (await api('GET', '/api/health').catch(() => ({}))).status === 200, 10000))) throw new Error('server did not start');

  const events = openWs('/ws/events');
  await events.opened;

  // Accounts
  let sp = (await api('GET', '/api/spaces')).data.find((s) => s.id === 'cxdemo');
  check('a Space has a Claude and a Codex account', sp.accounts?.claude?.agent === 'claude' && sp.accounts?.codex?.agent === 'codex' && sp.accounts.codex.id === 'codex',
    JSON.stringify(sp.accounts).slice(0, 200));
  const sep = await api('PUT', '/api/spaces/cxdemo/account', { agent: 'codex', account: 'new' });
  const home = path.join(ACCOUNTS, 'cxdemo');
  const ctx = JSON.parse(fs.readFileSync(ctxFile, 'utf8')).contexts.cxdemo;
  check('PUT account {agent: codex, account: new} → separate signed-out Codex home', sep.status === 200 && sep.data.account?.id === 'codex-cxdemo' && sep.data.account.loggedIn === false && fs.existsSync(home) && path.resolve(ctx.codex_home.replace(/^~/, USER_HOME)) === home,
    `${sep.status} ${sep.data.account?.id} loggedIn=${sep.data.account?.loggedIn} codex_home=${ctx.codex_home}`);
  check('the new Codex home links config.toml, not the login', fs.lstatSync(path.join(home, 'config.toml'), { throwIfNoEntry: false })?.isSymbolicLink() && !fs.existsSync(path.join(home, 'auth.json')));
  const claudeKept = (await api('GET', '/api/spaces')).data.find((s) => s.id === 'cxdemo');
  check('the Claude account of the Space did not change', claudeKept.account.id === 'default' && claudeKept.accounts.claude.id === 'default', claudeKept.account.id);
  const accs = (await api('GET', '/api/accounts')).data.accounts;
  check('GET /api/accounts lists Claude and Codex accounts with unique ids', accs.some((a) => a.agent === 'claude') && accs.filter((a) => a.agent === 'codex').map((a) => a.id).join() === 'codex,codex-cxdemo' && new Set(accs.map((a) => a.id)).size === accs.length,
    accs.map((a) => `${a.agent}:${a.id}`).join(' '));

  const blocked = await api('POST', '/api/agents', { spaceId: 'cxdemo', name: 'cx-blocked', prompt: 'hi', agentKind: 'codex' });
  check('a Codex chat in a signed-out Space → 401 not_signed_in (agent codex)', blocked.status === 401 && blocked.data.error === 'not_signed_in' && blocked.data.agent === 'codex', `${blocked.status} ${blocked.data.error} ${blocked.data.agent}`);

  const login = await api('POST', '/api/accounts/codex-cxdemo/login', {});
  const done = await waitFor(async () => { const r = await api('GET', `/api/logins/${login.data.loginId}`); return ['done', 'failed'].includes(r.data.state) && r.data; }, 15000);
  check('Codex sign-in: codex login in a PTY → URL shown → done, signed in as the token\'s e-mail', done?.state === 'done' && /auth\.openai\.com/.test(done.url || '') && done.account?.email === 'dev@acme.example' && done.account?.plan === 'plus',
    `${done?.state} url=${(done?.url || '').slice(0, 40)} email=${done?.account?.email} plan=${done?.account?.plan}`);

  const badKind = await api('POST', '/api/agents', { spaceId: 'cxdemo', name: 'cx-bad', prompt: 'x', agentKind: 'gpt' });
  check('unknown agent kind returns 400', badKind.status === 400 && badKind.data.error === 'bad_agent', String(badKind.status));

  // An old CLI must not see the prompt or run an installer until the user accepts. A zero exit alone is not enough.
  const start = () => api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', runIn: 'root', name: 'cx-first', prompt: 'hello', agentKind: 'codex' });
  const update = updateId => api('POST', '/api/codex/update', { updateId });
  fs.writeFileSync(VERSION_FILE, '0.134.0');
  const old = await start();
  check('old Codex offers an update before starting a chat', old.status === 400 && old.data.error === 'codex_update_required'
    && old.data.version === '0.134.0' && old.data.minimum === '0.172.0' && !!old.data.updateId, JSON.stringify(old.data));
  check('no update without a matching offer', (await update('wrong')).status === 409 && !fs.existsSync(VERSION_FILE + '.log') && !fs.readFileSync(ARGS_LOG, 'utf8').includes('hello'));
  for (const outcome of ['fail', 'stale']) {
    const flag = VERSION_FILE + '.' + outcome;
    fs.writeFileSync(flag, '');
    const result = await update((await start()).data.updateId);
    check('Codex update ' + outcome + ' keeps the chat stopped', result.data.error === 'codex_update_failed' && !JSON.stringify(result.data).includes('private installer') && !fs.readFileSync(ARGS_LOG, 'utf8').includes('hello'), JSON.stringify(result.data));
    fs.unlinkSync(flag);
  }
  const { updateId } = (await start()).data;
  const updated = await Promise.all([update(updateId), update(updateId)]);
  check('two windows share one verified Codex update', updated.every(r => r.data.ok && r.data.version === '0.180.0') && fs.readFileSync(VERSION_FILE + '.log', 'utf8') === 'update\n'.repeat(3), JSON.stringify(updated));
  if (!updated[0].data.ok) throw new Error('Codex update did not succeed');
  const cr = await start();
  const a = cr.data;
  check('POST /api/agents agentKind codex → running Codex chat in the Space account', cr.status === 200 && a.agentKind === 'codex' && a.attachable && a.account === 'codex-cxdemo' && a.name === 'cx-first' && a.projectId === 'alpha' && a.cwd === WORK,
    `${cr.status} ${JSON.stringify(cr.data).slice(0, 200)}`);
  // The Space brief, as developer instructions (a -c override), with the chat's project.
  const launches = () => fs.readFileSync(ARGS_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => !['login', 'app-server', 'protocol'].includes(x[0]));
  const briefOf = (argv) => { const i = argv.indexOf('-c'); return i >= 0 && argv[i + 1].startsWith('developer_instructions=') ? JSON.parse(argv[i + 1].slice('developer_instructions='.length)) : null; };
  const said = briefOf(launches().at(-1) || []);
  const protocol = () => fs.readFileSync(ARGS_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x[0] === 'protocol');
  check('… and the app-server gets it in thread/start (a TUI on --remote does not pass -c on)', protocol().some(([, method, text]) => method === 'thread/start' && text === said), JSON.stringify(protocol()).slice(0, 200));
  check('Codex is started with the Space brief (developer_instructions), naming its project and Real\'s command line', said?.startsWith('You are working in a Real Space "Codex demo (sandbox)" (') && said.includes(`This chat belongs to project alpha (${path.join(WORK, 'alpha')}). Real's command line is \`orbit\``) && said.includes('`orbit send <name|id> "text" [--space S]`'), JSON.stringify(launches().at(-1)));
  // As on Windows (ORBIT_CODEX_TCP=1 here): Codex and its terminal on loopback TCP, each behind its own token.
  if (process.env.ORBIT_CODEX_TCP) {
    const backend = fs.readFileSync(ARGS_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).findLast((x) => x[0] === 'app-server') || [];
    const term = launches().at(-1) || [];
    const listen = backend[backend.indexOf('--listen') + 1] || '';
    const remote = term[term.indexOf('--remote') + 1] || '';
    check('over TCP: the app-server listens on 127.0.0.1 with a capability token; the terminal reaches Real with its own', /^ws:\/\/127\.0\.0\.1:\d+$/.test(listen) && backend.includes('capability-token') && /^ws:\/\/127\.0\.0\.1:\d+$/.test(remote) && term.includes('--remote-auth-token-env'), `${listen} ${remote}`);
    const refused = (url) => new Promise((resolve) => { const ws = new WebSocket(url); ws.once('open', () => { ws.close(); resolve(false); }); ws.once('error', () => resolve(true)); });
    check('… a program without the token gets into neither', (await refused(listen)) && (await refused(remote)), `${listen} ${remote}`);
  }
  // The protocol publishes the thread before the first prompt persists its journal.
  const rollouts = await waitFor(() => {
    const dir = path.join(home, 'sessions');
    if (!fs.existsSync(dir)) return null;
    const files = fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.jsonl'));
    return files.some(f => String(f).includes(a.id)) && files;
  }, 4000, 50) || [];
  check('its rollout is in the Space\'s Codex home', rollouts.length === 1 && String(rollouts[0]).includes(a.id), rollouts.join());
  check('short id is the tail (Codex ids share their head)', a.short === a.id.replace(/-/g, '').slice(-8) && (await api('GET', `/api/agents/${a.short}`)).data.id === a.id, a.short);
  const working = await waitFor(async () => (await api('GET', `/api/agents/${a.id}`)).data.status === 'working', 4000, 150);
  const idle = await waitFor(async () => { const x = (await api('GET', `/api/agents/${a.id}`)).data; return x.status === 'idle' && x; }, 8000);
  check('status: working during the turn, then idle with the reply', working && idle && idle.lastReply === 'PONG: hello' && idle.lastPrompt === 'hello', `working=${!!working} ${idle?.status} reply=${idle?.lastReply}`);

  const term = openWs(`/ws/term?agent=${a.id}&cols=100&rows=30`);
  await term.opened;
  const replay = await waitFor(() => /PONG: hello/.test(strip(term.text)), 5000);
  check('/ws/term replays the session so far', replay, strip(term.text).replace(/\s+/g, ' ').slice(-160));
  const term2 = openWs(`/ws/term?agent=${a.id}&cols=100&rows=30`);
  await term2.opened;
  const sent = await api('POST', `/api/agents/${a.id}/send`, { text: 'second\nline', submit: true });
  const both = await waitFor(() => /PONG: second/.test(strip(term.text)) && /PONG: second/.test(strip(term2.text)), 10000);
  check('send types into the running session (bracketed paste + Enter); every viewer sees it', sent.data.ok && sent.data.via === 'attach' && both, `${JSON.stringify(sent.data)} seen=${!!both}`);
  term.send('typed in the terminal');
  term.send('\r');
  const typed = await waitFor(() => /PONG: typed in the terminal/.test(strip(term2.text)), 10000);
  check('keys typed in a viewer reach the session', typed, strip(term2.text).replace(/\s+/g, ' ').slice(-120));
  await waitFor(async () => (await api('GET', `/api/agents/${a.id}`)).data.status === 'idle', 8000);
  const notified = events.frames.map((f) => JSON.parse(f)).find((e) => e.type === 'notify' && e.agentId === a.id && e.kind === 'done');
  check('notify "done" when a Codex turn ends', notified && /PONG/.test(notified.reply || ''), notified ? `${notified.name}: ${notified.reply}` : 'none');

  const msgs = (await api('GET', `/api/agents/${a.id}/messages`)).data;
  const texts = msgs.messages.filter((m) => m.role !== 'tool').map((m) => `${m.role}:${m.text}`);
  check('chat view of a Codex chat', msgs.agentKind === 'codex' && msgs.sendVia === 'attach' && texts.join('|') === 'user:hello|assistant:PONG: hello|user:second\nline|assistant:PONG: second\nline|user:typed in the terminal|assistant:PONG: typed in the terminal' && msgs.messages.some((m) => m.tool?.title === 'echo hi'),
    texts.join(' | ').slice(0, 200));

  term.close();
  term2.close();
  await sleep(400);
  check('closing every view leaves the session running', (await api('GET', `/api/agents/${a.id}`)).data.attachable === true);
  const vs = await api('POST', `/api/agents/${a.id}/vscode`);
  check('Open in VS Code → 400 for Codex', vs.status === 400 && vs.data.error === 'not_supported', `${vs.status} ${vs.data.error}`);

  // A Codex chat has its own stable thread id from launch.
  const ne = await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', runIn: 'root', name: 'cx-empty', agentKind: 'codex' });
  const tmp = ne.data;
  check('a Codex chat with no first message → stable native ID before any rollout, with its name and project', ne.status === 200 && /^[0-9a-f-]{36}$/.test(tmp.id || '') && tmp.attachable === true && tmp.status === 'idle' && tmp.name === 'cx-empty' && tmp.projectId === 'alpha' && tmp.agentKind === 'codex',
    `${ne.status} ${JSON.stringify(ne.data).slice(0, 220)}`);
  check('… it is in the list of chats', (await api('GET', '/api/agents')).data.some((x) => x.id === tmp.id));
  const tmsgs = (await api('GET', `/api/agents/${tmp.id}/messages`)).data;
  check('… its chat view is empty and sends into the session', Array.isArray(tmsgs.messages) && tmsgs.messages.length === 0 && tmsgs.sendVia === 'attach', JSON.stringify(tmsgs).slice(0, 160));
  const tt = openWs(`/ws/term?agent=${tmp.id}&cols=100&rows=30`);
  await tt.opened;
  check('… its terminal shows Codex', await waitFor(() => /Fake Codex/.test(strip(tt.text)), 5000), strip(tt.text).replace(/\s+/g, ' ').slice(0, 120));
  const firstSend = await api('POST', `/api/agents/${tmp.id}/send`, { text: 'first words', submit: true });
  check('a blinking cursor does not prevent input at the Codex prompt', tt.text.includes('\x1b[?25h') && firstSend.data.ok);
  await sleep(500);
  const renamed = events.frames.map(f => JSON.parse(f)).find(e => e.type === 'agent_renamed' && e.from === tmp.id);
  check('the first message keeps its ID and terminal connection', firstSend.data.ok && !renamed && tt.readyState === WebSocket.OPEN);
  const realId = tmp.id;
  const got = await waitFor(async () => { const x = (await api('GET', `/api/agents/${realId}`)).data; return x.lastReply === 'PONG: first words' && x; }, 10000);
  check('… the chat under its real id keeps its name and project and has the reply', got && got.name === 'cx-empty' && got.projectId === 'alpha' && got.attachable === true, JSON.stringify(got || {}).slice(0, 200));
  check('… the original ID remains reachable', (await api('GET', `/api/agents/${tmp.id}`)).status === 200);
  check('… the open terminal goes on (the same session)', await waitFor(() => /PONG: first words/.test(strip(tt.text)), 5000), strip(tt.text).replace(/\s+/g, ' ').slice(-120));
  tt.close();
  await api('POST', `/api/agents/${realId}/stop`);

  // Closed before its first message: the chat is gone, and nothing is left of it.
  const gone = (await api('POST', '/api/agents', { spaceId: 'cxdemo', name: 'cx-gone', agentKind: 'codex' })).data;
  const before = fs.readdirSync(path.join(home, 'sessions'), { recursive: true }).filter((f) => String(f).endsWith('.jsonl')).length;
  await api('POST', `/api/agents/${gone.id}/stop`);
  const vanished = await waitFor(async () => (await api('GET', `/api/agents/${gone.id}`)).status === 404 && !(await api('GET', '/api/agents')).data.some((x) => x.id === gone.id), 5000);
  const state = JSON.parse(fs.readFileSync(path.join(HOME_DIR, 'state.json'), 'utf8'));
  const after = fs.readdirSync(path.join(home, 'sessions'), { recursive: true }).filter((f) => String(f).endsWith('.jsonl')).length;
  check('a Codex chat closed before its first message disappears (no rollout, no name kept)', /^[0-9a-f-]{36}$/.test(gone.id || '') && vanished && !state.agents?.[gone.id] && after === before,
    `${gone.id} vanished=${!!vanished} flags=${JSON.stringify(state.agents?.[gone.id])} rollouts ${before}→${after}`);

  // Stop, then a message brings it back
  const st = await api('POST', `/api/agents/${a.id}/stop`);
  const dormant = await waitFor(async () => { const x = (await api('GET', `/api/agents/${a.id}`)).data; return x.status === 'dormant' && !x.attachable && x; }, 5000);
  check('stop → dormant, still listed with its name', st.data.ok && dormant && dormant.name === 'cx-first', `${JSON.stringify(st.data)} ${dormant?.status}`);
  const wake = await api('POST', `/api/agents/${a.id}/send`, { text: 'after stop', submit: true });
  const woke = await waitFor(async () => { const x = (await api('GET', `/api/agents/${a.id}`)).data; return x.lastReply === 'PONG: after stop' && x; }, 10000);
  check('send to a stopped Codex chat → codex resume <id> <prompt>', wake.data.ok && wake.data.via === 'resume' && woke && woke.attachable, `${JSON.stringify(wake.data)} ${woke?.status}`);
  const resumed = launches().filter((x) => x.includes('resume')).at(-1) || [];
  check('… resumed with the same brief (Codex adds developer instructions again only when they change)', briefOf(resumed) === said, JSON.stringify(resumed).slice(0, 200));
  const term3 = openWs(`/ws/term?agent=${a.id}&cols=100&rows=30`);
  await term3.opened;
  check('the terminal shows the resumed session', await waitFor(() => /resumed/.test(strip(term3.text)), 5000), strip(term3.text).replace(/\s+/g, ' ').slice(0, 120));
  term3.close();

  // The same chat open in another terminal (a Codex of its own): Real does not start it twice; Move here ends it there
  // (and puts that terminal's modes back), then runs it in Real.
  await api('POST', `/api/agents/${a.id}/stop`);
  // Like a real terminal: a shell runs Codex and stays when it ends, so the terminal is still there to reset.
  const other = pty.spawn('/bin/sh', ['-c', `"${FAKE}" resume ${a.id}; echo shell-back; sleep 30`], { cwd: WORK, cols: 100, rows: 30, env: { ...process.env, CODEX_HOME: home } });
  let otherOut = '';
  other.onData((d) => { otherOut += d; });
  await waitFor(() => /resumed/.test(strip(otherOut)), 5000);
  // Another program reading the same file (an editor, tail -f) is never the one ended.
  const reader = spawn('tail', ['-f', path.join(home, 'sessions', String(rollouts[0]))], { stdio: 'ignore' });
  await sleep(300);
  const twice = await api('POST', `/api/agents/${a.id}/resume`);
  const parentOf = (pid) => { try { return Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)]).toString().trim()); } catch { return null; } };
  check('resume while a Codex in another terminal has it open → 409 live_elsewhere with its pid', twice.status === 409 && twice.data.error === 'live_elsewhere' && parentOf(twice.data.pid) === other.pid,
    `${twice.status} ${twice.data.error} pid=${twice.data.pid} (shell ${other.pid})`);
  const moved = await api('POST', `/api/agents/${a.id}/take-over`);
  const ended = await waitFor(() => /shell-back/.test(otherOut), 4000);
  await sleep(300);
  check('Move here (take-over) → the other terminal\'s Codex ends, the chat runs in Real', moved.status === 200 && moved.data.attachable === true && !!ended,
    `${moved.status} attachable=${moved.data.attachable} ended=${!!ended} ${moved.data.message || ''}`);
  check('… and that terminal gets its modes back (keyboard protocol, focus events, cursor)', otherOut.includes('\x1b[<10u\x1b[?1004l'), JSON.stringify(otherOut.slice(-60)));
  check('… a tail -f on the same file is left alone', reader.exitCode === null && reader.signalCode === null, `${reader.exitCode} ${reader.signalCode}`);
  reader.kill();
  other.kill();
  const t5 = openWs(`/ws/term?agent=${a.id}&cols=100&rows=30`);
  await t5.opened;
  check('… the terminal in Real shows it resumed', await waitFor(() => /resumed/.test(strip(t5.text)), 5000), strip(t5.text).replace(/\s+/g, ' ').slice(0, 120));
  t5.close();

  // An admin policy that allows only read-only and workspace-write: Codex refuses full access and exits.
  await api('POST', `/api/agents/${a.id}/stop`);
  await waitFor(async () => (await api('GET', `/api/agents/${a.id}`)).data.status === 'dormant', 5000);
  fs.writeFileSync(path.join(home, 'managed-policy'), '');
  const pr = await api('POST', `/api/agents/${a.id}/resume`);
  check('Codex policy refuses full access → resume runs it without the flag', pr.status === 200 && pr.data.attachable === true, `${pr.status} ${JSON.stringify(pr.data).slice(0, 200)}`);
  const pc = await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', runIn: 'root', name: 'cx-policy', prompt: 'hi', agentKind: 'codex' });
  check('… and a new Codex chat starts in that Space too', pc.status === 200 && pc.data.attachable === true, `${pc.status} ${JSON.stringify(pc.data).slice(0, 200)}`);
  check('… the server log says why', /policy refused --dangerously-bypass-approvals-and-sandbox/.test(fs.readFileSync(path.join(SANDBOX, 'server.log'), 'utf8')));
  if (pc.data.id) await api('POST', `/api/agents/${pc.data.id}/stop`);
  fs.unlinkSync(path.join(home, 'managed-policy'));

  // Ask and Auto (lib/permissions.js); a policy without the reviewer Auto needs.
  const withMode = async (permissions, name = `cx-${permissions}`) => {
    const r = await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', runIn: 'root', name, prompt: 'hi', agentKind: 'codex', permissions });
    const argv = launches().at(-1) || [];
    if (r.data.id) { await api('POST', `/api/agents/${r.data.id}/stop`); await api('DELETE', `/api/agents/${r.data.id}`); }
    return { ok: r.status === 200 && r.data.attachable, argv, text: JSON.stringify(argv.filter((x) => !x.startsWith('developer_instructions'))) };
  };
  const asks = (argv) => argv[argv.indexOf('-s') + 1] === 'read-only' && argv[argv.indexOf('-a') + 1] === 'on-request' && argv.includes('approvals_reviewer="user"') && !argv.includes('--approve-for-me');
  const ask = await withMode('ask');
  check('Codex with Ask: read-only, on-request, the user answers', ask.ok && asks(ask.argv), ask.text);
  let auto = await withMode('auto');
  check('Codex with Auto: --approve-for-me', auto.ok && auto.argv.includes('--approve-for-me') && !auto.argv.includes('-s'), auto.text);
  fs.writeFileSync(path.join(home, 'no-reviewer'), '');
  auto = await withMode('auto', 'cx-auto-2');
  check('… not available there: it starts with Ask instead', auto.ok && asks(auto.argv), auto.text);
  fs.unlinkSync(path.join(home, 'no-reviewer'));

  const empty = await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', name: 'cx-persistent', agentKind: 'codex', persistEmpty: true });
  const blank = empty.data;
  check('Create without a prompt opens an attachable Codex session in the chosen project',
    empty.status === 200 && blank.attachable && blank.account === 'codex-cxdemo' && blank.cwd === path.join(WORK, 'alpha'),
    `${empty.status} ${blank.name}`);
  if (blank.id) {
    const viewer = openWs(`/ws/term?agent=${blank.id}&cols=100&rows=30`);
    await viewer.opened;
    const ready = await waitFor(() => strip(viewer.text).includes('› Ask Codex'), 5000);
    const chat = (await api('GET', `/api/agents/${blank.id}/messages`)).data;
    check('the regular terminal is ready with no messages', ready && chat.messages?.length === 0);
    viewer.send('My first message');
    viewer.send('\r');
    const replied = await waitFor(() => strip(viewer.text).includes('PONG: My first message'), 8000);
    const after = (await api('GET', `/api/agents/${blank.id}/messages`)).data;
    check('the first terminal input belongs to the same chat exactly once', replied && after.messages?.filter(m => m.role === 'user').length === 1);
    viewer.close();
    await api('POST', `/api/agents/${blank.id}/stop`);
  }

  // Branch…: a new thread with the conversation (Codex's fork), running, in the same place; the first goes on.
  const t0 = Date.now();
  const br = await api('POST', `/api/agents/${a.id}/branch`, {});
  check('… branchedAt: when it was made (its Chat view starts there)', br.data?.branchedAt >= t0 && br.data.branchedAt <= Date.now(), `${br.data?.branchedAt} ${t0}`);
  check('Branch… a Codex chat: a new running chat in the same project, branched from it, named as Codex names it (its first message)',
    br.status === 200 && br.data.id !== a.id && br.data.attachable && br.data.branchOf === a.id && br.data.projectId === 'alpha' && br.data.name === 'hello',
    `${br.status} ${JSON.stringify(br.data).slice(0, 300)}`);
  const brNamed = await api('POST', `/api/agents/${a.id}/branch`, { name: 'cx-try-b' });
  check('… with a name: that name', brNamed.status === 200 && brNamed.data.name === 'cx-try-b' && brNamed.data.branchOf === a.id, `${brNamed.status} ${brNamed.data.name || brNamed.data.message}`);
  const brTaken = await api('POST', `/api/agents/${a.id}/branch`, { name: 'cx-first' });
  check('… a name in use: 409 name_taken', brTaken.status === 409 && brTaken.data.error === 'name_taken', String(brTaken.status));
  for (const x of [br.data, brNamed.data]) if (x?.id) await api('POST', `/api/agents/${x.id}/stop`);
  const unnamed = await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', runIn: 'root', prompt: 'tidy the readme', agentKind: 'codex' });
  check('New Codex chat without a name: Codex names it (its first message)', unnamed.status === 200 && unnamed.data.name === 'tidy the readme', `${unnamed.status} ${unnamed.data.name || unnamed.data.message}`);
  if (unnamed.data.id) await api('POST', `/api/agents/${unnamed.data.id}/stop`);
  // The native terminal can move between several persistent threads. Their identities must stay separate.
  const create = async opts => (await api('POST', '/api/agents', { spaceId: 'cxdemo', agentKind: 'codex', ...opts })).data;
  const agent = async id => (await api('GET', `/api/agents/${id}`)).data;
  const target = await create({ projectId: 'beta', prompt: 'beta notes' });
  const source = await create({ projectId: 'alpha', runIn: 'root', name: 'planning', prompt: 'alpha notes' });
  await waitFor(async () => (await agent(source.id)).lastReply && (await agent(target.id)).lastReply, 8000);
  await api('POST', `/api/agents/${target.id}/stop`);
  await api('PATCH', `/api/agents/${source.id}`, { pinned: true, name: 'Pinned plan' });
  const viewer = openWs(`/ws/term?agent=${source.id}&cols=100&rows=30`);
  await viewer.opened;
  const switchTo = async (from, command) => {
    const at = events.frames.length;
    viewer.send(command + '\r');
    const ev = await waitFor(() => events.frames.slice(at).map(f => JSON.parse(f)).find(e => e.type === 'agent_renamed' && e.from === from), 5000, 40);
    if (!ev) throw new Error(`No terminal switch for ${command}`);
    return agent(ev.to);
  };
  const fork = await switchTo(source.id, '/fork');
  check('/fork keeps the Space when Codex reports its resolved path',
    fork.cwd === WORK && fork.spaceId === source.spaceId && fork.projectId === 'alpha', `${fork.spaceId}/${fork.projectId}`);
  const original = await agent(source.id);
  check('/fork keeps the source name, project and pin on the original thread',
    original.name === 'Pinned plan' && original.pinned && original.projectId === 'alpha' && !original.attachable);
  check('/fork keeps the project and records the direct parent, with fresh activity and no copied pin or title',
    fork.id !== source.id && fork.pid === source.pid && fork.branchOf === source.id && fork.projectId === 'alpha' &&
    !fork.pinned && fork.name === 'alpha notes' && !fork.lastPrompt && !fork.lastReply && fork.userCount === 0);
  viewer.send('fork only\r');
  const finished = await waitFor(async () => (await agent(fork.id)).lastReply === 'PONG: fork only', 8000);
  check('a turn from the same terminal updates only the fork', finished && (await agent(source.id)).lastReply === 'PONG: alpha notes');
  const resumedTarget = await switchTo(fork.id, `/resume ${target.id}`);
  check('/resume does not send the launch project brief into another chat',
    protocol().at(-1)[1] === 'thread/resume' && protocol().at(-1)[2] === null);
  check('/resume in another project restores the target identity and its own last turn',
    resumedTarget.id === target.id && resumedTarget.pid === source.pid && resumedTarget.projectId === 'beta' &&
    resumedTarget.name === 'beta notes' && !resumedTarget.pinned && !resumedTarget.branchOf &&
    resumedTarget.lastPrompt === 'beta notes' && resumedTarget.lastReply === 'PONG: beta notes' && resumedTarget.userCount === 1,
    JSON.stringify([resumedTarget.lastPrompt, resumedTarget.lastReply, resumedTarget.userCount]));
  const savedFork = await agent(fork.id);
  check('the fork keeps its own branch and project after switching away', savedFork.branchOf === source.id && savedFork.projectId === 'alpha' && !savedFork.attachable);
  const graph = async () => (await api('GET', '/api/graph?space=cxdemo')).data.edges;
  const fromSource = (e) => e.source === source.id && e.target === fork.id;
  const links = (await graph()).filter(fromSource);
  check('Map links the original to the fork exactly once as a branch', links.length === 1 && links[0].type === 'branches');
  await api('PATCH', `/api/agents/${fork.id}`, { archived: true });
  check('Map drops the branch link when the fork is archived', !(await graph()).some(fromSource));
  const backToSource = await switchTo(target.id, `/resume ${source.id}`);
  check('/resume returns to the original chat with its own flags', backToSource.id === source.id && backToSource.pinned &&
    backToSource.name === 'Pinned plan' && backToSource.projectId === 'alpha' && !backToSource.branchOf);
  const fresh = await switchTo(source.id, '/new');
  check('/new starts empty without renaming the previous chat', fresh.attachable && !fresh.pinned && !fresh.lastReply &&
    !fresh.lastPrompt && !fresh.userCount && fresh.name !== 'Pinned plan' && (await agent(source.id)).name === 'Pinned plan');
  const existing = await switchTo(fresh.id, `/resume ${a.id}`);
  const reused = events.frames.map(f => JSON.parse(f)).find(e => e.type === 'agent_renamed' && e.from === fresh.id);
  check('/resume of an open chat reuses its own terminal and releases the previous socket',
    reused?.reuse && existing.id === a.id && existing.pid === pr.data.pid && existing.pid !== fresh.pid &&
    await waitFor(() => viewer.readyState === WebSocket.CLOSED, 5000));
  viewer.close();
  check('an unsent /new leaves no chat', await waitFor(async () => (await api('GET', `/api/agents/${fresh.id}`)).status === 404, 5000));
  const keepNoName = await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', agentKind: 'codex', persistEmpty: true });
  check('… but one kept without a first message needs a name (400 bad_name)', keepNoName.status === 400 && keepNoName.data.error === 'bad_name', String(keepNoName.status));

  // An expired login
  await api('POST', `/api/agents/${a.id}/stop`);
  fs.writeFileSync(path.join(home, 'expired'), '');
  const t4 = openWs(`/ws/term?agent=${a.id}&cols=100&rows=30`);
  await t4.opened;
  const out = await waitFor(async () => { const s = (await api('GET', '/api/spaces')).data.find((x) => x.id === 'cxdemo'); return s.accounts.codex.loggedIn === false && s; }, 8000);
  check('Codex says its login expired → the Codex account shows signed out (expired)', out && out.accounts.codex.problem === 'expired', JSON.stringify(out?.accounts?.codex || {}).slice(0, 160));
  check('… and the Space list was pushed', events.frames.some((f) => JSON.parse(f).type === 'spaces'));
  t4.close();
  await api('POST', `/api/agents/${a.id}/stop`);
  const again = await api('POST', '/api/agents', { spaceId: 'cxdemo', name: 'cx-second', prompt: 'x', agentKind: 'codex' });
  check('a new Codex chat while expired → 401', again.status === 401 && again.data.agent === 'codex', `${again.status} ${again.data.error}`);
  const login2 = await api('POST', '/api/accounts/codex-cxdemo/login', {});
  const done2 = await waitFor(async () => { const r = await api('GET', `/api/logins/${login2.data.loginId}`); return ['done', 'failed'].includes(r.data.state) && r.data; }, 15000);
  check('signing in again clears it', done2?.state === 'done' && done2.account?.loggedIn === true && !done2.account?.problem, `${done2?.state} ${JSON.stringify(done2?.account || {}).slice(0, 120)}`);

  // The account's own developer_instructions win: an override would replace them. The account's config.toml is a link
  // to ~/.codex/config.toml: take the link out and write a file of the test's own ('wx' never follows a link), then
  // put the link back, so the user's config is never touched.
  const cfg = path.join(home, 'config.toml');
  const linked = fs.lstatSync(cfg, { throwIfNoEntry: false })?.isSymbolicLink() ? fs.readlinkSync(cfg) : null;
  fs.rmSync(cfg, { force: true });
  fs.writeFileSync(cfg, 'developer_instructions = "my own rules"\n', { flag: 'wx' });
  const own = (await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', name: 'cx-own', prompt: 'hi', agentKind: 'codex' })).data;
  const ownArgs = launches().at(-1) || [];
  check('a Codex account whose config.toml sets developer_instructions gets no brief', own?.id && !ownArgs.some((x) => String(x).startsWith('developer_instructions=')), JSON.stringify(ownArgs).slice(0, 200));
  if (own?.id) await api('POST', `/api/agents/${own.id}/stop`);
  fs.rmSync(cfg, { force: true });
  if (linked) fs.symlinkSync(linked, cfg);

  const back = await api('PUT', '/api/spaces/cxdemo/account', { agent: 'codex', account: 'default' });
  const ctx2 = JSON.parse(fs.readFileSync(ctxFile, 'utf8')).contexts.cxdemo;
  check('PUT account default → back to ~/.codex (codex_home removed)', back.status === 200 && back.data.account?.id === 'codex' && !('codex_home' in ctx2), `${back.status} ${back.data.account?.id}`);
  events.close();

  // The server stops under an open terminal: the page must see that the server went away, not that the chat ended.
  const last = (await api('POST', '/api/agents', { spaceId: 'cxdemo', projectId: 'alpha', name: 'cx-last', prompt: 'hi', agentKind: 'codex' })).data;
  const open = openWs(`/ws/term?agent=${last.id}&cols=100&rows=30`);
  await waitFor(() => /Fake Codex/.test(strip(open.text)), 5000);
  const saved = await waitFor(() => fs.existsSync(path.join(USER_HOME, '.codex', 'sessions')) && fs.readdirSync(path.join(USER_HOME, '.codex', 'sessions'), { recursive: true }).map(String).find((f) => f.endsWith(`${last.id}.jsonl`)), 5000);
  check("a chat in the default account is saved in the test's own home", !!saved, saved);
  const code = new Promise((resolve) => open.once('close', resolve));
  server.kill('SIGTERM');
  const closed = await Promise.race([code, sleep(5000)]);
  check('the server stops → its terminals close with 1001 (attach again), not 1000 (the chat ended)', closed === 1001, closed);
}

async function cleanup() {
  if (server) {
    server.kill('SIGTERM');
    await sleep(500);
  }
  fs.rmSync(SANDBOX, { recursive: true, force: true });
}

try {
  await main();
} catch (e) {
  check('codex test run completed', false, e.stack || e.message);
} finally {
  await cleanup();
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
