-- The team's group gets messages too (src/worker.js), with a count of its own. Run once, before the Worker that needs it:
-- the older Worker goes on working with these columns. Messages that are here already do not go to the group.
ALTER TABLE messages ADD COLUMN group_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN group_done INTEGER NOT NULL DEFAULT 0;
UPDATE messages SET group_done = -1;
