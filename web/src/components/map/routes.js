// Lines between chats that keep to the gaps of the Map's layout: between Spaces, blocks, columns and rows, never over a
// name. All free gaps are lanes; one shortest-path pass (Dijkstra, few turns) from the lead reaches every helper, so the
// lines share a trunk and part where they have to. World coordinates, computed only when the layout or a team changes.
import { CHIP_W, CHIP_H, HEAD, SPACE_HEAD } from './layout.js';

const W2 = CHIP_W / 2;
const H2 = CHIP_H / 2;
const TURN = 26; // a turn costs as much as this many points of line
const INSIDE = 1.7; // a lane through a block costs more than one between blocks

// Lanes closer than 2.5 points are one. The first ones given win: they are the narrow gaps, with no room to move.
function lanes(values) {
  const out = [];
  for (const v of values) if (!out.some((o) => Math.abs(o - v) < 2.5)) out.push(v);
  return out.sort((a, b) => a - b);
}

export function laneGrid(model, scale = 1) {
  const xs = [];
  const ys = [];
  const walls = []; // [x1, y1, x2, y2] nothing may cross
  const blocks = [];
  const wideX = [];
  const wideY = [];
  for (const [rid, slots] of model.slots) {
    const r = model.regions.get(rid);
    blocks.push(r);
    // the block's name is HTML of a fixed size: the smaller the zoom, the more of the block it covers
    const label = r.kind === 'general' ? r.w : Math.min(r.w, (52 + r.title.length * 7.4) * Math.max(1, 1 / scale));
    walls.push([r.x + 3, r.y - 2, r.x + label, r.y + HEAD - 3]);
    wideX.push(r.x - 6, r.x + r.w + 6);
    wideY.push(r.y - 6, r.y + r.h + 6);
    // the first column's gap is the one beside its block: a second lane there would draw a second trunk
    const firstX = Math.min(...slots.filter((s) => s.kind === 'chip').map((s) => s.x));
    for (const s of slots) {
      if (s.kind === 'chip') {
        walls.push([s.x - W2, s.y - H2, s.x + W2, s.y + H2]);
        if (s.x > firstX + 1) xs.push(s.x - W2 - 4);
        xs.push(s.x + W2 + 4);
        ys.push(s.y + H2 + 3);
      } else {
        walls.push([s.x - 9, s.y - 9, s.x + 9, s.y + 9]);
        ys.push(s.y - 12);
      }
    }
  }
  for (const r of model.regions.values()) {
    if (r.kind !== 'space') continue;
    walls.push([r.x, r.y, r.x + r.w, r.y + SPACE_HEAD - 9]);
    // zoomed out, the Space's name stands above its region (MapView updateOverlay)
    if (SPACE_HEAD * scale < 30) walls.push([r.x, r.y - 27 / scale, r.x + r.w, r.y]);
    wideX.push(r.x - 16, r.x + r.w + 16);
    wideY.push(r.y - 16, r.y + r.h + 16, r.y + r.h + 8);
  }
  return { model, xs: [...xs, ...wideX], ys: [...wideY, ...ys], walls, blocks };
}

const slotAt = (model, id) => model.slots.get(model.regionOf.get(id))?.find((s) => s.id === id) || null;

