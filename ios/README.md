# Real for iPhone

The native iOS app: your Mac's Spaces, chats, Map and AJournal (the agents' journal), through the Real relay
(`relay/`), end-to-end encrypted. Free, no account, no data collected. Web page: <https://real-agents.dev/iphone/>.
SwiftUI, iOS 26+, Liquid Glass on the navigation and the composer only; the content stays plain.

- **Pair**: scan the QR code of **+ → Connect Phone…** on the Mac (or `orbit pair` on a server), or tap Paste Link
  with the pairing link copied. The phone gets its own device token, kept in the Keychain; Remove next to the QR on
  the Mac cuts it off. More computers: the gear at the top right → Computers → Add Computer….
- **Spaces** (home): every live chat by state (Needs you, Working, Open), the five that slept last (Recent), then
  your Spaces; chips narrow the lists to one Space (remembered). A Space shows its projects
  by name (General last); in each, pinned chats on top, then the newest, and the ones asleep for over two days behind
  "Show N older" with all but the first few; a tap on a project's name folds it (remembered), **+** at its end starts a
  chat in it. **+** at Spaces on the home: New Space (the folder
  follows the name; suggestions from chats outside the Spaces; `POST /api/spaces`); **+** at Projects in a Space: New
  project (`POST /api/spaces/:id/projects`), which then stands open; projects without chats come
  after the others, folded. Swipe a chat to pin or archive it. The order holds
  still while a finger is on the list (`ChatOrder` in RealKit has the rules, shared with the web phone page). Live through the Mac's events stream.
  A Space's last list, **Archived**, unfolds its archived chats; a chat's menu has Unarchive. Under it, **Closed to other Spaces**: the switch
  of the Mac's Space Settings (`PATCH /api/spaces/:id`; a Mac without it shows none).
- **New chat**: **+** at a project, or the pencil on Spaces and a Space: the message first; the
  title is the Space and project; over the keyboard the agent with its account (Claude Code, Codex, Antigravity, Qwen
  Code, Kimi Code, OpenCode, as the computer has them), the folder (main copy, project, Space, or a worktree from a
  list with a search) and Start; a name and the permissions under "…"; what is not started stays as a draft. `POST /api/agents`, as the Mac's New chat.
- **A chat**: **Terminal** (the default, as on the Mac: the session's own screen, SwiftTerm over the Mac's `/ws/term`;
  tap it to type, with Esc, Ctrl and the arrows above the keyboard) or **Chat** (the transcript: Markdown, tool steps
  folded, a question's options as one-tap answers; the files a message names are links, a tap shows the file read-only:
  Markdown rendered or raw, code at its line, Quick Look for the rest); the app remembers which. Under both, a composer that types into
  the session on the Mac, a row of the keys a phone keyboard lacks (Esc, arrows, Enter, Tab, Ctrl-C; one tap each,
  and one that hides the keyboard), "/" for the chat's commands
  and skills, photos and files (**+**: each goes to the Mac as it is picked; send pastes their paths, which Claude Code and
  Codex attach or read), and Notes: an AJournal note of the chat's project attached to the message as its file, as the
  Mac's Add to chat does, and shown as a chip once sent (nothing is sent until you tap send). A chat that isn't running shows Resume in place of its terminal.
- **AJournal**: your Spaces and their projects with notes: Insights in a line, the reminders that came, a row of every
  Space, then a card per Space with its projects (their newest photo, last note and count), in the Spaces tab's order.
  A project or a Space opens as its notes in cards, by month; search looks in all of them; the round + writes one.
  A note has its title and text, then its pictures, recordings and files; **Attach** adds a photo, a file or a voice
  recording, the mic records in the note. The Mac transcribes a recording,
  and a recording with several ideas offers them in the note: **Split into N Notes** (each with its part of the audio)
  or **Keep One Note**. A note written while the Mac is away waits on the phone and goes to the Mac, with the time it
  was written, when the Mac is back.
- **Remind Me** (the clock in a note): the note comes back in Needs you on the home and first in AJournal, with a
  notification on the phone (scheduled here, so it comes even while the Mac is away). **Later** and **Done** on the
  notification change it on the Mac.
- **Remember This…** on a Chat message: a new note in the chat's project with the words as a quote (**Open Chat** goes
  back to them). **Add to Chat…** in a note's menu: pick a chat and the note is attached to its message there; a new
  chat gets it in its first message. A note opened from a chat (Remember This, or touch and hold in the chat's
  **Notes**) has **Add to This Chat** first. Nothing is sent until you send. Remember This, Remind Me and Add to Chat
  are on hold: off unless the Mac has `"features": {"journalActions": true}` in `~/.config/orbit/config.json`.
