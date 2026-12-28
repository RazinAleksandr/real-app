#!/usr/bin/env node
// The pairing video for App Review (site/static/media/iphone-pairing.mp4): Real on a Mac turns on Use from anywhere
// and shows its QR code; Real for iPhone pairs with it through the relay, lists the Mac's Space and opens a chat's
// terminal. Both sides are recorded at once and put side by side.
//
// Everything is a stand-in, as in ios/RealKit/scripts/e2e.mjs: a scratch Mac server (scratch HOME and ORBIT_HOME,
// a stand-in `claude` with two neutral chats in an "Acme" Space, a stand-in Mac name), the local relay (server/test/dev-relay.mjs) and the
// iPhone 17 Pro Max simulator. The simulator has no camera, so the app gets the QR code's link with `-RealPair`, as
// if it had scanned it. Nothing touches the user's own server, chats or sessions.
//
// Needs web/dist (cd web && npm run build), Playwright (web/node_modules), ffmpeg and Pillow (/usr/bin/python3).
// Run from the repository: PATH=/usr/bin:$PATH node ios/AppStore/pairing-video.mjs [--skip-build]
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ios = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(ios, '..');
const OUT = path.join(repo, 'site', 'static', 'media', 'iphone-pairing.mp4');
const DEVICE = 'iPhone 17 Pro Max';
const PORT = 47823;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...opts });
const simctl = (...args) => run('xcrun', ['simctl', ...args]);
const api = async (method, p, body) =>
  (await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
const { chromium } = createRequire(path.join(repo, 'web', 'package.json'))('playwright');
if (!fs.existsSync(path.join(repo, 'web', 'dist', 'index.html'))) throw new Error('no web/dist: cd web && npm run build');

// 1. the debug build (-RealPair and -RealOpen are debug-only)
const derived = path.join(ios, 'DerivedData');
if (!process.argv.includes('--skip-build')) {
  console.log('building the debug app…');
  run('xcodegen', [], { cwd: ios, stdio: 'ignore' });
  run('xcodebuild', ['-project', 'Real.xcodeproj', '-scheme', 'Real', '-configuration', 'Debug', '-destination', `platform=iOS Simulator,name=${DEVICE}`,
    '-derivedDataPath', derived, '-quiet', 'build'], { cwd: ios, stdio: ['ignore', 'ignore', 'inherit'] });
}
const app = path.join(derived, 'Build/Products/Debug-iphonesimulator/Real.app');
const bundleId = run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', path.join(app, 'Info.plist')]).trim();

// 2. the scratch Mac: an "Acme" Space with two chats, one working and one asking a question
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'real-pair-video-'));
const home = path.join(TMP, 'orbit');
const acme = path.join(TMP, 'work', 'acme');
for (const d of [home, path.join(acme, 'api'), path.join(acme, 'website')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: PORT, activeDays: 1, remote: { enabled: false }, classifyNotes: false }));
fs.writeFileSync(path.join(TMP, 'contexts.json'), JSON.stringify({ contexts: { acme: { title: 'Acme', folders: [acme] } } }));
const FAKE = path.join(TMP, 'claude');
const chats = [
  { sessionId: '0a1b0000-0000-4000-8000-000000000001', id: 'video001', name: 'write-tests', cwd: path.join(acme, 'api'), status: 'busy' },
  { sessionId: '0a1b0000-0000-4000-8000-000000000002', id: 'video002', name: 'dark-mode', cwd: path.join(acme, 'website'), status: 'waiting' },
];
// `claude attach` draws the end of a session that asks a question, the way Claude Code shows one
const SCREEN = [
  '\x1b[2m> Add a dark mode toggle to the header\x1b[0m', '',
  '\x1b[32m⏺\x1b[0m Update(src/components/Header.tsx)', '  ⎿  Added a toggle next to the profile menu', '',
  '\x1b[32m⏺\x1b[0m The toggle is ready. One question first:', '',
  '\x1b[34m╭──────────────────────────────────────────╮\x1b[0m',
  '\x1b[34m│\x1b[0m Should dark mode follow the system setting? \x1b[34m│\x1b[0m',
  '\x1b[34m│\x1b[0m                                            \x1b[34m│\x1b[0m',
  '\x1b[34m│\x1b[0m \x1b[36m❯ 1. Yes, follow the system\x1b[0m                \x1b[34m│\x1b[0m',
  '\x1b[34m│\x1b[0m   2. No, start in light mode               \x1b[34m│\x1b[0m',
  '\x1b[34m╰──────────────────────────────────────────╯\x1b[0m',
].join('\r\n');
fs.writeFileSync(
  FAKE,
  `#!/usr/bin/env node
const [cmd] = process.argv.slice(2);
if (cmd === 'agents') {
  console.log(JSON.stringify(${JSON.stringify(chats)}.map((c, i) => ({ ...c, kind: 'background', pid: process.ppid, startedAt: Date.now() - (i + 1) * 120000 }))));
} else if (cmd === 'attach') {
  process.stdout.write(${JSON.stringify(SCREEN)});
  process.stdin.setRawMode(true);
  process.stdin.on('data', () => {});
  process.on('SIGHUP', () => process.exit(0));
  setInterval(() => {}, 1000);
}
`,
);
fs.chmodSync(FAKE, 0o755);
// the Mac's name, which the phone shows, from a stand-in `scutil` first on PATH: never this Mac's own name
const BIN = path.join(TMP, 'bin');
fs.mkdirSync(BIN);
fs.writeFileSync(path.join(BIN, 'scutil'), '#!/bin/sh\necho "MacBook Pro"\n');
fs.chmodSync(path.join(BIN, 'scutil'), 0o755);
const { startDevRelay } = await import(path.join(repo, 'server', 'test', 'dev-relay.mjs'));
const relay = await startDevRelay({});
// Not ORBIT_PARENT_PID: run from a terminal inside Real, the scratch server would stop with that Real.app.
const { ORBIT_PARENT_PID: _parent, ...env } = process.env;
const server = spawn(process.execPath, ['index.js'], {
  cwd: path.join(repo, 'server'),
  stdio: 'ignore',
  env: {
    ...env, PATH: `${BIN}:${env.PATH}`, HOME: TMP, ORBIT_CLAUDE_BIN: FAKE, ORBIT_CODEX_BIN: path.join(TMP, 'no-codex'), ORBIT_HOME: home,
    ORBIT_CONTEXTS_FILE: path.join(TMP, 'contexts.json'), ORBIT_FEEDBACK_URL: 'off', ORBIT_PORT: String(PORT), ORBIT_NO_OSNOTIFY: '1', ORBIT_NO_AUTOSAVE: '1',
    ORBIT_RELAY_URL: relay.url,
  },
});

