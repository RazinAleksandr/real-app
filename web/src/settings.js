// User settings: their defaults and the terminal font helpers. The values live in localStorage
// ('orbit.settings') and change through updateSettings / resetSettings in state.js.

import { isMac } from './lib.js';

export const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

export const DEFAULTS = {
  // chats
  showAll: false,
  showOther: false,
  // notifications (browser only; the app posts macOS notifications itself)
  desktopNotify: false,
  // main screen
  showGuide: true,
  // 'auto': mobile in a narrow window, desktop in a wide one; 'mobile': mobile in a wide window too
  layout: 'auto',
  // terminal
  termFont: '', // '' = the system monospace font
  fontSize: 13,
  termFontWeight: 'normal',
  termLineHeight: 1.15,
  termLetterSpacing: 0,
  termCursor: 'block',
  termCursorBlink: false,
  termScrollback: 5000,
  termOptionMeta: false,
  // the Wall's terminals: smaller than a tab's, so more of each tile shows (Wall.jsx, its A− / A+)
  wallFontSize: 12,
};

export const LIMITS = {
  fontSize: { min: 9, max: 28, step: 1 },
  termLineHeight: { min: 1, max: 2, step: 0.05 },
  termLetterSpacing: { min: 0, max: 5, step: 1 },
};

/** Monospace fonts offered in the list; '' is the system font. Fonts that are not installed are shown disabled. */
export const FONT_PRESETS = [
  '',
  'Menlo',
  'Monaco',
  'JetBrains Mono',
  'Fira Code',
  'Cascadia Code',
  'Source Code Pro',
  'IBM Plex Mono',
  'Hack',
  'Iosevka',
  'Roboto Mono',
  'Ubuntu Mono',
  'Courier New',
];

export const fontLabel = (name) => name || (isMac ? 'System (SF Mono)' : 'System');

/** The CSS font-family for the terminal: the chosen font first, the system stack as the fallback. */
export function termFontFamily(settings) {
  const name = String(settings?.termFont || '').replace(/["\\]/g, '').trim();
  return name ? `"${name}", ${MONO}` : MONO;
}

/** Round to the step and clamp to the limits of a numeric setting. */
export function clampSetting(key, value) {
  const l = LIMITS[key];
  if (!l) return value;
  const v = Math.round(Number(value) / l.step) * l.step;
  return Number(Math.min(l.max, Math.max(l.min, Number.isFinite(v) ? v : DEFAULTS[key])).toFixed(2));
}

// A font counts as installed when text set in it measures differently from both generic fallbacks.
const installed = new Map();
export function isFontInstalled(name) {
  if (!name) return true;
  if (installed.has(name)) return installed.get(name);
  let ok = false;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    const sample = 'mmmmmmmmmmlli10OO@#WW';
    const width = (family) => {
      ctx.font = `48px ${family}`;
      return ctx.measureText(sample).width;
    };
    ok = ['monospace', 'serif'].some((base) => width(`"${name}", ${base}`) !== width(base));
  } catch {
    ok = true; // cannot tell: do not block the choice
  }
  installed.set(name, ok);
  return ok;
}
