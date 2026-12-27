// The Map: Orbit's home screen. Machine → Spaces (soft regions) → projects (sub-regions) → chats.
// Each block shows its newest chats as label chips (name + age) and the older ones as a grid of dots.
// Layout is deterministic (map/layout.js); live updates move only what changed, with an animation.
import { Markdown, MessagePreview } from './Markdown.jsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import Icon from '../icons.jsx';
import { registerMap, previewChat, markStep, useTourExample } from '../tour.js';
import { api } from '../api.js';
import {
  useApp, getState, openAgent, openContextMenu, agentById, patchAgent, openInVscode, sendToAgent, takeOverAgent,
  updateSettings, counts, inboxItems, openPalette, newAgentHere, showSidebarView, toast, assignProject, getFixtures,
  openNewForm, scopeSpaces, accountNameOf, openAccountDialog, branchedFrom, branchSource, proactiveMarked,
} from '../state.js';
import { agentMenuItems, pickProject, pickSpace, canMoveProject } from '../menus.js';
import {
  store as ls, cx, STATE_LABEL, stateOf, relTime, runsInOf, runsInLabel, projectTitle, projectSourceOf, rootLabel,
  spaceAccent, MOD, shortPath, hasWindows, hostCaps, windowsOpen, windowsSummary, savedAgoText, agentOtherAccount, accountLabel, accountWho, accountProblem,
  isSignedOut, AGENT_KINDS, AGENT_SHORT, spaceAccount, agentKindOf,
} from '../lib.js';
import { enterSpace, closeSpace, saveSpace, isBusyOp } from '../app.js';
import { onPulse } from '../pulse.js';
import { StatusDot, IconButton, Kbd, Spinner } from './common.jsx';
import { buildModel, regionIdFor, HEAD, SPACE_HEAD, CHIP_W } from './map/layout.js';
import { buildStyle, themeColors, stateColor } from './map/style.js';
import { teamsOf, teamOfChat, teamSummary, WORK_LABEL } from './map/team.js';
import { TeamLines, HubSign } from './map/TeamLines.jsx';
import { laneGrid, routesFrom } from './map/routes.js';
import { TeamView } from './map/TeamView.jsx';
import { VARIANT, PROTO_BAR, VARIANTS, SETS, param, go } from './map/proto.js';

const TEAMS = VARIANT !== 'now'; // the prototypes: lines, marks and focus come from the team layer
const AIM_DELAY = 140; // a pointer that only passes over a chat does not change the Map

const DAY = 24 * 60 * 60 * 1000;
const EASE = 'ease-in-out-cubic';
const CHIP_TEXT_ZOOM = 0.5; // below this, chips lose their text (11px font → 5.5px)
const READ_ZOOM = 1.3; // fitting a block or a whole Space stops here: chip text at ~14 px
const MAX_ZOOM = 3;
const DOT_LABEL_ZOOM = 1.8; // from here older dots show their names under the dot (wheel-zoom past a block's view)
const RANGES = [
  ['today', 'Today', 'Active since midnight'],
  ['week', 'Week', 'Active in the last 7 days'],
  ['month', 'Month', 'Active in the last 30 days'],
  ['all', 'All', "Everything in the server's active window"],
];
// the narrow window and the phone: one menu for the time window, named as on the iPhone
const RANGE_TITLES = { today: 'Today', week: '7 days', month: '30 days', all: 'All time' };

function inRange(a, range, now) {
  if (range === 'all' || a.pinned || a.status === 'working' || a.status === 'needs_input') return true;
  const t = a.lastActive || 0;
  if (range === 'today') {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return t >= d.getTime();
  }
  return now - t <= (range === 'week' ? 7 : 30) * DAY;
}

function recencyOpacity(a, now) {
  const age = now - (a.lastActive || 0);
  if (age < DAY) return 1;
  if (age < 3 * DAY) return 0.9;
  if (age < 7 * DAY) return 0.8;
  if (age < 14 * DAY) return 0.7;
  if (age < 30 * DAY) return 0.6;
  return 0.5;
}

// Older dots: size = log of the number of user messages. Chip dots are all the same size.
function dotSize(a, kind) {
  if (kind === 'chip') return 8;
  if (a.userCount == null) return 9;
  return Math.round(Math.min(14, 6 + 2.1 * Math.log1p(Math.max(0, a.userCount))));
}

// Chip names are clipped to the room left of the age (about 17 characters), measured in the canvas font.
const NAME_ROOM = CHIP_W - 22 - 46;
const clipCache = new Map();
let measureCtx = null;
function clipName(name) {
  if (clipCache.has(name)) return clipCache.get(name);
  if (!measureCtx) {
    measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
  }
  let out = name;
  if (measureCtx.measureText(name).width > NAME_ROOM) {
    let lo = 1;
    let hi = name.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (measureCtx.measureText(`${name.slice(0, mid)}…`).width <= NAME_ROOM) lo = mid;
      else hi = mid - 1;
    }
    out = `${name.slice(0, lo).replace(/[-_\s.]+$/, '')}…`;
  }
  clipCache.set(name, out);
  return out;
}

function chatData(a, now, colors, kind) {
  const state = stateOf(a);
  const size = dotSize(a, kind);
  const op = kind === 'chip' || state !== 'off' ? 1 : recencyOpacity(a, now);
  return {
    name: a.name,
    label: kind === 'chip' ? clipName(a.name) : a.name,
    age: relTime(a.lastActive, now) || '–',
    kind,
    state,
    color: stateColor(state, colors),
    size,
    halo: Math.round(Math.max(2, size * 0.32) * 10) / 10,
    ring: size >= 10 ? 1.6 : 1.3,
    root: runsInOf(a) === 'root',
    proactive: proactiveMarked(a), // Proactive sent it a message: a violet ring (style.js)
    op: Math.round(op * 100) / 100,
    spaceId: a.spaceId,
  };
}

// a chip's companions: its status dot (left) and its age (right, before the house mark)
const dotPos = (p) => ({ x: p.x - CHIP_W / 2 + 12, y: p.y });
const agePos = (p) => ({ x: p.x + CHIP_W / 2 - 21, y: p.y });