// 3. the simulator, on the pairing screen with nothing stored
const devices = JSON.parse(simctl('list', 'devices', 'available', '-j')).devices;
const device = Object.values(devices).flat().find((d) => d.name === DEVICE);
if (!device) throw new Error(`no ${DEVICE} simulator`);
const udid = device.udid;
const booted = device.state === 'Booted';
if (!booted) simctl('boot', udid);
run('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'ignore' });
simctl('ui', udid, 'appearance', 'light');
simctl('status_bar', udid, 'override', '--time', '9:41', '--dataNetwork', 'wifi', '--wifiMode', 'active', '--wifiBars', '3',
  '--cellularMode', 'active', '--cellularBars', '4', '--batteryState', 'charged', '--batteryLevel', '100');
try { simctl('uninstall', udid, bundleId); } catch {}
simctl('keychain', udid, 'reset');
simctl('install', udid, app);
const launch = (...args) => {
  try { run('xcrun', ['simctl', 'terminate', udid, bundleId], { stdio: 'ignore' }); } catch {}
  simctl('launch', udid, bundleId, ...args);
};
// seconds into the Mac's recording where a relaunch starts: the Home Screen flash after it is cut from the video
const cuts = [];

const work = path.join(TMP, 'video');
fs.mkdirSync(work);
const browser = await chromium.launch();
let rec;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await api('GET', '/api/health')).ok) break; } catch {}
    await sleep(250);
  }
  launch('-chatMode', 'terminal');
  await sleep(3000);

  // 4. both sides at once: the Mac (the web UI Real.app shows) and the simulator
  const mac = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', recordVideo: { dir: work, size: { width: 1280, height: 800 } } });
  const page = await mac.newPage();
  const t0 = Date.now();
  // the phone's video starts when simctl says so, which is what lines the two videos up
  rec = spawn('xcrun', ['simctl', 'io', udid, 'recordVideo', '--codec=h264', '--force', path.join(work, 'phone.mp4')], { stdio: ['ignore', 'pipe', 'pipe'] });
  const tPhone = await new Promise((resolve, reject) => {
    const seen = (d) => { if (/Recording started/i.test(String(d))) resolve(Date.now()); };
    rec.stdout.on('data', seen);
    rec.stderr.on('data', seen);
    setTimeout(() => reject(new Error('the simulator did not start recording')), 15000);
  });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.addStyleTag({ content: '.local-access { display: none !important; }' });
  await sleep(2000);
  await page.click('.ab-item[title^="Remote"]');
  await sleep(1800);
  await page.click('.relay-section .switch');
  await page.waitForSelector('.relay-section .relay-qr');
  let link = null;
  for (let i = 0; i < 80 && !link; i++) {
    const r = await api('GET', '/api/relay');
    if (r.status === 'online') link = r.pair?.link;
    else await sleep(150);
  }
  if (!link) throw new Error('the scratch Mac did not get online at the relay');
  await sleep(2500);
  // "scanned": the app gets the QR code's link
  cuts.push([(Date.now() - t0) / 1000 - 0.1, (Date.now() - t0) / 1000 + 0.6]);
  launch('-RealPair', link, '-chatMode', 'terminal');
  await sleep(7000);
  const chat = (await api('GET', '/api/agents')).find?.((a) => a.name === 'dark-mode') ?? null;
  if (!chat) throw new Error('the scratch Mac has no dark-mode chat');
  // the chat's terminal; the app shows "Not running" for a moment while it connects again, cut too
  cuts.push([(Date.now() - t0) / 1000 - 0.1, (Date.now() - t0) / 1000 + 1.15]);
  launch('-RealOpen', chat.id, '-chatMode', 'terminal');
  await sleep(7000);
  rec.kill('SIGINT');
  await new Promise((r) => rec.on('exit', r));
  const macVideo = await page.video().path();
  await mac.close();
  const devicesNow = (await api('GET', '/api/relay')).devices || [];
  if (devicesNow.length !== 1) throw new Error(`the Mac lists ${devicesNow.length} paired phones`);

  // 5. side by side on 1920×1080: the Mac on the left, the iPhone on the right, a caption over each
  const offset = ((tPhone - t0) / 1000).toFixed(2);
  run('python3', ['-c', `
from PIL import Image, ImageDraw, ImageFont
im = Image.new('RGB', (1920, 1080), (11, 12, 15))
d = ImageDraw.Draw(im)
f = ImageFont.truetype('/System/Library/Fonts/SFNS.ttf', 30)
s = ImageFont.truetype('/System/Library/Fonts/SFNS.ttf', 22)
d.text((60, 62), 'Real on the Mac: Remote → Use from anywhere', font=f, fill=(236, 238, 241))
d.text((60, 104), 'A scratch Mac with a sample Space. The QR code holds the pairing link.', font=s, fill=(150, 156, 166))
d.text((1420, 62), 'Real for iPhone', font=f, fill=(236, 238, 241))
d.text((1420, 104), 'Simulator: it gets the QR code’s link', font=s, fill=(150, 156, 166))
d.text((1420, 132), 'as the camera would.', font=s, fill=(150, 156, 166))
im.save('${path.join(work, 'bg.png')}')
`]);
  run('ffmpeg', ['-y', '-loglevel', 'error',
    '-loop', '1', '-i', path.join(work, 'bg.png'),
    '-i', macVideo,
    '-i', path.join(work, 'phone.mp4'),
    '-filter_complex',
    `[1:v]scale=1300:-2,setpts=PTS-STARTPTS[m];` +
    `[2:v]scale=-2:880,setpts=PTS-STARTPTS,tpad=start_duration=${offset}:start_mode=clone[p];` +
    `[0:v][m]overlay=60:190:shortest=0[a];[a][p]overlay=1420:170:shortest=1,format=yuv420p[v]`,
    '-map', '[v]', '-r', '30', '-c:v', 'libx264', '-crf', '16', '-an', path.join(work, 'full.mp4')]);
  const keep = cuts.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join('+');
  run('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(work, 'full.mp4'),
    '-vf', `select='not(${keep})',setpts=N/FRAME_RATE/TB`,
    '-r', '30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', OUT]);
  console.log(`done: ${path.relative(repo, OUT)}`);
} finally {
  if (rec && rec.exitCode === null) rec.kill('SIGINT');
  await browser.close();
  try { run('xcrun', ['simctl', 'terminate', udid, bundleId], { stdio: 'ignore' }); } catch {}
  simctl('status_bar', udid, 'clear');
  if (!booted) simctl('shutdown', udid);
  server.kill('SIGTERM');
  await new Promise((r) => (server.exitCode !== null ? r() : server.on('exit', r)));
  await relay.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
