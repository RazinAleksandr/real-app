// Getting started on screen, in two views of one record (tour.js):
// - the tour: a spotlight on the real control of the next step and a card beside it; doing the thing checks it off.
//   The dim never blocks: a click outside, Esc or Skip Tour hands over to the checklist;
// - the checklist "Get started" in the corner: every step with N of 5, the next one with its button. It stays until
//   every step is done or it is closed with ×.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, getState, realSpaces, openSignIn, openNewSpace, openNewForm, newAgentHere, openMapAt, openPalette, activeTabKey, listShown } from '../state.js';
import { appHost, paletteShortcutName, shortcutKeys } from '../app.js';
import { MOD, cx, spaceAccount, isSignedOut, projectTitle, AGENT_KINDS } from '../lib.js';
import {
  useTour, getTour, initTour, markStep, nextStep, leaveTour, finished, showTour, closeChecklist, foldChecklist, PALETTE_STORAGE_KEY,
  DESKTOP_STEPS, MOBILE_STEPS, OPTIONAL_STEPS,
} from '../tour.js';
import { useHelpOpen } from './Guide.jsx';
import { openNewSpaceScreen } from './MobileCreate.jsx';

const PAD = 6; // the spotlight's margin around its target
const GAP = 14; // between the spotlight and the card

const Keys = ({ keys }) => keys.map((k) => <kbd key={k} className="tour-kbd">{k}</kbd>);
const Dot = ({ kind }) => <i className="tour-dot" style={{ background: `var(--status-${kind})` }} />;

// ---- where each step points ------------------------------------------------------------------------------------

const rectOf = (els) => {
  const rs = els.filter(Boolean).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (!rs.length) return null;
  const x = Math.min(...rs.map((r) => r.left));
  const y = Math.min(...rs.map((r) => r.top));
  return { x, y, w: Math.max(...rs.map((r) => r.right)) - x, h: Math.max(...rs.map((r) => r.bottom)) - y };
};
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// The project rows of the sidebar and their chats, down to the General section; in the mobile layout's list, the
// projects of the Space on screen.
function projectRows() {
  const list = $$('.s-list .m-fold[data-section="active"] .m-project-head, .s-list .m-fold[data-section="older"] .m-project-head');
  if (list.length) return list;
  const rows = $$('.tree .row');
  const first = rows.findIndex((r) => r.classList.contains('row-project'));
  if (first < 0) return [];
  const general = rows.findIndex((r, i) => i > first && r.classList.contains('row-section'));
  return rows.slice(first, general < 0 ? undefined : general);
}

// On the phone: what each step points at.
function mobileTarget(step) {
  if (step === 'space') return $('.m-new-space');
  if (step === 'chat') return $('.m-new-chat-row') || $('.m-project-row') || $('.m-space-row');
  if (step === 'map') return $('.m-tab[data-tab="map"]');
  return null;
}

// A long Home can hold the phone's target below the tab bar: it is scrolled into view (once a step, so the list can
// still be scrolled). False while there is no target yet.
function bringIntoView(step) {
  const el = mobileTarget(step);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  const bottom = $('.m-tabbar')?.getBoundingClientRect().top ?? window.innerHeight;
  if (el.closest('.m-scroll') && (r.top < 0 || r.bottom > bottom)) el.scrollIntoView({ block: 'center' });
  return true;
}

function target(step, st) {
  if (st.isMobile) return rectOf([mobileTarget(step)]);
  if (step === 'space') return rectOf([$('.ns-dialog')]) || rectOf([$('.start-actions')]) || rectOf([$('.ab-add')]) || rectOf([$('.s-list .m-new-space')]);
  if (step === 'project' || (step === 'chat' && !st.newForm)) return rectOf(projectRows()) || rectOf([$('.tree .row-add')]) || rectOf([$('.s-list .m-compose')]);
  if (step === 'chat') return rectOf([$('.new-form')]);
  if (step === 'map') return rectOf([$('.ab-map')]);
  if (step === 'palette') return rectOf([$('.command-center')]);
  return null;
}

// The Space the steps are about: the one on screen.
const currentSpace = (st) => realSpaces(st).find((s) => s.id === (st.isMobile ? st.mobile.spaceId || st.selectedSpaceId : st.selectedSpaceId)) || realSpaces(st)[0];

// Only prompt for sign-in when no installed agent can start a chat.
function signInFirst(space) {
  const claude = spaceAccount(space, 'claude');
  const ready = AGENT_KINDS.some(k => {
    const a = spaceAccount(space, k);
    return a && !isSignedOut(a) && a.problem !== 'not_installed';
  });
  return isSignedOut(claude) && !ready ? claude : null;
}

