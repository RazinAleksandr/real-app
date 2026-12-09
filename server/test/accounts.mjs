// Unit test for account labels and for signing an account that is already signed in to another login:
// node test/accounts.mjs
// A stand-in `claude` reads and writes the login in a file, so nothing touches a real account.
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
fs.writeFileSync(fake, `#!/bin/sh
f="$CLAUDE_CONFIG_DIR/login.json"
if [ "$1 $2" = "auth status" ]; then cat "$f"; exit 0; fi
if [ "$1 $2" = "auth login" ]; then
  echo "Opening browser to sign in…"
  sleep 1
  if [ "$FAKE_LOGIN" = "fail" ]; then echo "OAuth error: access_denied"; exit 1; fi
  echo '{"loggedIn":true,"email":"new@lab.example","orgName":"Lab","authMethod":"claude.ai"}' > "$f"
  sleep 30
fi
`);
fs.chmodSync(fake, 0o755);
fs.writeFileSync(path.join(tmp, 'contexts.json'), JSON.stringify({ contexts: {
  lab: { title: 'Lab', folders: [tmp], claude_config_dir: dir },
  lab2: { title: 'Lab 2', folders: [path.join(tmp, 'two')], claude_config_dir: dir2 },
} }));
process.env.ORBIT_HOME = path.join(tmp, 'home');
process.env.ORBIT_CONTEXTS_FILE = path.join(tmp, 'contexts.json');
process.env.ORBIT_CLAUDE_BIN = fake;
const { startLogin, getLogin, cancelLogin, listAccounts } = await import('../lib/accounts.js');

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
const check = (name, ok, detail) => {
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
  if (accs.length === 2 && accs.every((a) => a.email)) break;
  await new Promise((r) => setTimeout(r, 200));
}
check('two accounts of one organization are told apart by e-mail', labels.lab === 'old@corp.example' && labels.lab2 === 'two@corp.example', JSON.stringify(labels));

process.env.FAKE_LOGIN = 'switch';
let { loginId } = startLogin('lab');
let l = await until(loginId, 12000);
check('signed in to another login while the CLI still waits → done', l.state === 'done' && l.account?.email === 'new@lab.example', `${l.state} ${l.account?.email}`);
cancelLogin(loginId);

signedIn();
process.env.FAKE_LOGIN = 'fail';
({ loginId } = startLogin('lab'));
l = await until(loginId, 12000);
check('a failed sign-in over a working login → failed, not done', l.state === 'failed', l.state);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${3 - failed}/3`);
process.exit(failed ? 1 : 0);
