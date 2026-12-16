// The READMEs' pictures: one day with your agents along one blue thread, in slices that stand one under another without a
// gap, so the thread runs through all of them. One SVG per language, slice and size (a wide one and a phone's):
//   node demo/readme/make.mjs [--lang en,ru,zh-CN] [--only hero,task,...]     → demo/assets/readme/<lang>/<slice>[-phone].svg
// The words and the windows (demo/assets/readme/shots/, from shots.mjs) become one picture inside the SVG; the
// thread over it is drawn and moves. GitHub shows an SVG as a picture: its animation runs, scripts and outside files don't.
// Needs web/node_modules (Playwright), cwebp and a Mac (the words are set in the system font, as on the website).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const assets = path.join(repo, 'demo', 'assets', 'readme');
const { chromium } = createRequire(path.join(repo, 'web', 'package.json'))('playwright');
const list = (name, all) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1].split(',') : all; };

const T = {
  en: {
    hero: ['Stop reading code.<br>Talk to your agents', 'The place you share with <b>Claude Code</b> and <b>Codex</b>: a map of who is on what, and a journal you both read. For people who run many sessions at once.', 'done'],
    task: ['Type a task.<br>Real knows which agent to ask.', 'Press ⌘K and write it in your own words. Real picks the chat that already has the context, even if it stopped days ago.'],
    two: ['Two clients. <nobr>Two Claude accounts.</nobr><br>One computer.', 'Every client is a Space: its own folder and its own Claude Code and Codex sign-ins, all active at once.'],
    answer: ['Answer on your phone.<br>Your terminal already has it.', 'A chat in Real is the agent’s own session, not a copy of it.', 'Real for iPhone: soon in the App Store'],
    say: ['Say it once.<br>You and your agents both have it.', 'Talk on the way home. Real writes it down, offers a note for each idea and keeps them in the project they are about.'],
    end: ['That was one day.<br>Yours can start now', 'In the next version', 'A board you both write on, and Proactive, which points at work left halfway.'],
  },
  ru: {
    hero: ['Хватит читать код.<br>Говорите с агентами', 'Общее место для вас, <b>Claude Code</b> и <b>Codex</b>: карта, на которой видно, кто чем занят, и журнал, который читаете вы и агенты. Для тех, кто ведёт много сессий сразу.', 'готово'],
    task: ['Напишите задачу.<br>Real знает, кому её отдать.', 'Нажмите ⌘K и напишите своими словами. Real выберет чат, где уже есть контекст, даже если он остановился несколько дней назад.'],
    two: ['Два клиента. <nobr>Два аккаунта Claude.</nobr><br>Один компьютер.', 'У каждого клиента своё пространство: отдельная папка и свои входы в Claude Code и Codex, все активны сразу.'],
    answer: ['Ответьте с телефона.<br>В терминале ответ уже есть.', 'Чат в Real — сама сессия агента, а не её копия.', 'Real для iPhone: скоро в App Store'],
    say: ['Скажите один раз.<br>Запись будет и&nbsp;у&nbsp;вас, и&nbsp;у&nbsp;агентов.', 'Наговорите по дороге домой. Real запишет, предложит заметку на каждую мысль и положит их в нужный проект.'],
    end: ['Это был один день.<br>Ваш может <nobr>начаться сейчас</nobr>', 'В следующей версии', 'Доска, на которой вы пишете вместе с агентом, и Proactive, который напомнит о работе, брошенной на полпути.'],
  },
  'zh-CN': {
    hero: ['别再读代码了。<br>和你的智能体对话', '你与 <b>Claude Code</b>、<b>Codex</b> 共用的地方：一张地图，看清谁在做什么；一本日志，你和智能体都能读。适合同时运行许多会话的人。', '已完成'],
    task: ['写下任务。<br>Real 知道该交给谁。', '按 ⌘K，用自己的话写下来。Real 会选出已经有上下文的对话，哪怕它几天前就停了。'],
    two: ['两个客户。<nobr>两个 Claude 账号。</nobr><br>一台电脑。', '每个客户是一个空间：有自己的文件夹，也有自己的 Claude Code 和 Codex 登录，全部同时可用。'],
    answer: ['在手机上回答。<br>终端里已经有了。', 'Real 里的对话就是智能体自己的会话，不是副本。', 'Real for iPhone：即将上架 App Store'],
    say: ['说一次。<br>你和智能体都有了。', '在回家路上说出来。Real 会记下来，为每个想法提供一条笔记，并放进相关的项目。'],
    end: ['这就是一天。<br>你的一天现在开始', '下一个版本', '一块你和智能体都能写的白板，以及 Proactive：它会指出做到一半的工作。'],
  },
};
// One look for every page, on its own white paper. A picture can't tell GitHub's theme: with a light theme at night on a
// dark Mac, prefers-color-scheme says dark over a white page, and white words on it can't be read.
const C = { fg: '#1f2328', fg2: '#59636e', fg3: '#818b98', blue: '#0969da', line: 'rgba(31,35,40,.16)', shadow: '0 16px 40px rgba(31,35,40,.14)', green: '#1a7f37', pill: '#ffffff', edge: '#d1d9e0' };
const PAD = { wide: 24, phone: 14 };

