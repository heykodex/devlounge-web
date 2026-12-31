/**
 * A listing someone typed in a market channel. The bot sends it here (signed) and deletes the message. The answer says what happened:
 *  live     posted right away        staff    waiting for Marketplace Staff
 *  fix      something is missing     refused  it breaks a rule
 * "fix" and "refused" aren't saved here. The bot tells the person, with their own text so they can send it again.
 */
import { UserError, sha256 } from './util.mjs';
import { ask, readLinks, readPrice, suspicious, titleFor, BROKEN } from './market-check.mjs';
import { LIMITS, TYPES, categoryLabel, parseAmount, images, mediaStmts, dedupeHash, postPosition, audit, userNotice, deliverDms, verifiedSkills, skillList, publishPost } from './marketplace-data.mjs';
import { checkLimits, notifyStaff } from './marketplace.mjs';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', CHECKER = 'Automatic check';
/** The same message always gets the same ID, so asking twice can't post twice. */
const idFor = async messageId => `MK-${(await sha256(`typed:${messageId}`)).match(/../g).slice(0, 8).map(h => ALPHABET[parseInt(h, 16) & 31]).join('')}`;
const fix = message => ({ state: 'fix', message });
const stateOf = p => ({ state: p.status === 'approved' ? 'live' : 'staff', id: p.id });

/** The type and categories a channel is for. */
function channelFor(market, channelId) {
  for (const type of Object.keys(TYPES)) {
    const categories = market.skills.map(s => s.slug).filter(c => market.channelId(type, c) === channelId);
    if (categories.length) return { type, categories };
  }
  return null;
}

async function picturesFrom(ctx, files) {
  const form = new FormData();
  for (const f of files) {
    const url = URL.canParse(String(f?.url)) ? new URL(f.url) : null;
    if (url?.protocol !== 'https:' || !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname)) throw new UserError('That file couldn’t be read.');
    if (Number(f.size) > LIMITS.imageBytes) throw new UserError(`Each picture can be up to ${LIMITS.imageBytes / 1048576} MB.`);
    const res = await ctx.fetch(url.href);
    if (!res.ok) throw new UserError('Your picture couldn’t be read. Send it again.');
    form.append('images', new File([await res.arrayBuffer()], 'picture'));
  }
  return images(form, 'images', LIMITS.images);
}

