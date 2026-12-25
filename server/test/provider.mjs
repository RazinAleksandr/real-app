// Unit test for Claude accounts on another provider (an Anthropic-compatible address and its key): adding and changing
// one, what its folder holds, what Real shows of it and that Usage asks Anthropic for no limits: node test/provider.mjs
// A stand-in `claude` answers `auth status` and HOME is a scratch folder, so nothing touches a real account.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-provider-')));
const claudeDir = path.join(tmp, '.claude');
const accountsDir = path.join(tmp, 'accounts');
const fake = path.join(tmp, 'claude');
const RUNS = path.join(tmp, 'runs.log');
// Claude Code reports a provider's account as signed in with a token, without an e-mail; anything else here would be a
// probe for Anthropic's limits, which a provider's account must never get.
fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(${JSON.stringify(RUNS)}, process.argv.slice(2).join(' ') + '\\n');
const settings = (() => { try { return JSON.parse(fs.readFileSync((process.env.CLAUDE_CONFIG_DIR || ${JSON.stringify(claudeDir)}) + '/settings.json', 'utf8')); } catch { return {}; } })();
if (process.argv[2] === 'auth') console.log(JSON.stringify(settings.env?.ANTHROPIC_BASE_URL ? { loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' } : { loggedIn: false }));
`, { mode: 0o755 });
fs.mkdirSync(path.join(claudeDir, 'skills'), { recursive: true });
fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ skipDangerousModePermissionPrompt: true, env: { ANTHROPIC_API_KEY: 'sk-ant-own', DISABLE_TELEMETRY: '1' } }));
fs.writeFileSync(path.join(tmp, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { emailAddress: 'me@corp.example' } }));
fs.writeFileSync(path.join(tmp, 'contexts.json'), JSON.stringify({ contexts: { lab: { title: 'Lab', folders: [path.join(tmp, 'lab')] } } }));
Object.assign(process.env, {
  HOME: tmp, USERPROFILE: tmp, ORBIT_HOME: path.join(tmp, 'home'), ORBIT_CONTEXTS_FILE: path.join(tmp, 'contexts.json'),
  ORBIT_CLAUDE_BIN: fake, CLAUDE_ACCOUNTS_DIR: accountsDir, ORBIT_CODEX_BIN: path.join(tmp, 'no-codex'),
});
delete process.env.CLAUDE_CONFIG_DIR;
const { saveProviderAccount, listAccounts, refreshStatus } = await import('../lib/accounts.js');

const bad = (args, code) => assert.throws(() => saveProviderAccount(args), (e) => e.status === code && (code !== 400 || e.body?.error === 'bad_provider'));
bad({ baseUrl: 'api.deepseek.example', token: 'sk-1' }, 400);
bad({ baseUrl: 'ftp://api.deepseek.example', token: 'sk-1' }, 400);
bad({ baseUrl: 'https://api.deepseek.example/anthropic' }, 400);
bad({ baseUrl: 'https://api.deepseek.example/anthropic', token: 'sk 1' }, 400);
bad({ id: '../.claude', baseUrl: 'https://api.deepseek.example/anthropic' }, 404);
assert.ok(!fs.existsSync(accountsDir) || fs.readdirSync(accountsDir).length === 0, 'a refused account leaves no folder');
console.log('PASS a provider account needs an http(s) address and a key');

const added = saveProviderAccount({ baseUrl: 'https://api.deepseek.example/anthropic/', token: 'sk-secret-1', model: 'deepseek-chat' });
const dir = path.join(accountsDir, 'deepseek');
assert.equal(added.id, 'deepseek');
assert.equal(added.configDir, dir);
assert.deepEqual(added.provider, { host: 'api.deepseek.example', model: 'deepseek-chat' });
assert.equal(added.label, 'deepseek-chat · api.deepseek.example');
assert.ok(!JSON.stringify(added).includes('sk-secret-1'), 'the key is never in what Real shows');
const file = path.join(dir, 'settings.json');
const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
assert.ok(!fs.lstatSync(file).isSymbolicLink(), 'the account has its own settings');
if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
assert.deepEqual(settings.env, { DISABLE_TELEMETRY: '1', ANTHROPIC_BASE_URL: 'https://api.deepseek.example/anthropic', ANTHROPIC_AUTH_TOKEN: 'sk-secret-1', ANTHROPIC_MODEL: 'deepseek-chat' });
assert.equal(settings.skipDangerousModePermissionPrompt, true, 'the shared settings come along');
assert.ok(fs.lstatSync(path.join(dir, 'skills')).isSymbolicLink(), 'skills stay shared');
assert.ok(!JSON.parse(fs.readFileSync(path.join(dir, '.claude.json'), 'utf8')).oauthAccount, 'no Anthropic login is copied');
assert.equal(JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8')).env.ANTHROPIC_API_KEY, 'sk-ant-own', '~/.claude is untouched');
console.log('PASS a provider account: its own settings with the address, key and model; the rest shared');

const second = saveProviderAccount({ baseUrl: 'https://api.deepseek.example/anthropic', token: 'sk-secret-2', name: '' });
assert.equal(second.id, 'deepseek-2');
assert.equal(second.label, 'api.deepseek.example');
const named = saveProviderAccount({ baseUrl: 'http://127.0.0.1:4000', token: 'sk-3', name: 'My Gateway' });
assert.equal(named.id, 'my-gateway');
const changed = saveProviderAccount({ id: 'deepseek', baseUrl: 'https://api.deepseek.example/anthropic', model: 'deepseek-reasoner' });
assert.equal(changed.label, 'deepseek-reasoner · api.deepseek.example');
assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, 'sk-secret-1', 'a change without a key keeps it');
console.log('PASS a second account of one provider, a name, and a change that keeps the key');

// A provider named like an agent (api.codex.example → codex) gets a folder whose id is its own: the account list would
// list a folder named codex under another id, and the agent's own account keeps its id.
const agentNamed = saveProviderAccount({ baseUrl: 'https://api.codex.example/anthropic', token: 'sk-4' });
const all = listAccounts();
assert.ok(all.some((a) => a.id === agentNamed.id && a.configDir === agentNamed.configDir), `${agentNamed.id} is listed: ${all.map((a) => a.id)}`);
assert.equal(path.basename(agentNamed.configDir), agentNamed.id);
assert.equal(all.find((a) => a.id === 'codex')?.agent, 'codex');
assert.equal(saveProviderAccount({ id: agentNamed.id, baseUrl: 'https://api.codex.example/anthropic', model: 'm1' }).id, agentNamed.id);
// A folder made before, named like an agent, is changed under the id the list gives it.
fs.mkdirSync(path.join(accountsDir, 'antigravity'));
fs.copyFileSync(path.join(agentNamed.configDir, 'settings.json'), path.join(accountsDir, 'antigravity', 'settings.json'));
const old = listAccounts('claude').find((a) => a.configDir === path.join(accountsDir, 'antigravity'));
assert.notEqual(old.id, 'antigravity');
assert.equal(saveProviderAccount({ id: old.id, baseUrl: 'https://api.example/anthropic' }).configDir, old.configDir);
console.log('PASS a provider named like an agent: the id it is added and changed under is the listed one');

await refreshStatus(dir, 'claude');
const listed = listAccounts('claude').find((a) => a.id === 'deepseek');
assert.equal(listed.loggedIn, true);
assert.equal(listed.label, 'deepseek-reasoner · api.deepseek.example');
// The default account on a provider too (set up by hand in ~/.claude/settings.json).
fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://open.bigmodel.example/api/anthropic', ANTHROPIC_AUTH_TOKEN: 'x' } }));
assert.deepEqual(listAccounts('claude').find((a) => a.id === 'default').provider, { host: 'open.bigmodel.example', model: null });
console.log('PASS the account list shows the provider and model, for the default account too');

const { Usage } = await import('../lib/usage.js');
{
  fs.writeFileSync(RUNS, '');
  const usage = new Usage({ claudeBin: fake, claudeEnv: (d) => ({ ...process.env, ...(d && { CLAUDE_CONFIG_DIR: d }) }), probeDir: tmp });
  const limits = await usage.claudeLimits(listed, true);
  assert.equal(limits.source, 'provider');
  assert.equal(limits.available, false);
  // The sign-in checks listAccounts started in the background may still be writing here; a probe is any other run.
  const probes = fs.readFileSync(RUNS, 'utf8').split('\n').filter((l) => l && l !== 'auth status --json');
  assert.deepEqual(probes, [], 'no probe of Anthropic limits ran');
  console.log('PASS Usage asks a provider account for no Anthropic limits');
}
fs.rmSync(tmp, { recursive: true, force: true });
