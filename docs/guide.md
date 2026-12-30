# Real: the full guide

Everything the app does, screen by screen. For a short tour, see the [README](../README.md) or the
[40-second demo](../web/public/demo/real-guide-en.mp4).

- [Getting started](#getting-started): the first-run tour and the checklist
- [Main screen and settings](#main-screen-and-settings)
- [Map](#map)
- [Sidebar and chats](#sidebar-and-chats)
- [⌘K: send a request to the right chat](#k-send-a-request-to-the-right-chat)
- [Spaces: enter and close](#spaces-enter-and-close)
- [Lay out your folders](#lay-out-your-folders): repositories, worktrees, project instructions
- [Agent accounts](#agent-accounts)
- [VS Code](#vs-code)
- [Phone (Remote)](#phone-remote): Real for iPhone, the phone's browser, Real for Android
- [Keyboard shortcuts](#keyboard-shortcuts)
- [CLI](#cli)
- [Real for Windows](#real-for-windows)
- [Limits](#limits)

## Getting started

The first time you open Real without a Space, the tour highlights the controls as you use them.

1. Choose a folder to make a **Space**. Its folders become projects. Existing chats in those folders move into the Space.
2. Click **+** beside a project. Check **Run in** to see where the agent will work. For work across the whole Space, use **General**.
3. Choose an agent, write a first prompt and click **Create**. You can also start an empty chat and send its first message later.
4. Open **Map**. Click a chat once to preview it or twice to open it. Amber means the agent needs you.
5. If a chat is waiting, read the question in its preview. Send an answer there or choose **Skip Step** to continue without sending anything.
6. Open **Inbox** to check questions, finished work and due reminders across your Spaces. An empty Inbox counts too.
7. Open the command palette with ⌘K on Mac or Ctrl+K on Windows. Search for the chat you previewed and open the result.
   On Mac, you can also use your shortcut from another app (⌥Space by default). Turning it off in Settings
   removes the search step. You can skip the search at any time.

The last card links to **AJournal** for notes and reminders, **Board** for sketches and **Wall** for watching several
chats together. Pick one to open it or click **Done**.

- Click outside the highlight, press Esc or choose **Skip Tour** to switch to the **Get started** checklist.
  **Show Me** resumes the tour. Click the title to fold the list or × to close it. It closes itself when you finish the required steps.
- **How Real works** on the start screen or in Help (**?**) has **Take the tour** and **Show checklist**.
  Real remembers your progress between launches. You can reopen a completed checklist until you close it again.
- On a phone the page has three steps: Space, chat, Map. The iPhone app has its own short tour (see
  [Real for iPhone](#real-for-iphone)).

<details>
<summary>See the Map step and the final card</summary>

![The tour highlights an amber chat on the Map so you can preview the question.](../demo/assets/tour/map-light.png)

![The last card opens AJournal, Board or Wall.](../demo/assets/tour/finish-dark.png)

</details>

## Main screen and settings

- **Main screen**, or Home (no tabs open, or the Real mark in the title bar; on Windows, the home icon): the start keys (⌘K, ⌘N, ⌘G, ⌘I), then
  **Needs you**: chats that wait for you or have finished, as cards; a click opens the chat. Below, **Spaces**: one card
  per Space in its colour, with its counts and latest chat; click the card to switch to the Space, or the chat to open
  it. Beside them, the guide "How Real works", in English or Russian, with **Watch the video** (the 40-second video,
  with a voice-over); Settings → Show the guide hides it. Before your first Space the screen is just the start keys
  and the guide. The **?** in the title bar opens the same guide from anywhere.
- **Moving the window** (Real.app on the Mac): drag an empty place in the top bar; a double click there zooms or minimises
  the window, as set in System Settings.
- **Settings** (⌘, or the gear at the bottom of the activity bar): a tab with search. It holds the theme, interface
  zoom, the chat font (family, size, weight, line height, letter spacing, cursor, scrollback, Option as Meta, with a
  live preview), the guide, chat lists, notifications and the list of keyboard shortcuts. Changes apply at once; a
  changed row can be reset alone.
- **The palette's shortcut over any app** (Mac): Settings → Keyboard Shortcuts → *Palette from any app*. Click the keys,
  then type the new shortcut (Esc cancels). It needs ⌘, ⌥ or ⌃, and works at once. If macOS or another app already uses
  it, the row says so and the old one stays. **Turn Off** removes it; the reset button next to the name brings ⌥Space
  back. ⌘K inside Real stays as it is.
- **Zoom**: ⌘+ / ⌘− / ⌘0 make the whole interface larger or smaller (in a browser: the browser's zoom).
- **App icon**: Settings → Appearance → **App Icon** has ten, Classic is the usual one. On the Mac the Dock shows it;
  Finder and Spotlight, and the Dock when Real is closed and not kept there, show Classic. On Windows the window, the
  taskbar, the notification area and your shortcuts show it (not in Real from the Microsoft Store). On the iPhone it is
  in Settings → **App Icon**, for the Home Screen. Each device has its own; Android and the phone page have none.

## Map

⌘G shows every Space as a region, its projects and General as blocks (an empty General is hidden). In each block the
newest chats are labelled chips (name and age, newest first), older ones are dots (name on hover or zoom).

| Status | Looks like |
|---|---|
| open (running, idle) | green with a halo; outlined = open in VS Code |
| working | blue, blinking |
| needs input | amber, blinking faster |
| failed | red |
| not running | grey ring |

A house on a chip means the chat runs in the Space root. Click a region to zoom, click a chat for its card (Open,
Send, Move to project), double-click to open, Esc to step out. Drag a root chat onto a project to reassign it.
The card shows the last prompt and reply with Markdown formatting.

**Teams.** A chat that gives work to other chats (`orbit new`, `orbit send`) has a mark with their number, and a thin
bar that shows how far they are: reported back, working (blue), failed (red), waiting for you (amber). Hover over it or
click it to see its team: lines go to its chats and the rest of the Map steps back. ✓ means the chat reported back, ? that
it stopped without a report. The card lists the team; click a row to go to that chat. When one chat writes to another,
a short spark runs along the line between them.

**Map | Team** at the top left shows a team as a list instead: what waits for you first, then what failed, what is working
and what stopped within the last day. Older chats wait behind **Show N older**. The team at work opens first; the names
above the list switch teams. Each row has the chat's question or last reply and a line of time from
the request to now. Click a row for the chat's card, double-click to open the chat, Esc to go back to the Map. The phone page
has it too, without the lines of time.

If a chat fails or stops without reporting back, Real tells the chat that gave it the work, once: after a minute for a
failure, after 10 minutes when it only finished. The message says it comes from Real. Real stays quiet when you stopped
the chat, wrote to it yourself, or it waits for you.

Hover over a branch or its original chat to see the arrow between them. In the branch's card, click the name next to
**Branched from** to open the original chat.

## Wall: many chats at once

The Wall (⌘E; Ctrl+Shift+E in Real for Windows; or the button under the Map) shows up to 12 chats side by side, each with its live terminal. Use it to
watch a batch of agents and answer the ones that wait.

- **Add chats**: Fill › Everything That Needs Me, Working in <Space>, Running in <Space> or Chats Open as Tabs; Add
  Chat…; *Add to Wall* in a chat's menu; ⌥⏎ on a chat in ⌘K; or drag a chat from the sidebar onto the Wall (onto a
  tile puts it before that tile).
- **Arrange**: chats go in reading order and the columns fit the window (Columns: Auto, 1–4). Drag the gaps between
  tiles to resize them (double-click makes them equal again), drag a tile's title bar onto another tile to swap them.
  Tiles never move on their own.
- **Drive**: click a tile, or ⌘1–⌘9, or ⌥⌘ with an arrow, to give it the keys. Its frame is white (dark in
  the light theme). ⇧⌘I goes to the chat that has waited longest, then the next. ⇧⌘⏎ (or a double-click on the title bar) zooms the tile to the whole Wall and back; while
  zoomed, the bar keeps every chat as a chip, amber when it waits. Terminal | Chat switches a tile to the chat view.
- A tile that waits for you is framed amber with *Needs input*; *Finished* marks a chat that ended a turn since you
  last looked at it. The tab shows how many need input.
- Each Space has its own Wall and keeps it. Layouts › Save Layout As… keeps the set under a name for any Space.
  A− / A+ sets the text size of the Wall's terminals. The trash button clears the Wall (Undo); the chats keep running.
- A chat opened as a tab too shows its terminal in one place at a time; the other place has **Show Here**.

In a narrow window the Wall shows as many columns as fit, at least one. On the phone, the chat screen's **Next** goes to the next chat that needs you.

## Sidebar and chats

- **Left bar**: Spaces (AC, SP, PE in the demo), map, inbox, remote, settings.
- **Sidebar**: Projects, A–Z (every chat about the project; a house mark = it runs in the Space root; **↑↓** next to
  the header's **+** orders them by Recent activity, Name or Chats instead, and the Mac remembers it; while the mouse is
  over the list, projects keep their places),
  General (not about one project, or about the whole Space). In each, pinned chats come first (right-click → *Pin*),
  then the most recent; chats that have been asleep for more than 2 days wait behind *Show N older*.
  Right-click → *Move to Project…* reassigns a root chat (or back to Automatic). Or drag the chat in the sidebar onto a
  project (its name, folded or not, or any of its chats) or onto *General*: the place it can go lights up. A chat that
  runs inside a project folder stays in that project, so nothing lights up for it.
  If a chat is removed elsewhere, its row disappears on the next chat list update. Choosing *Archive* on a
  chat that has already disappeared also clears its row.
- **Tidy up old chats**: when chats pile up, the orb's panel says how many can go to the archive and why: not used for
  14 days, one message only, or their folder is gone. **Archive** takes them all, **Review** lists them by Space and
  project, so one tick keeps a chat, a project or a whole Space (click a name to fold it; ↑ ↓ ← → and Space work too),
  **Not Now** asks again in a month. **Undo** brings the whole batch back. ⌘K → *Tidy Up Chats…* does the same at any
  time, also with Proactive off. Pinned chats, chats that work or wait for you, and the ones with a tab, a Wall tile,
  unsent text or a reminder always stay. After the first time you can turn on *Archive old chats by itself*: once a day,
  with one line in the panel (at the top of the archive when Proactive is off for all of Real). The period and the
  switch are in Settings → Chats.
- **The archive**: ⌘K → *Open Archive*, or the box on the sidebar's *Archived* line. It shows when and why each chat was
  archived; tick several to bring them back. ⌘K finds archived chats too and marks them. Write in one and it is back in
  the list.
- **Delete a chat**: in the archive, right-click → **Delete…**, or **Delete Older Than 30 Days…** at the top. Real asks
  first; it cannot be undone. Real uses the agent's own command, so this works for Codex, OpenCode and Antigravity
  (1.5.19 or later); Claude Code, Qwen Code and Kimi Code have no command for one chat. Sub-agents' chats go with their
  chat. Your code, worktrees, notes and boards stay.
- **Claude Code deletes its own old chats**, 30 days after they were last used, pinned and archived ones too. A pinned chat
  with less than 5 days left says so; a new message keeps it. To keep chats longer, set `cleanupPeriodDays` in Claude
  Code's settings.
- **Branches**: a chat made with `/branch` in Claude Code is a chat of its own in the list (its tooltip names the chat
  it came from). The branch goes on in the first chat's background session, which keeps that chat's id, so the first
  chat cannot run beside it as it is. *Resume* on the first chat says so and, once you confirm, restarts the branch
  as a background session of its own and resumes the first chat under its own id: both run, each with its name.
- **Branch a chat**: right-click it, choose **Branch…**, and press **Enter**. A new chat starts with the
  conversation so far, next to the first one, which goes on as it was: try another way without losing the first.
  Type a name if you want one; left empty, the branch gets the agent's name (Claude Code and Codex keep the first
  chat's), and you can rename it later. A chat with no message yet has nothing to branch. A Codex branch's Chat view
  starts at the branch; its terminal shows the whole conversation.
- **Switch chats in Codex**. With `/fork`, the terminal tab follows the branch. It starts in the same project.
  The original chat stays in the sidebar with its name and pin. With `/resume` or `/new`, each chat keeps its
  own settings. After a rewind, Chat shows the conversation you kept and the messages that followed.
- **Which chats are branches**: a branch has a small ⑂ before its name; hover over it (on the iPhone, touch and
  hold the row) to see the chat it was branched from. In its Chat view a thin line marks where it left that chat:
  *Branched from …* opens it. When that chat is gone, the line says *Branched from another chat*. A branch of a branch
  names the chat it was made from. Branches stay ordinary rows in their project, by recency, never nested.
- **Rename a chat**: right-click it, choose **Rename…**, type the new name and press **Enter**. **Esc** cancels.
  The name updates throughout Real and stays with the same chat and history.
- **Move to Space**: right-click a chat → *Move to Space…*, or drag it from the sidebar or the inbox onto a Space in
  the left bar. Any chat can move, wherever it runs (also from Other): it keeps its folder and its account, and only
  shows in the new Space; its project there comes from the files it touched. *Back to …* returns it to the Space of
  its folder.
- **New chat** (⌘N, the **+** on a project or on General, or *New chat* in an empty one): pick the project and
  where it runs (**Run in**): the Space root or the project folder. For a project in Git, Run in lists its copies
  first, with their branches: the main copy is picked, or the copy you picked last time in that project (see
  [Lay out your folders](#lay-out-your-folders)). The name is optional: left empty, the agent names the chat
  (Claude Code and Codex from your first message), and you can rename it later. Leave the first prompt empty to start
  writing in the chat. An agent that is not installed on the computer cannot be picked; for Claude Code the form shows
  the install command. Real offers an agent a few seconds after you install it, without a restart. If you put its
  command in a folder of your own, restart Real once: it reads your terminal's `PATH` when it starts.
  **Permissions** says what the chat may do without asking (see [Permissions of the agents](#permissions-of-the-agents)).
  Codex, Antigravity, Qwen Code, Kimi Code and Orbit open their regular terminals in a new Real tab, ready for your first message. A signed-out Claude account keeps a draft until you send. On a phone, Create asks you to sign in first and then opens the chat. The choice is remembered per Space. With no Space yet, ⌘N
  opens New Space.
- **Google Antigravity** uses the [Antigravity CLI](https://antigravity.google/docs/cli/) on the computer running Real.
  Install `agy`, press **⌘N**, select **Antigravity**, choose a project and press **Create**. You can leave both
  name and prompt blank. The Space header and New Chat show the Google account. Click **Sign in** to open Google
  in your browser. Finish any first-run setup and folder trust in the terminal. **Accounts → Antigravity** shows
  the one Google login shared across Spaces on this computer. **Usage** shows the quota used and reset time for
  each model group the CLI reports. On iPhone, choose Antigravity in New Chat and use Terminal for setup prompts.
  The dot stays blue while a command, background task or subagent runs. After your first message you can stop and
  resume the conversation, or use **Copy Resume Command** to open it from a terminal. Real lists the Antigravity
  conversations you started here. Closing a tab leaves the terminal running. Stopping an empty session discards it.
- **Qwen Code** uses the [Qwen Code CLI](https://github.com/QwenLM/qwen-code) on the computer running Real. Install it
  (`npm i -g @qwen-code/qwen-code`), press **⌘N**, select **Qwen Code**, choose a project and press **Create**. Qwen
  Code signs in inside its own chat: on the first run it asks how to sign in, and `/auth` changes it later (an API key
  of Alibaba Cloud Model Studio, OpenRouter or any OpenAI-compatible service). All Spaces use that one setup; the Space
  header shows the model it runs. Real lists every Qwen Code chat on the computer, shows it in Chat view and finds it in
  search. The dot is blue while it works and amber when it asks for an approval. A chat open in another terminal shows
  as running there: **Move here** closes it there and continues it in Real. **Copy Resume Command** gives
  `qwen --resume <id>`. Branch is not available for Qwen Code chats.
- **Kimi Code** uses the [Kimi Code CLI](https://github.com/MoonshotAI/kimi-code) the same way. Install it
  (`npm i -g @moonshot-ai/kimi-code`), press **⌘N**, select **Kimi Code** and press **Create**. Type `/login` in its chat
  to sign in with a Kimi account, or add a provider's key in `~/.kimi-code/config.toml`; the Space header shows the
  model it runs. The first time Kimi opens a folder it asks whether to trust it: the chat turns amber, and your first
  message is sent once you answer in the terminal. Kimi gives a chat its id with the first message, so a new tab
  follows it then. Real lists every Kimi Code chat on the computer, shows it in Chat view and finds it in search;
  **Copy Resume Command** gives `kimi --session <id>` (run it in the chat's folder). Branch is not available.
- **OpenCode** uses [OpenCode](https://github.com/sst/opencode) 2 the same way. Install it (`npm i -g @opencode/cli`),
  press **⌘N**, select **OpenCode** and press **Create**. It works without signing in, on OpenCode's free models; type
  `/connect` in its chat to add a provider, and set `model` in `~/.config/opencode/opencode.json` to choose the one the
  Space header shows. Real lists every OpenCode chat on the computer, shows it in Chat view and finds it in search. A chat
  can be open in your own terminal and in Real at once. **Stop** also stops the answer OpenCode is writing.
  **Copy Resume Command** gives `opencode -s <id>`. Branch is not available.
- **Orbit** is a small coding agent made alongside Real, and it is new: expect rough edges. It is a separate program
  ([orbit-agent](https://github.com/RazinAleksandr/orbit-agent)). Install it
  (`npm i -g github:RazinAleksandr/orbit-agent`; needs Node 22 or later), press **⌘N**, select **Orbit** and press
  **Create**. It has no sign-in of its own: it runs on the ChatGPT plan the Codex CLI is signed in to (`codex login`), or
  on an API key in `~/.orbit-agent/config.json`. The Space header shows its model; `/model` changes it. Orbit remembers
  what you correct (`/lessons` shows it, `/forget` drops a rule) and speaks up in an open chat when it notices something
  left undone; `/proactive off` turns that off. The chat turns amber when it asks for an approval or has something urgent
  for you. Real lists every Orbit chat on the computer, shows it in Chat view and finds it in search. A chat open in
  another terminal shows as running there: **Move here** continues it in Real. **Copy Resume Command** gives
  `orbit-agent --resume <id>`. Branch is not available, and the iPhone app does not offer Orbit yet.
  On iPhone, New Chat lists Qwen Code, Kimi Code and OpenCode when the computer has them installed, and their chats
  carry the agent's name in the chat list, as Codex and Antigravity chats do.
- **A screen per Space**: each Space keeps its own tabs and split. Switching Spaces switches the screen, framed in
  the Space's colour with its name at the start of the tabs; a chat of another Space (from the Inbox, the Map, ⌥Space
  or a notification) opens on its Space's screen. A mark under a Space in the left bar means its screen has tabs.
- **Open to the Side** in a chat’s menu opens its existing tab in the opposite pane. If that would leave a pane
  empty, the previous tab from the destination pane takes its place. A new split shows the Map beside a lone chat.
- **Two Spaces side by side**: drag a Space from the left bar onto the left or right half of the window, or ⌥-click
  it (or right-click → *Open Beside*, or ⌘K → *Spaces: Open a Space Beside…*). Each half is that Space's whole screen
  in its own colour; the sidebar follows the half you click into, and a chat opens on its Space's half. Clicking a
  third Space replaces the focused half; dropping one replaces the half it is dropped on, and dropping the other
  half's Space swaps them. The × on a half's name (or ⌥-click again) closes it; its tabs stay on its screen. Side by
  side, a Space's own split is folded into one tab row, and ⌘\ does not move chats across Spaces.
- **Fold a Space**: click a Space's name at the start of its tabs and its chats fold into the name, as a count (amber
  when one of them needs input). Side by side, the folded Space gives up its half: the other one fills the window, and
  the folded one waits as its name at its end of the tabs. Click it to unfold; opening one of its chats unfolds it
  too. Alone on screen, folding keeps the active tab in each group. When those are the only tabs, the Space name is a label.
- **Tabs**: each chat is a live terminal (`claude attach`). Closing a tab only detaches; the session keeps running.
  If Real's server restarts, the chats on screen connect again by themselves and get what you typed meanwhile.
  Images and files go in as in a terminal app: drop them from Finder on a chat (their paths are pasted; the screenshot
  thumbnail in the corner of the screen works too, right after the shot, as do drags from Photos or Mail), or paste
  a screenshot or a copied file with ⌘V (Real saves it under `~/.config/orbit/uploads` for a week and pastes that path;
  so does the thumbnail, whose own file macOS removes once it is dropped). Claude Code
  and Codex turn an image path into an attachment (`[Image #1]`); Ctrl+V still reads the clipboard in Claude Code.
  In the Chat view each one is a card above the message instead (× takes it off); it is sent before your words. A message you have not sent yet stays
  in its chat when you go elsewhere.
  A link in the chat opens in your browser on click.
  ⌘\ moves a tab to the second group. Right-click a tab, or use the "…" menu, for Close Others, Close to the Right
  and Close All, as in an IDE; ⌥⌘W closes all tabs of this Space's screen, in both groups.

## ⌘K: find a chat, or send a request to the right chat

Type a few words to find a chat: its name, or anything you or the agent wrote in it, in older chats too. Each
chat shows its Space and project and the line that matched, with your words in bold. Enter opens it; ⌘Enter opens it
to the side. Words match in Russian and English with their endings (*приложения* finds *приложение*), and many
technical words in either alphabet, in any form (*скриншот* finds *screenshot*, *деплой* finds *deployed*, *логи*
finds *logs*). The first search after installing reads your
history once ("Indexing older chats…"); after that results come as you type.

Type a request of three words or more, and the router also suggests the chat that already has the context, above
the chats found.

- Enter jumps into that chat with the text typed in. You can edit it before pressing Enter.
- ⌘Enter sends it without leaving the current tab.

The palette also answers questions in English and Russian.

- *who needs me?* / *кому я нужен?*: chats that wait for your answer, then failed ones, each with its last message.
- *what was done today?* / *что сделано сегодня?*: every chat active since midnight with its last reply.
- *open the last chat about billing* / *последний чат про биллинг*: the chats that mention it, the newest first.
- `"features": {"sessionSearch": false}` in `~/.config/orbit/config.json` turns chat search off (then restart Real).
  While it is off, ⌘K finds chats by their names, and *the last chat about …* looks
  only at names, projects and last messages.

Esc (or ⌘K again) closes it, and you go on typing where you were: in a note, in *Filter chats* or in the chat. Other
windows do the same; while one is open, Tab and ⇧Tab move between its fields and buttons.

On a Mac the same palette opens over any app with ⌥Space. Another app uses ⌥Space? Change the shortcut or turn it
off in Settings → Keyboard Shortcuts → *Palette from any app*.

## Spaces: enter and close

A Space has a root folder, a browser profile and its windows. Projects are the folders under the root.

- **New Space**: **+** under the Spaces in the left bar → *New Space…* (also ⌘K → *Spaces: New Space…*, and at first
  launch the sidebar's *Start with a Space*). **Where** comes first: *This Mac*, another computer you added (an
  offline one is greyed and cannot be picked), or a host from your `~/.ssh/config` by its name. Picking a host that is
  not added yet connects it right there ("Connecting to build-box…") over SSH with your keys, the same as *Add
  Computer…*, and picks it; if it fails, the reason shows under it and you can pick it again. *Add Computer…* at the
  end is for a host that is not in the config, or a pairing link; it comes back here with the computer picked. On
  another computer the folder, *Choose…*, the suggestions and the folder check are that computer's. On Mac and
  Windows, *Choose…* opens the folder picker. In a browser, on Real on a server, and on another computer it lists the
  folders of the computer the Space will be on: a click opens a folder, `..` goes up, *Use This Folder* picks it. You
  can also type a path or pick a folder your chats ran in. Real suggests a name from the folder you pick. Choose a
  unique name (case and surrounding spaces do not make a name different, and Other is reserved).
  The folder is created if it does not exist; the home folder itself is
  refused. Its folders become projects, and the chats that ran in it leave Other for it. Pick the folder that holds
  your projects, not a repository: the dialog warns when the folder is a Git repository (its `src` and `docs` would
  become projects) or holds the copies of one repository (pick the folder above it). Real writes the Space to
  `~/.config/contexts/contexts.json`, the file ctx reads too.
- **New Project**: **+** next to *Projects* in the sidebar (or "…" → *New Project…*). Type a name, Enter: Real
  creates that folder in the Space root and shows the project open, with *New chat* in it.
  A folder created in Finder or cloned with Git directly inside the Space root also appears automatically, usually
  within 2–3 seconds, even without chats. There is no need to reopen or recreate the Space. Hidden and ignored folders
  are excluded. Renaming or removing a folder updates the list too; existing chats stay available.
- **What the agents are told**: a chat Real starts in a Space knows the Space's folder, that its first-level folders
  are projects, and which project the chat belongs to. Asked to clone a repository or make branches, it keeps them in
  that project's folder instead of the Space's. Real passes this when it starts the agent; it writes no file in your
  folders. If your Codex `config.toml` has its own `developer_instructions`, Real keeps them and adds nothing.
- **Space Settings**: "…" in the sidebar, or right-click the Space in the left bar → *Space Settings…*. On a narrow
  window, use "…" at the top of the Space. The iPhone app has the switch below at the end of the Space.
  - **Name**: enter a unique name and save. The Space's folder, chats, accounts and saved windows stay attached to it.
  - <a id="closed-space"></a>**Closed to other Spaces** (off at first): chats of other Spaces do not see this Space's
    chats, projects, notes and boards through Real, do not find them in search, and cannot write to its chats, start
    chats in it or leave notes in it. You see everything as before, and its own chats work with each other as usual.
    They also see the other Spaces and can write there, so a chat that must stay unknown there should not report out.
    - A lead chat in another Space cannot start or message helpers in a closed one. Start the lead inside it.
    - A chat belongs to the Space it is shown in: move a chat into a closed Space and it is closed too. Only you move
      chats into it or out of it. If you remove the Space from Real, its chats stay closed.
    - While any Space is closed, no chat gets usage, accounts, Proactive and phone pairing through Real: they are about
      every Space at once. You do.
    - Only you can switch it, not a chat. A chat is recognised by its process; on Windows by the name the `orbit`
      command gives, so there it stops mistakes only.
    - It is not a wall around the files: agents run under your user account, so they can still read this Space's files
      on disk. For that, use another user account or another computer.
- **Remove Space**: "…" in the sidebar, or right-click the Space in the left bar. Real and ctx forget it; the folder,
  its files and its chats stay (the chats go back to Other).

In Real.app a Space is a set of macOS desktops with its windows on them: Chrome windows, VS Code and Cursor
windows, Finder windows.

- **What is in the Space**: every such window on one of its desktops. To add a window, move it to a desktop of the
  Space (in Mission Control or with a keyboard shortcut). Real shows "*X is now in Northwind*" with **Undo**. To take
  one out, right-click it under *Windows* → **Remove from Space**: it stays open where it is, and Close and Enter
  leave it out.
- **Windows** in the sidebar lists the Space's windows by desktop, as last saved: *Desktop 2 · here* is the one you
  are on. Click a window to go to its desktop and bring it forward; right-click for *Go to Desktop n*. The line at the
  top says how many desktops and windows the Space has and when it was saved.
- **Change a closed Space**: **+** next to *Windows* adds a web page, a folder in VS Code, Cursor or Finder, or a
  desktop. Right-click a window to add a tab, move it to another desktop or remove it; click a Chrome window to see its
  tabs and right-click one to remove it. Each change can be undone from its message, and the next Enter opens exactly
  this list. It works before the first save too. While a Space is open on its own desktops, change the windows
  themselves.
- **Enter** brings the Space back desktop by desktop: a new macOS desktop for each saved one, with its windows on it
  (Chrome with its tabs and tab groups and window bounds, VS Code or Cursor with its files and Claude terminals,
  Finder at its folder). The line shows the progress (*Desktop 2 of 3: atlas…*). At the end you are on the desktop
  you used last. If the Space is already open, Enter switches to its desktop and
  opens the saved windows that are missing.
- **Close** saves the Space, closes its windows and removes its desktops. A VS Code or Cursor window with unsaved
  files stays open: Real lists it in *N windows need you*, with **Show** and **Save All and Close**. Its desktop stays
  until that window closes. Unsaved files in a new, never saved file stay open after Save All too.
- Real saves the Space by itself when its windows change (opened, closed, moved, resized), and every 15 s while the
  server runs (`autosaveSeconds` in `~/.config/orbit/config.json`, 0 = off), only when something changed and never
  during Enter or Close. A copy every 5 min is kept in `~/.config/contexts/snapshots/history/<space>/` (last 30).
- Real needs the Accessibility permission to make and switch desktops (menu-bar menu → *Grant Accessibility…*, or
  the button in Enter's message; Enter then goes on by itself). If the Space's windows are already open on a desktop with
  others, Enter offers **Move to Its Own Desktops**: it closes them and opens them again there, and does nothing until
  you press it.
  Without it, or if macOS refuses a new desktop, Enter opens everything on the current desktop and says so; then the
  Space's windows are found by what they show (the Chrome profile's tabs, the folders).
- Closing a VS Code or Cursor window only when nothing is unsaved needs the Contexts extension 0.1.7 or later in that
  editor. With an older one, Close closes the window as before, and VS Code asks about unsaved files itself.
- In a plain browser, Enter and Close run `ctx open|close` without desktops; *Windows* still shows what was
  saved.
- A Space of another computer (one you added) has no Enter or Close: its windows are not on this Mac. The
  menu-bar menu shows it with the computer's name ("Work · lab") and offers Show in Real.
- In the menu-bar menu, two Spaces with the same title show their folders, so you can tell them apart.

## Lay out your folders

A Space is an area of your work (a company, a client, personal). A project is one product: a folder in the Space.
Its repository and all its copies (the clone, worktrees) live in that folder, or side by side in the Space root.

```
~/work/acme/              Space
  website/                project: a plain clone
  api/                    project: a bare repository and its worktrees
    .git/
    api-main/
    api-fix-login/
```

- **Worktrees**: folders that are copies of one Git repository show as one project, wherever they are in the Space
  root: a clone with worktrees next to it (`web/`, `web-feat-x/`), or a folder that holds a bare repository and its
  worktrees (`api/` above). Real reads Git's own files for this and runs no `git`. The project takes the name of the
  clone's folder (or the folder that holds the repository). A worktree that another app made outside the Space (the
  Codex app, Conductor) belongs to that project too, not to Other. Chats keep their history, and a chat you moved to
  a project yourself stays there. Folders that are not in Git stay one project each.
- **Where a chat runs**: in New chat, **Run in** lists the project's copies, the main copy first, then *project
  folder* (when it holds the copies) and *Space root*. The main copy is the default, or the copy you picked last time
  in that project.
- **Project instructions**: Claude Code and Codex read `AGENTS.md` and `CLAUDE.md` from the folder they start in and
  the folders above it, not from the folders below. A chat that runs in a copy gets the repository's instructions. A
  Claude Code chat that runs in the Space root or the folder that holds the copies gets the main copy as an added
  folder with its `CLAUDE.md` (Real passes `--add-dir`; if Claude has not trusted that copy yet, the chat starts
  without it). Codex has no such option, and the form says so. For Codex chats in the folder that holds the copies,
  link the file once yourself: `ln -s api-main/AGENTS.md ~/work/acme/api/AGENTS.md`. Codex reads it at start; it
  points to one branch's copy, and it breaks if that copy goes.

## Agent accounts

Click the agent’s name in the Space header or choose **… → Accounts…**. Each installed agent has a tab.
Claude Code and Codex support separate accounts for each Space. Antigravity uses the Google account on the
computer running Real, Qwen Code, Kimi Code and OpenCode the setup made in their chat (`/auth`, `/login`, `/connect`), and Orbit the sign-in of Codex or an API key. **Sign in** opens the selected agent’s browser sign-in.

- Every Space can use its own Claude account: a separate `CLAUDE_CONFIG_DIR` made by `ctx account <space> --new`.
  Signing in or out in one Space does not touch the others.
- Login, org policies and background sessions are per account. Settings, skills, plugins, memory and chat history
  are shared.
- New chats start on the Space's account. With more than one account, the New chat form has an **Account** list:
  pick another one to run just this chat on it. Folders signed in to the same account and
  organization are one entry. Chats already running keep the account they started with; Real
  lists every account's sessions together.
- **Claude Code on another provider**: many model services (DeepSeek, Kimi, GLM, Qwen, a company gateway) accept
  Claude Code with an Anthropic-compatible address and a key. **Add Account… → Claude → Another provider** asks for
  the address from the provider's docs, the key and, optionally, the model, and adds an account in a folder of its own
  (`~/.claude-accounts/<provider>`), with its own copy of your settings. Choose it for a Space in **Accounts…**, or for
  one chat in the New chat form. It shows as "model · address"; Usage counts its tokens but shows no Anthropic limits
  or prices. An account you set up this way by hand (`env` in its `settings.json`) shows the same.
- Two accounts of one organization are shown by their email, so you can tell them apart. One email in two
  organizations of the same name adds the start of the organization id.
- Every account Real knows is in the list, also one no Space uses yet (added with **Add Account…** on the Usage page).
- The server uses `claude auth login`, `codex login` or `agy login` for the agent you selected.
- To use another login in a Space that already has its own account, open the account dialog and press
  **Sign In Again…**: the new login replaces the old one in that account. (A Space on the shared default account
  gets **+ Separate account for this Space** instead.)
- The Space's VS Code window uses the same account (Contexts extension 0.1.5+).

## Share a chat with people

Off for now: add `"people": true` to `~/.config/orbit/config.json` and start Real again, on both computers.

Someone you choose sees a chat live in their own Real, and cannot write in it. It works while your computer is on.

- **Share:** right-click a chat, **Share…**. The first time, write your name: the others see it. Choose **The whole chat** or
  **Only what comes from now on**. **Copy Invitation** makes a link for one person; it works once, for 24 hours, and both
  computers have to be on when they open it. People who joined before have a **Share** button, no link needed.
- **Keys and passwords** Real finds show as ••••. **Show** lists them and lets you hide more. Real can miss some, so look
  through the chat first.
- **They see** messages, commands and up to 600 characters of their output, also messages you undo with `/rewind` and reports
  your other chats sent here. They do not see the terminal, your files, other chats or your account.
- **Stop:** the people mark by the chat's tab opens the same window: **Remove**, or **Stop Sharing** for everyone. What they
  have read stays with them.
- **A Space that is never shared:** its **…** menu, **Sharing…**, **Not allowed**. Its shared chats stop at once.
- **Someone invited you:** the Space's **…** menu, **Open Invitation…**, paste the link. The chat is under **Shared with me**;
  its menu has **Move to Space…**, **Mute** and **Leave Chat**. Your phone shows it too, through your computer.
## Share a chat

Right-click a Codex or Claude Code chat on your Mac and choose **Share from Here…**. **All completed turns**
includes the conversation through the latest finished reply. Choose an earlier turn to leave later messages out.
The recipient can continue with the original messages, tool calls, results and portable settings.

**Include project files** lets you add the current working copy. For a chat opened in a parent folder, choose the repository.
**Review share** captures the files at that moment and shows the revision and changes. The selected turn sets the
conversation cutoff. Select any new files you want to send,
then choose either **Copy Git link** or **Save to Downloads**.

For Git links, create a separate private handoff repository on your Git host with a default branch and README.
Give senders write access and recipients read access. Enter its HTTPS or SSH clone URL under **Private handoff repository**
on first use. Real remembers it on each Mac. A link points to encrypted chat data on a temporary branch there.
The publishing Mac removes its handoff branches after seven days when Real is running and the remote is reachable.
People opening a link need the complete link and access to that repository.

Open the link on the receiving Mac, or paste it into **Home → Open shared chat…**. On first use, confirm the handoff
repository. Choose the **Space** and **Project** where the new chat should appear. **General** puts it directly in
the Space. Choose **Open as new chat** to open the saved conversation in your own agent. A Git share can clone the original code
using your own Git credentials or use a local clone you choose. A conversation-only share opens in a new empty folder.
Opening your own link also creates a new chat tab. New Codex shares include any earlier history inherited by the selected turn.
When an older link refers to history stored on the sender’s Mac, open it there or ask the sender to copy a fresh link.
The imported chat uses your selected account and asks for permissions. Personal instruction files and the sender’s approval settings are excluded.
For offline transfer, open the exported `.realshare` in the same dialog.

## Files in a chat

A file or folder path in a chat, in the terminal or in the Chat view, is a link when it exists (absolute paths, `~/…`,
relative paths, with or without `:line`). A relative path is looked for in the chat's folder, then in its project's
folder, then in the Space's folder, so a path an agent gives from the Space root works from any chat of the Space. A
bare file name such as `clip_A.mp4` is also looked for in the folders named in the same message ("results/examples/ …
clip_A.mp4, clip_B.mp4"). A path with spaces or non-Latin letters works when it is in `code` or in quotes, and so
does a link like `[report](file:///Users/…/report.md)` or `[report](docs/report.md)`: it opens like any file link,
not in a browser. Real opens files; it shows only Markdown and HTML itself, read-only.

- In Real.app: **click** for Quick Look, **⌘-click** to open the file in its app, **right-click** for Quick Look,
  Open, Open in VS Code (a code file in a Space, when VS Code's `code` command is installed) and Copy Path. A folder
  inside a Space opens in Finder.
- In a browser or on the phone: a click opens the file read-only in a new tab, and only a file inside a Space's
  folders; anything else stays on the Mac. Folders are not links there.
- **Markdown** (`.md`) opens in Real's own viewer, as in VS Code: **Preview** shows it formatted (headings, lists,
  tables, code, links to other `.md` files), **Raw** shows the text with line numbers. Switch with the buttons or
  ⇧⌘V; Real remembers your choice. ⌘-click still opens it in its app.
- **HTML** (`.html` and `.htm`) opens as a page inside Real. **Raw** shows the source. The preview displays inline
  styles and embedded images. Scripts are disabled. Select **Close** or press **Esc** to return to the chat,
  including when the file cannot be opened.

A click on a web link in the terminal opens one browser tab, including when the chat handles mouse clicks.

## VS Code

Right-click a chat → **Open in VS Code**: the same session opens in a terminal of the Space's VS Code window, so you
can keep working the old way. The Contexts extension (0.1.4+) remembers it across Close/Open.

## AJournal

Notes about your work: words, pictures, voice recordings and files, each in a Space and one of its projects (or its
General). A note belongs to the project, not to one chat: every chat of the project can use it. ⌘J or the book icon in
the activity bar opens AJournal on the right, beside the chat, with the keyboard in it: ↑ ↓ go from note to note, Enter
opens one, Esc closes it, ⌘J again goes back to where you were.

- **The first screen** shows your Spaces, the same on the computer, the iPhone and the phone's page. Each Space with notes
  is a card in its colour, with its projects: the last picture, the last note and how many there are. Click a Space or a
  project to see its notes as large cards, with their pictures and recordings; Back (‹, Esc) returns. The chevron folds a
  Space. Cards and projects keep their order: a new note moves nothing.
- **The row of marks** above the cards has every Space, also the ones without notes (pale), **All**, and on the computer
  **This Chat**: the notes the open chat can use, its project's and its Space's General.
- **Reminders** that came are on top: the circle marks one done.
- **Search** looks in every note, including quotes and what recordings said; inside a Space or a project, in its notes.
- Opened again, AJournal is where you left it: the same page and the same note.
- **New note**: the **+**; it goes into the Space or project on screen. Write a title and the text; Back (‹), Esc or ⌘↵ keeps it, like Notes. **More → Discard
  Note** throws a new one away.
- **Nothing you write is lost**: a note is saved as you type, so a reload, a closed window or quitting Real does not
  lose it. A new note set to Auto finds its place when you finish it, from all its words. If Real could not reach its
  server, the note waits on this device with its files and recordings, however many there are, and is saved when Real
  answers again, with a message (**Open** shows it).
- **Where it goes**: the button at the top of a note, e.g. *Northwind › Atlas* or *✧ Auto*. It opens a menu: Auto (Real
  picks the Space and project) and the Spaces; a Space opens its projects, with Auto, General first and *‹ Spaces* to
  go back. ↓ opens it, ← → move between levels, Esc closes it. Auto uses Claude haiku on your default account, like
  ⌥Space; until it is done the note says *Placing…*. Your moves teach Auto.
- **Attach** (the paperclip): a picture, a file or a voice recording. You can also drop files on the note or paste
  them. Each is in the note at once, so a reload or Quit right after loses nothing; if Real could not take a file, the
  note says so and tries again (**Try Again** does it now). A file can be up to 30 MB. Attachments are listed under the
  text: pictures as thumbnails (a click shows them full size), recordings as players, files as chips.
- **Record your voice** with the mic in a note. A bar at the bottom shows the time and the level: **Done** keeps the
  recording, **Cancel** (or Esc) throws it away; a take over 30 seconds asks first. macOS asks for the microphone once.
  Nothing else loses it: close the pane, make the window narrow, reload or quit while it records, and it is in the note,
  up to that moment.
  Real transcribes it right away (**Stop** stops it, **Transcribe** starts again). **Transcript** shows the words with
  their times (a click plays from there); **Add Transcript to Note** copies them into the text.
- **Several ideas in one recording**: Real offers them in the recording's card, e.g. *3 ideas in this recording*, with
  a headline and the time of each. Edit a headline, uncheck an idea you don't want, then **Split into N Notes**: each
  becomes its own note with its part of the audio (**Open It** goes back to the whole recording). **Keep One Note**
  leaves it whole. A note that had only the recording takes the first idea itself, or all of them with Keep One Note;
  with one idea it is filled in at once.
- **Files by voice**: say "attach invoice.txt and the screenshot from my desktop" in a recording. Real looks for the
  name in the note's project, then on your Desktop, in Downloads and in Documents, and takes the newest screenshot you
  took before the recording ended.
  Under the recording, **Asked for in the recording** shows what it understood: a file it found (grey, with where it
  came from; **2 more** swaps in another one it found), **Pick** when two files have that name, **Choose File…** when
  it found nothing (both amber), and × when you don't want it. A list row shows an amber paperclip until you have
  answered. When you split a recording, each idea shows its files before you do. A file that is only mentioned shows
  as a dashed **+ name** chip: click it to attach it.
- For transcription, Real first streams the recording to Codex Voice using your signed-in Codex CLI. If voice is
  unavailable, Real checks for a Codex model that accepts recorded clips. If both Codex paths are unavailable, when the
  Real server has an **OPENAI_API_KEY**, Real sends the clips to OpenAI's file transcription API. Local Whisper handles
  recordings when neither route succeeds. The progress line names the active transcriber. FFmpeg prepares the audio
  on the Mac. Install the Whisper CLI and a multilingual model on the Mac for the fallback. Codex or Claude Code then
  reads the transcript to find the ideas. Project filename matching happens on the Mac.
- **Remind Me** (the clock in a note, or a note's menu): In 1 Hour, Tonight, Tomorrow, Next Week, or Pick a Date &
  Time…. After midnight and before 5 AM, Tomorrow means this morning. The note shows the time as a chip (× removes it). When it comes, the note is in **Needs you**, in the Inbox,
  on Home and on the phone, and first in AJournal; the Mac and the phone show a notification. **Done** takes it out;
  **Later** picks another time. A notification's **Remind Me in 1 Hour** and **Done** do the same; a click opens the
  note. Reminders live on the Mac with the note, so every window and the phone see the same ones.
- `"features": {"journalActions": false}` in `~/.config/orbit/config.json` on the Mac turns **Remember This**,
  **Remind Me** and **Add to <chat>** off (restart Real; the iPhone app
  follows the Mac). Notes saved with them stay ordinary notes when they are off.
- **Remember This**: select words in a terminal and press **⇧⌘J**, or right-click a message in the Chat view (hold it on
  the iPhone) and choose **Remember This…**. A new note opens in the chat's project with the words as a quote and the
  chat they came from (**Open Chat**). Add a title or your own words, a reminder if you like, and close it to keep it.
- **Add to <chat>**: with a chat open, the blue button at the foot of a note (or the button on a note's row when you
  point at it, or its menu) puts the note into that chat's message as an attachment. You can also drag a note from the
  list into the chat. Nothing is sent: add your words and press Enter. A note already in the message is not added
  twice. The note then says where it went (**Open
  Chat**). **Add to Another Chat…** (the ▾ by the button, or the menu) picks another chat: the ones of the note's
  project come first, then **New Chat in <project>…**. On the iPhone a note opened from a chat has **Add to This Chat**
  first in its menu.
- **Add to chat** (a note's menu, or the book button by a chat's input on the phone) attaches the note to the chat's
  message the way a picture is attached: as its file, not its text. In the terminal it shows as a chip with the note's
  title; Claude Code reads the file as you send (`@~/…/note.md`), Codex reads it at its path. The note's pictures go in
  as pictures (`[Image #1]`); its recordings and files are listed in the file.
- **Part of a note**: select words in a note and click **Add to …** over them (or right-click, *Add Selection to …*).
  Only those words go in, as a file of their own that says which note they come from. Agents can also read and write
  notes themselves (`orbit notes`, `orbit note "…" --attach file`), and the attached note tells them how to write in it, so any chat can do journal work for you: "put the
  invoice files from project X in a note", "collect this week's notes on real-app".
- Files from Finder dropped on the list start a new note with them, or go into the note under the pointer.
- On the phone: the AJournal tab opens on your Spaces; a tap opens a note full screen (Remind Me, More and Done at the
  top; Attach, the mic and where it goes at the bottom). The book button at the top of a chat opens its project's notes. In
  a chat, the book button next to the input lists the notes of its project and of its Space's General; a tap attaches
  one to your message, as a card above it (× takes it off). Recording needs https (Tailscale); keyboard dictation
  works anywhere.
- Notes live in `~/.config/orbit/journal`, one folder per note with `note.md` and its files. Turn Auto off with
  `"classifyNotes": false` in `~/.config/orbit/config.json`.

## Board

A whiteboard for thinking with boxes, arrows and sticky notes, like a small Excalidraw. Draw a problem out, then hand
the picture to a chat or keep it as a note.

- The easel in the activity bar (under the Map) opens the **Board** tab. It shows the board you had open on this
  Space's screen, else the Space's newest one. The first time, **New Board** makes one.
- At the top: the boards menu (the easel with ▾: New Board, this Space's boards, then the others), the title (click to
  rename), and where the board lives, e.g. *Research › voice-agents* (click to move it). The chats of that project, or
  of the whole Space for *General*, can read it.
- Tools, at the top of the canvas: Select (V or 1), Hand (H, or hold Space), Rectangle (R), Diamond (D), Ellipse (O),
  Arrow (A), Line (L), Pen (P), Text (T), Sticky note (S), Picture (I) and Eraser (E). The digits 1–9 and 0 pick them
  too. The keys work as soon as the board is open, with no click on it first.
- Drag to draw a shape; a click makes one of the usual size. Hold Shift for squares and straight angles. Draw an arrow
  from one shape to another and it stays joined to both when you move them.
- Double-click a shape to write in it, a text to change it, or empty space to write there. Enter edits what is
  selected; Esc or a click outside finishes.
- Click, Shift-click or drag around things to select them. Drag to move (⌥-drag moves a copy), the corners to resize,
  the arrow keys to nudge. ⌘D duplicates, ⌫ deletes, ⌘Z and ⇧⌘Z undo and redo. The panel on the left sets the colour,
  fill, line, text size and font of what is selected (or of what you draw next).
- Scroll to move around; pinch or ⌘-scroll to zoom; ⇧1 fits the whole board. The buttons in the bottom left do the
  same. On Windows it is Ctrl for ⌘ and Shift for ⇧.
- Paste a picture with ⌘V, or drop one from Finder. ⌘C and ⌘V also copy shapes to and from excalidraw.com.
- **Add to Chat** puts the board, or only what you selected, into a chat's input as a picture, with the path of a file
  that lists every word on the board and its arrows. The chat beside the board gets it; otherwise pick one. Nothing is
  sent: say what to do with it and press Enter.
- **Save as Note** saves the board (or the selection) to AJournal: its picture, and its words as the text.
- ⋯: Copy as PNG, Show in Finder (the board's files), Open .excalidraw File… (a drawing from excalidraw.com or
  Obsidian becomes a new board), Move to… and Delete Board….
- Agents use boards too: `orbit board "Voice latency"` prints its words, arrows and the path of its picture;
  `orbit sticky "Voice latency" "Try int8" --to "TTS vocoder"` adds a sticky note joined to the box that says
  *TTS vocoder*. An open board shows it at once, also while you draw.
- The same board can be open in two windows or tabs: what you draw in one appears in the other, and nothing is lost when
  both change it at once. ⌘Z takes back only what you did in that window.
- A board saves itself as you draw, also when you reload the page, close the window or quit Real right after a change.
- Boards live in `~/.config/orbit/boards`, one folder per board: `board.excalidraw` (opens in excalidraw.com),
  `board.png` and `board.md`. The phone does not show boards yet.

## Proactive

Real can look at the chats of a Space in the background and point out work worth coming back to: a chat that waits for
your answer, work an agent left broken or half-done, the next step after finished work, an idea for new work. Each one
is a **moment**, and it shows in the chat it is about. Nothing is sent until you say Yes.

Every Space starts at **Off**: nothing is looked at until you pick a level. `"features": {"proactive": false}` in
`~/.config/orbit/config.json` on the Mac removes the orb as well (restart Real).

- **The orb** at the top right of the window (on the phone, at the top of the home) is the one place to look.
  Grey ring: off. Quiet: nothing waits. Turning: Real is looking. Bright with a number: moments wait for you. Grey
  sphere: quiet hours. Click it for its panel.
- **The level**: in the panel, pick a Space (the number on its chip is what waits there; the panel shows that Space's
  moments) and move the slider, or use the arrow keys, Home and End. **Off** looks at nothing. **Light**: only what is stuck
  (a question you owe, broken work), up to 2 a day, no notifications. **Medium**: also the next step after finished
  work, up to 4 a day, a notification only when a chat waits for your answer. **High**: also ideas for new work and a
  look every morning, up to 8 a day, notifications for all but ideas. A project follows its Space; right-click it and
  choose **Proactive: …** to give it its own level.
- **A moment** shows as a card over its chat (and a small orb on the chat's row). It says what and why, shows the
  message it would send, and **Why this?** quotes what it found in the chat.
  - **Yes, send** sends the message to the chat as yours, and the agent starts on it, as if you had sent it from the
    message field: a stopped chat wakes up first, a working chat takes it the way it takes a message you send while it
    works. **Edit first** types it into the chat for you to change.
  - **Yes, type it** (a chat that waits on its own question, or a message that ends on a blank "…") only types it: you
    finish and send. On the phone, text you typed in that chat and did not send stays; the message goes below it.
  - **Yes, new chat…** (an idea) opens the New chat form in its project with the first message; you start it. Cancel
    keeps the idea for later.
  - **Later**: in an hour, this evening or tomorrow morning. **No**: already done, not useful, or no more like this in
    the Space (the panel lists those; click one to take it back).
  - After a Yes, the chat asks how useful it was, 0 to 5, with a comment if you like. Real reads it.
- **A thin violet ring** (the orb's violet) marks a chat Proactive sent a message to: its row in the lists, its tab, its
  pane and its dot on the Map, in every window and on the phone. It stays while the chat works on it and until you look
  at that chat after it finished; then it goes everywhere.
- A moment goes away by itself after 3 days, when you carry on in that chat, or when you turn its Space down or off. The
  panel keeps **Later** (never back inside quiet hours) and **Earlier** (answered, with their rating).
- **Quiet hours** (22:00–9:00 unless you change them at the bottom of the panel): no looks and no moments; what comes
  up waits for the morning. It also waits while the chat works and when your account has used more than 80 % of its
  5-hour window.
- It uses Claude haiku with the Space's account (Codex when that is signed out), about $0.002–0.004 a look, at most one
  look every 20 minutes per Space and a few a day (the panel shows today's looks and their cost). It only reads.
- **On the iPhone** the orb is at the top left of the home. Tap it for what waits now, each Space's level and the quiet
  hours; tap a moment to open its chat with the card over the message field. The arrow on the card folds it, and so does
  typing; over the terminal it folds to the orb. A moment's notification opens its chat with the card. A chat Proactive
  sent a message to has the violet ring on its row until you open it after it finished. While the Mac is
  offline the card says so and takes no answers: nothing is sent later behind your back.
- Why it proposed something or kept quiet: `~/.config/orbit/brain/log.jsonl`.

## Phone (Remote)

### Real for iPhone

- A native app for iOS 26 (`ios/`): free, no account. It comes from the App Store (once it is there), the TestFlight
  beta, or a build from source ([ios/README.md](../ios/README.md)).
- **Pair**: on the Mac, **+** under the Spaces → **Connect Phone…** (it turns on **Use from anywhere** by itself, so
  the QR code is there at once). On the iPhone, **Scan QR Code**. The code works once and for 10 minutes; a new one comes by itself. The iPhone then reaches the
  Mac from any network through the Real relay, end-to-end encrypted (Noise NK, keys from the QR code: the relay sees
  only ciphertext). The Mac lists the iPhone under the switch, and **Remove** there cuts it off.
- **Home**: every chat that is alive, by what it needs: **Needs you** (waiting for an answer, the longest waiting
  first), **Working**, **Open** (running and free), then **Recent** (the last five that went to sleep; opening one
  wakes it), then the Spaces with their newest chats. Each row: the status dot, the name, Space › project, the last
  thing that happened and when. A group shows eight chats, then **Show N more**. The chips on top (**All**,
  Northwind, Research…) narrow the lists to one Space, with how many of its chats need you (then a row names only the
  project); the iPhone remembers the chip.
- **Settings** (the gear at the top right of Spaces): **Theme** (System, Light or Dark), **Open Chats In** (Terminal or
  Chat), **Notifications** (opens iOS Settings), **Computers**, **AI Services** (what is sent, and your permission),
  the privacy policy, **Send Feedback…**, support and **About Real**. Send Feedback… opens a letter to the author in your
  mail app, with Real's version and iOS under your words; you send it yourself. In the demo, **Leave the Demo** is here too.
- **Several computers**: the iPhone can be paired with more than one: a Mac, and Real on a server or in a Coder
  workspace, with no Mac needed. On the server run `orbit pair` (a new server prints the same on its first start): a QR
  code, the link under it and "Scan with Real on your iPhone: Add Computer → Scan". **Settings → Computers → Add Computer…** has **Scan QR
  Code** and **Paste Link**: when you are in the server's terminal on the iPhone itself (an SSH app), copy the link and
  tap Paste Link. Their Spaces show in one list; with more than one computer each Space and chat names its computer in
  grey, and the Spaces of a computer that is offline are dimmed (open them to see what was there). **Settings →
  Computers** shows each one's state; swipe to rename or remove it. Notifications come from every computer, and a tap opens the
  chat on the one that sent it. New Space asks where the folder is. AJournal is the first computer's.
- **Getting started**: after the first pairing (or the demo), a short tour: the chat that needs you (or the first
  one) in a spotlight, then the Map tab. Opening the chat and the Map check the steps off. A tap outside the spotlight
  or **Skip** leaves a **Get started** list over the tab bar ("N of 3", the next step's button, **Show Me**); its
  title folds it, × closes it. **About Real** (in Settings) has **Take the Tour** and **Show Checklist**. An
  iPhone paired before this version never starts it on its own.
- **New chat**: tap **+** at a project, or the pencil at the top. Write what it
  should do and tap the arrow: the chat starts on the Mac and opens. You can also start without a message.
  - The title says where the chat goes. Tap it for another project or Space.
  - Over the keyboard is the **agent with its account**. Tap it for another agent. When the computer has several
    accounts, you can pick another for this chat; the Space keeps its own. An agent that isn't signed in can't answer,
    so the arrow stays off until you sign in on the computer (it turns on by itself). Qwen Code, Kimi Code and OpenCode
    sign in inside a chat: the arrow offers to open one for that, and your message stays as a draft.
  - Next to it is the **folder** the chat runs in. A project in Git starts in its main copy. Tap it for the project's
    folder, the Space folder or one of the worktrees, the ones used last first; type to find one by name or branch. A
    worktree is for that chat only: the next one starts in the usual folder again.
  - **…** adds a name (without one the agent names the chat) and sets the chat's **Permissions**: Ask, Auto or Full
    Access, with the computer's default ticked (see [Permissions of the agents](#permissions-of-the-agents)).
  - What you wrote is kept when you close it: the next New Chat has it again, with its project, agent and folder. Each
    computer has its own draft. **…** → **Discard Draft** clears it.
- **Branch…** in a chat's **…** menu starts a new chat
  with its conversation so far, as on the Mac.
- **A Space**: **Now** on top lists its chats that wait for you, then the ones that work, each with its project; when
  none do, there is no Now. Under it the projects, one row each, like folders in Files: its name, its newest chat and
  when, then how many chats wait for you (amber) and work (blue), and how many it has. **Active** has the projects
  with a chat in the last two weeks (when nothing moved lately, **Recent** has the three newest), **Older** the rest
  and the empty ones (dimmed), and General is last. Tap a section's name to fold or open it; Older starts folded, and
  the iPhone remembers what you fold in each Space. The project with the newest chat comes first; **↑↓** next to
  *Active* orders them by Name or Chats instead. **Find a project** above the list finds a project by name in every
  section, folded ones too. Tap a project to see its chats: pinned chats stand on top (a pin mark), then the newest; chats asleep for more than two
  days wait behind **Show N older**. Swipe a chat to pin or archive it. While your finger is on the list, projects and chats keep their
  places; the new order comes once you let go.
- **Archived chats** are at the end of their Space: tap **Archived** to see them, the newest first. Touch and hold one
  and choose **Unarchive** to put it back in its project; the chat's **…** menu has it too. Search finds archived chats
  and marks them.
- **New Space**: **+** next to *Spaces* on the home. Type a name: the folder fills in by itself next to your other
  Spaces (Acme → `~/work/acme`), until you change it. Below are the folders where chats outside your Spaces ran; tap
  one to use it. **Create** makes the Space on the Mac (and the folder, if it is missing) and opens it. If the Mac says
  no (the folder is too broad, or already a Space), the sheet says why.
- **A folder the agent hasn't trusted yet**: Claude Code and Codex ask once per folder before they run there. When
  New chat's **Start**, **Resume** or a message to a chat that isn't running meets such a folder, the iPhone asks
  *Trust <folder>?* with its path. **Trust and Start** trusts it for that agent (and the chat's account) on the
  computer the chat runs on, then starts, resumes or sends again; **Cancel** leaves everything as it was.
- **New project**: in a Space, **+** next to *Projects*. Type a name and **Create**: the Mac makes the folder in the
  Space's folder, and the project shows open in the list.
- **From chat to chat**: tap a chat's title for **Go to Chat**: back to the chat you had open before, the other
  chats of its project, the ones that need you and the ones you opened last; type to search Space, project and chat
  names together ("northwind atlas pass") and what was said in every chat, older ones too. **Next** beside
  Terminal | Chat opens the chat waiting longest for you.
  Back (or a swipe from the left edge) returns to the chat before; touch and hold Back for the list. The Search tab
  works the same way.
- A chat opens in its **Terminal**, as the Mac does; the switch under the title flips to
  **Chat** (a chat app's look: your messages in grey bubbles, the agent's as text, no key row) and the app remembers your choice. Tap the terminal to type into it, with Esc, Ctrl and the arrows above
  the keyboard; the keyboard key at the end of that bar puts the keyboard away. In Terminal, above the message field, a row of keys
  (Esc, ↑ ↓, Enter, Tab, ⇧Tab, ^C) works with one tap, and while you type its last key hides the keyboard. Swipe up or down to scroll it, also in Claude Code's full-screen mode.
  In **Chat**, while the agent works, the dots under the last message say what it does now ("Running npm test"). Its
  steps and replies appear as it writes them, a new reply coming out in half a second. Claude Code hands over a reply
  a block at a time, not word by word, so a long answer arrives whole at the end of its block. Touch and hold a message for
  **Copy**, **Select Text** (pick any part of it) and **Share**. A chat that isn't running
  shows **Resume**. Type **/** in the message field, or **+** → **Skills and commands**, for the chat's skills
  and commands, under Skills, Commands and Built-in: yours and the project's, your enabled plugins', the agent's own
  (`/compact`, `/model`…). Picked over a message you have written, a skill goes in front of it (a skill runs from the
  start of the message). A Codex chat lists its skills as **$name** (the repo's `.agents/skills`, `~/.agents/skills`,
  `~/.codex/skills`); type **$** for those alone.
- **Files named in a chat**: in **Chat**, the files the agent names (`src/app.ts:42`, `docs/plan.md`, a picture, a
  PDF) are links once the Mac finds them, from the chat's folder, its project or its Space. Tap one to read it here:
  Markdown as a page (**Raw** shows its text), code with line numbers at the line named, pictures, PDFs and media in
  Quick Look. Nothing can be changed from the iPhone. Only files inside a Space's folders open; folders are not
  links.
- **Photos and files in a message**: **+** at the start of the message field adds photos or files (Files: iCloud
  Drive, On My iPhone, other apps), up to 10, 30 MB each. Each goes to the Mac as you pick it (kept under
  `~/.config/orbit/uploads` for a week, as a screenshot pasted on the Mac) and shows above the field; send pastes
  their paths before your text. Claude Code and Codex attach an image (`[Image #1]`) and read any other file at its
  path.
- **Before the first thing you send** (a message, an answer, a key in the terminal, a photo, a note, a name), the
  iPhone asks once: *Send to AI Services?* It lists what is sent and which AI service each agent uses. **Allow** sends
  what you were sending. **Not Now** sends nothing: your message stays in the field, a new note stays on the iPhone, and
  you can read everything; the next try asks again. One answer covers every computer. Change it in **About Real** → **AI
  Services**. The demo never asks, as it sends nothing.
- Without a Mac, **Try the Demo** on the iPhone app's pairing screen opens sample Spaces, chats and notes. Everything
  can be tried there and nothing is sent; leave it with *Leave* in the banner or in Settings (the gear at the top right of Spaces).
  Settings also has **About Real**: the version, **AI Services**, the privacy policy, support and the source code.
- When the iPhone can't reach the Mac (any of its machines), the banner under the title says why: *No connection* (the iPhone's network or
  the relay) or *offline* (the Mac is asleep, off, or Real isn't running there). It reconnects by itself. If the Mac
  removed the iPhone, the app goes back to pairing and says so. With the camera off for Real, Paste takes the pairing
  link copied on the Mac; with the microphone off, notes still take text and photos.
- **Map**: the Spaces as regions, projects as blocks and chats as chips in their status colour. Tap a region to zoom
  in, a chat for its card; **All** and the range at the top filter it. Pinch and drag at the same time, flick to
  glide; the Map springs back so it never leaves the screen, and pinching all the way out shows the whole Map.
  A chat that gives work to other chats has a mark with their number: tap it to see its team, with lines to its chats,
  while the others step back; tap it again, or an empty place, for the whole Map. **Map | Team** at the top left lists
  that work: what waits for you first, then what failed, what is working and what stopped within the last day. Older
  chats wait behind **Show N older**. The team at work opens first; the names above the list switch teams. Tap a row for
  the chat's card. Your Mac needs a Real that has Teams on its own Map.
- **AJournal**: the same notes as on the Mac, with photos and voice memos. A note written while the Mac is
  away waits on the iPhone and goes over when the Mac is back. Its photos and voice memos sit at the foot of the
  note, over the buttons that add them. In a chat, the book icon lists the notes of its project and its Space's
  General; a tap attaches one to the message as a card above the field (its title and first photo; × takes it off),
  as **Add to chat** does on the Mac: the chat gets the note's file, not its text, and its photos as photos. In the
  chat it shows as a chip with the note's title.
- **Notifications**: after pairing the iPhone app asks whether it may notify you. Then, while you are away from the
  computer, Mac or Windows (no keyboard or mouse for 2 minutes), it tells you when a chat needs your answer, or is
  done after working a while: the chat's name and its last words. A tap opens that chat. What the notification says is
  encrypted on the Mac for this iPhone only, so the relay and Apple see just "A chat is waiting for you". Turn them off in iOS Settings →
  Notifications → Real; **Forget** the Mac turns them off on the Mac too.

### In a phone's browser

- The same QR code opens Real in any phone's browser (the relay serves the phone web app), with the same Spaces,
  chats, Map and AJournal, laid out as the iPhone app: large titles, lists on rounded cards, and a tab bar at the
  bottom with **Spaces** (how many chats need you), **AJournal**, **Map** and **Search**. Each chat has two views:
  **Terminal** (the real session with a key row: Esc, Enter, ↑ ↓, Tab, ⇧Tab, ^C) and **Chat** (messages, steps and
  questions you answer with a tap). A chat opens in Terminal, as on the iPhone; the view you pick last is kept for
  the next chat. While a chat works, the dots in Chat say what it does now ("Running npm test"). On a computer
  the mobile layout has the same list (next section).
- **Home**: every chat that is alive, by what it needs: **Needs you** (the longest waiting first), **Working**,
  **Open**, then **Recent** (the last five that went to sleep; opening one wakes it), then the Spaces. Each row: the
  status dot, the name, Space › project, the last thing that happened and when. The chips on top (**All**, Northwind,
  Research…) narrow the list to one Space and show how many of its chats need you (then a row names only the project);
  the phone remembers the chip.
  While your finger is on the list the chats keep their places; the new order comes once you let go.
- **From chat to chat**: tap a chat's title (or **Search** in the tab bar) for **Go to Chat**:
  back to the chat you had open before, the other chats of its project, the ones that need you and the ones you
  opened last; type to search Space, project and chat names together ("northwind atlas pass") and what was said in
  every chat, older ones too, with the line that matched. **Next** beside Chat | Terminal opens the chat waiting
  longest for you. Back returns to the chat before; touch and hold Back for the
  list. Back from a chat you found in **Search** returns to your search as you left it.
- **The message field** starts as one line and grows to six before it scrolls. Type **/** for the chat's skills and
  commands (Skills, Commands, Built-in), keep typing to narrow the list, and tap one (or ↓ and Enter) to put it in
  the message.
- **A Space**, as in the iPhone app: **Now** (the chats that wait for you, the longest waiting first, then the ones
  that work), **Active** (the projects with a chat in the last 14 days; when none moved lately, **Recent**: the three
  with the newest chats), **Older** (the quiet ones and the ones without chats, folded at first) and **General**. Tap a
  section's title to fold or open it; the phone remembers. **Find a project** above them finds a project by its name.
  A project's row has its newest chat and when, how many chats wait for you (amber) and work (blue), and how many it
  has; the one with the newest chat comes first (**↑↓** next to *Active*: Name or Chats; remembered on this device).
  Tap a project for its chats: pinned chats on top, then the newest; chats asleep for more than 2
  days wait behind *Show N older*.
- **New Space** and **New project** work as in the sidebar: **+** next to Spaces on Home opens New Space (the folder
  fills in from the name until you change it; the folders of chats outside your Spaces are below), and the new Space
  opens. **+** next to *Active* in a Space puts a name field at the top; the new project stays in Active while you are
  there. Projects without chats wait in *Older*.
- **New chat in a project**: tap **+** at the end of the project's row, or the pencil on the project's own
  screen, or touch and hold the project (right-click with a mouse) and choose **New Chat in
  <project>**. The New chat screen opens with that project chosen. The pencil at the top of a Space starts one in its
  General, also in a Space with no chats yet.
- **The New chat screen**: write what the agent should do and tap the arrow. Tap the title for another project or Space;
  what you wrote comes along. Under the message are the **agent with its account** and the **folder**: the main copy, the
  project's or the Space's folder, or a worktree (a copy on its own branch, for this chat only; the next chat starts in the
  main copy again). **…** has the chat's name and **Permissions**.
- On your own network instead of the relay: Remote → **Local network and Tailscale** → **Allow on this network**. Real
  listens on your Wi‑Fi with a token and shows a QR code and a 6-digit pairing code; type the code in Real on the phone
  (an iPhone Home Screen app does not see Safari's storage). Away from home, put the Mac and the phone on the same
  Tailscale network.
- Push notifications need https (`tailscale serve --bg 47800`) and, on iPhone, Real added to the Home Screen: then
  Home → This device → Notifications → Turn on.

### Real for Android

- The same phone page as in the browser, as an app of its own (`android/`, built from source until it is on Google
  Play: [android/README.md](../android/README.md)). It runs in the phone's Chrome, full screen. Android 8 or later.
- **Pair**: on the Mac, **+** under the Spaces → **Connect Phone…**. On the phone tap
  **Scan QR Code** and point it at the code, or scan it with the phone's camera app, or tap **Paste Link**. The app and
  Chrome share their storage, so pairing in one pairs both. The Mac lists the phone as *Android*. The camera app's link works with Real closed or
  open. A code of another computer asks first: **Pair** switches the phone to it, **Cancel** changes nothing. Unsent
  messages and notes stay on the phone and wait for their own computer.
- **Try the Demo** shows sample chats without a computer. Nothing is sent. **Leave the Demo** is at the top.
- **Permission to send**: before your first message, photo, file or note Real asks *Send to AI Services?* and lists what
  is sent and to whom. **Allow** sends it; **Not Now** keeps your text on the phone. Change it in Home → This device →
  **About Real** → **AI Services**.
- **Back** (the gesture or the button) goes back as Back on the screen does: from a chat to the chat before or its
  Space, from a Space to Home; it closes a menu, a dialog or the file viewer. On Home it leaves Real. When you have
  typed in a new chat, Space or project, Back does nothing, so a stray swipe keeps your text: tap Cancel to close it.
- **Notifications**: Home → This device → Notifications → **Turn on**. Android asks once. They come while you are
  away from the computer, like the iPhone's, and a tap opens the chat, also when Real is closed. After pairing with
  another Mac they stay on. Turn them off there, or in Android Settings → Apps → Real → Notifications.
- **Without a network** Real opens and says so, and connects when the phone is online.
- What only the iPhone app has: several computers at once, notes written while the Mac is away, swipes on a chat's row
  (touch and hold it instead).
- The same Back works in Chrome on Android without the app.

### The mobile layout on a computer

The same Real with less on screen: one list of chats with large rows, and one open chat. It reads well in a wide window
and in a narrow one, and everything the desktop has is there.

**The switch right after Real**, at the top left, turns it on and off. So do **Settings → Appearance → Layout**, ⌘K →
**Switch to Mobile Layout**, and on the Mac **View → Mobile Layout**. Each device remembers its choice. In a window
narrower than 768 px the desktop does not fit, so the mobile layout is always on there and the switch waits for a wider
window. You can switch at any moment: the chat, what you are typing, a recording and your place in the text stay.

- **The list** is on the left: every chat by what it needs, then your Spaces. The chips on top narrow it to one Space.
  Open a Space for its projects, its windows and its archived chats; **…** has everything the Space's menu has. The chat
  that is open is always marked in the list.
- **Drag a chat** onto a project, a Space or a Space's chip to move it there.
- **Hide List** (the button at the top left of a chat, or ⌘B) gives the chat the whole window; the same button brings
  the list back. Drag the list's edge to make it wider or narrower. When there is no room for both, the list opens over
  the chat.
- **The terminal** is the terminal: click a chat and type. **Chat**, next to it, shows the same chat as messages. When it
  asks for something only keys can answer, the button there takes you to the terminal. An iPad without a mouse has Esc,
  Enter and the arrows under the terminal.
- **The chat's name** at the top lists everything open here, as the tabs do. **Next** opens the chat waiting longest for
  you.
- **AJournal** opens on the right, beside the chat or the Map. In a narrow window it covers the window; × closes it. The
  book button at the top of a chat opens the notes that chat can use.
- **The Wall and boards** take the list's place when the window has no room for two columns beside it; ⌘B brings the list
  back over them. Drag a chat onto **Wall** to add it.
- **The bar with Chats, AJournal, Map, Board, Wall, Inbox, Remote, Usage and Settings** is on the left; in a narrow window
  it is at the bottom, with the last three under **More**.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| ⌥Space | palette over any app (Mac; change or turn off in Settings) |
| ⌘K | send a request to the right chat |
| ⌘N | new chat |
| ⌘G | map |
| ⌘E | Wall: many chats at once |
| ⇧⌘I | the next chat that needs input |
| ⌘1–⌘9, ⌥⌘ arrows, ⇧⌘⏎ | on the Wall: focus a tile, move the focus, zoom |
| ⌘I | inbox: needs input or finished |
| ⌘J | AJournal |
| ⇧⌘J | configure a Journal entry from the selected terminal text |
| ⌘B | sidebar (in the mobile layout: the list) |
| ⌘\ | move a tab to the second group |
| ⌥⌘W | close all tabs |
| ⌘, | settings |
| ⌘+ ⌘− ⌘0 | interface zoom |

## CLI

`orbit agents|new|send|tail|spaces|notes|note|boards|board|sticky` (the CLI keeps the app's former name), see
[server/README.md](../server/README.md). Chats use the same commands when asked; `orbit notes` lists the Journal notes
about the folder it runs in, `orbit board` reads a board.

Ask a chat to pass something on ("give these instructions to the chat site-chat in Personal") and it sends it with
`orbit send`: the other chat can be in any Space, and a stopped one starts. A working chat gets the message after the
step it is on, as when you type while it works. Real puts `orbit` in `~/.config/orbit/bin` and tells every new chat in
a Space about it, so you do not have to. A Space can be [closed](#closed-space) to chats of other Spaces.

## Usage: limits and cost per account

Click the gauge in the left bar or choose *Open Usage* in ⌘K to see the limits and reset times each agent reports.

- Claude Code accounts: the limits come from Claude Code itself (the same data as `/usage`). The cost is an estimate:
  the tokens in the transcripts at API prices, from Claude Code's own price table. On a plan you pay the plan.
- Codex accounts: the limits as of the last Codex turn, and tokens instead of dollars.
- Antigravity shows the share of Google quota used for each model group and when it resets. All Spaces share
  this quota. The CLI does not provide daily token totals.
- Every account has a card, including ones no Space uses. Separate account folders live in `~/.claude-accounts` (Claude) or
  `~/.codex-accounts` (Codex). Hidden and `*.lock` folders there are not accounts.
- `/login` typed in a chat signs in that chat's account folder (its Space's), not a new one: every chat of the Spaces
  on that account switches with it. To add another login use **Add Account…**. When a folder's login changes outside
  Real, a toast says so once ("Research: Claude account is now … (was …)"): **Sign in to … again** opens Sign In Again
  for that account, **Keep** keeps the new login.
- One card per account: two Spaces with their own login to the same account (same email and organization) share one
  card, since they share one plan. The limits show once, the totals add up, and a table under it shows each config
  folder's part. The same email in another organization or team is another account with a card of its own.
- **Add Account…** is available at the top right, in Settings → General and in ⌘K. Choose Antigravity to check or
  sign in to the shared Google account. To add a separate account, pick Claude Code or Codex, press Start and
  sign in in the browser. If your login is in several organizations
  or teams, add an account for each one and choose the organization on the sign-in page. A sign-in you cancel leaves
  nothing behind. To use the new account in a Space, pick it in the Space's account dialog.
- A chat counts for the account that runs it, else for its Space's account. The page refreshes every minute while it is
  open; Refresh asks the agents again now.

## Real for Windows

Real runs on Windows 10 (version 1903 or later) and Windows 11, x64. Get it from the
[Microsoft Store](https://apps.microsoft.com/detail/9nd6cbgjtv7x) (Windows 10 version 2004 or later), or download **Real-Setup.exe** from the
[latest release](https://github.com/RazinAleksandr/real-app/releases/latest) and run it: it installs Real for your
user, with no administrator rights, and adds it to the Start menu. If Windows says "Windows protected your PC" (the
installer is not code-signed yet), choose **More info**, then **Run anyway**. Real needs Claude Code for Windows
installed and signed in, and Codex if you use it.

It is the same app with a few differences:

- **Notification area.** Closing the window keeps Real running, with an icon in the notification area. Its menu has
  Open Real, the chats that need input or just finished, Launch at Login, Check for Updates… and Quit Real. A chat
  that needs input, or finishes after a while, shows a Windows notification; click it to open the chat.
- **Keys.** Ctrl takes the place of ⌘ (Ctrl+K, Ctrl+,). Ctrl+= and Ctrl+- zoom the interface, Ctrl+0 resets it.
- **Files.** A click on a file in a chat opens it in its app (a program or script is only shown in File Explorer,
  never started); a folder opens in File Explorer. Files dropped on a chat are copied into Real first.
- **Not on Windows:** Space windows (Enter and Close), Open in VS Code and the panel over any app (⌥Space); Ctrl+K opens
  the palette in Real.

**Try the Demo**, on the first screen and in Settings → About, fills the window with sample chats, so you can look around
before you install Claude Code or Codex. Nothing in it touches your files or your own chats. **Leave the Demo**, in the
bar at the top, brings you back.

If you installed Real from the Microsoft Store (Windows 10 version 2004 or later), the Store updates it. It has the same
Spaces and chats as the one from Real-Setup.exe, and only one of them runs at a time.

Uninstall Real from Settings → Apps. Your settings and chats stay (`%USERPROFILE%\.config\orbit` and Claude's own
`~\.claude`).

## Updates

Real checks for a new release every few hours. When there is one, a toast offers **Update** and **What's new**, the
list of what the new version adds, improves and fixes. Update downloads it, checks that it is signed like the copy you
run, and then offers **Restart to update**. Real → Check for Updates… and
Settings → About check now. Real only updates a copy in an Applications folder. On Windows, Update downloads the
new installer and checks it against the release, and Restart to update installs it and opens Real again; Check for
Updates… is in the notification-area menu. Real from the Microsoft Store is updated by the Store.

A large new feature shows one small window after the update: what it is, **Try It** and **Not Now**. It comes once, some
time after the start, when you are not typing and no chat on screen needs you. The iPhone app has the same. Nothing is
sent or counted.

Now and then, when a chat has just finished, Real asks for a star on GitHub ("Enjoying Real?"). **Later** asks
again in two days, five times at most; **Don't ask again** ends it, and so does a star.

## Send feedback

**Send Feedback…** is in Settings → About, in ⌘K (Ctrl+K on Windows), in Help (**?**), in the Mac's Help menu, at the end
of What's new, and on the phone page. Write what works, what doesn't and what is missing; a person reads every message.
Leave an email if you want a reply or a short call: only the author sees it, the team gets the message without it.

The window shows everything that is sent: your text, the email if you gave one, and Real's version with your system.
Nothing else goes, and nothing goes before you press Send. If it cannot be sent, your text stays for the next time.

**Report a bug on GitHub** in the same window opens the bug form in your browser, with Real's version, your system and
the installed agents filled in. Say what happened, change or delete anything you like, and submit it yourself. The issue
is public, so leave out private code and names.

If your Real has no Send Feedback…, the same places have **Report a Problem…** (the GitHub form) and **Report by
Email…** (the [support page](https://real-agents.dev/support/), which has an email address).

## Permissions of the agents

**Permissions** in New Chat says what a new chat may do without asking you:

- **Ask**: the agent asks before it edits files or runs commands. The chat then shows that it needs your input. Answer in
  its terminal, or with the keys in Chat view and on the phone.
- **Auto**: the agent does routine actions itself and asks about risky ones.
- **Full Access**: the agent never asks.

Settings → Chats → **Permissions of new chats** sets the default. Chats from ⌘K, ⌥Space, the `orbit` command, AJournal and
the phone start with it too. In a new Real it is Auto. If you used Real before this choice came, it is Full Access for
Claude Code and Codex, as it was. The other agents then start as you set them up yourself, until you pick a default.

The choice is for the chat's start. In a Claude Code chat, the line at the bottom shows the mode it is in now, and
Shift+Tab changes it.

| Agent | Ask | Auto | Full Access |
|---|---|---|---|
| Claude Code | `--permission-mode default` | `--permission-mode auto` | `--dangerously-skip-permissions` |
| Codex | read-only, asks for the rest | `--approve-for-me`: writes in the project; a reviewer model decides on the rest, such as network access and Git commits | `--dangerously-bypass-approvals-and-sandbox` |
| Antigravity | requests a review | its auto mode | `--dangerously-skip-permissions` |
| Qwen Code | `--approval-mode default` | `--approval-mode auto` | `--approval-mode yolo` |
| Kimi Code | its default mode | `--yolo` (Kimi's "Ask When Needed") | `--auto` (Kimi's "Never Ask") |
| Orbit | `--mode ask`: asks before each change | `--mode auto`: free in the project's folder | `--mode full` |

OpenCode has no such choice when it starts: its rules are in its own config, so the form shows none. Where Auto is not
available (your account, plan, model or company policy), Claude Code, Codex and Antigravity start with Ask.

**Claude Code's warning.** Claude Code runs with Full Access only after you have accepted its warning, once per account.
When you create such a chat, Real opens the warning in a window. Read it and answer it there; if you accept, the chat
starts as you typed it. Real never accepts it for you.

To start Claude Code or Codex with arguments of your own, put them into `~/.config/orbit/config.json` (on Windows
`%USERPROFILE%\.config\orbit\config.json`), next to what is there, then quit Real and open it again. They are used
instead of the choice, and New Chat does not show it for that agent:

```json
{ "claudeArgs": ["--permission-mode", "acceptEdits"], "codexArgs": [] }
```

## Limits

- A git repository needs Claude Code's workspace trust once. Real asks before it accepts the trust prompt.
- Interactive sessions in other terminals (another terminal app, tmux, VS Code) show as "runs elsewhere". Opening
  one in Real leaves it running there. To transfer it, choose **Move here** in its tab or chat menu and confirm: it
  closes in that terminal and continues in Real with the same history; anything typed there and not sent is lost.
  Cancelling leaves it running there. For Claude, `/bg` in that terminal hands it over without closing it.
- Idle background sessions stop after about an hour without an attached client. They show as dormant and resume on
  open or send.
- Over the internet, the phone goes through the Real relay (Use from anywhere) or Tailscale. Real listens on the LAN
  only when Allow on this network is on.

### Codex activity

Real needs Codex 0.172.0 or later. If an older version blocks a chat, choose **Update and Continue**.
Real runs `codex update` on the computer that hosts the chat, checks the new version and opens the chat
automatically. Other Codex sessions may be interrupted during the update. **Cancel** leaves the chat and
your draft as they are. If the update fails, update Codex on that computer and check `codex --version`
before trying again.

Real keeps the native Codex terminal and shares one backend per account.
New chats have a stable ID before the first message. Long responses and tool calls stay Working until Codex
finishes that answer. Waiting for your approval or answer shows Needs input. Cancelled or failed answers do not
show Finished. Activity unknown means the connection was lost or Real only has imported history from another
terminal; it does not mean the answer finished. Resume checks whether another process owns the chat first.
Stopping one chat leaves the others running. A shared backend outside Real cannot be stopped through Move here;
close that chat in its original terminal before opening it in Real.

A new Codex folder may ask for trust before the chat opens. Confirm only folders you trust; cancelling leaves its settings unchanged.

## Real on a server

Real can run on a Linux machine without a screen (Docker, a homelab, a Coder workspace) and be used from a browser and
the phone: [self-hosting.md](self-hosting.md). The page then looks the same, without what needs the Mac: Space
windows, Open in VS Code and the local network mode are gone, and Remote has only the phone relay. A new browser shows
**Sign in to Real**: run `orbit access` on the server and type the code. Signing Codex in shows OpenAI's page and a
one-time code to type there.

### That server in Real on your Mac

Real on the Mac can show the server's Spaces and chats next to its own, and make new Spaces there. Click **+** at the
bottom of the Spaces in the activity bar and choose **Add Computer…**. Pick the server from the list (the hosts of your `~/.ssh/config`)
or type `user@host`. Real signs in over SSH with your keys, asks Real there for a one-time invitation and connects:
nothing to copy. If `ssh <server>` asks for a password or a new host key in Terminal, sort that out there first: Real
uses your keys only and never asks for a password. Signed in as root, Real finds the account that runs Real there.
No SSH to it (Docker, Coder)? Choose **Paste a link instead**: run `orbit pair` on the server (in Docker:
`docker compose exec real orbit pair`) and paste the link it prints. If the server has no Spaces yet, New Space opens
with **Where** set to it: Choose… browses the server's folders. Otherwise its first Space opens. The server's Spaces appear in the activity bar and on the home
screen, with the computer's name in grey after the title and a small globe on its tile (green online, grey offline); its chats open, run and type as the Mac's own, and the
Inbox shows those that need you. The Mac reaches the server through the relay, encrypted end to end, like the phone;
the server lists it as "Real on <your Mac>" and can remove it.

- When the server is off or out of reach its Spaces stay listed and dim; the name says "Offline, last seen 5m ago".
  They come back by themselves.
- A file link in a server's chat opens read-only from the server (inside its Spaces); Quick Look, Finder and VS Code
  are only for the Mac's own files.
- A server's chat moves only between that server's Spaces, and its accounts are changed on the server.
- More Spaces there: New Space → **Where** → the server. A host of your `~/.ssh/config` is in that list too: picking it there connects it, no need for Add Computer… first.
- Rename…, Remove and Add Computer… are in Settings → Computers too. Remove also takes the Mac off the server's devices when it answers.
- The phone paired with the Mac sees the server's chats too. Notifications for them come from the server: pair the
  phone with the server as well (`orbit pair` there, then Add Computer… in the iPhone app).
- Journal, Usage and the Map show the Mac's own for now.
