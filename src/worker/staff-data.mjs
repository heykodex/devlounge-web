/** Shared plumbing for every dashboard feature: audit entries, notifications, the staff directory. */
import { DEPARTMENTS, rankIn, principalFrom, isAdmin, ticketTeams, memberRooms } from './staff-permissions.mjs';
import { resolveStaff } from './staff-identity.mjs';

/** A value is bound as a parameter, unless it is { sql } (an expression, used for ids created earlier in the same batch). */
const bind = x => (x && typeof x === 'object' && 'sql' in x ? [x.sql, []] : ['?', [x]]);
/** The id of the row an earlier statement of the same batch inserted into `table`. */
export const lastId = table => ({ sql: `(SELECT seq FROM sqlite_sequence WHERE name='${table}')` });
export const withId = (prefix, id) => ({ sql: `'${prefix}' || ${id.sql}` });

/** Statements for ctx.db.batch, so an action and its audit entry succeed or fail together. */
export function auditStmt(actor, action, targetType, targetId, previous, next, now) {
  const [t, ta] = bind(typeof targetId === 'object' && targetId && 'sql' in targetId ? targetId : String(targetId));
  return [`INSERT INTO staff_audit_logs (actor_id, actor_name, action, target_type, target_id, previous, new, at) VALUES (?,?,?,?,${t},?,?,?)`,
    [actor.id, actor.name, action, targetType, ...ta, previous == null ? null : JSON.stringify(previous), next == null ? null : JSON.stringify(next), now]];
}

/** The same event never notifies the same person twice: dedupeKey is unique. */
export function notifyStmt(userId, kind, title, body, link, dedupeKey, now) {
  const [l, la] = bind(link), [d, da] = bind(dedupeKey);
  return [`INSERT OR IGNORE INTO staff_notifications (user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,${l},${d},?)`,
    [userId, kind, title, body, ...la, ...da, now]];
}

/** The teams someone was put in with the DevLounge bot's /staff command, directly or through a role. */
export const teamsOf = async (ctx, userId, roleIds = []) => (await ctx.db.all(
  "SELECT DISTINCT team FROM staff_teams WHERE (subject_type='user' AND subject_id=?) OR (subject_type='role' AND subject_id IN (SELECT value FROM json_each(?)))",
  [userId, JSON.stringify(roleIds)])).map(r => r.team);

/** Records the visit and says whether the welcome screen is due. */
export async function touchActivity(ctx, p, hours) {
  const now = ctx.now();
  const row = await ctx.db.one('SELECT last_seen_at FROM staff_activity WHERE user_id=?', [p.id]);
  const welcome = !row || now - row.last_seen_at >= hours * 3600;
  const departments = JSON.stringify([...new Set([...Object.keys(DEPARTMENTS).filter(d => rankIn(p, d) > 0), ...(Number(p.ranks?.MARKETPLACE_STAFF) > 0 || isAdmin(p) ? ['marketplace'] : []), ...ticketTeams(p), ...memberRooms(p)])]);
  await ctx.db.exec(
    `INSERT INTO staff_activity (user_id, name, avatar, departments, first_seen_at, last_seen_at, last_welcome_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET name=excluded.name, avatar=excluded.avatar, departments=excluded.departments, last_seen_at=excluded.last_seen_at,
       last_welcome_at=CASE WHEN ? THEN excluded.last_seen_at ELSE last_welcome_at END`,
    [p.id, p.name, p.avatar, departments, now, now, welcome ? now : null, welcome ? 1 : 0]);
  return welcome;
}

export const unreadCount = async (ctx, userId) => Number((await ctx.db.one('SELECT COUNT(*) n FROM staff_notifications WHERE user_id=? AND read_at IS NULL', [userId])).n);

/** People who have opened the portal and belong to a department. Pickers only: assigning re-checks Discord. */
export async function directory(ctx, department) {
  const rows = await ctx.db.all('SELECT user_id, name, avatar, departments FROM staff_activity ORDER BY name COLLATE NOCASE', []);
  return rows.filter(r => { try { return JSON.parse(r.departments).includes(department); } catch { return false; } });
}

/** Is this person in this department right now, according to Discord? Returns their display name, or null. */
export async function memberOf(ctx, userId, dept) {
  if (!/^\d{17,20}$/.test(userId ?? '')) return null;
  const member = await ctx.discord.getMember(ctx.config.guildId, userId);
  const identity = member && resolveStaff(member.roles ?? [], ctx.staff);
  if (!identity?.authorized || rankIn(principalFrom(identity, { id: userId }), dept) < 1) return null;
  return (await ctx.db.one('SELECT name FROM staff_activity WHERE user_id=?', [userId]))?.name ?? member.user?.global_name ?? member.user?.username ?? userId;
}

export const today = ctx => new Date(ctx.now() * 1000).toISOString().slice(0, 10);
