-- Messages sent with Send Feedback (src/worker.js). No IP, no user agent, no country. The email is cleared after 90
-- days and the row deleted after 12 months, by the Worker's cron.
CREATE TABLE IF NOT EXISTS messages (
  n INTEGER PRIMARY KEY AUTOINCREMENT, -- its number in the author's Telegram
  id TEXT NOT NULL UNIQUE,  -- made up by the page for this message: sent twice, it is one
  day TEXT NOT NULL,        -- UTC date, YYYY-MM-DD
  at INTEGER NOT NULL,      -- when it came, ms
  text TEXT NOT NULL,
  email TEXT,               -- only when the person gave one
  about TEXT NOT NULL,      -- "Real 0.13.0, macOS 15.6, arm64", as the window showed it
  tries INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0  -- 1: the author has it; 0: to be sent; -1: given up, it is only here
);
CREATE INDEX IF NOT EXISTS messages_day ON messages (day);
