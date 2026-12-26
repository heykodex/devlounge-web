// Each department's Discord role IDs, one per employment rank. Leave out ranks a department doesn't have.
// Anything that is not a numeric ID is ignored. This is the only place these IDs live.
//
// The order of departments here is the order they are listed in the welcome message.
export const DEPARTMENT_ROLES = {
  MODERATOR: {
    TRIAL: "1584110805744488569",
    BASE: "1286650732899991552",
    SENIOR: "1335377559227072552",
    HEAD: "1357087238105731287",
  },
  EVENT_ORGANIZER: {
    TRIAL: "1584110983700283402",
    BASE: "1286190434263240764",
    SENIOR: "1584109480042430576",
    HEAD: "1357087238105731287",
  },
  // Full Support members come from the DevLounge bot's /staff command. A role ID here works too.
  SUPPORT: {
    TRIAL: "1586201648106315828",
    BASE: "CONFIGURE_ROLE_ID",
    SENIOR: "CONFIGURE_ROLE_ID",
    HEAD: "CONFIGURE_ROLE_ID",
  },
  // The DevLounge bot's /staff command can add people here too.
  MARKETPLACE_STAFF: {
    TRIAL: "1586356720559591544",
    BASE: "1224752299684008036",
    SENIOR: "CONFIGURE_ROLE_ID",
    HEAD: "1586356986881114183", // Marketplace Leader
  },
  SCAM_ASSISTANCE: {
    TRIAL: "CONFIGURE_ROLE_ID",
    BASE: "CONFIGURE_ROLE_ID",
    SENIOR: "CONFIGURE_ROLE_ID",
    HEAD: "CONFIGURE_ROLE_ID",
  },
  ADMINISTRATOR: {
    TRIAL: "CONFIGURE_ROLE_ID",
    BASE: "CONFIGURE_ROLE_ID",
    SENIOR: "CONFIGURE_ROLE_ID",
    HEAD: "1162970194495414335",
  },
  CO_FOUNDER: {
    BASE: "1284669920138887198",
  },
} as const;

// How each department is named in the welcome message.
export const DEPARTMENT_DISPLAY_NAMES = {
  MODERATOR: "Moderator",
  EVENT_ORGANIZER: "Event Team",
  SUPPORT: "Support",
  MARKETPLACE_STAFF: "Marketplace Staff",
  SCAM_ASSISTANCE: "Scam Assistance",
  ADMINISTRATOR: "Administrator",
  CO_FOUNDER: "Founder",
} as const;
