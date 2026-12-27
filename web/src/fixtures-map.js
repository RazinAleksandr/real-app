// Made-up worlds for the Map's team prototypes (`?fixtures=1&mapset=few|team|fleet|many`): one lead chat and the chats
// it gave work to. Each helper: [spaceId, projectId, name, status, last active (min ago), task, { asked, replied, reply }].
//   asked / replied   minutes since the lead's last message to it / its last message back (none = it never reported)
const H = 60;
const D = 24 * H;
export const MAP_SETS = ['few', 'team', 'fleet', 'many'];

const lead = (space, project, reply) => [space, project, 'release-lead', 'working', 1, 'Ship the spring release: split the work, check every result, tell me when it is ready', { uc: 58, pinned: true, reply }];

const FEW = [
  lead('northwind', 'atlas', 'passkeys is done and checked. Waiting for the release notes.'),
  ['northwind', 'atlas', 'passkeys', 'idle', 12, 'Add passkey sign-in and its tests', { asked: 95, replied: 12, uc: 9, reply: 'Passkey sign-in works on both browsers; 14 tests pass.' }],
  ['northwind', 'ledger', 'release-notes', 'working', 2, 'Write the release notes from the merged changes', { asked: 9, uc: 4 }],
  ['northwind', 'atlas', 'scroll-jump', 'dormant', 5 * H, 'Reproduce the scroll jump on Safari', { solo: true, uc: 8 }],
  ['research', 'wiki', 'wiki-search', 'idle', 3 * H, 'Make wiki search find page titles first', { solo: true, uc: 11 }],
  ['personal', 'blog', 'next-post', 'dormant', 20 * H, 'Outline my next post', { solo: true, uc: 3 }],
];

const TEAM = [
  lead('northwind', 'atlas', 'Two parts are back. The migration waits for your answer, and billing-copy has gone quiet.'),
  ['northwind', 'atlas', 'passkeys', 'idle', 18, 'Add passkey sign-in and its tests', { asked: 150, replied: 18, uc: 9, reply: 'Passkey sign-in works on both browsers; 14 tests pass.' }],
  ['northwind', 'atlas', 'data-migration', 'needs_input', 6, 'Move the old sessions table to the new schema', { asked: 120, uc: 12, reply: 'The dry run is clean. Should I keep the old table for a week?' }],
  ['northwind', 'atlas', 'stream-fix', 'working', 1, 'Stop the stream from dropping its last token', { asked: 34, replied: 70, uc: 14 }],
  ['northwind', 'atlas', 'release-notes', 'working', 2, 'Write the release notes from the merged changes', { asked: 9, uc: 4 }],
  ['northwind', 'atlas', 'load-test', 'idle', 41, 'Run the load test at twice the usual traffic', { asked: 110, replied: 41, uc: 7, reply: 'p95 is 310 ms at double traffic; no errors.' }],
  ['northwind', 'atlas', 'billing-copy', 'dormant', 88, 'Rewrite the billing emails in plain words', { asked: 140, uc: 3, reply: 'I have drafted three of the five emails.' }],
  ['northwind', 'atlas', 'scroll-jump', 'dormant', 5 * H, 'Reproduce the scroll jump on Safari', { solo: true, uc: 8 }],
  ['northwind', 'atlas', 'tool-schemas', 'dormant', 2 * D, 'Validate every tool schema in CI', { solo: true, uc: 9 }],
  ['northwind', 'atlas', 'rate-limits', 'dormant', 3 * D, 'Per-user rate limits with a friendly message', { solo: true, uc: 6 }],
  ['northwind', 'ledger', 'ledger-export', 'idle', 4 * H, 'Export a month as CSV', { solo: true, uc: 10 }],
  ['northwind', 'design-system', 'button-focus', 'dormant', 26 * H, 'Give every button a visible focus ring', { solo: true, uc: 5 }],
  ['research', 'wiki', 'wiki-search', 'idle', 3 * H, 'Make wiki search find page titles first', { solo: true, uc: 11 }],
  ['research', 'voice-agents', 'voice-latency', 'dormant', 30 * H, 'Get end-to-end latency under 400 ms', { solo: true, uc: 20 }],
  ['personal', 'blog', 'next-post', 'dormant', 20 * H, 'Outline my next post', { solo: true, uc: 3 }],
];

