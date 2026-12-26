// The emoji and GIF popup in the staff chats. Loaded the first time someone opens it.
import { EMOJI } from './emoji.js';

const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const pop = make('div', 'pop'), top = make('div', 'pop-top'), tabs = make('div', 'pop-tabs'), box = make('input'), body = make('div', 'pop-body'), foot = make('div', 'pop-foot');
pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Emojis and GIFs'); pop.hidden = true;
tabs.setAttribute('role', 'tablist'); box.type = 'search'; box.autocomplete = 'off'; foot.setAttribute('aria-live', 'polite');
const tab = Object.fromEntries([['gifs', 'GIFs'], ['emoji', 'Emoji']].map(([id, label]) => { const b = make('button', '', label); b.type = 'button'; b.setAttribute('role', 'tab'); b.addEventListener('click', () => show(id)); tabs.append(b); return [id, b]; }));
top.append(tabs, box); pop.append(top, body, foot); document.body.append(pop);

let now = 'emoji', on = null, anchor = null, server = null, turn = 0, timer;
const recent = { get: () => { try { return JSON.parse(localStorage.getItem('emoji')) ?? []; } catch { return []; } }, add(e) { try { localStorage.setItem('emoji', JSON.stringify([e, ...recent.get().filter(x => x.v !== e.v)].slice(0, 24))); } catch {} } };
const ask = async url => { const r = await fetch(url, { credentials: 'same-origin' }); const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data.error || 'That didn’t load. Try again.'); return data; };
const picture = tag => { const [, a, name, id] = tag.match(/^<(a?):(\w+):(\d+)>$/), img = make('img'); img.src = `https://cdn.discordapp.com/emojis/${id}.${a ? 'gif' : 'png'}?size=64`; img.alt = `:${name}:`; img.loading = 'lazy'; return img; };

function grid(list) {
  const g = make('div', 'emojis');
  g.append(...list.map(e => {
    const b = make('button'), custom = e.v.startsWith('<'); b.type = 'button'; b.title = e.n; b.setAttribute('aria-label', e.n);
    b.append(custom ? picture(e.v) : e.v);
    b.addEventListener('mouseenter', () => { foot.textContent = e.n; });
    b.addEventListener('click', () => { recent.add(e); const f = on.emoji; hide(); f(e.v, custom ? e.n : e.v); });
    return b;
  }));
  return g;
}
async function emojis() {
  const mine = ++turn;
  if (!server) { body.replaceChildren(make('p', '', 'Loading…')); server = await ask('/api/emoji').then(d => d.emojis.map(e => ({ v: e.tag, n: `:${e.name}:` })), () => null); }
  if (mine !== turn) return;
  const q = box.value.trim().toLowerCase().replace(/^:|:$/g, ''), standard = EMOJI.map(([name, list]) => [name, list.map(([v, n]) => ({ v, n }))]);
  body.replaceChildren(); body.scrollTop = 0; foot.textContent = '';
  if (q) { const hit = [...(server ?? []), ...standard.flatMap(([, l]) => l)].filter(e => e.n.toLowerCase().includes(q)).slice(0, 120); return body.append(hit.length ? grid(hit) : make('p', '', 'No emojis found.')); }
  const known = new Set((server ?? []).map(e => e.v)), used = recent.get().filter(e => !e.v.startsWith('<') || known.has(e.v));
  for (const [name, list] of [['Recently used', used], ['DevLounge', server ?? []], ...standard]) if (list.length) body.append(make('h4', '', name), grid(list));
}

const pick = url => { const f = on.gif; hide(); f(url); };
function columns(buttons, tall) { // the next one goes in the shorter column
  const wrap = make('div', 'gifs'), cols = [make('div'), make('div')], size = [0, 0]; wrap.append(...cols);
  buttons.forEach((b, i) => { const c = size[0] <= size[1] ? 0 : 1; cols[c].append(b); size[c] += tall[i]; });
  return wrap;
}
async function gifs(trending = false) {
  const mine = ++turn, q = box.value.trim();
  body.replaceChildren(make('p', '', 'Loading…'));
  let data; try { data = await ask(`/api/gifs?${q ? `q=${encodeURIComponent(q)}` : trending ? 'trending=1' : ''}`); } catch (e) { data = { error: e.message }; }
  if (mine !== turn) return;
  body.scrollTop = 0;
  if (data.off || data.error) return body.replaceChildren(make('p', '', data.error ?? 'GIF search isn’t set up yet. You can still paste a link from Tenor or Giphy in the chat, and it shows as a GIF.'));
  if (data.topics) {
    const topic = (name, image, go) => { const b = make('button', 'topic'); b.type = 'button'; if (image) { const i = make('img'); i.src = image; i.alt = ''; i.loading = 'lazy'; b.append(i); } b.append(make('span', '', name)); b.addEventListener('click', go); return b; };
    const all = [topic('Trending GIFs', data.topics[0]?.image, () => gifs(true)), ...data.topics.map(t => topic(t.name, t.image, () => { box.value = t.name; gifs(); }))];
    return body.replaceChildren(columns(all, all.map(() => 1)));
  }
  if (!data.gifs.length) return body.replaceChildren(make('p', '', 'No GIFs found.'));
  body.replaceChildren(columns(data.gifs.map(g => { const b = make('button'), i = make('img'); b.type = 'button'; i.src = g.small; i.alt = g.alt; i.width = g.w; i.height = g.h; i.loading = 'lazy'; b.append(i); b.addEventListener('click', () => pick(g.url)); return b; }), data.gifs.map(g => g.h / g.w)));
}

function show(id) {
  now = id; box.value = ''; clearTimeout(timer);
  for (const [k, b] of Object.entries(tab)) b.setAttribute('aria-selected', k === id);
  box.placeholder = id === 'gifs' ? 'Search KLIPY' : 'Search emojis'; box.setAttribute('aria-label', box.placeholder);
  foot.textContent = id === 'gifs' ? 'Powered by KLIPY' : '';
  if (id === 'gifs') gifs(); else emojis();
  if (matchMedia('(hover:hover)').matches) box.focus();
}
box.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(now === 'gifs' ? gifs : emojis, now === 'gifs' ? 450 : 60); });
box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); body.querySelector('button')?.click(); } });

export function hide() { if (pop.hidden) return; pop.hidden = true; turn++; const f = on.closed; anchor = null; f?.(); }
/** `actions`: emoji(tag, text), gif(url) if GIFs make sense here, and closed(). */
export function open(from, actions, start = 'emoji') {
  if (!pop.hidden) { const same = anchor === from && start === now; hide(); if (same) return; }
  anchor = from; on = actions; tabs.hidden = !actions.gif; pop.hidden = false;
  const a = from.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, fit = (v, max) => Math.max(8, Math.min(v, max - 8));
  pop.style.left = `${fit(a.right - w, innerWidth - w)}px`; pop.style.top = `${fit(a.top - h - 8 >= 8 ? a.top - h - 8 : a.bottom + 8, innerHeight - h)}px`;
  show(start);
}
document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && !anchor?.contains(e.target)) hide(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
