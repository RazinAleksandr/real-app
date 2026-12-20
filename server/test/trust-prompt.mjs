// Claude Code's folder trust prompt as the PTY prints it: POST /api/trust must recognise every wording and pick the
// "Yes, I trust …" option wherever it stands. The screens are captured from Claude Code 2.1.353 (cursor moves and
// colours kept). Runs without Claude: node test/trust-prompt.mjs
import { trustPromptChoice } from '../lib/trust-prompt.js';

let pass = 0;
let fail = 0;
function check(name, ok, evidence = '') {
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${evidence}`}`);
}

// One captured dialog; `title` and `yes` are the words that differ between a folder and a repository.
const dialog = (title, dir, yes) =>
  '\x1b7\x1b[r\x1b8\x1b[?25h\x1b[?25l\x1b[?2004h\x1b[?2031h\x1b[?1004h\r\r\n' +
  '\x1b[38;2;255;193;7m' + '─'.repeat(120) + '\x1b[39m\r\r\n' +
  `\x1b[2G\x1b[38;2;255;193;7m\x1b[1mTrust\x1b[8Gthis\x1b[13G${title}?\x1b[22m\x1b[39m\r\r\n\r\r\n` +
  `\x1b[2G\x1b[1m${dir}\x1b[22m\r\r\n\r\r\n` +
  '\x1b[2GFiles\x1b[8Ghere\x1b[13Gcan\x1b[17Grun\x1b[21Gcode\x1b[26Gwithout\x1b[34Gasking.\x1b[42G' +
  '\x1b]8;id=tq3bj3;https://code.claude.com/docs/en/permissions#project-allow-rules-and-workspace-trust\x07' +
  '\x1b[38;2;168;168;168mLearn more: https://code.claude.com/docs/en/permissions\x1b[39m\x1b]8;;\x07\r\r\n\r\r\n' +
  '\x1b[2G\x1b[38;2;177;185;249m❯\x1b[4GNo,\x1b[8Gexit\x1b[39m\r\r\n' +
  `\x1b[4GYes,\x1b[9GI\x1b[11Gtrust\x1b[17Gthis\x1b[22G${yes}\r\r\n\r\r\n` +
  '\x1b[2G\x1b[38;2;168;168;168menter\x1b[8Gto\x1b[11Gconfirm\x1b[19G·\x1b[21Gesc\x1b[25Gto\x1b[28Gcancel\x1b[39m\r\r\n' +
  '\x1b[1C\x1b[4A\x1b[>0q\x1b[?u\x1b]7501;?\x07\x1b[c';

// A folder inside a git repository: Claude Code 2.1.353 asks about the repository (the bug: it was not recognised).
const repo = trustPromptChoice(dialog('repository', '/Users/dev/work/acme', 'repository'));
check('"Trust this repository?" is a trust prompt', !!repo, JSON.stringify(repo));
check('"Trust this repository?": one Down from "No, exit" to "Yes, I trust this repository"', repo?.moves === 1, JSON.stringify(repo));

// A folder outside any repository keeps the folder wording.
const folder = trustPromptChoice(dialog('folder', '/Users/dev/scratch', 'folder'));
check('"Trust this folder?" is a trust prompt', !!folder, JSON.stringify(folder));
check('"Trust this folder?": one Down to "Yes, I trust this folder"', folder?.moves === 1, JSON.stringify(folder));

// Older versions: a numbered list with "Yes" chosen first.
const old = trustPromptChoice([
  ' Do you trust the files in this folder?',
  '',
  ' /Users/dev/work/acme',
  '',
  ' ❯ 1. Yes, proceed',
  '   2. No, exit',
  '',
  ' Enter to confirm · Esc to exit',
].join('\r\n'));
check('Numbered list with "Yes" chosen: no move, Enter', old?.moves === 0, JSON.stringify(old));

// "Yes" listed first but the pointer on "No": move up.
const up = trustPromptChoice([' Trust this repository?', '', '   Yes, I trust this repository', ' ❯ No, exit', ''].join('\n'));
check('"Yes" above the chosen "No": one Up', up?.moves === -1, JSON.stringify(up));

// Other screens are not a trust prompt.
check('Claude\'s input box is not a trust prompt', trustPromptChoice('\x1b[2G❯ \r\n  ? for shortcuts\r\n') === null);
check('A Yes/No question about something else is not a trust prompt',
  trustPromptChoice(' Do you want to make this edit?\r\n ❯ 1. Yes\r\n   2. No\r\n') === null);
check('Nothing printed yet', trustPromptChoice('') === null);

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
