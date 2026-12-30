# Working on Real

How changes are made in this repository, for people and for coding agents (Claude Code, Codex and others). Read it
before the first change. Design and API live elsewhere: [SPEC.md](SPEC.md) (server, data model, UI),
[APP.md](APP.md) (native app), [docs/guide.md](docs/guide.md) (what the user sees), and
[CONTRIBUTING.md](CONTRIBUTING.md) has the code map and how to run from source.

## Branches: one pull request into `main` per change; `deploy` is the test stand

- **`main`** is the stable branch, and releases are built from it. Nothing is pushed to it directly. It changes only
  through **the pull request of each change**, merged one by one when the owner has tested it (code owner review,
  GitHub ruleset). `deploy` is never merged into `main`.
- **`deploy`** is the test stand: any branch may be merged into it, finished or not, and the test build is made from
  it. It may hold things that never reach `main`.
- **One change, one branch, always from `origin/main`** (never from `deploy`, so its pull request into `main` carries
  only that change), named `<type>/<short-kebab-description>`:

  | Type | For | Example |
  |---|---|---|
  | `feat/` | a new feature or behaviour | `feat/sign-out` |
  | `fix/` | a bug fix | `fix/new-chat-form-typing` |
  | `refactor/` | the same behaviour, better code | `refactor/registry-locate` |
  | `docs/` | docs only | `docs/agents-md` |
  | `chore/` | versions, build, CI, repository settings | `chore/release-0.4.0` |

  If a change needs another change that is not in `main` yet, branch from that change's branch and say so in the pull
  request; it goes to `main` after it.
