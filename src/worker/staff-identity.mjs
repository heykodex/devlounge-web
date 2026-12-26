/** Works out who counts as staff, and each person's highest rank in every department. */
import { STAFF_ACCESS_ROLES } from '../../config/staff-roles.ts';
import { ANNOUNCEMENT_CHANNELS } from '../../config/announcements.ts';
import { DEPARTMENT_ROLES, DEPARTMENT_DISPLAY_NAMES } from '../../config/department-roles.ts';

export const defaultStaffConfig = { access: STAFF_ACCESS_ROLES, departments: DEPARTMENT_ROLES, names: DEPARTMENT_DISPLAY_NAMES, channels: ANNOUNCEMENT_CHANNELS };

/** Highest first. */
export const RANK_ORDER = ['HEAD', 'SENIOR', 'BASE', 'TRIAL'];
const PREFIX = { HEAD: 'Head ', SENIOR: 'Senior ', BASE: '', TRIAL: 'Trial ' };

/** Teams a Department Head runs when they are also a full member of them. Never Administrator: that would hand out full access. */
const LED_BY_DEPARTMENT_HEAD = new Set(['MODERATOR', 'EVENT_ORGANIZER', 'MARKETPLACE_STAFF', 'SCAM_ASSISTANCE', 'SUPPORT']);

/** Departments that /staff can put someone in, by the name it saves. */
export const COMMAND_TEAMS = { SUPPORT: 'support', MARKETPLACE_STAFF: 'marketplace' };

const isRoleId = value => typeof value === 'string' && /^\d{5,25}$/.test(value);
const titleCase = key => key.toLowerCase().split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');

/** False while every access role is still a placeholder. */
export const hasAccessRoles = config => Object.values(config.access).some(isRoleId);

/**
 * `roleIds` come from Discord, fetched server-side. Departments are resolved independently,
 * each to its single highest rank, and listed in config order. The Department Head role makes someone the head of every
 * team they are in, unless they are only a trial there. `teams` are the ones set with the DevLounge bot's /staff command: that is how
 * full members join Support, and another way to join Marketplace Staff.
 */
export function resolveStaff(roleIds, config = defaultStaffConfig, teams = []) {
  const held = new Set(roleIds ?? []);
  const access = Object.entries(config.access).filter(([, id]) => isRoleId(id) && held.has(id)).map(([key]) => key);
  if (!access.length) return { authorized: false, titles: [], access: [] };
  const titles = [];
  const departments = Object.entries(config.departments);
  if (!config.departments.SUPPORT) departments.push(['SUPPORT', {}]);
  for (const [department, ranks] of departments) {
    let own = RANK_ORDER.find(r => isRoleId(ranks[r]) && held.has(ranks[r]));
    if (teams.includes(COMMAND_TEAMS[department]) && (!own || own === 'TRIAL')) own = 'BASE';
    const leads = own && own !== 'TRIAL' && access.includes('DEPARTMENT_HEAD') && LED_BY_DEPARTMENT_HEAD.has(department);
    const rank = leads ? 'HEAD' : own;
    if (rank) titles.push({ department, rank, label: PREFIX[rank] + (config.names[department] ?? titleCase(department)) });
  }
  return { authorized: true, titles, access };
}

/** "A", "A and B", "A, B and C". */
export const joinNatural = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