const width = (phone) => (phone ? 390 + PAD.phone : 860 + PAD.wide);
const css = (c, phone) => `
* { box-sizing: border-box; margin: 0; }
html, body { background: transparent; }
#s { position: relative; width: ${width(phone)}px; padding: 0 ${phone ? 26 : 44}px 0 ${phone ? PAD.phone : PAD.wide}px; color: ${c.fg}; font: 400 ${phone ? '17px/25px' : '18px/27px'} BlinkMacSystemFont, 'PingFang SC', sans-serif; -webkit-font-smoothing: antialiased; display: flow-root; }
h2 span { display: block; text-wrap: balance; }
h2 { font: 600 ${phone ? '28px/33px' : '42px/47px'} BlinkMacSystemFont, 'PingFang SC', sans-serif; letter-spacing: -.034em; }
h2.big { text-wrap: wrap; font-size: ${phone ? 41 : 70}px; line-height: ${phone ? 44 : 74}px; letter-spacing: -.045em; }
html[lang=ru] h2.big { font-size: ${phone ? 35 : 66}px; line-height: ${phone ? 40 : 72}px; }
html[lang=ru] h2 { font-size: ${phone ? 27 : 40}px; line-height: ${phone ? 32 : 46}px; }
html[lang^=zh] h2 { letter-spacing: 0; } html[lang^=zh] h2.big { font-size: ${phone ? 40 : 64}px; letter-spacing: 0; line-height: ${phone ? 50 : 80}px; }
h2 i { display: inline-block; width: 0; height: .5em; }
p { color: ${c.fg2}; max-width: ${phone ? 350 : 620}px; text-wrap: pretty; } p b { color: ${c.fg}; font-weight: 600; } p.s { color: ${c.fg3}; font-size: ${phone ? 14 : 15}px; line-height: 22px; }
.t { font: 500 ${phone ? 20 : 26}px/1 BlinkMacSystemFont, sans-serif; color: ${c.fg3}; font-variant-numeric: tabular-nums; margin-bottom: ${phone ? 8 : 12}px; letter-spacing: -.01em; }
.w { position: relative; overflow: hidden; border-radius: 12px; border: 1px solid ${c.line}; box-shadow: ${c.shadow}; }
.w img { position: absolute; display: block; }
.ph { position: absolute; overflow: hidden; border: 7px solid #17181a; border-radius: 42px; outline: 1px solid ${c.line}; box-shadow: ${c.shadow}; background: #000; } .ph img { display: block; width: 100%; }
.pill { position: absolute; visibility: hidden; padding: 0 12px; height: 26px; font: 500 12px/26px Menlo, 'PingFang SC', monospace; white-space: nowrap; }
.nx { display: inline-block; padding: 3px 8px; border: 1px solid ${c.line}; border-radius: 6px; font-size: 13px; line-height: 17px; color: ${c.fg2}; }
`;

