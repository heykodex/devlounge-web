-- Listings typed in a Discord channel. People often leave out how or when they pay. Those columns can't be empty, so this says
-- which ones the person never mentioned ("method", "pay"), and the listing shows that instead of a guess.
ALTER TABLE marketplace_posts ADD COLUMN unstated_json TEXT NOT NULL DEFAULT '[]';