function matchesQuery(a, q, space) {
  const hay = `${a.name} ${a.lastPrompt || ''} ${a.lastReply || ''} ${a.projectId || ''} ${projectTitle(space, a.projectId)}`.toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

export default function MapView({ visible, mobile = false }) {
  const small = useApp((s) => s.narrow) || mobile; // no room for the legend, the hints and a row of time windows
  const wrapRef = useRef(null);
  const containerRef = useRef(null);
  const overlayRef = useRef(null);
  const cyRef = useRef(null);
  const modelRef = useRef(null);
  const colorsRef = useRef(null);
  const fittedRef = useRef(false);
  const userMovedRef = useRef(false);
  const aspectRef = useRef(0); // canvas shape the layout was made for
  const rafRef = useRef(0);
  const animUntilRef = useRef(0);
  const graphEdgesRef = useRef([]);
  const dragRef = useRef(null);
  const hoverRef = useRef(null);
  const focusNonceRef = useRef(null);
  const labelsKeyRef = useRef('');
  const quietRef = useRef(() => {});

  const agents = useApp((s) => s.agents);
  const spaces = useApp((s) => s.spaces);
  const theme = useApp((s) => s.resolvedTheme);
  const showOther = useApp((s) => s.settings.showOther);
  const showAll = useApp((s) => s.settings.showAll);
  const mapFocus = useApp((s) => s.mapFocus);
  const fixtures = useApp((s) => s.fixtures);
  const done = useApp((s) => s.done);
  const notes = useApp((s) => s.notes); // a note whose reminder has come counts too
  const spaceOps = useApp((s) => s.spaceOps);
  const menuOpen = useApp((s) => !!s.contextMenu); // the tooltip steps aside while a menu is open

  const [range, setRange] = useState(() => ls.get('mapRange', 'all'));
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState({ spaceId: null, regionId: null });
  const [picked, setPicked] = useState(null);
  const [hover, setHover] = useState(null); // { id, x, y }
  const [labels, setLabels] = useState({ regions: [] });
  const [hintsOpen, setHintsOpen] = useState(() => !ls.get('mapHintsHidden', false));
  const [ready, setReady] = useState(false);

  // ---- teams (prototypes)
  const [mode, setMode] = useState(VARIANT === 'team' ? 'team' : 'map');
  const [links, setLinks] = useState([]);
  const [placed, setPlaced] = useState(null); // the layout the lines are drawn for: { key, model, zoom }
  const [aimed, setAimed] = useState(null); // the chat under the pointer, after a moment
  const [pulses, setPulses] = useState([]);
  const [lead, setLead] = useState(null);
  const linesRef = useRef(null);
  const aimTimer = useRef(0);
  const talk = useApp((s) => s.talk);
  const teams = useMemo(() => {
    if (!TEAMS) return new Map();
    const ids = new Set(scopeSpaces(getState()).map((s) => s.id));
    return new Map([...teamsOf(agents.filter((a) => ids.has(a.spaceId) && !a.archived), links)].sort((a, b) => b[1].helpers.length - a[1].helpers.length));
  }, [agents, links, spaces]);
  const aim = picked || aimed;
  const team = teamOfChat(teams, aim);
  const teamIds = useMemo(() => (team ? new Set([team.lead, ...team.helpers.map((h) => h.id)]) : null), [team]);

  const live = useRef({});
  live.current = { range, query, focus, picked, mobile, small, theme, visible, teams, teamIds, mode };

  // ------------------------------------------------------------------ overlay (HTML region labels)

  const updateOverlay = () => {
    const cy = cyRef.current;
    const root = overlayRef.current;
    if (!cy || !root) return;
    const z = cy.zoom();
    if (linesRef.current) {
      const p = cy.pan();
      linesRef.current.setAttribute('transform', `translate(${p.x} ${p.y}) scale(${z})`);
      linesRef.current.classList.toggle('far', z < CHIP_TEXT_ZOOM);
    }
    for (const el of root.children) {
      const kind = el.dataset.kind;
      if (!kind) continue;
      const node = cy.getElementById(el.dataset.rid);
      if (node.empty()) {
        el.style.display = 'none';
        continue;
      }
      const p = node.renderedPosition();
      const w = node.width() * z;
      const h = node.height() * z;
      const x1 = p.x - w / 2;
      const y1 = p.y - h / 2;
      if (kind === 'space') {
        if (w < 60) {
          el.style.display = 'none';
          continue;
        }
        el.style.display = '';
        // inside the header when there is room for it, else just above the region; it spans the region's
        // width so the window state and Enter sit at its right end
        const inside = SPACE_HEAD * z >= 30;
        const lw = Math.max(60, w - 24);
        el.style.transform = `translate(${x1 + 12}px, ${inside ? y1 + Math.max(4, (SPACE_HEAD * z - 22) / 2) : y1 - 25}px)`;
        el.style.width = `${lw}px`;
        el.classList.toggle('narrow', lw < 360);
        el.classList.toggle('tiny', lw < 200);
        continue;
      }
      const top = HEAD * z >= 19;
      // Zoomed out, the header is too thin for the label: it sits on the region's top edge like a tab.
      if (top ? w < 58 || h < 28 : w < 30) {
        el.style.display = 'none';
        continue;
      }
      el.style.display = '';
      el.classList.toggle('edge', !top);
      el.classList.toggle('narrow', w < 96);
      el.classList.toggle('tight', kind === 'general' && w < 230);
      // General: the label starts after the Space root anchor drawn at the header's left
      const lead = kind === 'general' && top ? 20 * z : 0;
      el.style.transform = top ? `translate(${x1 + 6 + lead}px, ${y1 + Math.max(2, (HEAD * z - 20) / 2)}px)` : `translate(${x1 + 4}px, ${y1 - 9}px)`;
      el.style.maxWidth = `${top ? w - 12 - lead : Math.max(w + 20, 72)}px`;
    }
  };
  const scheduleOverlay = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      updateOverlay();
      if (performance.now() < animUntilRef.current) scheduleOverlay();
    });
  };

  // ------------------------------------------------------------------ viewport helpers

  // Room left for the overlays: toolbar on top, legend and hints at the bottom, the card on the right.
  const padding = (tight) => {
    if (live.current.mobile) return { t: 50, r: 10, b: live.current.picked ? 200 : 12, l: 10 };
    if (live.current.small) return { t: 108, r: 10, b: live.current.picked ? 260 : 12, l: 10 }; // two rows of tools; the card at the bottom
    const side = tight ? 36 : 28;
    return { t: 74, r: live.current.picked ? 356 : side, b: 66, l: side };
  };
  const fitBox = (bb, pad, animate, maxZ = MAX_ZOOM) => {
    const cy = cyRef.current;
    const W = cy.width();
    const H = cy.height();
    if (!W || !H) return;
    const z = Math.max(cy.minZoom(), Math.min(cy.maxZoom(), maxZ, (W - pad.l - pad.r) / Math.max(1, bb.w), (H - pad.t - pad.b) / Math.max(1, bb.h)));
    const pan = {
      x: pad.l + (W - pad.l - pad.r - bb.w * z) / 2 - bb.x1 * z,
      y: pad.t + (H - pad.t - pad.b - bb.h * z) / 2 - bb.y1 * z,
    };
    cy.stop();
    if (animate) cy.animate({ zoom: z, pan }, { duration: 480, easing: EASE });
    else cy.viewport({ zoom: z, pan });
    animUntilRef.current = performance.now() + (animate ? 520 : 0);
    scheduleOverlay();
  };
  const fitAll = (animate) => {
    const cy = cyRef.current;
    if (!cy) return;
    const eles = cy.nodes('.region.space');
    if (eles.empty() || !cy.width()) return;
    const bb = eles.boundingBox();
    const pad = padding(false);
    const z = Math.min((cy.width() - pad.l - pad.r) / Math.max(1, bb.w), (cy.height() - pad.t - pad.b) / Math.max(1, bb.h));
    cy.minZoom(Math.max(0.02, Math.min(0.25, z * 0.5)));
    fitBox(bb, pad, animate, READ_ZOOM); // one small Space (a Space window) is not blown up past reading size
    setFocus({ spaceId: null, regionId: null });
  };

  // What a team's tooltip must not cover, in the Map's own pixels: [x1, y1, x2, y2, weight]. Its chats, their lines and
  // the names of Spaces come first, then project names and other chats.
  const takenBy = (t) => {
    const cy = cyRef.current;
    const M = modelRef.current;
    const wrap = wrapRef.current.getBoundingClientRect();
    const out = [];
    const ids = new Set([t.lead, ...t.helpers.map((h) => h.id)]);
    cy.nodes('.chat').forEach((n) => {
      const b = n.renderedBoundingBox({ includeLabels: false, includeUnderlays: false, includeOutlines: false });
      out.push([b.x1 - 6, b.y1 - 6, b.x2 + 6, b.y2 + 6, ids.has(n.id()) ? 40 : 1]);
    });
    for (const el of wrapRef.current.querySelectorAll('.map-overlay > .ml, .map-top > *, .map-legend, .map-hints')) {
      const r = el.getBoundingClientRect();
      if (r.width) out.push([r.left - wrap.left - 4, r.top - wrap.top - 4, r.right - wrap.left + 4, r.bottom - wrap.top + 4, el.classList.contains('ml-region') ? 6 : 40]);
    }
    const z = cy.zoom();
    const p = cy.pan();
    for (const pts of routesFrom(laneGrid(M, z), t.lead, [...ids].slice(1)).values()) {
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]];
        out.push([Math.min(a[0], b[0]) * z + p.x - 3, Math.min(a[1], b[1]) * z + p.y - 3, Math.max(a[0], b[0]) * z + p.x + 3, Math.max(a[1], b[1]) * z + p.y + 3, 40]);
      }
    }
    return out;
  };

  const zoomTo = (rid, animate = true) => {
    const cy = cyRef.current;
    if (!cy) return;
    const n = cy.getElementById(rid);
    if (n.empty()) return;
    const isSpace = rid.startsWith('S:');
    userMovedRef.current = true;
    const bb = n.boundingBox();
    // a small project should not zoom in beyond comfortable reading size
    const maxZ = READ_ZOOM;
    const pad = padding(!isSpace);
    const W = cy.width() - pad.l - pad.r;
    const H = cy.height() - pad.t - pad.b;
    const z = Math.min(W / bb.w, H / bb.h);
    if (z > maxZ) {
      const cx0 = (bb.x1 + bb.x2) / 2;
      const cy0 = (bb.y1 + bb.y2) / 2;
      const hw = W / maxZ / 2;
      const hh = H / maxZ / 2;
      fitBox({ x1: cx0 - hw, y1: cy0 - hh, w: 2 * hw, h: 2 * hh }, pad, animate);
    } else fitBox(bb, pad, animate);
    setFocus({ spaceId: n.data('spaceId'), regionId: isSpace ? null : rid });
  };

  // ------------------------------------------------------------------ elements

  // a chat node plus, for a chip, its status dot and age label
  const partsOf = (cy, id) => cy.getElementById(id).union(cy.getElementById(`d:${id}`)).union(cy.getElementById(`t:${id}`));

  const addParts = (cy, id, p, d, enter) => {
    cy.add([
      { group: 'nodes', data: { id: `d:${id}`, chat: id, state: d.state, color: d.color, size: d.size, halo: d.halo, ring: d.ring, orch: d.orch }, position: dotPos(p), classes: enter ? 'sdot cdot enter' : 'sdot cdot', grabbable: false, selectable: false },
      { group: 'nodes', data: { id: `t:${id}`, chat: id, label: d.age }, position: agePos(p), classes: enter ? 'age enter' : 'age', grabbable: false, selectable: false },
    ]);
  };

  // One move per element: a new target replaces the running move instead of queueing behind it
  // (queued moves piled up when several updates arrived during one animation). Style transitions
  // (colour, chip size) are separate animations and keep running.
  const near = (a, b) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
  const glide = (n, pos, dur, size) => {
    const prev = n.scratch('glide');
    if (prev) {
      const sameSize = !size || (prev.size && Math.abs(prev.size.width - size.width) < 0.5 && Math.abs(prev.size.height - size.height) < 0.5);
      if (dur && prev.ani.playing() && near(prev.to, pos) && sameSize) return;
      prev.ani.stop();
      n.removeScratch('glide');
    }
    if (!dur) {
      n.position(pos);
      if (size) n.style(size);
      return;
    }
    const ani = n.animation({
      position: pos,
      ...(size ? { style: size } : {}),
      duration: dur,
      easing: EASE,
      queue: false,
      complete: () => n.scratch('glide')?.ani === ani && n.removeScratch('glide'),
    });
    n.scratch('glide', { ani, to: pos, size });
    ani.play();
  };
  const targetOf = (n) => n.scratch('glide')?.to || n.position();

  // where each part of a chat goes for a node position p
  const moveParts = (cy, n, p, dur) => {
    const id = n.id();
    const dn = cy.getElementById(`d:${id}`);
    const tn = cy.getElementById(`t:${id}`);
    glide(n, p, dur);
    if (dn.nonempty()) glide(dn, dotPos(p), dur);
    if (tn.nonempty()) glide(tn, agePos(p), dur);
  };

  // Put every chat in its slot: add, switch chip ↔ dot, move (animated), update data, remove what left.
  const applyModel = (cy, model, byId, now, colors, animate) => {
    // no animation while the Map tab is hidden: nothing to see, and moves would pile up
    const dur = animate && containerRef.current?.clientWidth > 0 ? 520 : 0;
    const keep = new Set();
    const { theme: th, mobile: mob } = live.current;
    const sp = getState().spaces;
    let entered = false;
    cy.batch(() => {
      for (const r of model.regions.values()) {
        keep.add(r.id);
        const pos = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
        const accent = spaceAccent(sp, r.spaceId, th);
        let n = cy.getElementById(r.id);
        if (n.empty()) {
          n = cy.add({
            group: 'nodes',
            data: { id: r.id, kind: r.kind, spaceId: r.spaceId, projectId: r.projectId, accent },
            position: pos,
            classes: `region ${r.kind}${animate ? ' enter' : ''}`,
            grabbable: false,
            selectable: false,
            pannable: true,
          });
          n.style({ width: r.w, height: r.h });
          entered = entered || animate;
        } else {
          n.data('accent', accent);
          const g = n.scratch('glide');
          const same = g ? near(g.to, pos) && Math.abs(g.size.width - r.w) < 0.5 && Math.abs(g.size.height - r.h) < 0.5 : near(n.position(), pos) && Math.abs(n.width() - r.w) < 0.5 && Math.abs(n.height() - r.h) < 0.5;
          if (same) continue;
          glide(n, pos, dur, { width: r.w, height: r.h });
        }
      }
      for (const [sid, h] of model.hubs) {
        const id = `hub:${sid}`;
        keep.add(id);
        const accent = spaceAccent(sp, sid, th);
        const n = cy.getElementById(id);
        if (n.empty()) cy.add({ group: 'nodes', data: { id, spaceId: sid, accent }, position: { x: h.x, y: h.y }, classes: 'hub', grabbable: false, selectable: false, pannable: true });
        else {
          n.data('accent', accent);
          if (near(targetOf(n), h)) continue;
          glide(n, { x: h.x, y: h.y }, dur);
        }
      }
      cy.nodes('.region, .hub').forEach((n) => {
        if (!keep.has(n.id())) n.remove();
      });

      const want = new Set();
      for (const slots of model.slots.values()) {
        for (const s of slots) {
          if (!s.id) continue;
          const a = byId.get(s.id);
          if (!a) continue;
          want.add(s.id);
          const d = chatData(a, now, colors, s.kind);
          const p = { x: s.x, y: s.y };
          let n = cy.getElementById(s.id);
          if (n.empty()) {
            n = cy.add({
              group: 'nodes',
              data: { id: s.id, ...d },
              position: p,
              classes: `chat ${s.kind === 'chip' ? 'chip' : 'dot sdot'}${animate ? ' enter' : ''}`,
              grabbable: !mob,
            });
            n.scratch('orbitKey', null);
            if (s.kind === 'chip') addParts(cy, s.id, p, d, animate);
            entered = entered || animate;
          } else if (n.data('kind') !== s.kind) {
            // a chat moved between the recent chips and the older dots
            if (s.kind === 'chip') {
              n.removeClass('dot sdot nolabel').addClass('chip');
              addParts(cy, s.id, n.position(), d, false);
            } else {
              cy.remove(cy.getElementById(`d:${s.id}`).union(cy.getElementById(`t:${s.id}`)));
              n.removeClass('chip quiet').addClass('dot sdot');
            }
            n.scratch('orbitKey', null);
          }
          // data, only where something changed
          const k = `${d.kind}|${d.label}|${d.age}|${d.state}|${d.color}|${d.size}|${d.root}|${d.orch}|${d.op}|${d.proactive}`;
          if (n.scratch('orbitKey') !== k) {
            n.data(d);
            n.scratch('orbitKey', k);
            if (s.kind === 'chip') {
              cy.getElementById(`d:${s.id}`).data({ state: d.state, color: d.color, size: d.size, halo: d.halo, ring: d.ring, orch: d.orch });
              cy.getElementById(`t:${s.id}`).data('label', d.age);
            }
          }
          if (n.grabbed()) continue; // the user holds it; it goes to its slot on release
          if (!near(targetOf(n), p)) moveParts(cy, n, p, dur);
        }
      }
      cy.nodes('.chat').forEach((n) => {
        if (!want.has(n.id())) cy.remove(partsOf(cy, n.id()));
      });
    });
    if (entered) setTimeout(() => cyRef.current && cyRef.current.nodes('.enter').removeClass('enter'), 40);
    animUntilRef.current = performance.now() + dur + 60;
    scheduleOverlay();
  };

  const slotOf = (id) => {
    const M = modelRef.current;
    const rid = M?.regionOf.get(id);
    return rid ? M.slots.get(rid)?.find((s) => s.id === id) || null : null;
  };

  // the zoom the whole map would fit at: how much of a block its name covers
  const fitZoom = (M) => {
    const cy = cyRef.current;
    const pad = padding(false);
    return Math.max(0.4, Math.min(READ_ZOOM, (cy.width() - pad.l - pad.r) / Math.max(1, M.bounds.w), (cy.height() - pad.t - pad.b) / Math.max(1, M.bounds.h)));
  };

  // region rects, to tell a new arrangement (refit) from chats moving inside their blocks
  const shapeKey = (M) =>
    [...M.regions.values()].map((r) => `${r.id}:${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`).join(';');

  // ------------------------------------------------------------------ sync with the store

  const sync = (reason) => {
    const cy = cyRef.current;
    if (!cy) return;
    const st = getState();
    const now = Date.now();
    const colors = colorsRef.current || (colorsRef.current = themeColors());
    const spacesVis = scopeSpaces(st);
    const spaceIds = new Set(spacesVis.map((s) => s.id));
    const vis = st.agents.filter((a) => spaceIds.has(a.spaceId) && !a.archived && inRange(a, live.current.range, now));
    const byId = new Map(vis.map((a) => [a.id, a]));

    const members = new Map();
    for (const sp of spacesVis) members.set(`G:${sp.id}`, { kind: 'general', spaceId: sp.id, projectId: null, title: 'General', root: rootLabel(sp), ids: [] });
    for (const a of vis) {
      const rid = regionIdFor(a);
      if (!members.has(rid)) {
        const sp = spacesVis.find((s) => s.id === a.spaceId);
        members.set(rid, { kind: 'project', spaceId: a.spaceId, projectId: a.projectId, title: projectTitle(sp, a.projectId), ids: [] });
      }
      members.get(rid).ids.push(a.id);
    }
    // newest first, in reading order
    const newest = (x, y) => {
      const a = byId.get(x);
      const b = byId.get(y);
      return (b.lastActive || 0) - (a.lastActive || 0) || a.name.localeCompare(b.name);
    };
    for (const r of members.values()) r.ids.sort(newest);
    // An empty General block is noise: drop it unless it is the Space's only block.
    for (const sp of spacesVis) {
      const g = members.get(`G:${sp.id}`);
      const others = [...members.values()].some((r) => r !== g && r.spaceId === sp.id);
      if (g && !g.ids.length && others) members.delete(`G:${sp.id}`);
    }

    const el = containerRef.current;
    // the shape of the visible canvas; a hidden Map keeps the last one, so its layout does not change behind the tab
    if (el && el.clientWidth > 200 && el.clientHeight > 200) aspectRef.current = Math.max(0.6, Math.min(3, (el.clientWidth - 56) / (el.clientHeight - 120)));
    const aspect = aspectRef.current || 1.7;
    const prev = modelRef.current;
    const model = buildModel({ spaces: spacesVis, regions: members, aspect });
    const reshaped = !prev || reason === 'relayout' || shapeKey(prev) !== shapeKey(model);
    modelRef.current = model;
    applyModel(cy, model, byId, now, colors, !!prev && reason !== 'init' && reason !== 'theme');

    if (TEAMS) {
      // the lines follow the layout, not every update: only when some chat has another place
      const key = `${shapeKey(model)}|${[...model.slots.values()].flat().map((x) => `${x.id}${x.kind}`).join()}`;
      setPlaced((p) => (p?.key === key ? p : { key, model, zoom: fitZoom(model) }));
    }
    // Both ends must be on the map. A branch and a delegation can connect the same two chats.
    cy.batch(() => {
      const pairs = new Map();
      const link = (type, source, target) => {
        if (source !== target && byId.has(source) && byId.has(target)) pairs.set(`${type}:${source}>${target}`, { type, source, target });
      };
      for (const a of vis) {
        if (a.parent && !TEAMS) link('delegates', a.parent, a.id);
        if (a.branchOf && !TEAMS) link('branches', a.branchOf, a.id);
      }
      if (!TEAMS) for (const e of graphEdgesRef.current) link('delegates', e.source, e.target);
      cy.edges('.relation').forEach((e) => {
        if (!pairs.has(e.id())) e.remove();
      });
      for (const [id, { type, source, target }] of pairs) {
        let edge = cy.getElementById(id);
        if (edge.empty()) edge = cy.add({ group: 'edges', data: { id, source, target }, classes: `relation ${type}` });
        if (type !== 'branches') continue;
        // The narrow gap between stacked chips would hide the arrow. Route it beside their left edges.
        const slot = id => model.slots.get(model.regionOf.get(id))?.find(s => s.id === id);
        const a = slot(source), b = slot(target);
        const stacked = a?.kind === 'chip' && b?.kind === 'chip' && a.x === b.x;
        edge.toggleClass('up', stacked && a.y > b.y);
        edge.toggleClass('down', stacked && a.y < b.y);
      }
    });

    // labels for the HTML overlay
    const regions = [];
    for (const r of model.regions.values()) {
      const ids = r.kind === 'space' ? vis.filter((a) => a.spaceId === r.spaceId).map((a) => a.id) : members.get(r.id)?.ids || [];
      const list = ids.map((id) => byId.get(id)).filter(Boolean);
      const sp = spacesVis.find((s) => s.id === r.spaceId);
      const c = counts(list);
      regions.push({
        id: r.id,
        kind: r.kind,
        spaceId: r.spaceId,
        projectId: r.projectId,
        title: r.kind === 'space' ? sp?.title || r.spaceId : r.kind === 'general' ? 'General' : projectTitle(sp, r.projectId),
        root: r.kind === 'general' ? rootLabel(sp) : '',
        count: list.length,
        needs: c.needs_input,
        working: c.working,
        open: c.open,
      });
    }
    regions.sort((a, b) => (b.kind === 'space') - (a.kind === 'space'));
    const next = { regions };
    const key = JSON.stringify(next);
    if (key !== labelsKeyRef.current) {
      labelsKeyRef.current = key;
      setLabels(next);
    }

    if (el && el.clientWidth > 0 && (!fittedRef.current || (reshaped && !userMovedRef.current && reason !== 'theme'))) {
      fitAll(fittedRef.current);
      fittedRef.current = true;
    }
    quietRef.current();
    marksRef.current();
    scheduleOverlay();
    if (!ready) setReady(true);
  };
  const applyMarks = () => {
    const cy = cyRef.current;
    const M = modelRef.current;
    if (!cy || !M) return;
    const { focus: f, matchIds: mids } = live.current;
    cy.batch(() => {
      cy.nodes('.chat').forEach((n) => {
        const id = n.id();
        const out = f.regionId ? M.regionOf.get(id) !== f.regionId : f.spaceId ? n.data('spaceId') !== f.spaceId : false;
        const parts = partsOf(cy, id);
        parts.toggleClass('faded', out);
        n.toggleClass('match', !!mids && mids.has(id));
        parts.toggleClass('dim', !!mids && !mids.has(id));
        parts.toggleClass('away', !!live.current.teamIds && !live.current.teamIds.has(id));
      });
      cy.nodes('.region').forEach((n) => {
        const out = f.spaceId ? n.data('spaceId') !== f.spaceId || (f.regionId && n.data('kind') !== 'space' && n.id() !== f.regionId) : false;
        n.toggleClass('faded', !!out);
      });
      cy.nodes('.hub').forEach((n) => n.toggleClass('faded', !!f.spaceId && (n.data('spaceId') !== f.spaceId || (!!f.regionId && !f.regionId.startsWith('G:')))));
      cy.edges('.relation').forEach((e) => {
        e.toggleClass('faded', e.source().hasClass('faded') && e.target().hasClass('faded'));
        e.toggleClass('dim', !!mids);
      });
    });
  };
  const marksRef = useRef(applyMarks);
  marksRef.current = applyMarks;
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const fitRef = useRef(fitAll);
  fitRef.current = fitAll;
  const zoomRef = useRef(zoomTo);
  zoomRef.current = zoomTo;
  const overlayFnRef = useRef(scheduleOverlay);
  overlayFnRef.current = scheduleOverlay;

  // ------------------------------------------------------------------ init

  useEffect(() => {
    colorsRef.current = themeColors();
    const cy = cytoscape({
      container: containerRef.current,
      elements: [],
      style: buildStyle(getState().resolvedTheme),
      minZoom: 0.05,
      maxZoom: MAX_ZOOM,
      boxSelectionEnabled: false,
      autounselectify: true,
      autoungrabify: mobile,
      selectionType: 'single',
      pixelRatio: 'auto',
    });
    cy.zoomingEnabled(true);
    cyRef.current = cy;
    const wrap = wrapRef.current;
    const el = containerRef.current;

    // Wheel: vertical wheel and pinch zoom around the pointer; horizontal swipe pans. Capture phase, so
    // cytoscape's own wheel handler (and its sensitivity warning) never runs.
    const onWheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      userMovedRef.current = true;
      const r = el.getBoundingClientRect();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2 && !e.ctrlKey) {
        cy.panBy({ x: -e.deltaX, y: 0 });
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const k = e.ctrlKey ? 0.012 : 0.0022;
      const level = Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * Math.exp(-e.deltaY * unit * k)));
      cy.zoom({ level, renderedPosition: { x: e.clientX - r.left, y: e.clientY - r.top } });
    };
    wrap.addEventListener('wheel', onWheel, { passive: false, capture: true });
    const onDown = () => {
      userMovedRef.current = true;
    };
    el.addEventListener('pointerdown', onDown);

    // Text by zoom: chips lose their text when it would be unreadable; older dots get tiny names when zoomed in.
    let level = null;
    const updateQuiet = () => {
      const z = cy.zoom();
      const next = `${z < CHIP_TEXT_ZOOM}|${z < DOT_LABEL_ZOOM}`;
      if (next === level) return;
      level = next;
      cy.batch(() => {
        cy.nodes('.chip, .age').toggleClass('quiet', z < CHIP_TEXT_ZOOM);
        cy.nodes('.chat.dot').toggleClass('nolabel', z < DOT_LABEL_ZOOM);
      });
    };
    quietRef.current = () => {
      level = null;
      updateQuiet();
    };
    cy.on('zoom', updateQuiet);
    cy.on('viewport', () => {
      overlayFnRef.current();
      if (hoverRef.current) {
        hoverRef.current = null;
        setHover(null);
      }
    });
    cy.on('tap', 'node.chat', (e) => setPicked(e.target.id()));
    cy.on('dbltap', 'node.chat', (e) => openAgent(e.target.id()));
    cy.on('tap', 'node.region', (e) => zoomRef.current(e.target.id()));
    cy.on('tap', 'node.hub', (e) => zoomRef.current(`G:${e.target.data('spaceId')}`));
    cy.on('tap', (e) => {
      if (e.target === cy) setPicked(null);
    });
    cy.on('cxttap', 'node.chat', (e) => {
      const a = agentById(e.target.id());
      const oe = e.originalEvent;
      if (a && oe) openContextMenu(oe.clientX, oe.clientY, agentMenuItems(a, [{ label: 'Show Details', run: () => setPicked(a.id) }]));
    });
    const runsEdge = (n, id) => {
      const hub = cy.getElementById(`hub:${n.data('spaceId')}`);
      if (hub.empty() || !n.data('root') || cy.getElementById(id).nonempty()) return;
      cy.add({ group: 'edges', data: { id, source: hub.id(), target: n.id(), accent: hub.data('accent') }, classes: 'runs' });
    };
    cy.on('mouseover', 'node.chat', (e) => {
      if (live.current.mobile || dragRef.current) return;
      const n = e.target;
      n.addClass('hover');
      n.connectedEdges('.relation').addClass('lit');
      runsEdge(n, 'runs:hover');
      const p = n.renderedPosition();
      hoverRef.current = n.id();
      clearTimeout(aimTimer.current);
      aimTimer.current = setTimeout(() => setAimed(n.id()), AIM_DELAY);
      setHover({ id: n.id(), x: p.x, y: p.y, s: (n.width() * cy.zoom()) / 2 });
      el.style.cursor = 'pointer';
    });
    cy.on('mouseout', 'node.chat', (e) => {
      e.target.removeClass('hover');
      clearTimeout(aimTimer.current);
      aimTimer.current = setTimeout(() => setAimed(null), AIM_DELAY);
      cy.edges('.lit').removeClass('lit');
      cy.remove(cy.getElementById('runs:hover'));
      hoverRef.current = null;
      setHover(null);
      el.style.cursor = '';
    });
    cy.on('mouseover', 'node.region, node.hub', () => {
      if (!dragRef.current) el.style.cursor = 'zoom-in';
    });
    cy.on('mouseout', 'node.region, node.hub', () => {
      el.style.cursor = '';
    });

    // Drag a root-run chat onto another project (or General) of its Space to reassign it.
    const regionAt = (p, spaceId) => {
      const M = modelRef.current;
      if (!M) return null;
      for (const r of M.regions.values()) {
        if (r.kind === 'space' || r.spaceId !== spaceId) continue;
        if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return r.id;
      }
      return null;
    };
    cy.on('grab', 'node.chat', (e) => {
      const n = e.target;
      dragRef.current = { id: n.id(), from: modelRef.current?.regionOf.get(n.id()) || null, target: null, moved: false };
      cy.remove(cy.getElementById('runs:hover'));
    });
    cy.on('drag', 'node.chat', (e) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.moved) {
        d.moved = true;
        partsOf(cy, e.target.id()).addClass('grabbed');
        hoverRef.current = null;
        setHover(null);
      }
      // a chip's dot and age follow it
      const p = e.target.position();
      cy.getElementById(`d:${d.id}`).position(dotPos(p));
      cy.getElementById(`t:${d.id}`).position(agePos(p));
      const rid = regionAt(e.target.position(), e.target.data('spaceId'));
      if (rid !== d.target) {
        if (d.target) cy.getElementById(d.target).removeClass('drop-target');
        d.target = rid;
        if (rid && rid !== d.from) cy.getElementById(rid).addClass('drop-target');
      }
    });
    cy.on('free', 'node.chat', (e) => {
      const d = dragRef.current;
      dragRef.current = null;
      const n = e.target;
      partsOf(cy, n.id()).removeClass('grabbed');
      if (d?.target) cy.getElementById(d.target).removeClass('drop-target');
      const home = () => {
        const s = slotOf(n.id());
        if (s) moveParts(cy, n, { x: s.x, y: s.y }, 320);
      };
      if (!d || !d.moved) return;
      const a = agentById(n.id());
      if (!a || !d.target || d.target === d.from) return home();
      if (!canMoveProject(a)) {
        toast({
          kind: 'warn',
          title: `${a.name} runs inside ${shortPath(a.cwd)}`,
          body: 'Its folder decides its project. Only chats that run in the Space root can move.',
        });
        return home();
      }
      const r = modelRef.current.regions.get(d.target);
      assignProject(a.id, r.kind === 'general' ? null : r.projectId);
      // the store update moves it into a free cell of the new region; if the server refuses, it goes back
      setTimeout(() => {
        const s = slotOf(n.id());
        if (s && !n.grabbed() && (Math.abs(n.position('x') - s.x) > 1 || Math.abs(n.position('y') - s.y) > 1) && !n.animated()) home();
      }, 700);
    });

    const ro = new ResizeObserver(() => {
      cy.resize();
      if (!fittedRef.current && el.clientWidth > 0 && modelRef.current) {
        fitRef.current(false);
        fittedRef.current = true;
      }
      overlayFnRef.current();
    });
    ro.observe(el);

    syncRef.current('init');

    if (getFixtures() || new URLSearchParams(location.search).has('testhooks')) {
      // test hook for scripts/smoke.mjs (fixtures, or ?testhooks for live end-to-end tests)
      window.__orbitMap = {
        zoom: () => cy.zoom(),
        point: (id) => {
          const n = cy.getElementById(id);
          if (n.empty()) return null;
          const r = el.getBoundingClientRect();
          const p = n.renderedPosition();
          return { x: r.left + p.x, y: r.top + p.y };
        },
        idOf: (name) => cy.nodes('.chat').filter((n) => n.data('name') === name).id() || null,
        connections: () => cy.edges('.branches, .delegates').map((e) => ({
          from: e.source().data('name'), to: e.target().data('name'), type: e.hasClass('branches') ? 'branches' : 'delegates',
          arrow: e.style('target-arrow-shape'), highlighted: e.hasClass('lit') || e.hasClass('litp'),
        })),
        // names of a block's chats in reading order, split into chips (recent) and dots (older)
        block: (rid) => {
          const slots = (modelRef.current?.slots.get(rid) || []).filter((x) => x.id);
          const name = (id) => cy.getElementById(id).data('name');
          return {
            chips: slots.filter((x) => x.kind === 'chip').map((x) => name(x.id)),
            dots: slots.filter((x) => x.kind === 'dot').map((x) => name(x.id)),
            times: slots.map((x) => agentById(x.id)?.lastActive || 0),
            // where the nodes are now (an animation may still be running) vs their slots
            placed: slots.every((x) => {
              const p = cy.getElementById(x.id).position();
              return Math.abs(p.x - x.x) < 1 && Math.abs(p.y - x.y) < 1;
            }),
          };
        },
        kindOf: (id) => cy.getElementById(id).data('kind') || null,
        stateOf: (id) => cy.getElementById(id).data('state') || null,
        // the status dot that blinks: a chip's companion, or the older chat's own node
        blinkOn: (id) => {
          const n = cy.getElementById(`d:${id}`).nonempty() ? cy.getElementById(`d:${id}`) : cy.getElementById(id);
          return n.hasClass('bw') || n.hasClass('bn');
        },
        chipText: (id) => {
          const n = cy.getElementById(id);
          return n.hasClass('chip') ? { name: n.data('label'), age: cy.getElementById(`t:${id}`).data('label'), quiet: n.hasClass('quiet') } : null;
        },
        regionOf: (id) => modelRef.current?.regionOf.get(id) || null,
        rect: (id) => {
          const n = cy.getElementById(id);
          if (n.empty()) return null;
          const r = el.getBoundingClientRect();
          const b = n.renderedBoundingBox({ includeLabels: false });
          return { x1: r.left + b.x1, y1: r.top + b.y1, x2: r.left + b.x2, y2: r.top + b.y2 };
        },
        count: () => cy.nodes('.chat').length,
        busy: () => cy.animated() || cy.nodes(':animated').length > 0,
      };
    }

    return () => {
      ro.disconnect();
      wrap.removeEventListener('wheel', onWheel, { capture: true });
      el.removeEventListener('pointerdown', onDown);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      cy.destroy();
      cyRef.current = null;
      modelRef.current = null;
      if (window.__orbitMap) delete window.__orbitMap;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // live data
  useEffect(() => {
    syncRef.current('data');
  }, [agents, spaces, showOther]);

  // time window: a fresh layout
  useEffect(() => {
    ls.set('mapRange', range);
    if (!modelRef.current) return;
    userMovedRef.current = false;
    syncRef.current('relayout');
  }, [range]);

  // theme: new stylesheet and colours
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    colorsRef.current = themeColors();
    cy.style(buildStyle(theme));
    cy.nodes('.chat').forEach((n) => n.scratch('orbitKey', null));
    const sp = getState().spaces;
    cy.nodes('.region, .hub').forEach((n) => n.data('accent', spaceAccent(sp, n.data('spaceId'), theme)));
    syncRef.current('theme');
  }, [theme]);

  // The graph also includes delegations made by sending work from one chat to another.
  const idsKey = agents.map((a) => a.id).join(',');
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      api
        .graph()
        .then((g) => {
          if (cancelled) return;
          graphEdgesRef.current = (g?.edges || []).filter((e) => e.type === 'delegates');
          setLinks(graphEdgesRef.current);
          syncRef.current('edges');
        })
        .catch(() => {});
    }, 1200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [idsKey]);

  // the team in focus: everyone else steps back; a lead's age makes room for its mark
  useEffect(() => {
    marksRef.current();
  }, [teamIds]);
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !TEAMS) return;
    cy.batch(() => cy.nodes('.age').forEach((n) => n.toggleClass('lead', teams.has(n.data('chat')))));
  }, [teams, placed]);
  // a message between two chats: one pulse along their line, once the chats have moved to their new places
  useEffect(() => {
    if (!talk || !TEAMS) return undefined;
    setLinks((l) => [...l.filter((x) => x.source !== talk.source || x.target !== talk.target), { source: talk.source, target: talk.target, at: talk.at }]);
    if (!live.current.visible || document.visibilityState === 'hidden') return undefined;
    const p = { ...talk, key: `${talk.source}${talk.at}` };
    setTimeout(() => setPulses((x) => [...x, p]), 560);
    setTimeout(() => setPulses((x) => x.filter((y) => y.key !== p.key)), 3400);
    return undefined;
  }, [talk]);
  // a picked team that is partly out of view (or under the card) comes into view; the chats keep their places
  useEffect(() => {
    const cy = cyRef.current;
    if (!TEAMS || !cy || !picked || !teamIds || live.current.mode !== 'map' || !cy.width()) return;
    const eles = cy.nodes('.chat').filter((n) => teamIds.has(n.id()));
    const bb = eles.boundingBox({ includeLabels: false, includeUnderlays: false, includeOutlines: false });
    const rb = eles.renderedBoundingBox({ includeLabels: false, includeUnderlays: false, includeOutlines: false });
    const pad = padding(false);
    if (rb.x1 >= pad.l - 12 && rb.y1 >= pad.t - 12 && rb.x2 <= cy.width() - pad.r + 12 && rb.y2 <= cy.height() - pad.b + 12) return;
    userMovedRef.current = true;
    const room = { w: cy.width() - pad.l - pad.r, h: cy.height() - pad.t - pad.b };
    if (Math.min(room.w / (bb.w + 48), room.h / (bb.h + 60)) < Math.min(cy.zoom(), 0.6)) {
      // the whole team would be too small to read: only the picked chat comes out from under the card
      const n = cy.getElementById(picked).renderedPosition();
      const half = (CHIP_W / 2) * cy.zoom() + 10;
      const over = n.x + half - (cy.width() - pad.r);
      const under = n.y + 20 - (cy.height() - pad.b);
      if (over > 0 || under > 0) cy.animate({ panBy: { x: -Math.max(0, over), y: -Math.max(0, under) } }, { duration: 320, easing: EASE });
      return;
    }
    fitBox({ x1: bb.x1 - 24, y1: bb.y1 - 40, w: bb.w + 48, h: bb.h + 60 }, pad, true, cy.zoom());
  }, [picked]);

  // becoming visible: size, first fit
  useEffect(() => {
    if (!visible) return;
    const cy = cyRef.current;
    if (!cy) return;
    cy.resize();
    if (!fittedRef.current && containerRef.current?.clientWidth > 0 && modelRef.current) {
      fitAll(false);
      fittedRef.current = true;
    } else if (modelRef.current) syncRef.current('visible'); // the window may have changed shape behind the tab
    scheduleOverlay();
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // requests from elsewhere (sidebar "Show on Map", palette, status bar)
  useEffect(() => {
    if (!mapFocus || !visible || !ready || focusNonceRef.current === mapFocus.nonce) return;
    focusNonceRef.current = mapFocus.nonce;
    const cy = cyRef.current;
    const pid = mapFocus.projectId ? `P:${mapFocus.spaceId}/${mapFocus.projectId}` : null;
    const rid = pid && cy.getElementById(pid).nonempty() ? pid : `S:${mapFocus.spaceId}`;
    setTimeout(() => zoomRef.current(rid), 30);
  }, [mapFocus, visible, ready]);

  // search: highlight matches, dim the rest
  const q = query.trim().toLowerCase();
  const matchIds = (() => {
    if (!q) return null;
    const st = getState();
    return new Set(
      agents
        .filter((a) => matchesQuery(a, q, st.spaces.find((s) => s.id === a.spaceId)))
        .map((a) => a.id),
    );
  })();
  const matchKey = matchIds ? [...matchIds].join(',') : '';
  live.current.matchIds = matchIds;

  // focus fades what is outside the zoomed Space / project; search dims what does not match
  useEffect(() => {
    marksRef.current();
    scheduleOverlay();
  }, [focus, matchKey, labels]); // eslint-disable-line react-hooks/exhaustive-deps

  // the shared blink clock (pulse.js) drives working / needs-input dots; paused while the Map is hidden
  useEffect(() => {
    if (!visible) return undefined;
    const off = onPulse(({ work, needs }) => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.batch(() => {
        cy.nodes('.sdot[state = "working"]').toggleClass('bw', work);
        cy.nodes('.sdot[state = "needs_input"]').toggleClass('bn', needs);
      });
    });
    return off;
  }, [visible]);

  // ages on the chips ("now", "5m") stay fresh
  useEffect(() => {
    const t = setInterval(() => live.current.visible && syncRef.current('tick'), 30000);
    return () => clearInterval(t);
  }, []);

  // picked chat: outline + its line to the Space root
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.nodes('.picked').removeClass('picked');
      cy.edges('.litp').removeClass('litp');
      cy.remove(cy.getElementById('runs:picked'));
      if (!picked) return;
      const n = cy.getElementById(picked);
      if (n.empty()) return;
      n.addClass('picked');
      n.connectedEdges('.relation').addClass('litp');
      const hub = cy.getElementById(`hub:${n.data('spaceId')}`);
      if (hub.nonempty() && n.data('root')) cy.add({ group: 'edges', data: { id: 'runs:picked', source: hub.id(), target: n.id(), accent: hub.data('accent') }, classes: 'runs' });
    });
  }, [picked, labels]);
  useEffect(() => {
    if (picked && !agents.some((a) => a.id === picked)) setPicked(null);
  }, [agents, picked]);

  useLayoutEffect(() => {
    updateOverlay();
  });

  // Esc: close the card, then step out (project → Space → all)
  useEffect(() => {
    if (!visible) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const st = getState();
      if (st.palette || st.contextMenu || st.dialog || st.quickPick || st.accountDialog || st.signIn) return;
      const t = e.target;
      const inMap = wrapRef.current && wrapRef.current.contains(t);
      if (t && t !== document.body && !inMap) return;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !t.classList.contains('map-search')) return;
      const { picked: p, focus: f, query: qq } = live.current;
      if (t && t.classList?.contains('map-search') && qq) return; // the search box clears itself first
      e.preventDefault();
      if (p) setPicked(null);
      else if (f.regionId) zoomRef.current(`S:${f.spaceId}`);
      else if (f.spaceId) fitRef.current(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);

  // ------------------------------------------------------------------ render

  const st = getState();
  const accentOf = (sid) => spaceAccent(spaces, sid, theme);
  const spaceOf = (sid) => spaces.find((s) => s.id === sid) || null;
  useEffect(() => {
    if (!visible || mobile) return;
    return registerMap((id) => {
      const cy = cyRef.current;
      const node = cy?.getElementById(id);
      if (!node?.length || !node.visible()) return null;
      const el = containerRef.current.getBoundingClientRect();
      const b = node.renderedBoundingBox({ includeLabels: false });
      if (b.x1 < 0 || b.y1 < 0 || b.x2 > el.width || b.y2 > el.height) return null;
      return { x: el.left + b.x1, y: el.top + b.y1, w: b.w, h: b.h };
    });
  }, [visible, mobile]);

  const pickedAgent = picked ? agents.find((a) => a.id === picked) || null : null;
  useEffect(() => {
    if (visible && !mobile && pickedAgent) previewChat(pickedAgent.id, pickedAgent.status === 'needs_input');
  }, [visible, mobile, pickedAgent?.id]);
  const hoverAgent = hover && hover.id !== picked ? agents.find((a) => a.id === hover.id) || null : null;
  const crumbSpace = focus.spaceId ? spaceOf(focus.spaceId) : null;
  const crumbRegion = focus.regionId ? labels.regions.find((r) => r.id === focus.regionId) || null : null;
  const shownSpaces = new Set(scopeSpaces(st).map((x) => x.id));
  const totals = counts(agents.filter((a) => shownSpaces.has(a.spaceId)));
  const inbox = inboxItems({ agents, done, notes }).length;
  const matchCount = matchIds ? [...matchIds].filter((id) => cyRef.current?.getElementById(id).nonempty()).length : 0;
  const noSpaces = !scopeSpaces(st).length;

  return (
    <div className={cx('map-view', mobile && 'mobile')} ref={wrapRef} tabIndex={-1}>
      <div className="map-canvas" ref={containerRef} />
      {TEAMS && placed && (
        <TeamLines
          groupRef={linesRef}
          model={placed.model}
          scale={placed.zoom}
          teams={teams}
          shown={VARIANT === 'routes' ? [...teams.keys()] : team ? [team.lead] : []}
          focus={team}
          aim={aim}
          branches={aim ? agents.filter((a) => a.branchOf && (a.id === aim || a.branchOf === aim)).map((a) => [a.branchOf, a.id]) : []}
          pulses={mode === 'map' ? pulses : []}
          always={VARIANT === 'routes'}
        />
      )}
      <div className="map-overlay" ref={overlayRef}>
        {labels.regions.map((r) =>
          r.kind === 'space' ? (
            <SpaceLabel
              key={r.id}
              region={r}
              space={spaceOf(r.spaceId)}
              op={spaceOps[r.spaceId]}
              accent={accentOf(r.spaceId)}
              mobile={mobile}
              onZoom={() => zoomTo(r.id)}
            />
          ) : (
            <button
              key={r.id}
              type="button"
              data-rid={r.id}
              data-kind={r.kind}
              className={cx('ml ml-region', r.kind === 'general' && 'ml-general')}
              style={{ '--accent': accentOf(r.spaceId) }}
              onClick={() => zoomTo(r.id)}
              title={r.kind === 'general' ? `General: chats in ${r.root} that are not about one project. A house mark on a chip = it runs in ${r.root}.` : `${r.title}: ${r.count} chats`}
            >
              {r.kind === 'general' && <code className="ml-root">{r.root}</code>}
              <span className="ml-title">{r.title}</span>
              <span className="ml-count">{r.count}</span>
              {r.needs > 0 && <span className="ml-needs">{r.needs}</span>}
            </button>
          ),
        )}
      </div>

      {mode === 'team' && (
        <TeamView teams={teams} lead={lead} setLead={setLead} agents={agents} spaces={spaces} theme={theme} picked={picked} setPicked={setPicked} pulses={pulses} small={small} mobile={mobile} />
      )}

      <div className="map-top">
        {VARIANT === 'team' && (
          <div className="seg map-mode" role="tablist" aria-label="View">
            {[['map', 'Map'], ['team', 'Team']].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={mode === k} className={cx(mode === k && 'on')} onClick={() => { setPicked(null); setMode(k); }}>{l}</button>
            ))}
          </div>
        )}
        {mode === 'map' && <nav className="map-crumbs" aria-label="Map location">
          <button type="button" className={cx('crumb', !crumbSpace && !crumbRegion && 'current')} onClick={() => fitAll(true)}>
            {mobile && <Icon name="grid" size={14} />}
            All
          </button>
          {crumbSpace && (
            <>
              <Icon name="chevronRight" size={12} className="crumb-sep" />
              <button
                type="button"
                className={cx('crumb', !crumbRegion && 'current')}
                style={{ '--accent': accentOf(crumbSpace.id) }}
                onClick={() => zoomTo(`S:${crumbSpace.id}`)}
              >
                <span className="crumb-dot" />
                {crumbSpace.title}
              </button>
            </>
          )}
          {crumbRegion && (
            <>
              <Icon name="chevronRight" size={12} className="crumb-sep" />
              <span className="crumb current">{crumbRegion.title}</span>
            </>
          )}
        </nav>}
        {mode === 'map' && <div className="map-tools">
          {!mobile && (
            <div className="map-search-box">
              <Icon name="search" size={13} />
              <input
                className="map-search"
                placeholder="Search chats"
                value={query}
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query) {
                    e.preventDefault();
                    setQuery('');
                  } else if (e.key === 'Enter' && matchIds && matchIds.size) {
                    const cy = cyRef.current;
                    const eles = cy.nodes('.chat.match');
                    if (eles.nonempty()) {
                      userMovedRef.current = true;
                      cy.animate({ fit: { eles, padding: 120 } }, { duration: 420, easing: EASE });
                      if (eles.length === 1) setPicked(eles.id());
                    }
                  }
                }}
              />
              {q && <span className="map-search-count">{matchCount}</span>}
            </div>
          )}
          {small ? (
            <button
              type="button"
              className="map-range-menu"
              aria-haspopup="menu"
              title="Time window"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openContextMenu(
                  r.right - 160,
                  r.bottom + 4,
                  [
                    ...RANGES.map(([k, , t]) => ({ label: RANGE_TITLES[k], hint: t, checked: range === k, run: () => setRange(k) })),
                    ...(mobile ? [] : [{ separator: true }, { label: 'Older Chats Too', checked: showAll, run: () => updateSettings({ showAll: !showAll }) }]),
                  ],
                );
              }}
            >
              <Icon name="clock" size={14} />
              {RANGE_TITLES[range]}
            </button>
          ) : (
            <div className="chips" role="radiogroup" aria-label="Time window">
              {RANGES.map(([k, l, t]) => (
                <button key={k} type="button" role="radio" aria-checked={range === k} className={cx('chip', range === k && 'on')} title={t} onClick={() => setRange(k)}>
                  {l}
                </button>
              ))}
              <button
                type="button"
                className={cx('chip', 'chip-older', showAll && 'on')}
                aria-pressed={showAll}
                title="Also load dormant chats older than the server's active window (same as Settings › Show older dormant chats)"
                onClick={() => updateSettings({ showAll: !showAll })}
              >
                + older
              </button>
            </div>
          )}
          {!mobile && <IconButton icon={<Icon name="fit" size={14} />} title="Show everything" className="map-fit" onClick={() => fitAll(true)} />}
        </div>}
      </div>

      {!small && mode === 'map' && <Legend />}

      {!small && mode === 'map' && !pickedAgent && !focus.regionId && (
        <Hints
          open={hintsOpen}
          setOpen={(v) => {
            ls.set('mapHintsHidden', !v);
            setHintsOpen(v);
          }}
          totals={totals}
          inbox={inbox}
          spacesCount={scopeSpaces(st).length}
          fixtures={fixtures}
        />
      )}

      {hoverAgent && mode === 'map' && !mobile && !menuOpen && <Tooltip team={teams.get(hoverAgent.id)} busy={teamOfChat(teams, hoverAgent.id) ? () => takenBy(teamOfChat(teams, hoverAgent.id)) : null} agent={hoverAgent} space={spaceOf(hoverAgent.spaceId)} hover={hover} wrap={wrapRef.current} />}

      {pickedAgent && <ChatCard key={pickedAgent.id} agent={pickedAgent} space={spaceOf(pickedAgent.spaceId)} mobile={mobile} teams={teams} mode={mode} onPick={setPicked} onTeam={VARIANT === 'team' ? (id) => { setLead(id); setPicked(null); setMode('team'); } : null} onClose={() => setPicked(null)} />}

      {PROTO_BAR && <ProtoBar />}

      {!ready && (
        <div className="map-empty">
          <Spinner />
        </div>
      )}
      {ready && noSpaces && <div className="map-empty muted">No Spaces configured. Add contexts to ~/.config/contexts/contexts.json.</div>}
      {ready && !noSpaces && !labels.regions.some((r) => r.count > 0) && (
        <div className="map-empty muted">
          No chats in this time window.{' '}
          <button type="button" className="link" onClick={() => setRange('all')}>
            Show all
          </button>
        </div>
      )}
    </div>
  );
}

