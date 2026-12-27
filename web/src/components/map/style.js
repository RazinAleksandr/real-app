// Cytoscape stylesheet and colours for the Map. Colours come from the CSS theme variables.
//   node.region        Space / project / General areas (plain nodes sized by the layout)
//   node.hub           the Space root anchor in the General header
//   node.chat.chip     a recent chat: a label chip (name left, age right); its status dot is a companion node
//   node.chat.dot      an older chat: just its status dot
//   node.sdot          status dot (older chat, or a chip's companion): open · working · needs · failed · off
//   node.age           a chip's age label (companion, no events)
import { CHIP_W, CHIP_H, DOT_W } from './layout.js';

const SYS_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

export function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return {
    working: v('--status-working'),
    needs: v('--status-needs'),
    idle: v('--status-idle'),
    failed: v('--status-failed'),
    open: v('--status-open'),
    off: v('--status-off'),
    fg: v('--fg'),
    fgStrong: v('--fg-strong'),
    fgMuted: v('--fg-muted'),
    fgFaint: v('--fg-faint'),
    bg: v('--bg-editor'),
    edge: v('--graph-edge'),
    proactive: v('--proactive'),
  };
}

// state from lib.stateOf()
export function stateColor(state, c) {
  switch (state) {
    case 'working':
      return c.working;
    case 'needs_input':
      return c.needs;
    case 'failed':
      return c.failed;
    case 'open':
    case 'elsewhere':
      return c.open;
    default:
      return c.off;
  }
}

