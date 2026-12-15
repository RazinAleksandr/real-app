# Real website

A static website: the landing page (`/` English, `/ru/` Russian) and, in both languages, Real for iPhone
(`/iphone/`), the Privacy Policy (`/privacy/`) and Support (`/support/`). In English only: use cases (`/use-cases/`,
one page per question people ask), the comparison (`/compare/`) and the blog (`/blog/`). It is plain HTML, CSS and a little JS, with no framework
and no web fonts. Every fact is in the HTML text itself, so search engines and AI search can read it.

```sh
node site/build.mjs           # → site/dist/ (no dependencies)
node site/tools/serve.mjs     # preview at http://127.0.0.1:47830/real-app/ (the same path as on GitHub Pages)
node site/tools/make-media.mjs [--record]   # re-make the clips, screenshots, icons and og.png (fake data only)
node site/tools/make-media.mjs --only phone,icons --web ../real-deploy/web   # some parts, from another checkout's web build
node site/tools/make-media.mjs --only iphone   # the iPhone app's screens, from ios/AppStore/screenshots.mjs (raw/)
node site/tools/make-media.mjs --only ajournal # AJournal on the Mac, beside the Map (the ?fixtures=1 world, which has notes)
```

| Path | What |
|---|---|
| `src/page.html` | The landing page, in the product's order: hero → Space, project, chat → the Space's desktop → a chat's session → ⌥Space → Map → AJournal → iPhone → details → FAQ. `{{key}}` placeholders are filled from `src/i18n.mjs`, `{{>foot}}` is `src/foot.html`. |
| `src/layout.html` | The other pages' frame (nav, footer). They follow the system's light or dark look; the landing page is dark. |
| `src/iphone.html` | Real for iPhone, in the app's order: Spaces → projects → chat → Map → AJournal → pairing → privacy. `{{phone <screen> <alt key>}}` is a phone with `media/iphone-<screen>-*.webp`. |
| `src/pages/<page>.<lang>.html` | The Privacy Policy and Support, one file per language (long prose is easier to keep as HTML). The policy is written from the code it links to: change both together, and `POLICY_DATE` in `build.mjs`. The English-only pages (`use-cases`, `uc-*`, `compare`, `blog`, `blog-*`) are here too, with `langs: ['en']` in `build.mjs` `PAGES`; their titles and descriptions are in `i18n.mjs` (en). `{{href use-cases/many-sessions/}}` links to another page and fails the build if it does not exist. A page that moves keeps its old address as a redirect: add it to `REDIRECTS` in `build.mjs` (a stub with the canonical link and an immediate refresh; GitHub Pages can't send a 301). Facts on these pages come from the guide, the README and git; the comparison's from each product's own pages, linked under its table, with the date it was checked. |
| `../llms.txt` | A copy of the site's `llms.txt`, written by the build, for tools that read the repository (GitMCP, an agent that cloned it). Commit it with the change that made it differ. |
| `src/i18n.mjs` | Every other visible word, in EN and RU. |
| `src/lab/` | Real Lab, an experiment (branch `exp/site-pattern-break`, not for `main`): `/lab/` is a product page whose pictures are Real itself. On the first screen the web UI runs live on sample data twice, as the window and as a phone's browser in front of it; further down it runs as a Mac beside a terminal and the iPhone app. Answer `dark-mode` on any of them and the whole page follows: needs you, working, done. `tools/lab-app.mjs` builds the embed into `lab/app/`, `tools/lab-posters.mjs` takes its posters into `static/media/lab/` (the `ios-*` ones are the iPhone app's debug build with the same sample chat, dark). Every fact is text in the HTML; `noindex`, not linked, not in the sitemap |
| `static/` | CSS, JS, media, icons and `og.png`, copied to `dist/` as they are. |
| `site.config.json` | `siteUrl` (absolute, ends with `/`), `repoUrl` (the source code: nav, hero, end, footer, FAQ), `downloadUrl` (Real.dmg; empty shows "Coming soon"), `downloadUrlWindows` (Real-Setup.exe: the hero's main button on Windows, and "Also for Windows" under it elsewhere; empty = Mac only), `downloadCounter` (true shows the real number of Real.dmg downloads from GitHub Releases as the first item of the grey line under the hero; false = off), `downloadsMin` (it shows from this many), `googleVerification` (the Search Console HTML-tag token), `gaMeasurementId` (Google Analytics 4, `G-…`; empty = no analytics. Strict consent: gtag.js loads only after Allow in the banner; events `download_click` (with `file`: Real.dmg or Real-Setup.exe), `demo_open`, `demo_complete`, `source_click`, `iphone_store_click`), `iosBetaUrl` (a TestFlight public link: the iPhone page shows "Join the TestFlight beta"), `iosAppUrl` (the App Store page: Apple's badge instead), `supportEmail` (empty = the author's address). With neither iOS link the page says "Coming soon to the App Store". |
| `tools/make-media.mjs` | Builds `static/media/*` from the real UI in fixtures mode. Commit what it writes. |

The build also writes `sitemap.xml` (with hreflang), `llms.txt` and `404.html`. The Space → Project → Chat columns
(`#model`) are HTML that `build.mjs` makes from `WORLD`, the fixture world of the screenshots; CSS plays them in a 15 s
loop while they are on screen. The video guide's files are copied
from `web/public/demo/`, so the repo keeps only one copy.

## Media

All pictures come from the real UI with fake data (`?fixtures=1&demo=simple`):
- The four feature clips are cut from the captionless guide (`node demo/record.mjs --lang en --clean`), from the mock
  Mac screen at 1280×800. Each is H.264, has no audio, and is 70–400 KB.
- The hero is the whole window with the Map, at 720, 1440 and 2880 px. `media/hero.json` holds the positions of the
  working and waiting status dots; the page pulses a halo over each.
- The account dialog is a screenshot.
- Remote: the Mac's Remote panel with Use from anywhere on (`mac-remote.webp`), and the native iPhone app's screens
  (`iphone-<screen>-390/780.webp`: pair, home, space, chat, terminal, map, journal, notes). They come from the iOS
  simulator with the fixture world (`node ios/AppStore/screenshots.mjs`, its `raw/` folder), status bar included; the
  phone frame is CSS. The `#remote` section plays pair → home → chat → terminal → notes in a 16 s loop, in step with
  the four steps beside it, only while it is on screen (a still chat frame with reduced motion); the hero phone
  switches between the chat and its terminal. The iPhone page uses all eight.
- The web app's phone screens (`phone-chat`, `phone-answered`, `phone-terminal`, 390×844 @3x) are for the READMEs.

## The App Store badge

Once the app is in the App Store, set `iosAppUrl` and put Apple's official "Download on the App Store" badges, black,
as `static/badges/app-store-en.svg` and `app-store-ru.svg` (from Apple's App Store marketing tools, unchanged, as the
App Store Marketing Guidelines ask). The build refuses an `iosAppUrl` without them.

## Checks

Lighthouse 12, run locally:

| | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| Desktop | 100 | 100 | 100 | 100 |
| Mobile | 99 | 100 | 100 | 100 |

Mobile: LCP 2.0 s, CLS 0, TBT 0 ms. After changes, run
`npx lighthouse@12 http://127.0.0.1:47830/real-app/ --only-categories=performance,seo,accessibility,best-practices`.
