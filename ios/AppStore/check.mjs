// Checks the App Store texts in ios/AppStore/metadata against App Store Connect's limits: node ios/AppStore/check.mjs
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'metadata');
const LIMITS = { name: 30, subtitle: 30, promotional_text: 170, keywords: 100, description: 4000, release_notes: 4000 };
// Other companies' names stay out of the fields App Review reads as the app's own (Guideline 2.3.7).
const TRADEMARKS = /claude|anthropic|codex|openai|chatgpt/i;
let bad = 0;
for (const locale of readdirSync(dir)) {
  for (const [field, max] of Object.entries(LIMITS)) {
    const text = readFileSync(path.join(dir, locale, `${field}.txt`), 'utf8').trim();
    const problems = [];
    if ([...text].length > max) problems.push(`${[...text].length} > ${max} characters`);
    if (field === 'keywords' && /,\s/.test(text)) problems.push('a space after a comma (wasted characters)');
    if (['name', 'subtitle', 'keywords'].includes(field) && TRADEMARKS.test(text)) problems.push('a trademark');
    if (problems.length) bad++;
    console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${locale}/${field}: ${[...text].length}/${max}${problems.length ? ' — ' + problems.join(', ') : ''}`);
  }
}
process.exit(bad ? 1 : 0);
