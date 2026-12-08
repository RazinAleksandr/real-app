# Real for iPhone in the App Store

Everything the App Store Connect page needs, in one place. The texts are in `metadata/<locale>/` (English is the
primary language, Russian a localization), one file per field, in the folder layout `fastlane deliver` and the
App Store Connect API use. The screenshots are made by `screenshots.mjs` and are not kept in the repository.

| Field | Limit | File |
|---|---|---|
| Name | 30 | `name.txt` |
| Subtitle | 30 | `subtitle.txt` |
| Promotional text | 170 | `promotional_text.txt` |
| Description | 4000 | `description.txt` |
| Keywords | 100, commas, no spaces after them | `keywords.txt` |
| What's New | 4000 | `release_notes.txt` (from version 1.0.1 on; the first version has none) |

`node ios/AppStore/check.mjs` checks the limits. `node ios/AppStore/asc.mjs listing` and `screenshots` put the texts, the
answers below and the screenshots on the App Store Connect page through its API (`.claude/skills/ios-release`, step 6);
App Privacy is set on the website (the API cannot).

The name in the App Store is **Real: Agent Spaces**: App Store Connect had "Real" taken when the app was created
(2026-12-08), and "Real Agents" is a game's. Under the icon the app is still "Real". The name can change with any later
version. The journal is called AJournal everywhere (the agents'
journal), as in the Mac app.

The texts say "AI agents" and "your computer": agents do research, documents and specs as well as code, and the
phone app is not tied to the Mac (only "What you need" names it, as it is today). Plain words, no slogans.

Names, keywords and the subtitle carry no other company's trademark (Guideline 2.3.7 and 5.2.1): Claude Code and
Codex are named only in the description, as what Real works with.

## App information

- **Category**: Developer Tools; secondary: Productivity.
- **Privacy Policy URL**: https://razinaleksandr.github.io/real-app/privacy/
- **Support URL**: https://razinaleksandr.github.io/real-app/support/
- **Marketing URL**: https://razinaleksandr.github.io/real-app/iphone/
- **Copyright**: `2026 <the seller's name>` (the account the app is published from).
- **Price**: Free. No in-app purchases.
- **Content rights**: the app shows no third-party content. Answer "No".

## App Privacy: "Data Not Collected"

Answer **No, we do not collect data from this app**. Why it is true (check again when the code changes):

- The app has no analytics, crash reporting or advertising SDK. Its one dependency is SwiftTerm, a terminal view
  with no networking.
- It talks only to the Mac it is paired with. Every message goes through the relay end-to-end encrypted
  (Noise NK). The relay (`relay/src/worker.js`) passes the bytes in real time. It stores nothing, logs nothing
  (`observability` is off in `relay/wrangler.jsonc`) and cannot read them. Apple counts data as collected only when
  it is kept longer than needed to serve the request in real time.
- Notes, photos and voice memos go to the user's own Mac, not to us.
- `PrivacyInfo.xcprivacy` says the same: no tracking, no collected data types.

## Age rating

Answer **None** or **No** to every question: no violence, no mature or suggestive themes, no gambling, no
contests, no unrestricted web access (links open in Safari), no messaging between users, no user-generated content
shared with others, no advertising. The expected rating is **4+**.

If the questionnaire asks about AI-generated content or chatbots: the app shows the output of coding agents that run
on the user's own Mac, under the user's own Claude or Codex account. It has no chatbot of its own.

## Export compliance (encryption)

`ITSAppUsesNonExemptEncryption` is `false` in `project.yml`, so App Store Connect asks nothing per build.

The app encrypts its traffic to the Mac with the Noise protocol: X25519, ChaCha20-Poly1305 and SHA-256, all from
Apple's CryptoKit. That is standard encryption provided by the operating system; the app implements no algorithm of
its own and no proprietary one. In App Store Connect → App Information → App Encryption Documentation, the matching
answer is "None of the algorithms mentioned above" (the app only uses encryption in Apple's operating system), which
needs no documents.

## App Review information

- **Sign-in required**: No. There is no account.
- **Contact**: the seller's name, phone and e-mail (App Store Connect only; not shown to users).
- **Notes**: `review_notes.txt` (English). Replace `PAIRING_VIDEO_URL` with the pairing video's link first.
- **Attachment**: the pairing video, if App Review asks for one.

## Screenshots

`node ios/AppStore/screenshots.mjs` builds a debug build, takes the screens from the fixture world in the iPhone 17
Pro Max simulator (6.9", 1320 × 2868) and puts a caption over each. Output goes to `~/.config/real/appstore/` (or
`--out <dir>`), outside the repository. Upload the PNG files in their numbered order; App Store Connect scales them
down for the smaller iPhones.

The nine screens go in the order the best product pages use (research of 2026-12-08: ChatGPT, Claude, Linear and
the agent apps on the phone): what Real does for you first, then acting on it, the details, and setting up last. The
Spaces home ("The chats waiting for you come first"), a question answered with one tap, the terminal, a photo for a
chat, the Map, a Space, AJournal, a note with photos, and pairing. The first three show in search results, so they
carry the app on their own. Each caption is a headline of a few words and one plain line; neither names another
company. The page is the website's dark (`#0a0b0e`, text `#f2f4f7`, the line `#9aa3ae`), the captions left-aligned
like the site's headings, the screen in dark appearance, large, in a thin outline that runs off the bottom. Debug-only
launch arguments drive each screen (`ios/README.md`); the status bar reads 9:41 with full signal and battery.

## App preview

`node ios/AppStore/preview.mjs` records the app preview (about 21 s, 886 × 1920, H.264 at 30 fps, a silent stereo
track): the demo in the simulator playing five scenes by itself through debug launch arguments (`-RealAuto`,
`-RealAutoAnswer`, `-RealMapAfter`; `ios/README.md`), joined with short cross-fades. The Spaces home, a question
answered with a tap, two photos and a message sent to a chat's terminal, the Map zooming into a Space, and AJournal's
entries. Only the app's own screen, as Apple asks. `node ios/AppStore/asc.mjs preview` uploads it for both languages.

## Header artwork

`node ios/AppStore/artwork.mjs --screen <a dark screen of the Map>` draws the product page header and search result
image of iOS 27 (App Store Connect → the version → Header): one universal 5244 × 2950 PNG. The phone with the Map sits
in Apple's safe area (1402 × 962 at 1921, 660), and around it the Map goes on to the edges as Spaces, projects and
chats in their status colours. No words, so one picture serves every language. Upload it on the website.

## Pairing video

`PATH=/usr/bin:$PATH node ios/AppStore/pairing-video.mjs` records the pairing for App Review
(`site/static/media/iphone-pairing.mp4`, linked from `review_notes.txt` and the iPhone page): a scratch Mac server
with a sample "Acme" Space on the left turns on Use from anywhere, and the iPhone simulator on the right pairs through
the local relay, lists the Space and opens a chat's terminal. Everything is a stand-in, as in `RealKit/scripts/e2e.mjs`,
down to the Mac's name. Make it again when pairing or the first screens change.
