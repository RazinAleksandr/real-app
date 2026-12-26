# The home page's live windows: a built copy of Real's web UI

Made by `site/tools/live-app.mjs`; do not edit these files by hand.

- **web/ from:** commit `33ea5f5f81915ee000b1972cae20e9c9447d7edd`, branch `exp/site-sample-world`
- **site/src/home/stage/ and site/tools/live-app.mjs from:** the commit that last changed this folder
- **Built on:** 2026-12-25

It is a copy because GitHub builds the site without `web/node_modules`. The branch above is `main`'s web UI plus the
sample world the page uses in `web/src/fixtures.js` (`?demo=simple`: a journal, a board per Space, moments to answer, a
reply for every task), which `main` does not have.

## After a release that changes what the windows show

1. In a checkout of that branch, merge `main` and push. (Or bring the sample world into `main` through its own pull
   request, and build from `main`.)
2. `LIVE_FROM='<sha> (<branch>)' node site/tools/live-app.mjs --web <that checkout>/web`, then
   `node site/build.mjs`, `node site/tools/home-media.mjs` (the pictures), `node site/build.mjs` again and
   `node site/tools/home-check.mjs <url>`.
