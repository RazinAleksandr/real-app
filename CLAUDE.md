# Real: notes for Claude

## Branches (how we work)

- `main` is the stable branch. Never commit to it directly.
- `deploy` is the test branch. The user tests what is merged there; the app built from it (`app/build.sh install`,
  or the dev server on `web/dist`) is the test build. It is always checked out in the `real-deploy` worktree.
- Worktrees: the repository folder holds one folder per checked-out branch, side by side: `real-deploy` (`deploy`),
  `real-main` (`main`, read-only) and `real-<name>` for each branch in progress, one Claude session per folder.
  Start a change from any of them with `git worktree add ../real-<name> -b <type>/<name> main` and work there.
- Every change (fix, feature, debugging) gets its own branch from `main`, named `<type>/<short-kebab-description>`:
  `fix/new-chat-form-typing`, `feat/sign-out`, `refactor/...`, `docs/...`, `chore/...`. One change per branch.
  If the change needs code that is only in `deploy` so far, branch from the branch that has it.
- When the change is done and the checks below pass: merge it into `deploy` in its worktree,
  `git -C ../real-deploy merge --no-ff <branch>`, push `deploy` and the branch, rebuild the test build, and tell
  the user what to test. Then remove its folder, `git worktree remove ../real-<name>` (the branch stays; add the
  folder again for a later fix on it). So the folders are exactly the branches someone is working on.
- A fix found while testing goes on a new branch (or the same branch) and is merged into `deploy` again.
- When the user says the batch in `deploy` is tested (usually 3–5 branches), merge `deploy` into `main`
  (pull request `deploy` → `main`). Only on the user's go; never on your own. Afterwards `main` and `deploy` are the
  same.

## Checks before merging into `deploy`

- server: `cd server && node test/smoke.mjs` (starts its own haiku test sessions in `.sandbox/`, removes them after)
  and `node test/usage.mjs` (the Usage page's limits and cost, from scratch files and a stand-in `claude`)
  - relay changes (`server/lib/relay.js`, `noise.js`, `relay-wire.js`, `relay/`, `web/src/relay.js`): also
    `node test/noise.mjs`, `node test/relay.mjs` and `cd web && npm run relay-smoke`
- web: `cd web && npm run build && npm run smoke`
- iOS (`ios/`): `cd ios/RealKit && swift run realkit-check && node scripts/e2e.mjs`, then `cd ios && xcodegen` and
  `xcodebuild -project Real.xcodeproj -scheme Real -destination 'generic/platform=iOS Simulator' build`. When the
  relay protocol changes, run the relay checks above too.
- app: `cd app && ./build.sh`, then `build/Real.app/Contents/MacOS/Real --self-test`

For a bug, add a check that fails before the fix. In the web smoke test, type with `page.keyboard`, not `page.fill`,
when the bug is about keys or focus.

Tests never stop, resume, attach to or type into the user's own Claude sessions. Demo videos and screenshots in the
repo use fixture data only (`?fixtures=1`).

Design and API: `SPEC.md` (server), `APP.md` (native app), `demo/README.md` (video guide).

## Public repository: no personal data

This repository is public. Never commit personal or work data: real Space, company, client or project names,
internal tool names, e-mail addresses, home-directory paths, tokens, screenshots or videos of real data. Fixtures,
tests, docs and media use neutral names only: the `?demo=simple` world (Acme, Side project, Personal) or the
`?fixtures=1` world (Northwind, Research, Personal), `/Users/dev`, `*.example` addresses.

- `.githooks/pre-commit` and `pre-push` run `scripts/privacy-check.mjs` (enable once per clone:
  `git config core.hooksPath .githooks`); CI runs it and gitleaks on every push. Names that must never appear are in
  `~/.config/real/private-patterns.txt`, outside the repository. Never bypass a hook with `--no-verify`: change the
  text, or mark a line that is fine with `privacy-check: allow`.
- Commit with the GitHub noreply address (repo-local `git config user.email`); the hooks refuse any other.
- Notes about your own machine, Spaces or data go to `CLAUDE.local.md` (ignored by git), never into this file.
- Real-data screenshots and logs stay outside the repository (a scratch folder). New images and videos are accepted only
  in `site/static`, `web/public`, `demo/assets`, `app/Resources` and `ios/Real/Assets.xcassets`, and must come from the
  fixture worlds.