- **Done** means the [checks](#checks-before-merging-into-deploy) pass and the docs are updated. Then:
  1. open the branch's pull request **into `main`** (`gh pr create --base main --label on-deploy`) and leave it open;
  2. get it into `deploy` for the test build: the owner merges it locally (`git merge --no-ff <branch>` in
     `real-deploy`, push); collaborators, who cannot push to `deploy`, open a second pull request of the same branch
     into `deploy` (`gh pr create --base deploy`) and merge it themselves once CI is green (no review needed there). If
     the branch conflicts with `deploy`, that pull request comes from a branch `<branch>-deploy` (the branch with
     `origin/deploy` merged into it and the conflicts solved) instead: one pull request into `deploy`, not two. Never squash or rebase, never force-push `deploy` or `main`, never merge `main` or `deploy`
     into each other (a revert made on `main` must not spread to `deploy`, and `deploy`'s untested work must not reach
     `main`).
- **Testing** happens in the test build from `deploy`. A problem found there is fixed on the same branch (or a new one
  from `main`) and merged into `deploy` again; the pull request into `main` updates with it.
- **Status labels** on the pull request into `main` say what happens to it:

  | Label | Means | Set by |
  |---|---|---|
  | `on-deploy` | in `deploy`, being tested | whoever opens it |
  | `ready-for-main` | tested on `deploy` and fine: merge this pull request into `main` | the owner (or an agent on the owner's word) |
  | `hold` | stays out of `main` (more work first, usually a large feature); it can stay in `deploy` | the owner (or an agent on the owner's word) |

  One label per pull request; change it, don't add a second. `is:pr is:open label:ready-for-main` is the list to merge.
- **After testing, the owner decides one of three** for each pull request: **merge** it (`ready-for-main`, then into
  `main`), **keep working** on it (`hold`, or leave it `on-deploy` and push fixes to the same branch), or **close** it
  (rejected: close the pull request and revert its merge in `deploy` on a branch, so the test build drops it).
- **After every merge into `main`, record `main` in `deploy`**: `git merge -s ours origin/main` in `real-deploy`,
  then push. `deploy` already has every pull request `main` has (they are tested there first), so this changes no
  file; it keeps `main`'s merge commits (and a revert of a `hold` feature) from coming back into `deploy` with the next
  branch from `main`. Check first with `git log --first-parent origin/deploy..origin/main` that each listed merge's
  branch is in `deploy`; one that is not is merged into `deploy` normally before.
- **To `main`**: on the owner's word, each `ready-for-main` pull request is merged into `main` (a merge commit), after
  its CI passes against the current `main`. The owner's word names the pull request after testing it: a question
  about status is not one, and an earlier "merge everything" covers only the pull requests that were ready then.
  **Green means every check ran and passed, `checks` included** (server units, web, relay, scan): a pull request that
  shows only `scan` (✓ 1/1) has not been tested. Changing a pull request's base does not rerun CI; merge `origin/main`
  into the branch and push, so it runs against `main`. A conflict is solved on the branch by merging `origin/main` into it, not
  `deploy`. `hold` pull requests are not merged.
- **Releases are the owner's**: `v*` tags are protected and releases are immutable once published. The version is
  bumped on a `chore/release-x.y.z` branch from `main` (`server/package.json`, `web/package.json`, both lockfiles and
  the version's section in `CHANGELOG.md`: New / Improved / Fixed, in the user's words, which the app shows in What's
  New before an update), merged into `main` through its pull request and into `deploy`. `app/release.sh` then runs from
  a clean `main` checkout on the Mac that holds the signing identity (the app's auto-update accepts only builds signed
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
| server units | the module changed | `node test/<name>.mjs`: `android-glyphs` (`web/src/android-glyphs.js`), `about` (also for `web/src/report-url.js` and the bug form), `feedback` (Send Feedback, with a stand-in for its Worker), `boards`, `brain`, `branch`, `chat`, `closed-spaces` (every new route of `server/index.js` gets its line in `server/lib/routes.js`), `codex`, `commands`, `consent` (also for the permission to send on Android), `deliver`, `dirs`, `files`, `headless`, `idle`, `journal`, `machines`, `no-report`, `orbit-agent`, `permissions`, `registry`, `remote`, `send`, `spaces`, `ssh`, `takeover`, `topics`, `term-size`, `tidy`, `trust-prompt`. CI runs most of them on Linux; `codex` and `remote` need a Mac PTY and network listener and run in the macOS web job |
| self-host | `Dockerfile`, `contrib/self-host/`, `server/lib/host.js`, auth in `server/index.js` | `node contrib/self-host/smoke.mjs` (Docker: builds the image, runs it behind Caddy with a stand-in sign-on and Codex, removes it after) |
| server, live `/branch` | resume, job ids or names of Claude chats changed | `node test/branch-live.mjs` (a signed-in Claude; one haiku prompt in `.sandbox/`, cleaned up after) |
| feedback Worker | `feedback/` | `node feedback/test/worker.mjs` (SQLite and a stand-in for Telegram; nothing is sent) |
| relay | `server/lib/relay.js`, `relay-client.js`, `noise*.js`, `relay-wire.js`, `relay/`, `web/src/relay.js` | `node test/noise.mjs`, `node test/relay.mjs`, `cd web && npm run relay-smoke` |
| people | `server/lib/people.js`, `relay-client.js`, `noise*.js`, `relay-wire.js` | `node test/people.mjs` (three Reals in one process and a local relay) |
| shared chats | `server/lib/chat-share.js`, `chat-feed.js`, `redact.js`, `share-policy.js`, `people.js`, or how `chat.js` reads a transcript | `node test/redact.mjs` (what is hidden, and its time), `node test/shared-chat.mjs` (in one process), `node test/shared-chat-servers.mjs` (two servers) |
| machines | `server/lib/machines.js`, `relay-client.js`, the routes of other machines' ids in `server/index.js` | `node test/machines.mjs` (a local relay, two servers, one headless; offline and back) |
| download link | `dl/`, the site's `?from=` | `cd dl && npm test` (a stand-in D1; also in CI), `node site/tools/home-check.mjs <address> --only from` |
| web | build always; smoke: the checks the change touches, the whole smoke when it is broad (below) | `cd web && npm run build`, then `SMOKE_ONLY='<words of the check names>' npm run smoke`, or `npm run smoke` for all (once: `npx playwright install chromium webkit`) |
| app | always (it bundles the web UI) | `cd app && ./build.sh`, then `build/Real.app/Contents/MacOS/Real --self-test` |
| ctx | `app/ctx/` | `python3 app/ctx/test_ctx.py` (fake windows: it opens nothing and asks no app; also in CI) |
| Windows app | `windows/`, `server/lib/launch.js`, or a bridge message | the `windows` workflow (Windows units, the installer built, installed silently, its `--self-test`, an update over a running Real, the uninstaller); on a Windows machine `windows\build.ps1` and `Real.exe --self-test` |
| iPhone | `ios/` changed | `cd ios/RealKit && swift run realkit-check && node scripts/e2e.mjs`, then `cd ios && xcodegen` and `xcodebuild -project Real.xcodeproj -scheme Real -destination 'generic/platform=iOS Simulator' build`; a list or navigation change: `xcodebuild test … -only-testing:RealUITests` on a simulator (ios/README.md) |
| Android | `android/` changed | `cd android && ./gradlew assembleDebug lint` (JDK 17+, Android SDK platform 37; `android/README.md`); store texts: `node android/play/check.mjs` |

- **The web smoke locally**: run the checks your change touches with `SMOKE_ONLY` (it also runs the checks they
  depend on), and the whole smoke when the change is broad: `state.js`, `api.js`, paths of `fixtures.js` that many
  checks share, styles across the app. CI runs the whole smoke on every pull request into `deploy` or `main` and every
  push to `deploy`, and a pull request is merged only when CI is green.
- **CI** (`.github/workflows/checks.yml`) runs the portable server units and relay smoke on `ubuntu-latest`. The web
  smoke is split by `web/scripts/smoke-plan.mjs` so that every check runs once: the checks that use WebKit (Real.app's
  engine: the keyboard walks of `windows.mjs`, AJournal's files and recordings) run on `macos-latest` in one job,
  `web (smoke, WebKit on macOS)` (`SMOKE_GROUP=webkit`); the Chromium ones run on `ubuntu-latest` in 3 parts at once,
  `web (smoke, Chromium k/3)` (`SMOKE_GROUP=chromium SMOKE_SHARD=k/3`), where `smoke.mjs` tells Chromium it is on a
  Mac (`navigator.platform`, and a Mac user agent, so Playwright sends the Mac's editing keys). These jobs run for every
  pull request into `deploy` or `main` and every push to `deploy`, with Node 22 and Playwright installed. The job names
  `server (units)`, `web (build, smoke)` (passed when every web job passed), `relay (phone through the relay)`, and
  the final required `checks` status stay stable for the rulesets. Every listed test is invoked explicitly and a
  failure fails its job; the Linux runner assertion prevents a silent move back to another platform. Mac-only work
  remains local: the signed-in live-agent server smoke test, `deliver.mjs`, the Swift/app build and its
  self-test, iPhone checks, and the Mac-only `codex`/`remote` unit integrations.
- **A bug gets a check that fails before the fix** and passes after it.
- **The server smoke test passes live on Claude or on Codex**: `SMOKE_AGENT=claude|codex|auto` (default `auto`:
  Claude when it is signed in and answers, else Codex; a Claude that refuses during the run hands over to Codex).
  It prints `live agent: <claude|codex>`; write that in the pull request with the count. A check only one agent has
  shows as SKIP with its reason; no signed-in agent fails the run. Run it from a shell without `CLAUDE_CONFIG_DIR`
  (`env -u CLAUDE_CONFIG_DIR node test/smoke.mjs`): Real's server drops it and uses `~/.claude`, but the test's own
  `orbit tail` would read another account and fail; `branch-live.mjs` drops it itself. Codex runs on its cheapest model, in the sandbox,
  and its test sessions are deleted after the run.
- In the web smoke test, type with `page.keyboard`, not `page.fill`, when the bug is about keys or focus. A new window
  over the page gets a line in its `windows` list, which walks it with Tab in WebKit (Real.app's engine) and Chromium.
- The web smoke test runs against the fixture world (`?fixtures=1`): every new endpoint gets a fixture route in
  `web/src/fixtures.js`, so the test and the demos work without a server.
- **Tests leave no chats in the person's own `~/.codex`, `~/.claude` or any other agent's folder.** A stand-in agent gets a
  scratch `HOME` (or `CODEX_HOME`); a test on a real agent deletes the sessions it made, also when it is stopped, and
  clears what a killed run left before it starts (`server/test/sandbox-cleanup.mjs`). `test/fake-codex.mjs` refuses to
  write into the real `~/.codex`.
- The live server smoke test starts its Claude sessions in `~/.config/orbit/smoke-tests/<checkout>/workspaces/`.
  Only the test server lists those chats. It removes its test sessions and transcripts after the run.
- **Tests never write to the author's feedback address**: whatever starts a Real server in a test sets
  `ORBIT_FEEDBACK_URL: 'off'` or a stand-in (`test/feedback.mjs` checks every file; the self-tests set it themselves).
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
  theme and the light one (close to Solarized Light), and the phone look's (`data-look='phone'`: the iPhone's colours).
  No colours hard-coded in components. A status or the accent as words uses its `-text` token.
- **Colour means status**: working = blue, needs input = amber, open = green, failed = red, not running = grey. A
  Space has its accent colour. Everything else (agent marks, counts, hints) is grey.
- Look and feel of VS Code: dense, quiet, keyboard first. An inline row or a menu item beats a new dialog. Icons are
  the hand-drawn 16 px line icons in `icons.jsx`.
- UI text is English, short and plain. Menu items in Title Case with "…" when a dialog follows (`New Space…`);
  tooltips are sentences; an error says what to do next.
- The same build serves the desktop window, the phone (`Mobile.jsx`) and Real.app. In Real.app the page talks to the
  native shell through `window.webkit.messageHandlers` (`BridgeMessage` in `WebBridge.swift`), and the shell answers
  through `window.orbitApp.*`. A new bridge message is added on both sides, in APP.md and in both tests.

### Windows app (`windows/`)

- C# for .NET Framework 4.8 (every supported Windows has it), built with `dotnet build` by `build.ps1`; one package,
  Microsoft.Web.WebView2. JSON through `JavaScriptSerializer`, no other libraries.
- The installer is `windows/installer/Real.iss` (Inno Setup 6). Its `AppId` never changes.
- Native behaviour gets a check in `SelfTest.cs`; the `windows` workflow runs it on the installed app.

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

### One feature, every client

Real has four clients: the Mac app, the Windows app, the iPhone app and the phone page (the web UI on a phone, served by
the Mac or a server). Mac and Windows ship together from one `main` commit in one release; the iPhone app ships on its
own, through TestFlight and App Review, days later.

- **A feature is done when every client it concerns has it.** Shared code (`server/`, `web/`) reaches Mac, Windows and
  the phone page at once. What needs the system (Space windows, ⌥Space, Open in VS Code) is built per native shell,
  or the pull request says which client does not have it yet and why. The iPhone app gets the feature in the same
  pull request or in the next one, named in the first (AGENTS.md is no place for a backlog: say it in the PR).
- **A phone feature is done when both phones have it.** The iPhone app and Real for Android show the same screens in the
  same order, with the same words and colours; each keeps its system's own habits (Back, the keyboard, notifications).
  A pull request that changes a screen of one brings the change to the other. When it cannot, its description has a
  line `Android: <why, or the pull request that brings it>` or `iPhone: <…>`. It shows both screens side by side, from
  the fixture world. Both apps are released together: each store approves first, then both are published.
- **The server never breaks an older client.** iPhone users update late and App Review holds new versions, so an iPhone
  app a release behind keeps working with the newest Mac or server: API fields are added, never renamed or removed; a
  new route or field is optional for the client. What a client may show depends on what the server says it has
  (`/api/health` `capabilities`, `features`), never on the client's own version.
- **Releases:** Mac and Windows with the `release` skill; right after it, when the iPhone app changed, a TestFlight build
  and App Review with `ios-release`. The site (`site/`) is published from `main`, so a feature's site text goes into
  `main` with it.

### Docs that change with the code

| Change | Update |
|---|---|
| API, data model, server behaviour, UI behaviour | SPEC.md |
| Native shell (Mac or Windows), bridge, signing, updates, installer | APP.md |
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
  `site/static`, `web/public`, `demo/assets`, `app/Resources`, `ios/Real/Assets.xcassets` and `android/app/src/main/res/drawable-nodpi`, and must come from the
  fixture worlds.
