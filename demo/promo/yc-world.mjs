// The YC cut's sample world: the "Try the demo" world (?demo=simple: Acme, Side project, Personal) grown into what an
// active user has: five Spaces with two to four projects each and chats in every state, AJournal with notes from all
// of them (pictures, files, a voice memo), a board to explain on, and Proactive's list. All of it is made up.
// yc-live.mjs applies patch() to web/src/fixtures.js while it builds the app for the video; nothing in web/ changes.

const SPACES = `[
  { id: 'acme', title: 'Acme', root: \`\${HOME}/work/acme\`, chromeProfile: 'Profile 1', projects: ['website', 'api', 'mobile'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
  { id: 'northwind', title: 'Northwind', root: \`\${HOME}/work/northwind\`, chromeProfile: 'Profile 2', projects: ['dashboard', 'pipeline', 'billing'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
  { id: 'side', title: 'Side project', root: \`\${HOME}/side-project\`, chromeProfile: 'Default', projects: ['mobile-app', 'landing'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
  { id: 'oss', title: 'Open source', root: \`\${HOME}/oss\`, chromeProfile: 'Default', projects: ['cli', 'docs-site', 'plugin'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
  { id: 'personal', title: 'Personal', root: \`\${HOME}/personal\`, chromeProfile: 'Default', projects: ['blog', 'home-lab'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
]`;

