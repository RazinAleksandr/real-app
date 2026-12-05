// Map layout: deterministic, no physics.
//   Block (a project, or General)  = header, then the newest chats as label chips (name + age) in reading
//                                    order, then the older chats as a compact grid of dots.
//   Space region                   = skyline-packed blocks: General first, then projects; gaps are filled so
//                                    blocks line up as tiles.
//   Spaces                         = skyline-packed in their activity-bar order, arranged to fit the viewport.
// Positions are world coordinates; region rects are top-left based. A block's size depends only on how many
// chats it holds, so a chat that becomes active just moves to the front of its block (the Map animates it).

export const CHIP_W = 168;
export const CHIP_H = 22;
const CHIP_GX = 8;
const CHIP_GY = 6;
export const DOT_W = 26;
export const DOT_H = 24;
export const HEAD = 28; // block header (its label is HTML)
const PAD_X = 10;
const PAD_B = 10;
const SEP = 10; // chips → dots
export const SPACE_HEAD = 40;
const SPACE_PAD = 14;
const GAP = 12;
const SPACE_GAP = 60;
export const RECENT = { project: 6, general: 4 }; // chips per block

export function regionIdFor(a) {
  if (a.role === 'orchestrator' || !a.projectId) return `G:${a.spaceId}`;
  return `P:${a.spaceId}/${a.projectId}`;
}

const titleWidth = (t) => Math.min(250, 44 + String(t || '').length * 6.8);

const colsW = (c) => c * CHIP_W + (c - 1) * CHIP_GX;

// One block: n chats, the first `recent` of them as chips in up to `maxCols` columns, the rest as dots.
function block(n, kind, maxCols) {
  const r = Math.min(n, RECENT[kind]);
  const m = n - r;
  const cols = Math.max(1, Math.min(r || 1, maxCols, 3));
  const chipRows = Math.ceil(r / cols);
  const chipsW = colsW(cols);
  const innerW = chipsW; // a long title is clipped by its label rather than widening the block
  const dotCols = Math.max(1, Math.floor((innerW + 0.5) / DOT_W));
  const dotRows = m ? Math.ceil(m / dotCols) : 0;
  const w = innerW + 2 * PAD_X;
  const chipsH = chipRows ? chipRows * CHIP_H + (chipRows - 1) * CHIP_GY : 0;
  const dotsTop = HEAD + chipsH + (chipRows ? SEP : 0);
  const h = (m ? dotsTop + dotRows * DOT_H - 2 : HEAD + chipsH) + PAD_B;
  const slots = [];
  // chips: as wide as the chip grid, centred in the block
  const cx0 = (w - chipsW) / 2;
  for (let i = 0; i < r; i++) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    slots.push({ x: cx0 + col * (CHIP_W + CHIP_GX) + CHIP_W / 2, y: HEAD + row * (CHIP_H + CHIP_GY) + CHIP_H / 2, kind: 'chip', id: null });
  }
  // dots: left-aligned with the chips
  const dx0 = Math.min(cx0, (w - dotCols * DOT_W) / 2);
  for (let i = 0; i < m; i++) {
    const row = Math.floor(i / dotCols);
    const col = i % dotCols;
    slots.push({ x: dx0 + col * DOT_W + DOT_W / 2, y: dotsTop + row * DOT_H + DOT_H / 2 - 3, kind: 'dot', id: null });
  }
  return { w, h: Math.max(h, HEAD + PAD_B + 8), slots, hub: kind === 'general' ? { x: PAD_X + 6, y: HEAD / 2 } : null };
}

// Skyline bottom-left packing inside `targetW`. Mutates blocks (x, y). Returns the bounding size.
function skyline(blocks, targetW, gap) {
  let sky = [{ x: 0, w: Math.max(targetW, 1) + gap, y: 0 }];
  let W = 0;
  let H = 0;
  for (const b of blocks) {
    const bw = b.w + gap;
    const bh = b.h + gap;
    let best = null;
    for (let i = 0; i < sky.length; i++) {
      const x = sky[i].x;
      if (x + bw > targetW + gap + 0.5 && x > 0) break;
      let y = 0;
      let j = i;
      let covered = 0;
      while (covered < bw - 0.5 && j < sky.length) {
        y = Math.max(y, sky[j].y);
        covered = sky[j].x + sky[j].w - x;
        j++;
      }
      if (covered < bw - 0.5 && x > 0) break;
      if (!best || y < best.y - 0.5) best = { x, y };
    }
    if (!best) best = { x: 0, y: Math.max(...sky.map((s) => s.y)) };
    b.x = best.x;
    b.y = best.y;
    sky = raise(sky, best.x, bw, best.y + bh);
    W = Math.max(W, b.x + b.w);
    H = Math.max(H, b.y + b.h);
  }
  return { w: W, h: H };
}

