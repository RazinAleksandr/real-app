// Some Codex rollouts inherit a byte-bounded prefix of another file after a fork or a revert.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CODEX_DIR } from './util.js';
import { rolloutFiles } from './rollouts.js';
import { fail, LIMIT } from './share-workspace.js';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function header(bytes) {
  const end = bytes.indexOf(10);
  if (end < 0) fail('Incomplete Codex session header.');
  const row = JSON.parse(bytes.subarray(0, end));
  if (row.type !== 'session_meta' || !uuid.test(row.payload?.id)) fail('Invalid Codex session header.');
  return { row, body: bytes.subarray(end + 1) };
}
async function readPrefix(file, size) {
  const fh = await fs.open(file);
  try {
    const bytes = Buffer.alloc(size);
    let at = 0;
    while (at < size) {
      const { bytesRead } = await fh.read(bytes, at, size - at, at);
      if (!bytesRead) fail('The recorded Codex history is incomplete.');
      at += bytesRead;
    }
    return bytes;
  } finally { await fh.close(); }
}
async function ancestorFile(id, home) {
  // history_base refers to one immutable segment. The registry returns the latest writer for a thread.
  for (const group of rolloutFiles(home || CODEX_DIR).values()) {
    const segment = group.files?.get(id);
    if (segment) return segment;
    if (group.file.endsWith(id + '.jsonl')) return group.file;
  }
  const dir = path.join(home || CODEX_DIR, 'archived_sessions');
  const files = await fs.readdir(dir, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
  const archived = files.find(f => f.isFile() && f.name.startsWith('rollout-') && f.name.endsWith(id + '.jsonl'));
  if (!archived) fail('An earlier part of this Codex conversation is unavailable. Re-share it from the Mac with the original history.');
  return path.join(dir, archived.name);
}

// Nearest ancestor first. Exactly the referenced bytes travel, even if the parent later continued separately.
async function prefixes(data, load) {
  const parts = [], seen = new Set();
  let total = data.length, base = header(data).row.payload.history_base;
  while (base) {
    const { thread_id: id, end_byte_offset: size } = base;
    if (!uuid.test(id) || seen.has(id) || !Number.isSafeInteger(size) || size < 1 || size > LIMIT - total)
      fail('Invalid or oversized Codex history chain.');
    total += size;
    seen.add(id);
    const bytes = await load(id, size, parts.length);
    if (bytes.length !== size || bytes.at(-1) !== 10) fail('The shared Codex history ends inside a record.');
    parts.push(bytes);
    base = header(bytes).row.payload.history_base;
  }
  return parts;
}
export async function packCodexPrefixes(data, home) {
  const parts = await prefixes(data, async (id, size) => readPrefix(await ancestorFile(id, home), size));
  return parts.map(b => b.toString('base64'));
}

// Keep conversation and tool records. The recipient's harness supplies the instructions for the new session.
function portableItem(item) {
  if (!item || item.type !== 'message') return true;
  if (item.role === 'system' || item.role === 'developer') return false;
  const content = Array.isArray(item.content) ? item.content.map(part => part?.text || '').join('\n') : item.content;
  return item.role !== 'user' || typeof content !== 'string' || !/^\s*(?:# AGENTS\.md instructions for [^\n]+\s+<INSTRUCTIONS>|<environment_context>|<permissions instructions>)/i.test(content);
}
function portableBody(part) {
  const lines = [];
  for (const line of part.toString().split('\n')) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    const payload = record.payload;
    if (record.type === 'session_meta' || record.type === 'response_item' && !portableItem(payload)) continue;
    if (record.type === 'turn_context' && payload) {
      delete payload.base_instructions;
      delete payload.developer_instructions;
      delete payload.user_instructions;
      delete payload.model_instructions_file;
      payload.approval_policy = 'on-request';
      payload.sandbox_policy = { type: 'read-only' };
    }
    if (record.type === 'compacted' && Array.isArray(payload?.replacement_history)) {
      payload.replacement_history = payload.replacement_history.filter(portableItem);
    }
    lines.push(JSON.stringify(record) + '\n');
  }
  return Buffer.from(lines.join(''));
}

export async function independentCodexHistory(data, session, localSource, cwd) {
  const { row, body } = header(data);
  let parts = [];
  if (row.payload.history_base) {
    if (Array.isArray(session.prefixes)) {
      parts = await prefixes(data, (id, size, index) => {
        const part = session.prefixes[index];
        if (typeof part !== 'string' || part.length !== 4 * Math.ceil(size / 3)) fail('An inherited Codex history segment is missing.');
        return Buffer.from(part, 'base64');
      });
      if (parts.length !== session.prefixes.length) fail('Unexpected Codex history segments.');
    } else {
      // Older handoffs omitted ancestors. Use this Mac only if its sender rollout matches the shared bytes.
      if (!localSource?.file || createHash('sha256').update(await readPrefix(localSource.file, data.length)).digest('hex') !== session.turn)
        fail('This older link needs the original Codex history. Ask the sender to copy a new link with the updated Real.');
      parts = await prefixes(data, async (id, size) => readPrefix(await ancestorFile(id, localSource.home), size));
    }
  }
  const id = randomUUID(), timestamp = new Date().toISOString();
  const meta = row.payload;
  // Give this standalone recording its own native identity. A paginated source ID resolves to its original writer.
  // Its history_base and account/parent fields refer to the source store, not to the new independent thread.
  for (const key of ['history_base','parent_thread_id','forked_from_id','forked_from_ordinal_exclusive','attached_thread',
    'base_instructions','developer_instructions','user_instructions','dynamic_tools','subagent_history_start_ordinal','creator_user_id','creator_account_id','account_scoped']) delete meta[key];
  Object.assign(meta, { id, session_id: id, timestamp, cwd, runtime_workspace_roots: [cwd] });
  row.timestamp = timestamp;
  // Paginated Codex renders item_completed records. Marking those records as legacy hides the whole transcript.
  // The flattened file has one header at the start; saved event ordinals stay attached to their original events.
  if (meta.history_mode === 'paginated') row.ordinal = 0;
  return { id, timestamp, bytes: Buffer.concat([Buffer.from(JSON.stringify(row) + '\n'), ...parts.reverse().map(p => portableBody(header(p).body)), portableBody(body)]) };
}
