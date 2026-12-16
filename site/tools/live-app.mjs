// The page's live windows: the real web UI (web/) on its sample data (the `?fixtures=1&demo=simple` world: Acme, Side
// project, Personal), built for the static site as site/static/live/ and shown on the home page in same-origin iframes.
//   node site/tools/live-app.mjs [--web <web folder>]   → rebuilds site/static/live/ and its README.md, prints its size
// What is in static/live/ is committed: GitHub builds the site without web/node_modules, and main's web/ may be older
// than what the page shows. --web takes another checkout's web/ (with its node_modules), as make-media.mjs does.
// What ships: index.html (the app itself), stage.html (its pieces, src/home/stage/), assets/ (the JS and CSS Vite
// makes), icon.svg and driver.js. Not shipped: the video guide (web/public/demo, 16 MB), the service worker, the web
// app manifest and the home-screen icons.
// index.html gets a small inline script (shim() below) that keeps this copy on its sample data, starts it fresh on every
// load, refuses service workers and permission prompts, and hides the developer markers of the fixture world.
import { readFile, writeFile, copyFile, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// The sample world counts in minutes (H = 60), and its limits' reset times need milliseconds: without this every account
// on the Usage page "resets now". Goes when web/src/fixtures.js has it right.
const hours = {
  name: 'sample-reset-times',
  transform: (code, id) => (/\/fixtures\.js$/.test(id) ? code.replace(/(resetsAt: now \+ [\d.]+) \* H\b/g, '$1 * 3600e3') : null),
};
const at = process.argv.indexOf('--web');
const web = path.resolve(at > 0 ? process.argv[at + 1] : path.join(here, '..', '..', 'web'));
const log = (...a) => console.log('[live]', ...a);

// Runs in the iframe's <head>, after the app's own theme script and before the app's modules (which are deferred).
// URL parameters: theme=dark|light (default: the system's), view=map|home (the first screen, default map),
// demo=<world> (default simple; any other value is the larger fixture world: Northwind, Research, Personal).
function shim() {
  var q = new URLSearchParams(location.search);
  // Only ever the built-in sample data: with fixtures=1 the app never asks a server (no /api, no WebSocket).
  if (q.get('fixtures') !== '1' || !q.has('demo')) {
    q.set('fixtures', '1');
    if (!q.has('demo')) q.set('demo', 'simple');
    history.replaceState(null, '', location.pathname + '?' + q + location.hash);
  }
  var theme = q.get('theme');
  if (theme !== 'dark' && theme !== 'light') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try {
    // Each copy has its own storage, in memory: fresh on every load, nothing left on this origin, and several copies on
    // one page don't read or clear each other's tabs.
    var kept = new Map();
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      getItem: function (k) { return kept.has(String(k)) ? kept.get(String(k)) : null; },
      setItem: function (k, v) { kept.set(String(k), String(v)); },
      removeItem: function (k) { kept.delete(String(k)); },
      clear: function () { kept.clear(); },
      key: function (i) { return Array.from(kept.keys())[i] || null; },
      get length() { return kept.size; },
    } });
    localStorage.setItem('orbit.theme', JSON.stringify(theme));
    if ((q.get('view') || 'map') === 'map') localStorage.setItem('orbit.groups@home', JSON.stringify([{ tabs: ['map'], active: 'map' }]));
  } catch (e) { /* storage off: the app starts on its defaults */ }
  // In a page's iframe the app's own focus and scrollIntoView would move that page and take the visitor's keyboard:
  // focus waits until the page says the visitor is inside (window.__liveQuiet = false), and scrolling stays in the app's
  // own lists. This runs before the app, which scrolls its active tab into view as it starts.
  if (window.parent !== window) {
    window.__liveQuiet = true;
    // Safari stops animation frames in an iframe that is off the screen, and the app needs them to start and to draw
    // the Map: it takes the page's own.
    window.requestAnimationFrame = function (fn) { return window.parent.requestAnimationFrame(function () { fn(performance.now()); }); };
    window.cancelAnimationFrame = function (id) { window.parent.cancelAnimationFrame(id); };
    // os=mac: the copy in the Mac frame has a Mac's keys on every visitor's computer
    if (q.get('os') === 'mac') Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: function () { return 'MacIntel'; } });
    var focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function () {
      if (!window.__liveQuiet) focus.call(this, { preventScroll: true });
    };
    Element.prototype.scrollIntoView = function (o) {
      var block = o === false ? 'end' : (o && o.block) || 'start';
      for (var p = this.parentElement; p; p = p.parentElement) {
        var cs = getComputedStyle(p);
        var tall = p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(cs.overflowY);
        var wide = p.scrollWidth > p.clientWidth + 1 && /auto|scroll/.test(cs.overflowX);
        if (!tall && !wide) continue;
        var a = this.getBoundingClientRect(), b = p.getBoundingClientRect();
        var up = a.top - b.top, down = a.bottom - b.bottom, left = a.left - b.left, right = a.right - b.right;
        if (tall) p.scrollTop += block === 'start' ? up : block === 'end' ? down : block === 'center' ? (up + down) / 2 : up < 0 ? up : down > 0 ? down : 0;
        if (wide) p.scrollLeft += left < 0 ? left : right > 0 ? right : 0;
        return;
      }
    };
  }
  // No service worker and no permission prompts on the site's origin (push, desktop notifications, the microphone).
  var refuse = function () { return Promise.reject(new DOMException('Not available in this demo', 'NotAllowedError')); };
  try { if (navigator.serviceWorker) navigator.serviceWorker.register = refuse; } catch (e) {}
  try { if (window.Notification) Notification.requestPermission = function () { return Promise.resolve('denied'); }; } catch (e) {}
  try { if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = refuse; } catch (e) {}
  // The phone layout's header says "1 working · 1 need input · fixtures": drop the last part.
  var queued = false;
  new MutationObserver(function () {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      document.querySelectorAll('.m-title-sub, .m-large-sub, .m-nav-sub').forEach(function (el) {
        if (el.textContent.indexOf(' · fixtures') >= 0) el.textContent = el.textContent.replace(' · fixtures', '');
      });
    });
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
}

