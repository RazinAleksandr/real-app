// The Map's team layer, an SVG over the canvas in world coordinates (MapView moves its group with the viewport):
// lines from a lead to its helpers, the mark on a lead's chip, small marks on helpers, and one short pulse along the
// line when a message really goes between two chats. Nothing here moves at rest.
import { useMemo } from 'react';
import { CHIP_W, CHIP_H } from './layout.js';
import { laneGrid, routesFrom, pathOf, lengthOf } from './routes.js';
import { WORK } from './team.js';

const W2 = CHIP_W / 2;
const H2 = CHIP_H / 2;
const BAR = ['reported', 'working', 'idle', 'quiet', 'failed', 'needs']; // the bar on a lead's chip reads as progress

export function Pulse({ d, length }) {
  const len = Math.min(26, length * 0.4);
  const ms = Math.round(Math.max(650, Math.min(1300, length * 1.5)));
  return (
    <g className="tl-pulse" style={{ '--len': length + len, '--ms': `${ms}ms` }}>
      <path className="tl-trail" d={d} />
      <path className="tl-spark" d={d} strokeDasharray={`${len} ${length * 2 + 60}`} strokeDashoffset={len} />
    </g>
  );
}

// teams: all; focus: the team whose lines show; aim: the chat pointed at or picked; branches: its [source, branch] pairs
export function TeamLines({ groupRef, model, scale, teams, focus, aim, branches, pulses }) {
  const grid = useMemo(() => laneGrid(model, scale), [model, scale]);
  const cache = useMemo(() => new Map(), [grid]);
  const slot = (id) => model.slots.get(model.regionOf.get(id))?.find((s) => s.id === id) || null;
  const routesOf = (t) => {
    const k = `${t.lead}:${t.helpers.map((h) => h.id).join()}`;
    if (!cache.has(k)) cache.set(k, routesFrom(grid, t.lead, t.helpers.map((h) => h.id)));
    return cache.get(k);
  };
  const routes = focus ? routesOf(focus) : null;
  const own = focus && aim !== focus.lead ? routes.get(aim) : null;
  return (
    <svg className="map-lines" aria-hidden="true">
      <defs>
        <marker id="tl-arrow" viewBox="0 0 6 6" refX="5.4" refY="3" markerWidth="5" markerHeight="5" orient="auto">
          <path className="tl-arrow" d="M0 .4 6 3 0 5.6Z" />
        </marker>
      </defs>
      <g ref={groupRef}>
        {routes && (
          <g key={focus.lead} className={own ? 'tl-team part' : 'tl-team'}>
            <g className="tl-all">
              {[...routes].map(([id, pts]) => <path key={id} className="tl-case" d={pathOf(pts)} />)}
              {[...routes].map(([id, pts]) => <path key={id} className="tl-line" data-from={focus.lead} data-to={id} d={pathOf(pts)} />)}
            </g>
            {own && <path className="tl-own" data-to={aim} d={pathOf(own)} />}
          </g>
        )}
        {branches.map(([from, to]) => {
          const pts = routesFrom(grid, from, [to]).get(to);
          return pts && <path key={`b${from}${to}`} className="tl-branch" data-from={from} data-to={to} d={pathOf(pts)} markerEnd="url(#tl-arrow)" />;
        })}
        {pulses.map((p) => {
          const t = teams.get(p.source)?.helpers.some((h) => h.id === p.target) ? teams.get(p.source) : teams.get(p.target);
          const back = t && t.lead !== p.source;
          const pts = t && routesOf(t).get(back ? p.source : p.target);
          if (!pts) return null;
          const way = back ? [...pts].reverse() : pts;
          return <Pulse key={p.key} d={pathOf(way)} length={lengthOf(way)} />;
        })}
        {[...teams.values()].map((t) => {
          const s = slot(t.lead);
          return s?.kind === 'chip' ? <LeadMark key={t.lead} slot={s} team={t} away={!!focus && focus.lead !== t.lead && !focus.helpers.some((h) => h.id === t.lead)} /> : null;
        })}
        {focus?.helpers.map((h) => {
          const s = slot(h.id);
          if (!s || (h.work !== 'reported' && h.work !== 'quiet')) return null;
          const at = s.kind === 'chip' ? [s.x + W2 - 3, s.y - H2 + 2] : [s.x + 11, s.y + 4]; // beside a dot: its line comes from above
          return (
            <g key={h.id} className={`tl-mark ${h.work}`} transform={`translate(${at[0]} ${at[1]})`}>
              <circle r="5.5" />
              {h.work === 'reported' ? <path d="M-2.4 .2 -.7 1.9 2.5 -1.7" /> : <path d="M-1.6 -1.2C-1.4 -3 1.7 -2.9 1.6 -1.1 1.5 .1 0 0 0 1.2M0 2.9V3" />}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

// The sign of a chat that leads others: one point that parts in two. The same on its chip and in the legend.
export const HubSign = () => (
  <>
    <path className="tl-hub" d="M6.4 7.5H9.6M13.4 4.2H11.4Q9.6 4.2 9.6 6V9Q9.6 10.8 11.4 10.8H13.4" />
    <circle className="tl-knob" cx="6" cy="7.5" r="1.7" />
    <circle className="tl-knob" cx="13.8" cy="4.2" r="1.3" />
    <circle className="tl-knob" cx="13.8" cy="10.8" r="1.3" />
  </>
);

function LeadMark({ slot: s, team, away }) {
  const n = String(team.helpers.length);
  const w = 23 + n.length * 6.2;
  const barW = CHIP_W - 14;
  let x = -barW / 2;
  return (
    <g className={away ? 'tl-lead away' : 'tl-lead'} style={{ transform: `translate(${s.x}px, ${s.y}px)` }}>
      <rect className="tl-frame" x={-W2} y={-H2} width={CHIP_W} height={CHIP_H} rx="6" />
      <g transform={`translate(${W2 - 20 - w} -7.5)`}>
        <rect className="tl-pill" width={w} height="15" rx="7.5" />
        <HubSign />
        <text x="18" y="11.1">{n}</text>
      </g>
      {BAR.filter((k) => WORK.includes(k) && team.counts[k]).map((k) => {
        const bw = (barW * team.counts[k]) / team.helpers.length;
        const r = <rect key={k} className={`tl-bar ${k}`} x={x} y={H2 - 3.4} width={Math.max(1, bw - 1.2)} height="2" rx="1" />;
        x += bw;
        return r;
      })}
    </g>
  );
}
