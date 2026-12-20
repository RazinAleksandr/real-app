// PTYs running `claude attach <id8>`: one per /ws/term socket (a viewer), plus a pooled one per agent for /send.
//
// A background session has ONE screen size for all its attach clients: the client that attached or resized last
// sets it for everyone, and the others get lines laid out for a different width (garbled). So /send types into an
// open viewer instead of attaching another client, a pooled sender is closed when a viewer opens, and a viewer
// that is shown again takes the size back (refit).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { CLAUDE_BIN, HOME, HttpError, claudeEnv, sleep, stripAnsi } from './util.js';
import { commandFor } from './launch.js';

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

// On Windows node-pty starts the program through ConPTY and does not look it up on PATH: launch.js finds it first
// (claude.exe, the script behind codex.cmd), and a missing one throws ENOENT as spawn() would.
export function spawnPty(cmd, args, { cwd, cols = 120, rows = 36, env = process.env } = {}) {
  const dir = cwd && fs.existsSync(cwd) ? cwd : HOME;
  const c = commandFor(cmd, args);
  return pty.spawn(c.file, c.args, {
    name: 'xterm-256color',
    cols: Math.max(10, Math.min(1000, cols | 0 || 120)),
    rows: Math.max(5, Math.min(200, rows | 0 || 36)),
    cwd: dir,
    env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
  });
}

