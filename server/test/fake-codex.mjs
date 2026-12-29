#!/usr/bin/env node
// A stand-in for the `codex` CLI in tests (ORBIT_CODEX_BIN): enough of `codex login [--device-auth]`, `codex login status`, a new
// session with a first prompt, `codex resume <id> [prompt]` and the TUI's input to test Real without an OpenAI account.
// It writes rollout files the way Codex 0.15x does, only under $CODEX_HOME (a test folder; never ~/.codex).
//
// A turn: task_started, the user message, a command, the reply "PONG: <text>", task_complete (FAKE_CODEX_TURN_MS).
// $CODEX_HOME/expired makes it print Codex's "sign in again" error instead of working.
// $CODEX_HOME/managed-policy stands for an admin policy that allows only read-only and workspace-write: asked for full
// access (--dangerously-bypass-approvals-and-sandbox), it refuses and exits, as Codex does. $CODEX_HOME/no-reviewer: one
// that does not allow --approve-for-me.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const TURN_MS = Number(process.env.FAKE_CODEX_TURN_MS || 1500);
const META_MS = Number(process.env.FAKE_CODEX_META_MS || 0);
const args = process.argv.slice(2);
const versionFile = process.env.FAKE_CODEX_VERSION_FILE;
if (args.includes('--version')) {
  const version = versionFile && fs.existsSync(versionFile) ? fs.readFileSync(versionFile, 'utf8') : '0.172.0';
  console.log('codex-cli ' + version);
  process.exit(0);
}
// os.userInfo() ignores $HOME: this is the folder of the person who runs the test, whose chat list must not get fake ones.
if (args[0] !== 'login' && path.resolve(HOME) === path.join(os.userInfo().homedir, '.codex')) {
  console.error('fake-codex: refuses to work in the real ~/.codex; give the test its own HOME or CODEX_HOME');
  process.exit(1);
}
if (args[0] === 'update') {
  if (!versionFile || args.length !== 1) process.exit(1);
  fs.appendFileSync(versionFile + '.log', 'update\n');
  if (fs.existsSync(versionFile + '.fail')) { console.error('private installer details'); process.exit(1); }
  if (!fs.existsSync(versionFile + '.stale')) fs.writeFileSync(versionFile, '0.180.0');
  process.exit(0);
}
// `codex delete --force <id>`: the thread and its sub-agents, as Codex 0.177 does. $CODEX_HOME/no-delete: it fails.
if (args[0] === 'delete') {
  if (fs.existsSync(path.join(HOME, 'no-delete'))) { console.error('Error: failed to delete session'); process.exit(1); }
  const root = path.join(HOME, 'sessions');
  const all = fs.readdirSync(root, { recursive: true }).map((f) => path.join(root, String(f))).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ f, m: JSON.parse(fs.readFileSync(f, 'utf8').split('\n')[0]).payload }));
  const drop = (id) => { for (const { f, m } of all) if (m.id === id) fs.rmSync(f, { force: true }); else if (m.source?.subagent?.thread_spawn?.parent_thread_id === id) drop(m.id); };
  if (!all.some(({ m }) => m.id === args.at(-1))) { console.error('Error: failed to delete session'); process.exit(1); }
  drop(args.at(-1));
  console.log(`Deleted session ${args.at(-1)}.`);
  process.exit(0);
}
if (args[0] === 'app-server' && args.includes('--listen')) {
  if (process.env.FAKE_CODEX_ARGS_LOG) fs.appendFileSync(process.env.FAKE_CODEX_ARGS_LOG, JSON.stringify(args) + '\n');
  await (await import('./fake-codex-protocol.mjs')).server();
  await new Promise(() => {});
}
// What Real passed (the test reads the Space brief from it).
if (process.env.FAKE_CODEX_ARGS_LOG) fs.appendFileSync(process.env.FAKE_CODEX_ARGS_LOG, JSON.stringify(args) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (s) => process.stdout.write(s);

function idToken(email) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64({ email, 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } })}.sig`;
}

// ---- login --------------------------------------------------------------------------------------------------------

if (args[0] === 'login' && args[1] === 'status') {
  // The real default account is never read: it just counts as signed in.
  if (!process.env.CODEX_HOME) { console.log('Logged in using ChatGPT'); process.exit(0); }
  if (!fs.existsSync(HOME)) { console.error(`Error loading configuration: CODEX_HOME points to "${HOME}", but that path does not exist`); process.exit(1); }
  if (fs.existsSync(path.join(HOME, 'auth.json'))) { console.log('Logged in using ChatGPT'); process.exit(0); }
  console.log('Not logged in');
  process.exit(1);
}

if (args[0] === 'login') {
  if (args.includes('--device-auth')) {
    // as Codex 0.17x prints it, colours included
    out('Follow these steps to sign in with ChatGPT using device code authorization:\r\n\r\n1. Open this link in your browser and sign in to your account\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n\r\n');
    out('2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mFAKE-C0DE1\x1b[0m\r\n');
  } else {
    out('Starting local login server on http://localhost:1455.\r\nIf your browser did not open, navigate to this URL to authenticate:\r\n\r\n');
    out('https://auth.openai.com/oauth/authorize?response_type=code&client_id=fake&state=test\r\n');
  }
  await sleep(1200);
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(path.join(HOME, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { id_token: idToken('dev@acme.example') } }));
  try { fs.unlinkSync(path.join(HOME, 'expired')); } catch {}
  out('Successfully logged in\r\n');
  process.exit(0);
}

// ---- TUI ----------------------------------------------------------------------------------------------------------

const VALUE_FLAGS = new Set(['-c', '--config', '-C', '--cd', '-m', '--model', '-s', '--sandbox', '-a', '--ask-for-approval', '-p', '--profile']);
let cwd = process.cwd();
const pos = [];
const isResume = args[0] === 'resume';
for (let i = isResume ? 1 : 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--') { pos.push(...args.slice(i + 1)); break; }
  if (VALUE_FLAGS.has(a)) { if (a === '-C' || a === '--cd') cwd = args[i + 1]; i++; continue; }
  if (a.startsWith('-')) continue;
  pos.push(a);
}

const stamp = () => new Date().toISOString();
let file = null;
let id = null;
const write = (type, payload) => fs.appendFileSync(file, JSON.stringify({ timestamp: stamp(), type, payload }) + '\n');
// Like Codex, keep the rollout open while running: Real finds a Codex in another terminal by who holds the file.
let held = null;
const hold = () => { held ??= fs.openSync(file, 'a'); };

const newId = () => `01a2bc00-${crypto.randomUUID().slice(9)}`;
// Like Codex, the file can show up before its first line is in it (FAKE_CODEX_META_MS: how long it stays empty).
async function persistThread(emptyMs = 0) {
  const d = new Date();
  const dir = path.join(HOME, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  file = path.join(dir, `rollout-${d.toISOString().slice(0, 19).replace(/:/g, '-')}-${id}.jsonl`);
  if (emptyMs) {
    fs.writeFileSync(file, '');
    await new Promise((r) => setTimeout(r, emptyMs));
  }
  fs.writeFileSync(file, JSON.stringify({ timestamp: stamp(), type: 'session_meta', payload: { id, timestamp: stamp(), cwd, originator: 'codex_cli_rs', cli_version: '0.0.0-fake', source: 'cli', base_instructions: { text: 'x'.repeat(2000) } } }) + '\n');
}

if (args[0] === 'app-server') {
  for await (const line of createInterface({ input: process.stdin })) {
    const req = JSON.parse(line);
    if (req.method === 'initialized') continue;
    let result = {};
    if (req.method === 'thread/start') {
      id = newId();
      cwd = req.params.cwd;
      result = { thread: { id } };
    } else if (req.method === 'thread/fork') {
      // Like Codex 0.155: a new rollout whose history is a reference to the first one's (history_base).
      const dir = path.join(HOME, 'sessions');
      const src = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).find((f) => f.endsWith(`${req.params.threadId}.jsonl`));
      if (!src) { out(JSON.stringify({ id: req.id, error: { message: `no rollout found for thread id ${req.params.threadId}` } }) + '\n'); continue; }
      id = newId();
      cwd = JSON.parse(fs.readFileSync(src, 'utf8').split('\n')[0]).payload.cwd;
      await persistThread();
      const meta = JSON.parse(fs.readFileSync(file, 'utf8').split('\n')[0]);
      Object.assign(meta.payload, { forked_from_id: req.params.threadId, history_base: { thread_id: req.params.threadId, end_byte_offset: fs.statSync(src).size } });
      fs.writeFileSync(file, JSON.stringify(meta) + '\n');
      result = { thread: { id, forkedFromId: req.params.threadId } };
    } else if (req.method === 'thread/name/set' && req.params.threadId === id) {
      if (!file) persistThread();
    }
    out(JSON.stringify({ id: req.id, result }) + '\n');
  }
  process.exit(0);
}

function composer() {
  out('\r\n› Ask Codex to do anything\r\n');
}

if (fs.existsSync(path.join(HOME, 'managed-policy')) && args.includes('--dangerously-bypass-approvals-and-sandbox')) {
  console.error('Error: sandbox mode danger-full-access is not allowed by your organization (allowed: read-only, workspace-write)');
  process.exit(1);
}

if (fs.existsSync(path.join(HOME, 'no-reviewer')) && args.includes('--approve-for-me')) {
  console.error('Error: approvals_reviewer auto_review is not allowed by your organization (allowed: user)');
  process.exit(1);
}

if (fs.existsSync(path.join(HOME, 'expired'))) {
  out('\x1b[?2004h>_ Fake Codex\r\n');
  await sleep(300);
  out('■ Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.\r\n');
  composer();
  setInterval(() => {}, 1000);
} else {
  if (args.includes('--remote')) { await (await import('./fake-codex-protocol.mjs')).terminal(); await new Promise(() => {}); }
  if (isResume) {
    id = pos.shift();
    const dir = path.join(HOME, 'sessions');
    file = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).find((f) => f.endsWith(`${id}.jsonl`));
    if (!file) { console.error(`No saved session found with ID ${id}`); process.exit(1); }
    hold();
  }
  out(`\x1b[?2004h>_ Fake Codex${isResume ? ` (resumed ${id})` : ''}\r\n`);
  composer();

  let busy = Promise.resolve();
  const turn = (text) => {
    busy = busy.then(async () => {
      if (!file) {
        // Like Codex: the rollout is created with the first message. Ids share a prefix, like Codex's time-ordered ids.
        id = newId();
        await persistThread(META_MS);
        hold();
      }
      const turnId = crypto.randomUUID();
      write('event_msg', { type: 'task_started', turn_id: turnId });
      write('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>fake</environment_context>' }] });
      write('event_msg', { type: 'item_completed', turn_id: turnId, item: { type: 'UserMessage', id: crypto.randomUUID(), content: [{ type: 'text', text }] } });
      out(`\r\n› ${text}\r\n• Working\r\n`);
      await sleep(TURN_MS / 2);
      write('event_msg', { type: 'item_completed', turn_id: turnId, item: { type: 'CommandExecution', id: crypto.randomUUID(), command: ['/bin/zsh', '-lc', 'echo hi'], parsed_cmd: [{ type: 'unknown', cmd: 'echo hi' }], status: 'completed', aggregated_output: 'hi\n', exit_code: 0 } });
      await sleep(TURN_MS / 2);
      const reply = `PONG: ${text}`;
      write('event_msg', { type: 'item_completed', turn_id: turnId, item: { type: 'AgentMessage', id: crypto.randomUUID(), content: [{ type: 'output_text', text: reply }], phase: 'final_answer' } });
      write('event_msg', { type: 'task_complete', turn_id: turnId, last_agent_message: reply });
      out(`• ${reply}\r\n`);
      composer();
    });
  };
  if (pos[0]) turn(pos.join(' '));

  // Input: printable keys and bracketed pastes collect in the composer; Enter submits.
  let draft = '';
  let pasting = false;
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    let s = d;
    while (s.length) {
      if (s.startsWith('\x1b[200~')) { pasting = true; s = s.slice(6); continue; }
      if (s.startsWith('\x1b[201~')) { pasting = false; s = s.slice(6); continue; }
      if (s.startsWith('\x1b[I') || s.startsWith('\x1b[O')) { s = s.slice(3); continue; }
      const ch = s[0];
      s = s.slice(1);
      if (ch === '\x03') process.exit(0);
      if (ch === '\r' && !pasting) {
        const text = draft.trim();
        draft = '';
        if (text) turn(text);
        continue;
      }
      if (ch >= ' ' || ch === '\n') { draft += ch; out(ch); }
    }
  });
  process.on('SIGHUP', () => process.exit(0));
}
