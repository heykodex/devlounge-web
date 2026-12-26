/**
 * Staff notifications that leave the portal: Discord DMs and push notifications. Every one is a row in staff_notifications first.
 * The first few go out right away and the rest every minute, because one run may only make 50 requests.
 */
import { memberRooms, principalFrom, roomOf, canTalk } from './staff-permissions.mjs';
import { resolveStaff, COMMAND_TEAMS } from './staff-identity.mjs';
import { teamsOf } from './staff-data.mjs';

const TOGETHER = 5, GIVE_UP = 3600, UNSEEN = 20, NEW = 300, DAY = 86400; // Google calls a device expired for its first seconds, so a NEW one gets another try.
// sent at once, seconds until something unsent is too old, and seconds someone has to see a ping in the chat before they get a DM

// --- Direct messages ---------------------------------------------------------------------------------------------
/** Is this still theirs to read? Lists come from their last visit, and they may have left the team since. */
export async function stillIn(ctx, userId, room, chat = false) {
  const member = roomOf(room) && await ctx.discord.getMember(ctx.config.guildId, userId);
  if (!member) return false;
  const identity = resolveStaff(member.roles ?? [], ctx.staff, Object.values(COMMAND_TEAMS).includes(roomOf(room).team) ? await teamsOf(ctx, userId, member.roles) : []);
  if (!identity.authorized) return false;
  const p = principalFrom(identity, { id: userId }, { managementIds: ctx.config.managementUserIds });
  return chat ? canTalk(p, room) : memberRooms(p).includes(`room:${room}`);
}

