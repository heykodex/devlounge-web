/** Winner Log. Payment details are visible to Administrators only, and payment history can never be rewritten. */
import { esc } from './web.mjs';
import { canView, canWork, canSeePayments } from './staff-permissions.mjs';
import { auditStmt, lastId } from './staff-data.mjs';
import { view, done, missing, text, intParam, UserError, DISCORD_ID } from './staff-kit.mjs';
import { empty, pill, when, csrfField, confirm } from './staff-ui.mjs';

const TYPES = ['Robux', 'Cash', 'Gifts'];
const mayView = p => canView(p, 'event'), mayWork = p => canWork(p, 'event');

async function list(c) {
  const { ctx, p } = c, admin = canSeePayments(p);
  const rows = await ctx.db.all(`SELECT w.*, e.name event_name FROM event_winners w JOIN events e ON e.id=w.event_id ORDER BY (w.payment_status='paid'), w.logged_at DESC, w.id DESC LIMIT 200`);
  const events = mayWork(p) ? await ctx.db.all("SELECT e.id, e.name, (SELECT COUNT(*) FROM event_winners w WHERE w.event_id=e.id) n FROM events e WHERE e.status IN ('under_execution','concluded') ORDER BY e.id DESC LIMIT 100") : [];
  const open = events.filter(e => e.n < 5);
  const body = `<h2>Winner Log</h2><p class="sub">Who won what, and whether they’ve been paid. Unpaid winners are listed first.${admin ? '' : ' Payment details are only visible to Administrators.'}</p>
  ${rows.length ? `<div class="panel flush scroll"><table><thead><tr><th>Winner</th><th>Discord ID</th><th>Event</th><th>Prize type</th><th>Prize amount</th><th>Payment status</th>${admin ? '<th></th>' : ''}</tr></thead><tbody>${rows.map(w => `<tr>
    <td>${esc(w.winner_name)}</td><td><code>${esc(w.winner_id)}</code></td><td><a href="/event/events/${w.event_id}">${esc(w.event_name)}</a></td><td>${esc(w.prize_type)}</td><td>${esc(w.prize_amount)}</td>
    <td>${w.payment_status === 'paid' ? pill('Paid', 'ok') : pill('Unpaid', 'warn')}</td>${admin ? `<td><a href="/event/winners/${w.id}">Details</a></td>` : ''}</tr>`).join('')}</tbody></table></div>`
    : empty('inbox', 'No winners logged yet', 'Winners you log for an event show up here, with their payment status.')}
  ${mayWork(p) ? `<h3 class="sub-h">Log a winner</h3>${open.length ? `<form class="stack panel" method="post" action="/event/winners/new">${csrfField(c)}
    <label>Event <small>An event can have up to 5 winners</small><select name="event" required><option value="">Choose an event…</option>${open.map(e => `<option value="${e.id}">${esc(e.name)} (${e.n}/5)</option>`).join('')}</select></label>
    <label>Winner’s Discord user ID<input type="text" name="winner" inputmode="numeric" pattern="[0-9]{17,20}" required></label>
    <div class="grid g2"><label>Prize type<select name="prize_type" required>${TYPES.map(t => `<option>${t}</option>`).join('')}</select></label>
    <label>Prize amount <small>A number for Robux and Cash, or what the gift is</small><input type="text" name="prize_amount" maxlength="60" required></label></div>
    <label>Payment information <small>Where to send the prize. Only Administrators can read this after you save it</small><textarea name="payment_info" maxlength="500" required></textarea></label>
    <div><button class="btn sm" type="submit">Log winner</button></div></form>`
    : empty('calendar', 'No events to log winners for', 'Winners can be logged for events that are under execution or concluded, up to 5 per event.')}` : ''}`;
  return view('Winner Log', 'winners', body);
}

