// The words of a counted click's `src` (schema.sql), for the Worker and `npm run stats`. The only list of platforms: a
// new one is added here, and its links are then https://real-agents.dev/?from=<word> or dl.real-agents.dev/mac?from=<word>.
export const PLACES = ['hero', 'end', 'nav', 'footer', 'page', 'readme'];
export const PLATFORMS = ['x', 'linkedin', 'reddit', 'hn', 'habr', 'v2ex', 'juejin', 'hellogithub', 'ruanyf', 'producthunt'];
export const BOT = 'bot';

const known = (list, word) => (list.includes(word) ? word : 'other');

// Where the link was, and after a colon the platform the person came from: "hero", "hero:reddit", "direct:hn".
// ?src=reddit, a platform in the place's place, means a link straight to the file: "direct:reddit".
export function sourceOf(params) {
  const src = (params.get('src') || '').toLowerCase();
  const from = (params.get('from') || '').toLowerCase();
  if (PLATFORMS.includes(src)) return `direct:${src}`;
  const place = src ? known(PLACES, src) : 'direct';
  return from ? `${place}:${known(PLATFORMS, from)}` : place;
}
