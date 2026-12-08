// App Store "creative asset" (iOS 27): one universal 5244 × 2950 PNG, used as the product page header and the search
// result. Its key content stays in the safe area Apple gives: 1402 × 962 at (1921, 660): the phone with the Map, an
// agent's question as the app shows it, and chats by status (the demo's own, from Fixtures.swift).
// node ios/AppStore/artwork.mjs [--screen <png of the app, dark>] [--out <file>]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ios = path.resolve(import.meta.dirname, '..');
const screen = arg('--screen');
const out = arg('--out', 'header.png');
const W = 5244, H = 2950, SAFE = { x: 1921, y: 660, w: 1402, h: 962 };

// A seeded random, so the picture is the same each run.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const COLORS = ['#3b9bff', '#3b9bff', '#3ccf6e', '#3ccf6e', '#f5b83d', '#5b5d66', '#5b5d66'];

// The Map, as the app draws it: Spaces as regions, projects as blocks, chats as chips in their status colour.
function region(x, y, w, h) {
  let html = `<div class="region" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><i class="label" style="width:${120 + rnd() * 160}px"></i>`;
  const cols = Math.max(1, Math.round(w / 520));
  const bw = (w - 60 - (cols - 1) * 28) / cols;
  for (let c = 0; c < cols; c++) {
    const chips = 1 + Math.floor(rnd() * 4);
    const bh = 70 + chips * 66;
    html += `<div class="block" style="left:${30 + c * (bw + 28)}px;top:96px;width:${bw}px;height:${bh}px"><i class="label sm" style="width:${70 + rnd() * 90}px"></i>`;
    for (let k = 0; k < chips; k++) {
      const col = COLORS[Math.floor(rnd() * COLORS.length)];
      html += `<div class="chip" style="top:${64 + k * 66}px;--c:${col}"><b></b><i style="width:${40 + rnd() * 45}%"></i></div>`;
    }
    html += '</div>';
  }
  return html + '</div>';
}

let map = '';
const cell = { w: 760, h: 560 };
for (let gy = -1; gy * cell.h < H; gy++) {
  for (let gx = -1; gx * cell.w < W; gx++) {
    const x = gx * cell.w + (gy % 2 ? cell.w / 2 : 0) + rnd() * 60;
    const y = gy * cell.h + 120 + rnd() * 40;
    const cx = x + cell.w / 2, cy = y + cell.h / 2;
    // the phone's place stays clear
    if (Math.abs(cx - (SAFE.x + SAFE.w / 2)) < 700 && Math.abs(cy - (SAFE.y + SAFE.h / 2)) < 700) continue;
    map += region(x, y, cell.w - 70, 180 + Math.floor(rnd() * 3) * 120);
  }
}

const phoneH = SAFE.h - 10, phoneW = Math.round(phoneH * 1320 / 2868) + 24;
const img = screen ? `<img src="data:image/png;base64,${readFileSync(screen).toString('base64')}">` : '';
const require = createRequire(path.join(ios, '..', 'web', 'package.json'));
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.setContent(`<!doctype html><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box }
  body { width: ${W}px; height: ${H}px; overflow: hidden; background: #0b0b0d; position: relative }
  .map { position: absolute; inset: 0;
    -webkit-mask-image: radial-gradient(ellipse 52% 62% at ${SAFE.x + SAFE.w / 2}px ${SAFE.y + SAFE.h / 2}px, rgba(0,0,0,.95) 30%, rgba(0,0,0,.35) 70%, transparent 100%) }
  .region { position: absolute; border-radius: 44px; background: rgba(255,255,255,.035); border: 3px solid rgba(255,255,255,.07) }
  .block { position: absolute; border-radius: 28px; background: rgba(255,255,255,.04); border: 2px solid rgba(255,255,255,.06) }
  .label { position: absolute; left: 36px; top: 34px; height: 22px; border-radius: 11px; background: rgba(255,255,255,.16) }
  .label.sm { left: 24px; top: 24px; height: 16px; background: rgba(255,255,255,.12) }
  .chip { position: absolute; left: 20px; right: 20px; height: 50px; border-radius: 25px; display: flex; align-items: center; gap: 14px;
    padding: 0 18px; background: color-mix(in srgb, var(--c) 16%, transparent); border: 2px solid color-mix(in srgb, var(--c) 45%, transparent) }
  .chip b { width: 16px; height: 16px; border-radius: 50%; background: var(--c); box-shadow: 0 0 18px var(--c) }
  .chip i { height: 12px; border-radius: 6px; background: rgba(255,255,255,.25) }
  .phone { position: absolute; left: ${SAFE.x + (SAFE.w - phoneW) / 2}px; top: ${SAFE.y + 5}px; width: ${phoneW}px; height: ${phoneH}px;
    border-radius: 64px; background: #1c1c1f; padding: 12px; box-shadow: 0 0 0 2px #3a3a3f, 0 60px 160px rgba(0,0,0,.8) }
  .card { position: absolute; width: 440px; border-radius: 40px; padding: 34px 34px 30px; background: #16181d;
    box-shadow: 0 0 0 2px rgba(255,255,255,.09), 0 40px 120px rgba(0,0,0,.75); color: #f2f4f7;
    font: 500 26px/1.3 -apple-system, 'SF Pro Text', sans-serif }
  .card h6 { font: 700 20px/1 -apple-system, sans-serif; letter-spacing: 1.5px; color: #f5b83d; margin-bottom: 16px }
  .card p { font-weight: 600; font-size: 29px; line-height: 1.28; margin-bottom: 22px }
  .opt { border-radius: 22px; background: rgba(255,255,255,.06); padding: 18px 22px; margin-top: 12px; display: flex; gap: 16px; align-items: center }
  .opt.on { background: #3b9bff; color: #fff }
  .opt em { font-style: normal; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; font-size: 20px;
    background: rgba(255,255,255,.12) }
  .row { display: flex; align-items: center; gap: 18px; padding: 16px 0; border-top: 2px solid rgba(255,255,255,.06) }
  .row:first-of-type { border-top: 0 }
  .row b { width: 20px; height: 20px; border-radius: 50%; background: var(--c); box-shadow: 0 0 22px var(--c) }
  .row span { flex: 1; font-weight: 600 } .row small { color: var(--c); font-size: 22px; font-weight: 600 }
  .phone img { display: block; width: 100%; height: 100%; object-fit: cover; border-radius: 52px }
</style><body><div class="map">${map}</div><div class="phone">${img}</div>
<div class="card" style="left:${SAFE.x}px;top:${SAFE.y + 170}px">
  <h6>RECOVERY</h6><p>What should happen when someone loses their only passkey?</p>
  <div class="opt on"><em>1</em>Fall back to password</div><div class="opt"><em>2</em>Email a one-time link</div>
</div>
<div class="card" style="left:${SAFE.x + SAFE.w - 440}px;top:${SAFE.y + 300}px">
  <div class="row" style="--c:#3b9bff"><b></b><span>billing-retries</span><small>Working</small></div>
  <div class="row" style="--c:#f5b83d"><b></b><span>atlas-passkeys</span><small>Needs you</small></div>
  <div class="row" style="--c:#3ccf6e"><b></b><span>eval-harness</span><small>Open</small></div>
</div></body>`);
if (screen) await page.waitForFunction(() => document.querySelector('img').naturalWidth > 0);
await page.screenshot({ path: out });
await browser.close();
console.log(out);
