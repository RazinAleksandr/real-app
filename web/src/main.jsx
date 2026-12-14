import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { PalettePage } from './components/Palette.jsx';
import { boot, getState } from './state.js';
import { initBridge, openAgentLink, openNoteLink, openSuggestion } from './app.js';
import { startPulse } from './pulse.js';
import { registerServiceWorker } from './push.js';
import './terminals.js';
import './styles.css';

// /?palette=1 is the page of Orbit.app's floating palette panel (⌥Space): only the palette card.
const palette = new URLSearchParams(location.search).get('palette') === '1';

createRoot(document.getElementById('root')).render(<StrictMode>{palette ? <PalettePage /> : <App />}</StrictMode>);
initBridge({ page: palette ? 'palette' : 'main' });
// the service worker (push notifications) belongs to the main page against a live server
boot({ palette }).then(() => !palette && !getState().fixtures && registerServiceWorker(openAgentLink, openSuggestion, openNoteLink));
startPulse();
