// What a problem report says about the computer Real runs on: its system and the agents installed there, with their
// versions (GET /api/about; the page puts them into GitHub's bug form, web/src/report.js). Everything is read from
// files: no program is started for it. Only fixed names and numbers leave here, never a path.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGY_BIN, CLAUDE_BIN, CODEX_BIN, KIMI_BIN, OPENCODE_BIN, ORBIT_AGENT_BIN, QWEN_BIN, VERSION } from './util.js';
import { IS_WINDOWS, resolveCommand } from './launch.js';

const BINS = { claude: CLAUDE_BIN, codex: CODEX_BIN, antigravity: AGY_BIN, qwen: QWEN_BIN, kimi: KIMI_BIN, opencode: OPENCODE_BIN, orbit: ORBIT_AGENT_BIN };
const NUMBERS = /^v?(\d+\.\d+\.\d+)(?![\d.])/;

const read = (file) => {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
};

function system() {
  const arch = process.arch;
  if (process.platform === 'darwin') {
    const plist = read('/System/Library/CoreServices/SystemVersion.plist');
    return { os: 'macos', version: plist.match(/<key>ProductVersion<\/key>\s*<string>([\d.]+)<\/string>/)?.[1] || null, arch };
  }
  if (IS_WINDOWS) return { os: 'windows', version: os.release(), arch };
  const release = read('/etc/os-release');
  const field = (name) => release.match(new RegExp(`^${name}="?([\\w.-]+)"?$`, 'm'))?.[1] || null;
  return { os: 'linux', distro: field('ID'), version: field('VERSION_ID'), arch };
}

// The file a command runs, links followed; null when it is not installed.
function programFile(bin) {
  if (IS_WINDOWS) {
    const c = resolveCommand(bin);
    return c ? c.args[0] || c.file : null;
  }
  const dirs = bin.includes('/') ? [''] : (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    try {
      const file = path.join(dir, bin);
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return fs.realpathSync(file);
    } catch { /* not in this folder */ }
  }
  return null;
}

// npm packages say their version in package.json; the agents' own installers and Homebrew name a folder or the file
// after it (…/claude/versions/2.1.300). null: installed in a way that does not show it.
export function versionOf(file) {
  const parts = file.split(/[\\/]/);
  const at = parts.lastIndexOf('node_modules');
  if (at >= 0) {
    const root = parts.slice(0, at + (parts[at + 1]?.startsWith('@') ? 3 : 2)).join(path.sep);
    try {
      return String(JSON.parse(read(path.join(root, 'package.json'))).version).match(NUMBERS)?.[1] || null;
    } catch { return null; }
  }
  return parts.map((p) => p.match(NUMBERS)?.[1]).filter(Boolean).pop() || null;
}

export function about() {
  const agents = [];
  for (const [agent, bin] of Object.entries(BINS)) {
    const file = programFile(bin);
    if (file) agents.push({ agent, version: versionOf(file) });
  }
  return { version: VERSION, system: system(), agents };
}
