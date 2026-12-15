// Checks the Microsoft Store texts in windows/store/listing against Partner Center's limits and the Store Policies that
// are easy to break by editing a text: node windows/store/check.mjs
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'listing');
const PICTURES = ['1-chat', '2-map', '3-home', '4-side-by-side', '5-palette', '6-light']; // screenshots.mjs
const length = (s) => [...s].length;
let bad = 0;
const report = (name, problems, size) => {
  if (problems.length) bad++;
  console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${name}: ${size}${problems.length ? ' — ' + problems.join(', ') : ''}`);
};

for (const locale of readdirSync(dir)) {
  const read = (field) => readFileSync(path.join(dir, locale, `${field}.txt`), 'utf8').trim();
  const lines = (field) => read(field).split('\n').map((l) => l.trim()).filter(Boolean);

  const text = read('description');
  const first = text.split('\n')[0];
  report(`${locale}/description`, [
    length(text) > 10000 && 'over 10000 characters',
    !(/Claude Code/.test(first) && /Codex/.test(first)) && 'the first paragraph does not name what Real depends on (policy 10.2.4)',
    !/AI|ИИ/.test(first) && 'the first paragraph does not say the answers are AI-generated (policy 11.16)',
  ].filter(Boolean), `${length(text)}/10000`);

  const short = read('short_description');
  report(`${locale}/short_description`, length(short) > 270 ? ['over 270 characters'] : [], `${length(short)}/270`);

  const features = lines('features');
  report(`${locale}/features`, [features.length > 20 && 'more than 20', features.some((f) => length(f) > 200) && 'one is over 200 characters'].filter(Boolean), `${features.length}/20`);

  const terms = lines('search_terms');
  report(`${locale}/search_terms`, [
    terms.length > 7 && 'more than 7',
    terms.some((t) => length(t) > 40) && 'one is over 40 characters',
    terms.some((t) => /claude|anthropic|codex|openai|chatgpt/i.test(t)) && "another product's name (policy 10.1.3)",
  ].filter(Boolean), `${terms.length}/7`);

  const captions = lines('captions').map((l) => l.split(/:\s(.*)/s));
  report(`${locale}/captions`, [
    captions.map(([p]) => p).join() !== PICTURES.join() && `not one per picture (${PICTURES.join(', ')})`,
    captions.some(([, c]) => !c || length(c) > 200) && 'one is empty or over 200 characters',
  ].filter(Boolean), `${captions.length}/${PICTURES.length}`);

  const hardware = lines('hardware');
  report(`${locale}/hardware`, [hardware.length > 11 && 'more than 11', hardware.some((h) => length(h) > 200) && 'one is over 200 characters'].filter(Boolean), `${hardware.length}/11`);
}
process.exit(bad ? 1 : 0);
