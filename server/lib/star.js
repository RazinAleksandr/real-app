// "Star Real on GitHub": whether you starred the repository, and starring it, through your own GitHub CLI (`gh`).
// Nothing else is sent anywhere. Without `gh`, or signed out of it, the status is unknown (starred: null) and the page
// opens the repository in the browser instead.
import { run } from './util.js';

export const REPO = 'RazinAleksandr/real-app';
export const REPO_URL = `https://github.com/${REPO}`;
const GH = process.env.ORBIT_GH_BIN || 'gh';

// gh api exits 0 on 204 (starred) and prints "HTTP 404" when the repository is not starred.
export async function starStatus() {
  const r = await run(GH, ['api', `user/starred/${REPO}`, '--silent'], { timeout: 10000 });
  if (r.code === 0) return { starred: true, url: REPO_URL };
  return { starred: /HTTP 404/.test(r.stderr) ? false : null, url: REPO_URL };
}

export async function starRepo() {
  const r = await run(GH, ['api', '-X', 'PUT', `user/starred/${REPO}`, '--silent'], { timeout: 15000 });
  return { ok: r.code === 0, url: REPO_URL };
}
