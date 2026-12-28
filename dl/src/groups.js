// People, unclear and bots: how `npm run stats` reads the counted clicks (the rule is in README.md). It works on the
// stored rows, so it also covers the clicks counted before it existed.
import { BOT } from './sources.js';

const SITE = new Set(['hero', 'end', 'nav', 'footer', 'page']);

// rows: { day, file, src, country, visitor, clicks }. Returns one entry per visitor and day:
// { day, group: 'people' | 'unclear' | 'bots', file, from, clicks }; from is the platform, else where the link was.
export function visitors(rows) {
  const byVisitor = new Map();
  const pressed = new Map(); // day and country → the files pressed on the site by visitors without a platform
  rows.forEach((r, i) => {
    const [place, platform] = r.src.split(':');
    const key = `${r.day} ${r.visitor || `row ${i}`}`; // without an id every row stands alone
    const v = byVisitor.get(key) || { day: r.day, country: r.country, files: new Set(), place, platform: '', bot: false, clicks: 0 };
    v.files.add(r.file);
    v.platform ||= platform || '';
    v.bot ||= place === BOT;
    v.clicks += r.clicks;
    byVisitor.set(key, v);
    if (SITE.has(place) && !platform) {
      const at = `${r.day} ${r.country}`;
      pressed.set(at, (pressed.get(at) || new Set()).add(r.file));
    }
  });
  return [...byVisitor.values()].map((v) => {
    let group = 'people';
    if (v.bot || v.files.size > 1) group = 'bots';
    else if (!v.platform && pressed.get(`${v.day} ${v.country}`)?.size > 1) group = 'unclear';
    return { day: v.day, group, file: [...v.files].join(' + '), from: v.platform || v.place, clicks: v.clicks };
  });
}

// The visitors of each value of `key` ('day' or 'from'), in groups.
export function table(list, key) {
  const out = new Map();
  for (const v of list) {
    const row = out.get(v[key]) || { [key]: v[key], people: 0, 'people Mac': 0, 'people Windows': 0, unclear: 0, bots: 0, clicks: 0 };
    row[v.group]++;
    if (v.group === 'people') row[v.file === 'Real.dmg' ? 'people Mac' : 'people Windows']++;
    row.clicks += v.clicks;
    out.set(v[key], row);
  }
  return [...out.values()];
}
