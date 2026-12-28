#!/usr/bin/env node
// Writes what the Android app shares with the other clients instead of a copy kept by hand:
//   Icons.kt           from the web app's hand-drawn line icons (web/src/icons.jsx)
//   assets/demo.json   the demo's Spaces, chats and messages, from the iPhone app's (ios/Real/Fixtures.swift);
//                      a time is minutes ago, written as a negative number (a reminder to come: tomorrow at 9)
//   node scripts/generate.mjs [--ios <dir>] [--web <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const android = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, d) => { const i = process.argv.indexOf(name); return i < 0 ? d : path.resolve(process.argv[i + 1]); };
const ios = arg('--ios', path.join(android, '..', 'ios'));
const web = arg('--web', path.join(android, '..', 'web'));

const USED = ['settings', 'plus', 'sort', 'info', 'close', 'chevronRight', 'chevronDown', 'back', 'search', 'pin', 'folder', 'inbox', 'chat', 'archive', 'terminal', 'people',
  'link', 'branch', 'journal', 'image', 'trash', 'copy', 'more', 'check', 'arrowUp', 'file', 'clock', 'pencil', 'globe', 'tool', 'layers', 'map', 'keyboard', 'text', 'send', 'compose', 'command', 'moon', 'lock', 'camera', 'qr', 'paste', 'play', 'window', 'share', 'select', 'bookmark', 'mic', 'paperclip', 'waveform', 'sparkle', 'pause', 'stop', 'bell', 'upload', 'circle', 'updown', 'square'];
const src = fs.readFileSync(path.join(web, 'src', 'icons.jsx'), 'utf8');
// names of this app's own, drawn in the same way
const OWN = {
  moon: '<path d="M12.5 9.8A5.3 5.3 0 0 1 6.2 3.500 5.300 5.300 0 1 0 12.500 9.800Z" />',
  lock: '<rect x="3.500" y="7" width="9" height="6.500" rx="1.200" /><path d="M5.500 7V5a2.500 2.500 0 0 1 5 0v2" />',
  qr: '<path d="M2.500 5V2.500H5M11 2.500h2.500V5M13.500 11v2.500H11M5 13.500H2.500V11M5.500 5.500h2v2h-2ZM9.500 5.500h1M10.500 8.500v2h-2M5.500 10.500h1" />',
  paste: '<rect x="3" y="3" width="10" height="11" rx="1.200" /><path d="M6 3V2h4v1.800H6Z" />',
  command: '<path d="M10.500 3 5.500 13" />',
  share: '<path d="M8 10V2.500M5.500 4.800 8 2.300l2.500 2.500M4 8H3v5.500h10V8h-1" />',
  select: '<path d="M6 3h1.500M10 3H8.500M8 3v10M6 13h1.500M10 13H8.500M3 6v4M13 6v4" />',
  window: '<rect x="2" y="3" width="12" height="10" rx="1.200" /><path d="M2 6h12" />',
  upload: '<path d="M4.800 11.500a2.900 2.900 0 0 1-.3-5.800A3.800 3.800 0 0 1 11.800 6a2.800 2.800 0 0 1-.4 5.500M8 13.500V8M6.200 9.600 8 7.800l1.800 1.800" />',
  circle: '<circle cx="8" cy="8" r="5.500" />',
  updown: '<path d="M5.500 6.200 8 3.700l2.500 2.500M5.500 9.800 8 12.300l2.500-2.500" />',
  square: '<rect x="3" y="3" width="10" height="10" rx="1.500" />',
  bookmark: '<path d="M4.500 2.500h7v11L8 10.800l-3.500 2.700Z" />',
};
const draw = (body) => {
  const n = (tag, k, d = '0') => tag.match(new RegExp(`\\b${k}="([^"]+)"`))?.[1] ?? d;
  return [...body.matchAll(/<(path|circle|rect)\b([^>]*)\/>/g)].map(([, kind, a]) => {
    // each shape starts from its own place, not from the end of the one before
    if (kind === 'path') return n(a, 'd').replace(/^m(-?[\d.]+)[ ,]?(-?[\d.]+) ?/, 'M$1 $2l');
    if (kind === 'circle') { const [x, y, r] = ['cx', 'cy', 'r'].map((k) => +n(a, k)); return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`; }
    const [x, y, w, h, r] = ['x', 'y', 'width', 'height', 'rx'].map((k) => +n(a, k));
    return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
  }).join('');
};
const icons = {};
for (const [, name, body] of src.slice(src.indexOf('const P = {')).matchAll(/^ {2}(\w+): (\([\s\S]*?^ {2}\)|<[^\n]+),$/gm)) icons[name] ??= body;
Object.assign(icons, OWN);
// drawn filled, under a name of its own
const FILLED = { flameFilled: 'flame' };
const lines = [...USED.filter((k) => icons[k]).map((k) => `    val ${k} by icon("${draw(icons[k])}")`), ...Object.entries(FILLED).map(([k, from]) => `    val ${k} by icon("${draw(icons[from])}", filled = true)`)];
const missing = USED.filter((k) => !icons[k]);
fs.writeFileSync(path.join(android, 'app/src/main/kotlin/local/real/phone/Icons.kt'), `// Real's 16 px line icons. Written by scripts/generate.mjs from web/src/icons.jsx: change them there.
package local.real.phone

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

private fun icon(d: String, filled: Boolean = false) = lazy {
    ImageVector.Builder(defaultWidth = 22.dp, defaultHeight = 22.dp, viewportWidth = 16f, viewportHeight = 16f)
        .addPath(addPathNodes(d), fill = if (filled) SolidColor(Color.Black) else null, stroke = SolidColor(Color.Black), strokeLineWidth = 1.2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
        .build()
}

object Icons {
${lines.join('\n')}
}
`);

const swift = fs.readFileSync(path.join(ios, 'Real', 'Fixtures.swift'), 'utf8');
/** The JSON of the nth """ block after `mark`, its interpolations resolved. */
const block = (mark, nth = 0) => {
  let i = swift.indexOf(mark);
  if (i < 0) throw new Error(`Fixtures.swift has no "${mark}"`);
  for (let k = 0; k <= nth; k++) i = swift.indexOf('"""', i) + 3, k < nth && (i = swift.indexOf('"""', i) + 3);
  const text = swift.slice(i, swift.indexOf('"""', i)).replace(/\\\(ago\(([-\d.]+)\)\)/g, (_, m) => String(-m)).replace(/\\\(day\(([\d.]+)\)\)/g, (_, d) => String(9 - d * 1440)).replace(/\\\(tomorrow9\)/g, '1440').replace(/\\\(\w+JSON\)/g, '');
  return JSON.parse(text.replace(/\\\\n/g, '\\n'));
};
const reply = swift.slice(swift.indexOf('static let streamingReply = """') + 31).split('"""')[0].replace(/\\\n\s*/g, '').split('\n').map((l) => l.trim()).join('\n').trim();
const demo = { spaces: block('static var spaces:'), agents: block('static var agents:'), plan: block('guard agentId == "a1"', 1), notes: block('static var notes:').notes, proactive: block('static var proactive:'), streamingReply: reply };
fs.mkdirSync(path.join(android, 'app/src/main/assets'), { recursive: true });
fs.writeFileSync(path.join(android, 'app/src/main/assets/demo.json'), JSON.stringify(demo, null, 1) + '\n');
console.log(`${lines.length} icons${missing.length ? `, not in icons.jsx: ${missing.join(' ')}` : ''}; demo: ${demo.spaces.length} Spaces, ${demo.agents.length} chats, ${demo.plan.length} messages`);
