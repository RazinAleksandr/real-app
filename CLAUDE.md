# Real: notes for Claude

## Branches (how we work)

- `main` is the stable branch. Never commit to it directly.
- `deploy` is the test branch. The user tests what is merged there; the app built from it (`app/build.sh install`,
  or the dev server on `web/dist`) is the test build. Keep `deploy` checked out between tasks.
- Every change (fix, feature, debugging) gets its own branch from `main`, named `<type>/<short-kebab-description>`:
  `fix/new-chat-form-typing`, `feat/sign-out`, `refactor/...`, `docs/...`, `chore/...`. One change per branch.
  If the change needs code that is only in `deploy` so far, branch from the branch that has it.
- When the change is done and the checks below pass: merge it into `deploy` with
  `git switch deploy && git merge --no-ff <branch>`, push `deploy` and the branch, rebuild the test build, and tell
  the user what to test.
- A fix found while testing goes on a new branch (or the same branch) and is merged into `deploy` again.
- When the user says the batch in `deploy` is tested (usually 3–5 branches), merge `deploy` into `main`
  (pull request `deploy` → `main`). Only on the user's go; never on your own. Afterwards `main` and `deploy` are the
  same.

## Checks before merging into `deploy`

- server: `cd server && node test/smoke.mjs` (starts its own haiku test sessions in `.sandbox/`, removes them after)
- web: `cd web && npm run build && npm run smoke`
- app: `cd app && ./build.sh`, then `build/Real.app/Contents/MacOS/Real --self-test`

For a bug, add a check that fails before the fix. In the web smoke test, type with `page.keyboard`, not `page.fill`,
when the bug is about keys or focus.

Tests never stop, resume, attach to or type into the user's own Claude sessions. Demo videos and screenshots in the
repo use fixture data only (`?fixtures=1`).

Design and API: `SPEC.md` (server), `APP.md` (native app), `demo/README.md` (video guide).
