#!/usr/bin/env node
// Keeps personal and work data out of this public repository. Run by .githooks (pre-commit, pre-push) and by CI.
//
//   node scripts/privacy-check.mjs --staged              lines added in the index (pre-commit)
//   node scripts/privacy-check.mjs --pre-push <remote>   commits about to be pushed (git passes the refs on stdin)
//   node scripts/privacy-check.mjs --all | --range A..B  every commit, or the commits of a range (CI)
//
// It looks at added lines, file names, commit messages and (hooks only) the commit e-mail, and fails on:
//   - secrets: private keys and common token formats;
//   - real e-mail addresses (allowed: *.example, example.com/org/net, GitHub noreply, noreply@anthropic.com, and
//     Retina image names such as icon@2x + an image extension);
//   - home-directory paths (/Users/<name>, /home/<name>; allowed: /Users/dev, placeholders and /home/real, the user of
//     Real's Docker image);
//   - new images and videos outside site/static, web/public, demo/assets, app/Resources and the iOS app's asset catalog
//     (ios/Real/Assets.xcassets) (their content is not read);
//   - private patterns from ~/.config/real/private-patterns.txt (or $REAL_PRIVATE_PATTERNS): one regular expression
//     per line, case-insensitive, # starts a comment. Put employer, client, project and internal tool names there.
//     The file lives outside the repository and is never committed.
// A line that contains "privacy-check: allow" is skipped.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ALLOW_MARK = 'privacy-check: allow';
const SECRET_RULES = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI API key', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/],
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
];
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
const OK_EMAIL = /(@|\.)example(\.(com|org|net))?$|@users\.noreply\.github\.com$|^noreply@anthropic\.com$|^git@github\.com$|@\d+x\.(png|jpe?g|gif|webp|tiff?|svg|pdf)$/i; // the last: Retina image names (icon@2x + extension)
const HOME_PATH = /(?<![A-Za-z0-9_.~-])\/(Users|home)\/(?!(dev|Shared|runner|user|username|you|me|example|name|real)\b)[A-Za-z0-9._-]+/;
const OK_IDENTITY = /@users\.noreply\.github\.com$/i;
// Images and videos are not read, so a screenshot of real data would pass: new ones are allowed only in the folders
// that hold the demo media (made from the fixture worlds).
const MEDIA = /\.(png|jpe?g|gif|webp|heic|tiff?|bmp|mp4|mov|m4v|webm|mkv|avi|pdf)$/i;
const MEDIA_DIRS = /^(site\/static|web\/public|demo\/assets|app\/Resources|ios\/Real\/Assets\.xcassets|android\/app\/src\/main\/res\/drawable-nodpi)\//;

function git(args, input) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, input });
}

function privatePatterns() {
  const file = process.env.REAL_PRIVATE_PATTERNS || path.join(os.homedir(), '.config/real/private-patterns.txt');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => { try { return new RegExp(l, 'i'); } catch { console.error(`privacy-check: bad pattern skipped: ${l}`); return null; } })
    .filter(Boolean);
}
const PRIVATE = privatePatterns();
const CI = !!process.env.CI;

/** The problems in one piece of text: [{ rule, match }]. */
function scan(text) {
  if (text.includes(ALLOW_MARK)) return [];
  const found = [];
  for (const [rule, re] of SECRET_RULES) { const m = text.match(re); if (m) found.push({ rule, match: m[0] }); }
  for (const m of text.matchAll(EMAIL)) if (!OK_EMAIL.test(m[0])) found.push({ rule: 'e-mail address', match: m[0] });
  const home = text.match(HOME_PATH);
  if (home) found.push({ rule: 'home-directory path', match: home[0] });
  for (const re of PRIVATE) { const m = text.match(re); if (m) found.push({ rule: 'private pattern', match: m[0] }); }
  return found;
}

const problems = [];
function check(where, text) {
  for (const f of scan(text)) problems.push({ where, ...f });
}

/** Added lines of a unified diff (-U0), with file and line. */
function checkDiff(diff, prefix = '') {
  let file = null; // the file whose added lines follow
  let header = null; // the file of the current "diff --git" block (also binary files, which have no +++ line)
  let line = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) {
      header = l.slice(l.lastIndexOf(' b/') + 3);
      file = null;
      check(`${prefix}${header} (file name)`, header);
    } else if (header && l.startsWith('new file mode') && MEDIA.test(header) && !MEDIA_DIRS.test(header)) {
      problems.push({ where: `${prefix}${header}`, rule: 'new image or video outside the demo media folders', match: header,
        fix: 'screenshots of real data stay out of the repo; demo media (fixture data only) go in site/static, web/public or demo/assets' });
    } else if (l.startsWith('+++ ')) {
      file = l === '+++ /dev/null' ? null : l.slice(6);
    } else if (l.startsWith('@@')) {
      line = Number(/\+(\d+)/.exec(l)?.[1] || 0);
    } else if (file && l.startsWith('+')) {
      check(`${prefix}${file}:${line}`, l.slice(1));
      line++;
    }
  }
}