export async function typedListing(ctx, body) {
  const user = String(body.userId), message = String(body.messageId ?? ''), text = String(body.text ?? '').replace(/\r\n?/g, '\n').trim();
  const files = Array.isArray(body.files) ? body.files : [], place = channelFor(ctx.market, String(body.channelId ?? ''));
  if (!/^\d{5,25}$/.test(message) || !place) throw new UserError('That isn’t a market channel.');
  const { type, categories } = place, id = await idFor(message);
  const before = await ctx.db.one('SELECT id, status FROM marketplace_posts WHERE id=?', [id]);
  if (before) { if (before.status === 'approved') await publishPost(ctx, id); return stateOf(before); }

  const [min, max] = LIMITS.description;
  if (text.length < min) return fix(type === 'FH' ? 'Say what you make, your price, and add a picture of your work.' : 'Say what you need made and what you pay.');
  if (text.length > max) return fix(`It’s too long. Keep it under ${max} characters.`);
  if (files.length > LIMITS.images) return fix(`Add up to ${LIMITS.images} pictures.`);
  if (type === 'FH' && !files.length) return fix('For Hire listings need at least one picture of something you made. Attach it to your message.');
  const { member, tiers, badges } = await verifiedSkills(ctx, user);
  if (!member) throw new UserError('They aren’t in the server any more.');
  try { await checkLimits(ctx, user, type); } catch (e) { if (e instanceof UserError) return fix(e.message); throw e; }

  const answer = await ask(ctx.ai, text);
  if (answer?.verdict === 'not_a_listing') return fix('That didn’t look like a listing. This channel is only for listings.');
  if (answer?.verdict === 'breaks' && BROKEN[answer.rule]) return { state: 'refused', message: BROKEN[answer.rule], rule: answer.rule };
  const kind = { hiring: 'LFD', for_hire: 'FH' }[answer?.kind];
  if (kind && kind !== type) return fix(`This looks like a ${TYPES[kind].name} listing, but that channel is for ${TYPES[type].name}. Send it in <#${ctx.market.channelId(kind, answer.category) ?? body.channelId}>.`);
  const price = readPrice(text, answer);
  if (price.otherCurrency) return fix('Give the price in Robux or US dollars.');
  if (price.missing) return fix('Add a real price, like “5,000 Robux” or “$20”. “Negotiable” on its own isn’t enough.');

  let amount, pics;
  try { amount = parseAmount(price.amount, price.method); pics = await picturesFrom(ctx, files); } catch (e) { if (e instanceof UserError) return fix(e.message); throw e; }
  const category = categories.includes(answer?.category) ? answer.category : categories[0], found = readLinks(text);
  // Every reason a person should look first. No reason at all: it goes live.
  const why = [
    !answer && 'The automatic check wasn’t available.', answer && answer.verdict !== 'ok' && (answer.why.trim().slice(0, 200) || 'The automatic check wasn’t sure.'), answer?.kind === 'unclear' && 'It isn’t clear if they’re hiring or for hire.',
    suspicious(text) && 'It has words from the watch list.', found.check && 'It has a link to check.', pics.length > 0 && 'It has pictures to check.', categories.length > 1 && answer && !categories.includes(answer.category) && `It might belong in ${categoryLabel(answer.category)}.`,
    ctx.config.typedListings === 'staff' && 'Staff check every typed listing right now.',
  ].filter(Boolean);
  const live = !why.length, now = ctx.now(), title = titleFor(text, answer), name = member.user?.username ?? user;
  try {
    await ctx.db.batch([
      [`INSERT INTO marketplace_posts (id, type, category, user_discord_id, user_username, title, description, amount_hundredths, payment_method, payment_type, unstated_json, skills_json, badges_json, dedupe_hash, status, reviewer_name, reviewed_at, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id, type, category, user, name, title, text, amount, price.method, price.pay, JSON.stringify(price.unstated), JSON.stringify(type === 'FH' ? skillList(tiers) : []), JSON.stringify(type === 'FH' ? badges : []),
        await dedupeHash(type, 'typed', text), live ? 'approved' : 'queued', live ? CHECKER : null, live ? now : null, now, now]],
      ...mediaStmts('marketplace_post_media', 'post_id', id, found.links.slice(0, LIMITS.links), pics, now),
      audit(id, 'user', { id: user, name }, 'post.submitted', { type, category, typed: true }, now),
      live ? audit(id, 'system', { id: null, name: CHECKER }, 'post.approved', null, now) : audit(id, 'system', { id: null, name: CHECKER }, 'post.held', { why }, now),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(e?.message ?? '')) return fix('You already have this listing waiting or live. Delete that one first.');
    throw e;
  }
  if (live) {
    const res = await publishPost(ctx, id);
    if (!res.ok) await notifyStaff(ctx, id, 'post.new', 'A listing couldn’t be posted in Discord', `${id}: ${res.error}`, `/market/${type.toLowerCase()}/${id}`, 'failed');
    await ctx.db.batch([userNotice(user, id, 'post.approved', 'Your listing is live', `“${title}” is on the Marketplace${res.ok ? ' and posted in Discord' : ''}. Take it down when it’s filled.`, `/marketplace/p/${id}`, 'decision', now)]);
  } else {
    const position = await postPosition(ctx, { id, type, status: 'queued', created_at: now });
    await ctx.db.batch([userNotice(user, id, 'post.received', 'Staff are checking your listing', `“${title}” is number ${position} in the queue. You’ll get a message when it’s decided. ID: ${id}.`, '/marketplace/mine', 'received', now)]);
    await notifyStaff(ctx, id, 'post.new', `New ${TYPES[type].short} listing`, `${id}: ${title}\n${why.join(' ')}`, `/market/${type.toLowerCase()}/${id}`, 'new');
  }
  await deliverDms(ctx, id).catch(() => {});
  return { state: live ? 'live' : 'staff', id };
}
