// Google Play pictures of Real for Android, from the app's own demo: node android/play/screenshots.mjs [--out <dir>]
//   (default ~/.config/real/play: outside the repository, they are a build output)
//   <dir>/en, <dir>/ru   7 screenshots, 1080 × 1920, with captions
//   <dir>/feature-graphic.png (1024 × 500), <dir>/icon-512.png
// The screens are the debug build's on a running emulator (`adb`; ANDROID_SERIAL chooses it), installed before:
//   cd android && ./gradlew installDebug
// It clears the debug app's data, and puts the emulator's screen size and status bar back when it ends.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const at = process.argv.indexOf('--out');
const out = path.resolve(at > 0 ? process.argv[at + 1] : path.join(os.homedir(), '.config/real/play'));
const { chromium } = createRequire(path.join(repo, 'web', 'package.json'))('playwright');
const W = 1080;
const H = 1920;
const APP = 'local.real.phone';

const sdk = process.env.ANDROID_HOME || path.join(os.homedir(), 'Library/Android/sdk');
const adb = (...args) => execFileSync(path.join(sdk, 'platform-tools', 'adb'), args, { maxBuffer: 1 << 26, timeout: 60_000 });
const sh = (...args) => adb('shell', ...args).toString();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Never a phone with someone's own pairing on it.
if (!sh('getprop', 'ro.kernel.qemu').trim().startsWith('1')) throw new Error('This is not an emulator: choose one with ANDROID_SERIAL.');