// ---- what each step says ---------------------------------------------------------------------------------------

// The checklist's line per step: the action, what it teaches, and its button.
function listItem(step, st) {
  const mobile = st.isMobile;
  const space = currentSpace(st);
  if (step === 'space') {
    return { title: 'Pick the folder you work in', line: 'It becomes a Space. The folders inside it are its projects.', button: ['New Space…', () => (mobile ? openNewSpaceScreen() : openNewSpace())] };
  }
  if (step === 'project') {
    return { title: 'Start a chat in a project', line: 'Each folder in a Space is a project. Its chats run in that folder.', button: ['New Chat', newAgentHere] };
  }
  if (step === 'chat') {
    const out = signInFirst(space);
    const newChat = () => (mobile && space ? openNewForm({ spaceId: space.id, projectId: null }) : newAgentHere());
    return {
      title: 'Give an agent its first task',
      line: 'Start a session with Claude Code, Codex or another coding agent.',
      button: out ? ['Sign In…', () => openSignIn(space.id, out.id)] : ['New Chat', newChat],
    };
  }
  if (step === 'map') return { title: 'See who needs you', line: 'Blue works, amber waits for you, green is open.', button: ['Open Map', () => openMapAt()] };
  return { title: appHost() === 'mac' ? `${paletteShortcutName(st)} from any app` : `${MOD}K anywhere in Real`, line: 'Type a task: Real opens the right chat with it.', button: ['Try It', () => openPalette()] };
}

// The tour card per step.
function cardContent(step, st) {
  const space = currentSpace(st);
  const mobile = st.isMobile;
  if (step === 'space') {
    if (st.spaceDialog) return { kicker: 'Space', title: 'Create the Space', body: <p>Check the folder and the name, then create it. Chats that already ran in that folder move in.</p> };
    return {
      kicker: 'Space',
      title: 'Pick the folder you work in',
      body: (
        <>
          <p>It becomes a Space: one area of work, like <code>~/work/acme</code>. The folders inside it are its projects.</p>
          {!mobile && $$('.start-actions .ns-sugg').length > 0 && <p>Your chats already ran in the folders listed here.</p>}
        </>
      ),
      hint: mobile ? 'Tap + next to Spaces.' : 'The tour goes on when you do it.',
    };
  }
  const out = signInFirst(space);
  const signIn = out ? { label: 'Sign In…', run: () => openSignIn(space.id, out.id) } : null;
  if (step === 'project' || (step === 'chat' && !st.newForm)) {
    if (mobile) {
      return {
        kicker: 'Chat',
        title: 'Start a chat',
        body: <p>Open a project and tap New chat. Pick a coding agent and write the first task.</p>,
        action: signIn,
      };
    }
    const names = (space?.projects || []).filter((p) => p.id).map((p) => projectTitle(space, p.id)).slice(0, 3);
    return {
      kicker: 'Project',
      title: names.length ? 'Start a chat in a project' : 'Start a chat',
      body: names.length
        ? <p>Each folder in {space.title} is a project: {names.map((n, i) => <span key={n}>{i ? ', ' : ''}<b>{n}</b></span>)}. A chat started in one runs in its folder.</p>
        : <p>{space?.title || 'This Space'} has no folders inside yet, so its chats run in the Space itself.</p>,
      hint: <>{names.length ? <>Click <b>+</b> on a project, or </> : <>Click New chat, or </>}<Keys keys={[MOD, 'N']} /></>,
    };
  }
  if (step === 'chat') {
    return {
      kicker: 'Chat',
      title: out ? 'Sign in, then give it a task' : 'Give an agent its first task',
      body: (
        <>
          <p>Pick a coding agent (Claude Code, Codex, Antigravity, Qwen Code, Kimi Code, OpenCode) and write what to do. The chat opens the agent’s own session in that folder.</p>
          {out && <p>Claude Code is not signed in for {space?.title || 'this Space'} yet.</p>}
        </>
      ),
      action: signIn,
      hint: <>Create, or <Keys keys={[MOD, '↩']} /></>,
    };
  }
  if (step === 'map') {
    return {
      kicker: 'Who needs you',
      title: 'See every chat and its state',
      body: (
        <>
          <p className="tour-legend"><span><Dot kind="working" />working</span><span><Dot kind="needs" />waits for you</span><span><Dot kind="open" />open</span></p>
          <p>When a chat needs an answer, it turns amber and Real tells you.</p>
        </>
      ),
      hint: mobile ? 'Tap Map.' : <>Open the Map: <Keys keys={[MOD, 'G']} /></>,
    };
  }
  const app = appHost() === 'mac'; // its panel over any app, on the shortcut the user set (⌥Space unless changed)
  const name = paletteShortcutName(st);
  return {
    kicker: 'Anywhere',
    title: app ? `${name} from any app` : `${MOD}K anywhere in Real`,
    body: <p>Type a task: Real opens the right chat with your text in it. Or ask “who needs me?”</p>,
    hint: <>Try it now: <Keys keys={app ? shortcutKeys(name) : [MOD, 'K']} /></>,
  };
}

