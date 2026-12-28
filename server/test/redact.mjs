#!/usr/bin/env node
// What of a chat is hidden from a guest (lib/redact.js): made-up keys and passwords in the forms chats have them, ordinary
// text that has to stay, and the time it takes on long repeats, since it runs on whatever an agent printed.
//   node test/redact.mjs
import { performance } from 'node:perf_hooks';
import { MASK, cleaner } from '../lib/redact.js';

const results = [];
const check = (name, ok, evidence = '') => {
  results.push(!!ok);
  if (!ok || evidence) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
};
const c = cleaner({ cwd: '/nowhere/atlas', secrets: [] });

// ---- hidden: [name, text, what must not be left of it] ----
const S = ['Zq7', 'mK2pLx9Rt4'].join('');
const rep = (s, n) => s.repeat(n);
const HIDDEN = [
  // from the review of the probe
  ['a key in words', `key sk-${'ant-api03-'}${rep('aB3', 20)}`, 'aB3a'],
  ['export', `export DB_PASSWORD=${S}`, 'Zq7'],
  ['yaml', `password: ${S}`, 'Zq7'],
  ['json', `{"client_secret": "${S}"}`, 'Zq7'],
  ['said in words', `the password is ${S}`, 'Zq7'],
  ['Russian, a colon', `пароль: ${S}`, 'Zq7'],
  ['Russian, a space', `вот пароль ${S} от базы`, 'Zq7'],
  ['curl -u', `curl -u admin:${S} https://api.example`, 'Zq7'],
  ['mysql -p', `mysql -uroot -p${S} db`, 'Zq7'],
  ['sshpass -p', `sshpass -p ${S} ssh a@b`, 'Zq7'],
  ['PGPASSWORD', `PGPASSWORD=${S} psql`, 'Zq7'],
  ['pass:', `pass: ${S}`, 'Zq7'],
  ['pwd=', `pwd=${S}`, 'Zq7'],
  ['DB_PASS=', `DB_PASS=${S}`, 'Zq7'],
  ['a Slack webhook', `https://hooks.slack.com/services/T0AB12CD3/B0AB12CD3/${rep('aB3', 8)}`, 'aB3a'],
  ['aws configure', `AWS Secret Access Key [None]: ${rep('wJ4', 13)}a`, 'wJ4w'],
  ['a token in an address', `https://x.example/cb?access_token=${S}&a=1`, 'Zq7'],
  ['a signed address', `https://s3.example/f?X-Amz-Signature=${rep('a1', 32)}&x=1`, 'a1a1'],
  ['sig=', `https://blob.example/f?sv=2024&sig=${rep('a1', 20)}%3D`, 'a1a1'],
  ['signature=', `https://x.example/f?signature=${rep('a1', 20)}`, 'a1a1'],
  ['Cookie', `Cookie: session=${S}${S}`, 'Zq7'],
  ['x-api-key', `-H 'x-api-key: ${S}'`, 'Zq7'],
  ['Authorization: token', `Authorization: token ${S}`, 'Zq7'],
  ['five characters', 'password=ab1de', 'ab1de'],
  ['a table', `| DB password | ${S} |`, 'Zq7'],
  ['another quote inside', `password="ab'c${S}"`, 'Zq7'],
  ['a phrase with spaces', 'password: "my long pass phrase"', /long|phrase/],
  ['signs inside', `password=${S.slice(0, 5)}!;${S.slice(5)}`, /Zq7|2pLx9/],
  ['by its look alone, no name near', `I set it to ${S}${S.split('').reverse().join('')} and restarted`, 'Zq7'],
  // found by the probe itself
  ['a name before the name', '"the token: "password": "s3cretpw99"', 's3cret'],
];
for (const [name, text, left] of HIDDEN) {
  const has = (s) => (left instanceof RegExp ? left.test(s) : s.includes(left));
  const out = c.text(text);
  // The same inside JSON inside a string, as Codex keeps a command: it must also stay JSON.
  let nested = '';
  try {
    nested = JSON.parse(c.text(JSON.stringify({ cmd: text, after: 'stays' })));
  } catch {}
  check(`hidden: ${name}`, has(text) && !has(out) && out.includes(MASK) && nested.after === 'stays' && !has(nested.cmd), has(out) || nested?.after !== 'stays' || has(nested.cmd || '') ? `${out} · ${JSON.stringify(nested)}` : '');
}

