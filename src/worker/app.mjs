/** Routing. Dependencies are injected so the same code runs in Workers and in tests. */
import { wrap } from './db.mjs';
import { createDiscord } from './discord.mjs';
import { startLogin, finishLogin, logout, redirect, AuthError } from './auth.mjs';
import * as web from './web.mjs';
import { createOnline } from './online.mjs';
import { createNetwork } from './network.mjs';
import { housekeeping } from './housekeeping.mjs';
import { deliverWaiting } from './staff-delivery.mjs';
import { sha256 } from './util.mjs';
import { handleStaff, staffOrigin, STATIC } from './staff.mjs';
import { blogIndex, blogPost } from './blogs.mjs';
import * as verify from './verify.mjs';
import { handleAppeals, appealOrigin, APPEAL_STATIC } from './appeals-portal.mjs';
import { handleMarketplace } from './marketplace.mjs';
import { handlePortfolios } from './portfolios.mjs';
import { marketConfig } from './marketplace-data.mjs';
import { handleMarketApi } from './marketplace-api.mjs';
import { handleTickets, handleTicketApi } from './tickets.mjs';
import { handleDonation } from './donations.mjs';
import { defaultStaffConfig } from './staff-identity.mjs';
import { WELCOME_AFTER_HOURS } from '../../config/staff-permissions.ts';

const REQUIRED = ['DISCORD_APP_ID', 'DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_SECRET', 'DISCORD_GUILD_ID', 'TURSO_DATABASE_URL', 'SITE_URL'];
const LIMITS = { auth: 15, modlogs: 120, api: 60, verify: 6, staff: 120, staffWrite: 60, appeal: 90, appealWrite: 20, market: 120, marketWrite: 20, tickets: 120, ticketsWrite: 30 }; // requests per minute per address

