# Real: notes for Claude

How we work (branches, checks, coding patterns, no personal data) is in AGENTS.md, shared by every agent:

@AGENTS.md

## In the owner's sessions

- After merging into `deploy`, rebuild the test build (`app/build.sh install` in `real-deploy`) and tell the user
  what to test.
- Every feature or fix: a branch from `main`, its pull request into `main` (left open, label `on-deploy`) and a merge
  into `deploy` for the test build. After the owner tests it, the pull request is merged into `main`, kept in work
  (`hold`) or closed — only on the user's go, never on your own. `deploy` is never merged into `main`.
- Releases happen only on the user's go.
- Notes about this machine, its Spaces or data go to `CLAUDE.local.md` (ignored by git), never into this file.
