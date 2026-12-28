import { useEffect } from 'react';
import {
  useApp, getState, openPalette, closePalette, activateTabIndex, closeActiveTab, closeAllTabs, newAgentHere, openMapAt,
  showSidebarView, toggleSplit, toggleSidebar, cycleTab, openSettings, toggleJournal, listShown, activeTabKey, focusedSpaceId,
  openWall, toggleWallZoom, moveWallFocus, focusWallIndex, nextNeedsInput,
} from './state.js';
import { isMac, cx, IN_DEMO } from './lib.js';
import { keepTabInside, windowOpen } from './focus.js';
import ActivityBar from './components/ActivityBar.jsx';
import Sidebar from './components/Sidebar.jsx';
import Editor from './components/Editor.jsx';
import { JournalPanel } from './components/Journal.jsx';
import Palette, { close as dismissPalette } from './components/Palette.jsx';
import Mobile from './components/Mobile.jsx';
import { SimpleList } from './components/Simple.jsx';
import { NewChatScreen } from './components/MobileNewChat.jsx';
import { TitleBar, StatusBar, DemoBar } from './components/Chrome.jsx';
import { ShareDialog } from './components/ShareChat.jsx';
import { ContextMenu, Toasts, Dialog, QuickPick } from './components/Overlays.jsx';
import { FileViewer } from './components/FileViewer.jsx';
import { AccountDialog, SignInDialog } from './components/Accounts.jsx';
import { SpaceDialog } from './components/SpaceDialog.jsx';
import { ServerDialog } from './components/ServerDialog.jsx';
import { JoinDialog, PeopleDialog } from './components/Share.jsx';
import { PhoneDialog } from './components/PhoneDialog.jsx';
import { HelpLayer } from './components/Guide.jsx';
import Tour from './components/Tour.jsx';
import { WhatsNew } from './components/WhatsNew.jsx';
import { Feedback } from './components/Feedback.jsx';
import { Intro } from './components/Intro.jsx';
import { ProactivePanel } from './components/Proactive.jsx';
import { TidyReview } from './components/Tidy.jsx';
import { ZoomHud } from './components/SettingsPage.jsx';
import { Spinner } from './components/common.jsx';
import PairScreen from './components/Pair.jsx';
import { RelayInstall, RelayPair, RelayWait, RelayBanner } from './components/RelayScreens.jsx';
import { AboutReal, ConsentSheet } from './components/AboutReal.jsx';
import { RELAY_MODE } from './api.js';

