#!/usr/bin/env node
// How the server starts programs (lib/launch.js): node test/launch.mjs
// On Windows: npm and pnpm shims, an .exe behind a shim, a JavaScript stand-in, a .cmd that is not a shim (never run),
// and arguments that cmd.exe would read as commands reaching the program unchanged. On a Mac or Linux: names are
// passed to spawn() as before. Everywhere: the server's own short Codex launches go through it too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${detail}`}`);
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-launch-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
process.env.PATH = [bin, process.env.PATH].join(path.delimiter);
process.env.ORBIT_CODEX_BIN = 'codex-rpc'; // the stand-in for the server's short `codex app-server` launches, below

const { resolveCommand, shimTarget, clearCommandCache, IS_WINDOWS } = await import('../lib/launch.js');
const { run, extraPath } = await import('../lib/util.js');

// A script that prints the arguments it got, as JSON.
const ECHO = 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n';
const tricky = ['two words', 'say "hi"', '&|<>^ %PATH% !x!', 'C:\\dir with space\\', '-flag', ''];

if (IS_WINDOWS) {
  // npm: codex.cmd → node_modules\@openai\codex\bin\codex.js
  const pkg = path.join(bin, 'node_modules', '@openai', 'codex', 'bin');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'codex.js'), `#!/usr/bin/env node\n${ECHO}`);
  fs.writeFileSync(path.join(bin, 'codex.cmd'), [
    '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"',
    '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*', '',
  ].join('\r\n'));
  const codex = resolveCommand('codex');
  check('an npm shim runs its script with Node', codex && codex.file === process.execPath && codex.args[0] === path.join(pkg, 'codex.js'), JSON.stringify(codex));
  const r = await run('codex', tricky);
  check('arguments reach the script unchanged (no cmd.exe in between)', r.code === 0 && r.stdout === JSON.stringify(tricky), `${r.code} ${r.stdout} ${r.stderr}`);

  // pnpm: "%~dp0\..\tool\cli.js"
  const pnpmPkg = path.join(tmp, 'pnpm-store', 'tool');
  fs.mkdirSync(pnpmPkg, { recursive: true });
  fs.writeFileSync(path.join(pnpmPkg, 'cli.js'), ECHO);
  fs.writeFileSync(path.join(bin, 'ptool.cmd'), `@SETLOCAL\r\n@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\pnpm-store\\tool\\cli.js" %*\r\n) ELSE (\r\n  node  "%~dp0\\..\\pnpm-store\\tool\\cli.js" %*\r\n)\r\n`);
  const ptool = resolveCommand('ptool');
  check('a pnpm shim (%~dp0) runs its script with Node', ptool && ptool.args[0] === path.join(pnpmPkg, 'cli.js'), JSON.stringify(ptool));

  // A shim in front of a native program (npm's claude.cmd → claude.exe).
  const exeDir = path.join(bin, 'node_modules', 'native', 'bin');
  fs.mkdirSync(exeDir, { recursive: true });
  const where = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe');
  fs.copyFileSync(where, path.join(exeDir, 'native.exe'));
  fs.writeFileSync(path.join(bin, 'native.cmd'), '@ECHO off\r\n"%dp0%\\node_modules\\native\\bin\\native.exe"   %*\r\n'.replace('%dp0%', '%~dp0'));
  const native = resolveCommand('native');
  check('a shim in front of an .exe runs the .exe itself', native && native.file === path.join(exeDir, 'native.exe') && native.args.length === 0, JSON.stringify(native));

  // An .exe on PATH comes before a .cmd of the same name in the same folder (PATHEXT order), as in cmd.exe.
  fs.copyFileSync(where, path.join(bin, 'both.exe'));
  fs.writeFileSync(path.join(bin, 'both.cmd'), '@echo from cmd\r\n');
  check('PATHEXT order: .exe before .cmd', resolveCommand('both')?.file === path.join(bin, 'both.exe'), JSON.stringify(resolveCommand('both')));

  // A batch file that is not a shim is never run (cmd.exe would read the arguments).
  fs.writeFileSync(path.join(bin, 'plain.cmd'), '@echo %1\r\n');
  check('a .cmd that is not a shim is not run', resolveCommand('plain') === null, JSON.stringify(resolveCommand('plain')));
  const refused = await run('plain', ['& echo pwned']);
  check('…and run() reports it as missing', refused.code === -1 && /ENOENT/.test(refused.stderr), JSON.stringify(refused));

  // The tests' stand-ins: a script without an extension that starts with #!…node, and a .mjs file.
  const fake = path.join(tmp, 'fake-claude');
  fs.writeFileSync(fake, `#!/usr/bin/env node\n${ECHO}`);
  const f = await run(fake, ['--bg', 'x y']);
  check('a #!node script given by path runs with Node', f.code === 0 && f.stdout === '["--bg","x y"]', `${f.code} ${f.stdout} ${f.stderr}`);
  fs.writeFileSync(path.join(tmp, 'stand-in.mjs'), ECHO);
  const m = await run(path.join(tmp, 'stand-in.mjs'), ['ok']);
  check('a .mjs file runs with Node', m.code === 0 && m.stdout === '["ok"]', `${m.code} ${m.stdout}`);

  // Missing programs: null, and found once installed (the miss is cached only briefly; clearCommandCache forgets).
  check('a missing program is null', resolveCommand('not-installed-cli') === null);
  fs.copyFileSync(where, path.join(bin, 'not-installed-cli.exe'));
  clearCommandCache();
  check('…and found after it is installed', resolveCommand('not-installed-cli')?.file === path.join(bin, 'not-installed-cli.exe'));

  // shimTarget on a shim whose target is gone.
  check('a shim whose target is gone is not run', shimTarget(path.join(bin, 'gone.cmd'), '"%dp0%\\node_modules\\gone\\cli.js" %*') === null);
  // VS Code's code.cmd runs Code.exe as Node through ELECTRON_RUN_AS_NODE: never mistaken for an npm shim.
  fs.mkdirSync(path.join(bin, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(bin, 'resources', 'cli.js'), ECHO);
  const electron = '@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0Code.exe" "%~dp0resources\\cli.js" %*\r\nendlocal\r\n';
  check('an Electron CLI shim (code.cmd) is not run as a Node script', shimTarget(path.join(bin, 'code.cmd'), electron) === null);
} else {
  check('a name is passed to spawn() unchanged', JSON.stringify(resolveCommand('claude')) === JSON.stringify({ file: 'claude', args: [] }));
  const echo = path.join(bin, 'echo-args');
  fs.writeFileSync(echo, `#!/usr/bin/env node\n${ECHO}`, { mode: 0o755 });
  const r = await run('echo-args', tricky);
  check('arguments reach the program unchanged', r.code === 0 && r.stdout === JSON.stringify(tricky), `${r.code} ${r.stdout} ${r.stderr}`);
  const missing = await run('not-installed-cli', []);
  check('a missing program: code -1 and ENOENT', missing.code === -1 && /ENOENT/.test(missing.stderr), JSON.stringify(missing));
}

