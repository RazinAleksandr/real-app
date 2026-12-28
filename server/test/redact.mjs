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
const T = ['Wn4', 'xT8qLb2Vz'].join('');
const W = 'sunflower';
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
  // written after the first fix, before running it: 6 of 20 were hidden then
  ['.netrc, an ordinary word', `machine api.example login maya password ${W}`, W],
  ['.pgpass', `db.example:5432:atlas:maya:${T}`, 'Wn4'],
  ['CSV', `email,password\nmaya@acme.example,${T}\nben@acme.example,${W}`, /Wn4|sunflower/],
  ['SQL INSERT', `INSERT INTO users (email, password) VALUES ('maya@acme.example', '${T}');`, 'Wn4'],
  ['a Kubernetes Secret', `kind: Secret\ndata:\n  db: ${Buffer.from(W + '-2026').toString('base64')}`, Buffer.from(W).toString('base64').slice(0, 8)],
  ['a call in code', `await login("maya", "${T}")`, 'Wn4'],
  ['name / password', `I signed in as maya / ${T} and it works`, 'Wn4'],
  ['Russian, пасс', `логин maya, пасс ${T}`, 'Wn4'],
  ['openssl pass:', `openssl pkcs12 -in a.p12 -passin pass:${W}`, W],
  ['an expect script', `expect "assword:"\nsend "${T}\\r"`, 'Wn4'],
  ['recovery codes', 'Recovery codes:\n  4f7d-9k2m\n  8h3n-2p5q', /4f7d|8h3n/],
  ['a PIN', 'PIN: 4821', '4821'],
  ['a code from a letter', 'Your verification code is 482913', '482913'],
  ['a Stripe signature', `STRIPE_WEBHOOK_SIGNING:   whsec_${'q7R'.repeat(10)}`, 'q7Rq'],
  ['jdbc', `jdbc:mysql://db.example/atlas?user=maya&password=${W}&ssl=true`, W],
  ['WireGuard', `[Interface]\nPrivateKey = ${'yA7k'.repeat(10)}aB4=`, 'yA7k'],
  ['PowerShell', `ConvertTo-SecureString "${W}!" -AsPlainText -Force`, W],
  ['a wallet’s phrase', 'seed phrase: witch collapse practice feed shame open despair creek road again ice least', /witch|creek/],
  ['requests in Python', `requests.get(url, auth=("maya", "${T}"))`, 'Wn4'],
  ['YAML, the next line', `password: >-\n    ${W}-${T}`, /sunflower|Wn4/],
  // by someone who had not seen the filter: 18 of 20 were hidden the first time
  ["env file", "$ cat .env\nNODE_ENV=development\nPORT=4000\nDB_PASSWORD=plum-Kettle-4471\nLOG_LEVEL=debug", "Kettle-4471"],
  ["postgres url", "psql \"postgresql://shop_app:wobblyTeapot93@db.shop.example:5432/shop\" -c 'select count(*) from orders'\n count\n-------\n  1284\n(1 row)", "wobblyTeapot93"],
  ["curl bearer", "curl -s https://api.shop.example/v1/orders \\\n  -H 'Accept: application/json' \\\n  -H 'Authorization: Bearer abcd1234abcd1234abcd1234abcd1234'", "abcd1234abcd1234"],
  ["password in English prose", "The staging login is maya@shop.example and the password is Lantern!Fig27, try to sign in and tell me what you see.", "Fig27"],
  ["password in Russian prose", "Зайди на стенд под ben, пароль Самовар-8812, и проверь, открывается ли страница заказов.", "Самовар-8812"],
  ["curl basic auth", "$ curl -u ben:mossyBridge55 https://ci.shop.example/job/build/lastBuild/api/json\n{\"number\":318,\"result\":\"SUCCESS\"}", "mossyBridge55"],
  ["docker run -e", "docker run -d --name pg -p 5432:5432 \\\n  -e POSTGRES_USER=dev -e POSTGRES_PASSWORD=grumpyOtter16 \\\n  postgres:16", "grumpyOtter16"],
  ["yaml", "smtp:\n  host: mail.shop.example\n  port: 587\n  username: robot\n  password: \"violet Anchor 602\"\n  tls: true", "Anchor 602"],
  ["json api key", "{\n  \"baseUrl\": \"https://maps.example/v2\",\n  \"apiKey\": \"k3y0k3y0k3y0k3y0k3y0k3y0\",\n  \"timeoutMs\": 5000\n}", "k3y0k3y0k3y0"],
  ["hardcoded js", "const client = new PaymentsClient({\n  region: 'eu',\n  clientId: 'web-checkout',\n  clientSecret: 'zz91zz91zz91zz91zz91',\n});", "zz91zz91zz91"],
  ["git remote", "$ git remote -v\norigin  https://ben:tok7tok7tok7tok7tok7@git.shop.example/web/shop.git (fetch)\norigin  https://ben:tok7tok7tok7tok7tok7@git.shop.example/web/shop.git (push)", "tok7tok7tok7"],
  ["npmrc", "$ cat ~/.npmrc\nregistry=https://npm.shop.example/\n//npm.shop.example/:_authToken=beefcafebeefcafebeefcafebeefcafe", "beefcafebeefcafe"],
  ["mysqldump -p", "$ mysqldump -h db.shop.example -u root -pcrispWalnut38 shop > /tmp/shop.sql\nmysqldump: [Warning] Using a password on the command line interface can be insecure.", "crispWalnut38"],
  ["session cookie", "> GET /admin HTTP/1.1\n> Host: shop.example\n> Cookie: theme=dark; sessionid=q8w7q8w7q8w7q8w7q8w7; lang=en\n>\n< HTTP/1.1 200 OK", "q8w7q8w7q8w7"],
  ["credentials on next lines", "Ben sent me the credentials for the VPN box:\n\nben.admin\nturnip_Galaxy_70\n\nCan you put them in the vault and check that ssh works?", "Galaxy_70"],
  ["python auth tuple", "resp = requests.get(\n    \"https://reports.shop.example/daily.csv\",\n    auth=(\"maya\", \"Copper#Violin81\"),\n    timeout=10,\n)", "Violin81"],
  ["signed link", "The export is ready, download it here:\nhttps://files.shop.example/exports/orders.csv?expires=1790000000&user=42&sig=9f8e9f8e9f8e9f8e9f8e9f8e9f8e9f8e", "9f8e9f8e9f8e"],
  ["kubernetes base64", "apiVersion: v1\nkind: Secret\nmetadata:\n  name: shop-db\ndata:\n  password: c2xlZXB5LVBlbGljYW4tMjk=", "LVBlbGljYW4t"],
  ["Russian, inflected", "Старый пароль от базы не подошёл, Майя поменяла его на Kashtan_vecher_45. Обновил конфиг, теперь подключение проходит.", "vecher_45"],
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

