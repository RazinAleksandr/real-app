// npm run stats: downloads of the last 30 days from D1, in people, unclear and bots (src/groups.js, README.md), per day
// and per source. Counts visitors; a visitor is one daily hash, so the same person on two days counts twice. Only reads.
// Needs wrangler signed in to the account.
import { execFileSync } from 'node:child_process';
import { table, visitors } from './src/groups.js';

const sql = `SELECT day, file, src, country, visitor, COUNT(*) AS clicks FROM downloads
  WHERE day >= date('now', '-30 days') GROUP BY day, file, src, country, visitor ORDER BY day DESC, MIN(id)`;
const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'real-dl', '--remote', '--json', '--command', sql],
  { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const list = visitors(JSON.parse(out)[0].results);
if (!list.length) console.log('No downloads counted in the last 30 days.');
else {
  console.table(table(list, 'day'));
  console.table(table(list, 'from').sort((a, b) => b.people - a.people));
  const n = (group) => list.filter((v) => v.group === group).length;
  console.log(`30 days, visitor-days: ${n('people')} people, ${n('unclear')} unclear, ${n('bots')} bots`);
}