// A crop of a shot: [its size], what part of it is shown and how wide. at(rect) gives the place of something in it.
function win(file, full, crop, width, style = '') {
  const k = width / crop[2];
  return { k, html: `<div class="w" data-w="${file}" data-k="${k}" data-x="${crop[0]}" data-y="${crop[1]}" style="width:${width}px;height:${crop[3] * k}px;${style}"><img src="$${file}$" style="width:${full[0] * k}px;left:${-crop[0] * k}px;top:${-crop[1] * k}px"></div>` };
}
const MAP = [812, 346], TASK = [680, 327], CHAT = [620, 400], NOTE = [360, 420], SPACE = [290, 330];

// Each slice: its markup and its thread. loops: what the thread goes round on its
// way down the right margin; through: one way round both; split: one thread in, one for each row, one out.
// Each line of a heading is balanced on its own, so a phone never leaves one word alone.
const lines = (t) => t.split('<br>').map((l) => `<span>${l}</span>`).join('');

const SLICES = {
  hero: (t, P) => ({
    html: `<h2 class="big" style="padding-top:${P ? 16 : 22}px">${t[0]}<i id="dot"></i></h2><p style="margin-top:${P ? 14 : 20}px">${t[1]}</p>
      <div style="margin-top:${P ? 34 : 46}px">${win('map', MAP, P ? [16, 4, 330, 338] : [0, 0, 812, 346], P ? 364 : 816).html}</div>
      <div class="pill" style="right:${P ? 27 : 120}px;bottom:0">✓ fix-login-bug · ${t[2]}</div><div style="height:${P ? 48 : 56}px"></div>`,
    hero: ['map', [56, 274, 220, 31], [370, 384]],
  }),
  task: (t, P) => ({
    html: `<div style="height:${P ? 34 : 56}px"></div><div class="t">09:20</div><h2>${lines(t[0])}</h2><p style="margin:14px 0 ${P ? 22 : 30}px">${t[1]}</p>${win('task', TASK, P ? [0, 0, 372, 256] : [0, 0, 680, 327], P ? 356 : 816).html}<div style="height:${P ? 30 : 48}px"></div>`,
    loops: [['task', [6, 64, 669, 47]]],
  }),
  two: (t, P) => ({
    html: `<div style="height:${P ? 24 : 44}px"></div><div class="t">11:30</div><h2>${lines(t[0])}</h2><p style="margin:14px 0 ${P ? 22 : 30}px">${t[1]}</p>
      <div style="display:flex;gap:${P ? 18 : 28}px;flex-direction:${P ? 'column' : 'row'}">${win('acme', SPACE, [0, 0, 290, P ? 138 : 306], P ? 350 : 394).html}${win('side', SPACE, [0, 0, 290, P ? 138 : 306], P ? 350 : 394).html}</div><div style="height:${P ? 30 : 48}px"></div>`,
    loops: P ? [['acme', [20, 55, 220, 22]], ['side', [20, 55, 176, 22]]] : [['acme', [20, 55, 220, 22]]],
  }),
  answer: (t, P) => {
    const phone = (w) => `<div class="ph" id="ph" style="width:${w}px;height:${Math.round((w - 14) * 2.175) + 14}px;`;
    const text = `<div style="height:${P ? 24 : 44}px"></div><div class="t">13:10</div><h2>${lines(t[0])}</h2><p style="margin:14px 0 4px">${t[1]}</p><p class="s">${t[2]}</p>`;
    return P
      ? { html: `${text}<div style="position:relative;height:452px;margin-top:22px;-webkit-mask-image:linear-gradient(transparent,#000 90px);overflow:hidden">${phone(290)}left:22px;bottom:1px;box-shadow:none"><img src="$iphone$"></div></div><div style="height:18px"></div>${win('chat', CHAT, [8, 246, 424, 152], 356).html}<div style="height:30px"></div>`, loops: [['ph', [0.075, 0.708, 0.845, 0.077]], ['chat', [26, 348, 226, 19]]], tap: ['ph', [0.8, 0.746]] }
      : { html: `${text}<div style="position:relative;height:536px;margin-top:30px"><div style="position:absolute;left:0;top:14px">${win('chat', CHAT, [0, 0, 560, 400], 600).html}</div>${phone(252)}right:6px;top:0;"><img src="$iphone$"></div></div><div style="height:26px"></div>`, through: [['ph', [0.075, 0.708, 0.845, 0.077]], ['chat', [26, 348, 226, 19]]], tap: ['ph', [0.8, 0.746]] };
  },
  say: (t, P) => {
    const w = win('note', NOTE, P ? [0, 40, 360, 372] : [0, 0, 360, 412], P ? 350 : 384).html;
    const text = `<div class="t">18:40</div><h2>${lines(t[0])}</h2><p style="margin:14px 0 22px">${t[1]}</p>`;
    return { html: P ? `<div style="height:24px"></div>${text}${w}<div style="height:30px"></div>` : `<div style="height:14px"></div><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:28px"><div style="flex:1;padding-top:34px">${text}</div><div style="flex:none">${w}</div></div><div style="height:48px"></div>`, split: ['note', [26, 201, 290, 26], [[27, 287, 306, 22], [27, 313, 306, 22], [27, 339, 306, 22]]] };
  },
  end: (t, P) => ({
    html: `<div style="height:${P ? 30 : 62}px"></div><h2 class="big" style="${P ? '' : 'font-size:58px;line-height:64px'}">${t[0]}<i id="dot"></i></h2><div style="height:${P ? 44 : 60}px"></div><div id="next" style="padding-left:30px"><span class="nx">${t[1]}</span><p style="margin-top:10px">${t[2]}</p></div><div style="height:12px"></div>`,
    end: true,
  }),
};

