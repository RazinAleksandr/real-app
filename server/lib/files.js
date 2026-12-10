// File paths in a chat (the terminal and the Chat view) as links. The page finds what looks like a path; this module
// says which are files that exist (relative ones from the chat's folder, with an optional :line or :line:col). Real
// opens files but never shows or edits them itself: Real.app hands them to Quick Look or their app, a page without
// the app (a browser, the phone) gets the file read-only from GET /api/files, and only from inside a Space's folders.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, HttpError, isUnder, run } from './util.js';
import { OTHER_SPACE, loadSpaces } from './spaces.js';

const MAX_PATHS = 200;
const MAX_SERVE = 30 * 1024 * 1024;
const CODE_BINS = ['/usr/local/bin/code', '/opt/homebrew/bin/code', '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'];
export const codeBin = () => process.env.ORBIT_CODE_BIN || CODE_BINS.find((f) => fs.existsSync(f)) || null;

// Shown by the browser as they are; everything else that is text goes out as plain text (never as HTML: a file from a
// repository must not run on Real's origin), and the rest as a download.
const VIEW = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  pdf: 'application/pdf', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime',
};
const ext = (f) => path.extname(f).slice(1).toLowerCase();

function isText(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(8192);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return !buf.subarray(0, n).includes(0);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The folders of the Spaces (their real paths: a link inside a Space that points outside it does not count).
function spaceDirs() {
  const dirs = [];
  for (const s of loadSpaces()) {
    if (s.id === OTHER_SPACE) continue;
    for (const d of new Set([s.root, ...(s.folders || [])].filter(Boolean))) {
      try {
        dirs.push(fs.realpathSync(d));
      } catch {}
    }
  }
  return dirs;
}
const inSpace = (real, dirs = spaceDirs()) => dirs.some((d) => isUnder(real, d));

// "src/app.js:12:3" → { file: "src/app.js", line: 12, col: 3 }
export function splitLine(text) {
  const m = /^(.*?)(?::(\d+))?(?::(\d+))?$/.exec(String(text));
  return { file: m[1], line: m[2] ? Number(m[2]) : null, col: m[3] ? Number(m[3]) : null };
}

function resolve(file, cwd) {
  if (file === '~' || file.startsWith('~/')) return path.join(HOME, file.slice(1));
  if (path.isAbsolute(file)) return path.normalize(file);
  return cwd ? path.resolve(cwd, file) : null;
}

// Which of the texts are files that exist. → [{ text, path, line, col, space, code }]: space = inside a Space's
// folders (the phone and a browser can read it), code = a text file in a Space, and VS Code's `code` is installed.
export function checkPaths(texts, cwd) {
  if (!Array.isArray(texts)) throw new HttpError(400, { error: 'bad_paths', message: 'paths must be a list' });
  const dirs = spaceDirs();
  const bin = codeBin();
  const out = [];
  for (const text of [...new Set(texts.filter((t) => typeof t === 'string' && t && t.length < 1024))].slice(0, MAX_PATHS)) {
    const { file, line, col } = splitLine(text);
    const abs = resolve(file, cwd);
    if (!abs) continue;
    let st, real;
    try {
      st = fs.statSync(abs);
      real = fs.realpathSync(abs);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const space = inSpace(real, dirs);
    out.push({ text, path: abs, line, col, space, code: space && !!bin && !VIEW[ext(abs)] && st.size <= MAX_SERVE && isText(abs) });
  }
  return out;
}

// A file for GET /api/files: it must exist and be inside a Space's folders. anywhere: a page on this Mac (Real.app's
// Markdown preview), which may read what Quick Look could show anyway.
export function spaceFile(p, { anywhere = false } = {}) {
  const abs = resolve(String(p || ''), null);
  let st, real;
  try {
    st = fs.statSync(abs);
    real = fs.realpathSync(abs);
  } catch {
    throw new HttpError(404, { error: 'not_found', message: 'No such file.' });
  }
  if (!st.isFile()) throw new HttpError(404, { error: 'not_found', message: 'No such file.' });
  if (!anywhere && !inSpace(real)) throw new HttpError(403, { error: 'outside_space', message: 'Only files inside a Space’s folders can be opened from here.' });
  if (st.size > MAX_SERVE) throw new HttpError(413, { error: 'too_large', message: 'The file is larger than 30 MB: open it on the Mac.' });
  const view = VIEW[ext(real)];
  const name = path.basename(real);
  const headers = view
    ? { 'content-type': view, 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}` }
    : isText(real)
      ? { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}` }
      : { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` };
  // Read-only and inert: no scripts (an SVG can carry some), no sniffing, nothing cached.
  Object.assign(headers, { 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'", 'cache-control': 'private, no-store' });
  return { file: real, headers };
}

// "Open in VS Code" on a link: `code --goto file:line:col` (VS Code picks the window that has the folder open).
export async function openInVscode({ path: p, line, col } = {}) {
  const { file } = spaceFile(p);
  const bin = codeBin();
  if (!bin) throw new HttpError(400, { error: 'no_vscode', message: 'VS Code’s `code` command is not installed (VS Code → Shell Command: Install ‘code’ command in PATH).' });
  const at = [file, line, line && col].filter(Boolean).join(':');
  const r = await run(bin, ['--goto', at], { timeout: 15000 });
  if (r.code !== 0) throw new HttpError(502, { error: 'vscode_failed', message: (r.stdout + r.stderr).trim() || 'code --goto failed' });
  return { ok: true };
}
