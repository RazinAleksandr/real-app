// The Map's Team view: one lead chat and every piece of work it gave out, in the order a person needs them (what waits
// for you first, what nobody touched for a day behind one row), each with its time line: when the lead asked, when the
// chat reported, what goes on now. Rows and lead chats keep their places while it is open (`settle`).
import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../icons.jsx';
import { cx, relTime, projectTitle, spaceAccent, stateOf } from '../../lib.js';
import { openAgent, openContextMenu } from '../../state.js';
import { agentMenuItems } from '../../menus.js';
import { StatusDot } from '../common.jsx';
import { GROUPS, GROUP_LABEL, groupOf, teamSummary, lastOf, settle, idsOf } from './team.js';
import { Pulse } from './TeamLines.jsx';

const TRUNK = 22; // x of the trunk, and how far its branches reach
const REACH = 44;
const HEAD_H = 30;
const MIN = 60000;
const HOUR = 60 * MIN;
const TEAMS = 8; // lead chats beyond these fold into one button
const TICKS = [[10 * MIN, '10m'], [HOUR, '1h'], [3 * HOUR, '3h'], [12 * HOUR, '12h'], [48 * HOUR, '2d'], [168 * HOUR, '1w']];

// teams: map/team.js; lead: the one the person picked (null: the first one when the view opened)
export function TeamView({ teams, lead, setLead, agents, spaces, theme, picked, setPicked, pulses, small, mobile, visible }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(1000);
  const [older, setOlder] = useState({}); // lead id -> whether its old chats show
  const kept = useRef({}); // the order on the screen: { teams, lead, rows }
  const first = useRef(null);
  const [allTeams, setAllTeams] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { // the times on the rows stay fresh
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setNow(Date.now()), [teams]);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (!visible) kept.current = {}; }, [visible]); // back on the Map tab: a fresh order
  // the lead chats: first the teams where someone waits or works, then by their last activity
  const list = useMemo(() => {
    const groups = settle([...teams.values()], {
      id: (t) => t.lead,
      group: (t) => (t.counts.needs || t.counts.working || ['needs_input', 'working'].includes(byId(agents, t.lead)?.status) ? 'now' : 'rest'),
      time: (t) => Math.max(byId(agents, t.lead)?.lastActive || 0, ...t.helpers.map(lastOf)),
    }, kept.current.teams);
    kept.current.teams = idsOf(groups, (t) => t.lead);
    return [...(groups.get('now') || []), ...(groups.get('rest') || [])];
  }, [teams, agents]);
  if (!teams.has(first.current)) first.current = list[0].lead;
  const team = teams.get(lead) || teams.get(first.current);
  const boss = team && agents.find((a) => a.id === team.lead);
  const compact = width - (picked && !small ? 340 : 0) < 760;
  const rowH = compact ? 48 : 34;
  const mid = compact ? 15 : rowH / 2; // where a branch meets its row: the status dot

  // rows with their y, so the tree is plain geometry
  const { items, height, open } = useMemo(() => {
    const groups = settle(team.helpers, { id: (h) => h.id, group: (h) => groupOf(h, now), time: lastOf }, kept.current.lead === team.lead ? kept.current.rows : null);
    Object.assign(kept.current, { lead: team.lead, rows: idsOf(groups, (h) => h.id) });
    // old chats show at once when the team had nothing else: one folded row would be an empty screen
    const alone = (kept.current.alone ||= {});
    alone[team.lead] ??= groups.size === 1 && groups.has('older');
    const open = older[team.lead] ?? alone[team.lead];
    const out = [];
    let y = 10;
    for (const g of GROUPS) {
      const work = groups.get(g);
      if (!work) continue;
      if (g === 'older') {
        out.push({ older: work.length, y });
        y += rowH;
      } else {
        out.push({ head: g, n: work.length, y });
        y += HEAD_H;
      }
      for (const h of g === 'older' && !open ? [] : work) {
        out.push({ h, y });
        y += rowH;
      }
      y += 8;
    }
    return { items: out, height: y, open };
  }, [team, older, rowH, now, visible]);

  const rows = items.filter((i) => i.h || i.older);
  const oldest = Math.min(now, ...items.filter((i) => i.h).map(({ h }) => Math.min(h.asked || now, h.replied || now, h.agent.lastActive || now)));
  const span = Math.max(30 * MIN, now - oldest);
  // recent minutes get more room than old days
  const at = (t) => 100 * (1 - Math.log1p(Math.max(0, now - t) / (8 * MIN)) / Math.log1p(span / (8 * MIN)));
  const branch = (y) => `M${TRUNK} 0V${y - 8}Q${TRUNK} ${y} ${TRUNK + 8} ${y}H${REACH}`;
  const move = (e) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const rows = [...ref.current.querySelectorAll('.tv-lead, .tv-row')];
    rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(document.activeElement) + d))]?.focus();
  };
  return (
    <div className={cx('team-view', compact && 'compact', mobile && 'phone', picked && !small && 'with-card')} ref={ref} onKeyDown={move}>
      {list.length > 1 && (
        <div className="tv-teams" role="tablist" aria-label="Lead chat">
          {(allTeams ? list : list.filter((t, i) => i < TEAMS || t === team)).map((t) => (
            <button key={t.lead} type="button" role="tab" aria-selected={t === team} className={cx('chip', t === team && 'on')} onClick={() => setLead(t.lead)}>
              {agents.find((a) => a.id === t.lead)?.name} <span className="muted">{t.helpers.length}</span>
            </button>
          ))}
          {!allTeams && list.length > TEAMS && <button type="button" className="link small" onClick={() => setAllTeams(true)}>Show all {list.length}</button>}
        </div>
      )}
      <button
        type="button"
        className={cx('tv-lead', picked === boss.id && 'picked')}
        onClick={() => setPicked(boss.id)}
        onDoubleClick={() => openAgent(boss.id)}
        onContextMenu={(e) => { e.preventDefault(); openContextMenu(e.clientX, e.clientY, agentMenuItems(boss)); }}
      >
        <StatusDot agent={boss} />
        <span className="tv-lead-name">{boss.name}</span>
        <span className="tv-lead-sum">{team.helpers.length} {team.helpers.length === 1 ? 'chat' : 'chats'} · {teamSummary(team.counts)}</span>
        {boss.lastReply && !compact && <span className="tv-lead-says">{boss.lastReply}</span>}
      </button>
      <div className="tv-body" style={{ height }}>
        <svg className="tv-tree" width={REACH + 4} height={height} aria-hidden="true">
          {rows.length > 0 && <path className="tl-line" d={`M${TRUNK} 0V${rows[rows.length - 1].y + mid - 8}`} />}
          {rows.map((r) => <path key={r.h?.id || 'older'} className="tl-line" d={`M${TRUNK} ${r.y + mid - 8}Q${TRUNK} ${r.y + mid} ${TRUNK + 8} ${r.y + mid}H${REACH}`} />)}
          {pulses.map((p) => {
            const other = p.source === team.lead ? p.target : p.target === team.lead ? p.source : null;
            const r = other && rows.find((i) => i.h?.id === other);
            if (!r) return null;
            const y = r.y + mid;
            const back = p.source === other;
            return <Pulse key={p.key} d={back ? `M${REACH} ${y}H${TRUNK + 8}Q${TRUNK} ${y} ${TRUNK} ${y - 8}V0` : branch(y)} length={y + REACH - TRUNK - 3} />;
          })}
        </svg>
        {!compact && (
          <div className="tv-axis" aria-hidden="true">
            {TICKS.filter(([t]) => t < span * 0.9).map(([t, l], i, ticks) => {
              const x = at(now - t);
              const next = ticks[i - 1] ? at(now - ticks[i - 1][0]) : 100;
              return next - x < 11 ? null : <i key={l} style={{ left: `${x}%` }}><b>{l}</b></i>;
            })}
            <i className="now" style={{ left: '100%' }}><b>now</b></i>
          </div>
        )}
        {items.map((i) =>
          i.head ? (
            <div key={i.head} className={cx('tv-head', i.head)} style={{ top: i.y }}>{GROUP_LABEL[i.head]} <span>{i.n}</span></div>
          ) : i.older ? (
            <button key="older" type="button" className="tv-row tv-more" aria-expanded={open} style={{ top: i.y, height: rowH }} onClick={() => setOlder({ ...older, [team.lead]: !open })}>
              {open ? 'Show fewer' : `Show ${i.older} older`}
            </button>
          ) : (
            <Row key={i.h.id} h={i.h} y={i.y} height={rowH} at={at} now={now} spaces={spaces} theme={theme} compact={compact} picked={picked === i.h.id} setPicked={setPicked} />
          ),
        )}
      </div>
    </div>
  );
}

