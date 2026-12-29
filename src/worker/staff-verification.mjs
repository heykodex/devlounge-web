/** Verification: accounts that were held as a possible second account, for moderators to decide on. */
import { esc } from './web.mjs';
import { auditStmt } from './staff-data.mjs';
import { canReviewVerification, canDecideVerification } from './staff-permissions.mjs';
import { view, done, missing, DISCORD_ID, UserError } from './staff-kit.mjs';
import { empty, pill, day, confirm, notice } from './staff-ui.mjs';
import { SIGNALS, STRONG, signalsOf, discordCreated, currentRoblox, isVerified, giveVerifiedRole, linkAlt } from './verify-checks.mjs';

const TABS = {
  waiting: ['Waiting', "v.status='held'", 'New accounts that look like someone’s second account. They don’t have the Verified role yet.', 'No one is waiting', 'Accounts that need a check show up here.'],
  look: ['Worth a look', "v.status='passed' AND v.signals<>'[]'", 'Members who were already verified and later shared a browser or network with someone. Often friends or family, so nothing was changed.', 'Nothing to look at', 'Members who share a browser or network with someone show up here.'],
  done: ['Decided', "v.status IN ('cleared','denied')", 'What staff decided. You can still change it.', 'No decisions yet', 'Accounts you decide on move here.'],
};
const PATH = '/mod/verification';

async function list(c) {
  const { ctx, p } = c, now = ctx.now(), tab = Object.hasOwn(TABS, c.url.searchParams.get('tab') ?? '') ? c.url.searchParams.get('tab') : 'waiting';
  const [, where, about, none, noneText] = TABS[tab];
  const rows = await ctx.db.all(`SELECT v.*, r.roblox_id, r.username roblox_name, r.roblox_created_at FROM verify_checks v LEFT JOIN roblox_links r ON r.discord_id=v.discord_id AND r.current=1
    WHERE ${where} ORDER BY v.updated_at DESC LIMIT 100`);
  const ids = JSON.stringify([...new Set(rows.flatMap(r => signalsOf(r).map(s => s.other).filter(Boolean)))]);
  const [counts, names, bans] = await Promise.all([
    ctx.db.one(`SELECT ${Object.entries(TABS).map(([k, t]) => `(SELECT COUNT(*) FROM verify_checks v WHERE ${t[1]}) ${k}`).join(', ')}`),
    ctx.db.all('SELECT discord_id, username FROM users WHERE discord_id IN (SELECT value FROM json_each(?))', [ids]),
    ctx.db.all("SELECT DISTINCT target_discord_id id, action FROM moderation_records WHERE action IN ('ban','mute') AND status='active' AND (expires_at IS NULL OR expires_at>?) AND target_discord_id IN (SELECT value FROM json_each(?))", [now, ids]),
  ]);
  const nameOf = id => names.find(n => n.discord_id === id)?.username ?? id;
  const person = id => `<a href="/mod/modlogs?user=${esc(id)}">${esc(nameOf(id))}</a>${bans.filter(b => b.id === id).map(b => ` ${pill(b.action === 'ban' ? 'Banned now' : 'Muted now', 'bad')}`).join('')}`;
  const may = canDecideVerification(p);

  const card = r => {
    const signals = signalsOf(r), strong = signals.filter(s => STRONG.includes(s.kind)), weak = signals.filter(s => !STRONG.includes(s.kind));
    const people = [...new Set(strong.map(s => s.other))];
    const why = [...people.map(o => `<li><b>${esc(strong.filter(s => s.other === o).map((s, i) => (i ? SIGNALS[s.kind].toLowerCase() : SIGNALS[s.kind])).join(' and ').replace(/ and same/g, ', same'))}</b> as ${person(o)}</li>`), ...weak.map(s => `<li>${esc(SIGNALS[s.kind] ?? s.kind)}</li>`)];
    const roblox = r.roblox_id ? `<a href="https://www.roblox.com/users/${esc(r.roblox_id)}/profile" target="_blank" rel="noopener noreferrer">${esc(r.roblox_name ?? r.roblox_id)}</a>${r.roblox_created_at ? `, made ${day(r.roblox_created_at)}` : ''}` : 'not linked';
    const name = r.username ?? r.discord_id;
    const buttons = !may || r.discord_id === p.id ? '' : `<div class="bar-actions">${r.status !== 'cleared' ? confirm(c, { id: `ok-${r.discord_id}`, open: tab === 'look' ? 'Looks fine' : 'Let them in', title: `Let ${name} in?`, text: tab === 'look' ? 'This member won’t be listed again for the people above.' : 'They get the Verified role, and they’re no longer linked as an alt.', action: `${PATH}/${r.discord_id}/allow`, confirmLabel: tab === 'look' ? 'Looks fine' : 'Let them in' }) : ''}
      ${r.status !== 'denied' ? confirm(c, { id: `no-${r.discord_id}`, open: 'It’s an alt', title: `Mark ${name} as an alt?`, text: 'They can’t get the Verified role from the website. This doesn’t kick anyone or take away roles they already have.', action: `${PATH}/${r.discord_id}/deny`, confirmLabel: 'It’s an alt', button: 'ghost sm' }) : ''}</div>`;
    return `<article class="panel verify-card"><h3>${esc(name)} ${r.status === 'cleared' ? pill('Let in', 'ok') : r.status === 'denied' ? pill('Alt', 'bad') : ''}</h3>
      <p class="hint">Discord ID <code>${esc(r.discord_id)}</code>, made ${day(discordCreated(r.discord_id))}. Roblox: ${roblox}.</p>
      ${why.length ? `<ul class="why">${why.join('')}</ul>` : ''}
      <p class="hint">${r.decided_at && tab === 'done' ? `Decided ${day(r.decided_at)} by ${esc(r.decided_by_name)}` : `Signed in ${day(r.updated_at)}`}</p>${buttons}</article>`;
  };
  return view('Verification', 'verification', `<h2>Verification</h2><p class="sub">${esc(about)}</p>
  <nav class="tabs" aria-label="Verification">${Object.entries(TABS).map(([k, t]) => `<a href="${PATH}${k === 'waiting' ? '' : `?tab=${k}`}"${k === tab ? ' aria-current="page"' : ''}>${esc(t[0])}${Number(counts[k]) ? ` (${Number(counts[k])})` : ''}</a>`).join('')}</nav>
  ${rows.length ? `${tab === 'done' ? '' : notice('A shared network or browser is a hint, not proof. Brothers, sisters and school computers look the same as an alt. Don’t tell members what was matched or with whom.')}${rows.map(card).join('')}` : empty('check', none, noneText)}`);
}

