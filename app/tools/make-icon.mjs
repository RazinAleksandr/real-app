// Makes every picture of Real's icon from app/Resources/AppIcon.svg (the master: a glass orb with an R, on a dark tile):
//   node app/tools/make-icon.mjs
// Needs Playwright in web/node_modules (Chromium draws the SVG). Commit what it writes:
//   app/Resources/AppIcon.png               1024 px on Apple's grid (the tile 824 px with a shadow): the Mac's Real.icns
//   app/Resources/small/mac-<16|32>.png     the same grid at 16 and 32 px, drawn for the size (app/build.sh)
//   app/Resources/small/tile-<n>.png        the tile alone at 16, 20, 24, 30 and 32 px, drawn for the size (windows/icon.ps1)
//   ios/Real/Assets.xcassets/…              AppIcon 1024 and Mark 384: a full square, opaque (iOS rounds it)
//   web/public/                             icon.svg, icon-192/512.png, apple-touch-icon.png
//   site/static/                            icon.svg, live/icon.svg, favicon.ico, apple-touch-icon.png, media/app-icon-512.png
//   demo/assets/app-icon.png                the demo video's and the READMEs' cards' icon
// "Drawn for the size": at 32 px and below the orb is larger, its highlight is gone and the R's edges sit on whole pixels,
// so the letter stays readable in a tab, a list or the taskbar.
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const at = (...p) => path.join(repo, ...p);
const { chromium } = createRequire(at('web', 'package.json'))('playwright');

const master = (await readFile(at('app', 'Resources', 'AppIcon.svg'), 'utf8')).replace(/^<!--.*?-->\s*/s, '');
const defs = master.match(/<defs>.*<\/defs>/s)[0];
// The full square for iOS: the same picture without the tile's corners.
const square = master.replace(' rx="23"', '');

// The R of the master (its own units: x 25 to 73, y 22 to 78), with the top, the stem's left edge and the size on whole
// pixels of a tile `size` px wide; a little low in the orb, as in the master.
const R = 'M25 22H54a17 17 0 0 1 7 32.5L73 78H57L47 56H41V78H25ZM41 30v17h12a8.5 8.5 0 0 0 0-17Z';
function small(size) {
  const u = 100 / size;
  const h = Math.round(size * 0.4375), w = Math.round((h * 48) / 56);
  const top = Math.floor((size - h) / 2 + 0.5), left = Math.floor((size - w) / 2 + 0.5);
  const t = `translate(${left * u} ${top * u}) scale(${(w * u) / 48} ${(h * u) / 56}) translate(-25 -22)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${defs}<rect width="100" height="100" rx="23" fill="url(#bg)"/>` +
    `<circle cx="50" cy="50" r="42" fill="url(#orb)"/><circle cx="50" cy="50" r="42" fill="url(#shade)"/>` +
    `<path fill-rule="evenodd" d="${R}" fill="#11141A" transform="${t}"/></svg>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const uri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

// One picture: the SVG as a `tile` px square in a `canvas` px one; on Apple's grid (`mac`) with the shadow and the thin
// light edge the Mac icon has, so the dark tile stands off a dark Dock. Transparent around the tile, unless `opaque`.
async function draw(file, svg, { canvas, tile = canvas, mac = false, opaque = false }) {
  const k = canvas / 1024, off = (canvas - tile) / 2;
  const shadow = mac && canvas >= 64 ? `filter:drop-shadow(0 ${12 * k}px ${28 * k}px rgba(0,0,0,.35))` : '';
  const edge = mac && canvas >= 64
    ? `<div style="position:absolute;left:${off}px;top:${off}px;width:${tile}px;height:${tile}px;border-radius:${tile * 0.23}px;box-shadow:inset 0 0 0 ${3 * k}px rgba(255,255,255,.09)"></div>` : '';
  await page.setViewportSize({ width: canvas, height: canvas });
  await page.setContent(`<html><body style="margin:0;background:${opaque ? '#000' : 'transparent'}">` +
    `<img src="${uri(svg)}" style="position:absolute;left:${off}px;top:${off}px;width:${tile}px;height:${tile}px;${shadow}">${edge}</body></html>`);
  await page.evaluate(() => document.images[0].decode());
  const png = await page.screenshot({ omitBackground: !opaque, clip: { x: 0, y: 0, width: canvas, height: canvas } });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, png);
  return png;
}

// A .ico of PNG frames (Windows Vista and later, every browser).
function ico(frames) {
  const head = Buffer.alloc(6 + 16 * frames.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(frames.length, 4);
  let offset = head.length;
  frames.forEach(([size, png], i) => {
    const e = 6 + 16 * i;
    head[e] = size % 256; head[e + 1] = size % 256;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...frames.map((f) => f[1])]);
}

try {
  const grid = (size) => ({ canvas: size, tile: Math.round((size * 824) / 1024), mac: true });
  await draw(at('app', 'Resources', 'AppIcon.png'), master, grid(1024));
  await copyFile(at('app', 'Resources', 'AppIcon.png'), at('demo', 'assets', 'app-icon.png'));
  // Apple's grid at 16 and 32 px: the tile 14 and 26 px, so its edges are whole pixels.
  await draw(at('app', 'Resources', 'small', 'mac-16.png'), small(14), { canvas: 16, tile: 14, mac: true });
  await draw(at('app', 'Resources', 'small', 'mac-32.png'), small(26), { canvas: 32, tile: 26, mac: true });
  const tiles = {};
  for (const size of [16, 20, 24, 30, 32]) tiles[size] = await draw(at('app', 'Resources', 'small', `tile-${size}.png`), small(size), { canvas: size });

  await draw(at('ios', 'Real', 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon.png'), square, { canvas: 1024, opaque: true });
  await draw(at('ios', 'Real', 'Assets.xcassets', 'Mark.imageset', 'Mark.png'), square, { canvas: 384, opaque: true });

  for (const dir of [at('web', 'public'), at('site', 'static'), at('site', 'static', 'live')]) await writeFile(path.join(dir, 'icon.svg'), `${master.trim()}\n`);
  for (const size of [192, 512]) await draw(at('web', 'public', `icon-${size}.png`), master, grid(size));
  await copyFile(at('web', 'public', 'icon-512.png'), at('site', 'static', 'media', 'app-icon-512.png'));
  await draw(at('web', 'public', 'apple-touch-icon.png'), square, { canvas: 180, opaque: true });
  await copyFile(at('web', 'public', 'apple-touch-icon.png'), at('site', 'static', 'apple-touch-icon.png'));
  const f48 = await draw(at('site', '.icon-48.png'), master, { canvas: 48 });
  await writeFile(at('site', 'static', 'favicon.ico'), ico([[16, tiles[16]], [32, tiles[32]], [48, f48]]));
  await rm(at('site', '.icon-48.png'));
  console.log('[icon] done');
} finally {
  await browser.close();
}
