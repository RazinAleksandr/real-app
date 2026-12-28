// Send Feedback: takes a message a person sent from Real, keeps it in D1 (schema.sql) and passes it to the author's own
// Telegram chat, and without the email to the team's group. Real's server calls it (server/lib/feedback.js); a web page cannot (no CORS, an Origin is refused).
//   POST / {id, text, email|null, about}  → {ok: true} once the message is stored
// It has no bot token and no chat id: the stats Worker (service binding OWNER, entrypoint OwnerChat) has a method for
// each chat, `sendText(text)` and `sendToGroup(text)`. A message that did not get through goes with a later cron.
// Never stored and never logged: the IP address, the user agent, the country. Logs are off (wrangler.jsonc).
// Nothing but the Worker is exported: the runtime takes no other value from this file.
const MAX_BODY = 32 * 1024;
const MAX_TEXT = 5000;
const PER_DAY = 100;
const TRIES = 48; // a day of half hours
const FIELDS = ['id', 'text', 'email', 'about'];

const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const refuse = (status, error) => answer(status, { error });

// The body as text, or null when it is longer than allowed (whatever its content-length says).
async function readLimited(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body || []) {
    size += chunk.byteLength;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return new Blob(chunks).text();
}

/** The message when every field is what Real sends, else null. */
function parse(raw) {
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).some((k) => !FIELDS.includes(k))) return null;
  const text = typeof m.text === 'string' ? m.text.trim() : '';
  const email = m.email == null ? null : m.email;
  const about = m.about == null ? '' : m.about;
  if (typeof m.id !== 'string' || !/^[\w-]{8,64}$/.test(m.id)) return null;
  if (!text || text.length > MAX_TEXT) return null;
  if (email !== null && (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return null;
  if (typeof about !== 'string' || about.length > 100 || /[\r\n]/.test(about)) return null;
  return { id: m.id, text, email, about };
}

// The minute counter's key: the limiter gets a hash with a secret, never the address.
async function addressKey(ip, secret) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}\n${secret}`));
  return [...new Uint8Array(bytes).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Plain text: nothing in it is read as markup. The number finds the message again.
const letter = (row, email, text) => [`Real feedback #${row.n} · ${row.day}`, row.about, email, '', text].filter((line, i) => line || i > 1).join('\n');

// What the author reads, in their own chat.
const forOwner = (row) => letter(row, row.email ? `Email: ${row.email}` : 'No email', row.text);

// What the team's group reads: no email, also not one the person wrote in the text ("dev@site.example", "dev (at)
// site.example"). A thing that only looks like one ("npm@10.2") is hidden too: better than an address shown.
const WORD = '[^\\s@＠<>()\\[\\]{}",;:|，。；：（）「」]';
const ADDRESS = new RegExp(`${WORD}{1,64}[@＠]${WORD}+|${WORD}{1,64}[ \\t]{0,3}(?:[@＠]|%40|\\(at\\)|\\[at\\])[ \\t]{0,3}${WORD}{1,250}\\.${WORD}{2,}`, 'giu');
const hideEmails = (s) => s.replace(ADDRESS, '[email hidden]');
const forGroup = (row) => hideEmails(letter(row, row.email ? 'Email: yes, in the owner\'s chat' : 'No email', row.text));

// Sends once and says how it went: done 1 when it is there, -1 when it is not tried again (the text will never be taken,
// or the tries are over). After no_answer the message may have come, so each more try can be a double: such an answer
// counts as a third of the tries.
async function attempt(send, tries) {
  let r;
  try {
    r = await send();
  } catch {
    r = { ok: false, error: 'binding' };
  }
  const now = tries + (r?.error === 'no_answer' ? TRIES / 3 : 1);
  return { tries: now, done: r?.ok === true ? 1 : r?.error === 'bad_text' || now >= TRIES ? -1 : 0 };
}

// To the author and to the group, each with a count of its own: a failure of one never sends the other again.
const passOn = (env, row) => Promise.all([
  row.done === 0 && attempt(() => env.OWNER.sendText(forOwner(row)), row.tries)
    .then((r) => env.DB.prepare('UPDATE messages SET done = ?, tries = ? WHERE n = ?').bind(r.done, r.tries, row.n).run()),
  row.group_done === 0 && attempt(() => env.OWNER.sendToGroup(forGroup(row)), row.group_tries)
    .then((r) => env.DB.prepare('UPDATE messages SET group_done = ?, group_tries = ? WHERE n = ?').bind(r.done, r.tries, row.n).run()),
]);

async function receive(request, env, ctx) {
  if (request.method !== 'POST' || new URL(request.url).pathname !== '/') return refuse(404, 'not_found');
  if (request.headers.get('origin')) return refuse(403, 'not_for_pages');
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return refuse(415, 'json_only');
  const ip = request.headers.get('cf-connecting-ip');
  if (ip && env.ADDRESS_SECRET) {
    const { success } = await env.PER_ADDRESS.limit({ key: await addressKey(ip, env.ADDRESS_SECRET) });
    if (!success) return refuse(429, 'too_many');
  }
  const raw = await readLimited(request);
  if (raw === null) return refuse(413, 'too_long');
  const m = parse(raw);
  if (!m) return refuse(400, 'bad_message');

  // One statement, so two messages at once cannot both take the day's last place; an id that is there is one message.
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const row = await env.DB.prepare(
    `INSERT INTO messages (id, day, at, text, email, about) SELECT ?1, ?2, ?3, ?4, ?5, ?6
     WHERE (SELECT COUNT(*) FROM messages WHERE day = ?2) < ?7 ON CONFLICT (id) DO NOTHING RETURNING *`,
  ).bind(m.id, day, now, m.text, m.email, m.about, PER_DAY).first();
  if (row) ctx.waitUntil(passOn(env, row));
  else if (!(await env.DB.prepare('SELECT 1 AS yes FROM messages WHERE id = ?').bind(m.id).first())) return refuse(429, 'too_many');
  return answer(200, { ok: true });
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await receive(request, env, ctx);
    } catch {
      return refuse(503, 'try_later');
    }
  },

  // Every half hour: what is due to be deleted goes first, then messages that did not get through (older than two minutes:
  // a newer one may be on its way).
  async scheduled(event, env) {
    await env.DB.prepare("UPDATE messages SET email = NULL WHERE email IS NOT NULL AND day <= date('now', '-90 days')").run();
    await env.DB.prepare("DELETE FROM messages WHERE day <= date('now', '-12 months')").run();
    const { results } = await env.DB.prepare('SELECT * FROM messages WHERE (done = 0 OR group_done = 0) AND at < ? ORDER BY tries + group_tries, n LIMIT 20').bind(Date.now() - 120000).all();
    for (const row of results) await passOn(env, row);
  },
};
