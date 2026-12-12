# Real: notes for Claude

How we work (branches, checks, coding patterns, no personal data) is in AGENTS.md, shared by every agent:

@AGENTS.md

## In the owner's sessions

- After merging into `deploy`, rebuild the test build (`app/build.sh install` in `real-deploy`) and tell the user
  what to test.
- Merging a pull request into `main` (each change has its own; `deploy` is never merged into `main`) and releases
  happen only on the user's go, never on your own.
- Notes about this machine, its Spaces or data go to `CLAUDE.local.md` (ignored by git), never into this file.