const svgUrl = (svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
const houseIcon = (color) =>
  svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="M2.5 7.6 8 2.8l5.5 4.8V13.5H9.8V10H6.2v3.5H2.5z" fill="none" stroke="${color}" stroke-width="1.4" stroke-linejoin="round"/></svg>`,
  );

export function buildStyle(theme) {
  const c = themeColors();
  const dark = theme !== 'light';
  return [
    {
      selector: 'node',
      style: { 'overlay-opacity': 0, 'border-width': 0, label: '', 'font-family': SYS_FONT, 'min-zoomed-font-size': 0 },
    },
    // ---- regions (plain nodes sized by the layout, drawn under everything)
    {
      selector: 'node.region',
      style: {
        shape: 'round-rectangle',
        'background-color': 'data(accent)',
        'border-color': 'data(accent)',
        'border-width': 1,
        'z-index': 1,
        events: 'yes',
        'transition-property': 'opacity, background-opacity',
        'transition-duration': 300,
      },
    },
    {
      selector: 'node.region.space',
      style: { 'corner-radius': 18, 'background-opacity': dark ? 0.045 : 0.06, 'border-opacity': dark ? 0.26 : 0.34, 'z-index': 1 },
    },
    {
      selector: 'node.region.project',
      style: { 'corner-radius': 10, 'background-opacity': dark ? 0.085 : 0.1, 'border-opacity': dark ? 0.18 : 0.24, 'z-index': 2 },
    },
    {
      selector: 'node.region.general',
      style: {
        'corner-radius': 10,
        'background-opacity': dark ? 0.025 : 0.035,
        'border-opacity': dark ? 0.38 : 0.45,
        'border-style': 'dashed',
        'z-index': 2,
      },
    },
    { selector: 'node.region.drop-target', style: { 'background-opacity': dark ? 0.22 : 0.24, 'border-width': 2, 'border-opacity': 0.9 } },
    { selector: 'node.region.faded', style: { opacity: 0.35 } },
    { selector: 'node.region.enter', style: { opacity: 0 } },
    // ---- Space root anchor (General header)
    {
      selector: 'node.hub',
      style: {
        shape: 'round-rectangle',
        'corner-radius': 3,
        width: 10,
        height: 10,
        'background-color': 'data(accent)',
        'background-opacity': 0.9,
        'z-index': 4,
        'transition-property': 'opacity',
        'transition-duration': 300,
      },
    },
    { selector: 'node.hub.faded', style: { opacity: 0.35 } },
    // ---- recent chats: chips
    {
      selector: 'node.chat.chip',
      style: {
        shape: 'round-rectangle',
        'corner-radius': 6,
        width: CHIP_W,
        height: CHIP_H,
        'background-color': c.fgStrong,
        'background-opacity': dark ? 0.06 : 0.055,
        'border-width': 1,
        'border-color': c.fgStrong,
        'border-opacity': dark ? 0.1 : 0.13,
        label: 'data(label)',
        color: c.fgStrong,
        'font-size': 11,
        'text-halign': 'right', // label starts at the node's right edge; the margin pulls it inside, left-aligned
        'text-valign': 'center',
        'text-margin-x': -(CHIP_W - 22),
        'z-index': 10,
        'transition-property': 'background-opacity, border-opacity, border-color, background-color, opacity, width, height',
        'transition-duration': 220,
      },
    },
    { selector: 'node.chat.chip[state = "off"]', style: { color: c.fg } },
    { selector: 'node.chat.chip[state = "working"]', style: { 'border-color': c.working, 'border-opacity': 0.5 } },
    {
      selector: 'node.chat.chip[state = "needs_input"]',
      style: { 'border-color': c.needs, 'border-opacity': 0.75, 'background-color': c.needs, 'background-opacity': dark ? 0.1 : 0.12 },
    },
    { selector: 'node.chat.chip[state = "failed"]', style: { 'border-color': c.failed, 'border-opacity': 0.5 } },
    // runs in the Space root: a small house at the chip's right edge
    {
      selector: 'node.chat.chip[?root]',
      style: {
        'background-image': houseIcon(c.fgMuted),
        'background-width': 10,
        'background-height': 10,
        'background-position-x': CHIP_W - 16,
        'background-position-y': '50%',
        'background-fit': 'none',
        'background-clip': 'none',
        'background-image-opacity': 0.8,
      },
    },
    {
      selector: 'node.age',
      style: {
        width: 1,
        height: 1,
        'background-opacity': 0,
        label: 'data(label)',
        color: c.fgMuted,
        'font-size': 10,
        'text-halign': 'left',
        'text-valign': 'center',
        events: 'no',
        'z-index': 11,
        'transition-property': 'opacity',
        'transition-duration': 220,
      },
    },
    // ---- status dots (older chats, and the dot inside each chip)
    {
      selector: 'node.sdot',
      style: {
        shape: 'ellipse',
        width: 'data(size)',
        height: 'data(size)',
        'background-color': 'data(color)',
        'background-opacity': 1,
        'z-index': 12,
        'transition-property': 'background-color, border-color, width, height, opacity',
        'transition-duration': 300,
      },
    },
    { selector: 'node.cdot', style: { events: 'no' } },
    {
      selector: 'node.sdot[state = "open"], node.sdot[state = "elsewhere"]',
      style: { 'underlay-color': c.open, 'underlay-opacity': dark ? 0.24 : 0.2, 'underlay-padding': 'data(halo)', 'underlay-shape': 'ellipse' },
    },
    { selector: 'node.sdot[state = "elsewhere"]', style: { 'outline-width': 1.2, 'outline-color': c.open, 'outline-offset': 1.8, 'outline-opacity': 0.95 } },
    {
      selector: 'node.sdot[state = "working"]',
      style: { 'underlay-color': c.working, 'underlay-opacity': 0.26, 'underlay-padding': 'data(halo)', 'underlay-shape': 'ellipse' },
    },
    {
      selector: 'node.sdot[state = "needs_input"]',
      style: { 'underlay-color': c.needs, 'underlay-opacity': 0.36, 'underlay-padding': 'data(halo)', 'underlay-shape': 'ellipse' },
    },
    { selector: 'node.sdot[state = "off"]', style: { 'background-opacity': 0, 'border-width': 'data(ring)', 'border-color': c.off, 'border-opacity': 0.95 } },
    // the shared blink clock flips this class (no per-node animation)
    { selector: 'node.sdot.bw[state = "working"], node.sdot.bn[state = "needs_input"]', style: { 'background-opacity': 0.22, 'underlay-opacity': 0.04 } },
    // older chats: recency fades them; a tiny name appears when zoomed in far enough
    {
      selector: 'node.chat.dot',
      style: {
        opacity: 'data(op)',
        label: 'data(name)',
        color: c.fgMuted,
        'font-size': 5.5,
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 1.5,
        'text-wrap': 'ellipsis',
        'text-max-width': DOT_W - 2,
      },
    },
    { selector: 'node.chat.dot.nolabel', style: { label: '' } },
    { selector: 'node.chat.chip.quiet, node.age.quiet', style: { label: '' } },
    { selector: 'node.enter', style: { opacity: 0 } },
    // ---- focus, search, hover, pick
    { selector: 'node.chat.faded, node.age.faded, node.cdot.faded', style: { opacity: 0.22 } },
    { selector: 'node.chat.away, node.age.away, node.cdot.away', style: { opacity: 0.3 } }, // not in the team in focus
    { selector: 'node.age.lead', style: { label: '' } }, // a lead's mark takes the age's place (TeamLines.jsx)
    { selector: 'node.chat.dim, node.age.dim, node.cdot.dim', style: { opacity: 0.1 } },
    { selector: 'node.chat.chip.match', style: { opacity: 1, 'border-color': c.fgStrong, 'border-opacity': 0.75 } },
    { selector: 'node.chat.dot.match', style: { opacity: 1, 'underlay-color': c.fgStrong, 'underlay-opacity': 0.2, 'underlay-padding': 5, 'underlay-shape': 'ellipse' } },
    { selector: 'node.chat.chip.hover', style: { opacity: 1, 'background-opacity': dark ? 0.12 : 0.1, 'border-opacity': 0.4, 'z-index': 20 } },
    {
      selector: 'node.chat.dot.hover',
      style: {
        opacity: 1,
        'z-index': 20,
        'underlay-color': c.fgStrong,
        'underlay-opacity': 0.16,
        'underlay-padding': 5,
        'underlay-shape': 'ellipse',
      },
    },
    // Proactive sent it a message: a thin violet ring, outside the status border (a picked chat's ring wins)
    { selector: 'node.chat.chip[?proactive]', style: { 'outline-width': 1.25, 'outline-color': c.proactive, 'outline-offset': 2, 'outline-opacity': 0.95 } },
    { selector: 'node.chat.dot[?proactive]', style: { 'outline-width': 1.25, 'outline-color': c.proactive, 'outline-offset': 2.5, 'outline-opacity': 0.95 } },
    { selector: 'node.chat.picked', style: { opacity: 1, 'z-index': 21, 'outline-width': 2, 'outline-color': c.fgStrong, 'outline-offset': 2.5, 'outline-opacity': 0.85 } },
    { selector: 'node.chat.grabbed, node.cdot.grabbed, node.age.grabbed', style: { 'z-index': 30, opacity: 1 } },
    // ---- edges
    {
      selector: 'edge',
      style: { 'overlay-opacity': 0, 'z-index': 6, 'curve-style': 'straight', width: 1, 'line-color': c.edge, events: 'no' },
    },
    {
      selector: 'edge.relation',
      style: {
        'curve-style': 'unbundled-bezier',
        'control-point-distances': [30],
        'control-point-weights': [0.5],
        'line-style': 'dashed',
        'line-dash-pattern': [5, 4],
        width: 1.2,
        'line-color': c.working,
        'line-opacity': dark ? 0.26 : 0.3, // faint: the lines cross chips; hover or pick a chat to light its own
        'target-arrow-shape': 'triangle',
        'target-arrow-color': c.working,
        'arrow-scale': 0.6,
      },
    },
    {
      selector: 'edge.branches',
      style: {
        'control-point-distances': [-42],
        'line-style': 'solid',
        'line-color': c.fgMuted,
        'target-arrow-color': c.fgMuted,
        'line-opacity': 0.65,
      },
    },
    {
      selector: 'edge.branches.up, edge.branches.down',
      style: { 'edge-distances': 'endpoints', 'source-endpoint': '-50% 0%', 'target-endpoint': '-50% 0%', 'control-point-distances': [-20] },
    },
    { selector: 'edge.branches.down', style: { 'control-point-distances': [20] } },
    { selector: 'edge.relation.faded, edge.relation.dim', style: { 'line-opacity': 0.1 } },
    { selector: 'edge.relation.lit, edge.relation.litp', style: { 'line-opacity': 0.95, width: 1.7, 'z-index': 15 } },
    {
      selector: 'edge.runs',
      style: { 'line-style': 'dotted', 'line-dash-pattern': [2, 3], width: 1.2, 'line-color': 'data(accent)', 'line-opacity': 0.75, 'z-index': 8 },
    },
  ];
}
