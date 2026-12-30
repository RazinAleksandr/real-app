# Real website

A static website: the home page (`/` English, `/ru/` Russian) and, in both languages, Real for iPhone
(`/iphone/`), the Privacy Policy (`/privacy/`) and Support (`/support/`). In Chinese: one page about Real (`/zh/`,
`src/pages/home-zh.zh.html`), which hreflang names as the home page's Chinese version. In English only: use cases (`/use-cases/`,
one page per question people ask), the comparison (`/compare/`) and the blog (`/blog/`). It is plain HTML, CSS and a little JS, with no framework
and no web fonts. Every fact is in the HTML text itself, so search engines and AI search can read it.

```sh
node site/build.mjs           # → site/dist/ (no dependencies)
node site/tools/serve.mjs     # preview at http://127.0.0.1:47830/ (the same path as on GitHub Pages)
node site/tools/home-check.mjs http://127.0.0.1:47830/ [chromium|webkit]   # the home page in a browser, as a visitor uses it
node site/tools/home-media.mjs   # re-make the home page's pictures and og.png (after a build; then build again)
node site/tools/live-app.mjs     # re-make the live windows' copy of the app, static/live/ (see its README)
node site/tools/make-media.mjs --only shots,phone,icons   # the other pages' pictures, the icons, the READMEs' cards
node site/tools/make-media.mjs --only iphone   # the iPhone page's screens, from ios/AppStore/screenshots.mjs (raw/)
```

The tools need Playwright: `web/node_modules`, or the checkout named in `PLAYWRIGHT_FROM` (its `web/` folder). All the
data in the pictures and the windows is made up.

