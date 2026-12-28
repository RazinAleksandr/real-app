// Makes every file of the icons Real can wear from drawings.mjs:
//   node app/tools/app-icons/make.mjs [--preview <folder>]
// Needs Playwright in web/node_modules (Chromium draws the SVG). Commit what it writes:
//   web/public/app-icons/<id>.png           384 px on Apple's grid: Settings → App Icon, and the Mac's Dock (the app and
//                                           its Dock plugin read them from the bundled web UI)
//   app/Resources/app-icons/<id>.ico        Windows: 16 to 256 px, the small ones drawn for their size
//   ios/Real/Assets.xcassets/AppIcon-<Name> the iPhone's alternate icons: light, dark and tinted
//   ios/Real/Assets.xcassets/Icon-<Name>    their pictures in Settings
//   web/public/intros/app-icon.png, ios … Intro-app-icon   the picture of the "new feature" window: five of them
// Classic is the app's own icon: only its pictures for Settings are made, from app/Resources/AppIcon.png.
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { icons, small, squircle } from './drawings.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const at = (...p) => path.join(repo, ...p);
const { chromium } = createRequire(at('web', 'package.json'))('playwright');
const preview = process.argv.includes('--preview') && process.argv[process.argv.indexOf('--preview') + 1];
const browser = await chromium.launch();
const uri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const save = async (file, data) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
};

const free = await Promise.all(Array.from({ length: 4 }, () => browser.newPage()));
const waiting = [];
async function page(work) {
  const p = free.pop() || (await new Promise((r) => waiting.push(r)));
  try {
    return await work(p);
  } finally {
    if (waiting.length) waiting.shift()(p);
    else free.push(p);
  }
}

// One picture as RGBA and PNG. mac: on Apple's grid (824 of 1024) with the soft shadow Mac icons have.
const draw = (src, size, { round = true, mac = false, filter = 'none' } = {}) =>
  page(async (p) => {
    const tile = mac ? (size * 824) / 1024 : size;
    const off = (size - tile) / 2;
    const k = size / 1024;
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(
      `<body style="margin:0"><div style="${mac ? `filter:drop-shadow(0 ${12 * k}px ${14 * k}px rgba(0,0,0,.35))` : ''}">` +
        `<img src="${src}" style="position:absolute;left:${off}px;top:${off}px;width:${tile}px;height:${tile}px;filter:${filter};${round ? `clip-path:path('${squircle(tile)}')` : ''}"></div>`,
    );
    await p.evaluate(() => document.images[0].decode());
    return p.screenshot({ omitBackground: true });
  });

// ---- PNG: read what Chromium wrote; write it smaller (no alpha where there is none, grey as grey) -----------------

