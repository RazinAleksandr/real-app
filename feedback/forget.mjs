// npm run forget -- <email or #number>: deletes a person's messages from D1 when they ask. Needs wrangler signed in to
// the account. The two copies in Telegram, in the author's chat and in the team's group, are
// deleted by hand: a bot can do it only in the first 48 hours.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** The SQL for one email (in any case) or one message number; null for anything else. */
export function forgetSql(who = '') {
  const number = who.match(/^#?(\d{1,9})$/)?.[1];
  if (number) return `DELETE FROM messages WHERE n = ${number} RETURNING n, day`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who)) return null;
  return `DELETE FROM messages WHERE lower(email) = lower('${who.replaceAll("'", "''")}') RETURNING n, day`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sql = forgetSql(process.argv[2]);
  if (!sql) {
    console.error('Usage: npm run forget -- person@site.example   or   npm run forget -- 17');
    process.exit(1);
  }
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'real-feedback', '--remote', '--json', '--command', sql], { encoding: 'utf8' });
  const rows = JSON.parse(out)[0].results;
  if (!rows.length) console.log('No such message. After 90 days an email is gone from the database: look for it in the author\'s Telegram chat, and run this again with the message\'s number.');
  else console.log(`Deleted: ${rows.map((r) => `#${r.n} (${r.day})`).join(', ')}.\nNow delete the same numbers in two Telegram chats: the author's own and the team's group.`);
}
