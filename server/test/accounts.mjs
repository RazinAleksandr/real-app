// Unit test for listing accounts, their labels, adding one and signing an account that is already signed in to
// another login: node test/accounts.mjs
// A stand-in `claude` reads and writes the login in a file, and HOME is a scratch folder, so nothing touches a real
// account.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-accounts-'));
const dir = path.join(tmp, 'lab');
fs.mkdirSync(dir);
const dir2 = path.join(tmp, 'lab2');
fs.mkdirSync(dir2);
const stateFile = (d) => path.join(d, 'login.json');
const fake = path.join(tmp, 'claude');
// auth status --json: the saved login. auth login: FAKE_LOGIN=switch saves another login and keeps waiting (as the CLI
// may after the browser step); FAKE_LOGIN=fail gives up without saving.
const RUNS = path.join(tmp, 'runs.log'); // every config dir claude was run with
fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs');
const [a = '', b = ''] = process.argv.slice(2);
const dir = process.env.CLAUDE_CONFIG_DIR || '';
fs.appendFileSync(${JSON.stringify(RUNS)}, dir + ' ' + a + ' ' + b + '\\n');
const f = dir + '/login.json';
if (a + ' ' + b === 'auth status') {
  try { process.stdout.write(fs.readFileSync(f, 'utf8')); } catch {}
  process.exit(0);
}
if (a + ' ' + b === 'auth login') {
  console.log('Opening browser to sign in…');
  setTimeout(() => {
    if (process.env.FAKE_LOGIN === 'fail') { console.log('OAuth error: access_denied'); process.exit(1); }
    fs.writeFileSync(f, JSON.stringify({ loggedIn: true, email: 'new@lab.example', orgName: 'Lab', authMethod: 'claude.ai' }) + '\\n');
    setTimeout(() => {}, 30000);
  }, 1000);
}
`);
fs.chmodSync(fake, 0o755);
// Two folders in the accounts dir that no Space uses: one login in two organizations of the same name.
const accountsDir = path.join(tmp, 'accounts');
const teamA = path.join(accountsDir, 'team-a');
const teamB = path.join(accountsDir, 'team-b');
for (const [d, org] of [[teamA, '11111111-aaaa'], [teamB, '22222222-bbbb']]) {
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(stateFile(d), JSON.stringify({ loggedIn: true, email: 'me@group.example', orgId: org, orgName: 'Lab Group', authMethod: 'claude.ai' }));
}
// Not accounts: the lock folder Claude Code makes next to a config dir while it writes it (here with what a claude run
// in it would leave), a file and a hidden folder.
const lockDir = path.join(accountsDir, 'team-a.lock');
fs.mkdirSync(path.join(lockDir, 'backups'), { recursive: true });
fs.writeFileSync(path.join(lockDir, '.claude.json'), '{"firstStartTime":"2026-01-01T00:00:00Z"}');
fs.writeFileSync(path.join(accountsDir, 'notes.txt'), 'x');
fs.mkdirSync(path.join(accountsDir, '.cache'));
const lockBefore = fs.readdirSync(lockDir).sort().join();
fs.mkdirSync(path.join(tmp, '.claude', 'projects'), { recursive: true });
fs.writeFileSync(path.join(tmp, '.claude.json'), JSON.stringify({ mcpServers: {}, oauthAccount: { emailAddress: 'old@corp.example' } }));
fs.writeFileSync(path.join(tmp, 'contexts.json'), JSON.stringify({ contexts: {
  lab: { title: 'Lab', folders: [tmp], claude_config_dir: dir },
  lab2: { title: 'Lab 2', folders: [path.join(tmp, 'two')], claude_config_dir: dir2 },
} }));
process.env.ORBIT_HOME = path.join(tmp, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
process.env.ORBIT_CLAUDE_BIN = fake;
process.env.HOME = tmp;
process.env.USERPROFILE = tmp; // os.homedir() on Windows
process.env.CLAUDE_ACCOUNTS_DIR = accountsDir;
process.env.ORBIT_CODEX_ACCOUNTS_DIR = path.join(tmp, 'codex-accounts');
process.env.ORBIT_CODEX_BIN = path.join(tmp, 'no-codex');
const { startLogin, getLogin, cancelLogin, listAccounts, refreshStatus, loginChanges, keepLoginChange, accountEvents } = await import('../lib/accounts.js');
const events = [];
accountEvents?.on('login_changed', (c) => events.push(['changed', c]));
accountEvents?.on('login_resolved', (id) => events.push(['resolved', id]));
let told = 0; // 'changed': the server tells the open windows to load the accounts again
accountEvents?.on('changed', () => told++);
const tells = async (d, kind) => { const n = told; await refreshStatus(d, kind); return told - n; };

const signedIn = () => fs.writeFileSync(stateFile(dir), '{"loggedIn":true,"email":"old@corp.example","orgName":"Corp","authMethod":"claude.ai"}');
const until = async (id, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const l = getLogin(id);
    if (['done', 'failed', 'cancelled'].includes(l.state)) return l;
    await new Promise((r) => setTimeout(r, 200));
  }
  return getLogin(id);
};

let failed = 0;
let total = 0;
const check = (name, ok, detail) => {
  total++;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` (${detail})`}`);
};

