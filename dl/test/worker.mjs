// The download link on a stand-in D1: what is counted and how, and the groups of `npm run stats`. No network.
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { PLATFORMS } from '../src/sources.js';
import { table, visitors } from '../src/groups.js';

let n = 0;
const check = (name, fn) => Promise.resolve(fn()).then(() => { n++; console.log(`ok    ${name}`); });
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36';

async function click(path, { ua = CHROME, method = 'GET', ip = '192.0.2.1', broken = false } = {}) {
  const rows = [];
  const waits = [];
  const DB = {
    prepare: (sql) => ({
      bind: (day, file, src, country, visitor) => ({
        run: async () => {
          if (broken) throw new Error('D1 is down');
          assert.match(sql, /^INSERT INTO downloads \(day, file, src, country, visitor\)/);
          rows.push({ day, file, src, country, visitor });
        },
      }),
    }),
  };
  const headers = { 'cf-connecting-ip': ip, ...(ua ? { 'user-agent': ua } : {}) };
  const request = new Request(`https://dl.example${path}`, { method, headers });
  Object.defineProperty(request, 'cf', { value: { country: 'DE' } });
  const r = await worker.fetch(request, { DB, VISITOR_SECRET: 'test' }, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  return { rows, row: rows[0], status: r.status, to: r.headers.get('location') };
}
const src = async (path, o) => (await click(path, o)).row?.src;

await check('a click is one row and goes on to GitHub', async () => {
  const c = await click('/mac?src=hero');
  assert.equal(c.status, 302);
  assert.match(c.to, /releases\/latest\/download\/Real\.dmg$/);
  assert.equal(c.rows.length, 1);
  assert.deepEqual([c.row.file, c.row.src, c.row.country], ['Real.dmg', 'hero', 'DE']);
  assert.match((await click('/windows')).to, /Real-Setup\.exe$/);
});
await check('every platform, from the site and straight', async () => {
  for (const p of PLATFORMS) {
    assert.equal(await src(`/mac?src=hero&from=${p}`), `hero:${p}`);
    assert.equal(await src(`/mac?from=${p}`), `direct:${p}`);
    assert.equal(await src(`/mac?src=${p}`), `direct:${p}`);
  }
  assert.equal(await src('/mac?src=end&from=Reddit'), 'end:reddit');
});
await check('the old words as before, unknown ones are other', async () => {
  for (const p of ['hero', 'end', 'nav', 'footer', 'page', 'readme']) assert.equal(await src(`/mac?src=${p}`), p);
  assert.equal(await src('/mac'), 'direct');
  assert.equal(await src('/mac?src=somewhere'), 'other');
  assert.equal(await src('/mac?src=bot'), 'other');
  assert.equal(await src('/mac?src=hero&from=somewhere'), 'hero:other');
});
await check('known robots are counted apart', async () => {
  for (const ua of ['Twitterbot/1.0', 'LinkedInBot/1.0 (compatible)', 'Mozilla/5.0 (compatible; redditbot/1.0)', 'TelegramBot (like TwitterBot)', 'WhatsApp/2.2',
    'facebookexternalhit/1.1', 'Mozilla/5.0 (compatible; Googlebot/2.1)', 'Mozilla/5.0 HeadlessChrome/143.0', 'python-requests/2.32', 'Go-http-client/2.0', '']) {
    const c = await click('/mac?src=hero&from=reddit', { ua });
    assert.equal(c.row.src, 'bot', ua);
    assert.equal(c.status, 302);
  }
  for (const ua of [CHROME, 'Mozilla/5.0 (Linux; Android 14; CUBOT KINGKONG) Chrome/143.0', 'curl/8.7.1']) assert.equal(await src('/mac?src=hero', { ua }), 'hero', ua);
});
await check('not counted: me=1, HEAD, other addresses; a failed write lets the download go on', async () => {
  assert.equal((await click('/mac?src=hero&from=x&me=1')).rows.length, 0);
  assert.equal((await click('/mac', { method: 'HEAD' })).rows.length, 0);
  assert.equal((await click('/')).rows.length, 0);
  assert.equal((await click('/mac', { broken: true })).status, 302);
});
await check('no IP and no user agent in the row', async () => {
  const { row } = await click('/mac?src=hero&from=x', { ip: '192.0.2.77' });
  assert.deepEqual(Object.keys(row), ['day', 'file', 'src', 'country', 'visitor']);
  assert.match(row.visitor, /^[0-9a-f]{16}$/);
  assert.ok(!/192\.0\.2\.77|Chrome/.test(JSON.stringify(row)));
});

const MAC = 'Real.dmg';
const WIN = 'Real-Setup.exe';
const row = (visitor, file, s = 'hero', country = 'US', day = '2027-01-06') => ({ day, file, src: s, country, visitor, clicks: 1 });
const groups = (...rows) => visitors(rows).map((v) => v.group);
await check('groups: both files or a known robot is a bot', () => {
  assert.deepEqual(groups(row('a', MAC), row('a', WIN, 'end')), ['bots']);
  assert.deepEqual(groups(row('a', MAC, 'hero:x'), row('a', WIN, 'hero:x')), ['bots']);
  assert.deepEqual(groups(row('a', MAC, 'bot')), ['bots']);
  assert.deepEqual(groups(row('a', MAC), { ...row('a', WIN), day: '2027-01-07' }), ['people', 'people']);
});
await check('groups: one file where the site gave both that day and country is unclear', () => {
  assert.deepEqual(groups(row('a', MAC), row('b', WIN)), ['unclear', 'unclear']);
  assert.deepEqual(groups(row('a', MAC), row('b', WIN), row('c', MAC, 'readme')), ['unclear', 'unclear', 'unclear']);
  assert.deepEqual(groups(row('a', MAC), row('b', WIN, 'hero', 'DE')), ['people', 'people']);
  assert.deepEqual(groups(row('a', MAC), row('b', WIN, 'readme')), ['people', 'people']);
});
await check('groups: a platform makes a person, and nobody else unclear', () => {
  assert.deepEqual(groups(row('a', MAC), row('b', WIN), row('c', WIN, 'hero:reddit')), ['unclear', 'unclear', 'people']);
  assert.deepEqual(groups(row('a', MAC), row('c', WIN, 'hero:reddit')), ['people', 'people']);
});
await check('groups: rows without a visitor id stand alone', () => {
  assert.deepEqual(groups(row(null, MAC, 'readme'), row(null, WIN, 'readme')), ['people', 'people']);
});
await check('the tables: per source and per day', () => {
  const list = visitors([row('a', MAC, 'hero:reddit'), row('b', WIN, 'end:reddit'), row('c', MAC, 'bot')]);
  assert.deepEqual(table(list, 'from'), [
    { from: 'reddit', people: 2, 'people Mac': 1, 'people Windows': 1, unclear: 0, bots: 0, clicks: 2 },
    { from: 'bot', people: 0, 'people Mac': 0, 'people Windows': 0, unclear: 0, bots: 1, clicks: 1 },
  ]);
  assert.equal(table(list, 'day').length, 1);
});
console.log(`${n} checks passed`);