async function sendDms(ctx, limit) {
  const now = ctx.now();
  // Marked as delivered before it is sent, so two runs at once never message someone twice.
  const { rows } = await ctx.db.exec(`UPDATE staff_notifications SET delivered_discord_at=? WHERE id IN (SELECT id FROM staff_notifications
    WHERE kind IN ('announcement-dm','chat-dm') AND delivered_discord_at IS NULL AND created_at>? AND (kind='announcement-dm' OR (read_at IS NULL AND created_at<=?)) ORDER BY id LIMIT ?) RETURNING id, user_id, kind, title, body, link`, [now, now - GIVE_UP, now - UNSEEN, limit]);
  const again = [];
  await inGroups(rows, async n => {
    const chat = n.kind === 'chat-dm';
    try {
      if (!(await stillIn(ctx, n.user_id, n.link.match(/^\/team\/([a-z-]+)\//)?.[1], chat))) return;
      await ctx.discord.dm(n.user_id, {
        embeds: [{ title: n.title.slice(0, 256), description: n.body, color: 0x0a9bff, footer: { text: chat ? 'Staff chat. You can mute these in the staff portal.' : 'DevLounge staff announcement' } }],
        components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Open it', url: `${ctx.config.staffUrl}${n.link}` }] }], allowed_mentions: { parse: [] },
      });
    } catch (e) {
      console.error('staff DM', n.id, e.message);
      if (e.status === 429 || e.status >= 500 || !e.status) again.push(n.id); // Discord had a problem. Closed DMs are final.
    }
  });
  if (again.length) await ctx.db.exec('UPDATE staff_notifications SET delivered_discord_at=NULL WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(again)]);
}
async function inGroups(items, work) { for (let i = 0; i < items.length; i += TOGETHER) await Promise.all(items.slice(i, i + TOGETHER).map(work)); }

// --- Push notifications ------------------------------------------------------------------------------------------
/** The push services of Chrome, Edge, Firefox and Safari. Nothing else is ever called. */
const SERVICES = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
export function validEndpoint(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.port && !u.username && u.href.length <= 1000 && SERVICES.test(u.hostname) ? u.href : null; } catch { return null; }
}
/** Which of someone's notifications they want as a push. `n` is staff_notifications and `f` staff_notify_prefs. */
const WANTED = `(COALESCE(f.push,'important')='all' OR (COALESCE(f.push,'important')='important' AND n.kind IN ('announcement','announcement-dm','chat','chat-dm')))`;

const b64 = data => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
/** The key pair that signs push messages. Made once, the first time someone needs it. */
async function pushKey(ctx) {
  const read = async () => { const r = await ctx.db.one("SELECT value FROM app_keys WHERE name='push'"); return r && JSON.parse(r.value); };
  const have = await read();
  if (have) return have;
  const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const value = { publicKey: b64(await crypto.subtle.exportKey('raw', pair.publicKey)), privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey) };
  await ctx.db.exec("INSERT OR IGNORE INTO app_keys VALUES ('push',?)", [JSON.stringify(value)]);
  return read(); // two at once: the first one counts
}
export const publicKey = async ctx => (await pushKey(ctx)).publicKey;

/**
 * Wakes up the devices that have something new. The push itself is empty: the device then asks the portal what it is, signed in
 * as its owner, so what a notification says never passes through Google, Apple or Mozilla.
 */
async function sendPushes(ctx, limit) {
  const now = ctx.now();
  const rows = await ctx.db.all(`SELECT d.id, d.endpoint, d.pushed_id, d.created_at, MAX(n.id) top FROM staff_push_devices d JOIN staff_notifications n ON n.user_id=d.user_id AND n.read_at IS NULL AND n.created_at>?
    LEFT JOIN staff_notify_prefs f ON f.user_id=d.user_id WHERE n.id>d.pushed_id AND ${WANTED}
    AND EXISTS (SELECT 1 FROM staff_sessions s JOIN users u ON u.id=s.user_id WHERE u.discord_id=d.user_id AND s.expires_at>?) GROUP BY d.id ORDER BY top LIMIT ?`, [now - GIVE_UP, now, limit]);
  if (!rows.length) return;
  const { rows: mine } = await ctx.db.exec(`UPDATE staff_push_devices SET pushed_id=(SELECT value->>1 FROM json_each(?) WHERE value->>0=staff_push_devices.id)
    WHERE EXISTS (SELECT 1 FROM json_each(?) WHERE value->>0=staff_push_devices.id AND value->>2=staff_push_devices.pushed_id) RETURNING id`,
  [JSON.stringify(rows.map(r => [r.id, r.top])), JSON.stringify(rows.map(r => [r.id, r.top, r.pushed_id]))]); // claimed first, so nobody is woken twice
  const claimed = new Set(mine.map(r => r.id)), key = await pushKey(ctx), signer = await crypto.subtle.importKey('jwk', key.privateKey, ALG, false, ['sign']);
  const tokens = new Map(), text = o => b64(new TextEncoder().encode(JSON.stringify(o)));
  const token = origin => tokens.get(origin) ?? tokens.set(origin, (async () => {
    const head = `${text({ typ: 'JWT', alg: 'ES256' })}.${text({ aud: origin, exp: now + DAY / 2, sub: ctx.config.siteUrl })}`;
    return `${head}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, new TextEncoder().encode(head)))}`;
  })()).get(origin);
  const gone = [], again = [];
  await inGroups(rows.filter(r => claimed.has(r.id)), async r => {
    try {
      const res = await ctx.fetch(r.endpoint, { method: 'POST', headers: { ttl: String(DAY), urgency: 'high', authorization: `vapid t=${await token(new URL(r.endpoint).origin)}, k=${key.publicKey}` }, redirect: 'manual' });
      if ((res.status === 404 || res.status === 410) && r.created_at < now - NEW) gone.push(r.id); // the browser dropped it
      else if ([404, 410, 429].includes(res.status) || res.status >= 500) again.push([r.id, r.pushed_id]);
      else if (!res.ok) console.error('push refused', new URL(r.endpoint).hostname, res.status);
    } catch (e) { console.error('push', e.message); again.push([r.id, r.pushed_id]); }
  });
  if (gone.length || again.length) await ctx.db.batch([
    ['DELETE FROM staff_push_devices WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(gone)]],
    ...again.map(([id, was]) => ['UPDATE staff_push_devices SET pushed_id=? WHERE id=?', [was, id]]),
  ]);
}

const DEVICES = 8; // for one person
/** What a browser asks for: turn push on or off here, or hear what is new. `who` is signed in, and the request came from the portal. */
export async function pushApi(ctx, userId, { action, endpoint }) {
  const url = validEndpoint(endpoint);
  if (!url) return { status: 400, body: { error: 'This browser’s push service isn’t supported.' } };
  if (action === 'off') { await ctx.db.exec('DELETE FROM staff_push_devices WHERE endpoint=? AND user_id=?', [url, userId]); return { body: { on: false } }; }
  if (action === 'on') {
    // Starts from now. If someone else used this browser before, it is theirs no longer.
    await ctx.db.batch([
      [`INSERT INTO staff_push_devices (user_id, endpoint, pushed_id, shown_id, created_at) SELECT ?,?,m,m,? FROM (SELECT COALESCE(MAX(id),0) m FROM staff_notifications) WHERE true
        ON CONFLICT (endpoint) DO UPDATE SET created_at=excluded.created_at, user_id=excluded.user_id, pushed_id=excluded.pushed_id, shown_id=excluded.shown_id WHERE staff_push_devices.user_id<>excluded.user_id`, [userId, url, ctx.now()]],
      ['DELETE FROM staff_push_devices WHERE user_id=? AND id NOT IN (SELECT id FROM staff_push_devices WHERE user_id=? ORDER BY id DESC LIMIT ?)', [userId, userId, DEVICES]],
    ]);
    return { body: { on: true } };
  }
  if (action === 'next') {
    const d = await ctx.db.one('SELECT id, shown_id, pushed_id FROM staff_push_devices WHERE endpoint=? AND user_id=?', [url, userId]);
    if (!d) return { body: { notifications: [] } };
    const list = await ctx.db.all(`SELECT n.id, n.title, n.body, n.link FROM staff_notifications n LEFT JOIN staff_notify_prefs f ON f.user_id=n.user_id
      WHERE n.user_id=? AND n.id>? AND n.id<=? AND ${WANTED} ORDER BY n.id DESC LIMIT 3`, [userId, d.shown_id, d.pushed_id]);
    await ctx.db.exec('UPDATE staff_push_devices SET shown_id=MAX(shown_id,?) WHERE id=?', [d.pushed_id, d.id]);
    return { body: { notifications: list.reverse().map(n => ({ id: n.id, title: n.title, body: n.body.slice(0, 200), link: n.link })) } };
  }
  return { status: 400, body: { error: 'Unknown action.' } };
}

// --- When ----------------------------------------------------------------------------------------------------------
const quietly = (name, job) => job.catch(e => console.error(name, e.message));
/** Right after something happened, with room left for the page itself. */
export async function deliverNow(ctx) { await quietly('push', sendPushes(ctx, 6)); await quietly('staff DMs', sendDms(ctx, 5)); }
/** DMs that were never sent, because they were seen in time or got too old. Keeps the every-minute query small. */
export const dropOldDms = ctx => ctx.db.exec(`UPDATE staff_notifications SET delivered_discord_at=0 WHERE kind IN ('announcement-dm','chat-dm') AND delivered_discord_at IS NULL AND created_at<=?`, [ctx.now() - GIVE_UP]);
/** Every minute: whatever is left, and everything that isn't urgent. */
export async function deliverWaiting(ctx) { await quietly('push', sendPushes(ctx, 14)); await quietly('staff DMs', sendDms(ctx, 7)); }
