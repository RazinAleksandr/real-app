// Chat view of a session: its transcript turned into agent-neutral messages for the phone.
// Claude Code transcripts (~/.claude/projects/<dir>/<session>.jsonl) are append-only, so a byte offset is a
// stable cursor and a record's offset is a stable message id ("m<offset>" or "m<offset>.<block>").
// Codex rollouts (<CODEX_HOME>/sessions/…/rollout-*.jsonl) are append-only too and use the same cursor; their
// records go through fromCodexRecord (format: 'codex').
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promptText } from './transcripts.js';
import { codexAgentText, codexUserText } from './codex.js';
import { readRange, rolloutPrefix, rolloutSegment } from './rollouts.js';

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

// Antigravity mixes user text and editor context in the same record. Only the request and visible
// response belong in the chat and search index. Never include the thinking or system fields.
export function antigravityMessage(o) {
  if (typeof o?.content !== 'string') return null;
  const ts = Date.parse(o.created_at) || 0;
  if (o.type === 'USER_INPUT' && o.source === 'USER_EXPLICIT') {
    const request = o.content.match(/<USER_REQUEST>([\s\S]*?)(?:<\/USER_REQUEST>|$)/);
    const text = (request ? request[1] : o.content).trim();
    if (text) return { role: 'user', ts, text };
  }
  if (o.type === 'PLANNER_RESPONSE' && o.source === 'MODEL' && o.content.trim()) {
    return { role: 'assistant', ts, text: o.content.trim() };
  }
  return null;
}

function fromAntigravityRecord(o, offset, index, out) {
  const message = antigravityMessage(o);
  if (message) out.messages.push({ id: `m${offset}`, ...message });
  if (o?.source !== 'MODEL' || o.type !== 'PLANNER_RESPONSE' || !Array.isArray(o.tool_calls)) return;
  o.tool_calls.forEach((call, i) => {
    if (typeof call?.name !== 'string') return;
    const args = call.args || {};
    const title = oneLine(args.CommandLine || args.command || args.AbsolutePath || args.TargetFile || call.name);
    out.messages.push({ id: `m${offset}.${i + 1}`, role: 'tool', ts: Date.parse(o.created_at) || 0, tool: { name: call.name, title } });
  });
}

// ---- Qwen Code ----------------------------------------------------------------------------------------------------
// ~/.qwen/projects/<cwd with non-alphanumerics as '-'>/chats/<session>.jsonl: one record per line, the message in
// Gemini's shape ({role, parts: [{text} | {functionCall} | {functionResponse}]}). Only the prompts the user typed and
// the visible replies are chat text: never thoughts, sub-agents, notifications or system records.

const partsText = (parts) => parts.filter((p) => typeof p?.text === 'string' && !p.thought).map((p) => p.text).join('\n').trim();

export function qwenMessage(o) {
  if (!o || o.isSidechain || !Array.isArray(o.message?.parts)) return null;
  const ts = Date.parse(o.timestamp) || 0;
  if (o.type === 'user' && !o.subtype) {
    const shown = o.systemPayload?.displayText;
    const text = typeof shown === 'string' && shown.trim() ? shown.trim() : partsText(o.message.parts);
    return text ? { role: 'user', ts, text } : null;
  }
  if (o.type === 'assistant') {
    const text = partsText(o.message.parts);
    return text ? { role: 'assistant', ts, text } : null;
  }
  return null;
}

// A tool call in a line: what it says it does, its command, file, pattern or address (Qwen Code, Kimi Code, Orbit).
export function argsTitle(args = {}) {
  const pick = args.description || args.command || short(args.file_path || args.absolute_path || args.path) || args.pattern || args.query || args.url;
  return oneLine(pick || Object.values(args).find((v) => typeof v === 'string' && v.trim()) || '');
}

