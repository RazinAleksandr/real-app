// PTYs running `claude attach <id8>`: one per /ws/term socket, plus a pooled one per agent for /send.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CLAUDE_BIN, HOME, claudeEnv, sleep } from './util.js';

const require = createRequire(import.meta.url);
const pty = require('node-pty');

// node-pty's prebuilt spawn-helper sometimes loses its exec bit on install (posix_spawnp failed).
try {
  const base = path.dirname(require.resolve('node-pty/package.json'));
  for (const arch of ['darwin-arm64', 'darwin-x64']) {
    const helper = path.join(base, 'prebuilds', arch, 'spawn-helper');
    if (fs.existsSync(helper)) {
      const mode = fs.statSync(helper).mode;
      if (!(mode & 0o111)) fs.chmodSync(helper, mode | 0o755);
    }
  }
} catch {}

export function spawnPty(cmd, args, { cwd, cols = 120, rows = 36, env = process.env } = {}) {
  const dir = cwd && fs.existsSync(cwd) ? cwd : HOME;
  return pty.spawn(cmd, args, {
    name: 'xterm-256color',
    cols: Math.max(10, Math.min(1000, cols | 0 || 120)),
    rows: Math.max(5, Math.min(200, rows | 0 || 36)),
    cwd: dir,
    env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
  });
}

// Attach under the account whose background service runs the session (agent.configDir, null = default).
export function spawnAttach(agent, size = {}) {
  return spawnPty(CLAUDE_BIN, ['attach', agent.short], { ...size, cwd: agent.cwd, env: claudeEnv(agent.configDir) });
}

// Wait until the PTY has printed something and then been quiet for `quietMs` (the TUI has drawn).
export function waitQuiet(p, { quietMs = 800, maxMs = 10000 } = {}) {
  return new Promise((resolve) => {
    let last = 0;
    const start = Date.now();
    const sub = p.onData(() => { last = Date.now(); });
    const iv = setInterval(() => {
      const now = Date.now();
      if ((last && now - last >= quietMs) || now - start >= maxMs) {
        clearInterval(iv);
        sub.dispose();
        resolve();
      }
    }, 100);
  });
}

// While a stopped session wakes, `claude attach` prints "Waking session…" and then a transcript preview with a
// prompt of its own ("Session is starting, showing its transcript until then"); input typed there is lost. The real
// prompt is a ❯ printed after the last of these markers.
const WAKE_MARKERS = ['Waking session', 'Session is starting'];
export function promptReady(text) {
  const i = Math.max(...WAKE_MARKERS.map((m) => text.lastIndexOf(m)));
  return text.indexOf('\u276f', Math.max(0, i)) >= 0;
}

// Wait until the attach TUI shows its real input prompt and has then been quiet.
export function waitReady(p, { quietMs = 700, maxMs = 30000 } = {}) {
  return new Promise((resolve) => {
    let text = '';
    let last = 0;
    const start = Date.now();
    const sub = p.onData((d) => {
      last = Date.now();
      text = (text + d).slice(-20000);
    });
    const iv = setInterval(() => {
      const now = Date.now();
      const ready = promptReady(text);
      if ((ready && now - last >= quietMs) || now - start >= maxMs) {
        clearInterval(iv);
        sub.dispose();
        resolve(ready);
      }
    }, 100);
  });
}

// ---- pooled sender PTYs (POST /api/agents/:id/send) ----------------------------------------

const senders = new Map(); // sessionId -> {p, timer, ready, chain, alive}
const IDLE_MS = 60000;

function closeSender(id) {
  const s = senders.get(id);
  if (!s) return;
  senders.delete(id);
  clearTimeout(s.timer);
  try { s.p.kill(); } catch {}
}

// Reuse only while the session process is the same one: after a stop the old attach client may have
// dropped back to the agent view, where typed text must never go.
function getSender(agent) {
  let s = senders.get(agent.id);
  if (s && s.alive && s.pid === agent.pid && agent.pid) return s;
  if (s) closeSender(agent.id);
  const p = spawnAttach(agent, { cols: 120, rows: 40 });
  s = { p, pid: agent.pid, timer: null, alive: true, chain: Promise.resolve() };
  p.onData(() => {}); // keep the output drained
  s.ready = waitReady(p);
  p.onExit(() => {
    s.alive = false;
    if (senders.get(agent.id) === s) senders.delete(agent.id);
  });
  senders.set(agent.id, s);
  return s;
}

// Multi-line text goes in as a bracketed paste so newlines do not submit early.
function encodeText(text) {
  return text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text;
}

export function sendText(agent, text, submit) {
  const s = getSender(agent);
  const job = s.chain.then(async () => {
    await s.ready;
    if (!s.alive) throw new Error('attach exited before input could be sent');
    if (text) s.p.write(encodeText(text));
    if (submit) {
      await sleep(400);
      s.p.write('\r');
    }
    await sleep(150);
  });
  s.chain = job.catch(() => {});
  clearTimeout(s.timer);
  s.timer = setTimeout(() => closeSender(agent.id), IDLE_MS);
  s.timer.unref?.();
  return job;
}

export function closeSenderFor(id) {
  closeSender(id);
}

export function closeAllSenders() {
  for (const id of [...senders.keys()]) closeSender(id);
}