// Two accounts of one organization: each shows its e-mail, not the organization twice.
signedIn();
fs.writeFileSync(stateFile(dir2), '{"loggedIn":true,"email":"two@corp.example","orgName":"Corp","authMethod":"claude.ai"}');
let labels = {};
for (let i = 0; i < 40; i++) {
  const accs = listAccounts('claude').filter((a) => a.configDir);
  labels = Object.fromEntries(accs.map((a) => [path.basename(a.configDir), a.label]));
  if (accs.length === 4 && accs.every((a) => a.email)) break;
  await new Promise((r) => setTimeout(r, 200));
}
check('two accounts of one organization are told apart by e-mail', labels.lab === 'old@corp.example' && labels.lab2 === 'two@corp.example', JSON.stringify(labels));
const listed = listAccounts('claude');
check('every folder in the accounts dir is listed, also when no Space uses it',
  listed.map((a) => a.id).join() === 'default,lab,lab2,team-a,team-b' && listed.find((a) => a.id === 'team-a')?.spaces.length === 0,
  listed.map((a) => `${a.id}:${a.spaces.join('+')}`).join(' '));
check('a Claude lock folder, a file and a hidden folder are not accounts',
  !listed.some((a) => /team-a\.lock|notes|\.cache/.test(a.configDir || '')), listed.map((a) => a.id).join());
const runs = () => (fs.existsSync(RUNS) ? fs.readFileSync(RUNS, 'utf8') : '');
check('claude is never run with the lock folder, and nothing is written in it',
  !runs().includes('team-a.lock') && fs.readdirSync(lockDir).sort().join() === lockBefore, runs().split('\n').filter((l) => l.includes('.lock')).join(' | '));
check('one login in two organizations of the same name: each has its organization id and a label of its own',
  listed.find((a) => a.id === 'team-a')?.orgId === '11111111-aaaa' && labels['team-a'] === 'Lab Group · org 11111111' && labels['team-b'] === 'Lab Group · org 22222222',
  JSON.stringify(labels));

// /login inside a chat signs a folder in to another login: Real reports it once, with the old and the new login.
const changesNow = () => (loginChanges ? loginChanges() : []);
check('the first login Real sees in a folder is not a change', changesNow().length === 0 && events.length === 0, JSON.stringify(changesNow()));
fs.writeFileSync(stateFile(teamA), JSON.stringify({ loggedIn: true, email: 'me@group.example', orgId: '33333333-cccc', orgName: 'Other Team', authMethod: 'claude.ai' }));
const toldOther = [await tells(teamA), await tells(teamA)].join();
let ch = changesNow().find((c) => c.accountId === 'team-a');
check('a folder signed in to another login (e.g. /login in a chat) is reported once, with the old and the new login',
  ch && ch.from.orgId === '11111111-aaaa' && ch.to.orgName === 'Other Team' && events.filter(([t]) => t === 'changed').length === 1,
  JSON.stringify({ ch, events: events.length }));