// The switch between the prototypes (`&proto=1`).
function ProtoBar() {
  return (
    <div className="proto-bar">
      <div className="seg">{VARIANTS.map(([k, l]) => <button key={k} type="button" className={cx(VARIANT === k && 'on')} onClick={() => go('map', k)}>{l}</button>)}</div>
      <div className="seg">{SETS.map(([k, l]) => <button key={k} type="button" className={cx(param('mapset') === k && 'on')} onClick={() => go('mapset', k)}>{l}</button>)}</div>
      {VARIANT !== 'now' && <button type="button" className="btn" onClick={() => window.__orbitMapPlay?.()}>Send messages</button>}
    </div>
  );
}

// ---------------------------------------------------------------- pieces

// A Space region's label: title and chat counts (click zooms), then the window state and Enter at the right.
// Close shows while the windows are open; the right-click menu has Enter, Close and Save.
function SpaceLabel({ region: r, space, op, accent, mobile, onZoom }) {
  const withWindows = hasWindows(space) && !mobile;
  const open = windowsOpen(space);
  const busy = isBusyOp(op);
  const failed = op?.phase === 'failed';
  const menu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenu(e.clientX, e.clientY, [
      withWindows && { label: 'Enter Space', run: () => enterSpace(r.spaceId), disabled: busy },
      withWindows && { label: 'Close Space', run: () => closeSpace(r.spaceId), disabled: busy || open === false },
      withWindows && { label: 'Save Windows Now', run: () => saveSpace(r.spaceId), disabled: busy || open === false },
      withWindows && { separator: true },
      space?.account && !mobile && { label: 'Accounts…', run: () => openAccountDialog(r.spaceId) },
      { label: `Zoom to ${r.title}`, run: onZoom },
    ]);
  };
  const stop = (fn) => (e) => {
    e.stopPropagation();
    fn();
  };
  const saved = space?.savedAt ? `saved ${savedAgoText(space.savedAt)}` : '';
  const state = busy ? `${op.phase === 'entering' ? 'Entering' : 'Closing'}…` : failed ? 'Failed' : open ? 'Open' : open === false ? 'Closed' : '';
  return (
    <div
      data-rid={r.id}
      data-kind="space"
      className={cx('ml ml-space', withWindows && 'with-windows')}
      style={{ '--accent': accent }}
      onClick={onZoom}
      onContextMenu={menu}
      title={`${r.title}: ${shortPath(space?.root || '')}${accountLine(space)}`}
    >
      <span className="ml-title">{r.title}</span>
      <span className="ml-meta">
        {r.count} chat{r.count === 1 ? '' : 's'}
        {r.open ? ` · ${r.open} open` : ''}
        {r.working ? ` · ${r.working} working` : ''}
      </span>
      {r.needs > 0 && <span className="ml-needs">{r.needs}</span>}
      {withWindows && (
        <span className="ml-actions">
          <span
            className={cx('ml-win', busy ? 'busy' : failed ? 'failed' : open ? 'open' : open === false ? 'closed' : 'unknown')}
            title={busy || failed ? op.message || state : `Windows: ${windowsSummary(space)}${saved ? ` · ${saved}` : ''}`}
          >
            {busy ? <Spinner size={9} /> : <span className="ml-win-dot" />}
            {state && <span className="ml-win-text">{state}</span>}
          </span>
          {open && !busy && (
            <button type="button" className="ml-btn ml-close" title={`Save, then close the ${r.title} windows`} onClick={stop(() => closeSpace(r.spaceId))}>
              Close
            </button>
          )}
          <button type="button" className="ml-btn ml-enter" disabled={busy} title={open ? `Switch to ${r.title}` : `Open ${r.title} with its saved windows`} onClick={stop(() => enterSpace(r.spaceId))}>
            Enter
          </button>
        </span>
      )}
    </div>
  );
}

