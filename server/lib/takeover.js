// "Move here": a chat that runs in another terminal (iTerm, Ghostty, Terminal, VS Code) ends there and continues in
// Real under the same session id. Only on the user's click; whatever was typed there and not sent is lost.
//   Claude Code: its process is the pid in its session file (<config dir>/sessions/<pid>.json) with the start time
//                recorded there, so a reused pid is never hit. It restores its terminal on SIGHUP/SIGTERM.
//   Codex:       the process that holds its rollout file open (Codex keeps it open while it runs), found with lsof.
//                It dies on any signal without restoring its terminal, so Real resets the modes it turned on
//                (keyboard protocol, focus events, hidden cursor) on that terminal afterwards.
// On Windows there are no signals, ps or lsof: a Claude Code process is checked by its name and start time
// (PowerShell's Get-Process) and ended like Task Manager would; Codex in another terminal is not found.
import fs from 'node:fs';
import path from 'node:path';
import { pidAlive, run, sleep } from './util.js';
import { IS_WINDOWS } from './launch.js';
import { readSessionFiles } from './claude.js';

// Pids (other than this server) that have the file open. [] when nobody does or lsof is missing.
export async function fileHolders(file) {
  if (!file || IS_WINDOWS) return [];
  const r = await run('lsof', ['-t', '--', file], { timeout: 5000 });
  return r.stdout.split('\n').map(Number).filter((p) => Number.isInteger(p) && p > 0 && p !== process.pid);
}

// The Codex process among them: its program (or the script node runs) is called codex. Never a `tail -f` or an editor
// that happens to have the file open.
export async function codexHolder(file, ignore = () => false) {
  for (const pid of await fileHolders(file)) {
    if (ignore(pid)) continue;
    const r = await run('ps', ['-o', 'args=', '-p', String(pid)], { timeout: 3000 });
    const [prog, script] = r.stdout.trim().split(/\s+/);
    const base = (x) => path.basename(x || '');
    if (/codex/i.test(base(prog)) || (/^node$/.test(base(prog)) && /codex/i.test(base(script)))) return pid;
  }
  return null;
}

// The interactive Claude Code process of a session: its session file names it, it still runs, and it is the same
// process (Claude Code records its start time; a pid reused after a crash has another one).
export async function claudeProcess(sessionId, configDirs) {
  const s = readSessionFiles(configDirs).find((x) => x.sessionId === sessionId && x.kind !== 'bg' && x.pid && pidAlive(x.pid));
  if (!s) return null;
  if (IS_WINDOWS) return (await isClaudeSince(s.pid, s.startedAt)) ? s.pid : null;
  if (s.procStart) {
    // Claude Code records it in UTC; ps prints local time unless told otherwise.
    const norm = (t) => String(t).trim().replace(/\s+/g, ' ');
    const started = async (tz) => norm((await run('ps', ['-o', 'lstart=', '-p', String(s.pid)], { timeout: 3000, env: tz ? { ...process.env, TZ: tz } : undefined })).stdout);
    const want = norm(s.procStart);
    if ((await started('UTC')) !== want && (await started(null)) !== want) return null;
  }
  return s.pid;
}

// Windows: the process is Claude Code and started before the session did. A pid Windows gave to another process
// after Claude exited belongs to a process that started later, so it is never taken for it.
async function isClaudeSince(pid, startedAt) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$p = Get-Process -Id ${pid} -ErrorAction Stop; $p.ProcessName; $p.StartTime.ToUniversalTime().ToString('o')`], { timeout: 8000 });
  const [name, start] = r.stdout.trim().split(/\r?\n/).map((x) => x.trim());
  const began = Date.parse(start || '');
  if (r.code !== 0 || !/^claude$/i.test(name || '') || !Number.isFinite(began)) return false;
  return !startedAt || began <= Number(startedAt) + 2000;
}

// The terminal device a process runs in ("ttys012"), or null.
async function ttyOf(pid) {
  const r = await run('ps', ['-o', 'tty=', '-p', String(pid)], { timeout: 3000 });
  const t = r.stdout.trim();
  return /^ttys?\d+$/.test(t) ? t : null;
}

// Pop the keyboard protocol, focus events and colour reports off, end synchronized output, show the cursor.
// Bracketed paste stays: the shell sets it itself.
export const TERMINAL_RESET = '\x1b[<10u\x1b[?1004l\x1b[?2031l\x1b[?2026l\x1b[?25h';

// Ends a terminal agent the way closing its terminal would (SIGHUP), then asks again (SIGTERM), then puts that
// terminal's modes back. → { ok, tty }. No SIGKILL: a process that ignores both is left alone.
export async function endProcess(pid, waitMs = 6000) {
  if (IS_WINDOWS) {
    try { process.kill(pid); } catch { /* gone already */ }
    const until = Date.now() + waitMs;
    while (Date.now() < until && pidAlive(pid)) await sleep(100);
    return { ok: !pidAlive(pid), tty: null };
  }
  const tty = await ttyOf(pid);
  let gone = false;
  for (const sig of ['SIGHUP', 'SIGTERM']) {
    try { process.kill(pid, sig); } catch { gone = !pidAlive(pid); break; }
    const until = Date.now() + waitMs / 2;
    while (Date.now() < until && pidAlive(pid)) await sleep(100);
    if ((gone = !pidAlive(pid))) break;
  }
  if (gone && tty) {
    try { fs.writeFileSync(`/dev/${tty}`, TERMINAL_RESET); } catch { /* the terminal closed with it */ }
  }
  return { ok: gone, tty };
}

// A shared app-server may own many rollouts. Taking one chat over must never kill it.
export async function isSharedCodexBackend(pid) {
  const r = await run('ps', ['-o', 'args=', '-p', String(pid)], { timeout: 3000 });
  return /(?:^|\s)app-server(?:\s|$)/.test(r.stdout);
}
