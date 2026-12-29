// Where this server runs: on a Mac next to Real.app and ctx, on Windows next to Real for Windows, or headless on a
// server (Linux, Docker, a Coder workspace) that is used only from a browser and the phone. Features that need the
// Mac's desktop are offered only when their tools are here; /api/health tells the page which ones, so it hides the rest.
import fs from 'node:fs';
import { CTX_BIN } from './util.js';
import { IS_WINDOWS } from './launch.js';
import { feedbackUrl } from './feedback.js';

// Set by the Docker image, the systemd unit and the Coder module. Without it Real behaves as on a Mac (127.0.0.1 needs
// no token), and what needs the Mac's tools is still offered only when they are here.
export const HEADLESS = ['1', 'true'].includes(String(process.env.ORBIT_HEADLESS ?? '').toLowerCase());

// The address the server listens on. 127.0.0.1 unless set: a container sets 0.0.0.0 and publishes the port to the
// host's loopback only, so the way in from outside is a reverse proxy, Tailscale or Coder.
export const LISTEN_HOST = process.env.ORBIT_HOST || '127.0.0.1';

// The address people open (https://real.example.com): its origin is accepted from browsers even when the proxy in
// front rewrites the Host header, and sign-in links printed by `orbit access` use it.
export const PUBLIC_URL = (() => {
  const raw = process.env.ORBIT_PUBLIC_URL;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('not http(s)');
    return u.origin;
  } catch {
    console.error(`[orbit] ORBIT_PUBLIC_URL is not a URL (${raw}); ignored`);
    return null;
  }
})();

// ctx drives the Mac's windows and VS Code; it is never used on a server, and there is none on Windows.
export function hasCtx() {
  return !HEADLESS && !IS_WINDOWS && fs.existsSync(CTX_BIN);
}

// What the page may offer: Space windows (Enter/Close/Save), Open in VS Code, the LAN remote mode of the Mac, Send
// Feedback (when its address is known).
export function capabilities() {
  const ctx = hasCtx();
  return { host: HEADLESS ? 'server' : IS_WINDOWS ? 'windows' : 'mac', windows: ctx, vscode: ctx, lan: !HEADLESS, feedback: !!feedbackUrl() };
}
