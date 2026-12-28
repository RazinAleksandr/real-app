# Send Feedback's Worker

Takes a message a person sent with **Send Feedback…** in Real, keeps it in D1 and passes it to the author's private
Telegram chat. The way there: the window in Real → Real's own server (`POST /api/feedback`, `server/lib/feedback.js`) →
this Worker → the stats Worker (a private repository, which has the bot) → the author.

It runs at `https://feedback.real-agents.dev`. Real shows Send Feedback only when it knows this address (`DEFAULT_URL` in
`server/lib/feedback.js`, or `ORBIT_FEEDBACK_URL`); without it the same places have Report a Problem (GitHub) and Report
by Email.

- **Stored** (`schema.sql`): the text, the email if one was given, Real's version and the system as the window showed
  them, the day and time, and the message's own random id. Not the IP address, the user agent or the country; logs are off.
- **For how long:** the email 90 days, the rest 12 months. The cron deletes them. D1's own history (Time Travel) can bring
  a database back for 7 or 30 more days, depending on the plan. The Telegram message stays until the author deletes it.
- **Limits:** a body of 32 KB, a text of 5,000 characters, about 3 messages a minute from one address (the counter gets a
  hash of it with a secret), 100 a day in all. A web page cannot send: a request with an `Origin` is refused.
- **Who gets it:** the Worker has no bot token and no chat id. It calls `sendText(text)` of the stats Worker's
  entrypoint `OwnerChat` through a service binding; that method sends plain text to the owner's chat only, in two messages
  when it is long, and answers `{ok: true}` or `{ok: false, error}`. After a failure the cron tries again every half hour
  for a day; `bad_text` is not tried again, and `no_answer` (it may have come) at most twice more. So the same number can
  come up to three times. What was given up stays in the database (`done = -1`); `UPDATE messages SET done = 0, tries = 0
  WHERE done = -1` sends it again.
- **Deleting on request:** `npm run forget -- person@site.example` or `npm run forget -- 17`, then the same numbers in
  Telegram by hand.

```sh
npm test    # the Worker on SQLite with a stand-in for Telegram: nothing leaves the computer
```

## Turning it on in another account (in this order)

1. The stats Worker with `OwnerChat` is deployed. It must not log the text.
2. `wrangler d1 create real-feedback`, its id into `wrangler.jsonc`, `npm run db:init`.
3. The address into `wrangler.jsonc` (`routes`, a custom domain), and the secret:
   `openssl rand -hex 32 | wrangler secret put ADDRESS_SECRET`. Then `npm run deploy`.
4. The address into `DEFAULT_URL` in `server/lib/feedback.js`, in the same release as the Privacy page's text.

Before that, `ORBIT_FEEDBACK_URL=<address>` turns it on for one server.
