# Working on Real

How changes are made in this repository, for people and for coding agents (Claude Code, Codex and others). Read it
before the first change. Design and API live elsewhere: [SPEC.md](SPEC.md) (server, data model, UI),
[APP.md](APP.md) (native app), [docs/guide.md](docs/guide.md) (what the user sees), and
[CONTRIBUTING.md](CONTRIBUTING.md) has the code map and how to run from source.

## Branches: feature branch → `deploy` → `main`

- **`main`** is the stable branch, and releases are built from it. Nothing is pushed to it directly: it changes only
  through a pull request `deploy` → `main` approved by the owner (code owner review, GitHub ruleset).
- **`deploy`** is the staging branch. Finished branches are merged into it, the test build is built from it, and the
  batch is tested there before it goes to `main`.
- **One change, one branch**, from `main`, named `<type>/<short-kebab-description>`:

  | Type | For | Example |
  |---|---|---|
  | `feat/` | a new feature or behaviour | `feat/sign-out` |
  | `fix/` | a bug fix | `fix/new-chat-form-typing` |
  | `refactor/` | the same behaviour, better code | `refactor/registry-locate` |
  | `docs/` | docs only | `docs/agents-md` |
  | `chore/` | versions, build, CI, repository settings | `chore/release-0.4.0` |

  If the change needs code that is only in `deploy` so far, branch from the branch that has it (or from `deploy`).
