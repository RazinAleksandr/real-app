// Unit test for the project guess from a chat name: node test/topics.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ORBIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-topics-'));
const { guessProject, projectsNamed } = await import('../lib/topics.js');

const ids = ['real', 'real-website', 'real-remote', 'caseframe', 'ui'];
const space = { root: '/nowhere' };
const cases = [
  ['real-website', 'real-website'],
  ['real-remote-phone', 'real-remote'],
  ['real-debugging', 'real'],
  ['fix real', 'real'],
  ['real-and-caseframe', null], // two projects: no guess by name
  ['real vs real-website', null],
  ['website', null],
  ['ui-tests', null], // ids shorter than 3 are ignored
];
let failed = 0;
for (const [name, want] of cases) {
  const got = guessProject(null, space, ids, name)?.projectId ?? null;
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} "${name}" → ${got} (want ${want}; named: ${projectsNamed(name, ids).join(', ') || '-'})`);
}
fs.rmSync(process.env.ORBIT_HOME, { recursive: true, force: true });
console.log(`${cases.length - failed}/${cases.length}`);
process.exit(failed ? 1 : 0);
