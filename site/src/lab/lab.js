// Real Lab v2: the page's behaviour, a layer on a page that works without it. The live app is the real web UI on its
// sample data (/lab/app/, built by site/tools/lab-app.mjs), driven through app/lab-driver.js: in the hero window on a
// desktop (poster first, swapped in when ready), and in the phone dialog. "Answer once, every screen updates": an answer
// to dark-mode in one copy is passed to the others with the fixture world's own hook (__orbitFixtureType), and the
// posters and the drawn terminal show it too. Also: the Keys tabs and their clips, copy and share, the text-only
// version, and ?poster=1 for site/tools/lab-posters.mjs (the posters come from the same staging as the live app).
(() => {
  'use strict';
  const d = document;
  const h = d.documentElement;
  const $ = (s, el = d) => el.querySelector(s);
  const $$ = (s, el = d) => [...el.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const narrowMq = matchMedia('(max-width: 767px)');
  const desktopMq = matchMedia('(pointer: fine) and (min-width: 1024px)');
  const saveData = !!(navigator.connection && navigator.connection.saveData);
  const isWin = h.classList.contains('os-win');
  const POSTER = new URLSearchParams(location.search).has('poster');
  const APP = 'app/';
  const MEDIA = '../media/lab/';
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
  // What the page changes inside it, without touching the app's code: the developer markers and the controls that only
  // fail or print fixture text on sample data (Open in VS Code, New chat), and the stand-in router's confidence and
  // reason, which must not pass for the real router's judgement. With the Mac frame its title bar leaves room for the
  // window's lights, as a full-size-content macOS window does.
  const STAGE_CSS = '.map-hints,.map-hints-btn{display:none!important}' +
    '.pal-item .conf,.pal-item.route .pal-reason:not(.pal-snippet){display:none!important}' +
    '.row-add,[data-lab-hide]{display:none!important}';
  const MAC_CSS = '.titlebar{padding-left:72px}.titlebar .brand{visibility:hidden}';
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
    if (name === 'hero') f.tabIndex = -1;
    f.src = `${APP}?theme=dark&${query}`;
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
    st.textContent = STAGE_CSS + (chrome === 'mac' ? MAC_CSS : '');
    doc.head.appendChild(st);
    const scan = () => {
      for (const el of doc.querySelectorAll('button:not([data-lab-hide]), a:not([data-lab-hide]), [role="menuitem"]:not([data-lab-hide]), .pal-item:not([data-lab-hide])')) {
        const t = (el.textContent || '').trim();
        const ti = el.getAttribute('title') || el.getAttribute('aria-label') || '';
        if (t === 'Open in VS Code' || /^New chat\b/i.test(t) || /^New chat\b/i.test(ti)) el.setAttribute('data-lab-hide', '');
      }
    };
    scan();
    new w.MutationObserver(scan).observe(doc.body, { childList: true, subtree: true });
    const stop = (ev) => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    w.addEventListener('keydown', (ev) => {
      // New chat (⌘N) opens a chat whose sample terminal has nothing to show
      if ((ev.metaKey || ev.ctrlKey) && ev.code === 'KeyN') return stop(ev);
      const t = ev.target;
      if (!t || !t.classList || !t.classList.contains('xterm-helper-textarea')) return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.isComposing) return;
      // The sample terminals print a canned reply on Enter: dark-mode's question gets its answer instead (Enter or 1
      // picks the first option, 2 the second), and the other chats say plainly that they don't run here.
      const chat = activeChat(doc);
      if (chat === 'dark-mode' && !sync.answer && /^(Enter|1|2)$/.test(ev.key)) {
        stop(ev);
        answerFrom(e, OPTIONS[ev.key === '2' ? 1 : 0]);
      } else if (ev.key === 'Enter') {
        stop(ev);
        e.note(chat === 'dark-mode' ? 'dark-mode has its answer and is on it.' : 'Sample chats don’t run in this page. dark-mode’s question is the one to answer here.');
      }
    }, true);
    // Esc that the app has no use for (nothing open in it) gives the page back
    let busyAtEsc = false;
    w.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') busyAtEsc = !!doc.querySelector(OVERLAYS);
    }, true);
    w.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !busyAtEsc && !ev.defaultPrevented && e.hooks.esc) e.hooks.esc();
    });
    const touched = () => e.hooks.interact && e.hooks.interact();
    for (const type of ['pointerdown', 'keydown', 'wheel']) w.addEventListener(type, touched, { capture: true, passive: true });
  }

  // Every action the sample world is asked for is in __orbitFixtureRequests: the first one is a state change (the
  // window offers Reset), and a message to dark-mode is its answer (a typed one, or ↓ × n + Enter for option n + 1).
  function watch(e) {
    let seen = 0;
    e.timers.push(setInterval(() => {
      const reqs = (e.w && e.w.__orbitFixtureRequests) || [];
      for (; seen < reqs.length; seen++) {
        const r = reqs[seen];
        if (r.method === 'GET') continue;
        if (e.hooks.change) e.hooks.change();
        if (r.method === 'POST' && e.darkId && r.path === `/api/agents/${e.darkId}/send` && r.body) {
          const keys = /^((?:\x1b\[B)*)\r$/.exec(r.body.text || '');
          const label = r.body.submit ? String(r.body.text || '').trim().slice(0, 80) : keys ? OPTIONS[keys[1].length / 3] : '';
          if (label) onAnswered(label, e.name);
        }
      }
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
  const sync = { answer: null };

  function answerFrom(e, label) {
    if (sync.answer) return;
    sync.answer = { label, source: e.name, at: Date.now() };
    applyAnswer(e);
    if (e.name === 'hero') e.note(`Answered: “${label}”. dark-mode is working on it now.`);
    spread();
  }
  function onAnswered(label, source) {
    if (sync.answer) return;
    sync.answer = { label, source, at: Date.now() };
    spread();
  }
  // The same session in another copy: the answer goes in, and the chat finishes when the first one does (about 9 s).
  function applyAnswer(e) {
    if (!e || !e.live || !e.w.__orbitFixtureType) return;
    e.w.__orbitFixtureType('dark-mode', sync.answer.label);
    setTimeout(() => redrawTerminals(e), 150);
    const left = 9000 - (Date.now() - sync.answer.at);
    if (left < 300) setTimeout(() => e.w && e.w.__orbitFixtureFinish && e.w.__orbitFixtureFinish('dark-mode'), 300);
    setTimeout(() => redrawTerminals(e), Math.max(left, 300) + 400);
  }
  function spread() {
    const a = sync.answer;
    for (const e of [hero.embed, phone.embed]) if (e && e.live && e.name !== a.source) applyAnswer(e);
    ringsOff();
    showReset();
    const n = OPTIONS.indexOf(a.label) + 1;
    const steps = [];
    if (!hero.win.classList.contains('live-on')) {
      const which = isWin ? 'win' : 'mac';
      steps.push(() => swap($(`.poster-${which}`, hero.screen), `hero-${which}-answered`, [1280, 2560], 'Real with sample data: on the Map, dark-mode in Acme › website is blue now: working.'));
    }
    steps.push(() => swap($('.narrow .poster'), 'narrow-answered', [390, 780, 1170], 'Real’s phone layout with sample data: dark-mode is under Working now.'));
    steps.push(() => answerTerminal(a.label));
    steps.push(() => swap($('.t-mac .shot'), 'tile-mac-answered', [544, 1088], 'Real on a Mac: dark-mode has its answer and works again; its dot is blue.'));
    if (n) steps.push(() => swap($('.t-phone .shot'), `tile-phone-answered${n}`, [320, 480], `Real in a phone’s browser: dark-mode answered “${a.label}”, and working.`));
    steps.forEach((fn, i) => setTimeout(fn, reduce.matches ? 0 : i * 80));
    caption('.t-term .c2', 'Shows the answer, and the agent at work');
    caption('.t-mac .c2', 'dark-mode turns blue: working');
    caption('.t-phone .c2', a.source === 'phone' ? 'Answered here' : 'Shows the answer too');
    const capL = $('.stage-cap > span');
    capL.dataset.was ??= capL.innerHTML;
    capL.innerHTML = '<span class="dot dot-working" aria-hidden="true"></span><b>dark-mode</b> has its answer and is working again.';
    const note = $('#sync-note');
    note.innerHTML = '<span class="dot dot-working" aria-hidden="true"></span>' + (a.source === 'phone'
      ? 'You answered in the phone page. The window at the top and these screens show dark-mode working now: it is one session.'
      : 'You answered in the window at the top. These screens show dark-mode working too: it is one session.');
    note.hidden = false;
    updateDialogText();
    announce(`dark-mode answered: “${a.label}”. It is working again, on every screen of this page.`);
  }
  // A poster cross-fades to its "answered" twin (tools/lab-posters.mjs), made from the same embed.
  function swap(img, base, widths, alt) {
    if (!img) return;
    img.dataset.alt ??= img.alt;
    const s = d.createElement('img');
    s.className = 'swap';
    s.alt = '';
    s.setAttribute('aria-hidden', 'true');
    s.sizes = img.sizes || '100vw';
    s.srcset = widths.map((w) => `${MEDIA}${base}-${w}.webp ${w}w`).join(', ');
    s.src = `${MEDIA}${base}-${widths[0]}.webp`;
    s.decoding = 'async';
    s.onload = () => requestAnimationFrame(() => s.classList.add('on'));
    img.after(s);
    img.alt = alt;
  }
  function caption(sel, text) {
    const el = $(sel);
    el.dataset.was ??= el.innerHTML;
    el.textContent = text;
  }
  // The drawn terminal (the one thing on the page not made from Real): the question answered, the agent at work.
  function answerTerminal(label) {
    const pre = $('.t-term pre');
    pre.dataset.was ??= pre.innerHTML;
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const lines = pre.dataset.was.split('\n');
    const keep = lines.slice(0, lines.findIndex((l) => l.includes('╭')));
    const words = label.split(' ');
    const wrapped = [];
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > 30) {
        wrapped.push(line);
        line = w;
      } else line = (line + ' ' + w).trim();
    }
    wrapped.push(line);
    const answer = wrapped.map((l, i) => `<span class="p">${i ? '  ' : '&gt; '}</span>${esc(l)}`).join('\n');
    pre.style.opacity = '0';
    setTimeout(() => {
      pre.innerHTML = keep.join('\n').replace(/\n+$/, '') + '\n\n' + answer + '\n\n<span class="wk">✻ Working…</span> <span class="p">(esc to interrupt)</span>';
      pre.style.opacity = '';
    }, reduce.matches ? 0 : 120);
  }
  function resetAnswered() {
    sync.answer = null;
    for (const s of $$('.swap')) s.remove();
    for (const img of $$('img[data-alt]')) {
      img.alt = img.dataset.alt;
      delete img.dataset.alt;
    }
    for (const el of $$('[data-was]')) {
      el.innerHTML = el.dataset.was;
      delete el.dataset.was;
    }
    $('#sync-note').hidden = true;
    updateDialogText();
  }

  // ---------------------------------------------------------------- the hero window
  const hero = {
    win: $('#hero-win'),
    screen: $('#hero-screen'),
    pill: $('#hero-win .live-t'),
    reset: $('#hero-win .live-reset'),
    note: $('#hero-win .frame-note'),
    cap: $('#hero-cap-r'),
    embed: null,
    gate: null,
    gated: true,
    touched: false,
  };
  const rings = () => $$('.ring');
  function ringsOff() {
    for (const r of rings()) r.classList.add('off');
  }
  function setPill(text) {
    for (const t of $$('.live-t')) t.textContent = text;
  }
  function showReset() {
    if (!hero.embed && !phone.embed) return;
    hero.pill.hidden = true;
    hero.reset.hidden = false;
  }
  let noteTimer = 0;
  function frameNote(text) {
    hero.note.textContent = text;
    hero.note.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => (hero.note.hidden = true), 5000);
  }

  function heroInit() {
    new ResizeObserver(() => hero.win.style.setProperty('--k', String(hero.screen.clientWidth / 1280))).observe(hero.screen);
    // the ring around the waiting chip pulses twice once the window has been on screen for a second
    const ringIo = new IntersectionObserver((ents) => {
      if (!ents.some((x) => x.isIntersecting)) return;
      ringIo.disconnect();
      if (!reduce.matches) setTimeout(() => rings().forEach((r) => r.classList.add('pulse')), 1000);
    }, { threshold: 0.4 });
    ringIo.observe(narrowMq.matches ? $('.narrow .card') : hero.screen);
    if (narrowMq.matches) return; // a phone: the card's Try it live opens the dialog
    if (!desktopMq.matches || saveData) {
      hero.win.classList.add('tap-live');
      return;
    }
    // After load and idle, if the window is on screen; at once when the pointer or the focus reaches it.
    const go = () => heroLoad();
    hero.win.addEventListener('pointerenter', go, { once: true });
    hero.win.addEventListener('focusin', go, { once: true });
    const later = () => idle(() => {
      const io = new IntersectionObserver((ents) => {
        if (ents.some((x) => x.isIntersecting)) {
          io.disconnect();
          go();
        }
      });
      io.observe(hero.win);
    });
    if (d.readyState === 'complete') later();
    else addEventListener('load', later, { once: true });
  }

  async function heroLoad() {
    if (hero.embed || h.classList.contains('text-only')) return;
    const e = (hero.embed = makeEmbed('hero', hero.screen, 'view=map', isWin ? 'win' : 'mac', $('.ring', hero.screen)));
    e.hooks.note = frameNote;
    e.hooks.interact = heroTouched;
    e.hooks.change = showReset;
    e.hooks.esc = () => gate(true);
    try {
      await e.ready(8000);
    } catch {
      if (hero.embed !== e) return;
      e.destroy();
      hero.embed = null;
      setHeroPill('Sample screenshot');
      hero.cap.textContent = 'A screenshot of Real’s interface with sample data.';
      return;
    }
    if (hero.embed !== e) return;
    const r = e.app.rectOf('dark-mode');
    if (r) setRing($('.ring', hero.screen), r, 1280, 800);
    if (sync.answer) applyAnswer(e);
    gate(false);
    hero.win.classList.add('live-on');
  }
  function setHeroPill(text) {
    hero.pill.textContent = text;
  }
  function setRing(el, r, vw, vh) {
    const pct = (v, of) => `${((100 * v) / of).toFixed(3)}%`;
    el.style.setProperty('--rx', pct(r.x1, vw));
    el.style.setProperty('--ry', pct(r.y1, vh));
    el.style.setProperty('--rw', pct(r.x2 - r.x1, vw));
    el.style.setProperty('--rh', pct(r.y2 - r.y1, vh));
  }

  // Until the first click the window is a picture to the wheel (the Map would zoom instead of the page scrolling). The
  // click that opens it passes through to the app; Esc in the app, a click or the focus elsewhere gives the page back.
  function gate(focus) {
    const e = hero.embed;
    if (!e || !e.live) return;
    if (!hero.gate) {
      const g = (hero.gate = d.createElement('button'));
      g.type = 'button';
      g.className = 'gate';
      g.setAttribute('aria-label', 'Use the live app: Real’s interface with sample data');
      g.addEventListener('click', ungate);
      hero.screen.insertBefore(g, $('.ring', hero.screen));
    }
    hero.gated = true;
    hero.gate.hidden = false;
    e.f.tabIndex = -1;
    setHeroPill('Live · sample data · click to use');
    if (focus) hero.gate.focus();
  }
  function ungate(ev) {
    const e = hero.embed;
    hero.gated = false;
    hero.gate.hidden = true;
    e.f.tabIndex = 0;
    heroTouched();
    if (!hero.pill.hidden) setHeroPill('Live · sample data');
    if (ev && ev.detail > 0) {
      // the click goes on to what is under it, as the visitor meant it
      const fr = e.f.getBoundingClientRect();
      const k = fr.width / 1280;
      const x = (ev.clientX - fr.left) / k;
      const y = (ev.clientY - fr.top) / k;
      const t = e.doc.elementFromPoint(x, y);
      if (t) {
        const o = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: e.w };
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          t.dispatchEvent(new (type.startsWith('pointer') ? e.w.PointerEvent : e.w.MouseEvent)(type, { buttons: type.endsWith('down') ? 1 : 0, ...o }));
        }
        if (t.focus && /^(INPUT|TEXTAREA|BUTTON|A)$/.test(t.tagName)) t.focus();
      }
      e.f.focus({ preventScroll: true });
    } else {
      e.f.focus({ preventScroll: true });
      const first = e.doc.querySelector('.command-center, button, [tabindex="0"]');
      if (first) first.focus({ preventScroll: true });
    }
  }
  function heroTouched() {
    if (hero.touched) return;
    hero.touched = true;
    ringsOff();
  }
  d.addEventListener('pointerdown', (ev) => {
    if (hero.embed && !hero.gated && !hero.win.contains(ev.target)) gate(false);
  });
  d.addEventListener('focusin', (ev) => {
    if (hero.embed && !hero.gated && ev.target !== hero.embed.f && !hero.win.contains(ev.target)) gate(false);
  });
  hero.reset.addEventListener('click', resetAll);

  // Reset: the sample world starts over everywhere (a fresh load of each copy is a fresh world).
  function resetAll() {
    resetAnswered();
    hero.touched = false;
    for (const r of rings()) r.classList.remove('off', 'pulse');
    hero.reset.hidden = true;
    hero.pill.hidden = false;
    if (phone.embed) {
      phone.embed.destroy();
      phone.embed = null;
      phone.screen.classList.remove('live-on');
      if (phone.dlg.open) phoneLoad();
    }
    if (hero.embed) {
      hero.embed.destroy();
      hero.embed = null;
      hero.win.classList.remove('live-on');
      if (hero.gate) hero.gate.hidden = true;
      setHeroPill('Sample data');
      hero.screen.setAttribute('tabindex', '-1');
      hero.screen.focus({ preventScroll: true });
      heroLoad().then(() => {
        if (d.activeElement === hero.screen && hero.gate && !hero.gate.hidden) hero.gate.focus({ preventScroll: true });
      });
    }
    announce('Reset: dark-mode waits for an answer again.');
  }

  // ---------------------------------------------------------------- the phone page, live, in a dialog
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
  function openPhone(btn, chat) {
    phone.opener = btn;
    phone.chat = chat || null;
    sizePhone();
    updateDialogText();
    phone.dlg.showModal();
    // it grows from the screen it was opened from
    const from = btn.closest('.tile, .card, .win');
    const src = from && (from.querySelector('.phone') || from);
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
    else if (phone.embed.live && chat) phone.embed.app.openChat(chat);
  }
  async function phoneLoad() {
    const e = (phone.embed = makeEmbed('phone', phone.screen, 'view=home', null));
    e.hooks.esc = () => phone.dlg.close();
    e.hooks.change = showReset;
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
      $('#pdlg-hint').textContent = 'The live page didn’t load here. This is a picture of it.';
      return;
    }
    if (phone.embed !== e) return;
    if (sync.answer) applyAnswer(e);
    if (phone.chat) {
      e.app.openChat(phone.chat);
      for (let i = 0; i < 20 && activeChat(e.doc) !== phone.chat; i++) await sleep(50);
      await sleep(250);
    }
    if (phone.embed !== e) return;
    phone.screen.classList.add('live-on');
  }
  function updateDialogText() {
    const a = sync.answer;
    const hint = $('#pdlg-hint');
    const done = $('#pdlg-done');
    hint.hidden = !!a;
    done.hidden = !a;
    if (!a) {
      hint.innerHTML = phone.chat ? '<b>dark-mode</b> waits for you. Tap an answer.' : 'Tap <b>dark-mode</b> under Needs you, then tap an answer.';
      return;
    }
    done.textContent = '';
    const p = d.createElement('span');
    p.textContent = a.source === 'phone'
      ? `Answered: “${a.label}”. dark-mode works again here, and in the window at the top of the page. `
      : 'Already answered in the window at the top: this phone shows the same session working. ';
    const link = d.createElement('a');
    link.href = '#top';
    link.textContent = 'See the window';
    link.addEventListener('click', () => phone.dlg.close());
    done.append(p, link);
  }
  phone.dlg.addEventListener('close', () => {
    if (phone.opener && phone.opener.isConnected) phone.opener.focus({ preventScroll: true });
  });
  phone.dlg.addEventListener('click', (ev) => {
    if (ev.target === phone.dlg) phone.dlg.close();
  });
  $('[data-close]', phone.dlg).addEventListener('click', () => phone.dlg.close());
  for (const b of $$('[data-open-phone]')) b.addEventListener('click', () => openPhone(b, b.dataset.openPhone));
  // a tap on the card's waiting chat opens it there, as it would in Real; anywhere else on the card, the list
  $('.card').addEventListener('click', (ev) => {
    if (ev.target.closest('button')) return;
    const r = $('.card .ring').getBoundingClientRect();
    openPhone($('.card .try'), ev.clientY > r.top && ev.clientY < r.bottom ? 'dark-mode' : '');
  });
  addEventListener('resize', () => phone.dlg.open && sizePhone());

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
      btn.textContent = !v.paused && !v.ended ? 'Pause' : v.ended ? 'Play again' : 'Play';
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
      for (const type of ['play', 'pause', 'ended']) v.addEventListener(type, () => i === cur && label(v));
    }
    function playState() {
      panels.forEach((p, i) => {
        const v = videoOf(i);
        if (v && i !== cur && !v.paused) v.pause();
      });
      const v = videoOf(cur);
      btn.hidden = !v;
      const note = $('.k-note', panels[cur]);
      cap.textContent = note ? note.textContent : '';
      if (!v) return;
      if (visible && !userPaused && !reduce.matches && !narrowMq.matches) start(v);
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
        b.textContent = ok ? 'Copied' : 'Press ⌘C';
        setTimeout(() => (b.textContent = 'Copy'), 1600);
      });
    }
    const share = $('[data-share]');
    share.addEventListener('click', async () => {
      const url = location.href.split('#')[0];
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Real', text: 'Real: all your coding agents, one window. For a Mac or a Windows PC.', url });
        } catch { /* closed */ }
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        share.textContent = 'Link copied';
      } catch {
        share.textContent = url;
      }
      setTimeout(() => (share.textContent = 'Share link'), 2000);
    });
  }
  function textOnlyInit() {
    const set = (on) => {
      h.classList.toggle('text-only', on);
      if (on && hero.embed) {
        hero.embed.destroy();
        hero.embed = null;
        hero.win.classList.remove('live-on');
        if (hero.gate) hero.gate.hidden = true;
        for (const v of $$('video')) v.pause();
      }
      if (!on) heroLoad();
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
    const groups = [$$('.lineup .tile'), [$('.k-frame')]];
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
      const narrow = /^(narrow|tile-phone)/.test(kind);
      const host = d.createElement('div');
      host.className = 'poster-host';
      d.body.appendChild(host);
      const chrome = /^hero-mac|^keys/.test(kind) ? (kind.startsWith('keys') ? null : 'mac') : null;
      const e = makeEmbed('poster', host, narrow ? 'view=home' : 'view=map', chrome);
      e.f.style.width = narrow ? '390px' : '1280px';
      e.f.style.height = narrow ? '844px' : '800px';
      await e.ready(20000);
      const w = e.w;
      const out = {};
      const settle = () => e.app.settled(8000).catch(() => {});
      if (/answered/.test(kind) && !/^tile-phone/.test(kind)) {
        w.__orbitFixtureType('dark-mode', OPTIONS[0]);
        await sleep(400);
      }
      if (kind.startsWith('hero')) {
        await settle();
        await sleep(600);
        const r = e.app.rectOf('dark-mode');
        if (r) out.ring = { x: +((100 * r.x1) / 1280).toFixed(3), y: +((100 * r.y1) / 800).toFixed(3), w: +((100 * (r.x2 - r.x1)) / 1280).toFixed(3), h: +((100 * (r.y2 - r.y1)) / 800).toFixed(3) };
      } else if (kind.startsWith('narrow')) {
        await sleep(900);
        const row = [...e.doc.querySelectorAll('.app.mobile *')].find((el) => el.children.length && /^dark-mode/.test((el.textContent || '').trim()) && el.getBoundingClientRect().height < 120 && el.getBoundingClientRect().height > 40);
        if (row) {
          const b = row.getBoundingClientRect();
          out.ring = { x: +((100 * b.left) / 390).toFixed(3), y: +((100 * b.top) / 844).toFixed(3), w: +((100 * b.width) / 390).toFixed(3), h: +((100 * b.height) / 844).toFixed(3) };
        }
      } else if (kind.startsWith('tile-mac')) {
        e.app.showSidebar(false);
        await sleep(300);
        e.app.openChat('dark-mode');
        await sleep(1600);
        if (/answered/.test(kind)) {
          redrawTerminals(e);
          await sleep(900);
        }
        e.doc.activeElement && e.doc.activeElement.blur();
      } else if (kind.startsWith('tile-phone')) {
        e.app.openChat('dark-mode');
        await sleep(1500);
        const n = (/answered(\d)/.exec(kind) || [])[1];
        if (n) out.tap = [...e.doc.querySelectorAll('button, [role="button"]')].filter((b) => (b.textContent || '').includes(OPTIONS[n - 1])).map((b) => {
          const r = b.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })[0] || null;
        const sc = [...e.doc.querySelectorAll('*')].filter((el) => el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY));
        for (const el of sc) el.scrollTop = el.scrollHeight;
      } else if (kind.startsWith('keys-find')) {
        await settle();
        await e.app.openPalette(opt.query || 'cookie');
        await sleep(1400);
      }
      out.ready = true;
      return out;
    };
  }

  // ---------------------------------------------------------------- start
  if (POSTER) return posterInit();
  copyInit();
  barInit();
  textOnlyInit();
  keysInit();
  revealInit();
  if (!h.classList.contains('text-only')) heroInit();
})();
