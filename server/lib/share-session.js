// Read complete native turns and restore an independent session in the recipient's harness.
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { independentCodexHistory } from './share-codex-history.js';
import { createInterface } from 'node:readline';
import { CODEX_BIN, CODEX_DIR, CLAUDE_DIR, VERSION, codexEnv } from './util.js';
import { commandFor } from './launch.js';
import { codexUserText, codexAgentText } from './codex.js';
import { promptText } from './transcripts.js';
import { fail, LIMIT } from './share-workspace.js';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const supportedHarness = kind => kind === 'codex' || kind === 'claude';
const textOf = content => Array.isArray(content) ? content.filter(b => b?.type === 'text').map(b => b.text).join(' ') : '';
const setting = s => typeof s === 'string' && /^[a-z0-9][a-z0-9._:/-]{0,149}$/i.test(s) ? s : undefined;

// Keep byte boundaries of the original JSONL. Tool inputs, results, thinking blocks, attachments and compacted
// context are opaque records, never reconstructed from Real's display transcript.
export function nativeTurns(buf, kind) {
  if (!supportedHarness(kind)) fail('This agent does not support native chat sharing yet.');
  const turns = [];
  let start = 0, prompt = '', reply = '', active = false, model, effort, version, nativeId;
  const hash = createHash('sha256');
  while (start < buf.length) {
    const nl = buf.indexOf(10, start);
    if (nl < 0) break;
    const line = buf.subarray(start, nl + 1);
    start = nl + 1;
    hash.update(line);
    if (!line.toString().trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { fail('The native session contains an unreadable record.'); }
    let complete = false;
    if (kind === 'codex') {
      const p = o.payload || {};
      if (o.type === 'session_meta' && !nativeId) { nativeId = p.id; version = p.cli_version; }
      if (o.type === 'turn_context') { model = setting(p.model) || model; effort = setting(p.effort) || effort; }
      if (o.type === 'event_msg' && p.type === 'task_started') { active = true; prompt = ''; reply = ''; }
      const user = codexUserText(o);
      if (user) { active = true; prompt = user; }
      reply = codexAgentText(o) || reply;
      complete = o.type === 'event_msg' && p.type === 'task_complete';
      if (complete) reply = p.last_agent_message || reply;
    } else {
      if (o.isSidechain) continue;
      nativeId ||= o.sessionId;
      version = o.version || version;
      const user = promptText(o);
      if (user) { active = true; prompt = user; reply = ''; }
      if (o.type === 'assistant') {
        model = setting(o.message?.model) || model;
        reply = textOf(o.message?.content) || reply;
        complete = ['end_turn', 'stop_sequence', 'max_tokens'].includes(o.message?.stop_reason);
      }
      if (o.type === 'system' && o.subtype === 'turn_duration') complete = true;
    }
    if (complete && active) {
      turns.push({ key: hash.copy().digest('hex'), end: start, prompt: prompt.slice(0, 200), reply: reply.slice(0, 220),
        at: o.timestamp, model, effort, version: typeof version === 'string' ? version.slice(0, 80) : undefined });
      active = false;
    }
  }
  return { turns, active, nativeId };
}
export async function readNative(file, kind) {
  const fh = await fs.open(file);
  try {
    const { size } = await fh.stat();
    if (size > LIMIT) fail('This session exceeds the 64 MiB history limit.', 413);
    const buf = Buffer.alloc(size);
    // Read only the size observed at open, even if a turn is appended.
    let at = 0;
    while (at < size) {
      const { bytesRead } = await fh.read(buf, at, size - at, at);
      if (!bytesRead) break;
      at += bytesRead;
    }
    const data = buf.subarray(0, at);
    return { data, ...nativeTurns(data, kind) };
  } finally { await fh.close(); }
}

// A short-lived `codex app-server` on stdio, apart from the chats' shared backend. Started through launch.js like every
// other Codex: on Windows `codex` is an npm .cmd shim, which spawn() cannot run by itself.
export async function withCodexServer(cwd, home, action) {
  let c;
  try { c = commandFor(CODEX_BIN, ['app-server']); } catch (e) { fail(e.message, 409); }
  const proc = spawn(c.file, c.args, { cwd, env: codexEnv(home), stdio: ['pipe', 'pipe', 'ignore'], timeout: 20000, killSignal: 'SIGKILL', windowsHide: true });
  const closed = new Promise(resolve => proc.once('close', resolve));
  const reader = createInterface({ input: proc.stdout });
  const it = reader[Symbol.asyncIterator]();
  let failure;
  const failed = e => { failure = e; reader.close(); };
  proc.on('error', failed);
  proc.stdin.on('error', failed);
  async function rpc(n, method, params) {
    proc.stdin.write(JSON.stringify({ id: n, method, params }) + '\n');
    for (;;) {
      const line = await it.next();
      if (line.done) fail(failure?.message || 'Codex exited before importing the session.', 409);
      const r = JSON.parse(line.value);
      if (r.id !== n) continue;
      if (r.error) fail(r.error.message || 'Codex could not fork this session.', 409);
      return r.result;
    }
  }
  try {
    await rpc(1, 'initialize', { clientInfo: { name: 'real', version: VERSION }, capabilities: { experimentalApi: true } });
    proc.stdin.write('{"method":"initialized"}\n');
    return await action((method, params) => rpc(2, method, params));
  } finally {
    reader.close();
    proc.stdin.end();
    const timeout = setTimeout(() => proc.kill('SIGKILL'), 2000);
    try { await closed; } finally { clearTimeout(timeout); }
  }
}
export async function restoreNative(session, dir, cwd, account, localSource) {
  const data = Buffer.from(session.history, 'base64');
  if (data.length > LIMIT) fail('The shared history exceeds 64 MiB.');
  const { turns, nativeId } = nativeTurns(data, session.kind);
  const last = turns.at(-1);
  if (!uuid.test(nativeId) || !last || last.end !== data.length || last.key !== session.turn) fail('The native turn in this file is incomplete or has changed.');
  if (session.kind === 'codex') {
    const { id, bytes, timestamp } = await independentCodexHistory(data, session, localSource, cwd);
    const date = timestamp.slice(0, 10).split('-');
    const folder = path.join(account || CODEX_DIR, 'sessions', ...date);
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const file = path.join(folder, 'rollout-' + timestamp.slice(0, 19).replaceAll(':', '-') + '-' + id + '.jsonl');
    const tmp = file + '.partial';
    try {
      await fs.writeFile(tmp, bytes, { mode: 0o600, flag: 'wx' });
      await fs.link(tmp, file);
      try {
        // Read by the new stable identity before Real opens its terminal. This starts no writer.
        const { thread } = await withCodexServer(cwd, account, request => request('thread/read', { threadId: id, includeTurns: false }));
        if (thread?.id !== id) fail('Codex could not open the imported thread.', 409);
      } catch (e) { await fs.unlink(file); throw e; }
      return id;
    } finally { await fs.rm(tmp, { force: true }); }
  }
  const id = randomUUID();
  const project = path.join(account || CLAUDE_DIR, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  await fs.mkdir(project, { recursive: true, mode: 0o700 });
  // Entry UUIDs and parent links stay intact; only the outer session identity and workspace move.
  const history = data.toString().trimEnd().split('\n').filter(Boolean).map(line => {
    const rec = JSON.parse(line);
    if (rec.sessionId) rec.sessionId = id;
    if (rec.cwd) rec.cwd = cwd;
    return JSON.stringify(rec);
  }).join('\n') + '\n';
  const tmp = path.join(project, id + '.partial');
  await fs.writeFile(tmp, history, { mode: 0o600, flag: 'wx' });
  await fs.rename(tmp, path.join(project, id + '.jsonl'));
  return id;
}
