// Discord roles that let someone into staff.devlounge.cc.
//
// Fill in the real role IDs (Discord: Server Settings > Roles > right-click a role > Copy Role ID).
// Anything that is not a numeric ID is ignored, so entries you haven't filled in yet grant nobody access.
// This is the only place these IDs live.
export const STAFF_ACCESS_ROLES = {
  BASE_STAFF: "1286642122560114791",
  SENIOR_STAFF: "1584109393069211698",
  INTERN: "1286641823682396182",
  // Also makes someone the head of each team they have a role in (config/department-roles.ts), except as a trial.
  DEPARTMENT_HEAD: "1583586457682186361",
  ADMINISTRATOR: "1162970194495414335",
  EQUITY: "1284669920138887198",
} as const;
