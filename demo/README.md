# Real: the 40-second video guide

Outputs are written to `demo/out/`:

| File | What |
|---|---|
| `real-guide-ru.mp4` | main version, Russian captions and voice-over |
| `real-guide-en.mp4` | English captions and voice-over, same visuals |
| `real-guide-{ru,en}-poster.png` | poster (end card, 39 s), 1920×1200 |
| `real-guide-ru.gif` | 960×600, 10 fps, silent |

Each MP4 and its poster are also copied to `web/public/demo/`: the app's "Watch the video" button (in the guide on
the main screen and behind "?") plays them, and the website copies them too (`site/build.mjs`). Rebuild `web/`
afterwards (`--build` builds before rendering, so run `npm run build` once more to ship the new files).

Video: 40.0 s, 30 fps, 1920×1200, H.264 (crf 18, yuv420p, BT.709, `+faststart`). Audio: the voice-over, AAC 160 kb/s,
loudness-normalised to −16 LUFS.

## Re-render

```sh
node demo/record.mjs --lang all --build    # npm run build in web/, then RU (+GIF), then EN
node demo/record.mjs --lang ru             # just the RU video, poster and GIF (web/dist must exist)
node demo/record.mjs --lang en --stills 6.5,24.2,27.5,39.5   # PNG stills to demo/out/stills/ (video seconds)
```

`--clean` renders without captions or voice (`real-guide-<lang>-clean.mp4`, not copied to `web/public/demo/`): the
website's clips are cut from it (`site/tools/make-media.mjs`). Other options are `--scale 2` (device scale; frames are
downscaled by ffmpeg), `--poster 39`, `--no-voice` and `--no-gif`. One render takes about a minute and runs one
headless Chromium and one ffmpeg process. The languages render one after the other.

## Social promo

A second cut for posts on X, LinkedIn and Telegram: 40 s, 1920×1080, 30 fps, no voice, captions in English or
Russian. The Mac and a phone share the frame: the Map, an answer from the phone that the Mac picks up, ⌥Space from
another app, the Board, AJournal, Proactive, and an end card with the site and the repository. It runs the website's
live copy of the app (`site/static/live`, the sample world with boards, notes and Proactive moments), so it needs no
`web/dist`. The scene is `demo/promo/` (`promo.html`, `promo.js`, `promo.css`, the timing in `timeline.js`, the
words in `text.js`).

```sh
node demo/record.mjs --cut promo --lang all --poster 10.5   # demo/out/real-promo-{en,ru}.mp4 and their posters
node demo/record.mjs --cut promo --lang en --stills 7,15.8,22.8,31.8
```

`--cut short` is a 13 s loop for feeds, filmed for a small screen: it opens and closes on the same end card, so a
feed loops it without a seam, and has four beats with one large line each (an answer from the phone that the Mac
picks up, the agent's sticky on the Board, its note in AJournal, Proactive's card sent with Yes). The camera stays close, so the app's text
reads at 480 px wide. The scene is `short.html`, `short.js` and `short.css` in `demo/promo/`.

```sh
node demo/record.mjs --cut short --lang all                 # demo/out/real-promo-short-{en,ru}.mp4
```

