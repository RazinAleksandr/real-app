// Real has two phone apps: the iPhone app (ios/Real, SwiftUI) and Real for Android, which is the phone page of web/. A
// pull request that changes the screens of one has to change the other too, or say on a line of its own why not:
//   Android: <why, or the pull request that brings it>
//   iPhone: <the same>
// CI runs it on pull requests into main (.github/workflows/checks.yml) and reads the description as it is now, so after
// adding the line, rerun the job. Here: node scripts/phone-parity.mjs <base> [file with the description]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const IPHONE = /^ios\/Real\/(?!Fixtures|TeamFixtures).*\.swift$/;
const PHONE_PAGE = /^web\/src\/components\/(Mobile\w*|Chat|JournalHome|AboutReal|Switcher|swipe)\.jsx$/;

// → null, or what the description has to say. `files`: the changed paths; `body`: the description.
export function missing(files, body) {
  const iphone = files.some((f) => IPHONE.test(f));
  const page = files.some((f) => PHONE_PAGE.test(f));
  if (iphone === page) return null;
  const other = iphone ? 'Android' : 'iPhone';
  return new RegExp(`^[-*\\s]*\\**${other}:\\**[ \\t]*\\S`, 'm').test((body || '').replace(/<!--[\s\S]*?-->/g, '')) ? null : other;
}

if (process.argv[1]?.endsWith('phone-parity.mjs')) {
  const [base = 'origin/main', bodyFile] = process.argv.slice(2);
  const files = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const other = missing(files, bodyFile ? fs.readFileSync(bodyFile, 'utf8') : '');
  if (other) {
    console.error(`This changes ${other === 'Android' ? 'the iPhone app' : 'the phone page (Android)'} only. Bring it to ${other} here, or add a line to the description:\n  ${other}: <why not, or the pull request that brings it>`);
    process.exit(1);
  }
  console.log('Both phone apps: ok');
}