// App shortcuts. Capture phase on window, so they win over xterm (which would otherwise eat the keys).
// Uses e.code so they work with any keyboard layout (e.g. Russian).
function onGlobalKey(e) {
  const st = getState();
  if (st.isMobile || windowOpen()) return;
  if (e.target?.closest?.('[data-records-keys]')) return; // Settings is recording a shortcut: every key is its
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (mod && e.altKey && !e.shiftKey && e.code === 'KeyW') {
    closeAllTabs(); // ⌥⌘W: close all tabs, both groups
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  // On a Wall: ⇧⌘⏎ zooms the focused tile and back, ⌥⌘ arrows move the focus between tiles, ⌘1–9 go to a tile.
  if (mod && activeTabKey(st) === 'wall' && !st.palette && !st.quickPick && !st.contextMenu) {
    const arrow = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.code];
    let done = true;
    if (e.shiftKey && !e.altKey && (e.code === 'Enter' || e.code === 'NumpadEnter')) toggleWallZoom(focusedSpaceId(st));
    else if (e.altKey && !e.shiftKey && arrow) moveWallFocus(focusedSpaceId(st), arrow);
    else if (!e.altKey && !e.shiftKey && /^Digit[1-9]$/.test(e.code)) focusWallIndex(focusedSpaceId(st), Number(e.code.slice(5)));
    else done = false;
    if (done) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
  if (!mod || e.altKey) return;
  const c = e.code;
  let handled = true;
  if (c === 'KeyK' && !e.shiftKey) (st.palette ? dismissPalette() : openPalette());
  else if (/^Digit[1-9]$/.test(c) && !e.shiftKey) activateTabIndex(Number(c.slice(5)));
  else if (c === 'KeyW' && !e.shiftKey) closeActiveTab();
  else if (c === 'KeyN' && !e.shiftKey) {
    if (st.palette) dismissPalette(); // gives the keyboard back first, so the form can do the same
    newAgentHere();
  } else if (c === 'KeyG' && !e.shiftKey) openMapAt();
  else if (c === 'KeyE' && e.shiftKey === !isMac) openWall(); // ⌘E; Ctrl+Shift+E elsewhere (Ctrl+E: the line's end)
  else if (c === 'KeyI' && e.shiftKey) nextNeedsInput();
  else if (c === 'KeyI' && !e.shiftKey) showSidebarView('inbox');
  else if (c === 'Backslash') toggleSplit();
  else if (c === 'KeyB' && !e.shiftKey) toggleSidebar();
  else if (c === 'KeyJ' && !e.shiftKey && isMac) toggleJournal(); // ⌘J (Ctrl+J is a newline in the chats elsewhere)
  else if (c === 'Comma' && !e.shiftKey) {
    closePalette();
    openSettings();
  }
  else if (c === 'BracketLeft' && e.shiftKey) cycleTab(-1);
  else if (c === 'BracketRight' && e.shiftKey) cycleTab(1);
  else handled = false;
  if (handled) {
    e.preventDefault();
    e.stopPropagation();
  }
}

export default function App() {
  const boot = useApp((s) => s.boot);
  const isMobile = useApp((s) => s.isMobile);
  const simple = useApp((s) => s.simple);
  const narrow = useApp((s) => s.narrow);
  const list = useApp((s) => listShown(s));
  const sidebarVisible = useApp((s) => s.sidebarVisible);
  const journalOpen = useApp((s) => s.journalOpen);
  useEffect(() => {
    // Show tab numbers while the modifier is held (hint for Cmd+1..9).
    const modKey = isMac ? 'Meta' : 'Control';
    const down = (e) => {
      if (e.key === modKey) document.body.classList.add('mod-held');
    };
    const up = (e) => {
      if (e.key === modKey || !(isMac ? e.metaKey : e.ctrlKey)) document.body.classList.remove('mod-held');
    };
    const blur = () => document.body.classList.remove('mod-held');
    window.addEventListener('keydown', onGlobalKey, true);
    window.addEventListener('keydown', keepTabInside);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', onGlobalKey, true);
      window.removeEventListener('keydown', keepTabInside);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  if (boot === 'pair') return <PairScreen />;
  if (boot === 'relay-install') return <RelayInstall />;
  if (boot === 'relay-pair') return <><RelayPair /><AboutReal /><Dialog /></>;
  if (boot === 'relay-wait') return <><RelayWait /><AboutReal /><Dialog /></>;
  if (boot !== 'ready') {
    return (
      <div className="splash">
        <Spinner size={14} /> <span>Connecting to Real…</span>
      </div>
    );
  }

  return (
    <div className={cx('app', isMobile && 'mobile', simple && 'simple', narrow && 'narrow', !isMobile && journalOpen && 'journal-open')}>
      {IN_DEMO && <DemoBar />}
      {isMobile ? (
        <Mobile />
      ) : (
        <>
          <TitleBar />
          <div className="main">
            <ActivityBar />
            {simple ? list && <SimpleList /> : sidebarVisible && <Sidebar />}
            <Editor />
            {journalOpen && <JournalPanel />}
          </div>
          {!simple && <StatusBar />}
          {simple && <NewChatScreen />}
          <Palette />
          <ProactivePanel />
        </>
      )}
      {RELAY_MODE && <RelayBanner />}
      <FileViewer />
      <ContextMenu />
      <QuickPick />
      <Toasts />
      {!isMobile && <TidyReview />}
      <Dialog />
      <ShareDialog />
      <AccountDialog />
      <SpaceDialog />
      <ServerDialog />
      <PeopleDialog />
      <JoinDialog />
      <PhoneDialog />
      <SignInDialog />
      <HelpLayer />
      <Tour />
      <WhatsNew />
      <Feedback />
      <Intro />
      <ZoomHud />
      {RELAY_MODE && <AboutReal />}
      {RELAY_MODE && <ConsentSheet />}
    </div>
  );
}
