// App Store screenshots of Real for iPhone, 6.9" (1320 × 2868), from the fixture world: node ios/AppStore/screenshots.mjs
//   --out <dir>    where they go (default ~/.config/real/appstore/screenshots): outside the repository, they are a build
//                  output. <dir>/raw/ keeps the plain screens (the website takes its iPhone pictures from there).
//   --lang en|ru   the captions' language (default: both)
//   --skip-build   use the debug build that is already in ios/DerivedData
//   --skip-shots   only put the captions on the screens already in <dir>/raw
// One simulator (iPhone 17 Pro Max), shut down at the end if this script booted it. The captions tell one story, in
// the app's own order: pair → Spaces → a chat → the Map → AJournal (ios/AppStore/README.md).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ios = path.resolve(here, '..');
const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : def;
};
const out = path.resolve(arg('--out', path.join(os.homedir(), '.config/real/appstore/screenshots')));
const langs = arg('--lang') ? [arg('--lang')] : ['en', 'ru'];
const DEVICE = 'iPhone 17 Pro Max';
const W = 1320;
const H = 2868;

// Each screen: launch arguments of the debug build (ios/README.md), seconds to settle, `zoom` (rows of the screen,
// in pixels, shown large over the phone when what tells is at its foot, which the page cuts off), captions (a headline of a few
// words, then one line). The order is the one the best product pages use: what it does for you, acting on it, the
// details, then setting up (ios/AppStore/README.md).
const SHOTS = [
  { name: 'home', args: ['-RealFixtures', 'YES'], wait: 3,
    en: ['The chats waiting for you come first', 'Every agent’s chat, by Space and project.'],
    ru: ['Сначала чаты, которые ждут вас', 'Чаты всех агентов по Spaces и проектам.'] },
  { name: 'answer', args: ['-RealFixtures', 'YES', '-RealOpen', 'a1', '-chatMode', 'chat'], wait: 4,
    en: ['Answer with a tap', 'An agent’s question comes with its options as buttons.'],
    ru: ['Ответ одним касанием', 'Варианты ответа на вопрос агента — кнопками.'] },
  { name: 'terminal', args: ['-RealFixtures', 'YES', '-RealOpen', 'a1', '-chatMode', 'terminal'], wait: 6,
    en: ['Its own terminal', 'The same session that runs on your computer.'],
    ru: ['Свой терминал у каждого чата', 'Та же сессия, что идёт на компьютере.'] },
  { name: 'photo', args: ['-RealFixtures', 'YES', '-RealOpen', 'a1', '-chatMode', 'terminal', '-RealChatPhotos', '2'], wait: 6, zoom: [2200, 2868],
    en: ['Send a photo', 'The agent gets it as an image.'],
    ru: ['Фото в чат', 'Агент получит его как картинку.'] },
  { name: 'map', args: ['-RealFixtures', 'YES', '-RealTab', 'map'], wait: 4,
    en: ['All chats on one map', 'Blue is working, amber is waiting for you, green is open.'],
    ru: ['Все чаты на одной карте', 'Синий — работает, янтарный — ждёт вас, зелёный — открыт.'] },
  { name: 'space', args: ['-RealFixtures', 'YES', '-RealRoute', 'space:northwind'], wait: 3,
    en: ['A Space for each part of your work', 'A company, a side project, personal things.'],
    ru: ['Space для каждой части работы', 'Компания, свой проект, личное.'] },
  { name: 'journal', args: ['-RealFixtures', 'YES', '-RealTab', 'journal'], wait: 3,
    en: ['AJournal', 'Notes for you and your agents, by project.'],
    ru: ['AJournal', 'Заметки для вас и агентов, по проектам.'] },
  { name: 'note', args: ['-RealFixtures', 'YES', '-RealTab', 'journal', '-RealRoute', 'note:n2'], wait: 4, zoom: [2140, 2868],
    en: ['Photos and voice memos in notes', 'Written offline, a note waits on the phone.'],
    ru: ['Фото и голосовые в заметках', 'Написанная без сети заметка ждёт на телефоне.'] },
  { name: 'pair', args: [], wait: 3,
    en: ['Pair with a QR code', 'No account. End-to-end encrypted.'],
    ru: ['Сопряжение по QR-коду', 'Без аккаунта, со сквозным шифрованием.'] },
];

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });
const simctl = (...args) => run('xcrun', ['simctl', ...args]);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const raw = path.join(out, 'raw');
if (!process.argv.includes('--skip-shots')) await shoot();

