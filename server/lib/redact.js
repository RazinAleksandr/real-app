// What of a chat may leave this computer for a guest (lib/chat-feed.js): keys and passwords become ••••, the home folder
// ~ and the chat's folder nothing. It works on a transcript's whole record, before chat.js cuts titles and output: of a
// key cut in half nobody could tell that it was one.
//
// It finds keys by their look, and the values of the .env files of the chat's folder. A password that looks like a word
// is not found; the owner can add such words (hide).
import fs from 'node:fs';
import path from 'node:path';
import { HOME, ORBIT_HOME } from './util.js';

export const MASK = '••••';
const STRING_MAX = 256 * 1024; // of one text; the end of a longer one is left out, with what a cut could leave of a key
const TAIL = 4096;

// ---- what a secret looks like ---------------------------------------------------------------------------------------
// Everything here runs on whatever an agent printed, in Real's one thread, so its time must grow with the length and no
// faster: a pattern either starts with fixed letters and repeats a bounded number of times, or finds a place, and what
// follows it is read once, forwards (hideAt). test/redact.mjs times each on long repeats.

const KEYS = [
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[^"]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|(?="|$))/g,
  /(?<![A-Za-z0-9])(?:sk|pk|rk)[-_][-_A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|gl(?:pat|dt|rt|cbt|ptt|soat)-[\w-]{16,}|npm_[A-Za-z0-9]{20,}|pypi-[\w-]{20,}|hf_[A-Za-z0-9]{20,}|xox[a-z]-[\w-]{10,}|xapp-[\w-]{10,}|dop_v1_\w{20,}|shp(?:at|ss|ca|pa)_\w{20,}|SG\.[\w-]{16,}|AGE-SECRET-KEY-\w{20,}|ya29\.[\w-]{20,}|AIza[\w-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16})/g,
  /(?<![A-Za-z0-9_-])eyJ[\w-]{8,}(?:\.[\w-]{4,}){1,4}/g, // a JSON Web Token
  /(?<!\d)\d{8,10}:AA[\w-]{30,}/g, // a Telegram bot
  /\$(?:2[abxy]|apr1|[156y]|argon2\w{0,2}|scrypt)\$[\w./$,=+-]{10,}/g, // a password's hash
  /(?<=https:\/\/(?:hooks\.slack\.com|(?:canary\.|ptb\.)?discord(?:app)?\.com\/api|[\w-]{1,60}\.webhook\.office\.com|hooks\.zapier\.com|maker\.ifttt\.com)\/)[^\s"'\\<>)]{8,}/g,
];

