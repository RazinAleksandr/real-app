// Builds the web UI for the YC cut (record.mjs --cut yc) into demo/out/yc-live/, as site/tools/live-app.mjs builds the
// website's live copy, with two differences: the sample world is yc-world.mjs's larger one, and the page gets
// window.__promo (the store's actions and the API), so the stage can open a board, AJournal or a chat directly.
//   node demo/promo/yc-live.mjs
// It builds this checkout's web/ (it needs web/node_modules; a worktree may link real-deploy's, and the link it makes
// for the build it removes again). Nothing in web/ changes.
import { readFile, writeFile, copyFile, lstat, symlink, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patch } from './yc-world.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const web = path.join(root, 'web');
const out = path.join(root, 'demo', 'out', 'yc-live');
const log = (...a) => console.log('[yc-live]', ...a);

const nm = path.join(web, 'node_modules');
let linked = false;
if (!existsSync(nm)) {
  const deploy = path.resolve(root, '..', 'real-deploy', 'web', 'node_modules');
  if (!existsSync(deploy)) throw new Error('web/node_modules is missing (and there is no real-deploy/web/node_modules to link)');
  await symlink(path.relative(web, deploy), nm);
  linked = true;
}
try {
  const req = createRequire(path.join(web, 'package.json'));
  const { build } = await import(pathToFileURL(req.resolve('vite')).href);
  const hooks = "\nimport * as __S from './state.js';\nimport { api as __api } from './api.js';\nglobalThis.__promo = { S: __S, api: __api };\n";
  const world = {
    name: 'yc-world',
    enforce: 'pre',
    transform(code, id) {
      if (/\/web\/src\/fixtures\.js$/.test(id)) return patch(code);
      if (/\/web\/src\/main\.jsx$/.test(id)) return code + hooks;
      return null;
    },
  };
  await build({
    root: web,
    configFile: path.join(web, 'vite.config.js'),
    base: './',
    publicDir: false,
    logLevel: 'warn',
    plugins: [world],
    build: { outDir: out, emptyOutDir: true, reportCompressedSize: false, cssCodeSplit: false },
  });
} finally {
  if (linked && (await lstat(nm)).isSymbolicLink()) await unlink(nm);
}
await copyFile(path.join(web, 'public', 'icon.svg'), path.join(out, 'icon.svg'));

// the website copy's shim (sample data only, its own storage, quiet focus) and its CSS, taken from its built page
const site = await readFile(path.join(root, 'site', 'static', 'live', 'index.html'), 'utf8');
const shim = /\s*<script>\(function shim[\s\S]*?<\/script>\n\s*<style>[\s\S]*?<\/style>/.exec(site);
if (!shim) throw new Error('yc-live: site/static/live/index.html has no shim to take');
// the video's phone (?stage=phone) is a phone: fingers, no mouse, so the app takes its phone page (state.js layoutOf);
// ?dpr=N: the Map's canvas drawn sharper than the screen needs, for a camera that comes close to it
const finger = `<script>if (/[?&]stage=phone/.test(location.search)) { var mm = window.matchMedia.bind(window); window.matchMedia = function (q) {
  if (!/pointer:\\s*coarse|hover:\\s*none/.test(q)) return mm(q);
  return { matches: true, media: q, onchange: null, addEventListener: function () {}, removeEventListener: function () {}, addListener: function () {}, removeListener: function () {}, dispatchEvent: function () { return false; } };
}; }
var dpr = Number((/[?&]dpr=([\\d.]+)/.exec(location.search) || [])[1]);
if (dpr) Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: function () { return dpr; } });</script>`;
const index = path.join(out, 'index.html');
let html = await readFile(index, 'utf8');
html = html
  .replace(/^\s*<link rel="(manifest|apple-touch-icon)"[^>]*>\n/gm, '')
  .replace(/^(\s*)(<script type="module")/m, `${shim[0]}\n$1${finger}\n$1$2`);
if (!html.includes('<script>(function shim')) throw new Error('yc-live: index.html changed shape: the shim was not added');
await writeFile(index, html);
log(`built ${path.relative(root, out)} from web/ with the YC world`);
