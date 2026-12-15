// The board's drawing model (components/Board.jsx draws and edits it). Elements are Excalidraw's, a subset of them:
// rectangle, ellipse, diamond, arrow, line, freedraw, text and image, with text bound to a shape as its label
// (containerId) and arrows bound to shapes at their ends (startBinding / endBinding). So a board saves as a
// .excalidraw file that excalidraw.com opens, and an Excalidraw clipboard pastes in. A sticky note is a filled
// rectangle with a label, marked customData.real = "sticky". Coordinates are scene units; the view maps them to the
// screen as screen = scene × z + (x, y). Elements stay in the order they are drawn, which is that of their `index`.
import { byIndex, changedKeys, pick } from '../../server/lib/board-merge.js';

// Ink colours are Excalidraw's palette and part of the drawing (they go into the PNG and the file). The dark theme
// shows the drawing through an invert filter, as Excalidraw does, so the same file reads well in both themes.
export const STROKES = ['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5'];
export const FILLS = ['transparent', '#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99', '#eebefa'];
export const STICKY = '#ffec99';
export const FONT_SIZES = { S: 16, M: 20, L: 28, XL: 36 };
// Excalidraw's font numbers → what this Mac has: 5 / 1 / 8 (hand-drawn), 2 / 6 / 7 (plain), 3 (code).
const HAND = '"Chalkboard SE", "Comic Sans MS", "Segoe Print", cursive';
const SANS = 'system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
const MONO = 'ui-monospace, Menlo, Consolas, monospace';
export const FONTS = { 1: HAND, 2: SANS, 3: MONO, 5: HAND, 6: SANS, 7: SANS, 8: HAND };
export const fontCss = (family) => FONTS[family] || SANS;
export const LINE_HEIGHT = 1.25;
const LABEL_PAD = 10;

export const SHAPES = new Set(['rectangle', 'ellipse', 'diamond']);
export const LINEAR = new Set(['arrow', 'line']);
const rand = () => Math.floor(Math.random() * 2 ** 31);
export const newId = () => {
  const b = new Uint8Array(10);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const emptyScene = () => ({ type: 'excalidraw', version: 2, source: 'real', elements: [], appState: { viewBackgroundColor: '#ffffff' }, files: {} });

// A new element with every field Excalidraw expects.
export function newElement(type, x, y, over = {}) {
  const base = {
    id: newId(), type, x, y, width: 0, height: 0, angle: 0,
    strokeColor: STROKES[0], backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid',
    roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: type === 'rectangle' ? { type: 3 } : null,
    seed: rand(), version: 1, versionNonce: rand(), isDeleted: false, boundElements: [], updated: Date.now(), link: null, locked: false,
  };
  if (type === 'text') Object.assign(base, { text: '', originalText: '', fontSize: FONT_SIZES.M, fontFamily: 2, textAlign: 'left', verticalAlign: 'top', containerId: null, lineHeight: LINE_HEIGHT, autoResize: true });
  if (LINEAR.has(type)) Object.assign(base, { points: [[0, 0], [0, 0]], startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: type === 'arrow' ? 'arrow' : null, lastCommittedPoint: null, roundness: null });
  if (type === 'freedraw') Object.assign(base, { points: [[0, 0]], pressures: [], simulatePressure: true });
  if (type === 'image') Object.assign(base, { fileId: null, status: 'saved', scale: [1, 1], strokeColor: 'transparent' });
  return { ...base, ...over };
}

// The same element changed: a new object. Its version counts here only in an exported file: a save gives it the one that
// follows the server's (board-sync.js).
export const bump = (el, patch) => ({ ...el, ...patch, version: (el.version || 1) + 1, versionNonce: rand(), updated: Date.now() });

// ---------------------------------------------------------------- undo

// What one step did: [before, after] of each element it changed (null: it was not there). Undo and redo put back only
// those fields of those elements, so what another window or an agent did meanwhile stays.
export function changeOf(before, after) {
  const was = new Map(before.map((e) => [e.id, e]));
  const out = [];
  for (const e of after) {
    const b = was.get(e.id) || null;
    was.delete(e.id);
    if (b !== e && (!b || changedKeys(b, e).length)) out.push([b, e]);
  }
  return [...out, ...[...was.values()].map((b) => [b, null])];
}
export function applyChange(els, change, back = false) {
  const at = new Map(els.map((e) => [e.id, e]));
  for (const [a, b] of change) {
    const [from, to] = back ? [b, a] : [a, b];
    const now = at.get((from || to).id);
    if (!to) at.delete(from.id);
    else if (!from) at.set(to.id, now || to);
    else if (now) at.set(to.id, { ...now, ...pick(to, changedKeys(from, to)) }); // deleted elsewhere since: it stays so
  }
  return [...at.values()].sort(byIndex);
}

export const isSticky = (el) => el?.customData?.real === 'sticky';
export const labelOf = (els, el) => (el.type === 'text' ? el : els.find((t) => t.type === 'text' && t.containerId === el.id && !t.isDeleted));

// ---------------------------------------------------------------- geometry

export function bounds(el) {
  if (el.points && (LINEAR.has(el.type) || el.type === 'freedraw')) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const [px, py] of el.points) {
      x1 = Math.min(x1, el.x + px); y1 = Math.min(y1, el.y + py);
      x2 = Math.max(x2, el.x + px); y2 = Math.max(y2, el.y + py);
    }
    return { x1, y1, x2, y2 };
  }
  const x1 = Math.min(el.x, el.x + el.width);
  const y1 = Math.min(el.y, el.y + el.height);
  return { x1, y1, x2: x1 + Math.abs(el.width), y2: y1 + Math.abs(el.height) };
}

