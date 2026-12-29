// Fixtures mode: realistic in-memory data, a fake HTTP API, fake event stream and a fake terminal,
// so the UI is fully demoable without the Orbit server (`?fixtures=1`, or when /api/health fails).

import { indexed, mergeElements } from '../../server/lib/board-merge.js';
import { searchMessages } from '../../server/lib/history-rank.js';
import { queryTerms } from '../../server/lib/history-text.js';
import { hostCaps, slugify, IN_DEMO } from './lib.js';
import { PEOPLE, shareRequest } from './fixtures-share.js';
import { newElement, layoutLabel, fitText, reroute, bindEnd, emptyScene, STICKY } from './board.js';
import { TIDY, TIDY_AGENT_DEFS, makeTidyFixture } from './fixtures-tidy.js';

const HOME = '/Users/dev';
// `?fixtures=1&demo=simple`: the small made-up world of the video guide (demo/record.mjs). Without it nothing changes.
// `?fixtures=1&demo=app`: the same world, opened from Real itself (Try the Demo, lib.js IN_DEMO).
const DEMO = ['simple', 'app'].includes(new URLSearchParams(globalThis.location?.search || '').get('demo'));
// `?fixtures=1&demo=new`: a first start: no Space yet, and chats from earlier in folders that are in no Space (Other).
// Add one sample question to the empty first-run world for the interactive tour.
const TOUR = new URLSearchParams(globalThis.location?.search || '').get('demo') === 'tour';
const NEW_USER = TOUR || new URLSearchParams(globalThis.location?.search || '').get('demo') === 'new';
// `?proactive=off`: the proactive layer off everywhere; `?proactive=quiet`: on, with nothing to show.
const PROACTIVE = new URLSearchParams(globalThis.location?.search || '').get('proactive') || '';
// ?machines=1: a second machine in this Real (server lib/machines.js), Homelab, with one Space and its chats. Its
// ids end with ~<short id>, as the server lists them.
const MACHINES = !DEMO && !NEW_USER && new URLSearchParams(globalThis.location?.search || '').get('machines') === '1';
const LAB = 'Hm7kQ2xa';
// New Space → Where and Add Computer…: the hosts of the fixture ~/.ssh/config (homelab is the computer above when it is
// on): build-box connects, gpu has no Real, nas refuses the key
const FIXTURE_SSH_HOSTS = [
  { host: 'homelab', hostName: '10.0.0.7', user: 'dev' },
  { host: 'build-box', hostName: 'build.example', user: 'dev' },
  { host: 'gpu', hostName: 'gpu.example', user: null },
  { host: 'nas', hostName: 'nas.example', user: 'admin' },
];
const MACHINE_DEFS = MACHINES ? [{ id: `${LAB}Vt3pR9sLw0eYc2`, short: LAB, name: 'Homelab', ssh: 'homelab', status: 'online', error: null, lastSeen: Date.now(), version: '0.8.0', host: 'server' }] : [];
const LAB_SPACE_DEFS = [
  { id: `lab~${LAB}`, title: 'Lab', root: '/home/dev/lab', chromeProfile: null, projects: ['models', 'pipeline'], titles: {}, windows: null, machine: LAB },
];
const LAB_AGENT_DEFS = [
  [`lab~${LAB}`, 'models', 'train-small-model', 'working', 3, 'Train the small model on the cleaned set and report the loss', { codex: true, uc: 5, reply: 'Epoch 3 of 10, loss 1.82 and falling. About 40 minutes left.' }],
  [`lab~${LAB}`, 'pipeline', 'nightly-import', 'needs_input', 9, 'Make the nightly import skip files it has seen', { uc: 7, reply: 'I can keep a list of hashes or compare dates. Which do you prefer?' }],
  [`lab~${LAB}`, null, 'disk-usage', 'dormant', 2 * D, 'What fills the data disk?', { run: 'root', uc: 3 }],
];
// `?fixtures=1&features=journalActions,sessionSearch,proactive`: the features on hold, as config.json turns them on for a
// server.
const ON = new Set((new URLSearchParams(globalThis.location?.search || '').get('features') || '').split(','));
const FEATURES = { journalActions: ON.has('journalActions'), sessionSearch: ON.has('sessionSearch'), proactive: ON.has('proactive') };
function requireFeature(name) {
  if (!FEATURES[name]) throw new FixtureHttpError(404, { error: 'feature_off', message: 'This feature is off in this version of Real.' });
}
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let seed = 7;
function rnd() {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
}
function uuid() {
  const hex = () => Math.floor(rnd() * 16).toString(16);
  const part = (n) => Array.from({ length: n }, hex).join('');
  return `${part(8)}-${part(4)}-4${part(3)}-a${part(3)}-${part(12)}`;
}

const SPACE_DEFS = [
  {
    id: 'northwind', title: 'Northwind', root: `${HOME}/work/northwind`, chromeProfile: 'Default',
    projects: ['atlas', 'ledger', 'agent-evals', 'aiops', 'design-system'],
    titles: { atlas: 'Atlas', aiops: 'AIOps' },
    // Copies of one Git repository (server: spaces.js groupCopies): atlas holds a bare repository and its worktrees,
    // the main copy first; ledger is a plain clone (its folder is its only copy).
    copies: { atlas: [['atlas-main', 'main'], ['atlas-passkeys', 'feat/passkeys'], ['atlas-streaming', 'fix/stream-flush']], ledger: [['', 'main']] },
    // Open on three desktops (Real.app saves windows per desktop); the user is on desktop 2.
    windows: {
      chromeWindows: 3, vscodeOpen: true, windowCount: 7, mode: 'desktops', desktops: [1, 2, 3], here: 2, need: [],
      list: [
        { desktop: 1, kind: 'chrome', title: 'Chrome', detail: '14 tabs · Atlas roadmap', wid: 4101 },
        { desktop: 1, kind: 'chrome', title: 'Chrome', detail: '6 tabs · Grafana', wid: 4102 },
        { desktop: 2, kind: 'code', title: 'atlas', detail: 'VS Code · 9 files · 2 Claude chats', folder: `${HOME}/work/northwind/atlas`, wid: 4103 },
        { desktop: 2, kind: 'finder', title: 'atlas', detail: 'Finder · ~/work/northwind/atlas', folder: `${HOME}/work/northwind/atlas`, wid: 4104 },
        { desktop: 2, kind: 'chrome', title: 'Chrome', detail: '4 tabs · Atlas pull requests', wid: 4105 },
        { desktop: 3, kind: 'code', title: 'ledger', detail: 'VS Code · 5 files · 1 Claude chat', folder: `${HOME}/work/northwind/ledger`, wid: 4106 },
        { desktop: 3, kind: 'cursor', title: 'agent-evals', detail: 'Cursor · 3 files', folder: `${HOME}/work/northwind/agent-evals`, wid: 4107 },
      ],
    },
  },
  {
    id: 'research', title: 'Research', root: `${HOME}/work/fabrikam`, chromeProfile: 'Profile 2',
    projects: ['voice-agents', 'proposals', 'lab-dashboard', 'wiki'],
    titles: {},
    // Closed; its windows were saved on one desktop.
    windows: {
      chromeWindows: 0, vscodeOpen: false, windowCount: 0, mode: 'single', desktops: [1], here: 1, need: [],
      list: [
        {
          desktop: 1, kind: 'chrome', title: 'Chrome', detail: '3 tabs · Voice agent papers', key: 'chrome:1', open: false,
          tabs: [
            { title: 'Voice agent papers', url: 'https://papers.example/voice-agents' },
            { title: 'Latency notes', url: 'https://wiki.example/latency' },
            { title: 'Lab dashboard', url: 'https://lab.example/dashboard' },
          ],
        },
        { desktop: 1, kind: 'code', title: 'voice-agents', detail: 'VS Code · 4 files · 1 Claude chat', folder: `${HOME}/work/fabrikam/voice-agents`, key: `code:${HOME}/work/fabrikam/voice-agents`, open: false },
      ],
    },
  },
  {
    id: 'personal', title: 'Personal', root: `${HOME}/work/projects`, chromeProfile: 'Profile 1',
    projects: ['orbit', 'dotfiles', 'home-lab', 'blog', 'contexts', 'recipe-box', 'plant-monitor'],
    titles: {},
    windows: { chromeWindows: 0, vscodeOpen: false },
  },
];

// [spaceId, projectId|null, name, status, ageMinutes, lastPrompt, extra]
// extra.run: 'root' = runs in the Space root (default: in the project folder when projectId is set).
// extra.src: 'inferred' | 'manual' for root-run chats that belong to a project (default 'inferred').
// extra.uc: userCount; extra.reply: last reply.
const H = 60;
const D = 24 * 60;
const AGENT_DEFS = [
  // Northwind: most chats run in the root and are about atlas; a few run inside atlas/.
  ['northwind', 'atlas', 'atlas-main', 'working', 2, 'Wire the new doc-search tool into the atlas tool router and add tests', { pinned: true, uc: 64, reply: 'Router tests pass locally. Now adding the schema snapshot for doc_search and checking the streaming path.' }],
  ['northwind', 'atlas', 'atlas-evals', 'needs_input', 6, 'Run the **eval suite** against the staging model and compare with last week', { run: 'root', uc: 31, reply: 'Staging scores `0.81` vs 0.84 last week; the drop is all in multi-tool questions. Should I rerun with the old [system prompt](https://docs.example/prompt) to confirm?' }],
  ['northwind', 'atlas', 'atlas-ui-polish', 'idle', 95, 'Make the chat panel scroll position stick when new messages stream in', { run: 'root', src: 'manual', uc: 18, reply: 'Done. Scroll now sticks unless you scrolled up; added a "jump to latest" pill. PR #4821.' }],
  ['northwind', 'atlas', 'query-helper', 'working', 3, 'Explain and fix errors in user SQL queries before sending them to the model', { run: 'root', uc: 55, reply: 'Collected 40 real query errors from the logs; grouping them by cause before writing the fixer prompt.' }],
  ['northwind', 'atlas', 'doc-search-tool', 'idle', 5 * H, 'Design the doc_search tool: inputs, ranking, how to rank near-duplicate pages', { run: 'root', uc: 40, reply: 'Spec is in docs/tools/doc_search.md: recency-aware ranking, returns top 5 with snippets.' }],
  ['northwind', 'atlas', 'atlas-streaming', 'idle', 3 * H, 'Fix the SSE stream dropping the last token on slow connections', { uc: 22, reply: 'The proxy buffered the final chunk. Flushing on [DONE] fixes it; added a regression test.' }],
  ['northwind', 'atlas', 'atlas-latency-trace', 'failed', 7 * H, 'Trace where the first-token latency goes for long chats', { run: 'root', uc: 12 }],
  ['northwind', 'atlas', 'atlas-context-window', 'idle', 26 * H, 'Summarise old turns when a chat gets close to the context limit', { run: 'root', uc: 27 }],
  ['northwind', 'atlas', 'chat-panel-scroll', 'dormant', 1 * D + 3 * H, 'Reproduce the scroll jump on Safari', { run: 'root', uc: 8 }],
  ['northwind', 'atlas', 'news-summary-tool', 'dormant', 2 * D, 'Add a news summary tool that cites sources', { run: 'root', uc: 19 }],
  ['northwind', 'atlas', 'reminders-tool-schema', 'dormant', 2 * D + 5 * H, 'Let atlas create reminders: tool schema and confirmation step', { run: 'root', uc: 15 }],
  ['northwind', 'atlas', 'atlas-rate-limits', 'dormant', 3 * D, 'Per-user rate limits with a friendly message', { run: 'root', uc: 6 }],
  ['northwind', 'atlas', 'atlas-tool-schemas', 'dormant', 4 * D, 'Validate every tool schema in CI', { uc: 9 }],
  ['northwind', 'atlas', 'shortlist-tool', 'dormant', 4 * D + 6 * H, 'Read and edit shortlists from atlas', { run: 'root', uc: 11 }],
  ['northwind', 'atlas', 'atlas-feedback-buttons', 'dormant', 5 * D, 'Thumbs up/down with a reason picker', { run: 'root', src: 'manual', uc: 5 }],
  ['northwind', 'atlas', 'atlas-markdown-tables', 'dormant', 6 * D, 'Render markdown tables in the chat panel', { run: 'root', uc: 7 }],
  ['northwind', 'atlas', 'atlas-i18n', 'dormant', 8 * D, 'Answer in the user locale; check the Russian and Japanese prompts', { run: 'root', uc: 14 }],
  ['northwind', 'atlas', 'atlas-auth-refresh', 'dormant', 9 * D, 'Token refresh breaks long streams', { run: 'root', uc: 4 }],
  ['northwind', 'atlas', 'atlas-e2e-tests', 'dormant', 9 * D + 4 * H, 'Playwright e2e for the chat panel', { uc: 14 }],
  ['northwind', 'atlas', 'tool-call-retries', 'dormant', 10 * D, 'Retry failed tool calls once with backoff', { run: 'root', uc: 9 }],
  ['northwind', 'atlas', 'atlas-release-notes', 'dormant', 11 * D, 'Draft release notes for atlas 1.8', { run: 'root', uc: 3 }],
  ['northwind', 'atlas', 'metrics-tool', 'dormant', 12 * D, 'Metrics tool: revenue, churn, margins', { run: 'root', uc: 21 }],
  ['northwind', 'atlas', 'atlas-a11y', 'dormant', 13 * D, 'Keyboard and screen reader pass over the chat panel', { run: 'root', uc: 6 }],
  ['northwind', 'atlas', 'page-snapshot-tool', 'dormant', 14 * D, 'Attach a page snapshot to answers', { run: 'root', uc: 17 }],
  ['northwind', 'atlas', 'session-memory', 'dormant', 15 * D, 'Remember user preferences across chats', { run: 'root', uc: 10 }],
  ['northwind', 'atlas', 'atlas-error-states', 'dormant', 16 * D, 'Design the error states for tool failures', { run: 'root', uc: 4 }],
  ['northwind', 'atlas', 'system-prompt-v3', 'dormant', 17 * D, 'Rewrite the system prompt, keep evals green', { run: 'root', uc: 33 }],
  ['northwind', 'atlas', 'atlas-telemetry', 'dormant', 18 * D, 'Which tools are used, how often they fail', { run: 'root', uc: 5 }],
  ['northwind', 'atlas', 'prompt-cache-spike', 'dormant', 19 * D, 'Spike: prompt caching for the system prompt', { run: 'root', uc: 8 }],
  ['northwind', 'atlas', 'atlas-old-spike', 'dormant', 12 * D, 'Spike: streaming tool calls over SSE', { archived: true, uc: 6 }],
  ['northwind', 'ledger', 'ledger-perf', 'working', 4, 'Profile the ledger table render with 5k rows and remove the layout thrash', { uc: 26, reply: 'Found it: column auto-size measures every cell. Switching to sampled measurement.' }],
  ['northwind', 'ledger', 'ledger-filters', 'live_elsewhere', 12, 'Add the "overdue invoices" filter end to end', { pid: 48211, uc: 13 }],
  ['northwind', 'ledger', 'ledger-flaky-tests', 'failed', 300, 'Find out why sort.test.ts fails on CI only', { run: 'root', uc: 9 }],
  ['northwind', 'ledger', 'ledger-export-csv', 'dormant', 6 * D, 'Export the current ledger view to CSV', { run: 'root', uc: 5 }],
  ['northwind', 'agent-evals', 'evals-swebench', 'working', 9, 'Run the SWE-bench lite subset with the new harness and report the pass rate', { uc: 29, reply: 'Batch 3/5 done: 41% so far, up from 37%.' }],
  ['northwind', 'agent-evals', 'evals-report', 'dormant', 3 * D, 'Write the weekly harness comparison report', { run: 'root', uc: 7 }],
  ['northwind', 'agent-evals', 'evals-cost-table', 'dormant', 7 * D, 'Cost per solved task for each harness', { run: 'root', uc: 4 }],
  ['northwind', 'aiops', 'aiops-mcp-tools', 'needs_input', 18, 'Add pagination to search_logs and update the tool schema', { uc: 16, reply: 'Cursor or page number? The logs backend supports both; cursors are stable under new writes.' }],
  ['northwind', 'aiops', 'aiops-docs', 'idle', 240, 'Regenerate the tool reference docs from the schemas', { uc: 6 }],
  ['northwind', null, 'weekly-notes', 'idle', 26 * H, 'Summarise this week in Northwind: merged PRs, incidents, decisions', { uc: 12, reply: 'Draft in notes/2026-w49.md: 23 merged PRs, one incident (queue delay), two decisions.' }],
  ['northwind', null, 'slack-digest', 'idle', 8 * H, 'Digest the #atlas and #ledger channels since Monday', { uc: 9 }],
  ['northwind', null, 'standup-summary', 'dormant', 1 * D + 2 * H, 'Write my standup from yesterday’s commits', { uc: 30 }],
  ['northwind', null, 'jira-triage', 'dormant', 3 * D, 'Triage the new Jira tickets assigned to me', { uc: 11 }],
  ['northwind', null, 'oncall-handoff', 'dormant', 5 * D, 'Prepare the on-call handoff notes', { uc: 4 }],
  ['northwind', null, 'perf-review-notes', 'dormant', 10 * D, 'Collect what I shipped this half', { uc: 8 }],

  // Research
  ['research', null, 'research-planning', 'needs_input', 3, 'Coordinate the voice latency work and the dashboard alerts', { uc: 24, reply: 'voice-latency is blocked on a GPU choice; dash-gpu-usage is done. Approve moving latency tests to the A100 node?' }],
  ['research', 'voice-agents', 'voice-wakeword', 'working', 1, 'Retrain the wake-word model on the new 48 kHz recordings', { uc: 38, reply: 'Epoch 4/10, false accepts at 0.8% and falling.' }],
  ['research', 'voice-agents', 'voice-latency', 'needs_input', 7, 'Get end-to-end latency under 400 ms: measure each stage first', { run: 'root', parent: 'research-planning', asked: 95, uc: 20, reply: 'TTS is 180 ms of the 520. Try the streaming vocoder (needs a GPU with 24 GB)?' }],
  ['research', 'voice-agents', 'streaming-vocoder', 'working', 2, 'Try the streaming vocoder on the A100 node', { run: 'root', branch: 'voice-latency', uc: 22, reply: 'Streaming vocoder runs; TTS is down to 70 ms, measuring the whole chain now.' }],
  // a branch whose background job still has its source's id (/branch in it): resuming voice-dataset-clean asks first
  ['research', 'voice-agents', 'vad-threshold-sweep', 'idle', 4 * H, 'Sweep VAD thresholds on the noisy set', { run: 'root', branch: 'voice-dataset-clean', holds: true, uc: 9 }],
  ['research', 'voice-agents', 'voice-dataset-clean', 'dormant', 2 * D, 'Drop clips with clipping or long silences', { run: 'root', uc: 14 }],
  ['research', 'voice-agents', 'voice-demo-script', 'dormant', 6 * D, 'Script for the Friday demo', { run: 'root', uc: 5 }],
  ['research', 'proposals', 'proposal-eu-grant', 'live_elsewhere', 35, 'Tighten section 2.3 (methodology) to two pages', { pid: 51022, uc: 22 }],
  ['research', 'proposals', 'proposal-budget', 'dormant', 5 * D, 'Recompute the budget table with the new GPU-hour rates', { run: 'root', uc: 7 }],
  ['research', 'proposals', 'proposal-related-work', 'dormant', 9 * D, 'Related work for the speech section', { run: 'root', uc: 12 }],
  ['research', 'lab-dashboard', 'dash-gpu-usage', 'idle', 50, 'Add a per-team GPU usage panel with a 7-day trend', { parent: 'research-planning', asked: 160, replied: 50, uc: 11, reply: 'Panel added with a 7-day trend per team; deployed to staging.' }],
  ['research', 'lab-dashboard', 'dash-alerts', 'failed', 130, 'Route node-down alerts to the on-call channel', { run: 'root', uc: 6 }],
  ['research', 'wiki', 'wiki-cleanup', 'dormant', 9 * D, 'Merge the duplicate onboarding pages and fix broken links', { run: 'root', src: 'manual', uc: 5 }],
  ['research', null, 'research-inbox-triage', 'idle', 7 * H, 'Triage the shared inbox and draft replies for the urgent ones', { uc: 10 }],
  ['research', null, 'reading-group-notes', 'dormant', 4 * D, 'Notes for Thursday’s reading group', { uc: 6 }],
  ['research', null, 'travel-reimbursement', 'dormant', 12 * D, 'Fill in the reimbursement form from my receipts', { uc: 3 }],

  // Personal: mostly folder chats
  ['personal', 'orbit', 'orbit-web', 'working', 0, 'Build the Real web UI against SPEC.md', { uc: 70, reply: 'Map view is in; now checking the sidebar grouping against real data.' }],
  ['personal', 'orbit', 'orbit-server', 'live_elsewhere', 2, 'Build the Real server against SPEC.md', { pid: 60311, uc: 52 }],
  ['personal', 'orbit', 'orbit-map-design', 'idle', 40, 'How should the Map show chats that run in the Space root?', { run: 'root', branch: '(deleted)', uc: 15 }],
  ['personal', 'orbit', 'orbit-spec-review', 'dormant', 1 * D, 'Review SPEC.md for contradictions', { run: 'root', uc: 6 }],
  ['personal', 'dotfiles', 'dotfiles-zsh', 'idle', 20 * H, 'Speed up zsh startup, it takes 900 ms', { uc: 9, reply: 'Down to 140 ms: lazy-load nvm and pyenv, cache compinit.' }],
  ['personal', 'home-lab', 'homelab-backup', 'dormant', 6 * D, 'Set up restic backups of the NAS to B2', { run: 'root', pinned: true, uc: 18 }],
  ['personal', 'contexts', 'contexts-menubar', 'dormant', 3 * D, 'Menu bar item that switches contexts', { uc: 16 }],
  ['personal', 'contexts', 'contexts-vscode-ext', 'dormant', 8 * D, 'VS Code extension: remember Claude terminals per context', { uc: 24 }],
  ['personal', 'recipe-box', 'recipe-box-ingest', 'dormant', 2 * D, 'Import recipes from saved links and pull out the ingredients', { uc: 13 }],
  ['personal', 'recipe-box', 'recipe-box-ui', 'dormant', 10 * D, 'Two-pane view with a shopping-list sidebar', { uc: 9 }],
  ['personal', 'plant-monitor', 'plant-prototype', 'dormant', 11 * D, 'Prototype soil-moisture alerts on an ESP32', { run: 'root', uc: 7 }],
  ['personal', 'blog', 'blog-draft', 'dormant', 15 * D, 'Draft a post about background agents', { archived: true, uc: 4 }],
  ['personal', null, 'laptop-cleanup', 'idle', 5 * H, 'What is using 80 GB in ~/Library?', { uc: 8 }],
  ['personal', null, 'weekend-plans', 'dormant', 2 * D, 'Plan a weekend in the mountains', { uc: 5 }],
  ['personal', null, 'tax-docs-checklist', 'dormant', 9 * D, 'Checklist of documents for the tax return', { uc: 4 }],
  // Codex chats (extra.codex): the same Spaces, another coding agent.
  ['northwind', 'ledger', 'ledger-csv-import', 'working', 1, 'Make the CSV import accept semicolon-separated files', { codex: true, run: 'root', src: 'manual', uc: 4, reply: 'Detecting the delimiter from the header line now; adding tests for both formats.' }],
  ['personal', 'dotfiles', 'brewfile-cleanup', 'idle', 70, 'Clean up the Brewfile: drop what I no longer use', { codex: true, uc: 6, reply: 'Removed 14 formulae nothing calls; the Brewfile now installs in 3 minutes.' }],
];

const FILLER_WORDS = ['cache', 'flags', 'retry', 'schema', 'metrics', 'docs', 'review', 'export', 'tests', 'perf', 'auth', 'ui', 'logs', 'deploy', 'notes', 'spike'];

// ?bigteam=1: two lead chats after weeks of work. research-planning has 44 chats: three work, one has waited for days,
// a few stopped today, most are old. jira-triage has more, all of them done long ago.
const BIG_TEAM = new URLSearchParams(globalThis.location?.search || '').has('bigteam');
function bigTeamDefs() {
  const at = (i) => [['research', 'voice-agents'], ['research', 'lab-dashboard'], ['research', 'wiki'], ['northwind', 'atlas'], ['northwind', 'ledger']][i % 5];
  const helper = (parent, name, i, status, ago, asked, replied, reply) =>
    [...at(i), name, status, ago, `${name.replace(/-/g, ' ')}: make the change, test it and report back`, { run: 'root', uc: 4 + (i % 9), parent, asked, ...(replied && { replied }), reply }];
  const lead = 'research-planning';
  return [
    helper(lead, 'speech-cache', 0, 'working', 1, 26, null, 'Two of three caches are in.'),
    helper(lead, 'usage-charts', 1, 'working', 3, 12, null, 'Drawing the weekly chart.'),
    helper(lead, 'search-titles', 2, 'working', 6, 75, null, 'Checking the ranking on old pages.'),
    helper(lead, 'pricing-question', 3, 'needs_input', 3 * D, 4 * D, null, 'Is the yearly discount 15% or 20%?'),
    helper(lead, 'nightly-import', 4, 'failed', 5 * H, 6 * H, null, 'The import stopped at row 1200.'),
    helper(lead, 'old-import', 0, 'failed', 6 * D, 7 * D, null, 'The import stopped at the first row.'),
    ...['wake-words', 'panel-colors', 'page-links', 'invoice-dates'].map((n, i) => helper(lead, n, i, i % 2 ? 'dormant' : 'idle', (2 + 4 * i) * H, (4 + 4 * i) * H, (2 + 4 * i) * H, 'Done, the tests pass.')),
    ...['noise-filter', 'glossary-terms'].map((n, i) => helper(lead, n, i + 2, 'dormant', (3 + 6 * i) * H, (5 + 6 * i) * H, null, 'I have the first half.')),
    ...Array.from({ length: 30 }, (_, i) => {
      const ago = (2 + 0.6 * i) * D;
      return helper(lead, `${FILLER_WORDS[i % FILLER_WORDS.length]}-sprint-${1 + Math.floor(i / FILLER_WORDS.length)}`, i, 'dormant', ago, ago + 5 * H, i % 3 ? ago : null, i % 3 ? 'Done and checked.' : 'I started with the tests.');
    }),
    ...Array.from({ length: 48 }, (_, i) => helper('jira-triage', `ticket-${101 + i}`, i, 'dormant', (3 + 0.3 * i) * D, (4 + 0.3 * i) * D, (3 + 0.3 * i) * D, 'Fixed and closed.')),
  ];
}

