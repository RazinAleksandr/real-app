// Test sessions run in dedicated sandbox folders. `claude stop` + `claude rm` end them but leave
// their transcripts in ~/.claude/projects/<folder>/, and Real then lists them as chats ("Reply PONG"…).
// Everything under the sandbox was made by tests, so its transcript folders are removed after a run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Claude Code names a transcript folder after the session's cwd with every non-alphanumeric character as '-'.
const folderName = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, '-');

export function removeSandboxTranscripts(sandbox, claudeDir = path.join(os.homedir(), '.claude')) {
  let real = sandbox;
  try { real = fs.realpathSync(sandbox); } catch {}
  const prefixes = [...new Set([sandbox, real].map((p) => folderName(path.resolve(p))))];
  const root = path.join(claudeDir, 'projects');
  let names = [];
  try { names = fs.readdirSync(root); } catch { return 0; }
  let removed = 0;
  for (const name of names) {
    if (!prefixes.some((p) => name === p || name.startsWith(`${p}-`))) continue;
    try {
      fs.rmSync(path.join(root, name), { recursive: true, force: true });
      removed++;
    } catch {}
  }
  return removed;
}

// A test stopped by Ctrl+C, a closed terminal or a kill still reaches its `finally`, where it removes the chats it made.
export function untilStopped(run) {
  const stopped = new Promise((_, reject) => {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => reject(new Error(`stopped by ${sig}`)));
  });
  return Promise.race([run(), stopped]);
}
