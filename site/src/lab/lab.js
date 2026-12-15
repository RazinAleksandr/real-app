// Real Lab: the page's behaviour, a layer on a page that works without it. The live app is the real web UI on its
// sample data (/lab/app/, built by site/tools/lab-app.mjs), driven through app/lab-driver.js. On a desktop three copies
// sit in the page as stages, poster first: the window on the first screen, the phone's browser in front of it, and the
// Mac further down; on a phone the phone page opens in a dialog. The copies are one world for the visitor: a task sent
// from one window, and the answer to dark-mode's question, are passed to the others with the sample world's own hook
// (__orbitFixtureType), and the captions, the drawn terminal and the pictures follow.
// Also: the tasks above the window, the tabs and the clips, copy and share, the text-only version, and ?poster=1 for
// site/tools/lab-posters.mjs (the posters come from the same staging as the live app).
(() => {
  'use strict';
  const d = document;
  const h = d.documentElement;
  const $ = (s, el = d) => el.querySelector(s);
  const $$ = (s, el = d) => [...el.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const narrowMq = matchMedia('(max-width: 767px)');
  const LIVE = h.classList.contains('live-here'); // a mouse, a wide screen, no Save-Data (the head script); else posters
  const isWin = h.classList.contains('os-win');
  const isMac = h.classList.contains('os-mac');
  const saveData = !!(navigator.connection && navigator.connection.saveData);
  // The window on the first screen is a Windows one for visitors on Windows: Real there has no Enter, Close or VS Code.
  const HOST = isWin ? '&host=windows' : '&os=mac';
  const POSTER = new URLSearchParams(location.search).has('poster');
  const LAB = new URL('.', d.currentScript.src).href; // the Russian page is one folder deeper and shares these files
  const APP = `${LAB}app/`;
  const MEDIA = `${LAB}../media/lab/`;
  const L = (en, ru) => (h.lang === 'ru' ? ru : en);
  const OPTIONS = ['Yes, follow the system', 'No, start in light mode'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frames = (n = 2) => new Promise((r) => { const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); });
  const idle = (fn) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 2500 }) : setTimeout(fn, 400));
  const announce = (text) => {
    const el = $('#announce');
    el.textContent = '';
    setTimeout(() => (el.textContent = text), 60);
  };

  // ---------------------------------------------------------------- the embed: one live copy of the app in an iframe
  // What the page changes inside it, without touching the app's code: the developer markers, Open in VS Code (a page
  // cannot open it), and the stand-in router's confidence and reason, which must not pass for the real router's
  // judgement. With the Mac frame its title bar leaves room for the window's lights, as a full-size-content macOS
  // window does.
  const STAGE_CSS = '.map-hints,.map-hints-btn{display:none!important}' +
    '.pal-item .conf,[data-lab-hide]{display:none!important}' +
    '.sb-needs:not(.sb-warn),.sb-sep:has(+ .sb-needs:not(.sb-warn)){display:none!important}' + // an amber dot beside "0 need input"
    '.c-list{overscroll-behavior:auto!important}'; // at the chat's end the wheel goes on to the page
  const MAC_CSS = '.titlebar{padding-left:72px}.titlebar .brand{visibility:hidden}';
  // The phone stands in front of the first window's right side: the Map keeps clear of it.
  const HERO_CSS = '.map-canvas,.map-overlay{right:150px!important}.map-top{right:170px!important}';
  const OVERLAYS = '.palette-backdrop,.pal-input,.map-card,.modal,.modal-backdrop,.context-menu,.m-sheet,.sheet,.quick-pick,[role="dialog"],[role="menu"]';

  let driverP = null;
  const driver = () =>
    (driverP ||= new Promise((res, rej) => {
      if (window.realLabApp) return res(window.realLabApp);
      const s = d.createElement('script');
      s.src = `${APP}lab-driver.js`;
      s.onload = () => res(window.realLabApp);
      s.onerror = () => {
        driverP = null;
        rej(new Error('lab-driver.js did not load'));
      };
      d.head.appendChild(s);
    }));

  // The chat a copy shows now: the phone layout's title, or the desktop's command center ("dark-mode — Acme").
  function activeChat(doc) {
    const m = doc.querySelector('.app.mobile .m-title-main');
    if (m) return /\bdark-mode\b/.test(m.textContent) ? 'dark-mode' : m.textContent.trim();
    const cc = doc.querySelector('.command-center .cc-text');
    return cc ? cc.textContent.split(' — ')[0].trim() : '';
  }

  function makeEmbed(name, host, query, chrome, before = null) {
    const f = d.createElement('iframe');
    f.className = 'app-frame';
    f.title = 'Real’s interface with sample data';
    f.setAttribute('allow', "microphone 'none'; camera 'none'");
    if (name !== 'dialog') f.tabIndex = -1;
    f.src = `${APP}?theme=dark&features=proactive,journalActions,sessionSearch&proactive=off&${query}`;
    host.insertBefore(f, before); // once and in place: moving an iframe reloads it
    const e = { name, f, w: null, doc: null, app: null, live: false, timers: [], hooks: {} };
    e.ready = async (ms) => {
      const make = await driver();
      const app = make(f);
      let timer;
      await Promise.race([app.ready(ms), new Promise((r, rej) => (timer = setTimeout(() => rej(new Error('timeout')), ms)))]);
      clearTimeout(timer);
      Object.assign(e, { app, w: f.contentWindow, doc: f.contentDocument });
      e.darkId = (e.w.__realDemo && e.w.__realDemo.agentId('dark-mode')) || null;
      stage(e, chrome);
      await frames(2);
      watch(e);
      e.live = true;
      return e;
    };
    // until the visitor is inside, the copy may not take the keyboard (the shim in site/tools/lab-app.mjs reads this)
    e.quiet = (on) => e.w && (e.w.__labQuiet = on);
    e.note = (text) => e.hooks.note && e.hooks.note(text);
    e.destroy = () => {
      e.live = false;
      e.timers.forEach((t) => clearInterval(t));
      f.remove();
    };
    return e;
  }

  function stage(e, chrome) {
    const { doc, w } = e;
    const st = doc.createElement('style');
    // beside each other the copies show the news themselves: a toast would only cover the phone's message field
    st.textContent = STAGE_CSS + (chrome === 'mac' ? MAC_CSS : '') + (/^(hero|poster-hero)/.test(e.name) ? HERO_CSS : '.toasts{display:none!important}');
    doc.head.appendChild(st);
    const scan = () => {
      for (const el of doc.querySelectorAll('button:not([data-lab-hide]), a:not([data-lab-hide]), [role="menuitem"]:not([data-lab-hide])')) {
        if ((el.textContent || '').trim() === 'Open in VS Code') el.setAttribute('data-lab-hide', '');
      }
      for (const el of doc.querySelectorAll('.pal-item.route .pal-reason')) {
        el.toggleAttribute('data-lab-hide', /^(Matches |No existing )/.test(el.textContent));
      }
      // the Map's legend names VS Code on Windows too, where Real has no VS Code integration
      if (isWin) for (const el of doc.querySelectorAll('.lg-item:not([data-lab-hide])')) if (/VS Code/.test(el.textContent)) el.setAttribute('data-lab-hide', '');
    };
    scan();
    new w.MutationObserver(scan).observe(doc.body, { childList: true, characterData: true, subtree: true });
    const stop = (ev) => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    // a code file opens in its own app or tab, which this page doesn't have
    const open = w.open.bind(w);
    w.open = (url, ...rest) => (/\/api\//.test(String(url)) ? (e.note(L('In Real this opens the file. There are no files behind this page.', 'В Real здесь откроется файл. За этой страницей файлов нет.')), null) : open(url, ...rest));
    w.addEventListener('keydown', (ev) => {
      const t = ev.target;
      if (!t || !t.classList || !t.classList.contains('xterm-helper-textarea')) return;
      // a real terminal needs its Esc; these have no use for it, so it gives the page back
      if (ev.key === 'Escape' && e.hooks.esc && !doc.querySelector(OVERLAYS)) {
        stop(ev);
        return e.hooks.esc();
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.isComposing) return;
      // dark-mode's question takes Enter or 1 for the first option and 2 for the second; in the other chats what is
      // typed goes to the chat, as in the sample world
      if (activeChat(doc) === 'dark-mode' && !sync.answer && /^(Enter|1|2)$/.test(ev.key)) {
        stop(ev);
        answerFrom(e, OPTIONS[ev.key === '2' ? 1 : 0]);
      }
    }, true);
    // Esc that the app has no use for (nothing open in it, the Map at its top level) gives the page back
    let busyAtEsc = false;
    let mapAtTop = false;
    w.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      busyAtEsc = !!doc.querySelector(OVERLAYS);
      mapAtTop = doc.querySelectorAll('.map-crumbs .crumb').length === 1;
    }, true);
    w.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !busyAtEsc && (!ev.defaultPrevented || mapAtTop) && e.hooks.esc) e.hooks.esc();
    });
    const touched = () => e.hooks.interact && e.hooks.interact();
    for (const type of ['pointerdown', 'keydown', 'wheel']) w.addEventListener(type, touched, { capture: true, passive: true });
  }

  // Every action the sample world is asked for is in __orbitFixtureRequests: the first message to dark-mode is its
  // answer (a typed one, or ↓ × n + Enter for option n + 1), any other message is a task for its chat.
  function watch(e) {
    let seen = 0;
    const nameOf = (id) => CHATS.find((n) => e.w.__realDemo.agentId(n) === id);
    e.timers.push(setInterval(() => {
      const reqs = (e.w && e.w.__orbitFixtureRequests) || [];
      for (; seen < reqs.length; seen++) {
        const r = reqs[seen];
        if (r.method === 'GET') continue;
        if (r.method === 'POST' && e.darkId && r.path === `/api/agents/${e.darkId}/send` && r.body) {
          const keys = /^((?:\x1b\[B)*)\r$/.exec(r.body.text || '');
          const label = r.body.submit ? String(r.body.text || '').trim().slice(0, 80) : keys ? OPTIONS[keys[1].length / 3] : '';
          if (!sync.answer) {
            if (label) onAnswered(label, e.name);
            continue;
          }
        }
        const to = r.method === 'POST' && r.body && r.body.submit && /^\/api\/agents\/([^/]+)\/send$/.exec(r.path);
        if (to) onTask(nameOf(to[1]) || L('The chat', 'Чат'), String(r.body.text || '').trim(), e);
        else if (r.method === 'POST' && r.path === '/api/agents' && r.body && r.body.prompt) onTask(r.body.name || L('A new chat', 'Новый чат'), r.body.prompt, e, true);
      }
      if (e.hooks.tick) e.hooks.tick(e);
    }, 300));
  }

  // Claude Code's sample terminal draws itself once; a one-column nudge makes it draw the chat as it is now.
  function redrawTerminals(e) {
    if (!e || !e.live) return;
    for (const el of e.doc.querySelectorAll('.term-container')) {
      el.style.marginRight = '12px';
      setTimeout(() => (el.style.marginRight = ''), 260);
    }
  }

  // ---------------------------------------------------------------- answer once, every screen updates
  // One state for the page: dark-mode needs you → works → is done, about 9 s after the answer, as in the sample world.
  const ANSWER_MS = 9000;
  const COLORS = { needs: 'var(--status-needs)', working: 'var(--status-working)', done: 'var(--status-open)' };
  const sync = { answer: null, timer: 0, state: 'needs' };
  const stages = {}; // hero, tel, mac: the live copies that sit in the page; the dialog has its own (phone.embed)
  const copies = () => [...Object.values(stages).map((s) => s.embed), phone.embed].filter((e) => e && e.live);
  const option = () => (sync.answer ? OPTIONS.indexOf(sync.answer.label) + 1 : 0); // 0: the visitor's own words

  // ---- tasks: what the visitor sends to a chat. The other copies get it too, and the caption says where it went.
  const CHATS = ['fix-login-bug', 'dark-mode', 'write-tests', 'rate-limits', 'onboarding-flow', 'push-notifications', 'pricing-page', 'next-post', 'weekly-plan'];
  const tasks = { text: 'People get logged out again', list: [], last: null };
  const typeInto = (e, name, text) => {
    (e.echo ||= []).push(`${name}|${text}`);
    e.w.__orbitFixtureType(name, text);
  };
  function onTask(name, text, e, isNew = false) {
    const echo = (e.echo || []).indexOf(`${name}|${text}`);
    if (echo >= 0) return e.echo.splice(echo, 1);
    const t = (tasks.last = { name, text, isNew, at: Date.now(), done: false, from: e.name });
    tasks.list.push(t);
    if (!isNew && CHATS.includes(name)) for (const other of copies()) if (other !== e) typeInto(other, name, text);
    setTimeout(() => {
      t.done = true;
      if (tasks.last === t) heroCap();
    }, ANSWER_MS + 350);
    for (const b of resets) b.hidden = false;
    light('working', e.name);
    heroCap();
    announce(isNew ? L(`A new chat has the task: “${text}”.`, `Задачу взял новый чат: «${text}».`) : L(`${name} has the task: “${text}”. It is working.`, `Задача у ${name}: «${text}». Чат работает.`));
  }
  // A copy that starts later gets what the others already have.
  function applyTasks(e) {
    for (const t of tasks.list) {
      if (t.isNew || !CHATS.includes(t.name)) continue;
      typeInto(e, t.name, t.text);
      if (t.done) e.w.__orbitFixtureFinish(t.name);
    }
  }

  function answerFrom(e, label) {
    if (sync.answer) return;
    sync.answer = { label, source: e.name, at: Date.now() };
    applyAnswer(e);
    spread();
  }
  function onAnswered(label, source) {
    if (sync.answer) return;
    sync.answer = { label, source, at: Date.now() };
    spread();
  }
  // The same session in another copy: the answer goes in, and the chat finishes when the first one does.
  function applyAnswer(e) {
    const a = sync.answer;
    if (!a || !e || !e.live || !e.w.__orbitFixtureType) return;
    typeInto(e, 'dark-mode', a.label); // marked as an echo, so that this copy doesn't pass it on as the visitor's own
    setTimeout(() => redrawTerminals(e), 60);
    const left = Math.max(300, ANSWER_MS - (Date.now() - a.at));
    setTimeout(() => e.live && sync.answer === a && e.w.__orbitFixtureFinish && e.w.__orbitFixtureFinish('dark-mode'), left);
  }
  function spread() {
    const a = sync.answer;
    for (const e of copies()) if (e.name !== a.source) applyAnswer(e);
    const from = copies().find((e) => e.name === a.source);
    if (from) setTimeout(() => redrawTerminals(from), 60);
    for (const r of $$('.ring')) r.classList.add('off');
    for (const b of resets) b.hidden = false;
    for (const b of $$('.ios-a')) b.hidden = true;
    setState('working', a.source);
    clearTimeout(sync.timer);
    sync.timer = setTimeout(() => {
      setState('done', a.source);
      copies().forEach(redrawTerminals);
      announce(L('dark-mode is done.', 'dark-mode закончил.'));
    }, ANSWER_MS + 350);
    updateDialog();
    announce(L(`dark-mode answered: “${a.label}”. It is working again, on every screen of this page.`, `Ответ для dark-mode: «${a.label}». Чат снова работает, на всех экранах этой страницы.`));
  }
  const WHERE = { hero: L('in Real’s window', 'в окне Real'), tel: L('in the phone’s browser', 'в браузере телефона'), mac: L('on the Mac', 'на Mac'), ios: L('on the iPhone', 'на iPhone'), dialog: L('in the phone’s browser', 'в браузере телефона') };
  // The words and dots, the pictures where a copy is not live, the drawn terminal, and the light that runs over the frames.
  function setState(state, source) {
    paint(state);
    if (state === 'needs') return;
    const a = sync.answer;
    const n = option();
    const live = (name) => stages[name].embed && stages[name].embed.live;
    const label = `“${a.label}”`;
    const done = state === 'done';
    const words = done ? L('done', 'готово') : L('working', 'работает');
    const kind = done ? 'done' : 'answered';
    if (!live('tel')) swap($('.hero-phone .poster'), `tile-phone-${kind}`, [320, 640], L(`Real in a phone’s browser: dark-mode has its answer and is ${words}.`, `Real в браузере телефона: у dark-mode есть ответ, ${words}.`));
    swap($('.narrow .poster'), `narrow-${kind}`, [390, 780, 1170], L(`Real’s phone layout with sample data: dark-mode is under ${done ? 'Open' : 'Working'} now.`, `Real на телефоне с вымышленными данными: dark-mode теперь в разделе ${done ? 'Open' : 'Working'}.`));
    if (n && !live('mac')) swap($('#duo-mac .poster'), `duo-mac-${state}${n}`, [828, 1656], L(`Real on a Mac: dark-mode has the answer ${label} and is ${words}.`, `Real на Mac: у dark-mode ответ ${label}, ${words}.`));
    if (n) swap($('#duo-ios .poster'), `ios-${state}${n}`, [340, 680], L(`Real for iPhone: dark-mode has the answer ${label} and is ${words}.`, `Real для iPhone: у dark-mode ответ ${label}, ${words}.`));
    else {
      // the pictures know the two answers only
      $('#duo-ios .poster').classList.add('dim');
      if (!live('mac')) $('#duo-mac .poster').classList.add('dim');
    }
    drawTerminal(state);
    const why = n ? L('Every screen has it, because they all show one session.', 'Он виден на всех экранах, потому что сессия одна.') : L('The live screens have your words; the iPhone here is a picture and knows only its two answers.', 'На живых экранах ваши слова, а iPhone здесь картинка и знает только два ответа.');
    $('#sync-t').innerHTML = state === 'done' ? `<b>${L('dark-mode is done.', 'dark-mode закончил.')}</b> ${n ? L('One answer, and every screen had it.', 'Один ответ, и он был на всех экранах.') : L('It went by your own words.', 'Он сделал так, как вы написали.')}` : `<b>${L('Answered', 'Ответ дан')} ${WHERE[source]}.</b> ${why}`;
    heroCap();
    light(state, source);
  }
  function paint(state) {
    sync.state = state;
    for (const el of $$('[data-state]')) {
      el.dataset.state = state;
      const t = $('[data-needs]', el);
      if (t) t.textContent = t.dataset[state];
    }
  }
  // The frames light up in the new colour, the one that answered first.
  function light(state, source) {
    const all = { tel: $('#hero-phone'), hero: $('#hero-win'), ios: $('#duo-ios'), mac: $('#duo-mac'), term: $('#duo-term') };
    const order = [all[source], ...Object.values(all).filter((el) => el !== all[source])].filter(Boolean);
    order.forEach((el, i) => {
      el.style.setProperty('--lit', COLORS[state]);
      el.classList.remove('lit');
      setTimeout(() => el.classList.add('lit'), 20 + i * 120);
      setTimeout(() => el.classList.remove('lit'), 1700 + i * 120);
    });
  }
  // A poster cross-fades to its twin in the new state (tools/lab-posters.mjs), made from the same embed.
  function swap(img, base, widths, alt) {
    if (!img || !img.getClientRects().length) return;
    img.dataset.alt ??= img.alt;
    const s = d.createElement('img');
    s.className = 'swap';
    s.alt = '';
    s.setAttribute('aria-hidden', 'true');
    s.sizes = img.sizes || '100vw';
    s.srcset = widths.map((w) => `${MEDIA}${base}-${w}.webp ${w}w`).join(', ');
    s.src = `${MEDIA}${base}-${widths[0]}.webp`;
    s.decoding = 'async';
    s.style.cssText = img.style.cssText;
    s.onload = () => requestAnimationFrame(() => s.classList.add('on'));
    let at = img.parentElement.tagName === 'PICTURE' ? img.parentElement : img;
    while (at.nextElementSibling && at.nextElementSibling.classList.contains('swap')) at = at.nextElementSibling;
    at.after(s);
    img.alt = alt;
  }
  // The drawn terminal (the one thing on the page not made from Real): what Claude Code prints in each state.
  function drawTerminal(state) {
    const pre = $('#term');
    pre.dataset.was ??= pre.innerHTML;
    const head = pre.dataset.was.split('\n')[0];
    const tail = state === 'done' ? '⏺ Done: the change is in place.' : '<span class="wk">✻</span> Working… <span class="p">(esc to interrupt)</span>';
    pre.innerHTML = `${head}\n\n⏺ The toggle is ready. One question first: should dark mode follow the system setting?\n\n<span class="p">&gt;</span> ${esc(sync.answer.label)}\n\n${tail}`;
  }
  // The iPhone picture's two answers
  function stateInit() {
    for (const b of $$('.ios-a')) {
      b.addEventListener('click', () => {
        const back = d.activeElement === b;
        answerFrom({ name: 'ios' }, OPTIONS[b.dataset.answer]);
        if (back) focusOn($('#sync'));
      });
    }
    paint('needs');
    // the pictures an answer brings are ready before it
    near($('#duo'), '200px 0px', () => {
      const pics = [[$('#duo-ios .poster'), 'ios-working', [340, 680]]];
      if (!LIVE || narrowMq.matches) pics.push([$('#duo-mac .poster'), 'duo-mac-working', [828, 1656]]);
      for (const [img, base, widths] of pics) {
        for (const n of [1, 2]) {
          const i = new Image();
          i.sizes = img.sizes;
          i.srcset = widths.map((w) => `${MEDIA}${base}${n}-${w}.webp ${w}w`).join(', ');
        }
      }
    });
  }
  function focusOn(el) {
    el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- stages: live copies in the page
  // Poster first, then the live app over it. Until the first click a copy is a picture to the wheel (the Map would zoom
  // instead of the page scrolling). The click that opens it passes through to the app; Esc in the app, a click or the
  // focus elsewhere gives the page back.
  let queue = Promise.resolve();
  function makeStage(o) {
    const s = Object.assign(stages[o.name] = {}, o, { embed: null, gate: null, gated: true, wanted: false, failed: 0 });
    new ResizeObserver(() => o.root.style.setProperty('--k', String(o.screen.clientWidth / o.vw))).observe(o.screen);

    // A click on the picture, before the copy is there, waits for it: marked at once, passed on when the app is ready.
    let early = null;
    const drop = () => {
      if (early) early.dot.remove();
      early = null;
    };
    if (LIVE) {
      o.screen.addEventListener('click', (ev) => {
        if (o.root.classList.contains('live-on')) return;
        const r = o.screen.getBoundingClientRect();
        drop();
        const dot = d.createElement('i');
        dot.className = 'early';
        early = { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height, dot };
        dot.style.left = `${100 * early.x}%`;
        dot.style.top = `${100 * early.y}%`;
        o.screen.append(dot);
        s.failed = 0;
        s.load();
      });
    }
    const passOn = () => {
      if (!early) return;
      const { x, y } = early;
      drop();
      const r = o.screen.getBoundingClientRect();
      s.open({ detail: 1, clientX: r.left + x * r.width, clientY: r.top + y * r.height });
    };

    // One copy loads at a time: they share this origin's storage, and the main thread. A copy that fails tries once more.
    // After that it waits for the visitor to come back to it.
    s.load = () => {
      s.wanted = true;
      return (s.loading ||= (queue = queue.then(async () => {
        for (let i = 0; i < 2 && !s.embed && !h.classList.contains('text-only'); i++) if (await start()) return;
        if (!s.embed) {
          s.failed++;
          drop();
        }
      }).finally(() => (s.loading = null))));
    };
    new IntersectionObserver((ents) => {
      if (ents.some((x) => x.isIntersecting) && s.wanted && !s.embed && !s.loading && s.failed && s.failed < 4) s.load();
    }).observe(o.root);
    async function start() {
      const e = (s.embed = makeEmbed(o.name, o.screen, o.query, o.chrome, $('.ring', o.screen)));
      e.hooks.note = o.note || (() => {});
      e.hooks.interact = () => o.touched && o.touched();
      e.hooks.tick = o.tick;
      e.hooks.esc = () => s.close(true);
      try {
        await e.ready(12000);
        if (s.embed === e) applyAnswer(e);
        if (s.embed === e) applyTasks(e);
        if (s.embed === e && o.after) await o.after(e);
      } catch {
        e.destroy();
        if (s.embed === e) s.embed = null;
        return false;
      }
      if (s.embed !== e) return false;
      s.close(false);
      o.root.classList.add('live-on');
      if (o.name === 'hero') $('#cap-live').hidden = false;
      passOn();
      return true;
    }
    s.unload = () => {
      if (!s.embed) return false;
      s.embed.destroy();
      s.embed = null;
      o.root.classList.remove('live-on');
      if (s.gate) s.gate.hidden = true;
      return true;
    };
    s.close = (focus) => {
      const e = s.embed;
      if (!e || !e.live) return;
      if (!s.gate) {
        const g = (s.gate = d.createElement('button'));
        g.type = 'button';
        g.className = 'gate';
        g.setAttribute('aria-label', o.label);
        g.addEventListener('click', s.open);
        o.screen.insertBefore(g, $('.ring', o.screen));
      }
      s.gated = true;
      e.quiet(true);
      s.gate.hidden = false;
      e.f.tabIndex = -1;
      if (focus) s.gate.focus({ preventScroll: true });
    };
    s.open = (ev) => {
      const e = s.embed;
      if (!e || !e.live) return;
      s.gated = false;
      e.quiet(false);
      if (s.gate) s.gate.hidden = true;
      e.f.tabIndex = 0;
      if (o.touched) o.touched();
      e.f.focus({ preventScroll: true });
      if (ev && ev.detail > 0) {
        // the click goes on to what is under it, as the visitor meant it
        const fr = e.f.getBoundingClientRect();
        const k = fr.width / o.vw;
        const x = (ev.clientX - fr.left) / k;
        const y = (ev.clientY - fr.top) / k;
        const t = e.doc.elementFromPoint(x, y);
        if (!t) return;
        const at = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: e.w };
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          t.dispatchEvent(new (type.startsWith('pointer') ? e.w.PointerEvent : e.w.MouseEvent)(type, { buttons: type.endsWith('down') ? 1 : 0, ...at }));
        }
        const term = t.closest && t.closest('.term-container, .xterm');
        if (term) term.querySelector('.xterm-helper-textarea')?.focus({ preventScroll: true });
        else if (t.focus && /^(INPUT|TEXTAREA|BUTTON|A)$/.test(t.tagName)) t.focus({ preventScroll: true });
      } else if (ev) {
        const first = (o.first && e.doc.querySelector(o.first)) || e.doc.querySelector('.command-center');
        if (first) first.focus({ preventScroll: true });
      }
    };
    const away = (t) => s.embed && s.embed.live && !s.gated && t !== s.embed.f && !o.root.contains(t) && s.close(false);
    d.addEventListener('pointerdown', (ev) => away(ev.target));
    d.addEventListener('focusin', (ev) => away(ev.target));
    return s;
  }
  // Runs once when an element comes within the margin of the screen.
  function near(el, margin, fn) {
    const io = new IntersectionObserver((ents) => {
      if (!ents.some((x) => x.isIntersecting)) return;
      io.disconnect();
      fn();
    }, { rootMargin: margin });
    io.observe(el);
  }
  const afterLoad = (fn) => (d.readyState === 'complete' ? idle(fn) : addEventListener('load', () => idle(fn), { once: true }));

  const resets = $$('[data-reset]');
  function heroInit() {
    const root = $('#hero-win');
    const screen = $('#hero-screen');
    const note = $('.frame-note', root);
    let noteTimer = 0;
    makeStage({
      name: 'hero', root, screen, vw: 1280, query: `view=map&remote=on${HOST}`, chrome: isWin ? 'win' : 'mac',
      label: L('Use the live window: the task field of Real, with sample data', 'Открыть живое окно: поле задачи Real, данные вымышленные'),
      first: '.pal-input',
      note(text) {
        note.textContent = text;
        note.hidden = false;
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => (note.hidden = true), 5000);
      },
      tick: () => heroCap(),
      // the window opens as its picture shows it: the first task typed in, and the chat Real picked for it
      after: (e) => (tasks.last ? null : e.app.openPalette(tasks.text).then(() => e.app.paletteTarget(4000)).catch(() => {})),
    });
    makeStage({
      name: 'tel', root: $('#hero-phone .ph-app'), screen: $('#hero-phone .ph-app'), vw: 390, query: 'view=home', chrome: null,
      label: L('Use the live phone page: the chats of the same sample world', 'Открыть живую страницу телефона: те же чаты'),
    });
    // the ring around the waiting chat on the phone's card pulses twice once it has been on screen for a second
    if (narrowMq.matches) {
      near($('.narrow .card'), '-30% 0px', () => {
        if (!reduce.matches) setTimeout(() => $$('.ring').forEach((r) => r.classList.add('pulse')), 1000);
      });
    }
  }
  // The line under the window: what Real picked for the words in the task field, where the task went, and what to do next.
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let capNow = '';
  let picked = '';
  function heroCap() {
    const e = stages.hero && stages.hero.embed;
    const t = tasks.last;
    let html = capWas;
    let act = 'send';
    picked = '';
    if (narrowMq.matches) {
      html = !sync.answer ? capWas : sync.state === 'done' ? L('<b>dark-mode</b> is done.', '<b>dark-mode</b> закончил.') : L('<b>dark-mode</b> has your answer and is working.', '<b>dark-mode</b> получил ваш ответ и работает.');
    } else if (e && e.live) {
      const top = e.doc.querySelector('.pal-item.route.top');
      const chat = activeChat(e.doc);
      if (e.doc.querySelector('.pal-input')) {
        const name = top && top.querySelector('.pal-label') ? top.querySelector('.pal-label').textContent.trim() : '';
        const sub = top && top.querySelector('.pal-sub') ? top.querySelector('.pal-sub').textContent.trim() : '';
        if (/^New chat/.test(name)) html = L(`<b>Nothing here knows about it</b>, so Real suggests a new chat in ${esc(sub)}.`, `<b>Об этом здесь никто не знает</b>, поэтому Real предлагает новый чат в ${esc(sub)}.`);
        else if (name) {
          picked = name;
          html = L(`<b>Real picked ${esc(name)}</b>, in ${esc(sub)}${WHY[name] ? `: ${WHY[name]}` : ''}. Send it, or type a task of your own.`, `<b>Real выбрал ${esc(name)}</b> в ${esc(sub)}${WHY[name] ? `: ${WHY[name]}` : ''}. Отправьте или напишите свою задачу.`);
        } else html = L('<b>Type a task</b> of three words or more, and Real picks the chat for it.', '<b>Напишите задачу</b> хотя бы из трёх слов, и Real подберёт для неё чат.');
      } else if (chat === 'dark-mode' && !sync.answer) {
        html = L('<b>Press 1 or 2.</b> The answer goes into the session, as if you typed it in the terminal.', '<b>Нажмите 1 или 2.</b> Ответ попадёт в сессию, как если бы вы набрали его в терминале.');
        act = '';
      } else if (t) {
        act = chat === t.name ? '' : 'open';
        html = t.isNew ? L(`<b>A new chat has it.</b> Its name is ${esc(t.name)}.`, `<b>Задачу взял новый чат.</b> Его имя ${esc(t.name)}.`)
          : chat === t.name ? L(`<b>${esc(t.name)}</b> got your task under everything it already knew.`, `<b>${esc(t.name)}</b> получил вашу задачу вдобавок ко всему, что уже знал.`)
          : t.done ? L(`<b>${esc(t.name)} is done.</b> Open it to read the answer, or send another task.`, `<b>${esc(t.name)} закончил.</b> Откройте его и прочитайте ответ или отправьте ещё задачу.`)
          : L(`<b>${esc(t.name)} has it</b> and is working: on the Map, and on the phone.`, `<b>Задача у ${esc(t.name)}</b>, он работает: это видно и на карте, и на телефоне.`);
        if (t.isNew) act = '';
      } else {
        html = L(`<b>Every chat, in its Space.</b> Press ${isMac ? '⌘K' : 'Ctrl+K'} in the window for the task field, or pick a task above.`, `<b>Все чаты, каждый в своём пространстве.</b> Нажмите в окне ${isMac ? '⌘K' : 'Ctrl+K'} или выберите задачу выше.`);
        act = '';
      }
    }
    const btn = $('[data-send]');
    btn.dataset.act = act;
    btn.hidden = !act;
    $('[data-send-t]').textContent = act === 'open' ? L('Open it', 'Открыть') : L('Send it', 'Отправить');
    for (const k of $$('kbd', btn)) k.hidden = act === 'open';
    if (html === capNow) return;
    capNow = html;
    $('#hero-cap').innerHTML = html;
  }
  // Why a chat is the one: what it did before, in the sample world
  const WHY = {
    'fix-login-bug': L('it fixed the login before', 'этот чат уже чинил вход'), 'pricing-page': L('it made the page with the prices', 'он сделал страницу с ценами'), 'next-post': L('its outline waits for a recipe', 'его плану не хватает рецепта'),
    'write-tests': L('it writes the API tests', 'он пишет тесты API'), 'rate-limits': L('it set the limits', 'он настроил лимиты'), 'onboarding-flow': L('it is on the onboarding screens', 'он делает экраны знакомства'),
    'push-notifications': L('it built the notifications', 'он сделал уведомления'), 'weekly-plan': L('it planned the week', 'он планировал неделю'), 'dark-mode': L('it is on the toggle', 'он занят переключателем темы'),
  };
  // On a phone the task field is a picture, one per task (tools/lab-posters.mjs, route-1 … 3)
  function routeInit() {
    const ROUTES = [
      ['People get logged out again', 'fix-login-bug', 'Acme'], ['Show yearly prices first', 'pricing-page', 'Side project'], ['Add the pasta recipe to the post', 'next-post', 'Personal'],
    ];
    const img = $('#route-img');
    const chips = $$('[data-route]');
    for (const b of chips) {
      b.addEventListener('click', () => {
        const n = b.dataset.route;
        const [text, chat, space] = ROUTES[n - 1];
        for (const c of chips) c.setAttribute('aria-pressed', String(c === b));
        img.srcset = [390, 780, 1170].map((w) => `${MEDIA}route-${n}-${w}.webp ${w}w`).join(', ');
        img.alt = L(`The ⌘K field with “${text}” typed in: Real sends it to the ${chat} chat in ${space}.`, `Поле ⌘K со словами «${text}»: Real отдаёт задачу чату ${chat} в ${space}.`);
        $('#route-cap').innerHTML = L(`<b>Real picked ${chat}</b>, in ${space}: ${WHY[chat]}.`, `<b>Real выбрал ${chat}</b> в ${space}: ${WHY[chat]}.`);
        announce(L(`Real picked ${chat}, in ${space}.`, `Real выбрал ${chat} в ${space}.`));
      });
    }
    near($('#route-m'), '200px 0px', () => {
      if (!narrowMq.matches) return;
      for (const n of [2, 3]) {
        const i = new Image();
        i.sizes = img.sizes;
        i.srcset = [390, 780, 1170].map((w) => `${MEDIA}route-${n}-${w}.webp ${w}w`).join(', ');
      }
    });
  }
  function duoInit() {
    makeStage({
      name: 'mac', root: $('#duo-mac'), screen: $('#duo-mac .screen'), vw: 1104, query: 'view=map&remote=on&os=mac', chrome: 'mac',
      label: L('Use the live Mac window: dark-mode’s session. 1 or 2 answers its question', 'Открыть живое окно Mac: сессия dark-mode, 1 или 2 отвечает на её вопрос'),
      first: '.xterm-helper-textarea',
      after: openDark,
    });
  }
  async function openDark(e) {
    e.app.openChat('dark-mode');
    for (let i = 0; i < 40 && activeChat(e.doc) !== 'dark-mode'; i++) await sleep(50);
    await sleep(450);
    redrawTerminals(e);
    await sleep(350);
    // the phone shows the end of the chat: its question
    if (e.doc.querySelector('.app.mobile')) {
      for (const el of e.doc.querySelectorAll('.app.mobile *')) {
        if (el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(e.w.getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
      }
    }
  }
  function liveInit() {
    if (!LIVE) return;
    const { hero, mac, tel } = stages;
    // The page first: the copies start with the visitor's first move, or by themselves a moment after it has loaded.
    let begun = false;
    const begin = () => {
      if (begun) return;
      begun = true;
      afterLoad(() => {
        tel.load(); // the phone first: the page asks for an answer on it
        hero.load();
        near($('#duo'), '500px 0px', mac.load);
      });
    };
    for (const type of ['pointermove', 'pointerdown', 'scroll', 'keydown']) addEventListener(type, begin, { once: true, passive: true });
    afterLoad(() => setTimeout(begin, 2500));
  }
  // The tasks above the window go into Real's own task field in it, and Send presses its ⌘↵. ⌘K on the page opens the
  // field too, while the window is on screen.
  async function heroApp() {
    const { hero } = stages;
    if (!hero.embed || !hero.embed.live) await hero.load();
    if (!hero.embed || !hero.embed.live) return null;
    hero.open();
    return hero.embed.app;
  }
  function pressChip(text) {
    for (const b of $$('[data-task]')) b.setAttribute('aria-pressed', String(b.dataset.task === text));
  }
  async function giveTask(text) {
    tasks.text = text;
    pressChip(text);
    const app = await heroApp();
    if (app) await app.openPalette(text, reduce.matches ? 0 : 22);
  }
  async function sendTask() {
    const act = $('[data-send]').dataset.act;
    const app = await heroApp();
    if (!app) return;
    if (act === 'open') return app.openChat(tasks.last.name);
    if (!picked) await app.openPalette(tasks.text).then(() => app.paletteTarget(4000)).catch(() => {});
    app.sendPalette();
  }
  function driveInit() {
    for (const b of $$('[data-task]')) b.addEventListener('click', () => giveTask(b.dataset.task));
    $('[data-send]').addEventListener('click', sendTask);
    addEventListener('keydown', async (ev) => {
      if (ev.code !== 'KeyK' || !(ev.metaKey || (!isMac && ev.ctrlKey)) || ev.shiftKey || ev.altKey) return;
      const { hero } = stages;
      const r = hero.root.getBoundingClientRect();
      if (!hero.embed || !hero.embed.live || !r.width || r.top < 0 || r.top > innerHeight * 0.6) return;
      ev.preventDefault();
      const app = await heroApp();
      if (app) app.openPalette('');
    });
  }

  // Start over: a fresh load of each copy is a fresh world.
  function resetAll() {
    clearTimeout(sync.timer);
    sync.answer = null;
    Object.assign(tasks, { text: $('[data-task]').dataset.task, list: [], last: null });
    pressChip(tasks.text);
    for (const s of $$('.swap')) s.remove();
    for (const img of $$('img[data-alt]')) {
      img.alt = img.dataset.alt;
      delete img.dataset.alt;
    }
    for (const el of $$('.dim')) el.classList.remove('dim');
    for (const b of $$('.ios-a')) b.hidden = false;
    paint('needs');
    const term = $('#term');
    if (term.dataset.was) term.innerHTML = term.dataset.was;
    $('#sync-t').innerHTML = syncWas;
    for (const r of $$('.ring')) r.classList.remove('off', 'pulse');
    for (const b of resets) b.hidden = true;
    if (phone.embed) {
      phone.embed.destroy();
      phone.embed = null;
      phone.screen.classList.remove('live-on');
      if (phone.dlg.open) phoneLoad();
    }
    // what the visitor sees comes back first
    const seen = (s) => {
      const r = s.root.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < innerHeight ? 1 : 0;
    };
    const all = Object.values(stages).filter((s) => s.wanted).sort((a, b) => seen(b) - seen(a));
    for (const s of all) s.unload();
    for (const s of all) {
      s.failed = 0;
      s.load();
    }
    heroCap();
    updateDialog();
    announce(L('Started over: the sample chats are as they were.', 'Всё сначала: чаты такие, какими были.'));
  }
  const syncWas = $('#sync-t').innerHTML;
  const capWas = $('#hero-cap').innerHTML;
  for (const b of resets) {
    b.addEventListener('click', () => {
      const box = b.closest('.drive') || $('#sync');
      resetAll();
      focusOn(box);
    });
  }

  // ---------------------------------------------------------------- the phone page in a dialog (phones, tablets)
  const phone = { dlg: $('#phone-dlg'), screen: $('#pdlg-screen'), embed: null, opener: null };

  function sizePhone() {
    if (narrowMq.matches) return;
    const b = 12;
    const H = Math.min(innerHeight * 0.86, 844 + 2 * b);
    const s = (H - 2 * b) / 844;
    const W = 390 * s + 2 * b;
    const el = $('.pdlg-phone', phone.dlg);
    el.style.setProperty('--pw', `${W}px`);
    el.style.setProperty('--ps', String(s));
    el.style.setProperty('--pr', `${Math.round(0.19 * W)}px`);
    el.style.setProperty('--pb', `${b}px`);
    phone.screen.style.height = `${844 * s}px`;
  }
  function openPhone(btn) {
    phone.opener = btn;
    sizePhone();
    updateDialog();
    phone.dlg.showModal();
    // it grows from the screen it was opened from
    const src = btn.closest('.hero-phone, .card');
    const el = $('.pdlg-phone', phone.dlg);
    if (src && !reduce.matches && !narrowMq.matches && el.animate) {
      const a = src.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      if (a.width && b.width) {
        el.animate([
          { transformOrigin: '0 0', transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})` },
          { transformOrigin: '0 0', transform: 'none' },
        ], { duration: 320, easing: 'cubic-bezier(.2,0,0,1)' });
      }
    }
    if (!phone.embed) phoneLoad();
    else if (phone.embed.live) phone.embed.app.openChat('dark-mode');
  }
  async function phoneLoad() {
    const e = (phone.embed = makeEmbed('dialog', phone.screen, 'view=home', null));
    e.hooks.esc = () => phone.dlg.close();
    e.hooks.note = (text) => {
      const hint = $('#pdlg-hint');
      hint.textContent = text;
    };
    try {
      await e.ready(12000);
    } catch {
      if (phone.embed !== e) return;
      e.destroy();
      phone.embed = null;
      $('#pdlg-hint').textContent = L('The live page didn’t load here. This is a picture of it.', 'Живая страница здесь не загрузилась, это её картинка.');
      return;
    }
    if (phone.embed !== e) return;
    e.quiet(false); // the dialog is the only thing on the screen
    applyAnswer(e);
    applyTasks(e);
    e.app.openChat('dark-mode');
    for (let i = 0; i < 20 && activeChat(e.doc) !== 'dark-mode'; i++) await sleep(50);
    await sleep(250);
    if (phone.embed !== e) return;
    phone.screen.classList.add('live-on');
  }
  function updateDialog() {
    const a = sync.answer;
    const hint = $('#pdlg-hint');
    const done = $('#pdlg-done');
    hint.hidden = !!a;
    done.hidden = !a;
    $('[data-see]').hidden = !a;
    $('#pdlg-t').textContent = !a ? L('Real in a phone’s browser', 'Real в браузере телефона') : narrowMq.matches ? L('The Mac has it too', 'На Mac он тоже есть') : L('Answered', 'Ответ дан');
    if (!a) hint.innerHTML = L('<b>dark-mode</b> waits for you. Tap an answer.', '<b>dark-mode</b> ждёт вас. Нажмите ответ.');
    else done.textContent = L(`“${a.label}” is in the session now, so the Mac has it too.`, `«${a.label}» уже в сессии, значит, и на Mac тоже.`);
  }
  phone.dlg.addEventListener('close', () => {
    const { opener, see } = phone;
    phone.see = false;
    if (!see) return opener && opener.focus({ preventScroll: true });
    // answered here: the Mac, the iPhone and the terminal, which have it too, come into view and light up
    $('#sync').scrollIntoView({ block: 'start', behavior: reduce.matches ? 'auto' : 'smooth' });
    focusOn($('#sync'));
    setTimeout(() => sync.answer && light(sync.state, 'mac'), reduce.matches ? 0 : 700);
  });
  $('[data-see]').addEventListener('click', () => {
    phone.see = true;
    phone.dlg.close();
  });
  phone.dlg.addEventListener('click', (ev) => {
    if (ev.target === phone.dlg) phone.dlg.close();
  });
  $('[data-close]', phone.dlg).addEventListener('click', () => phone.dlg.close());
  // straight to the waiting chat's question; its back button leads to the list
  for (const b of $$('[data-open-phone]')) b.addEventListener('click', () => openPhone(b));
  $('.card').addEventListener('click', (ev) => {
    if (!ev.target.closest('button')) openPhone($('.card .try'));
  });
  addEventListener('resize', () => {
    if (phone.dlg.open) sizePhone();
  });

  // ---------------------------------------------------------------- keys: a tab list with one frame
  function keysInit() {
    const tabs = $$('.k-tab');
    const panels = tabs.map((t) => $(`#${t.getAttribute('aria-controls')}`));
    const btn = $('.k-play');
    const cap = $('#k-cap');
    const frame = $('.k-frame');
    let cur = 0;
    let visible = false;
    let userPaused = false;
    const videoOf = (i) => $('video', panels[i]);
    const label = (v) => {
      btn.textContent = !v.paused && !v.ended ? L('Pause', 'Пауза') : v.ended ? L('Play again', 'Ещё раз') : L('Play', 'Смотреть');
    };
    const start = (v) => {
      if (!v.getAttribute('src')) v.src = v.dataset.src;
      const p = v.play();
      if (p) p.catch(() => {});
    };
    for (const [i, p] of panels.entries()) {
      const v = videoOf(i);
      if (!v) continue;
      v.addEventListener('playing', () => p.classList.add('playing'));
      v.addEventListener('ended', () => p.classList.remove('playing')); // back to the poster: the clips fade out at the end
      for (const type of ['play', 'pause', 'ended']) v.addEventListener(type, () => i === cur && label(v));
    }
    // a clip left before its end goes back to its poster: its first frames are dark
    function rewind(v, p) {
      if (!v.paused) v.pause();
      if (v.currentTime) v.currentTime = 0;
      p.classList.remove('playing');
    }
    function playState() {
      panels.forEach((p, i) => {
        const v = videoOf(i);
        if (v && i !== cur) rewind(v, p);
      });
      const v = videoOf(cur);
      btn.hidden = !v;
      const note = $('.k-note', panels[cur]);
      cap.textContent = note ? note.textContent : '';
      if (!v) return;
      if (visible && !userPaused && !reduce.matches && !narrowMq.matches && !saveData) start(v);
      else if (!visible && !userPaused) rewind(v, panels[cur]);
      else if (!v.paused) v.pause();
      label(v);
    }
    function select(i, focus) {
      if (i === cur) return;
      const old = panels[cur];
      tabs[cur].setAttribute('aria-selected', 'false');
      tabs[cur].tabIndex = -1;
      cur = i;
      tabs[i].setAttribute('aria-selected', 'true');
      tabs[i].tabIndex = 0;
      if (focus) tabs[i].focus();
      const p = panels[i];
      p.hidden = false;
      requestAnimationFrame(() => {
        p.classList.add('on');
        old.classList.remove('on');
      });
      setTimeout(() => {
        if (panels[cur] !== old) old.hidden = true;
      }, reduce.matches ? 0 : 220);
      userPaused = false;
      playState();
    }
    // a phone: each item has its own square poster; a tap plays its clip there, a second tap pauses it
    function playSmall(i) {
      const box = $('.k-sm', tabs[i]);
      const src = videoOf(i) && videoOf(i).dataset.src;
      if (!src) return;
      let v = $('video', box);
      if (!v) {
        v = d.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.setAttribute('playsinline', '');
        v.setAttribute('aria-hidden', 'true');
        v.style.objectPosition = getComputedStyle($('img', box)).objectPosition;
        v.src = src;
        box.appendChild(v);
      }
      for (const o of $$('.k-sm video')) if (o !== v) o.pause();
      v.hidden = false;
      v.onended = () => (v.hidden = true);
      if (v.paused || v.ended) start(v);
      else v.pause();
    }
    tabs.forEach((t, i) => t.addEventListener('click', () => {
      if (narrowMq.matches) {
        select(i);
        playSmall(i);
      } else select(i);
    }));
    $('.k-list').addEventListener('keydown', (ev) => {
      const i = tabs.indexOf(d.activeElement);
      if (i < 0) return;
      const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      tabs[(to + tabs.length) % tabs.length].focus();
    });
    btn.addEventListener('click', () => {
      const v = videoOf(cur);
      if (!v) return;
      if (v.paused || v.ended) {
        userPaused = false;
        if (v.ended) v.currentTime = 0;
        start(v);
      } else {
        userPaused = true;
        v.pause();
      }
    });
    // a clip plays only while its item is selected and the frame at least half on screen
    new IntersectionObserver((ents) => {
      visible = ents[ents.length - 1].intersectionRatio >= 0.5;
      playState();
    }, { threshold: [0, 0.5, 1] }).observe(frame);
    playState();
  }

  // A clip plays while it is half on screen, or with its button; on a phone only with the button.
  function clipInit(box) {
    const v = $('video', box);
    const btn = $('.k-play', box);
    const frame = $('.clip-f', box);
    let paused = narrowMq.matches || reduce.matches || saveData;
    const play = () => {
      if (!v.getAttribute('src')) v.src = v.dataset.src;
      const p = v.play();
      if (p) p.catch(() => {});
    };
    const label = () => (btn.textContent = !v.paused && !v.ended ? L('Pause', 'Пауза') : v.ended ? L('Play again', 'Ещё раз') : L('Play', 'Смотреть'));
    v.addEventListener('playing', () => frame.classList.add('playing'));
    v.addEventListener('ended', () => frame.classList.remove('playing'));
    for (const type of ['play', 'pause', 'ended']) v.addEventListener(type, label);
    btn.hidden = false;
    label();
    btn.addEventListener('click', () => {
      paused = !v.paused && !v.ended;
      if (paused) v.pause();
      else play();
    });
    new IntersectionObserver((ents) => {
      const seen = ents[ents.length - 1].intersectionRatio >= 0.5;
      if (!seen) v.pause();
      else if (!paused && !v.ended) play();
    }, { threshold: [0, 0.5, 1] }).observe(frame);
  }

  // ---------------------------------------------------------------- small things
  function copyInit() {
    for (const b of $$('[data-copy]')) {
      b.addEventListener('click', async () => {
        let ok = false;
        try {
          await navigator.clipboard.writeText(b.dataset.copy);
          ok = true;
        } catch {
          const code = b.parentElement.querySelector('code');
          if (code) getSelection().selectAllChildren(code);
        }
        const was = b.textContent;
        b.textContent = ok ? L('Copied', 'Скопировано') : L('Press ⌘C', 'Нажмите ⌘C');
        setTimeout(() => (b.textContent = was), 1600);
      });
    }
    const share = $('[data-share]');
    share.addEventListener('click', async () => {
      const url = location.href.split('#')[0];
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Real', text: L('Real: the place where you and your coding agents work together. For a Mac or a Windows PC.', 'Real: место, где вы работаете вместе с агентами. Для Mac и Windows.'), url });
        } catch { /* closed */ }
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        share.textContent = L('Link copied', 'Ссылка скопирована');
      } catch {
        share.textContent = url;
      }
      setTimeout(() => (share.textContent = L('Share link', 'Отправить ссылку')), 2000);
    });
  }
  function textOnlyInit() {
    const set = (on) => {
      h.classList.toggle('text-only', on);
      if (on) {
        for (const s of Object.values(stages)) s.unload();
        for (const v of $$('video')) v.pause();
      } else if (LIVE) for (const s of Object.values(stages)) s.load();
    };
    addEventListener('hashchange', () => location.hash === '#text-only' && set(true));
    $('.to-full').addEventListener('click', () => set(false));
  }
  function barInit() {
    const bar = $('.bar');
    const on = () => bar.classList.toggle('scrolled', scrollY > 4);
    addEventListener('scroll', on, { passive: true });
    on();
  }
  // Frames enter once, at 20 % on screen, left to right; text never moves.
  function revealInit() {
    if (reduce.matches || !('IntersectionObserver' in window)) return;
    const groups = [$$('.duo .scr'), ...$$('.pair').map((el) => $$('.clip', el)), [$('.k-frame')]];
    h.classList.add('anim');
    for (const els of groups) {
      els.forEach((el, i) => {
        el.classList.add('reveal');
        el.style.setProperty('--i', String(i));
      });
      const io = new IntersectionObserver((ents) => {
        if (!ents.some((x) => x.isIntersecting)) return;
        io.disconnect();
        els.forEach((el) => el.classList.add('in'));
      }, { threshold: 0.2 });
      io.observe(els[0].parentElement);
    }
  }

  // ---------------------------------------------------------------- posters (site/tools/lab-posters.mjs)
  // ?poster=1: a bare page that makes one staged copy of the app at its virtual size, so a poster shows exactly what
  // the live window shows. The script calls window.__labPoster(kind) and screenshots the copy.
  function posterInit() {
    h.classList.add('poster-mode');
    const css = d.createElement('style');
    css.textContent = 'body>*{display:none!important}body{margin:0}.poster-host{display:block!important;position:fixed;left:0;top:0}' +
      '.poster-host .app-frame{position:static;opacity:1;transform:none;pointer-events:auto}';
    d.head.appendChild(css);
    window.__labPoster = async (kind, opt = {}) => {
      if (kind.startsWith('route-')) return routePoster(Number(kind.slice(6)));
      const narrow = /^(narrow|tile-phone)/.test(kind);
      const duo = kind.startsWith('duo-mac');
      const host = d.createElement('div');
      host.className = 'poster-host';
      d.body.appendChild(host);
      const chrome = /^(hero|duo)-mac/.test(kind) ? 'mac' : null;
      const e = makeEmbed(kind.startsWith('hero') ? 'poster-hero' : 'poster', host, narrow ? 'view=home' : `view=map&remote=on${kind.startsWith('hero-win') ? '&host=windows' : '&os=mac'}`, chrome);
      e.f.style.width = narrow ? '390px' : duo ? '1104px' : '1280px';
      e.f.style.height = kind.startsWith('tile') ? '740px' : narrow ? '844px' : duo ? '672px' : '800px';
      await e.ready(20000);
      e.quiet(false);
      const w = e.w;
      const out = {};
      const settle = () => e.app.settled(8000).catch(() => {});
      if (/^(tile|narrow).*(answered|done)/.test(kind)) {
        w.__orbitFixtureType('dark-mode', OPTIONS[0]);
        await sleep(400);
        if (kind.endsWith('done')) w.__orbitFixtureFinish('dark-mode');
        await sleep(200);
      }
      if (kind.startsWith('hero')) {
        await settle();
        await e.app.openPalette(tasks.text);
        await e.app.paletteTarget(4000);
        await sleep(600);
      } else if (kind.startsWith('narrow')) {
        await sleep(900);
        const row = [...e.doc.querySelectorAll('.app.mobile *')].find((el) => el.children.length && /^dark-mode/.test((el.textContent || '').trim()) && el.getBoundingClientRect().height < 120 && el.getBoundingClientRect().height > 40);
        if (row) {
          const b = row.getBoundingClientRect();
          out.ring = { x: +((100 * b.left) / 390).toFixed(3), y: +((100 * b.top) / 844).toFixed(3), w: +((100 * b.width) / 390).toFixed(3), h: +((100 * b.height) / 844).toFixed(3) };
        }
      } else if (duo) {
        const m = /(working|done)(\d)/.exec(kind);
        if (m) w.__orbitFixtureType('dark-mode', OPTIONS[m[2] - 1]);
        await openDark(e);
        if (m && m[1] === 'done') w.__orbitFixtureFinish('dark-mode');
        await sleep(400);
        redrawTerminals(e);
        await sleep(900);
        e.doc.querySelectorAll('.toast, .toasts').forEach((t) => (t.style.display = 'none'));
        e.doc.activeElement && e.doc.activeElement.blur();
      } else if (kind.startsWith('tile-phone')) {
        await sleep(700);
      } else if (kind === 'keys-note') {
        await openDark(e); // the tool then selects words in the terminal and presses ⇧⌘J
      } else if (kind === 'keys-voice') {
        await openDark(e); // the recording with three ideas, open in AJournal beside the chat
        $('.ab-journal', e.doc).click();
        await sleep(600);
        $$('.jn-note-row', e.doc).find((el) => /On the way home/.test(el.textContent)).click();
        await sleep(900);
      } else if (kind === 'usage') {
        e.app.showSidebar(false);
        $('.ab-usage', e.doc).click();
        await sleep(1200);
      } else if (kind.startsWith('keys-find')) {
        await settle();
        await e.app.openPalette(opt.query || 'cookie');
        await sleep(1400);
      }
      // the status dots blink on one clock: in a picture they are on
      const on = e.doc.createElement('style');
      on.textContent = '.dot{opacity:1!important}';
      e.doc.head.appendChild(on);
      out.ready = true;
      return out;
    };
    // The task field alone, as wide as a phone: the panel Real for Mac opens with ⌥Space (?palette=1)
    async function routePoster(n) {
      const f = d.createElement('iframe');
      f.className = 'app-frame';
      f.style.cssText = 'width:390px;height:300px;background:#1f1f1f';
      f.src = `${APP}?fixtures=1&demo=simple&theme=dark&palette=1`;
      const host = d.createElement('div');
      host.className = 'poster-host';
      host.append(f);
      d.body.appendChild(host);
      const make = await driver();
      const app = make(f);
      for (let i = 0; i < 200 && !(f.contentDocument && f.contentDocument.querySelector('.pal-input:not([disabled])')); i++) await sleep(50);
      const e = { name: 'poster', f, w: f.contentWindow, doc: f.contentDocument, hooks: {}, timers: [], note() {} };
      stage(e, null);
      const foot = e.doc.createElement('style'); // room for the two keys that send
      foot.textContent = '.pal-footer>span:nth-child(n+3){display:none}';
      e.doc.head.appendChild(foot);
      await sleep(300);
      e.w.__labQuiet = false;
      app.typePalette($(`[data-route="${n}"]`).textContent);
      await app.paletteTarget(4000);
      await sleep(900);
      return { ready: true };
    }
  }

  // ---------------------------------------------------------------- start
  if (POSTER) return posterInit();
  copyInit();
  barInit();
  textOnlyInit();
  keysInit();
  for (const box of $$('[data-clip]')) clipInit(box);
  revealInit();
  heroInit();
  duoInit();
  stateInit();
  driveInit();
  routeInit();
  liveInit();
})();