function fromQwenRecord(o, offset, index, out) {
  const message = qwenMessage(o);
  if (message) out.messages.push({ id: `m${offset}`, ...message });
  if (!o || o.isSidechain || !Array.isArray(o.message?.parts)) return;
  const ts = Date.parse(o.timestamp) || 0;
  if (o.type === 'assistant') {
    o.message.parts.forEach((p, i) => {
      const call = p?.functionCall;
      if (typeof call?.name !== 'string') return;
      const msg = { id: `m${offset}.${i + 1}`, role: 'tool', ts, tool: { name: call.name, title: argsTitle(call.args), status: null } };
      if (call.id) index.set(call.id, msg);
      out.messages.push(msg);
    });
  } else if (o.type === 'tool_result') {
    for (const p of o.message.parts) {
      const r = p?.functionResponse;
      const msg = r?.id && index.get(r.id);
      if (!msg) continue;
      msg.tool.status = o.toolCallResult?.status === 'success' ? 'ok' : 'error';
      const output = typeof r.response?.output === 'string' ? r.response.output.trim() : '';
      if (output) msg.tool.output = output.length > OUTPUT_MAX ? output.slice(0, OUTPUT_MAX) + '…' : output;
      out.updated.add(msg);
    }
  }
}

// ---- Kimi Code ----------------------------------------------------------------------------------------------------
// <KIMI_CODE_HOME>/sessions/<folder key>/<session>/agents/main/wire.jsonl: one event per line. The user's prompts are
// context.append_message records from the user (reminders Kimi adds have another origin); the replies, tool calls and
// their results are loop events. Thinking parts and sub-agents (their own wire files) stay out.

const kimiText = (content) => (Array.isArray(content) ? content : [])
  .filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n').trim();

export function kimiMessage(o) {
  const ts = Number(o?.time) || 0;
  if (o?.type === 'context.append_message' && o.message?.role === 'user' && o.message.origin?.kind === 'user') {
    const text = kimiText(o.message.content);
    return text ? { role: 'user', ts, text } : null;
  }
  const part = o?.type === 'context.append_loop_event' && o.event?.type === 'content.part' ? o.event.part : null;
  if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) return { role: 'assistant', ts, text: part.text.trim() };
  return null;
}

function fromKimiRecord(o, offset, index, out) {
  const message = kimiMessage(o);
  if (message) return out.messages.push({ id: `m${offset}`, ...message });
  const ev = o?.type === 'context.append_loop_event' ? o.event : null;
  if (ev?.type === 'tool.call' && typeof ev.name === 'string') {
    const msg = { id: `m${offset}`, role: 'tool', ts: Number(o.time) || 0, tool: { name: ev.name, title: argsTitle(ev.args || {}), status: null } };
    if (ev.toolCallId) index.set(ev.toolCallId, msg);
    out.messages.push(msg);
  } else if (ev?.type === 'tool.result') {
    const msg = ev.toolCallId && index.get(ev.toolCallId);
    if (!msg) return;
    msg.tool.status = ev.result?.isError ? 'error' : 'ok';
    const output = kimiText(ev.result?.output);
    if (output) msg.tool.output = output.length > OUTPUT_MAX ? output.slice(0, OUTPUT_MAX) + '…' : output;
    out.updated.add(msg);
  }
}

// ---- OpenCode -----------------------------------------------------------------------------------------------------
// Real's copy of an OpenCode chat (opencode.js): {type: user | assistant | tool, ts, text | name, title, status, output}.

export function opencodeMessage(o) {
  if ((o?.type === 'user' || o?.type === 'assistant') && typeof o.text === 'string' && o.text) return { role: o.type, ts: Number(o.ts) || 0, text: o.text };
  return null;
}

function fromOpenCodeRecord(o, offset, index, out) {
  const message = opencodeMessage(o);
  if (message) return out.messages.push({ id: `m${offset}`, ...message });
  if (o?.type === 'tool' && typeof o.name === 'string') {
    out.messages.push({ id: `m${offset}`, role: 'tool', ts: Number(o.ts) || 0, tool: { name: o.name, title: String(o.title || ''), status: o.status === 'error' ? 'error' : 'ok', ...(o.output && { output: String(o.output) }) } });
  }
}

// ---- Orbit --------------------------------------------------------------------------------------------------------
// ~/.orbit-agent/sessions/<id>.jsonl: {type: 'session' | 'message' | 'usage' | 'compact', ts, …}. A user message has
// `shown`, what the person typed; one without it is Orbit's own note to the model and stays out.

export function orbitMessage(o) {
  const m = o?.type === 'message' ? o.message : null;
  const text = m?.role === 'user' ? m.shown : m?.role === 'assistant' ? m.text : null;
  return typeof text === 'string' && text.trim() ? { role: m.role, ts: Number(o.ts) || 0, text: text.trim() } : null;
}