async function create(c) {
  const { ctx, p, form } = c, now = ctx.now();
  const eventId = intParam(String(form.get('event') ?? ''));
  const e = eventId && await ctx.db.one("SELECT id, name FROM events WHERE id=? AND status IN ('under_execution','concluded')", [eventId]);
  if (!e) throw new UserError('Choose an event that is under execution or concluded.');
  const winnerId = String(form.get('winner') ?? '').trim();
  if (!DISCORD_ID.test(winnerId)) throw new UserError('The winner’s Discord user ID must be 17 to 20 digits.');
  const prizeType = String(form.get('prize_type') ?? '');
  if (!TYPES.includes(prizeType)) throw new UserError('Prize type must be Robux, Cash or Gifts.');
  const amount = text(form, 'prize_amount', 'The prize amount', { max: 60 });
  if (prizeType !== 'Gifts' && !/^\d{1,9}(\.\d{1,2})?$/.test(amount)) throw new UserError(`The amount for ${prizeType} must be a number.`);
  const info = text(form, 'payment_info', 'Payment information', { max: 500 });
  const user = await ctx.discord.getUser(winnerId);
  if (!user) throw new UserError('Discord doesn’t know that user ID.');
  const name = user.global_name || user.username;
  const W = lastId('event_winners');
  try {
    await ctx.db.batch([
      ['INSERT INTO event_winners (event_id, winner_id, winner_name, prize_type, prize_amount, payment_info, logged_by, logged_by_name, logged_at) VALUES (?,?,?,?,?,?,?,?,?)', [eventId, winnerId, name, prizeType, amount, info, p.id, p.name, now]],
      [`INSERT INTO winner_payments (winner_row, action, actor_id, actor_name, at) VALUES (${W.sql},'logged',?,?,?)`, [p.id, p.name, now]],
      // The audit entry deliberately leaves the payment details out.
      auditStmt(p, 'winner.log', 'winner', W, null, { event: eventId, winner: winnerId, prizeType, amount }, now),
    ]);
  } catch (err) { if (/at most 5 winners/.test(String(err.message))) throw new UserError('An event can have at most 5 winners.'); throw err; }
  return done('/event/winners', `${name} logged as a winner of ${e.name}.`);
}

async function detail(c) {
  const { ctx, p } = c, id = intParam(c.params.id);
  const w = id && await ctx.db.one('SELECT w.*, e.name event_name FROM event_winners w JOIN events e ON e.id=w.event_id WHERE w.id=?', [id]);
  if (!w) return missing();
  const history = await ctx.db.all('SELECT * FROM winner_payments WHERE winner_row=? ORDER BY id', [id]);
  const body = `<p class="hint"><a href="/event/winners">← Winner Log</a></p><h2>${esc(w.winner_name)}</h2><p class="sub">${w.payment_status === 'paid' ? pill('Paid', 'ok') : pill('Unpaid', 'warn')}</p>
  <div class="panel"><dl class="facts"><dt>Discord ID</dt><dd><code>${esc(w.winner_id)}</code></dd><dt>Event</dt><dd><a href="/event/events/${w.event_id}">${esc(w.event_name)}</a></dd>
    <dt>Prize</dt><dd>${esc(w.prize_amount)} (${esc(w.prize_type)})</dd><dt>Payment information</dt><dd>${esc(w.payment_info).replace(/\n/g, '<br>')}</dd>
    <dt>Logged</dt><dd>${when(w.logged_at)} by ${esc(w.logged_by_name)}</dd>${w.paid_at ? `<dt>Paid</dt><dd>${when(w.paid_at)} by ${esc(w.paid_by_name)}</dd>` : ''}</dl></div>
  ${w.payment_status === 'unpaid' ? `<div class="bar-actions">${confirm(c, { id: 'paid', open: 'Mark as paid', title: 'Mark as paid?', text: `This records you and the time. It can’t be undone or changed later.`, action: `/event/winners/${id}/paid`, confirmLabel: 'Mark as paid' })}</div>` : ''}
  <h3 class="sub-h">Payment history</h3><ol class="timeline">${history.map(h => `<li><span class="when">${when(h.at)}</span><br>${h.action === 'logged' ? 'Logged' : 'Marked as paid'} by ${esc(h.actor_name)}</li>`).join('')}</ol>`;
  return view(`Winner: ${w.winner_name}`, 'winners', body);
}

async function markPaid(c) {
  const { ctx, p } = c, id = intParam(c.params.id), now = ctx.now();
  const w = id && await ctx.db.one('SELECT id, payment_status FROM event_winners WHERE id=?', [id]);
  if (!w) return missing();
  const res = await ctx.db.exec("UPDATE event_winners SET payment_status='paid', paid_by=?, paid_by_name=?, paid_at=? WHERE id=? AND payment_status='unpaid'", [p.id, p.name, now, id]);
  if (!res.rowsAffected) throw new UserError('This winner is already marked as paid.');
  await ctx.db.batch([
    ['INSERT INTO winner_payments (winner_row, action, actor_id, actor_name, at) VALUES (?,?,?,?,?)', [id, 'marked_paid', p.id, p.name, now]],
    auditStmt(p, 'winner.paid', 'winner', id, { status: 'unpaid' }, { status: 'paid' }, now),
  ]);
  return done(`/event/winners/${id}`, 'Marked as paid.');
}

export const routes = [
  ['GET', '/event/winners', { can: mayView }, list],
  ['POST', '/event/winners/new', { can: mayWork }, create],
  ['GET', '/event/winners/:id', { can: canSeePayments }, detail],
  ['POST', '/event/winners/:id/paid', { can: canSeePayments }, markPaid],
];