check('… and the open windows are told once, so they show it without a reload', toldOther === '1,0', toldOther);
// Signed in to the old login again: settled.
fs.writeFileSync(stateFile(teamA), JSON.stringify({ loggedIn: true, email: 'me@group.example', orgId: '11111111-aaaa', orgName: 'Lab Group', authMethod: 'claude.ai' }));
await refreshStatus(teamA);
check('the old login back: the change is settled', !changesNow().length && events.some(([t, id]) => t === 'resolved' && id === ch?.id), JSON.stringify(events.map(([t]) => t)));
// Keep: the new login is the folder's login from now on.
fs.writeFileSync(stateFile(teamA), JSON.stringify({ loggedIn: true, email: 'me@group.example', orgId: '33333333-cccc', orgName: 'Other Team', authMethod: 'claude.ai' }));
await refreshStatus(teamA);
ch = changesNow().find((c) => c.accountId === 'team-a');
if (ch) keepLoginChange(ch.id);
const n = events.length;
await refreshStatus(teamA);
const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'home', 'account-logins.json'), 'utf8'));
check('Keep: the new login stays without another report; no token is saved',
  ch && !changesNow().length && events.length === n && Object.values(saved).every((w) => Object.keys(w).join() === 'email,orgId,orgName'),
  JSON.stringify({ ch: !!ch, left: changesNow().length, saved }));
fs.writeFileSync(stateFile(teamA), JSON.stringify({ loggedIn: true, email: 'me@group.example', orgId: '11111111-aaaa', orgName: 'Lab Group', authMethod: 'claude.ai' }));
await refreshStatus(teamA);
if (changesNow()[0]) keepLoginChange(changesNow()[0].id);

// The folder's .claude.json names its login: another one there is checked on the next list, not five minutes later.
const seenBefore = events.length;
fs.writeFileSync(stateFile(teamB), JSON.stringify({ loggedIn: true, email: 'me@group.example', orgId: '44444444-dddd', orgName: 'Blue Team', authMethod: 'claude.ai' }));
fs.writeFileSync(path.join(teamB, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'me@group.example', organizationUuid: '44444444-dddd', organizationName: 'Blue Team' } }));
let b;
for (let i = 0; i < 25 && b?.orgName !== 'Blue Team'; i++) {
  b = listAccounts('claude').find((a) => a.id === 'team-b');
  await new Promise((r) => setTimeout(r, 200));
}
check('a /login in a chat shows in the list and is reported at once, without waiting for the next timed check',
  b?.orgName === 'Blue Team' && b.label === 'Blue Team' && events.slice(seenBefore).some(([t, c]) => t === 'changed' && c.accountId === 'team-b'),
  `${b?.orgName} ${events.length - seenBefore}`);
if (changesNow()[0]) keepLoginChange(changesNow()[0].id);

process.env.FAKE_LOGIN = 'switch';
const others = Object.fromEntries([teamA].map((d) => [d, fs.readFileSync(stateFile(d), 'utf8')]));
const runsBefore = runs().length;
let { loginId } = startLogin('lab');
let l = await until(loginId, 12000);
const logins = runs().slice(runsBefore).split('\n').filter((x) => / auth login/.test(x));
check('Sign In Again on a Space\'s account runs `claude auth login` only with that folder; other folders keep their login',
  logins.length > 0 && logins.every((x) => x.startsWith(`${dir} `)) && Object.entries(others).every(([d, v]) => fs.readFileSync(stateFile(d), 'utf8') === v),
  JSON.stringify(logins));
check('signed in to another login while the CLI still waits → done', l.state === 'done' && l.account?.email === 'new@lab.example', `${l.state} ${l.account?.email}`);
await refreshStatus(dir);
check('… a sign-in made in Real is not reported as a changed login', !changesNow().some((c) => c.accountId === 'lab'), JSON.stringify(changesNow()));
cancelLogin(loginId);

signedIn();
process.env.FAKE_LOGIN = 'fail';
({ loginId } = startLogin('lab'));
l = await until(loginId, 12000);
check('a failed sign-in over a working login → failed, not done', l.state === 'failed', l.state);

