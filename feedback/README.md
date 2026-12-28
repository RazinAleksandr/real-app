# Send Feedback's Worker

Takes a message a person sent with **Send Feedback…** in Real, keeps it in D1 and passes it to the author's private
Telegram chat, and without the email to the team's group. The way there: the window in Real → Real's own server (`POST /api/feedback`, `server/lib/feedback.js`) →
this Worker → the stats Worker (a private repository, which has the bot) → the author and the group.

It runs at `https://feedback.real-agents.dev`. Real shows Send Feedback only when it knows this address (`DEFAULT_URL` in
`server/lib/feedback.js`, or `ORBIT_FEEDBACK_URL`); without it the same places have Report a Problem (GitHub) and Report
by Email.

- **Stored** (`schema.sql`): the text, the email if one was given, Real's version and the system as the window showed
  them, the day and time, and the message's own random id. Not the IP address, the user agent or the country; logs are off.
- **For how long:** the email 90 days, the rest 12 months. The cron deletes them. D1's own history (Time Travel) can bring
  a database back for 7 or 30 more days, depending on the plan. The Telegram messages, in the author's chat and in the
  group, stay until they are deleted there.
- **Limits:** a body of 32 KB, a text of 5,000 characters, about 3 messages a minute from one address (the counter gets a
  hash of it with a secret), 100 a day in all. A web page cannot send: a request with an `Origin` is refused.
- **Who gets it:** the Worker has no bot token and no chat id. It calls the stats Worker's entrypoint `OwnerChat`
  through a service binding: `sendText(text)` writes to the owner's chat, `sendToGroup(text)` to the group. Both send plain
  text, in two messages when it is long, and answer `{ok: true}` or `{ok: false, error}`.
- **The group sees no email.** It gets the number, the version and system, the text, and "Email: yes, in the owner's chat"
  or "No email". An email the person wrote in the text is hidden there too ("[email hidden]"), in the usual forms.
- **When one does not get through:** each chat has a count of its own (`tries`, `done`; `group_tries`, `group_done`), so a
  failure of one never sends the other again. After a failure the cron tries again every half hour
  for a day; `bad_text` is not tried again, and `no_answer` (it may have come) at most twice more. So the same number can
  come up to three times. What was given up stays in the database (`-1`);
  `UPDATE messages SET done = 0, tries = 0 WHERE n = 17` sends it again (`group_done`, `group_tries` for the group). `-1`
  in `group_done` is also what came before the group did.
- **Deleting on request:** `npm run forget -- person@site.example` or `npm run forget -- 17`, then the same numbers
  by hand in both Telegram chats. That is three places.

```sh
npm test    # the Worker on SQLite with a stand-in for Telegram: nothing leaves the computer
```

## A database made before the group

In this order: the stats Worker with `sendToGroup`, then `npm run db:migrate-group` (once: a second run stops at a column
that is there and changes nothing), then `npm run deploy`. A new database gets all of it from `npm run db:init`.

## Turning it on in another account (in this order)

1. The stats Worker with `OwnerChat` is deployed. It must not log the text.
2. `wrangler d1 create real-feedback`, its id into `wrangler.jsonc`, `npm run db:init`.
3. The address into `wrangler.jsonc` (`routes`, a custom domain), and the secret:
   `openssl rand -hex 32 | wrangler secret put ADDRESS_SECRET`. Then `npm run deploy`.
4. The address into `DEFAULT_URL` in `server/lib/feedback.js`, in the same release as the Privacy page's text.

Before that, `ORBIT_FEEDBACK_URL=<address>` turns it on for one server.
