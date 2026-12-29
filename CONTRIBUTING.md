# Contributing to Real

Thanks for looking under the hood. This page covers how the code is laid out, how to run it from source, the
branch flow and the checks a change must pass.

Real is open source under the [MIT license](LICENSE); by sending a pull request you agree to license your change
under it too.

## Where to start

- **A first change:** the [good first issues](https://github.com/RazinAleksandr/real-app/labels/good%20first%20issue)
  are small, self-contained and say where to look.
- **A bug or a request:** open an issue from its form; it asks for the version, the steps and what you saw.
- **A question or an idea:** [Discussions](https://github.com/RazinAleksandr/real-app/discussions).
- **A security problem:** privately, as [SECURITY.md](SECURITY.md) describes, never as a public issue.
- **A larger change:** open an issue or a discussion first, so we agree on the shape before you build it.

## How it is built

| Part | Path | What it is |
|---|---|---|
| Server | [`server/`](server/) | Node, no build step. Reads `claude agents --json`, `~/.claude/sessions` and transcripts; one PTY per attached tab. API and data model: [SPEC.md](SPEC.md). |
| Web UI | [`web/`](web/) | React, xterm.js and Cytoscape, built into `web/dist` and served by the server. Also the phone UI. |
| App | [`app/`](app/) | Swift shell around a WKWebView with the bundled Node runtime, server, web UI and `ctx`. Design: [APP.md](APP.md). |
| Windows app | [`windows/`](windows/) | C# shell (.NET Framework 4.8) around WebView2 with the bundled Node runtime, server and web UI, and its Inno Setup installer. Design: [APP.md, "Real for Windows"](APP.md#real-for-windows-windows). |
| Android | [`android/`](android/) | A Trusted Web Activity around the relay's phone web app; no code of its own. See [android/README.md](android/README.md). |
| Website | [`site/`](site/) | Static site for GitHub Pages, see [site/README.md](site/README.md). |
| Download link | [`dl/`](dl/) | `dl.real-agents.dev`: counts downloads without cookies, then redirects to the GitHub release (Cloudflare Worker + D1), see [dl/README.md](dl/README.md). |
| Feedback | [`feedback/`](feedback/) | Takes the messages of Send Feedback, keeps them for a limited time and passes them to the author (Cloudflare Worker + D1), see [feedback/README.md](feedback/README.md). |
| Demo | [`demo/`](demo/) | The 40-second video guide (with a voice-over), see [demo/README.md](demo/README.md). |
| Homebrew | [homebrew-real](https://github.com/RazinAleksandr/homebrew-real) | The cask behind `brew install --cask razinaleksandr/real/real`; `app/release.sh` updates it with every release. |

The app was called Orbit before. Internal names keep it: the `orbit` CLI, `~/.config/orbit`, the `ORBIT_*`
variables and the bundle id `local.orbit.app` (keeping the bundle id keeps macOS permissions and settings).

## Run from source

```sh
cd server && npm install && node index.js        # http://127.0.0.1:47800
cd web && npm install && npm run build           # the UI the server serves
cd app && ./build.sh install                     # Real.app in /Applications
```

On Windows, `windows\build.ps1` builds `Real.exe` and `windows\build\Real-Setup.exe` (it needs Node 22, the .NET SDK
and Inno Setup 6; see the top of the script). It does not need `ctx`.

The Mac app needs an Apple silicon Mac, Xcode's Command Line Tools and an official Node 22 build (Homebrew's links
libraries the app cannot carry). It bundles `ctx` ([`app/ctx/`](app/ctx/), Python without dependencies), the tool that
saves and restores a Space's windows; `ORBIT_CTX_SRC=<folder>` makes `app/build.sh` bundle another copy.

## Branches, checks and coding patterns

[AGENTS.md](AGENTS.md) has them, for people and coding agents alike: one branch per change from `main`
(`feat/…`, `fix/…`, `refactor/…`, `docs/…`, `chore/…`), merged into the staging branch `deploy` once its checks pass,
and `deploy` → `main` by a pull request the owner approves. For a bug, add a check that fails before the fix. Tests
never stop, resume, attach to or type into anyone's own sessions.

The web smoke test (`cd web && npm run build && npm run smoke`, Playwright with WebKit and Chromium) runs every check
in the fixture world. `SMOKE_ONLY='<words>'` runs the checks with these words in their name (and the ones they depend
on); `SMOKE_GROUP=webkit` the checks that use WebKit too, `SMOKE_GROUP=chromium` the others; `SMOKE_SHARD=k/N` runs
part k of N ([`web/scripts/smoke-plan.mjs`](web/scripts/smoke-plan.mjs)). CI runs the WebKit group on macOS and the
Chromium group on Linux in 3 parts. `SMOKE_TIMES=1` writes the durations it measured to `web/scripts/smoke-times.json`,
which the parts are balanced by.

## Keep personal data out

The repository is public. Screenshots, videos, fixtures and docs use the demo worlds only: Acme, Side project,
Personal (`?demo=simple`) or Northwind, Research, Personal (`?fixtures=1`), `/Users/dev`, `*.example` addresses.

- `git config core.hooksPath .githooks` once per clone turns on the pre-commit and pre-push checks
  ([`scripts/privacy-check.mjs`](scripts/privacy-check.mjs): secrets, real e-mail addresses, home paths, and your
  own private patterns from `~/.config/real/private-patterns.txt`, which lives outside the repository).
- CI runs the same check and gitleaks on every push.
- Never bypass a hook with `--no-verify`: change the text, or mark a line that is fine with `privacy-check: allow`.
- Commit with your GitHub noreply address.
