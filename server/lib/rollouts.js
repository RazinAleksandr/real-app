// A Codex chat can continue in a new rollout after a rewind. Only the retained bytes of that same chat
// precede the new file in the Chat view. A fork's reference to a different chat is never followed.
import fs from 'node:fs';
import path from 'node:path';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ids = new RegExp(`-(${uuid})(?:_(${uuid}))?\\.jsonl$`);
export const rolloutId = file => ids.exec(file)?.[1];
export const rolloutSegment = file => ids.exec(file)?.[2] || '';
export const HEAD_MAX = 1024 * 1024; // session_meta includes the base instructions

// Rollouts are named <time>-<thread>[_<segment>].jsonl. Segment IDs are chronological UUIDv7s.
// Group within the account, even when the previous segment was written on a different day.
export function rolloutFiles(home) {
  const groups = new Map();
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory() && depth < 3) walk(path.join(dir, e.name), depth + 1);
      if (depth !== 3 || !e.isFile() || !e.name.startsWith('rollout-')) continue;
      const match = ids.exec(e.name);
      if (!match) continue;
      const [, id, segment = ''] = match;
      const file = path.join(dir, e.name);
      let group = groups.get(id);
      if (!group) groups.set(id, group = { file, segment });
      else {
        group.files ||= new Map([[group.segment || id, group.file]]);
        group.files.set(segment || id, file);
        if (segment > group.segment) Object.assign(group, { file, segment });
      }
    }
  };
  walk(path.join(home, 'sessions'), 0);
  return groups;
}

const prefixes = new Map(); // current file -> immutable slices of its previous segments
export const rolloutPrefix = file => prefixes.get(file);

export function prunePrefixes(seen) {
  for (const file of prefixes.keys()) if (!seen.has(file)) prefixes.delete(file);
}

export async function indexPrefix(id, { file, segment, files }) {
  const cached = prefixes.get(file);
  if (cached) {
    if (files?.size === cached.fileCount && cached.parts.every(p => files.get(p.id) === p.file)) return;
    prefixes.delete(file); // A previous file was moved or removed.
  }
  if (!files || !segment) return;
  const parts = [];
  let size = 0;
  let current = file;
  const seen = new Set([current]);
  while (current) {
    const fh = await fs.promises.open(current, 'r');
    let base;
    try {
      const buf = await readRange(fh, 0, HEAD_MAX);
      const end = buf.indexOf(10);
      if (end < 0) return; // still being written
      const record = JSON.parse(buf.toString('utf8', 0, end));
      if (record.type !== 'session_meta' || record.payload?.id !== id) return;
      base = record.payload.history_base;
    } finally { await fh.close(); }
    current = files.get(base?.thread_id);
    if (!current) break;
    const length = base.end_byte_offset;
    if (seen.has(current) || !Number.isSafeInteger(length) || length < 0 || length > (await fs.promises.stat(current)).size) return;
    seen.add(current);
    parts.unshift({ id: base.thread_id, file: current, length });
    size += length;
  }
  if (parts.length) prefixes.set(file, { parts, size, fileCount: files.size });
}

// Offsets run across the retained prefixes and then the open file. Ordinary reads only touch that file.
export async function readRange(fh, start, len, prefix) {
  if (prefix && start < prefix.size) {
    const chunks = [];
    for (const part of prefix.parts) {
      if (start < part.length && len > 0) {
        const previous = await fs.promises.open(part.file, 'r');
        try {
          const chunk = await readRange(previous, start, Math.min(len, part.length - start));
          chunks.push(chunk);
          len -= chunk.length;
        } finally { await previous.close(); }
      }
      start = Math.max(0, start - part.length);
    }
    if (len > 0) chunks.push(await readRange(fh, 0, len));
    return Buffer.concat(chunks);
  }
  const buf = Buffer.alloc(Math.max(0, len));
  const { bytesRead } = await fh.read(buf, 0, buf.length, start - (prefix?.size || 0));
  return buf.subarray(0, bytesRead);
}
