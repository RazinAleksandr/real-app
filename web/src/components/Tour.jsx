// Getting started on screen, in two views of one record (tour.js):
// - the tour: a spotlight on the real control of the next step and a card beside it; doing the thing checks it off.
//   The dim never blocks: a click outside, Esc or Skip Tour hands over to the checklist;
// - the checklist "Get started" in the corner: every step with a progress count, the next one with its button. It stays until
//   every step is done or it is closed with ×.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../icons.jsx';
import { useApp, getState, realSpaces, openSignIn, openNewSpace, openNewForm, newAgentHere, openMapAt, openPalette, closePalette, activeTabKey, listShown, agentById, showSidebarView, openBoard, openWall, toggleJournal } from '../state.js';
import { appHost, paletteShortcutName, shortcutKeys } from '../app.js';
import { MOD, cx, spaceAccount, isSignedOut, AGENT_KINDS } from '../lib.js';
import {
  useTour, getTour, initTour, markStep, nextStep, leaveTour, finished, showTour, closeChecklist, foldChecklist, PALETTE_STORAGE_KEY,
  DESKTOP_STEPS, BASIC_STEPS, MOBILE_STEPS, OPTIONAL_STEPS, skipStep, chatBounds, fillExample, paletteResult, openedResult,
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

// On the phone: what each step points at.
function mobileTarget(step) {
  if (step === 'space') return $('.m-new-space');
  if (step === 'chat') return $('.m-project .m-compose') || $('.m-project-add') || $('.m-space-row');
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

const tourDemo = new URLSearchParams(location.search).get('demo') === 'tour';
const sample = (st) => st.fixtures && tourDemo;
const waitingChat = (st) => st.agents.find((a) => !a.archived && a.status === 'needs_input' && (a.spaceId !== 'other' || !realSpaces(st).length || st.settings.showOther));
const projectPlus = () => $('.row-project:has(.count.warn) .row-action') || $('.row-project .row-action')
  || $('.s-list .m-project-head[data-project]:not([data-project=""]) .m-project-add');
const onMap = (st) => st.groups.some((g) => g.active === 'map');
const inInbox = (st) => st.sidebarView === 'inbox' && (st.simple ? listShown(st) : st.sidebarVisible);
const point = (el, mode, label) => {
  const box = rectOf([el]);
  return box && { ...box, mode, label };
};

function target(step, st) {
  if (st.isMobile) return rectOf([mobileTarget(step)]);
  if (step === 'space') {
    if (st.spaceDialog) return point($('.ns-create:enabled'), 'createSpace') || rectOf([$('.ns-dialog')]);
    if (sample(st)) {
      const suggestion = point($('.start-actions .ns-sugg[title$="/acme"]'), 'sampleSpace');
      if (suggestion) return suggestion;
    }
    return rectOf([$('.start-actions')]) || rectOf([$('.ab-add')]) || rectOf([$('.s-list .m-new-space')]);
  }
  if (step === 'project' || step === 'chat') {
    if (st.newForm) {
      const list = $('.m-new-chat[data-page]'); // the phone's form, in the mobile layout: a list of it is open
      if (list) return point(list, { place: 'choose', folder: 'folder' }[list.dataset.page] || 'prompt');
      const place = $('.m-nc-place');
      if (place && !place.dataset.project && getState().spaces.find((s) => s.id === st.newForm.spaceId)?.projects.length) return point(place, 'choose');
      if (place?.dataset.project && $('.m-nc-btn[data-folder="root"]')) return point($('.m-nc-btn[data-folder]'), 'folder');
      const project = $('.nf-project');
      if ($('.new-form .install-cli') && $('.new-form .btn.primary:disabled')) return point($('.new-form .install-cli'), 'install');
      if (project?.options.length > 1 && !project.value) return point(project, 'choose');
      if (project?.value && $('.run-in .ri-opt.on')?.dataset.root) return point($('.run-in .ri-opt:not([data-root])'), 'folder');
      if ($('.nf-prompt')?.value.trim()) return point($('.new-form .btn.primary'), 'create');
      return point($('.nf-prompt'), 'prompt');
    }
    if (step === 'chat' && (activeTabKey(st) === 'agent:' + getTour().emptyId || activeTabKey(st)?.startsWith('draft:'))) {
      return point($('.first-message') || $('.m-composer') || $('.xterm:focus-within') || $('.xterm'), 'empty');
    }
    const plus = projectPlus();
    if (plus) return point(plus, 'plus', plus.closest('[data-project]')?.querySelector('.row-label, .m-group-title')?.textContent);
    return rectOf([$('.tree .row-add')]) || rectOf([$('.s-list .m-compose')]) || rectOf([$('.ab-space')]);
  }
  if (step === 'map' || step === 'reply') {
    if (!onMap(st)) return rectOf([$('.ab-map')]);
    const preview = $('.map-card');
    const chosen = preview && agentById(preview.dataset.agent, st);
    if (step === 'reply' && chosen?.status === 'needs_input') {
      return $('.mc-send input')?.value.trim() ? point($('.mc-send button'), 'send') : point($('.mc-send input'), 'answer');
    }
    if (preview) return point($('.mc-head button'), 'close');
    const waiting = waitingChat(st);
    const chat = waiting || st.agents.find((a) => !a.archived && a.spaceId === st.selectedSpaceId && chatBounds(a.id));
    const box = chat && chatBounds(chat.id);
    if (box) return { ...box, mode: waiting ? 'waiting' : 'preview', label: chat.name };
    return point($('.map-empty'), 'emptyMap') || point($('.map-fit'), 'fit');
  }
  if (step === 'inbox') return rectOf([$('.ab-inbox')]);
  if (step === 'palette') {
    const field = $('.pal-input');
    if (!field) return rectOf([$('.command-center')]);
    const rows = $$('.pal-item[data-agent]');
    const previous = agentById(getTour().previewId, st);
    const match = previous ? rows.find((el) => el.dataset.agent === previous.id) : rows[0];
    return field.value.trim() && match ? point(match, 'result', agentById(match.dataset.agent, st)?.name) : point(field, 'search');
  }
  if (step === 'extras') return rectOf($$('.ab-journal, .ab-board, .ab-wall'));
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
  if (step === 'map' && mobile) return { title: 'See who needs you', line: 'Blue means working, amber means waiting for you.', button: ['Open Map', () => openMapAt()] };
  if (step === 'map') return { title: 'Preview a chat on the Map', line: 'Click a chat once to see its latest message.', button: ['Open Map', () => openMapAt()] };
  if (step === 'reply') return { title: 'Answer a waiting chat', line: 'Amber means an agent needs you. You can reply from the Map.', button: ['Open Map', () => openMapAt()] };
  if (step === 'inbox') return { title: 'Check your Inbox', line: 'See questions, finished work and due reminders across Spaces.', button: ['Open Inbox', () => showSidebarView('inbox', { toggle: false })] };
  return { title: appHost() === 'mac' ? `${paletteShortcutName(st)} from any app` : `Find a chat · ${MOD}K in Real`, line: 'Search for a chat by name and open the result.', button: ['Try It', () => openPalette()] };
}

const extras = [
  ['journal', 'AJournal', <>Keep notes. Use <b>Remind Me</b> to bring a note back to Inbox.</>, () => toggleJournal(true)],
  ['board', 'Board', 'Sketch an idea and share it with a chat.', () => openBoard()],
  ['wall', 'Wall', 'Watch several chats side by side.', () => openWall()],
];

function cardContent(step, st, spot, steps) {
  const space = currentSpace(st);
  const mobile = st.isMobile;
  const mode = spot?.mode;
  const demo = sample(st);
  const example = (value) => demo ? { label: 'Use Example', run: () => fillExample(step, value) } : null;
  if (step === 'extras') {
    return {
      kicker: 'Tour complete', title: 'Three more tools to try',
      body: <div className="tour-extras">
        {extras.map(([icon, title, line, open]) => (
          <button type="button" key={icon} data-extra={icon} onClick={() => { leaveTour(steps); open(); }}>
            <Icon name={icon} size={19} strokeWidth={1.3} />
            <span><strong>{title}</strong>{line}</span>
          </button>
        ))}
      </div>,
    };
  }
  if (step === 'space') {
    if (st.spaceDialog) return {
      kicker: 'Space', title: 'Create the Space',
      body: <p>Check the folder and name, then click <b>Create Space</b>. Real brings in existing chats from that folder.</p>,
    };
    return {
      kicker: demo ? 'Space · Sample data' : 'Space',
      title: 'Pick the folder you work in',
      body: mode === 'sampleSpace'
        ? <p>Choose <b>~/work/acme</b>. It becomes a Space. The folders inside it, <b>website</b> and <b>api</b>, become projects.</p>
        : <p>A Space holds related projects. Pick their parent folder, such as <code>~/work/acme</code>. Each folder inside becomes a project.</p>,
      hint: mobile ? 'Tap + next to Spaces.' : demo ? 'This tour uses sample chats and files.' : 'Choose a suggestion or click New Space.',
    };
  }
  if (step === 'project' || step === 'chat') {
    const out = signInFirst(space);
    const signIn = out ? { label: 'Sign In…', run: () => openSignIn(space.id, out.id) } : null;
    if (mobile) return {
      kicker: 'Chat', title: 'Start a chat',
      body: <p>Open a Space and tap + at a project. Write the first task and pick a coding agent.</p>, action: signIn,
    };
    if (mode === 'install') return {
      kicker: 'Chat', title: 'Set up an agent',
      body: <p>Choose an installed agent or follow the setup instructions here. Then return to this form to start your first task.</p>,
    };
    if (mode === 'choose') return {
      kicker: 'Project', title: 'Choose a project',
      body: <p>Pick a project to work in its folder. <b>General</b> is for work across the whole Space.</p>,
    };
    if (mode === 'folder') return {
      kicker: 'Project', title: 'Choose the working folder',
      body: <p>{st.simple ? 'Click the folder' : <>Under <b>Run in</b></>}, select the project folder or a copy. That’s where the agent will read and edit files.</p>,
    };
    if (mode === 'empty') return {
      kicker: 'Chat', title: 'Give an agent its first task',
      body: <p>Your chat is ready. Send a first message here, or start a new chat with a prompt.</p>, action: signIn,
    };
    if (!st.newForm) {
      const projects = space?.projects.length;
      return {
        kicker: 'Project', title: projects ? 'Start a chat in a project' : 'Start a chat',
        body: projects
          ? <p>Click <b>+</b> beside <b>{spot?.label || 'a project'}</b> to work in its folder. Choose General for work across {space.title}.</p>
          : <p>This Space has no project folders yet. Start a chat in General to work in the Space itself.</p>,
        hint: <>New chat <Keys keys={[MOD, 'N']} /></>,
        action: mode !== 'plus' ? { label: 'New Chat', run: newAgentHere } : null,
      };
    }
    return {
      kicker: 'Chat', title: out ? 'Sign in, then give it a task' : mode === 'create' ? 'Start the task' : 'Give an agent its first task',
      body: mode === 'create'
        ? <p>Click <b>{st.simple ? 'Start' : 'Create'}</b> to send your prompt and open the chat. {demo && 'The agent and files here are simulated.'}</p>
        : <p>Choose an agent and write a first prompt. Try “Summarize the README.” {out && 'Sign in to Claude Code to use it here.'}</p>,
      action: signIn || (mode === 'prompt' && example('Summarize the README.')),
      hint: mode === 'create' && <>{st.simple ? 'Start' : 'Create'} <Keys keys={[MOD, '↩']} /></>,
    };
  }
  if (step === 'map' || step === 'reply') {
    if (mode === 'answer' || mode === 'send') return {
      kicker: 'Needs input', title: mode === 'send' ? 'Send your reply' : 'Reply from the Map',
      body: mode === 'send'
        ? <p>Click <b>Send</b> to answer the agent. {demo ? 'Watch the chat change from waiting to working.' : 'This sends a real message to this chat.'}</p>
        : <p>{demo ? 'The agent asks whether to add a test. Type a sample answer here.' : 'Read the question above the reply box. Send an answer here or skip this step without sending anything.'}</p>,
      action: mode === 'answer' && example('Yes, please add the test.'),
    };
    if (mode === 'close') return { kicker: 'Map', title: 'Find the waiting chat', body: <p>Close this preview, then select the chat marked in amber.</p> };
    if (mode === 'emptyMap' || mode === 'fit') return {
      kicker: 'Map', title: 'Find your chats',
      body: <p>Clear any filters or zoom out to see your chats. Click one to preview it.</p>,
      action: step === 'map' ? { label: 'Continue Without a Preview', run: () => skipStep('map') } : null,
    };
    if (mode === 'waiting' || mode === 'preview') return {
      kicker: 'Map', title: mode === 'waiting' ? 'See what needs a decision' : 'Preview a chat',
      body: <p>{mode === 'waiting' ? 'Amber means the agent needs you. ' : 'No one is waiting. '}Click <b>{spot.label}</b> once to see its latest message. Double-click to open the full chat.</p>,
    };
    return {
      kicker: 'Map', title: 'See every chat and its state',
      body: <><p className="tour-legend"><span><Dot kind="working" />working</span><span><Dot kind="needs" />needs you</span><span><Dot kind="open" />open</span></p>
        <p>Open the Map to see what’s happening across your Spaces.</p></>,
      hint: mobile ? 'Tap Map.' : <>Open Map <Keys keys={[MOD, 'G']} /></>,
    };
  }
  if (step === 'inbox') return {
    kicker: 'Inbox', title: 'Check your Inbox',
    body: <p>{getTour().done.includes('reply') && 'The chat has your reply. '}Inbox gathers questions, finished work and due reminders from all your Spaces.</p>,
    hint: <>Open Inbox <Keys keys={[MOD, 'I']} /></>,
  };
  if (mode === 'result') return {
    kicker: 'Search', title: 'Reopen the chat',
    body: <p>Choose <b>{spot.label || 'the highlighted result'}</b> to return to the conversation with its history.</p>,
  };
  if (mode === 'search') {
    const name = agentById(getTour().previewId, st)?.name;
    return {
      kicker: 'Search', title: 'Search for a chat',
      body: <p>Type {demo ? <b>login</b> : name ? <b>{name}</b> : 'part of a chat name'} to find a conversation, even after it leaves Inbox.</p>,
      action: example('login'),
    };
  }
  return {
    kicker: 'Search', title: 'Find a chat again',
    body: <p>{inInbox(st) && !$('.inbox-item') && 'Your Inbox is clear. '}Open the command palette to find a chat by name or by something said in it.</p>,
    hint: <>Search <Keys keys={[MOD, 'K']} />{appHost() === 'mac' && <> or <Keys keys={shortcutKeys(paletteShortcutName(st))} /> from any app.</>}</>,
    action: !spot && { label: 'Search', run: () => openPalette() },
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

const sameRect = (a, b) => (!a && !b) || (a && b && a.mode === b.mode && a.label === b.label && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5);

// Something else has the screen (a dialog, a menu, the palette): the tour and the checklist wait.
function covered(st, step, helpOpen) {
  if (helpOpen || st.signIn || st.accountDialog || st.dialog || st.quickPick || st.contextMenu || st.fileView || st.whatsNew || st.feedback) return true;
  if (st.palette && step !== 'palette') return true;
  if (st.spaceDialog && step !== 'space') return true;
  // the phone's New Space and New chat are screens of their own, as is a narrow window's chat: they speak for themselves
  if (st.isMobile && (st.mobile.newSpace || st.newForm || st.mobile.screen === 'agent')) return true;
  if (st.narrow && step !== 'extras' && (st.newForm || (/^(agent|draft):/.test(activeTabKey(st) || '') && !listShown(st)))) return true;
  return false;
}

// ---- the two views ---------------------------------------------------------------------------------------------

export default function Tour() {
  const rec = useTour();
  const boot = useApp((s) => s.boot);
  const fixtures = useApp((s) => s.fixtures);
  const isMobile = useApp((s) => s.isMobile);
  const spaceCount = useApp((s) => realSpaces(s).length);
  const phoneMap = useApp((s) => s.isMobile && s.mobile.screen === 'map');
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
  useApp((s) => s.feedback);
  useApp((s) => s.sidebarVisible);
  useApp((s) => s.spaces);
  useApp((s) => s.accounts);
  const agents = useApp((s) => s.agents);
  const inbox = useApp(inInbox);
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

  const withReply = rec.done.includes('reply') || rec.skipped.includes('reply')
    || (!rec.done.includes('inbox') && !rec.skipped.includes('map') && waitingChat(st));
  const paletteOff = useApp((s) => s.paletteShortcut)?.state === 'off';
  const desktop = withReply ? DESKTOP_STEPS : BASIC_STEPS;
  const steps = isMobile ? MOBILE_STEPS : paletteOff ? desktop.filter((s) => s !== 'palette') : desktop;
  // Steps known from the state itself; the rest are marked where they happen (state.js).
  // The tour ends once its steps are done. The list goes when its last step gets done while it is on screen, not
  // when Show Checklist opens it with the steps done already: then it stays until ×.
  const before = useRef(null); // the view and whether it was finished, at the last render
  useEffect(() => {
    if (!started.current) return;
    if (spaceCount > 0) markStep('space');
    if (phoneMap) markStep('map');
    if (!isMobile && inbox && (rec.view !== 'tour' || rec.done.includes('map') || rec.skipped.includes('map'))) markStep('inbox');
    if (rec.emptyId && !rec.done.includes('chat') && agentById(rec.emptyId, st)?.lastPrompt?.trim()) markStep('chat');
    const { view } = getTour();
    const now = finished(steps);
    const listGotDone = view === 'list' && before.current?.view === 'list' && !before.current.finished;
    if (now && ((isMobile && view === 'tour') || listGotDone)) leaveTour(steps);
    before.current = { view: getTour().view, finished: finished(steps) };
  });
  // The ⌥Space panel is another page: it reports opening a search result through storage.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== PALETTE_STORAGE_KEY) return;
      const id = paletteResult();
      if (id) openedResult(id, agentById(getTour().previewId));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  if (boot !== 'ready') return null;
  const step = nextStep(steps);
  if (rec.view === 'tour' && (step || !isMobile)) return <Spotlight step={step || 'extras'} steps={steps} st={st} helpOpen={helpOpen} deps={[agents, groups]} />;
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
      const r = target(step, getState());
      setSpot((old) => sameRect(old, r) ? old : r);
    };
    measure();
    const t = setInterval(measure, 120);
    window.addEventListener('resize', measure);
    return () => {
      clearInterval(t);
      window.removeEventListener('resize', measure);
    };
  }, [hidden, step, isMobile, ...deps]);

  // A long project list or a form with several checkouts can put the highlighted button below the fold.
  useLayoutEffect(() => {
    if (hidden || isMobile || !spot?.mode) return;
    const selectors = {
      choose: '.nf-project, .m-nc-place', folder: '.run-in .ri-opt:not([data-root]), .m-nc-btn[data-folder]', prompt: '.nf-prompt', create: '.new-form .btn.primary',
    };
    const sel = selectors[spot.mode];
    const el = spot.mode === 'plus' ? projectPlus() : sel && $(sel);
    el?.scrollIntoView({ block: 'nearest' });
  }, [hidden, isMobile, spot?.mode]);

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
      if (step === 'space' && e.target.closest?.('.ns-dialog, .start-actions')) return;
      if ((step === 'project' || step === 'chat') && e.target.closest?.('.new-form, .m-new-chat, .row-project, .xterm, .first-message, .m-composer, .m-project-head, .m-compose')) return;
      if ((step === 'map' || step === 'reply') && e.target.closest?.('.map-view')) return;
      if (step === 'palette' && e.target.closest?.('.palette')) return;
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
  }, [hidden, step, steps]);

  if (hidden) return null;
  const c = cardContent(step, st, spot, steps);
  const extras = step === 'extras';
  const optional = OPTIONAL_STEPS.has(step);
  const done = getTour().done;
  return (
    <>
      {spot && !(step === 'space' && st.spaceDialog && !spot.mode) && <div className="tour-spot" aria-hidden="true" style={inside(spot)} />}
      <div
        ref={card}
        key={step}
        data-step={step}
        data-mode={spot?.mode}
        className={cx('tour-card', small && 'mobile', pos ? `side-${pos.side}` : 'measuring')}
        role="dialog"
        aria-label={`Tour: ${c.title}`}
        style={pos ? { left: pos.left, top: pos.top, '--arrow': `${pos.arrow || 0}px` } : undefined}
      >
        {pos && pos.side !== 'none' && <span className="tour-arrow" aria-hidden="true" />}
        <div className="tour-top">
          <span className="tour-kicker">{c.kicker}</span>
          {!extras && <span className="tour-count">{`${steps.indexOf(step) + 1} of ${steps.length}`}{optional && ' · optional'}</span>}
        </div>
        <h4 className="tour-title">{c.title}</h4>
        <div className="tour-body">{c.body}</div>
        {c.action && <button type="button" className="btn primary tour-action" onClick={c.action.run}>{c.action.label}</button>}
        {c.hint && <div className="tour-hint">{c.hint}</div>}
        <div className="tour-foot">
          <span className="tour-segs" aria-hidden="true">
            {steps.map((s) => <i key={s} className={cx((done.includes(s) || s === step) && 'on')} />)}
          </span>
          {optional && <button type="button" className="tour-skip" onClick={() => { if (st.palette) closePalette(); skipStep(step); }}>Skip Step</button>}
          <button type="button" className={extras ? 'btn primary tour-done' : 'tour-skip'} onClick={() => leaveTour(steps)}>
            {extras ? 'Done' : 'Skip Tour'}
          </button>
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
