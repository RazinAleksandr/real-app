// The Worker on a real SQLite (node:sqlite as D1), with stand-ins for the rate limiter and Telegram: node test/worker.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as entry from '../src/worker.js';
import { forgetSql } from '../forget.mjs';

globalThis.fetch = async (url) => { throw new Error(`the Worker called ${url}`); };
const worker = entry.default;
const MAX_TEXT = 5000, PER_DAY = 100; // what the README and the window say
let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail}`}`);
};

const schema = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
function world({ limit = Infinity } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const w = { db, told: [], group: [], keys: [], broken: false };
  const statement = (sql, args = []) => ({
    bind: (...a) => statement(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  w.env = {
    DB: { prepare: (sql) => statement(sql) },
    ADDRESS_SECRET: 'test-secret',
    PER_ADDRESS: { limit: async ({ key }) => { w.keys.push(key); return { success: w.keys.filter((k) => k === key).length <= limit }; } },
    OWNER: { sendText: async (text) => { if (w.broken) return { ok: false, error: 'telegram_429' }; w.told.push(text); return { ok: true }; },
      sendToGroup: async (text) => { if (w.broken) return { ok: false, error: 'telegram_429' }; w.group.push(text); return { ok: true }; } },
  };
  w.rows = () => db.prepare('SELECT * FROM messages ORDER BY n').all();
  w.send = async (body, { headers = {}, method = 'POST', path = '/' } = {}) => {
    const waits = [];
    const res = await worker.fetch(new Request(`https://feedback.example${path}`, {
      method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.7', 'user-agent': 'secret-agent', ...headers },
      ...(method === 'POST' && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }), w.env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    return { status: res.status, body: await res.json(), cors: res.headers.get('access-control-allow-origin') };
  };
  w.cron = () => worker.scheduled({}, w.env);
  return w;
}
check('the Worker exports nothing else: Cloudflare refuses to start one that does', Object.keys(entry).join() === 'default', Object.keys(entry).join());
let next = 0;
const message = (more = {}) => ({ id: `message-${String(next++).padStart(4, '0')}`, text: 'The Map is great.', email: 'dev@northwind.example', about: 'Real 0.13.0, macOS 15.6, arm64', ...more });

{
  const w = world();
  const r = await w.send(message());
  const [row] = w.rows();
  check('a message is stored and answered', r.status === 200 && r.body.ok && row.text === 'The Map is great.' && row.done === 1, JSON.stringify([r, row]));
  check('the author gets one text with all of it', w.told.length === 1 && ['#1', 'The Map is great.', 'dev@northwind.example', 'Real 0.13.0, macOS 15.6, arm64'].every((x) => w.told[0].includes(x)), w.told[0]);
  const kept = JSON.stringify(w.rows()) + w.told.join() + w.group.join() + w.keys.join();
  check('no IP and no user agent is kept, passed on or given to the limiter', !/192\.0\.2\.7|secret-agent/.test(kept), kept);
}
{
  const w = world();
  await w.send(message());
  check('the group gets it without the email, and where the email is', w.group.length === 1 && ['#1', 'The Map is great.', 'Real 0.13.0, macOS 15.6, arm64', "Email: yes, in the owner's chat"].every((x) => w.group[0].includes(x)) && !w.group[0].includes('@'), w.group[0]);
  await w.send(message({ email: null }));
  check('the group: No email when none was given', w.group[1].includes('No email'));
}
for (const [name, text, stays] of [
  ['plain', 'Write to dev@northwind.example, please', ', please'], ['in brackets and with a sign after it', 'Me (Dev.One+real@mail.northwind.example).', 'Me ('],
  ['mailto', 'mailto:dev@northwind.example?subject=x', ''], ['two', "o'dev@acme.example and second@acme.example!", ' and '],
  ['with spaces', 'dev @ northwind.example', ''], ['(at)', 'dev (at) northwind.example', ''], ['[AT]', 'dev[AT]northwind.example', ''], ['%40', 'dev%40northwind.example', ''],
  ['in other letters', 'почта: иван@пример.рф спасибо', 'спасибо'], ['full-width', 'dev＠northwind.example', ''], ['on two lines', 'one\ndev@northwind.example\ntwo', '\ntwo'],
]) {
  const w = world();
  await w.send(message({ text, about: 'Real, about@northwind.example' }));
  const g = w.group[0];
  check(`the group sees no email written in the text: ${name}`, !/northwind|acme|пример|иван|Dev\.One/.test(g) && g.includes('[email hidden]') && g.includes(stays) && w.told[0].includes(text), g);
}
{
  const w = world();
  const text = 'Meet me @ 5pm. The Map (at) night is dark. 50%, $5, #17, https://real-agents.dev/privacy/';
  await w.send(message({ text, email: null }));
  check('the group: a text without an email stays as it is', w.group[0].endsWith(text), w.group[0]);
  const started = performance.now();
  await w.send(message({ text: 'x'.repeat(4990) + '@' }));
  await w.send(message({ text: 'a@'.repeat(2500) }));
  check('an awkward text takes no time', performance.now() - started < 200, String(performance.now() - started));
}
for (const [down, up, col, other] of [['sendToGroup', 'told', 'group_done', 'done'], ['sendText', 'group', 'done', 'group_done']]) {
  const w = world();
  const real = w.env.OWNER[down];
  w.env.OWNER[down] = async () => ({ ok: false, error: 'telegram_403' });
  await w.send(message());
  w.db.exec('UPDATE messages SET at = at - 180000');
  await w.cron();
  await w.cron();
  const [row] = w.rows();
  check(`${down} fails: the other chat has it once and is not sent again`, w[up].length === 1 && row[col] === 0 && row[other] === 1 && row.tries + row.group_tries === 4, JSON.stringify(row));
  w.env.OWNER[down] = real;
  await w.cron();
  await w.cron();
  check(`${down} works again: sent once`, w.told.length === 1 && w.group.length === 1 && w.rows()[0][col] === 1);
}
{
  const w = world();
  delete w.env.OWNER.sendToGroup;
  await w.send(message());
  check('a stats Worker without sendToGroup yet: the author has it, the group waits', w.told.length === 1 && w.rows()[0].done === 1 && w.rows()[0].group_done === 0);
}
{
  // the database as it was before the group, with a message in it
  const w = world();
  w.db.exec('DROP TABLE messages');
  w.db.exec(schema.replace(/ {2}group_tries.*\n/, '').replace(/(done INTEGER NOT NULL DEFAULT 0),(.*)\n {2}group_done.*\n/, '$1$2\n'));
  check('(the old table has no group columns)', !w.db.prepare("SELECT name FROM pragma_table_info('messages')").all().some((c) => c.name.startsWith('group')));
  w.db.prepare("INSERT INTO messages (id, day, at, text, email, about, tries, done) VALUES ('old-message', date('now'), 1, 'old', NULL, '', 1, 1)").run();
  w.db.exec(fs.readFileSync(new URL('../migrations/0001-group.sql', import.meta.url), 'utf8'));
  await w.cron();
  await w.send(message());
  check('the migration: the old message does not go to the group, a new one does', w.group.length === 1 && w.group[0].includes('#2') && w.told.length === 1 && w.rows()[0].done === 1, JSON.stringify(w.rows()));
}
{
  const w = world();
  const m = message({ email: null });
  await w.send(m);
  const again = await w.send(m);
  check('the same id twice: one message, both answered', again.status === 200 && w.rows().length === 1 && w.told.length === 1);
  check('without an email the text says so', w.told[0].includes('No email'));
}
{
  const w = world();
  const bad = {
    'no text': message({ text: '  ' }), 'a text too long': message({ text: 'x'.repeat(MAX_TEXT + 1) }), 'a bad email': message({ email: 'not an email' }),
    'an unknown field': message({ path: '/Users/dev' }), 'a two-line about': message({ about: 'Real\nchat' }), 'a long about': message({ about: 'x'.repeat(101) }),
    'no id': message({ id: '' }), 'a list': [message()], 'not JSON': '{',
  };
  for (const [name, body] of Object.entries(bad)) check(`refused: ${name}`, (await w.send(body)).status === 400);
  check('refused: a body over 32 KB, also without a content-length', (await w.send('x'.repeat(33 * 1024))).status === 413);
  const page = await w.send(message(), { headers: { origin: 'https://site.example' } });
  check('refused: a web page, with no CORS header', page.status === 403 && !page.cors);
  check('refused: not JSON by its type', (await w.send(message(), { headers: { 'content-type': 'text/plain' } })).status === 415);
  check('refused: GET, OPTIONS and another path', (await w.send(null, { method: 'GET' })).status === 404
    && (await w.send(null, { method: 'OPTIONS' })).status === 404 && (await w.send(message(), { path: '/x' })).status === 404);
  check('nothing refused was stored or passed on', !w.rows().length && !w.told.length);
}
{
  const w = world({ limit: 3 });
  const got = [];
  for (let i = 0; i < 4; i++) got.push((await w.send(message())).status);
  check('the fourth message in a minute from one address waits', got.join() === '200,200,200,429', got.join());
  check('another address is not held up', (await w.send(message(), { headers: { 'cf-connecting-ip': '192.0.2.8' } })).status === 200);
}
{
  const w = world();
  const all = await Promise.all(Array.from({ length: PER_DAY + 5 }, () => w.send(message())));
  check(`${PER_DAY} a day, also when they come at once`, all.filter((r) => r.status === 200).length === PER_DAY && w.rows().length === PER_DAY);
  const first = w.rows()[0];
  check('on a full day a message already taken is still answered', (await w.send(message({ id: first.id }))).status === 200);
}
{
  const w = world();
  w.broken = true;
  const r = await w.send(message());
  check('Telegram is down: the message is stored and answered', r.status === 200 && w.rows()[0].done === 0);
  w.broken = false;
  await w.cron();
  check('the cron leaves a message that may be on its way', w.told.length === 0);
  w.db.exec('UPDATE messages SET at = at - 180000');
  await w.cron();
  await w.cron();
  check('later the cron passes it on, once', w.told.length === 1 && w.rows()[0].done === 1);
  w.env.OWNER.sendToGroup = async () => ({ ok: true });
  w.env.OWNER.sendText = async () => { throw new Error('the binding failed'); };
  await w.send(message());
  check('the binding throws: a failure, tried again', w.rows()[1].done === 0);
  let calls = 0;
  w.env.OWNER.sendText = async () => (calls++, { ok: false, error: 'bad_text' });
  await w.send(message());
  w.db.exec('UPDATE messages SET at = at - 180000, done = 1 WHERE n = 2');
  w.db.exec('UPDATE messages SET at = at - 180000 WHERE n = 3');
  await w.cron();
  check('a text that will never be taken is not tried again', calls === 1 && w.rows()[2].done === -1);
}
for (const [error, want] of [['no_answer', 3], ['telegram_403', 48]]) {
  const w = world();
  let calls = 0;
  w.env.OWNER.sendText = async () => (calls++, { ok: false, error });
  await w.send(message());
  w.db.exec('UPDATE messages SET at = at - 180000');
  for (let i = 0; i < 60; i++) await w.cron();
  check(`${error}: ${want} tries, then it stays in the database`, calls === want && w.rows()[0].done === -1, String(calls));
}
{
  const w = world();
  const real = w.env.OWNER.sendText;
  w.env.OWNER.sendText = async (t) => (t.includes('#1 ') ? { ok: false, error: 'telegram_400' } : real(t));
  w.broken = true;
  await w.send(message());
  await w.send(message());
  w.broken = false;
  w.db.exec('UPDATE messages SET at = at - 180000');
  await w.cron();
  check('one message that fails does not hold up the next', w.told.length === 1 && w.rows()[1].done === 1);
}
{
  const w = world();
  const text = 'b'.repeat(MAX_TEXT);
  await w.send(message({ text, about: null, email: null }));
  check('the longest text goes whole, in one call; no empty line for a missing version', w.told.length === 1 && w.told[0].endsWith(`\nNo email\n\n${text}`) && w.told[0].split('\n').length === 4, w.told[0]?.slice(0, 80));
}
{
  const w = world();
  for (let i = 0; i < 4; i++) await w.send(message());
  const age = (n, when) => w.db.exec(`UPDATE messages SET day = date('now', '${when}') WHERE n = ${n}`);
  age(1, '-89 days'); age(2, '-90 days'); age(3, '-12 months');
  await w.cron();
  const rows = w.rows();
  check('the email goes after 90 days, the message after 12 months', rows.map((r) => `${r.n}${r.email ? '+' : '-'}`).join() === '1+,2-,4+', JSON.stringify(rows.map((r) => [r.n, r.email])));
}
{
  const w = world();
  for (const email of ['Dev@Northwind.example', "o'dev@acme.example", null, null]) await w.send(message({ email }));
  const forget = (who) => w.db.prepare(forgetSql(who)).all().length;
  check('forget: by email in any case, by a quoted one, by number', forget('dev@northwind.example') === 1 && forget("o'dev@acme.example") === 1 && forget('#3') === 1 && w.rows().length === 1);
  check('forget: nothing else is taken', ['', "' OR 1=1 --", 'all', '3; DROP TABLE messages'].every((x) => forgetSql(x) === null));
}
{
  const w = world();
  w.env.DB.prepare = () => { throw new Error('D1 is down'); };
  const r = await w.send(message());
  check('the database is down: an error, so the person keeps the text', r.status === 503 && r.body.error === 'try_later');
}
console.log(`\n${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