// In the page: the thread's points from the places of things, then rounded corners.
function route({ s, phone }) {
  const box = document.querySelector('#s').getBoundingClientRect();
  const W = box.width, H = Math.ceil(box.height), rail = W - (phone ? 8 : 10);
  const at = (name, r) => {
    const el = document.querySelector(name === 'ph' ? '#ph img' : `[data-w=${name}]`), b = el.getBoundingClientRect();
    if (name === 'ph') return { x: b.x + r[0] * b.width, y: b.y + r[1] * b.height, w: (r[2] || 0) * b.width, h: (r[3] || 0) * b.height };
    const k = +el.dataset.k;
    return { x: b.x + 1 + (r[0] - el.dataset.x) * k, y: b.y + 1 + (r[1] - el.dataset.y) * k, w: r[2] * k, h: r[3] * k };
  };
  const round = (pts, R = 11) => pts.map(([x, y], i) => {
    if (!i) return `M${x.toFixed(1)} ${y.toFixed(1)}`;
    if (i === pts.length - 1) return `L${x.toFixed(1)} ${y.toFixed(1)}`;
    const [px, py] = pts[i - 1], [nx, ny] = pts[i + 1];
    const a = Math.hypot(x - px, y - py), b = Math.hypot(nx - x, ny - y), r = Math.min(R, a / 2, b / 2);
    const p = [x - ((x - px) / a) * r, y - ((y - py) / a) * r], q = [x + ((nx - x) / b) * r, y + ((ny - y) / b) * r];
    return `L${p[0].toFixed(1)} ${p[1].toFixed(1)}Q${x.toFixed(1)} ${y.toFixed(1)} ${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
  }).join('');
  const out = { H, paths: [], dots: [] };
  const dot = () => { const r = document.querySelector('#dot').getBoundingClientRect(); return [r.x + (phone ? 10 : 15), r.bottom - (phone ? 4 : 7)]; };
  if (s.hero) {
    const [w, c, lanes] = s.hero, r = at(w, c), d = dot(), win = document.querySelector(`[data-w=${w}]`).getBoundingClientRect();
    const [a, b] = lanes.map((x) => at(w, [x, 0, 0, 0]).x);
    const words = document.createRange();
    words.selectNodeContents(document.querySelector('p'));
    const down = Math.max(d[0] + 50, words.getBoundingClientRect().right + 28); // clear of the words
    if (phone) out.paths.push(round([d, [rail, d[1]], [rail, r.y], [r.x, r.y], [r.x, r.y + r.h], [rail, r.y + r.h], [rail, H]]));
    else out.paths.push(round([d, [down, d[1]], [down, win.y - 22], [a, win.y - 22], [a, r.y], [r.x, r.y], [r.x, r.y + r.h], [b, r.y + r.h], [b, win.bottom + 28], [rail, win.bottom + 28], [rail, H]]));
    out.dots.push(d);
    out.draw = true;
    const pill = document.querySelector('.pill'), q = pill.getBoundingClientRect();
    out.pill = { x: q.x, y: win.bottom + (phone ? 11 : 15), w: q.width, text: pill.textContent.slice(2) };
  } else if (s.loops) {
    const pts = [[rail, 0]];
    for (const [w, c] of s.loops.slice().sort((x, y) => at(...x).y - at(...y).y)) { const r = at(w, c); pts.push([rail, r.y], [r.x, r.y], [r.x, r.y + r.h], [rail, r.y + r.h]); }
    out.paths.push(round([...pts, [rail, H]]));
  } else if (s.through) {
    const [p, q] = s.through.map((x) => at(...x)), x = p.x - 46;
    out.paths.push(round([[rail, 0], [rail, p.y], [x, p.y], [x, q.y], [q.x, q.y], [q.x, q.y + q.h], [x, q.y + q.h], [x, p.y + p.h], [rail, p.y + p.h], [rail, H]]));
  } else if (s.split) {
    const [w, c, rows] = s.split, r = at(w, c), R = rows.map((x) => at(w, x)), x = r.x - (phone ? 8 : 14), last = R[R.length - 1];
    out.paths.push(round([[rail, 0], [rail, r.y], [x, r.y], [x, last.y + last.h / 2], [last.x - 3, last.y + last.h / 2]]));
    for (const q of R.slice(0, -1)) out.paths.push(round([[x, q.y - 18], [x, q.y + q.h / 2], [q.x - 3, q.y + q.h / 2]]));
    R.forEach((q, i) => out.paths.push(round([[q.x + q.w + 6, q.y + q.h / 2], [rail, q.y + q.h / 2], [rail, i ? R[i].y - 12 : H]].map((p, j) => (j === 2 && i ? [rail, q.y + q.h / 2 + 14] : p)))));
  } else if (s.end) {
    const d = dot(), n = document.querySelector('#next').getBoundingClientRect(), y = n.y - (phone ? 20 : 26);
    out.paths.push(round(phone ? [[rail, 0], [rail, 34], [d[0] > rail - 20 ? rail : rail, d[1]], d] : [[rail, 0], [rail, d[1]], d]));
    const left = n.x + 8;
    out.dash = round([[d[0], d[1] + 10], [d[0], y], [left, y], [left, n.bottom - 8]]);
    out.dots.push(d);
    out.open = [left, n.bottom - 8];
  }
  if (s.tap) { const r = at(...s.tap); out.tap = [r.x, r.y]; }
  return out;
}

// The paper: the first picture is a sheet of its own, the others stand together as one.
const paper = (name, W, H) => {
  const t = name === 'hero' || name === 'task' ? 14 : 0, b = name === 'hero' || name === 'end' ? 14 : 0;
  return `<path fill="#fff" d="M0 ${t}Q0 0 ${t} 0H${W - t}Q${W} 0 ${W} ${t}V${H - b}Q${W} ${H} ${W - b} ${H}H${b}Q0 ${H} 0 ${H - b}Z"/>`;
};

function svg({ H, paths, dots, dash, open, tap, draw, pill }, W, c, data, alt, name) {
  const main = paths[0];
  const len = (d) => { let L = 0, p; for (const m of d.matchAll(/([MLQ])([\d.-]+) ([\d.-]+)(?: ([\d.-]+) ([\d.-]+))?/g)) { const q = m[1] === 'Q' ? [+m[4], +m[5]] : [+m[2], +m[3]]; if (p) L += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; } return L; };
  const L = Math.ceil(len(main)) + 20, dur = (L / 210).toFixed(1), start = draw ? 2.4 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${alt}">
<style>.l{fill:none;stroke:${c.blue};stroke-width:2;stroke-linecap:round}.g{stroke-width:7;stroke-opacity:.16}${draw ? `.d{stroke-dasharray:${L};animation:d 2.4s cubic-bezier(.4,0,.3,1)}@keyframes d{from{stroke-dashoffset:${L}}to{stroke-dashoffset:0}}` : ''}@media (prefers-reduced-motion:reduce){.m{display:none}.d{animation:none}}</style>
${paper(name, W, H)}
<image href="data:image/webp;base64,${data}" width="${W}" height="${H}"/><!-- privacy-check: allow (the picture's bytes; short private patterns turn up in base64 by chance) -->
${paths.map((d, i) => `<path class="l g${i ? '' : ' d'}" d="${d}"/><path class="l${i ? '' : ' d'}" d="${d}"/>`).join('\n')}
${dash ? `<path class="l" style="stroke-dasharray:1 7;stroke-opacity:.8" d="${dash}"/><circle cx="${open[0]}" cy="${open[1]}" r="4" fill="none" stroke="${c.blue}" stroke-width="2"/>` : ''}
${pill ? `<g font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" font-weight="500"><rect x="${pill.x}" y="${pill.y}" width="${pill.w}" height="26" rx="13" fill="${c.pill}" stroke="${c.edge}"/><text x="${pill.x + 12}" y="${pill.y + 17.2}" fill="${c.green}" font-weight="700">✓</text><text x="${pill.x + 27}" y="${pill.y + 17.2}" fill="${c.fg2}" textLength="${(pill.w - 39).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${pill.text}</text></g>` : ''}
${dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6.5" fill="${c.blue}"/>`).join('')}
<g class="m"><g opacity="0"><animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.03;.97;1" dur="${dur}s" begin="${start}s" repeatCount="indefinite"/><circle r="10" fill="${c.blue}" opacity=".28"/><circle r="5" fill="${c.blue}"/><animateMotion dur="${dur}s" begin="${start}s" repeatCount="indefinite" path="${main}"/></g>${tap ? `<circle cx="${tap[0]}" cy="${tap[1]}" r="4" fill="none" stroke="#fff" stroke-width="2" opacity="0"><animate attributeName="r" values="4;22;22" keyTimes="0;.25;1" dur="3.6s" repeatCount="indefinite"/><animate attributeName="opacity" values=".9;0;0" keyTimes="0;.25;1" dur="3.6s" repeatCount="indefinite"/></circle>` : ''}</g>
</svg>
`;
}

const b = await chromium.launch();
const tmp = path.join(os.tmpdir(), `readme-${process.pid}`);
const uri = async (f) => `data:image/webp;base64,${(await readFile(path.join(assets, 'shots', `${f}.webp`))).toString('base64')}`;
let total = 0;
for (const lang of list('lang', Object.keys(T))) {
  await mkdir(path.join(assets, lang), { recursive: true });
  for (const name of list('only', Object.keys(SLICES))) for (const phone of [false, true]) {
    const c = C, s = SLICES[name](T[lang][name], phone), W = width(phone);
    let html = s.html;
    for (const f of new Set([...html.matchAll(/\$(\w+)\$/g)].map((m) => m[1]))) html = html.replaceAll(`$${f}$`, await uri(f));
    const p = await b.newPage({ viewport: { width: W, height: 900 }, deviceScaleFactor: 2 });
    await p.setContent(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>${css(c, phone)}</style><div id="s">${html}</div>`, { waitUntil: 'load' });
    const r = await p.evaluate(route, { s, phone });
    await p.screenshot({ path: `${tmp}.png`, omitBackground: true, clip: { x: 0, y: 0, width: W, height: r.H }, fullPage: true });
    execFileSync('cwebp', ['-quiet', '-q', '84', '-alpha_q', '90', '-m', '6', `${tmp}.png`, '-o', `${tmp}.webp`]);
    const out = svg(r, W, c, (await readFile(`${tmp}.webp`)).toString('base64'), T[lang][name][0].replace('<br>', ' ').replace(/<[^>]+>/g, '').replaceAll('&nbsp;', ' '), name);
    await writeFile(path.join(assets, lang, `${name}${phone ? '-phone' : ''}.svg`), out);
    total += out.length;
    await p.close();
  }
}
await rm(`${tmp}.png`, { force: true });
await rm(`${tmp}.webp`, { force: true });
await b.close();
console.log(`[readme] ${(total / 1024 / 1024).toFixed(2)} MB`);