// ---- where the card goes ---------------------------------------------------------------------------------------

function place(spot, card, mobile) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const { width: cw, height: ch } = card;
  const clampY = (y) => Math.max(8, Math.min(y, vh - ch - 8));
  const clampX = (x) => Math.max(8, Math.min(x, vw - cw - 8));
  if (!spot) return { left: (vw - cw) / 2, top: Math.max(56, vh * 0.18), side: 'none' };
  const s = { x: spot.x - PAD, y: spot.y - PAD, w: spot.w + PAD * 2, h: spot.h + PAD * 2 };
  const midY = s.y + Math.min(s.h / 2, 90);
  for (const side of mobile ? ['below', 'above'] : ['right', 'left', 'below', 'above']) {
    if (side === 'right' && s.x + s.w + GAP + cw <= vw - 8) return { left: s.x + s.w + GAP, top: clampY(midY - 36), side, arrow: midY - clampY(midY - 36) };
    if (side === 'left' && s.x - GAP - cw >= 8) return { left: s.x - GAP - cw, top: clampY(midY - 36), side, arrow: midY - clampY(midY - 36) };
    const left = clampX(s.x + s.w / 2 - cw / 2);
    const arrow = Math.max(18, Math.min(s.x + Math.min(s.w / 2, 60) - left, cw - 18));
    if (side === 'below' && s.y + s.h + GAP + ch <= vh - 8) return { left, top: s.y + s.h + GAP, side, arrow };
    if (side === 'above' && s.y - GAP - ch >= 8) return { left, top: s.y - GAP - ch, side, arrow };
  }
  return { left: clampX(s.x + s.w + GAP), top: clampY(s.y), side: 'none' };
}

// The spotlight with its margin, kept inside the window so a full-width row keeps its sides.
function inside(spot) {
  const left = Math.max(3, spot.x - PAD);
  const top = Math.max(3, spot.y - PAD);
  const right = Math.min(window.innerWidth - 3, spot.x + spot.w + PAD);
  const bottom = Math.min(window.innerHeight - 3, spot.y + spot.h + PAD);
  return { left, top, width: right - left, height: bottom - top };
}

const sameRect = (a, b) => (!a && !b) || (a && b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5);

// Something else has the screen (a dialog, a menu, the palette): the tour and the checklist wait.
function covered(st, step, helpOpen) {
  if (helpOpen || st.signIn || st.accountDialog || st.dialog || st.quickPick || st.contextMenu || st.fileView || st.whatsNew) return true;
  if (st.palette && step !== 'palette') return true;
  if (st.spaceDialog && step !== 'space') return true;
  // the phone's New Space and New chat are screens of their own, as is a narrow window's chat: they speak for themselves
  if (st.isMobile && (st.mobile.newSpace || st.newForm || st.mobile.screen === 'agent')) return true;
  if (st.narrow && (st.newForm || (/^(agent|draft):/.test(activeTabKey(st) || '') && !listShown(st)))) return true;
  return false;
}

// ---- the two views ---------------------------------------------------------------------------------------------