function raise(sky, x, w, y) {
  const end = x + w;
  const out = [];
  for (const s of sky) {
    const sEnd = s.x + s.w;
    if (sEnd <= x || s.x >= end) out.push(s);
    else {
      if (s.x < x) out.push({ x: s.x, w: x - s.x, y: s.y });
      if (sEnd > end) out.push({ x: end, w: sEnd - end, y: s.y });
    }
  }
  out.push({ x, w, y });
  out.sort((a, b) => a.x - b.x);
  const merged = [];
  for (const s of out) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.y - s.y) < 0.5 && Math.abs(last.x + last.w - s.x) < 0.5) last.w += s.w;
    else merged.push({ ...s });
  }
  return merged;
}

// Grow blocks into the empty space to their right, then below, so a Space reads as tidy tiles instead of a
// staircase. Never creates overlaps: a block only grows up to its nearest neighbour (minus the gap).
// Content stays centred horizontally and top-aligned.
function fillGaps(blocks, W, H, gap) {
  const shift = (b, dx) => {
    for (const s of b.slots) s.x += dx; // the hub stays at the header's left edge
  };
  for (const b of blocks) {
    let limit = W;
    for (const o of blocks) {
      if (o === b || o.x < b.x + b.w - 0.5) continue;
      if (o.y < b.y + b.h - 0.5 && o.y + o.h > b.y + 0.5) limit = Math.min(limit, o.x - gap);
    }
    if (limit > b.x + b.w + 0.5) {
      const dw = limit - b.x - b.w;
      b.w += dw;
      shift(b, dw / 2);
    }
  }
  for (const b of blocks) {
    let limit = H;
    for (const o of blocks) {
      if (o === b || o.y < b.y + b.h - 0.5) continue;
      if (o.x < b.x + b.w - 0.5 && o.x + o.w > b.x + 0.5) limit = Math.min(limit, o.y - gap);
    }
    if (limit > b.y + b.h + 0.5) b.h = limit - b.y;
  }
}

// One Space laid out for a target inner width T (chip columns follow from it).
function layoutSpace(sp, regs, T) {
  const maxCols = Math.max(1, Math.floor((T - 2 * PAD_X + CHIP_GX) / (CHIP_W + CHIP_GX)));
  const blocks = regs.map(([rid, r]) => {
    const kind = r.kind === 'general' ? 'general' : 'project';
    return { ...block(r.ids.length, kind, maxCols), rid, r };
  });
  const general = blocks.filter((b) => b.r.kind === 'general');
  const projects = blocks
    .filter((b) => b.r.kind !== 'general')
    .sort((p, q) => q.h - p.h || q.w - p.w || p.r.title.localeCompare(q.r.title));
  const target = Math.max(T, titleWidth(sp.title) + 140, ...blocks.map((b) => b.w));
  // Skyline cannot fill holes, so first put the projects that fit beside General (no taller than it) next to it.
  const first = [];
  if (general.length) {
    let x = general[0].w + GAP;
    for (const b of projects) {
      if (b.h <= general[0].h + 8 && x + b.w <= target) {
        first.push(b);
        x += b.w + GAP;
      }
    }
  }
  const ordered = [...general, ...first, ...projects.filter((b) => !first.includes(b))];
  const size = ordered.length ? skyline(ordered, target, GAP) : { w: 0, h: 0 };
  fillGaps(ordered, size.w, size.h, GAP);
  const w = Math.max(size.w, titleWidth(sp.title) + 140) + 2 * SPACE_PAD;
  const h = SPACE_HEAD + size.h + SPACE_PAD;
  return { sp, blocks: ordered, w, h };
}

