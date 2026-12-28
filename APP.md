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
| **ctx** (`app/ctx/`, bundled) | Saving/restoring Chrome tabs + bounds, VS Code window + Claude terminals | Desktops (native shell does that) |

## Bundle layout

```
Real.app/Contents/
  MacOS/Real                        Swift executable
  Resources/node                    Node runtime (copied from the build machine, v22, links only system libs)
  Resources/server/                 server/ incl. node_modules (node-pty built for the same Node ABI)
  Resources/web/                    web/dist (with app-icons/, the icons of Settings → App Icon)
  Resources/ctx/                    ctx.py, chrome_snss.py + `ctx` wrapper (runs /usr/bin/python3 or python3)
  Resources/Real.icns               the R mark (from app/Resources/AppIcon.png, made by app/tools/make-icon.swift)
  PlugIns/RealDockTile.docktileplugin   the chosen icon in the Dock while Real is closed (app/DockTile)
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

Detect the app with `window.webkit?.messageHandlers?.orbit` (Real for Windows: `window.chrome?.webview`, the same
messages; see [Real for Windows](#real-for-windows-windows)).

**Web → native**: `window.webkit.messageHandlers.orbit.postMessage(msg)`

| msg | Effect |
|---|---|
| `{type:'enterSpace', spaceId}` | Native "enter Space" flow (see below). Progress comes back via `orbitApp.spaceEvent`. |
| `{type:'closeSpace', spaceId}` | Saves and closes the Space's windows, then removes its emptied desktops. |
| `{type:'showSpaceWindow', spaceId, desktop, wid?}` | A row of the sidebar's Windows list: switch to the Space's desktop `desktop` (1-based) and, with `wid`, raise that window (Go to Desktop n sends no `wid`). |
| `{type:'removeSpaceWindow', spaceId, wid}` | Remove from Space, or Undo of `spaceWindowAdded`: the window stays where it is but leaves the Space (its number goes to the Space's `excluded` list), then the Space is saved. |
| `{type:'grantAccessibility'}` | The button of Enter's message without Accessibility: asks macOS to list Real and opens System Settings → Privacy & Security → Accessibility. |
| `{type:'moveSpaceToDesktops', spaceId}` | The button of Enter's message for a Space open on a shared desktop: Close, then Enter on its own desktops. Stops after Close when a window has unsaved changes. |
| `{type:'openAgent', agentId, draft?, viewOnly?}` | Shows the main window and calls `orbitApp.openAgent` there (sent by the palette panel). |
| `{type:'closePalette'}` | Hides the palette panel. |
| `{type:'zoom', action}` | Interface zoom from the Settings tab: `action` is `in`, `out` or `reset`. |
| `{type:'layout', mobile, narrow}` | The page's layout, on load and after each change: the checkmark of View → Mobile Layout (`mobile`), and whether the window is too narrow for another one (`narrow`, the item is disabled). |
| `{type:'pickFolder', requestId, start?, message?}` | New Space → Choose…, and Windows → **+** → Folder in …: an `NSOpenPanel` sheet on the main window (folders only, New Folder allowed, opens in `start` when it is a folder). Answers with `folderPicked`. The palette panel gets `null` at once. |
| `{type:'previewFile', path}` | A file link in a chat (`web/src/filelinks.js`), clicked: Quick Look shows the file (`FilePreview.swift`; the app's delegate controls the shared `QLPreviewPanel`). Only an absolute path to a file that exists; anything else is ignored. |
| `{type:'openFile', path}` | A file link ⌘-clicked, or *Open* in its menu: `NSWorkspace.open`, the file's own app. Same check. |
| `{type:'openFolder', path}` | A folder link clicked, or *Open in Finder* in its menu: the folder in Finder (`NSWorkspace.open`; a package such as an `.app` is selected in its parent instead, never launched). Only an absolute path to a folder that exists. |
| `{type:'update', action}` | Updates (`Updater.swift`): `check`, `download` (only after the user chose Update), `install` (Restart to update) or `notes` (the release page). Real from the Microsoft Store handles only `store`: its page in the Store. |
| `{type:'ready', page?}` | Page finished booting (lets native flush queued calls). The palette panel sends `page:'palette'`; the main window sends no `page`. |
| `{type:'theme', dark}` | The page's theme, sent before `ready` and on each change. Windows: the title bar follows it. Mac: the window's buttons are drawn for it. |
| `{type:'paletteShortcut', action, code?, meta?, alt?, ctrl?, shift?}` | Mac only, main window: Settings changes the palette's shortcut over any app ([Palette shortcut](#palette-shortcut-hotkeyswift)). `action`: `set` (a KeyboardEvent's `code` and its modifier keys), `off` or `reset` (⌥Space). The answer is `orbitApp.paletteShortcut`. |
| `{type:'feedback', on}` | Mac only, before `ready`: whether the page can send feedback. The Help menu then has Send Feedback…, else Report a Problem… and Report by Email…. |
| `{type:'appIcon', id}` | Settings → App Icon: wear this one ([App icon](#app-icon)). An unknown id changes nothing. The answer is `orbitApp.appIcon`. |
| `{type:'windowDrag'}` | Mac only: an empty place in the page's top bar was pressed (also over a dialog's shade or an open picture). The window moves with the mouse; on a double click it does what System Settings says (zoom, minimise or nothing). |

**Native → web**: `webView.evaluateJavaScript("window.orbitApp && window.orbitApp.X(...)")`. The web registers
`window.orbitApp` at boot with these methods:

| method | Effect |
|---|---|
| `openAgent(agentId, {draft?, viewOnly?})` | Open the agent's tab; if `draft`, type it once the terminal is quiet (same as palette "jump"). A history result sets `viewOnly` to open even a dormant session for inspection. |
| `selectSpace(spaceId)` | Switch the sidebar to that Space. |
| `openMap(spaceId?)` | Focus the Map (zoomed to the Space if given). |
| `openSettings()` | Open the Settings tab (app menu → Settings…, ⌘,). |
| `switchLayout()` | View → Mobile Layout: the mobile layout on, or the desktop one back. |
| `zoomChanged(level, {announce})` | The interface zoom (1 = 100 %), sent after each change and when the main page is ready. With `announce` the page shows the level for a moment. |
| `openPalette()` | Main window: open the in-window palette. Panel: reset and focus the input; native calls it every time it shows the panel. |
| `openNote(noteId)` | A reminder notification tapped: the note opens in AJournal (the page loads the notes first if it has to). |
| `openSuggestion(id)` | A proactive moment's notification was clicked; the page opens the moment's chat with its card (Yes / Later / No), or the orb's panel on an idea. Real.app posts these notifications from `{type:'suggestion'}` frames (title, and `why` as the body; category `proactive.suggestion`); closing one unopened posts `/api/proactive/moments/:id/closed`. |
| `folderPicked({requestId, path})` | Echoes the exact `requestId` string from `pickFolder` (such as `folder-1`). The path is the chosen folder or `null` when cancelled. |
| `updateState({phase, current, version, notesUrl, notes, message, canInstall, announce})` | Where Real's own update is: `phase` is `idle` \| `checking` \| `upToDate` \| `available` \| `downloading` \| `ready` \| `failed`. Sent on each change and when the main page is ready. `notes`: the release text (markdown, its CHANGELOG.md section); the page shows its New / Improved / Fixed lists in What's New. `announce`: the user asked (a "Check for Updates…" says "up to date" or why not). The page shows toasts and the Settings → About row. |
| `dropFiles(paths, {x, y})` | Files dragged onto the main window (`FileDrop.swift`), by their own paths, with the drop point in page pixels; the page pastes them into the chat there. A file that lives only for the drag (the screenshot thumbnail's `…/T/TemporaryItems/NSIRD_screencaptureui_*/Screenshot ….png`, which macOS removes when the drop ends) is copied to a new folder under `ORBIT_HOME/uploads` during the drop; a drag that only promises its files (Photos, Mail) has them written there, one call per file as each is written; bare image data (PNG or TIFF from another app) is saved there as a PNG. Each drop's pasteboard types are logged (`log stream --predicate 'subsystem == "local.orbit.app" AND category == "drop"'`). |
| `paletteShortcut({name?, state, message?})` | The palette's shortcut over any app: `name` as the Mac writes it (`⌥Space`, `⌥⌘P`; none when off), `state` `registered` \| `off` \| `taken`, `message` why a change was refused or that another app holds it ("Another app uses ⌥⌘P. Pick another."). Sent when the main page is ready and after each `paletteShortcut` message. Settings, the tour and the menu-bar item show it. |
| `appIcon(id)` | The icon Real wears, when the main page is ready and after each `appIcon` message. Settings shows App Icon only after it: the Store version for Windows never sends it. |
| `spaceWindowAdded({spaceId, wid, title, app})` | The user moved a window (Chrome, VS Code, Cursor, Finder) onto a desktop of the Space; not sent during Enter or Close. The page shows "X is now in Space" with Undo (→ `removeSpaceWindow`). |
| `spaceEvent({spaceId, phase, message, action?})` | `action` (only with `entered`): `accessibility` or `ownDesktops`, the button the message shows; the main window comes forward with it. `phase`: `entering` \| `entered` \| `closing` \| `closed` \| `failed`; the UI shows a toast or status. Sent to both pages, on every path (including "already open, just focus"). The page re-fetches `/api/spaces` after a final phase. |
| `openFeedback()` → `boolean` | Help → Send Feedback…: the page opens its window and says `true`. When it is not there or cannot send feedback, the app opens the support page (`WebBridge.openFeedback`, 1.5 s at most). |
| `problemReportUrl()` → `Promise<string>` | Help → Report a Problem… (in the menu until the page says `feedback {on: true}`): the address of GitHub's bug form with the versions filled in, for the app to open in the browser. The app waits 1.5 s at most (`WebBridge.problemReportURL`) and opens nothing but that form; when the page is not there or does not answer, it fills in its own version and macOS (`ProblemReport.swift`). Help → Report by Email… opens the support page and asks the page nothing. Real for Windows has no menu bar: Help (**?**), ⌘K and Settings open Send Feedback, or the form, from the page. |
| `saveAll()` → `Promise<{saved, failed}>` | Real is quitting: the page saves what it has not saved yet (a board's last change, the note being written with its files still on their way, and a recording being made in it; each part registers with `onBeforeQuit(fn)` in `web/src/app.js`, its `fn` settling once the data is on the server). What is not saved after 1.8 s counts as `failed`, so the answer comes before the app stops waiting. A WKWebView page gets no `pagehide` when the app quits, so `applicationShouldTerminate` calls this through `callAsyncJavaScript`, waits for the answer at most 2 s (`WebBridge.saveAll`), and only then stops the server. It, `problemReportUrl` and `openFeedback` are the only methods with a value. |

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
   (`here`), else its first one; a saved window that is not open any more opens on its desktop. Without Accessibility,
   or without its desktops, `POST …/windows/open`: ctx brings the open ones forward and opens the missing ones here.
   With Accessibility the message then offers the Space's own desktops (`ownDesktops`); nothing closes until the user
   presses it, since a page may hold an unfinished form.
2. Otherwise, for each saved desktop number n (`windows.desktops`, `[1]`… ; a snapshot from before desktops opens as
   one):
   1. Create a new desktop and switch to it (Mission Control via Accessibility), and remember it for the Space.
   2. `POST /api/spaces/:id/windows/open {desktop: n}`: ctx opens the windows saved on desktop n (Chrome windows with
      their tabs, groups and bounds, VS Code or Cursor windows with their Claude terminals, Finder windows).
   3. Wait until that many windows are on the new desktop (at most 8 s), so none lands on the next one.
   Progress goes out as `spaceEvent` `entering` ("Desktop 2 of 3: atlas, Chrome…"). Then switch back to the desktop
   used last.
3. Call `orbitApp.selectSpace(id)` in the main window.

Without Accessibility everything opens on the current desktop, and every Enter ends with a message that stays and has a
button to the settings (`accessibility`). Real then looks once a second, for up to 30 min, whether it was allowed, and
runs that Enter again by itself; another Enter or Close stops the wait.

Fallback: when Mission Control refuses a desktop, the rest opens on the current desktop and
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

## The window's one bar (`WindowBar.swift`)

The main window has no title bar of its own, as in VS Code: the page is drawn up to the window's edge, and the close,
minimise and zoom buttons stand in the page's top bar (`.titlebar`, 32 px), in its middle at every interface zoom.
AppKit puts them back on a resize, so they are placed again after each event. The window keeps its name for the Dock,
the Window menu and Mission Control.

- **Room for the buttons**: the app sets `data-lights` and `--lights` (the room in the page's pixels) on the page's root
  before anything is drawn. In full screen there are none: macOS shows its own bar with the menu bar.
- **Moving the window**: an empty place in the bar (`windowDrag`), from the first press in a window that is not active
  too. While the page is loading, or no server answers, the app does it without the page.
- A narrow window drops the name "Real"; at 150 % and more also the layout switch, which is off there anyway.

## Palette shortcut (`HotKey.swift`)

The palette panel opens over any app on a global shortcut, ⌥Space unless the user changes it in Settings → Keyboard
Shortcuts. It is a Carbon hot key (`RegisterEventHotKey`), so it needs no Accessibility permission. It is registered
with `kEventHotKeyExclusive`: Carbon reports a combination another app holds (`eventHotKeyExistsErr`) only between
exclusive registrations. An app that registers without the flag, or a shortcut of System Settings → Keyboard, goes
unnoticed, and both fire; so the shortcuts of macOS itself (Spotlight, input sources, screenshots) are refused by name.

- `PaletteShortcut` keeps the choice in the app's defaults (`paletteShortcut`: `"keyCode,modifiers"` in Carbon's terms,
  or `"off"`; none means ⌥Space) and registers it at launch.
- A change (`paletteShortcut` bridge message) is checked first (`KeyCombo.refusal`: ⌘, ⌥ or ⌃ needed; macOS's own
  combinations; ⌘ and a key alone), then the new combination is registered before the old one is let go, so one another
  app holds leaves the old shortcut working. The page gets `orbitApp.paletteShortcut` with the result.
- Keys are taken by their place (`KeyboardEvent.code` → Carbon key code), as Carbon does, and named as on a US
  keyboard: letters, digits, punctuation, Space, F1–F12.
- The menu-bar item's *Palette* shows the same keys (no keys when off); a tooltip says when another app holds them.
- Real for Windows has no palette panel and no such message.

## Interface zoom (`Zoom.swift`)

View → Actual Size ⌘0, Zoom In ⌘+ (⌘= works too) and Zoom Out ⌘− set WebKit's `pageZoom`, as in Safari. The levels
are 50–200 % in browser-like steps. One level applies to the main window and the palette panel (the panel grows with
it), and it is kept in the app's defaults (`interfaceZoom`). The web page never handles these keys, so in a browser
they stay the browser's own zoom.

## Mobile layout

View → Mobile Layout calls `orbitApp.switchLayout()`: the page goes to the mobile layout, or back to the
desktop one, as the switch next to Real in its title bar does. The page keeps the choice (SPEC.md, *The mobile layout*) and reports it with the `layout`
message. In a window narrower than 768 px the item is checked and disabled: there is no other layout.

## Menu bar

The menu-bar item lists:
- Spaces, each with its window state (open/closed, saved Xs ago) and Enter / Close / Show in Real. A Space of
  another machine shows that machine's name and state instead ("Work · lab  online") and only Show in Real. Two
  Spaces with the same title also show their folders ("~/work/personal").
- Agents that need input or just finished; clicking one opens it.
- Open Orbit (⌘O in menu)
- Palette, with its shortcut (⌥Space unless changed in Settings)
- Launch at Login (toggle, off by default)
- Quit

The data comes from `/api/spaces`, polled every 10 s (with `/api/machines` while a Space of another machine is
listed, for its name), and `/ws/events`.

Closing the main window keeps the app running in the menu bar, with no Dock icon while no window is shown.

## App icon

Settings → Appearance → **App Icon**: Classic (the app's own, the default) and nine others. All sizes come from one place,
the SVG drawings in `app/tools/app-icons/drawings.mjs`; `node app/tools/app-icons/make.mjs` writes the pictures of every
client, which are committed. 16 to 32 px are drawn for their size.

- **Mac** (`AppIcon.swift`): the choice is `appIcon` in the app's defaults. While Real runs it sets
  `NSApp.applicationIconImage` (Dock, ⌘Tab), again after each change of the activation policy. While Real is
  closed and kept in the Dock, `RealDockTile.docktileplugin` (`NSDockTilePlugIn`, loaded by the Dock's own process) draws
  it: it reads the same default and hears of a change from the notification `<bundle id>.appIcon`. For Classic both
  show nothing of their own. **Nothing is written into Real.app**: an icon set on the bundle
  (`NSWorkspace.setIcon`) makes `codesign --verify --strict` refuse it, and updates and permissions depend on the
  signature. So Finder, Spotlight and a closed Real that is not kept in the Dock show Classic; Settings says so.
- **Windows** (`AppIcons.cs`): the choice is `appIcon` in `settings.json`, the pictures are `icons\<id>.ico` beside
  Real.exe. The window, the taskbar button and the notification-area icon change at once. The user's shortcuts that start
  this Real.exe (Start menu, desktop, pinned to the taskbar) get the picture as their icon; no shortcut is made and no
  administrator is needed. The installer makes its shortcuts again at each update, so each start puts the icon back.
  Real.exe, the installer and Installed apps keep Classic. The Store version has no choice: its icons belong to the package.
- **iPhone** (`AppIcons.swift`): alternate icons in the asset catalog, light, dark and tinted, set with
  `setAlternateIconName`; iOS says so in its own message.

## Updates (`Updater.swift`)

Real updates itself from its GitHub releases: `Real-update.dmg`, the same bytes as the `Real.dmg` the website links
to under another name, so GitHub's download count of `Real.dmg` is new installs and that of `Real-update.dmg` is
updates (`app/release.sh` uploads both). A release without `Real-update.dmg` (0.10.1 and older) gives `Real.dmg`.

- **Check**: `api.github.com/repos/RazinAleksandr/real-app/releases/latest`, 30 s after launch and every 6 hours, only
  for a copy in `/Applications` or `~/Applications` that the user can write to; also Real → Check for Updates… and
  Settings → About. A newer, final release with an https `Real-update.dmg` (or `Real.dmg`) is `available`: the page shows a toast that counts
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

The self-test checks the version order, the release parsing (with its text, and `Real-update.dmg` chosen before
`Real.dmg`), a check against a feed file, a copy of
the app (accepted) and the same copy with one changed file (refused), an image with an unsigned app (refused) and the
install script.

## Signing

Ad-hoc signatures change on every build, and macOS then forgets the Accessibility permission. The build therefore
signs with a stable identity kept in Real's own keychain, `~/.config/orbit/signing/orbit-signing.keychain-db`. That
keychain is created on the first build and never touches the login keychain.

- **Developer ID** (releases, the owner's Mac): when the keychain holds a "Developer ID Application" identity,
  `build.sh` signs with it, inside out (node-pty's addon and helper, `node`, the Dock tile plugin, the app), every piece with the hardened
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

## Real for Windows (`windows/`)

The same server and web UI in a Windows app: `Real.exe`, a C# shell (WinForms, .NET Framework 4.8, which every
Windows 10 1903+ and Windows 11 has) around WebView2, the Edge engine Windows ships. It needs no runtime of its own
and no administrator: `Real-Setup.exe` installs it for the current user.

```
%LOCALAPPDATA%\Programs\Real\
  Real.exe, Real.exe.config               the shell (windows/Sources/*.cs)
  Microsoft.Web.WebView2.Core.dll, runtimes\win-x64\native\WebView2Loader.dll
  resources\node\node.exe                 Node, pinned in build.ps1 (win-x64, its SHA-256 checked)
  resources\server\                       server/ with its production packages (node-pty's win32-x64 prebuilds)
  resources\web\                          web/dist
  unins000.exe                            the uninstaller (also how the updater knows the installer put it there)
```

**What differs from the Mac.** There is no `ctx`, so the server reports `capabilities: {host: 'windows', windows:
false, vscode: false}` in `/api/health`; the page then hides Space windows (Enter/Close) and Open in VS Code, and the
server answers those routes with 404 `not_available`. Autosave is off, and a Space's Claude account is switched by
the server itself (no `ctx`). There is no palette hotkey or panel, no Quick Look (a click on a file link opens it in
its app; programs, scripts and shortcuts are only shown in File Explorer, never started), and files dropped on a chat
are uploaded (`POST /api/uploads`) as in a browser. Notifications are Windows toasts from the notification-area icon.

**Server.** Started as `resources\node\node.exe resources\server\index.js`, like on the Mac, with: `PATH` as a new
sign-in would have it (the system's and the user's from the registry, then the app's own), `ORBIT_WEB_DIST`,
`ORBIT_NO_OSNOTIFY=1`, `ORBIT_APP=1`, `ORBIT_PORT`, `ORBIT_PARENT_PID`, and `ORBIT_STDIN_LIFELINE=1`; `CLAUDE_CONFIG_DIR`
and `NODE_OPTIONS` are removed. Windows has no SIGTERM: Quit closes the server's stdin, which stops it as SIGTERM does,
and kills it after 3 s. Before that, Quit (from the notification area, an update's install, `--quit`) asks the page to
save what it has not saved yet: `orbitApp.saveAll()` through the DevTools protocol's `Runtime.evaluate` with
`awaitPromise` (ExecuteScriptAsync does not wait for a Promise), at most 2 s. When Windows shuts down or signs out the
call goes without waiting. Its output goes to `%USERPROFILE%\.config\orbit\server.log` (5 MB, then `server.log.1`); the
shell's own log is `windows-app.log` next to it. A healthy server already on the port is shared; Real's own is
restarted with backoff (1 → 30 s) when it exits and replaced when it stops answering for 30 s. It is not put in a job
object, so Claude Code's background sessions outlive Real, as on the Mac.

On Windows the server finds programs itself (`server/lib/launch.js`): `spawn()` runs only `.exe` files, while
`claude` may be an `.exe` and `codex` an npm `.cmd` shim. A shim is run as the program or script it starts, never
through `cmd.exe` (a prompt in an argument could break out of its quoting); a `.cmd` that is not an npm, pnpm or Yarn
shim is not run at all. Folders shared between accounts are junctions, files are symbolic links or copies, and files
are replaced with retries while another process holds them. Codex's app-server and its native terminals connect to Real over
loopback TCP with a random token each, because Node on Windows has no Unix sockets (SPEC.md, Codex).

**Bridge.** The page posts with `window.chrome.webview.postMessage(msg)`; the shell calls `window.orbitApp.X(…)` with
`ExecuteScriptAsync`, and only after `ready` (calls made before wait for it). Only the server's origin
(`http://127.0.0.1:<port>`) is listened to. Handled: `ready`, `zoom`, `theme`, `pickFolder` (the Explorer folder
dialog), `openFile` and `previewFile` (the file's app), `openFolder` (File Explorer), `update`, `openAgent`;
`enterSpace`/`closeSpace` answer `spaceEvent` `failed`.

**The demo.** Try the Demo (the first screen before any Space, and Settings → About) loads `/?fixtures=1&demo=app` in
the same window: the sample world of `web/src/fixtures.js`, for a look around without Claude Code or Codex. The page
keeps the demo's layout and settings under its own keys (`orbit.demo.*`) and posts only `ready`, `theme`, `zoom` and
`update`, so nothing it shows reaches the computer. A bar above every view, wide or narrow, says the
chats are samples and has Leave the Demo (also in Settings → About), which loads Real again; so does a click on a real chat's notification, at that chat.

**Window.** The title bar takes the page's colours (`theme`) and shows the icon and "Real", so the page's own title row
has a home icon instead of them (`appHost()` in `web/src/app.js`). Ctrl+= (Ctrl++), Ctrl+- and Ctrl+0 zoom 50–200 % like
Real.app (WebView2's own zoom, browser keys, autofill and the browser's context-menu items are off). Closing the
window keeps Real in the notification area (a one-time toast says so); its menu has Open Real, the chats that need
input or just finished, Launch at Login (the per-user Run key, `Real.exe --background`), Check for Updates… and Quit
Real. The window's place, size and zoom are kept in `%LOCALAPPDATA%\Real\settings.json`, the WebView2 profile in
`%LOCALAPPDATA%\Real\WebView2`. A WebView2 process that crashes is reloaded; a page that fails to load shows a status
page until the server answers again.

**One copy per session.** The first `Real.exe` holds the mutex `Real-App` and listens on a named pipe; a second start
asks it to show its window and exits. `Real.exe --quit` asks the running copy to quit and returns when it has
(the installer and uninstaller use it); `--port N` picks the port; `--self-test` is below.

**Updates.** As on the Mac (30 s after launch, every 6 hours, Check for Updates…, Settings → About), from the same
GitHub release, which carries `Real-Setup.exe` next to `Real.dmg` and the same installer again as `Real-update.exe`:
the updater takes `Real-update.exe` (`Real-Setup.exe` in older releases), so GitHub counts installs and updates apart.
Only a copy the installer put in place updates itself. Update downloads the installer to `%LOCALAPPDATA%\Real\Update`; its SHA-256 must be the digest GitHub lists
for the asset and its version resource the release's version. Restart to update starts it with `/SILENT /RELAUNCH`
and quits Real; the installer waits for Real to exit, replaces the app and starts the new version.

**Installer** (`windows/installer/Real.iss`, Inno Setup 6). Per user, no administrator, Windows 10 1903 or later,
x64 (Windows on Arm runs it emulated). It asks a running Real to quit first, installs the WebView2 runtime when it is
missing (Microsoft's bootstrapper, bundled), adds a Start menu shortcut (a desktop one and Start at sign-in are
options) and an entry in Settings → Apps. An update replaces `resources\` whole, so no file of an older version stays.
The uninstaller quits Real and removes the app, the shortcuts and Launch at Login; settings and chats
(`%USERPROFILE%\.config\orbit`, `%LOCALAPPDATA%\Real`, `~\.claude`) stay.

**Build** (`windows/build.ps1`, on Windows): Node's zip (pinned SHA-256), `npm ci --omit=dev` in a copy of the server
(node-pty is checked to run a program in a ConPTY with the bundled node), `web/dist`, the icon and the installer's
pictures (`windows/icon.ps1`), `dotnet build`, a check that no file holds the build machine's home path, then ISCC.
The `windows` workflow builds it for every pull request and push to `main` or `deploy`, installs it silently, checks
its icon everywhere, runs the installed app's self-test, starts it twice, updates it while it runs, quits it and
uninstalls it; the installer of a push to `main` is the one `app/release.sh` attaches to the release.

**Icon.** `Real.ico` has every size Windows asks for: 16, 20, 24, 32, 40, 48, 64, 96, 128 and 256 px. From 40 px up it
is the Mac icon (`app/Resources/AppIcon.png`) cropped to its rounded square. At 16 to 32 px the R. is drawn again from
`web/public/icon.svg`: flat, a little larger, the letter's height and edges on whole pixels and the dot a pixel clear
of it, so it stays readable; a thin light edge shows the square on a dark taskbar. It is Real.exe's icon resource (shortcuts, Settings → Apps, a pinned taskbar button), the
window's icon at the system's size (title bar, taskbar, Alt+Tab), the notification area's, and Setup's and the
uninstaller's (`SetupIconFile`). The installer's pictures, Real's icon on the dark of its square for the Finished page
and on white for the header, come from the same script. The workflow compares what Windows extracts from
Real-Setup.exe, Real.exe and the uninstaller with `Real.ico` frame by frame, checks the shortcuts and Settings → Apps
point at Real.exe, and keeps the PNGs as the `icons` artifact.

**Self-test** (`Real.exe --self-test [--port 47803] [--out file]`, a scratch home unless `ORBIT_HOME` is set): version
order, release parsing (a draft, a pre-release, no installer, no SHA-256 digest), update checks against feed files,
the downloaded-installer checks (digest and version), the file-opening rules, the icon (every size in `Real.ico`, the
window's at the system's size, Real.exe's own resource), the other app icons and the shortcuts that get them (in a scratch folder), Launch at Login (under a test name),
the instance pipe, the zoom steps, the Store version's rules (below), then the bundled server (started, healthy, a Windows host, the app's version), the
event stream, the web UI in WebView2 (`ready` through the bridge, `orbitApp`, zoom both ways, a message from the page,
`saveAll` answering, a page that never answers holding Quit only until the timeout, the demo opened and left) and Quit stopping the server
within 6 s.

**Signing.** Releases are not code-signed yet, so Windows SmartScreen warns on the first run of a downloaded
`Real-Setup.exe` ("More info" → "Run anyway"). With a code-signing certificate (Azure Trusted Signing or an OV/EV
certificate), `build.ps1` should sign `Real.exe` and the installer, and the updater should then also require the
installer's signer to be the running app's. The Microsoft Store version has no such warning: the Store signs it.

### The Microsoft Store version (`windows/msix.ps1`, `windows/store/`)

The same build as an MSIX package, `windows/build/Real.msix` (x64, Windows 10 2004 or later), next to
`Real-Setup.exe`, which does not change. `StorePackage.IsPackaged` (the process has a package family name) is what the
shell asks; everything else is the same code. What to send to the Store is in [windows/store/README.md](windows/store/README.md).

**Outside the package.** Windows gives a packaged app, and every program it starts, a private copy of AppData and of
`HKCU\Software`: Claude Code, Codex and npm started from such a Real would save their sign-ins and packages where no other
terminal sees them. Programs outside the package are not redirected, but cannot run files that are in it. So
Real.exe stays in the package, and at its start copies `resources\` to its data folder and runs the server from there:

```
%LOCALAPPDATA%\Packages\<package family>\LocalCache\
  runtime\node-<12 digits of its SHA-256>\node.exe    the same path until Node changes: Windows Firewall remembers it
  runtime\<Real's version>\server, web
  Real\                                               settings.json and the WebView2 profile
```

The copied `node.exe` has no package identity, so it and all it starts work with the user's own files, as from any
terminal, and a chat made in one can go on in the other. `StoreRuntime.Prepare()` compares every file with
`resources\files.sha256` at each start, puts back what is missing or changed, refuses to run when the package's own file
is damaged, and deletes other versions. Windows removes the whole data folder when Real is uninstalled; settings, Spaces
and chats in the user's profile stay. The package asks for one restricted capability, `runFullTrust`. (Turning the
redirection off needs another one, `unvirtualizedResources`, which Microsoft intends for games.)

**Next to the installer's version.** Both use the same `%USERPROFILE%\.config\orbit`, mutex, pipe and port: one Real
runs at a time, a second start shows the first one's window, and both have the same Spaces and chats.

**Version.** The Store wants a first number above 0 and keeps the fourth for itself: Real `a.b.c` is package
`a+1.b.c.0`, so 0.9.1 is 1.9.1.0 and 1.0.0 is 2.0.0.0. Real itself always shows its own version.

**Updates and sign-in.** The Store updates it: Real neither checks nor downloads, the notification-area menu has no
Check for Updates…, and Settings → About says "The Microsoft Store updates Real" with a button to its page there
(`updateState` has `store: true`). Launch at Login is the package's startup task (`RealAtLogin`, off at first); when the user
turned it off in Windows, only Windows can turn it on again, so Real opens that page of Settings.

**Identity.** The package's name and publisher are the ones Partner Center gives: `REAL_STORE_NAME`,
`REAL_STORE_PUBLISHER`, `REAL_STORE_PUBLISHER_NAME` and, when the name is another one, `REAL_STORE_DISPLAY_NAME`
(repository variables in the workflow). Without them the package has test values.

**Build and checks.** `windows\build.ps1`, then `windows\msix.ps1` (the Windows SDK's makepri and makeappx). The package is
not signed: the Store signs it. The `windows` workflow signs a copy with a test certificate, installs it and runs
the self-test as the package (the copy and its repair, the version, that what the server starts is outside the package and
writes to the user's own AppData, the startup task, the demo). Then it starts it next to the installer's version, updates it
while it runs, quits it, removes it and runs the Windows App Certification Kit. `Real.msix`, the kit's report and a
picture of the demo are its `Real-msix` artifact. Started by hand, the workflow also makes the listing's pictures
(`Real-store-pictures`).

