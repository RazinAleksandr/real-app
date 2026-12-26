// Google Play pictures of Real for Android, from the fixture world: node android/play/screenshots.mjs [--out <dir>]
//   (default ~/.config/real/play: outside the repository, they are a build output)
//   <dir>/en, <dir>/ru   7 screenshots, 1080 × 1920, with captions
//   <dir>/feature-graphic.png (1024 × 500), <dir>/icon-512.png
// The screens are the phone page the app shows, in an emulated Pixel: the sample chats from web/dist, the pairing screen
// from the relay's build of the same page. First build both:
// cd web && npm run build && cd ../relay && npm run build
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDevRelay } from '../../server/test/dev-relay.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const at = process.argv.indexOf('--out');
const out = path.resolve(at > 0 ? process.argv[at + 1] : path.join(os.homedir(), '.config/real/play'));
const { chromium, devices } = createRequire(path.join(repo, 'web', 'package.json'))('playwright');
const W = 1080;
const H = 1920;

const tab = (name) => (p) => p.click(`.m-tabs button:has-text("${name}")`);
const chat = (view) => async (p) => {
  await p.locator('.m-row:has-text("aiops-mcp-tools")').first().click();
  await p.click(`.m-seg-btn:text-is("${view}")`);
};
// Each screen: how to get there in the fixture world, then its captions (as on the App Store, ios/AppStore).
const SHOTS = [
  { name: 'home', en: ['The chats waiting for you come first', 'Every agent’s chat, by Space and project.'],
    ru: ['Сначала чаты, которые ждут вас', 'Чаты всех агентов по Spaces и проектам.'] },
  { name: 'chat', go: chat('Chat'), en: ['The whole conversation', 'Read it and answer from where you are.'],
    ru: ['Вся переписка с агентом', 'Прочитайте и ответьте, где бы вы ни были.'] },
  { name: 'terminal', go: chat('Terminal'), en: ['Its own terminal', 'The same session that runs on your computer.'],
    ru: ['Свой терминал у каждого чата', 'Та же сессия, что идёт на компьютере.'] },
  { name: 'map', go: tab('Map'), en: ['All chats on one map', 'Blue is working, amber is waiting for you.'],
    ru: ['Все чаты на одной карте', 'Синий — работает, янтарный — ждёт вас.'] },
  { name: 'space', go: (p) => p.locator('button:has-text("Northwind"):has-text("projects"), [role=button]:has-text("Northwind"):has-text("projects")').first().click(), en: ['A Space for each part of your work', 'A company, a side project, personal things.'],
    ru: ['Space для каждой части работы', 'Компания, свой проект, личное.'] },
  { name: 'journal', go: tab('AJournal'), en: ['AJournal', 'Notes for you and your agents, by project.'],
    ru: ['AJournal', 'Заметки для вас и агентов, по проектам.'] },
  { name: 'pair', url: '/', en: ['Pair with a QR code', 'No account. End-to-end encrypted.'],
    ru: ['Сопряжение по QR-коду', 'Без аккаунта, со сквозным шифрованием.'] },
];

const relay = await startDevRelay({ staticDir: path.join(repo, 'relay', 'public') });
const sample = await startDevRelay({ staticDir: path.join(repo, 'web', 'dist') });
const browser = await chromium.launch();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const uri = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
const FONT = "-apple-system, 'SF Pro Display', Roboto, sans-serif";
try {
  for (const dir of ['en', 'ru']) mkdirSync(path.join(out, dir), { recursive: true });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const screens = await Promise.all(SHOTS.map(async (s) => {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 400, height: 660 }, deviceScaleFactor: 3, colorScheme: 'dark' });
    await ctx.addInitScript(() => { window.BarcodeDetector ||= class {}; }); // Android has it, the headless Chromium does not
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    await p.goto(s.url ? relay.url + s.url : sample.url + '/?fixtures=1');
    await p.waitForSelector(s.url ? '.pair-actions' : '.m-row');
    await s.go?.(p);
    await p.waitForTimeout(2000);
    // the page names its sample world next to the counts; the app never shows that word
    await p.evaluate(() => {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) if (/^( · )?fixtures$/.test(w.currentNode.data)) w.currentNode.data = '';
        else w.currentNode.data = w.currentNode.data.replace(/ · fixtures$/, '');
    });
    const png = await p.screenshot();
    await ctx.close();
    return uri(png);
  }));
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
      </style><body><h1>${esc(title)}</h1><p>${esc(line)}</p><img src="${screens[i]}"></body></html>`);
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
    <img class="s" src="${screens[0]}" style="left:470px;top:70px"><img class="s" src="${screens[1]}" style="left:728px;top:120px"></body>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.naturalWidth > 0));
  await page.screenshot({ path: path.join(out, 'feature-graphic.png') });
  copyFileSync(path.join(repo, 'web/public/icon-512.png'), path.join(out, 'icon-512.png'));
  console.log(`done: ${out}`);
} finally {
  await browser.close();
  await Promise.all([relay.close(), sample.close()]);
}
