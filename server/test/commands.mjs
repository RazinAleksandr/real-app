#!/usr/bin/env node
// What "/" lists in a chat (lib/commands.js), against a made-up account, project and Codex home in .sandbox/commands:
// built-in commands, custom commands (the project's win), skills (hidden ones left out), the commands and skills of
// enabled plugins only, skills synced from claude.ai, Codex skills and prompts. Nothing outside the sandbox is read.
//
//   node test/commands.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listCommands } from '../lib/commands.js';

const SERVER_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SANDBOX = path.join(path.dirname(SERVER_DIR), '.sandbox', 'commands');

const results = [];
function check(name, ok, evidence = '') {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== '' ? `  — ${String(evidence).replace(/\s+/g, ' ').slice(0, 220)}` : ''}`);
}
function write(rel, text) {
  const p = path.join(SANDBOX, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof text === 'string' ? text : JSON.stringify(text));
  return p;
}

fs.rmSync(SANDBOX, { recursive: true, force: true });
// The sandbox is a git root of its own: the walk up from a chat's folder stops here, before this repository's own
// .claude (its skills would show up as the project's).
fs.mkdirSync(path.join(SANDBOX, '.git'), { recursive: true });
const CONFIG = path.join(SANDBOX, 'account');
const REPO = path.join(SANDBOX, 'work', 'repo');
const CWD = path.join(REPO, 'app');
const PLUGIN = path.join(SANDBOX, 'plugin-kit');
const PROJ_PLUGIN = path.join(SANDBOX, 'plugin-proj');
const OFF_PLUGIN = path.join(SANDBOX, 'plugin-off');

// the account
write('account/commands/hello.md', '---\ndescription: Say hello (account)\nargument-hint: [name]\n---\nHello $ARGUMENTS');
write('account/commands/frontend/component.md', '# Make a component\n\nWith tests.');
write('account/skills/writer/SKILL.md', '---\nname: writer\ndescription: >\n  Writes plainly,\n  in short sentences.\n---\nBody');
write('account/skills/hidden/SKILL.md', '---\nname: hidden\ndescription: Only the model uses it\nuser-invocable: false\n---\n');
write('account/skills/.trash/old/SKILL.md', '---\nname: old\ndescription: Deleted\n---\n');
write('account/skills/synced/bucket-1/manifest.json', { skills: [{ name: 'docs', description: 'Editable docs', source: 'anthropic' }] });
write('account/skills/synced/bucket-2/manifest.json', { skills: [{ name: 'docs', description: 'Editable docs' }, { name: 'pdf', description: 'PDF files' }] });
write('account/settings.json', { enabledPlugins: { 'kit@market': true, 'off@market': false } });
write('account/plugins/installed_plugins.json', {
  version: 2,
  plugins: {
    'kit@market': [{ scope: 'user', installPath: PLUGIN, version: '1.0.0' }],
    'off@market': [{ scope: 'user', installPath: OFF_PLUGIN, version: '1.0.0' }],
    'proj@market': [{ scope: 'project', projectPath: REPO, installPath: PROJ_PLUGIN, version: '0.1.0' }],
  },
});
write('plugin-kit/.claude-plugin/plugin.json', { name: 'kit' });
write('plugin-kit/commands/deploy.md', '---\ndescription: "Deploy the app"\n---\n');
write('plugin-kit/skills/check/SKILL.md', '---\nname: check\ndescription: Check the build\n---\n');
write('plugin-off/commands/nope.md', '---\ndescription: Disabled plugin\n---\n');
write('plugin-proj/skills/lint/SKILL.md', '---\nname: lint\ndescription: Lint the project\n---\n');

// the project: its git root, a command that overrides the account's, a skill next to the chat's folder, a plugin it enables
fs.mkdirSync(path.join(REPO, '.git'), { recursive: true });
fs.mkdirSync(CWD, { recursive: true });
write('work/repo/.claude/commands/hello.md', '---\ndescription: Say hello (project)\n---\n');
write('work/repo/.claude/settings.json', { enabledPlugins: { 'proj@market': true } });
write('work/repo/app/.claude/skills/local/SKILL.md', '---\nname: local\ndescription: A skill of this folder\n---\n');
write('work/.claude/commands/outside.md', '---\ndescription: Above the git root\n---\n');

// Codex
write('codex/prompts/fix.md', '---\ndescription: Fix the failing test\nargument-hint: <test>\n---\nFix $1');
write('codex/skills/imagegen/SKILL.md', '---\nname: imagegen\ndescription: Make an image\n---\n');
write('codex/skills/.system/skill-creator/SKILL.md', '---\nname: skill-creator\ndescription: Write a skill\n---\n');
write('home/.agents/skills/notes/SKILL.md', '---\nname: notes\ndescription: Your notes skill\n---\n');
write('work/repo/.agents/skills/release/SKILL.md', '---\nname: release\ndescription: Ship this repo\n---\n');

const claude = listCommands({ agentKind: 'claude', configDir: CONFIG, cwd: CWD }).commands;
const by = Object.fromEntries(claude.map((c) => [c.name, c]));
const names = claude.map((c) => c.name);

check('built-in commands, with what they take', by.compact?.kind === 'builtin' && by.compact.args === '[instructions]' && by.clear && by.model,
  `${by.compact?.kind} ${by.compact?.args}`);
check('a project command wins over the account\'s of the same name', by.hello?.source === 'project' && by.hello.description === 'Say hello (project)',
  `${by.hello?.source} ${by.hello?.description}`);
check('a subfolder only groups: /component, described by its first line', by.component?.kind === 'command' && by.component.description === 'Make a component' && !by['frontend:component'],
  `${by.component?.description}`);
check('skills: a folded description in one line; user-invocable: false and dot folders left out',
  by.writer?.kind === 'skill' && by.writer.description === 'Writes plainly, in short sentences.' && !by.hidden && !by.old,
  `${by.writer?.description} hidden=${!!by.hidden} old=${!!by.old}`);
check('a skill of the chat\'s folder', by.local?.source === 'project', `${by.local?.source}`);
check('an enabled plugin: <plugin>:<name> for its commands and skills; a disabled one is left out',
  by['kit:deploy']?.description === 'Deploy the app' && by['kit:check']?.kind === 'skill' && by['kit:deploy'].source === 'kit' && !names.some((n) => n.includes('nope')),
  names.filter((n) => n.includes(':')).join(' '));
check('a plugin the project enables (installed for that project)', by['proj:lint']?.kind === 'skill', `${by['proj:lint']?.description}`);
check('skills synced from claude.ai, once each', by['anthropic-skills:docs'] && by['anthropic-skills:pdf'] && names.filter((n) => n === 'anthropic-skills:docs').length === 1,
  names.filter((n) => n.startsWith('anthropic-skills:')).join(' '));
check('nothing from above the git root', !by.outside);
const firstBuiltin = claude.findIndex((c) => c.kind === 'builtin');
check('custom commands and skills first, then the built-in ones', firstBuiltin > 0 && claude.slice(firstBuiltin).every((c) => c.kind === 'builtin'), `first builtin at ${firstBuiltin}/${claude.length}`);

const codex = listCommands({ agentKind: 'codex', configDir: path.join(SANDBOX, 'codex'), cwd: CWD }, { home: path.join(SANDBOX, 'home') }).commands;
const cx = Object.fromEntries(codex.map((c) => [c.name, c]));
check('Codex: prompts:<name> from its home, its own commands, none of Claude\'s',
  cx['prompts:fix']?.kind === 'prompt' && cx['prompts:fix'].args === '<test>' && cx.approvals?.kind === 'builtin' && !cx.hello && !cx.writer,
  codex.map((c) => c.name).join(' '));
check('Codex skills, named with $: the repo\'s, yours (~/.agents and its home), the system\'s; first in the list',
  cx.release?.source === 'project' && cx.notes?.source === 'user' && cx.imagegen?.source === 'user' && cx['skill-creator']?.source === 'system'
    && ['release', 'notes', 'imagegen', 'skill-creator'].every((n) => cx[n].trigger === '$' && cx[n].kind === 'skill')
    && codex.findIndex((c) => c.kind !== 'skill') === 4 && !cx['prompts:fix'].trigger,
  codex.map((c) => `${c.trigger || '/'}${c.name}`).join(' '));

const none = listCommands({ agentKind: 'claude', configDir: path.join(SANDBOX, 'missing'), cwd: path.join(SANDBOX, 'missing-too') }).commands;
check('an account with nothing installed: the built-in commands only', none.length > 10 && none.every((c) => c.kind === 'builtin'), `${none.length}`);

fs.rmSync(SANDBOX, { recursive: true, force: true });
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
