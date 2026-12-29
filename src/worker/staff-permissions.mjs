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
export function principalFrom(identity, { id, name, avatar, roles = [] }, settings = {}) {
  const ranks = {};
  for (const t of identity.titles) ranks[t.department] = RANK_VALUE[t.rank];
  return {
    id, name, avatar, roles, access: new Set(identity.access ?? []), ranks,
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

/** Accounts held at verification: moderators see them, and everyone above a trial decides. */
export const canReviewVerification = appealsAccess;
export const canDecideVerification = p => appealsFull(p) || rankIn(p, 'moderator') >= RANK_VALUE.BASE;

/**
 * Support tickets: which teams handle each kind. Administrators, founders and management handle all of them, and are the only
 * ones who see partnerships and reports about staff. The support team is the one set with the DevLounge bot's /staff command.
 */
export const TICKET_TEAMS = { help: ['support', 'moderator'], scam: ['scam', 'moderator'], report: ['moderator'], market: ['marketplace', 'moderator'], partner: [], staff: [] };
export const ticketsFull = p => p.managementIds.includes(p.id) || isAdmin(p) || p.access.has('EQUITY');
const TEAM_RANK = { support: p => p.ranks.SUPPORT ?? 0, moderator: p => p.ranks.MODERATOR ?? 0, scam: p => p.ranks.SCAM_ASSISTANCE ?? 0, marketplace: p => p.ranks.MARKETPLACE_STAFF ?? 0 };
/** 0 means no access. Seniors also see tickets that someone else took. */
export const ticketRank = (p, cat) => (ticketsFull(p) ? RANK_VALUE.HEAD : Math.max(0, ...TICKET_TEAMS[cat].map(t => TEAM_RANK[t](p))));
export const ticketsAccess = p => Object.keys(TICKET_TEAMS).some(cat => ticketRank(p, cat) > 0);
/**
 * Rooms: where a group has its announcements and its chat. Every team has one for staff and one for its trials, and Training is
 * for all trials together. Trials only get the trial rooms. A team's staff can also read and write in its trial room.
 */
const TEAMS = { moderator: ['MODERATOR', 'Moderator'], event: ['EVENT_ORGANIZER', 'Event Team'], support: ['SUPPORT', 'Support'], marketplace: ['MARKETPLACE_STAFF', 'Marketplace'] };
export const ROOMS = {
  training: { name: 'Training', team: null, role: null, trial: true },
  ...Object.fromEntries(Object.entries(TEAMS).flatMap(([team, [role, name]]) => [
    [team, { name, team, role, trial: false }], [`${team}-trial`, { name: `${name} trials`, team, role, trial: true }]])),
};
export const roomOf = id => (Object.hasOwn(ROOMS, id) ? ROOMS[id] : null);
const teamRanks = p => Object.values(TEAMS).map(([role]) => p.ranks[role] ?? 0);
const isTrial = p => p.access.has('INTERN') || teamRanks(p).includes(1);
/** Has a place in this room because of their own rank, not because they may look at everything. */
function belongs(p, room) {
  if (!room.team) return isTrial(p) || teamRanks(p).some(r => r >= RANK_VALUE.SENIOR) || p.access.has('DEPARTMENT_HEAD');
  return (p.ranks[room.role] ?? 0) >= (room.trial ? RANK_VALUE.TRIAL : RANK_VALUE.BASE);
}
export const canTalk = (p, id) => { const room = roomOf(id); return !!room && (belongs(p, room) || ticketsFull(p)); };
export const canReadRoom = (p, id) => { const room = roomOf(id); return !!room && (belongs(p, room) || hasGlobalView(p) || ticketsFull(p)); };
/** Department Heads announce to their own team and its trials. For Training, any of them can. */
export const canAnnounce = (p, id) => {
  const room = roomOf(id);
  return !!room && (ticketsFull(p) || (room.team ? p.ranks[room.role] ?? 0 : Math.max(p.access.has('DEPARTMENT_HEAD') ? 4 : 0, ...teamRanks(p))) >= RANK_VALUE.HEAD);
};
/** The rooms whose announcements this person is notified about: who each one is meant for. */
export const memberRooms = p => Object.entries(ROOMS).filter(([, r]) => (!r.team ? isTrial(p) : r.trial ? p.ranks[r.role] === RANK_VALUE.TRIAL : belongs(p, r))).map(([id]) => `room:${id}`);

/**
 * Documents: who each one can be for. A team's own people read theirs (trials too), and so does anyone who can open every team's pages.
 * A team's head writes for that team. Administrators, founders and management write for every team, and only they write for all staff.
 */
export const DOCUMENT_AUDIENCES = {
  all: { name: 'All staff', role: null },
  ...Object.fromEntries(Object.entries(TEAMS).map(([team, [role, name]]) => [team, { name, role }])),
  scam: { name: 'Scam Assistance', role: 'SCAM_ASSISTANCE' },
};
const documentRank = (p, id) => p.ranks[DOCUMENT_AUDIENCES[id].role] ?? 0;
export const canReadDocuments = (p, id) => id === 'all' || documentRank(p, id) >= RANK_VALUE.TRIAL || hasGlobalView(p) || ticketsFull(p);
export const canWriteDocuments = (p, id) => ticketsFull(p) || (id !== 'all' && documentRank(p, id) >= RANK_VALUE.HEAD);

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
  /** A team's announcements and chat. Staff get the trial ones as a tab on the same page. */
  const rooms = team => {
    const id = [team, `${team}-trial`].find(r => canReadRoom(p, r)), label = id === team ? '' : 'Trial ';
    return id ? [{ id: `news-${team}`, label: `${label}Announcements`, href: `/team/${id}/announcements` }, { id: `chat-${team}`, label: `${label}Chat`, href: `/team/${id}/chat` }] : [];
  };
  if (canReadRoom(p, 'training')) sections.push({ id: 'training', title: 'Training', items: [
    { id: 'news-training', label: 'Announcements', href: '/team/training/announcements' }, { id: 'chat-training', label: 'Chat', href: '/team/training/chat' }] });
  const support = [...(ticketsAccess(p) ? [{ id: 'tickets', label: 'Tickets', href: '/tickets' }] : []), ...rooms('support')];
  if (support.length) sections.push({ id: 'support', title: 'Support', items: support });
  const mod = [
    ...rooms('moderator'),
    { id: 'commands', label: 'Commands', href: '/mod/commands' }, { id: 'modlogs', label: 'Modlogs', href: '/mod/modlogs' },
    ...(canReviewVerification(p) ? [{ id: 'verification', label: 'Verification', href: '/mod/verification' }] : []),
    ...(appealsAccess(p) ? [{ id: 'appeals-ban', label: 'Ban Appeals', href: '/mod/appeals/ban' }, { id: 'appeals-mute', label: 'Mute Appeals', href: '/mod/appeals/mute' }, { id: 'appeals-warn', label: 'Warning Appeals', href: '/mod/appeals/warn' }] : []),
    canAssign(p, 'moderator') && { id: 'assign-moderator', label: 'Assign Tasks', href: '/mod/assign' }].filter(Boolean);
  const ev = [
    ...rooms('event'),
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
      ...rooms('marketplace'),
      { id: 'm-lfd', label: 'LFD Posts', href: '/market/lfd' }, { id: 'm-fh', label: 'FH Posts', href: '/market/fh' }, { id: 'm-skills', label: 'Skill Applications', href: '/market/skills' }, { id: 'm-portfolios', label: 'Portfolios', href: '/market/portfolios' },
      ...(history ? [{ id: 'm-history', label: 'Review History', href: '/market/history' }, { id: 'm-reports', label: 'Reports', href: '/market/reports' }] : [])] });
  }
  return sections;
}

/** Departments whose tasks this person can assign, for the task form. */
export const assignableDepartments = p => Object.keys(DEPARTMENTS).filter(d => canAssign(p, d));