// Where the installers of Claude Code, Codex, Antigravity, OpenCode and Kimi Code put their commands (each script's own
// default folder), and npm's and Homebrew's.
{
  const mac = extraPath({ windows: false, home: '/Users/dev', env: {} });
  const macWant = ['/Users/dev/.local/bin', '/Users/dev/.opencode/bin', '/Users/dev/.kimi-code/bin', '/opt/homebrew/bin', '/usr/local/bin'];
  check('the folders of the installers are searched (Mac, Linux)', macWant.every((d) => mac.includes(d)), mac.join(' '));
  const win = extraPath({ windows: true, home: 'C:\\Users\\dev', env: { LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local', APPDATA: 'C:\\Users\\dev\\AppData\\Roaming' } });
  const winWant = ['.local\\bin', '.opencode\\bin', '.kimi-code\\bin', 'AppData\\Local\\Programs\\OpenAI\\Codex\\bin', 'AppData\\Local\\agy\\bin', 'AppData\\Roaming\\npm'].map((d) => `C:\\Users\\dev\\${d}`);
  check('the folders of the installers are searched (Windows)', winWant.every((d) => win.includes(d)), win.join(' '));
}

// A chat share reads Codex's settings and imports threads (lib/share-session.js), and voice notes are transcribed
// (lib/voice-codex-rpc.js), through a short `codex app-server` on stdio. Both start like every other Codex launch: on
// Windows through the npm shim. The stand-in answers each request with the arguments and profile it was started with.
const RPC = "#!/usr/bin/env node\nrequire('node:readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); "
  + "if (m.id != null) process.stdout.write(JSON.stringify({ id: m.id, result: { method: m.method, args: process.argv.slice(2), home: process.env.CODEX_HOME } }) + '\\n'); });\n";
if (IS_WINDOWS) {
  fs.mkdirSync(path.join(bin, 'node_modules', 'codex-rpc'), { recursive: true });
  fs.writeFileSync(path.join(bin, 'node_modules', 'codex-rpc', 'cli.js'), RPC);
  fs.writeFileSync(path.join(bin, 'codex-rpc.cmd'), '@ECHO off\r\n"%~dp0\\node_modules\\codex-rpc\\cli.js" %*\r\n');
} else {
  fs.writeFileSync(path.join(bin, 'codex-rpc'), RPC, { mode: 0o755 });
}
const { withCodexServer } = await import('../lib/share-session.js');
const codexHome = path.join(tmp, 'codex-home');
const rpc = await withCodexServer(tmp, codexHome, (request) => request('config/read', {})).catch((e) => ({ error: e.message }));
check('a chat share starts `codex app-server` as Real starts Codex elsewhere', rpc.method === 'config/read' && JSON.stringify(rpc.args) === '["app-server"]' && rpc.home === codexHome, JSON.stringify(rpc));
const { codexConnection } = await import('../lib/voice-codex-rpc.js');
const voice = codexConnection(tmp, AbortSignal.timeout(15000));
const heard = await voice.request('initialize', {}).catch((e) => ({ error: e.message }));
await voice.close();
check('voice notes start `codex app-server` as Real starts Codex elsewhere', heard.method === 'initialize' && JSON.stringify(heard.args) === '["app-server","--listen","stdio://"]', JSON.stringify(heard));

// The stand-in Codex was just told to stop; on Windows it can still hold the folder for a moment (EBUSY), so retry.
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
