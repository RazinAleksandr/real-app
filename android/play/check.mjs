// Checks the Google Play texts in android/play/listing against Play Console's limits: node android/play/check.mjs
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'listing');
const LIMITS = { title: 30, short_description: 80, full_description: 4000, release_notes: 500 };
// Google Play's metadata policy: no other companies' names, prices, rankings, emoji or shouting in what a search shows.
const SHOWN = ['title', 'short_description'];
const NOT_THERE = [[/claude|anthropic|codex|openai|chatgpt|gemini|google|android/i, 'a trademark'],
  [/\bfree\b|бесплатн|\bbest\b|лучш|#1|\bnew\b|\$|€|₽/i, 'a price or a ranking'], [/\p{Extended_Pictographic}/u, 'an emoji'], [/\p{Lu}{4,}/u, 'capitals']];
let bad = 0;
for (const locale of readdirSync(dir)) {
  for (const [field, max] of Object.entries(LIMITS)) {
    const text = readFileSync(path.join(dir, locale, `${field}.txt`), 'utf8').trim();
    const problems = [...text].length > max ? [`over ${max} characters`] : [];
    if (SHOWN.includes(field)) problems.push(...NOT_THERE.filter(([re]) => re.test(text)).map(([, why]) => why));
    if (problems.length) bad++;
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${locale}/${field}: ${[...text].length}/${max}${problems.length ? ' — ' + problems.join(', ') : ''}`);
  }
}
process.exit(bad ? 1 : 0);
