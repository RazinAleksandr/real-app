# Real: notes for Claude

Branches (README → Branches): never commit to `main` directly. Start each feature on its own branch from `main`,
merge it into `deploy` for testing, and after the user has tested it, open a pull request from the feature branch to
`main`. Never merge `deploy` into `main`.

Checks before merging into `deploy` or opening a pull request:
- server: `cd server && node test/smoke.mjs` (starts its own haiku test sessions in `.sandbox/`, removes them after)
- web: `cd web && npm run build && npm run smoke`
- app: `cd app && ./build.sh`, then `build/Real.app/Contents/MacOS/Real --self-test`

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
  in `site/static`, `web/public`, `demo/assets` and `app/Resources`, and must come from the fixture worlds.
