// App Store screenshots of Real for iPhone, 6.9" (1320 × 2868), from the fixture world: node ios/AppStore/screenshots.mjs
//   --out <dir>    where they go (default ~/.config/real/appstore/screenshots): outside the repository, they are a build
//                  output. <dir>/raw/ keeps the plain screens (the website takes its iPhone pictures from there).
//   --lang en|ru   the captions' language (default: both)
//   --skip-build   use the debug build that is already in ios/DerivedData
//   --skip-shots   only put the captions on the screens already in <dir>/raw
// One simulator (iPhone 17 Pro Max), shut down at the end if this script booted it. The captions tell one story, in
// the app's own order: pair → Spaces → a chat → the Map → the Journal (ios/AppStore/README.md).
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

// Each screen: launch arguments of the debug build (ios/README.md), seconds to settle, the step of the story, captions.
const STEPS = { en: ['Pair', 'Spaces', 'Chat', 'Map', 'Journal'], ru: ['Сопряжение', 'Spaces', 'Чат', 'Map', 'Journal'] };
const SHOTS = [
  { name: 'pair', args: [], wait: 3, step: 0,
    en: ['Pair with your Mac', 'Scan the code in Real → Remote. No account, no sign-up.'],
    ru: ['Сопряжение с Mac', 'Отсканируйте код в Real → Remote. Без аккаунта и регистрации.'] },
  { name: 'home', args: ['-RealFixtures', 'YES'], wait: 3, step: 1,
    en: ['What needs you, then your Spaces', 'Work, side projects, personal: each Space with its own account.'],
    ru: ['Что ждёт вас, потом ваши Spaces', 'Работа, свои проекты, личное: у каждого Space свой аккаунт.'] },
  { name: 'space', args: ['-RealFixtures', 'YES', '-RealRoute', 'space:northwind'], wait: 3, step: 1,
    en: ['A Space: its projects and their chats', 'The order you set up on the Mac, not a feed of sessions.'],
    ru: ['Space: проекты и их чаты', 'Порядок, как на Mac, а не лента сессий.'] },
  { name: 'chat', args: ['-RealFixtures', 'YES', '-RealOpen', 'a1', '-chatMode', 'chat'], wait: 4, step: 2,
    en: ['Answer an agent’s question with one tap', 'The transcript, tool steps folded, the question as buttons.'],
    ru: ['Ответ на вопрос агента одним касанием', 'Переписка, шаги свёрнуты, вопрос — кнопками.'] },
  { name: 'terminal', args: ['-RealFixtures', 'YES', '-RealOpen', 'a1', '-chatMode', 'terminal'], wait: 6, step: 2,
    en: ['The same session as on your Mac', 'Its terminal, with Esc, arrows, Tab and Ctrl-C one tap away.'],
    ru: ['Та же сессия, что на Mac', 'Её терминал, а Esc, стрелки, Tab и Ctrl-C — в одно касание.'] },
  { name: 'map', args: ['-RealFixtures', 'YES', '-RealTab', 'map'], wait: 4, step: 3,
    en: ['Every chat on one Map', 'Spaces as regions, projects as blocks, chats by status.'],
    ru: ['Все чаты на одной карте', 'Spaces — области, проекты — блоки, чаты по статусу.'] },
  { name: 'journal', args: ['-RealFixtures', 'YES', '-RealTab', 'journal'], wait: 3, step: 4,
    en: ['A Journal of what you learned', 'Notes by Space and project, filed by Auto on the Mac.'],
    ru: ['Journal: что вы узнали и решили', 'Заметки по Spaces и проектам, Auto на Mac раскладывает их сам.'] },
  { name: 'notes', args: ['-RealFixtures', 'YES', '-RealTab', 'journal', '-RealRoute', 'journal:all'], wait: 4, step: 4,
    en: ['Notes with photos and voice memos', 'Written without the Mac, a note waits here and goes over later.'],
    ru: ['Заметки с фото и голосовыми', 'Заметка, написанная без Mac, ждёт здесь и уйдёт потом.'] },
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

// 2. the simulator: light appearance, the status bar Apple's own screenshots use
const devices = JSON.parse(simctl('list', 'devices', 'available', '-j')).devices;
const device = Object.values(devices).flat().find((d) => d.name === DEVICE);
if (!device) throw new Error(`no ${DEVICE} simulator: install the iOS 26 runtime in Xcode → Settings → Components`);
const udid = device.udid;
const booted = device.state === 'Booted';
if (!booted) simctl('boot', udid);
run('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'ignore' });
simctl('ui', udid, 'appearance', 'light');
simctl('status_bar', udid, 'override', '--time', '9:41', '--dataNetwork', 'wifi', '--wifiMode', 'active', '--wifiBars', '3',
  '--cellularMode', 'active', '--cellularBars', '4', '--batteryState', 'charged', '--batteryLevel', '100');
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

// 4. the captions: one light page per screen, the story's steps across the top, the screen in a plain phone outline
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
    const steps = STEPS[lang].map((t, j) => `<li class="${j === s.step ? 'on' : j < s.step ? 'past' : ''}"><b>${j + 1}</b>${esc(t)}</li>`).join('');
    await page.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
      * { margin: 0; box-sizing: border-box }
      body { width: ${W}px; height: ${H}px; overflow: hidden; background: #f1efea; color: #16181d;
        font-family: -apple-system, 'SF Pro Display', 'Helvetica Neue', sans-serif; padding: 132px 110px 0; }
      ol { display: flex; gap: 14px; list-style: none; font: 600 34px/1 -apple-system, sans-serif; color: #9b9a95 }
      li { display: flex; align-items: center; gap: 12px; padding: 14px 24px 14px 14px; border-radius: 40px }
      li b { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; border: 2.5px solid currentColor; font-size: 24px }
      li.past { color: #5f6168 }
      li.on { color: #fff; background: #16181d }
      li.on b { border-color: #fff }
      h1 { margin-top: 84px; font-size: 92px; line-height: 1.04; letter-spacing: -2px; font-weight: 700 }
      p { margin-top: 26px; font-size: 44px; line-height: 1.3; color: #55575e; max-width: 1060px }
      .phone { position: absolute; left: 50%; top: ${lang === 'ru' ? 760 : 740}px; width: 1000px; transform: translateX(-50%);
        border: 22px solid #16181d; border-radius: 132px; overflow: hidden; box-shadow: 0 40px 90px rgba(22,24,29,.18); background: #16181d }
      .phone img { display: block; width: 100%; border-radius: 110px }
    </style><body><ol>${steps}</ol><h1>${esc(title)}</h1><p>${esc(line)}</p><div class="phone"><img src="${img}"></div></body></html>`);
    await page.waitForFunction(() => document.querySelector('img').naturalWidth > 0);
    const file = path.join(dir, `${n}-${s.name}.png`);
    await page.screenshot({ path: file });
    console.log(lang, path.basename(file));
  }
}
await browser.close();
writeFileSync(path.join(out, 'README.txt'), `Real for iPhone, App Store screenshots (6.9", ${W}×${H}), made by ios/AppStore/screenshots.mjs on ${new Date().toISOString().slice(0, 10)}.\nUpload en/ to English (U.S.) and ru/ to Russian, in file order.\n`);
console.log(`done: ${out}`);