// ---- left as it is ----
const PLAIN = [
  'the token count: 123456 tokens', 'key: value pairs in config', 'password: string;', 'const token = await getToken()', 'max_tokens: 4096000', '"output_tokens": 18234,',
  'commit 7734359a0c1b2d3e4f5061728394a5b6c7d8e9f0', 'index 7734359a..b430748b 100644', 'd3043f97-4f1e-4da5-bce2-e1e6077cd825', `sha256:${rep('0a1b2c3d', 8)}`,
  'All 43 tests pass: 43 of 43', 'Reset your password here', 'сбросить пароль можно в настройках', 'const password = req.body.password;', 'if (!token) throw new Error("no token");',
  'password: z.string().min(8),', 'claude-haiku-4-5-20251001', 'server/lib/chat-share.js:120', 'https://github.com/acme/atlas/pull/251#discussion_r123456', 'getServerSidePropsForUserProfilePage',
  'the monkey: a compass, passing: yes', 'author: Maya', 'npm test -- --reporter=dot', 'TypeScript 5.9.3, Node v22.21.0', '2026-12-28T10:00:00.000Z', 'PASS: 43 of 43', "console.log(ok ? 'PASS' : 'FAIL')", 'const TOKEN = /^[\\w-]{43}$/;', '{"sessionId":"d3043f97-4f1e-4da5-bce2-e1e6077cd825"}',
  `"integrity": "sha512-D1o0w5IcIeF+5p1c/${rep('kZ9', 14)}/QRs/u4q05zOR=="`, 'export const MAX_MESSAGE = 32 * 1024 * 1024;',
];
for (const t of PLAIN) check(`left as it is: ${t.slice(0, 50)}`, c.text(t) === t, c.text(t) === t ? '' : c.text(t));

// ---- time: 256 KB of anything, 200 ms ----
const LIMIT = 200;
const SIZE = 256 * 1024;
const PEM = ['-----BEGIN PRIVATE', 'KEY-----'].join(' '); // in two parts, so that no scan takes it for a real one
const PARTS = [
  'a', 'A', '1', ' ', '\n', '-', '=', ':', '"', "'", '\\', '\\"', '/', '.', '|', '•', 'ж', 'a-', 'a.', 'a:', 'a=', 'a ', 'a1B', 'x ', '((', '://', 'a://', 'a+b://', 'http://a:', 'https://a?', '&a=', '?sig=', 'eyJ', 'eyJa.', 'sk-', 'ghp_', 'AKIA', '1234567890:AA',
  'token', 'token ', 'token:', 'token="', "token='", 'password', 'password ', 'password: ', 'password is ', 'password="', "password=\\\"", 'pass', 'pass ', 'dbPass', 'secret=>', 'пароль', 'пароль ', 'пароль: ', '| password ', '| password | ', '<password>', 'api key ', 'api_key_',
  'Bearer ', 'Basic ', 'Authorization: ', 'Authorization: a ', 'Cookie: a=', 'Set-Cookie: ', 'Cookie: (', 'a=b; ', 'token=(', 'token={', 'password: (', 'password: $', '"password": "', 'token: a.b(', 'key=a', 'echo a | sudo -S ', '| a | password |\n|---|---|\n', 'name: PASSWORD\nvalue: ', 'sessionid=', 'curl ', 'curl -u ', 'curl -u a:', 'mysql ', 'mysql -p', 'sshpass -p ', '--password ', '--token=', ' -p', ' -u',
  '-----BEGIN ', PEM, '-----BEGIN A ', '-----END ', 'https://hooks.slack.com/services/', 'https://hooks.slack.com/services/T0/B0/',
];
const slow = [];
let worst = ['', 0];
const time = (text) => {
  const t = performance.now();
  c.text(text);
  return performance.now() - t;
};
const run = (name, text) => {
  // the second try is for a computer that was busy with something else
  let ms = time(text);
  if (ms > LIMIT) ms = Math.min(ms, time(text));
  if (ms > worst[1]) worst = [name, ms];
  if (ms > LIMIT) slow.push(`${name} ${Math.round(ms)} ms`);
};
for (const p of PARTS) run(JSON.stringify(p), p.repeat(Math.ceil(SIZE / p.length)).slice(0, SIZE));
// two different ones: a start that matches, then a long run that almost does
for (const p of ['password="', 'password: ', 'token is ', 'https://a:', 'curl -u ', 'Authorization: ', 'Cookie: ', PEM, '| password | ', 'mysql ']) for (const q of ['a', 'a ', '-', '\\', "'", 'a1B2']) run(`${p} then ${q}`, (p + q.repeat(SIZE)).slice(0, SIZE));
check(`time: 256 KB of any repeat within ${LIMIT} ms (${PARTS.length + 60} texts)`, !slow.length, slow.length ? slow.join(', ') : `slowest ${worst[0]} ${Math.round(worst[1])} ms`);

const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