- **Map**: the Map of the Mac app: Spaces as regions, projects as blocks, chats as chips; tap to zoom, a lead's mark for its team (and Team as a list), a chat for its
  card.
- **Go to Chat**: a tap on a chat's title (⌘K): back to the chat before, its project's other chats, Needs you, the
  chats opened last; typing searches Space, project and chat names together, then prompts and replies. **Next** next
  to Terminal | Chat opens the chat waiting longest; Back and the edge swipe go to the chat before.
- **Search**: the same lists as Go to Chat.
- **Demo**: "Try the Demo" on the pairing screen opens the fixture world (Northwind, Research, Personal) in any build,
  for people without a Mac and for App Review. Messages, answers, pins and notes change only what is on screen; the
  demo's AJournal is kept in memory, so nothing written there reaches a Mac later. A pairing on the iPhone stays in
  the Keychain and comes back when the demo ends.
- **Permission to send** (`Consent.swift`, `RealKit/Consent.swift`): before the first thing you write, pick or record
  leaves the iPhone, *Send to AI Services?* says what is sent and where it goes. Allow goes on with it, Not Now keeps it
  here; reading, pairing and notifications don't ask. `RelayClient.send`, the one way out, holds back every call that is
  not on `AISharing`'s list of harmless ones, so add a new harmless call there, and call `model.sending { … }` or
  `maySend()` where the user sends something new. A change of the services listed raises `AIConsent.version`.
- **Settings** (the gear at the top right of Spaces, `SettingsView.swift`): Theme (`AppTheme`, set on the windows),
  Open Chats In, Notifications (iOS Settings), Computers, AI Services, privacy, Send Feedback…, support, About Real,
  and Leave the Demo. Send Feedback… is a letter in the person's mail app (`FeedbackMail`), or the support page without
  one: a form in the app would change the App Store's "Data Not Collected".
- **About** (Settings, or ⓘ on the pairing screen): the version, AI Services (the permission
  above), the privacy policy, Send Feedback…, support, the source code and SwiftTerm's license.

- **Notifications**: when a chat needs an answer (or is done after a longer turn) while you are away from the Mac,
  as on the Mac's phone web app. The app asks once after pairing. The notification is sealed on the Mac with a key
  only this iPhone has; the relay and Apple carry "A chat is waiting for you", and the app's extension
  (`RealNotify/`) shows the chat's name and text. A tap opens the chat. Off in iOS Settings → Notifications → Real.
  They need the relay's APNs key (`relay/README.md` → iPhone notifications).