// [spaceId, projectId|null, name, status, ageMinutes, lastPrompt, extra] (as DEMO_AGENT_DEFS)
const AGENTS = `[
  ['acme', 'website', 'fix-login-bug', 'idle', 35, 'Users get logged out after a page refresh. Find out why', { uc: 6, reply: 'Fixed: the session cookie expired too early. Added a test for it.' }],
  ['acme', 'website', 'dark-mode', 'needs_input', 2, 'Add a dark mode toggle to the header', { uc: 4, reply: 'The toggle is ready. Should dark mode follow the system setting by default?' }],
  ['acme', 'website', 'checkout-redesign', 'working', 1, 'Make checkout one page: cart, address and payment', { uc: 9, reply: 'Cart and address are on one page now. Moving the payment form next.' }],
  ['acme', 'website', 'image-cdn', 'dormant', 3 * D, 'Serve product images from the CDN in WebP', { uc: 4, reply: 'Done: WebP from the CDN, pages are 40% lighter.' }],
  ['acme', 'api', 'write-tests', 'idle', 50, 'Write API tests for signup, orders and login', { uc: 5, reply: 'Signup and orders are covered: 9 tests, all pass. Login is next.' }],
  ['acme', 'api', 'webhooks-retry', 'working', 3, 'Retry failed webhooks with backoff, at most five times', { uc: 7, reply: 'Backoff works; adding the dead-letter list for the fifth failure.' }],
  ['acme', 'api', 'rate-limits', 'dormant', 26 * H, 'Add rate limits to the public API', { uc: 7, reply: 'Done: 100 requests a minute per key, with a clear error message.' }],
  ['acme', 'mobile', 'ios-crash', 'failed', 40, 'Find the crash on launch in the iOS build', { uc: 3 }],
  ['acme', 'mobile', 'push-settings', 'idle', 4 * H, 'A settings screen for push notifications', { uc: 5, reply: 'Done: one switch per kind of message, saved on the server.' }],
  ['northwind', 'dashboard', 'revenue-chart', 'working', 2, 'A revenue chart by month with last year beside it', { uc: 8, reply: 'The chart is in; now the tooltip with both years.' }],
  ['northwind', 'dashboard', 'csv-export', 'idle', 90, 'Export the current table to CSV', { uc: 4, reply: 'Done: Export CSV keeps the sort and the columns you see.' }],
  ['northwind', 'dashboard', 'filters-ui', 'dormant', 2 * D, 'Filters for region and plan above the table', { uc: 6 }],
  ['northwind', 'pipeline', 'nightly-import', 'working', 5, 'Make the nightly import resume where it stopped', { uc: 11, reply: 'It resumes from the last batch now; testing with a killed run.' }],
  ['northwind', 'pipeline', 'dedupe-customers', 'needs_input', 12, 'Merge duplicate customers from the two CRMs', { uc: 6, reply: 'I found 312 pairs. Merge by e-mail only, or by e-mail and phone?' }],
  ['northwind', 'pipeline', 'schema-migration', 'dormant', 4 * D, 'Move the events table to the new schema', { uc: 5 }],
  ['northwind', 'billing', 'invoice-pdf', 'idle', 3 * H, 'Invoices as PDF with the company logo', { uc: 5, reply: 'Done: one PDF per invoice, logo and VAT number on top.' }],
  ['northwind', 'billing', 'tax-rates', 'dormant', 6 * D, 'Update tax rates for next year', { uc: 3 }],
  ['side', 'mobile-app', 'onboarding-flow', 'working', 1, 'Build the three onboarding screens', { uc: 8, reply: 'Screens 1 and 2 are done. Now the last one, with the sign-up button.' }],
  ['side', 'mobile-app', 'push-notifications', 'dormant', 2 * D, 'Send a push notification when someone replies', { uc: 3, reply: 'Done: a reply sends one push, and quiet hours are respected.' }],
  ['side', 'mobile-app', 'store-screenshots', 'idle', 6 * H, 'Make the App Store screenshots in three sizes', { uc: 4, reply: 'Done: five screenshots in each size, in the screenshots folder.' }],
  ['side', 'landing', 'pricing-page', 'idle', 3 * H, 'Make a simple pricing page with three plans', { uc: 5, codex: true, reply: 'Done: Free, Pro and Team, with a switch for monthly or yearly prices.' }],
  ['side', 'landing', 'signup-form', 'working', 4, 'A sign-up form that asks only for an e-mail', { uc: 3, reply: 'The form works; adding the check that the e-mail is real.' }],
  ['oss', 'cli', 'release-0-9', 'working', 2, 'Prepare the 0.9 release: changelog, version, tag', { uc: 6, reply: 'The changelog is written; bumping the version in three places.' }],
  ['oss', 'cli', 'windows-paths', 'needs_input', 25, 'Paths with spaces break on Windows', { uc: 4, reply: 'Quoting fixes it. Should I also accept forward slashes on Windows?' }],
  ['oss', 'cli', 'flaky-ci', 'failed', 70, 'One CI job fails every third run', { uc: 5 }],
  ['oss', 'docs-site', 'search-index', 'idle', 5 * H, 'Search over the docs, built at deploy time', { uc: 4, reply: 'Done: the index is built at deploy, search answers in 20 ms.' }],
  ['oss', 'docs-site', 'getting-started', 'dormant', 5 * D, 'Rewrite Getting Started in five steps', { uc: 3 }],
  ['oss', 'plugin', 'vscode-extension', 'dormant', 8 * D, 'A VS Code extension that runs the CLI', { uc: 9 }],
  ['oss', null, 'issue-triage', 'idle', 2 * H, 'Label the new issues and answer the easy ones', { uc: 6, reply: 'Labelled 14 issues, answered 5, two need you.' }],
  ['personal', 'blog', 'next-post', 'dormant', 20 * H, 'Outline my next post about learning to cook', { uc: 3, reply: 'The outline has five parts. The third one still needs a recipe.' }],
  ['personal', 'blog', 'rss-feed', 'idle', 30 * H, 'Add an RSS feed to the blog', { uc: 2, reply: 'Done: /feed.xml with the last 20 posts.' }],
  ['personal', 'home-lab', 'nas-backup', 'working', 8, 'Back up the NAS to the cloud every night', { uc: 5, reply: 'The first full backup runs: 61% of 1.2 TB.' }],
  ['personal', null, 'weekly-plan', 'dormant', 2 * D, 'Plan my week: gym, groceries and the dentist', { uc: 2, reply: 'Gym on Monday and Thursday, groceries on Saturday, the dentist on Wednesday at 10.' }],
]`;

const ACCOUNTS = `{ acme: 'acme', northwind: 'default', side: 'default', oss: 'default', personal: 'default' }`;

