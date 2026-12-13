# Real.app (formerly Orbit.app) — native application design

Real.app (bundle id `local.orbit.app`) is a self-contained macOS application:
- a Swift shell (AppKit + WebKit)
- the Orbit server (Node), started and supervised by the app
- the web UI

It replaces both the old WKWebView wrapper and the separate Contexts menu-bar app.

## Layers and ownership

| Layer | Owns | Does not own |
|---|---|---|
| **Native shell** (`app/Sources/*.swift`) | Process lifecycle (server child), main window, menu-bar item, global hotkey + palette panel, macOS notifications, login item, desktops (Mission Control) and window placement via Accessibility | Agent logic, UI rendering of Spaces/agents |
| **Server** (`server/`, bundled) | Agents, transcripts, router, PTYs, remote access, autosave, `ctx` calls | Anything that needs a macOS permission prompt in the UI |
| **Web UI** (`web/dist`, bundled) | All Orbit screens; the palette page (`/?palette=1`) | Native windows, desktops |
| **ctx** (`contexts/ctx`, bundled) | Saving/restoring Chrome tabs + bounds, VS Code window + Claude terminals | Desktops (native shell does that) |

## Bundle layout

```
Real.app/Contents/
  MacOS/Real                        Swift executable
  Resources/node                    Node runtime (copied from the build machine, v22, links only system libs)
  Resources/server/                 server/ incl. node_modules (node-pty built for the same Node ABI)
  Resources/web/                    web/dist
  Resources/ctx/                    ctx.py, chrome_snss.py + `ctx` wrapper (runs /usr/bin/python3 or python3)
  Resources/Real.icns               the R mark (from app/Resources/AppIcon.png, made by app/tools/make-icon.swift)
  Info.plist                        LSUIElement=false, local.orbit.app, OrbitVersion
```

The server is started as `Resources/node Resources/server/index.js` with this environment:
- `PATH` taken from the user's login shell, so `claude`, `code` and `python3` resolve.
- `ORBIT_WEB_DIST=Resources/web`
- `ORBIT_CTX_BIN=Resources/ctx/ctx`
- `ORBIT_NO_OSNOTIFY=1`: the app posts notifications itself.
- `ORBIT_APP=1`
- `ORBIT_PARENT_PID=<app pid>`: the server exits within 5 s if the app dies without stopping it.
- `CLAUDE_CONFIG_DIR` is removed: each Space picks its own Claude account (see README, "Claude account per Space").

Logs go to `~/.config/orbit/server.log`.

If a healthy server already answers on the port, including one started by another Real build, the app shares it.
When the port is free, Real starts its bundled server. The copy that started it restarts it with backoff if it exits
and stops it with SIGTERM on quit. If that copy crashes, the server detects the loss of its parent and exits.

## Native ↔ web bridge

Detect the app with `window.webkit?.messageHandlers?.orbit`.

**Web → native**: `window.webkit.messageHandlers.orbit.postMessage(msg)`

