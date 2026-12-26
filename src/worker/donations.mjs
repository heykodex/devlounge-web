/**
 * Donations from the Roblox game. The game's server calls this once a donation is saved, and the DevLounge bot posts it in Discord.
 * The game proves itself with DONATION_KEY, which is a secret here and in the game's secrets store, never in a script.
 */
import { sha256 } from './util.mjs';
import { DONATIONS_CHANNEL_ID, DONATIONS_GAME_URL } from '../../config/donations.ts';

const answer = (status, error) => Response.json(error ? { ok: false, error } : { ok: true }, { status, headers: { 'cache-control': 'no-store' } });
const whole = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const plain = s => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/([\\*_~`|>#[\]()<:@-])/g, '\\$1');
const robux = n => `${n.toLocaleString('en-US')} Robux`;

export async function handleDonation(ctx, request) {
  const key = ctx.config.donationKey;
  if (!key) return answer(503, 'DONATION_KEY is not set on the website.');
  // Hashing both sides first keeps the comparison from leaking how much of a guess was right.
  if (await sha256(request.headers.get('x-donation-key') ?? '') !== await sha256(key)) return answer(401, 'Wrong key.');
  const raw = await request.text();
  if (raw.length > 2000) return answer(413, 'Too large.');
  let d;
  try { d = JSON.parse(raw); } catch { return answer(400, 'Not valid JSON.'); }
  const ok = d && typeof d === 'object' && whole(d.userId, 1, Number.MAX_SAFE_INTEGER) && whole(d.amount, 1, 10_000_000) && whole(d.total, d.amount, 1_000_000_000)
    && typeof d.name === 'string' && d.name.trim() && d.name.length <= 50 && typeof d.id === 'string' && d.id && d.id.length <= 200
    && (d.rank == null || (typeof d.rank === 'string' && d.rank.length <= 40));
  if (!ok) return answer(400, 'Missing or wrong fields.');

  try {
    await ctx.discord.send(DONATIONS_CHANNEL_ID, {
      embeds: [{
        title: '💰 New Donation!', color: 0xff2e93, timestamp: new Date(ctx.now() * 1000).toISOString(),
        description: `**${plain(d.name.trim())}** donated **${robux(d.amount)}**!\n\n🎁 **Donate too → [DevLounge Donations](${DONATIONS_GAME_URL})**`,
        fields: [
          { name: 'Lifetime total', value: robux(d.total), inline: true },
          { name: 'Rank', value: d.rank ? plain(d.rank) : '-', inline: true },
          { name: 'Profile', value: `[View](https://www.roblox.com/users/${d.userId}/profile)`, inline: true },
        ],
      }],
      allowed_mentions: { parse: [] },
      // Discord drops a second message with the same nonce, so the game can safely try again after a lost answer.
      nonce: (await sha256(d.id)).slice(0, 25), enforce_nonce: true,
    });
  } catch (e) {
    console.error('donation post failed', e?.code ?? e?.message);
    return answer(502, `Discord refused the message (${e?.code ?? e?.status ?? 'no answer'}).`);
  }
  return answer(200);
}
