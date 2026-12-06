// Typing into a chat that runs interactively in a VS Code terminal (status live_elsewhere): Real cannot attach to
// it, but the Contexts extension in that window can (`terminal.sendText`). Each VS Code window keeps a WebSocket
// open (/ws/events?client=vscode); a delivery goes to all of them with the process chain of the `claude` process,
// and the window whose terminal shell is in that chain types the text and acks.
import crypto from 'node:crypto';
import { run } from './util.js';

const clients = new Set();
const pending = new Map(); // reqId -> {resolve, timer}

export function addTerminalClient(ws) {
  clients.add(ws);
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    if (msg?.type === 'deliver-ack' && msg.ok && pending.has(msg.reqId)) {
      const p = pending.get(msg.reqId);
      pending.delete(msg.reqId);
      clearTimeout(p.timer);
      p.resolve(true);
    }
  });
  ws.on('close', () => clients.delete(ws));
}

export function terminalClients() {
  return [...clients].filter((ws) => ws.readyState === 1).length;
}

// pid, its parent, grandparent… (a `claude` started from a shell: the shell is the terminal's process).
async function processChain(pid) {
  const out = await run('ps', ['-A', '-o', 'pid=,ppid='], { timeout: 3000 });
  const parent = new Map();
  for (const line of String(out.stdout || '').split('\n')) {
    const [a, b] = line.trim().split(/\s+/).map(Number);
    if (a) parent.set(a, b);
  }
  const chain = [];
  for (let p = Number(pid); p > 1 && chain.length < 6; p = parent.get(p)) chain.push(p);
  return chain;
}

// → true when a VS Code window typed it, false when no window owns that terminal (within 2.5 s).
export async function deliverToTerminal(agent, text, submit) {
  const live = [...clients].filter((ws) => ws.readyState === 1);
  if (!live.length || !agent.pid) return false;
  const chain = await processChain(agent.pid);
  const reqId = crypto.randomUUID();
  const msg = JSON.stringify({ type: 'deliver', reqId, sessionId: agent.id, chain, text, submit: !!submit });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete(reqId); resolve(false); }, 2500);
    pending.set(reqId, { resolve, timer });
    for (const ws of live) { try { ws.send(msg); } catch {} }
  });
}
