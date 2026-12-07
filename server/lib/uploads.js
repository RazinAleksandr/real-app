// Files for a chat that the UI cannot hand over by path: an image pasted from the clipboard (⌘V) or a file dropped
// in a browser or on the phone. Each is saved under ORBIT_HOME/uploads/<unique dir>/<its name> and the path goes
// back to the page, which pastes it into the chat's terminal; Claude Code and Codex turn a pasted image path into
// an attachment ([Image #1]), as when a file is dropped on a terminal app. Kept for a week.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { ORBIT_HOME, HttpError } from './util.js';

export const UPLOADS_DIR = path.join(ORBIT_HOME, 'uploads');
export const MAX_UPLOAD = 30 * 1024 * 1024;
const KEEP_MS = 7 * 24 * 3600 * 1000;
const tooLarge = () => new HttpError(413, { error: 'too_large', message: 'The file is larger than 30 MB.', max: MAX_UPLOAD });

// The file's own name, without folders or control characters; a default for a nameless clipboard image.
export function uploadName(name) {
  const base = path.basename(String(name || '')).replace(/[\x00-\x1f\x7f/\\:]/g, '').replace(/^\.+/, '').trim();
  return (base.length > 120 ? base.slice(-120) : base) || 'pasted-image.png';
}

export async function saveUpload(req, name) {
  const dir = path.join(UPLOADS_DIR, `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, uploadName(name));
  try {
    const size = await writeBody(req, file);
    return { path: file, name: path.basename(file), size };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// The request body into file (at most 30 MB, not empty) → its size. A failed write leaves no file.
export async function writeBody(req, file) {
  const declared = Number(req.headers['content-length']);
  if (declared > MAX_UPLOAD) throw tooLarge();
  let size = 0;
  const limit = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      done(size > MAX_UPLOAD ? tooLarge() : null, chunk);
    },
  });
  try {
    await pipeline(req, limit, fs.createWriteStream(file, { mode: 0o600 }));
  } catch (e) {
    fs.rmSync(file, { force: true });
    throw e instanceof HttpError ? e : new HttpError(400, `upload failed: ${e.message}`);
  }
  if (!size) {
    fs.rmSync(file, { force: true });
    throw new HttpError(400, 'empty file');
  }
  return size;
}

// Removes uploads older than a week.
export function cleanUploads(now = Date.now()) {
  let removed = 0;
  let entries = [];
  try { entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(UPLOADS_DIR, e.name);
    try {
      if (now - fs.statSync(p).mtimeMs > KEEP_MS) { fs.rmSync(p, { recursive: true, force: true }); removed++; }
    } catch { /* gone */ }
  }
  return removed;
}
