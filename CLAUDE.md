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
