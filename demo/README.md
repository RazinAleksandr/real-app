# Real: the 30-second video guide

Outputs are written to `demo/out/`:

| File | What |
|---|---|
| `real-guide-30s-ru.mp4` | main version, Russian captions |
| `real-guide-30s-en.mp4` | English captions, same visuals |
| `real-guide-30s-{ru,en}-poster.png` | poster (end card, 29 s), 1920×1200 |
| `real-guide-30s-ru.gif` | 960×600, 10 fps, about 5 MB |

Each MP4 and its poster are also copied to `web/public/demo/`: the app's "Watch the demo" button (in the guide on
the main screen and behind "?") plays them. Rebuild `web/` afterwards (`--build` builds before rendering, so run
`npm run build` once more to ship the new files).

Video: 30.0 s, 30 fps, 1920×1200, H.264 (crf 18, yuv420p, BT.709, `+faststart`), no audio.

## Re-render

```sh
cd ~/work/projects/real
node demo/record.mjs --lang all --build    # npm run build in web/, then RU (+GIF), then EN
node demo/record.mjs --lang ru             # just the RU video, poster and GIF (web/dist must exist)
node demo/record.mjs --lang en --stills 3.6,11,16.9,21,23.8   # PNG stills to demo/out/stills/
```

`--clean` renders without captions (`real-guide-30s-<lang>-clean.mp4`, not copied to `web/public/demo/`): the
website's clips are cut from it (`site/tools/make-media.mjs`). Other options are `--scale 2` (device scale; frames are downscaled by ffmpeg), `--poster 29` and `--no-gif`. One render
takes about 40 s and runs one headless Chromium and one ffmpeg process. The languages render one after the other.

Requirements: `web/node_modules` (Playwright with Chromium, from `npm install` in web/) and `ffmpeg` on PATH.

## Storyboard

One idea per beat, each final state held 1.5 s or more.

| Time, s | Beat | What happens on screen |
|---|---|---|
| 0–3 | Title | The R. icon, "Real" and the tagline |
| 3–8 | Map | The three Spaces fill the screen. A ring marks the working chat (`onboarding-flow`), then the one that needs input (`dark-mode`) |
| 8–13 | Open a chat | The cursor double-clicks `dark-mode`; its terminal tab opens on a Claude Code session asking a question |
| 13–19.7 | ⌥Space | Notes is in front, with "Add tests for login" on a to-do. ⌥Space opens the palette, "add tests for login" is typed and routed to `write-tests` (Acme / api). Enter brings Real forward with that chat open and the text typed in |
| 19.8–25 | Enter a Space | The camera shows the sidebar: Acme's account `you@acme.example` and Enter. Click Enter: a new desktop slides in, and Acme's browser and editor (one Claude terminal) come back where they were |
| 25–30 | End | R. Real and three lines, held still |

Captions and all other non-UI text live in `captions.js`.

## How it works

- `stage.html`, `stage.css` and `stage.js` form the stage page. It draws a 1920×1200 frame with a mock Mac screen
  (1280×800 logical, so the UI reads large). The real built web UI (`web/dist`) runs in two iframes: the main window
  and the palette. The stage draws everything else: the desktops, the menu bar, the Notes, browser and editor windows,
  the cursor, the keycaps and the highlight rings.
- `stage.frame(t)` is a pure function of the time t. It sets the camera, captions and overlays, and returns input
  actions (mouse moves, clicks, a double-click, typing, key presses) that the recorder sends with Playwright's real
  mouse and keyboard. The UI reacts to these as it would to real input.
- The stage also plays the native app. The UI's `webkit.messageHandlers` bridge is stubbed into
  `parent.stageBridge`, and the stage calls back `orbitApp.openPalette`, `openAgent` and `spaceEvent` at fixed times.
- `record.mjs` serves `web/dist` and `demo/` from its own local static server. It installs Playwright's fake clock and
  steps virtual time one frame at a time (timers, rAF and CSS animations included), so every render gives the same
  frames whatever the machine's load. Frames are captured at device scale 2 and piped into ffmpeg.

## Fake data only

- The UI runs in fixtures mode with `?fixtures=1&demo=simple`. That flag in `web/src/fixtures.js` swaps in a small
  made-up world:
  - three Spaces: Acme, Side project and Personal;
  - nine chats: one working, one needing input, three open, the rest stopped;
  - accounts `you@acme.example` and `you@example.com`;
  - no random activity, and `window.__realDemo` hooks for the stage.

  Plain `?fixtures=1` (and the smoke test) is unchanged.
- The recorder's server has no proxy, so nothing can reach the live server on :47800. It logs any request that leaves
  127.0.0.1.
- The Notes, browser and editor windows, the desktops and the menu bar are mock HTML with made-up content
  (`board.acme.example`, a sample component). No real window, desktop, name or email is recorded.

## Simulated

The macOS Space switch, the restored windows, the keycaps and the menu bar are drawn by the stage, not recorded from
macOS. The Claude Code terminal is the fixtures fake TUI.