function fromOrbitRecord(o, offset, index, out) {
  const message = orbitMessage(o);
  if (message) out.messages.push({ id: `m${offset}`, ...message });
  const m = o?.type === 'message' ? o.message : null;
  if (m?.role === 'assistant') {
    (Array.isArray(m.calls) ? m.calls : []).forEach((call, i) => {
      if (typeof call?.name !== 'string') return;
      const msg = { id: `m${offset}.${i + 1}`, role: 'tool', ts: Number(o.ts) || 0, tool: { name: call.name, title: argsTitle(call.args || {}), status: null } };
      if (call.id) index.set(call.id, msg);
      out.messages.push(msg);
    });
  } else if (m?.role === 'tool') {
    const msg = m.id && index.get(m.id);
    if (!msg) return;
    msg.tool.status = m.error ? 'error' : 'ok';
    const output = typeof m.text === 'string' ? m.text.trim() : '';
    if (output) msg.tool.output = output.length > OUTPUT_MAX ? output.slice(0, OUTPUT_MAX) + '…' : output;
    out.updated.add(msg);
  }
}

// ---- Codex ------------------------------------------------------------------------------------------------------

function codexCommand(item) {
  const parsed = Array.isArray(item.parsed_cmd) ? item.parsed_cmd.map((c) => c?.cmd).filter(Boolean).join(' && ') : '';
  if (parsed) return parsed;
  const c = item.command;
  if (Array.isArray(c)) return c[c.length - 1] || c.join(' ');
  return typeof c === 'string' ? c : '';
}

const clip = (t) => {
  const s = String(t || '').trim();
  return s.length > OUTPUT_MAX ? s.slice(0, OUTPUT_MAX) + '…' : s;
};

// The tool line of a completed Codex item (null: not shown).
function codexTool(item) {
  switch (item?.type) {
    case 'CommandExecution':
      return { name: 'Bash', title: oneLine(codexCommand(item)), status: item.exit_code === 0 || item.status === 'completed' && item.exit_code == null ? 'ok' : 'error', output: clip(item.aggregated_output ?? item.stdout) || undefined };
    case 'FileChange': {
      const files = Object.keys(item.changes || {});
      return { name: 'Edit', title: oneLine(files.map(short).join(', ')), status: item.status === 'failed' ? 'error' : 'ok' };
    }
    case 'ImageView': return { name: 'Read', title: short(item.path), status: 'ok' };
    case 'WebSearch': return { name: 'WebSearch', title: oneLine(item.query || item.action?.query || ''), status: 'ok' };
    case 'McpToolCall': return { name: `${item.server || 'mcp'}.${item.tool || ''}`, title: oneLine(JSON.stringify(item.arguments || '')), status: item.error ? 'error' : 'ok' };
    default: return null;
  }
}

// Older Codex wrote tool calls only as response items (newer ones mark theirs and add item_completed events).
function codexLegacyTool(p) {
  if (p.internal_chat_message_metadata_passthrough) return null;
  if (p.type === 'function_call') {
    let args = {};
    try { args = JSON.parse(p.arguments || '{}'); } catch {}
    const cmd = Array.isArray(args.command) ? args.command[args.command.length - 1] : args.cmd || args.command;
    return { name: cmd ? 'Bash' : p.name, title: oneLine(cmd || toolTitle(p.name, args)), status: null };
  }
  if (p.type === 'custom_tool_call') return { name: p.name === 'apply_patch' ? 'Edit' : p.name, title: oneLine(String(p.input || '').split('\n').find((l) => /^\*\*\* (Update|Add|Delete) File:/.test(l))?.replace(/^\*\*\* \w+ File:\s*/, '') || p.name), status: null };
  return null;
}