// Use the same installed agents and sign-in state as the Space header.
function accountLine(space) {
  return AGENT_KINDS.map(k => {
    const acc = spaceAccount(space, k);
    if (!acc || acc.problem === 'not_installed') return '';
    const who = isSignedOut(acc) ? `not signed in (${accountLabel(acc)})` : acc.loggedIn == null ? 'status unavailable'
      : acc.loggedIn === false ? accountProblem(acc) : accountWho(acc); // an agent that signs in inside its chat, not set up yet
    return `\n${AGENT_SHORT[k]}: ${who}`;
  }).join('');
}

function Legend() {
  return (
    <div className="map-legend" aria-label="Legend">
      <div className="lg-row">
        <span className="lg-item" title="The process runs and waits for you">
          <StatusDot state="open" /> open
        </span>
        <span className="lg-item" title="Open in another terminal, usually VS Code">
          <StatusDot state="elsewhere" /> {hostCaps.vscode ? 'in VS Code' : 'elsewhere'}
        </span>
        <span className="lg-item" title="Claude is working (blinks)">
          <StatusDot state="working" /> working
        </span>
        <span className="lg-item" title="Waiting for your answer (blinks faster)">
          <StatusDot state="needs_input" /> needs input
        </span>
        <span className="lg-item">
          <StatusDot state="failed" /> failed
        </span>
        <span className="lg-item" title="No process: opening it resumes the chat">
          <StatusDot state="off" /> not running
        </span>
      </div>
      <div className="lg-row">
        <span className="lg-item" title="The newest chats of each block, with their age">
          <span className="lg-chip">
            <StatusDot state="open" />
            name<span className="lg-age">2h</span>
          </span>
          recent
        </span>
        <span className="lg-item" title="Older chats; size grows with the messages you sent. Zoom in or hover for names">
          <span className="lg-size" /> older
        </span>
        <span className="lg-item" title="The chat runs in the Space root folder (it still belongs to the project)">
          <Icon name="home" size={11} /> runs in Space root
        </span>
        {TEAMS ? (
          <span className="lg-item" title="This chat gave work to others. The bar: reported, working, waiting for you">
            <span className="lg-lead"><svg width="16" height="15" viewBox="2 0 16 15" aria-hidden="true"><HubSign /></svg>6</span> leads other chats
          </span>
        ) : <span className="lg-item">
          <span className="legend-dash" /> delegates
        </span>}
        <span className="lg-item" title="The arrow points from the original chat to its branch">
          <span className={TEAMS ? 'lg-dots' : 'legend-branch'} /> branch{TEAMS && ' (on hover)'}
        </span>
      </div>
    </div>
  );
}