async function shoot() {
// 1. the debug build (fixtures and launch arguments are debug-only)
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

// 2. the simulator: dark appearance, the status bar Apple's own screenshots use
const devices = JSON.parse(simctl('list', 'devices', 'available', '-j')).devices;
const device = Object.values(devices).flat().find((d) => d.name === DEVICE);
if (!device) throw new Error(`no ${DEVICE} simulator: install the iOS 26 runtime in Xcode → Settings → Components`);
const udid = device.udid;
const booted = device.state === 'Booted';
if (!booted) simctl('boot', udid);
run('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'ignore' });
simctl('ui', udid, 'appearance', 'dark');
simctl('status_bar', udid, 'override', '--time', '9:41', '--dataNetwork', 'wifi', '--wifiMode', 'active', '--wifiBars', '3',
  '--cellularMode', 'active', '--cellularBars', '4', '--batteryState', 'charged', '--batteryLevel', '100');
// a pairing kept from another run (pairing-video.mjs) would skip the pairing screen
simctl('keychain', udid, 'reset');
simctl('install', udid, app);

// 3. the plain screens
mkdirSync(raw, { recursive: true });
for (const [i, s] of SHOTS.entries()) {
  try { simctl('terminate', udid, bundleId); } catch {}
  simctl('launch', udid, bundleId, ...s.args);
  await sleep(s.wait);
  const file = path.join(raw, `${String(i + 1).padStart(2, '0')}-${s.name}.png`);
  simctl('io', udid, 'screenshot', '--type=png', file);
  console.log('screen', path.basename(file));
}
try { simctl('terminate', udid, bundleId); } catch {}
simctl('status_bar', udid, 'clear');
if (!booted) simctl('shutdown', udid);
}

// 4. the captions: a dark page per screen in the website's colours, the headline and its line at the top left, the screen large in a thin phone
// outline that runs off the bottom (the top of a screen is what tells)
const require = createRequire(path.join(ios, '..', 'web', 'package.json'));
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
for (const lang of langs) {
  const dir = path.join(out, lang);
  mkdirSync(dir, { recursive: true });
  for (const [i, s] of SHOTS.entries()) {
    const n = String(i + 1).padStart(2, '0');
    // inline: a page from setContent may not load file:// images
    const img = `data:image/png;base64,${readFileSync(path.join(raw, `${n}-${s.name}.png`)).toString('base64')}`;
    const [title, line] = s[lang];
    // the rows as their own picture: the page's renderer crops them (object-position on a box of their height)
    const zoom = s.zoom ? `<div class="zoom" style="aspect-ratio: 1320 / ${s.zoom[1] - s.zoom[0]}"><img src="${img}"
      style="height: ${(2868 / (s.zoom[1] - s.zoom[0])) * 100}%; width: 100%; object-fit: cover; transform: translateY(-${(s.zoom[0] / 2868) * 100}%)"></div>` : '';
    await page.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
      * { margin: 0; box-sizing: border-box }
      body { width: ${W}px; height: ${H}px; overflow: hidden; color: #f2f4f7;
        background: linear-gradient(#0f1115, #0a0b0e 60%); padding: 170px 110px 0;
        font-family: -apple-system, 'SF Pro Display', 'Helvetica Neue', sans-serif; }
      h1 { font-size: 104px; line-height: 1.05; letter-spacing: -2.6px; font-weight: 700; max-width: 1100px; text-wrap: balance }
      p { margin-top: 32px; font-size: 48px; line-height: 1.3; color: #9aa3ae; max-width: 1060px; text-wrap: pretty }
      .phone { position: absolute; left: 50%; top: 780px; width: 1120px; transform: translateX(-50%);
        padding: 20px; border-radius: 150px; background: #1d1d21;
        box-shadow: 0 0 0 3px #38383e, 0 60px 140px rgba(0,0,0,.7) }
      .phone img { display: block; width: 100%; border-radius: 130px }
      .zoom { position: absolute; left: 0; bottom: 0; width: ${W}px; overflow: hidden;
        border-radius: 72px 72px 0 0; background: #1d1d21; border-top: 3px solid #4a4a52; box-shadow: 0 -40px 120px rgba(0,0,0,.8) }
      .zoom img { display: block; width: 100% }
    </style><body><h1>${esc(title)}</h1><p>${esc(line)}</p><div class="phone"><img src="${img}"></div>${zoom}</body></html>`);
    await page.waitForFunction(() => document.querySelector('img').naturalWidth > 0);
    const file = path.join(dir, `${n}-${s.name}.png`);
    await page.screenshot({ path: file });
    console.log(lang, path.basename(file));
  }
}
await browser.close();
writeFileSync(path.join(out, 'README.txt'), `Real for iPhone, App Store screenshots (6.9", ${W}×${H}), made by ios/AppStore/screenshots.mjs on ${new Date().toISOString().slice(0, 10)}.\nUpload en/ to English (U.S.) and ru/ to Russian, in file order.\n`);
console.log(`done: ${out}`);
