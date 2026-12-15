// Real Lab: a 60-second playable story instead of a hero. Find the agent that waits in a wall of terminals, see the
// same twelve on Real's Map, answer one from the phone, route a task with ⌥Space; then the lights come on with the
// download and the plain version. Sample data only. Everything a crawler or a screen reader needs is in the HTML.
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  // h('div', { class: 'x', onclick: fn }, child, 'text') → an element
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v != null && v !== false) el.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
    return el;
  };
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = matchMedia('(max-width: 760px)').matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window: fine */ } },
  };

  // Events for an A/B test: GA4 when the page has it (the lab has none), and a list a test can read
  const events = (window.realLab = { events: [] }).events;
  const track = (name, params = {}) => {
    events.push({ name, t: Math.round(performance.now()), ...params });
    if (typeof window.gtag === 'function') window.gtag('event', name, params);
  };

  // ------------------------------------------------------------------ the sample world (the site's fixture names)
  const SPACES = {
    acme: { name: 'Acme', color: '#35c4a8', dir: 'acme' },
    side: { name: 'Side project', color: '#a990ff', dir: 'side-project' },
    personal: { name: 'Personal', color: '#f2789f', dir: 'personal' },
  };
  // state: working (blue), open (green: done, waiting for nothing), needs (amber: waiting for you).
  // `phone`: one of the six a phone's wall shows. Lines: t| tool call, r| its result, o| ok, b| failure, k| thinking.
  const CHATS = [
    { id: 'dark-mode', sp: 'acme', proj: 'website', agent: 'claude', state: 'needs', age: '14m', phone: 1,
      keys: 'dark mode theme toggle header color colour system css night',
      lines: ['t|⏺ Read(src/components/Header.tsx)', 'r|  ⎿  Read 184 lines', 't|⏺ Search(pattern: "prefers-color-scheme")', 'r|  ⎿  Found 0 files', 't|⏺ Update(src/styles/theme.css)', 'r|  ⎿  Updated with 38 additions', 'p|⏺ Two ways to go from here. Before I do:'],
      ask: { q: 'Should dark mode follow the system setting?', opts: ['Yes, follow the system', 'No, a toggle in the header', 'Both: the system first, a toggle to override'], reply: 'Got it. Wiring that up in Header.tsx and theme.css.' } },
    { id: 'fix-login-bug', sp: 'acme', proj: 'website', agent: 'codex', state: 'working', age: '3m', phone: 1,
      keys: 'login logout bug session refresh cookie auth sign signin',
      lines: ['k|• Working (14s • esc to interrupt)', 't|• Explored', 'r|  └ Read session.ts, cookies.ts', 'p|• Updated Plan', 'r|  └ ✔ Reproduce the logout', 'r|    □ Fix the refresh', 'r|    □ Add a regression test', 't|• Ran pnpm vitest run auth', 'b|  └ ✗ keeps the session after refresh', 't|• Edited src/auth/cookies.ts (+9 -2)', 't|• Ran pnpm vitest run auth', 'o|  └ ✓ 23 passed', 'k|• Thinking: the refresh token expires first', 't|• Edited src/auth/refresh.ts (+14 -5)', 't|• Ran pnpm vitest run', 'o|  └ ✓ 118 passed'] },
    { id: 'write-tests', sp: 'acme', proj: 'api', agent: 'claude', state: 'working', age: '1m', phone: 1,
      keys: 'test tests testing ci coverage spec failing endpoint endpoints',
      lines: ['t|⏺ Write(test/api/orders.test.ts)', 'r|  ⎿  Wrote 96 lines', 't|⏺ Bash(npm test -- orders)', 'o|  ⎿  14 passed', 't|⏺ Write(test/api/users.test.ts)', 'r|  ⎿  Wrote 121 lines', 'k|✻ Brewing… (32s · ↓ 1.2k tokens)', 't|⏺ Bash(npm test -- users)', 'b|  ⎿  11 passed, 3 failed', 'p|⏺ Update Todos', 'r|  ⎿  ☒ Tests for orders', 'r|     ☐ Tests for users', 'r|     ☐ Run the whole suite', 't|⏺ Read(test/helpers/db.ts)', 'r|  ⎿  Read 57 lines', 't|⏺ Update(test/helpers/db.ts)', 'r|  ⎿  Updated with 4 additions and 1 removal'] },
    { id: 'rate-limits', sp: 'acme', proj: 'api', agent: 'codex', state: 'open', age: '22m',
      keys: 'rate limit limits limiting throttle endpoint api abuse requests login brute',
      lines: ['t|• Edited src/api/limits.ts (+41 -3)', 't|• Ran pnpm test limits', 'o|  └ ✓ 12 passed', 'p|Added a token bucket per API key: 60 requests', 'p|a minute, then 429 with Retry-After.'] },
    { id: 'migrate-sessions', sp: 'acme', proj: 'api', agent: 'claude', state: 'working', age: '6m',
      keys: 'migrate migration database db table sessions postgres schema sql',
      lines: ['t|⏺ Bash(pg_dump --schema-only app_dev)', 'r|  ⎿  (412 lines)', 't|⏺ Write(db/migrations/0042_sessions.sql)', 'r|  ⎿  Wrote 58 lines', 't|⏺ Bash(npm run db:migrate -- --dry-run)', 'o|  ⎿  1 migration, 0 errors', 'p|⏺ Update Todos', 'r|  ⎿  ☒ Dump the schema', 'r|     ☒ Write the migration', 'r|     ☐ Move reads to the new table', 'k|✻ Pondering… (41s)', 't|⏺ Update(src/db/sessions.ts)', 'r|  ⎿  Updated with 17 additions and 12 removals', 't|⏺ Bash(npm test -- sessions)', 'o|  ⎿  9 passed'] },
    { id: 'onboarding-flow', sp: 'side', proj: 'mobile-app', agent: 'claude', state: 'working', age: '2m', phone: 1,
      keys: 'onboarding screens screen welcome signup flow mobile app',
      lines: ['t|⏺ Write(app/onboarding/Welcome.tsx)', 'r|  ⎿  Wrote 88 lines', 't|⏺ Write(app/onboarding/Permissions.tsx)', 'r|  ⎿  Wrote 102 lines', 't|⏺ Bash(npx expo export --platform ios)', 'r|  ⎿  Bundled 1,204 modules', 'p|⏺ Update Todos', 'r|  ⎿  ☒ Welcome screen', 'r|     ☒ Permissions screen', 'r|     ☐ Done screen', 'k|✻ Thinking… (18s)', 't|⏺ Update(app/_layout.tsx)', 'r|  ⎿  Updated with 9 additions', 't|⏺ Write(app/onboarding/Done.tsx)', 'r|  ⎿  Wrote 64 lines'] },
    { id: 'push-notifications', sp: 'side', proj: 'mobile-app', agent: 'codex', state: 'working', age: '4m',
      keys: 'push notification notifications reply alert alerts',
      lines: ['t|• Ran npx expo install expo-notifications', 'r|  └ added 3 packages', 't|• Edited server/notify.ts (+64 -0)', 'p|• Updated Plan', 'r|  └ ✔ Install expo-notifications', 'r|    □ Send one when someone replies', 'r|    □ Try it on a device', 'k|• Working (52s • esc to interrupt)', 't|• Ran pnpm test notify', 'o|  └ ✓ 9 passed', 't|• Edited app/hooks/usePush.ts (+31 -0)', 't|• Ran pnpm tsc --noEmit', 'o|  └ no errors'] },
    { id: 'pricing-page', sp: 'side', proj: 'landing', agent: 'claude', state: 'open', age: '9m', phone: 1,
      keys: 'pricing price prices page plans plan copy landing shorter text table',
      lines: ['t|⏺ Update(src/pages/pricing.astro)', 'r|  ⎿  Updated with 22 additions and 61 removals', 'p|⏺ Done. Three plans instead of five; the', 'p|  comparison table moved below the fold.'] },
    { id: 'og-image', sp: 'side', proj: 'landing', agent: 'codex', state: 'working', age: '1m',
      keys: 'og image images social preview card share',
      lines: ['t|• Ran node scripts/og.mjs', 'r|  └ wrote public/og.png (1200×630)', 't|• Edited src/layouts/Base.astro (+4 -1)', 't|• Ran pnpm build', 'o|  └ ✓ built in 4.1s', 'k|• Working (21s • esc to interrupt)', 't|• Ran npx sharp-cli -i og.png -o og.webp', 'r|  └ 48 KB'] },
    { id: 'next-post', sp: 'personal', proj: 'blog', agent: 'claude', state: 'working', age: '5m', phone: 1,
      keys: 'post blog write outline cook cooking article draft',
      lines: ['t|⏺ Read(drafts/cooking.md)', 'r|  ⎿  Read 64 lines', 't|⏺ Write(drafts/outline.md)', 'r|  ⎿  Wrote 31 lines', 'k|✻ Thinking… (9s)', 'p|⏺ Which tone fits the post better?', 'r|  ⎿  Going with the plain one, like the last post.', 't|⏺ Update(drafts/outline.md)', 'r|  ⎿  Updated with 6 additions and 2 removals', 't|⏺ Search(pattern: "knife", path: "notes")', 'r|  ⎿  Found 3 files'] },
    { id: 'rss-feed', sp: 'personal', proj: 'blog', agent: 'codex', state: 'working', age: '2m',
      keys: 'rss feed atom xml subscribe',
      lines: ['t|• Edited src/pages/rss.xml.ts (+38 -0)', 't|• Ran pnpm build', 'o|  └ ✓ dist/rss.xml (12 items)', 't|• Ran xmllint --noout dist/rss.xml', 'o|  └ valid', 'k|• Working (8s • esc to interrupt)', 't|• Edited src/layouts/Post.astro (+2 -0)'] },
    { id: 'weekly-plan', sp: 'personal', proj: 'General', agent: 'claude', state: 'open', age: '31m',
      keys: 'plan week weekly schedule todo calendar',
      lines: ['t|⏺ Read(notes/week-50.md)', 'r|  ⎿  Read 40 lines', 'p|⏺ Wrote notes/week-51.md: five days, two', 'p|  long blocks for the blog, gym Tue/Thu.'] },
  ];
  // earlier output above the terminals that stopped, so they look as full as the busy ones
  const GEN = {
    claude: ['t|⏺ Read(package.json)', 'r|  ⎿  Read 48 lines', 't|⏺ Search(pattern: "TODO", path: "src")', 'r|  ⎿  Found 7 files', 't|⏺ Bash(git status --short)', 'r|  ⎿   M src/index.ts', 'k|✻ Thinking… (6s)', 't|⏺ Read(README.md)', 'r|  ⎿  Read 112 lines', 't|⏺ Bash(npm run lint)', 'o|  ⎿  0 problems'],
    codex: ['t|• Explored', 'r|  └ List src', 't|• Ran git status --short', 'r|  └  M src/index.ts', 't|• Ran rg -n "TODO" src', 'r|  └ 7 matches', 'k|• Thinking', 't|• Ran cat package.json', 'r|  └ 48 lines', 't|• Ran pnpm lint', 'o|  └ ✓ no problems'],
  };
  const byId = Object.fromEntries(CHATS.map((c) => [c.id, c]));
  const AGENT = { claude: 'Claude Code', codex: 'Codex' };
  const STATE = { working: 'working', open: 'done, open', needs: 'needs you', off: 'not running' };
  const where = (c) => `${SPACES[c.sp].name} › ${c.proj}`;
  const path = (c) => `${SPACES[c.sp].dir}${c.proj === 'General' ? '' : `/${c.proj}`}`;
  const kind = (s) => { const i = s.indexOf('|'); return i < 0 ? ['p', s] : [s.slice(0, i), s.slice(i + 1)]; };
  const CLS = { t: 'tool', r: 'res', o: 'ok', b: 'bad', k: 'think', p: '' };

  // ------------------------------------------------------------------ sound: a few synthesized blips, off by default
  let ac = null;
  let soundOn = store.get('real-lab-sound', false);
  const sndBtn = $('#snd');
  const setSound = (on) => {
    soundOn = on;
    sndBtn.setAttribute('aria-pressed', String(on));
    store.set('real-lab-sound', on);
    if (on && !ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { ac = null; } }
    if (ac && ac.state === 'suspended') ac.resume();
  };
  sndBtn.setAttribute('aria-pressed', String(soundOn));
  sndBtn.addEventListener('click', () => { setSound(!soundOn); if (soundOn) sfx.ok(); });
  const tone = (freq, dur, { type = 'sine', gain = 0.05, at = 0, slide = 0 } = {}) => {
    if (!soundOn || !ac) return;
    const t = ac.currentTime + at;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  };
  const sfx = {
    tick: () => tone(rnd(1800, 2600), 0.018, { type: 'square', gain: 0.006 }),
    nope: () => tone(180, 0.14, { type: 'triangle', gain: 0.05, slide: 0.8 }),
    ping: () => { tone(659.3, 0.32, { gain: 0.05 }); tone(987.8, 0.5, { gain: 0.04, at: 0.11 }); },
    ok: () => { tone(523.3, 0.16, { gain: 0.04 }); tone(784, 0.3, { gain: 0.035, at: 0.08 }); },
    buzz: () => { tone(92, 0.16, { type: 'sawtooth', gain: 0.03 }); tone(92, 0.16, { type: 'sawtooth', gain: 0.03, at: 0.24 }); },
    whoosh: () => tone(420, 0.22, { gain: 0.025, slide: 1.9 }),
    done: () => [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone(f, 1.2, { gain: 0.03, at: i * 0.07 })),
  };

  // ------------------------------------------------------------------ the narrator
  const sayEl = $('#say');
  const subEl = $('#sub');
  const act = $('#act');
  const live = h('p', { class: 'sr', 'aria-live': 'polite' });
  document.body.append(live);
  const say = (line, sub = '', { focus = false } = {}) => {
    sayEl.innerHTML = line;
    subEl.innerHTML = sub;
    live.textContent = `${sayEl.textContent} ${subEl.textContent}`;
    if (focus) sayEl.focus({ preventScroll: true });
  };
  const setAct = (...kids) => { act.replaceChildren(...kids); };

  let beat = 0;
  const beats = [...document.querySelectorAll('#beats li')];
  const setBeat = (n) => {
    beat = n;
    beats.forEach((li, i) => { li.classList.toggle('on', i + 1 === n); li.classList.toggle('done', i + 1 < n); });
    if (n >= 1 && n <= 4) beats[n - 1].setAttribute('aria-current', 'step');
    beats.forEach((li, i) => { if (i + 1 !== n) li.removeAttribute('aria-current'); });
    track('lab_beat', { beat: n });
  };

  const stats = { found: null, misses: 0, answered: 0, routed: 0, start: performance.now() };
  const visit = store.get('real-lab', { visits: 0, best: null });
  visit.visits += 1;
  store.set('real-lab', visit);

  // the clock line: the visitor's own time, and their best time if they came back
  const now = new Date();
  const hm = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('#clock-t').textContent = `${hm(now)} · `;
  if (visit.visits > 1 && visit.best) $('#clock-back').textContent = ` · welcome back, your best is ${visit.best.toFixed(1)} s`;

  // ------------------------------------------------------------------ beat 1: the wall
  const wall = $('#wall');
  // the wall is in no order, as terminals are: the waiting one is never where the eye starts (top left)
  const ORDER = small
    ? ['fix-login-bug', 'onboarding-flow', 'write-tests', 'pricing-page', 'dark-mode', 'next-post']
    : ['onboarding-flow', 'fix-login-bug', 'rate-limits', 'next-post', 'write-tests', 'og-image', 'dark-mode', 'push-notifications', 'weekly-plan', 'migrate-sessions', 'rss-feed', 'pricing-page'];
  const shown = ORDER.map((id) => byId[id]);
  wall.setAttribute('aria-label', `${shown.length} terminals`);
  const tiles = new Map();
  const tailOf = (c) => {
    if (c.state === 'needs') {
      return h('div', { class: 't-ask' },
        h('p', {}, c.ask.q),
        c.ask.opts.map((o, i) => h('p', { class: i ? 'opt' : 'sel' }, `${i ? ' ' : '❯'} ${i + 1}. ${o}`)));
    }
    if (c.state === 'open') return h('p', {}, c.agent === 'codex' ? '› ' : '> ', h('span', { class: 'cursor' }));
    return null;
  };
  const lineEl = (s, fresh) => { const [k, txt] = kind(s); return h('p', { class: `${CLS[k] || ''}${fresh ? ' new' : ''}` }, txt); };
  const srLast = (c, txt) => (c.state === 'needs' ? `asks: ${c.ask.q} ${c.ask.opts.map((o, i) => `${i + 1}. ${o}`).join(', ')}`
    : c.state === 'open' ? `last line: ${txt}, then an empty prompt` : `last line: ${txt}`);

  shown.forEach((c, i) => {
    const body = h('div', { class: 't-body', 'aria-hidden': 'true' });
    const sr = h('span', { class: 'sr' });
    const tile = h('button', { class: `tile${c.state === 'needs' ? ' waits' : ''}`, type: 'button', 'data-chat': c.id },
      h('span', { class: 'sr' }, `Terminal ${i + 1}, ${path(c)}, ${AGENT[c.agent]}: `), sr,
      h('span', { class: 't-head', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('span', {}, `~/${path(c)}`), h('span', { class: 't-agent' }, c.agent)),
      body,
      h('span', { class: 't-flag', 'aria-hidden': 'true' }));
    tile.addEventListener('click', () => pick(c, tile));
    wall.append(tile);
    tiles.set(c.id, { c, tile, body, sr, n: Math.floor(Math.random() * c.lines.length), next: 0 });
  });

  // fill each terminal to the brim: history above, the chat's own last lines (or its question) at the bottom
  const fill = () => {
    for (const t of tiles.values()) {
      const lh = parseFloat(getComputedStyle(t.body).lineHeight) || 16;
      const cap = Math.max(4, Math.ceil(t.body.clientHeight / lh) + 1);
      const tail = tailOf(t.c);
      const own = t.c.state === 'working' ? [] : t.c.lines;
      const room = cap - own.length - (t.c.state === 'needs' ? t.c.ask.opts.length + 3 : t.c.state === 'open' ? 1 : 0);
      const hist = [];
      const pool = t.c.state === 'working' ? t.c.lines : GEN[t.c.agent];
      for (let k = 0; k < Math.max(0, room); k++) hist.push(pool[(t.n + k) % pool.length]);
      t.n = (t.n + Math.max(0, room)) % pool.length;
      t.body.replaceChildren(...hist.map((s) => lineEl(s)), ...own.map((s) => lineEl(s)), ...(tail ? [tail] : []));
      t.body.scrollTop = t.body.scrollHeight;
      const last = kind(own.at(-1) || hist.at(-1) || '')[1];
      t.sr.textContent = srLast(t.c, last.trim());
    }
  };

  // working terminals keep printing; the waiting one and the done ones do not
  let lastTick = 0;
  const stream = (t, at) => {
    const s = t.c.lines[t.n];
    t.n = (t.n + 1) % t.c.lines.length;
    // new lines go below and the terminal scrolls, so nothing above moves (no layout shift); old lines go in batches
    t.body.append(lineEl(s, !still));
    if (t.body.childElementCount > 240) for (let k = 0; k < 200; k++) t.body.firstElementChild.remove();
    t.body.scrollTop = t.body.scrollHeight;
    t.sr.textContent = srLast(t.c, kind(s)[1].trim());
    t.next = at + rnd(350, 1500);
    if (soundOn && at - lastTick > 70 && Math.random() < 0.6) { sfx.tick(); lastTick = at; }
  };

  const timerEl = h('span', { class: 'timer', 'aria-hidden': 'true' }, '0.0 s');
  let hinted = 0;
  let showBtn = null;
  const loop = setInterval(() => {
    if (beat !== 1 || document.hidden) return;
    const at = performance.now();
    if (!still) for (const t of tiles.values()) if (t.c.state === 'working' && at >= t.next) stream(t, at);
    const s = (at - stats.start) / 1000;
    timerEl.textContent = `${s.toFixed(1)} s`;
    if (s > 12 && hinted < 1) {
      hinted = 1;
      wall.classList.add('hint');
      subEl.innerHTML = 'Hint: it isn’t the busy ones, and it isn’t the ones that are done. <b>It’s asking you something.</b>';
      live.textContent = subEl.textContent;
    }
    if (s > 25 && hinted < 2) {
      hinted = 2;
      showBtn = h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => found(byId['dark-mode'], tiles.get('dark-mode').tile, true) }, 'Show me');
      act.append(showBtn);
    }
  }, 100);

  const pick = (c, tile) => {
    if (beat !== 1 || wall.classList.contains('solved')) return;
    if (c.state === 'needs') return found(c, tile);
    stats.misses += 1;
    const flag = tile.querySelector('.t-flag');
    flag.textContent = c.state === 'open' ? 'Done. Nothing to answer.' : 'Busy. Still working.';
    tile.classList.remove('nope');
    void tile.offsetWidth;
    tile.classList.add('nope');
    sfx.nope();
    live.textContent = `${flag.textContent} Not that one.`;
    clearTimeout(tile._t);
    tile._t = setTimeout(() => tile.classList.remove('nope'), 1400);
    track('lab_miss', { chat: c.id });
  };

  const found = (c, tile, shown = false) => {
    if (wall.classList.contains('solved')) return;
    const s = (performance.now() - stats.start) / 1000;
    stats.found = shown ? null : s;
    tile.classList.add('found');
    wall.classList.add('solved');
    sfx.ping();
    if (!shown && (!visit.best || s < visit.best)) { visit.best = s; store.set('real-lab', visit); }
    track('lab_found', { seconds: Math.round(s * 10) / 10, misses: stats.misses, shown });
    const misses = stats.misses ? ` after ${stats.misses} wrong ${stats.misses === 1 ? 'guess' : 'guesses'}` : '';
    say(shown ? 'There it is.' : `Found it in ${s.toFixed(1)} s${misses}.`,
      `It had been waiting fourteen minutes for one word from you. With twelve agents, that’s the job: <b>reading terminals to find who needs you.</b>`);
    const go = h('button', { class: 'btn btn-go', type: 'button', onclick: () => toMap() }, 'See the same twelve in Real →');
    setAct(go);
    go.focus({ preventScroll: true });
  };

  // ------------------------------------------------------------------ beat 2: the Map
  const board = $('#board');
  const map = $('#map');
  const chips = new Map();
  const buildMap = () => {
    for (const [sp, s] of Object.entries(SPACES)) {
      const mine = CHATS.filter((c) => c.sp === sp);
      const projs = [...new Set(mine.map((c) => c.proj))];
      const badge = h('span', { class: 'r-badge', hidden: true }, '1');
      const region = h('section', { class: `region region-${sp}`, style: `--c:${s.color}`, 'aria-label': `${s.name} Space` },
        h('p', { class: 'r-head' }, h('b', {}, s.name), h('span', {}, `${mine.length} chats`), badge));
      region._badge = badge;
      for (const p of projs) {
        const block = h('div', { class: 'proj' }, h('p', { class: 'p-head' }, p === 'General' ? `${s.dir}/` : p));
        for (const c of mine.filter((x) => x.proj === p)) {
          const sr = h('span', { class: 'sr' });
          const chip = h('button', { class: 'chip', type: 'button', 'data-chat': c.id },
            h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', { class: 'c-name' }, c.id), sr,
            h('span', { class: 'c-age', 'aria-hidden': 'true' }, c.age));
          chip._sr = sr;
          chip._region = region;
          chip.addEventListener('click', () => onChip(c, chip));
          chips.set(c.id, chip);
          block.append(chip);
        }
        region.append(block);
      }
      map.append(region);
    }
    CHATS.forEach((c) => setState(c, c.state));
  };
  const setState = (c, st, ripple = false) => {
    c.state = st;
    const chip = chips.get(c.id);
    if (!chip) return;
    chip.className = `chip s-${st}${chip.classList.contains('target') ? ' target' : ''}`;
    chip._sr.textContent = `, ${where(c)}, ${STATE[st]}`;
    const waiting = CHATS.filter((x) => x.sp === c.sp && x.state === 'needs').length;
    chip._region._badge.hidden = !waiting;
    chip._region._badge.textContent = String(waiting);
    if (ripple && !still) { chip.classList.remove('ripple'); void chip.offsetWidth; chip.classList.add('ripple'); }
  };

  const legend = () => h('ul', { class: 'legend', 'aria-label': 'Colours' },
    h('li', { class: 's-working' }, h('span', { class: 'dot' }), 'working'),
    h('li', { class: 's-open' }, h('span', { class: 'dot' }), 'done, open'),
    h('li', { class: 's-needs' }, h('span', { class: 'dot' }), 'needs you'));

  const toMap = async () => {
    if (beat !== 1) return;
    const rects = new Map([...tiles].map(([id, t]) => [id, t.tile.getBoundingClientRect()]));
    setBeat(2);
    clearInterval(loop);
    buildMap();
    say('Same twelve agents, in Real.', small
      ? 'Your Spaces, their projects, every chat as a chip. <b>Amber needs you.</b> Open it.'
      : 'Each Space a region, each project a block, every chat a chip. Blue is working, green is done. <b>Amber needs you.</b> Open it.');
    setAct(legend());
    if (still) {
      wall.hidden = true;
      map.hidden = false;
    } else {
      wall.style.opacity = '0';
      await sleep(260);
      wall.hidden = true;
      map.hidden = false;
      for (const chip of chips.values()) chip.style.opacity = '0';
      const regions = [...map.children];
      regions.forEach((r, i) => r.animate([{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: 500, delay: 120 + i * 80, easing: 'ease-out', fill: 'backwards' }));
      const flights = [];
      let k = 0;
      for (const [id, chip] of chips) {
        const from = rects.get(id);
        const to = chip.getBoundingClientRect();
        if (!from) { chip.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 500, fill: 'forwards' }).finished.then(() => { chip.style.opacity = ''; }); continue; }
        const g = h('div', { class: 'ghost' });
        document.body.append(g);
        const box = (r) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
        const a = g.animate([{ ...box(from), borderRadius: '9px', opacity: 1 }, { ...box(to), borderRadius: '8px', opacity: 1 }],
          { duration: 720, delay: k++ * 28, easing: 'cubic-bezier(0.2, 0.7, 0.1, 1)', fill: 'forwards' });
        flights.push(a.finished.then(() => {
          chip.style.opacity = '';
          g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' }).finished.then(() => g.remove());
        }));
      }
      await Promise.all(flights);
    }
    sfx.ping();
    chips.get('dark-mode').focus({ preventScroll: true });
  };

  // a chip's card: what any chat on the Map tells you at a click
  let card = null;
  const closeCard = () => { card?.remove(); card = null; };
  const onChip = (c, chip) => {
    closeCard();
    if (beat === 2 && c.state === 'needs' && !panel) return openSession(c, 'answer');
    if (panel) return;
    const r = chip.getBoundingClientRect();
    const b = board.getBoundingClientRect();
    const last = kind(c.lines.at(-1))[1].trim();
    card = h('div', { class: 'card', role: 'status' },
      h('b', {}, c.id), h('small', {}, `${where(c)} · ${AGENT[c.agent]} · ${STATE[c.state]}`), h('p', {}, last));
    board.append(card);
    const left = Math.min(r.left - b.left, b.width - 270);
    card.style.left = `${Math.max(0, left)}px`;
    card.style.top = `${r.bottom - b.top + 6}px`;
    clearTimeout(card._t);
    card._t = setTimeout(closeCard, 3200);
  };
  document.addEventListener('click', (e) => { if (card && !e.target.closest('.chip, .card')) closeCard(); });

  // the session panel: the chat opened at its question (answer), or with your words typed in (compose)
  let panel = null;
  const closePanel = () => { panel?.remove(); panel = null; };
  const openSession = (c, mode, text = '') => {
    closeCard();
    closePanel();
    const body = h('div', { class: 's-body' }, c.lines.map((s) => { const [k, t] = kind(s); return h('p', { class: CLS[k] || '' }, t); }));
    const chip = chips.get(c.id);
    panel = h('div', { class: 'session', role: 'dialog', 'aria-label': `${c.id}, ${where(c)}` },
      h('div', { class: 's-head' }, h('span', { class: `dot`, style: `background:var(--${c.state === 'needs' ? 'amber' : c.state === 'open' ? 'green' : 'blue'})` }),
        h('b', {}, c.id), h('span', {}, `${where(c)} · ${AGENT[c.agent]}`),
        h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: () => { closePanel(); chip.focus(); } }, '×')),
      body,
      h('p', { class: 's-foot' }, 'The chat is the real agent session, the same one your terminal can attach to. Here, sample data.'));
    if (mode === 'answer') {
      const opts = c.ask.opts.map((o, i) => h('button', { class: 'opt-btn', type: 'button', onclick: () => answer(c, i, body) }, h('kbd', {}, String(i + 1)), o));
      body.append(h('div', { class: 's-ask' }, h('p', {}, c.ask.q), opts));
      board.append(panel);
      opts[0].focus({ preventScroll: true });
    } else {
      const input = h('input', { class: 'pal-in', type: 'text', value: text, 'aria-label': `Message to ${c.id}`, style: 'height:auto;padding:0;font:13px/1.4 var(--mono)' });
      const send = h('button', { class: 'btn btn-go send', type: 'button' }, 'Send ↵');
      const go = () => sendTo(c, input.value.trim() || text, body);
      send.addEventListener('click', go);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      body.append(h('div', { class: 's-input' }, h('span', { 'aria-hidden': 'true' }, '>'), input, send));
      board.append(panel);
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    }
    if (small) panel.scrollIntoView?.({ block: 'end' });
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!$('#palette').hidden) return closePalette(); if (panel) { const id = panel.getAttribute('aria-label').split(',')[0]; closePanel(); chips.get(id)?.focus(); } closeCard(); }
    if (panel && beat === 2 && /^[1-3]$/.test(e.key) && !e.target.matches('input')) panel.querySelectorAll('.opt-btn')[+e.key - 1]?.click();
  });

  const answer = async (c, i, body) => {
    if (body._done) return;
    body._done = true;
    stats.answered += 1;
    track('lab_answer', { chat: c.id, option: i + 1 });
    body.querySelectorAll('.opt-btn').forEach((b, j) => { b.disabled = true; if (j === i) b.classList.add('picked'); });
    body.append(h('p', { class: 'picked' }, `> ${c.ask.opts[i]}`));
    sfx.ok();
    await sleep(500);
    body.append(h('p', { class: 'tool' }, `⏺ ${c.ask.reply}`));
    await sleep(900);
    closePanel();
    setState(c, 'working', true);
    c.age = 'now';
    say('Back to work.', 'You answered it without reading a single terminal. <b>That’s the Map.</b>');
    chips.get(c.id).focus({ preventScroll: true });
    await sleep(2400);
    toPhone();
  };

  // ------------------------------------------------------------------ beat 3: the phone
  const PHONE = {
    chat: 'write-tests',
    text: '3 tests fail only on CI. Skip them for now, or fix the CI image?',
    before: ['Added 41 tests for the orders and users endpoints. 38 pass here and on CI.', '3 fail only on CI: the CI image runs Postgres 14, this Mac runs 16.'],
    opts: ['Fix the CI image', 'Skip them for now', 'Show me the failures'],
    replies: ['On it: moving the CI image to Postgres 16.', 'Skipped, with a note in the test file pointing to the CI issue.', 'Here they are, with the line each one fails on.'],
  };
  let phone = null;
  const toPhone = async () => {
    setBeat(3);
    setAct();
    say('You step away for coffee.', 'Two minutes later, your phone buzzes.');
    map.classList.add('away');
    await sleep(1100);
    const c = byId[PHONE.chat];
    setState(c, 'needs', true);
    const later = new Date(Date.now() + 2 * 60000);
    const note = h('button', { class: 'note', type: 'button', 'aria-label': `Notification from Real: ${c.id}. ${PHONE.text} Open it.` },
      h('img', { src: '../icon.svg', width: '34', height: '34', alt: '' }),
      h('div', {}, h('b', {}, 'write-tests', h('small', {}, 'now')), h('span', {}, PHONE.text)));
    const screen = h('div', { class: 'ph-screen' }, h('div', { class: 'ph-island' }),
      h('div', { class: 'ph-lock' },
        h('div', { class: 'ph-date' }, later.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })),
        h('div', { class: 'ph-time' }, hm(later).replace(/\s?[AP]\.?M\.?$/i, '')), note));
    phone = h('div', { class: 'phone', role: 'region', 'aria-label': 'Your phone' }, screen);
    (small ? document.body : board).append(phone);
    sfx.buzz();
    note.addEventListener('click', () => openPhoneChat(c, screen));
    note.focus({ preventScroll: true });
    live.textContent = `Your phone: ${c.id}. ${PHONE.text}`;
  };
  const openPhoneChat = (c, screen) => {
    track('lab_phone_open');
    const body = h('div', { class: 'pc-body' }, PHONE.before.map((t) => h('p', { class: 'bubble' }, t)), h('p', { class: 'bubble' }, PHONE.text));
    const opts = PHONE.opts.map((o, i) => h('button', { class: 'opt-btn', type: 'button', onclick: () => phoneAnswer(c, i, body) }, o));
    body.append(h('div', { class: 'pc-ask' }, opts));
    screen.append(h('div', { class: 'ph-chat' }, h('div', { class: 'pc-head' }, h('b', {}, c.id), h('span', {}, `${where(c)} · ${AGENT[c.agent]}`)), body));
    opts[0].focus({ preventScroll: true });
  };
  const phoneAnswer = async (c, i, body) => {
    if (body._done) return;
    body._done = true;
    stats.answered += 1;
    track('lab_answer', { chat: c.id, option: i + 1 });
    body.querySelector('.pc-ask').remove();
    body.append(h('p', { class: 'bubble me' }, PHONE.opts[i]));
    sfx.ok();
    await sleep(700);
    body.append(h('p', { class: 'bubble' }, PHONE.replies[i]));
    setState(c, 'working', true);
    say('Answered from the coffee line.', 'The session kept running on your Mac; the phone carried your answer, end-to-end encrypted.');
    await sleep(2600);
    if (!still) await phone.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(60px)', opacity: 0 }], { duration: 380, easing: 'ease-in' }).finished;
    phone.remove();
    phone = null;
    toPalette();
  };

  // ------------------------------------------------------------------ beat 4: ⌥Space
  const pal = $('#palette');
  const palIn = $('#pal-in');
  const palOut = $('#pal-out');
  const palTry = $('#pal-try');
  const TRIES = ['make the pricing page shorter', 'add a rate limit to the login endpoint', 'who needs me?'];
  let route = null;
  let lastFocus = null;
  const toPalette = () => {
    setBeat(4);
    map.classList.remove('away');
    say('Back at your desk, in the middle of an email, an idea.',
      `Press <kbd>⌥</kbd><kbd>Space</kbd>, as you would over any app on your Mac.${small ? '' : ' Or click the button.'}`);
    const b = h('button', { class: 'btn btn-go', type: 'button', onclick: () => openPalette() }, '⌥Space');
    setAct(b);
    b.focus({ preventScroll: true });
  };
  const openPalette = () => {
    if (beat !== 4 || !pal.hidden || panel) return;
    lastFocus = document.activeElement;
    pal.hidden = false;
    palIn.value = '';
    palOut.replaceChildren();
    palTry.replaceChildren(...TRIES.map((t) => h('button', { type: 'button', onclick: () => { palIn.value = t; onType(); palIn.focus(); } }, t)));
    sfx.whoosh();
    palIn.focus();
    track('lab_palette');
  };
  const closePalette = () => { pal.hidden = true; lastFocus?.focus?.({ preventScroll: true }); };
  pal.addEventListener('click', (e) => { if (e.target === pal) closePalette(); });
  document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.code === 'Space' || e.key === ' ' || e.key === ' ')) { e.preventDefault(); openPalette(); }
  });
  // a focus trap for the palette: Tab stays inside it
  pal.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = [...pal.querySelectorAll('input, button')].filter((x) => !x.disabled);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  });
  const stem = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(ing|es|s)$/, '');
  const onType = () => {
    const text = palIn.value.trim();
    const words = text.split(/\s+/).filter(Boolean);
    route = null;
    if (!text) return palOut.replaceChildren();
    if (/who\s+needs\s+me|кому\s+я\s+нуж/i.test(text)) {
      const w = CHATS.filter((c) => c.state === 'needs');
      const working = CHATS.filter((c) => c.state === 'working').length;
      const open = CHATS.filter((c) => c.state === 'open').length;
      return palOut.replaceChildren(w.length
        ? h('div', {}, w.map((c) => h('div', { class: 'pal-row' }, h('span', { class: 'dot', style: 'background:var(--amber)' }), c.id, h('small', {}, where(c)))))
        : h('p', { class: 'pal-note' }, `Nobody is waiting for you right now: ${working} working, ${open} done. That’s the answer you want.`));
    }
    const score = (c) => {
      const keys = new Set(`${c.id.replace(/-/g, ' ')} ${c.keys}`.split(/\s+/).map(stem));
      return words.reduce((n, w) => n + (stem(w).length > 2 && keys.has(stem(w)) ? 1 : 0), 0);
    };
    const ranked = CHATS.map((c) => [c, score(c)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
    if (words.length < 3) {
      return palOut.replaceChildren(...ranked.slice(0, 3).map(([c]) => h('div', { class: 'pal-row' }, h('span', { class: `dot`, style: 'background:var(--faint)' }), c.id, h('small', {}, where(c)))),
        h('p', { class: 'pal-note' }, 'Type three words or more, and Real suggests the chat that already has the context.'));
    }
    if (!ranked.length) {
      return palOut.replaceChildren(h('p', { class: 'pal-note' }, 'No chat in this sample knows about that. Try one of the tasks below.'));
    }
    route = ranked[0][0];
    const row = h('button', { class: 'pal-row on', type: 'button', onclick: () => go() },
      h('span', { class: 'dot', style: 'background:var(--blue)' }), h('span', {}, '→ ', h('b', {}, route.id), ' ', h('small', {}, where(route))),
      h('span', { class: 'why' }, 'has the context'), h('span', { class: 'ret', 'aria-hidden': 'true' }, '↵'));
    palOut.replaceChildren(row, ...ranked.slice(1, 3).map(([c]) => h('div', { class: 'pal-row' }, h('span', { class: 'dot', style: 'background:var(--faint)' }), c.id, h('small', {}, where(c)))));
  };
  const go = () => {
    if (!route) return;
    const text = palIn.value.trim();
    const c = route;
    pal.hidden = true;
    stats.routed += 1;
    track('lab_route', { chat: c.id, words: text.split(/\s+/).length });
    const chip = chips.get(c.id);
    chip.classList.add('target');
    map.classList.add('dim-others');
    setAct();
    say('Your words, exactly as you typed them.', 'In the chat that already knows the code. Edit them or press <b>Enter</b> to send.');
    openSession(c, 'compose', text);
  };
  palIn.addEventListener('input', onType);
  palIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });

  const sendTo = async (c, text, body) => {
    if (body._done) return;
    body._done = true;
    body.querySelector('.s-input').remove();
    body.append(h('p', { class: 'picked' }, `> ${text}`));
    sfx.ok();
    await sleep(450);
    body.append(h('p', { class: 'tool' }, '⏺ On it.'));
    await sleep(800);
    closePanel();
    map.classList.remove('dim-others');
    setState(c, 'working', true);
    say('Sent.', 'Twelve agents, all of them busy, none of them waiting on you.');
    await sleep(2200);
    end();
  };

  // ------------------------------------------------------------------ the end: the lights come on
  const endEl = $('#end');
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const end = (skipped = false) => {
    if (beat === 5) return;
    const secs = Math.round((performance.now() - stats.start) / 1000);
    clearInterval(loop);
    closePanel();
    closeCard();
    pal.hidden = true;
    phone?.remove();
    setBeat(5);
    beats.forEach((li) => li.classList.add('done'));
    track(skipped ? 'lab_skip' : 'lab_end', { seconds: secs });
    $('#end-time').textContent = skipped ? 'One minute' : `${secs} seconds`;
    const bits = [];
    if (stats.found != null) bits.push(`found it in ${stats.found.toFixed(1)} s`);
    if (stats.misses) bits.push(`${stats.misses} wrong ${stats.misses === 1 ? 'guess' : 'guesses'}`);
    if (stats.answered) bits.push(`answered ${words[stats.answered]} ${stats.answered === 1 ? 'agent' : 'agents'}`);
    if (stats.routed) bits.push(`routed ${words[stats.routed]} task`);
    if (bits.length) bits.push('lines of code read: 0');
    $('#end-stats').textContent = bits.length ? `You: ${bits.join(' · ')}` : '';
    endEl.hidden = false;
    $('#skip').hidden = true;
    document.documentElement.classList.add('lit');
    document.querySelector('meta[name="theme-color"]').content = '#f6f1e6';
    sfx.done();
    scrollTo({ top: 0, behavior: 'instant' });
    $('#end-h').focus({ preventScroll: true });
  };
  $('#skip').addEventListener('click', () => end(true));
  $('#again').addEventListener('click', () => { track('lab_again'); location.reload(); });

  // downloads, plain version, Homebrew
  document.addEventListener('click', (e) => {
    const dl = e.target.closest('[data-dl]');
    if (dl) track('download_click', { file: dl.dataset.dl, beat });
    if (e.target.closest('a[href="#plain"]')) track('lab_plain', { beat });
    const cp = e.target.closest('[data-copy]');
    if (cp) {
      navigator.clipboard?.writeText($(`#${cp.dataset.copy}`).textContent).then(() => { cp.textContent = 'Copied'; setTimeout(() => { cp.textContent = 'Copy'; }, 1600); }, () => {});
      track('brew_copy');
    }
  });
  // reading the plain version counts as reaching it
  const plain = $('#plain');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { track('lab_plain_seen', { beat }); io.disconnect(); } }, { threshold: 0.15 });
    io.observe(plain);
  }

  // leave the tab while an agent waits, and the tab says so, as Real's own badge would; it stops at the end
  const title = document.title;
  document.addEventListener('visibilitychange', () => {
    const waiting = beat >= 1 && beat <= 4 && CHATS.some((c) => c.state === 'needs');
    document.title = document.hidden && waiting ? '● An agent is waiting for you · Real' : title;
  });

  // ------------------------------------------------------------------ start
  setBeat(1);
  setAct(timerEl);
  requestAnimationFrame(fill);
  let rt = 0;
  addEventListener('resize', () => { if (beat === 1) { clearTimeout(rt); rt = setTimeout(fill, 150); } });
  track('lab_start', { visits: visit.visits, small, still });
})();
