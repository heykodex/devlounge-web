// Discord roles that let someone into staff.devlounge.cc.
//
// Fill in the real role IDs (Discord: Server Settings > Roles > right-click a role > Copy Role ID).
// Anything that is not a numeric ID is ignored, so entries you haven't filled in yet grant nobody access.
// This is the only place these IDs live.
export const STAFF_ACCESS_ROLES = {
  BASE_STAFF: "CONFIGURE_ROLE_ID",
  SENIOR_STAFF: "CONFIGURE_ROLE_ID",
  INTERN: "CONFIGURE_ROLE_ID",
  DEPARTMENT_HEAD: "CONFIGURE_ROLE_ID",
  ADMINISTRATOR: "CONFIGURE_ROLE_ID",
  EQUITY: "CONFIGURE_ROLE_ID",
} as const;
