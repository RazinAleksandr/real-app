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

// No pattern takes a quote or a backslash it did not start in, so JSON inside a string stays JSON.
const NAMES = 'secret|token|passw(?:or)?d|passwd|passphrase|api[-_]?key|access[-_]?key|private[-_]?key|credential|auth[-_]?key|encryption[-_]?key';
const KEYS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[^"]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|(?="|$))/g,
  /\b(?:sk|pk|rk)[-_][-_A-Za-z0-9]{16,}/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|gl(?:pat|dt|rt|cbt|ptt|soat)-[\w-]{16,}|npm_[A-Za-z0-9]{20,}|pypi-[\w-]{20,}|hf_[A-Za-z0-9]{20,}|xox[a-z]-[\w-]{10,}|xapp-[\w-]{10,}|dop_v1_\w{20,}|shp(?:at|ss|ca|pa)_\w{20,}|SG\.[\w-]{16,}\.[\w-]{16,}|AGE-SECRET-KEY-\w{20,}|ya29\.[\w-]{20,}|AIza[\w-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16})/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, // a JSON Web Token
  /\b\d{8,10}:AA[\w-]{30,}/g, // a Telegram bot
  /(\b(?:Bearer|Basic)\s+)[\w.~+/=-]{8,}/gi,
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/"'\\]*:)[^\s@/"'\\]+(?=@)/gi, // the password in an address
  // NAME_TOKEN=value, "password": "value"
  new RegExp(`((?:${NAMES})[\\w-]{0,20}(?:\\\\?["'])?\\s{0,3}(?:=>|:=|=|:)\\s{0,3}(?:\\\\?["'])?)[^\\s"'\\\\,;)}\\]<>]{6,}(?![^\\s"'\\\\,;)}\\]<>])(?!\\\\?["']\\s*:)`, 'gi'), // not a name before its own value
  /(--?(?:secret|token|password|pass|api-key|access-key|key)[ =](?:\\?["'])?)[^\s"'\\-][^\s"'\\]{5,}/gi,
];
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
      let t = whole.length > STRING_MAX ? whole.slice(0, STRING_MAX) : whole;
      for (const w of list) if (t.includes(w)) {
        me.found += 1;
        t = t.split(w).join(MASK);
      }
      for (const re of KEYS) t = t.replace(re, (m, lead) => {
        const head = typeof lead === 'string' ? lead : '';
        if (PLAIN.test(m.slice(head.length))) return m;
        me.found += 1;
        return head + MASK;
      });
      for (const [from, to] of folders) if (t.includes(from)) t = t.split(from).join(to);
      return whole.length > STRING_MAX ? `${t.slice(0, -TAIL)}…` : t;
    },
    record(o, key) {
      if (typeof o === 'string') return IDS.has(key) && /^[\w:.+-]{0,80}$/.test(o) ? o : me.text(o);
      if (Array.isArray(o)) return o.map((x) => me.record(x));
      if (!o || typeof o !== 'object') return o;
      const out = {};
      // A Codex file change names its files in the keys.
      for (const [k, v] of Object.entries(o)) out[/[/\\]/.test(k) ? me.text(k) : k] = me.record(v, k);
      return out;
    },
  };
  return me;
}
