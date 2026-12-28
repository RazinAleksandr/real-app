// The iPhone app and Real for Android show the same screens. A pull request that changes the screens of one changes the
// other too, or says on a line of its own why not:
//   Android: <why, or the pull request that brings it>
//   iPhone: <the same>
// CI runs it on pull requests into main (.github/workflows/checks.yml) with the description as it is now: after adding
// the line, rerun the job. Here: node scripts/both-phones.mjs <base> [file with the description]
// What each phone can do, action by action, is docs/phone-parity.json (scripts/phone-parity.mjs).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

// screens only: not the demo data, the tests or the modules under them
const IPHONE = /^ios\/Real\/(?!Fixtures|TeamFixtures).*\.swift$/;
const ANDROID = /^android\/app\/src\/main\/kotlin\/(?!.*\/Demo\.kt$).*\.kt$/;

// → null, or whose line the description lacks. `files`: the changed paths; `body`: the description.
export function missing(files, body) {
  const iphone = files.some((f) => IPHONE.test(f));
  const android = files.some((f) => ANDROID.test(f));
  if (iphone === android) return null;
  const other = iphone ? 'Android' : 'iPhone';
  const said = (body || '').replace(/<!--[\s\S]*?-->/g, '');
  return new RegExp(`^[-*\\s]*\\**${other}:\\**[ \\t]*\\S`, 'm').test(said) ? null : other;
}

if (process.argv[1]?.endsWith('both-phones.mjs')) {
  const [base = 'origin/main', bodyFile] = process.argv.slice(2);
  const files = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const other = missing(files, bodyFile ? fs.readFileSync(bodyFile, 'utf8') : '');
  if (other) {
    console.error(`This changes the screens of ${other === 'Android' ? 'the iPhone app' : 'Real for Android'} only. Bring it to ${other} here, or add a line to the description:\n  ${other}: <why not, or the pull request that brings it>`);
    process.exit(1);
  }
  console.log('Both phones: ok');
}
