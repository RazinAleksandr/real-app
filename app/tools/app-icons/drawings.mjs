// The icons Real can wear, as SVG (app-icons.mjs makes every size from them). Each one: art(mode) is the full 1024 square
// (iOS rounds it), mode light | dark | tinted, for the iPhone's Home Screen; small is what 16 to 32 px need: colours for a
// letter drawn again on whole pixels, or a drawing of its own. No font and nobody else's mark is used: every R is drawn here.
// Classic is the app's own icon (app/Resources/AppIcon.png, web/public/icon.svg) and stays the default.
import { readFileSync } from 'node:fs';
const web = readFileSync(new URL('../../../web/public/icon.svg', import.meta.url), 'utf8');
const paths = [...web.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
const glass = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="orb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2FD3C0"/><stop offset=".5" stop-color="#4C8DFF"/><stop offset="1" stop-color="#A274FF"/></linearGradient><radialGradient id="shade" cx=".34" cy=".28" r=".85"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".42"/><stop offset=".5" stop-color="#FFFFFF" stop-opacity="0"/><stop offset=".9" stop-color="#0B0D12" stop-opacity=".06"/><stop offset="1" stop-color="#0B0D12" stop-opacity=".2"/></radialGradient></defs><rect width="100" height="100" fill="url(#orb)"/><rect width="100" height="100" fill="url(#shade)"/><path fill-rule="evenodd" d="M25 22H54a17 17 0 0 1 7 32.5L73 78H57L47 56H41V78H25ZM41 30v17h12a8.5 8.5 0 0 0 0-17Z" fill="#11141A" transform="translate(51 51) scale(.8) translate(-49 -50)"/><ellipse cx="24" cy="17" rx="10" ry="5" transform="rotate(-30 24 17)" fill="#FFFFFF" fill-opacity=".3"/></svg>`;
const svg = (body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>${defs}</defs>${body}</svg>`;
const lin = (id, stops, d = 'x1="0" y1="0" x2="0" y2="1"') => `<linearGradient id="${id}" ${d}>${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a == null ? '' : ` stop-opacity="${a}"`}/>`).join('')}</linearGradient>`;
const rad = (id, cx, cy, r, stops) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}" gradientUnits="userSpaceOnUse">${stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a ?? 1}"/>`).join('')}</radialGradient>`;
const full = (f) => `<rect width="1024" height="1024" fill="${f}"/>`;
const pick = (m, l, d) => (m === 'light' ? l : d);

// Apple's rounded square (a superellipse, n = 5, as tools/make-icon.swift draws it).
export const squircle = (s) => 'M' + Array.from({ length: 256 }, (_, i) => { const t = (i / 256) * 2 * Math.PI, f = (v) => (Math.sign(v) * Math.abs(v) ** 0.4 * s) / 2 + s / 2; return `${f(Math.cos(t)).toFixed(2)} ${f(Math.sin(t)).toFixed(2)}`; }).join('L') + 'Z';

// A sans R: x, y, width, height, the stem's width.
export const grot = (x, y, w, h, t) => {
  const bh = h * 0.6, ro = bh / 2, bar = t * 0.86, ri = ro - bar, xr = x + w * 0.96 - ro;
  return `M${x} ${y}H${xr}A${ro} ${ro} 0 0 1 ${xr + ro * 0.42} ${y + bh - ro * 0.095}L${x + w} ${y + h}H${x + w - t * 1.16}L${x + w * 0.47} ${y + bh}H${x + t}V${y + h}H${x}Z` +
    `M${x + t} ${y + bar}V${y + bh - bar}H${xr}A${ri} ${ri} 0 0 0 ${xr} ${y + bar}Z`;
};

const drawn = [
  { id: 'classic', name: 'Classic',
    small: { bg: '#181A20', r: '#F1F4F9', dot: '#3B9BFF', edge: 'rgba(255,255,255,.3)' },
    art: () => svg(`${full('url(#bg)')}${full('url(#g)')}<g transform="scale(16)"><path d="${paths[2]}" fill="url(#r)"/></g><circle cx="769" cy="754.4" r="57" fill="#3B9BFF"/>`,
      lin('bg', [[0, '#23262E'], [1, '#101216']]) + lin('r', [[0, '#FFFFFF'], [1, '#D5DBE6']]) + rad('g', 769, 754, 320, [[0, '#3794FF', 0.28], [1, '#3794FF', 0]])) },

  { id: 'ink', name: 'Ink',
    small: { bg: '#F5EEDF', r: '#1D1A17', dot: '#E2452B', serif: true, edge: 'rgba(60,40,10,.2)' },
    art: (m) => svg(`${full('url(#bg)')}<g transform="translate(-78 1)" fill="${pick(m, '#1D1A17', '#F5EEDF')}"><path fill-rule="evenodd" d="M226 222H560C708 222 790 288 790 388C790 474 734 528 640 546C690 564 716 604 738 660L764 728C774 756 790 768 822 770V802H668L588 612C570 570 550 558 510 558H446V716C446 756 462 768 512 770V802H226V770C284 768 306 756 306 712V312C306 268 284 256 226 254ZM446 260V520H526C606 520 644 476 644 392C644 306 604 260 524 260Z"/></g><circle cx="836" cy="744" r="59" fill="${pick(m, '#E2452B', '#FF6A4D')}"/>`,
      lin('bg', pick(m, [[0, '#FBF6EA'], [1, '#EFE5D0']], [[0, '#26221D'], [1, '#151210']]))) },

  { id: 'pixel', name: 'Pixel',
    small: 'pixel',
    art: (m) => { const c = 94, x0 = 183, y0 = 183, g = 5;
      return svg(`${full('url(#bg)')}<g fill="${pick(m, '#EAF7DF', '#EAF7DF')}">${PIX.map(([x, y]) => `<rect x="${x0 + x * c + g / 2}" y="${y0 + y * c + g / 2}" width="${c - g}" height="${c - g}" rx="7"/>`).join('')}</g><rect x="${x0 + 6 * c + g / 2}" y="${y0 + 6 * c + g / 2}" width="${c - g}" height="${c - g}" rx="7" fill="#5CF2A0"/>`,
        lin('bg', pick(m, [[0, '#14503F'], [1, '#0A2E27']], [[0, '#0C2A22'], [1, '#061512']]))); } },

  { id: 'blocks', name: 'Blocks',
    small: 'blocks',
    art: (m) => svg(`${full(pick(m, '#F3F1EC', '#17191F'))}
      <rect x="214" y="222" width="166" height="580" rx="34" fill="${pick(m, '#23262E', '#F3F1EC')}"/>
      <path d="M430 222H574A168 168 0 0 1 574 558H430A34 34 0 0 1 396 524V256A34 34 0 0 1 430 222Z" fill="#2F7BFF"/>
      <circle cx="552" cy="390" r="62" fill="${pick(m, '#F3F1EC', '#17191F')}"/>
      <path d="M430 574H520A228 228 0 0 1 742 774A26 26 0 0 1 716 802H430A34 34 0 0 1 396 768V608A34 34 0 0 1 430 574Z" fill="#FF6B4A"/>
      <circle cx="826" cy="736" r="66" fill="#F7B500"/>`) },

  { id: 'ribbon', name: 'Ribbon',
    small: { bg: '#FFC4D6', r: '#D4245E', dot: '#8E1240', edge: 'rgba(120,20,60,.22)' },
    art: (m) => svg(`${full('url(#bg)')}<g filter="url(#s)">
      <path d="M452 520H604L790 812L700 786L640 846Z" fill="url(#leg)"/>
      <path fill-rule="evenodd" d="M286 200H556A186 186 0 0 1 556 572H452V442H548A56 56 0 0 0 548 330H416Z" fill="url(#bowl)"/></g>
      <path d="M286 200H416V330Z" fill="#8E1240"/>
      <g filter="url(#s)"><path d="M286 200L416 330V846L351 792L286 846Z" fill="url(#stem)"/></g>
      <circle cx="838" cy="742" r="60" fill="${pick(m, '#8E1240', '#FFC4D6')}"/>`,
      lin('bg', pick(m, [[0, '#FFDCE7'], [1, '#FFB2CA']], [[0, '#3A1023'], [1, '#1B0710']])) + lin('bowl', [[0, '#C21B53'], [0.3, '#F0477F'], [1, '#E2306B']], 'x1="0" y1="0" x2="1" y2="0"') +
      lin('leg', [[0, '#A3164A'], [0.4, '#E2306B'], [1, '#F0477F']]) + lin('stem', [[0, '#F55C8F'], [1, '#D4245E']]) +
      `<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#6B0A2E" flood-opacity=".32"/></filter>`) },

  { id: 'neon', name: 'Neon',
    small: { bg: '#120E24', r: '#8F9BFF', dot: '#FF7AD9', edge: 'rgba(160,150,255,.5)' },
    art: () => { const d = 'M286 800V330A106 106 0 0 1 392 224H548A163 163 0 0 1 548 550H420L650 800';
      return svg(`${full('url(#bg)')}<g fill="none" stroke="url(#l)" stroke-linecap="round" stroke-linejoin="round"><path d="${d}" stroke-width="96" opacity=".5" filter="url(#b)"/><path d="${d}" stroke-width="76"/></g><circle cx="792" cy="780" r="100" fill="#FF7AD9" opacity=".55" filter="url(#b)"/><circle cx="792" cy="780" r="57" fill="#FFC2EE"/>`,
        lin('bg', [[0, '#1C1638'], [1, '#0B0818']]) + `<linearGradient id="l" gradientUnits="userSpaceOnUse" x1="260" y1="790" x2="760" y2="240"><stop offset="0" stop-color="#37E6D0"/><stop offset=".5" stop-color="#6FA0FF"/><stop offset="1" stop-color="#C58BFF"/></linearGradient><filter id="b" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="34"/></filter>`); } },

  { id: 'sunrise', name: 'Sunrise',
    small: 'sunrise',
    art: (m) => { const r = grot(204, 204, 450, 520, 132);
      return svg(`${full('url(#sky)')}${full('url(#glow)')}<path d="${r}" fill="url(#r)" fill-rule="evenodd"/><circle cx="776" cy="646" r="72" fill="#FFF0B8"/>
        <rect y="724" width="1024" height="300" fill="url(#sea)"/><g clip-path="url(#w)"><path d="${r}" transform="translate(0 1448) scale(1 -1)" fill="url(#ref)" fill-rule="evenodd"/>${[0, 1, 2, 3, 4].map((i) => `<rect x="${776 - 78 + i * 11}" y="${746 + i * 38}" width="${156 - i * 22}" height="15" rx="7.5" fill="#FFE7A0" opacity="${0.85 - i * 0.15}"/>`).join('')}</g>`,
        lin('sky', pick(m, [[0, '#2B2A78'], [0.38, '#8A3FA8'], [0.6, '#F0607C'], [0.71, '#FFB45E']], [[0, '#11112F'], [0.4, '#3D1E55'], [0.62, '#8C3350'], [0.71, '#C8743A']])) + rad('glow', 776, 652, 420, [[0, '#FFE9A8', 0.75], [1, '#FFE9A8', 0]]) +
        lin('r', [[0, '#FFFFFF'], [1, '#FFE9D2']]) + lin('sea', pick(m, [[0, '#A2407F'], [1, '#231E5E']], [[0, '#4E2148'], [1, '#0D0D26']])) + `<linearGradient id="ref" gradientUnits="userSpaceOnUse" x1="0" y1="724" x2="0" y2="430"><stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><clipPath id="w"><rect y="726" width="1024" height="298"/></clipPath>`); } },

  { id: 'poster', name: 'Poster',
    small: 'poster',
    art: (m) => svg(`${full(pick(m, '#FFC928', '#16130A'))}<path fill-rule="evenodd" d="${grot(200, 190, 590, 900, 186)}" fill="${pick(m, '#17140C', '#FFC928')}"/><circle cx="818" cy="786" r="84" fill="${pick(m, '#FFFFFF', '#FFFFFF')}"/>`) },

  { id: 'keycap', name: 'Keycap',
    small: 'keycap',
    art: (m) => { const [c1, c2, c3, c4, ink] = pick(m, ['#FFFDF7', '#EFE7D8', '#D2C6B0', '#B9AB92', '#23252C'], ['#3A3E49', '#2A2D36', '#1E2028', '#14161B', '#F2F4F8']);
      return svg(`${full('url(#bg)')}<g filter="url(#s)"><rect x="128" y="140" width="768" height="772" rx="168" fill="url(#side)"/></g><path d="M128 700L206 640V160L128 260ZM896 700L818 640V160L896 260Z" fill="#000" opacity=".05"/>
        <rect x="192" y="156" width="640" height="628" rx="128" fill="url(#top)"/><rect x="194" y="158" width="636" height="624" rx="126" fill="none" stroke="#fff" stroke-opacity="${pick(m, 0.9, 0.12)}" stroke-width="5"/>
        <path fill-rule="evenodd" d="${grot(318, 280, 306, 372, 92)}" fill="${ink}"/><circle cx="698" cy="608" r="80" fill="url(#led)"/><circle cx="698" cy="608" r="43" fill="#FF5A2A"/>`,
        lin('bg', pick(m, [[0, '#FF8A4C'], [1, '#EE4B23']], [[0, '#23252C'], [1, '#0D0E11']])) + lin('side', [[0, c2], [0.7, c3], [1, c4]]) + lin('top', [[0, c2], [1, c1]]) + rad('led', 698, 608, 80, [[0.4, '#FF5A2A', 0.45], [1, '#FF5A2A', 0]]) +
        `<filter id="s" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="30" stdDeviation="28" flood-color="#5A1400" flood-opacity=".45"/></filter>`); } },

  { id: 'glass', name: 'Glass',
    small: { bg: 'url(#o)', r: '#11141A', dot: null, defs: '<linearGradient id="o" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4FD9CC"/><stop offset=".5" stop-color="#5A97FF"/><stop offset="1" stop-color="#9A72F0"/></linearGradient>' },
    art: () => glass },
];

