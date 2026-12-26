/** Emojis in the staff chats: the standard ones, and the Discord server's own with their pictures. Also the colors of its roles. */
import { EMOJI } from '../emoji.js';
import { esc } from './web.mjs';
import { PAGE_HEADERS } from './staff-kit.mjs';

const STANDARD = new Set(EMOJI.flatMap(([, list]) => list.map(([e]) => e)));
const CUSTOM = /<(a?):(\w{2,32}):(\d{17,20})>/g, ONE = /^<a?:\w{2,32}:\d{17,20}>$/;
const KEEP = 300;
let kept = { at: 0, guild: '', value: null }; // the server's emojis and roles rarely change

export async function look(ctx) {
  if (kept.value && kept.guild === ctx.config.guildId && ctx.now() - kept.at < KEEP && ctx.now() >= kept.at) return kept.value;
  try {
    const g = await ctx.discord.getGuild(ctx.config.guildId);
    const emojis = (g.emojis ?? []).filter(e => e.available !== false && /^\w{2,32}$/.test(e.name ?? '')).map(e => ({ name: e.name, tag: `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` }));
    kept = { at: ctx.now(), guild: ctx.config.guildId, value: { emojis, roles: (g.roles ?? []).filter(r => r.color).sort((a, b) => b.position - a.position) } };
    return kept.value;
  } catch (e) { console.error('server emojis', e.message); return { emojis: [], roles: [] }; }
}
/** The color of someone's name in Discord: that of their highest role that has one. */
export const nameColor = ({ roles }, mine = []) => { const r = roles.find(x => mine.includes(x.id)); return r ? `#${r.color.toString(16).padStart(6, '0')}` : null; };

export const picture = tag => tag.replace(CUSTOM, (_, a, name, id) => `<img class="emoji" src="https://cdn.discordapp.com/emojis/${id}.${a ? 'gif' : 'png'}?size=64" alt=":${name}:" title=":${name}:">`);
/** Text that is already escaped, with the server's emojis shown as pictures. */
export const withPictures = html => html.replace(/&lt;(a?):(\w{2,32}):(\d{17,20})&gt;/g, (_, a, name, id) => picture(`<${a}:${name}:${id}>`));
/** For places that can't show pictures. */
export const plain = text => text.replace(CUSTOM, (_, a, name) => `:${name}:`);
/** What someone typed, with :name: turned into the server's emoji. */
export const typed = (text, { emojis }) => text.replace(/<a?:\w{2,32}:\d{17,20}>|:(\w{2,32}):/g, (all, name) => (name && emojis.find(e => e.name === name)?.tag) || all);
const PICTOGRAPH = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\s)+$/u;
/** Only emojis, and not too many: shown big. */
export const onlyEmojis = text => { const rest = text.replace(CUSTOM, '⭐'); return PICTOGRAPH.test(rest) && [...rest.replace(/[\s\u200d\ufe0f]/g, '')].length <= 27; };
export const canReact = async (ctx, emoji) => STANDARD.has(emoji) || (ONE.test(emoji) && (await look(ctx)).emojis.some(e => e.tag === emoji));
export const reactionHtml = emoji => (ONE.test(emoji) ? picture(emoji) : esc(emoji));

const list = async c => Response.json({ emojis: (await look(c.ctx)).emojis }, { headers: PAGE_HEADERS });
export const routes = [['GET', '/api/emoji', {}, list]];
