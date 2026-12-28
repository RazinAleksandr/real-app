// Real's download link (dl.real-agents.dev): counts a download, then sends the browser on to the file on GitHub.
//   /mac, /Real.dmg              → releases/latest/download/Real.dmg
//   /windows, /Real-Setup.exe    → releases/latest/download/Real-Setup.exe
// One row per click in D1 (schema.sql): the UTC day, the file, where the link was and the platform the person came from
// (?src= and ?from=, known words of sources.js or "other"), the country Cloudflare saw, and a visitor id: SHA-256 of
// IP, user agent, day and a secret, cut to 16 hex digits.
// The id changes every day and cannot be turned back into the IP; the IP and the user agent are never stored.
// Crawlers, link previews and scripts are counted apart: their src is "bot". Not counted: ?me=1 (the owner's own clicks,
// the site adds it) and HEAD requests.
// Counting never holds up the redirect: it runs after the response, and a failure is dropped.
import { BOT, sourceOf } from './sources.js';

const LATEST = 'https://github.com/RazinAleksandr/real-app/releases/latest/download/';
const FILES = { '/mac': 'Real.dmg', '/real.dmg': 'Real.dmg', '/windows': 'Real-Setup.exe', '/real-setup.exe': 'Real-Setup.exe' };
// Known robots by their user agent. "Cubot" is a phone maker; curl and wget are left out, a person may type them.
const ROBOT = new RegExp([
  '(?<!cu)bot\\b', 'crawl', 'spider', 'slurp', 'preview', 'facebookexternalhit', 'externalagent', 'whatsapp', 'embedly', 'iframely',
  'vkshare', 'feedfetcher', 'google-inspectiontool', 'googleother', '(chatgpt|claude|perplexity)-user', 'headless', 'lighthouse',
  'monitor', 'python', 'scrapy', 'go-http-client', 'okhttp', 'axios', 'node-fetch', 'undici', 'libwww', 'httpclient',
].join('|'), 'i');

async function visitorId(ip, ua, day, secret) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}\n${ua}\n${day}\n${secret}`));
  return [...new Uint8Array(bytes).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function record(request, env, file, url) {
  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get('cf-connecting-ip') || '';
  const ua = request.headers.get('user-agent') || '';
  // without the secret the hash of an IP could be guessed back: then no visitor id at all
  const visitor = env.VISITOR_SECRET && ip ? await visitorId(ip, ua, day, env.VISITOR_SECRET) : null;
  await env.DB.prepare('INSERT INTO downloads (day, file, src, country, visitor) VALUES (?, ?, ?, ?, ?)')
    .bind(day, file, !ua || ROBOT.test(ua) ? BOT : sourceOf(url.searchParams), request.cf?.country || null, visitor)
    .run();
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const file = FILES[url.pathname.toLowerCase().replace(/\/$/, '')];
    if (!file) return Response.redirect('https://real-agents.dev/', 302);
    const counted = request.method === 'GET' && url.searchParams.get('me') !== '1';
    if (counted) ctx.waitUntil(record(request, env, file, url).catch(() => {}));
    return new Response(null, { status: 302, headers: { Location: LATEST + file, 'Cache-Control': 'no-store' } });
  },
};
