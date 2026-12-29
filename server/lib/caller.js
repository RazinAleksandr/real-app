// Which chat asks: the server cannot take the request's word for it, so it looks at the process at the other end of a
// loopback connection and at the processes that started it. A chat's process among them (the registry knows their pids)
// is that chat. An agent whose chat cannot be told (Codex and OpenCode run many chats in one process) counts as the one
// the `orbit` command names in x-real-chat, else as an unknown one, which is in no Space.
//
// No agent among them: the name if there is one (a process that left its chat), else a person: Real's page, a terminal.
// On Windows there is only the name.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './util.js';

const AGENT_BIN = /^(claude|codex|qwen|kimi|opencode|agy|orbit-agent)( |$)/; // "claude bg-spare" too
const PERSON_MS = 60e3; // a person's program (a browser, Real.app) is not looked up again for each connection
const tool = (name, places) => places.map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) || name;
const LSOF = tool('lsof', ['/usr/sbin', '/usr/bin']);
const PS = tool('ps', ['/bin', '/usr/bin']);

// The pid that has the client's end of a loopback connection, or null.
async function peerPid(port) {
  if (process.platform === 'linux') return peerOnLinux(port);
  const r = await run(LSOF, ['-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-Fpn'], { timeout: 5000 });
  let pid = null;
  for (const line of r.stdout.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && line.split('->')[0].endsWith(`:${port}`)) return pid;
  }
  return null;
}

function peerOnLinux(port) {
  const hex = `:${port.toString(16).toUpperCase().padStart(4, '0')}`;
  let inode = null;
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch {}
    const row = text.split('\n').map((l) => l.trim().split(/\s+/)).find((c) => c[1]?.endsWith(hex) && c[3] === '01');
    if (row) { inode = row[9]; break; }
  }
  if (!inode) return null;
  for (const pid of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) if (fs.readlinkSync(`/proc/${pid}/fd/${fd}`) === `socket:[${inode}]`) return Number(pid);
    } catch { /* another user's, or gone */ }
  }
  return null;
}

// [{ pid, name }] from the process up to the first one, or null.
async function ancestors(pid) {
  const parent = process.platform === 'linux' ? parentOnLinux : await parentsByPs();
  const out = [];
  for (let p = pid, at; p > 0 && out.length < 64 && (at = parent(p)); p = at.ppid) out.push({ pid: p, name: at.name });
  return out.length ? out : null;
}

async function parentsByPs() {
  const r = await run(PS, ['-axo', 'pid=,ppid=,comm='], { timeout: 5000 });
  const all = new Map(r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), { ppid: Number(m[2]), name: binName(m[3].trim()) }]));
  return (p) => all.get(p);
}

// /proc, since a container may have no ps.
function parentOnLinux(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    let exe = '';
    try { exe = fs.readlinkSync(`/proc/${pid}/exe`); } catch {}
    return { ppid: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]), name: binName(exe) };
  } catch { return null; }
}

// Claude Code's program is …/claude/versions/2.1.358.
const binName = (file) => (/[/]claude[/]versions[/][^/]+$/.test(file) ? 'claude' : path.basename(file));

export class Caller {
  constructor({ registry }) {
    this.registry = registry;
    this.sockets = new WeakMap(); // socket → promise of its processes
    this.people = new Map(); // pid of a person's program → until when
  }

  // → null for a person, { agent } for a chat, { agent: null } for an agent that cannot be told.
  async of(req) {
    const said = String(req.headers['x-real-chat'] || '').slice(0, 200);
    if (process.platform !== 'win32') {
      if (!this.sockets.has(req.socket)) this.sockets.set(req.socket, this.processes(req.socket.remotePort).catch(() => null));
      const line = await this.sockets.get(req.socket);
      if (line) {
        const agent = this.chatIn(line);
        if (agent) return { agent };
        if (this.isAgent(line)) return { agent: await this.named(said) };
      } else if (!said && !req.headers.origin && !req.headers['sec-fetch-site']) return { agent: null }; // not told, and not a page
    }
    return said ? { agent: await this.named(said) } : null;
  }

  async processes(port) {
    const pid = await peerPid(port);
    if (!pid) return null;
    if (pid === process.pid || this.people.get(pid) > Date.now()) return [{ pid, name: '' }];
    const line = await ancestors(pid);
    if (line && !this.chatIn(line) && !this.isAgent(line)) this.people.set(pid, Date.now() + PERSON_MS);
    return line;
  }

  chatIn(line) {
    for (const { pid } of line) {
      const here = [...this.registry.agents.values()].filter((a) => a.pid === pid);
      if (here.length === 1) return here[0];
      if (here.length) return null; // one process, many chats
    }
    return null;
  }

  isAgent(line) {
    const pids = new Set([...this.registry.agents.values()].map((a) => a.pid).filter(Boolean));
    // started by this server, but not one of its chats' terminals: Codex's backend and the like
    return line.some((p, i) => pids.has(p.pid) || AGENT_BIN.test(p.name) || (i > 0 && p.pid === process.pid));
  }

  async named(id) {
    if (!id) return null;
    if (!this.registry.agents.has(id)) await this.registry.refresh().catch(() => {}); // a chat that has just started
    return this.registry.agents.get(id) || null;
  }
}