// In a record a name and its value stand apart: the arguments of a tool.
const rec = c.record({ type: 'tool_use', id: 'toolu_1', input: { password: W, env: { DB_PASS: 'blue sky', max_tokens: '4096', file_path: '/a/b.js' }, headers: { Authorization: `Bearer ${W}x1`, 'x-api-key': T }, list: [{ name: 'DB_PASSWORD', value: W }, { name: 'PORT', value: '3000' }], token: 'string' } });
check('hidden: the arguments of a tool, by the names of their fields', !/sunflower|blue sky|Wn4/.test(JSON.stringify(rec)) && rec.id === 'toolu_1' && rec.input.env.max_tokens === '4096' && rec.input.env.file_path === '/a/b.js' && rec.input.list[1].value === '3000' && rec.input.token === 'string', JSON.stringify(rec.input));

// ---- left as it is ----
const PLAIN = [
  "The password field is empty on submit because the form resets before validation runs. I'll move the reset into the success handler.",
  "function validatePassword(password) {\n  if (password.length < 12) return 'Password is too short';\n  return null;\n}",
  "$ git log --oneline -3\n4f1c9ae Fix token refresh when the tab sleeps\nb82d03e Add password strength hint\n09ce7d1 Bump vite to 6.0.3",
  "Пароль теперь хранится в виде хеша, а токен живёт 15 минут. Тесты прошли: 48 из 48.",
  "const apiKey = process.env.MAPS_API_KEY;\nif (!apiKey) throw new Error('MAPS_API_KEY is not set');",
  "Usage: input_tokens=18234 output_tokens=912 cache_read_tokens=15000\nmax_tokens: 4096",
  "2026-03-14T09:21:07Z INFO auth: user 42 signed in, request_id=7d3e5b90-1c24-4f6a-9b1e-2a60c8d7f013, 31 ms",
  "\"node_modules/left-pad\": {\n  \"version\": \"1.3.0\",\n  \"resolved\": \"https://registry.npm.example/left-pad/-/left-pad-1.3.0.tgz\",\n  \"integrity\": \"sha512-ZXhhbXBsZWV4YW1wbGVleGFtcGxlZXhhbXBsZQ==\"\n}",
  "$ docker compose up -d\n[+] Running 2/2\n - Container shop-db-1   Started\n - Container shop-web-1  Started\nOpen http://localhost:4000/login?next=/orders&tab=open",
  "CREATE TABLE users (\n  id bigint PRIMARY KEY,\n  email text NOT NULL UNIQUE,\n  password_hash text NOT NULL,\n  reset_token text\n);",
  'The password reset flow is in server/lib/auth-2.js, see PR #251', 'Пароль сбрасывается через 24 часа, тест test_reset_2 прошёл',
  'the token count: 123456 tokens', 'key: value pairs in config', 'password: string;', 'const token = await getToken()', 'max_tokens: 4096000', '"output_tokens": 18234,',
  'commit 7734359a0c1b2d3e4f5061728394a5b6c7d8e9f0', 'index 7734359a..b430748b 100644', 'd3043f97-4f1e-4da5-bce2-e1e6077cd825', `sha256:${rep('0a1b2c3d', 8)}`,
  'All 43 tests pass: 43 of 43', 'Reset your password here', 'сбросить пароль можно в настройках', 'const password = req.body.password;', 'if (!token) throw new Error("no token");',
  'password: z.string().min(8),', 'claude-haiku-4-5-20251001', 'server/lib/chat-share.js:120', 'https://github.com/acme/atlas/pull/251#discussion_r123456', 'getServerSidePropsForUserProfilePage',
  'the monkey: a compass, passing: yes', 'author: Maya', 'npm test -- --reporter=dot', 'TypeScript 5.9.3, Node v22.21.0', '2026-12-28T10:00:00.000Z', 'PASS: 43 of 43', "console.log(ok ? 'PASS' : 'FAIL')", 'const TOKEN = /^[\\w-]{43}$/;', '{"sessionId":"d3043f97-4f1e-4da5-bce2-e1e6077cd825"}',
  `"integrity": "sha512-D1o0w5IcIeF+5p1c/${rep('kZ9', 14)}/QRs/u4q05zOR=="`, 'export const MAX_MESSAGE = 32 * 1024 * 1024;',
];
for (const t of PLAIN) check(`left as it is: ${t.slice(0, 50)}`, c.text(t) === t, c.text(t) === t ? '' : c.text(t));

