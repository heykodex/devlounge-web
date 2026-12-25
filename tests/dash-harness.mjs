// A staff world for dashboard tests: fake role IDs, any number of signed-in people, and helpers to act as each.
import { setup, STAFF } from './harness.mjs';

const id = n => String(700000000000000000n + BigInt(n));
const DEPTS = ['MODERATOR', 'EVENT_ORGANIZER', 'MARKETPLACE_STAFF', 'SCAM_ASSISTANCE', 'ADMINISTRATOR', 'CO_FOUNDER'];
export const R = { access: {}, dept: {} };
let n = 1;
for (const k of ['BASE_STAFF', 'SENIOR_STAFF', 'INTERN', 'DEPARTMENT_HEAD', 'ADMINISTRATOR', 'EQUITY']) R.access[k] = id(n++);
for (const d of DEPTS) { R.dept[d] = {}; for (const r of d === 'CO_FOUNDER' ? ['BASE'] : ['TRIAL', 'BASE', 'SENIOR', 'HEAD']) R.dept[d][r] = id(n++); }
const NAMES = { MODERATOR: 'Moderator', EVENT_ORGANIZER: 'Event Team', MARKETPLACE_STAFF: 'Marketplace Staff', SCAM_ASSISTANCE: 'Scam Assistance', ADMINISTRATOR: 'Administrator', CO_FOUNDER: 'Co-founder' };
export const config = { access: R.access, departments: R.dept, names: NAMES };
export const d = (dept, rank) => R.dept[dept][rank];
export const BASE = R.access.BASE_STAFF;
export const uid = n => String(300000000000000000n + BigInt(n));
export const visible = html => html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<(style|svg|script)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/[\u2019]/g, "'").replace(/\s+/g, ' ').trim();
const pairs = res => res.headers.getSetCookie().map(c => c.split(';')[0]);
const live = cookies => cookies.filter(c => !c.endsWith('=')).join('; ');

export async function world(env = {}, extra = {}) {
  const h = await setup({ staffConfig: config, env, ...extra });
  const people = new Map();
  /** Sign in as someone with these Discord roles. Returns a client that acts as them. */
  async function as(n, name, ...roles) {
    const user = uid(n);
    h.discord.profiles.set(user, { username: name.toLowerCase(), global_name: name, avatar: null });
    h.discord.members.set(user, roles);
    h.discord.oauthUser = { id: user, username: name.toLowerCase(), avatar: null };
    const start = await h.request(`${STAFF}/auth/discord`);
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const done = await h.request(`${STAFF}/auth/callback?code=abc&state=${state}`, { cookie: pairs(start).join('; ') });
    const client = { id: user, name, cookie: live(pairs(done)), csrf: null, roles };
    client.get = async (path, init = {}) => {
      const res = await h.request(`${STAFF}${path}`, { cookie: client.cookie, ...init });
      const html = await res.clone().text();
      const token = html.match(/name="csrf" value="([a-f0-9]+)"/)?.[1];
      if (token) client.csrf = token;
      return Object.assign(res, { html, text: visible(html) });
    };
    client.post = async (path, fields = {}, { csrf = true, headers = {} } = {}) => {
      if (!client.csrf) await client.get('/');
      const body = fields instanceof FormData ? fields : new URLSearchParams(csrf ? { csrf: client.csrf, ...fields } : fields);
      if (body instanceof FormData && csrf) body.set('csrf', client.csrf);
      const res = await h.request(`${STAFF}${path}`, { method: 'POST', cookie: client.cookie, headers: body instanceof FormData ? headers : { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body });
      const text = await res.clone().text();
      return Object.assign(res, { html: text, text: visible(text), flash: flashOf(res) });
    };
    await client.get('/'); // opens the portal once, like a real first visit
    people.set(name, client);
    return client;
  }
  return { h, as, people };
}
export const flashOf = res => {
  const raw = res.headers.getSetCookie().map(c => c.split(';')[0]).find(c => c.startsWith('__Host-staff_flash=') && !c.endsWith('='));
  return raw ? JSON.parse(decodeURIComponent(raw.slice('__Host-staff_flash='.length))).m : null;
};
export const links = html => [...html.matchAll(/<a[^>]*\bhref="([^"#][^"]*)"[^>]*>/g)].map(m => m[1]);