function checkIdentity(where, email) {
  if (!OK_IDENTITY.test(email)) {
    problems.push({ where, rule: 'commit e-mail is not the GitHub noreply address', match: email,
      fix: 'git config user.email "<id>+<login>@users.noreply.github.com"' });
  }
}

/** Commits: identity, message and first-parent diff of each. In parts: the whole history's diffs do not fit one buffer. */
const PART = 100;
function checkCommits(revs, { identity }) {
  for (let i = 0; i < revs.length; i += PART) checkPart(revs.slice(i, i + PART), identity);
}

function checkPart(revs, identity) {
  const out = git(['log', '--no-walk=unsorted', '--no-color', '-p', '-U0', '--diff-merges=first-parent', '--format=%x01%H%x02%ae%x02%ce%x02%B%x03', '--stdin'],
    revs.join('\n') + '\n');
  const chunks = out.split('\x01').slice(1);
  if (chunks.length < revs.length) throw new Error(`git log gave ${chunks.length} of ${revs.length} commits`);
  for (const chunk of chunks) {
    const [head, diff = ''] = chunk.split('\x03');
    const [sha, author, committer, message] = head.split('\x02');
    const short = sha.slice(0, 7);
    if (identity) {
      checkIdentity(`${short} author`, author);
      if (committer !== author) checkIdentity(`${short} committer`, committer);
    }
    message.split('\n').forEach((l, i) => check(`${short} message:${i + 1}`, l));
    checkDiff(diff, `${short} `);
  }
}

function prePushRevs(remote, stdin) {
  const zero = /^0+$/;
  const revs = [];
  for (const l of stdin.split('\n').filter(Boolean)) {
    const [, local, , remoteSha] = l.split(' ');
    if (zero.test(local)) continue; // deleting a branch
    const known = !zero.test(remoteSha) && (() => { try { git(['cat-file', '-e', `${remoteSha}^{commit}`]); return true; } catch { return false; } })();
    // Commits the remote already has are public and were checked when they got there; GitHub's own merge commits
    // (the committer is GitHub itself) are among them.
    const range = [known ? `${remoteSha}..${local}` : local, '--not', `--remotes=${remote}`];
    revs.push(...git(['rev-list', ...range]).split('\n').filter(Boolean));
  }
  return [...new Set(revs)];
}

const [mode, arg] = process.argv.slice(2);
if (mode === '--staged') {
  const email = git(['var', 'GIT_AUTHOR_IDENT']).match(/<([^>]*)>/)?.[1] || '';
  checkIdentity('author', email);
  checkDiff(git(['diff', '--cached', '--no-color', '-U0', '--diff-filter=ACMR']));
} else if (mode === '--pre-push') {
  checkCommits(prePushRevs(arg || 'origin', fs.readFileSync(0, 'utf8')), { identity: true });
} else if (mode === '--all' || mode === '--range') {
  checkCommits(git(['rev-list', mode === '--all' ? '--all' : arg]).split('\n').filter(Boolean), { identity: false });
} else {
  console.error('usage: privacy-check.mjs --staged | --pre-push <remote> | --all | --range A..B');
  process.exit(2);
}

if (problems.length) {
  const show = (s) => (CI ? `${s.slice(0, 3)}…` : s); // CI logs are public: do not repeat the match there
  console.error(`privacy-check: ${problems.length} problem(s), nothing ${mode === '--staged' ? 'committed' : 'pushed'}:`);
  for (const p of problems.slice(0, 50)) console.error(`  ${p.where}: ${p.rule}: ${show(p.match)}${p.fix ? `\n    fix: ${p.fix}` : ''}`);
  if (problems.length > 50) console.error(`  … and ${problems.length - 50} more`);
  console.error('This repository is public. Replace the text with neutral names (Acme, Northwind, /Users/dev, *.example);');
  console.error(`mark a line that is fine with "${ALLOW_MARK}". Do not bypass with --no-verify.`);
  process.exit(1);
}
if (!CI && !PRIVATE.length && mode !== '--all' && mode !== '--range') {
  console.error('privacy-check: note: no private patterns (~/.config/real/private-patterns.txt); only built-in rules ran.');
}