// Bottom-right strip, the twin of the legend: counts and the keys that matter (what Welcome used to show).
function Hints({ open, setOpen, totals, inbox, spacesCount, fixtures }) {
  if (!open) {
    return (
      <button type="button" className="map-hints-btn" title="Show counts and keys" onClick={() => setOpen(true)}>
        <Icon name="home" size={14} />
      </button>
    );
  }
  const toInbox = () => showSidebarView('inbox', { toggle: false });
  return (
    <div className="map-hints">
      <div className="mh-row">
        <b className="mh-brand">Real</b>
        {fixtures && <span className="tag tag-warn">fixtures</span>}
        <span className="mh-total">
          {totals.total} chats{spacesCount > 1 ? ` in ${spacesCount} Spaces` : ''}
        </span>
        <button type="button" className="mh-count" onClick={toInbox} title="Open: the process runs and waits">
          <StatusDot state="open" /> {totals.open} open
        </button>
        <button type="button" className="mh-count" onClick={toInbox} title="Working">
          <StatusDot state="working" /> {totals.working} working
        </button>
        <button type="button" className={cx('mh-count', totals.needs_input > 0 && 'warn')} onClick={toInbox} title={`${inbox} in the inbox`}>
          <StatusDot state="needs_input" /> {totals.needs_input} need input
        </button>
        <IconButton icon={<Icon name="close" size={11} />} title="Hide" className="mh-close" onClick={() => setOpen(false)} />
      </div>
      <div className="mh-row mh-keys">
        {[
          [['Mod', 'K'], 'Route', () => openPalette()],
          [['Mod', 'N'], 'New chat', () => newAgentHere()],
          [['Mod', 'I'], 'Inbox', toInbox],
          [['Esc'], 'Step out', null],
        ].map(([k, label, run]) => (
          <button type="button" key={label} className="mh-key" onClick={run || undefined} disabled={!run}>
            <Kbd>{k}</Kbd>
            <span>{label}</span>
          </button>
        ))}
        <span className="mh-tip" title="Click a region to zoom in. Double-click a chat to open it.">
          click zooms · double-click opens
        </span>
      </div>
    </div>
  );
}