const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function pixels(png) {
  let pos = 8, w = 0, h = 0, ch = 4;
  const data = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos), type = png.toString('latin1', pos + 4, pos + 8), body = png.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); ch = body[9] === 2 ? 3 : 4; }
    if (type === 'IDAT') data.push(body);
    pos += len + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(data)), row = w * ch, out = Buffer.alloc(w * h * 4, 255);
  let prev = Buffer.alloc(row);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], line = Buffer.from(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)));
    for (let i = 0; i < row; i++) {
      const a = i >= ch ? line[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0, q = a + b - c;
      const [pa, pb, pc] = [Math.abs(q - a), Math.abs(q - b), Math.abs(q - c)];
      line[i] += f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
    }
    for (let x = 0; x < w; x++) for (let j = 0; j < ch; j++) out[(y * w + x) * 4 + j] = line[x * ch + j];
    prev = line;
  }
  return { w, h, rgba: out };
}
function pack(png, { opaque = false, grey = false } = {}) {
  const { w, h, rgba } = pixels(png), ch = grey ? 1 : opaque ? 3 : 4, row = w * ch;
  const src = Buffer.alloc(row * h);
  for (let i = 0; i < w * h; i++) for (let j = 0; j < ch; j++) src[i * ch + j] = rgba[i * 4 + j];
  const lines = [];
  for (let y = 0; y < h; y++) {
    let best = null;
    for (let f = 0; f < 5; f++) {
      const o = Buffer.alloc(row + 1);
      o[0] = f;
      let sum = 0;
      for (let i = 0; i < row; i++) {
        const a = i >= ch ? src[y * row + i - ch] : 0, b = y ? src[(y - 1) * row + i] : 0, c = i >= ch && y ? src[(y - 1) * row + i - ch] : 0;
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        const v = (src[y * row + i] - (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0)) & 255;
        o[i + 1] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (!best || sum < best.sum) best = { o, sum };
    }
    lines.push(best.o);
  }
  const chunk = (type, body) => {
    const b = Buffer.concat([Buffer.from(type, 'latin1'), body]), out = Buffer.alloc(b.length + 8);
    out.writeUInt32BE(body.length, 0); b.copy(out, 4); out.writeUInt32BE(crc(b), b.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = grey ? 0 : opaque ? 2 : 6;
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(lines), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Real.ico's shape (windows/icon.ps1): plain 32-bit bitmaps for the sizes .NET draws itself, PNG for the large ones.
function ico(frames) {
  const bodies = frames.map(([size, png]) => {
    if (size >= 64) return pack(png);
    const { rgba } = pixels(png), mask = Math.ceil(size / 32) * 4 * size, b = Buffer.alloc(40 + size * size * 4 + mask);
    b.writeUInt32LE(40, 0); b.writeInt32LE(size, 4); b.writeInt32LE(size * 2, 8); b.writeUInt16LE(1, 12); b.writeUInt16LE(32, 14); b.writeUInt32LE(size * size * 4 + mask, 20);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4, o = 40 + ((size - 1 - y) * size + x) * 4;
      b[o] = rgba[i + 2]; b[o + 1] = rgba[i + 1]; b[o + 2] = rgba[i]; b[o + 3] = rgba[i + 3];
    }
    return b;
  });
  const head = Buffer.alloc(6 + 16 * frames.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(frames.length, 4);
  let off = head.length;
  frames.forEach(([size], i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = size & 255; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(bodies[i].length, o + 8); head.writeUInt32LE(off, o + 12);
    off += bodies[i].length;
  });
  return Buffer.concat([head, ...bodies]);
}

// ---- the files ---------------------------------------------------------------------------------------------------

const xc = (...p) => at('ios', 'Real', 'Assets.xcassets', ...p);
const contents = (images) => JSON.stringify({ images, info: { author: 'xcode', version: 1 } }, null, 2) + '\n';

await Promise.all(icons.map(async (icon) => {
  const light = uri(icon.art('light')), dark = uri(icon.art('dark'));
  await save(xc(`Icon-${icon.name}.imageset`, 'icon.png'), pack(await draw(light, 336, { round: false }), { opaque: true }));
  await save(xc(`Icon-${icon.name}.imageset`, 'Contents.json'), contents([{ filename: 'icon.png', idiom: 'universal', scale: '3x' }, { idiom: 'universal', scale: '1x' }, { idiom: 'universal', scale: '2x' }]));
  if (icon.id === 'classic') {
    const own = `data:image/png;base64,${(await readFile(at('app', 'Resources', 'AppIcon.png'))).toString('base64')}`;
    await save(at('web', 'public', 'app-icons', 'classic.png'), pack(await draw(own, 384, { round: false })));
  } else {
    await save(at('web', 'public', 'app-icons', `${icon.id}.png`), pack(await draw(light, 384, { mac: true })));
    const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
    const frames = await Promise.all(sizes.map(async (n) => [n, await draw(n <= 32 ? uri(small(icon, n)) : light, n)]));
    await save(at('app', 'Resources', 'app-icons', `${icon.id}.ico`), ico(frames));
    const set = `AppIcon-${icon.name}.appiconset`;
    const same = icon.art('light') === icon.art('dark'); // one drawing for both
    await save(xc(set, 'light.png'), pack(await draw(light, 1024, { round: false }), { opaque: true }));
    if (!same) await save(xc(set, 'dark.png'), pack(await draw(dark, 1024, { round: false }), { opaque: true }));
    await save(xc(set, 'tinted.png'), pack(await draw(dark, 1024, { round: false, filter: 'grayscale(1)' }), { grey: true }));
    const entry = (filename, value) => ({ filename, idiom: 'universal', platform: 'ios', size: '1024x1024', ...(value && { appearances: [{ appearance: 'luminosity', value }] }) });
    await save(xc(set, 'Contents.json'), contents([entry('light.png'), ...(same ? [] : [entry('dark.png', 'dark')]), entry('tinted.png', 'tinted')]));
  }
  if (preview) for (const n of [16, 32, 60, 256]) await save(path.join(preview, icon.id, `${n}.png`), await draw(n <= 32 ? uri(small(icon, n)) : light, n));
}));

// The five most different ones, the middle one in front.
const fan = [['ink', -146, 84], ['pixel', 146, 84], ['neon', -82, 108], ['poster', 82, 108], ['keycap', 0, 148]];
const shown = await Promise.all(fan.map(async ([id, x, s]) => {
  const png = await draw(uri(icons.find((i) => i.id === id).art('light')), s * 3, { mac: true });
  return `<img src="data:image/png;base64,${png.toString('base64')}" style="position:absolute;width:${s}px;left:${200 + x - s / 2}px;top:${98 - s / 2}px">`;
}));
const wide = await browser.newPage({ viewport: { width: 400, height: 196 }, deviceScaleFactor: 3 });
await wide.setContent(`<body style="margin:0">${shown.join('')}`);
await wide.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
const intro = pack(await wide.screenshot({ omitBackground: true }));
await save(at('web', 'public', 'intros', 'app-icon.png'), intro);
await save(xc('Intro-app-icon.imageset', 'intro.png'), intro);
await save(xc('Intro-app-icon.imageset', 'Contents.json'), contents([{ filename: 'intro.png', idiom: 'universal', scale: '3x' }, { idiom: 'universal', scale: '1x' }, { idiom: 'universal', scale: '2x' }]));
await browser.close();