/** The middle of the first element whose text starts so. */
function tap(text) {
  sh('uiautomator', 'dump', '/sdcard/real-ui.xml');
  const xml = sh('cat', '/sdcard/real-ui.xml');
  const node = [...xml.matchAll(/text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].filter((m) => m[1].startsWith(text)).pop();
  if (!node) throw new Error(`"${text}" is not on the screen`);
  const [l, t, r, b] = node.slice(2).map(Number);
  sh('input', 'tap', `${(l + r) >> 1}`, `${(t + b) >> 1}`);
}

// Each screen: what the debug build starts with (MainActivity.debug), then its captions (as on the App Store, ios/AppStore).
const SHOTS = [
  { name: 'home', start: [], en: ['The chats waiting for you come first', 'Every agent’s chat, by Space and project.'],
    ru: ['Сначала чаты, которые ждут вас', 'Чаты всех агентов по Spaces и проектам.'] },
  { name: 'chat', start: ['--es', 'open', 'a1', '--es', 'mode', 'chat'], en: ['The whole conversation', 'Read it and answer from where you are.'],
    ru: ['Вся переписка с агентом', 'Прочитайте и ответьте, где бы вы ни были.'] },
  { name: 'terminal', start: ['--es', 'open', 'a1', '--es', 'mode', 'terminal'], en: ['Its own terminal', 'The same session that runs on your computer.'],
    ru: ['Свой терминал у каждого чата', 'Та же сессия, что идёт на компьютере.'] },
  { name: 'map', start: ['--es', 'tab', 'MAP'], en: ['All chats on one map', 'Blue is working, amber is waiting for you.'],
    ru: ['Все чаты на одной карте', 'Синий — работает, янтарный — ждёт вас.'] },
  { name: 'space', start: [], scroll: true, tap: 'Northwind', en: ['A Space for each part of your work', 'A company, a side project, personal things.'],
    ru: ['Space для каждой части работы', 'Компания, свой проект, личное.'] },
  { name: 'journal', start: ['--es', 'tab', 'JOURNAL'], en: ['AJournal', 'Notes for you and your agents, by project.'],
    ru: ['AJournal', 'Заметки для вас и агентов, по проектам.'] },
  { name: 'pair', pair: true, en: ['Pair with a QR code', 'No account. End-to-end encrypted.'],
    ru: ['Сопряжение по QR-коду', 'Без аккаунта, со сквозным шифрованием.'] },
];

const browser = await chromium.launch();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const uri = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
const FONT = "-apple-system, 'SF Pro Display', Roboto, sans-serif";
try {
  for (const dir of ['en', 'ru']) mkdirSync(path.join(out, dir), { recursive: true });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  // a short screen, so that the whole of it, the tabs too, stands under the caption
  sh('wm', 'size', '1080x1782');
  sh('settings', 'put', 'global', 'sysui_demo_allowed', '1');
  sh('pm', 'clear', APP);
  // the second start is the plain first screen: after an update the first one asks for the camera
  sh('am', 'start', '-W', '-n', `${APP}/.MainActivity`);
  await wait(2000);
  const screens = {};
  for (const s of [...SHOTS].sort((x, y) => !!y.pair - !!x.pair)) { // pairing first, before the demo
    sh('am', 'force-stop', APP);
    sh('am', 'start', '-W', '-n', `${APP}/.MainActivity`, '--es', 'theme', 'DARK', ...(s.pair ? [] : ['--ez', 'demo', 'true', ...s.start]));
    await wait(3000);
    for (const c of ['enter', 'clock -e hhmm 0941', 'battery -e level 100 -e plugged false', 'network -e wifi show -e level 4 -e fully true', 'network -e mobile hide', 'notifications -e visible false'])
      sh('am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', ...c.split(' '));
    await wait(1000);
    if (s.scroll) { sh('input', 'swipe', '540', '1400', '540', '200', '300'); sh('input', 'swipe', '540', '1400', '540', '200', '300'); await wait(1500); }
    if (s.tap) { tap(s.tap); await wait(1500); }
    screens[s.name] = uri(adb('exec-out', 'screencap', '-p'));
  }
  for (const lang of ['en', 'ru']) {
    for (const [i, s] of SHOTS.entries()) {
      const [title, line] = s[lang];
      await page.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
        * { margin: 0; box-sizing: border-box }
        body { width: ${W}px; height: ${H}px; overflow: hidden; padding: 96px 80px 0; font-family: ${FONT}; color: #f2f4f7;
          background: linear-gradient(#0f1115, #0a0b0e 60%) }
        h1 { font-size: 76px; line-height: 1.06; letter-spacing: -1.8px; font-weight: 700; text-wrap: balance }
        p { margin-top: 22px; font-size: 38px; line-height: 1.3; color: #9aa3ae; text-wrap: pretty }
        img { position: absolute; left: 50%; top: 440px; width: 880px; transform: translateX(-50%); border-radius: 64px;
          border: 14px solid #1d1d21; box-shadow: 0 0 0 2px #38383e, 0 40px 110px rgba(0,0,0,.7) }
      </style><body><h1>${esc(title)}</h1><p>${esc(line)}</p><img src="${screens[s.name]}"></body></html>`);
      await page.waitForFunction(() => document.querySelector('img').naturalWidth > 0);
      await page.screenshot({ path: path.join(out, lang, `${i + 1}-${s.name}.png`) });
    }
  }
  // the feature graphic: opaque, nothing important near its edges, no words but the name
  await page.setViewportSize({ width: 1024, height: 500 });
  const icon = readFileSync(path.join(repo, 'web/public/icon-512.png'));
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    * { margin: 0; box-sizing: border-box }
    body { width: 1024px; height: 500px; overflow: hidden; font-family: ${FONT}; color: #f2f4f7; background: linear-gradient(#14161b, #0a0b0e) }
    .mark { position: absolute; left: 88px; top: 150px; width: 104px; border-radius: 24px }
    h1 { position: absolute; left: 84px; top: 272px; font-size: 76px; letter-spacing: -2px; line-height: 1 }
    .s { position: absolute; width: 236px; border-radius: 26px; border: 6px solid #1d1d21; box-shadow: 0 0 0 1px #38383e, 0 24px 60px rgba(0,0,0,.7) }
  </style><body><img class="mark" src="${uri(icon)}"><h1>Real</h1>
    <img class="s" src="${screens.home}" style="left:470px;top:70px"><img class="s" src="${screens.chat}" style="left:728px;top:120px"></body>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.naturalWidth > 0));
  await page.screenshot({ path: path.join(out, 'feature-graphic.png') });
  copyFileSync(path.join(repo, 'web/public/icon-512.png'), path.join(out, 'icon-512.png'));
  console.log(`done: ${out}`);
} finally {
  await browser.close();
  sh('am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'exit');
  sh('wm', 'size', 'reset');
}
