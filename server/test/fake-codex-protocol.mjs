// App-server and native remote client fixtures. Isolated CODEX_HOME only; no provider or account access.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import { createServer } from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
// Real passes no CODEX_HOME for the default account: then ~/.codex, as the real Codex (a test's own HOME).
const args = process.argv.slice(2), home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const wait = ms => new Promise(r => setTimeout(r, ms));
const files = () => { try { return fs.readdirSync(path.join(home, 'sessions'), { recursive: true }).map(f => path.join(home, 'sessions', f)).filter(f => f.endsWith('.jsonl')); } catch { return []; } };
const record = (t, type, payload) => fs.appendFileSync(t.path, JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n');
function persist(t) {
  if (t.path) return;
  const date = new Date().toISOString();
  const dir = path.join(home, 'sessions', ...date.slice(0, 10).split('-'));
  fs.mkdirSync(dir, { recursive: true });
  t.path = path.join(dir, `rollout-${date.slice(0, 19).replaceAll(':', '-')}-${t.id}.jsonl`);
  fs.writeFileSync(t.path, '');
  record(t, 'session_meta', { id: t.id, cwd: t.cwd, timestamp: date, source: 'cli', ...(t.base ? { forked_from_id: t.base.id, history_base: { thread_id: t.base.id, end_byte_offset: fs.statSync(t.base.path).size } } : {}) });
  t.fd = fs.openSync(t.path, 'a');
}
function view(t) { return { id: t.id, cwd: t.cwd, path: t.path, name: t.name, preview: t.preview || '', createdAt: t.createdAt, updatedAt: t.createdAt, status: t.status, turns: [], forkedFromId: t.base?.id }; }
export async function server() {
  const threads = new Map();
  function get(id) {
    if (threads.has(id)) return threads.get(id);
    const file = files().find(f => f.endsWith(`${id}.jsonl`));
    if (!file) throw new Error('No saved session found');
    const records = fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const prompt = records.find(r => r.payload?.item?.type === 'UserMessage')?.payload.item.content?.[0]?.text;
    const t = { id, cwd: records[0].payload.cwd, path: file, createdAt: Date.now() / 1000, status: { type: 'idle' }, preview: prompt, peers: new Set(), fd: fs.openSync(file, 'a') };
    threads.set(id, t); return t;
  }
  const notify = (t, method, params) => { for (const ws of t.peers) if (ws.readyState === 1) ws.send(JSON.stringify({ method, params: { threadId: t.id, ...params } })); };
  async function turn(t, text) {
    persist(t); t.preview ||= text;
    const turn = { id: crypto.randomUUID(), status: 'inProgress', items: [] }; t.turn = turn; t.status = { type: 'active', activeFlags: [] };
    record(t, 'event_msg', { type: 'task_started', turn_id: turn.id });
    record(t, 'event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text }] } });
    notify(t, 'turn/started', { turn });
    // The start falls out of the 256 KiB tail while the answer is still running.
    record(t, 'response_item', { type: 'function_call_output', output: 'x'.repeat(300 * 1024) });
    await wait(Number(process.env.FAKE_CODEX_TURN_MS || 1500));
    if (t.turn !== turn) return;
    const reply = `PONG: ${text}`;
    record(t, 'event_msg', { type: 'item_completed', item: { type: 'CommandExecution', command: ['echo hi'], aggregated_output: 'hi', status: 'completed', exit_code: 0 } });
    record(t, 'event_msg', { type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'output_text', text: reply }] } });
    record(t, 'event_msg', { type: 'task_complete', turn_id: turn.id, last_agent_message: reply });
    t.status = { type: 'idle' };
    notify(t, 'thread/status/changed', { status: t.status });
    turn.status = 'completed'; turn.items = [{ type: 'agentMessage', text: reply }];
    notify(t, 'turn/completed', { turn }); t.turn = null;
  }
  const http = createServer(), wss = new WebSocketServer({ server: http });
  wss.on('connection', ws => {
    ws.on('message', async d => {
      const m = JSON.parse(d); if (m.id === undefined) return;
      // What reached the app-server (the test reads the Space brief from it).
      if (process.env.FAKE_CODEX_ARGS_LOG && /^thread\/(start|resume|fork)$/.test(m.method)) fs.appendFileSync(process.env.FAKE_CODEX_ARGS_LOG, JSON.stringify(['protocol', m.method, m.params.developerInstructions ?? null]) + '\n');
      try {
        let result = {};
        if (m.method === 'thread/start' || m.method === 'thread/fork') {
          const base = m.method === 'thread/fork' ? get(m.params.threadId) : null;
          const t = { id: crypto.randomUUID(), cwd: base?.cwd || m.params.cwd, path: null, createdAt: Date.now() / 1000, status: { type: 'idle' }, peers: new Set([ws]), base, preview: base?.preview, name: base?.name };
          threads.set(t.id, t); if (base) persist(t); result = { thread: view(t) };
          if (base) result.thread.cwd = fs.realpathSync(t.cwd);
        } else if (m.method === 'thread/resume') {
          const t = get(m.params.threadId); t.peers.add(ws); result = { thread: view(t) };
        } else if (m.method === 'thread/name/set') { const t = get(m.params.threadId); t.name = m.params.name; persist(t); }
        else if (m.method === 'turn/start') { const t = get(m.params.threadId); void turn(t, m.params.input[0].text); result = { turn: t.turn }; }
        else if (m.method === 'turn/interrupt') {
          const t = get(m.params.threadId); if (t.turn) { t.turn.status = 'interrupted'; notify(t, 'turn/completed', { turn: t.turn }); t.turn = null; t.status = { type: 'idle' }; }
        }
        ws.send(JSON.stringify({ id: m.id, result }));
      } catch (e) { ws.send(JSON.stringify({ id: m.id, error: { message: e.message } })); }
    });
    ws.on('close', () => { for (const t of threads.values()) t.peers.delete(ws); });
  });
  // Like Codex: a Unix socket, or loopback TCP that takes only the capability token (Real for Windows).
  const listen = args[args.indexOf('--listen') + 1];
  if (!listen.startsWith('ws://')) return http.listen(listen.replace('unix://', ''));
  const token = fs.readFileSync(args[args.indexOf('--ws-token-file') + 1], 'utf8').trim();
  wss.shouldHandle = req => req.headers.authorization === `Bearer ${token}`;
  const { hostname, port } = new URL(listen);
  http.listen(+port, hostname);
}
export async function terminal() {
  const remote = args[args.indexOf('--remote') + 1];
  const tokenEnv = args.includes('--remote-auth-token-env') ? args[args.indexOf('--remote-auth-token-env') + 1] : null;
  const ws = remote.startsWith('ws://')
    ? new WebSocket(remote, { headers: tokenEnv ? { Authorization: `Bearer ${process.env[tokenEnv]}` } : {} })
    : new WebSocket('ws://localhost', { createConnection: () => net.createConnection(remote.replace('unix://', '')) });
  const pending = new Map(); let seq = 0;
  const request = (method, params) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  ws.on('message', d => {
    const m = JSON.parse(d), p = pending.get(m.id);
    if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    if (m.method === 'turn/completed') process.stdout.write(`\r\n• ${m.params.turn.items?.[0]?.text || ''}\r\n› Ask Codex to do anything\r\n`);
  });
  ws.on('close', () => process.exit(0)); ws.on('error', () => process.exit(1));
  await new Promise(r => ws.once('open', r)); await request('initialize', {});
  const flags = new Set(['--remote', '--remote-auth-token-env', '-c', '-C', '-m', '-s', '-a', '--model', '--sandbox', '--ask-for-approval']);
  const pos = []; let cwd = process.cwd();
  for (let i = 0; i < args.length; i++) { if (flags.has(args[i])) { if (args[i] === '-C') cwd = args[i + 1]; i++; } else if (!args[i].startsWith('-')) pos.push(args[i]); }
  const resume = pos[0] === 'resume'; if (resume) pos.shift();
  const id = resume ? pos.shift() : null;
  let { thread } = await request(resume ? 'thread/resume' : 'thread/start', { cwd, threadId: id });
  process.stdout.write(`>_ Fake Codex${resume ? ' (resumed)' : ''}\r\n› Ask Codex to do anything\r\n`);
  const send = async text => {
    if (text === '/fork' || text === '/new' || text.startsWith('/resume ')) {
      const method = text === '/fork' ? 'thread/fork' : text === '/new' ? 'thread/start' : 'thread/resume';
      ({ thread } = await request(method, text === '/new' ? { cwd } : { cwd, threadId: text.split(' ')[1] || thread.id }));
      process.stdout.write(`\r\nSwitched to ${thread.id}\r\n› Ask Codex to do anything\r\n`);
      return;
    }
    const result = await request('turn/start', { threadId: thread.id, input: [{ type: 'text', text }] });
    // Native Codex prefetches ephemeral threads while a root answer runs. They must not rename the tab.
    await request('thread/start', { cwd, ephemeral: true });
    return result;
  };
  if (pos.length) await send(pos.join(' '));
  // An idle Codex prompt can keep redrawing its cursor until the first input.
  const cursor = !pos.length && setInterval(() => process.stdout.write('\x1b[?25l\x1b[?25h'), 100);
  let draft = '', pasting = false;
  process.stdin.setRawMode(true); process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => {
    clearInterval(cursor);
    while (d.length) {
      if (d.startsWith('\x1b[200~')) { pasting = true; d = d.slice(6); continue; }
      if (d.startsWith('\x1b[201~')) { pasting = false; d = d.slice(6); continue; }
      const c = d[0]; d = d.slice(1);
      if (c === '\x03') process.exit(0);
      if (c === '\r' && !pasting) { if (draft.trim()) void send(draft.trim()); draft = ''; }
      else if (c >= ' ' || c === '\n') { draft += c; process.stdout.write(c); }
    }
  });
}