function fromCodexRecord(o, offset, index, out) {
  const ts = o?.timestamp ? Date.parse(o.timestamp) || 0 : 0;
  const p = o?.payload;
  if (!p) return;
  if (o.type === 'event_msg') {
    const u = codexUserText(o);
    if (u) return void out.messages.push({ id: `m${offset}`, role: 'user', ts, text: u.trim() });
    const a = codexAgentText(o);
    if (a) return void out.messages.push({ id: `m${offset}`, role: 'assistant', ts, text: a.trim() });
    if (p.type === 'item_completed') {
      const tool = codexTool(p.item);
      if (tool) out.messages.push({ id: `m${offset}`, role: 'tool', ts, tool });
    }
    return;
  }
  if (o.type === 'response_item') {
    if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      const msg = index.get(p.call_id);
      if (!msg) return;
      let text = typeof p.output === 'string' ? p.output : joinOutput(p.output);
      try { const j = JSON.parse(text); if (j && typeof j.output === 'string') text = j.output; } catch {}
      msg.tool.status = 'ok';
      if (text?.trim()) msg.tool.output = clip(text);
      out.updated.add(msg);
      return;
    }
    const tool = codexLegacyTool(p);
    if (!tool) return;
    const msg = { id: `m${offset}`, role: 'tool', ts, tool };
    if (p.call_id) index.set(p.call_id, msg);
    out.messages.push(msg);
  }
}

const joinOutput = (v) => (Array.isArray(v) ? v.map((x) => x?.text || '').join('\n') : '');

async function readSlice(file, start, end) {
  const fh = await fs.promises.open(file, 'r');
  try {
    return await readRange(fh, start, end - start, rolloutPrefix(file));
  } finally {
    await fh.close();
  }
}

