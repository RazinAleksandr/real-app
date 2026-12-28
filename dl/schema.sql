-- Real's download counts (src/worker.js): one row per counted click. No IP and no user agent, only a daily hash.
CREATE TABLE IF NOT EXISTS downloads (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,      -- UTC date, YYYY-MM-DD
  file TEXT NOT NULL,     -- Real.dmg or Real-Setup.exe
  src TEXT NOT NULL,      -- where the link was (hero, end, nav, footer, page, readme, other, direct), then
                          -- the platform if known (hero:reddit, src/sources.js); bot for a known robot
  country TEXT,           -- two letters, from Cloudflare
  visitor TEXT            -- SHA-256(ip, user agent, day, secret), 16 hex digits; changes every day
);
CREATE INDEX IF NOT EXISTS downloads_day ON downloads (day);