// Attach under the account whose background service runs the session (agent.configDir, null = default).
export function spawnAttach(agent, size = {}) {
  return spawnPty(CLAUDE_BIN, ['attach', agent.job || agent.short], { ...size, cwd: agent.cwd, env: claudeEnv(agent.configDir) });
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

// ---- viewer PTYs (/ws/term) --------------------------------------------------------------------

const viewers = new Map(); // sessionId -> Set<{p, tail, chain}>

// Register a /ws/term PTY; returns the function that unregisters it.
export function addViewer(agentId, p) {
  const v = { p, tail: '', chain: Promise.resolve() };
  p.onData((d) => { v.tail = (v.tail + d).slice(-20000); });
  let set = viewers.get(agentId);
  if (!set) viewers.set(agentId, (set = new Set()));
  set.add(v);
  closeSenderWhenIdle(agentId); // its size would fight the viewer's
  return () => {
    set.delete(v);
    if (!set.size && viewers.get(agentId) === set) viewers.delete(agentId);
  };
}

// The newest viewer whose TUI shows its real prompt (input typed while it wakes is lost).
function readyViewer(agentId) {
  const set = viewers.get(agentId);
  return set ? [...set].reverse().find((v) => promptReady(v.tail)) || null : null;
}

// Make this PTY's size the session's size again, so its TUI redraws for it. A resize to the same size sends no
// SIGWINCH, so step one row and back.
export function refit(p, cols, rows) {
  try {
    p.resize(cols, rows > 5 ? rows - 1 : rows + 1);
  } catch {
    return;
  }
  setTimeout(() => { try { p.resize(cols, rows); } catch {} }, 60);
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

function closeSenderWhenIdle(id) {
  const s = senders.get(id);
  if (s) s.chain.then(() => { if (senders.get(id) === s) closeSender(id); });
}

// Multi-line text goes in as a bracketed paste so newlines do not submit early.
function encodeText(text) {
  return text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text;
}

async function typeInto(p, text, submit) {
  if (text) p.write(encodeText(text));
  if (submit) {
    await sleep(400);
    p.write('\r');
  }
  await sleep(150);
}

export function sendText(agent, text, submit) {
  const v = readyViewer(agent.id);
  if (v) {
    const job = v.chain.then(() => typeInto(v.p, text, submit));
    v.chain = job.catch(() => {});
    return job;
  }
  const s = getSender(agent);
  const job = s.chain.then(async () => {
    await s.ready;
    if (!s.alive) throw new Error('attach exited before input could be sent');
    await typeInto(s.p, text, submit);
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

// ---- sessions Real runs in a PTY of its own ------------------------------------------------------------------------
//
// Codex and Antigravity viewers (/ws/term) share one PTY. New viewers get its output so far and set the size.
// The session ends when Real quits or the chat is stopped.

const RING = 2 * 1024 * 1024; // output kept for viewers that open later
const MODE_RE = /\x1b\[\?(1049|1047|47|2004|1004|1000|1002|1003|1006|25|1)([hl])/g;

// OSC 7501, "program status", which Qwen Code and Kimi Code print for their terminal:
// ESC ] 7501 ; state=<state>[:kind=<why>][:id=<sub-agent>]… (BEL | ESC \). A report with an id is a sub-agent's.
const PROGRAM_STATUS_RE = /\x1b\]7501;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const PROGRAM_STATUS_START = '\x1b]7501;';
export function parseProgramStatus(fields) {
  const report = {};
  for (const field of String(fields).split(':')) {
    const eq = field.indexOf('=');
    if (eq > 0) report[field.slice(0, eq)] = field.slice(eq + 1);
  }
  return report;
}
// The chat's status for one report, or null for a report that says nothing about it.
export function programStatus(report) {
  if (!report || report.id) return null;
  switch (report.state) {
    case 'working': return 'working';
    case 'blocked': return 'needs_input'; // an approval, a question or a sign-in
    case 'error': return 'failed';
    case 'done': case 'idle': return 'idle';
    default: return null;
  }
}

export class PtyRuntime extends EventEmitter {
  // bin: the CLI; env(home): its environment for an account; ready(text, proc): its input prompt is shown; label: its name
  // in errors. programStatus: the CLI reports its activity through OSC 7501 (see onProgramStatus).
  constructor({ bin, env, ready, label, programStatus = false }) {
    super();
    this.bin = bin;
    this.env = env;
    this.isReady = ready;
    this.label = label;
    this.programStatus = programStatus;
    this.procs = new Map(); // sessionId -> proc
    this.starting = new Set(); // procs whose session id is not known yet
  }

  // A status report of the CLI: the chat's status follows it. The first idle comes before the input box takes keys:
  // the prompt counts as ready once the screen is quiet after it.
  onProgramStatus(proc, report) {
    const status = programStatus(report);
    if (!status) return;
    this.setStatus(proc, status);
    // Its prompt takes input once it reports idle and the screen settles (the report comes a moment before the input
    // box takes keys). A question first, such as Kimi's folder trust, holds what Real would type until it is answered.
    if (status === 'idle') proc.armReady();
    else proc.holdReady();
  }

  // The chat's activity changed. A turn starts with work (or a question during it) and ends idle: "done" then, and
  // "needs input" each time it stops for the user.
  setStatus(proc, status) {
    const before = proc.status;
    proc.status = status;
    if (before === status) return;
    if ((status === 'working' || status === 'needs_input') && !proc.turn) proc.turn = { turnId: randomUUID(), since: Date.now() };
    this.emit('activity', proc);
    if (proc.turn && (status === 'idle' || status === 'needs_input')) {
      this.emit('notice', { agentId: proc.id, kind: status === 'idle' ? 'done' : 'needs_input',
        turnId: proc.turn.turnId, workedMs: Date.now() - proc.turn.since });
    }
    if (status === 'idle' || status === 'failed') proc.turn = null;
  }

  onText() {}

  get(id) {
    const p = this.procs.get(id);
    return p && p.alive ? p : null;
  }

  // `env`: variables for this process only (Codex's terminal gets its gateway token this way).
  spawn(args, { cwd, home, cols = 120, rows = 36, env = {} }) {
    const p = spawnPty(this.bin, args, { cwd, cols, rows, env: { ...this.env(home), ...env } });
    const proc = { id: null, home: home || null, cwd, p, pid: p.pid, alive: true, buf: '', text: '', modes: new Map(), viewers: new Set(), chain: Promise.resolve(), cols, rows };
    proc.ready = new Promise((resolve) => { proc.setReady = resolve; });
    let quietTimer = null;
    proc.armReady = () => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => proc.setReady(true), 700);
    };
    proc.holdReady = () => clearTimeout(quietTimer);
    let osc = ''; // the start of a status report cut off at the end of the last chunk
    p.onData((d) => {
      proc.buf = (proc.buf + d).slice(-RING);
      for (const m of d.matchAll(MODE_RE)) proc.modes.set(m[1], m[2]);
      if (this.programStatus && (osc || d.includes('\x1b]'))) {
        const chunk = osc + d;
        let end = 0;
        for (const m of chunk.matchAll(PROGRAM_STATUS_RE)) {
          end = m.index + m[0].length;
          if (proc.alive) this.onProgramStatus(proc, parseProgramStatus(m[1]));
        }
        const open = chunk.lastIndexOf('\x1b]');
        osc = open >= end && PROGRAM_STATUS_START.startsWith(chunk.slice(open, open + PROGRAM_STATUS_START.length)) ? chunk.slice(open, open + 4096) : '';
      }
      const text = stripAnsi(d);
      proc.text = (proc.text + text).slice(-8000);
      for (const v of proc.viewers) v.send(d);
      this.onText(proc);
      // Cursor updates can continue indefinitely after Codex has drawn the input prompt.
      if (!text.trim()) return;
      clearTimeout(quietTimer);
      if (this.isReady(proc.text, proc)) proc.armReady();
    });
    p.onExit(() => {
      proc.alive = false;
      clearTimeout(quietTimer);
      proc.setReady(false);
      this.starting.delete(proc);
      if (proc.id && this.procs.get(proc.id) === proc) this.procs.delete(proc.id);
      for (const v of [...proc.viewers]) v.exited();
      this.emit('exit', proc);
    });
    return proc;
  }

  kill(proc) {
    if (!proc?.alive) return;
    try { proc.p.kill(); } catch {}
  }

  async stop(id) {
    const proc = this.get(id);
    if (!proc) return { ok: true, output: 'not running' };
    this.kill(proc);
    const until = Date.now() + 5000;
    while (proc.alive && Date.now() < until) await sleep(100);
    if (proc.alive) try { proc.p.kill('SIGKILL'); } catch {}
    return { ok: true, output: 'stopped' };
  }

  // Type into the session: text as a bracketed paste (fast typing reads as a paste anyway), then Enter. `patient`: wait
  // for the prompt as long as the CLI runs (a new chat's first message, held while the user answers a question first).
  send(id, text, submit, { patient = false } = {}) {
    const proc = this.get(id);
    if (!proc) return Promise.reject(new HttpError(409, { error: 'not_running', message: `the ${this.label} session is not running` }));
    const job = proc.chain.then(async () => {
      const ok = await (patient ? proc.ready : Promise.race([proc.ready, sleep(30000).then(() => false)]));
      if (!ok || !proc.alive) throw new HttpError(504, { error: 'not_ready', message: `${this.label} did not show its prompt` });
      if (text) proc.p.write(`\x1b[200~${text}\x1b[201~`);
      if (submit) {
        await sleep(400);
        proc.p.write('\r');
      }
      await sleep(150);
    });
    proc.chain = job.catch(() => {});
    return job;
  }

  // A /ws/term viewer of a running session. sink: {send(data), exited()}.
  attach(id, sink, { cols, rows }) {
    const proc = this.get(id);
    if (!proc) return null;
    // Replay: the terminal modes in force, then the output so far (from a line start when it was cut).
    let replay = proc.buf;
    if (replay.length >= RING) replay = replay.slice(replay.indexOf('\n') + 1);
    const modes = [...proc.modes].filter(([m]) => m !== '25').map(([m, v]) => `\x1b[?${m}${v}`).join('');
    sink.send(modes + replay);
    const v = { send: (d) => sink.send(d), exited: () => sink.exited() };
    proc.viewers.add(v);
    const resize = (c, r, refit) => {
      if (!proc.alive) return;
      proc.cols = c;
      proc.rows = r;
      try {
        if (refit) {
          proc.p.resize(c, r > 5 ? r - 1 : r + 1);
          setTimeout(() => { try { proc.p.resize(c, r); } catch {} }, 60);
        } else proc.p.resize(c, r);
      } catch {}
    };
    // The newest viewer sets the size; a step and back makes the TUI redraw for it.
    resize(cols || proc.cols, rows || proc.rows, true);
    return {
      write: (s) => { if (proc.alive) proc.p.write(s); },
      resize,
      close: () => { proc.viewers.delete(v); },
    };
  }

  stopAll() {
    for (const proc of [...this.procs.values(), ...this.starting]) this.kill(proc);
  }
}
