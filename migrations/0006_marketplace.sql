-- Marketplace: listings (LFD / FH), the review queue, skill applications, reports, notifications and the audit trail.
-- Queue positions are not stored: a position is "how many earlier submissions are still waiting", so it is always right.

CREATE TABLE marketplace_posts (
  id TEXT PRIMARY KEY,                                    -- MK-XXXXXXXX
  type TEXT NOT NULL CHECK (type IN ('LFD','FH')),
  category TEXT NOT NULL,
  user_discord_id TEXT NOT NULL,
  user_username TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_hundredths INTEGER NOT NULL CHECK (amount_hundredths > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('robux','paypal','cashapp','bank')),
  payment_type TEXT NOT NULL CHECK (payment_type IN ('upfront','after','partial','hourly')),
  skills_json TEXT NOT NULL DEFAULT '[]',                 -- verified skill roles (FH), read from Discord
  badges_json TEXT NOT NULL DEFAULT '[]',                 -- badge labels (FH): Trusted Developer, 5M+ Visits
  dedupe_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','reviewing','approved','rejected','removed')),
  reviewer_id TEXT, reviewer_name TEXT, reviewed_at INTEGER, reject_reason TEXT,   -- internal only, never shown publicly
  removed_by TEXT, removed_by_name TEXT, removed_at INTEGER, removed_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_mp_queue ON marketplace_posts (type, status, created_at, id);
CREATE INDEX idx_mp_user ON marketplace_posts (user_discord_id, created_at);
CREATE INDEX idx_mp_public ON marketplace_posts (status, type, category, reviewed_at);
-- The same person can't have the same listing waiting or live twice.
CREATE UNIQUE INDEX uq_mp_dedupe ON marketplace_posts (user_discord_id, type, dedupe_hash) WHERE status IN ('queued','reviewing','approved');

CREATE TABLE marketplace_post_media (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES marketplace_posts(id),
  kind TEXT NOT NULL CHECK (kind IN ('link','image')),
  url TEXT, mime_type TEXT, size_bytes INTEGER, data BLOB,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_mpm_post ON marketplace_post_media (post_id);

-- Where a listing was published. One row per listing, so approving twice can never post twice.
CREATE TABLE marketplace_post_publications (
  post_id TEXT PRIMARY KEY REFERENCES marketplace_posts(id),
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','publishing','published','failed','removed')),
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE marketplace_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id TEXT NOT NULL REFERENCES marketplace_posts(id),
  reporter_discord_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  handled_by TEXT, handled_by_name TEXT, handled_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (post_id, reporter_discord_id)
);
CREATE INDEX idx_mr_status ON marketplace_reports (status, created_at);

CREATE TABLE skill_applications (
  id TEXT PRIMARY KEY,                                    -- SK-XXXXXXXX
  user_discord_id TEXT NOT NULL,
  user_username TEXT NOT NULL,
  skill TEXT NOT NULL,
  tier INTEGER NOT NULL CHECK (tier BETWEEN 1 AND 3),
  experience TEXT NOT NULL,
  ai_usage TEXT NOT NULL CHECK (ai_usage IN ('none','partial','full')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','reviewing','approved','rejected')),
  reviewer_id TEXT, reviewer_name TEXT, reviewed_at INTEGER, reject_reason TEXT,
  role_state TEXT NOT NULL DEFAULT 'none' CHECK (role_state IN ('none','granted','failed')),
  role_error TEXT, role_attempts INTEGER NOT NULL DEFAULT 0, role_granted_at INTEGER,
  log_state TEXT NOT NULL DEFAULT 'none' CHECK (log_state IN ('none','posted','failed')),
  log_error TEXT, log_message_id TEXT,
  evidence_purged_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_sa_queue ON skill_applications (status, created_at, id);
CREATE INDEX idx_sa_user ON skill_applications (user_discord_id, created_at);
-- One live application per person, skill and tier. A rejected one doesn't block trying again.
CREATE UNIQUE INDEX uq_sa_active ON skill_applications (user_discord_id, skill, tier) WHERE status IN ('queued','reviewing','approved');

-- Work examples and proof of ownership. Private: only staff can open them, and the files are deleted once the decision is logged.
CREATE TABLE skill_application_examples (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES skill_applications(id),
  kind TEXT NOT NULL CHECK (kind IN ('image','link','youtube')),
  url TEXT, mime_type TEXT, size_bytes INTEGER, data BLOB,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_sae_app ON skill_application_examples (application_id);
CREATE TABLE skill_application_evidence (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES skill_applications(id),
  kind TEXT NOT NULL CHECK (kind IN ('image','link')),
  url TEXT, mime_type TEXT, size_bytes INTEGER, data BLOB,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_sav_app ON skill_application_evidence (application_id);

CREATE TABLE marketplace_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_discord_id TEXT NOT NULL,
  ref TEXT NOT NULL,                                      -- the listing or application this is about
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  dm_attempts INTEGER NOT NULL DEFAULT 0,
  dm_delivered_at INTEGER
);
CREATE INDEX idx_mn_user ON marketplace_notifications (user_discord_id, read_at);
CREATE INDEX idx_mn_dm ON marketplace_notifications (dm_delivered_at, dm_attempts, created_at);

CREATE TABLE marketplace_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','staff','system')),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX idx_mal_ref ON marketplace_audit_logs (ref, id);

CREATE TRIGGER marketplace_audit_no_update BEFORE UPDATE ON marketplace_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit trail cannot be changed.'); END;
CREATE TRIGGER marketplace_audit_no_delete BEFORE DELETE ON marketplace_audit_logs BEGIN SELECT RAISE(ABORT, 'The audit trail cannot be deleted.'); END;
-- Decisions are history: posts and applications are never deleted, and what was submitted never changes.
CREATE TRIGGER marketplace_posts_no_delete BEFORE DELETE ON marketplace_posts BEGIN SELECT RAISE(ABORT, 'Listings cannot be deleted.'); END;
CREATE TRIGGER marketplace_posts_fixed BEFORE UPDATE OF id, type, category, user_discord_id, title, description, amount_hundredths, payment_method, payment_type, created_at ON marketplace_posts BEGIN SELECT RAISE(ABORT, 'A submitted listing cannot be edited.'); END;
CREATE TRIGGER skill_applications_no_delete BEFORE DELETE ON skill_applications BEGIN SELECT RAISE(ABORT, 'Applications cannot be deleted.'); END;
CREATE TRIGGER skill_applications_fixed BEFORE UPDATE OF id, user_discord_id, skill, tier, experience, ai_usage, created_at ON skill_applications BEGIN SELECT RAISE(ABORT, 'A submitted application cannot be edited.'); END;
-- A decision, once made, stays made.
CREATE TRIGGER skill_applications_decided BEFORE UPDATE OF status ON skill_applications WHEN OLD.status IN ('approved','rejected') AND NEW.status != OLD.status BEGIN SELECT RAISE(ABORT, 'A decided application cannot change status.'); END;
