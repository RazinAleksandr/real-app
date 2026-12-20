// npm run stats: downloads of the last 30 days from D1, per day and file: clicks and distinct visitors (a visitor is
// one daily hash, so the same person on two days counts twice). Needs wrangler signed in to the account.
import { execFileSync } from 'node:child_process';

const sql = `SELECT day, file, COUNT(*) AS clicks, COUNT(DISTINCT visitor) AS visitors FROM downloads
  WHERE day >= date('now', '-30 days') GROUP BY day, file ORDER BY day DESC, file`;
const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'real-dl', '--remote', '--json', '--command', sql], { encoding: 'utf8' });
const rows = JSON.parse(out)[0].results;
if (!rows.length) console.log('No downloads counted in the last 30 days.');
else {
  console.table(rows);
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  console.log(`30 days: ${sum('clicks')} clicks, ${sum('visitors')} visitor-days`);
}
