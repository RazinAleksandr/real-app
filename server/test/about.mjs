// Report a Problem: what GET /api/about reads (lib/about.js) and the address made of it (web/src/report-url.js), on a
// computer whose every name is private: node test/about.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail}`}`);
};

// A home named after a client, with agents installed in each of the usual ways. The commands fail when they are run.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'real-about-')));
const home = path.join(tmp, 'Northwind Secret', 'dev');
const bin = path.join(home, 'bin');
const ran = path.join(tmp, 'ran');
const program = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\ntouch "${ran}"\nexit 1\n`, { mode: 0o755 });
  return file;
};
fs.mkdirSync(bin, { recursive: true });
const claude = program(path.join(home, '.local/share/claude/versions/2.1.300'));
const codex = program(path.join(home, '.nvm/versions/node/v22.3.0/lib/node_modules/@openai/codex/bin/codex.js'));
fs.writeFileSync(path.join(home, '.nvm/versions/node/v22.3.0/lib/node_modules/@openai/codex/package.json'), '{"version":"0.177.3"}');
const qwen = program(path.join(home, 'northwind-tools/qwen'));
Object.assign(process.env, {
  ORBIT_HOME: path.join(home, 'orbit'), ORBIT_CLAUDE_BIN: 'claude-t', ORBIT_CODEX_BIN: 'codex-t', ORBIT_QWEN_BIN: qwen,
  ORBIT_KIMI_BIN: 'no-kimi-here', ORBIT_AGY_BIN: 'no-agy-here', ORBIT_OPENCODE_BIN: 'no-opencode-here', ORBIT_AGENT_BIN: 'no-orbit-agent-here',
  PATH: [bin, process.env.PATH].join(path.delimiter),
});
const { about, versionOf } = await import('../lib/about.js');
const { reportUrl } = await import('../../web/src/report-url.js');

if (process.platform !== 'win32') {
  fs.symlinkSync(claude, path.join(bin, 'claude-t'));
  fs.symlinkSync(codex, path.join(bin, 'codex-t'));
  const a = about();
  check('agents: installed ones, versions from a folder and from package.json, one without a version',
    JSON.stringify(a.agents) === JSON.stringify([{ agent: 'claude', version: '2.1.300' }, { agent: 'codex', version: '0.177.3' }, { agent: 'qwen', version: null }]), JSON.stringify(a.agents));
  check('no agent is run', !fs.existsSync(ran));
  check('no path and no name in the answer', !/northwind|secret|dev\b|\/|\\/i.test(JSON.stringify(a)), JSON.stringify(a));
  check('the system has a version and a processor', !!a.system.version && !!a.system.arch, JSON.stringify(a.system));
}
check('version: Homebrew and Codex release folders', versionOf('/opt/homebrew/Caskroom/codex/0.177.0/codex') === '0.177.0'
  && versionOf('/h/.codex/packages/standalone/releases/0.177.3-aarch64-apple-darwin/bin/codex') === '0.177.3');
check('version: none for a program with no number', versionOf('/usr/local/bin/claude') === null);

const FORM = 'https://github.com/RazinAleksandr/real-app/issues/new?template=bug_report.yml';
const fields = (url) => Object.fromEntries(new URL(url).searchParams);
const is = (name, input, want) => {
  const got = fields(reportUrl(input));
  delete got.template;
  check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
};
const agents = [{ agent: 'codex', version: '0.177.3' }, { agent: 'claude', version: '2.1.300' }, { agent: 'kimi', version: null }];
is('Mac app', { about: { version: '0.12.0', system: { os: 'macos', version: '15.6', arch: 'arm64' }, agents }, place: 'mac' },
  { version: '0.12.0, Mac app', system: 'macOS 15.6, arm64', agents: 'Claude Code 2.1.300, Codex 0.177.3, Kimi Code' });
is('Windows 11 and 10 by the build', { about: { version: '0.12.0', system: { os: 'windows', version: '10.0.26100', arch: 'x64' } }, place: 'windows' },
  { version: '0.12.0, Windows app', system: 'Windows 11 (10.0.26100), x64' });
is('Windows 10', { about: { system: { os: 'windows', version: '10.0.19045', arch: 'x64' } } }, { system: 'Windows 10 (10.0.19045), x64' });
is("a server opened from a phone: the server's version and system", { about: { version: '0.12.0', system: { os: 'linux', distro: 'ubuntu', version: '24.04', arch: 'x64' }, agents: [] }, place: 'phone', server: true },
  { version: '0.12.0, on a server, phone browser', system: 'Ubuntu 24.04, x64' });
is('a Linux with a name of its own is just Linux', { about: { system: { os: 'linux', distro: 'northwind-os', version: '7', arch: 'x64' } } }, { system: 'Linux, x64' });
is('the demo, a pre-release', { about: { version: '0.13.0-beta.2', system: null, agents: [] }, place: 'demo' }, { version: '0.13.0-beta.2, the demo' });
check('nothing known: the empty form', reportUrl() === FORM && reportUrl({ about: { version: 'fixtures', system: 'x', agents: 'x' } }) === FORM);

// Every value a private name, or endless: none gets into the address.
const dirty = ['Northwind', '/Users/dev/work/atlas', 'dev@northwind.example', 'C:\\Users\\dev', 'fix-login chat', '1.0.0-northwind', '1.0.0\n/Users/dev', '__proto__', 'constructor', '&title=Northwind', '9'.repeat(9000), 'x'.repeat(9000), { a: 'Northwind' }, ['Northwind']];
let bad = '', longest = 0;
for (const v of dirty) {
  const url = reportUrl({
    about: { version: v, system: { os: v, distro: v, version: v, arch: v }, agents: [{ agent: v, version: v }, ...['claude', 'codex', 'antigravity', 'qwen', 'kimi', 'opencode', 'orbit'].map((agent) => ({ agent, version: v, path: v }))], user: v, spaces: [v] },
    place: v,
  });
  const u2 = reportUrl({ about: { system: { os: 'linux', distro: v, version: v, arch: v } }, place: v });
  longest = Math.max(longest, url.length, u2.length);
  if (url !== `${FORM}&agents=${encodeURIComponent('Claude Code, Codex, Antigravity, Qwen Code, Kimi Code, OpenCode, Orbit')}` || u2 !== `${FORM}&system=Linux`) bad ||= `${url} ${u2}`;
}
check('private names, paths, addresses and long text never get into the address', !bad, bad.slice(0, 300));
const max = '99999999.99999999.99999999.99999999';
longest = Math.max(longest, reportUrl({ about: { version: '99999.99999.99999-alpha.999', system: { os: 'linux', distro: 'rhel', version: max, arch: 'arm64' }, agents: ['claude', 'codex', 'antigravity', 'qwen', 'kimi', 'opencode', 'orbit'].map((agent) => ({ agent, version: max })) }, place: 'phone', server: true }).length);
check('the longest address stays under 1,000 characters (GitHub takes about 8,000)', longest < 1000, longest);

// The form has a field for every parameter, and asks only for what happened.
const form = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../.github/ISSUE_TEMPLATE/bug_report.yml'), 'utf8');
const blocks = form.split(/^ {2}- type: /m).slice(1);
const ids = blocks.map((b) => b.match(/^ {4}id: (\w+)/m)?.[1]).filter(Boolean);
check('the bug form has the fields version, system and agents', ['version', 'system', 'agents'].every((id) => ids.includes(id)), ids.join());
check('only "What happened" is required', blocks.filter((b) => /required: true/.test(b)).map((b) => b.match(/id: (\w+)/)[1]).join() === 'what');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);