// Spaces keep their order; the row width that fits the viewport best. Returns { zoom, t }.
function arrange(sizes, aspect) {
  const maxW = Math.max(0, ...sizes.map((b) => b.w));
  const candidates = new Set([maxW]);
  let run = 0;
  for (const b of sizes) {
    run += (run ? SPACE_GAP : 0) + b.w;
    if (run >= maxW) candidates.add(run);
  }
  // Score = relative fit zoom; within 6% of the best, prefer the shape closest to the viewport's.
  const trials = [...candidates].map((t) => {
    const size = skyline(sizes.map((b) => ({ w: b.w, h: b.h })), t, SPACE_GAP);
    const zoom = Math.min(aspect / Math.max(1, size.w), 1 / Math.max(1, size.h));
    return { t, zoom, shape: Math.abs(Math.log(Math.max(1, size.w) / Math.max(1, size.h) / aspect)) };
  });
  const top = Math.max(0, ...trials.map((x) => x.zoom));
  return trials.filter((x) => x.zoom >= top * 0.94).sort((a, b) => a.shape - b.shape || b.zoom - a.zoom)[0] || { zoom: 0, t: 0 };
}

// spaces: [{ id, title }] in display order.
// regions: Map rid -> { kind: 'project'|'general', spaceId, projectId, title, root?, ids: [agent ids, newest first] }
// Each Space can be laid out narrow or wide (1–6 chip columns); a few rounds of coordinate descent pick the
// widths that let the whole map fit the viewport at the largest zoom.
export function buildModel({ spaces, regions, aspect = 1.7 }) {
  const out = { regions: new Map(), slots: new Map(), hubs: new Map(), regionOf: new Map(), bounds: null };
  // k one-column blocks side by side
  const options = [1, 2, 3, 4, 5, 6].map((k) => k * (CHIP_W + 2 * PAD_X) + (k - 1) * GAP);
  const per = spaces.map((sp) => [...regions].filter(([, r]) => r.spaceId === sp.id));
  const cache = spaces.map(() => new Map());
  const lay = (i, k) => {
    if (!cache[i].has(k)) cache[i].set(k, layoutSpace(spaces[i], per[i], options[k]));
    return cache[i].get(k);
  };
  const pick = spaces.map(() => 1);
  const score = (p) => arrange(p.map((k, i) => lay(i, k)), aspect).zoom;
  let best = score(pick);
  for (let round = 0; round < 3; round++) {
    let improved = false;
    for (let i = 0; i < spaces.length; i++) {
      for (let k = 0; k < options.length; k++) {
        if (k === pick[i]) continue;
        const trial = pick.slice();
        trial[i] = k;
        const z = score(trial);
        if (z > best * 1.02) {
          best = z;
          pick[i] = k;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  const spaceBlocks = pick.map((k, i) => {
    const L = lay(i, k);
    return { ...L, blocks: L.blocks.map((b) => ({ ...b, slots: b.slots.map((x) => ({ ...x })), hub: b.hub && { ...b.hub } })) };
  });
  const arr = arrange(spaceBlocks, aspect);
  const total = spaceBlocks.length ? skyline(spaceBlocks, arr.t, SPACE_GAP) : { w: 0, h: 0 };
  out.bounds = { x: 0, y: 0, w: total.w, h: total.h };

  for (const sb of spaceBlocks) {
    out.regions.set(`S:${sb.sp.id}`, { id: `S:${sb.sp.id}`, kind: 'space', spaceId: sb.sp.id, projectId: null, title: sb.sp.title, x: sb.x, y: sb.y, w: sb.w, h: sb.h });
    for (const b of sb.blocks) {
      const x = sb.x + SPACE_PAD + b.x;
      const y = sb.y + SPACE_HEAD + b.y;
      out.regions.set(b.rid, { id: b.rid, kind: b.r.kind, spaceId: sb.sp.id, projectId: b.r.projectId || null, title: b.r.title, x, y, w: b.w, h: b.h });
      const slots = b.slots.map((s) => ({ x: s.x + x, y: s.y + y, kind: s.kind, id: null }));
      b.r.ids.forEach((id, i) => {
        slots[i].id = id;
        out.regionOf.set(id, b.rid);
      });
      out.slots.set(b.rid, slots);
      if (b.hub) out.hubs.set(sb.sp.id, { x: b.hub.x + x, y: b.hub.y + y });
    }
  }
  return out;
}