const FLEET = [
  lead('northwind', null, 'Most parts are back and three are running. The migration and the pricing table wait for you.'),
  ['northwind', 'atlas', 'passkeys', 'idle', 18, 'Add passkey sign-in and its tests', { asked: 150, replied: 18, uc: 9, reply: 'Passkey sign-in works on both browsers; 14 tests pass.' }],
  ['northwind', 'atlas', 'data-migration', 'needs_input', 6, 'Move the old sessions table to the new schema', { asked: 120, uc: 12, reply: 'The dry run is clean. Should I keep the old table for a week?' }],
  ['northwind', 'atlas', 'stream-fix', 'working', 1, 'Stop the stream from dropping its last token', { asked: 34, replied: 70, uc: 14 }],
  ['northwind', 'ledger', 'invoice-totals', 'idle', 52, 'Fix the rounding in invoice totals', { asked: 170, replied: 52, uc: 6, reply: 'Totals now match to the cent; added 9 cases.' }],
  ['northwind', 'ledger', 'pricing-table', 'needs_input', 14, 'Update the pricing table for the new plans', { asked: 75, uc: 5, reply: 'Is the yearly discount 15% or 20%?' }],
  ['northwind', 'design-system', 'icon-sweep', 'working', 3, 'Replace the old icons on the settings pages', { asked: 48, uc: 7 }],
  ['northwind', 'aiops', 'load-test', 'idle', 41, 'Run the load test at twice the usual traffic', { asked: 110, replied: 41, uc: 7, reply: 'p95 is 310 ms at double traffic; no errors.' }],
  ['research', 'wiki', 'help-pages', 'idle', 66, 'Update the help pages for passkeys', { asked: 160, replied: 66, uc: 5, reply: 'Six pages updated, two new screenshots.' }],
  ['research', 'lab-dashboard', 'usage-panel', 'failed', 27, 'Add a usage panel for the new plans', { asked: 90, uc: 8 }],
  ['personal', 'blog', 'launch-post', 'working', 2, 'Draft the launch post', { asked: 20, uc: 3 }],
  ['personal', 'dotfiles', 'release-script', 'idle', 95, 'Make the release script stop on a dirty tree', { asked: 180, replied: 95, uc: 4, reply: 'It stops and lists the changed files.' }],
  ['research', 'wiki', 'glossary', 'dormant', 100, 'Add the new terms to the glossary', { asked: 155, uc: 2, reply: 'I started with the first four terms.' }],
  ['northwind', 'atlas', 'scroll-jump', 'dormant', 5 * H, 'Reproduce the scroll jump on Safari', { solo: true, uc: 8 }],
  ['northwind', 'atlas', 'tool-schemas', 'dormant', 2 * D, 'Validate every tool schema in CI', { solo: true, uc: 9 }],
  ['northwind', 'ledger', 'ledger-export', 'idle', 4 * H, 'Export a month as CSV', { solo: true, uc: 10 }],
  ['northwind', null, 'standup-notes', 'dormant', 25 * H, 'Collect what changed since yesterday', { solo: true, uc: 4 }],
  ['research', 'voice-agents', 'voice-latency', 'idle', 6 * H, 'Get end-to-end latency under 400 ms', { solo: true, uc: 20 }],
  ['research', 'proposals', 'grant-draft', 'dormant', 3 * D, 'First draft of the grant proposal', { solo: true, uc: 17 }],
  ['personal', 'home-lab', 'backup-check', 'dormant', 2 * D, 'Check that last night’s backup restores', { solo: true, uc: 5 }],
  ['personal', 'recipe-box', 'import-recipes', 'dormant', 4 * D, 'Import recipes from a folder of text files', { solo: true, uc: 6 }],
];