// Parse the complete lines of [start, end). If start is mid-line, the partial first line is skipped.
// Returns messages, tool updates, and the offset just past the last complete line.
async function parseRange(file, start, end, { alignStart, format, clean, index = indexFor(file) }) {
  const parse = { codex: fromCodexRecord, antigravity: fromAntigravityRecord, qwen: fromQwenRecord, kimi: fromKimiRecord, opencode: fromOpenCodeRecord, orbit: fromOrbitRecord }[format] || fromRecord;
  const buf = await readSlice(file, start, end);
  let pos = 0;
  if (alignStart && start > 0) {
    const nl = buf.indexOf(10);
    if (nl < 0) return { messages: [], updated: new Set(), endOffset: start, firstOffset: start };
    pos = nl + 1;
  }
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
    parse(clean ? clean(o) : o, offset, index, out);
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
// clean: what a guest may see of a record (lib/chat-feed.js), applied before titles and output are cut; with an index of
// its own, or the cleaned messages would be the owner's too.
export async function readMessages(file, { after, before, at, findUser, limit = 150, format = 'claude', clean, index } = {}) {
  limit = Math.max(1, Math.min(500, Number(limit) || 150));
  let size = 0;
  try { size = (await fs.promises.stat(file)).size; } catch { return { messages: [], cursor: '0', hasMore: false }; }
  const prefix = format === 'codex' && rolloutPrefix(file);
  size += prefix?.size || 0;
  // An old cursor can still be within the new length after a rewind. Reload once on a segment change.
  const segment = format === 'codex' && rolloutSegment(file);
  const tag = segment ? `${segment}:${prefix?.size || 0}:` : '';
  const cursorAt = offset => tag + offset;

  if (at) {
    const start = /^m\d+(?:\.\d+)?$/.test(at) ? offsetOf(at) : null;
    if (start !== null && start < size) {
      // Read the one complete record even if it is older than the newest page or spans several chunks.
      let end = start;
      while (end < size) {
        const chunk = await readSlice(file, end, Math.min(end + 64 * 1024, size));
        if (!chunk.length) break;
        const nl = chunk.indexOf(10);
        end += nl < 0 ? chunk.length : nl + 1;
        if (nl >= 0) break;
      }
      const page = await parseRange(file, start, end, { alignStart: false, format, clean, index });
      return { messages: page.messages.filter((m) => m.id === at), cursor: null, hasMore: false };
    }
    return { messages: [], cursor: null, hasMore: false };
  }
  if (after !== undefined && after !== null && after !== '') {
    let from = String(after) === '0' ? 0 : String(after).startsWith(tag) ? Number(String(after).slice(tag.length)) : NaN;
    // A Journal link can outlive a rewind. Search the kept conversation for its message digest.
    if (findUser && !Number.isSafeInteger(from)) from = 0;
    if (!Number.isSafeInteger(from) || from < 0 || from > size) return { ...(await readMessages(file, { limit, format, clean, index })), reset: true };
    if (findUser) {
      // A Journal link may first be opened weeks after Send. Stop at its turn without loading all later messages.
      let start = from;
      let end = Math.min(size, start + WINDOW);
      while (start < size) {
        const page = await parseRange(file, start, end, { alignStart: false, format, clean, index });
        const match = page.messages.find(findUser);
        if (match || end === size) return { messages: match ? [match] : [], cursor: null, hasMore: false };
        if (page.endOffset === start) end = Math.min(size, start + (end - start) * 2);
        else { start = page.endOffset; end = Math.min(size, start + WINDOW); }
      }
    }
    if (from === size) return { messages: [], cursor: cursorAt(size), hasMore: false };
    const r = await parseRange(file, from, size, { alignStart: false, format, clean, index });
    const ids = new Set(r.messages.map((m) => m.id));
    const updated = [...r.updated].filter((m) => !ids.has(m.id));
    return { messages: [...updated, ...r.messages], cursor: cursorAt(r.endOffset), hasMore: false };
  }

  // Newest page, or the page before a message: read windows backwards until there are enough messages.
  const end = before ? Math.min(size, offsetOf(before) ?? size) : size;
  let start = end;
  let messages = [];
  let cursor = null;
  while (start > 0 && messages.length < limit) {
    const s = Math.max(0, start - WINDOW);
    const r = await parseRange(file, s, start, { alignStart: s > 0, format, clean, index });
    if (cursor === null) cursor = r.endOffset;
    messages = [...r.messages, ...messages];
    // Continue from the first complete line; a line longer than the window is skipped.
    start = r.firstOffset > s && r.firstOffset < start ? r.firstOffset : s;
  }
  const hasMore = start > 0 || messages.length > limit;
  if (messages.length > limit) messages = messages.slice(-limit);
  // A page of older messages leaves the caller's live cursor alone.
  return { messages, cursor: before ? null : cursorAt(cursor ?? size), hasMore };
}

// For lib/chat-feed.js, which must know that what it has read is still there. The bytes just before a cursor, hashed:
// another file, or one written anew, does not have them. null: the file does not reach that far.
export async function markAt(file, cursor) {
  const at = Number(String(cursor).split(':').pop());
  try {
    const size = (await fs.promises.stat(file)).size + (rolloutPrefix(file)?.size || 0);
    if (!Number.isSafeInteger(at) || at > size) return null;
    const from = Math.max(0, at - 2048);
    const buf = await readSlice(file, from, at);
    return buf.length === at - from ? crypto.createHash('sha256').update(buf).digest('base64url').slice(0, 22) : null;
  } catch {
    return null;
  }
}
// Every message up to a cursor, from the start, a window at a time.
export async function eachMessage(file, { to, format = 'claude' }, fn) {
  const end = Number(String(to).split(':').pop());
  const index = new Map();
  for (let start = 0, stop = Math.min(end, WINDOW); start < end; ) {
    const page = await parseRange(file, start, stop, { alignStart: false, format, index });
    page.messages.forEach(fn);
    if (page.endOffset === start && stop >= end) return;
    const grow = page.endOffset === start ? (stop - start) * 2 : WINDOW;
    start = page.endOffset;
    stop = Math.min(end, start + grow);
  }
}

// What the chat list shows of an append-only transcript (Qwen Code's, Kimi Code's, Orbit's): the first and last prompt, the last reply, the
// number of prompts and the last activity. `prev` is the last pass's summary: only what was added since is read.
export async function transcriptSummary(file, format, prev) {
  const stat = await fs.promises.stat(file).catch(() => null);
  if (!stat?.isFile()) return null;
  if (prev?.file === file && prev.size === stat.size && prev.mtime === stat.mtimeMs) return prev;
  const append = prev?.file === file && prev.size < stat.size && prev.ino === stat.ino;
  const info = append ? { ...prev } : { file, userCount: 0 };
  const page = await readMessages(file, { format, after: info.cursor || '0' });
  for (const m of page.messages) {
    if (m.role === 'user') {
      info.firstPrompt ||= m.text;
      info.lastPrompt = m.text;
      info.userCount++;
    } else if (m.role === 'assistant') info.lastReply = m.text;
    if (m.ts) info.lastActive = Math.max(info.lastActive || 0, m.ts);
  }
  return Object.assign(info, { cursor: page.cursor, size: stat.size, mtime: stat.mtimeMs, ino: stat.ino });
}

export function transcriptExists(file) {
  return !!file && fs.existsSync(file) && path.extname(file) === '.jsonl';
}