// The names secrets go by. Any case; a letter after makes it another word (tokenizer, passing), and one before too unless
// the case turns there (dbPass, compass).
const NAME = new RegExp(`(?:${[
  'password', 'passwords', 'passwd', 'passphrase', 'passcode', '(?:store|key|db|root|user|admin|my|ssh|ftp|smtp|mail|redis|pg|sql|web|ldap|bind)pass', 'passin', 'passout', 'pass', 'pwd', 'psw', 'pw', 'otp',
  'пасс', 'pin', 'пин', 'pin[- ]?code', 'пин[- ]?код', '(?:verification|security|confirmation|login|sms|auth|one[- ]time|2fa|mfa) code', 'код подтверждения', 'код из смс', 'convertto-securestring(?: -string)?',
  'secret', 'secrets', 'credential', 'credentials', 'creds', 'token', 'jwt', 'bearer', 'signature', 'sig', 'sessionid', 'session[-_ ]id', 'sessid', 'identified by', 'account ?key', 'shared ?access ?key',
  '(?:api|app|access|private|auth|encryption|encrypt|signing|master|license|licence|deploy|service|session|recovery|backup|admin|root|storage|webhook|cookie|jwt|hmac|aes|client|consumer|subscription)[-_ ]?key', 'connection[-_ ]?string',
  'пароль', 'пароля', 'паролем', 'пароли', 'секрет', 'токен', 'токена', 'ключ доступа', 'ключ api', 'api ключ', 'кодовая фраза', '密码', '口令', '密钥', 'contraseña', 'mot de passe', 'passwort', 'kennwort', 'senha', 'hasło',
].sort((x, y) => y.length - x.length).join('|')})`, 'giu');
const STRONG = /^(?:.*pass(?:word|wd|phrase|code|wort|words)|.*secret|cred|identified|парол|секрет|кодовая|密码|口令|contra|mot|kenn|senha|has|.+pass$|passin|passout|connection|пасс|p.?in|пин|код|convertto|.* code)/i;
// Names too common to count by themselves; what follows must look like a secret.
const COMMON = /(?<=[?&;"'\s,{(_-])(?:key|auth|code|hash|salt|nonce|sid|session|pin|state|assertion|credential)(?=["'\\]{0,3}\s{0,2}[=:])/gi;

const isLetter = (ch) => !!ch && /\p{L}/u.test(ch);
const isUpper = (ch) => ch !== ch.toLowerCase();

const TYPES = /^(?:string|str|number|int|integer|boolean|bool|true|false|null|nil|none|undefined|any|unknown|void|object|required|optional|redacted|hidden|masked|n\/a|yes|no|on|off|ok|enabled|disabled|empty|missing|invalid|wrong|expired|text|input|type|value|env|varchar|char|секрет|нет|да|пусто|не)$/i;
// After "is" or a space these go on with the sentence.
const WORDS = new Set('a an the in on at to for of and or not no is was be been being are too now never always already must should can cannot will only required invalid wrong incorrect correct missing expired set unset empty stored hashed encrypted saved sent used valid shown hidden needed changed reset rotated updated created generated read written loaded passed defined optional protected here there it its this that same different weak strong long short ok fine from with by как не в на из для и или от к по это нужен нужно неверный верный пустой задан хранится лежит есть нет был был быть уже теперь только если надо'.split(' '));
const OBJECTS = /^(?:process|req|request|res|response|ctx|context|config|cfg|conf|settings|options|opts|props|this|self|env|os|import|args|argv|body|data|params|user|state|secrets|vars|github|steps|inputs|form|values|event|session|account|creds|credentials|auth|app|window|document|module|input|output|result|rec|row|item|z|yup|joi|t|schema|Schema|types|Type|std|sys|settings)(?:\?|!)?\./;
function isCode(v) {
  return /^(?:[$%{<[(*]|\/[\^([\\]|await\b|new\b|function\b|async\b|typeof\b|return\b|=>)/.test(v) || /^[A-Za-z_$][\w$]{0,60}(?:\??\.[A-Za-z_$][\w$]{0,60}){0,6}\(/.test(v) || OBJECTS.test(v) || /^(?:your|my|example|sample|dummy|placeholder|changeme|xxx+|\.{2,})[-_ .]?[a-z_-]*$/i.test(v) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(v);
}
const classOf = (ch) => (ch >= '0' && ch <= '9' ? 0 : ch >= 'a' && ch <= 'z' ? 1 : ch >= 'A' && ch <= 'Z' ? 2 : 3);
// A word nobody would write: letters and digits in turns.
const mixed = (v) => v.length >= 5 && /\d/.test(v) && /[A-Za-zА-я]/.test(v) && !/^\d+(?:\.\d+)*[a-z]{0,3}$/i.test(v) && !/^v?\d+(?:\.\d+)+/.test(v);
const looksSecret = (v) => mixed(v) || (v.length >= 6 && /[^\p{L}\d\s.,:;()/_-]/u.test(v.slice(0, -1)));

// Ten letters and more, as password generators make them: capitals, small ones and digits, most next to another kind.
function isShort(v) {
  if (!/^[A-Za-z0-9]+$/.test(v) || (v.match(/\d/g) || []).length < 2 || !/[a-z]/.test(v) || !/[A-Z]/.test(v)) return false;
  let turns = 0;
  for (let i = 1; i < v.length; i++) if (classOf(v[i]) !== classOf(v[i - 1])) turns += 1;
  return turns / v.length >= 0.5 && !/[a-z]{4,}|[A-Z]{4,}|\d{4,}/.test(v);
}
// By its look alone, without a name near: random letters and digits. Not a commit, a checksum, a UUID, a model's or a
// file's name, nor a name in code (most of it is words).
function isRandom(v) {
  if (v.length >= 10 && v.length < 16) return isShort(v);
  if (v.length < 16 || /^[0-9a-f]+$/i.test(v) && (v.length === 40 || v.length === 64 || v.length === 96 || v.length === 128 || v.length < 32) || /^\d+$/.test(v)) return false;
  let turns = 0;
  const n = [0, 0, 0, 0];
  for (let i = 0; i < v.length; i++) {
    const k = classOf(v[i]);
    n[k] += 1;
    if (i && classOf(v[i - 1]) !== k) turns += 1;
  }
  if (n[0] < 2 || n[1] + n[2] < 3) return false;
  const words = (v.match(/[A-Z]?[a-z]{2,}|[A-Z]{3,}|\d{4,}/g) || []).reduce((k, w) => k + w.length, 0);
  const two = n[1] > 1 && n[2] > 1;
  return turns / v.length >= (two ? 0.25 : 0.3) && words / v.length < 0.5 && v.length >= (two ? 16 : 20);
}

// Reads what stands after a name: where the value starts and ends, or null. A window, so that one place costs the same
// whatever comes after.
const WINDOW = 400;
const AFTER = /^([\w-]{0,40}?)(\\{0,3}["'`]?[\])]?)[*_~]{0,3}(?:\s{0,3}[[(][^\])\n]{0,30}[\])])?/;
const SEP = /^(?:\s{0,4}(?:=>|:=|===?|=|:|->|→|—|–|>)[*_~]{0,3}|[ \t]{0,20}\|(?=[ \t]))[ \t]{0,20}(?:\\?n|\n)?[ \t]{0,20}/;
const VALUE = /^(?:\\{0,3}["']?,?(?:\s|\\n){0,24}\\{0,3}["']?value\\{0,3}["']?\s{0,3}[:=]\s{0,3})/i; // {"name": "DB_PASSWORD", "value": "…"}
const SPOKEN = /^((?:[ \t]{1,3}[\p{L}\d@._/-]{1,24}){0,5}?)(?:[ \t]{0,3}(?:=|:|→|—)[ \t]{0,3}|[ \t]{1,3}(?:is|was|will be|это|теперь|такой)(?:[ \t]{0,2}:)?[ \t]{1,3})/iu;

// The value that starts at i, when ok(value) says it is one: → [from, to], or null. ok sees its first letters only, and only
// a value that is taken is read to its end: then no letter is read again and again from many places before it.
const LOOK = 120;
function taken(t, i, opts, ok) {
  const short = t.slice(i, i + LOOK);
  let [a, b] = valueAt(short, 0, opts);
  if (!ok(short.slice(a, b), a > 0, short.slice(b, b + 8))) return null;
  if (b >= LOOK - 8) [a, b] = valueAt(t, i, opts);
  else [a, b] = [a + i, b + i];
  return [a, b];
}
const STOPS = new Set('\n\r \t,;<|&#\\"\'`');
const ESCAPED = new Set('nrt"\'`');
const CLOSES = new Set(' \n\r\t,}])>:;|\\');
// Quoted: to its closing quote. Else to a space, or to the quote around all of it.
function valueAt(t, i, { url = false, line = false, tag = false, cell = false } = {}) {
  const open = /^(\\{0,3})(["'`])/.exec(t.slice(i, i + 4));
  if (open && !url) {
    const from = i + open[0].length;
    const [, slashes, q] = open;
    for (let k = from; k < t.length; k++) {
      if (t[k] === '\n' && t[k + 1] === '\n') return [from, k];
      if (t[k] !== q) continue;
      let back = 0;
      while (t[k - 1 - back] === '\\') back += 1;
      // its own quote, or the one around the whole string it stands in
      if (back === slashes.length || (back < slashes.length && q === '"')) return [from, k - back];
    }
    return [from, t.length];
  }
  let k = i;
  for (; k < t.length; k++) {
    const ch = t[k];
    if (!STOPS.has(ch)) continue;
    const next = t[k + 1];
    if (ch === '\n' || ch === '\r') break;
    if ((ch === ' ' || ch === '\t') && !(line && !/^[ \t]+[\w-]{1,20}[:=]/.test(t.slice(k, k + 24)))) break;
    if (line && (ch === ',' || ch === ';') && (next === ' ' || next === '\n')) break;
    if (ch === '<' && (tag || next === '/')) break;
    if (ch === '|' && cell) break;
    if (url && (ch === '&' || ch === '#')) break;
    if (ch === '\\' && next !== undefined && (ESCAPED.has(next) || (next === '\\' && (ESCAPED.has(t[k + 2]) || t[k + 2] === '\\')))) break;
    if ((ch === '"' || ch === "'" || ch === '`') && (next === undefined || CLOSES.has(next))) break;
  }
  while (k > i && /[.,;:)\]}>\s]/.test(t[k - 1])) k -= 1;
  return [i, k];
}

function named(t, m) {
  const start = m.index;
  const name = m[0];
  const end = start + name.length;
  const before = t[start - 1] || '';
  const next = t[end] || '';
  const latin = /[a-z]/i.test(name[0]);
  if (latin && isLetter(before) && !(isUpper(name[0]) && !isUpper(before))) return null;
  if (latin && isLetter(next) && !(isUpper(next) && !isUpper(name.at(-1)))) return null;
  // A test's PASS, and the ids of chats, which every other line of a log has.
  if (name === 'PASS' && !/[_-]/.test(before) && next !== '=') return null;
  const chatId = /^sess/i.test(name);
  const strong = STRONG.test(name);
  const w = t.slice(end, end + WINDOW);
  const [head, tail] = AFTER.exec(w);
  if (/^(?:Count|Limit|Length|Budget|Usage|Type|Name|Field|Id|_(?:count|limit|length|type|name|field|file|path|url)|s?$)/.test(tail) && tail && !/^(?:Id|_id)$/.test(tail)) return null;
  const rest = w.slice(head.length);
  const flag = () => before === '-' && /(?:^|[\s"'[,])-{1,2}[\w-]{0,30}$/.test(t.slice(Math.max(0, start - 34), start));
  const inUrl = rest[0] === '=' && /[?&;#][\w.%-]{0,40}$/.test(t.slice(Math.max(0, start - 42), start));
  let at = end + head.length;
  const pick = (opts, how) => taken(t, at, opts, (v, quoted, after) => {
    if (!v || v.startsWith(MASK) || TYPES.test(v)) return false;
    if (quoted && /^\\{0,3}["'`]\s{0,3}:/.test(after)) return false; // not a value: a name before its own
    if (chatId && !isRandom(v.replace(/[-_]/g, ''))) return false;
    if (chatId && UUID.test(v)) return false;
    if (quoted ? /^(?:\$\{?\w+\}?|\{\{.*\}\}|<[^>]*>|%s)$/.test(v) : isCode(v)) return false;
    const plain = /^\p{Ll}+$/u.test(v);
    if (how === 'spoken') {
      if (quoted ? !strong && plain : WORDS.has(v.toLowerCase())) return false;
      return strong || (!/^\d+$/.test(v) && (quoted || looksSecret(v) || isRandom(v)));
    }
    if (how === 'space') return (quoted && strong) || looksSecret(v) || flag();
    return strong || !((!quoted && plain && rest.trimStart()[0] !== '=') || /^\d{1,5}$/.test(v));
  });
  const pair = VALUE.exec(rest);
  if (pair) {
    at += pair[0].length;
    return pick({}, 'named');
  }
  const sep = SEP.exec(rest);
  if (sep) {
    at += sep[0].length;
    const mark = sep[0].trim()[0];
    // On to the end of the line after a colon: a phrase may have spaces.
    return pick({ url: inUrl, tag: mark === '>' && before === '<', cell: mark === '|', line: mark === ':' && strong && /pass|парол|фраза/i.test(name) && !/["'`]/.test(tail + head) }, 'named');
  }
  const said = SPOKEN.exec(rest);
  if (said) {
    at += said[0].length;
    // "the token count: 5 tokens" · "Reset your password here"
    const hit = pick({}, 'spoken');
    if (hit) return hit;
    at = end + head.length;
  }
  const gap = /^[ \t]{1,3}/.exec(rest);
  if (!gap) return null;
  at += gap[0].length;
  return pick({}, 'space');
}

// curl -u name:password, mysql -pPASSWORD, sshpass -p PASSWORD: a flag means a password after some commands only.
const FLAG = /(?<=[\s"'])-{1,2}(?:proxy-user|user|[upPaAwWUkN])(?=[\s=]|[^\s-])/g;
const COMMANDS = [
  [/^-{1,2}(?:proxy-user|user|[uUa])$/, /(?:^|[\s"'/|;&(`])(?:curl|wget|https?|xh|smbclient|ab|siege|influx|hey)\s/, 'pair'],
  [/^-p$/, /(?:^|[\s"'/|;&(`])(?:mysql\w{0,10}|mariadb\w{0,10}|sshpass|plink|pscp|7za?|unrar|cqlsh|mongo\w{0,8}|rabbitmqadmin|(?:docker|podman|helm|oc|az|buildah|skopeo|crane|nerdctl)\s[^\n]{0,80}login)\s/, 'own'],
  [/^-P$/, /(?:^|[\s"'/|;&(`])(?:unzip|zip|mosquitto_\w{3}|sqlcmd|bcp|ipmitool|tsql)\s/, 'own'],
  [/^-[aA]$/, /(?:^|[\s"'/|;&(`])(?:redis-cli|valkey-cli)\s/, 'own'],
  [/^-[wW]$/, /(?:^|[\s"'/|;&(`])ldap\w{2,10}\s/, 'own'],
  [/^-N$/, /(?:^|[\s"'/|;&(`])ssh-keygen\s/, 'own'],
  [/^-k$/, /(?:^|[\s"'/|;&(`])openssl\s/, 'own'],
];
function flagged(t, m) {
  const line = t.slice(Math.max(0, m.index - 200), m.index);
  const cmd = `${line.slice(line.lastIndexOf('\n') + 1)} `;
  const kind = COMMANDS.find(([f, c]) => f.test(m[0]) && c.test(cmd))?.[2];
  if (!kind) return null;
  const end = m.index + m[0].length;
  const gap = /^[ \t=]{0,3}/.exec(t.slice(end, end + 3))[0].length;
  // mysql -p PASSWORD does not exist: what stands after the space is the database.
  if (gap && m[0] === '-p' && /(?:mysql|mariadb)\w{0,10}\s[^|;&]*$/.test(cmd)) return null;
  const cut = taken(t, end + gap, {}, (v) => {
    const own = kind === 'pair' ? v.slice(v.search(/[:%]/) + 1) : v;
    return !(kind === 'pair' && !/[:%]/.test(v)) && !!own && !own.startsWith(MASK) && !/^[-$<{]/.test(own);
  });
  if (cut && kind === 'pair') cut[0] += t.slice(cut[0], cut[0] + LOOK).search(/[:%]/) + 1;
  return cut;
}

// echo PASSWORD | sudo -S, | docker login --password-stdin
const STDIN = /\|\s{0,3}(?=sudo\s+-S|(?:docker|podman|helm|oras|gh|glab|npm|passwd|chpasswd|kinit|su|ssh-add|openssl|gpg|vault|cryptsetup)\b)/g;
function piped(t, m) {
  const from = Math.max(0, m.index - 300);
  const line = t.slice(from, m.index);
  const e = /(?:echo|printf|<<<)(?:\s+-[neE]+)?\s+(?!.*(?:echo|printf|<<<)\s)/.exec(line);
  if (!e || !/^\|\s{0,3}(?:sudo\s+-S|passwd|chpasswd|kinit|su\b|cryptsetup)|(?:password-stdin|with-token|login|passphrase|pass )/.test(t.slice(m.index, m.index + 160).split('\n')[0])) return null;
  const [a, b] = valueAt(line, e.index + e[0].length);
  const v = line.slice(a, b);
  return !v || isCode(v) || v.startsWith(MASK) ? null : [a + from, b + from];
}

const HEADER = /(?:proxy-)?authorization|(?:set-)?cookie/gi;
function header(t, m) {
  const end = m.index + m[0].length;
  const sep = /^(\\{0,3}["']?)\s{0,3}(?::|=|,)\s{0,3}/.exec(t.slice(end, end + 12));
  if (!sep || /[\w]/.test(t[m.index - 1] || '')) return null;
  let at = end + sep[0].length;
  const around = !sep[1] && /["'`]/.test(t[m.index - 1] || '') ? t[m.index - 1] : '';
  const word = /^\\{0,3}["'`]?(?:Bearer|Basic|Token|Digest|Negotiate|ApiKey|AWS4-HMAC-SHA256|Key)\s+/i.exec(t.slice(at, at + 28));
  const quoted = /^\\{0,3}["'`]/.test(t.slice(at, at + 4));
  if (word) at += word[0].length;
  else if (quoted) at += /^\\{0,3}["'`]/.exec(t.slice(at, at + 4))[0].length;
  const v = t.slice(at, at + LOOK).split(/[\n"'`]/)[0].trim();
  if (!v || v.startsWith(MASK) || TYPES.test(v) || isCode(v) || /^\p{L}+$/u.test(v) || (!word && !/[=\d]/.test(v))) return null;
  let k = at;
  while (k < t.length && t[k] !== '\n' && t[k] !== '\r' && t[k] !== around && !(quoted && /["'`]/.test(t[k])) && !(t[k] === '\\' && /[nr"'\\]/.test(t[k + 1] || '')) && !(t[k] === '"' && /[\s,}\])\\]|^$/.test(t[k + 1] || ''))) k += 1;
  return [at, k];
}

// https://name:password@host, https://token@host. The last @ before the path: a password may hold one.
function userinfo(t, m) {
  const from = m.index + 3;
  const u = /^([^\s:@/"'\\<>]{0,100})(:?)([^\s/"'\\<>]{0,200})@(?=[\w[])/.exec(t.slice(from, from + 310));
  if (!u) return null;
  const [, user, colon, pass] = u;
  if (colon) return !pass || pass.startsWith(MASK) || /^[$<{]/.test(pass) ? null : [from + user.length + 1, from + user.length + 1 + pass.length];
  return looksSecret(user) && user.length > 9 ? [from, from + user.length] : null;
}

function common(t, m) {
  const end = m.index + m[0].length;
  const sep = /^["'\\]{0,3}\s{0,2}[=:]\s{0,3}/.exec(t.slice(end, end + 12));
  return taken(t, end + sep[0].length, { url: /[?&]/.test(t[m.index - 1]) }, (v) => /^[\w+/=.~%-]+$/.test(v) && isRandom(v.replace(/%[0-9A-F]{2}/gi, '')));
}

// A table's column under a name: | Name | Password | in Markdown, name,password in CSV (also ; and tabs). One pass over
// the lines.
function tables(t, out) {
  let cols = null;
  let by = '';
  let count = 0;
  let head = '';
  const under = (cells) => cells.map((h, i) => (h.search(NAME) >= 0 && !/count|limit|usage/i.test(h) ? i : -1)).filter((i) => i >= 0);
  for (let at = 0; at < t.length; ) {
    const stop = t.indexOf('\n', at);
    const end = stop < 0 ? t.length : stop;
    const row = t.slice(at, Math.min(end, at + 4000));
    const bar = /^[ \t]*\|/.test(row);
    if (cols && (by === '|' ? !bar : row.split(by).length !== count)) cols = null;
    if (bar && /^[ \t|:-]+$/.test(row) && row.includes('--')) [cols, by] = [under(head.split('|')), '|'];
    else if (cols) {
      let k = at;
      row.split(by).forEach((cell, i) => {
        const v = cell.trim();
        if (cols.includes(i) && v && !v.startsWith(MASK) && !TYPES.test(v) && !/^[-–—"']+$/.test(v)) out.push([k + cell.indexOf(v), k + cell.indexOf(v) + v.length]);
        k += cell.length + 1;
      });
    } else if (!bar && row.length < 400) {
      const sep = /^["']?[A-Za-z][\w .-]{0,30}["']?([,;\t])/.exec(row)?.[1];
      const cells = sep ? row.split(sep) : [];
      if (cells.length > 1 && cells.every((x) => /^\s?["']?[A-Za-z][\w .-]{0,30}["']?\s?$/.test(x))) {
        const c = under(cells);
        if (c.length) [cols, by, count] = [c, sep, cells.length];
      }
    }
    head = row;
    at = end + 1;
  }
}

const RANDOM = /(?<![\w+-])[A-Za-z0-9_+-]{10,}={0,2}/g;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function random16(t, m) {
  const v = m[0];
  if (v.length > 600 || UUID.test(v) || /sha\d{1,3}-[\w+/=]{0,110}$/.test(t.slice(Math.max(0, m.index - 118), m.index)) || /^sha\d{1,3}[-=]/.test(v)) return null;
  if (v.length < 16) return isShort(v) ? [m.index, m.index + v.length] : null;
  const parts = v.split(/[-_]/);
  return isRandom(v.replace(/[-_=+]/g, '')) && parts.some((p) => p.length >= 10 && isRandom(p.length >= 16 ? p : p.padEnd(20, p))) ? [m.index, m.index + v.length] : null;
}

// login("maya", "PASSWORD"), auth=("maya", "PASSWORD")
const CALL = /(?:login|log_in|logIn|signin|sign_in|signIn|auth|Auth|authenticate|connect|credential|Credential|credentials)\w{0,20}\s{0,2}=?\s{0,2}\(\s{0,4}(?:\\{0,3}"[^"\n\\]{0,80}\\{0,3}"|'[^'\n]{0,80}')\s{0,3},\s{0,4}(?=\\{0,3}["'])/g;
const quotedNext = (t, m) => taken(t, m.index + m[0].length, {}, (v, quoted) => quoted && v.length > 2 && !v.startsWith(MASK) && !/^(?:https?:|\/|\$)/.test(v));
// .netrc, and what a script types where a password is asked for
const TYPED = /login[ \t]{1,4}\S{1,80}\s{1,8}password[ \t]{1,4}|assword[^\n]{0,20}\n[ \t]{0,8}(?:exp_)?send\w{0,6}[ \t]{1,4}(?:--[ \t])?/g;
const typed = (t, m) => taken(t, m.index + m[0].length, {}, (v) => !!v && !v.startsWith(MASK) && !isCode(v));

// Recovery codes and a wallet's words: the lines after their name.
const LIST = /(?:(?:recovery|backup|scratch|emergency|one[- ]time)[ -](?:codes?|keys?)|(?:seed|recovery|secret|mnemonic|backup)[ -]?(?:phrase|words)|mnemonic|(?:резервные|аварийные|одноразовые) коды|(?:сид|секретная|мнемоническая)[- ]?фраза)[^\n:=]{0,40}(?:[:=]|\n|\\n)\s{0,4}/gi;
function listed(t, m) {
  const from = m.index + m[0].length;
  const w = t.slice(from, from + 1200);
  const code = /^(?:[\s"'`,•|*-]|\d{1,2}[.)][ \t]|\\n|(?=[a-z0-9-]*\d)[A-Za-z0-9]{3,12}(?:-[A-Za-z0-9]{3,12}){0,5}(?![\w-]))+/i.exec(w)?.[0].trimEnd() || '';
  if (/\d/.test(code)) return [from, from + code.length];
  const words = /^["'`]?(?:(?:\d{1,2}[.)][ \t]?)?[a-z]{3,8}[\s,]{1,4}){8,30}[a-z]{3,8}/.exec(w);
  return words ? [from, from + words[0].length] : null;
}

// INSERT INTO users (email, password) VALUES ('…', '…'), (…)
const INSERT = /\(([^()\n]{1,600})\)\s{0,10}VALUES\s{0,10}(?=\()/gi;
function inserted(t, m) {
  const cols = m[1].split(',').map((x) => x.search(NAME) >= 0);
  if (!cols.includes(true)) return null;
  const cuts = [];
  const end = Math.min(t.length, m.index + m[0].length + 4000);
  let n = 0;
  for (let k = m.index + m[0].length; k < end && t[k] !== ';'; k++) {
    if (t[k] === '(') n = 0;
    else if (t[k] === ',') n += 1;
    else if (t[k] === "'" || t[k] === '"') {
      let e = k + 1;
      while (e < end && t[e] !== t[k]) e += 1;
      if (cols[n] && e > k + 1) cuts.push([k + 1, e]);
      k = e;
    }
  }
  return cuts;
}

// "The password did not work, Maya changed it to Kashtan_45": something typed like a password, soon after the word.
const NEAR = /(?<!\p{L})(?:passwords?|passphrase|credentials|creds|парол\p{L}{0,3}|пасс|密码)(?!\p{L})/giu;
const TYPED_LIKE = /(?<![\p{L}\d_./@:=#$-])(?=[^\s\d]{0,40}\d)(?=[\d_!#$%^&*+~-]{0,40}\p{L})[\p{L}\d][\p{L}\d_!#$%^&*+~-]{6,40}[\p{L}\d!](?![\p{L}\d_/@(=:-]|\.\p{L})/gu;
const seen = { t: '', to: 0 }; // where the last look ended: what it did not find, the next need not look for again
function near(t, m) {
  const after = m.index + m[0].length;
  const from = seen.t === t && seen.to > after ? Math.max(after, seen.to - 60) : after;
  const w = t.slice(from, after + 200);
  Object.assign(seen, { t, to: after + 200 });
  for (const x of w.matchAll(TYPED_LIKE)) {
    const v = x[0];
    if (!/[\p{Lu}!#$%^&*+~]/u.test(v) || /^[A-Z][A-Z0-9_]*$/.test(v) || UUID.test(v) || /^\d+[-_]/.test(v) || x.index + v.length === w.length && w.length > 199) continue;
    return [from + x.index, from + x.index + v.length];
  }
  return null;
}

const PLACES = [[CALL, quotedNext], [TYPED, typed], [LIST, listed], [INSERT, inserted], [/:\/\//g, userinfo], [HEADER, header], [FLAG, flagged], [STDIN, piped], [NAME, named], [COMMON, common], [RANDOM, random16], [NEAR, near]];

// Replaces what the places point at. A place inside what is already taken is passed over, so a long value is read once.
function hideAt(t, count, places = [...PLACES, [null, null]]) {
  seen.t = '';
  for (const [re, fn] of places) {
    const cuts = [];
    if (!re) tables(t, cuts);
    else {
      re.lastIndex = 0;
      let done = 0;
      for (let m; (m = re.exec(t)); ) {
        if (m.index < done) continue;
        const cut = fn(t, m);
        if (!cut?.length || cut[1] <= cut[0]) continue;
        const some = Array.isArray(cut[0]) ? cut : [cut];
        cuts.push(...some);
        done = some.at(-1)[1];
        re.lastIndex = Math.max(re.lastIndex, done);
      }
    }
    if (!cuts.length) continue;
    count(cuts.length);
    let out = '';
    let at = 0;
    for (const [a, b] of cuts) {
      if (a < at) continue;
      out += t.slice(at, a) + MASK;
      at = b;
    }
    t = out + t.slice(at);
  }
  return t;
}

const PLAIN = /^(?:true|false|null|undefined|none|string|number|process\.env.*|\$.*|\*+|•+|<.*|your[-_].*|example.*|x{4,})$/i;

const SECRET_NAME = /secret|token|passw|passphrase|key|credential|auth|dsn|private|salt|cookie|session/i;
function random(v) {
  if (v.length < 12 || /\s/.test(v) || /^[a-z]+:\/\//i.test(v) || /^[~./]/.test(v)) return false;
  const n = {};
  for (const c of v) n[c] = (n[c] || 0) + 1;
  return Object.values(n).reduce((h, k) => h - (k / v.length) * Math.log2(k / v.length), 0) >= 3.2 && /\d/.test(v) && /[a-z]/i.test(v);
}
// The values worth hiding in the .env files of a folder and the folders above it, up to its repository.
export function envSecrets(cwd) {
  const out = new Set();
  let files = 0;
  for (let dir = cwd; dir && dir !== HOME && dir !== path.dirname(dir); dir = path.dirname(dir)) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {}
    for (const n of names) {
      if (!/^\.(?:env|envrc|dev\.vars)(?:\..+)?$/.test(n) || /example|sample|template/i.test(n) || ++files > 30) continue;
      let text = '';
      try {
        const f = path.join(dir, n);
        if (fs.statSync(f).size < 256 * 1024) text = fs.readFileSync(f, 'utf8');
      } catch {}
      for (const m of text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*=[ \t]*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\n#]*))/gm)) {
        const v = (m[2] ?? m[3] ?? m[4] ?? '').trim();
        const inUrl = /^[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:([^\s@/]+)@/i.exec(v)?.[1];
        if (inUrl) out.add(inUrl);
        if (PLAIN.test(v)) continue;
        if ((SECRET_NAME.test(m[1]) && v.length >= 6) || random(v)) for (const x of [v, ...v.split(/\\n|\n/)]) if (x.length >= 6) out.add(x);
      }
    }
    if (names.includes('.git')) break;
  }
  return out;
}

// Every string of a record, but for the names it goes by: a cleaned id would join two steps.
const IDS = new Set(['type', 'role', 'id', 'uuid', 'parentUuid', 'timestamp', 'created_at', 'tool_use_id', 'call_id', 'toolCallId', 'subtype', 'kind', 'status', 'source']);

// → { text(s), record(o), found: how many values it hid }
export function cleaner({ cwd = null, hide = [], secrets = envSecrets(cwd) } = {}) {
  const words = new Set();
  for (const w of [...secrets, ...hide]) {
    if (w) for (const v of [w, JSON.stringify(w).slice(1, -1), encodeURIComponent(w), Buffer.from(w).toString('base64')]) words.add(v);
  }
  const list = [...words].sort((a, b) => b.length - a.length); // the longest first: one may hold another
  const folders = [];
  const folder = (p, to) => {
    if (!p || p.length < 4) return;
    for (const v of new Set([p, JSON.stringify(p).slice(1, -1), p.replace(/\\/g, '/'), encodeURI(p)])) folders.push([`/private${v}`, to], [v, to]);
  };
  folder(path.join(ORBIT_HOME, 'uploads'), 'attached');
  folder(cwd && `${cwd}${path.sep}`, '');
  folder(cwd, '.');
  folder(HOME, '~');
  if (HOME.length > 4) folders.push([HOME.replace(/[^A-Za-z0-9]/g, '-'), '~']); // as Claude Code names its folders
  folders.sort((a, b) => b[0].length - a[0].length);
  const me = {
    found: 0,
    text(s) {
      const whole = String(s);
      // JSON as text (a command's arguments, an API's answer): by its parts, where a line break is a line break.
      if (/^\s{0,20}[{[]/.test(whole) && whole.includes('\\') && whole.length <= STRING_MAX) {
        let o;
        try {
          o = JSON.parse(whole);
        } catch {}
        if (o) return JSON.stringify(me.record(o));
      }
      let t = whole.length > STRING_MAX ? whole.slice(0, STRING_MAX) : whole;
      for (const w of list) if (t.includes(w)) {
        me.found += 1;
        t = t.split(w).join(MASK);
      }
      for (const re of KEYS) t = t.replace(re, () => ((me.found += 1), MASK));
      t = hideAt(t, (n) => (me.found += n));
      for (const [from, to] of folders) if (t.includes(from)) t = t.split(from).join(to);
      return whole.length > STRING_MAX ? `${t.slice(0, -TAIL)}…` : t;
    },
    // A value by its name: alone it may look like nothing.
    field(k, v) {
      if (v.length > 4000 || k.length > 100 || !/^[\p{L}\w .-]+$/u.test(k)) return me.text(v);
      const lead = `${k}: "`;
      const all = lead + JSON.stringify(v).slice(1, -1) + '"';
      const n = me.found;
      const hit = hideAt(all, () => {}, [[NAME, named], [HEADER, header]]);
      if (hit === `${lead}${MASK}"`) return (me.found = n + 1), MASK;
      return me.text(v);
    },
    record(o, key) {
      if (typeof o === 'string') return IDS.has(key) && /^[\w:.+-]{0,80}$/.test(o) ? o : me.text(o);
      if (Array.isArray(o)) return o.map((x) => me.record(x));
      if (!o || typeof o !== 'object') return o;
      const out = {};
      const by = [o.name, o.key, o.Name, o.Key].find((x) => typeof x === 'string'); // { name: 'DB_PASSWORD', value: '…' }
      // A Codex file change names its files in the keys.
      for (const [k, v] of Object.entries(o)) out[/[/\\]/.test(k) ? me.text(k) : k] = typeof v === 'string' && !IDS.has(k) ? me.field(by && /^value$/i.test(k) ? by : k, v) : me.record(v, k);
      return out;
    },
  };
  return me;
}
