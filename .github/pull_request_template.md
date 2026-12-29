## What changes

<!-- For the user first: what they see or can do now. Then anything a reviewer should know. -->

<!-- The screens of one phone app changed and not the other's? Add a line: "Android: why not" or "iPhone: why not" (AGENTS.md). -->

## Checks

CI runs the server units, the web smoke test and the relay smoke test (`checks`), and the privacy scan. These run on
a Mac, before this pull request (see AGENTS.md); write the counts:

- [ ] server smoke: `cd server && node test/smoke.mjs` → __/__, live agent: claude / codex
- [ ] app: `cd app && ./build.sh`, then `Real --self-test` → __/__
- [ ] a bug has a check that fails before the fix
- [ ] docs updated (SPEC.md, APP.md, docs/guide.md, READMEs), or nothing to update

## Screenshots

<!-- A phone screen: both phones side by side. -->
<!-- UI changes: the fixture world (?fixtures=1), dark and light. Never real data. -->