One dependency: [SwiftTerm](https://github.com/migueldeicaza/SwiftTerm) for the terminal view, pinned to 1.11.x in
`project.yml` (later versions compile a Metal shader, which needs Xcode's separate Metal Toolchain, and run a build
plugin).

## Get it

- **App Store**: coming. The listing's texts, review notes and screenshots script are in [AppStore/](AppStore/).
- **TestFlight**: the public beta, [join it here](https://testflight.apple.com/join/J3vRyPaR). The website shows the same link (`iosBetaUrl` in
  `site/site.config.json`).
- **From source**: below, on your own iPhone with your own Apple ID.

It needs the latest Real for Mac (+ → Connect Phone…) on a Mac with Apple silicon, or Real on a server (`orbit pair`).

## Layout

- `RealKit/` is a Swift package with the relay client: Noise NK on CryptoKit (`Noise.swift`, the same handshake as
  `server/lib/noise.js`), the chunked wire format (`Wire.swift`, as `server/lib/relay-wire.js`), the session
  (`RelayClient.swift`, as `web/src/relay.js`) and the Mac's API types (`API.swift`).
- `Real/` is the app: `AppModel` (pairing, session, chats, tabs), `SpacesView` (home, a Space, search, Go to Chat),
  `NewSpaceView` (New Space, New project),
  `ChatView` + `ChatModel` + `MessageViews` + `Terminal` + `SlashList`, `JournalStore` + `JournalView` + `JournalHome` +
  `NoteCard` + `NoteEditor`, `Consent` (permission to send), `MapLayout` + `MapView`
  (a port of `web/src/components/map/layout.js`), `TeamList` (the Map's Team), `PairView`, `Components`, `SettingsView`, `Theme`, `Notifications` (permission,
  the APNs token to the Mac, a tap opens the chat).
- `RealNotify/` is the Notification Service Extension: it opens a sealed notification (`RealKit/Push.swift`) with the
  key the app keeps in the Keychain group they share (`Real.entitlements`, `RealNotify/RealNotify.entitlements`).
- `project.yml` describes the Xcode project for XcodeGen; `Real.xcconfig` holds the shared settings.

## Build and run on your iPhone

Needs Xcode 26 and XcodeGen (`brew install xcodegen`).

```sh
cd ios
echo 'DEVELOPMENT_TEAM = <your team id>' > Local.xcconfig   # ignored by git; Xcode → Settings → Accounts shows it
xcodegen                                                     # writes Real.xcodeproj
open Real.xcodeproj                                          # pick your iPhone, Run
```

With a free Apple ID the app runs for 7 days, then Xcode installs it again. The iPhone needs Developer Mode
(Settings → Privacy & Security) the first time.

## App Store

- **Version**: `MARKETING_VERSION` (the App Store version) and `CURRENT_PROJECT_VERSION` (the build number, new for
  every upload) in `Real.xcconfig`.
- **Privacy manifest**: `Real/PrivacyInfo.xcprivacy`. No tracking, no collected data; the required-reason APIs are
  `UserDefaults` (CA92.1) and file timestamps (C617.1, `stat`/`fstat` in SwiftTerm's KittyGraphics.swift). Check it
  again when a dependency or a new API comes in.
- **Encryption**: `ITSAppUsesNonExemptEncryption` is false. The app uses only standard algorithms from CryptoKit
  (`ios/AppStore/README.md`).

## Release

`ios/release.sh` archives a Release build with a new build number (`YYYYMMDD.HHMM`, UTC), checks the archive and
exports the `.ipa`, signed with the team's account in Xcode; `--upload` uploads it to App Store Connect for
TestFlight. `ios/AppStore/asc.mjs` fills the App Store page (texts, answers, screenshots, the build) through the App
Store Connect API, with the key in `~/.config/real/asc/`. The whole path (What's New, TestFlight, review) is in
`.claude/skills/ios-release/SKILL.md`. Signing ids, the key and the review contact stay outside the repository.

## Checks

```sh
cd ios/RealKit && swift run realkit-check      # Noise NK test vector, tampering, wire format, QR links, a sealed notification
cd ios/RealKit && node scripts/e2e.mjs         # the Swift client pairs with a scratch Mac server through a relay;
                                               # notifications reach a stand-in Apple; a stand-in claude is the
                                               # proactive layer's model (no model is called)
xcodebuild -project ios/Real.xcodeproj -scheme Real -destination 'generic/platform=iOS Simulator' build
# From ios/RealKit, run the offline note, reconnect, Add to Chat and reminder test on a simulator:
# E2E_JOURNAL_SIMULATOR=<simulator-UDID> node scripts/e2e.mjs
# The question before the first message, with a scratch Mac (Not Now, Allow, what arrived):
# E2E_CONSENT_SIMULATOR=<simulator-UDID> node scripts/e2e.mjs
# AJournal on a simulator (Remember This, Needs you, Add to Chat, voice in a note):
xcodebuild test -project ios/Real.xcodeproj -scheme Real -destination 'id=<simulator-UDID>' -parallel-testing-enabled NO
# The proactive layer only (the orb, its sheet, the card in a chat and over the terminal):
xcodebuild test -project ios/Real.xcodeproj -scheme Real -destination 'id=<simulator-UDID>' -only-testing:RealUITests
xcodebuild -project ios/Real.xcodeproj -scheme Real -configuration Release -destination 'generic/platform=iOS' \
  -archivePath /tmp/Real.xcarchive archive   # what goes to the App Store: no DEBUG code
```

UI tests tap the app in the demo world (a Space's sections fold, open and stay so; the search finds a project in a
folded section): `xcodebuild test -project Real.xcodeproj -scheme Real -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -only-testing:RealUITests`.

Debug builds take launch arguments for design work and screenshots (Xcode → Scheme → Run → Arguments, or
`xcrun simctl launch booted local.real.phone …`):

- `-RealFixtures YES` starts in the demo (the fixture world: Northwind, Research, Personal) without its Demo banner;
  screenshots in the repo come from it only.
- `-RealJournalActions YES` turns on the AJournal actions on hold (Remember This…, Work on this, reminders) in the demo.
- `-RealOpen <chat id>` starts in that chat; `-RealTab journal|map|search` on that tab; `-RealRoute space:<id>`,
  `journal:all`, `journal:<space id>`, `journal:<space id>/<project id or general>`, `note:<id>` or `note:new` on that screen.
- `-RealWorld <folder>` takes the demo's Spaces, chats and notes from `spaces.json`, `agents.json` and `notes.json` there
  (the API's shapes; notes as `{"notes": […]}`; accounts from `accounts.json`) and the notes' files from `files/`: a screen with much more or less
  data than the fixture world. Such data stays outside the repository.
- `-RealNewSpace <name>` starts with New Space open and that name typed; `-RealNewProject <name>` opens New project
  with that name in the Space of `-RealRoute space:<id>`; `-RealCreate YES` then taps Create (an answer, or the
  server's refusal: `Northwind`, `atlas`). `-RealNewChat <space id>` starts with New chat open there (`-RealNewChatProject atlas` in
  that project; `-RealNewChatPick place|agent|folder` opens that list in it; `-RealGone YES`: a worktree picked there was
  removed on the Mac; `-newChatAgent codex` for Codex; `-RealCreate YES` starts it, a demo Codex chat without a message then gets its real id with its
  first one, e.g. `-RealDraft … -RealAuto 4`). `-RealUntrusted YES` makes its folder one the agent hasn't trusted yet:
  Start asks *Trust <folder>?* first (Trust and Start). `-RealBottom YES` opens the home and a Space at their end.
  `-RealManyProjects YES` gives Personal 36 projects (Cyrillic and long names, empty ones, General chats);
  `-RealShowOlder YES|NO` opens a Space with its Older section open or folded; `-RealSearch <text>` with that typed
  in Find a project; `-RealScrollTo <row id>` scrolled to that row (a project's id, a chat's id or `general`).
  `-RealBranch YES` opens the chat of `-RealOpen` with Branch… asked. `-RealOpenFile <path as written>` shows that
  link's file from the chat of `-RealOpen` (the file links are in `a8`, atlas-streaming: `docs/streaming.md`,
  `src/stream/flush.ts:42`, `traces/slow-3g.png`, `reports/latency.pdf`; `-fileRaw YES` for Raw).
- `-aiConsentVersion 0` starts without permission to send, `1` with it; `-RealRoute consent` shows the question,
  `-RealRoute about` About Real, `-RealRoute settings` Settings; `-theme light|dark|system` the theme.
- `-RealTour tour|map|list` starts getting started at the tour's chat step, at its Map step, or in the Get started
  list.
- `-chatMode terminal|chat` opens chats in that view (the remembered choice); `-RealDraft /` starts the opened chat
  with that text in its composer, focused (the "/" list); `-RealChatPhotos N` with N of the demo photos above it,
  `-RealChatFile <name>` and a file, `-RealChatNotes '(<note id>,…)'` and those Journal notes as cards.
- `-RealAuto <seconds>` then answers the opened chat's question with option `-RealAutoAnswer N`, or sends its draft;
  `-RealMapAfter <seconds>` delays `-RealMapFocus` (the app preview's moves, `ios/AppStore/preview.mjs`).
- `-RealTeams fleet|many|none|old`: a lead chat with 12 helpers in three Spaces; 140 chats, a lead with 26 and a helper
  that leads three, and a lead with old chats only; no teams; a Mac from before teams. `-RealTeamsLater <seconds>`: then one chat
  answers and one stops, to see that the rows hold still. `-RealMapTeam <chat id>` taps that lead's mark, `-RealMapList YES`
  opens Team.
- `-RealProactive on|off|quiet|paused|looking|away|none` shows the proactive layer with four moments waiting (`a12`,
  `a8`, `a3` and an idea; the same without this argument), off in every Space, with nothing waiting, in its quiet hours,
  looking now, with the Mac away, or a Mac without it (no orb). `-RealOrb YES` starts with the orb's sheet open; `-RealPush <chat id>|idea` as if the
  notification about that chat's moment, or about an idea, was tapped. `-RealNotify <chat id>|reminder` has a real
  notification come 6 seconds later.
- `-RealTermScroll N` sends N mouse-wheel ticks (up when positive) once the terminal shows something, as a swipe
  does in a full-screen app: against a scratch Mac whose stand-in `claude attach` turns on mouse mode and prints what
  it gets, the screen shows the wheel sequences arriving.
- `-RealPair <link>` pairs on launch, as if the link was pasted; several links (separated by spaces) pair one machine
  after another.
- `-RealFixtureMachines YES` (with `-RealFixtures YES`): the demo on three machines, Research on "homelab" and
  Personal on "coder-ws", which is offline; `-RealRoute machines` opens Settings → Computers, `-RealRoute add-computer`
  Add Computer… (Scan QR Code, Paste Link).
