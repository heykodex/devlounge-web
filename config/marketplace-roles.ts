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
  { slug: "gfx-maker", label: "GFX Maker", role: "GFX Maker" },
] as const;

export const TIERS = ["Starter", "Evolving", "Master"] as const;

/** One Discord role per skill and tier: 21 separate roles. Paste each role's own ID. */
export const SKILL_ROLES = {
  "scripter": {
    STARTER: "1586365474546122752", // Starter Scripter
    EVOLVING: "1586365871641862144", // Evolving Scripter
    MASTER: "1586365906706104320", // Master Scripter
  },
  "ui": {
    STARTER: "1586383281081810954", // Starter UI Designer
    EVOLVING: "1586383343581274215", // Evolving UI Designer
    MASTER: "1586383259321770065", // Master UI Designer
  },
  "vfx": {
    STARTER: "1586383454533197865", // Starter VFX Designer
    EVOLVING: "1586383491086549173", // Evolving VFX Designer
    MASTER: "1586383415631024138", // Master VFX Designer
  },
  "sfx": {
    STARTER: "1586383577799594034", // Starter SFX Designer
    EVOLVING: "1586383622787567770", // Evolving SFX Designer
    MASTER: "1586383539400745111", // Master SFX Designer
  },
  "modeler": {
    STARTER: "1586383696519499899", // Starter Modeler
    EVOLVING: "1586383729251582133", // Evolving Modeler
    MASTER: "1586383653460643891", // Master Modeler
  },
  "programmer": {
    STARTER: "1586383822964920524", // Starter Programmer
    EVOLVING: "1586383876761067601", // Evolving Programmer
    MASTER: "1586383761132752896", // Master Programmer
  },
  "gfx-maker": {
    STARTER: "1586383988900102396", // Starter GFX Maker
    EVOLVING: "1586384028255256606", // Evolving GFX Maker
    MASTER: "1586383930238701608", // Master GFX Maker
  },
} as const;

/**
 * Badges shown on every For Hire listing by someone who holds the role. Checked when the listing is submitted and again when
 * it is published. `label` is exactly what is shown.
 */
export const BADGE_ROLES = {
  VERIFIED_DEVELOPER: { role: "1334299519751295108", label: "Verified Developer" }, // the "Verified Developer" role
  TRUSTED_DEVELOPER: { role: "CONFIGURE_ROLE_ID", label: "Trusted Developer" }, // the "Trusted Developer" role
  FAMOUS_DEVELOPER: { role: "CONFIGURE_ROLE_ID", label: "Contributed to 5M+ Visits" }, // the "Famous Developer" role
} as const;

/**
 * Where approved listings are posted. Text and forum channels both work. Every line is its own channel: today all LFD categories
 * share one channel and all FH categories share another, so to split one out, paste that category's own channel ID on its line.
 */
export const LISTING_CHANNELS = {
  LFD: {
    "scripter": "1586270243989495919", // #lfd-scripter
    "ui": "1586357936035463319", // #lfd-ui
    "vfx": "1586358064813047808", // #lfd-vfx
    "sfx": "1586358064813047808", // #lfd-sfx
    "modeler": "1586358213765234779", // #lfd-modeler
    "programmer": "1586358064813047808", // #looking-for-other
    "gfx-maker": "1586358064813047808", // #lfd-gfx-maker
  },
  FH: {
    "scripter": "1586361318011699331", // #fh-scripter
    "ui": "1586362628672851989", // #fh-ui
    "vfx": "1586364107429515455", // #fh-vfx
    "sfx": "1586364107429515455", // #fh-sfx
    "modeler": "1586362683538804796", // #fh-modeler
    "programmer": "1586364107429515455", // #other-for-hire
    "gfx-maker": "1586364107429515455", // #fh-gfx-maker
  },
} as const;

/** #posting-logs: a record of every skill decision. Evidence is deleted only after the record is posted. */
export const POSTING_LOGS_CHANNEL_ID = "1586357429787037788";
/** Optional: where Marketplace Staff are told about new submissions and reports. */
export const MARKETPLACE_STAFF_CHANNEL_ID = "1586365015534076031";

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