// Add Account: a new folder in the accounts dir, signed in from scratch; the other logins stay as they were.
const before = Object.fromEntries([dir, dir2, teamA, teamB].map((d) => [d, fs.readFileSync(stateFile(d), 'utf8')]));
process.env.FAKE_LOGIN = 'switch';
const added = startLogin('new', { agent: 'claude' });
const newDir = path.join(accountsDir, 'account-1');
l = await until(added.loginId, 12000);
cancelLogin(added.loginId);
let linked = false;
try { linked = fs.readlinkSync(path.join(newDir, 'projects')) === path.join(tmp, '.claude', 'projects'); } catch {}
const kept = JSON.parse(fs.readFileSync(path.join(newDir, '.claude.json'), 'utf8'));
check('Add Account: a new folder in the accounts dir, its own sign-in, chat history shared, not the old login',
  added.accountId === 'account-1' && l.state === 'done' && l.account?.id === 'account-1' && l.account?.email === 'new@lab.example'
    && linked && 'mcpServers' in kept && !('oauthAccount' in kept) && listAccounts('claude').some((a) => a.id === 'account-1'),
  `${added.accountId} ${l.state} ${l.account?.id} linked=${linked} keys=${Object.keys(kept)}`);
check('… the other accounts\' logins are not touched', Object.entries(before).every(([d, v]) => fs.readFileSync(stateFile(d), 'utf8') === v));
process.env.FAKE_LOGIN = 'fail';
const again = startLogin('new', { agent: 'claude' });
l = await until(again.loginId, 12000);
for (let i = 0; i < 20 && fs.existsSync(path.join(accountsDir, 'account-2')); i++) await new Promise((r) => setTimeout(r, 200));
check('… an added account whose sign-in fails is removed again (its shared items stay)',
  again.accountId === 'account-2' && l.state === 'failed' && !fs.existsSync(path.join(accountsDir, 'account-2')) && fs.existsSync(path.join(tmp, '.claude', 'projects')),
  `${again.accountId} ${l.state} exists=${fs.existsSync(path.join(accountsDir, 'account-2'))}`);

// Signed out and in again outside Real: each change is told once, an unchanged state never.
const loginNow = fs.readFileSync(stateFile(teamA), 'utf8');
await refreshStatus(teamA);
fs.writeFileSync(stateFile(teamA), '{"loggedIn":false}');
const claudeTold = [await tells(teamA), await tells(teamA)];
fs.writeFileSync(stateFile(teamA), loginNow);
claudeTold.push(await tells(teamA), await tells(teamA));
check('Claude signed out and in again outside Real: told once each time', claudeTold.join() === '1,0,1,0', claudeTold.join());
// Codex: not installed, installed but signed out, signed in, another login.
const codexDir = path.join(tmp, 'codex-accounts', 'work');
fs.mkdirSync(codexDir, { recursive: true });
const codexLogin = (email) => fs.writeFileSync(path.join(codexDir, 'auth.json'), JSON.stringify({ tokens: { id_token: `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.x` } }));
const codexTold = [await tells(codexDir, 'codex')];
fs.writeFileSync(process.env.ORBIT_CODEX_BIN, `#!/usr/bin/env node
const ok = require('fs').existsSync(process.env.CODEX_HOME + '/auth.json');
console.log(ok ? 'Logged in using ChatGPT' : 'Not logged in');
process.exit(ok ? 0 : 1);
`, { mode: 0o755 });
codexTold.push(await tells(codexDir, 'codex'));
codexLogin('one@corp.example');
codexTold.push(await tells(codexDir, 'codex'));
codexLogin('two@corp.example');
codexTold.push(await tells(codexDir, 'codex'), await tells(codexDir, 'codex'));
check('Codex installed, signed in, then with another login: told once each time', codexTold.join() === '1,1,1,1,0', codexTold.join());
check('… with the new login in the list', listAccounts('codex').find((a) => a.configDir === codexDir)?.email === 'two@corp.example');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${total - failed}/${total}`);
process.exit(failed ? 1 : 0);