// Everything below is appended to fixtures.js (module scope: it uses its helpers).
const MORE = String.raw`
// ---------------------------------------------------------------- the YC cut's world (demo/promo/yc-world.mjs)
const YC_CHART = svgUrl(` + '`' + String.raw`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
<rect width="800" height="500" fill="#ffffff"/><g font-family="Helvetica, Arial, sans-serif" fill="#495057" font-size="22"><text x="48" y="60" font-size="30" font-weight="bold" fill="#212529">Revenue by month</text><text x="600" y="60" fill="#1c7ed6">2026</text><text x="690" y="60" fill="#adb5bd">2025</text></g>
<g stroke="#e9ecef" stroke-width="2"><path d="M48 420h704M48 340h704M48 260h704M48 180h704"/></g>
${'$'}{[52, 60, 58, 71, 76, 74, 83, 90, 88, 97, 104, 118].map((v, i) => '<rect x="' + (62 + i * 58) + '" y="' + (420 - v * 2.4) + '" width="20" height="' + v * 2.4 + '" rx="4" fill="#1c7ed6"/><rect x="' + (84 + i * 58) + '" y="' + (420 - v * 0.78 * 2.4) + '" width="20" height="' + v * 0.78 * 2.4 + '" rx="4" fill="#ced4da"/>').join('')}
<g font-family="Helvetica, Arial, sans-serif" fill="#868e96" font-size="18">${'$'}{'JFMAMJJASOND'.split('').map((m, i) => '<text x="' + (76 + i * 58) + '" y="452">' + m + '</text>').join('')}</g></svg>` + '`' + String.raw`);
const YC_INVOICE = svgUrl(` + '`' + String.raw`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560" viewBox="0 0 800 560">
<rect width="800" height="560" fill="#f1f3f5"/><rect x="170" y="28" width="460" height="504" rx="8" fill="#fff" stroke="#dee2e6" stroke-width="2"/>
<rect x="206" y="64" width="56" height="56" rx="12" fill="#5f3dc4"/><g font-family="Helvetica, Arial, sans-serif"><text x="276" y="100" font-size="26" font-weight="bold" fill="#212529">Northwind</text><text x="470" y="100" font-size="22" fill="#868e96">INVOICE</text>
<text x="206" y="168" font-size="17" fill="#868e96">Bill to</text><text x="206" y="194" font-size="19" fill="#343a40">Contoso Ltd</text><text x="470" y="168" font-size="17" fill="#868e96">No. 2026-118</text></g>
<g fill="#e9ecef"><rect x="206" y="236" width="388" height="34" rx="4"/></g><g fill="#dee2e6"><rect x="206" y="292" width="240" height="12" rx="6"/><rect x="206" y="324" width="200" height="12" rx="6"/><rect x="206" y="356" width="260" height="12" rx="6"/><rect x="520" y="292" width="74" height="12" rx="6"/><rect x="520" y="324" width="74" height="12" rx="6"/><rect x="520" y="356" width="74" height="12" rx="6"/></g>
<path d="M206 400h388" stroke="#ced4da" stroke-width="2"/><g font-family="Helvetica, Arial, sans-serif" font-weight="bold"><text x="206" y="446" font-size="22" fill="#212529">Total</text><text x="500" y="446" font-size="22" fill="#5f3dc4">€4,860</text></g></svg>` + '`' + String.raw`);
const YC_CRASH = svgUrl(` + '`' + String.raw`<svg xmlns="http://www.w3.org/2000/svg" width="560" height="800" viewBox="0 0 560 800">
<rect width="560" height="800" fill="#1e1f24"/><rect x="0" y="0" width="560" height="64" fill="#2a2c33"/><g font-family="Menlo, monospace" font-size="20"><text x="24" y="42" fill="#e9ecef" font-family="Helvetica, Arial, sans-serif" font-weight="bold">Crash report</text>
<text x="24" y="116" fill="#ff8787">Thread 0 Crashed</text><text x="24" y="156" fill="#adb5bd">0  AppDelegate.swift:41</text><text x="24" y="190" fill="#adb5bd">1  KeychainStore.read()</text><text x="24" y="224" fill="#adb5bd">2  Session.restore()</text><text x="24" y="258" fill="#adb5bd">3  UIApplicationMain</text>
<text x="24" y="320" fill="#ffd43b">EXC_BAD_ACCESS</text><text x="24" y="354" fill="#868e96">iOS 26.1 · iPhone 17</text></g><rect x="24" y="404" width="512" height="2" fill="#343a40"/>
<g fill="#343a40"><rect x="24" y="440" width="420" height="14" rx="7"/><rect x="24" y="474" width="360" height="14" rx="7"/><rect x="24" y="508" width="460" height="14" rx="7"/><rect x="24" y="542" width="300" height="14" rx="7"/></g></svg>` + '`' + String.raw`);
const YC_RACK = svgUrl(` + '`' + String.raw`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560" viewBox="0 0 800 560">
<defs><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9d4cc"/><stop offset="1" stop-color="#a69c8f"/></linearGradient></defs><rect width="800" height="560" fill="url(#w)"/>
<rect x="250" y="70" width="300" height="430" rx="14" fill="#2b2d31"/><g fill="#3a3d43"><rect x="276" y="100" width="248" height="70" rx="8"/><rect x="276" y="192" width="248" height="70" rx="8"/><rect x="276" y="284" width="248" height="70" rx="8"/><rect x="276" y="376" width="248" height="70" rx="8"/></g>
<circle cx="300" cy="135" r="6" fill="#40c057"/><circle cx="300" cy="227" r="6" fill="#40c057"/><circle cx="300" cy="319" r="6" fill="#fab005"/><circle cx="300" cy="411" r="6" fill="#40c057"/>
<g fill="#55595f"><rect x="322" y="129" width="150" height="12" rx="6"/><rect x="322" y="221" width="150" height="12" rx="6"/><rect x="322" y="313" width="150" height="12" rx="6"/><rect x="322" y="405" width="150" height="12" rx="6"/></g><rect x="0" y="500" width="800" height="60" fill="#7d6a58"/></svg>` + '`' + String.raw`);
const YC_PAPER = svgUrl(` + '`' + String.raw`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460">
<rect width="800" height="460" fill="#f4f1ea"/><rect x="20" y="20" width="760" height="420" rx="10" fill="#fbfaf6" stroke="#d9d3c4" stroke-width="3"/>
<g fill="none" stroke="#2f5aa8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><rect x="70" y="70" width="170" height="290" rx="22"/><rect x="315" y="70" width="170" height="290" rx="22"/><rect x="560" y="70" width="170" height="290" rx="22"/>
<path d="M252 215h44M286 205l10 10-10 10M497 215h44M531 205l10 10-10 10"/><circle cx="155" cy="160" r="34"/><path d="M105 235h100M120 258h70"/><circle cx="400" cy="140" r="24"/><path d="M345 200h110M345 235h110M345 270h80"/><path d="M590 140h110M590 180h110"/></g>
<rect x="590" y="288" width="110" height="38" rx="12" fill="#c0392b"/><g font-family="Marker Felt, Comic Sans MS, sans-serif" font-size="25" fill="#2f5aa8"><text x="108" y="402">welcome</text><text x="362" y="402">profile</text><text x="604" y="402">sign up</text></g></svg>` + '`' + String.raw`);
const YC_HEARD = [
  { start: 0, end: 4.4, text: 'Ask the designer if the dark mode toggle should also be in the phone menu.', title: 'Toggle in the phone menu', topic: 'Design' },
  { start: 4.4, end: 8.8, text: 'The login tests need a second test user, the one with two-step sign-in.', title: 'A second test user', topic: 'Tests' },
  { start: 8.8, end: 13, text: 'And put the October invoice in the note for the accountant.', title: 'October invoice', topic: 'Invoice' },
];

function ycNotes(mk, agentId, now, tomorrow9) {
  const file = (name, size, mime) => attachment(name, { size, mime, url: 'data:text/plain;charset=utf-8,' + encodeURIComponent(name) });
  const memo = mk(14 * MIN, 'On the way home\nThree things before I forget.', ['acme', 'website'], { reason: 'About the toggle dark-mode works on', files: [attachment('voice-memo.m4a', { url: humUrl(13, 6, 175), size: 208044, mime: 'audio/mp4' })] });
  memo.attachments[0].voice = heardVoice(memo, YC_HEARD);
  return [
    memo,
    mk(40 * MIN, 'Revenue chart for Monday\nShow both years side by side; December is the month people will ask about.', ['northwind', 'dashboard'], { by: 'user', files: [attachment('revenue-by-month.png', { url: YC_CHART, size: 182400 }), file('revenue-2026.csv', 48211, 'text/csv')] }),
    mk(HOUR + 20 * MIN, 'Before the launch\n- Yearly prices first\n- One real screenshot, not three\n- Ask two people to buy a plan while I watch', ['side', 'landing'], { by: 'user', more: { remindAt: tomorrow9, work: { agentId: agentId('pricing-page'), at: now - HOUR } } }),
    mk(2 * HOUR + 10 * MIN, 'Crash on launch\nOnly on iOS 26.1, right after an update: the keychain is read before it is unlocked.', ['acme', 'mobile'], { reason: 'About the crash ios-crash looks for', files: [attachment('crash-report.png', { url: YC_CRASH, size: 96200 })] }),
    mk(3 * HOUR, 'Why people were logged out\nTell support: anyone signed in before Tuesday has to sign in once more.', ['acme', 'website'], {
      by: 'user',
      more: { source: { agentId: agentId('fix-login-bug'), role: 'assistant', quote: 'Fixed: the session cookie expired too early. Added a test for it.' } },
    }),
    mk(4 * HOUR, 'Invoice layout\nLogo top left, VAT number under the address, the total in the brand colour.', ['northwind', 'billing'], { by: 'user', files: [attachment('invoice-sketch.png', { url: YC_INVOICE, size: 120400 }), file('invoice-2026-118.pdf', 88200, 'application/pdf')] }),
    mk(5 * HOUR, 'Onboarding on paper\nThree screens, one thing on each. Sign up comes last, when people know what they get.', ['side', 'mobile-app'], { by: 'user', files: [attachment('onboarding.png', { url: YC_PAPER, size: 41200 })] }),
    mk(7 * HOUR, 'Release 0.9\n- Windows paths with spaces\n- New --json output\n- Thank the two new contributors', ['oss', 'cli'], { reason: 'For the release release-0-9 prepares', files: [file('CHANGELOG.md', 6400, 'text/markdown')] }),
    mk(DAY + 4 * HOUR, 'The NAS rack\nThe third disk blinks amber: order a spare before the backup runs every night.', ['personal', 'home-lab'], { by: 'user', files: [attachment('rack.jpg', { url: YC_RACK, size: 210400 })] }),
    mk(DAY + 7 * HOUR, 'Pasta that worked\nGarlic, chili, two anchovies, lemon at the very end. Ten minutes. Goes into the third part of the post.', ['personal', 'blog'], { reason: 'The recipe next-post still needs' }),
    mk(3 * DAY, 'Idea: show the work on the page instead of describing it.', [], { by: null }),
    mk(6 * DAY, 'Error codes for the API docs\n429 comes with Retry-After. Say what a key’s limit is and where to see it.', ['acme', 'api'], { reason: 'About the limits rate-limits added' }),
  ];
}

// The board an agent explains on: how a login lasts, from the browser to the table of sessions; the person's ring and
// sticky note are on it already. Two more boards, so the list has some.
function ycBoards({ els, box, sticky, join, text, place }) {
  const now = Date.now();
  const take = (id, title, where, age, rev) => {
    const b = { id, title, ...place(...where), createdAt: now - age - 2 * DAY, updatedAt: now - age, rev, imageAt: null, scene: { ...emptyScene(), elements: [...els] } };
    els.length = 0;
    return b;
  };
  const blue = { backgroundColor: '#e7f5ff' };
  const note = { strokeStyle: 'dashed', strokeWidth: 1, strokeColor: '#868e96' };
  text(0, -110, 'Why do people\nget logged out?', 30);
  const browser = box(0, 0, 230, 76, 'Browser', blue);
  const cookie = box(0, 130, 230, 76, 'Session cookie', blue);
  const auth = box(0, 260, 230, 76, 'Auth API', blue);
  const table = box(0, 390, 230, 76, 'Sessions table', blue);
  join(browser, cookie);
  join(cookie, auth);
  join(auth, table);
  const ring = newElement('freedraw', 0, 0, { strokeColor: '#e03131', strokeWidth: 2 });
  const pts = [];
  for (let i = 0; i <= 44; i++) {
    const t = (i / 40) * Math.PI * 2 - 0.4;
    pts.push([115 + Math.cos(t) * (140 + Math.sin(i) * 3), 168 + Math.sin(t) * (56 + Math.cos(i * 1.3) * 3)]);
  }
  Object.assign(ring, { x: pts[0][0], y: pts[0][1], points: pts.map(([x, y]) => [x - pts[0][0], y - pts[0][1]]) });
  els.push(ring);
  const login = take('mfloginfx', 'Logged out', ['acme', 'website'], 40 * MIN, 9);

  text(0, -76, 'The launch page, top to bottom', 28);
  const top = box(0, 0, 250, 80, 'One sentence and one real screenshot', blue);
  const prices = box(0, 130, 250, 80, 'Free · Pro · Team, yearly first', blue);
  const ask = box(0, 260, 250, 80, 'Questions people ask', blue);
  join(top, prices);
  join(prices, ask);
  join(ask, sticky(25, 396, 'Take them from the support mail'), note);
  const launch = take('mflaunchfx', 'Launch page', ['side', 'landing'], 5 * HOUR, 6);
  return [login, launch];
}

// A sticky note from an agent where the server puts it (server/lib/boards.js add): right of everything, at the height
// of the element it is about, joined to it by an arrow.
function ycStick(d, title, text, to) {
  const b = requireBoard(d, title);
  const els = b.scene.elements.filter((e) => !e.isDeleted);
  const b0 = new Set(b.scene.elements.map((e) => e.id));
  const says = (e) => els.find((t) => t.type === 'text' && t.containerId === e.id)?.text.toLowerCase().includes(to.toLowerCase());
  const target = to && els.find((e) => e.type !== 'text' && e.type !== 'arrow' && says(e));
  const right = Math.max(...els.map((e) => e.x + Math.abs(e.width || 0)));
  const c = newElement('rectangle', Math.round(right + 120), Math.round(target ? target.y : 0), { width: 200, height: 120, strokeColor: 'transparent', backgroundColor: '#ffec99', customData: { real: 'sticky', by: 'agent' } });
  const t = newElement('text', c.x, c.y, { text, originalText: text, containerId: c.id, fontSize: 20, fontFamily: 2, strokeColor: '#1e1e1e' });
  c.boundElements = [{ type: 'text', id: t.id }];
  const { container, label } = layoutLabel(c, t);
  let list = [...b.scene.elements, container, label];
  if (target) {
    const a = newElement('arrow', 0, 0);
    list = bindEnd(bindEnd([...list, a], a.id, 'start', target), a.id, 'end', container);
    list = reroute(list, new Set([a.id]));
  }
  list = indexed(list); // the new ones after the rest, so each label is drawn over its note
  b.scene = { ...b.scene, elements: list };
  b.updatedAt = Date.now();
  b.rev += 1;
  // as the server: a small change comes with its elements, so open boards draw it at once
  const changed = new Set([container.id, label.id, ...(target ? [target.id] : []), ...list.filter((e) => e.type === 'arrow' && !b0.has(e.id)).map((e) => e.id)]);
  emit({ type: 'board', board: { ...boardView(b), by: 'agent', sceneChanged: true, elements: list.filter((e) => changed.has(e.id)) } });
  return container.id;
}

function ycMoments(mk, now) {
  return [
    mk('write-tests', { kind: 'unfinished', action: 'send', ago: 6, title: 'Write the login tests', why: 'The agent said login is next and stopped there. Nobody came back to it.', evidence: 'Signup and orders are covered: 9 tests, all pass. Login is next.', draft: 'Go on with the login tests: signing in, a wrong password and an expired session. Run the whole suite.', confidence: 0.66 }),
    mk(null, { kind: 'idea', action: 'new_chat', spaceId: 'acme', projectId: 'website', ago: 12, title: 'Sign in on a phone in every build', why: 'Two chats this week fixed the login, and both times a person found the problem first.', evidence: 'Users get logged out after a page refresh. Find out why', draft: 'Add a check that signs in on a phone-sized screen, reloads and is still signed in. Run it in every build.', confidence: 0.4 }),
    mk('push-settings', { kind: 'next_step', action: 'send', ago: 21, title: 'Send a test push from settings', why: 'The settings screen is done, but nobody has seen a push arrive with it.', evidence: 'Done: one switch per kind of message, saved on the server.', draft: 'Add a Send test push button to the settings screen and check that each switch works.', confidence: 0.5 }),
    mk('csv-export', { kind: 'next_step', action: 'send', ago: 14, title: 'Export with the filters applied', why: 'The export works, but it ignores the region and plan filters people set.', evidence: 'Done: Export CSV keeps the sort and the columns you see.', draft: 'Make Export CSV follow the region and plan filters too, and add a test for it.', confidence: 0.55 }),
    mk('flaky-ci', { kind: 'unfinished', action: 'send', ago: 32, title: 'Find why the CI job fails', why: 'The job failed again an hour ago and the chat stopped on it.', evidence: 'One CI job fails every third run', draft: 'Run the failing CI job ten times, find what differs in the failed runs and fix it.', confidence: 0.6 }),
    mk('pricing-page', { kind: 'next_step', action: 'send', ago: 25, title: 'Look at the price switch on a phone', why: 'The page is done, but nobody has seen the switch on a small screen.', evidence: 'Done: Free, Pro and Team, with a switch for monthly or yearly prices.', draft: 'Open the pricing page at 390 pixels wide and check the monthly or yearly switch. Fix what does not fit.', confidence: 0.5 }),
    { ...mk('rate-limits', { kind: 'next_step', action: 'send', ago: 150, title: 'Put the limit in the API docs', why: 'The limit works since yesterday, and the docs say nothing about it.', evidence: 'Done: 100 requests a minute per key, with a clear error message.', draft: 'Add the rate limit to the API docs: 100 requests a minute per key, and what to do after a 429.' }), status: 'snoozed', snoozedUntil: now + 3 * HOUR },
    { ...mk('fix-login-bug', { kind: 'unfinished', action: 'send', ago: 26 * 60, title: 'Add a test for the refresh', why: 'The fix had no test.', evidence: 'the session cookie expired too early', draft: 'Add a test that reloads the page and is still signed in.' }), status: 'accepted', answer: 'sent', answeredAt: now - 25 * HOUR },
  ];
}

// Hooks for the video's stage (demo/promo/yc.js): what an agent does (a sticky, a step, its state), a note with its
// files, and the chats whose messages the stage answers itself.
globalThis.__ycQuiet = new Set();
if (DEMO) {
  Object.assign(globalThis.__realDemo, {
    stick: (title, text, to) => ycStick(getDb(), title, text, to),
    // a message typed into the chat's open terminal (none: only the lines), and what the agent prints after it
    typeIn(name, text, lines) {
      for (const s of fakeSockets) {
        if (s.agent.name !== name) continue;
        let out = '\r' + ESC + '1A' + ESC + 'J';
        if (text) {
          wrap(text, Math.min(s.cols - 4, 76)).forEach((l, i) => (out += GREY + (i ? '  ' : '> ') + l + RESET + '\r\n'));
          out += '\r\n';
        }
        for (const l of lines) out += l + '\r\n';
        // the input box without its hint line under it
        const rule = GREY + '\u2500'.repeat(Math.max(10, s.cols)) + RESET;
        out += rule + '\r\n> \r\n' + rule + ESC + '1A\r' + ESC + '3G';
        s._out(out);
      }
    },
    status(name, status, reply) {
      const a = getDb().agents.find((x) => x.name === name);
      if (!a) return false;
      a.status = status;
      a.lastActive = Date.now();
      if (reply) a.lastReply = reply;
      emitAgents();
      return true;
    },
    say(name, m) {
      const a = getDb().agents.find((x) => x.name === name);
      if (!a) return null;
      chatOf(a);
      const msg = addMsg(a, m);
      if (m.role === 'assistant') a.lastReply = m.text;
      emitAgents();
      return msg.id;
    },
    done(name, msgId, output) {
      const a = getDb().agents.find((x) => x.name === name);
      const m = a && chatOf(a).find((x) => x.id === msgId);
      if (!m) return false;
      changeMsg(m, { tool: { ...m.tool, status: 'ok', ...(output ? { output } : {}) } });
      emitAgents();
      return true;
    },
    note(title, text, where, files) {
      const d = getDb();
      const now = Date.now();
      const n = { id: newNoteId(), title, text, createdAt: now, updatedAt: now, spaceId: where[0], projectId: where[1] || null, placedBy: 'user', placing: false, reason: null, confidence: null,
        attachments: (files || []).map((f) => ({ ...attachment(f.name, f), addedAt: now })) };
      notesDb(d).unshift(n);
      emitNote(d, n);
      return n.id;
    },
  });
}
`;

