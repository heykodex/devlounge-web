/**
 * Every "may this person…?" question in the dashboard is answered here, from roles that were read live
 * from Discord for this request. Nothing in this file knows a role ID.
 */
import { PERMISSIONS as MARKET_PERMISSIONS } from '../../config/marketplace-roles.ts';
import { GLOBAL_VIEW_ROLES, ADMINISTRATOR_DEPARTMENT_MIN_RANK, ASSIGN_TASKS_MIN_RANK, APPROVE_MIN_RANK, MODERATION_RANKS } from '../../config/staff-permissions.ts';

export const RANK_VALUE = { TRIAL: 1, BASE: 2, SENIOR: 3, HEAD: 4 };
/** Dashboard department keys, the Discord department they come from, and what staff see. */
export const DEPARTMENTS = {
  moderator: { role: 'MODERATOR', name: 'Moderator' },
  event: { role: 'EVENT_ORGANIZER', name: 'Event Team' },
};

/** What the rest of the code works with: who, plus a rank per department. */
export function principalFrom(identity, { id, name, avatar }, settings = {}) {
  const ranks = {};
  for (const t of identity.titles) ranks[t.department] = RANK_VALUE[t.rank];
  return {
    id, name, avatar, access: new Set(identity.access ?? []), ranks,
    managementIds: settings.managementIds ?? [],
    globalView: settings.globalView ?? GLOBAL_VIEW_ROLES,
    adminMin: RANK_VALUE[settings.adminMin ?? ADMINISTRATOR_DEPARTMENT_MIN_RANK],
    assignMin: RANK_VALUE[settings.assignMin ?? ASSIGN_TASKS_MIN_RANK],
    approveMin: RANK_VALUE[settings.approveMin ?? APPROVE_MIN_RANK],
    moderationRanks: settings.moderationRanks ?? MODERATION_RANKS,
  };
}

export const rankIn = (p, dept) => p.ranks[DEPARTMENTS[dept].role] ?? 0;
export const isAdmin = p => p.access.has('ADMINISTRATOR') || (p.ranks.ADMINISTRATOR ?? 0) >= p.adminMin;
const hasGlobalView = p => p.globalView.some(k => p.access.has(k)) || isAdmin(p);

/** Pages of a department: members, and people with a global view role. */
export const canView = (p, dept) => rankIn(p, dept) >= 1 || hasGlobalView(p);
export const canAssign = (p, dept) => rankIn(p, dept) >= p.assignMin || isAdmin(p);
export const canApprove = (p, dept = 'event') => rankIn(p, dept) >= p.approveMin || isAdmin(p);
/** Doing the department's own work (proposing, drafting, logging), as opposed to viewing it. */
export const canWork = (p, dept) => rankIn(p, dept) >= 1 || isAdmin(p);
export const canSeePayments = p => isAdmin(p);

/**
 * Appeals. Moderators (Trial and up) work unclaimed tickets and their own claimed ones. Senior and Head Moderators,
 * Administrators and management see and manage every ticket, claimed or not. Global-view roles without a moderator
 * rank get no access: appeals hold members' private messages.
 */
export const appealsFull = p => p.managementIds.includes(p.id) || isAdmin(p) || rankIn(p, 'moderator') >= RANK_VALUE.SENIOR;
export const appealsAccess = p => appealsFull(p) || rankIn(p, 'moderator') >= 1;

/**
 * Support tickets: which teams handle each kind. Administrators, founders and management handle all of them, and are the only
 * ones who see partnerships and reports about staff. The support team is the one set with Clover's /staff command.
 */
export const TICKET_TEAMS = { help: ['support', 'moderator'], scam: ['scam', 'moderator'], report: ['moderator'], market: ['marketplace', 'moderator'], partner: [], staff: [] };
export const ticketsFull = p => p.managementIds.includes(p.id) || isAdmin(p) || p.access.has('EQUITY');
const TEAM_RANK = { support: p => p.ranks.SUPPORT ?? 0, moderator: p => p.ranks.MODERATOR ?? 0, scam: p => p.ranks.SCAM_ASSISTANCE ?? 0, marketplace: p => p.ranks.MARKETPLACE_STAFF ?? 0 };
/** 0 means no access. Seniors also see tickets that someone else took. */
export const ticketRank = (p, cat) => (ticketsFull(p) ? RANK_VALUE.HEAD : Math.max(0, ...TICKET_TEAMS[cat].map(t => TEAM_RANK[t](p))));
export const ticketsAccess = p => Object.keys(TICKET_TEAMS).some(cat => ticketRank(p, cat) > 0);
/** Teams with an announcements page. Their head writes them, and so do administrators, founders and management. */
export const ANNOUNCE_TEAMS = {
  moderator: { role: 'MODERATOR', name: 'Moderator' }, event: { role: 'EVENT_ORGANIZER', name: 'Event Team' },
  support: { role: 'SUPPORT', name: 'Support' }, marketplace: { role: 'MARKETPLACE_STAFF', name: 'Marketplace' },
};
const rankOnTeam = (p, team) => (Object.hasOwn(ANNOUNCE_TEAMS, team) ? p.ranks[ANNOUNCE_TEAMS[team].role] ?? 0 : null);
export const canAnnounce = (p, team) => rankOnTeam(p, team) !== null && (rankOnTeam(p, team) >= RANK_VALUE.HEAD || ticketsFull(p));
export const canReadAnnouncements = (p, team) => rankOnTeam(p, team) !== null && (rankOnTeam(p, team) >= 1 || hasGlobalView(p) || ticketsFull(p));