// The fixture world's markers ("Fixtures" in the status bar, the tag on the Map's counts card), the guide's demo video
// button (its video is not shipped), and what a page cannot do here: record a voice, turn on this device's notifications.
const CSS = '.sb-fixtures,.map-hints .tag-warn,.guide-demo,.m-notify,.m-section:has(+ .m-notify),button[title^="Record Voice"]{display:none!important}';

// The page's side: <script src="live/driver.js"> gives window.realLiveApp(iframe) → an object that drives the
// app in that iframe with what the app already has: window.orbitApp (the bridge Real.app uses), the fixture world's
// hooks (__realDemo.agentId, __orbitMap) and its DOM. Chats are named as in the sample world (dark-mode, …).
function driver() {
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  async function until(fn, ms, what) {
    var t0 = Date.now();
    for (;;) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      if (Date.now() - t0 > (ms || 10000)) throw new Error('realLiveApp: timed out waiting for ' + (what || 'the app'));
      await sleep(40);
    }
  }
  window.realLiveApp = function (iframe) {
    var win = function () { return iframe.contentWindow; };
    var doc = function () { return iframe.contentDocument; };
    var $ = function (sel) { return doc() && doc().querySelector(sel); };
    var idOf = function (name) { return (win().__realDemo && win().__realDemo.agentId(name)) || name; };
    var map = function () { return win().__orbitMap || null; };
    // A key press as the app sees it: mod = ⌘ on a Mac, Ctrl elsewhere (the app's own rule).
    function key(code, opts) {
      opts = opts || {};
      var w = win();
      var mac = /Mac|iPhone|iPad/.test(w.navigator.platform);
      var init = { code: code, key: opts.key || (code.indexOf('Key') === 0 ? code.slice(3).toLowerCase() : code), bubbles: true, cancelable: true,
        metaKey: !!opts.mod && mac, ctrlKey: !!opts.mod && !mac, shiftKey: !!opts.shift, altKey: !!opts.alt };
      var target = opts.target || w.document.activeElement || w.document.body;
      target.dispatchEvent(new w.KeyboardEvent('keydown', init));
      target.dispatchEvent(new w.KeyboardEvent('keyup', init));
    }
    // Text into an <input> so React sees it (its value setter, then an input event).
    function typeInto(el, text) {
      var w = win();
      var set = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set;
      el.focus();
      set.call(el, text);
      el.dispatchEvent(new w.Event('input', { bubbles: true }));
    }
    // A chat's place on the Map, in the iframe's coordinates: its chip, or its dot when it is an older chat.
    function rectOf(name) {
      var m = map();
      if (!m) return null;
      var id = idOf(name);
      return m.rect(id) || m.rect('d:' + id);
    }
    // The ring of highlight(): one at a time, gone with the next action (the view under it changes).
    var ring = null;
    function unring() {
      if (ring) ring.remove();
      ring = null;
    }
    function act(fn) {
      return function () {
        unring();
        return fn.apply(null, arguments);
      };
    }
    // A click as a person makes it, at the middle of a chat on the Map (Cytoscape reads pointer and mouse events).
    function click(name) {
      var r = rectOf(name);
      if (!r) return false;
      var w = win();
      var x = (r.x1 + r.x2) / 2, y = (r.y1 + r.y2) / 2;
      var target = w.document.elementFromPoint(x, y);
      if (!target || target.tagName !== 'CANVAS') return false; // off screen, or under a card or the counts
      var o = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: w };
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        target.dispatchEvent(new (t.indexOf('pointer') === 0 ? w.PointerEvent : w.MouseEvent)(t, Object.assign({ buttons: /down/.test(t) ? 1 : 0 }, o)));
      });
      return true;
    }
    // Keyboard users can always leave: in a chat's terminal Tab (Shift+Tab) would go to the terminal, so it moves the
    // focus to the page's next (previous) control instead. The sample terminal has no use for Tab.
    function tabOut() {
      var w = win();
      if (!w || w.__realLiveTabOut) return;
      w.__realLiveTabOut = true;
      w.addEventListener('keydown', function (e) {
        if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
        var t = w.document.activeElement;
        if (!t || !t.classList.contains('xterm-helper-textarea')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        var all = [].slice.call(document.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, iframe, [tabindex]:not([tabindex="-1"])'));
        var list = all.filter(function (el) { return el === iframe || el.getClientRects().length; });
        var next = list[list.indexOf(iframe) + (e.shiftKey ? -1 : 1)];
        if (next) next.focus();
        else t.blur();
      }, true);
    }
    var api = {
      iframe: iframe,
      // Resolves when the app has its data and, when its first screen is the Map (the wide layout without
      // view=home), when the Map has drawn and stopped moving (its code loads after the app's own).
      ready: async function (timeout) {
        await until(function () { return win() && win().orbitApp && $('.app'); }, timeout, 'the app to load');
        tabOut();
        if (!$('.app.mobile') && !/[?&]view=home/.test(win().location.search)) {
          await until(function () { return $('.map-view'); }, timeout, 'the Map');
          await api.settled(timeout);
        }
        return api;
      },
      // Resolves when the Map has drawn and its zoom or layout animation is over.
      settled: function (timeout) {
        return until(function () { return map() && map().count() > 0 && !map().busy(); }, timeout, 'the Map');
      },
      // The phone layout: the app switches to it by itself when the iframe is narrower than 768 px.
      narrow: function () { return !!$('.app.mobile'); },
      // The Map tab (phone layout: the Map screen), zoomed to a Space when given ('acme', 'side', 'personal').
      showMap: act(function (spaceId) { win().orbitApp.openMap(spaceId || null); }),
      // The Space in the sidebar and its own tabs, as a click on its badge in the activity bar.
      selectSpace: act(function (spaceId) { win().orbitApp.selectSpace(spaceId); }),
      // Opens the chat's tab (phone layout: its screen). With a draft the text is typed in its terminal, no Enter.
      openChat: act(function (name, draft) { win().orbitApp.openAgent(idOf(name), draft ? { draft: draft } : { viewOnly: true }); }),
      // The ⌘K palette, optionally with text in it: three words or more are routed to a chat ("Send to"). With perKey
      // the text is typed letter by letter, that many milliseconds each.
      openPalette: act(async function (text, perKey) {
        var old = $('.pal-input'); // an open palette starts over: wait for the new one
        win().orbitApp.openPalette();
        var input = await until(function () { var el = $('.pal-input'); return el !== old && el; }, 3000, 'the palette');
        for (var i = perKey ? 1 : text ? text.length : 1; text && i <= text.length; i++) {
          if (!input.isConnected) return false; // closed, or opened again, while typing
          typeInto(input, text.slice(0, i));
          if (perKey) await sleep(perKey);
        }
        return true;
      }),
      // Text into the palette that is open (or the panel page's), and ⌘↵ in it: the task goes to the chat on top.
      typePalette: function (text) { typeInto($('.pal-input'), text); },
      sendPalette: act(function () {
        var el = $('.pal-input');
        if (el) key('Enter', { key: 'Enter', mod: true, target: el });
      }),
      // Where the palette routes its text once it has decided: { name, reason } of the chat on top of "Send to"
      // (a new chat's name when no chat fits).
      paletteTarget: async function (timeout) {
        var el = await until(function () {
          var r = $('.pal-item.route.top') || $('.pal-item.route');
          return r && !/Finding the best chat/.test(r.textContent) ? r : null;
        }, timeout || 3000, 'the palette to route');
        var label = el.querySelector('.pal-label'), reason = el.querySelector('.pal-reason');
        return { name: label ? label.textContent.trim() : '', reason: reason ? reason.textContent.trim() : '' };
      },
      closePalette: act(function () { if ($('.pal-input')) key('Escape', { key: 'Escape' }); }),
      // The Inbox in the sidebar (⌘I): the chats that need you. Again: back to the Space.
      showInbox: act(function () { key('KeyI', { mod: true }); }),
      // The sidebar on or off (⌘B), for more room for the Map.
      showSidebar: act(function (on) { if (!!$('.sidebar') !== !!on) key('KeyB', { mod: true }); }),
      // A chat finishes its turn now (the fixture world's hook): its status turns open (green) and a toast says so.
      finish: function (name) { return !!win().__orbitFixtureFinish(name); },
      key: key,
      rectOf: rectOf,
      // Click a chat on the Map as a person would: its card opens (Open, Open to the Side, Send…); with open, then
      // its Open button, which opens the chat. (A person's double click opens it too; a dispatched one does not.)
      clickChat: act(async function (name, open) {
        await until(function () { return rectOf(name); }, 5000, 'the chat on the Map');
        var open0 = $('.map-card .mc-head button'); // another chat's card first goes away, as with Esc
        if (open0) {
          open0.click();
          await until(function () { return !$('.map-card'); }, 2000, 'the card to close');
        }
        if (!click(name)) return false;
        var card = await until(function () { return $('.map-card'); }, 3000, 'the chat card');
        if (open) card.querySelector('.btn.primary').click();
        return true;
      }),
      // A ring around a chat on the Map until the next action, or for ms milliseconds (drawn in the iframe).
      highlight: function (name, ms) {
        unring();
        var r = rectOf(name);
        if (!r) return false;
        var d = doc(), pad = 6, el = d.createElement('div');
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;border-radius:8px;border:2px solid var(--status-needs,#e5a50a);' +
          'box-shadow:0 0 0 4px color-mix(in srgb,var(--status-needs,#e5a50a) 30%,transparent);' +
          'left:' + (r.x1 - pad) + 'px;top:' + (r.y1 - pad) + 'px;width:' + (r.x2 - r.x1 + 2 * pad) + 'px;height:' + (r.y2 - r.y1 + 2 * pad) + 'px';
        d.body.appendChild(el);
        ring = el;
        if (ms) setTimeout(function () { if (ring === el) unring(); }, ms);
        return true;
      },
      clearHighlight: unring,
    };
    return api;
  };
}

// Builds the app into site/static/live/ → { files, raw, gzip } of what the iframe loads.
async function liveApp() {
  const req = createRequire(path.join(web, 'package.json'));
  const vite = req.resolve('vite');
  const out = path.resolve(here, '..', 'static', 'live');
  const { build } = await import(pathToFileURL(vite).href);
  // two pages over the same chunks: index.html is the app itself, stage.html its pieces (site/src/home/stage)
  const stageEntry = path.join(here, '..', 'src', 'home', 'stage', 'stage.jsx');
  await build({
    root: web,
    configFile: path.join(web, 'vite.config.js'),
    base: './', // relative: works under any path (/live/, /real-app/live/)
    publicDir: false, // the 16 MB video guide, the service worker, the manifest and icons stay out
    logLevel: 'warn',
    // the stage lives outside web/, and web/ has the packages
    plugins: [hours],
    resolve: { alias: { '@web': path.join(web, 'src'), ...Object.fromEntries(['react-dom', 'react'].map((m) => [m, path.join(web, 'node_modules', m)])) } },
    build: {
      outDir: out, emptyOutDir: true, reportCompressedSize: false, cssCodeSplit: false, manifest: 'manifest.json',
      rollupOptions: { input: { index: path.join(web, 'index.html'), stage: stageEntry } },
    },
  });
  await copyFile(path.join(web, 'public', 'icon.svg'), path.join(out, 'icon.svg')); // the title bar's mark
  const index = path.join(out, 'index.html');
  let html = await readFile(index, 'utf8');
  html = html
    .replace(/^\s*<link rel="(manifest|apple-touch-icon|icon)"[^>]*>\n/gm, '')
    .replace(/^\s*<meta name="(apple-mobile-web-app-[a-z-]+|mobile-web-app-capable)"[^>]*>\n/gm, '')
    .replace(/^\s*<!-- installed to the Home Screen[^\n]*\n/m, '')
    .replace('<title>Real</title>', '<meta name="robots" content="noindex, nofollow">\n    <title>Real (sample data)</title>')
    // after the app's theme script, before its module (modules run after the whole document is parsed anyway)
    .replace(/^(\s*)(<script type="module")/m, `$1<script>(${shim})()</script>\n$1<style>${CSS}</style>\n$1$2`);
  if (!html.includes('<script>(function shim')) throw new Error('live-app: index.html changed shape: the shim was not added');
  await writeFile(index, html);
  const manifest = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8'));
  await rm(path.join(out, 'manifest.json'));
  const entry = Object.values(manifest).find((c) => c.isEntry && c.name === 'stage');
  const main = Object.values(manifest).find((c) => c.isEntry && c.name === 'index');
  const stage = html.replace(`./${main.file}`, `./${entry.file}`);
  if (stage === html) throw new Error('live-app: index.html has no entry script to replace for stage.html');
  await writeFile(path.join(out, 'stage.html'), stage);
  await writeFile(path.join(out, 'driver.js'), `// Drives the Real web UI in the page's iframe (site/tools/live-app.mjs)\n(${driver})();\n`);
  // What the iframe loads: index.html, its scripts and styles (everything in assets/ is linked from it), icon.svg.
  const files = [];
  const walk = async (dir) => {
    for (const f of await readdir(dir)) {
      const p = path.join(dir, f);
      if ((await stat(p)).isDirectory()) await walk(p);
      else if (f !== 'driver.js' && f !== 'README.md') files.push(p);
    }
  };
  await walk(out);
  let raw = 0;
  let gzip = 0;
  const rows = [];
  for (const f of files.sort()) {
    let data = await readFile(f);
    // The minifier leaves control characters in strings as they are. Written as \xNN the code is the same, the file is
    // plain text, and scripts/privacy-check.mjs, which splits the history by \x01 to \x03, can read the commit.
    if (f.endsWith('.js')) {
      const text = data.toString('utf8').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
      data = Buffer.from(text);
      await writeFile(f, data);
    }
    const z = gzipSync(data, { level: 9 }).length;
    raw += data.length;
    gzip += z;
    rows.push({ file: path.relative(out, f), raw: data.length, gzip: z });
  }
  await writeFile(path.join(out, 'README.md'), note());
  log(`built ${path.relative(process.cwd(), out) || out}: ${files.length} files, ${(raw / 1024).toFixed(0)} KB, ${(gzip / 1024).toFixed(0)} KB gzip`);
  return { files: rows, raw, gzip };
}

// What this build is made of, written beside it (build.mjs does not publish it).
function note() {
  const git = (...a) => { try { return execFileSync('git', ['-C', web, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
  const from = process.env.LIVE_FROM || `${git('rev-parse', 'HEAD')} (${git('rev-parse', '--abbrev-ref', 'HEAD')})`;
  return `# The home page's live windows: a built copy of Real's web UI

Made by \`site/tools/live-app.mjs\`; do not edit these files by hand.

- **web/ from:** ${from}
- **site/src/home/stage/ and site/tools/live-app.mjs from:** the commit that last changed this folder
- **Built on:** ${new Date().toISOString().slice(0, 10)}

It is a copy because GitHub builds the site without \`web/node_modules\`, and because the page shows Board and Proactive,
which \`main\` does not have yet. That branch also carries the sample world the page uses (boards, the shared journal,
moments to answer; no Antigravity and no Wall, which the page does not name).

## After the release that has Board and Proactive

1. Bring the sample world (\`web/src/fixtures.js\` of the branch above) into \`main\` through its own pull request.
2. In a checkout of \`main\` with \`web/node_modules\`: \`node site/tools/live-app.mjs\`, then \`node site/build.mjs\`,
   \`node site/tools/home-media.mjs\` (the pictures) and \`node site/tools/home-check.mjs <url>\`.
3. Set \`nextVersion\` to \`false\` in \`site/site.config.json\`: every "In the next version" goes.
`;
}

const r = await liveApp();
for (const f of r.files) log(`  ${f.file.padEnd(36)} ${String(f.raw).padStart(8)} B  ${String(f.gzip).padStart(7)} B gzip`);
