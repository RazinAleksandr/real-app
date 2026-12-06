# Contributing to Real

Thanks for looking under the hood. This page covers how the code is laid out, how to run it from source, the
branch flow and the checks a change must pass.

Real is open source under the [MIT license](LICENSE); by sending a pull request you agree to license your change
under it too.

## How it is built

| Part | Path | What it is |
|---|---|---|
| Server | [`server/`](server/) | Node, no build step. Reads `claude agents --json`, `~/.claude/sessions` and transcripts; one PTY per attached tab. API and data model: [SPEC.md](SPEC.md). |
| Web UI | [`web/`](web/) | React, xterm.js and Cytoscape, built into `web/dist` and served by the server. Also the phone UI. |
| App | [`app/`](app/) | Swift shell around a WKWebView with the bundled Node runtime, server, web UI and `ctx`. Design: [APP.md](APP.md). |
| Website | [`site/`](site/) | Static site for GitHub Pages, see [site/README.md](site/README.md). |
| Demo | [`demo/`](demo/) | The 40-second video guide (with a voice-over), see [demo/README.md](demo/README.md). |

The app was called Orbit before. Internal names keep it: the `orbit` CLI, `~/.config/orbit`, the `ORBIT_*`
variables and the bundle id `local.orbit.app` (keeping the bundle id keeps macOS permissions and settings).

## Run from source

```sh
cd server && npm install && node index.js        # http://127.0.0.1:47800
cd web && npm install && npm run build           # the UI the server serves
cd app && ./build.sh install                     # Real.app in /Applications
```

`app/build.sh` bundles `ctx`, the tool that saves and restores a Space's windows. It reads its sources from
`ORBIT_CTX_SRC`. Those sources are not public yet, so outside contributors can run the server and the web UI, but
not build the `.app`; use the [release](https://github.com/RazinAleksandr/real-app/releases/latest) for that.

## Branches

- `main` is the stable branch. Nothing is committed to it directly.
- `deploy` is the test branch. The app built from it is the test build.
- Each change starts as its own branch from `main`, named `<type>/<short-description>` (`fix/…`, `feat/…`,
  `refactor/…`, `docs/…`, `chore/…`). One change per branch.
- When it is done and the checks pass, it is merged into `deploy` (`--no-ff`) for testing.
- When a batch in `deploy` is tested, `deploy` is merged into `main` by pull request.

## Checks

| Part | Command |
|---|---|
| server | `cd server && node test/smoke.mjs` (starts its own haiku test sessions in `.sandbox/`, removes them after) |
| web | `cd web && npm run build && npm run smoke` (fixture data) |
| app | `cd app && ./build.sh`, then `build/Real.app/Contents/MacOS/Real --self-test` |

For a bug, add a check that fails before the fix. Tests never stop, resume, attach to or type into anyone's own
sessions.

## Keep personal data out

The repository is public. Screenshots, videos, fixtures and docs use the demo worlds only: Acme, Side project,
Personal (`?demo=simple`) or Northwind, Research, Personal (`?fixtures=1`), `/Users/dev`, `*.example` addresses.

- `git config core.hooksPath .githooks` once per clone turns on the pre-commit and pre-push checks
  ([`scripts/privacy-check.mjs`](scripts/privacy-check.mjs): secrets, real e-mail addresses, home paths, and your
  own private patterns from `~/.config/real/private-patterns.txt`, which lives outside the repository).
- CI runs the same check and gitleaks on every push.
- Never bypass a hook with `--no-verify`: change the text, or mark a line that is fine with `privacy-check: allow`.
- Commit with your GitHub noreply address.
