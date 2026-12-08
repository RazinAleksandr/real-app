// The App Store app preview of Real for iPhone: the demo, recorded in the iPhone 17 Pro Max simulator, five scenes the
// app plays by itself (debug launch arguments, ios/README.md), joined with short cross-fades into one 886 × 1920 video
// of about 25 s, H.264 at 30 fps with a silent stereo track, as App Store Connect asks.
//   node ios/AppStore/preview.mjs [--out <file>] [--skip-build]
// Output: ~/.config/real/appstore/preview.mp4 (outside the repository, like the screenshots). Needs ffmpeg.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ios = path.resolve(import.meta.dirname, '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const out = path.resolve(arg('--out', path.join(os.homedir(), '.config/real/appstore/preview.mp4')));
const DEVICE = 'iPhone 17 Pro Max';
const FADE = 0.4;

// Each scene: launch arguments, seconds recorded, seconds cut from its start (the app opening).
const DEMO = ['-RealFixtures', 'YES'];
const SCENES = [
  { name: 'home', args: DEMO, secs: 4.5, cut: 1.2 },
  { name: 'answer', args: [...DEMO, '-RealOpen', 'a1', '-chatMode', 'chat', '-RealAuto', '2.6', '-RealAutoAnswer', '1'], secs: 6, cut: 1.2 },
  { name: 'photo', args: [...DEMO, '-RealOpen', 'a1', '-chatMode', 'terminal', '-RealChatPhotos', '2', '-RealDraft', 'What is off on this whiteboard?', '-RealAuto', '3.4'], secs: 7.5, cut: 1.4 },
  { name: 'map', args: [...DEMO, '-RealTab', 'map', '-RealMapFocus', 'northwind', '-RealMapAfter', '2.4'], secs: 6, cut: 1.2 },
  { name: 'journal', args: [...DEMO, '-RealTab', 'journal', '-RealRoute', 'journal:all'], secs: 5, cut: 1.2 },
];

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });
const simctl = (...a) => run('xcrun', ['simctl', ...a]);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const derived = path.join(ios, 'DerivedData');
if (!process.argv.includes('--skip-build')) {
  console.log('building the debug app…');
  run('xcodegen', [], { cwd: ios });
  run('xcodebuild', ['-project', 'Real.xcodeproj', '-scheme', 'Real', '-configuration', 'Debug', '-destination', `platform=iOS Simulator,name=${DEVICE}`,
    '-derivedDataPath', derived, '-quiet', 'build'], { cwd: ios, stdio: ['ignore', 'ignore', 'inherit'] });
}
const app = path.join(derived, 'Build/Products/Debug-iphonesimulator/Real.app');
if (!existsSync(app)) throw new Error(`no build at ${app}: run without --skip-build`);
const bundleId = run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', path.join(app, 'Info.plist')]).trim();

// One simulator, dark, Apple's status bar; shut down at the end if this script booted it.
const device = Object.values(JSON.parse(simctl('list', 'devices', 'available', '-j')).devices).flat().find((d) => d.name === DEVICE);
if (!device) throw new Error(`no ${DEVICE} simulator`);
const udid = device.udid;
const booted = device.state === 'Booted';
if (!booted) simctl('boot', udid);
run('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'ignore' });
simctl('ui', udid, 'appearance', 'dark');
simctl('status_bar', udid, 'override', '--time', '9:41', '--dataNetwork', 'wifi', '--wifiMode', 'active', '--wifiBars', '3',
  '--cellularMode', 'active', '--cellularBars', '4', '--batteryState', 'charged', '--batteryLevel', '100');
simctl('install', udid, app);

const work = mkdtempSync(path.join(os.tmpdir(), 'real-preview-'));
const clips = [];
try {
  for (const s of SCENES) {
    try { simctl('terminate', udid, bundleId); } catch {}
    const file = path.join(work, `${s.name}.mp4`);
    const rec = spawn('xcrun', ['simctl', 'io', udid, 'recordVideo', '--codec=h264', '--force', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      const seen = (d) => { if (/Recording started/i.test(String(d))) resolve(); };
      rec.stdout.on('data', seen);
      rec.stderr.on('data', seen);
      rec.on('exit', () => reject(new Error('recordVideo exited before it started')));
      setTimeout(resolve, 5000);
    });
    simctl('launch', udid, bundleId, ...s.args);
    await sleep(s.secs);
    rec.kill('SIGINT');
    await new Promise((r) => rec.on('exit', r));
    // the scene alone, at the preview's size (the simulator's 1320 × 2868 is a hair narrower: fill, crop the rest). The
    // simulator writes a frame only when the screen changes, so a still end is the last frame held to the scene's length.
    const clip = path.join(work, `${s.name}-cut.mp4`);
    run('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(s.cut), '-i', file,
      '-vf', 'scale=886:1920:force_original_aspect_ratio=increase,crop=886:1920,fps=30,tpad=stop_mode=clone:stop_duration=30,format=yuv420p',
      '-t', String(s.secs - s.cut), '-an', '-c:v', 'libx264', '-crf', '14', clip]);
    clips.push({ file: clip, len: s.secs - s.cut });
    console.log('scene', s.name);
  }
} finally {
  try { simctl('terminate', udid, bundleId); } catch {}
  simctl('status_bar', udid, 'clear');
  if (!booted) simctl('shutdown', udid);
}

// The scenes with cross-fades, and the silent stereo track App Store Connect wants.
const inputs = clips.flatMap((c) => ['-i', c.file]);
let filter = '';
let last = '[0:v]';
let at = 0;
for (let i = 1; i < clips.length; i++) {
  at += clips[i - 1].len - FADE;
  const label = i === clips.length - 1 ? '[v]' : `[x${i}]`;
  filter += `${last}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${at.toFixed(2)}${label};`;
  last = label;
}
const total = clips.reduce((a, c) => a + c.len, 0) - FADE * (clips.length - 1);
if (total < 15 || total > 30) throw new Error(`the preview is ${total.toFixed(1)} s; App Store Connect takes 15–30 s`);
mkdirSync(path.dirname(out), { recursive: true });
run('ffmpeg', ['-loglevel', 'error', '-y', ...inputs, '-f', 'lavfi', '-t', total.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
  '-filter_complex', filter.slice(0, -1), '-map', '[v]', '-map', `${clips.length}:a`, '-c:v', 'libx264', '-profile:v', 'high', '-b:v', '11M',
  '-maxrate', '12M', '-bufsize', '24M', '-r', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', out]);
if (!process.env.REAL_PREVIEW_KEEP) rmSync(work, { recursive: true, force: true });
else console.log(`scenes kept in ${work}`);
console.log(`done: ${out} (${total.toFixed(1)} s)`);