const byId = (agents, id) => agents.find((a) => a.id === id);

function when(h, now) {
  const t = (x) => relTime(x, now) || 'now';
  if (h.work === 'needs') return `waits ${t(h.agent.lastActive)}`;
  if (h.work === 'working') return h.asked ? `for ${t(h.asked)}` : 'working';
  if (h.work === 'quiet') return `silent ${t(h.agent.lastActive)}`;
  return `${t(h.work === 'reported' ? h.replied : lastOf(h))} ago`.replace('now ago', 'just now');
}

function Row({ h, y, height, at, now, spaces, theme, compact, picked, setPicked }) {
  const a = h.agent;
  const space = spaces.find((s) => s.id === a.spaceId);
  const says = (h.work === 'needs' || h.work === 'reported' || h.work === 'quiet') && a.lastReply ? a.lastReply : a.lastPrompt;
  const end = h.work === 'reported' ? h.replied : a.lastActive || now;
  const start = h.asked || a.lastActive || now;
  return (
    <button
      type="button"
      className={cx('tv-row', h.work, picked && 'picked')}
      style={{ top: y, height }}
      onClick={() => setPicked(a.id)}
      onDoubleClick={() => openAgent(a.id)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openAgent(a.id); } }}
      onContextMenu={(e) => { e.preventDefault(); openContextMenu(e.clientX, e.clientY, agentMenuItems(a)); }}
    >
      <StatusDot state={stateOf(a)} />
      <span className="tv-name">{a.name}</span>
      <span className="tv-place" style={{ '--accent': spaceAccent(spaces, a.spaceId, theme) }}>{a.projectId ? projectTitle(space, a.projectId) : space?.title}</span>
      <span className="tv-says">{says}</span>
      {!compact && (
        <span className="tv-time" aria-hidden="true">
          {h.work === 'working' ? <Bar from={at(start)} to={100} kind="working" /> : <Bar from={at(start)} to={at(end)} kind="past" />}
          {h.work === 'needs' && <Bar from={at(end)} to={100} kind="needs" />}
          {h.work === 'quiet' && <Bar from={at(end)} to={100} kind="silent" />}
          {h.asked && <i className="tv-ask" style={{ left: `${at(h.asked)}%` }} />}
          {h.work === 'reported' && <Tick x={at(h.replied)} />}
          {h.work === 'failed' && <i className="tv-fail" style={{ left: `${at(end)}%` }} />}
        </span>
      )}
      <span className="tv-when">{when(h, now)}</span>
    </button>
  );
}
const Bar = ({ from, to, kind }) => <i className={`tv-bar ${kind}`} style={{ left: `${from}%`, width: `${Math.max(0.6, to - from)}%` }} />;
const Tick = ({ x }) => <i className="tv-tick" style={{ left: `${x}%` }}><Icon name="check" size={9} /></i>;
