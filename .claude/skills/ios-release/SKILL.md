---
name: ios-release
description: Ship a new version of Real for iPhone. Write What's New, bump the version, build and upload it to App Store Connect (TestFlight), then submit it for App Review. Use when the owner asks for an iPhone or iOS release, a TestFlight build, or to send the app to review ("iOS релиз", "залей в TestFlight", "отправь на ревью").
---

# Releasing Real for iPhone

Releases are the owner's (AGENTS.md). Run this only when the owner asked for it in this conversation, and stop for
their explicit go before each of the two steps that leave the Mac: the upload (step 4) and the submission for review
(step 6). Work from `~/work/projects/real-app`; never build inside `real-deploy`, where other sessions merge.

Two kinds of build:

- **A TestFlight beta**: from `deploy` (or a branch merged there), for the owner and testers. It never reaches the
  App Store by itself.
- **An App Store version**: from `main`, after the ready pull requests are merged into `main` (the Mac skill `.claude/skills/release`, steps 4–5).
  App Review gets only these.

## 0. Before the first release (once)

The owner does these in the browser; give them the steps, don't guess the values:

1. **App Store Connect → Apps → +, New App**: platform iOS, name (`ios/AppStore/metadata/en-US/name.txt`), the
   bundle id (registered under Certificates, Identifiers & Profiles → Identifiers, or by Xcode on the first archive),
   SKU (any, e.g. `real-ios`), full access. The language it starts with does not matter: `asc.mjs listing` makes
   English (U.S.) the primary one.
