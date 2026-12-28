# Real for Android on Google Play

Everything Play Console asks for: the texts, the answers to its forms, the pictures and the order of the steps. The
requirements were checked against Google's own help pages in December 2026; they change, so look at the linked page
when the console says something else.

| What | Where |
|---|---|
| Name, short and full description, release notes, English and Russian | `listing/`, checked by `node android/play/check.mjs` |
| Notes for the reviewer (App access, and the closed test) | `review_notes.txt` |
| Screenshots 1080 × 1920, the feature graphic 1024 × 500, the icon 512 × 512 | `node android/play/screenshots.mjs`; they go outside the repository, `~/.config/real/play` |
| The signed `.aab` and `.apk` | `android/release.sh`, see [android/README.md](../README.md) |

## Before the first upload

1. **The application id is for ever.** Choose it before the first upload (`./release.sh init <id>`).
2. **Developer account**: 25 USD once, an identity document, and the Play Console app on a real Android 10+ phone to
   confirm a device. A personal account shows your legal name, country and a contact e-mail on the store page
   ([what is public](https://support.google.com/googleplay/android-developer/answer/13628312)). It also asks whether you
   are a trader (EU); a trader's address and phone are public
   ([trader status](https://support.google.com/googleplay/android-developer/answer/17594752)).
3. **The relay serves this version of the phone page and names the app.** Without that the app shows Chrome's address
   bar and the reviewer sees an older page without the demo: deploy the relay from `main` first, then set `ANDROID_APPS`
   ([android/README.md](../README.md#the-relay-names-the-app)).
4. **The privacy page with its Android section is online** (`site/`, published from `main`).

## Steps

1. Create the app: *Real: Agent Spaces*, English (United States), App, Free. Add Russian under Translations.
2. Upload the `.aab` to **Internal testing** (Play App Signing on). Copy **all** SHA-256 fingerprints of the app signing
   keys from Test and release → App integrity (new apps have
   [three](https://support.google.com/googleplay/android-developer/answer/9842756)) into the relay's `ANDROID_APPS`, next to the upload key's.
   Install from the internal test link: the page must open without an address bar.
3. Store listing and App content, from the tables below.
4. **Closed testing**: a personal account made after 13 November 2023 needs at least 12 testers who stay opted in for
   14 days in a row before it can apply for production
   ([the rule](https://support.google.com/googleplay/android-developer/answer/14151465)).
5. Apply for production access (it asks what the testers did and what you changed), then a production release.

## App content

| Form | Answer |
|---|---|
| Privacy policy | `https://real-agents.dev/privacy/`; in the app: About Real → Privacy Policy |
| Ads | No |
| App access | All of it works without special access: paste `review_notes.txt` |
| Target audience | 18 and over; not appealing to children |
| Content rating (IARC) | Category *Utility, Productivity, Communication or Other*. No violence, sexual content, drugs, gambling or bad language. Users don't meet or message each other, share no location, buy nothing. |
| Data safety | below |
| Advertising ID | No |
| Government app, News app | No |
| Financial features | None of them |
| Health | None of them |
| Store category, tags | Productivity; Tools |
| AI-generated content | The app shows what agents on the user's own computer write. If the console asks how to report it: About Real → Support |

### Data safety

- **Does the app collect or share any of the required user data types?** Yes, collected and not shared, only what a person
  writes in Send Feedback and sends themselves: **Email address** (Personal info) and **Other user-generated content**
  (App activity). Both optional; purposes: App functionality (the answer to the person) and Developer communications for
  the email. Encrypted in transit: yes. Deletion on request: yes, by email. Not processed ephemerally. The team's
  group in Telegram gets the message without the email: the developer's own team, so it is not "sharing".
- Nothing else is: what the phone sends goes end-to-end encrypted to the user's own computer. The relay passes ciphertext, stores
  nothing and keeps no request logs, and Google's form
  [does not count](https://support.google.com/googleplay/android-developer/answer/10787469) data that nobody between the
  sender and the recipient can read. The app has no analytics, ads or crash reports.
- The computer passes a message on to the AI service of the agent the user chose, under the user's own account; the app
  says so and asks before the first one, and the privacy policy lists the services.

If the relay ever logs, counts or keeps anything about a phone, this answer changes first.
