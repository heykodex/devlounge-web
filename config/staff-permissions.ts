// What staff can see and do in the dashboard. No Discord role IDs live here: roles are mapped to people in
// staff-roles.ts and department-roles.ts, and this file only says what each kind of role is allowed to do.
//
// Ranks, lowest to highest: TRIAL, BASE, SENIOR, HEAD. A higher rank can do everything a lower one can.

// Access roles (keys of STAFF_ACCESS_ROLES) that can open every department's pages, read-only unless
// another rule below also applies to them. Remove a key to take that view away.
export const GLOBAL_VIEW_ROLES = ["ADMINISTRATOR", "DEPARTMENT_HEAD", "EQUITY"] as const;

// Who counts as an Administrator: anyone with the ADMINISTRATOR access role, plus anyone holding this
// rank or higher in the Administrator department (Trial administrators don't count).
export const ADMINISTRATOR_DEPARTMENT_MIN_RANK = "BASE";

// Lowest rank in a department that can assign tasks and approve that department's submissions.
export const ASSIGN_TASKS_MIN_RANK = "SENIOR";
export const APPROVE_MIN_RANK = "SENIOR";

// Lowest rank in the Moderator department that may issue each kind of action from the dashboard.
// These follow the same rules as the Discord slash commands.
export const MODERATION_RANKS = { TRIAL: "moderator", BASE: "moderator", SENIOR: "senior", HEAD: "head" } as const;

// Hours away from the portal before the "Welcome Back" screen shows again. Can be overridden
// per deployment with the STAFF_WELCOME_HOURS variable.
export const WELCOME_AFTER_HOURS = 4.5;
