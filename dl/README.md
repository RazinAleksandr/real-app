# Real's download link

`https://dl.real-agents.dev/mac` and `/windows` (also `/Real.dmg` and `/Real-Setup.exe`) count a download and
redirect (302) to `releases/latest/download/Real.dmg` or `Real-Setup.exe` on GitHub. The website's download buttons and
the READMEs link here with `?src=` saying where the link was (`hero`, `end`, `nav`, `footer`, `page`, `readme`; any
other value is kept as `other`, none as `direct`), and with `?from=` when the platform the person came from is known.

It is a Cloudflare Worker (`src/worker.js`) with one D1 table (`schema.sql`). A counted click is one row: the UTC
day, the file, `src` with the platform, the country, and a visitor id, the first 16 hex digits of SHA-256(IP, user agent, day, secret).
The id is new every day and the IP and user agent are never stored. Known robots (crawlers, link previews, scripts, no
user agent) are counted with `src` = `bot`. Not counted: `?me=1` (the site adds it in the owner's browser, see
site/README.md) and `HEAD`. A failed write never holds up the redirect.

The apps' updaters download `Real-update.dmg` and `Real-update.exe` straight from GitHub, so updates are not counted
here, and GitHub's own count of `Real.dmg` and `Real-Setup.exe` is new installs.

## Where people come from

A post links to the website with the platform's word: `https://real-agents.dev/?from=reddit` (any page, any language).
The page passes the word on to its download buttons and its links to other pages, so it is only in the addresses:
no cookie, nothing stored in the browser. The click is then kept as `hero:reddit`. A link straight to the file is
`https://dl.real-agents.dev/mac?from=reddit` (kept as `direct:reddit`). The words are in `src/sources.js`, the only list:
`x`, `linkedin`, `reddit`, `hn`, `habr`, `v2ex`, `juejin`, `hellogithub`, `ruanyf`, `producthunt`; another word is `other`.

The word is lost when a person opens the site again by its plain address or has JavaScript off. A link to GitHub can't
carry it: downloads from the README are `readme`, whoever sent the person there, and files taken from the Releases page
or with Homebrew do not pass through here. GitHub's own Insights → Traffic shows the referring sites of the repository's
visitors (14 days, the largest ones), not who downloaded.

## People, unclear, bots

`npm run stats` puts each visitor of a day in one group, by the first line that fits (`src/groups.js`):

1. **bots**: a known robot, or one visitor who took both the Mac and the Windows file that day.
2. **people**: came from a platform (`?from=`).
3. **unclear**: that day, from the same country, the site's buttons were pressed for both files (presses with a platform
   aside). Robots that change their address look like this, and so do several real people.
4. **people**: everyone else.

It is an estimate: the truth is between people and people + unclear. The more visitors a country has in a day, the more
of its untagged people are unclear, so compare platforms by their tagged people. Rows are never changed or deleted: the
groups are worked out when they are read, also for old rows. Known robots are in the table since this rule, not before.

```sh
npm test             # the Worker and the groups, on a stand-in D1
npm run stats        # last 30 days, visitors per day and per source: people, unclear, bots (wrangler signed in)
npm run deploy       # wrangler deploy, with the custom domain dl.real-agents.dev
```

Set up once (done): `wrangler d1 create real-dl` (its id is in `wrangler.jsonc`), `npm run db:init`, and the secret
`openssl rand -hex 32 | wrangler secret put VISITOR_SECRET`. Deploying it is the owner's, like the relay.
