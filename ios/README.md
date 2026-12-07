# Real for iPhone

The native iOS app: your Mac's chats in your pocket, through the Real relay (`relay/`), end-to-end encrypted.
SwiftUI, iOS 26+, Liquid Glass on the navigation and the composer only; the content stays plain.

- **Pair**: scan the QR code in Real → Remote → Use from anywhere (or paste the pairing link). The phone gets its own
  device token, kept in the Keychain; Remove in the Mac's Remote panel cuts it off.
- **Chats**: the ones waiting for you first, then the ones at work, then the rest by Space. Live through the Mac's
  events stream.
- **A chat**: the transcript (Markdown, tool steps folded), a question's options as one-tap answers, a composer that
  types into the session on the Mac, and the keys a phone keyboard lacks (Esc, arrows, Tab, Ctrl-C).

Not yet: notifications (they need APNs, so a paid Apple Developer account), the terminal, the journal.

## Layout

- `RealKit/` is a Swift package with the relay client: Noise NK on CryptoKit (`Noise.swift`, the same handshake as
  `server/lib/noise.js`), the chunked wire format (`Wire.swift`, as `server/lib/relay-wire.js`), the session
  (`RelayClient.swift`, as `web/src/relay.js`) and the Mac's API types (`API.swift`).
- `Real/` is the app: `AppModel` (pairing, session, chats), `PairView`, `HomeView`, `ChatView` + `ChatModel`,
  `MessageViews`.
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

## Checks

```sh
cd ios/RealKit && swift run realkit-check      # Noise NK test vector, tampering, wire format, QR links
cd ios/RealKit && node scripts/e2e.mjs         # the Swift client pairs with a scratch Mac server through a relay
xcodebuild -project ios/Real.xcodeproj -scheme Real -destination 'generic/platform=iOS Simulator' build
```

Debug builds take launch arguments for design work and screenshots (Xcode → Scheme → Run → Arguments, or
`xcrun simctl launch booted local.real.phone …`):

- `-RealFixtures YES` shows the fixture world (Northwind, Research, Personal) with no Mac; screenshots in the repo come
  from it only.
- `-RealOpen <chat id>` starts in that chat; `-RealPair <link>` pairs on launch, as if the link was pasted.
