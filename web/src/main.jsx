import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { PalettePage } from './components/Palette.jsx';
import { boot } from './state.js';
import { initBridge } from './app.js';
import { startPulse } from './pulse.js';
import './terminals.js';
import './styles.css';

// /?palette=1 is the page of Orbit.app's floating palette panel (⌥Space): only the palette card.
const palette = new URLSearchParams(location.search).get('palette') === '1';

createRoot(document.getElementById('root')).render(<StrictMode>{palette ? <PalettePage /> : <App />}</StrictMode>);
initBridge({ page: palette ? 'palette' : 'main' });
boot({ palette });
startPulse();
