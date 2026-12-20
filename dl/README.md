# Real's download link

`https://dl.real-agents.dev/mac` and `/windows` (also `/Real.dmg` and `/Real-Setup.exe`) count a download and
redirect (302) to `releases/latest/download/Real.dmg` or `Real-Setup.exe` on GitHub. The website's download buttons and
the READMEs link here with `?src=` saying where the link was (`hero`, `end`, `nav`, `footer`, `page`, `readme`; any
other value is kept as `other`, none as `direct`).

It is a Cloudflare Worker (`src/worker.js`) with one D1 table (`schema.sql`). A counted click is one row: the UTC
day, the file, `src`, the country, and a visitor id, the first 16 hex digits of SHA-256(IP, user agent, day, secret).
The id is new every day and the IP and user agent are never stored. Not counted: `?me=1` (the site adds it in the
owner's browser, see site/README.md), `HEAD`, crawlers and link previews. A failed write never holds up the redirect.

The apps' updaters download `Real-update.dmg` and `Real-update.exe` straight from GitHub, so updates are not counted
here, and GitHub's own count of `Real.dmg` and `Real-Setup.exe` is new installs.

```sh
npm run stats        # last 30 days, per day and file: clicks and distinct visitors (wrangler signed in)
npm run deploy       # wrangler deploy, with the custom domain dl.real-agents.dev
```

Set up once (done): `wrangler d1 create real-dl` (its id is in `wrangler.jsonc`), `npm run db:init`, and the secret
`openssl rand -hex 32 | wrangler secret put VISITOR_SECRET`. Deploying it is the owner's, like the relay.