function defaultReply(status, prompt) {
  if (status === 'failed' || !prompt) return null;
  const topic = prompt.replace(/[.:].*$/, '').toLowerCase();
  if (status === 'needs_input') return `Before I continue with "${topic}": which option do you prefer?`;
  if (status === 'working') return `Working on it: reading the relevant code for "${topic}" first.`;
  return `Done: ${topic}. Changes are committed on a branch; tests pass.`;
}

// The video guide's world (?demo=simple): three made-up Spaces, nine chats, one of each state that matters.
const DEMO_SPACE_DEFS = [
  { id: 'acme', title: 'Acme', root: `${HOME}/work/acme`, chromeProfile: 'Profile 1', projects: ['website', 'api'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
  { id: 'side', title: 'Side project', root: `${HOME}/side-project`, chromeProfile: 'Default', projects: ['mobile-app', 'landing'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
  { id: 'personal', title: 'Personal', root: `${HOME}/personal`, chromeProfile: 'Default', projects: ['blog'], titles: {}, windows: { chromeWindows: 0, vscodeOpen: false } },
];
const DEMO_AGENT_DEFS = [
  ['acme', 'website', 'fix-login-bug', 'idle', 35, 'Users get logged out after a page refresh. Find out why', { uc: 6, reply: 'Fixed: the session cookie expired too early. Added a test for it.' }],
  ['acme', 'website', 'dark-mode', 'needs_input', 2, 'Add a dark mode toggle to the header', { uc: 4, reply: 'The toggle is ready. Should dark mode follow the system setting by default?' }],
  ['acme', 'api', 'write-tests', 'idle', 50, 'Write API tests for signup, orders and login', { uc: 5, reply: 'Signup and orders are covered: 9 tests, all pass. Login is next.' }],
  ['acme', 'api', 'rate-limits', 'dormant', 26 * H, 'Add rate limits to the public API', { uc: 7, reply: 'Done: 100 requests a minute per key, with a clear error message.' }],
  ['side', 'mobile-app', 'onboarding-flow', 'working', 1, 'Build the three onboarding screens', { uc: 8, reply: 'Screens 1 and 2 are done. Now the last one, with the sign-up button.' }],
  ['side', 'mobile-app', 'push-notifications', 'dormant', 2 * D, 'Send a push notification when someone replies', { uc: 3 }],
  ['side', 'landing', 'pricing-page', 'idle', 3 * H, 'Make a simple pricing page with three plans', { uc: 5, reply: 'Done: Free, Pro and Team, with a monthly or yearly switch.' }],
  ['personal', 'blog', 'next-post', 'dormant', 20 * H, 'Outline my next post about learning to cook', { uc: 3 }],
  ['personal', null, 'weekly-plan', 'dormant', 2 * D, 'Plan my week: gym, groceries and the dentist', { uc: 2 }],
];
const DEMO_SPACE_ACCOUNT = { acme: 'acme', side: 'default', personal: 'default' };
const NEW_USER_AGENT_DEFS = [
  ['other', null, 'fix-login-bug', TOUR ? 'needs_input' : 'idle', 35, 'Users get logged out after a page refresh. Find out why', {
    cwd: `${HOME}/work/acme/website`, uc: 6, reply: TOUR ? 'I found the cookie that expires too early. Should I add a regression test for page refreshes?' : undefined,
  }],
  ['other', null, 'write-tests', 'dormant', 50, 'Write API tests for signup, orders and login', { cwd: `${HOME}/work/acme/api`, uc: 5 }],
  ['other', null, 'rate-limits', 'dormant', 26 * H, 'Add rate limits to the public API', { cwd: `${HOME}/work/acme/api`, uc: 7 }],
  ['other', null, 'onboarding-flow', 'dormant', 2 * D, 'Build the three onboarding screens', { cwd: `${HOME}/side-project/mobile-app`, uc: 8 }],
  ['other', null, 'pricing-page', 'dormant', 3 * D, 'Make a simple pricing page with three plans', { cwd: `${HOME}/side-project/landing`, uc: 5 }],
  ['other', null, 'weekly-plan', 'dormant', 4 * D, 'Plan my week: gym, groceries and the dentist', { cwd: HOME, uc: 2 }],
];

function buildState() {
  seed = 7;
  const now = Date.now();
  const spaces = (NEW_USER ? [] : DEMO ? DEMO_SPACE_DEFS : MACHINES ? [...SPACE_DEFS, ...LAB_SPACE_DEFS] : SPACE_DEFS).map((s) => ({
    ...(s.machine ? { machine: s.machine } : {}),
    id: s.id,
    title: s.title,
    root: s.root,
    chromeProfile: s.chromeProfile,
    folders: [s.root],
    windows: s.windows ? structuredClone(s.windows) : null,
    projects: s.projects.map((p) => ({
      id: p,
      title: s.titles[p] || p,
      path: `${s.root}/${p}`,
      ...(s.copies?.[p] && { checkouts: s.copies[p].map(([dir, branch], i) => ({ path: dir ? `${s.root}/${p}/${dir}` : `${s.root}/${p}`, branch, main: i === 0 })) }),
      agentCount: 0,
      lastActive: null,
    })),
  }));
  const byName = {};
  const inferred = new Map(); // id -> project the "automatic" mode picks
  const makeAgent = ([spaceId, projectId, name, status, age, lastPrompt, extra = {}]) => {
    const space = spaces.find((s) => s.id === spaceId) || { root: extra.cwd };
    const id = space.machine ? `${uuid()}~${space.machine}` : uuid();
    const root = !projectId || extra.run === 'root';
    const a = {
      ...(space.machine ? { machine: space.machine } : {}),
      id,
      short: extra.codex ? id.replace(/-/g, '').slice(-8) : id.slice(0, 8),
      name,
      spaceId,
      projectId,
      runsIn: root ? 'root' : 'project',
      projectSource: !projectId ? null : root ? extra.src || 'inferred' : 'folder',
      cwd: root ? space.root : `${space.root}/${projectId}`,
      parent: null,
      branchOf: null,
      branchedAt: null,
      status,
      attachable: !['live_elsewhere', 'dormant'].includes(status),
      pid: status === 'dormant' ? null : extra.pid || 40000 + Math.floor(rnd() * 20000),
      // the account whose background service knows the chat (running or stopped); null = plain history.
      // Everything here started before Northwind got its own account. Codex chats belong to their Codex home.
      account: extra.codex ? 'codex' : status === 'dormant' ? null : DEMO ? DEMO_SPACE_ACCOUNT[spaceId] : 'default',
      agentKind: extra.kind || (extra.codex ? 'codex' : 'claude'),
      lastActive: now - age * MIN - Math.floor(rnd() * 40) * 1000,
      lastPrompt,
      lastReply: extra.reply || defaultReply(status, lastPrompt),
      userCount: extra.uc ?? 2 + Math.floor(rnd() * 20),
      pinned: !!extra.pinned,
      pinnedAt: extra.pinned ? now - (extra.pinnedAgo ?? 3 * D) * MIN : null,
      archived: !!extra.archived,
      ...(extra.archived && { archivedAt: now - (extra.archived === true ? 3 : extra.archived) * D * MIN, archivedWhy: extra.why || 'you' }),
      ...(extra.gone && { _gone: true }),
      ...(TIDY && !extra.codex && !extra.kind && { expiresAt: now - age * MIN + 30 * D * MIN }), // Claude Code's own 30 days
      _parentName: extra.parent || null,
      _branchName: extra.branch || null, // a /branch copy of that chat
      _holds: !!extra.holds, // ...whose background job has that chat's id
    };
    if (root && projectId) inferred.set(id, projectId);
    byName[name] = a;
    return a;
  };
  const agents = (NEW_USER ? NEW_USER_AGENT_DEFS : DEMO ? DEMO_AGENT_DEFS : MACHINES ? [...AGENT_DEFS, ...LAB_AGENT_DEFS] : TIDY ? [...AGENT_DEFS, ...TIDY_AGENT_DEFS] : BIG_TEAM ? [...AGENT_DEFS, ...bigTeamDefs()] : AGENT_DEFS).map(makeAgent);
  // ?scale=N pads the demo with dormant root chats (performance checks with 125-210 chats)
  const scale = Math.min(400, Number(new URLSearchParams(globalThis.location?.search || '').get('scale')) || 0);
  for (let i = 0; agents.length < scale; i++) {
    const sp = spaces[i % spaces.length];
    const proj = rnd() < 0.8 ? sp.projects[Math.floor(rnd() * Math.min(3, sp.projects.length))].id : null;
    const w = FILLER_WORDS[i % FILLER_WORDS.length];
    agents.push(
      makeAgent([sp.id, proj, `${proj || 'misc'}-${w}-${i}`, 'dormant', Math.floor(rnd() * 20 * D), `Look into ${w} for ${proj || sp.title}`, { run: rnd() < 0.75 ? 'root' : undefined, uc: 2 + Math.floor(rnd() * rnd() * 120) }]),
    );
  }
  heldBy.clear();
  agents.forEach((a) => {
    if (a._parentName) a.parent = byName[a._parentName].id;
    // A branch of a chat that is gone (deleted) names an id no chat has. Its last two messages are its own.
    if (a._branchName) {
      a.branchOf = byName[a._branchName]?.id || '0dd0c0de-0000-4000-8000-00000000dead';
      a.branchedAt = a.lastActive - 70000;
    }
    if (a._holds) heldBy.set(a.branchOf, a.id);
    delete a._parentName;
    delete a._branchName;
    delete a._holds;
  });
  const signedIn = !globalThis.__orbitFixtureGoogleSignedOut;
  const google = { id: 'antigravity', agent: 'antigravity', configDir: null, path: '~/.gemini/antigravity-cli',
    loggedIn: signedIn, email: signedIn ? 'dev@personal.example' : null, authMethod: signedIn ? 'google' : null };
  // Qwen Code is set up in its own terminal (/auth): the model it runs names the account.
  const qwen = { id: 'qwen', agent: 'qwen', configDir: null, path: '~/.qwen', loggedIn: true, email: null, label: 'qwen3-coder-plus',
    authMethod: 'openai', signIn: 'terminal' };
  // Kimi Code installed, not set up yet: it signs in inside its chat (/login).
  const kimi = { id: 'kimi', agent: 'kimi', configDir: null, path: '~/.kimi-code', loggedIn: false, email: null, authMethod: null, signIn: 'terminal' };
  // OpenCode works without a sign-in (its free models): the model in its settings names the account.
  const opencode = { id: 'opencode', agent: 'opencode', configDir: null, path: '~/.config/opencode', loggedIn: true, email: null, label: 'opencode/big-pickle',
    authMethod: null, signIn: 'terminal' };
  // who wrote to whom and when (state.links on the server), from the minutes in the chats' definitions
  const links = [];
  const defs = NEW_USER ? NEW_USER_AGENT_DEFS : DEMO ? DEMO_AGENT_DEFS : BIG_TEAM ? [...AGENT_DEFS, ...bigTeamDefs()] : AGENT_DEFS;
  for (const [, , name, , , , x] of defs) {
    const pair = x?.asked && [byName[x.parent].id, byName[name].id];
    if (pair) links.push({ from: pair[0], to: pair[1], first: now - x.asked * 60000, last: now - x.asked * 60000 });
    if (pair && x.replied) links.push({ from: pair[1], to: pair[0], first: now - x.replied * 60000, last: now - x.replied * 60000 });
  }
  // Orbit has no sign-in of its own (Codex's, or an API key): the model it runs names the account.
  const orbit = { id: 'orbit', agent: 'orbit', configDir: null, path: '~/.orbit-agent', loggedIn: true, email: null, label: 'gpt-6.2-sol',
    authMethod: 'codex', signIn: 'terminal' };
  return {
    links,
    spaces,
    agents,
    remote: {
      enabled: false,
      token: 'f3c9a1d27b6e4c0d9a8b51e2',
      urls: [],
    },
    // Reach Real from anywhere (relay): off until turned on; one phone paired earlier
    relay: { enabled: false, offer: null, devices: [{ id: 'dev1', label: 'iPhone', created: Date.now() - 5 * 86400000, lastSeen: Date.now() - 3 * 3600000 }] },
    machines: MACHINE_DEFS.map((m) => ({ ...m })),
    trusted: new Set(),
    permissions: 'auto', // the default of new chats
    pushSubs: new Set(['https://web.push.apple.com/fixture-iphone']), // one phone already subscribed
    feedback: [],
    inferred,
    // Claude accounts (CLAUDE_CONFIG_DIR): the default ~/.claude is signed in to Fabrikam; Northwind has its own,
    // signed out (just created with "Separate account for this Space"); two more that no Space uses: the same Fabrikam
    // login in a second team (Fabrikam Labs, its own organization id) and another company's login (Contoso).
    // Codex accounts (CODEX_HOME): the default ~/.codex is signed in with ChatGPT and used by every Space.
    // label = orgName || email || dir name (computed in accountView)
    accounts: DEMO
      ? [
          { id: 'default', agent: 'claude', configDir: null, path: '~/.claude', loggedIn: true, email: 'you@example.com', orgName: null, authMethod: 'claude.ai' },
          { id: 'acme', agent: 'claude', configDir: `${HOME}/.claude-accounts/acme`, path: '~/.claude-accounts/acme', loggedIn: true, email: 'you@acme.example', orgName: 'Acme', authMethod: 'sso' },
          { id: 'codex', agent: 'codex', configDir: null, path: '~/.codex', loggedIn: true, email: 'you@example.com', orgName: null, plan: 'plus', authMethod: 'chatgpt' },
          google,
          qwen,
          kimi,
          opencode,
          orbit,
        ]
      : [
          { id: 'default', agent: 'claude', configDir: null, path: '~/.claude', loggedIn: true, email: 'user@fabrikam.example', orgId: 'f0a1b2c3-0001', orgName: 'Fabrikam', authMethod: 'claude.ai' },
          { id: 'northwind', agent: 'claude', configDir: `${HOME}/.claude-accounts/northwind`, path: '~/.claude-accounts/northwind', loggedIn: false, email: null, orgName: null, authMethod: null },
          { id: 'fabrikam-labs', agent: 'claude', configDir: `${HOME}/.claude-accounts/fabrikam-labs`, path: '~/.claude-accounts/fabrikam-labs', loggedIn: true, email: 'user@fabrikam.example', orgId: 'f0a1b2c3-0006', orgName: 'Fabrikam Labs', authMethod: 'claude.ai' },
          { id: 'contoso', agent: 'claude', configDir: `${HOME}/.claude-accounts/contoso`, path: '~/.claude-accounts/contoso', loggedIn: true, email: 'user@contoso.example', orgId: 'c0n7050-0001', orgName: 'Contoso', authMethod: 'claude.ai' },
          { id: 'codex', agent: 'codex', configDir: null, path: '~/.codex', loggedIn: true, email: 'dev@personal.example', orgName: null, plan: 'plus', authMethod: 'chatgpt' },
          google,
          qwen,
          kimi,
          opencode,
          orbit,
        ],
    spaceAccount: DEMO ? { ...DEMO_SPACE_ACCOUNT } : { northwind: 'northwind', research: 'default', personal: 'default' },
    spaceCodex: {}, // spaceId -> Codex account id (default: 'codex')
    logins: new Map(),
    loginSeq: 0,
    chats: new Map(), // agent id -> messages (built on first read, see chatOf)
    msgSeq: 0,
  };
}

let db = null;
const heldBy = new Map(); // chat id -> the branch whose background job has its id (after /branch in it)
function getDb() {
  if (!db) db = buildState();
  return db;
}

// ---------------------------------------------------------------- events

const listeners = new Set();
function emit(msg) {
  listeners.forEach((fn) => fn(msg));
}
function emitAgents() {
  emit({ type: 'agents', agents: getDb().agents.map((a) => ({ ...a })) });
}

let simTimer = null;
export function subscribeFixtureEvents(fn) {
  listeners.add(fn);
  setTimeout(() => fn({ type: 'agents', agents: getDb().agents.map((a) => ({ ...a })) }), 50);
  if (!simTimer && !DEMO) {
    // Gentle life: every ~25 s one agent changes state, starting 40 s after load.
    simTimer = setTimeout(function tick() {
      simulateStep();
      simTimer = setTimeout(tick, 20000 + rnd() * 15000);
    }, 40000);
  }
  return () => listeners.delete(fn);
}

function simulateStep() {
  const d = getDb();
  // a chat the user just sent a message to finishes that turn itself (finishLater), not at random
  const working = d.agents.filter((a) => a.status === 'working' && !a.archived && !((turnsDue.get(a.id) || 0) > Date.now()));
  const idle = d.agents.filter((a) => a.status === 'idle' && !a.archived);
  if (working.length && (rnd() < 0.6 || !idle.length)) {
    const a = working[Math.floor(rnd() * working.length)];
    const kind = rnd() < 0.5 ? 'needs_input' : 'done';
    a.status = kind === 'needs_input' ? 'needs_input' : 'idle';
    a.lastActive = Date.now();
    emitAgents();
    emit({ type: 'notify', agentId: a.id, kind, name: a.name });
  } else if (idle.length) {
    const a = idle[Math.floor(rnd() * idle.length)];
    a.status = 'working';
    a.lastActive = Date.now();
    emitAgents();
  }
}

// ---------------------------------------------------------------- API

export class FixtureHttpError extends Error {
  constructor(status, body) {
    super(body?.message || body?.error || `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

// ---------------------------------------------------------------- Accounts

const SHARED = ['antigravity', 'qwen', 'kimi', 'opencode', 'orbit']; // one sign-in on the computer for every Space
const labelOf = (a) => (a.provider ? [a.provider.model, a.provider.host].filter(Boolean).join(' · ') : null)
  || (a.agent === 'codex' ? a.email : a.orgName || a.email) || a.label
  || (a.agent === 'antigravity' ? 'Google account' : a.path.split('/').pop().replace(/^\./, ''));
const accountView = (a) => ({
  id: a.id, agent: a.agent, configDir: a.configDir, path: a.path, label: labelOf(a), loggedIn: a.loggedIn, email: a.email, orgId: a.orgId || null, orgName: a.orgName,
  plan: a.plan || null, problem: a.problem || null, ...(a.signIn && { signIn: a.signIn }), ...(a.provider && { provider: a.provider }),
});
function accountOfSpace(spaceId, kind = 'claude') {
  const d = getDb();
  if (SHARED.includes(kind)) return d.accounts.find((a) => a.agent === kind);
  const id = kind === 'codex' ? d.spaceCodex[spaceId] || 'codex' : d.spaceAccount[spaceId] || 'default';
  return d.accounts.find((a) => a.id === id) || d.accounts.find((a) => a.agent === kind);
}
function accountsView() {
  const d = getDb();
  return {
    accounts: d.accounts.map((a) => ({
      ...a,
      label: labelOf(a),
      isDefault: a.configDir === null,
      spaces: d.spaces.filter((s) => accountOfSpace(s.id, a.agent).id === a.id).map((s) => s.id),
    })),
    loginChanges: d.loginChanges || [],
  };
}

function usageView() {
  const now = Date.now();
    const claude = (cost, tok, models) => ({ cost, tokens: tok, unpricedTokens: 0, models });
  const codex = (tok, models) => ({ input: tok * 0.8, cached: tok * 0.5, output: tok * 0.2, reasoning: 0, tokens: tok, models });
  const byId = {
    default: {
      plan: 'max',
      limits: { source: 'claude', asOf: now, plan: 'max', available: true, fiveHour: { pct: 62.4, resetsAt: now + 2.25 * H },
        week: { pct: 84.1, resetsAt: now + 53 * H }, more: [{ label: 'Opus this week', pct: 35, resetsAt: now + 53 * H }] },
      today: claude(41.37, 52.4e6, [{ model: 'claude-opus-5-5', cost: 35.2, tokens: 40.1e6 }, { model: 'claude-sonnet-5-5', cost: 6.17, tokens: 12.3e6 }]),
      week: claude(286.5, 391e6, [{ model: 'claude-opus-5-5', cost: 241.8, tokens: 301e6 }, { model: 'claude-sonnet-5-5', cost: 43.9, tokens: 86e6 },
        { model: 'claude-haiku-5-5', cost: 0.8, tokens: 4e6 }]),
      // Research signed in to the same Fabrikam account from a config folder of its own: one card, both parts
      ids: ['default', 'research-login'],
      parts: [
        { id: 'default', path: '~/.claude', spaces: ['personal'], today: { cost: 30.12, tokens: 38.1e6 }, week: { cost: 201.4, tokens: 270e6 } },
        { id: 'research-login', path: '~/.claude-accounts/research', spaces: ['research'], today: { cost: 11.25, tokens: 14.3e6 }, week: { cost: 85.1, tokens: 121e6 } },
      ],
    },
    'fabrikam-labs': {
      plan: 'team',
      limits: { source: 'claude', asOf: now, plan: 'team', available: true, fiveHour: { pct: 12, resetsAt: now + 4.1 * H },
        week: { pct: 27.5, resetsAt: now + 101 * H }, more: [] },
      today: claude(3.4, 4.2e6, [{ model: 'claude-sonnet-5-5', cost: 3.4, tokens: 4.2e6 }]),
      week: claude(19.75, 26e6, [{ model: 'claude-sonnet-5-5', cost: 19.75, tokens: 26e6 }]),
    },
    contoso: {
      plan: 'team',
      limits: { source: 'claude', asOf: now, plan: 'team', available: true, fiveHour: { pct: 3, resetsAt: now + 1.5 * H },
        week: { pct: 9, resetsAt: now + 30 * H }, more: [] },
      today: claude(0, 0, []),
      week: claude(6.1, 5.3e6, [{ model: 'claude-opus-5-5', cost: 6.1, tokens: 5.3e6 }]),
    },
    northwind: {
      plan: null,
      limits: { source: 'claude', available: false, signedOut: true, fiveHour: null, week: null, more: [] },
      today: claude(0, 0, []),
      week: claude(12.8, 9.6e6, [{ model: 'claude-opus-5-5', cost: 12.8, tokens: 9.6e6 }]),
    },
    antigravity: {
      limits: accountOfSpace(null, 'antigravity').loggedIn
        ? { source: 'antigravity', asOf: now, available: true, more: [{ label: 'Gemini Models · Weekly', pct: 27, resetsAt: now + 98 * H }] }
        : { source: 'antigravity', available: false, signedOut: true, more: [] },
    },
    codex: {
      plan: 'plus',
      limits: { source: 'last turn', asOf: now - 25 * 60e3, plan: 'plus', available: true, fiveHour: { pct: 18, resetsAt: now + 3 * H, minutes: 300 },
        week: { pct: 41, resetsAt: now + 98 * H, minutes: 10080 }, more: [] },
      today: codex(1.9e6, [{ model: 'gpt-5-codex', tokens: 1.9e6 }]),
      week: codex(14.2e6, [{ model: 'gpt-5-codex', tokens: 14.2e6 }]),
    },
  };
  // Qwen Code, Kimi Code, OpenCode and Orbit report no limits or usage of their own: Usage has no card for them, as on a server.
  const accounts = accountsView().accounts.filter((a) => !['qwen', 'kimi', 'opencode', 'orbit'].includes(a.agent)).map((a) => ({
    id: a.id, agent: a.agent, label: a.label, spaces: a.spaces, loggedIn: a.loggedIn, ...(a.provider && { provider: a.provider }),
    ...(byId[a.id] || {
      plan: null,
      // an account without usage of its own here: signed out, or a fresh plan with nothing used yet
      limits: a.provider ? { source: 'provider', available: false, fiveHour: null, week: null, more: [] }
        : a.agent === 'claude' && a.loggedIn === false ? { source: 'claude', available: false, signedOut: true, fiveHour: null, week: null, more: [] }
        : a.agent === 'claude' && a.loggedIn ? { source: 'claude', asOf: now, available: true, fiveHour: { pct: 0, resetsAt: null }, week: { pct: 0, resetsAt: null }, more: [] }
          : { available: false, fiveHour: null, week: null, more: [] },
      today: claude(0, 0, []),
      week: claude(0, 0, []),
    }),
    ...(a.agent === 'claude' && a.problem === 'not_installed' ? { limits: { source: 'claude', available: false, notInstalled: true, fiveHour: null, week: null, more: [] } } : null),
  }));
  return { accounts, scannedAt: now - 20e3, scanMs: 140, priced: true };
}

// Sign-in: starting → waiting (with a url, then needsCode after ~2 s) → done when a code is submitted or after
// ~4.5 s. An email containing "fail", or a code containing "wrong", fails instead; DELETE cancels.
// Advanced lazily on each GET.
const LOGIN_WAIT_MS = 600;
const LOGIN_CODE_MS = 1800;
const LOGIN_DONE_MS = 4500;
function advanceLogin(l) {
  if (['done', 'failed', 'cancelled'].includes(l.state)) return;
  const t = Date.now() - l.startedAt;
  if (l.google || l.codex) {
    // Real on a server signs Codex in with a device code (codex login --device-auth): a page and a one-time code
    const device = l.codex && hostCaps.host === 'server';
    const head = l.google ? 'Sign in with Google:\n' : device
      ? 'Follow these steps to sign in with ChatGPT using device code authorization:\n\n1. Open this link in your browser and sign in to your account\n   '
      : 'Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\n';
    if (device) {
      l.urlValue = 'https://auth.openai.com/codex/device';
      l.deviceCode = 'FXTR-C0DE5';
    }
    // a device code waits for the person to type it, like Claude's pasted code
    if (t >= (device ? LOGIN_DONE_MS : LOGIN_CODE_MS + 600)) {
      const acc = getDb().accounts.find((a) => a.id === l.accountId);
      Object.assign(acc, { loggedIn: true, problem: null, email: acc.email || 'dev@personal.example',
        plan: l.google ? null : acc.plan || 'plus', authMethod: l.google ? 'google' : 'chatgpt' });
      l.state = 'done';
      l.output = `${head}${l.urlValue}\n\nSuccessfully logged in\n`;
    } else if (t >= LOGIN_WAIT_MS) {
      l.state = 'waiting';
      l.url = l.urlValue;
      l.output = `${head}${l.urlValue}\n`;
    }
    return;
  }
  const head = 'Opening browser to sign in…\n';
  const urlText = `Browser didn't open? Use the url below to sign in:\n\n${l.urlValue}\n`;
  if (l.failing && t >= LOGIN_CODE_MS) {
    l.state = 'failed';
    l.needsCode = false;
    l.output = `${head}${urlText}\nOAuth error: access_denied. ${l.email} is not allowed to sign in with this method; your organization may require SSO.\n`;
  } else if (l.code && /wrong|bad|invalid/i.test(l.code)) {
    l.state = 'failed';
    l.needsCode = false;
    l.output = `${head}${urlText}\nPaste code here if prompted > ********\nOAuth error: Invalid code. Please make sure the full code was copied.\n`;
  } else if (l.code || t >= LOGIN_DONE_MS) {
    const d = getDb();
    const acc = d.accounts.find((a) => a.id === l.accountId);
    const firstSpace = d.spaces.find((s) => accountOfSpace(s.id).id === acc.id);
    acc.loggedIn = true;
    acc.email = l.email || (acc.id === 'default' ? 'user@fabrikam.example' : `user@${slugify(firstSpace?.title || acc.id) || 'personal'}.example`);
    const domain = (acc.email.split('@')[1] || 'personal').split('.')[0];
    // an added account: another team of the login (a new organization id), named after its domain
    acc.orgName = acc.id === 'default' ? 'Fabrikam' : acc.created ? `${domain.charAt(0).toUpperCase()}${domain.slice(1)} Ops` : firstSpace?.title || 'Personal';
    if (acc.created) acc.orgId = `${domain}-ops-${acc.id}`;
    acc.authMethod = l.sso ? 'sso' : 'claude.ai';
    l.state = 'done';
    l.needsCode = false;
    l.output = `${head}${urlText}${l.code ? '\nPaste code here if prompted > ********\n' : ''}\nLogin successful.\n`;
  } else if (t >= LOGIN_WAIT_MS) {
    l.state = 'waiting';
    l.url = l.urlValue;
    l.needsCode = t >= LOGIN_CODE_MS;
    l.output = `${head}${urlText}${l.needsCode ? '\nPaste code here if prompted > ' : ''}`;
  } else {
    l.output = head;
  }
}
// An added account whose sign-in did not finish goes again (as the server removes its folder).
function dropUnfinished(l) {
  const d = getDb();
  const i = d.accounts.findIndex((a) => a.id === l.accountId && a.created && !a.loggedIn);
  if (i >= 0 && ['failed', 'cancelled'].includes(l.state)) {
    d.accounts.splice(i, 1);
    setTimeout(() => emit({ type: 'spaces' }), 30);
  }
}
function loginView(l) {
  advanceLogin(l);
  dropUnfinished(l);
  const acc = getDb().accounts.find((a) => a.id === l.accountId);
  const deviceCode = l.state === 'waiting' ? l.deviceCode || null : null;
  return { state: l.state, url: l.url, needsCode: l.needsCode, deviceCode, output: l.output, account: acc ? accountView(acc) : null };
}

// POST /api/agents and resumes in a Space whose account is signed out.
function requireSignedIn(spaceId, kind = 'claude', acc = accountOfSpace(spaceId, kind)) {
  if (SHARED.includes(kind)) return; // the terminal can sign in interactively
  if (acc.loggedIn === false) {
    if (acc.problem === 'not_installed') throw new FixtureHttpError(400, { error: 'not_installed', agent: kind, message: `${kind === 'codex' ? 'The Codex CLI' : 'Claude Code'} is not installed.` });
    throw new FixtureHttpError(401, {
      error: 'not_signed_in',
      agent: kind,
      account: acc.id,
      message: `${kind === 'codex' ? 'Codex' : 'Claude'} account ${acc.path} is not signed in. Sign in from the Space header first.`,
    });
  }
  if (kind === 'codex' && globalThis.__orbitFixtureOldCodex) {
    throw new FixtureHttpError(400, { error: 'codex_update_required', version: '0.134.0', minimum: '0.172.0', updateId: 'fixture', message: 'Update Codex to version 0.172.0 or later, then try again.' });
  }
}

function spacesView() {
  const d = getDb();
  // autosave: the server snapshots each Space's windows every 15 s (savedAt = last snapshot)
  const tick = Math.floor(Date.now() / 15000) * 15000;
  const out = d.spaces.map((s, i) => ({
    closed: false, // closed to other Spaces (server lib/closed-spaces.js)
    ...s,
    windows: s.windows ? structuredClone(s.windows) : null,
    savedAt: s.id === 'other' ? null : new Date(tick - i * 3000).toISOString(),
    autosave: s.id === 'other' ? null : { everySec: 15 },
    account: accountView(accountOfSpace(s.id)),
    accounts: Object.fromEntries(['claude', 'codex', ...SHARED].map((k) => [k, accountOfSpace(s.id, k)]).filter(([, a]) => a).map(([k, a]) => [k, accountView(a)])),
    projects: s.projects.map((p) => {
      const list = d.agents.filter((a) => a.spaceId === s.id && a.projectId === p.id);
      return {
        ...p,
        agentCount: list.length,
        lastActive: list.length ? Math.max(...list.map((a) => a.lastActive)) : null,
      };
    }),
  }));
  // Like the server: chats in no Space's folder are listed under the virtual Space Other (hidden by default).
  if (d.agents.some((a) => a.spaceId === 'other'))
    out.push({ id: 'other', title: 'Other', root: null, chromeProfile: null, folders: [], projects: [], windows: null, virtual: true });
  return out;
}

function addLink(d, from, to) {
  const at = Date.now();
  const old = d.links.find((l) => l.from === from && l.to === to);
  if (old) old.last = at;
  else d.links.push({ from, to, first: at, last: at });
  emit({ type: 'talk', source: from, target: to, at });
}

function graphView(spaceId) {
  const d = getDb();
  const nodes = [];
  const edges = [];
  const spaces = d.spaces.filter((s) => !spaceId || s.id === spaceId);
  const ids = new Set(d.agents.filter(a => !a.archived && spaces.some(s => s.id === a.spaceId)).map(a => a.id));
  const delegate = (source, target) => {
    if (!ids.has(source) || !ids.has(target) || edges.some((e) => e.type === 'delegates' && e.source === source && e.target === target)) return;
    const l = d.links.find((x) => x.from === source && x.to === target);
    edges.push({ source, target, type: 'delegates', since: l?.first || null, at: l?.last || null });
  };
  for (const s of spaces) {
    nodes.push({ id: `space:${s.id}`, type: 'space', label: s.title, spaceId: s.id, projectId: null, status: null });
    for (const p of s.projects) {
      nodes.push({ id: `project:${s.id}/${p.id}`, type: 'project', label: p.title, spaceId: s.id, projectId: p.id, status: null });
      edges.push({ source: `space:${s.id}`, target: `project:${s.id}/${p.id}`, type: 'contains' });
    }
    for (const a of d.agents.filter((x) => x.spaceId === s.id && !x.archived)) {
      nodes.push({ id: a.id, type: 'agent', label: a.name, spaceId: s.id, projectId: a.projectId, status: a.status, runsIn: a.runsIn, projectSource: a.projectSource });
      edges.push({ source: a.projectId ? `project:${s.id}/${a.projectId}` : `space:${s.id}`, target: a.id, type: 'contains' });
      if (ids.has(a.parent)) delegate(a.parent, a.id);
      if (a.branchOf !== a.id && ids.has(a.branchOf)) edges.push({ source: a.branchOf, target: a.id, type: 'branches' });
    }
  }
  for (const l of d.links) delegate(l.from, l.to);
  return { nodes, edges };
}

const STOP = new Set('the a an and or to of in on for with from into is it this that be by at as please can you we i me my our run make add fix check'.split(' '));

function route({ text, spaceId }) {
  const d = getDb();
  const words = String(text).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
  const candidates = d.agents.filter((a) => !a.archived && (!spaceId || a.spaceId === spaceId || true));
  const scored = candidates
    .map((a) => {
      const hay = `${a.name} ${a.projectId || ''} ${a.lastPrompt || ''}`.toLowerCase();
      let s = 0;
      const hits = [];
      for (const w of words) {
        if (a.name.includes(w)) { s += 3; hits.push(w); }
        else if ((a.projectId || '').includes(w)) { s += 2; hits.push(w); }
        else if (hay.includes(w)) { s += 1; hits.push(w); }
      }
      if (spaceId && a.spaceId === spaceId) s += 0.5;
      return { a, s, hits };
    })
    .sort((x, y) => y.s - x.s || y.a.lastActive - x.a.lastActive);

  const space = d.spaces.find((s) => s.id === spaceId) || d.spaces[0];
  const top = scored[0];
  if (!top || top.s < 2) {
    const project = space.projects.find((p) => words.some((w) => p.id.includes(w))) || null;
    const name = slugify(words.slice(0, 3).join(' ')) || 'new-task';
    return {
      target: { kind: 'new', spaceId: space.id, projectId: project ? project.id : null, name },
      alternatives: scored.slice(0, 3).map((x) => x.a.id),
      confidence: 0.42,
      reason: 'No existing agent covers this; suggest a new agent',
    };
  }
  const uniq = [...new Set(top.hits)];
  return {
    target: { kind: 'agent', id: top.a.id },
    alternatives: scored.slice(1, 4).map((x) => x.a.id),
    confidence: Math.min(0.97, 0.45 + top.s * 0.08),
    reason: `Matches ${uniq.map((w) => `"${w}"`).join(', ')} in ${top.a.name}${top.a.projectId ? ` (${top.a.projectId})` : ''}`,
  };
}

function fakeQr(text) {
  // Deterministic QR-like pattern (fixtures only, not scannable).
  const n = 29;
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const cells = [];
  const finder = (x, y) => {
    const r = [];
    r.push(`<rect x="${x}" y="${y}" width="7" height="7"/>`);
    r.push(`<rect x="${x + 1}" y="${y + 1}" width="5" height="5" fill="#fff"/>`);
    r.push(`<rect x="${x + 2}" y="${y + 2}" width="3" height="3"/>`);
    return r.join('');
  };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const inFinder = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
      if (inFinder) continue;
      h = (h * 1103515245 + 12345) >>> 0;
      if ((h >>> 16) & 1) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><g fill="#000">${finder(0, 0)}${finder(n - 7, 0)}${finder(0, n - 7)}${cells.join('')}</g></svg>`;
}

const TAILSCALE = { installed: true, running: true, dnsName: 'mac.tail0.ts.net', httpsUrl: 'https://mac.tail0.ts.net' };

function remoteView() {
  const r = getDb().remote;
  const urls = r.enabled
    ? [
        `https://mac.tail0.ts.net/#token=${r.token}`,
        `http://100.101.102.103:47800/#token=${r.token}`,
        `http://192.168.1.23:47800/#token=${r.token}`,
      ]
    : [];
  // the pairing code rotates every 10 minutes, like the server's
  if (r.enabled && (!r.pair || r.pair.expiresAt <= Date.now())) {
    r.pair = { code: String(100000 + Math.floor(Math.random() * 900000)), expiresAt: Date.now() + 10 * 60000 };
  }
  return { enabled: r.enabled, token: r.token, urls, qrSvg: r.enabled ? fakeQr(urls[0]) : '', pair: r.enabled ? r.pair : null, tailscale: TAILSCALE };
}

// GET /api/relay: like the server's lib/relay.js (status, the one-time pairing link with its QR, paired phones).
function relayView() {
  const r = getDb().relay;
  if (r.enabled && (!r.offer || r.offer.expiresAt <= Date.now())) {
    r.offer = { secret: Math.random().toString(36).slice(2, 14).padEnd(22, 'x'), expiresAt: Date.now() + 10 * 60000 };
  }
  const link = r.enabled ? `https://real-relay.example/#pair=v1.F1xtur3sH0st1d00000000.${'K'.repeat(43)}.${r.offer.secret}` : null;
  return {
    enabled: r.enabled,
    url: 'https://real-relay.example',
    status: r.enabled ? 'online' : 'off',
    error: null,
    devices: r.devices.map((dv) => ({ ...dv, online: r.enabled && dv.id === 'dev1' })),
    pair: r.enabled ? { link, qrSvg: fakeQr(link), expiresAt: r.offer.expiresAt } : null,
  };
}

// ---------------------------------------------------------------- chat messages (the phone chat view)
// GET /api/agents/:id/commands: what "/" lists (server lib/commands.js): a custom command, skills, a plugin's skill,
// then a few of the agent's own commands.
function fixtureCommands(a) {
  const own = a.agentKind === 'codex'
    ? [['model', 'Choose the model and reasoning effort'], ['approvals', 'Choose what Codex may do without asking'], ['review', 'Review the current changes']]
    : [['compact', 'Clear the conversation but keep a summary in context', '[instructions]'], ['context', 'Show what fills the context window'], ['model', 'Choose the model', '[model]'], ['review', 'Review a pull request', '[pr]']];
  const custom = a.agentKind === 'codex'
    ? [{ name: 'prompts:release-notes', description: 'Draft release notes from the merged pull requests', kind: 'prompt', source: 'user', args: '[since-tag]' }]
    : [
        { name: 'release-notes', description: 'Draft release notes from the merged pull requests', kind: 'command', source: 'project', args: '[since-tag]' },
        { name: 'frontend-design', description: 'Distinctive, production-grade interfaces', kind: 'skill', source: 'user', args: null },
        { name: 'pr-review:review', description: 'Review the open pull request for bugs', kind: 'skill', source: 'pr-review', args: null },
      ];
  return [...custom, ...own.map(([name, description, args]) => ({ name, description, kind: 'builtin', source: 'builtin', args: args || null }))];
}

// GET /api/agents/:id/messages: a made-up transcript per chat, normalized like the server's. Every added or changed
// message gets the next sequence number; the cursor is the last one, so `after=<cursor>` returns what changed since.

const step = (name, title, status = 'ok', output) => ({ role: 'tool', tool: { name, title, status, ...(output ? { output } : {}) } });
const DEMO_CHATS = {
  'dark-mode': [
    { role: 'user', text: 'Add a dark mode toggle to the header' },
    { role: 'assistant', text: 'I’ll look at how the header and the colors are set up first.' },
    step('Read', 'src/components/Header.tsx', 'ok', 'Read 86 lines'),
    step('Grep', '"--color-" in src/styles', 'ok', 'src/styles/theme.css: 24 matches'),
    step('Update', 'src/components/Header.tsx', 'ok', 'Added a toggle next to the profile menu'),
    {
      role: 'assistant',
      text:
        'The toggle is ready:\n\n- a **sun / moon** button next to the profile menu\n- the choice is saved in `localStorage`\n' +
        '- the colors come from CSS variables in `theme.css`, so every page follows\n\nOne question first:',
    },
    {
      role: 'question',
      question: {
        header: 'Theme',
        text: 'Should dark mode follow the system setting?',
        options: [
          { label: 'Yes, follow the system', description: 'Start in the theme the phone or laptop uses' },
          { label: 'No, start in light mode', description: 'Light until someone taps the toggle' },
        ],
      },
    },
  ],
  'write-tests': [
    { role: 'user', text: 'Write API tests for signup, orders and login' },
    { role: 'assistant', text: 'I’ll start with signup and orders. Login needs a test user, so it comes last.' },
    step('Write', 'tests/api/signup.test.ts', 'ok', 'Wrote 58 lines'),
    step('Write', 'tests/api/orders.test.ts', 'ok', 'Wrote 71 lines'),
    step('Bash', 'npm test -- tests/api', 'error', '8 passing\n1 failing\n\n  orders › rejects an empty cart\n  Expected status 400, received 500'),
    step('Update', 'src/routes/orders.ts', 'ok', 'Updated src/routes/orders.ts with 3 additions'),
    step('Bash', 'npm test -- tests/api', 'ok', '9 passing (1.2s)'),
    {
      role: 'assistant',
      text:
        'Signup and orders are covered: **9 tests, all pass**. One real bug turned up: an empty cart returned 500 ' +
        'instead of 400. The fix in `src/routes/orders.ts`:\n\n' +
        "```ts\nif (!cart.items?.length) {\n  return res.status(400).json({ error: 'empty_cart', message: 'Add at least one item' });\n}\n```\n\n" +
        'And the test that caught it:\n\n' +
        "```ts\ntest('rejects an empty cart', async () => {\n  const res = await api.post('/orders').send({ items: [] });\n  expect(res.status).toBe(400);\n  expect(res.body.error).toBe('empty_cart');\n});\n```\n\n" +
        'Login is next. Run them with `npm test -- tests/api`.',
    },
  ],
  'onboarding-flow': [
    { role: 'user', text: 'Build the three onboarding screens' },
    { role: 'assistant', text: 'Three screens: Welcome, Your profile and Sign up, with a progress dots row at the bottom.' },
    step('Write', 'src/screens/Welcome.tsx', 'ok', 'Wrote 64 lines'),
    step('Write', 'src/screens/Profile.tsx', 'ok', 'Wrote 92 lines'),
    { role: 'assistant', text: 'Screens 1 and 2 are done. Now the last one, with the sign-up button.' },
    step('Write', 'src/screens/SignUp.tsx', null),
  ],
};

const plain = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');
// A reply that names a folder from the Space root (the chat runs in its project's folder) and bare file names inside
// it, as agents write them: the file links' test of where a path is looked for (FIXTURE_TREE below).
const EXAMPLES_REPLY =
  '6 examples: voice-agents/baselines/echo/results/examples/ — two scenes from EXP-003 (exp003_s00_tavern.mp4, ' +
  'exp003_s07_park.mp4), the forge in all three conditions (exp005_forge_A.mp4, _B, _C) and tavern B.';
// A file name with spaces and Cyrillic, named in inline code and as a Markdown link to file:// (percent-encoded).
const REPORT = `${HOME}/work/projects/reports/Проактивный мозг Real — фреймворки.md`;
const REPORT_REPLY =
  'The report is in `~/work/projects/reports/Проактивный мозг Real — фреймворки.md`. ' +
  `Open it: [the frameworks report](file://${encodeURI(REPORT)}), or the folder [reports](file://${HOME}/work/projects/reports/).`;
const EXTRA_REPLY = { 'dash-gpu-usage': EXAMPLES_REPLY, 'laptop-cleanup': REPORT_REPLY };
const EXTRA_TERMINAL = { 'laptop-cleanup': `The report is in "~/work/projects/reports/Проактивный мозг Real — фреймворки.md".` };
// Files and folders that exist in the fixture world, for file links: path → 'file' | 'dir'. Every Space root and
// project folder is a folder; Research has the results folder the reply above names.
const EXAMPLE_FILES = ['exp003_s00_tavern.mp4', 'exp003_s07_park.mp4', 'exp005_forge_A.mp4', 'exp005_forge_B.mp4', 'exp005_forge_C.mp4', 'exp005_tavern_B.mp4'];
function fixtureTree(d) {
  const tree = new Map();
  const addFile = (root, p) => {
    tree.set(p, 'file');
    for (let i = p.lastIndexOf('/'); i > root.length; i = p.lastIndexOf('/', i - 1)) tree.set(p.slice(0, i), 'dir');
  };
  for (const s of d.spaces) {
    if (!s.root) continue;
    tree.set(s.root, 'dir');
    for (const p of s.projects || []) tree.set(p.path || `${s.root}/${p.id}`, 'dir');
    if (s.id === 'personal') addFile(s.root, REPORT);
    if (s.id === 'research') EXAMPLE_FILES.forEach((f) => addFile(s.root, `${s.root}/voice-agents/baselines/echo/results/examples/${f}`));
  }
  return tree;
}
// "/a/b/../c/./d/" → "/a/c/d"
function normPath(p) {
  const out = [];
  for (const part of p.split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return `/${out.join('/')}`;
}
function genericChat(a) {
  if (!a.lastPrompt) return [];
  const out = [{ role: 'user', text: a.lastPrompt }];
  if (DEMO) {
    const t = DEMO_TOOL[a.name];
    if (t) out.push(step(t[0], t[1], 'ok', plain(t[2])));
  } else {
    const failed = a.status === 'failed';
    out.push(
      { role: 'assistant', text: 'I’ll start by looking at `src/index.ts`, the plan in README.md and the current test status (see src/missing.ts too). [View report](report.html) · [Earlier report](previous.htm)' },
      step('Read', 'src/index.ts', 'ok', 'Read 214 lines'),
      step('Bash', 'npm test -- --reporter=dot', failed ? 'error' : 'ok', failed ? '128 passing (4s)\n2 failing' : '128 passing (4s)'),
      step('Update', 'src/index.ts', 'ok', 'Updated src/index.ts with 6 additions and 2 removals'),
    );
  }
  if (!DEMO && EXTRA_REPLY[a.name]) out.push({ role: 'assistant', text: EXTRA_REPLY[a.name] });
  if (a.lastReply) out.push({ role: 'assistant', text: a.lastReply });
  return out;
}

function chatOf(a) {
  const d = getDb();
  let list = d.chats.get(a.id);
  if (!list) {
    const defs = (DEMO && DEMO_CHATS[a.name]) || genericChat(a);
    list = defs.map((m, i) => ({ id: `m${++d.msgSeq}`, ts: a.lastActive - (defs.length - 1 - i) * 47000, ...JSON.parse(JSON.stringify(m)), seq: d.msgSeq }));
    d.chats.set(a.id, list);
  }
  return list;
}
function addMsg(a, m) {
  const d = getDb();
  const msg = { id: `m${++d.msgSeq}`, ts: Date.now(), ...m, seq: d.msgSeq };
  chatOf(a).push(msg);
  return msg;
}
function changeMsg(msg, patch) {
  Object.assign(msg, patch, { seq: ++getDb().msgSeq });
}
// background session → typed into it; VS Code terminal → through the Contexts extension; else resumed first
const sendViaOf = (a) => (a.attachable ? 'attach' : a.status === 'live_elsewhere' ? 'vscode' : 'resume');

// What a working chat does now (the server reads it from the job's state file): its newest step, as Claude Code says it
function liveOf(a, list) {
  if (a.status !== 'working') return null;
  const step = list.findLast((m) => m.role === 'tool');
  if (!step) return { detail: 'Thinking' };
  const verb = { Bash: 'Running', Read: 'Reading', Edit: 'Editing', Update: 'Editing', MultiEdit: 'Editing', Write: 'Writing', Grep: 'Searching for', Glob: 'Finding' }[step.tool.name] || step.tool.name;
  return { detail: `${verb} ${step.tool.title}` };
}

function messagesView(a, q) {
  const list = chatOf(a);
  const out = (l) => l.map(({ seq, ...m }) => m);
  const res = { agentId: a.id, agentKind: 'claude', sendVia: sendViaOf(a), reason: null, live: liveOf(a, list), cursor: String(getDb().msgSeq) };
  if (q.has('at')) return { ...res, messages: out(list.filter((m) => m.id === q.get('at'))), cursor: null, hasMore: false };
  if (q.has('after')) {
    const after = Number(q.get('after')) || 0;
    return { ...res, messages: out(list.filter((m) => m.seq > after)), hasMore: false };
  }
  const limit = Number(q.get('limit')) || 150;
  if (q.has('before')) {
    const i = list.findIndex((m) => m.id === q.get('before'));
    const older = i < 0 ? [] : list.slice(0, i);
    return { ...res, cursor: null, messages: out(older.slice(-limit)), hasMore: older.length > limit };
  }
  return { ...res, messages: out(list.slice(-limit)), hasMore: list.length > limit };
}

// After a message: a short reply and one step (its result arrives a moment later); finishLater() ends the turn.
function replyLater(a, text) {
  setTimeout(() => {
    addMsg(a, { role: 'assistant', text });
    const s = addMsg(a, step('Read', DEMO ? 'src/App.tsx' : 'src/index.ts', null));
    setTimeout(() => changeMsg(s, { tool: { ...s.tool, status: 'ok', output: 'Read 120 lines' } }), 1200);
  }, 1500);
}

// submit:false: Claude Code's select UI answers "↓ × n, Enter" with option n+1 of the open question
function answerQuestion(a, keys) {
  const m = /^((?:\x1b\[B)*)\r$/.exec(keys || '');
  const last = chatOf(a).filter((x) => x.role !== 'tool').pop();
  const opt = m && last?.role === 'question' ? last.question.options[m[1].length / 3] : null;
  if (!opt) return;
  addMsg(a, { role: 'user', text: opt.label });
  a.status = 'working';
  a.lastActive = Date.now();
  emitAgents();
  replyLater(a, `Got it: “${opt.label}”. Finishing the change now.`);
  finishLater(a);
}

const delay = (ms) => new Promise((res) => setTimeout(res, ms));

// ---------------------------------------------------------------- journal

// Pictures for the sample notes, drawn here (no image files): a whiteboard sketch and a desk photo.
const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const SKETCH = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
<rect width="800" height="520" fill="#f4f1ea"/><rect x="24" y="24" width="752" height="472" rx="10" fill="#fbfaf6" stroke="#d9d3c4" stroke-width="3"/>
<g font-family="Marker Felt, Comic Sans MS, sans-serif" font-size="30" fill="#2f5aa8" stroke="none">
<text x="78" y="128">router</text><text x="330" y="128">tools</text><text x="560" y="128">ranking</text><text x="300" y="380">doc_search → top 5</text></g>
<g fill="none" stroke="#2f5aa8" stroke-width="4" stroke-linecap="round"><rect x="60" y="80" width="150" height="70" rx="14"/><rect x="310" y="80" width="130" height="70" rx="14"/><rect x="540" y="80" width="170" height="70" rx="14"/>
<path d="M215 115h85M445 115h85M296 108l10 7-10 7M526 108l10 7-10 7"/><path d="M375 160c0 70 0 120 0 170"/></g>
<g fill="none" stroke="#c0392b" stroke-width="4" stroke-linecap="round"><path d="M280 400c60 18 160 18 240 0"/></g></svg>`);
const DESK = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e9d8c4"/><stop offset="1" stop-color="#b8916b"/></linearGradient></defs>
<rect width="800" height="600" fill="url(#g)"/><rect x="0" y="380" width="800" height="220" fill="#8a6446"/>
<rect x="190" y="150" width="420" height="250" rx="12" fill="#2b2f36"/><rect x="206" y="166" width="388" height="218" rx="4" fill="#1c3b5a"/>
<g fill="#7fb3e6"><rect x="226" y="190" width="200" height="10" rx="5"/><rect x="226" y="214" width="290" height="10" rx="5"/><rect x="226" y="238" width="160" height="10" rx="5"/></g>
<rect x="150" y="400" width="500" height="22" rx="8" fill="#3a3f47"/><circle cx="660" cy="350" r="38" fill="#f3efe6"/><circle cx="660" cy="350" r="26" fill="#6b4226"/></svg>`);

// A short, soft "voice" (a hum), built as a WAV so the player has something to play; syllables: how fast it swells.
function humUrl(seconds = 3, syllables = 7, pitch = 180) {
  if (typeof Blob === 'undefined' || !globalThis.URL?.createObjectURL) return '';
  const rate = 8000;
  const n = rate * seconds;
  const buf = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, t) => [...t].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); buf.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); buf.setUint32(16, 16, true); buf.setUint16(20, 1, true);
  buf.setUint16(22, 1, true); buf.setUint32(24, rate, true); buf.setUint32(28, rate * 2, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true);
  str(36, 'data'); buf.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const env = Math.sin(Math.PI * Math.min(1, t / seconds)) * (0.2 + 0.8 * Math.abs(Math.sin(t * syllables) * Math.sin(t * syllables * 0.37 + 1)));
    buf.setInt16(44 + i * 2, Math.round(env * 2600 * Math.sin(2 * Math.PI * pitch * t)), true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

const NOTE_DIR = `${HOME}/.config/orbit/journal`;
let noteSeq = 0;
const newNoteId = () => `${Date.now().toString(36)}${(++noteSeq).toString(16).padStart(6, '0')}`;
function attachment(name, extra = {}) {
  const ext = name.split('.').pop().toLowerCase();
  const kind = /^(png|jpe?g|gif|webp|heic|svg)$/.test(ext) ? 'image' : /^(m4a|mp3|wav|webm|ogg|aac|caf)$/.test(ext) ? 'audio' : 'file';
  return { name, kind, mime: extra.mime || `${kind === 'file' ? 'application' : kind}/${ext}`, size: extra.size || 0, addedAt: Date.now(), url: extra.url || null };
}

// The files a speaker asked for, as lib/voice-requests.js finds them: the newest screenshots on the Desktop (all taken
// before the recordings here), a name found twice (pick one), a name found nowhere.
const SHOTS = [4.5, 26, 50].map((h, i) => ({ from: 'screenshots', name: `Screenshot 2026-12-14 at ${['10.05.12', '09.41.03', '08.17.55'][i]}.png`, where: 'Desktop', size: 412000 - i * 9000, mtime: Date.now() - h * HOUR }));
const ask = {
  shot: () => ({ id: newNoteId(), kind: 'screenshot', said: 'screenshot', status: 'attached', picked: 0, candidates: SHOTS }),
  file: (said, where, h = 30) => ({ id: newNoteId(), kind: 'file', said, status: 'attached', picked: 0, candidates: [{ from: 'downloads', name: said, where, size: 2400, mtime: Date.now() - h * HOUR }] }),
  twice: (said, a, b) => ({ id: newNoteId(), kind: 'file', said, status: 'choose', picked: null, candidates: [{ from: 'project', path: `docs/${a}`, name: a, where: 'docs', size: 81000, mtime: Date.now() - 3 * HOUR }, { from: 'downloads', name: b, where: 'Downloads', size: 79000, mtime: Date.now() - 52 * HOUR }] }),
  missing: (said) => ({ id: newNoteId(), kind: 'file', said, status: 'missing', picked: null, candidates: [] }),
};
// A recording's files asked for, on its note (as lib/journal-voice.js attaches them): the found ones copied in.
function attachAsked(n, requests) {
  if (!requests?.length) return;
  const out = requests.map((r) => {
    if (r.status !== 'attached' || r.picked == null) return { ...r, attached: null };
    const c = r.candidates[r.picked];
    const f = { ...attachment(freeName(n, c.name), { url: /\.(png|jpe?g)$/i.test(c.name) ? DESK : null, size: c.size }), request: r.id };
    n.attachments.push(f);
    return { ...r, attached: f.name };
  });
  n.fileRequests = [...(n.fileRequests || []), ...out];
}
function freeName(n, raw) {
  let name = raw;
  for (let i = 2; n.attachments.some((f) => f.name === name); i++) name = raw.replace(/(\.[^.]*)?$/, `-${i}$1`);
  return name;
}

// What Real hears in a recording made here: three ideas, a few seconds each; the second asks for files, the last names
// a project file.
const HEARD = [
  { start: 0, end: 4.2, text: 'Rerun the multi-tool evals with the old system prompt before we decide on a rollback.', title: 'Rerun the multi-tool evals', topic: 'Evals' },
  { start: 4.2, end: 9.1, text: 'Ask the lab whether the A100 node is free next week; attach gpu-schedule.pdf, vocoder-results.csv and the screenshot from my desktop.', title: 'Book the A100 node', topic: 'GPU time',
    requests: () => [ask.twice('gpu-schedule.pdf', 'gpu-schedule.pdf', 'gpu-schedule.pdf'), ask.missing('vocoder-results.csv'), ask.shot()] },
  { start: 9.1, end: 13, text: 'And put the latency report in the demo note, the one from Tuesday.', title: 'Latency report for the demo', topic: 'Demo', projectFiles: ['reports/latency-report.pdf'] },
];
const blankNote = (n) => !n.title.trim() && !n.text.trim();
// A recording's transcript and its ideas, as lib/journal-voice.js makes them. A blank note becomes the first idea.
function heardVoice(n, ideas = HEARD) {
  const passages = ideas.map(({ start, end, text }) => ({ start, end, text }));
  const entries = ideas.map((x, i) => ({ id: newNoteId(), title: x.title, topic: x.topic, text: x.text, first: i, last: i, files: [], projectFiles: x.projectFiles || [], requests: x.requests?.() || [] }));
  if (blankNote(n)) entries[0].id = n.id;
  return { key: newNoteId(), status: 'ready', provider: 'Codex Voice', title: 'Evals, GPU time and the demo', passages, entries };
}

function buildNotes(d) {
  if (DEMO) return [];
  const now = Date.now();
  const agentId = (name) => d.agents.find((a) => a.name === name)?.id || null;
  // text: a title line, then the note (an empty title line: no title).
  const mk = (age, text, place, extra = {}) => ({
    id: `fx${(1000 + noteSeq++).toString(36)}`,
    title: text.includes('\n') ? text.slice(0, text.indexOf('\n')) : '',
    text: text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : text,
    createdAt: now - age,
    updatedAt: now - age,
    spaceId: place[0] || null,
    projectId: place[1] || null,
    placedBy: extra.by === undefined ? 'auto' : extra.by,
    placing: false,
    reason: extra.reason || null,
    confidence: extra.by === 'user' ? null : 0.8,
    // a file came with the note: a recording ends when it was saved (lib/journal-voice.js counts when an idea was said back from it)
    attachments: (extra.files || []).map((f) => ({ ...f, addedAt: now - age })),
    ...(extra.more || {}),
  });
  const tomorrow9 = new Date(now + DAY).setHours(9, 0, 0, 0);
  // a recording with three ideas, not split yet
  const memo = mk(25 * MIN, '\n', ['research', 'voice-agents'], { reason: 'About the vocoder tests voice-latency waits on', files: [attachment('voice-memo.wav', { url: humUrl(13, 6, 175), size: 208044, mime: 'audio/wav' })] });
  memo.title = '';
  memo.text = '';
  memo.attachments[0].voice = heardVoice(memo);
  // a recording that became its note; it mentions a file of the project
  const call = mk(4 * HOUR + 3 * MIN, 'Call with the lab\nThey want the latency numbers by Friday. Streaming vocoder looks like the way; check if the A100 node is free next week.', ['research', 'voice-agents'], {
    reason: 'The 400 ms latency goal voice-latency works on',
    files: [attachment('voice-call-notes.wav', { url: humUrl(4), size: 64044, mime: 'audio/wav' })],
    more: { suggestedFiles: { paths: ['reports/latency-report.pdf'] } },
  });
  const callAsked = [ask.file('latency-notes.txt', 'Downloads'), ask.shot(), ask.twice('budget sheet', 'lab-budget-2026.xlsx', 'budget-draft.xlsx'), ask.missing('vocoder-benchmarks.csv')];
  call.attachments[0].voice = {
    key: newNoteId(), status: 'ready', provider: 'Codex Voice', kept: true,
    passages: [{ start: 0, end: 2.1, text: 'They want the latency numbers by Friday.' }, { start: 2.1, end: 4, text: 'Streaming vocoder looks like the way; check if the A100 node is free next week.' },
      { start: 4, end: 6.5, text: 'Attach latency-notes.txt, the screenshot from my desktop, the budget sheet and vocoder-benchmarks.csv.' }],
    entries: [{ id: call.id, title: 'Call with the lab', topic: 'Latency', text: call.text, first: 0, last: 2, files: [], projectFiles: ['reports/latency-report.pdf'], requests: callAsked, saved: true }],
  };
  attachAsked(call, callAsked);
  return [
    mk(9 * MIN, 'Eval drop: rerun first\nRerun the evals with the old system prompt before deciding: the drop is all in multi-tool questions. If it holds, roll back the prompt change, not the model.', ['northwind', 'atlas'], {
      reason: 'About the eval drop atlas-evals is looking at',
      more: { remindAt: tomorrow9, work: { agentId: agentId('atlas-evals'), at: now - 5 * MIN } },
    }),
    memo,
    mk(2 * HOUR + 14 * MIN, 'Design review sketch\nSketch from the design review. Router → tools → ranking; doc_search returns the top 5 with snippets, near-duplicates folded.', ['northwind', 'atlas'], { by: 'user', files: [attachment('whiteboard.svg', { url: SKETCH, size: 48210 })] }),
    // words kept from a chat, back in Needs you since this morning
    mk(3 * HOUR, 'Vocoder needs 24 GB\nCheck with the lab which node has the memory before approving.', ['research', 'voice-agents'], {
      by: 'user',
      more: {
        source: { agentId: agentId('voice-latency'), role: 'assistant', quote: 'TTS is 180 ms of the 520. Try the streaming vocoder (needs a GPU with 24 GB)?' },
        remindAt: now - 40 * MIN, reminded: now - 40 * MIN,
      },
    }),
    call,
    mk(DAY + HOUR, 'Voice memos from the lab visit\n- Streaming vocoder: 380 ms end to end on the A100\n- Barge-in still clips the first word\n- Ask for the int8 build before Friday', ['research', 'voice-agents'], {
      reason: 'Lab notes for the voice-agents project',
      files: [
        attachment('lab-intro.wav', { url: humUrl(6, 5, 170), size: 96044, mime: 'audio/wav' }),
        attachment('vocoder-demo.wav', { url: humUrl(3, 9, 210), size: 48044, mime: 'audio/wav' }),
      ],
    }),
    mk(DAY + 3 * HOUR, 'Buy a second SSD for the NAS; the backup volume is at 91%.', ['personal', 'home-lab'], { reason: 'The NAS backups live in home-lab' }),
    mk(DAY + 6 * HOUR, 'Desk setup\nDesk setup that finally works: laptop on the stand, notes on the left. Try the same in the office.', ['personal'], { by: 'user', files: [attachment('desk.svg', { url: DESK, size: 30544 })] }),
    mk(3 * DAY + 2 * HOUR, 'Book idea: what changes when the IDE remembers what you were thinking, not only what you typed?', [], { by: null }),
    mk(9 * DAY, 'Quarterly planning\nQuarterly planning: ask for two more eval engineers and a shared GPU budget.', ['northwind'], { reason: 'Team planning for Northwind' }),
    mk(16 * DAY, 'Reading group picks\n1. Speculative decoding survey\n2. The long-context eval paper\n3. Something on on-device ASR', ['research'], { by: 'user' }),
    mk(40 * DAY, 'Atlas launch retro\nWhat went well: the staged rollout, the dashboards.\n- Eval set was stale by launch week\n- Too many flags left on after GA', ['northwind', 'atlas'], { reason: 'A retro of the atlas launch' }),
  ];
}

function notesDb(d) {
  if (!d.notes) d.notes = buildNotes(d);
  return d.notes;
}
function noteView(d, n) {
  return {
    ...n,
    mdPath: `${NOTE_DIR}/${n.id}/note.md`,
    attachments: n.attachments.map((f) => ({ ...f, path: `${NOTE_DIR}/${n.id}/${f.name}` })),
  };
}
function emitNote(d, n) {
  emit({ type: 'note', note: noteView(d, n) });
}
function requireNote(d, id) {
  const n = notesDb(d).find((x) => x.id === id);
  if (!n) throw new FixtureHttpError(404, { error: 'not_found', message: 'no such note' });
  return n;
}
// A note is in a Space and a project (or its General); a chat given as the place stands for its project.
function notePlace(d, body) {
  const a = body.agentId ? d.agents.find((x) => x.id === body.agentId || x.short === body.agentId) : null;
  if (a) return { spaceId: a.spaceId, projectId: a.projectId || null };
  return { spaceId: body.spaceId || null, projectId: body.spaceId ? body.projectId || null : null };
}
// Pretend to be the haiku classifier: a project (or one of its chats) or a Space named in the note, else where the
// user was. within: written in that Space's journal, so it stays in that Space.
function classifyNote(d, text, context = {}) {
  const t = ` ${text.toLowerCase()} `;
  const has = (w) => w && t.includes(w.toLowerCase());
  const inside = (spaceId) => !context.within || spaceId === context.within;
  const a = d.agents.find((x) => !x.archived && inside(x.spaceId) && has(x.name));
  if (a) return { spaceId: a.spaceId, projectId: a.projectId || null, reason: `Mentions ${a.name}, a chat of ${a.projectId || 'its General'}` };
  if (context.within) {
    const sp = d.spaces.find((x) => x.id === context.within);
    const p = sp?.projects.find((x) => has(x.id) || has(x.title));
    if (p) return { spaceId: sp.id, projectId: p.id, reason: `About ${p.title} in ${sp.title}` };
    return { spaceId: context.within, projectId: null, reason: 'Written in this Space; no project in it fits better' };
  }
  for (const sp of d.spaces) {
    const p = sp.projects.find((x) => has(x.id) || has(x.title));
    if (p) return { spaceId: sp.id, projectId: p.id, reason: `About ${p.title} in ${sp.title}` };
  }
  const sp = d.spaces.find((x) => has(x.title));
  if (sp) return { spaceId: sp.id, projectId: null, reason: `About ${sp.title}` };
  const ctx = context.agentId ? d.agents.find((x) => x.id === context.agentId) : null;
  if (ctx) return { spaceId: ctx.spaceId, projectId: ctx.projectId || null, reason: 'Where you were when you wrote it' };
  if (context.spaceId && d.spaces.some((x) => x.id === context.spaceId)) return { spaceId: context.spaceId, projectId: null, reason: 'Where you were when you wrote it' };
  return { spaceId: null, projectId: null, reason: 'Nothing in it points to a Space' };
}
function placeLater(d, n, context) {
  n.placing = true;
  setTimeout(() => {
    if (!d.notes.includes(n) || !n.placing) return;
    Object.assign(n, classifyNote(d, `${n.title || ''}\n${n.text}`, context), { placing: false, placedBy: 'auto', confidence: 0.7, updatedAt: Date.now() });
    emitNote(d, n);
  }, DEMO ? 300 : 1100);
}

// The note's reminder comes: the pages hear of it, as from the server's timer.
// A reminder, as lib/journal.js keeps it: announced once when it comes (at once when its time has passed).
function remindLater(d, n) {
  const due = n.remindAt;
  if (!due || n.reminded === due) return;
  const wait = Math.max(0, due - Date.now());
  if (wait > 2 ** 31 - 1) return;
  setTimeout(() => {
    if (!d.notes.includes(n) || n.remindAt !== due || n.reminded === due) return;
    n.reminded = due;
    emit({ type: 'reminder', note: noteView(d, n) });
  }, wait + 50);
}
// A recording uploaded here: transcribed after a moment (Stop stops it), then as heardVoice says.
function transcribeLater(d, n, file) {
  file.voice = { key: newNoteId(), status: 'processing', stage: 'transcribing', provider: 'Codex Voice' };
  const key = file.voice.key;
  setTimeout(() => {
    if (!d.notes.includes(n) || file.voice?.key !== key || file.voice.status !== 'processing') return;
    file.voice = heardVoice(n);
    n.updatedAt = Date.now();
    emitNote(d, n);
  }, DEMO ? 600 : 1600);
}

// ------------------------------------------------------------------ boards (server lib/boards.js)

const BOARD_DIR = `${HOME}/.config/orbit/boards`;
let boardSeq = 0;
const newBoardId = () => `mf${(Date.now() + boardSeq++).toString(36)}fx`;

// A small sketch: what a researcher draws to find where a voice agent loses its time, and a launch retro. Their ids stay
// the same on every load, as a server's do, so a reload finds what the page kept for a board.
function buildBoards(d) {
  const has = (id) => d.spaces.some((sp) => sp.id === id);
  const place = (spaceId, projectId) => (has(spaceId) ? { spaceId, projectId } : { spaceId: d.spaces.find((sp) => sp.id !== 'other')?.id || null, projectId: null });
  const els = [];
  const box = (x, y, w, h, text, { type = 'rectangle', fontSize = 20, fontFamily = 2, ...over } = {}) => {
    const c = newElement(type, x, y, { width: w, height: h, ...over });
    const t = newElement('text', x, y, { text, originalText: text, containerId: c.id, fontSize, fontFamily, strokeColor: '#1e1e1e' });
    c.boundElements = [{ type: 'text', id: t.id }];
    const { container, label } = layoutLabel(c, t);
    els.push(container, label);
    return container;
  };
  const sticky = (x, y, text, color = STICKY) => box(x, y, 200, 120, text, { strokeColor: 'transparent', backgroundColor: color, customData: { real: 'sticky' }, fontSize: 18, fontFamily: 5 });
  const join = (from, to, over = {}) => {
    const a = newElement('arrow', 0, 0, over);
    els.push(a);
    let list = bindEnd(els, a.id, 'start', from);
    list = bindEnd(list, a.id, 'end', to);
    els.splice(0, els.length, ...reroute(list, new Set([a.id])));
  };
  const text = (x, y, t, size = 20, color = '#1e1e1e') => els.push(fitText(newElement('text', x, y, { text: t, originalText: t, fontSize: size, strokeColor: color })));

  text(0, -110, 'Voice agent: where do the 900 ms go?', 36);
  text(0, -56, 'From the lab visit. Goal: first audio under 400 ms.', 18, '#868e96');
  const mic = box(0, 0, 170, 80, 'Mic + VAD', { backgroundColor: '#e7f5ff' });
  const asr = box(250, 0, 170, 80, 'Streaming ASR', { backgroundColor: '#e7f5ff' });
  const llm = box(500, 0, 170, 80, 'LLM first token', { backgroundColor: '#e7f5ff' });
  const tts = box(750, 0, 170, 80, 'TTS vocoder', { backgroundColor: '#e7f5ff' });
  join(mic, asr);
  join(asr, llm);
  join(llm, tts);
  const s1 = sticky(-15, 170, 'VAD waits 300 ms of silence before it ends the turn');
  const s2 = sticky(485, 170, 'First token 420 ms on the 8B model', '#ffc9c9');
  const s3 = sticky(735, 170, 'Vocoder 380 ms on the A100; int8 build promised', '#a5d8ff');
  const s4 = sticky(235, 170, 'Barge-in clips the first word', '#b2f2bb');
  for (const [a, b] of [[mic, s1], [llm, s2], [tts, s3], [asr, s4]]) join(a, b, { strokeStyle: 'dashed', strokeWidth: 1, strokeColor: '#868e96' });
  const goal = box(1010, -10, 200, 100, 'Under 400 ms?', { type: 'ellipse', strokeColor: '#e03131', backgroundColor: 'transparent', fontFamily: 5 });
  join(tts, goal, { strokeColor: '#e03131' });
  // a ring drawn by hand around the slowest step
  const ring = newElement('freedraw', 0, 0, { strokeColor: '#e03131', strokeWidth: 2 });
  const pts = [];
  for (let i = 0; i <= 44; i++) {
    const t = (i / 40) * Math.PI * 2 - 0.4;
    pts.push([585 + Math.cos(t) * (118 + Math.sin(i) * 3), 40 + Math.sin(t) * (62 + Math.cos(i * 1.3) * 3)]);
  }
  Object.assign(ring, { x: pts[0][0], y: pts[0][1], points: pts.map(([x, y]) => [x - pts[0][0], y - pts[0][1]]) });
  els.push(ring);
  text(590, 330, 'Next: try speculative decoding,\nask the lab for the int8 vocoder', 18, '#1971c2');

  const retro = [];
  const rbox = (x, y, t, color) => {
    els.length = 0;
    sticky(x, y, t, color);
    retro.push(...els);
  };
  const now = Date.now();
  const voice = { id: 'mfvoicefx', title: 'Voice latency', ...place('research', 'voice-agents'), createdAt: now - 3 * DAY, updatedAt: now - 2 * HOUR, rev: 12, imageAt: null, scene: { ...emptyScene(), elements: [...els] } };
  els.length = 0;
  text(0, -80, 'Atlas launch retro', 32);
  const retroTitle = [...els];
  rbox(0, 0, 'Staged rollout worked', '#b2f2bb');
  rbox(230, 0, 'Dashboards ready on day one', '#b2f2bb');
  rbox(0, 150, 'Eval set was stale by launch week', '#ffc9c9');
  rbox(230, 150, 'Too many flags left on after GA', '#ffc9c9');
  const atlas = { id: 'mfatlasfx', title: 'Atlas retro', ...place('northwind', 'atlas'), createdAt: now - 40 * DAY, updatedAt: now - 39 * DAY, rev: 4, imageAt: null, scene: { ...emptyScene(), elements: [...retroTitle, ...retro] } };
  return [voice, atlas];
}
function boardsDb(d) {
  if (!d.boards) {
    d.boards = buildBoards(d);
    for (const b of d.boards) b.scene.elements = indexed(b.scene.elements);
  }
  return d.boards;
}
function boardView(b, withScene = false) {
  const { scene, ...rest } = b;
  const dir = `${BOARD_DIR}/${b.id}`;
  const v = { ...rest, scenePath: `${dir}/board.excalidraw`, imagePath: `${dir}/board.png`, mdPath: `${dir}/board.md`, hasImage: !!b.imageAt, count: scene.elements.filter((e) => !e.isDeleted).length };
  return withScene ? { ...v, scene: JSON.parse(JSON.stringify(scene)) } : v;
}
function requireBoard(d, id) {
  const b = boardsDb(d).find((x) => x.id === id || x.title.toLowerCase() === String(id).toLowerCase());
  if (!b) throw new FixtureHttpError(404, { error: 'not_found', message: 'No such board: it may have been deleted on another device.' });
  return b;
}
function boardPlace(d, body) {
  if (!body.spaceId) return { spaceId: null, projectId: null };
  if (!d.spaces.some((x) => x.id === body.spaceId && x.id !== 'other')) throw new FixtureHttpError(400, { error: 'bad_place', message: `Unknown Space ${body.spaceId}.` });
  return { spaceId: body.spaceId, projectId: body.projectId || null };
}
function boardsRoute(d, method, path, q, body) {
  const boards = boardsDb(d);
  const b0 = body || {};
  if (path === '/api/boards' && method === 'GET') return { boards: boards.slice().sort((x, y) => y.updatedAt - x.updatedAt).map((b) => boardView(b)) };
  if (path === '/api/boards' && method === 'POST') {
    const now = Date.now();
    const scene = b0.scene && Array.isArray(b0.scene.elements) ? { ...emptyScene(), elements: indexed(b0.scene.elements), files: b0.scene.files || {} } : emptyScene();
    const b = { id: newBoardId(), title: String(b0.title || '').trim() || 'Untitled board', ...boardPlace(d, b0), createdAt: now, updatedAt: now, rev: 1, imageAt: null, scene };
    boards.unshift(b);
    emit({ type: 'board', board: boardView(b) });
    return boardView(b, true);
  }
  let m = path.match(/^\/api\/boards\/([^/]+)$/);
  if (m) {
    const b = requireBoard(d, decodeURIComponent(m[1]));
    if (method === 'GET') return boardView(b, true);
    if (method === 'DELETE') {
      d.boards = boards.filter((x) => x !== b);
      emit({ type: 'board', id: b.id, deleted: true });
      return { ok: true };
    }
    if (method === 'PATCH') {
      if (typeof b0.title === 'string') b.title = b0.title.trim() || 'Untitled board';
      if ('spaceId' in b0) Object.assign(b, boardPlace(d, b0));
      // as lib/boards.js: the changed elements merge into the board's; the pictures come apart (POST …/files), and a
      // save names the ones it lacks
      let merged = null;
      let missing = [];
      if (b0.elements) {
        merged = mergeElements(b.scene.elements, b0.elements);
        b.scene = { ...b.scene, elements: merged.elements };
        missing = [...new Set(merged.elements.filter((e) => e.type === 'image' && e.fileId && !e.isDeleted).map((e) => e.fileId))].filter((f) => !b.scene.files[f]);
      }
      if (!merged || merged.changed.length) {
        b.updatedAt = Date.now();
        b.rev += 1;
        emit({ type: 'board', board: JSON.parse(JSON.stringify({ ...boardView(b), by: b0.by || null, sceneChanged: !!merged, ...(merged ? { elements: merged.changed } : {}) })) });
      }
      return { ...boardView(b), ...(merged?.refused.length ? { elements: merged.refused } : {}), ...(missing.length ? { missingFiles: missing } : {}) };
    }
  }
  m = path.match(/^\/api\/boards\/([^/]+)\/files$/);
  if (m && method === 'POST') {
    const b = requireBoard(d, decodeURIComponent(m[1]));
    const fresh = Object.fromEntries(Object.entries(b0.files || {}).filter(([, f]) => typeof f?.dataURL === 'string' && f.dataURL.startsWith('data:')));
    b.scene.files = { ...b.scene.files, ...fresh };
    emit({ type: 'board', board: { ...boardView(b), by: b0.by || null, files: Object.keys(fresh) } });
    return { ok: true, files: Object.keys(fresh) };
  }
  m = path.match(/^\/api\/boards\/([^/]+)\/image$/);
  if (m && method === 'PUT') {
    const b = requireBoard(d, decodeURIComponent(m[1]));
    b.imageAt = Date.now();
    return boardView(b);
  }
  return undefined;
}

function notesRoute(d, method, path, q, body) {
  const notes = notesDb(d);
  if (path === '/api/notes' && method === 'GET') {
    const list = notes.slice().sort((x, y) => y.createdAt - x.createdAt).map((n) => noteView(d, n));
    return { notes: list, total: list.length };
  }
  if (path === '/api/notes' && method === 'POST') {
    const b = body || {};
    if (b.id && notes.some((n) => n.id === b.id)) return noteView(d, requireNote(d, b.id));
    if (b.remindAt != null) requireFeature('journalActions');
    const placed = !!(b.spaceId || b.agentId);
    const within = !placed && b.within ? d.spaces.find((x) => x.id === b.within && x.id !== 'other') : null;
    if (!placed && b.within && !within) throw new FixtureHttpError(400, { error: 'bad_place', message: `unknown Space ${b.within}` });
    const now = Date.now();
    const n = {
      id: b.id || newNoteId(), title: String(b.title || '').trim(), text: String(b.text || ''), createdAt: now, updatedAt: now, ...notePlace(d, b),
      placedBy: placed ? 'user' : null, placing: false, reason: null, confidence: null, attachments: [],
      ...(b.source ? { source: b.source } : {}), ...(b.remindAt ? { remindAt: b.remindAt } : {}),
    };
    const words = !!(n.title || n.text.trim());
    // nothing to read yet (files to come): the words that come later place it
    if (!placed && !words && !b.source) n.placeLater = { spaceId: b.context?.spaceId || null, within: within?.id || null };
    if (within) Object.assign(n, { spaceId: within.id, placedBy: words ? null : 'user' });
    notes.unshift(n);
    // writing: saved while it is typed; placed by its whole words when it is done (Place), meanwhile where the user was
    if (!b.source && !placed && words && !b.writing) placeLater(d, n, { ...b.context, within: within?.id });
    else if (!placed && !within && b.context?.spaceId) Object.assign(n, { spaceId: b.context.spaceId, placedBy: 'auto', reason: 'Where you were when you wrote it' });
    remindLater(d, n);
    emitNote(d, n);
    return noteView(d, n);
  }
  // Add to Chat: the chats that fit the note; the chat it went to.
  const work = path.match(/^\/api\/notes\/([^/]+)\/work$/);
  if (work) {
    requireFeature('journalActions');
    const n = requireNote(d, work[1]);
    if (method === 'GET') {
      const words = `${n.title} ${n.text}`.toLowerCase();
      const matches = d.agents.filter((a) => !a.archived && a.spaceId === n.spaceId && (a.projectId || null) === (n.projectId || null) &&
        (a.id === n.source?.agentId || a.name.split(/\W+/).some((w) => w.length > 2 && words.includes(w.toLowerCase()))));
      return { matches: matches.map((a) => a.id) };
    }
    if (method === 'POST') {
      if (!d.agents.some((a) => a.id === body?.agentId)) throw new FixtureHttpError(400, { error: 'bad_chat', message: 'Choose a chat.' });
      n.work = { agentId: body.agentId, at: Date.now() };
      emitNote(d, n);
      return noteView(d, n);
    }
  }
  const suggested = path.match(/^\/api\/notes\/([^/]+)\/suggested-files$/);
  if (suggested && method === 'POST') {
    const n = requireNote(d, suggested[1]);
    if (n.suggestedFiles?.paths.includes(body.path)) {
      n.attachments.push({ ...attachment(body.path.split('/').pop()), projectPath: body.path });
      n.suggestedFiles = { ...n.suggestedFiles, paths: n.suggestedFiles.paths.filter((p) => p !== body.path) };
      emitNote(d, n);
    }
    return noteView(d, n);
  }
  // A file asked for in a recording: another one found, one the user added, or none.
  const asked = path.match(/^\/api\/notes\/([^/]+)\/file-requests\/([^/]+)$/);
  if (asked && method === 'POST') {
    const n = requireNote(d, decodeURIComponent(asked[1]));
    const r = (n.fileRequests || []).find((x) => x.id === decodeURIComponent(asked[2]));
    if (!r) throw new FixtureHttpError(404, { error: 'not_found', message: 'This file request is gone. Reopen the note.' });
    let next;
    let added = null;
    if (Number.isInteger(body?.pick)) {
      const c = r.candidates[body.pick];
      if (!c) throw new FixtureHttpError(400, { error: 'bad_voice_topic', message: 'Choose one of the files found for this request.' });
      added = { ...attachment(freeName(n, c.name), { url: /\.(png|jpe?g)$/i.test(c.name) ? DESK : null, size: c.size }), request: r.id };
      next = { ...r, status: 'attached', picked: body.pick, attached: added.name };
    } else if (typeof body?.attachment === 'string') next = { ...r, status: 'attached', picked: null, attached: body.attachment };
    else next = { ...r, status: 'dismissed', picked: null, attached: null };
    const old = r.attached && r.attached !== next.attached ? r.attached : null;
    n.attachments = [...n.attachments.filter((f) => !(old && f.name === old && f.request === r.id)), ...(added ? [added] : [])];
    n.fileRequests = n.fileRequests.map((x) => (x.id === r.id ? next : x));
    n.updatedAt = Date.now();
    emitNote(d, n);
    return noteView(d, n);
  }
  // A recording: transcribe it (again), make notes of its ideas, keep it one note, or stop transcribing.
  const voice = path.match(/^\/api\/notes\/([^/]+)\/voice$/);
  if (voice) {
    const n = requireNote(d, voice[1]);
    const name = method === 'DELETE' ? q.get('name') : body?.name;
    const file = n.attachments.find((f) => f.kind === 'audio' && f.name === name && !f.excerpt);
    if (!file) throw new FixtureHttpError(400, { error: 'bad_voice_topic', message: 'Choose a recording of this note.' });
    const v = file.voice;
    if (method === 'DELETE') {
      if (['queued', 'processing'].includes(v?.status)) file.voice = { ...v, status: 'stopped' };
    } else if (body.entries) {
      for (const edit of body.entries) {
        const entry = v?.entries?.find((e) => e.id === edit.id);
        if (!entry || entry.saved) continue;
        const from = v.passages[entry.first];
        const to = v.passages[entry.last];
        const fields = { title: edit.title, topic: edit.topic, text: edit.text, ...(entry.projectFiles?.length ? { suggestedFiles: { paths: entry.projectFiles } } : {}) };
        if (entry.id === n.id) {
          Object.assign(n, fields);
          attachAsked(n, entry.requests);
        } else {
          const now = Date.now();
          // When it was said, as lib/journal-voice.js keeps it: the recording's start plus the passage's place in it.
          const said = Math.min(now, Math.round((file.addedAt || n.createdAt) - (v.passages.at(-1)?.end || 0) * 1000 + from.start * 1000));
          const child = {
            id: entry.id, ...fields, createdAt: said, updatedAt: now, spaceId: n.spaceId, projectId: n.projectId, placedBy: n.placedBy, placing: false, reason: null, confidence: null,
            recording: { noteId: n.id, name: file.name, start: from.start, end: to.end, quote: v.passages.slice(entry.first, entry.last + 1).map((p) => p.text).join(' ') },
            attachments: [{ ...attachment('excerpt.wav', { url: humUrl(Math.max(1, Math.round(to.end - from.start))) }), excerpt: true }],
          };
          attachAsked(child, entry.requests);
          notes.unshift(child);
          emitNote(d, child);
        }
        entry.saved = true;
      }
      file.voice = { ...file.voice, kept: true };
    } else if (body.keep) {
      if (v?.status !== 'ready') throw new FixtureHttpError(400, { error: 'bad_voice_topic', message: 'The recording is not transcribed yet.' });
      if (blankNote(n)) {
        const files = [...new Set(v.entries.flatMap((e) => e.projectFiles || []))];
        Object.assign(n, { title: v.title || v.entries[0].title, text: v.entries.map((e) => e.text).join('\n\n'), ...(files.length ? { suggestedFiles: { paths: files } } : {}) });
        for (const e of v.entries) attachAsked(n, e.requests);
      }
      file.voice = { ...v, kept: true, entries: v.entries.map((e) => (e.id === n.id ? { ...e, saved: true } : e)) };
    } else if (!v || ['error', 'stopped'].includes(v.status)) transcribeLater(d, n, file);
    n.updatedAt = Date.now();
    emitNote(d, n);
    return noteView(d, n);
  }
  let m = path.match(/^\/api\/notes\/([^/]+)$/);
  if (m) {
    const n = requireNote(d, decodeURIComponent(m[1]));
    if (method === 'GET') return noteView(d, n);
    if (method === 'DELETE') {
      d.notes = notes.filter((x) => x !== n);
      emit({ type: 'note', id: n.id, deleted: true });
      return { ok: true };
    }
    if (method === 'PATCH') {
      const b = body || {};
      if (typeof b.text === 'string') n.text = b.text;
      if (typeof b.title === 'string') n.title = b.title.trim();
      if ('spaceId' in b || 'agentId' in b) Object.assign(n, notePlace(d, b), { placedBy: 'user', placing: false, reason: null, placeLater: undefined });
      if ('remindAt' in b) {
        if (b.remindAt != null) requireFeature('journalActions');
        n.remindAt = b.remindAt || null;
        delete n.reminded;
        remindLater(d, n);
      }
      n.updatedAt = Date.now();
      emitNote(d, n);
      return noteView(d, n);
    }
  }
  m = path.match(/^\/api\/notes\/([^/]+)\/place$/);
  if (m && method === 'POST') {
    const n = requireNote(d, decodeURIComponent(m[1]));
    placeLater(d, n, body?.context);
    emitNote(d, n);
    return noteView(d, n);
  }
  // The note (or a part of it) as a file for a chat's message; the words of each part are kept for the smoke test.
  m = path.match(/^\/api\/notes\/([^/]+)\/for-chat$/);
  if (m && method === 'POST') {
    const n = requireNote(d, decodeURIComponent(m[1]));
    const dir = `${NOTE_DIR}/${n.id}`;
    if (body?.text == null) return { noteId: n.id, path: `${dir}/note.md`, chatPath: `${dir}/note.md`.replace(HOME, '~'), excerpt: false };
    const part = String(body.text).trim();
    if (!part) throw new FixtureHttpError(400, { error: 'empty_excerpt', message: 'Select some text in the note first.' });
    let h = 5381;
    for (const ch of part) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
    const file = `${dir}/excerpts/${h.toString(16).padStart(12, '0')}.md`;
    (d.excerpts ||= {})[file] = part;
    return { noteId: n.id, path: file, chatPath: file.replace(HOME, '~'), excerpt: true };
  }
  m = path.match(/^\/api\/notes\/([^/]+)\/files(\/import)?$/);
  if (m && method === 'POST') {
    const n = requireNote(d, decodeURIComponent(m[1]));
    const key = m[2] ? body?.key : q.get('key');
    if (key && n.attachments.some((f) => f.key === key)) return noteView(d, n);
    const raw = m[2] ? String(body?.path || '').split('/').pop() : q.get('name') || 'file';
    let name = raw;
    for (let i = 2; n.attachments.some((f) => f.name === name); i++) name = raw.replace(/(\.[^.]*)?$/, `-${i}$1`);
    const url = body?.blob && globalThis.URL?.createObjectURL ? URL.createObjectURL(body.blob) : /\.(png|jpe?g|gif|webp|svg|heic)$/i.test(name) ? DESK : null;
    const file = { ...attachment(name, { url, size: body?.size || 0, mime: body?.type }), ...(key ? { key } : {}) };
    n.attachments.push(file);
    if (file.kind === 'audio') transcribeLater(d, n, file);
    n.updatedAt = Date.now();
    if (globalThis.__orbitFixtureUpload?.lost) throw new FixtureHttpError(0, { message: 'Network error: Failed to fetch' });
    emitNote(d, n);
    return noteView(d, n);
  }
  m = path.match(/^\/api\/notes\/([^/]+)\/files\/([^/]+)$/);
  if (m && method === 'DELETE') {
    const n = requireNote(d, decodeURIComponent(m[1]));
    const name = decodeURIComponent(m[2]);
    n.attachments = n.attachments.filter((f) => f.name !== name);
    if (n.fileRequests) n.fileRequests = n.fileRequests.map((r) => (r.attached === name ? { ...r, status: 'dismissed', picked: null, attached: null } : r));
    n.updatedAt = Date.now();
    emitNote(d, n);
    return noteView(d, n);
  }
  return undefined;
}

const FIXTURE_MD = `# Eval suite

Runs the **staging** model against the eval set and compares it with last week ({name}).

## Steps

1. Build the cases: \`npm run cases\`
2. Run them, then read the [report](#report).
3. See [setup](docs/setup.md) for keys.

\`\`\`bash
npm run eval -- --model staging --compare last-week
\`\`\`

> Multi-tool questions are the slow part.

## Report

| Suite | Last week | Staging |
|---|---:|---:|
| single-tool | 0.91 | 0.90 |
| multi-tool | 0.77 | 0.71 |

- [x] baseline saved
- [ ] rerun with the old system prompt
`;

function spaceTitle(value, exceptId) {
  const title = String(value || '').trim();
  if (!title) throw new FixtureHttpError(400, { error: 'title_required', message: 'Name the Space' });
  if (title.length > 60) throw new FixtureHttpError(400, { error: 'bad_title', message: 'The name is too long (60 characters at most)' });
  const key = (name) => String(name).trim().normalize('NFKC').toLowerCase();
  const same = [...getDb().spaces, { id: 'other', title: 'Other' }].find((s) => s.id !== exceptId && key(s.title) === key(title));
  if (same) throw new FixtureHttpError(409, { error: 'title_exists', spaceId: same.id, message: `A Space named ${title} already exists. Choose another name.` });
  return title;
}

// The name an agent gives a chat started without one: Claude a few words of the first message, Codex the message;
// with no message yet, the folder-id8 stand-in (Codex: "codex").
function agentsName(kind, prompt, cwd, short) {
  const p = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!p) return kind !== 'claude' ? kind : `${String(cwd || '').split('/').pop() || 'session'}-${short}`;
  if (kind !== 'claude') return p.length > 48 ? p.slice(0, 47) + '…' : p;
  return p.toLowerCase().replace(/[^a-z0-9\s-]/g, '').split(' ').filter(Boolean).slice(0, 4).join('-');
}

// ---------------------------------------------------------------- the proactive layer

// Northwind on High (every kind, ideas too), Research on Light, Personal off; moments on chats of the fixture world:
// a check failing on CI left alone, a manual check the user owes, the next step after finished work, an idea for a
// project, one back later and one answered (for a rating).
let proactive = null;
function proactiveDb() {
  if (proactive) return proactive;
  const now = Date.now();
  const d = getDb();
  const chat = (name) => d.agents.find((a) => a.name === name) || null;
  const mk = (name, o) => {
    const a = name ? chat(name) : null;
    return { id: `mo-${o.kind}-${name || o.projectId}`, spaceId: a?.spaceId || o.spaceId, projectId: a ? a.projectId : o.projectId, agentId: a?.id || null, confidence: 0.6, model: 'claude-haiku-4-5', status: 'shown', ...o, createdAt: now - (o.ago || 30) * MIN, shownAt: now - (o.ago || 30) * MIN };
  };
  const moments = PROACTIVE ? [] : [
    mk('ledger-flaky-tests', { kind: 'unfinished', action: 'send', ago: 50, title: 'Finish the CI-only sort test fix', why: 'The agent stopped on a failing check 5 hours ago and nobody came back to it.', evidence: 'sort.test.ts fails on CI only', draft: 'Pick up the CI-only failure of sort.test.ts: reproduce it with the CI locale and timezone, fix it and run the whole suite. Stop before pushing.', confidence: 0.64 }),
    mk('atlas-ui-polish', { kind: 'owed', action: 'draft', ago: 35, title: 'Check the sticky scroll in the test build', why: 'The agent finished PR #4821 and asked for a check by hand; no answer since.', evidence: 'Scroll now sticks unless you scrolled up; added a "jump to latest" pill. PR #4821.', draft: 'Checked the sticky scroll in the test build: …', confidence: 0.58 }),
    mk('atlas-context-window', { kind: 'next_step', action: 'send', ago: 20, title: 'Add a test for summarising old turns', why: 'Summaries work since yesterday, but nothing checks a chat that crosses the limit twice.', evidence: 'Summarise old turns when a chat gets close to the context limit', draft: 'Add a test where a chat crosses the context limit twice and check that both summaries keep the open tasks. Run it and the existing suite.', confidence: 0.47 }),
    mk(null, { kind: 'idea', action: 'new_chat', spaceId: 'northwind', projectId: 'atlas', ago: 12, title: 'Measure the cold start of atlas', why: 'Two chats this week guessed at the start time; none measured it.', evidence: 'probably the cold start again', draft: 'Measure the cold start of atlas on a clean build and tell me where the time goes. Do not change code yet.', confidence: 0.36 }),
    { ...mk('atlas-latency-trace', { kind: 'unfinished', action: 'send', ago: 200, title: 'Pick up the latency trace again', why: 'The trace stopped on an error 7 hours ago.', evidence: 'Trace where the first-token latency goes', draft: 'Pick up the latency trace where it stopped and tell me where the first token waits.' }), status: 'snoozed', snoozedUntil: now + 2 * HOUR },
    { ...mk('atlas-evals', { kind: 'next_step', action: 'send', ago: 26 * 60, title: 'Rerun the evals with the old prompt', why: 'The staging drop was all in multi-tool questions.', evidence: 'the drop is all in multi-tool questions', draft: 'Rerun the eval suite with the old system prompt.' }), status: 'accepted', answer: 'sent', answeredAt: now - 25 * HOUR },
  ];
  proactive = {
    spaces: PROACTIVE === 'off' ? {} : { northwind: 'high', research: 'light' },
    projects: {},
    muted: {},
    quiet: { from: 22, to: 9 },
    moments,
    today: { date: '', spaces: PROACTIVE === 'off' ? {} : { northwind: { looks: 6, costUsd: 0.021 }, research: { looks: 2, costUsd: 0.006 } } },
    looking: [],
  };
  return proactive;
}

// As the server: what Yes does follows today's rules (an idea starts a chat, a draft ending on a blank is typed in).
const momentAction = (m) => (m.kind === 'idea' ? 'new_chat' : /(…|\.\.\.)\s*$/.test(m.draft || '') ? 'draft' : 'send');

function proactiveView() {
  const p = proactiveDb();
  return { spaces: p.spaces, projects: p.projects, muted: p.muted, quiet: p.quiet, moments: p.moments.map((m) => ({ ...m, action: momentAction(m) })), today: p.today, looking: p.looking, learned: {} };
}
// What a change of the level or the quiet hours answers, as the server: no moments in it.
function proactiveSettings() {
  const { moments, today, looking, learned, ...settings } = proactiveView();
  return settings;
}
function emitProactive() {
  emit({ type: 'proactive', proactive: proactiveView() });
}

// As the server: a shown or snoozed moment its level no longer allows (turned off or down, its kind muted) is dropped.
const LEVEL_KINDS = { off: [], light: ['owed', 'unfinished'], medium: ['owed', 'unfinished', 'next_step'], high: ['owed', 'unfinished', 'next_step', 'idea'] };
function dropDisallowed(p) {
  for (const m of p.moments) {
    if (!['shown', 'snoozed'].includes(m.status)) continue;
    const lv = p.projects[`${m.spaceId}/${m.projectId}`] || p.spaces[m.spaceId] || 'off';
    if (!LEVEL_KINDS[lv].includes(m.kind) || (p.muted[m.spaceId] || []).includes(m.kind)) m.status = 'dropped';
  }
}

async function proactiveRequest(method, path, body) {
  // ?proactive=none: a server without the feature (or with it off), so the UI shows no orb
  if (PROACTIVE === 'none') throw new FixtureHttpError(404, { error: 'feature_off', message: 'Proactive is off on this server.' });
  const p = proactiveDb();
  if (method === 'GET' && path === '/api/proactive') return proactiveView();
  if (method === 'PUT' && path === '/api/proactive/level') {
    const ok = ['off', 'light', 'medium', 'high'].includes(body?.level) || (body?.projectId && body.level === null);
    if (!ok) throw new FixtureHttpError(400, { error: 'bad_level', message: 'Level is one of off, light, medium, high.' });
    if (body.projectId && body.level === null) delete p.projects[`${body.spaceId}/${body.projectId}`];
    else if (body.projectId) p.projects[`${body.spaceId}/${body.projectId}`] = body.level;
    else p.spaces[body.spaceId] = body.level;
    dropDisallowed(p);
    emitProactive();
    return proactiveSettings();
  }
  if (method === 'PUT' && path === '/api/proactive/quiet') {
    p.quiet = body?.quiet ?? null;
    emitProactive();
    return proactiveSettings();
  }
  if (method === 'POST' && path === '/api/proactive/unmute') {
    p.muted[body.spaceId] = (p.muted[body.spaceId] || []).filter((k) => k !== body.kind);
    emitProactive();
    return proactiveSettings();
  }
  if (method === 'POST' && path === '/api/proactive/run') {
    p.looking = [body.spaceId];
    emitProactive();
    await delay(1200);
    p.looking = [];
    const t = (p.today.spaces[body.spaceId] ||= { looks: 0, costUsd: 0 });
    t.looks += 1;
    t.costUsd = Number((t.costUsd + 0.0034).toFixed(4));
    emitProactive();
    return { moments: [], costUsd: 0.0034, model: 'claude-haiku-4-5', silentReason: 'Everything recent is handled or done.' };
  }
  const mm = path.match(/^\/api\/proactive\/moments\/([^/]+)\/(yes|later|no|seen|closed|feedback)$/);
  const mo = mm && p.moments.find((m) => m.id === decodeURIComponent(mm[1]));
  if (method !== 'POST' || !mo) throw new FixtureHttpError(404, { error: 'not_found', message: 'That moment is gone.' });
  const now = Date.now();
  const open = ['shown', 'snoozed'].includes(mo.status);
  const answered = () => new FixtureHttpError(409, { error: 'answered', message: 'This moment was already answered.' });
  if (mm[2] === 'yes') {
    if (!open) throw answered();
    const a = mo.agentId ? getDb().agents.find((x) => x.id === mo.agentId) : null;
    let action = momentAction(mo);
    if (action === 'send' && (body?.edit || a?.status === 'needs_input')) action = 'draft';
    // an idea's Yes opens the New chat form; it is taken when that chat starts (`started`)
    if (action === 'new_chat' && typeof body?.started !== 'string') {
      return { action, agentId: null, spaceId: mo.spaceId, projectId: mo.projectId, draft: mo.draft, name: mo.title, moment: { ...mo } };
    }
    if (action === 'new_chat') mo.agentId = body.started;
    // as the server: sent and submitted (a sleeping chat wakes, a working one takes it too); the chat works on it and
    // wears Proactive's mark until it is looked at after the turn
    if (action === 'send' && a) {
      Object.assign(a, { status: 'working', attachable: a.status === 'live_elsewhere' ? a.attachable : true, lastActive: now, lastPrompt: mo.draft, proactiveAt: now });
      emitAgents();
      finishLater(a);
    }
    Object.assign(mo, { status: 'accepted', answer: action === 'send' ? 'sent' : action, answeredAt: now });
    emitProactive();
    return { action, agentId: mo.agentId, spaceId: mo.spaceId, projectId: mo.projectId, draft: mo.draft, name: mo.kind === 'idea' ? mo.title : null, moment: { ...mo } };
  }
  if (mm[2] === 'later') {
    if (!open) throw answered();
    Object.assign(mo, { status: 'snoozed', snoozedUntil: body?.until || now + 3 * HOUR });
  } else if (mm[2] === 'no') {
    if (!['done', 'not_useful', 'mute'].includes(body?.reason || 'not_useful')) throw new FixtureHttpError(400, { error: 'bad_reason', message: 'No is done, not_useful or mute.' });
    Object.assign(mo, { status: 'dismissed', answer: body?.reason || 'not_useful', answeredAt: now, ...(body?.comment ? { comment: body.comment } : {}) });
    if (body?.reason === 'mute') {
      p.muted[mo.spaceId] = [...new Set([...(p.muted[mo.spaceId] || []), mo.kind])];
      dropDisallowed(p);
    }
  } else if (mm[2] === 'seen') mo.seenAt ||= now;
  else if (mm[2] === 'feedback') {
    if (body?.rating !== undefined && body.rating !== null) mo.rating = body.rating;
    if (body?.comment) mo.comment = body.comment;
  }
  emitProactive();
  return { ...mo };
}

// The folders of the fixture world's home, for GET /api/dirs: the Spaces' folders and projects and a few more. Another
// computer (machine: its short id) has its own home, /home/dev, with its Spaces' folders and a few more.
const REMOTE_HOME = '/home/dev';
function fixtureDirs(asked, hidden, machine = null) {
  const d = getDb();
  const home = machine ? REMOTE_HOME : HOME;
  const known = new Set(machine
    ? [`${home}/.config/orbit`, `${home}/projects/api`, `${home}/projects/api/server`, `${home}/projects/api/web`, `${home}/projects/notes`, `${home}/data`]
    : [`${home}/.config/orbit`, `${home}/Documents`, `${home}/Downloads`, `${home}/work/sandbox`]);
  for (const sp of d.spaces) {
    if (!sp.root || (sp.machine || null) !== machine) continue;
    known.add(sp.root);
    for (const p of sp.projects || []) known.add(`${sp.root}/${typeof p === 'string' ? p : p.id}`);
  }
  const dir = (asked.replace(/^~(?=\/|$)/, home) || home).replace(/\/+$/, '');
  if (!asked.match(/^(~|\/|$)/)) throw new FixtureHttpError(400, { error: 'bad_path', message: 'Give a full path, such as ~/work.' });
  if (dir !== home && !dir.startsWith(`${home}/`)) throw new FixtureHttpError(403, { error: 'outside_home', message: 'Only folders in your home folder or in a Space can be browsed.' });
  const names = new Set();
  let exists = dir === home;
  for (const k of known) {
    if (k === dir) exists = true;
    if (k.startsWith(`${dir}/`)) {
      exists = true;
      names.add(k.slice(dir.length + 1).split('/')[0]);
    }
  }
  if (!exists) throw new FixtureHttpError(404, { error: 'not_found', message: `${asked} does not exist.` });
  const dirs = [...names].filter((n) => hidden || !n.startsWith('.')).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return { path: dir, home: home, parent: dir === home ? null : dir.slice(0, dir.lastIndexOf('/')), dirs, truncated: false };
}

let tidyRequest = null;
export async function fixtureRequest(method, rawPath, body, { keepalive = false } = {}) {
  const d = getDb();
  const url = new URL(rawPath, 'http://fixtures.local');
  const path = url.pathname;
  const q = url.searchParams;
  // test hook: scripts/smoke.mjs checks which actions the UI asked for
  if (method !== 'GET') {
    (globalThis.__orbitFixtureCalls ||= []).push(`${method} ${path}`);
    (globalThis.__orbitFixtureRequests ||= []).push({ method, path, body: body === undefined ? null : JSON.parse(JSON.stringify(body)), keepalive });
  }
  // test hook: a server that does not answer what changes notes (scripts/smoke.mjs sets __orbitFixtureSilent)
  if (globalThis.__orbitFixtureSilent && method !== 'GET' && path.startsWith('/api/notes')) return new Promise(() => {});
  // test hook: an attachment on its way (__orbitFixtureUpload): { ms } a slow one, { fail: true } the server is away,
  // { lost: true } attached, but its answer never comes (notesRequest)
  if (method === 'POST' && globalThis.__orbitFixtureUpload && /^\/api\/notes\/[^/]+\/files/.test(path)) {
    const way = globalThis.__orbitFixtureUpload;
    if (way.ms) await delay(way.ms);
    if (way.fail) throw new FixtureHttpError(0, { message: 'Network error: Failed to fetch' });
  }
  await delay(method === 'GET' ? 40 : 160);

  if (path === '/api/shares/destination' && method === 'GET') return { remote: d.shareDestination || '' };
  if (path === '/api/shares/publish' && method === 'POST') {
    d.shareDestination = body.remote;
    return { link: 'realhandoff://open/12345678-1234-1234-1234-123456789abc/' + 'a'.repeat(40) + '#' + 'b'.repeat(43) };
  }
  if (path === '/api/shares/open-link' && method === 'POST') return {
    handoff: { version: 2 }, info: { name: 'Invoice retry', prompt: 'Check the invoice retry', installed: 'Codex', kind: 'codex', repository: null },
  };
  if (path === '/api/shares/turns' && method === 'GET') return {
    name: 'Invoice retry', destination: d.shareDestination || '', repository: q.get('id') === d.agents[0].id ? null : '/Users/dev/billing',
    turns: [
      { key: 'example-turn', end: 10000, prompt: 'Check the invoice retry', reply: 'The retry keeps the original total.' },
      { key: 'earlier-turn', end: 5000, prompt: 'Read the invoice policy', reply: 'The policy uses the original amount.' },
    ] };
  if (path === '/api/shares/prepare' && method === 'POST') {
    const files = body.repository !== null;
    return { token: 'example-preview', repository: files ? 'billing' : null, historical: files && body.repository === '/Users/dev/billing',
      head: files ? '0123456789abcdef' : undefined, kind: 'codex', historyBytes: 1200, changeBytes: files ? 100 : 0,
      changed: files ? ['invoice.js'] : [], added: files ? [{ name: 'invoice.test.js', size: 120 }, { name: 'notes.txt', size: 25 }] : [],
      settings: { values: {}, available: true } };
  }
  if (path === '/api/shares/export' && method === 'POST') return { path: '~/Downloads/invoice.realshare' };
  if (path === '/api/shares/inspect' && method === 'POST') return { name: 'Invoice retry', prompt: 'Check the invoice retry', installed: 'Codex',
    head: '0123456789abcdef', repository: body.handoff.version === 2 ? null : 'billing', kind: 'codex', historical: true };
  if (path === '/api/shares/import' && method === 'POST') {
    const id = body.requestId, cwd = '/Users/dev/Real Handoffs/chat-' + id + '/work';
    if (!d.agents.some(a => a.id === id)) {
      d.agents.push({ id, short: id.slice(-8), name: 'Invoice retry', cwd, status: 'dormant', agentKind: 'codex',
        spaceId: body.destination?.spaceId || 'other', projectId: body.destination?.projectId || null,
        parent: null, attachable: false, lastActive: Date.now(), pinned: false, archived: false });
      emitAgents();
    }
    return { id, kind: 'codex', cwd };
  }
  if (method === 'POST' && path === '/api/uploads') {
    const name = q.get('name') || 'pasted-image.png';
    return { path: `${HOME}/.config/orbit/uploads/2026-12-07-fixture/${name}`, name, size: body?.size || 0 };
  }

  if (method === 'GET' && path === '/api/health') return { ok: true, version: 'fixtures', features: FEATURES, capabilities: { ...hostCaps, ...(PEOPLE && { people: true }) } };
  if (PEOPLE && (/^\/api\/(people|chat-shares|shared|share-policy)(\/|$)/.test(path) || /^\/api\/agents\/[^/]+\/share(\/|$)/.test(path))) {
    const r = await shareRequest(method, path, q, body, { error: (status, b) => new FixtureHttpError(status, b), emit, agents: () => d.agents });
    if (r !== undefined) return r;
  }
  // Report a Problem. The sample world says nothing about a computer; Real's own demo knows Real's version and the kind
  // of system from its address (app.js tryDemo). The smoke test sets globalThis.__orbitFixtureAbout (null: the request fails).
  if (method === 'GET' && path === '/api/about') {
    if (globalThis.__orbitFixtureAbout !== undefined) {
      if (!globalThis.__orbitFixtureAbout) throw new FixtureHttpError(0, { message: 'Network error: Failed to fetch' });
      return globalThis.__orbitFixtureAbout;
    }
    const os = { mac: 'macos', windows: 'windows' }[hostCaps.host];
    if (IN_DEMO) return { version: new URLSearchParams(location.search).get('version'), system: { os }, agents: [] };
    return { version: null, system: null, agents: [] };
  }
  // Send Feedback: nothing leaves the page. __orbitFixtureFeedback: 'offline' or 'refused' plays a failure; the
  // messages are kept in __orbitFixtureSent.
  if (method === 'POST' && path === '/api/feedback') {
    const how = globalThis.__orbitFixtureFeedback;
    if (how === 'offline') throw new FixtureHttpError(0, { message: 'Network error: Failed to fetch' });
    if (how === 'refused') throw new FixtureHttpError(429, { error: 'too_many', message: 'Too many messages for now. Try again later.' });
    (globalThis.__orbitFixtureSent ||= []).push(body);
    return { ok: true };
  }
  if (/^\/api\/(tidy|archive)(\/|$)/.test(path)) return (tidyRequest ||= makeTidyFixture({ db: getDb, emit, emitAgents, HttpError: FixtureHttpError }))(method, path, body, url.search);
  if (path === '/api/proactive' || path.startsWith('/api/proactive/')) {
    requireFeature('proactive');
    return proactiveRequest(method, path, body);
  }
  // "Star Real on GitHub": the smoke test sets globalThis.__orbitFixtureStar = { starred, ok } to play gh's answers,
  // and counts the GETs in __orbitFixtureStarGets
  if (path === '/api/star') {
    const gh = globalThis.__orbitFixtureStar || {};
    if (method === 'GET') globalThis.__orbitFixtureStarGets = (globalThis.__orbitFixtureStarGets || 0) + 1;
    const url = 'https://github.com/RazinAleksandr/real-app';
    return method === 'GET' ? { starred: gh.starred === undefined ? false : gh.starred, url } : { ok: gh.ok !== false, url };
  }
  if (method === 'GET' && path === '/api/spaces') return spacesView();
  // The folder picker in a browser: the fixture home's folders (the Spaces' folders and their projects, a few more).
  // Where in New Space: another computer's folders, folder check and New Space go to it (server lib/machines.js)
  const onMachine = q.get('machine') || (method === 'POST' && path === '/api/spaces' && body?.machine) || null;
  if (onMachine) {
    const mc = d.machines.find((x) => x.short === onMachine);
    if (!mc) throw new FixtureHttpError(404, { error: 'unknown_machine', message: 'No such computer. It may have been removed.' });
    if (mc.status !== 'online') throw new FixtureHttpError(503, { error: 'machine_offline', message: `${mc.name} is offline. Try again when it is back.` });
  }
  if (method === 'GET' && path === '/api/dirs') return fixtureDirs(q.get('path') || '', q.get('hidden') === '1', onMachine);
  // New Space's folder check (server: spaces.js inspectFolder): Atlas holds the copies of one repository, a folder
  // inside it is a repository, ~/work/clients has two copies of one among its projects.
  if (method === 'GET' && path === '/api/folder') {
    if (onMachine) return { path: String(q.get('path') || '').trim().replace(/^~(?=\/|$)/, REMOTE_HOME), exists: false };
    const p = String(q.get('path') || '').trim().replace(/^~(?=\/|$)/, HOME).replace(/\/+$/, '');
    const atlas = `${HOME}/work/northwind/atlas`;
    if (p === atlas) return { path: p, exists: true, repository: false, holdsCopies: true, copies: [['atlas-main', 'atlas-passkeys', 'atlas-streaming']] };
    if (p.startsWith(`${atlas}/`)) return { path: p, exists: true, repository: true, holdsCopies: false, copies: [] };
    if (p === `${HOME}/work/clients`) return { path: p, exists: true, repository: false, holdsCopies: false, copies: [['site', 'site-redesign']] };
    return { path: p, exists: false };
  }
  // New Space: the folder's chats leave Other, its projects are the folders they ran in (the fixtures have no disk).
  if (method === 'POST' && path === '/api/spaces') {
    const title = spaceTitle(body?.title);
    const where = String(body?.root || '').trim();
    if (!/^(~|\/)/.test(where)) throw new FixtureHttpError(400, { error: 'bad_root', message: 'Pick a folder: a full path such as ~/work/acme' });
    // on another computer: its home, its Space ids end with ~<short id>
    if (onMachine) {
      const root = where.replace(/^~(?=\/|$)/, REMOTE_HOME).replace(/\/+$/, '') || '/';
      if (d.spaces.some((x) => x.machine === onMachine && x.root === root)) throw new FixtureHttpError(409, { error: 'exists', message: `${where} is already a Space there` });
      const id = `${slugify(title) || 'space'}~${onMachine}`;
      let inside = [];
      try {
        inside = fixtureDirs(root, false, onMachine).dirs;
      } catch {}
      const projects = inside.map((p) => ({ id: p, title: p, path: `${root}/${p}`, agentCount: 0, lastActive: null }));
      d.spaces.push({ machine: onMachine, id, title, root, chromeProfile: null, folders: [root], windows: null, projects });
      setTimeout(() => emit({ type: 'spaces' }), 30);
      return { space: spacesView().find((x) => x.id === id), created: false };
    }
    const root = where.replace(/^~(?=\/|$)/, HOME).replace(/\/+$/, '') || '/';
    if (root === HOME || root === '/' || HOME.startsWith(`${root}/`))
      throw new FixtureHttpError(400, { error: 'too_broad', message: `${root.replace(HOME, '~')} holds every other folder: pick one inside it, such as ~/work` });
    const same = d.spaces.find((x) => x.root === root);
    if (same) throw new FixtureHttpError(409, { error: 'exists', spaceId: same.id, message: `${where} is already the Space ${same.title}` });
    const base = slugify(title) || slugify(root.split('/').pop()) || 'space';
    let id = base;
    for (let i = 2; d.spaces.some((x) => x.id === id) || id === 'other'; i++) id = `${base}-${i}`;
    const inside = d.agents.filter((a) => a.spaceId === 'other' && a.cwd && (a.cwd === root || a.cwd.startsWith(`${root}/`)));
    const names = [...new Set(inside.map((a) => a.cwd.slice(root.length + 1).split('/')[0]).filter(Boolean))].sort();
    d.spaces.push({ id, title, root, chromeProfile: null, folders: [root], windows: null, projects: names.map((p) => ({ id: p, title: p, path: `${root}/${p}`, agentCount: 0, lastActive: null })) });
    for (const a of inside) {
      const seg = a.cwd.slice(root.length + 1).split('/')[0] || null;
      Object.assign(a, { spaceId: id, folderSpaceId: id, projectId: seg, runsIn: seg ? 'project' : 'root', projectSource: seg ? 'folder' : null });
    }
    setTimeout(() => { emit({ type: 'spaces' }); emitAgents(); }, 30);
    return { space: spacesView().find((x) => x.id === id), created: false };
  }
  if (method === 'POST' && path === '/api/agents/search') {
    // The server's ranking over the made-up transcripts (server lib/history-search.js reads the real ones).
    requireFeature('sessionSearch');
    const text = String(body.q || '');
    if (text.length > 500) throw new FixtureHttpError(400, { error: 'bad_query', message: 'Search text is up to 500 characters.' });
    const title = (id) => d.spaces.find((s) => s.id === id)?.title;
    const docs = d.agents
      .filter((a) => body.includeOther || a.spaceId !== 'other')
      .map((a) => ({
        chat: { id: a.id, name: a.name, label: [a.name, a.projectId, title(a.spaceId)].filter(Boolean).join(' · '), lastActive: a.lastActive },
        messages: chatOf(a).filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => ({ role: m.role, text: m.text || '', at: m.ts })),
      }));
    const limit = Math.max(1, Math.min(50, Number(body.limit) || 20));
    const hits = searchMessages(queryTerms(text, { prefix: body.prefix === true }), docs, { latest: body.latest === true, limit });
    return { results: hits.map(({ id, ...hit }) => ({ agent: { ...d.agents.find((a) => a.id === id) }, ...hit })), indexing: null };
  }
  if (method === 'GET' && path === '/api/agents') {
    const space = q.get('space');
    return d.agents.filter((a) => !space || a.spaceId === space).map((a) => ({ ...a }));
  }
  if (method === 'GET' && path === '/api/graph') return graphView(q.get('space'));
  if (method === 'GET' && path === '/api/remote') return remoteView();
  if (method === 'POST' && path === '/api/remote') {
    d.remote.enabled = !!body?.enabled;
    return remoteView();
  }
  // Other computers (server lib/machines.js). Any pair link adds an offline "Build box"; Remove drops its Spaces and chats.
  if (path === '/api/machines' && method === 'GET') return d.machines.map((x) => ({ ...x }));
  // Add Computer… (server lib/ssh.js): build-box connects with no Spaces yet (New Space opens for it); gpu has no Real; others refuse the key.
  if (path === '/api/machines/hosts' && method === 'GET') {
    return FIXTURE_SSH_HOSTS.map((h) => ({ ...h, machine: d.machines.find((x) => x.ssh === h.host)?.id || null }));
  }
  if (path === '/api/machines/connect' && method === 'POST') {
    const host = String(body?.host || '').trim();
    await delay(700);
    if (host === 'gpu') throw new FixtureHttpError(404, { host, error: 'no_real', docs: 'https://github.com/RazinAleksandr/real-app/blob/main/docs/self-hosting.md', message: 'gpu has no Real yet.' });
    if (host !== 'build-box') throw new FixtureHttpError(401, { host, error: 'ssh_auth', message: `${host} did not accept your SSH key. Real signs in with your keys only, never a password: check that ssh ${host} works in Terminal without one (ssh-add for a key with a passphrase).` });
    const short = 'Cn5rT2vy';
    const mc = { id: `${short}Qp8wLm3xK0dHs6`, short, name: 'build-box', ssh: 'build-box', status: 'online', error: null, lastSeen: Date.now(), version: '0.8.0', host: 'server' };
    d.machines = [...d.machines.filter((x) => x.id !== mc.id), mc];
    emit({ type: 'machines' });
    return { ...mc };
  }
  if (path === '/api/machines' && method === 'POST') {
    if (!/[#?&]pair=v1\./.test(body?.link || '')) throw new FixtureHttpError(400, { error: 'bad_link', message: 'Paste the whole link that orbit pair printed on that computer.' });
    const added = { id: 'Bx4nE8wqJ2fLk7Tz0aRm3c', short: 'Bx4nE8wq', name: 'Build box', status: 'offline', error: null, lastSeen: Date.now() - 5 * 60000, version: '0.8.0', host: null };
    d.machines = [...d.machines.filter((x) => x.id !== added.id), added];
    emit({ type: 'machines' });
    return { ...added };
  }
  const mp = path.match(/^\/api\/machines\/([^/]+)$/);
  if (mp) {
    const mc = d.machines.find((x) => x.id === decodeURIComponent(mp[1]));
    if (!mc) throw new FixtureHttpError(404, { error: 'unknown_machine', message: 'No such computer. It may have been removed.' });
    if (method === 'PATCH') {
      mc.name = String(body?.name || '').trim() || mc.name;
      emit({ type: 'machines' });
      return { ...mc };
    }
    if (method === 'DELETE') {
      d.machines = d.machines.filter((x) => x !== mc);
      d.spaces = d.spaces.filter((s) => s.machine !== mc.short);
      d.agents = d.agents.filter((a) => a.machine !== mc.short);
      emit({ type: 'machines' });
      emitAgents();
      return { ok: true };
    }
  }
  if (method === 'GET' && path === '/api/relay') return relayView();
  if (method === 'POST' && path === '/api/relay') {
    d.relay.enabled = !!body?.enabled;
    d.relay.offer = null;
    return relayView();
  }
  if (method === 'POST' && path === '/api/relay/pair') {
    d.relay.offer = null;
    return relayView();
  }
  const rm = path.match(/^\/api\/relay\/devices\/([^/]+)$/);
  if (method === 'DELETE' && rm) {
    const id = decodeURIComponent(rm[1]);
    if (!d.relay.devices.some((dv) => dv.id === id)) throw new FixtureHttpError(404, { error: 'unknown_device' });
    d.relay.devices = d.relay.devices.filter((dv) => dv.id !== id);
    return { ok: true };
  }
  if (method === 'GET' && path === '/api/push') return { publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', subscriptions: d.pushSubs.size };
  if (method === 'POST' && path === '/api/push/subscribe') {
    if (body?.subscription?.endpoint) d.pushSubs.add(body.subscription.endpoint);
    return { ok: true };
  }
  if (method === 'POST' && path === '/api/push/unsubscribe') {
    d.pushSubs.delete(body?.endpoint);
    return { ok: true };
  }
  if (method === 'POST' && path === '/api/push/test') return { sent: body?.endpoint ? 1 : d.pushSubs.size, failed: 0 };
  if (path === '/api/permissions') {
    if (method === 'PUT') {
      d.permissions = body?.mode;
      emit({ type: 'permissions' });
    }
    const modes = ['ask', 'auto', 'full'];
    return { mode: d.permissions, agents: Object.fromEntries(['claude', 'codex', 'antigravity', 'qwen', 'kimi', 'opencode', 'orbit'].map((k) => [k, k === 'opencode' ? { modes: [], mode: null } : { modes, mode: d.permissions }])) };
  }
  if (method === 'POST' && path === '/api/codex/update') {
    await delay(350);
    if (body?.updateId !== 'fixture' || globalThis.__orbitFixtureOldCodex === 'fail') throw new FixtureHttpError(502, { error: 'codex_update_failed', message: 'Codex could not update itself.' });
    if (globalThis.__orbitFixtureOldCodex === 'pending') {
      globalThis.__orbitFixtureOldCodex = true;
      return { pending: true };
    }
    globalThis.__orbitFixtureOldCodex = false;
    return { ok: true, version: '0.180.0' };
  }
  if (method === 'POST' && path === '/api/trust') {
    // the smoke test: Claude Code has a question of its own first
    if (globalThis.__orbitTrustFails) return { ok: false, alreadyTrusted: false, message: `Real could not get Claude Code to trust ${body?.path}: it has a question of its own first. Then try again: claude` };
    d.trusted.add(body?.path);
    return { ok: true };
  }
  if (method === 'POST' && path === '/api/route') {
    await delay(DEMO ? 60 : 650);
    return route(body || {});
  }
  if (method === 'POST' && path === '/api/route/feedback') {
    d.feedback.push(body);
    return { ok: true };
  }
  if (method === 'GET' && path === '/api/accounts') return accountsView();
  const keep = path.match(/^\/api\/accounts\/login-changes\/([^/]+)\/keep$/);
  if (method === 'POST' && keep) {
    const id = decodeURIComponent(keep[1]);
    if (!(d.loginChanges || []).some((c) => c.id === id)) throw new FixtureHttpError(404, { error: 'not_found', message: 'That login change is already settled.' });
    d.loginChanges = d.loginChanges.filter((c) => c.id !== id);
    emit({ type: 'account_login_resolved', id });
    return { ok: true };
  }
  if (path === '/api/notes' || path.startsWith('/api/notes/')) {
    const r = notesRoute(d, method, path, q, body);
    if (r !== undefined) return r;
  }
  if (path === '/api/boards' || path.startsWith('/api/boards/')) {
    const r = boardsRoute(d, method, path, q, body);
    if (r !== undefined) return r;
  }
  // Usage tab: limits per account (the default near its weekly limit, Northwind signed out, Codex from its last turn)
  if (method === 'GET' && path === '/api/usage') {
    (globalThis.__orbitFixtureUsage ||= []).push(q.get('refresh') === '1' ? 'refresh' : 'get');
    return usageView();
  }
  let m = path.match(/^\/api\/spaces\/([^/]+)\/account$/);
  if (m && method === 'PUT') {
    if (body?.agent === 'antigravity') throw new FixtureHttpError(400, { error: 'bad_account', message: 'Antigravity uses one Google account for all Spaces.' });
    if (['qwen', 'kimi', 'opencode', 'orbit'].includes(body?.agent)) throw new FixtureHttpError(400, { error: 'bad_account', message: 'This agent uses the same sign-in in every Space.' });
    const s = d.spaces.find((x) => x.id === m[1]);
    if (!s) throw new FixtureHttpError(404, { error: 'not_found', message: `Unknown space ${m[1]}` });
    const choice = body?.account;
    const kind = body?.agent === 'codex' ? 'codex' : 'claude';
    if (kind === 'codex') {
      if (choice === 'new') {
        const id = `codex-${slugify(s.id) || 'space'}`;
        if (!d.accounts.some((a) => a.id === id)) {
          d.accounts.push({ id, agent: 'codex', configDir: `${HOME}/.codex-accounts/${slugify(s.id)}`, path: `~/.codex-accounts/${slugify(s.id)}`, loggedIn: false, email: null, orgName: null, plan: null, authMethod: null });
        }
        d.spaceCodex[s.id] = id;
      } else if (choice === 'default') delete d.spaceCodex[s.id];
      else if (d.accounts.some((a) => a.id === choice && a.agent === 'codex')) d.spaceCodex[s.id] = choice;
      else throw new FixtureHttpError(400, { error: 'bad_account', message: `Unknown Codex account ${choice}` });
      setTimeout(() => emit({ type: 'spaces' }), 30);
      return { ok: true, account: accountView(accountOfSpace(s.id, 'codex')) };
    }
    if (choice === 'new') {
      // a separate config dir for this Space: settings, skills, plugins, memory and history are shared with
      // the default; only the login and org policies differ. It starts signed out.
      let id = slugify(s.id) || 'space';
      for (let i = 2; d.accounts.some((a) => a.id === id) || id === 'default' || id === 'new'; i++) id = `${slugify(s.id)}-${i}`;
      d.accounts.push({ id, agent: 'claude', configDir: `${HOME}/.claude-accounts/${id}`, path: `~/.claude-accounts/${id}`, loggedIn: false, email: null, orgName: null, authMethod: null });
      d.spaceAccount[s.id] = id;
    } else if (choice === 'default') {
      d.spaceAccount[s.id] = 'default';
    } else if (typeof choice === 'string' && d.accounts.some((a) => a.id === choice && a.agent === 'claude')) {
      d.spaceAccount[s.id] = choice;
    } else {
      throw new FixtureHttpError(400, { error: 'bad_account', message: `Unknown account ${choice}` });
    }
    setTimeout(() => emit({ type: 'spaces' }), 30);
    return { ok: true, account: accountView(accountOfSpace(s.id)) };
  }
  // A Claude account on another provider: a folder named after the provider, signed in with its key.
  if (method === 'POST' && path === '/api/accounts/provider') {
    let url;
    try { url = new URL(String(body?.baseUrl || '')); } catch {}
    if (!url || !/^https?:$/.test(url.protocol)) throw new FixtureHttpError(400, { error: 'bad_provider', message: 'Enter the provider’s address for Claude Code, such as https://api.example.com/anthropic.' });
    if (!String(body?.token || '').trim()) throw new FixtureHttpError(400, { error: 'bad_provider', message: 'Enter the API key the provider gave you.' });
    const parts = url.hostname.split('.').filter((x) => x !== 'api');
    const base = parts.length > 1 ? parts[parts.length - 2] : parts[0];
    let id = base;
    for (let n = 2; d.accounts.some((a) => a.id === id); n++) id = `${base}-${n}`;
    const acc = { id, agent: 'claude', configDir: `${HOME}/.claude-accounts/${id}`, path: `~/.claude-accounts/${id}`, loggedIn: true, email: null, orgName: null,
      authMethod: 'oauth_token', provider: { host: url.host, model: String(body.model || '').trim() || null } };
    d.accounts.push(acc);
    setTimeout(() => emit({ type: 'spaces' }), 30);
    return { account: accountView(acc) };
  }
  m = path.match(/^\/api\/accounts\/([^/]+)\/login$/);
  if (m && m[1] === 'new' && body?.agent === 'antigravity') m = [null, 'antigravity'];
  const inTerminal = m && method === 'POST' && (['qwen', 'kimi', 'opencode', 'orbit'].includes(m[1]) ? m[1] : m[1] === 'new' && ['qwen', 'kimi', 'opencode', 'orbit'].includes(body?.agent) ? body.agent : null);
  if (inTerminal === 'orbit') throw new FixtureHttpError(400, { error: 'sign_in_in_terminal', agent: 'orbit', message: 'Orbit has no sign-in of its own: sign in to Codex (codex login), or put an API key in ~/.orbit-agent/config.json.' });
  if (inTerminal) {
    const [title, command] = { qwen: ['Qwen Code', '/auth'], kimi: ['Kimi Code', '/login'], opencode: ['OpenCode', '/connect'] }[inTerminal];
    throw new FixtureHttpError(400, { error: 'sign_in_in_terminal', agent: inTerminal, message: `${title} signs in inside its chat: start a ${title} chat and type ${command}.` });
  }
  if (m && method === 'POST' && m[1] === 'new') {
    // Add Account: a new folder (account-1, …) in the agent's accounts dir; removed again if the sign-in does not finish
    const agent = body?.agent === 'codex' ? 'codex' : 'claude';
    const root = agent === 'codex' ? '.codex-accounts' : '.claude-accounts';
    let n = 1;
    while (d.accounts.some((a) => a.path === `~/${root}/account-${n}`)) n++;
    const id = agent === 'codex' ? `codex-account-${n}` : `account-${n}`;
    d.accounts.push({ id, agent, configDir: `${HOME}/${root}/account-${n}`, path: `~/${root}/account-${n}`, loggedIn: false, email: null, orgName: null, plan: null, authMethod: null, created: true });
    m = [null, id];
  }
  if (m && method === 'POST') {
    const acc = d.accounts.find((a) => a.id === m[1]);
    if (!acc) throw new FixtureHttpError(404, { error: 'not_found', message: `Unknown account ${m[1]}` });
    for (const l of d.logins.values()) if (l.accountId === acc.id && ['starting', 'waiting'].includes(l.state)) l.state = 'cancelled';
    const email = typeof body?.email === 'string' && body.email.trim() ? body.email.trim() : null;
    const loginId = `login-${++d.loginSeq}`;
    d.logins.set(loginId, {
      id: loginId, accountId: acc.id, email, sso: !!body?.sso, failing: !!email && email.includes('fail'), startedAt: Date.now(),
      state: 'starting', url: null, needsCode: false, output: '', code: null, codex: acc.agent === 'codex',
      google: acc.agent === 'antigravity',
      urlValue: acc.agent === 'antigravity' ? `https://accounts.example/login?state=${loginId}` : acc.agent === 'codex'
        ? `https://auth.example/oauth/authorize?client=codex&state=${loginId}`
        : `https://claude.example/oauth/authorize?code=true&state=${loginId}${body?.sso ? '&sso=1' : ''}`,
    });
    return { loginId, accountId: acc.id, account: accountView(acc) };
  }
  m = path.match(/^\/api\/logins\/([^/]+)(\/code)?$/);
  if (m) {
    const l = d.logins.get(m[1]);
    if (!l) throw new FixtureHttpError(404, { error: 'not_found', message: `Unknown login ${m[1]}` });
    if (method === 'GET' && !m[2]) return loginView(l);
    if (method === 'DELETE' && !m[2]) {
      if (!['done', 'failed'].includes(l.state)) l.state = 'cancelled';
      dropUnfinished(l);
      return { ok: true };
    }
    if (method === 'POST' && m[2]) {
      advanceLogin(l);
      if (!body?.code || !String(body.code).trim()) throw new FixtureHttpError(400, { error: 'bad_request', message: 'code is required' });
      if (l.state !== 'waiting') throw new FixtureHttpError(409, { error: 'not_waiting', message: `The sign-in is ${l.state}` });
      l.code = String(body.code).trim();
      return { ok: true };
    }
  }
  // Remove Space: its chats go back to Other; New Project: a folder in the root
  m = path.match(/^\/api\/spaces\/([^/]+)$/);
  if (m && method === 'PATCH') {
    const s = d.spaces.find((x) => x.id === decodeURIComponent(m[1]));
    if (!s || s.virtual) throw new FixtureHttpError(404, { error: 'not_found', message: 'unknown Space' });
    if (body && ('title' in body || !('closed' in body))) s.title = spaceTitle(body.title, s.id);
    if (body && 'closed' in body) s.closed = !!body.closed;
    setTimeout(() => emit({ type: 'spaces' }), 30);
    return { space: spacesView().find((x) => x.id === s.id) };
  }
  if (m && method === 'DELETE') {
    const i = d.spaces.findIndex((x) => x.id === m[1]);
    if (i < 0) throw new FixtureHttpError(404, { error: 'not_found', message: `no Space ${m[1]}` });
    d.spaces.splice(i, 1);
    for (const a of d.agents) if (a.spaceId === m[1]) Object.assign(a, { spaceId: 'other', folderSpaceId: 'other', projectId: null, runsIn: 'root', projectSource: null });
    setTimeout(() => { emit({ type: 'spaces' }); emitAgents(); }, 30);
    return { ok: true };
  }
  m = path.match(/^\/api\/spaces\/([^/]+)\/projects$/);
  if (m && method === 'POST') {
    const s = d.spaces.find((x) => x.id === m[1]);
    if (!s) throw new FixtureHttpError(404, { error: 'not_found', message: 'unknown Space' });
    const name = String(body?.name || '').trim();
    if (!name) throw new FixtureHttpError(400, { error: 'name_required', message: 'Name the project' });
    if (/[/\\:]/.test(name) || name.startsWith('.'))
      throw new FixtureHttpError(400, { error: 'bad_name', message: 'A project name is a folder name: no / or :, and not starting with a dot' });
    if (s.projects.some((p) => p.id === name)) throw new FixtureHttpError(409, { error: 'exists', message: `${s.root.replace(HOME, '~')}/${name} already exists` });
    const project = { id: name, title: name, path: `${s.root}/${name}`, agentCount: 0, lastActive: null };
    s.projects.push(project);
    setTimeout(() => emit({ type: 'spaces' }), 30);
    return { project };
  }
  m = path.match(/^\/api\/spaces\/([^/]+)\/windows\/(open|close|save|focus|autosave)$/);
  if (m && method === 'POST') {
    const s = d.spaces.find((x) => x.id === m[1]);
    if (!s) throw new FixtureHttpError(404, { error: 'not_found', message: `Unknown space ${m[1]}` });
    await delay(500);
    const action = m[2];
    const w = s.windows || {};
    const saved = w.list?.length || 0;
    if (action === 'open') {
      s.windows = { ...w, chromeWindows: Math.max(1, w.chromeWindows || 0), vscodeOpen: true, windowCount: saved || 2, need: [], ...(w.list && { list: w.list.map((x) => ({ ...x, open: true })) }) };
    }
    let need = [];
    if (action === 'close') {
      // Northwind's atlas window has unsaved files: Close leaves it open (the need-you dialog).
      need = s.id === 'northwind' ? [{ kind: 'code', app: 'VS Code', folder: `${s.root}/atlas`, title: 'atlas', files: ['router.ts', 'eval.py', 'README.md'] }] : [];
      s.windows = { ...w, chromeWindows: 0, vscodeOpen: need.length > 0, windowCount: need.length, need, ...(w.list && { list: w.list.map((x) => ({ ...x, open: need.some((n) => n.folder === x.folder && n.kind === x.kind) })) }) };
    }
    const out = {
      open: `ctx open ${s.id}\nChrome (${s.chromeProfile}): restored ${s.windows.chromeWindows} window(s)\nVS Code: opened ${s.root.replace(HOME, '~')}`,
      close: need.length ? `Closed ${Math.max(1, saved - 1)} windows; 1 needs you (unsaved changes)` : `ctx close ${s.id}\nClosed ${saved || 2} windows`,
      save: `ctx save ${s.id}\nsaved ${s.windows?.chromeWindows || 0} Chrome window(s), 14 tabs`,
      focus: `ctx focus ${s.id}\nraised ${s.windows?.chromeWindows || 0} Chrome window(s)${s.windows?.vscodeOpen ? ' and VS Code' : ''}`,
      autosave: '',
    }[action];
    return { ok: true, output: out, ...(action === 'close' && { need }) };
  }
  m = path.match(/^\/api\/spaces\/([^/]+)\/windows\/edit$/);
  if (m && method === 'POST') {
    const s = d.spaces.find((x) => x.id === m[1]);
    if (!s) throw new FixtureHttpError(404, { error: 'not_found', message: `Unknown space ${m[1]}` });
    await delay(60);
    return editWindowsFixture(s, body || {});
  }
  m = path.match(/^\/api\/spaces\/([^/]+)\/windows\/window\/(show|close)$/);
  if (m && method === 'POST') {
    const s = d.spaces.find((x) => x.id === m[1]);
    if (!s) throw new FixtureHttpError(404, { error: 'not_found', message: `Unknown space ${m[1]}` });
    await delay(300);
    const folder = body?.folder;
    if (m[2] === 'show') return { ok: true, output: `VS Code ${String(folder).split('/').pop()}: shown` };
    const w = s.windows || {};
    const need = (w.need || []).filter((n) => n.folder !== folder);
    s.windows = { ...w, need, windowCount: need.length, vscodeOpen: need.length > 0 };
    return { ok: true, output: `VS Code ${String(folder).split('/').pop()}: closed`, need: [] };
  }
  if (method === 'POST' && path === '/api/agents') {
    const { spaceId, projectId = null, prompt } = body || {};
    const name = String(body?.name || '').trim();
    const kind = body?.agentKind || 'claude';
    const s = d.spaces.find((x) => x.id === spaceId);
    if (!s) throw new FixtureHttpError(400, { error: 'bad_request', message: `Unknown space ${spaceId}` });
    const project = projectId && s.projects.find((p) => p.id === projectId);
    if (projectId && !project) throw new FixtureHttpError(400, { error: 'bad_project', message: `Unknown project ${projectId}` });
    // like the server: a project in Git runs in its main copy unless the form says otherwise
    let runIn = ['root', 'project', 'checkout'].includes(body?.runIn) ? body.runIn : project?.checkouts ? 'checkout' : projectId ? 'project' : 'root';
    const copy = runIn === 'checkout' && project?.checkouts?.find((c) => c.path === (body?.checkout ?? project.checkouts[0].path));
    if (runIn === 'checkout' && !copy) throw new FixtureHttpError(400, { error: 'bad_checkout', message: `${body?.checkout || 'That folder'} is not a copy of ${project?.title}. Pick one in Run in.` });
    if (name && d.agents.some((a) => a.name === name && a.spaceId === spaceId && !a.archived)) {
      throw new FixtureHttpError(409, { error: 'name_taken', message: `An agent named ${name} is already running in ${s.title}` });
    }
    // body.account: the New chat form picked another account than the Space's
    const acc = body?.account ? d.accounts.find((x) => x.id === body.account && x.agent === kind) : accountOfSpace(spaceId, kind);
    if (!acc) throw new FixtureHttpError(400, { error: 'bad_account', message: `No ${kind === 'codex' ? 'Codex' : 'Claude'} account "${body.account}".` });
    requireSignedIn(spaceId, kind, acc);
    const inRoot = !projectId || runIn === 'root';
    const cwd = inRoot ? s.root : copy ? copy.path : `${s.root}/${projectId}`;
    globalThis.__orbitFixtureCreated = body; // test hook: what the last new chat asked for
    if (kind === 'claude' && (body.permissions || d.permissions) === 'full') requireAccepted();
    // Demo of the trust flow: the "blog" project folder is untrusted until POST /api/trust.
    if (kind === 'claude' && projectId === 'blog' && !inRoot && !d.trusted.has(cwd)) {
      throw new FixtureHttpError(409, { error: 'untrusted', path: cwd, message: `Claude has not trusted ${cwd} yet` });
    }
    // like the server: a Codex chat with no first message runs under a stand-in id until its first message
    const id = uuid();
    const short = kind === 'codex' ? id.replace(/-/g, '').slice(-8) : id.slice(0, 8);
    const a = {
      id, short, name: name || agentsName(kind, prompt, cwd, short), spaceId, projectId, cwd, parent: null,
      runsIn: inRoot ? 'root' : 'project', projectSource: projectId ? (inRoot ? 'manual' : 'folder') : null,
      status: prompt ? 'working' : 'idle', attachable: true, pid: 40000 + Math.floor(rnd() * 20000), account: acc.id, agentKind: kind,
      lastActive: Date.now(), lastPrompt: prompt || null, lastReply: null, userCount: prompt ? 1 : 0, pinned: false, archived: false,
    };
    d.agents.push(a);
    emitAgents();
    if (prompt) finishLater(a);
    return { ...a };
  }
  // Branch… (server Agents.branch): a new running chat with the conversation, in the same place; the agent names it
  // (Claude keeps the first chat's name, Codex its thread name or first message) unless a name is given.
  m = path.match(/^\/api\/agents\/([^/]+)\/branch$/);
  if (m && method === 'POST') {
    const src = d.agents.find((a) => a.id === decodeURIComponent(m[1]));
    if (!src) throw new FixtureHttpError(404, { error: 'not_found', message: `unknown agent ${m[1]}` });
    const name = String(body?.name || '').trim();
    if (name && d.agents.some((a) => a.name === name && a.spaceId === src.spaceId && !a.archived)) {
      throw new FixtureHttpError(409, { error: 'name_taken', message: `A chat named “${name}” already exists in this Space.` });
    }
    if (!src.userCount && !src.lastPrompt) throw new FixtureHttpError(409, { error: 'nothing_to_branch', message: `${src.name} has no messages yet. Send one first, then branch it.` });
    const at = Date.now(); // the copy's messages are this old; the branch's own come after
    const id = uuid();
    const short = src.agentKind === 'codex' ? id.replace(/-/g, '').slice(-8) : id.slice(0, 8);
    const a = {
      ...src, id, short, name: name || (src.agentKind === 'codex' ? agentsName('codex', src.lastPrompt, src.cwd, short) : src.name), branchOf: src.id, branchedAt: at,
      status: 'idle', attachable: true, job: src.agentKind === 'codex' ? null : short, pid: 40000 + Math.floor(rnd() * 20000), lastActive: at, pinned: false, pinnedAt: null, archived: false,
    };
    d.agents.push(a);
    emitAgents();
    return { ...a };
  }
  // File links (server lib/files.js): a path is a file when it names a source file and not "missing", or a file or a
  // folder of FIXTURE_TREE. Relative paths are looked for from the chat's folder, its project's, then its Space root;
  // a bare file name also in the folders named in the same message (bases).
  m = path.match(/^\/api\/agents\/([^/]+)\/paths$/);
  if (m && method === 'POST') {
    const a = d.agents.find((x) => x.id === m[1] || x.short === m[1]);
    if (!a) throw new FixtureHttpError(404, { error: 'not_found', message: 'Agent not found' });
    const space = d.spaces.find((x) => x.id === a.spaceId);
    const places = [a.cwd, space && a.projectId && `${space.root}/${a.projectId}`, space?.root].filter(Boolean);
    const tree = fixtureTree(d);
    const find = (file) => {
      const abs = file.startsWith('~/') ? `${HOME}${file.slice(1)}` : file;
      return (abs.startsWith('/') ? [normPath(abs)] : places.map((b) => normPath(`${b}/${abs}`))).find((p) => tree.has(p));
    };
    const named = (body?.bases || []).map(find).filter((p) => tree.get(p) === 'dir');
    const links = [];
    for (const text of body?.paths || []) {
      const [, file, line, col] = /^(.*?)(?::(\d+))?(?::(\d+))?$/.exec(text);
      const ln = line ? Number(line) : null;
      const at = { text, line: ln, col: col ? Number(col) : null, space: a.spaceId !== 'other' };
      if (/^(?:[\w.-]+\/)*[\w.-]+\.(ts|tsx|js|jsx|py|md|json|css|swift|go|rs|html?)$/.test(file) && !file.includes('missing')) {
        links.push({ ...at, path: file.startsWith('/') ? file : `${a.cwd}/${file.replace(/^\.\//, '')}`, code: at.space, dir: false });
        continue;
      }
      const hit = find(file) || (!file.includes('/') && named.map((dir) => `${dir}/${file}`).find((p) => tree.get(p) === 'file'));
      if (!hit || (tree.get(hit) === 'dir' && ln)) continue;
      links.push({ ...at, path: hit, space: true, code: false, dir: tree.get(hit) === 'dir', ...(tree.get(hit) === 'dir' ? { line: null, col: null } : {}) });
    }
    return { links };
  }
  if (path === '/api/files/vscode' && method === 'POST') return { ok: true };
  if ((path === '/api/files' || /^\/api\/m\/[^/]+\/files$/.test(path)) && method === 'GET') {
    const name = (q.get('path') || '').split('/').pop();
    if (name === 'previous.htm') throw new FixtureHttpError(404, { error: 'not_found', message: 'No such file.' });
    if (/\.html?$/i.test(name)) return { text: '<!doctype html><html><head><style>h1 { color: teal }</style></head><body><h1>Evaluation report</h1><p>128 checks passed.</p></body></html>' };
    return { text: FIXTURE_MD.replace('{name}', name) };
  }
  m = path.match(/^\/api\/agents\/([^/]+)(?:\/(resume|stop|send|vscode|messages|commands|take-over|seen))?$/);
  if (m) {
    const a = d.agents.find((x) => x.id === m[1] || x.short === m[1]);
    if (!a) throw new FixtureHttpError(404, { error: 'not_found', message: 'Agent not found' });
    const action = m[2];
    if (method === 'GET' && !action) return { ...a };
    if (method === 'GET' && action === 'messages') return messagesView(a, q);
    if (method === 'GET' && action === 'commands') return { commands: fixtureCommands(a) };
    if (method === 'PATCH' && !action) {
      if (body && 'name' in body) {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name) throw new FixtureHttpError(400, { error: 'bad_name', message: 'Enter a chat name.' });
        if (name !== a.name && d.agents.some(other => other.id !== a.id && other.spaceId === a.spaceId && !other.archived && other.name === name)) {
          throw new FixtureHttpError(409, { error: 'name_taken', message: `A chat named “${name}” already exists in this Space.` });
        }
        a.name = name;
      }
      if (body?.archived && !a.archived && a.attachable) {
        // like the server: Archive stops a running chat
        a.status = 'dormant';
        a.attachable = false;
        a.pid = null;
      }
      if (body && 'archived' in body && !!body.archived !== a.archived) Object.assign(a, body.archived ? { archivedAt: Date.now(), archivedWhy: 'you' } : { archivedAt: null, archivedWhy: null });
      for (const k of ['pinned', 'archived']) if (body && k in body) a[k] = body[k];
      if (body && 'pinned' in body) a.pinnedAt = body.pinned ? a.pinnedAt || Date.now() : null;
      if (body && 'spaceId' in body) {
        // Move to Space: the chat keeps its folder; 'auto' goes back to the folder's Space and its project there.
        a.home ||= { spaceId: a.spaceId, projectId: a.projectId, projectSource: a.projectSource, runsIn: a.runsIn };
        const v = body.spaceId === 'auto' || !body.spaceId ? a.home.spaceId : body.spaceId;
        if (!d.spaces.some((x) => x.id === v)) throw new FixtureHttpError(400, { error: 'bad_space', message: `Unknown Space ${v}` });
        if (v === a.home.spaceId) Object.assign(a, a.home, { spaceSource: 'folder' });
        else Object.assign(a, { spaceId: v, spaceSource: 'manual', projectId: null, projectSource: null, runsIn: 'root' });
        a.folderSpaceId = a.home.spaceId;
      }
      if (body && 'projectId' in body) {
        const space = d.spaces.find((x) => x.id === a.spaceId);
        const v = body.projectId;
        if (v !== null && v !== 'auto' && !space.projects.some((p) => p.id === v)) {
          throw new FixtureHttpError(400, { error: 'bad_project', message: `Unknown project ${v}` });
        }
        if (a.runsIn !== 'project') {
          if (v === 'auto') {
            a.projectId = d.inferred.get(a.id) || null;
            a.projectSource = a.projectId ? 'inferred' : null;
          } else {
            a.projectId = v;
            a.projectSource = 'manual';
          }
        }
      }
      emitAgents();
      return { ...a };
    }
    if (method === 'POST' && action === 'resume' && a.status === 'live_elsewhere') {
      throw new FixtureHttpError(409, { error: 'live_elsewhere', pid: a.pid, message: `${a.name} is open in another terminal (pid ${a.pid})` });
    }
    // Move here: the other terminal's process ends, the chat continues in Real (calls are kept for the smoke test).
    if (method === 'POST' && action === 'take-over') {
      (globalThis.__orbitFixtureTakeOvers ||= []).push(a.id);
      if (a.status !== 'live_elsewhere' || a.attachable) return { ...a };
      requireSignedIn(a.spaceId, a.agentKind);
      await delay(500);
      a.status = 'idle';
      a.attachable = true;
      a.pid = 40000 + Math.floor(rnd() * 20000);
      a.lastActive = Date.now();
      emitAgents();
      return { ...a };
    }
    if (method === 'POST' && action === 'resume' && a.agentKind !== 'codex') requireAccepted();
    // A chat whose job runs its branch (after /branch): the user confirms, then both run under their own ids.
    if (method === 'POST' && action === 'resume' && heldBy.has(a.id)) {
      const other = d.agents.find((x) => x.id === heldBy.get(a.id));
      if (!body?.free) {
        throw new FixtureHttpError(409, { error: 'job_taken', other: other?.id || null, running: !!other?.attachable, message: `${a.name}'s background job now runs ${other?.name} (after /branch or /clear in it).` });
      }
      (globalThis.__orbitFixtureFreed ||= []).push(a.id);
      heldBy.delete(a.id);
    }
    if (method === 'POST' && action === 'resume') {
      requireSignedIn(a.spaceId, a.agentKind);
      await delay(400);
      a.status = 'idle';
      a.attachable = true;
      if (a.agentKind === 'claude') a.account = accountOfSpace(a.spaceId).id;
      a.pid = 40000 + Math.floor(rnd() * 20000);
      a.lastActive = Date.now();
      emitAgents();
      return { ...a };
    }
    // as the server: the user has the chat on screen; Proactive's mark goes once its turn is over
    if (method === 'POST' && action === 'seen') {
      if (a.proactiveAt && a.status !== 'working') {
        a.proactiveAt = null;
        emitAgents();
      }
      return { ok: true, proactiveAt: a.proactiveAt || null };
    }
    if (method === 'POST' && action === 'vscode' && a.agentKind === 'codex') {
      throw new FixtureHttpError(400, { error: 'not_supported', message: 'Codex chats open in Real only, not in VS Code' });
    }
    if (method === 'POST' && action === 'vscode') {
      await delay(300);
      return { ok: true, output: `VS Code: attached ${a.name}` };
    }
    if (method === 'POST' && action === 'stop') {
      a.status = 'dormant';
      a.attachable = false;
      a.pid = null; // a stopped chat stays known to its account's service: account is kept
      emitAgents();
      return { ok: true };
    }
    if (method === 'POST' && action === 'send') {
      // like the server: a chat open in a VS Code terminal gets the text through the Contexts extension
      const via = sendViaOf(a);
      const resumes = via === 'resume' || a.status === 'failed';
      if (resumes) requireSignedIn(a.spaceId, a.agentKind);
      chatOf(a); // the transcript as it was before this message
      if (body?.submit) {
        a.lastPrompt = body?.text || a.lastPrompt;
        if (resumes && a.agentKind === 'claude') a.account = accountOfSpace(a.spaceId).id;
        a.userCount = (a.userCount || 0) + 1;
        a.status = 'working';
        if (via !== 'vscode') a.attachable = true;
        a.lastActive = Date.now();
        emitAgents();
        addMsg(a, { role: 'user', text: body.text });
        replyLater(a, DEMO ? 'On it.' : 'Got it. In a live session Claude would now work on this.');
        finishLater(a);
      } else answerQuestion(a, body?.text);
      if (body?.from) addLink(d, body.from, a.id);
      return { ok: true, via };
    }
  }
  throw new FixtureHttpError(404, { error: 'not_found', message: `No fixture for ${method} ${path}` });
}

// When the turn the user started in a chat ends (finishLater), by chat id.
const turnsDue = new Map();
function finishLater(a) {
  turnsDue.set(a.id, Date.now() + 9000);
  setTimeout(() => {
    if (a.status !== 'working') return;
    a.status = 'idle';
    a.lastActive = Date.now();
    a.lastReply = DEMO ? 'Done: the change is in place.' : 'Done. In a live session this is the last thing Claude said.';
    if (getDb().chats.has(a.id)) addMsg(a, { role: 'assistant', text: a.lastReply });
    emitAgents();
    emit({ type: 'notify', agentId: a.id, kind: 'done', name: a.name });
  }, 9000);
}

// ---------------------------------------------------------------- fake terminal

const ESC = '\x1b[';
const rgb = (r, g, b) => `${ESC}38;2;${r};${g};${b}m`;
const ORANGE = rgb(215, 119, 87);
const GREY = rgb(136, 136, 136);
const GREEN = rgb(78, 186, 101);
const RED = rgb(235, 87, 87);
const BLUE = rgb(87, 160, 235);
const AMBER = rgb(229, 181, 52);
const BOLD = `${ESC}1m`;
const RESET = `${ESC}0m`;

function wrap(text, width) {
  const out = [];
  let line = '';
  for (const w of String(text).split(/\s+/)) {
    if ((line + ' ' + w).trim().length > width) {
      out.push(line);
      line = w;
    } else line = (line + ' ' + w).trim();
  }
  if (line) out.push(line);
  return out;
}

const visLen = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').length;

function box(lines, width, color) {
  const inner = width - 4;
  const out = [`${color}╭${'─'.repeat(width - 2)}╮${RESET}`];
  for (let l of lines) {
    if (visLen(l) > inner) l = l.replace(/\x1b\[[0-9;]*m/g, '').slice(0, inner - 1) + '…';
    out.push(`${color}│${RESET} ${l}${' '.repeat(Math.max(0, inner - visLen(l)))} ${color}│${RESET}`);
  }
  out.push(`${color}╰${'─'.repeat(width - 2)}╯${RESET}`);
  return out;
}

// A link as Claude Code prints one (OSC 8): the terminal shows the text and opens the address on click.
const osc8 = (url, text) => `\x1b]8;;${url}\x07${text}\x1b]8;;\x07`;

function banner(agent, cols) {
  const w = Math.max(24, Math.min(cols - 1, 60));
  const cwd = agent.cwd.replace(HOME, '~');
  return [
    ...box(
      [
        `${ORANGE}✻${RESET} ${BOLD}Welcome to Claude Code${RESET}`,
        '',
        `${GREY}  /help for help, /status for your current setup${RESET}`,
        '',
        `${GREY}  cwd: ${cwd}${RESET}`,
      ],
      w,
      ORANGE,
    ),
    '',
    ...(DEMO
      ? []
      : [`${GREY} ※ Fixtures mode: this is a static demo transcript, not a live session. ${osc8('https://docs.example/', 'Docs')}${RESET}`, '']),
  ].join('\r\n');
}

// The video guide's chats: the prompt, at most one tool call, the reply, and the question or spinner.
const said = (text, w) => wrap(text, w).map((l, i) => `${i ? '  ' : '⏺ '}${l}`);
const tool = (name, arg, result) => [`${GREEN}⏺${RESET} ${BOLD}${name}${RESET}(${arg})`, `  ${GREY}⎿${RESET}  ${result}`];
const DEMO_TOOL = {
  'dark-mode': ['Update', 'src/components/Header.tsx', 'Added a toggle next to the profile menu'],
  'write-tests': ['Bash', 'npm test', `${GREEN}9 passing${RESET}`],
  'onboarding-flow': ['Write', 'src/screens/Welcome.tsx', 'Wrote 64 lines'],
  'fix-login-bug': ['Update', 'src/auth/session.ts', 'Cookie now lasts 30 days'],
};
function demoTranscript(agent, w, cols) {
  const L = [];
  if (agent.lastPrompt) { // a new chat without a first message has none
    wrap(agent.lastPrompt, w).forEach((l, i) => L.push(`${GREY}${i ? '  ' : '> '}${l}${RESET}`));
    L.push('');
  }
  if (DEMO_TOOL[agent.name]) L.push(...tool(...DEMO_TOOL[agent.name]), '');
  if (agent.status === 'needs_input') {
    L.push(...said('The toggle is ready. One question first:', w), '');
    L.push(...box([`${BOLD}Should dark mode follow the system setting?${RESET}`, '', `${BLUE}❯${RESET} 1. Yes, follow the system`, '  2. No, start in light mode'], Math.max(24, Math.min(cols - 1, 52)), BLUE));
    return L;
  }
  if (agent.lastReply) L.push(...said(agent.lastReply, w), '');
  if (agent.status === 'working') L.push(`${ORANGE}✻${RESET} ${AMBER}Working…${RESET} ${GREY}(12s · esc to interrupt)${RESET}`, '');
  return L;
}

function transcript(agent, cols) {
  const w = Math.max(30, cols - 4);
  const L = [];
  if (DEMO) return demoTranscript(agent, w, cols).join('\r\n');
  if (agent.lastPrompt) {
    wrap(agent.lastPrompt, w).forEach((l, i) => L.push(`${GREY}${i ? '  ' : '> '}${l}${RESET}`));
    L.push('');
  }
  L.push(`${'⏺'} I'll start by looking at the relevant code and the current test status.`);
  L.push('');
  L.push(`${GREEN}⏺${RESET} ${BOLD}Read${RESET}(src/index.ts)`);
  L.push(`  ${GREY}⎿  Read 214 lines (ctrl+r to expand)${RESET}`);
  L.push('');
  L.push(`${GREEN}⏺${RESET} ${BOLD}Read${RESET}(README.md)`);
  L.push(`  ${GREY}⎿  Read 31 lines${RESET}`);
  L.push('');
  L.push(`${GREEN}⏺${RESET} ${BOLD}Bash${RESET}(npm test -- --reporter=dot)`);
  L.push(`  ${GREY}⎿  ${RESET}${GREEN}128 passing${RESET} ${GREY}(4s)${RESET}`);
  if (agent.status === 'failed') L.push(`     ${RED}2 failing${RESET}`);
  L.push(`     ${GREY}… +12 lines (ctrl+r to expand)${RESET}`);
  L.push('');
  L.push(`${GREEN}⏺${RESET} ${BOLD}Update${RESET}(src/index.ts)`);
  L.push(`  ${GREY}⎿  Updated src/index.ts with 6 additions and 2 removals${RESET}`);
  L.push('');
  if (EXTRA_TERMINAL[agent.name] || EXTRA_REPLY[agent.name]) L.push(...said(EXTRA_TERMINAL[agent.name] || EXTRA_REPLY[agent.name], w), '');
  if (agent.status === 'needs_input') {
    const bw = Math.max(24, Math.min(cols - 1, 60));
    L.push(
      ...box(
        [
          `${BOLD}Bash command${RESET}`,
          '',
          '  npm run deploy:staging -- --service atlas',
          `  ${GREY}Deploy the branch to staging${RESET}`,
          '',
          'Do you want to proceed?',
          `${BLUE}❯${RESET} 1. Yes`,
          "  2. Yes, and don't ask again for npm run commands",
          `  3. No, and tell Claude what to do differently ${GREY}(esc)${RESET}`,
        ],
        bw,
        BLUE,
      ),
    );
  } else if (agent.status === 'working') {
    L.push(`${ORANGE}✻${RESET} ${AMBER}Pondering…${RESET} ${GREY}(38s · ↓ 2.1k tokens · esc to interrupt)${RESET}`);
    L.push('');
  } else if (agent.status === 'failed') {
    L.push(`${RED}⏺${RESET} Session ended unexpectedly. Resume it to continue.`);
    L.push('');
  } else {
    L.push(`${'⏺'} Done. The change is in place and the tests pass.`);
    L.push('');
  }
  return L.join('\r\n');
}

function inputBox(cols) {
  const rule = `${GREY}${'─'.repeat(Math.max(10, cols))}${RESET}`;
  return `${rule}\r\n> \r\n${rule}\r\n  ${GREY}⏵⏵ bypass permissions on (shift+tab to cycle)${RESET}${ESC}2A\r${ESC}3G`;
}

// Codex's TUI: a ">_ OpenAI Codex" box, "›" for prompts, "•" for what it does and says.
function codexBanner(agent, cols) {
  const w = Math.max(24, Math.min(cols - 1, 60));
  return [
    ...box([`${BOLD}>_ OpenAI Codex${RESET}`, '', `${GREY}model:${RESET}     gpt-codex`, `${GREY}directory:${RESET} ${agent.cwd.replace(HOME, '~')}`], w, GREY),
    '',
    `${GREY} ※ Fixtures mode: this is a static demo transcript, not a live session.${RESET}`,
    '',
  ].join('\r\n');
}
function codexTranscript(agent, cols) {
  if (!agent.userCount && !agent.lastPrompt && !agent.lastReply) return '';
  const w = Math.max(30, cols - 4);
  const L = [];
  if (agent.lastPrompt) wrap(agent.lastPrompt, w).forEach((l, i) => L.push(`${BOLD}${i ? '  ' : '\u203a '}${l}${RESET}`));
  L.push('');
  L.push(`${GREY}\u2022${RESET} ${BOLD}Ran${RESET} rg --files | head -40`);
  L.push(`  ${GREY}\u2514 src/index.ts, src/import/csv.ts, test/csv.test.ts …${RESET}`);
  L.push('');
  if (agent.status === 'working') L.push(`${GREY}\u2022${RESET} ${BOLD}Working${RESET} ${GREY}(24s \u2022 esc to interrupt)${RESET}`);
  else if (agent.lastReply) wrap(agent.lastReply, w).forEach((l, i) => L.push(`${i ? '  ' : '\u2022 '}${l}`));
  L.push('');
  return L.join('\r\n');
}
function codexInput(cols) {
  return `\r\n\u203a ${GREY}Ask Codex to do anything${RESET}\r\n\r\n  ${GREY}? for shortcuts${RESET}${ESC}2A\r${ESC}3G`;
}

function exchange(text, cols, codex) {
  if (codex) {
    let out = '';
    wrap(text, cols - 4).forEach((l, i) => (out += `${BOLD}${i ? '  ' : '\u203a '}${l}${RESET}\r\n`));
    return `${out}\r\n\u2022 ${IN_DEMO ? `${GREY}(demo)${RESET} ` : ''}Got it. In a live session Codex would now work on this.\r\n\r\n`;
  }
  let out = '';
  wrap(text, cols - 4).forEach((l, i) => (out += `${GREY}${i ? '  ' : '> '}${l}${RESET}\r\n`));
  out += '\r\n';
  out += `⏺ ${IN_DEMO ? `${GREY}(demo)${RESET} ` : ''}Got it. In a live session Claude Code would now work on this.\r\n`;
  out += IN_DEMO ? '\r\n' : `  Start the Real server to attach to real background agents.\r\n\r\n`;
  return out;
}

// Test hook for the Wall's performance check (scripts/wall-perf.mjs): every open fixture terminal prints like a busy
// agent, a spinner line redrawn `fps` times a second and `lines` new lines of output a second; null stops it.
const fakeSockets = new Set();
let streaming = null;
const SPIN = ['·', '✢', '✳', '✶', '✻', '✽'];
const OUTPUT = [
  'Read src/ledger/table.tsx (412 lines)',
  'Bash npm test -- --reporter=dot: 128 passing (4s)',
  'Update src/ledger/table.tsx with 6 additions and 2 removals',
  'Grep "useVirtualRows" in src: 7 matches in 3 files',
  'Thinking about the layout thrash in the row renderer',
];
globalThis.__orbitFixtureStream = (opts) => {
  streaming = opts || null;
  for (const s of fakeSockets) s._stream();
};

// Test hook for scripts/smoke.mjs: the server goes down under every terminal (no word about the chats, as a crash), and
// comes up again.
let fakeDown = false;
export function fixtureServer(onState) {
  globalThis.__orbitServer = (up) => {
    fakeDown = !up;
    if (!up) for (const s of [...fakeSockets]) s.close(1006, '');
    onState?.(up ? 'open' : 'closed', { reconnected: up });
  };
  globalThis.__orbitDetach = (name) => [...fakeSockets].filter((s) => s.agent.name === name).forEach((s) => s.close(1000, ''));
}

export class FakeTermSocket {
  constructor(agent, cols, rows) {
    this.agent = agent;
    this.cols = cols || 100;
    this.rows = rows || 30;
    this.readyState = 0;
    this.binaryType = 'arraybuffer';
    this.buf = '';
    this.history = [];
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    fakeSockets.add(this);
    // test hook: which terminals connected, and how many were connecting at that moment
    (globalThis.__orbitFakeOpens ||= []).push({ agent: agent.name, connecting: [...fakeSockets].filter((s) => !s.readyState).length });
    this._t = setTimeout(() => {
      if (fakeDown) return this.close(1006, '');
      this.readyState = 1;
      this.onopen && this.onopen({});
      this._redraw();
      this._stream();
    }, 120);
  }
  _stream() {
    clearInterval(this._st);
    if (!streaming || this.readyState !== 1) return;
    const { fps = 10, lines = 4 } = streaming;
    const every = lines ? Math.max(1, Math.round(fps / lines)) : 0;
    const t0 = Date.now();
    let tick = 0;
    this._st = setInterval(() => {
      tick++;
      const w = Math.max(10, this.cols - 2);
      let out = `\r${ESC}2K`;
      if (every && tick % every === 0) out += `${GREY}  ⎿ ${OUTPUT[tick % OUTPUT.length]}`.slice(0, w + GREY.length) + `${RESET}\r\n`;
      const status = `${SPIN[tick % SPIN.length]} Working… (${Math.floor((Date.now() - t0) / 1000)}s · ↓ ${(tick * 0.013).toFixed(1)}k tokens · esc to interrupt)`;
      this._out(out + ORANGE + status.slice(0, w) + RESET);
    }, 1000 / fps);
  }
  _out(data) {
    if (this.readyState !== 1) return;
    this.onmessage && this.onmessage({ data });
  }
  // Like a real TUI, repaint everything for the current width.
  _redraw() {
    const c = this.cols;
    if (['antigravity', 'qwen', 'kimi', 'opencode', 'orbit'].includes(this.agent.agentKind)) {
      const title = { qwen: '>_ Qwen Code', kimi: 'Kimi Code', opencode: 'OpenCode', orbit: '○ Orbit' }[this.agent.agentKind] || 'Google Antigravity';
      this._out(`${ESC}?2004h${ESC}H${ESC}2J${title}\r\n${this.history.join('\r\n')}\r\n› ${this.buf}`);
      return;
    }
    const codex = this.agent.agentKind === 'codex';
    this._out(
      (codex ? `${ESC}?1002h${ESC}?1006h` : globalThis.__orbitFixtureMouseTracking ? `${ESC}?1000h${ESC}?1006h` : '') +
      `${ESC}?2004h${ESC}H${ESC}2J${ESC}3J` + // bracketed paste on, as Claude Code and Codex turn it on
        (codex ? codexBanner(this.agent, c) : banner(this.agent, c)) + '\r\n' +
        (codex ? codexTranscript(this.agent, c) : transcript(this.agent, c)) + '\r\n' +
        this.history.map((t) => exchange(t, c, codex)).join('') +
        (codex ? codexInput(c) : inputBox(c)) + this.buf,
    );
  }
  send(data) {
    if (this.readyState !== 1) return;
    if (typeof data === 'string' && data.startsWith('{"type":"resize"')) {
      try {
        const m = JSON.parse(data);
        // test hook: lets scripts/smoke.mjs check that layout changes send resize frames
        (globalThis.__orbitFakeResizes ||= []).push({ agent: this.agent.name, cols: m.cols, rows: m.rows, refit: !!m.refit });
        if (m.cols !== this.cols || m.rows !== this.rows) {
          this.cols = m.cols;
          this.rows = m.rows;
          clearTimeout(this._rt);
          this._rt = setTimeout(() => this._redraw(), 120);
        }
      } catch { /* not JSON */ }
      return;
    }
    let s = String(data);
    // SGR mouse reports: a mouse-aware terminal program receives button presses and releases (kept for the smoke test).
    if (/^\x1b\[<[0-9;]+[Mm]$/.test(s)) {
      (globalThis.__orbitFakeMouse ||= []).push(s);
      return;
    }
    // test hook: lets scripts/smoke.mjs check what was pasted (bracketed, as the real TUIs ask for)
    for (const m of s.matchAll(/\x1b\[200~([\s\S]*?)\x1b\[201~/g)) (globalThis.__orbitFakePastes ||= []).push({ agent: this.agent.name, text: m[1] });
    // ignore escape sequences (arrows, shift+tab, bracketed paste markers, mouse)
    s = s.replace(/\x1b\[[0-9;?]*[A-Za-z~]/g, '').replace(/\x1b\r/g, '\n').replace(/\x1b./g, '').replace(/\x1b/g, '');
    for (const ch of s) {
      if (ch === '\r') this._submit();
      else if (ch === '\x7f' || ch === '\b') {
        if (this.buf.length) {
          this.buf = this.buf.slice(0, -1);
          this._out('\b \b');
        }
      } else if (ch === '\x03' || ch === '\x15') {
        // Ctrl+C clears the prompt; Ctrl+U (Cmd+Backspace) deletes the line before the cursor, which is the end here
        if (ch === '\x15') (globalThis.__orbitFakeKills ||= []).push({ agent: this.agent.name, text: this.buf });
        this.buf = '';
        this._out(`\r${ESC}2K> `);
      } else if (ch === '\t' || ch === '\n') {
        // ignore
      } else if (ch >= ' ') {
        this.buf += ch;
        this._out(ch);
      }
    }
  }
  _submit() {
    const text = this.buf;
    this.buf = '';
    if (['antigravity', 'qwen', 'kimi', 'opencode', 'orbit'].includes(this.agent.agentKind)) {
      if (text.trim()) this.history.push(text);
      this._redraw();
      return;
    }
    let out = `\r${ESC}1A${ESC}J`;
    if (text.trim()) {
      this.history.push(text);
      out += exchange(text, this.cols, this.agent.agentKind === 'codex');
    }
    out += this.agent.agentKind === 'codex' ? codexInput(this.cols) : inputBox(this.cols);
    this._out(out);
  }
  close(code = 1000, reason = 'closed') {
    clearTimeout(this._t);
    clearTimeout(this._rt);
    clearInterval(this._st);
    fakeSockets.delete(this);
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose && this.onclose({ code, reason });
  }
}

// Claude Code's warning about Full Access, as it shows it: arrows and Enter.
export class FakeAcceptSocket {
  constructor() {
    this.readyState = 0;
    this.yes = false;
    this._t = setTimeout(() => {
      this.readyState = 1;
      this.onopen && this.onopen({});
      this.draw();
    }, 120);
  }
  draw() {
    const opt = (text, on) => ` ${on ? `${ORANGE}❯ ${text}${RESET}` : `  ${text}`}\r\n`;
    this.onmessage && this.onmessage({ data: `${ESC}?25l${ESC}H${ESC}2J\r\n${ORANGE} WARNING: Claude Code running in Bypass Permissions mode${RESET}\r\n\r\n In Bypass Permissions mode, Claude Code will not ask for your approval\r\n before running potentially dangerous commands.\r\n\r\n By proceeding, you accept all responsibility for actions taken while\r\n running in Bypass Permissions mode.\r\n\r\n${opt('No, exit', !this.yes)}${opt('Yes, I accept', this.yes)}\r\n${GREY} enter to confirm · esc to cancel${RESET}` });
  }
  send(d) {
    if (/^\x1b[[O][AB]$/.test(d)) this.yes = d.endsWith('B');
    if (d !== '\r') return this.draw();
    if (this.yes) accepted = true;
    return this.close(this.yes ? 4200 : 1000);
  }
  close(code = 1000) {
    clearTimeout(this._t);
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose && this.onclose({ code });
  }
}

export function fixtureAgent(id) {
  return getDb().agents.find((a) => a.id === id) || null;
}

// Test hook for scripts/smoke.mjs: a chat finishes now (a "done" notify, as after a reply).
globalThis.__orbitFixtureFinish = (name) => {
  const a = getDb().agents.find((x) => x.name === name);
  if (!a) return false;
  a.status = 'idle';
  a.lastActive = Date.now();
  emitAgents();
  emit({ type: 'notify', agentId: a.id, kind: 'done', name: a.name });
  return true;
};

// Test hook: a chat starts a turn of its own (it works until __orbitFixtureFinish).
globalThis.__orbitFixtureWork = (name) => {
  const a = getDb().agents.find((x) => x.name === name);
  if (!a) return false;
  Object.assign(a, { status: 'working', attachable: true, lastActive: Date.now() });
  emitAgents();
  return true;
};

// Test hook: where a chat is (its Space and project), so the phone-page checks can walk to it as a person does.
globalThis.__orbitFixtureWhere = (name) => {
  const a = getDb().agents.find((x) => x.name === name);
  return a ? { spaceId: a.spaceId, projectId: a.projectId || null } : null;
};

// Test hook: one chat writes to another, as `orbit send` does from inside a chat.
globalThis.__orbitFixtureTalk = (from, to, text) => {
  const id = (name) => getDb().agents.find((x) => x.name === name).id;
  return fixtureRequest('POST', `/api/agents/${id(to)}/send`, { text, submit: true, from: id(from) });
};

// The server sends the new list before the native terminal switch.
globalThis.__orbitFixtureSwitch = (from, to) => {
  emitAgents();
  emit({ type: 'agent_renamed', from, to });
};

// Test hook: what another window (or an agent) asks of the boards, and the board as it is now (GET).
globalThis.__orbitFixtureBoards = (method, path, body) => JSON.parse(JSON.stringify(boardsRoute(getDb(), method, path, new URLSearchParams(), body)));

// Test hook: a connection loses its activity source without claiming the answer finished.
globalThis.__orbitFixtureUnknown = (name) => {
  const a = getDb().agents.find(x => x.name === name);
  if (!a) return false;
  a.status = 'unknown'; a.attachable = false; a.agentKind = 'codex';
  emitAgents(); return a.id;
};

// Test hook: an agent's CLI is removed from this computer (nothing is known of its logins then), or installed on it.
const withCli = new Map(); // account id -> what it was with the CLI
globalThis.__orbitFixtureInstalled = (kind, installed) => {
  for (const a of getDb().accounts.filter((x) => x.agent === kind)) {
    if (installed) Object.assign(a, withCli.get(a.id));
    else {
      withCli.set(a.id, { problem: null, ...a });
      Object.assign(a, { loggedIn: false, email: null, orgId: null, orgName: null, plan: null, problem: 'not_installed' });
    }
  }
  emit({ type: 'spaces' });
};

// Test hook: more sign-in folders on this computer, each signed in as `like` (an account id) says, with `patch` over it.
globalThis.__orbitFixtureFolders = (folders) => {
  const d = getDb();
  for (const { id, like, ...patch } of folders) {
    d.accounts.push({ ...d.accounts.find((a) => a.id === like), id, configDir: `${HOME}/.claude-accounts/${id}`, path: `~/.claude-accounts/${id}`, ...patch });
  }
  emit({ type: 'spaces' });
};

// Test hook: Claude Code's warning about running without permission questions was never accepted on this computer.
let accepted = true;
let acceptInReal = true; // false: an older server, which cannot show it in Real
globalThis.__orbitFixtureAccepted = (yes, inReal = true) => { accepted = yes; acceptInReal = inReal; };
function requireAccepted() {
  if (accepted) return;
  const command = 'claude --dangerously-skip-permissions';
  throw new FixtureHttpError(409, {
    error: 'permissions_not_accepted', agent: 'claude', where: 'a terminal', command, ...(acceptInReal && { accept: 'fixture' }),
    message: `Claude Code has a warning for you to accept first. With Full Access it edits files and runs commands without asking. On the computer with Real, run this in a terminal, accept if you agree, then try again: ${command}`,
  });
}

// Test hook: an account folder is signed in to another login outside Real (as /login in a chat does).
globalThis.__orbitFixtureLoginChange = (accountId, to) => {
  const d = getDb();
  const acc = d.accounts.find((a) => a.id === accountId);
  if (!acc) return null;
  const from = { email: acc.email, orgId: acc.orgId || null, orgName: acc.orgName || null };
  Object.assign(acc, to);
  const change = { id: `chg-${accountId}-${Date.now()}`, accountId, label: labelOf(acc), spaces: accountsView().accounts.find((a) => a.id === accountId).spaces, from, to };
  d.loginChanges = [...(d.loginChanges || []).filter((c) => c.accountId !== accountId), change];
  emit({ type: 'account_login_changed', change });
  emit({ type: 'spaces' }); // as the server does when a sign-in state changes
  return change;
};

// Test hook: a message typed into a chat's terminal (the desktop has no message field), as the server sees it.
globalThis.__orbitFixtureType = (name, text) => {
  const a = getDb().agents.find((x) => x.name === name);
  return a ? fixtureRequest('POST', `/api/agents/${a.id}/send`, { text, submit: true }).then(() => a.id) : null;
};

// The saved windows changed by hand, as `ctx edit` does it (SPEC.md): the answer has the edit that takes it back.
const removedWindows = new Map();
let windowSeq = 1;
function editWindowsFixture(s, e) {
  const fail = (message) => { throw new FixtureHttpError(400, { error: 'bad_edit', message }); };
  const w = (s.windows = { mode: 'single', need: [], ...s.windows });
  const list = (w.list = w.list || []);
  if (!w.desktops?.length) w.desktops = [1];
  const item = list.find((x) => x.key === e.key);
  if (e.key && !item) fail('That window is not in the list any more');
  const label = (x) => {
    const t = x.tabs[0];
    x.detail = `${x.tabs.length} tab${x.tabs.length === 1 ? '' : 's'} · ${t.title || new URL(t.url).hostname}`;
  };
  const address = () => {
    const url = /:\/\//.test(e.url || '') ? e.url : `https://${e.url}`;
    if (!/^https?:\/\/[^\s/]+\S*$/.test(url)) fail('Type a web address, such as github.com');
    return url;
  };
  const keep = (rec) => {
    const token = `r${windowSeq++}`;
    removedWindows.set(token, rec);
    return { op: 'restore', token };
  };
  const ok = (summary, undo = null) => {
    s.savedAt = new Date().toISOString();
    return { ok: true, summary, undo };
  };
  const last = w.desktops.length;
  if (e.op === 'remove') {
    const at = list.indexOf(item);
    list.splice(at, 1);
    return ok(`Removed ${item.kind === 'chrome' ? 'Chrome window' : item.title}`, keep({ at, item }));
  }
  if (e.op === 'restore') {
    const r = removedWindows.get(e.token);
    if (!r) fail('Too late to undo: the Space was opened or saved since');
    removedWindows.delete(e.token);
    if (r.tab) {
      r.item.tabs.splice(r.at, 0, r.tab);
      label(r.item);
    } else list.splice(r.at, 0, r.item);
    return ok('Put back');
  }
  if (e.op === 'remove-tab') {
    if (item.tabs.length === 1) return editWindowsFixture(s, { op: 'remove', key: e.key });
    const [tab] = item.tabs.splice(e.tab, 1);
    label(item);
    return ok('Removed the tab', keep({ at: e.tab, tab, item }));
  }
  if (e.op === 'add-tab') {
    item.tabs.push({ title: '', url: address() });
    label(item);
    return ok('Added the tab', { op: 'remove-tab', key: e.key, tab: item.tabs.length - 1, url: item.tabs.at(-1).url });
  }
  if (e.op === 'add') {
    const desktop = e.desktop || last;
    let added;
    if (e.kind === 'chrome') {
      added = { desktop, kind: 'chrome', title: 'Chrome', key: `chrome:n${windowSeq++}`, open: false, tabs: [{ title: '', url: address() }] };
      label(added);
    } else {
      const folder = String(e.folder || '').replace(/^~/, HOME);
      if (!folder.startsWith('/')) fail(`${e.folder} is not a folder on this Mac`);
      const app = { code: 'VS Code', cursor: 'Cursor', finder: `Finder · ${folder.replace(HOME, '~')}` }[e.kind];
      added = { desktop, kind: e.kind, title: folder.split('/').pop(), detail: app, folder, key: `${e.kind}:${folder}`, open: false };
      if (list.some((x) => x.key === added.key)) fail(`${added.title} is in the list already`);
    }
    list.push(added);
    return ok(`Added ${e.kind === 'chrome' ? new URL(added.tabs[0].url).hostname : added.title}`, { op: 'remove', key: added.key });
  }
  if (e.op === 'move') {
    const from = item.desktop;
    if (e.desktop > last) w.desktops.push(last + 1);
    item.desktop = e.desktop;
    if (e.drop === last && !list.some((x) => x.desktop === last)) w.desktops.pop();
    return ok(`Moved ${item.kind === 'chrome' ? 'Chrome window' : item.title} to Desktop ${e.desktop}`, { op: 'move', key: e.key, desktop: from, ...(e.desktop > last && { drop: e.desktop }) });
  }
  if (e.op === 'add-desktop') {
    const n = e.desktop || last + 1;
    for (const x of list) if (x.desktop >= n) x.desktop += 1;
    w.desktops.push(last + 1);
    return ok(`Added Desktop ${n}`, { op: 'remove-desktop', desktop: n });
  }
  if (e.op === 'remove-desktop') {
    if (last === 1 || list.some((x) => x.desktop === e.desktop)) fail(`Desktop ${e.desktop} has windows: move or remove them first`);
    for (const x of list) if (x.desktop > e.desktop) x.desktop -= 1;
    w.desktops.pop();
    return ok(`Removed Desktop ${e.desktop}`, { op: 'add-desktop', desktop: e.desktop });
  }
  return fail('Unknown edit');
}

// Demo hooks for demo/stage.js, which plays the native side (desktops, windows) in the recorded story.
if (DEMO) {
  globalThis.__realDemo = {
    setWindows(spaceId, windows) {
      const s = getDb().spaces.find((x) => x.id === spaceId);
      if (s) s.windows = windows ? { ...windows } : null;
      emit({ type: 'spaces' });
    },
    agentId: (name) => getDb().agents.find((x) => x.name === name)?.id || null,
  };
}