// → Map target id -> [[x, y], …] from the source chat's edge to the target's.
export function routesFrom(grid, source, targets) {
  const { model, walls, blocks } = grid;
  const from = slotAt(model, source);
  const ends = targets.map((id) => [id, slotAt(model, id)]).filter(([, s]) => s);
  const res = new Map();
  if (!from || !ends.length) return res;
  // where a line meets a chat: a chip at its left or right edge, a dot from above
  const ports = (s) => (s.kind === 'chip'
    ? [[s.x - W2 - 4, s.y, s.x - W2, s.y], [s.x + W2 + 4, s.y, s.x + W2, s.y]]
    : [[s.x, s.y - 12, s.x, s.y - 7]]);
  const extraX = [];
  const extraY = [];
  for (const s of [from, ...ends.map((e) => e[1])]) {
    if (s.kind === 'chip') extraY.push(s.y);
    else extraX.push(s.x);
  }
  const X = lanes([...extraX, ...grid.xs]);
  const Y = lanes([...extraY, ...grid.ys]);
  const nx = X.length;
  // the lane a port opens to: the closest one on the chip's own side, or the dot's own
  const laneX = (s, p) => {
    if (s.kind !== 'chip') return near(X, p[0]);
    if (p[0] > s.x) return X.findIndex((x) => x >= s.x + W2 + 2);
    return X.findLastIndex((x) => x <= s.x - W2 - 2);
  };
  const near = (list, v) => list.reduce((b, x, i) => (Math.abs(x - v) < Math.abs(list[b] - v) ? i : b), 0);
  const blocked = (x1, y1, x2, y2) => walls.some((w) => x1 < w[2] && x2 > w[0] && y1 < w[3] && y2 > w[1]);
  const inside = (x, y) => blocks.some((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
  const costs = new Map(); // `${node}h|v` -> cost to the next node right / down, Infinity when blocked
  const cost = (i, j, right) => {
    const k = (j * nx + i) * 2 + (right ? 0 : 1);
    if (costs.has(k)) return costs.get(k);
    const x1 = X[i];
    const y1 = Y[j];
    const x2 = right ? X[i + 1] : x1;
    const y2 = right ? y1 : Y[j + 1];
    const c = blocked(x1, y1, x2, y2) ? Infinity : (x2 - x1 + y2 - y1) * (inside((x1 + x2) / 2, (y1 + y2) / 2) ? INSIDE : 1);
    costs.set(k, c);
    return c;
  };
  // Dijkstra over (node, direction); a binary heap of [cost, state]
  const N = nx * Y.length * 2;
  const dist = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const heap = [];
  const push = (c, s) => {
    let i = heap.push([c, s]) - 1;
    while (i && heap[(i - 1) >> 1][0] > c) { heap[i] = heap[(i - 1) >> 1]; i = (i - 1) >> 1; }
    heap[i] = [c, s];
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= last[0]) break;
        heap[i] = heap[c];
        i = c;
      }
      heap[i] = last;
    }
    return top;
  };
  const starts = new Map();
  for (const p of ports(from)) {
    const n = near(Y, p[1]) * nx + laneX(from, p);
    const s = n * 2 + (from.kind === 'chip' ? 0 : 1);
    dist[s] = 0;
    starts.set(s, p);
    push(0, s);
  }
  while (heap.length) {
    const [d, s] = pop();
    if (d > dist[s]) continue;
    const n = s >> 1;
    const vert = s & 1;
    const i = n % nx;
    const j = (n - i) / nx;
    const go = (ni, nj, c, v) => {
      const t = (nj * nx + ni) * 2 + v;
      const nd = d + c + (v !== vert ? TURN : 0);
      if (nd < dist[t]) { dist[t] = nd; prev[t] = s; push(nd, t); }
    };
    if (i + 1 < nx) go(i + 1, j, cost(i, j, true), 0);
    if (i) go(i - 1, j, cost(i - 1, j, true), 0);
    if (j + 1 < Y.length) go(i, j + 1, cost(i, j, false), 1);
    if (j) go(i, j - 1, cost(i, j - 1, false), 1);
  }
  for (const [id, s] of ends) {
    let best = null;
    ports(s).forEach((p, side) => {
      const n = near(Y, p[1]) * nx + laneX(s, p);
      for (const v of [0, 1]) {
        // the left edge (the status dot's side) unless the right one is clearly shorter
        const c = dist[n * 2 + v] + (v === (s.kind === 'chip' ? 0 : 1) ? 0 : TURN) + side * 60;
        if (c < Infinity && (!best || c < best.c)) best = { c, s: n * 2 + v, p };
      }
    });
    if (!best) continue;
    const pts = [[best.p[2], best.p[3]]];
    let k = best.s;
    let first = k;
    for (; k !== -1; k = prev[k]) {
      const n = k >> 1;
      pts.push([X[n % nx], Y[(n - (n % nx)) / nx]]);
      first = k;
    }
    const p0 = starts.get(first);
    if (p0) pts.push([p0[2], p0[3]]);
    res.set(id, simplify(pts.reverse()));
  }
  return res;
}

function simplify(pts) {
  const out = [];
  for (const p of pts) {
    const a = out[out.length - 2];
    const b = out[out.length - 1];
    if (b && Math.abs(b[0] - p[0]) < 0.5 && Math.abs(b[1] - p[1]) < 0.5) continue;
    if (a && ((Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - p[0]) < 0.5) || (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - p[1]) < 0.5))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

export const lengthOf = (pts) => pts.reduce((sum, p, i) => (i ? sum + Math.abs(p[0] - pts[i - 1][0]) + Math.abs(p[1] - pts[i - 1][1]) : 0), 0);

// An SVG path with rounded corners.
export function pathOf(pts, radius = 7) {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [x, y] = pts[i];
    const [qx, qy] = pts[i + 1];
    const a = Math.hypot(x - px, y - py);
    const b = Math.hypot(qx - x, qy - y);
    const r = Math.min(radius, a / 2, b / 2);
    d += `L${x - ((x - px) / a) * r} ${y - ((y - py) / a) * r}Q${x} ${y} ${x + ((qx - x) / b) * r} ${y + ((qy - y) / b) * r}`;
  }
  const e = pts[pts.length - 1];
  return `${d}L${e[0]} ${e[1]}`;
}