// The owner's scale: 140 chats, a lead with 25 helpers, a second lead with three, seven branches.
function many() {
  const out = [...FLEET];
  const more = [
    ['northwind', 'atlas', 'search-ranking'], ['northwind', 'atlas', 'error-pages'], ['northwind', 'ledger', 'tax-rules'], ['northwind', 'aiops', 'alert-tuning'],
    ['northwind', 'agent-evals', 'eval-refresh'], ['northwind', 'design-system', 'dark-contrast'], ['research', 'voice-agents', 'voice-prompts'], ['research', 'proposals', 'budget-sheet'],
    ['research', 'lab-dashboard', 'chart-colours'], ['personal', 'home-lab', 'staging-box'], ['personal', 'contexts', 'window-restore'], ['personal', 'plant-monitor', 'sensor-retry'], ['northwind', 'agent-evals', 'flaky-evals'],
  ];
  more.forEach(([s, p, n], i) => out.push([s, p, n, i % 5 === 1 ? 'idle' : 'dormant', 4 * H + i * 170, `Finish ${n.replace('-', ' ')} for the release`, { asked: 8 * H + i * 190, replied: i % 6 === 5 ? undefined : 4 * H + i * 170, uc: 4 + i * 2 }]));
  out.push(['research', 'voice-agents', 'voice-lead', 'idle', 50, 'Bring the voice demo together', { solo: true, uc: 33 }]);
  out.push(['research', 'voice-agents', 'voice-mixer', 'working', 4, 'Mix the two microphones into one track', { lead: 'voice-lead', asked: 44, uc: 6 }]);
  out.push(['research', 'voice-agents', 'voice-captions', 'idle', 58, 'Show captions while someone speaks', { lead: 'voice-lead', asked: 140, replied: 58, uc: 9 }]);
  out.push(['research', 'wiki', 'voice-guide', 'dormant', 9 * H, 'Write the guide for the voice demo', { lead: 'voice-lead', asked: 11 * H, replied: 9 * H, uc: 5 }]);
  ['passkeys', 'invoice-totals', 'voice-latency', 'launch-post', 'grant-draft', 'ledger-export', 'load-test'].forEach((b, i) => {
    const src = out.find((x) => x[2] === b);
    out.push([src[0], src[1], `${b}-alt`, i === 2 ? 'idle' : 'dormant', 7 * H + i * 400, src[5], { solo: true, branch: b, uc: 6 + i }]);
  });
  return out;
}

export const mapSetDefs = (name) => ({ few: FEW, team: TEAM, fleet: FLEET, many: many() })[name];
export const mapSetScale = (name) => (name === 'many' ? 140 : 0);

// What the server keeps in `state.links`: "from>to" and the time of the last message.
export function mapSetLinks(defs, idOf) {
  const now = Date.now();
  const out = [];
  for (const [, , name, , , , x] of defs) {
    if (x.asked == null) continue;
    const to = idOf(name);
    const from = idOf(x.lead || 'release-lead');
    out.push({ from, to, at: now - x.asked * 60000 });
    if (x.replied != null) out.push({ from: to, to: from, at: now - x.replied * 60000 });
  }
  return out;
}

// The messages of the demo (Send messages): [from, to, the report's text; none = the lead asks]
export const MAP_PLAY = [
  ['release-lead', 'billing-copy'],
  ['stream-fix', 'release-lead', 'The last token arrives on slow connections too; added a test.'],
  ['release-lead', 'glossary'],
  ['release-notes', 'release-lead', 'The notes are ready: 11 changes, two need a screenshot.'],
  ['icon-sweep', 'release-lead', 'All 34 icons are replaced; no old ones left.'],
];
