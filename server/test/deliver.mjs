#!/usr/bin/env node
// Phone → chat in a VS Code terminal, end to end, with a test-owned session only:
// an interactive `claude --model haiku` in a shell PTY plays the VS Code terminal, the Contexts extension runs with a
// mocked `vscode` module, and the chat is read back through GET /api/agents/:id/messages.
// Run: node test/deliver.mjs   (needs ~/work/projects/contexts/vscode-extension/extension.js, or CONTEXTS_EXTENSION)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeSandboxTranscripts, untilStopped } from './sandbox-cleanup.mjs';

const require = createRequire(import.meta.url);
const pty = require('node-pty');
const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DEMO = path.join(SERVER_DIR, '..', '.sandbox', 'demo');
const EXT = process.env.CONTEXTS_EXTENSION || path.join(os.homedir(), 'work/projects/contexts/vscode-extension/extension.js');
const PORT = Number(process.env.DELIVER_TEST_PORT || 47807);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-deliver-test-'));
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[()][0-9A-B]/g, '');

function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}
async function api(method, p, body) {
  const res = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
async function waitFor(fn, ms, step = 500) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}

let server, shell, ext;
async function main() {
  if (!fs.existsSync(EXT)) { check('Contexts extension found', false, EXT); return; }
  if (!fs.existsSync(DEMO)) fs.mkdirSync(DEMO, { recursive: true });
  const home = path.join(TMP, 'orbit');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false } }));
  fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: {} }));
  server = spawn(process.execPath, ['index.js'], {
    cwd: SERVER_DIR, stdio: 'ignore',
    env: { ...process.env, ORBIT_HOME: home, ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'), ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1' },
  });
  await waitFor(async () => { try { return (await api('GET', '/api/health')).status === 200; } catch { return false; } }, 15000, 250);

  // The "VS Code terminal": a login shell running an interactive claude.
  const env = { ...process.env };
  delete env.CLAUDE_CONFIG_DIR;
  shell = pty.spawn('/bin/zsh', ['-f'], { cwd: DEMO, cols: 120, rows: 40, env });
  let screen = '';
  shell.onData((d) => { screen += d; if (screen.length > 200000) screen = screen.slice(-100000); });
  await sleep(500);
  shell.write('claude --model haiku --dangerously-skip-permissions\r');
  let ready = await waitFor(() => /bypass permissions|❯/.test(strip(screen)), 40000);
  // The sandbox is inside this repository, whose CLAUDE.md imports AGENTS.md: after AGENTS.md changes, Claude asks
  // once whether to allow that import. Enter keeps the default (No); then its prompt shows.
  if (ready && /externalCLAUDE\.mdfileimports/i.test(strip(screen).replace(/\s+/g, ''))) {
    screen = '';
    shell.write('\r');
    ready = await waitFor(() => /bypass permissions/.test(strip(screen)), 40000);
  }
  check('interactive claude started in the test terminal', !!ready, strip(screen).replace(/\s+/g, ' ').slice(-100));

  // The Contexts extension with a mocked vscode: one terminal, whose shell pid is ours.
  const typed = [];
  const terminal = { name: 'claude', processId: Promise.resolve(shell.pid), sendText: (t) => { typed.push(t); shell.write(t); } };
  const vscodeMock = { window: { terminals: [terminal] }, workspace: { workspaceFolders: [] }, commands: {} };
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? vscodeMock : load.call(this, req, ...rest); };
  process.env.ORBIT_PORT = String(PORT);
  ext = require(EXT)._test;
  Module._load = load;
  ext.connectReal();
  check('extension connected to Real (/ws/events?client=vscode)', await waitFor(() => ext.realConnected(), 5000, 100));

  const agent = await waitFor(async () => {
    const list = (await api('GET', '/api/agents?all=1')).data;
    return Array.isArray(list) && list.find((a) => a.cwd === DEMO && a.status === 'live_elsewhere');
  }, 20000);
  check('registry sees it as live_elsewhere (interactive, not attachable)', agent && !agent.attachable, agent ? `${agent.short} pid=${agent.pid}` : 'not found');
  if (!agent) return;

  const m0 = await api('GET', `/api/agents/${agent.id}/messages`);
  check('messages: sendVia vscode', m0.status === 200 && m0.data.sendVia === 'vscode' && m0.data.agentKind === 'claude', `${m0.status} sendVia=${m0.data.sendVia} n=${m0.data.messages?.length}`);

  const sent = await api('POST', `/api/agents/${agent.id}/send`, { text: 'Reply with exactly the word PONG and nothing else.', submit: true });
  check('send → typed into the VS Code terminal', sent.status === 200 && sent.data.via === 'vscode' && typed.some((t) => t.includes('PONG')), `${sent.status} ${JSON.stringify(sent.data)}`);
  const reply = await waitFor(async () => {
    const r = await api('GET', `/api/agents/${agent.id}/messages`);
    const msgs = r.data.messages || [];
    const u = msgs.find((m) => m.role === 'user' && m.text.includes('PONG'));
    const a = msgs.find((m) => m.role === 'assistant' && /PONG/.test(m.text));
    return u && a ? { u, a, cursor: r.data.cursor } : null;
  }, 90000, 1500);
  check('chat shows the message and the reply (transcript → messages)', !!reply, reply ? `user "${reply.u.text.slice(0, 40)}" → assistant "${reply.a.text.slice(0, 20)}"` : strip(screen).replace(/\s+/g, ' ').slice(-160));

  if (reply) {
    const multi = await api('POST', `/api/agents/${agent.id}/send`, { text: 'First line.\nSecond line: reply with exactly PING2.', submit: true });
    const got = await waitFor(async () => {
      const r = await api('GET', `/api/agents/${agent.id}/messages?after=${reply.cursor}`);
      const msgs = r.data.messages || [];
      const u = msgs.find((m) => m.role === 'user' && m.text.includes('First line.'));
      const a = msgs.find((m) => m.role === 'assistant' && /PING2/.test(m.text));
      return u && a ? { u, a } : null;
    }, 90000, 1500);
    check('multi-line text arrives as one message (bracketed paste); ?after= returns only new ones', multi.data.via === 'vscode' && got && got.u.text.includes('Second line'),
      got ? JSON.stringify(got.u.text) : 'no reply');
  }

  ext.closeReal();
  await sleep(300);
  const off = await api('POST', `/api/agents/${agent.id}/send`, { text: 'nobody hears this', submit: false });
  const m1 = await api('GET', `/api/agents/${agent.id}/messages?limit=5`);
  check('no VS Code window connected → 409 not_reachable, read-only with a reason', off.status === 409 && off.data.error === 'not_reachable' && m1.data.sendVia === null && !!m1.data.reason,
    `${off.status} ${off.data.error}; sendVia=${m1.data.sendVia}`);

  // Close the terminal session: the chat is now a dormant transcript. Sending wakes it as a background session.
  shell.write('/exit\r');
  const dormant = await waitFor(async () => {
    const a = ((await api('GET', '/api/agents?all=1')).data || []).find((x) => x.id === agent.id);
    return a && a.status === 'dormant' ? a : null;
  }, 20000);
  check('after /exit the chat is dormant', !!dormant, dormant?.status);
  if (!dormant) return;
  const m2 = await api('GET', `/api/agents/${agent.id}/messages?limit=5`);
  check('dormant chat: sendVia resume', m2.data.sendVia === 'resume', m2.data.sendVia);
  const woke = await api('POST', `/api/agents/${agent.id}/send`, { text: 'Reply with exactly the word PANG.', submit: true });
  createdBg = agent.id;
  const pang = await waitFor(async () => {
    const r = await api('GET', `/api/agents/${agent.id}/messages?limit=10`);
    return (r.data.messages || []).find((m) => m.role === 'assistant' && /PANG/.test(m.text));
  }, 120000, 2000);
  const after = ((await api('GET', '/api/agents?all=1')).data || []).find((x) => x.id === agent.id);
  check('send to a dormant chat resumes it in the background (same session) and the reply shows up', woke.status === 200 && woke.data.via === 'resume' && !!pang && after?.attachable,
    `${woke.status} via=${woke.data.via} reply=${pang ? pang.text.slice(0, 20) : 'none'} now=${after?.status}/${after?.attachable ? 'attachable' : '-'}`);
}

let createdBg = null;

removeSandboxTranscripts(path.dirname(DEMO)); // of a run that was killed
try {
  await untilStopped(main);
} catch (e) {
  check('deliver test completed', false, e.stack || e.message);
} finally {
  try { ext?.closeReal(); } catch {}
  if (shell) {
    try { shell.write('\x03'); await sleep(300); shell.write('\x03'); await sleep(300); shell.write('/exit\r'); } catch {}
    await sleep(1500);
    try { process.kill(-shell.pid, 'SIGTERM'); } catch {}
    try { shell.kill(); } catch {}
  }
  if (createdBg) {
    const { execFileSync } = await import('node:child_process');
    for (const cmd of ['stop', 'rm']) { try { execFileSync('claude', [cmd, createdBg.slice(0, 8)], { cwd: os.homedir(), stdio: 'ignore', timeout: 20000 }); } catch {} }
  }
  server?.kill('SIGTERM');
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
  // the interactive test chat and its resumed copy leave transcripts; Real would list them as chats
  console.log(`cleanup: transcript folders removed=${removeSandboxTranscripts(path.dirname(DEMO))}`);
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