export function createApp({ createClient, fetcher = (...a) => fetch(...a), now = () => Math.floor(Date.now() / 1000), sleep, staffConfig = defaultStaffConfig, marketplaceConfig }) {
  const online = createOnline(), network = createNetwork();
  function context(env, origin) {
    const missing = REQUIRED.filter(k => !env[k]);
    if (missing.length) return { missing };
    // One client per request: Workers don't allow I/O objects to be shared between requests.
    const db = wrap(createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN }));
    const config = {
      siteUrl: env.SITE_URL.replace(/\/$/, ''), appId: env.DISCORD_APP_ID, clientSecret: env.DISCORD_CLIENT_SECRET,
      guildId: env.DISCORD_GUILD_ID, staffUrl: staffOrigin(env), appealUrl: appealOrigin(env), appealsChannelId: /^\d{5,25}$/.test(env.APPEALS_CHANNEL_ID ?? '') ? env.APPEALS_CHANNEL_ID : null, ticketsChannelId: /^\d{5,25}$/.test(env.TICKETS_CHANNEL_ID ?? '') ? env.TICKETS_CHANNEL_ID : null, managementUserIds: String(env.MANAGEMENT_USER_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean),
      networkUrl: /^https:\/\/[\w.-]+$/.test(env.NETWORK_URL ?? '') ? env.NETWORK_URL : null, botApiUrl: env.BOT_API_URL, klipyKey: env.KLIPY_API_KEY || null, bloxlinkKey: env.BLOXLINK_API_KEY || null, requireRoblox: !!env.BLOXLINK_API_KEY && env.REQUIRE_ROBLOX === 'true', donationKey: env.DONATION_KEY || null, verifiedRoleId: /^\d{5,25}$/.test(env.VERIFIED_ROLE_ID ?? '') ? env.VERIFIED_ROLE_ID : null, ownerDiscordId: /^\d{5,25}$/.test(env.KODEX_DISCORD_ID ?? '') ? env.KODEX_DISCORD_ID : null, staffApiSecret: env.STAFF_API_SECRET, typedListings: env.TYPED_LISTINGS === 'staff' ? 'staff' : 'auto',
      welcomeHours: Number(env.STAFF_WELCOME_HOURS) > 0 ? Number(env.STAFF_WELCOME_HOURS) : WELCOME_AFTER_HOURS,
    };
    const discord = createDiscord({ token: env.DISCORD_BOT_TOKEN, fetcher, sleep });
    return {
      config, discord, db, ai: env.AI ?? null, fetch: fetcher, now, staff: staffConfig, market: marketConfig(marketplaceConfig),
      shell: async () => (await env.ASSETS.fetch(new Request(`${origin}/app-shell`))).text(),
    };
  }

  async function limited(ctx, request, bucket) {
    const who = await sha256(`${bucket}:${request.headers.get('cf-connecting-ip') ?? 'local'}`);
    const window = Math.floor(ctx.now() / 60) * 60;
    const row = await ctx.db.one(
      `INSERT INTO rate_limits (key, window_start, hits) VALUES (?,?,1)
       ON CONFLICT (key) DO UPDATE SET hits = CASE WHEN window_start=excluded.window_start THEN hits+1 ELSE 1 END, window_start=excluded.window_start
       RETURNING hits`, [who, window]);
    return Number(row.hits) > LIMITS[bucket];
  }

  async function route(ctx, request, url) {
    const path = url.pathname.replace(/(.)\/$/, '$1');
    const get = request.method === 'GET' || request.method === 'HEAD';
    if (get && path === '/api/online') return online(ctx); // before the limits: it is remembered, so it never touches the database
    if (get && path === '/api/network') return network(ctx);
    if (path === '/auth/logout' && request.method === 'POST') return logout(ctx, request);
    if (path === '/connections' && request.method === 'POST') {
      if (await limited(ctx, request, 'verify')) return web.message(ctx, 429, 'Slow down', 'Wait a minute, then check again.');
      return verify.connectionsAction(ctx, request);
    }
    if (path === '/spin' && request.method === 'POST') return verify.spinAction(ctx, request);
    if (get && /^\/cross-posting(\/|$)/.test(path)) return redirect('/marketplace/rules'); // the DevLounge Network pages, which are gone
    if (path === '/internal/marketplace' && request.method === 'POST') return handleMarketApi(ctx, request);
    if (path === '/api/donations' && request.method === 'POST') return handleDonation(ctx, request);
    if (path === '/internal/tickets' && request.method === 'POST') return handleTicketApi(ctx, request);
    if (/^\/tickets(\/|$)/.test(path)) {
      if (await limited(ctx, request, get ? 'tickets' : 'ticketsWrite')) return web.message(ctx, 429, 'Slow down', 'Too many requests. Try again in a minute.');
      return handleTickets(ctx, request, url, path);
    }
    if (/^\/(marketplace|portfolios)(\/|$)/.test(path)) {
      if (await limited(ctx, request, get ? 'market' : 'marketWrite')) return web.message(ctx, 429, 'Slow down', 'Too many requests. Try again in a minute.');
      return (path.startsWith('/portfolios') ? handlePortfolios : handleMarketplace)(ctx, request, url, path);
    }
    if (!get) return new Response('Method not allowed', { status: 405 });

    const bucket = path.startsWith('/auth/') ? 'auth' : path.startsWith('/api/') ? 'api' : path.startsWith('/modlogs') ? 'modlogs' : null;
    if (bucket && await limited(ctx, request, bucket)) return web.message(ctx, 429, 'Slow down', 'Too many requests. Try again in a minute.');

    if (path === '/signup') return web.signupPage(ctx, request, url);
    if (path === '/auth/discord') return startLogin(ctx, url);
    if (path === '/auth/callback') {
      try { return await finishLogin(ctx, request, url); }
      catch (e) {
        if (!(e instanceof AuthError)) throw e;
        return web.message(ctx, 400, 'Sign-in didn’t finish', e.message, '<a class="btn" href="/signup">Try again</a>');
      }
    }
    if (path === '/connections') return verify.connectionsPage(ctx, request, url);
    if (path === '/spin') return verify.spinPage(ctx, request, url);
    if (path === '/inventory') return verify.inventoryPage(ctx, request);
    if (path === '/adminlogs') return verify.adminLogs(ctx, request);
    const item = path.match(/^\/inventory\/([a-f0-9]{32})$/);
    if (item) return verify.itemPage(ctx, request, item[1]);
    if (path === '/history') return web.historyPage(ctx, request, url);
    if (path === '/api/me/history') return web.historyApi(ctx, request, url);
    if (path === '/blogs' || path === '/blogs/') return blogIndex(ctx);
    if (path.startsWith('/blogs/')) return blogPost(ctx, path.slice(7));
    const match = path.match(/^\/modlogs\/([^/]+)(?:\/evidence\/([^/]+))?$/);
    if (match) return match[2] ? web.evidenceFile(ctx, request, match[1], match[2]) : web.modlogPage(ctx, request, match[1]);
    // Everything else under these prefixes, including the bare /modlogs index, does not exist.
    return web.notFound(ctx);
  }

  return {
    async fetch(request, env, execution) {
      const url = new URL(request.url);
      if (env.SITE_URL && `verify.${new URL(env.SITE_URL).hostname}` === url.hostname) {
        if (url.pathname === '/styles.css' || url.pathname.startsWith('/assets/')) return env.ASSETS.fetch(request);
        if (url.pathname !== '/') return new Response('Not found', { status: 404 });
        const ctx = context(env, url.origin);
        return ctx.missing ? new Response('Not set up yet.', { status: 503 }) : verify.verifyLanding(ctx);
      }
      if (appealOrigin(env) === url.origin) {
        const read = request.method === 'GET' || request.method === 'HEAD';
        if (read && APPEAL_STATIC.has(url.pathname)) return env.ASSETS.fetch(request);
        const ctx = context(env, url.origin);
        if (ctx.missing) {
          console.error('Not configured:', ctx.missing.join(', '));
          return new Response('The appeals portal isn’t set up yet.', { status: 503, headers: web.SECURITY_HEADERS });
        }
        try {
          if (await limited(ctx, request, url.pathname.startsWith('/auth/') ? 'auth' : request.method === 'POST' ? 'appealWrite' : 'appeal'))
            return new Response('Too many requests. Try again in a minute.', { status: 429, headers: { ...web.SECURITY_HEADERS, 'retry-after': '60' } });
          return await handleAppeals(ctx, request, url);
        } catch (e) {
          console.error('appeals', e.stack ?? e.message);
          return new Response('Something went wrong. Please try again.', { status: 500, headers: web.SECURITY_HEADERS });
        }
      }
      if (staffOrigin(env) === url.origin) {
        const read = request.method === 'GET' || request.method === 'HEAD';
        if (read && STATIC.has(url.pathname)) return env.ASSETS.fetch(request);
        const ctx = context(env, url.origin);
        if (ctx.missing) {
          console.error('Not configured:', ctx.missing.join(', '));
          return new Response('The staff portal isn’t set up yet.', { status: 503, headers: web.SECURITY_HEADERS });
        }
        try {
          if (await limited(ctx, request, url.pathname.startsWith('/auth/') ? 'auth' : request.method === 'POST' ? 'staffWrite' : 'staff'))
            return new Response('Too many requests. Try again in a minute.', { status: 429, headers: { ...web.SECURITY_HEADERS, 'retry-after': '60' } });
          return await handleStaff(ctx, request, url);
        } catch (e) {
          console.error('staff', e.stack ?? e.message);
          return new Response('Something went wrong. Please try again.', { status: 500, headers: web.SECURITY_HEADERS });
        }
      }
      if (!/^\/(auth|api|modlogs|blogs|history|signup|connections|spin|inventory|adminlogs|cross-posting|marketplace|portfolios|tickets|internal|app-shell)(\/|$)/.test(url.pathname)) return env.ASSETS.fetch(request);
      const ctx = context(env, url.origin);
      if (ctx.missing) {
        console.error('Not configured:', ctx.missing.join(', '));
        return new Response('This part of DevLounge isn’t set up yet.', { status: 503, headers: web.SECURITY_HEADERS });
      }
      try {
        return await route(ctx, request, url);
      } catch (e) {
        console.error(url.pathname.split('/')[1], e.stack ?? e.message);
        return new Response('Something went wrong. Please try again.', { status: 500, headers: web.SECURITY_HEADERS });
      }
    },
    async scheduled(event, env, execution) {
      const ctx = context(env, env.SITE_URL);
      if (ctx.missing) return;
      if (event.cron === '* * * * *') execution.waitUntil(deliverWaiting(ctx));
      else execution.waitUntil(housekeeping(ctx));
    },
  };
}