function swap(code, from, to) {
  if (!code.includes(from)) throw new Error(`yc-world: web/src/fixtures.js changed shape, missing: ${from.slice(0, 90)}`);
  return code.replace(from, to);
}

export function patch(code) {
  code = swap(code, 'const DEMO_SPACE_DEFS = [', 'const DEMO_SPACE_DEFS_SMALL = [');
  code = swap(code, 'const DEMO_AGENT_DEFS = [', 'const DEMO_AGENT_DEFS_SMALL = [');
  code = swap(code, 'const DEMO_SPACE_ACCOUNT = {', `const DEMO_SPACE_DEFS = ${SPACES};\nconst DEMO_AGENT_DEFS = ${AGENTS};\nconst DEMO_SPACE_ACCOUNT = ${ACCOUNTS};\nconst DEMO_SPACE_ACCOUNT_SMALL = {`);
  code = swap(code, 'function buildNotes(d) {\n  if (DEMO) return [];', 'function buildNotes(d) {');
  code = swap(code, '  const tomorrow9 = new Date(now + DAY).setHours(9, 0, 0, 0);\n', '  const tomorrow9 = new Date(now + DAY).setHours(9, 0, 0, 0);\n  if (DEMO) return ycNotes(mk, agentId, now, tomorrow9);\n');
  code = swap(code, "  const text = (x, y, t, size = 20, color = '#1e1e1e') => els.push(fitText(newElement('text', x, y, { text: t, originalText: t, fontSize: size, strokeColor: color })));\n",
    "  const text = (x, y, t, size = 20, color = '#1e1e1e') => els.push(fitText(newElement('text', x, y, { text: t, originalText: t, fontSize: size, strokeColor: color })));\n  if (DEMO) return ycBoards({ els, box, sticky, join, text, place });\n");
  code = swap(code, 'const moments = PROACTIVE ? [] : [', 'const moments = PROACTIVE ? [] : DEMO ? ycMoments(mk, now) : [');
  code = swap(code, "spaces: PROACTIVE === 'off' ? {} : { northwind: 'high', research: 'light' },", "spaces: PROACTIVE === 'off' ? {} : DEMO ? { acme: 'high', northwind: 'medium', side: 'medium', oss: 'light' } : { northwind: 'high', research: 'light' },");
  code = swap(code, "today: { date: '', spaces: PROACTIVE === 'off' ? {} : { northwind:", "today: { date: '', spaces: PROACTIVE === 'off' ? {} : DEMO ? { acme: { looks: 5, costUsd: 0.016 }, northwind: { looks: 3, costUsd: 0.009 }, side: { looks: 3, costUsd: 0.009 }, oss: { looks: 1, costUsd: 0.003 } } : { northwind:");
  // a message to a chat the stage plays: the person's message, the agent at work; the stage gives its steps and answer
  code = swap(code, "        addMsg(a, { role: 'user', text: body.text });\n        replyLater(", "        addMsg(a, { role: 'user', text: body.text });\n        if (globalThis.__ycQuiet.has(a.name)) return { ok: true, via };\n        replyLater(");
  return `${code}\n${MORE}`;
}
