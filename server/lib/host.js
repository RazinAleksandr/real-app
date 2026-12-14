// Where this server runs: on a Mac next to Real.app and ctx, or on Windows next to Real for Windows. Features that
// need the Mac's desktop (Space windows, Open in VS Code through the Contexts extension) are offered only when their
// tools are here; /api/health tells the page which ones, so it hides the rest.
import fs from 'node:fs';
import { CTX_BIN } from './util.js';
import { IS_WINDOWS } from './launch.js';

// ctx drives the Mac's windows and VS Code; there is none on Windows.
export function hasCtx() {
  return !IS_WINDOWS && fs.existsSync(CTX_BIN);
}

// What the page may offer: Space windows (Enter/Close/Save), Open in VS Code, the LAN remote mode.
export function capabilities() {
  const ctx = hasCtx();
  return { host: IS_WINDOWS ? 'windows' : 'mac', windows: ctx, vscode: ctx, lan: true };
}
