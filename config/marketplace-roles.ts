// Marketplace configuration: skill roles, listing channels and the posting log. This is the only place these IDs live.
// Replace each CONFIGURE_* placeholder with the real Discord ID (right-click, Copy ID). Anything that is not a numeric ID
// is treated as "not set up yet": that skill can't be granted, that channel can't be posted to, and the dashboard says so.
//
// The Marketplace Staff role IDs are in config/department-roles.ts (MARKETPLACE_STAFF), next to the other departments.

/** The seven categories. `slug` is used in URLs and channel names, `label` is what people read, `role` names the skill roles. */
export const SKILLS = [
  { slug: "scripter", label: "Scripter", role: "Scripter" },
  { slug: "ui", label: "UI Designer", role: "UI" },
  { slug: "vfx", label: "VFX Designer", role: "VFX Designer" },
  { slug: "sfx", label: "SFX Designer", role: "SFX Designer" },
  { slug: "modeler", label: "Modeler", role: "Modeler" },
  { slug: "programmer", label: "Programmer", role: "Programmer" },
  { slug: "ugc-maker", label: "UGC Maker", role: "UGC Maker" },
] as const;

export const TIERS = ["Starter", "Evolving", "Master"] as const;

const tiers = () => ({ STARTER: "CONFIGURE_ROLE_ID", EVOLVING: "CONFIGURE_ROLE_ID", MASTER: "CONFIGURE_ROLE_ID" });

/** One Discord role per skill and tier. */
export const SKILL_ROLES = {
  scripter: tiers(),
  ui: tiers(),
  vfx: tiers(),
  sfx: tiers(),
  modeler: tiers(),
  programmer: tiers(),
  "ugc-maker": tiers(),
} as const;

const channels = () => ({
  scripter: "CONFIGURE_CHANNEL_ID",
  ui: "CONFIGURE_CHANNEL_ID",
  vfx: "CONFIGURE_CHANNEL_ID",
  sfx: "CONFIGURE_CHANNEL_ID",
  modeler: "CONFIGURE_CHANNEL_ID",
  programmer: "CONFIGURE_CHANNEL_ID",
  "ugc-maker": "CONFIGURE_CHANNEL_ID",
});

/**
 * Badges shown on every For Hire listing by someone who holds the role. Checked when the listing is submitted and again when
 * it is published. `label` is exactly what is shown.
 */
export const BADGE_ROLES = {
  TRUSTED_DEVELOPER: { role: "CONFIGURE_ROLE_ID", label: "Trusted Developer" },
  FAMOUS_DEVELOPER: { role: "CONFIGURE_ROLE_ID", label: "Contributed to 5M+ Visits" },
} as const;

/** Where approved listings are posted: #lfd-scripter, #fh-ui, and so on. */
export const LISTING_CHANNELS = { LFD: channels(), FH: channels() } as const;

/** #posting-logs: a record of every skill decision. Evidence is deleted only after the record is posted. */
export const POSTING_LOGS_CHANNEL_ID = "CONFIGURE_CHANNEL_ID";
/** Optional: where Marketplace Staff are told about new submissions and reports. */
export const MARKETPLACE_STAFF_CHANNEL_ID = "CONFIGURE_CHANNEL_ID";

/**
 * What each Marketplace Staff rank may do. Administrators and management can do everything.
 *  skillTiers: which tiers of skill application they may approve or reject (1 Starter, 2 Evolving, 3 Master)
 *  history:    see Review History and Reports
 *  remove:     remove a published listing
 *  all:        see who is reviewing what, take over and reassign submissions, retry failed Discord roles and logs
 */
export const PERMISSIONS = {
  TRIAL: { listings: true, skillTiers: [1], history: false, remove: false, all: false },
  BASE: { listings: true, skillTiers: [1, 2, 3], history: true, remove: true, all: false },
  SENIOR: { listings: true, skillTiers: [1, 2, 3], history: true, remove: true, all: true },
  HEAD: { listings: true, skillTiers: [1, 2, 3], history: true, remove: true, all: true },
} as const;
