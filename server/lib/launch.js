// How the server starts other programs (claude, codex, git…) on this machine. On a Mac or Linux spawn() finds a name
// on PATH by itself, so nothing changes there. On Windows spawn() without a shell runs only .exe and .com files, while
// `claude`, `codex` and other CLIs installed with npm are .cmd shims. A name is looked up here first, as cmd.exe would
// (each PATH folder in turn, PATHEXT's extensions in order), and turned into something spawn() runs directly:
//   - an .exe or .com file as it is;
//   - an npm, pnpm or Yarn shim (.cmd/.bat): the program or the JavaScript file it starts, the script with Node;
//   - a JavaScript file (.js, .mjs, .cjs): run with this Node (the tests' stand-ins for claude and codex).
// A .cmd or .bat that is not such a shim is never run through cmd.exe: a prompt passed as an argument could break out
// of cmd.exe's quoting and run commands.
import fs from 'node:fs';
import path from 'node:path';

export const IS_WINDOWS = process.platform === 'win32';

const SCRIPT_EXT = new Set(['.js', '.mjs', '.cjs']);
const CACHE_HIT_MS = 60_000;
const CACHE_MISS_MS = 5_000; // a CLI installed while Real runs is found within seconds
const cache = new Map(); // `${cmd}\0${PATH}` -> { at, value }

const isFile = (p) => {
  try { return fs.statSync(p).isFile(); } catch { return false; }
};

function pathExts() {
  const exts = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim().toLowerCase()).filter(Boolean);
  // Only what Real can start without a shell; .ps1, .vbs and the like are never run.
  return exts.filter((e) => ['.com', '.exe', '.bat', '.cmd'].includes(e));
}

// The program or script an npm/pnpm/Yarn shim starts, or null. Shims name their target relative to their own folder
// (%dp0% or %~dp0); the last such path that is not the shim's own node.exe is the target.
export function shimTarget(shimFile, text = null) {
  let body = text;
  if (body == null) {
    try { body = fs.readFileSync(shimFile, 'utf8'); } catch { return null; }
  }
  // An Electron app's CLI (VS Code's code.cmd) runs its .exe as Node through an environment variable: not a shim
  // that a plain spawn could stand in for.
  if (body.length > 64 * 1024 || /ELECTRON_RUN_AS_NODE/i.test(body)) return null;
  const dir = path.dirname(shimFile);
  const quoted = [...body.matchAll(/"(%~?dp0%?[^"\r\n]*)"/gi)].map((m) => m[1]);
  const targets = quoted
    .map((q) => path.resolve(dir, q.replace(/^%~?dp0%?[\\/]*/i, '')))
    .filter((p) => !/^node(\.exe)?$/i.test(path.basename(p)));
  const target = targets[targets.length - 1];
  if (!target || !isFile(target)) return null;
  const ext = path.extname(target).toLowerCase();
  if (ext === '.exe' || ext === '.com') return { file: target, args: [] };
  // A JavaScript file (with or without an extension: npm's bin scripts start with #!/usr/bin/env node). The shim's
  // own node.exe is used when it ships one, as the shim itself would.
  const ownNode = path.join(dir, 'node.exe');
  if (SCRIPT_EXT.has(ext) || !ext) return { file: isFile(ownNode) ? ownNode : process.execPath, args: [target] };
  return null;
}

// What a found file becomes: { file, args } to pass to spawn(), or null when Real does not run it.
function runnable(file) {
  const ext = path.extname(file).toLowerCase();
  if (SCRIPT_EXT.has(ext)) return { file: process.execPath, args: [file] };
  if (ext === '.exe' || ext === '.com') return { file, args: [] };
  if (ext === '.cmd' || ext === '.bat') return shimTarget(file);
  return null;
}

// A file named `cmd` (a path, or a bare name looked up on PATH) → { file, args } or null when it is not there.
function lookup(cmd) {
  const hasDir = /[\\/]/.test(cmd) || path.isAbsolute(cmd);
  const ext = path.extname(cmd).toLowerCase();
  const tryName = (base) => {
    if (ext && isFile(base)) return runnable(base);
    for (const e of pathExts()) {
      if (isFile(base + e)) return runnable(base + e);
    }
    // A script given without an extension, as the tests do (`fake-claude`): run it with Node if it says so.
    if (!ext && isFile(base)) {
      try {
        const head = fs.readFileSync(base, { encoding: 'utf8', flag: 'r' }).slice(0, 128);
        if (/^#!.*\bnode\b/.test(head)) return { file: process.execPath, args: [base] };
      } catch { /* unreadable */ }
    }
    return undefined;
  };
  if (hasDir) return tryName(path.resolve(cmd)) || null;
  const dirs = (process.env.PATH || '').split(path.delimiter).map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
  for (const dir of dirs) {
    const hit = tryName(path.join(dir, cmd));
    if (hit !== undefined) return hit; // a shim Real cannot see through stops the search, as cmd.exe would run it
  }
  return null;
}

// → { file, args } for spawn(file, [...args, ...yourArgs]), or null when `cmd` is not found (Windows only; elsewhere
// the name is passed through and spawn() reports ENOENT as before).
export function resolveCommand(cmd) {
  if (!IS_WINDOWS) return { file: cmd, args: [] };
  const key = `${cmd}\0${process.env.PATH || ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.value ? CACHE_HIT_MS : CACHE_MISS_MS)) return hit.value;
  const value = lookup(String(cmd));
  cache.set(key, { at: Date.now(), value });
  return value;
}

// spawn() arguments for `cmd args…`. Throws an ENOENT error (like spawn would) when the program is not there.
export function commandFor(cmd, args = []) {
  const r = resolveCommand(cmd);
  if (!r) {
    const e = new Error(`spawn ${cmd} ENOENT`);
    e.code = 'ENOENT';
    e.path = cmd;
    throw e;
  }
  return { file: r.file, args: [...r.args, ...args] };
}

// util.js run() found no such program (a missing cwd ends the same way, so callers with one of their own check it first).
export const notFound = (r) => r.code === -1 && /\bENOENT\b/.test(r.stderr);

// Forget what was found, after the user installed or moved a CLI (and in tests).
export function clearCommandCache() {
  cache.clear();
}