export function unionBounds(list) {
  if (!list.length) return null;
  const b = list.map(bounds);
  return { x1: Math.min(...b.map((r) => r.x1)), y1: Math.min(...b.map((r) => r.y1)), x2: Math.max(...b.map((r) => r.x2)), y2: Math.max(...b.map((r) => r.y2)) };
}

function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// Is the scene point p on the element? A shape with a fill or a label takes clicks inside it; an empty one only on
// its outline, so a frame drawn around stickies does not cover them.
export function hits(el, p, tol, els) {
  const { x1, y1, x2, y2 } = bounds(el);
  if (p[0] < x1 - tol || p[0] > x2 + tol || p[1] < y1 - tol || p[1] > y2 + tol) return false;
  if (el.type === 'text' || el.type === 'image') return true;
  if (el.points) {
    const pts = el.points.map(([px, py]) => [el.x + px, el.y + py]);
    if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]) <= tol + el.strokeWidth;
    for (let i = 1; i < pts.length; i++) if (distToSegment(p, pts[i - 1], pts[i]) <= tol + el.strokeWidth) return true;
    return false;
  }
  const filled = el.backgroundColor && el.backgroundColor !== 'transparent';
  const inside = insideShape(el, p);
  if (filled || labelOf(els, el)) return inside || nearOutline(el, p, tol);
  return nearOutline(el, p, tol);
}

function insideShape(el, [px, py]) {
  const { x1, y1, x2, y2 } = bounds(el);
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, hw = (x2 - x1) / 2 || 1, hh = (y2 - y1) / 2 || 1;
  if (el.type === 'ellipse') return ((px - cx) / hw) ** 2 + ((py - cy) / hh) ** 2 <= 1;
  if (el.type === 'diamond') return Math.abs(px - cx) / hw + Math.abs(py - cy) / hh <= 1;
  return px >= x1 && px <= x2 && py >= y1 && py <= y2;
}

