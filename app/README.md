# Real.app

The native macOS shell of Real (formerly Orbit): AppKit + WebKit, plain `swiftc`, no Xcode project and no dependencies. It bundles
and supervises the Orbit server, shows the web UI in one window, and adds what a browser tab cannot: the menu-bar
item, the ⌥Space palette, notifications, launch at login and a desktop per Space. The design and the native ↔ web
contract are in [`../APP.md`](../APP.md).

## Build and install

```sh
(cd server && npm install)          # once
(cd web && npm install && npm run build)
cd app
make                                # = ./build.sh → app/build/Real.app
make install                        # quits a running Orbit, replaces /Applications/Real.app, registers it
make test                           # headless self-test (attaches to a running server, read-only)
make test-bundled                   # self-test that starts the bundled server on port 47803, scratch ORBIT_HOME
make dmg                            # build/Real.dmg: the app and an Applications link to drag it onto
make release                        # from real-main: Real.dmg → GitHub release v<server/package.json version>
```

`build.sh` needs Node 22 on PATH (an official build that links only macOS libraries; it is copied into the app),
`web/dist`, and `~/work/projects/contexts/ctx` (or `ORBIT_CTX_SRC`). It builds into `build/Real.app.partial` and
moves the result into place only when every step passed. It stages:

| Bundle path | From |
|---|---|
| `Contents/MacOS/Real` | `Sources/*.swift` (Swift 5 mode, complete concurrency checking, arm64, macOS 13.3+) |
| `Resources/node` | `$(command -v node)`, keeps its own signature |
| `Resources/server` | `server/` without tests, `npm ci --omit=dev` (falls back to copying `node_modules` offline); node-pty is checked by spawning a PTY with the bundled node |
| `Resources/web` | `web/dist` |
| `Resources/ctx` | `ctx.py`, `chrome_snss.py` and a `ctx` wrapper (system Python when the Command Line Tools are installed, else `python3`) |
| `Resources/Orbit.icns` | `web/dist/icon.svg` |

### Signing

Ad-hoc signatures change with every build, and macOS then forgets the Accessibility permission. The first build
creates a self-signed code-signing certificate "Orbit Local Signing" in its own keychain,
`~/.config/orbit/signing/orbit-signing.keychain-db` (random password in `keychain-password` next to it, mode
0600). The designated requirement becomes `identifier "local.orbit.app" and certificate leaf = H"…"`, which stays
the same across builds. The certificate is not trusted system-wide and does not need to be: codesign signs with it
and macOS keys permissions to it. codesign only finds identities in keychains on the user's search list, so
`build.sh` adds the signing keychain for the duration of the codesign call and removes it right after. The login
keychain and trust settings are never touched. If signing with the identity fails, the build falls back to ad-hoc
and says so. Delete `~/.config/orbit/signing` to start over (permissions then have to be granted once more).

### Release

`release.sh` builds from `main` only (clean and pushed), installs server and web dependencies from the lockfiles,
runs `build.sh dmg`, checks the image (the app's signature, no `/Users/<you>` paths, none of the private patterns)
and publishes `Real.dmg` as release `v<version>` with `gh`. The website links to
`releases/latest/download/Real.dmg`, so the asset keeps that name. Bump `server/package.json`'s version for the next
release. The DMG window (`dmg/settings.py`, background from `tools/make-dmg-background.swift`) is written by
[dmgbuild](https://github.com/dmgbuild/dmgbuild), installed once into `build/.dmgbuild`, without scripting Finder.

Real has no Apple Developer ID, so it is not notarized: Gatekeeper stops the first launch of a downloaded copy until
the user clicks Open Anyway in System Settings → Privacy & Security. The bundle is signed with the local certificate
above, so its designated requirement, and with it the Accessibility permission, stays the same across releases built
on the same Mac. A downloaded copy is quarantined file by file, and macOS would kill node-pty's unsigned
`spawn-helper` (every terminal), so at launch `Quarantine.swift` removes the attribute from Real's own bundle.

## Run

The app attaches to a healthy server already on the port (a dev server: `cd server && node index.js`) and never
starts or stops it. Otherwise it starts the bundled one, `Resources/node Resources/server/index.js`, with PATH from
the login shell and `ORBIT_WEB_DIST`, `ORBIT_CTX_BIN`, `ORBIT_NO_OSNOTIFY=1`, `ORBIT_APP=1`, `ORBIT_PORT`. Output goes
to `~/.config/orbit/server.log` (rotated at 5 MB). The server is restarted with backoff (1, 2, 4 … 30 s) when it
exits, replaced when it stops answering for 30 s, and stopped with SIGTERM (SIGKILL after 3 s) when the app quits.
If the dev server goes away for 15 s, the bundled server takes over the port. A server left behind by a crashed run
(recorded in `~/.config/orbit/app-server.pid`) is stopped at the next launch.

Launch options for development: `--port N` (another port; the bundled server starts there),
`--self-test`, `--ui-smoke N` (run for N seconds without taking the keyboard, print the state, quit),
`--desktops-dump` (Mission Control's accessibility tree; opens Mission Control).

## Architecture

`App.swift` is the composition root: it builds the parts below and connects them with closures. Every UI type is
`@MainActor`; network and process work is async and never blocks the main thread.

| File | Responsibility |
|---|---|
| `App.swift` | Entry point, `AppDelegate` wiring, activation policy (Dock icon only while the window is shown), main menu |
| `ServerController.swift` | Attach or spawn, restart with backoff, health watch, stop on quit; login-shell PATH; log and pid files |
| `OrbitClient.swift` | Async HTTP client of the API; `EventStream`: `/ws/events` with reconnect |
| `Models.swift` | Lenient `Decodable` models (Space, Agent, notify frames), dates |
| `AppState.swift` | Spaces, agents, recently finished, Space phases; the menu reads it on open |
| `WebBridge.swift` | `orbit` message handler (weak proxy, origin check, typed messages), `orbitApp.*` calls queued until `ready` |
| `MainWindow.swift` | The window and its web view; external links open in the browser |
| `PalettePanel.swift` | Floating transparent panel on `/?palette=1`, centred on the active screen |
| `HotKey.swift` | ⌥Space through Carbon `RegisterEventHotKey` (no Accessibility needed) |
| `StatusMenu.swift` | Menu-bar item and menu, rebuilt from `AppState` on open |
| `Notifications.swift` | "X needs input" / "X finished"; a click opens the agent |
| `LoginItem.swift` | `SMAppService.mainApp`, off unless the user turns it on |
| `SpaceController.swift` | Enter / Close flows, one operation at a time; remembers Orbit's desktop per Space |
| `Desktops.swift` | Mission Control: create, switch, remove desktops (owned separately) |
| `SelfTest.swift` | `--self-test` and the headless runner |
| `Support.swift` | Launch options, paths, endpoint, logging, backoff |

## Permissions

| Permission | Why | When |
|---|---|---|
| Notifications | Agent notifications | Asked at first launch |
| Automation (Chrome, System Events, VS Code) | ctx saves and restores windows over AppleScript; macOS attributes it to Orbit | First Space save/open |
| Accessibility | A desktop per Space (Mission Control) | Only when the user picks *Grant Accessibility…* in the menu; without it, windows open on the current desktop |
| Login item | Launch at Login | Only when the user turns it on |

The ⌥Space hot key needs no permission. Logs: `log stream --predicate 'subsystem == "local.orbit.app"'`.