export const PIX = ['1111.', '1...1', '1...1', '1111.', '1.1..', '1..1.', '1...1'].flatMap((r, y) => [...r].map((c, x) => (c === '1' ? [x, y] : null)).filter(Boolean));

// 16 to 32 px: whole pixels, no shadows or highlights, and a thin edge where the tile would sink into the background.
export function small(c, s) {
  const edge = typeof c.small === 'object' ? c.small.edge : c.small === 'blocks' && 'rgba(35,38,46,.28)';
  const wrap = (b, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}"><defs>${defs}</defs>${b}${edge ? `<path d="${squircle(s)}" fill="none" stroke="${edge}" stroke-width="2"/>` : ''}</svg>`;
  const bg = (f) => `<rect width="${s}" height="${s}" fill="${f}"/>`;
  const R = Math.round, h = R(s * 0.625), t = Math.max(2, R(s * 0.15)), w = R(s * 0.47), d = R(s * 0.17), gap = Math.max(1, R(s * 0.045));
  const x = Math.floor((s - (w + gap + d)) / 2), y = Math.floor((s - h) / 2);
  const dot = (f, dx = x + w + gap) => `<circle cx="${dx + d / 2}" cy="${y + h - d / 2}" r="${d / 2}" fill="${f}"/>`;
  const letter = (f) => `<path fill-rule="evenodd" d="${grot(x, y, w, h, t)}" fill="${f}"/>`;
  const k = c.small;
  if (k === 'pixel') { const p = Math.floor(s / 8), o = Math.floor((s - 7 * p) / 2);
    return wrap(`${bg('#0F3F33')}${PIX.map(([a, b]) => `<rect x="${o + a * p}" y="${o + b * p}" width="${p}" height="${p}" fill="#EAF7DF"/>`).join('')}<rect x="${o + 6 * p}" y="${o + 6 * p}" width="${p}" height="${p}" fill="#5CF2A0"/>`); }
  if (k === 'blocks') { const u = s / 16; // a stem, a ring and a slanted leg: an R before it is blocks
    return wrap(`${bg('#F3F1EC')}<g transform="scale(${u})"><path d="M2 3h3v10h-3z" fill="#23262E"/><path fill-rule="evenodd" d="M5 3h3.5a3 3 0 0 1 0 6h-3.5zM5 5v2h3a1 1 0 0 0 0-2z" fill="#2F7BFF"/><path d="M5.6 9h3.2l3 4h-3.6z" fill="#F0492A"/><path d="M12 11h2v2h-2z" fill="#E5A300"/></g>`); }
  if (k === 'sunrise') { const hz = y + h;
    return wrap(`${bg('url(#a)')}<rect y="${hz}" width="${s}" height="${s - hz}" fill="#3A2468"/>${letter('#fff')}${dot('#FFF0B8')}`, lin('a', [[0, '#4A2F8A'], [0.5, '#C04C90'], [0.85, '#FFA060']])); }
  if (k === 'poster') { const H = R(s * 0.94), Y = s - R(s * 0.82), W = R(s * 0.64), X = R(s * 0.1), D = Math.max(3, R(s * 0.19));
    return wrap(`${bg('#FFC928')}<path fill-rule="evenodd" d="${grot(X, Y, W, H, R(s * 0.2))}" fill="#17140C"/><circle cx="${s - R(s * 0.06) - D / 2}" cy="${s - R(s * 0.1) - D / 2}" r="${D / 2}" fill="#fff"/>`); }
  if (k === 'keycap') { const e = Math.max(1, R(s * 0.07)), hh = R(s * 0.5), yy = R(s * 0.2), ww = R(s * 0.4), xx = R(s * 0.22);
    return wrap(`${bg('#F4622F')}<rect x="${e}" y="${e}" width="${s - 2 * e}" height="${s - 2 * e}" rx="${s * 0.2}" fill="#C9BCA4"/><rect x="${e}" y="${e}" width="${s - 2 * e}" height="${s - 2 * e - Math.max(1, R(s * 0.09))}" rx="${s * 0.18}" fill="#FAF5EA"/><path fill-rule="evenodd" d="${grot(xx, yy, ww, hh, Math.max(2, R(s * 0.13)))}" fill="#23252C"/><circle cx="${xx + ww + gap + d / 2}" cy="${yy + hh - d / 2}" r="${d / 2}" fill="#FF5A2A"/>`); }
  const serif = k.serif ? `<path d="M${x - 1} ${y}h2v1h-2zM${x - 1} ${y + h - 1}h${t + 2}v1h-${t + 2}z" fill="${k.r}"/>` : '';
  if (!k.dot) { const X = Math.floor((s - w) / 2); return wrap(`${bg(k.bg)}<path fill-rule="evenodd" d="${grot(X, y, w, h, t)}" fill="${k.r}"/>`, k.defs); }
  return wrap(`${bg(k.bg)}${letter(k.r)}${serif}${dot(k.dot)}`, k.defs);
}

export const icons = ['classic', 'ink', 'pixel', 'blocks', 'sunrise', 'keycap', 'neon', 'ribbon', 'poster', 'glass'].map((id) => drawn.find((i) => i.id === id));