/** The names this person's activity is saved under, so new tickets can notify the right people. */
export const ticketTeams = p => [...Object.keys(TEAM_RANK).filter(t => TEAM_RANK[t](p) > 0), ...(ticketsFull(p) ? ['admin'] : [])];

/** The bot rank to act as for dashboard moderation commands, or null for view-only. */
export function moderationRank(p) {
  if (p.managementIds.includes(p.id)) return 'management';
  const rank = rankIn(p, 'moderator');
  const name = Object.keys(RANK_VALUE).find(k => RANK_VALUE[k] === rank);
  return name ? p.moderationRanks[name] ?? null : null;
}

/** What goes in the sidebar, already filtered to what this person may open. */
export function navFor(p) {
  const sections = [{ id: 'staff', title: 'DevLounge Staff', items: [
    { id: 'tasks', label: 'Assigned Tasks', href: '/' }, { id: 'documents', label: 'Documents', href: '/documents' }] }];
  const news = team => (canReadAnnouncements(p, team) ? [{ id: `news-${team}`, label: 'Announcements', href: `/team/${team}/announcements` }] : []);
  const support = [...(ticketsAccess(p) ? [{ id: 'tickets', label: 'Tickets', href: '/tickets' }] : []), ...news('support')];
  if (support.length) sections.push({ id: 'support', title: 'Support', items: support });
  const mod = [
    ...news('moderator'),
    { id: 'commands', label: 'Commands', href: '/mod/commands' }, { id: 'modlogs', label: 'Modlogs', href: '/mod/modlogs' },
    ...(appealsAccess(p) ? [{ id: 'appeals-ban', label: 'Ban Appeals', href: '/mod/appeals/ban' }, { id: 'appeals-mute', label: 'Mute Appeals', href: '/mod/appeals/mute' }, { id: 'appeals-warn', label: 'Warning Appeals', href: '/mod/appeals/warn' }] : []),
    canAssign(p, 'moderator') && { id: 'assign-moderator', label: 'Assign Tasks', href: '/mod/assign' }].filter(Boolean);
  const ev = [
    ...news('event'),
    { id: 'calendar', label: 'Event Calendar', href: '/event/calendar' }, { id: 'events', label: 'Events', href: '/event/events' },
    { id: 'qotds', label: 'QOTDs', href: '/event/qotds' }, { id: 'winners', label: 'Winner Log', href: '/event/winners' },
    { id: 'blog', label: 'Blog', href: '/event/blog' },
    canAssign(p, 'event') && { id: 'assign-event', label: 'Assign Tasks', href: '/event/assign' },
    canApprove(p, 'event') && { id: 'approval', label: 'Approval', href: '/event/approval' }].filter(Boolean);
  if (canView(p, 'moderator')) sections.push({ id: 'moderator', title: DEPARTMENTS.moderator.name, items: mod });
  if (canView(p, 'event')) sections.push({ id: 'event', title: DEPARTMENTS.event.name, items: ev });
  const mrank = p.ranks.MARKETPLACE_STAFF ?? 0, top = isAdmin(p) || p.managementIds.includes(p.id), mperm = MARKET_PERMISSIONS[['', 'TRIAL', 'BASE', 'SENIOR', 'HEAD'][mrank]];
  if (top || mperm) {
    const history = top || mperm.history;
    sections.push({ id: 'marketplace', title: 'Marketplace', items: [
      ...news('marketplace'),
      { id: 'm-lfd', label: 'LFD Posts', href: '/market/lfd' }, { id: 'm-fh', label: 'FH Posts', href: '/market/fh' }, { id: 'm-skills', label: 'Skill Applications', href: '/market/skills' },
      ...(history ? [{ id: 'm-history', label: 'Review History', href: '/market/history' }, { id: 'm-reports', label: 'Reports', href: '/market/reports' }] : [])] });
  }
  return sections;
}

/** Departments whose tasks this person can assign, for the task form. */
export const assignableDepartments = p => Object.keys(DEPARTMENTS).filter(d => canAssign(p, d));