function projectLine(a, space) {
  const src = projectSourceOf(a);
  const t = projectTitle(space, a.projectId);
  if (!a.projectId) return 'General';
  return `${t}${src === 'inferred' ? ' (automatic)' : src === 'manual' ? ' (moved by you)' : ''}`;
}

// The free place nearest to the chat: every spot is scored by what it would cover, then by how far it is.
function freeSpot(taken, hover, w, h, W, H) {
  let best = null;
  for (let left = 8; left + w <= W - 8; left += 12) {
    for (let top = 8; top + h <= H - 8; top += 12) {
      let cost = 0;
      for (const [x1, y1, x2, y2, weight] of taken) {
        const dx = Math.min(left + w, x2) - Math.max(left, x1);
        const dy = Math.min(top + h, y2) - Math.max(top, y1);
        if (dx > 0 && dy > 0) cost += weight * (60 + dx * dy * 0.1);
      }
      cost += Math.max(0, left - hover.x - hover.s, hover.x - hover.s - left - w) + Math.max(0, top - hover.y, hover.y - top - h);
      if (!best || cost < best.cost) best = { cost, left, top };
    }
  }
  return best;
}

function Tooltip({ team, busy, agent: a, space, hover, wrap }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: hover.x + 14, top: hover.y + 10 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !wrap) return;
    const W = wrap.clientWidth;
    const H = wrap.clientHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = hover.x + hover.s + 12;
    let top = hover.y - 18;
    if (left + w > W - 8) left = hover.x - hover.s - 12 - w;
    const spot = busy && freeSpot(busy(), hover, w, h, W, H);
    if (spot) ({ left, top } = spot);
    if (top + h > H - 8) top = H - 8 - h;
    setPos({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [hover, wrap]);
  return (
    <div className="map-tip" ref={ref} style={pos} role="tooltip">
      <div className="tip-name">
        <StatusDot agent={a} /> {a.name}
      </div>
      <div className="tip-meta">
        {STATE_LABEL[stateOf(a)]} · {a.lastActive ? `${relTime(a.lastActive)} ago` : '—'}
        {a.userCount != null ? ` · ${a.userCount} messages` : ''}
      </div>
      {!team && <div className="tip-meta">
        Runs in <code>{runsInLabel(a, space)}</code> · {projectLine(a, space)}
      </div>}
      {a.branchOf && <div className="tip-meta">{branchedFrom(a)}</div>}
      {team && <div className="tip-team">Leads {team.helpers.length} chats<br />{teamSummary(team.counts)}</div>}
      {!team && agentOtherAccount(a, space) && <div className="tip-meta tip-acct">Runs on account {accountNameOf(a.account)}</div>}
      {a.lastPrompt && !team && (
        <div className="tip-block">
          <span className="tip-k">You</span>
          <span className="tip-v"><MessagePreview text={a.lastPrompt} /></span>
        </div>
      )}
      {a.lastReply && !team && (
        <div className="tip-block">
          <span className="tip-k">{AGENT_SHORT[agentKindOf(a)]}</span>
          <span className="tip-v"><MessagePreview text={a.lastReply} /></span>
        </div>
      )}
    </div>
  );
}

