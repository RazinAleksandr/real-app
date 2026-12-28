import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { RelayInvite } from './components/RelayScreens.jsx';
import { PalettePage } from './components/Palette.jsx';
import { boot, getState, subscribeState } from './state.js';
import { initBridge, openAgentLink, openNoteLink, openSuggestion } from './app.js';
import { startPulse } from './pulse.js';
import { registerServiceWorker } from './push.js';
import { startSystemBack } from './back.js';
import { takeInvite } from './relay.js';
import { startHeld } from './held.js';
import './terminals.js';
import './styles.css';

// /?palette=1 is the page of Orbit.app's floating palette panel (⌥Space): only the palette card.
const palette = new URLSearchParams(location.search).get('palette') === '1';

// An invitation to Real opened in a browser: a page of its own, which connects to nothing.
const invite = import.meta.env.MODE === 'relay' ? takeInvite() : null;

createRoot(document.getElementById('root')).render(<StrictMode>{invite ? <RelayInvite link={invite} /> : palette ? <PalettePage /> : <App />}</StrictMode>);
if (!invite) start();
function start() {
  initBridge({ page: palette ? 'palette' : 'main' });
  // the service worker (push notifications) belongs to the main page against a live server
  // Android's Back goes back a screen in the page (back.js)
  if (!palette) startSystemBack();
  if (!palette) startHeld(); // what this window holds, for Tidy Up
  boot({ palette }).then(() => !palette && !getState().fixtures && registerServiceWorker(openAgentLink, openNoteLink, openSuggestion));
  // Status dots blink only for chats working or waiting for input; nothing else needs the clock.
  startPulse({ isNeeded: () => getState().agents.some((a) => a.status === 'working' || a.status === 'needs_input'), subscribe: subscribeState });
}
