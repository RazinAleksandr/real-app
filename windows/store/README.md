# Real for Windows in the Microsoft Store

Everything Partner Center needs, in one place. How the package works is in [APP.md](../../APP.md) ("The Microsoft Store
version"). The texts are in `listing/<language>/` (English first, Russian second), one file per field;
`node windows/store/check.mjs` checks the limits and the policies an edit breaks most easily. The pictures are made by
`screenshots.mjs` from the sample world and are not kept in the repository.

The account, the name and every click in Partner Center are the owner's.

## The identity

Reserve the name (Apps & games → New product → MSIX or PWA app): **Real: Agent Spaces**, as in the App Store. Then Product
management → Product identity shows the values the package must carry. They go into the repository's variables (Settings →
Secrets and variables → Actions → Variables), not into a file:

| Partner Center | Variable |
|---|---|
| Package/Identity/Name | `REAL_STORE_NAME` |
| Package/Identity/Publisher (`CN=…`) | `REAL_STORE_PUBLISHER` |
| Package/Properties/PublisherDisplayName | `REAL_STORE_PUBLISHER_NAME` |
| the reserved name, when it is not "Real: Agent Spaces" | `REAL_STORE_DISPLAY_NAME` |

They are not secrets: every installed package shows them. Without them the workflow makes a package with test values, which
Partner Center refuses.

## The package and the pictures

Start the `windows` workflow by hand on `main` (`gh workflow run windows.yml --ref main`) once the variables are set:

- artifact `Real-msix`: **`Real.msix`**, the file to upload. Upload this one; the signed copy the tests use is not kept. The report
  of the Windows App Certification Kit is next to it.
- artifact `Real-store-pictures`: six 3840×2160 PNGs and the 300×300 logo.

Every submission needs a higher version, so it follows a Real release: 0.9.1 is package 1.9.1.0.

## Before the first submission

- https://real-agents.dev/privacy/ and https://real-agents.dev/support/ have their Windows parts (published with the merge
  into `main`). A tester opens both.
- The version in the package is the one in `CHANGELOG.md`.

## The pages of a submission

**Pricing and availability.** All markets, public audience, discoverable, as soon as it passes certification, Free, no trial.

**Properties.**

| Field | Value |
|---|---|
| Category | Developer tools; secondary: Productivity |
| Does this product access, collect or transmit personal information? | Yes: what the user writes goes to Anthropic or OpenAI through their own programs |
| Privacy policy URL | https://real-agents.dev/privacy/ |
| Website | https://real-agents.dev |
| Support contact info | https://real-agents.dev/support/ |
| This product incorporates generative AI features | tick |
| Customers can install this product to alternate drives or removable storage | leave as it is |
| Windows can include this product's data in automatic backups to OneDrive | untick: the data folder holds only Real's server, Node and the window's cache |
| Depends on non-Microsoft drivers or NT services | leave unticked |
| Tested to meet accessibility guidelines | leave unticked: not tested |
| System requirements | Keyboard and Mouse: minimum hardware |

**Age ratings** (IARC). The kind of app: utility, productivity, communication or other; not a game, not a social
network. The questions change from time to time; answer them from these facts:

- No violence, sexual content, nudity, bad language, drugs, gambling, contests or scary content of its own.
- Users do not talk to each other, and nothing they write is shared with other users.
- It does not share the user's location, sells nothing, shows no ads.
- It is not a web browser or a search engine. Links open in the user's browser.
- It shows live answers of generative AI (Claude, Codex), which come from the user's own account with Anthropic or OpenAI. Answer Yes
  when a question is about this, even if the rating gets higher.

**Packages.** `Real.msix`. Device family: Windows 10/11 Desktop.

**Store listings.** Add English (United States) and Russian. Product name: the reserved one. The rest from
`listing/<language>/`:

| Field | Limit | File |
|---|---|---|
| Description | 10,000 | `description.txt` |
| Short description | 270 | `short_description.txt` |
| What's new in this version | 1,500 | empty the first time, then the version's section of `CHANGELOG.md` |
| Product features | 20 × 200 | `features.txt`, one per line |
| Search terms | 7 × 40 | `search_terms.txt`, one per line |
| Additional system requirements | 11 × 200 | `hardware.txt`, one per line, as minimum hardware |
| Screenshots and their captions | 10, 200 each | the pictures and `captions.txt` |
| Store logo, 1:1 | 300×300 | `logo-300.png` |
| Copyright | 200 | `© 2026 <the publisher's name>` |
| Additional license terms | 10,000 | `https://github.com/RazinAleksandr/real-app/blob/main/LICENSE` |

**Submission options.**

- Publishing hold: "Don't publish this submission until I select Publish now", so the owner sees the result first.
- Notes for certification: `certification_notes.txt`.
- Restricted capabilities, `runFullTrust`: `capability_runFullTrust.txt`.

## What the texts must keep

- The first paragraph names Claude Code and Codex as needed and separate (Store Policies 10.2.4) and says the answers are
  made by AI (11.16).
- The description and the notes say that the agents work without permission questions unless the user changes it. It is true
  of every Real, and neither a customer nor a tester should find it out alone.
- Search terms carry no other product's name (10.1.3).
- Report Without GitHub (the support page, no account needed) stays in Settings → About, next to Report a Problem (11.16), and Try the Demo on the first screen (10.3): the notes send the
  tester there.