// In a chat's card: the team it leads (each row lights its chat on the Map), or the chat that gave it work.
function CardTeam({ a, teams, mode, onPick, onTeam }) {
  const own = teams?.get(a.id);
  const [all, setAll] = useState(false);
  if (own) {
    if (mode === 'team') return null;
    const rows = all ? own.helpers : own.helpers.slice(0, 7);
    return (
      <div className="mc-block mc-team">
        <div className="mc-k">Team · {own.helpers.length}</div>
        <div className="mc-team-sum">{teamSummary(own.counts)}</div>
        {rows.map((h) => (
          <button key={h.id} type="button" className="mc-mate" onClick={() => onPick(h.id)}>
            <StatusDot agent={h.agent} />
            <span className="mc-mate-name">{h.agent.name}</span>
            <span className="mc-mate-work">{WORK_LABEL[h.work]}</span>
            <span className="mc-mate-age">{relTime(h.work === 'reported' ? h.replied : h.agent.lastActive) || ''}</span>
          </button>
        ))}
        {!all && own.helpers.length > rows.length && <button type="button" className="link small" onClick={() => setAll(true)}>Show {own.helpers.length - rows.length} more</button>}
        {onTeam && <button type="button" className="btn mc-team-open" onClick={() => onTeam(a.id)}>Open Team</button>}
      </div>
    );
  }
  const t = teamOfChat(teams || new Map(), a.id);
  const h = t?.helpers.find((x) => x.id === a.id);
  if (!h) return null;
  return (
    <div className="mc-block mc-given">
      <div className="mc-k">Work from</div>
      <button type="button" className="link" onClick={() => onPick(t.lead)}>{agentById(t.lead)?.name}</button>
      <span className="muted">
        {h.asked ? ` · asked ${relTime(h.asked)} ago` : ''}{h.replied ? ` · reported ${relTime(h.replied)} ago` : h.asked ? ' · no report yet' : ''}
      </span>
    </div>
  );
}