`--cut yc` is a 15 s loop in English, in a wide frame (1920×1080) and a tall one for TikTok and Reels (1080×1920:
the window on top, the phone under its corner, the caption beside the phone, clear of the feed's bars). Every beat
shows the Mac and the phone at once: the Map of five Spaces, alive, with an answer from the phone; "Explain it on the
board" sent from the phone, the agent's sticky notes on the Mac's board (`orbit sticky --to`) and its steps on the
phone; the note landing in AJournal on both; Proactive's list on the phone, Yes, and the chat at work on the Mac. It
runs the web UI of this checkout (`web/`), built by `yc-live.mjs` with a richer sample world (`yc-world.mjs` patches
the `?demo=simple` fixtures at build time; nothing in `web/` changes). The scene is `yc.html`, `yc.js` and `yc.css`.

```sh
node demo/promo/yc-live.mjs                                   # demo/out/yc-live
node demo/record.mjs --cut yc --format all --poster 0         # demo/out/real-promo-yc-{16x9,9x16}.mp4, covers
node demo/record.mjs --cut yc --format 9x16 --stills 4.6,12.4 # stills to check one frame
```

Requirements: `web/node_modules` (Playwright with Chromium, from `npm install` in web/) and `ffmpeg` on PATH.

## The READMEs' pictures

The three READMEs are one day along one blue thread, as on the website: slices that stand one under another without a
gap, each an SVG with the words and a window of Real in it and the thread drawn over them. `readme/make.mjs` makes them
in three languages, wide and for a phone, one look for GitHub's dark and light pages, from the windows in `assets/readme/shots/`, which
`readme/shots.mjs` takes from a built web UI:

```sh
node demo/readme/shots.mjs http://127.0.0.1:47830/   # only when the UI changed
node demo/readme/make.mjs                            # the words are at the top of this file
```

Only what is released goes in; the last slice says "In the next version". When that is out, change it there and in the
READMEs' alt texts.

## Voice-over

The words are in `captions.js` (`voice`, one line per beat; the Russian lines spell English names as they are said,
"Рил", "Опшн Спейс"). `voice.mjs` speaks them with [Piper](https://github.com/OHF-Voice/piper1-gpl), a local neural
text-to-speech engine (no account, nothing leaves the machine), and writes `assets/voice/<lang>-<n>.m4a` plus their
lengths in `voice.json`. The clips are committed, so rendering does not need Piper; run `voice.mjs` only after changing
the words or the voice:

```sh
python3 -m venv ~/.cache/real-demo/venv && ~/.cache/real-demo/venv/bin/pip install piper-tts   # once
node demo/voice.mjs                                   # both languages: en_US-mike-medium, ru_RU-dmitri-medium
node demo/voice.mjs --lang en --en en_US-joe-medium   # another voice (they download to ~/.cache/real-demo/voices)
node demo/record.mjs --lang all --voice-only         # put the new clips on the last render, no frames rendered
```

Pick a voice by the licence of the recordings it was trained on (the `MODEL_CARD` of each voice in
[piper-voices](https://huggingface.co/rhasspy/piper-voices)): the video is public, so only CC0, public-domain or CC BY
voices. Many good-sounding ones (ryan, ruslan, lessac, hfc_male) are trained on non-commercial recordings.

`record.mjs` starts each clip at its cue (`timeline.js` → `VOICE`) and warns if a clip would run into the next one;
then shorten the line or move the cue. Any other engine works too: put its clips in `assets/voice/` under the same
names and write their lengths into `voice.json`.

## Storyboard

One idea per beat, each final state held 1.5 s or more. Video seconds; the times live in `timeline.js`, shared with
the recorder and the website's clip cutter. The Mac story keeps its own clock ("story time", the first 30 s cut) and
each beat is stretched to its place, so the voice fits.

| Time, s | Beat | What happens on screen | Voice-over (EN) |
|---|---|---|---|
| 0–3.2 | Title | The R. icon, "Real" and "All your coding agents. One place." | Real. All your coding agents, in one place. |
| 3.2–9.2 | Map | The three Spaces fill the screen. A ring marks the working chat (`onboarding-flow`), then the one that needs input (`dark-mode`) | Every Space, project and chat, on one live map… |
| 9.2–14.2 | Open a chat | The cursor double-clicks `dark-mode`; its terminal tab opens on the agent's session asking a question | Double-click, and you are in the real session… |
| 14.2–21 | ⌥Space | Notes is in front, with "Add tests for login" on a to-do. ⌥Space opens the palette, "add tests for login" is typed and routed to `write-tests` (Acme / api). Enter brings Real forward with that chat open and the text typed in; the camera pulls back to the whole window | Press Option Space, type a task… |
| 21–29 | Phone | The Mac steps back, a phone comes in on its lock screen. A push: "dark-mode needs input". A tap opens the real phone page on that chat, a tap answers the question, a tap opens the same session's terminal with its key row | Away from your desk? Real pings your phone… |
| 29–34.4 | Enter a Space | The camera shows the sidebar: Acme's account `you@acme.example` and Enter. Click Enter: a new desktop slides in, and Acme's browser and editor come back where they were | Enter a Space, and your desk comes back… |
| 34.4–40 | End | The website's header: "All your coding agents. One place.", the two IDE lines as the voice says them, "Verified: Claude Code · Codex", "Open source · MIT" and the repository's address | You don't need an IDE for code. You need an IDE for agents. Open source. |

Captions, the end card and the voice-over live in `captions.js`. When another coding agent is verified, add it to
`endAgents` there (and to `AGENTS` in `site/build.mjs`) and re-render.

## How it works

- `stage.html`, `stage.css` and `stage.js` form the stage page. It draws a 1920×1200 frame with a mock Mac screen
  (1280×800 logical, so the UI reads large). The real built web UI (`web/dist`) runs in three iframes: the main window,
  the palette and the phone (390 px wide, which is the UI's phone layout; `&stage=phone` keeps the recorder from
  stubbing the native bridge there). The stage draws everything else: the desktops, the menu bar, the Notes, browser
  and editor windows, the phone's body, lock screen and push, the cursor, the taps, the keycaps and the highlight rings.
- `stage.frame(t)` is a pure function of the video time t (it maps t to story time for the Mac, timeline.js). It sets the camera, captions and overlays, and returns input
  actions (mouse moves, clicks, a double-click, typing, key presses) that the recorder sends with Playwright's real
  mouse and keyboard. The UI reacts to these as it would to real input.
- The stage also plays the native app. The UI's `webkit.messageHandlers` bridge is stubbed into
  `parent.stageBridge`, and the stage calls back `orbitApp.openPalette`, `openAgent` and `spaceEvent` at fixed times.
  On the phone it opens `dark-mode` before the video starts and clicks the answer and the Terminal tab itself.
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
macOS. So are the phone's body, its lock screen and the push (worded as Real's server words it: "<chat> needs input"
and the agent's question); the page on the phone is the real web UI. The Claude Code terminal is the fixtures fake
TUI. The voice is synthetic (Piper).
