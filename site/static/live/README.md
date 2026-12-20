# The home page's live windows: a built copy of Real's web UI

Made by `site/tools/live-app.mjs`; do not edit these files by hand.

- **web/ from:** commit `0dd4fcdc915f2edbad348dc29b43c3950fbed8b1`, branch `exp/site-pattern-break`
- **site/src/home/stage/ and site/tools/live-app.mjs from:** the commit that last changed this folder
- **Built on:** 2026-12-15

It is a copy because GitHub builds the site without `web/node_modules`, and because the page shows Board and Proactive,
which `main` does not have yet. That branch also carries the sample world the page uses (boards, the shared journal,
moments to answer; no Antigravity and no Wall, which the page does not name).

## After the release that has Board and Proactive

1. Bring the sample world (`web/src/fixtures.js` of the branch above) into `main` through its own pull request.
2. In a checkout of `main` with `web/node_modules`: `node site/tools/live-app.mjs`, then `node site/build.mjs`,
   `node site/tools/home-media.mjs` (the pictures) and `node site/tools/home-check.mjs <url>`.
3. Set `nextVersion` to `false` in `site/site.config.json`: every "In the next version" goes.