function nearOutline(el, p, tol) {
  const { x1, y1, x2, y2 } = bounds(el);
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  if (el.type === 'ellipse') {
    const hw = (x2 - x1) / 2 || 1, hh = (y2 - y1) / 2 || 1;
    const r = Math.hypot((p[0] - cx) / hw, (p[1] - cy) / hh);
    return Math.abs(r - 1) * Math.min(hw, hh) <= tol + el.strokeWidth;
  }
  const corners = el.type === 'diamond' ? [[cx, y1], [x2, cy], [cx, y2], [x1, cy]] : [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
  return corners.some((c, i) => distToSegment(p, c, corners[(i + 1) % 4]) <= tol + el.strokeWidth);
}

// The point on a shape's outline on the way from its centre towards `to`, `gap` outside it: where a bound arrow ends.
export function outlinePoint(el, to, gap = 6) {
  const { x1, y1, x2, y2 } = bounds(el);
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, hw = (x2 - x1) / 2 + gap, hh = (y2 - y1) / 2 + gap;
  let dx = to[0] - cx, dy = to[1] - cy;
  if (!dx && !dy) dy = -1;
  let t;
  if (el.type === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else if (el.type === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(hw / Math.abs(dx || 1e-9), hh / Math.abs(dy || 1e-9));
  return [cx + dx * t, cy + dy * t];
}

const centre = (el) => {
  const { x1, y1, x2, y2 } = bounds(el);
  return [(x1 + x2) / 2, (y1 + y2) / 2];
};

// Arrows follow the shapes they are bound to: each bound end moves to the shape's outline, aimed at the other end.
export function reroute(els, ids = null) {
  const byId = new Map(els.map((e) => [e.id, e]));
  return els.map((a) => {
    if (!LINEAR.has(a.type) || !(a.startBinding || a.endBinding)) return a;
    const s = a.startBinding && byId.get(a.startBinding.elementId);
    const e = a.endBinding && byId.get(a.endBinding.elementId);
    if (ids && !ids.has(a.id) && !(s && ids.has(s.id)) && !(e && ids.has(e.id))) return a;
    const pts = a.points.map(([px, py]) => [a.x + px, a.y + py]);
    const first = pts[0];
    const last = pts[pts.length - 1];
    const aimStart = e ? centre(e) : pts.length > 2 ? pts[1] : last;
    const aimEnd = s ? centre(s) : pts.length > 2 ? pts[pts.length - 2] : first;
    const p0 = s ? outlinePoint(s, pts.length > 2 ? pts[1] : aimStart, a.startBinding.gap ?? 6) : first;
    const pn = e ? outlinePoint(e, pts.length > 2 ? pts[pts.length - 2] : aimEnd, a.endBinding.gap ?? 6) : last;
    pts[0] = p0;
    pts[pts.length - 1] = pn;
    return setLinearPoints(a, pts);
  });
}

// A linear element from absolute points: x, y at the first point, points relative to it.
export function setLinearPoints(el, abs) {
  const [ox, oy] = abs[0];
  const points = abs.map(([px, py]) => [px - ox, py - oy]);
  const xs = points.map((q) => q[0]);
  const ys = points.map((q) => q[1]);
  return bump(el, { x: ox, y: oy, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) });
}

// The shape an arrow end at p would bind to: the topmost shape (or picture) under it, a little outside counting too.
export function bindTarget(els, p, skipId, tol = 8) {
  for (let i = els.length - 1; i >= 0; i--) {
    const el = els[i];
    if (el.id === skipId || el.isDeleted || !(SHAPES.has(el.type) || el.type === 'image' || (el.type === 'text' && !el.containerId))) continue;
    const { x1, y1, x2, y2 } = bounds(el);
    if (p[0] >= x1 - tol && p[0] <= x2 + tol && p[1] >= y1 - tol && p[1] <= y2 + tol) return el;
  }
  return null;
}

// Ties (or unties) one end of an arrow to a shape, keeping both sides' records (binding and boundElements) right.
export function bindEnd(els, arrowId, end, target) {
  const key = end === 'start' ? 'startBinding' : 'endBinding';
  const arrow = els.find((e) => e.id === arrowId);
  const before = arrow?.[key]?.elementId || null;
  const other = arrow?.[end === 'start' ? 'endBinding' : 'startBinding']?.elementId || null;
  return els.map((e) => {
    if (e.id === arrowId) return bump(e, { [key]: target ? { elementId: target.id, focus: 0, gap: 6 } : null });
    if (target && e.id === target.id && !(e.boundElements || []).some((b) => b.id === arrowId)) return bump(e, { boundElements: [...(e.boundElements || []), { type: 'arrow', id: arrowId }] });
    if (before && e.id === before && before !== target?.id && before !== other) return bump(e, { boundElements: (e.boundElements || []).filter((b) => b.id !== arrowId) });
    return e;
  });
}

// ---------------------------------------------------------------- text

let measureCtx = null;
export function textWidth(line, fontSize, family) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `${fontSize}px ${fontCss(family)}`;
  return measureCtx.measureText(line).width;
}

// Text broken into lines that fit maxWidth (words first, a long word by characters).
export function wrapText(text, maxWidth, fontSize, family) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const next = line + word;
      if (!line || textWidth(next, fontSize, family) <= maxWidth) {
        line = next;
        continue;
      }
      out.push(line.trimEnd());
      line = word.trimStart();
      while (line && textWidth(line, fontSize, family) > maxWidth) {
        let cut = line.length - 1;
        while (cut > 1 && textWidth(line.slice(0, cut), fontSize, family) > maxWidth) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

// A free text element sized to its text.
export function fitText(el) {
  const lines = String(el.text).split('\n');
  const w = Math.max(8, ...lines.map((l) => textWidth(l, el.fontSize, el.fontFamily)));
  return { ...el, width: Math.ceil(w), height: Math.ceil(lines.length * el.fontSize * (el.lineHeight || LINE_HEIGHT)) };
}

// The room a shape gives its label, and the height it needs for one `h` high.
function labelRoom(container) {
  const { x1, x2 } = bounds(container);
  const inset = container.type === 'rectangle' || container.type === 'image' ? LABEL_PAD : (x2 - x1) * 0.15 + LABEL_PAD / 2;
  return Math.max(20, x2 - x1 - inset * 2);
}
const heightFor = (container, h) => (container.type === 'rectangle' ? h : h * 1.6) + LABEL_PAD * 2;

// A shape's label laid out inside it: wrapped to its width, centred; a shape too short for its label grows.
export function layoutLabel(container, label) {
  const { x1, y1, x2, y2 } = bounds(container);
  const maxW = labelRoom(container);
  const text = wrapText(label.originalText ?? label.text, maxW, label.fontSize, label.fontFamily);
  const h = text.split('\n').length * label.fontSize * (label.lineHeight || LINE_HEIGHT);
  const needH = heightFor(container, h);
  let box = container;
  if (y2 - y1 < needH) box = bump(container, { height: Math.ceil(needH), y: y1, width: x2 - x1, x: x1 });
  const b = bounds(box);
  const next = { ...label, text, x: b.x1 + (b.x2 - b.x1 - maxW) / 2, y: (b.y1 + b.y2) / 2 - h / 2, width: maxW, height: h, textAlign: 'center', verticalAlign: 'middle' };
  return { container: box, label: next };
}

const off = (a, b) => Math.abs((a || 0) - (b || 0)) > 0.5;

// Is a label visibly out of its shape's middle, or too big for it? Another computer's fonts wrap a text a little
// differently, and that alone is no reason to lay it out again: two windows would correct each other for ever.
function outOfPlace(container, label) {
  const { x1, y1, x2, y2 } = bounds(container);
  const room = labelRoom(container);
  return off(label.x + label.width / 2, (x1 + x2) / 2) || off(label.y + label.height / 2, (y1 + y2) / 2) || off(label.width, room)
    || heightFor(container, label.height) > y2 - y1 + 1
    || String(label.text ?? '').split('\n').some((l) => textWidth(l, label.fontSize, label.fontFamily) > room + 1);
}

// A drawing from elsewhere, or one in which two changes met (one moved a box, the other wrote in it): labels out of place
// go back into their shapes, arrows onto the outlines of what they join, and a label whose shape is gone becomes a text
// of its own. The same list when everything is in place.
export function settle(list) {
  const at = new Map(list.map((e) => [e.id, e]));
  const labels = list.filter((e) => e.type === 'text' && e.containerId);
  const orphans = new Set(labels.filter((t) => !at.has(t.containerId)).map((t) => t.id));
  let out = orphans.size ? list.map((e) => (orphans.has(e.id) ? { ...e, containerId: null } : e)) : list;
  out = relabel(out, labels.filter((t) => !orphans.has(t.id) && !LINEAR.has(at.get(t.containerId).type) && outOfPlace(at.get(t.containerId), t)).map((t) => t.containerId));
  const routed = reroute(out);
  const moved = (e, o) => e !== o && (off(e.x, o.x) || off(e.y, o.y) || off(e.width, o.width) || off(e.height, o.height));
  return routed.some((e, i) => moved(e, out[i])) ? routed.map((e, i) => (moved(e, out[i]) ? e : out[i])) : out;
}

// After a container changed (moved, resized, restyled): its label follows.
export function relabel(els, ids) {
  let out = els;
  for (const id of ids) {
    const c = out.find((e) => e.id === id);
    const t = c && out.find((e) => e.type === 'text' && e.containerId === id);
    if (!c || !t) continue;
    const { container, label } = layoutLabel(c, t);
    out = out.map((e) => (e.id === c.id ? container : e.id === t.id ? label : e));
  }
  return out;
}

// ---------------------------------------------------------------- the words on a board

// The board in words, for a note or a chat: every word in reading order, then the arrows as "from → to"
// (server/lib/boards.js writes the same into board.md for agents).
export function outline(elements) {
  const els = elements.filter((e) => !e.isDeleted);
  const byId = new Map(els.map((e) => [e.id, e]));
  const one = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const labels = new Map();
  for (const e of els) if (e.type === 'text' && e.containerId && byId.has(e.containerId)) labels.set(e.containerId, one(e.originalText ?? e.text));
  const name = (e) => (e.type === 'text' ? one(e.originalText ?? e.text) : labels.get(e.id) || '');
  const items = els.filter((e) => !(e.type === 'text' && e.containerId && byId.has(e.containerId)) && !LINEAR.has(e.type) && name(e));
  items.sort((a, b) => Math.round(a.y / 80) - Math.round(b.y / 80) || a.x - b.x);
  const lines = items.map((e) => `- ${name(e)}`);
  const ref = (id) => (byId.get(id) && name(byId.get(id)) ? `"${name(byId.get(id))}"` : '…');
  const links = els.filter((e) => LINEAR.has(e.type) && (e.startBinding || e.endBinding)).map((a) => `- ${ref(a.startBinding?.elementId)} → ${ref(a.endBinding?.elementId)}`);
  return [...lines, ...(links.length ? ['', 'Arrows:', ...links] : [])].join('\n');
}