- **Done** means the [checks](#checks-before-merging-into-deploy) pass and the docs are updated. Then the branch is
  merged into `deploy` with a merge commit, and both are pushed: through a pull request into `deploy`, which CI must
  pass (collaborators always go this way), or, for the owner, `git merge --no-ff <branch>`. Never squash or rebase
  `deploy`, and never force-push `deploy` or `main`.
- **Every branch that reaches `deploy` has a pull request into `deploy`**, also when it is merged locally (open it
  before the merge: `gh pr create --base deploy`; GitHub marks it merged once its head is in `deploy`). The pull request
  carries the branch's status label.
- **Testing** happens in the test build from `deploy`. A problem found there is fixed on a new branch (or the same
  one) and merged into `deploy` again.
- **Status labels** on those pull requests say what may go to `main`:

  | Label | Means | Set by |
  |---|---|---|
  | `on-deploy` | merged into `deploy`, being tested in the test build | whoever merges it into `deploy` |
  | `ready-for-main` | tested on `deploy` and fine: goes to `main` with the next `deploy` → `main` | the owner (or an agent on the owner's word) |
  | `hold` | must not reach `main` yet: more work first (usually a large feature) | the owner (or an agent on the owner's word) |

  One label per pull request; change it, don't add a second. `is:pr label:ready-for-main` lists what is ready.
- **To `main`**: when a batch in `deploy` is tested, a pull request `deploy` → `main` lists the `ready-for-main` pull
  requests and the checks that passed; the owner approves and merges it (a merge commit, so `main` and `deploy` keep
  the same history), and their labels are removed. `deploy` → `main` takes all of `deploy`, so a `hold` change must be
  off in `main`: a large feature is built behind a setting or flag that is off by default until the owner lifts the
  hold, or, if it has none, it is reverted on a branch into `deploy` before the pull request (and brought back after).
  Branch from `main` (not from `deploy`) whenever you can, so that a change can also be taken to `main` on its own.
- **Releases are the owner's**: `v*` tags are protected and releases are immutable once published. The version is
  bumped on a `chore/release-x.y.z` branch (`server/package.json`, `web/package.json`, both lockfiles and the
  version's section in `CHANGELOG.md`: New / Improved / Fixed, in the user's words, which the app shows in What's New
  before an update) that goes through `deploy` like any change. After `deploy` → `main`, `app/release.sh` runs from a
  clean `main` checkout on the Mac that holds the signing identity (the app's auto-update accepts only builds signed
  with it). Claude Code follows `.claude/skills/release`. Deploying the relay (`relay/`, Cloudflare) is the owner's
  too.

### One folder per branch

Several agents can work at once, one per branch, each in its own worktree next to the others:

```
real-app/
  real-deploy/      deploy, always checked out here; the test build is made here
  real-main/        main, read-only; releases are made here
  real-<name>/      one per branch in progress
```

Start a change with `git -C real-deploy worktree add ../real-<name> -b <type>/<name> origin/main`. When it is merged,
remove the folder (`git worktree remove ../real-<name>`; the branch stays). So the folders are exactly the branches
someone is working on. A worktree may link `node_modules` from `real-deploy`; never run `npm ci` where
`node_modules` is a link (it empties the folder it points to). Worktrees share one stash: never a bare `git stash`
or `git stash pop`.

## Checks before merging into `deploy`

| Part | When | Command |
|---|---|---|
| server | always | `cd server && node test/smoke.mjs` and `node test/usage.mjs` |
| server units | the module changed | `node test/<name>.mjs`: `brain`, `branch`, `chat`, `commands`, `files`, `journal`, `registry`, `spaces`, `topics`, `term-size` (Linux CI); `codex` and `remote` also need the Mac PTY/network listener and run locally |
| server, live `/branch` | resume, job ids or names of Claude chats changed | `node test/branch-live.mjs` (a signed-in Claude; one haiku prompt in `.sandbox/`, cleaned up after) |
| relay | `server/lib/relay.js`, `noise*.js`, `relay-wire.js`, `relay/`, `web/src/relay.js` | `node test/noise.mjs`, `node test/relay.mjs`, `cd web && npm run relay-smoke` |
| web | always | `cd web && npm run build && npm run smoke` |
| app | always (it bundles the web UI) | `cd app && ./build.sh`, then `build/Real.app/Contents/MacOS/Real --self-test` |
| iPhone | `ios/` changed | `cd ios/RealKit && swift run realkit-check && node scripts/e2e.mjs`, then `cd ios && xcodegen` and `xcodebuild -project Real.xcodeproj -scheme Real -destination 'generic/platform=iOS Simulator' build` |

- **CI** (`.github/workflows/checks.yml`) runs the portable server units and relay smoke on `ubuntu-latest`; the
  full web build/smoke stays on `macos-latest` because its UI, keyboard and terminal integration is Mac-sensitive.
  These jobs run for every pull request into `deploy` or `main` and every push to `deploy`, with Node 22 and
  Playwright installed. The job names `server (units)`, `web (build, smoke)`,
  `relay (phone through the relay)`, and the final required `checks` status stay stable for the rulesets. Every
  listed test is invoked explicitly and a failure fails its job; the Linux runner assertion prevents a silent move
  back to another platform. Mac-only work remains local: the signed-in live-agent server smoke test, `deliver.mjs`,
  the private `ctx`, the Swift/app build and its self-test, iPhone checks, and the Mac-only `codex`/`remote` unit
  integrations.
- **A bug gets a check that fails before the fix** and passes after it.
- **The server smoke test passes live on Claude or on Codex**: `SMOKE_AGENT=claude|codex|auto` (default `auto`:
  Claude when it is signed in and answers, else Codex; a Claude that refuses during the run hands over to Codex).
  It prints `live agent: <claude|codex>`; write that in the pull request with the count. A check only one agent has
  shows as SKIP with its reason; no signed-in agent fails the run. Run it from a shell without `CLAUDE_CONFIG_DIR`
  (`env -u CLAUDE_CONFIG_DIR node test/smoke.mjs`): Real's server drops it and uses `~/.claude`, but the test's own
  `orbit tail` would read another account and fail; `branch-live.mjs` drops it itself. Codex runs on its cheapest model, in the sandbox,
  and its test sessions are deleted after the run.
- In the web smoke test, type with `page.keyboard`, not `page.fill`, when the bug is about keys or focus.
- The web smoke test runs against the fixture world (`?fixtures=1`): every new endpoint gets a fixture route in
  `web/src/fixtures.js`, so the test and the demos work without a server.
- The live server smoke test starts its Claude sessions in `~/.config/orbit/smoke-tests/<checkout>/workspaces/`.
  Only the test server lists those chats. It removes its test sessions and transcripts after the run.
- **Tests never stop, resume, attach to or type into anyone's own sessions**, only the ones they started. Run the
  self-test against a scratch home and another port, not against the installed app:
  `env -u ORBIT_PARENT_PID ORBIT_HOME=<scratch> ORBIT_CONTEXTS_FILE=<scratch>/contexts.json ORBIT_NO_AUTOSAVE=1 build/Real.app/Contents/MacOS/Real --self-test --port 47803`
- Look at UI changes, not only test them: a screenshot of the fixture world in dark and light, before you merge.
- `app/build.sh` packs the `web/dist` that exists: run `npm run build` in `web/` first.

## How the code is written

### Everywhere

- Small, focused changes. Solve the problem in front of you; no speculative options, layers or abstractions.
- Reuse what is there (`lib.js`, `util.js`, `common.jsx`, the existing components and styles) before adding new code.
- A file starts with a comment that says what it is. Comments explain why, in plain sentences; no commented-out code.
- Few dependencies: the server has four, the app none. Add one only when the platform cannot do it.
- Names say what the thing is to the user (Space, Project, chat, account), not how it is stored.

### Server (`server/`)

- Node 22, ES modules, no framework and no build step. `index.js` holds the routes as plain conditions
  (`if (m === 'POST' && p === '/api/spaces') return …`); each concern is one module in `lib/`.
- Errors: `throw new HttpError(status, { error: 'snake_case_code', message })`. The code is part of the API (list it in
  SPEC.md); the message is shown to the user, so it says what happened and what to do.
- Files under `~/.config/orbit` (`ORBIT_HOME`) are written with `writeJsonAtomic`. Tests point `ORBIT_HOME` to a
  scratch folder.
- After a change, refresh the registry (`registry.refresh(true)`) and broadcast it over `/ws/events`, so every open
  window and the phone update.
- Other programs run through `run()` with an argument list and a timeout, never through a shell string.
- Sessions belong to the user: the server stops, takes over or types into a session only when the user asked for it.

### Web UI (`web/`)

- React with a tiny store in `state.js`: one `state`, `setState(patch)`, `useApp(selector)` in components. Actions are
  exported functions in `state.js`; components stay thin.
- `api.js` is the transport: HTTP and WebSocket to the server, or the in-memory fixture world (`fixtures.js`), which
  implements the same API.
- One `styles.css` with theme tokens (`--fg`, `--fg-muted`, `--fg-faint`, `--bg-*`, `--status-*`, …) for the dark
  theme and the light one (close to Solarized Light). No colours hard-coded in components.
- **Colour means status**: working = blue, needs input = amber, open = green, failed = red, not running = grey. A
  Space has its accent colour. Everything else (agent marks, counts, hints) is grey.
- Look and feel of VS Code: dense, quiet, keyboard first. An inline row or a menu item beats a new dialog. Icons are
  the hand-drawn 16 px line icons in `icons.jsx`.
- UI text is English, short and plain. Menu items in Title Case with "…" when a dialog follows (`New Space…`);
  tooltips are sentences; an error says what to do next.
- The same build serves the desktop window, the phone (`Mobile.jsx`) and Real.app. In Real.app the page talks to the
  native shell through `window.webkit.messageHandlers` (`BridgeMessage` in `WebBridge.swift`), and the shell answers
  through `window.orbitApp.*`. A new bridge message is added on both sides, in APP.md and in both tests.

### Native app (`app/`)

- Swift, built with plain `swiftc` by `build.sh` (no Xcode project): a WKWebView shell that bundles Node, the server,
  `web/dist` and `ctx`.
- Signed with a stable identity (Developer ID on the owner's Mac, a local one elsewhere; APP.md "Signing"), so macOS
  keeps its permissions across builds and the updater can verify a new version. Releases are notarized. Never sign a
  build ad hoc.
- Native behaviour gets a check in `SelfTest.swift` (`section` / `check`).

### iPhone app (`ios/`)

- SwiftUI for iOS 26. One dependency, SwiftTerm for the chat's terminal (the platform has no terminal emulator),
  pinned to 1.11.x: later versions need Xcode's Metal Toolchain and a build plugin. Nothing else. `RealKit` (a Swift
  package) is the relay client and the API types; it follows `server/lib/noise.js`, `relay-wire.js` and
  `web/src/relay.js`, so a protocol change lands on both sides and in `realkit-check`.
- A native chat keeps what the Mac has: Terminal and Chat views (Terminal first), the "/" list, the key row.
- Liquid Glass only on navigation and controls (the composer, buttons); messages and lists stay plain.
- `project.yml` is the source of the Xcode project: change it and run `xcodegen`, never edit `Real.xcodeproj` by hand.
  The signing team goes in the ignored `ios/Local.xcconfig`.
- Screenshots come from debug builds launched with `-RealFixtures YES` (see `ios/README.md`).

### Docs that change with the code

| Change | Update |
|---|---|
| API, data model, server behaviour, UI behaviour | SPEC.md |
| Native shell, bridge, signing, updates | APP.md |
| Anything the user sees or does | docs/guide.md |
| A feature worth announcing, install steps | README.md, README.ru.md, README.zh-CN.md (all three) |
| The website's text | `site/src/i18n.mjs` (English and Russian); Privacy and Support in `site/src/pages/` |

Write docs and UI text plainly: short sentences, concrete words, no marketing. Screenshots and videos come from the
fixture worlds only.

### Commits and pull requests

- The subject says what changed for the user: "Archive stops the chat", "Usage: one card per signed-in account".
- The body explains the behaviour and why, in a few lines. A commit made by an agent ends with its
  `Co-Authored-By:` trailer.
- A pull request lists what changed and the checks that passed, with their counts (`web smoke 109/109`).

## Public repository: no personal data

This repository is public. Never commit personal or work data: real Space, company, client or project names,
internal tool names, e-mail addresses, home-directory paths, tokens, screenshots or videos of real data. Fixtures,
tests, docs and media use neutral names only: the `?demo=simple` world (Acme, Side project, Personal) or the
`?fixtures=1` world (Northwind, Research, Personal), `/Users/dev`, `*.example` addresses.

- `git config core.hooksPath .githooks` once per clone turns on the pre-commit and pre-push checks
  (`scripts/privacy-check.mjs`); CI runs the same check and gitleaks on every push. Names that must never appear go in
  `~/.config/real/private-patterns.txt`, outside the repository.
- Never bypass a hook with `--no-verify`: change the text, or mark a line that is fine with `privacy-check: allow`.
- Commit with your GitHub noreply address (repo-local `git config user.email`); the hooks refuse any other.
- Notes about your own machine, Spaces or data go in an ignored local file (`CLAUDE.local.md`, `AGENTS.local.md`).
- Real-data screenshots and logs stay outside the repository. New images and videos are accepted only in
  `site/static`, `web/public`, `demo/assets`, `app/Resources` and `ios/Real/Assets.xcassets`, and must come from the
  fixture worlds.
