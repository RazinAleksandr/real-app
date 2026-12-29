-- Messages sent with Send Feedback (src/worker.js). No IP, no user agent, no country. The email is cleared after 90
-- days and the row deleted after 12 months, by the Worker's cron.
CREATE TABLE IF NOT EXISTS messages (
  n INTEGER PRIMARY KEY AUTOINCREMENT, -- its number in Telegram
  id TEXT NOT NULL UNIQUE,  -- made up by the page for this message: sent twice, it is one
  day TEXT NOT NULL,        -- UTC date, YYYY-MM-DD
  at INTEGER NOT NULL,      -- when it came, ms
  text TEXT NOT NULL,
  email TEXT,               -- only when the person gave one
  about TEXT NOT NULL,      -- "Real 0.13.0, macOS 15.6, arm64", as the window showed it
  tries INTEGER NOT NULL DEFAULT 0, -- to the author's own chat
  done INTEGER NOT NULL DEFAULT 0, -- 1: it is there; 0: to be sent; -1: not sent and not tried again, it is only here
  group_tries INTEGER NOT NULL DEFAULT 0, -- to the team's group, without the email
  group_done INTEGER NOT NULL DEFAULT 0   -- as done
);
CREATE INDEX IF NOT EXISTS messages_day ON messages (day);