2. **The team's account in Xcode** (Settings → Accounts) on this Mac: `ios/release.sh` signs and uploads through it.
3. **The signing settings** on this Mac, outside the repository: `~/.config/real/ios/Local.xcconfig` with
   `DEVELOPMENT_TEAM` and `PRODUCT_BUNDLE_IDENTIFIER` (the app's bundle id). `ios/release.sh` copies it into the
   checkout it builds.
4. **The App Store Connect API key**, for `ios/AppStore/asc.mjs`: Users and Access → Integrations → App Store
   Connect API → Team Keys → +, access App Manager. Download `AuthKey_<KEY ID>.p8` (only once) into
   `~/.config/real/asc/`, and write `~/.config/real/asc/key.env`:
   ```sh
   ASC_KEY_ID=<key id>
   ASC_ISSUER_ID=<issuer id, at the top of that page>
   ```
   `chmod 600` both. Never copy the key into the repository or into chat (the two ids alone open nothing). An App
   Manager key cannot use Apple's cloud signing, which is why the build signs with Xcode's account.
5. **The App Review contact**, also outside the repository: `~/.config/real/asc/contact.env` with
   `CONTACT_FIRST_NAME`, `CONTACT_LAST_NAME`, `CONTACT_PHONE` (`+<country code> …`) and `CONTACT_EMAIL`. Ask the owner.
6. **TestFlight**: an internal group with access to every build and the owner as tester (TestFlight → Internal
   Testing → +), once.
7. **App Privacy** (the API cannot set it): App Store Connect → the app → App Privacy → Get Started → "No, we do not
   collect data from this app" → Publish (`ios/AppStore/README.md` has the reasoning).

Everything else on the page (texts, URLs, categories, age rating, price, availability, review notes, screenshots)
comes from `node ios/AppStore/asc.mjs listing` and `screenshots` (step 6).

None of these ids goes into the repository: the privacy hook and gitleaks check every push.

## 1. What goes in

```sh
git -C real-deploy fetch -q origin --tags
git -C real-deploy log --first-parent --merges --format='%h %s' $(git -C real-deploy log -1 --format=%H -- ios/AppStore/metadata/en-US/release_notes.txt)..origin/deploy -- ios/
cat ~/.config/real/ios-builds/builds.log     # what was uploaded before: version, build, commit
```

## 2. What's New and the version (on a branch)

```sh
git -C real-deploy worktree add ../real-ios-X.Y.Z -b chore/ios-release-X.Y.Z origin/deploy
```

- `ios/Real.xcconfig`: `MARKETING_VERSION = X.Y.Z`. The next minor when there is something new for the user, else
  the next patch. A new TestFlight build of the same version needs no bump: the build number is new every time.
- `ios/AppStore/metadata/en-US/release_notes.txt` and `ru/release_notes.txt`: What's New, 2–5 short lines, for the
  user, the UI's own names, no marketing, no emoji (≤ 4000 characters). The first version keeps its "first release"
  text.
- Listing changes, if any, in the other `metadata/*` files; then `node ios/AppStore/check.mjs` (every line PASS).
- New screenshots only when the screens changed: `node ios/AppStore/screenshots.mjs` (one simulator, closes it).
- A new pairing video only when pairing or the first screens changed: `PATH=/usr/bin:$PATH node ios/AppStore/pairing-video.mjs`.

Commit ("Real for iPhone X.Y.Z: version and What's New", with the agent's Co-Authored-By trailer), merge into
`deploy` with `--no-ff`, push, remove the worktree. Run the iPhone checks of AGENTS.md before the merge.

## 3. Build

A beta, from a detached copy of `origin/deploy` (the script needs a clean tree):

```sh
git -C real-deploy worktree add --detach ../real-ios-build origin/deploy
ln -s ../../real-deploy/web/node_modules ../real-ios-build/web/node_modules   # only if a step needs it
cd ../real-ios-build && REAL_IOS_ANY_BRANCH=1 ios/release.sh --check && REAL_IOS_ANY_BRANCH=1 ios/release.sh
```

An App Store version: `cd real-main && git pull -q --ff-only && ios/release.sh`.

`ios/release.sh` archives Release for a generic iOS device with the build number `YYYYMMDD.HHMM` (UTC), checks the
archive (version and build, `ITSAppUsesNonExemptEncryption` false, the bundle id, `PrivacyInfo.xcprivacy`) and exports
an `.ipa` to `~/.config/real/ios-builds/<version>-<build>/`. It takes a few minutes: run it in the background.
Remove `real-ios-build` afterwards (`git worktree remove --force`, the link only points at `real-deploy`).

## 4. Upload (the owner's go)

- `ios/release.sh --upload` (it builds again with a new build number and uploads, signed with Xcode's account).
- Or, by hand: Xcode → Window → Organizer → Archives → the new archive → **Distribute App** → **App
  Store Connect** → **Upload** → keep automatic signing → Upload. Or drag the `.ipa` into Apple's Transporter app.

App Store Connect processes the build (5–30 minutes, an e-mail when done). Then:

- **TestFlight → the build → Export Compliance**: it is already answered by `ITSAppUsesNonExemptEncryption`.
- **Internal Testing**: a group with the owner's Apple ID; the TestFlight app on their iPhone installs it.
- **External Testing** (a public link for the website): the group, the build, What to Test, then Beta App Review
  (usually under a day). Put the public link in `site/site.config.json` `iosBetaUrl` on a branch.

## 5. Check the build on the iPhone

Through TestFlight, on the owner's phone: Try the Demo and back; pairing with the Mac by QR; a chat in Terminal and
Chat; a note with a photo; the Map; About shows `X.Y.Z (build)`. Note anything wrong as a fix branch before submitting.

## 6. Submit for review (the owner's go)

App Store Connect → the app → **+ Version** with the new number (not for the first version), then from the checkout
of `main`:

```sh
node ios/AppStore/asc.mjs listing       # texts and What's New (EN, RU), URLs, categories, age rating, review notes, price
node ios/AppStore/asc.mjs screenshots   # 6.9" from ~/.config/real/appstore/screenshots/<lang>/ (screenshots.mjs)
node ios/AppStore/asc.mjs build         # the newest processed build of this version
node ios/AppStore/asc.mjs status
```

Then, in the browser, with the owner: look the page over in both languages, check **App Privacy** is published and
the review contact is there, set **Version Release** to manual (the owner releases after approval), and **Add for
Review → Submit**.

Review usually takes 1–2 days. A rejection comes with Apple's reason in Resolution Center: fix it on a branch, build
again (a new build number), reply there.

## 7. After approval

The owner presses **Release This Version** (or it goes out by itself if they chose automatic). Then, on a branch:
`site/site.config.json` `iosAppUrl` = the App Store link, Apple's badges in `site/static/badges/` (site/README.md), and
README's "coming to the App Store" lines become the link. The site goes live with the next merge into `main`.

Android gets the same features from the relay (the Mac skill, "Android and the phone page"). When the iPhone version has
something the relay's page does not have yet, say so in the report.

## 8. Report

In the owner's language, short: the version and build; where it is (TestFlight, in review, live); what is in it
(What's New); what the owner has to do next, if anything.
