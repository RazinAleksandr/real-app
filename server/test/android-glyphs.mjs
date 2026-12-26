#!/usr/bin/env node
// web/src/android-glyphs.js: the terminal symbols Android has no font for are swapped, in text and in bytes, also when
// one is cut between two messages; nothing else changes, and other systems get their output as it is.
import { glyphSwapper } from '../../web/src/android-glyphs.js';

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${evidence}` : ''}`);
}
const bytes = (s) => new TextEncoder().encode(s);
const text = (parts) => new TextDecoder().decode(Uint8Array.from(parts.flatMap((p) => [...p])));

const IN = '⏺ Done ✳ ⏵⏵ accept edits ⏸ plan ⏹ ⏴ ❯ ⎿ — “ok” ж 😀 ⏺';
const OUT = '● Done ✱ ▶▶ accept edits ‖ plan ■ ◀ ❯ ⎿ — “ok” ж 😀 ●';
check('text', glyphSwapper(true)(IN) === OUT);
const cuts = [];
for (let size = 1; size <= 7; size++) {
  const swap = glyphSwapper(true);
  const all = bytes(IN);
  const parts = [];
  for (let i = 0; i < all.length; i += size) parts.push(swap(all.slice(i, i + size).buffer));
  cuts.push(text(parts) === OUT);
}
check('bytes, in pieces of 1 to 7', cuts.every(Boolean), cuts.join());
check('other systems: unchanged', glyphSwapper(false)(IN) === IN && text([glyphSwapper(false)(bytes(IN).buffer)]) === IN);

const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
