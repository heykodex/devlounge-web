-- Badges (Trusted Developer, 5M+ Visits) captured on FH listings at submit/publish time.
ALTER TABLE marketplace_posts ADD COLUMN badges_json TEXT NOT NULL DEFAULT '[]';