| Path | What |
|---|---|
| `src/home/` | The home page: one day along an agent's thread. `index.html` has both languages in place (two texts in double brackets); `home.*` the windows that answer (09:20, 13:10, the notes), `world.*` the first screen and its thread, `day.*` the scroll agent, the board and Proactive, `phone.*` the phone's own composition. The build joins them into `css/home.css` and `js/home.js`. `stage/` is the page inside the live windows, built by `tools/live-app.mjs`. |
| `src/home/newyear.*` | A little New Year on the home page: snow behind the first screen (not on a narrow page), lights on the thread, a line at the foot. It shows from 20 December 2026 through 7 January 2027 by the visitor's date and then takes itself away. `newYear` in `site.config.json` turns it off (`false`: it is not in the build at all). |
| `src/bar.html`, `foot.html`, `frame.css`, `frame.js` | Every page's bar, menu, footer and the question about analytics. |
| `src/layout.html` | The other pages' frame. They follow the system's light or dark look; the home page is dark. |
| `src/iphone.html` | Real for iPhone, in the app's order: Spaces → projects → chat → Map → AJournal → pairing → privacy. `{{phone <screen> <alt key>}}` is a phone with `media/iphone-<screen>-*.webp`. |
| `src/pages/<page>.<lang>.html` | The Privacy Policy and Support, one file per language (long prose is easier to keep as HTML). The policy is written from the code it links to: change both together, and `POLICY_DATE` in `build.mjs`. The English-only pages (`use-cases`, `uc-*`, `compare`, `blog`, `blog-*`) are here too, with `langs: ['en']` in `build.mjs` `PAGES`; their titles and descriptions are in `i18n.mjs` (en). A page's `updated` in `PAGES` is the date in the sitemap and in `{{updatedOn}}`: change it with the text. `{{href use-cases/many-sessions/}}` links to another page and fails the build if it does not exist. A page that moves keeps its old address as a redirect: add it to `REDIRECTS` in `build.mjs` (a stub with the canonical link and an immediate refresh; GitHub Pages can't send a 301). Facts on these pages come from the guide, the README and git; the comparison's from each product's own pages, linked under its table, with the date it was checked. |
| `../llms.txt` | A copy of the site's `llms.txt`, written by the build, for tools that read the repository (GitMCP, an agent that cloned it). Commit it with the change that made it differ. |
| `src/i18n.mjs` | The other visible words, in EN and RU: titles, the questions, the iPhone page, `llms.txt`. |
| `static/live/` | The live windows: a built copy of Real's web UI with sample data, because GitHub builds the site without `web/node_modules`. Its README says which commit it is from and how to make it again after a release. |
| `static/` | CSS, JS, media, icons and `og.png`, copied to `dist/` as they are. |
| `site.config.json` | `siteUrl` (absolute, ends with `/`), `repoUrl` (the source code: bar, facts, footer, FAQ), `downloadUrl` (Real.dmg; empty shows "Coming soon"), `downloadUrlWindows` (Real-Setup.exe: the first button on Windows, the second elsewhere; empty = Mac only), `downloadLink` (`https://dl.real-agents.dev/`, the counting link in [`dl/`](../dl/README.md): the download buttons go to `<downloadLink>mac?src=hero` or `windows?src=end`, which counts the click and redirects to the two files above; empty = straight to GitHub. The JSON-LD keeps the GitHub addresses), `cfBeaconToken` (Cloudflare Web Analytics: the cookieless beacon on every page, no consent needed; empty = none), `nextVersion` (true while Board and Proactive are on the page but not in the release: each says "In the next version", and the description leaves them out; set it to false on the day they ship), `downloadCounter` (true shows the real number of Real.dmg downloads from GitHub Releases in the grey line under the first buttons; false = off), `downloadsMin` (it shows from this many), `googleVerification` (the Search Console HTML-tag token), `gaMeasurementId` (Google Analytics 4, `G-…`; empty = no analytics. Strict consent: gtag.js loads only after Allow in the banner; events `download_click` (with `file`: Real.dmg or Real-Setup.exe), `demo_open`, `demo_complete`, `source_click`, `iphone_store_click`). Your own visits: open any page with `?me` once in each browser (localStorage `real-me`; `?me=0` undoes it): that browser then loads neither the beacon nor Google Analytics, and its download links carry `me=1`, which the counter skips), `iosBetaUrl` (a TestFlight public link: the iPhone page shows "Join the TestFlight beta", and the home page's first buttons get "iPhone beta"), `iosAppUrl` (the App Store page: Apple's badge instead), `supportEmail` (empty = the author's address). With neither iOS link the page says "Coming soon to the App Store". |
| `tools/` | `home-media.mjs` and `make-media.mjs` take the pictures, `live-app.mjs` builds `static/live/`, `home-check.mjs` checks the home page. Commit what they write. |

The build also writes `sitemap.xml` (with hreflang), `llms.txt`, `404.html` and the redirects. The video guide's files
are copied from `web/public/demo/`, so the repo keeps only one copy.

## The home page

- **On a computer** the windows are Real itself: `static/live/` in an iframe over its picture. A window loads when it
  comes near the screen; until then, without JavaScript, and in the text-only version the picture stands in its place.
  `home-media.mjs` takes each picture from the same window in the same state, so nothing jumps when they change places.
- **On a phone** the page is shorter and has its own order: one window with the Map, the board, AJournal and Proactive
  in turn (pictures, no iframe), then an answer to an agent on the real iPhone app's screens, and one readable picture
  per scene. The main button sends the link to a computer (Share, or Copy). Text follows the visitor's text size.
  `.ph` is shown on a phone only, `.wd` everywhere else.
- **What is not in the release** is marked with `{{next}}`. Check `CHANGELOG.md` and the code of `main` before adding
  something new to the page.
- The iPhone app's screens come from a Simulator with the same sample chats: `home-media.mjs --iphone <folder>`.

## Links from posts

A post links to the site with its platform: `https://real-agents.dev/?from=reddit`. The page adds the word to its download
buttons, to its links to other pages and to the link a phone sends to a computer, so the download counter knows the
platform without a cookie or browser storage. The words and what is counted: [`dl/README.md`](../dl/README.md).

## The video button

It opens `media/clip.mp4` (poster `clip.webp`), the same on every size and in both languages. These two files are not
in `main`: they are the only content of the branch `site-media`, and `pages.yml` fetches them before the build. With no
branch or no file the build goes on and the button opens the 40-second guide, with its own length in the label
(`clipSeconds` and `guideSeconds` in `site.config.json`). To take the clip away, delete the branch and run the `pages`
workflow again. To see it locally: `git fetch origin site-media`, then
`git show FETCH_HEAD:site/static/media/clip.mp4 > site/static/media/clip.mp4`, and the same for `clip.webp`; git ignores
both. The guide stays at `media/guide-<lang>.mp4`, where the READMEs link to it.

## Other media

- The iPhone page: the native app's screens (`iphone-<screen>-390/780.webp`: pair, home, space, chat, terminal, map,
  journal, notes) from the iOS simulator with the fixture world (`node ios/AppStore/screenshots.mjs`, its `raw/`
  folder), status bar included; the phone frame is CSS. `mac-remote.webp` is the Mac's Remote panel.
- `space.mp4`, `home/keys-route.mp4` (⌥Space) and the pictures `space`, `palette` and `map` are cut from the captionless guide
  (`node demo/record.mjs --lang en --clean`); `account.webp` is a screenshot.
- `hero-2880.webp` and `phone-chat.webp` make `social-preview.png`, the repository's picture on GitHub.

## The App Store badge

Once the app is in the App Store, set `iosAppUrl` and put Apple's official "Download on the App Store" badges, black,
as `static/badges/app-store-en.svg` and `app-store-ru.svg` (from Apple's App Store marketing tools, unchanged, as the
App Store Marketing Guidelines ask). The build refuses an `iosAppUrl` without them.

## Checks

Lighthouse 12, run locally:

| | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| Desktop | 100 | 100 | 100 | 100 |
| Mobile | 96 | 100 | 100 | 100 |

Mobile: LCP 2.9 s, CLS 0, TBT 0 ms (the home page in English; in Russian 95). The other pages have 100 everywhere. The
server must send gzip, as GitHub Pages does. After changes, serve `site/dist` and run
`npx lighthouse@12 http://127.0.0.1:8080/ --only-categories=performance,seo,accessibility,best-practices`.