// ---- time: 256 KB of anything ----
const LIMIT = process.env.CI ? 600 : 200; // GitHub's computers are slower and shared; growth that runs away takes seconds
const SIZE = 256 * 1024;
const PEM = ['-----BEGIN PRIVATE', 'KEY-----'].join(' '); // in two parts, so that no scan takes it for a real one
const PARTS = [
  'a', 'A', '1', ' ', '\n', '-', '=', ':', '"', "'", '\\', '\\"', '/', '.', '|', '•', 'ж', 'a-', 'a.', 'a:', 'a=', 'a ', 'a1B', 'x ', '((', '://', 'a://', 'a+b://', 'http://a:', 'https://a?', '&a=', '?sig=', 'eyJ', 'eyJa.', 'sk-', 'ghp_', 'AKIA', '1234567890:AA',
  'token', 'token ', 'token:', 'token="', "token='", 'password', 'password ', 'password: ', 'password is ', 'password="', "password=\\\"", 'pass', 'pass ', 'dbPass', 'secret=>', 'пароль', 'пароль ', 'пароль: ', '| password ', '| password | ', '<password>', 'api key ', 'api_key_',
  'Bearer ', 'Basic ', 'Authorization: ', 'Authorization: a ', 'Cookie: a=', 'Set-Cookie: ', 'Cookie: (', 'a=b; ', 'token=(', 'token={', 'password: (', 'password: $', '"password": "', 'token: a.b(', 'key=a', 'echo a | sudo -S ', '| a | password |\n|---|---|\n', 'name: PASSWORD\nvalue: ', 'sessionid=', 'password a', 'пароль 1a', 'credentials a_1', 'curl ', 'curl -u ', 'curl -u a:', 'mysql ', 'mysql -p', 'sshpass -p ', '--password ', '--token=', ' -p', ' -u',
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
