// Chat view of a session: its transcript turned into agent-neutral messages for the phone.
// Claude Code transcripts (~/.claude/projects/<dir>/<session>.jsonl) are append-only, so a byte offset is a
// stable cursor and a record's offset is a stable message id ("m<offset>" or "m<offset>.<block>").
// Other agents (Codex) can plug in another parser that returns the same Msg shape.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promptText } from './transcripts.js';

const WINDOW = 1024 * 1024; // bytes read per page
const OUTPUT_MAX = 600;
const TITLE_MAX = 140;

// Per transcript: tool_use_id → its tool message, so a result that arrives in a later poll updates it in place.
const toolIndex = new Map(); // file -> Map(toolUseId -> msg)

function indexFor(file) {
  let m = toolIndex.get(file);
  if (!m) {
    m = new Map();
    toolIndex.set(file, m);
    if (toolIndex.size > 50) toolIndex.delete(toolIndex.keys().next().value);
  }
  return m;
}

const home = os.homedir();
const short = (p) => (typeof p === 'string' ? (p.startsWith(home) ? '~' + p.slice(home.length) : p) : '');
const oneLine = (s, max = TITLE_MAX) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
};

function toolTitle(name, input = {}) {
  switch (name) {
    case 'Bash': return oneLine(input.description || input.command);
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit':
      return short(input.file_path || input.notebook_path);
    case 'Grep': return oneLine(`${input.pattern || ''}${input.path ? ' in ' + short(input.path) : ''}`);
    case 'Glob': return oneLine(input.pattern);
    case 'WebSearch': return oneLine(input.query);
    case 'WebFetch': return oneLine(input.url);
    case 'Agent': case 'Task': return oneLine(input.description || input.prompt);
    case 'TodoWrite': return 'Update the to-do list';
    case 'SendMessage': return oneLine(input.to ? `to ${input.to}` : input.message);
    default: {
      const first = Object.values(input).find((v) => typeof v === 'string' && v.trim());
      return oneLine(first || '');
    }
  }
}

function resultText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((b) => (b && b.type === 'text' ? b.text : '')).filter(Boolean).join('\n');
  return '';
}

// One transcript record → zero or more messages (and tool-result updates).
function fromRecord(o, offset, index, out) {
  if (!o || o.isSidechain) return;
  const ts = o.timestamp ? Date.parse(o.timestamp) || 0 : 0;
  const content = o.message?.content;
  if (o.type === 'user') {
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b?.type !== 'tool_result') continue;
        const msg = index.get(b.tool_use_id);
        if (!msg) continue;
        const text = resultText(b.content).trim();
        msg.tool.status = b.is_error ? 'error' : 'ok';
        if (text) msg.tool.output = text.length > OUTPUT_MAX ? text.slice(0, OUTPUT_MAX) + '…' : text;
        if (msg.question) {
          // AskUserQuestion's result: User has answered your questions: "<question>"="<label>". …
          msg.question.answered = !b.is_error;
          msg.question.answer = /"="([^"]*)"/.exec(text)?.[1] || null;
        }
        out.updated.add(msg);
      }
    }
    const text = promptText(o);
    if (text) out.messages.push({ id: `m${offset}`, role: 'user', ts, text: text.trim() });
    return;
  }
  if (o.type !== 'assistant' || !Array.isArray(content)) return;
  content.forEach((b, i) => {
    const id = content.length > 1 ? `m${offset}.${i}` : `m${offset}`;
    if (b?.type === 'text' && b.text?.trim()) {
      out.messages.push({ id, role: 'assistant', ts, text: b.text.trim() });
    } else if (b?.type === 'tool_use') {
      const q = b.name === 'AskUserQuestion' && Array.isArray(b.input?.questions) ? b.input.questions[0] : null;
      const msg = q
        ? { id, role: 'question', ts, question: { header: q.header, text: q.question, multiSelect: !!q.multiSelect, options: (q.options || []).map((x) => ({ label: x.label, description: x.description })) }, tool: { name: b.name, title: oneLine(q.question), status: null } }
        : { id, role: 'tool', ts, tool: { name: b.name, title: toolTitle(b.name, b.input), status: null } };
      index.set(b.id, msg);
      out.messages.push(msg);
    }
  });
}

async function readSlice(file, start, end) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(Math.max(0, end - start));
    if (buf.length) await fh.read(buf, 0, buf.length, start);
    return buf;
  } finally {
    await fh.close();
  }
}

// Parse the complete lines of [start, end). If start is mid-line, the partial first line is skipped.
// Returns messages, tool updates, and the offset just past the last complete line.
async function parseRange(file, start, end, { alignStart }) {
  const buf = await readSlice(file, start, end);
  let pos = 0;
  if (alignStart && start > 0) {
    const nl = buf.indexOf(10);
    if (nl < 0) return { messages: [], updated: new Set(), endOffset: start, firstOffset: start };
    pos = nl + 1;
  }
  const index = indexFor(file);
  const out = { messages: [], updated: new Set() };
  const firstOffset = start + pos;
  let lastEnd = start + pos;
  while (pos < buf.length) {
    const nl = buf.indexOf(10, pos);
    if (nl < 0) break; // a line still being written
    const line = buf.toString('utf8', pos, nl);
    const offset = start + pos;
    pos = nl + 1;
    lastEnd = start + pos;
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    fromRecord(o, offset, index, out);
  }
  return { ...out, endOffset: lastEnd, firstOffset };
}

const offsetOf = (id) => {
  const m = /^m(\d+)/.exec(String(id || ''));
  return m ? Number(m[1]) : null;
};

// GET /api/agents/:id/messages
//   {limit}          → the newest `limit` messages
//   {after: cursor}  → messages after the cursor, plus tool messages whose result just arrived
//   {before: msgId}  → `limit` messages older than that message
export async function readMessages(file, { after, before, limit = 150 } = {}) {
  limit = Math.max(1, Math.min(500, Number(limit) || 150));
  let size = 0;
  try { size = (await fs.promises.stat(file)).size; } catch { return { messages: [], cursor: '0', hasMore: false }; }

  if (after !== undefined && after !== null && after !== '') {
    const from = Number(after);
    if (!Number.isFinite(from) || from > size) return { ...(await readMessages(file, { limit })), reset: true };
    if (from === size) return { messages: [], cursor: String(size), hasMore: false };
    const r = await parseRange(file, from, size, { alignStart: false });
    const ids = new Set(r.messages.map((m) => m.id));
    const updated = [...r.updated].filter((m) => !ids.has(m.id));
    return { messages: [...updated, ...r.messages], cursor: String(r.endOffset), hasMore: false };
  }

  // Newest page, or the page before a message: read windows backwards until there are enough messages.
  const end = before ? offsetOf(before) ?? size : size;
  let start = end;
  let messages = [];
  let cursor = null;
  while (start > 0 && messages.length < limit) {
    const s = Math.max(0, start - WINDOW);
    const r = await parseRange(file, s, start, { alignStart: s > 0 });
    if (cursor === null) cursor = r.endOffset;
    messages = [...r.messages, ...messages];
    // Continue from the first complete line; a line longer than the window is skipped.
    start = r.firstOffset > s && r.firstOffset < start ? r.firstOffset : s;
  }
  const hasMore = start > 0 || messages.length > limit;
  if (messages.length > limit) messages = messages.slice(-limit);
  // A page of older messages leaves the caller's live cursor alone.
  return { messages, cursor: before ? null : String(cursor ?? size), hasMore };
}

export function transcriptExists(file) {
  return !!file && fs.existsSync(file) && path.extname(file) === '.jsonl';
}
