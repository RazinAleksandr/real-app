#!/usr/bin/env node
// Writes what the Android app shares with the other clients instead of a copy kept by hand:
//   Icons.kt           from the web app's hand-drawn line icons (web/src/icons.jsx)
//   assets/demo.json   the demo's Spaces, chats and messages, from the iPhone app's (ios/Real/Fixtures.swift);
//                      a time is minutes ago, written as a negative number (a reminder to come: tomorrow at 9);
//                      `links`: who gave work to whom on the Map (ios/Real/TeamFixtures.swift; an iPhone source without it keeps the ones there are)
//   debug/assets       the larger teams of TeamFixtures.swift, for screenshots and tests of debug builds
//   core's map-layout.json   the web's Map layout (web/src/components/map/layout.js) of a few worlds: MapTest compares
//   node scripts/generate.mjs [--ios <dir>] [--web <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const android = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, d) => { const i = process.argv.indexOf(name); return i < 0 ? d : path.resolve(process.argv[i + 1]); };
const ios = arg('--ios', path.join(android, '..', 'ios'));
const web = arg('--web', path.join(android, '..', 'web'));

const USED = ['settings', 'plus', 'sort', 'info', 'close', 'chevronRight', 'chevronDown', 'back', 'search', 'pin', 'folder', 'inbox', 'chat', 'archive', 'terminal', 'people',
  'link', 'branch', 'journal', 'image', 'trash', 'copy', 'more', 'check', 'arrowUp', 'file', 'clock', 'pencil', 'globe', 'tool', 'layers', 'map', 'keyboard', 'text', 'send', 'compose', 'command', 'moon', 'lock', 'camera', 'qr', 'paste', 'play', 'window', 'share', 'select', 'bookmark', 'mic', 'paperclip', 'waveform', 'sparkle', 'pause', 'stop', 'bell', 'upload', 'circle', 'updown', 'square', 'hand', 'box', 'warning', 'open', 'home', 'grid',
  'desktop', 'code', 'theme', 'appIcon', 'mail', 'help', 'target', 'checklist', 'closeRound', 'checkRound'];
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
  hand: '<path d="M4 9.500V5a1 1 0 0 1 2 0V3.500a1 1 0 0 1 2 0V3a1 1 0 0 1 2 0v1.500a1 1 0 0 1 2 0V10a4 4 0 0 1-4 4C5.500 14 4.500 12.500 2.700 10.200a.9.9 0 0 1 1.300-1.200M6 5v3M8 3.500V8M10 4.500V8" />',
  box: '<path d="M2.500 5 8 2.200 13.500 5v6L8 13.800 2.500 11ZM2.500 5 8 7.800 13.500 5M8 7.800v6M5.200 3.600l5.500 2.800" />',
  warning: '<path d="M8 2.500 14 13H2ZM8 6.500v3M8 11.200v.1" />',
  open: '<path d="M7 3.500H3.500v9h9V9M9.500 2.500h4v4M13.500 2.500 7.500 8.500" />',
  theme: '<circle cx="8" cy="8" r="5.500" /><path d="M8 2.500v11M10 3v10M12 4.500v7" />',
  appIcon: '<path d="M13.500 7.500V4.700a2.200 2.200 0 0 0-2.200-2.200H4.700a2.200 2.200 0 0 0-2.200 2.200v6.600a2.200 2.200 0 0 0 2.200 2.200h3M9.500 12l1.800 1.800 3.200-3.600" />',
  mail: '<rect x="2" y="3.500" width="12" height="9" rx="1.200" /><path d="M2.300 4.500 8 8.700l5.700-4.200" />',
  help: '<circle cx="8" cy="8" r="6" /><path d="M6.200 6.300a1.800 1.800 0 1 1 2.700 1.500c-.6.400-.9.700-.9 1.400M8 11.300v.1" />',
  target: '<circle cx="8" cy="8" r="4.500" /><path d="M8 1.500v4M8 10.500v4M1.500 8h4M10.500 8h4" />',
  checklist: '<path d="M2.300 4l1.200 1.200 2-2.400M2.300 10.500l1.200 1.200 2-2.400M8 4.200h5.700M8 10.700h5.700" />',
  closeRound: '<circle cx="8" cy="8" r="6" /><path d="M6 6l4 4M10 6l-4 4" />',
  checkRound: '<circle cx="8" cy="8" r="6" /><path d="M5.500 8.200l1.800 1.800 3.200-3.800" />',
  upDown: '<path d="M5 6l3-3 3 3M5 10l3 3 3-3" />',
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
// the teams: `small` is the demo's; the others are only in debug builds
const demoFile = path.join(android, 'app/src/main/assets/demo.json');
const teamFile = path.join(ios, 'Real', 'TeamFixtures.swift');
let links = fs.existsSync(demoFile) ? (JSON.parse(fs.readFileSync(demoFile, 'utf8')).links ?? []) : [];
if (fs.existsSync(teamFile)) {
  const team = fs.readFileSync(teamFile, 'utf8');
  const small = team.slice(team.indexOf('let small:')).split('\n  ]')[0];
  const link = (source, target, minutes) => ({ source, target, since: -minutes, at: -minutes });
  links = [...small.matchAll(/\("(\w+)", "(\w+)", (\d+), (\d+|nil)\)/g)].flatMap(([, lead, helper, asked, back]) =>
    [link(lead, helper, +asked), ...(back === 'nil' ? [] : [link(helper, lead, +back)])]);
  // Chat(space: "…", project: nil, name: …, status: …, active: 1, task: …, asked: 2, …)
  const fleet = [...team.slice(team.indexOf('let fleet:'), team.indexOf('let places:')).matchAll(/^ +Chat\((.*)\),$/gm)].map(([, args]) =>
    Object.fromEntries([...args.matchAll(/(\w+): ("[^"]*"|[\d.]+|nil|true|false)/g)].map(([, k, v]) => [k, v === 'nil' ? null : JSON.parse(v)])));
  // a large world: the fleet, more helpers done long ago, a helper that leads its own, and old chats up to 140
  const places = [['northwind', 'atlas'], ['northwind', 'billing'], ['northwind', 'design-system'], ['northwind', 'docs'], ['northwind', null], ['research', 'evals'],
    ['research', 'proposals'], ['research', null], ['personal', 'site'], ['personal', 'dotfiles'], ['personal', null]];
  const many = [...fleet];
  for (let i = 0; i < 13; i++) {
    const [space, project] = places[(i * 3) % places.length];
    many.push({ space, project, name: `release-part-${i + 1}`, status: i % 5 === 1 ? 'idle' : 'dormant', active: 240 + i * 170, task: `Finish part ${i + 1} of the release`, asked: 480 + i * 190, ...(i % 6 === 5 ? {} : { replied: 240 + i * 170 }) });
  }
  many.push({ space: 'research', project: 'evals', name: 'voice-lead', status: 'idle', active: 50, task: 'Bring the voice demo together', asked: 200, replied: 50, reply: 'The mixer is still running.' });
  many.push({ space: 'research', project: 'evals', name: 'voice-mixer', status: 'working', active: 4, task: 'Mix the two microphones into one track', asked: 44, lead: 'voice-lead' });
  many.push({ space: 'research', project: 'proposals', name: 'voice-captions', status: 'idle', active: 58, task: 'Show captions while someone speaks', asked: 140, replied: 58, lead: 'voice-lead' });
  while (many.length < 141) {
    const i = many.length;
    const [space, project] = places[(i * 7) % places.length];
    many.push({ space, project, name: `old-chat-${i}`, status: 'dormant', active: 1500 + i * 230, task: `Look into part ${i}` });
  }
  const world = (chats) => ({
    agents: chats.map((c) => ({ id: c.name, name: c.name, spaceId: c.space, projectId: c.project ?? undefined, status: c.status, agentKind: 'claude', attachable: c.status !== 'dormant',
      lastActive: -c.active, lastPrompt: c.task, lastReply: c.reply, archived: c.archived ?? false, parent: c.asked ? (c.lead ?? 'release-lead') : undefined })),
    links: chats.filter((c) => c.asked).flatMap((c) => [link(c.lead ?? 'release-lead', c.name, c.asked), ...(c.replied ? [link(c.name, c.lead ?? 'release-lead', c.replied)] : [])]),
  });
  const debug = path.join(android, 'app/src/debug/assets');
  fs.mkdirSync(debug, { recursive: true });
  for (const [name, chats] of Object.entries({ fleet, many })) fs.writeFileSync(path.join(debug, `teams-${name}.json`), JSON.stringify(world(chats), null, 1) + '\n');
}
/** A demo file's text, without its indentation. */
const words = (name) => {
  const t = swift.slice(swift.indexOf(`let ${name} = """`)).split('"""')[1].replace(/^\n/, '').split('\n');
  const pad = t.at(-1).length;
  return t.slice(0, -1).map((l) => l.slice(pad)).join('\n').replace(/\\\\/g, '\\');
};
/** The same of a text built from a list of lines. */
const lined = (name) => swift.slice(swift.indexOf(`let ${name}: String = {`)).split('.joined(')[0].match(/^ +"(.*)",?$/gm).map((l) => JSON.parse(l.trim().replace(/,$/, ''))).join('\n') + '\n';
const files = { 'docs/streaming.md': words('streamingDoc'), 'src/stream/flush.ts': lined('flushSource'), 'test/stream.test.ts': words('streamTest') };
const demo = { spaces: block('static var spaces:'), accounts: block('static var accounts:'), permissions: block('static let permissions:'), files, agents: block('static var agents:'), plan: block('guard agentId == "a1"', 1), notes: block('static var notes:').notes, proactive: block('static var proactive:'), streamingReply: reply, links };
fs.mkdirSync(path.join(android, 'app/src/main/assets'), { recursive: true });
fs.writeFileSync(demoFile, JSON.stringify(demo, null, 1) + '\n');

// the Map's layout as the web draws it, for core's MapTest: [spaces, chats in General and in each project, the shape]
const { buildModel } = await import(path.join(web, 'src/components/map/layout.js'));
const round = (n) => Math.round(n * 100) / 100;
const cases = [
  [[[1, 6, 3], [1, 3], [0, 1, 1]], 0.6], [[[1, 6, 3], [1, 3], [0, 1, 1]], 1.7], [[[0]], 0.6], [[[12, 40, 7, 1, 2], [3], [0, 9, 9, 9], [30, 2]], 0.6],
  [[[4, 25, 14, 6, 3, 1], [2, 8, 8], [5], [0, 1], [1, 1, 1, 1, 1, 1], [9, 60]], 3],
].map(([counts, aspect]) => {
  const spaces = counts.map((_, i) => ({ id: `s${i}`, title: ['Northwind', 'Research', 'Personal', 'A Space with quite a long title', 'Acme', 'X'][i] }));
  const regions = new Map(counts.flatMap((list, i) => list.flatMap((n, k) => {
    if (!n && list.length > 1) return [];
    const ids = Array.from({ length: n }, (_, x) => `s${i}-${k}-${x}`);
    return [[k ? `P:s${i}/p${k}` : `G:s${i}`, { kind: k ? 'project' : 'general', spaceId: `s${i}`, projectId: k ? `p${k}` : null, title: k ? `p${k}` : 'General', ids }]];
  })));
  const m = buildModel({ spaces, regions, aspect });
  return {
    aspect, spaces, groups: [...regions].map(([id, r]) => ({ id, ...r })), bounds: [m.bounds.w, m.bounds.h].map(round),
    regions: Object.fromEntries([...m.regions].map(([id, r]) => [id, [r.x, r.y, r.w, r.h].map(round)])),
    chats: Object.fromEntries([...m.slots.values()].flat().map((s) => [s.id, [round(s.x), round(s.y), s.kind === 'chip' ? 1 : 0]])),
  };
});
const vectors = path.join(android, 'core/src/test/resources');
fs.mkdirSync(vectors, { recursive: true });
fs.writeFileSync(path.join(vectors, 'map-layout.json'), JSON.stringify(cases) + '\n');
console.log(`${lines.length} icons${missing.length ? `, not in icons.jsx: ${missing.join(' ')}` : ''}; demo: ${demo.spaces.length} Spaces, ${demo.agents.length} chats, ${demo.plan.length} messages`);
