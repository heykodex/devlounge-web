// Each department's Discord role IDs, one per employment rank. Leave out ranks a department doesn't have.
// Anything that is not a numeric ID is ignored. This is the only place these IDs live.
//
// The order of departments here is the order they are listed in the welcome message.
export const DEPARTMENT_ROLES = {
  MODERATOR: {
    TRIAL: "CONFIGURE_ROLE_ID",
    BASE: "CONFIGURE_ROLE_ID",
    SENIOR: "CONFIGURE_ROLE_ID",
    HEAD: "CONFIGURE_ROLE_ID",
  },
  EVENT_ORGANIZER: {
    TRIAL: "CONFIGURE_ROLE_ID",
    BASE: "CONFIGURE_ROLE_ID",
    SENIOR: "CONFIGURE_ROLE_ID",
    HEAD: "CONFIGURE_ROLE_ID",
  },
  MARKETPLACE_STAFF: {
    TRIAL: "CONFIGURE_ROLE_ID",
    BASE: "CONFIGURE_ROLE_ID",
    SENIOR: "CONFIGURE_ROLE_ID",
    HEAD: "CONFIGURE_ROLE_ID",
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
    HEAD: "CONFIGURE_ROLE_ID",
  },
  CO_FOUNDER: {
    BASE: "CONFIGURE_ROLE_ID",
  },
} as const;

// How each department is named in the welcome message.
export const DEPARTMENT_DISPLAY_NAMES = {
  MODERATOR: "Moderator",
  EVENT_ORGANIZER: "Event Team",
  MARKETPLACE_STAFF: "Marketplace Staff",
  SCAM_ASSISTANCE: "Scam Assistance",
  ADMINISTRATOR: "Administrator",
  CO_FOUNDER: "Co-founder",
} as const;
