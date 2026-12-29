#!/usr/bin/env node
// Checks docs/phone-parity.json, the list of every screen and action of the iPhone app that the Android app has to have.
//
//   node scripts/phone-parity.mjs               check the list; a table of how far each stage is
//   node scripts/phone-parity.mjs --stage 2     and what is left in stage 2
//   node scripts/phone-parity.mjs --markdown    the whole list as Markdown tables, one per screen
//   node scripts/phone-parity.mjs --ios <dir>   take the iPhone's source from another ios/ folder
//
// Each action has `iosMark`, a piece of the iPhone's source: when it is gone, the action changed or went away, and the
// list has to follow. A `done` action has the same for Android (`androidFile`, `androidMark`). An action with
// `since: "deploy"` is not in main yet, so its missing iosMark is counted, not a problem. Exits 1 on a problem.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values: opts } = parseArgs({
  options: { ios: { type: 'string' }, stage: { type: 'string' }, markdown: { type: 'boolean' } },
});
const ios = path.resolve(opts.ios ?? path.join(root, 'ios'));
const list = JSON.parse(fs.readFileSync(path.join(root, 'docs/phone-parity.json'), 'utf8'));
const STATES = { done: 'done', todo: 'to do', 'not-needed': 'not needed' };

const problems = [];
const cache = new Map();
/** A file's text, or null when there is none. */
function read(file) {
  if (!cache.has(file)) cache.set(file, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  return cache.get(file);
}

if (!fs.existsSync(ios)) problems.push(`no such folder: ${ios}`);
if (opts.stage && !list.stages[opts.stage]) problems.push(`no stage ${opts.stage} in the list`);

const actions = list.screens.flatMap((s) => s.actions.map((a) => ({ ...a, stage: a.stage ?? s.stage, screen: s })));
const ids = new Set();
for (const { id } of [...list.screens, ...actions]) {
  if (!id) problems.push('an entry has no id');
  else if (ids.has(id)) problems.push(`${id}: the id is used twice`);
  ids.add(id);
}

for (const s of list.screens) {
  if (!s.title || !s.actions.length) problems.push(`${s.id}: a screen needs a title and actions`);
  if (!list.stages[s.stage]) problems.push(`${s.id}: unknown stage ${s.stage}`);
  // `ios` of a screen is a path in the repository
  if (s.since !== 'deploy' && read(path.join(ios, '..', s.ios ?? '')) === null) problems.push(`${s.id}: no ${s.ios}`);
}

let notInMain = 0;
for (const a of actions) {
  const bad = (text) => problems.push(`${a.id}: ${text}`);
  if (!a.does) bad('`does` is empty');
  if (!list.stages[a.stage]) bad(`unknown stage ${a.stage}`);
  if (!STATES[a.android]) bad(`\`android\` is ${JSON.stringify(a.android)}, not one of ${Object.keys(STATES).join(', ')}`);
  if (a.android === 'not-needed' && !a.why) bad('not needed, but `why` is empty');
  if (a.since && a.since !== 'deploy') bad(`\`since\` can only be "deploy", not ${JSON.stringify(a.since)}`);

  if (!a.ios || !a.iosMark) bad('needs `ios` and `iosMark`');
  // a bare name is a file of ios/Real, a path starts at ios/
  else if (!read(path.join(ios, a.ios.includes('/') ? a.ios : `Real/${a.ios}`))?.includes(a.iosMark)) {
    if (a.since === 'deploy') notInMain++;
    else bad(`${a.ios} has no ${JSON.stringify(a.iosMark)}`);
  }

  if (a.android === 'done') {
    const file = path.normalize(a.androidFile ?? '');
    if (!a.androidFile || !a.androidMark) bad('done, but `androidFile` or `androidMark` is empty');
    else if (!file.startsWith(`android${path.sep}`)) bad(`${a.androidFile} is not under android/`);
    else if (!read(path.join(root, file))?.includes(a.androidMark)) bad(`${a.androidFile} has no ${JSON.stringify(a.androidMark)}`);
  }
}

if (opts.markdown) {
  const cell = (text) => text.replaceAll('|', '\\|');
  for (const s of list.screens) {
    console.log(`## ${s.title}\n\n| Action | Stage | Android |\n|---|---|---|`);
    for (const a of actions.filter((x) => x.screen === s)) {
      const more = [a.why, a.note].filter(Boolean).join(' ');
      console.log(`| ${cell(a.does)} | ${a.stage} | ${cell(STATES[a.android] + (more ? `. ${more}` : ''))} |`);
    }
    console.log('');
  }
} else {
  const count = (state, stage) => actions.filter((a) => a.android === state && (!stage || String(a.stage) === stage)).length;
  const row = (name, stage) => {
    const n = Object.keys(STATES).map((state) => count(state, stage));
    console.log(name.padEnd(56) + n.map((x) => String(x).padStart(11)).join(''));
  };
  console.log('Stage'.padEnd(56) + Object.values(STATES).map((x) => x.padStart(11)).join(''));
  for (const [n, title] of Object.entries(list.stages)) row(`${n}. ${title}`, n);
  row('All');
  if (opts.stage) {
    const left = actions.filter((a) => a.android === 'todo' && String(a.stage) === opts.stage);
    for (const s of list.screens) {
      const mine = left.filter((a) => a.screen === s);
      if (mine.length) console.log(`\n${s.title}`);
      for (const a of mine) console.log(`  ${a.id}: ${a.does}${a.note ? ` [${a.note}]` : ''}`);
    }
  }
  if (notInMain) console.log(`\n${notInMain} actions marked since "deploy" are not in this iPhone source yet: not checked.`);
}

if (problems.length) {
  console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exitCode = 1;
}