const decide = verdict => async c => {
  const { ctx, p } = c, id = c.params.id, now = ctx.now();
  const row = DISCORD_ID.test(id) && await ctx.db.one('SELECT * FROM verify_checks WHERE discord_id=?', [id]);
  if (!row) return missing();
  if (id === p.id) throw new UserError('Someone else has to decide about your own account.');
  if (verdict === 'allow' ? row.status === 'cleared' : row.status === 'denied') return done(PATH, 'That was already decided.');
  const others = [...new Set(signalsOf(row).map(s => s.other).filter(Boolean))], name = row.username ?? id;
  const set = (status, cleared) => ['UPDATE verify_checks SET status=?, cleared=?, decided_by=?, decided_by_name=?, decided_at=? WHERE discord_id=?', [status, JSON.stringify(cleared), p.id, p.name, now, id]];
  if (verdict === 'deny') {
    // The match may have turned out to be an alt itself since then.
    const main = others[0] && ((await ctx.db.one('SELECT main_discord_id FROM alt_links WHERE alt_discord_id=?', [others[0]]))?.main_discord_id ?? others[0]);
    if (main === id) throw new UserError('The other account is already marked as an alt of this one.');
    await ctx.db.batch([
      set('denied', []),
      ...(main ? linkAlt(id, main, now) : []),
      auditStmt(p, 'verification.marked-alt', 'member', id, { status: row.status }, { name }, now),
    ]);
    return done(PATH, `${name} is marked as an alt.`);
  }
  const linked = await ctx.db.one('SELECT main_discord_id FROM alt_links WHERE alt_discord_id=?', [id]);
  const cleared = [...new Set([...JSON.parse(row.cleared), ...others, ...(linked ? [linked.main_discord_id] : [])])];
  await ctx.db.batch([
    set('cleared', cleared),
    ['DELETE FROM alt_links WHERE alt_discord_id=?', [id]],
    auditStmt(p, 'verification.let-in', 'member', id, { status: row.status }, { name }, now),
  ]);
  if (row.status === 'passed') return done(`${PATH}?tab=look`, 'Got it.');
  if (!isVerified(ctx, { held: false, link: await currentRoblox(ctx, id) })) return done(PATH, `${name} can finish now. They still have to link Roblox on the website.`);
  const gave = await giveVerifiedRole(ctx, id);
  if (gave) await ctx.discord.dm(id, { content: 'You’re verified in DevLounge now. Thanks for waiting!' }).catch(() => {});
  return done(PATH, gave ? `${name} is verified.` : `${name} is let in, but the Verified role couldn’t be given. They may have left the server. They get it the next time they sign in on the website.`, gave ? 'ok' : 'err');
};

const reviewer = { can: canReviewVerification }, decider = { can: canDecideVerification };
export const routes = [
  ['GET', PATH, reviewer, list],
  ['POST', `${PATH}/:id/allow`, decider, decide('allow')],
  ['POST', `${PATH}/:id/deny`, decider, decide('deny')],
];