| msg | Effect |
|---|---|
| `{type:'enterSpace', spaceId}` | Native "enter Space" flow (see below). Progress comes back via `orbitApp.spaceEvent`. |
| `{type:'closeSpace', spaceId}` | Saves and closes the Space's windows, then removes its emptied desktops. |
| `{type:'showSpaceWindow', spaceId, desktop, wid?}` | A row of the sidebar's Windows list: switch to the Space's desktop `desktop` (1-based) and, with `wid`, raise that window (Go to Desktop n sends no `wid`). |
| `{type:'removeSpaceWindow', spaceId, wid}` | Remove from Space, or Undo of `spaceWindowAdded`: the window stays where it is but leaves the Space (its number goes to the Space's `excluded` list), then the Space is saved. |
| `{type:'openAgent', agentId, draft?, viewOnly?}` | Shows the main window and calls `orbitApp.openAgent` there (sent by the palette panel). |
| `{type:'closePalette'}` | Hides the palette panel. |
| `{type:'zoom', action}` | Interface zoom from the Settings tab: `action` is `in`, `out` or `reset`. |
| `{type:'pickFolder'`, requestId, start?}` | New Space → Choose…: an `NSOpenPanel` sheet on the main window (folders only, New Folder allowed, opens in `start` when it is a folder). Answers with `folderPicked`. The palette panel gets `null` at once. |
| `{type:'previewFile', path}` | A file link in a chat (`web/src/filelinks.js`), clicked: Quick Look shows the file (`FilePreview.swift`; the app's delegate controls the shared `QLPreviewPanel`). Only an absolute path to a file that exists; anything else is ignored. |
| `{type:'openFile', path}` | A file link ⌘-clicked, or *Open* in its menu: `NSWorkspace.open`, the file's own app. Same check. |
| `{type:'openFolder', path}` | A folder link clicked, or *Open in Finder* in its menu: the folder in Finder (`NSWorkspace.open`; a package such as an `.app` is selected in its parent instead, never launched). Only an absolute path to a folder that exists. |
| `{type:'update', action}` | Updates (`Updater.swift`): `check`, `download` (only after the user chose Update), `install` (Restart to update) or `notes` (the release page). |
| `{type:'ready', page?}` | Page finished booting (lets native flush queued calls). The palette panel sends `page:'palette'`; the main window sends no `page`. |

**Native → web**: `webView.evaluateJavaScript("window.orbitApp && window.orbitApp.X(...)")`. The web registers
`window.orbitApp` at boot with these methods:

| method | Effect |
|---|---|
| `openAgent(agentId, {draft?, viewOnly?})` | Open the agent's tab; if `draft`, type it once the terminal is quiet (same as palette "jump"). A history result sets `viewOnly` to open even a dormant session for inspection. |
| `selectSpace(spaceId)` | Switch the sidebar to that Space. |
| `openMap(spaceId?)` | Focus the Map (zoomed to the Space if given). |
| `openSettings()` | Open the Settings tab (app menu → Settings…, ⌘,). |
| `zoomChanged(level, {announce})` | The interface zoom (1 = 100 %), sent after each change and when the main page is ready. With `announce` the page shows the level for a moment. |
| `openPalette()` | Main window: open the in-window palette. Panel: reset and focus the input; native calls it every time it shows the panel. |
| `openNote(noteId)` | A reminder notification tapped: the note opens in AJournal (the page loads the notes first if it has to). |
| `openSuggestion(id)` | A proactive suggestion's notification was clicked (on hold: `features.proactive`); the page asks `POST /api/proactive/suggestions/:id/open` and opens the chat with the draft typed, or the New chat form. Real.app posts these notifications from `{type:'suggestion'}` frames (category `proactive.suggestion`); closing one unopened posts `…/close`. |
| `folderPicked({requestId, path})` | The answer to `pickFolder`: the chosen folder's path, or `null` when cancelled. |
| `updateState({phase, current, version, notesUrl, notes, message, canInstall, announce})` | Where Real's own update is: `phase` is `idle` \| `checking` \| `upToDate` \| `available` \| `downloading` \| `ready` \| `failed`. Sent on each change and when the main page is ready. `notes`: the release text (markdown, its CHANGELOG.md section); the page shows its New / Improved / Fixed lists in What's New. `announce`: the user asked (a "Check for Updates…" says "up to date" or why not). The page shows toasts and the Settings → About row. |
| `dropFiles(paths, {x, y})` | Files dragged onto the main window (`FileDrop.swift`), by their own paths, with the drop point in page pixels; the page pastes them into the chat there. A file that lives only for the drag (the screenshot thumbnail's `…/T/TemporaryItems/NSIRD_screencaptureui_*/Screenshot ….png`, which macOS removes when the drop ends) is copied to a new folder under `ORBIT_HOME/uploads` during the drop; a drag that only promises its files (Photos, Mail) has them written there, one call per file as each is written; bare image data (PNG or TIFF from another app) is saved there as a PNG. Each drop's pasteboard types are logged (`log stream --predicate 'subsystem == "local.orbit.app" AND category == "drop"'`). |
| `spaceWindowAdded({spaceId, wid, title, app})` | The user moved a window (Chrome, VS Code, Cursor, Finder) onto a desktop of the Space; not sent during Enter or Close. The page shows "X is now in Space" with Undo (→ `removeSpaceWindow`). |
| `spaceEvent({spaceId, phase, message})` | `phase`: `entering` \| `entered` \| `closing` \| `closed` \| `failed`; the UI shows a toast or status. Sent to both pages, on every path (including "already open, just focus"). The page re-fetches `/api/spaces` after a final phase. |

The palette panel can post `enterSpace` / `closeSpace` too. Its WKWebView is transparent and shares the default data
store with the main window, so the theme stays in sync. The server's `notify` frames carry `workedMs`, which the app
uses for the "done only after 20 s of work" rule.

**Reminders** (`JournalReminders.swift`): the server keeps each note's reminder (`remindAt`) and sends a `reminder`
frame when one comes; the app posts it as a notification titled with the note (subtitle "Reminder"), one per note.
Its actions change the note on the server with `PATCH /api/notes/:id {remindAt}`: *Remind Me in 1 Hour* moves it an
hour on, *Done* takes it off; a click opens the note (`openNote`). A `note` frame for a note whose reminder is no
longer due (done or moved on another device, deleted) withdraws the notification. Reminders an earlier build kept only
on this Mac (pending `journal.<id>` notifications) are moved to the server the first time the server answers, then
removed here.

## Enter / close a Space (native)

A Space is a set of macOS desktops; its windows are the Chrome, VS Code, Cursor and Finder windows on them
(`SpaceController.swift`, `SpaceWindows.swift`, ctx's snapshot version 2).

`enterSpace(id)` runs these steps:
1. If the Space's windows are open (`GET /api/spaces` → `windows`), switch to its desktop the user was on last
   (`here`), else its first one. Without Accessibility, or without its desktops, `POST …/windows/focus`.
2. Otherwise, for each saved desktop number n (`windows.desktops`, `[1]`… ; a snapshot from before desktops opens as
   one):
   1. Create a new desktop and switch to it (Mission Control via Accessibility), and remember it for the Space.
   2. `POST /api/spaces/:id/windows/open {desktop: n}`: ctx opens the windows saved on desktop n (Chrome windows with
      their tabs, groups and bounds, VS Code or Cursor windows with their Claude terminals, Finder windows).
   3. Wait until that many windows are on the new desktop (at most 8 s), so none lands on the next one.
   Progress goes out as `spaceEvent` `entering` ("Desktop 2 of 3: atlas, Chrome…"). Then switch back to the desktop
   used last.
3. Call `orbitApp.selectSpace(id)` in the main window.

Fallback: without Accessibility, or when Mission Control refuses a desktop, the rest opens on the current desktop and
the final message says so ("Opened on this desktop: …"). Such a Space has no desktops; ctx finds its windows by what
they show (the Chrome profile's tabs, the saved folders).

`closeSpace(id)` runs `POST …/windows/close` (ctx saves, closes the windows on the Space's desktops, and leaves a VS
Code or Cursor window with unsaved changes open: `need`), then removes each of the Space's desktops that is empty.
When `need` is not empty, the desktops still holding windows are kept; the watcher removes them once they are empty
(`tidy`). A failed open removes the desktops it created.

While Enter or Close runs on a Space, the window watcher does not save it, and for 6 s after (late windows).

### The window watcher (`SpaceWindows.swift`)

Every 2 s, and when the desktop changes, only while some Space has desktops:
- reads the Chrome, VS Code, Cursor and Finder windows (`CGWindowListCopyWindowInfo` + `CGSCopySpacesForWindows`;
  numbers, owners, frames, no Screen Recording needed) and, with Accessibility, the titles of the current desktop's
  windows (`_AXUIElementGetWindow` maps an AX window to its number; titles are remembered, since AX lists only the
  current desktop);
- writes `desktops.json` next to `contexts.json` (`ORBIT_CONTEXTS_FILE`'s folder, else `CONTEXTS_HOME`, else
  `~/.config/contexts`): `{pid, available, spaces: {id: {desktops: [ids in order], here, excluded: [wids], busy}},
  windows: [{wid, pid, app, bounds: [x, y, w, h], desktop, title?}]}`. ctx trusts it only while that pid runs, and
  pairs its own windows (AppleScript ids, the extension's folders) with these by frame and title, keeping a pair
  once found (`.window-pairs.json`). Quitting Real removes the file;
- when a Space's windows change (numbers, desktops, frames), sends `POST …/windows/autosave` after 2 s of quiet;
- when a window moves from another desktop onto a Space's desktop, sends `spaceWindowAdded` (and takes it off the
  Space's `excluded` list).

`DesktopStore` keeps, per Space and boot, its desktop ids in order and its excluded window numbers (an entry of the
older version with one `desktop` still reads).

A Space of another machine (its `/api/spaces` entry has `machine`) has no windows on this Mac: the menu does not offer
Enter or Close for it, and both are refused (dropped by the app, failed by `SpaceController`) if asked anyway.

### Desktops (`Desktops.swift`)

macOS has no public API for desktops. Orbit uses two techniques that work with SIP on:
- **Reading** goes through SkyLight's read-only calls, loaded with `dlsym`: `CGSGetActiveSpace`,
  `CGSCopyManagedDisplaySpaces` and `CGSCopySpacesForWindows`. They give the current desktop id, the desktop order and
  the number of windows on a desktop. No permission is needed.
- **Changing** drives Mission Control through the Accessibility API, using elements with non-localized identifiers:
  - `mc.spaces.add` adds a desktop.
  - Pressing a thumbnail in `mc.spaces.list` switches to that desktop.
  - The thumbnail's `AXRemoveDesktop` action removes it.

  Elements are looked up again on every attempt, because Mission Control rebuilds them while it animates. Desktops
  may be reordered by recent use, so a desktop's position is read each time.

Measured: creating a desktop and switching to it takes about 1.1 s; removing one takes about 1.0 s.

A Space's desktops are remembered only for desktops Real created. On close, a desktop is removed only if it still
exists and has no ordinary windows left. All desktop operations run one at a time (Enter, Close, Go to Desktop, the
removal of emptied desktops).

## Interface zoom (`Zoom.swift`)

View → Actual Size ⌘0, Zoom In ⌘+ (⌘= works too) and Zoom Out ⌘− set WebKit's `pageZoom`, as in Safari. The levels
are 50–200 % in browser-like steps. One level applies to the main window and the palette panel (the panel grows with
it), and it is kept in the app's defaults (`interfaceZoom`). The web page never handles these keys, so in a browser
they stay the browser's own zoom.

## Menu bar

The menu-bar item lists:
- Spaces, each with its window state (open/closed, saved Xs ago) and Enter / Close / Show in Real. A Space of
  another machine shows that machine's name and state instead ("Work · lab  online") and only Show in Real. Two
  Spaces with the same title also show their folders ("~/work/personal").
- Agents that need input or just finished; clicking one opens it.
- Open Orbit (⌘O in menu)
- Palette ⌥Space
- Launch at Login (toggle, off by default)
- Quit

The data comes from `/api/spaces`, polled every 10 s (with `/api/machines` while a Space of another machine is
listed, for its name), and `/ws/events`.

Closing the main window keeps the app running in the menu bar, with no Dock icon while no window is shown.

## Updates (`Updater.swift`)

Real updates itself from its GitHub releases, the same `Real.dmg` the website links to.

- **Check**: `api.github.com/repos/RazinAleksandr/real-app/releases/latest`, 30 s after launch and every 6 hours, only
  for a copy in `/Applications` or `~/Applications` that the user can write to; also Real → Check for Updates… and
  Settings → About. A newer, final release with an https `Real.dmg` is `available`: the page shows a toast that counts
  what is new in it ("3 new, 2 fixed") and opens What's New, the New / Improved / Fixed lists of the release text.
- **Release text**: the version's section of `CHANGELOG.md`, put on the GitHub release by `app/release.sh` (which
  refuses a version without one), then the install steps. The app reads it from the release's `body`.
- **Download** only on the user's Update: the image goes to `~/Library/Caches/local.orbit.app/Update`, is mounted
  read-only, its `Real.app` is copied out and the image detached. The copy must have the same bundle identifier, the
  release's version and a valid signature (strict, nested code, every architecture) that satisfies the running app's
  designated requirement (from 0.5.1 on, the Developer ID team; before, the "Orbit Local Signing" certificate). A
  Developer ID signature with the same identifier is accepted too, which is how 0.4.0 and 0.5.0 move to the notarized
  builds. An ad-hoc signed copy is never replaced.
- **Install**: Restart to update quits Real (the server stops as usual); a `/bin/sh` script waits for the process to
  end, moves the old bundle aside, copies the new one in place (the old one comes back if that fails) and opens it.

The self-test checks the version order, the release parsing (with its text), a check against a feed file, a copy of
the app (accepted) and the same copy with one changed file (refused), an image with an unsigned app (refused) and the
install script.

## Signing

Ad-hoc signatures change on every build, and macOS then forgets the Accessibility permission. The build therefore
signs with a stable identity kept in Real's own keychain, `~/.config/orbit/signing/orbit-signing.keychain-db`. That
keychain is created on the first build and never touches the login keychain.

- **Developer ID** (releases, the owner's Mac): when the keychain holds a "Developer ID Application" identity,
  `build.sh` signs with it, inside out (node-pty's addon and helper, `node`, the app), every piece with the hardened
  runtime. `node` gets `node.entitlements` (JIT and executable memory for V8, other libraries and `DYLD_*`
  variables); the app gets `Real.entitlements` (the microphone for Journal voice notes, Apple Events for ctx). The
  signatures carry Apple's secure timestamp only in `build.sh dmg`, so a test build works offline. The image is
  signed too.
- **Notarization**: `release.sh` sends `Real.dmg` to Apple with `notarytool` (the credentials profile `real-notary`,
  stored in the same keychain), staples the ticket to the image and checks it with Gatekeeper (`spctl`) before
  publishing. So macOS opens a downloaded Real without a warning.
- **Local identity** (everyone else): without a Developer ID, the first build creates a self-signed "Orbit Local
  Signing" certificate in that keychain and signs with it. It stays the same across builds, so permissions persist.
  Such a build runs on the Mac that built it; macOS does not trust it anywhere else.

The permissions macOS gives (Accessibility, microphone, automation) belong to the signature: after the switch to
Developer ID in 0.5.1 macOS asks for them once more.

### Opening a Git handoff

The macOS bundle registers the `realhandoff` URL scheme. Opening a link shows the main window and queues
`orbitApp.openShareLink(link)` until the local page is ready. The recipient reviews it before continuing a chat.
The main page posts `copyShareLink {link}` after a successful publication to place the complete link on the pasteboard.