function ChatCard({ agent: a, space, mobile, onClose, teams, mode, onPick, onTeam }) {
  const source = branchSource(a);
  const narrow = useApp((s) => s.narrow);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useTourExample('reply', setText);
  const movable = canMoveProject(a);
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    if (a.status === 'live_elsewhere') {
      toast({
        kind: 'warn',
        title: `${a.name} runs in another terminal`,
        body: 'Move it here to send from Real: it closes there.',
        actions: [{ label: 'Move here', run: () => takeOverAgent(a.id) }],
        timeout: 10000,
      });
      return;
    }
    setBusy(true);
    const ok = await sendToAgent(a.id, t, { submit: true });
    setBusy(false);
    if (ok) {
      setText('');
      if (a.status === 'needs_input') markStep('reply');
    }
  };
  return (
    <aside data-agent={a.id} className={cx('map-card', (mobile || narrow) && 'sheet')} aria-label={`${a.name} details`}>
      <div className="mc-head">
        <StatusDot agent={a} />
        <span className="mc-name" title={a.name}>
          {a.name}
        </span>
        <IconButton icon={<Icon name="close" size={12} />} title="Close (Esc)" onClick={onClose} />
      </div>
      <div className="mc-meta">
        {STATE_LABEL[stateOf(a)]} · {a.lastActive ? `${relTime(a.lastActive)} ago` : '—'}
        {a.userCount != null ? ` · ${a.userCount} messages` : ''}
      </div>
      <div className="kv mc-kv">
        <span>Space</span>
        <span>
          {space?.title || a.spaceId}
          {a.spaceSource === 'manual' && <span className="muted"> (moved by you)</span>}
          <button type="button" className="link mc-move mc-move-space" onClick={() => pickSpace(a)} title="Show this chat in another Space; it keeps running where it is">
            change
          </button>
        </span>
        <span>Project</span>
        <span>
          {projectLine(a, space)}
          {movable && (
            <button type="button" className="link mc-move" onClick={() => pickProject(a)}>
              change
            </button>
          )}
        </span>
        <span>Runs in</span>
        <span>
          <code>{runsInLabel(a, space)}</code>
        </span>
        {a.branchOf && (
          <>
            <span>Branched from</span>
            <span>{source
              ? <button type="button" className="link" onClick={() => openAgent(source.id)} title={`Open ${source.name}`}>{source.name}</button>
              : 'another chat'}</span>
          </>
        )}
        {agentOtherAccount(a, space) && (
          <>
            <span>Account</span>
            <span
              className="mc-acct"
              title={`Started before ${space.title} switched to ${accountLabel(spaceAccount(space, agentKindOf(a)))}. It keeps this account while it runs; resuming it later uses ${accountLabel(space.account)}.`}
            >
              {accountNameOf(a.account)}
              <span className="muted"> · the Space now uses {accountLabel(spaceAccount(space, agentKindOf(a)))}</span>
            </span>
          </>
        )}
      </div>
      <CardTeam a={a} teams={teams} mode={mode} onPick={onPick} onTeam={onTeam} />
      {a.lastPrompt && !teams?.has(a.id) && (
        <div className="mc-block">
          <div className="mc-k">Last prompt</div>
          <Markdown className="mc-v" text={a.lastPrompt} />
        </div>
      )}
      {a.lastReply && (
        <div className="mc-block">
          <div className="mc-k">Last reply</div>
          <Markdown className="mc-v" text={a.lastReply} />
        </div>
      )}
      <div className="mc-actions">
        <button type="button" className="btn primary" onClick={() => openAgent(a.id)}>
          Open
        </button>
        {!mobile && (
          <button type="button" className="btn" onClick={() => openAgent(a.id, { side: true })}>
            Open to the Side
          </button>
        )}
        {!mobile && agentKindOf(a) === 'claude' && hostCaps.vscode && (
          <button type="button" className="btn" disabled={a.status === 'live_elsewhere' || a.spaceId === 'other'} onClick={() => openInVscode(a.id)}>
            Open in VS Code
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={!movable}
          title={movable ? 'Assign to another project, General or Automatic' : `Runs inside ${shortPath(a.cwd)}: its folder decides the project`}
          onClick={() => pickProject(a)}
        >
          Move to project…
        </button>
        <button type="button" className="btn" onClick={() => patchAgent(a.id, { pinned: !a.pinned })}>
          <Icon name="pin" size={12} /> {a.pinned ? 'Unpin' : 'Pin'}
        </button>
        {!mobile && (
          <IconButton
            icon={<Icon name="more" size={14} />}
            title="More actions"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openContextMenu(r.left, r.bottom + 2, agentMenuItems(a).filter((i) => !['Open', 'Open to the Side', 'Open in VS Code'].includes(i.label)));
            }}
          />
        )}
      </div>
      <form
        className="mc-send"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={a.status === 'dormant' ? `Send to ${a.name} (resumes it)` : `Send to ${a.name}`}
          disabled={a.status === 'live_elsewhere'}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              if (text) setText('');
              else onClose();
            }
          }}
        />
        <button type="submit" className="btn primary" disabled={!text.trim() || busy}>
          {busy ? <Spinner size={10} /> : <Icon name="send" size={12} />} Send
        </button>
      </form>
      {a.projectId && !mobile && (
        <button type="button" className="link small mc-new" onClick={() => openNewForm({ spaceId: a.spaceId, projectId: a.projectId })}>
          New chat in {projectTitle(space, a.projectId)}
        </button>
      )}
    </aside>
  );
}