export default function Tour() {
  const rec = useTour();
  const boot = useApp((s) => s.boot);
  const fixtures = useApp((s) => s.fixtures);
  const isMobile = useApp((s) => s.isMobile);
  const spaceCount = useApp((s) => realSpaces(s).length);
  const mapOn = useApp((s) => (s.isMobile ? s.mobile.screen === 'map' : s.groups.some((g) => g.active === 'map')));
  // re-render on everything the steps look at
  useApp((s) => s.spaceDialog);
  useApp((s) => s.newForm);
  useApp((s) => s.mobile);
  useApp((s) => s.selectedSpaceId);
  useApp((s) => s.signIn);
  useApp((s) => s.palette);
  useApp((s) => s.quickPick);
  useApp((s) => s.contextMenu);
  useApp((s) => s.accountDialog);
  useApp((s) => s.dialog);
  useApp((s) => s.fileView);
  useApp((s) => s.whatsNew);
  useApp((s) => s.sidebarVisible);
  useApp((s) => s.spaces);
  useApp((s) => s.accounts);
  const agentCount = useApp((s) => s.agents.length);
  const groups = useApp((s) => s.groups);
  const helpOpen = useHelpOpen();
  const st = getState();

  // Read (or start) the record once after the first load.
  const started = useRef(false);
  useEffect(() => {
    if (boot !== 'ready' || started.current) return;
    started.current = true;
    initTour({ fixtures, hasSpaces: spaceCount > 0 });
  }, [boot, fixtures, spaceCount]);

  // With the palette's shortcut turned off (Real.app, Settings) its optional step is left out.
  const paletteOff = useApp((s) => s.paletteShortcut)?.state === 'off';
  const steps = isMobile ? MOBILE_STEPS : paletteOff ? DESKTOP_STEPS.filter((x) => x !== 'palette') : DESKTOP_STEPS;
  // Steps known from the state itself; the rest are marked where they happen (state.js).
  // The tour ends once its steps are done. The list goes when its last step gets done while it is on screen, not
  // when Show Checklist opens it with the steps done already: then it stays until ×.
  const before = useRef(null); // the view and whether it was finished, at the last render
  useEffect(() => {
    if (!started.current) return;
    if (spaceCount > 0) markStep('space', steps);
    if (mapOn) markStep('map', steps);
    const { view } = getTour();
    const now = finished(steps);
    const listGotDone = view === 'list' && before.current?.view === 'list' && !before.current.finished;
    if (now && (view === 'tour' || listGotDone)) leaveTour(steps);
    before.current = { view: getTour().view, finished: finished(steps) };
  });
  // The ⌥Space panel is another page: it says it was shown through storage.
  useEffect(() => {
    const onStorage = (e) => e.key === PALETTE_STORAGE_KEY && markStep('palette');
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  if (boot !== 'ready') return null;
  const step = nextStep(steps); // null when every step is done: the list shows them all checked off
  if (rec.view === 'tour' && step) return <Spotlight step={step} steps={steps} st={st} helpOpen={helpOpen} deps={[agentCount, groups]} />;
  // the list waits while New Space or New chat is open: they are the step, and the form opens where the list sits
  if (rec.view === 'list' && !st.spaceDialog && !st.newForm && !covered(st, step, helpOpen)) return <Checklist step={step} steps={steps} rec={rec} st={st} />;
  return null;
}

function Spotlight({ step, steps, st, helpOpen, deps }) {
  const isMobile = st.isMobile;
  const small = isMobile || st.narrow; // no room at the sides of anything
  const hidden = covered(st, step, helpOpen);

  // Follow the target as the layout moves (a form opening, a list growing, the window resizing).
  const [spot, setSpot] = useState(null);
  const brought = useRef(null); // the phone's step whose target was scrolled into view
  useEffect(() => {
    if (hidden) return undefined;
    const measure = () => {
      if (isMobile && brought.current !== step && bringIntoView(step)) brought.current = step;
      setSpot((old) => {
        const r = target(step, getState());
        return sameRect(old, r) ? old : r;
      });
    };
    measure();
    const t = setInterval(measure, 120);
    window.addEventListener('resize', measure);
    return () => {
      clearInterval(t);
      window.removeEventListener('resize', measure);
    };
  }, [hidden, step, isMobile, ...deps]);

  // The card's place needs its size: measured after it renders, before it is painted.
  const card = useRef(null);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (hidden || !card.current) return;
    const r = card.current.getBoundingClientRect();
    const p = place(spot, { width: r.width, height: r.height }, small);
    setPos((old) => (old && old.left === p.left && old.top === p.top && old.side === p.side && old.arrow === p.arrow ? old : p));
  });

  // A click outside the spotlight and the card, or Esc when nothing else wants it: the checklist takes over.
  useEffect(() => {
    if (hidden) return undefined;
    const onDown = (e) => {
      if (e.target.closest?.('.tour-card, .toast, .toasts')) return;
      const r = target(step, getState());
      if (r && e.clientX >= r.x - PAD && e.clientX <= r.x + r.w + PAD && e.clientY >= r.y - PAD && e.clientY <= r.y + r.h + PAD) return;
      if (step === 'space' && e.target.closest?.('.ns-dialog')) return;
      leaveTour(steps);
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      const s = getState();
      if (s.spaceDialog || s.newForm || s.palette || s.quickPick || s.contextMenu || s.signIn || s.dialog || s.accountDialog || s.fileView) return;
      if (s.isMobile && s.mobile.newSpace) return;
      // Esc in a chat's terminal or a field is for them
      const el = document.activeElement;
      if (el && (el.closest?.('.xterm') || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      leaveTour(steps);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [hidden, step]);

  if (hidden) return null;
  const c = cardContent(step, st);
  const optional = OPTIONAL_STEPS.has(step);
  const done = getTour().done;
  return (
    <>
      {spot && !(step === 'space' && st.spaceDialog) && <div className="tour-spot" aria-hidden="true" style={inside(spot)} />}
      <div
        ref={card}
        key={step}
        className={cx('tour-card', small && 'mobile', pos ? `side-${pos.side}` : 'measuring')}
        role="dialog"
        aria-label={`Tour: ${c.title}`}
        style={pos ? { left: pos.left, top: pos.top, '--arrow': `${pos.arrow || 0}px` } : undefined}
      >
        {pos && pos.side !== 'none' && <span className="tour-arrow" aria-hidden="true" />}
        <div className="tour-top">
          <span className="tour-kicker">{c.kicker}</span>
          <span className="tour-count">{`${steps.indexOf(step) + 1} of ${steps.length}`}{optional && ' · optional'}</span>
        </div>
        <h4 className="tour-title">{c.title}</h4>
        <div className="tour-body">{c.body}</div>
        {c.action && <button type="button" className="btn primary tour-action" onClick={c.action.run}>{c.action.label}</button>}
        {c.hint && <div className="tour-hint">{c.hint}</div>}
        <div className="tour-foot">
          <span className="tour-segs" aria-hidden="true">
            {steps.map((s) => <i key={s} className={cx((done.includes(s) || s === step) && 'on')} />)}
          </span>
          <button type="button" className="tour-skip" onClick={() => leaveTour(steps)}>{optional ? 'Done' : 'Skip Tour'}</button>
        </div>
      </div>
    </>
  );
}

// On the Mac the list sits at the foot of the sidebar (or of the mobile layout's list), where it covers no chat's terminal and no card of the start
// screen; with the sidebar hidden, next to the activity bar.
function useDock(mobile) {
  const [dock, setDock] = useState(null);
  useEffect(() => {
    if (mobile) return undefined;
    const measure = () => {
      const side = $('.sidebar, .s-list')?.getBoundingClientRect();
      const bar = $('.activity-bar')?.getBoundingClientRect();
      const d = side && side.width >= 240 ? { left: side.left + 8, width: side.width - 16 } : { left: (bar?.right || 0) + 8, width: 280 };
      setDock((old) => (old && old.left === d.left && old.width === d.width ? old : d));
    };
    measure();
    const t = setInterval(measure, 300);
    window.addEventListener('resize', measure);
    return () => {
      clearInterval(t);
      window.removeEventListener('resize', measure);
    };
  }, [mobile]);
  return mobile ? undefined : dock || { visibility: 'hidden' };
}

function Checklist({ step, steps, rec, st }) {
  const n = steps.filter((s) => rec.done.includes(s)).length;
  const small = st.isMobile || st.narrow;
  const dock = useDock(small);
  return (
    <section className={cx('gs', small && 'mobile', rec.collapsed && 'collapsed')} style={dock} aria-label="Get started">
      <div className="gs-head">
        <button type="button" className="gs-fold" onClick={() => foldChecklist(!rec.collapsed)} aria-expanded={!rec.collapsed} title={rec.collapsed ? 'Show the steps' : 'Fold the list'}>
          <span className="gs-title">Get started</span>
          <span className="gs-count">{n} of {steps.length}</span>
          <Icon name="chevronDown" size={12} className="gs-chev" />
        </button>
        <button type="button" className="gs-close" onClick={closeChecklist} title="Close the list. How Real works has it again." aria-label="Close the list">
          <Icon name="close" size={12} />
        </button>
      </div>
      <div className="gs-bar"><i style={{ width: `${(n / steps.length) * 100}%` }} /></div>
      {!rec.collapsed && (
        <ol className="gs-list">
          {steps.map((s) => {
            const it = listItem(s, st);
            const done = rec.done.includes(s);
            const cur = s === step;
            return (
              <li key={s} className={cx(done && 'done', cur && 'cur')} data-step={s}>
                <span className="gs-mark">{done && <Icon name="check" size={10} />}</span>
                <span className="gs-text">
                  <span className="gs-step">
                    {it.title}
                    {OPTIONAL_STEPS.has(s) && <span className="gs-opt">optional</span>}
                  </span>
                  {cur && (
                    <>
                      <span className="gs-line">{it.line}</span>
                      <span className="gs-acts">
                        <button type="button" className="btn primary gs-do" onClick={it.button[1]}>{it.button[0]}</button>
                        <button type="button" className="gs-show" onClick={showTour}>Show Me</button>
                      </span>
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
