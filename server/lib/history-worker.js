// Read registered transcript files off the server's event loop. Retain only user-visible conversation text.
import fs from 'node:fs';
import { parentPort } from 'node:worker_threads';
import { codexAgentText, codexUserText } from './codex.js';
import { promptText } from './transcripts.js';
import { passages, rankHistory } from './history-rank.js';

const files = new Map();
function record(line, kind, entry) {
  let o;
  try { o = JSON.parse(line.toString('utf8')); } catch { return; }
  if (!o || typeof o !== 'object') return;
  let text;
  let role = o.type;
  if (kind === 'codex') {
    text = codexUserText(o);
    role = text ? 'user' : 'assistant';
    text ||= codexAgentText(o);
  }
  else if (o.type === 'user') text = promptText(o);
  else if (o.type === 'assistant' && !o.isSidechain && Array.isArray(o.message?.content)) {
    text = o.message.content.filter(b => b?.type === 'text').map(b => b.text).join(' ');
  }
  if (!text) return;
  const parts = passages(text, role);
  if (!parts.length) return;
  if (role === 'assistant' && entry.userTail) {
    // The release or project may be in the question, while the reply records what actually worked.
    const exchange = entry.userTail + ' … ' + parts[0].detail.slice(0, 180);
    entry.body.push(...passages(exchange, role));
  }
  entry.userTail = role === 'user' ? parts.at(-1).detail.slice(-150) : '';
  for (const p of parts) entry.body.push(p);
}

function transcript(file, kind, limit = Infinity) {
  if (!file) return [];
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const { ino, size: bytes, mtimeMs } = fs.fstatSync(fd);
    const size = Math.min(bytes, limit);
    let entry = files.get(file);
    if (entry && entry.ino === ino && entry.size === size && entry.mtimeMs === mtimeMs) return entry.body;
    if (!entry || entry.ino !== ino || size <= entry.size) entry = { ino, offset: 0, body: [] };
    let pos = entry.offset;
    // Keep a partial JSONL record out of the index until its terminating newline is written.
    let parts = [];
    while (pos < size) {
      const chunk = Buffer.allocUnsafe(Math.min(256 * 1024, size - pos));
      const count = fs.readSync(fd, chunk, 0, chunk.length, pos);
      if (!count) break;
      const bytes = chunk.subarray(0, count);
      let start = 0;
      for (let nl; (nl = bytes.indexOf(10, start)) !== -1; start = nl + 1) {
        const part = bytes.subarray(start, nl);
        record(parts.length ? Buffer.concat([...parts, part]) : part, kind, entry);
        parts = [];
        entry.offset = pos + nl + 1;
      }
      if (start < count) parts.push(bytes.subarray(start));
      pos += count;
    }
    Object.assign(entry, { size, mtimeMs });
    files.set(file, entry);
    return entry.body;
  } catch (e) {
    files.delete(file);
    if (e.code === 'ENOENT' || e.code === 'EACCES' || e.code === 'EPERM') return [];
    throw e;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

parentPort.on('message', ({ id, topic, latest, agents, registeredFiles }) => {
  try {
    const present = new Set(registeredFiles);
    for (const agent of agents) for (const part of agent.parts) present.add(part.file);
    for (const file of files.keys()) if (!present.has(file)) files.delete(file);
    const docs = agents.map(agent => ({
      agent, body: [
        ...passages(agent.lastPrompt, 'user'), ...passages(agent.lastReply, 'assistant'),
        ...agent.parts.flatMap(p => transcript(p.file, agent.agentKind, p.length)), ...transcript(agent.file, agent.agentKind),
      ],
    }));
    parentPort.postMessage({ id, hits: rankHistory(topic, docs, { latest }) });
  } catch (e) { parentPort.postMessage({ id, error: e.message }); }
});
