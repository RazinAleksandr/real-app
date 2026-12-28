// Report a Problem: GitHub's bug form in the browser with the versions filled in (report-url.js). Real sends nothing
// itself: the person reads, edits and submits the form. Next to it a way without a GitHub account: the support page,
// which has an email address. In Settings → About, ⌘K, Help (?) and Real.app's Help menu.
import { api, RELAY_MODE } from './api.js';
import { appHost } from './app.js';
import { hostCaps, isServerHost, IN_DEMO } from './lib.js';
import { getState } from './state.js';
import { reportUrl } from './report-url.js';

export const REPORT_LABEL = 'Report a Problem…';
export const BY_EMAIL_LABEL = 'Report by Email…';

let known = null;
/** Asked when a place with the command opens: the click opens a window at once, which browsers allow only then. */
export async function loadAbout() {
  try {
    known = await api.about();
  } catch { /* offline or an older server: the last answer, or what the page knows */ }
}

/** What this computer said about itself, or what the page knows without it. */
export function aboutNow() {
  const guess = { mac: 'macos', windows: 'windows' }[hostCaps.host];
  return known || { version: getState().version, system: { os: guess } };
}

function currentUrl() {
  const place = IN_DEMO ? 'demo' : appHost() || (RELAY_MODE || getState().isMobile ? 'phone' : 'browser');
  return reportUrl({ about: aboutNow(), place, server: isServerHost() });
}

export const openReport = () => void window.open(currentUrl(), '_blank', 'noopener');
export const openSupport = () => void window.open('https://real-agents.dev/support/', '_blank', 'noopener');

/** Real.app's Help menu: the address, with the server asked first. */
export async function problemReportUrl() {
  await loadAbout();
  return currentUrl();
}
