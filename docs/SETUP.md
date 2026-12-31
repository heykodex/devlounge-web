# Deploying the website from GitHub

No domain needed to start. The site gets a free `workers.dev` address. Everything except the staff portal works on it; the portal needs its own hostname, so it waits for a domain.

You need a Cloudflare account, a Turso account, a Discord server you manage and Node 22.18 or newer on your computer (once, to create the tables).

## 1. Database
Skip this if you already did it for the DevLounge bot. The two projects share one database.

```sh
turso db create devlounge
turso db show devlounge --url          # TURSO_DATABASE_URL
turso db tokens create devlounge       # TURSO_AUTH_TOKEN
npm ci
TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... npm run db:migrate
```

## 2. Discord application
Use the same application as the DevLounge bot. In the [Developer Portal](https://discord.com/developers/applications) open **OAuth2**:
- Copy the **Client Secret**.
- Add the redirect `https://devlounge-web.<your-workers-subdomain>.workers.dev/auth/callback`.

## 3. Staff role IDs
In Discord, turn on Developer Mode, right-click each staff role and choose **Copy Role ID**. Replace each `CONFIGURE_ROLE_ID` in `config/staff-roles.ts` and `config/department-roles.ts`, commit and push. These files are bundled into the Worker, so they must be right before the staff portal can admit anyone. Everything else works without them.

## 4. Deploy from this repository
In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, choose `heykodex/devlounge-web`. Keep the Worker name **`devlounge-web`** (it must match `name` in `wrangler.jsonc`) and the default deploy command `npx wrangler deploy`. The site is built automatically before each deploy, and every push to `main` redeploys.

Your site is at `https://devlounge-web.<your-workers-subdomain>.workers.dev`.

## 5. Settings
Worker → **Settings → Variables and Secrets**. Add these as **Secrets**:

| Name | Value |
| --- | --- |
| `DISCORD_APP_ID` | Application ID |
| `DISCORD_BOT_TOKEN` | Bot token (used to read members' roles, never to post) |
| `DISCORD_CLIENT_SECRET` | OAuth2 client secret |
| `DISCORD_GUILD_ID` | Your server ID |
| `TURSO_DATABASE_URL` | From step 1 |
| `TURSO_AUTH_TOKEN` | From step 1 |
| `MANAGEMENT_USER_IDS` | Your Discord user ID (comma-separate several) |

For the staff dashboard's moderation Commands, also add:

| Name | Value |
| --- | --- |
| `BOT_API_URL` | The DevLounge bot's address, for example `https://loungebot.<your-workers-subdomain>.workers.dev` |
| `KLIPY_API_KEY` | Optional. A key from partner.klipy.com for the GIF search in the staff chats. Without it, people can still paste GIF links |
| `DONATION_KEY` | Optional. A long random string. The Roblox donation game sends it with each donation, and the DevLounge bot posts them in the channel set in `config/donations.ts`. Save the same value in the game's secrets store as `DonationKey`, for the domain `devlounge.cc` |
| `BLOXLINK_API_KEY` | Optional. A server API key for the DevLounge server from Bloxlink's developer page (`blox.link/dashboard/user/developer`). Bloxlink has to be in the server. With it, signing in finds the member's Roblox account; without it, that step says "Coming soon" |
| `REQUIRE_ROBLOX` | Optional. `true` makes a linked Roblox account necessary for the Community Verified role. Without it, linking is offered but not needed |
| `STAFF_API_SECRET` | A long random string. Set the same value on the DevLounge bot |

Set `VERIFIED_ROLE_ID` to the ID of your **Community Verified** role: real accounts get it when they sign in. Accounts that look like someone's alt are held until a moderator decides, on the staff portal's **Verification** page. The DevLounge bot's role must sit above it with Manage Roles. Optional: `KODEX_DISCORD_ID` (your Discord user ID, which turns "Contact Kodex on Discord" on a prize into a direct link; without it the page just tells the member to message you), and `STAFF_WELCOME_HOURS` (hours away before the "Welcome Back" screen shows again, default 4.5). Without the two settings above everything else works, and the Commands page says what's missing.

## Marketplace
The Marketplace needs no new secrets, but it does need real IDs and one migration.

1. **Migration:** run `npm run db:migrate` (applies `0006_marketplace.sql`) before the new code goes live.
2. **`config/marketplace-roles.ts`:** replace each `CONFIGURE_ROLE_ID` (21 skill roles: seven skills, three tiers) and `CONFIGURE_CHANNEL_ID` (`#posting-logs`) with the real Discord IDs. All categories share one Hiring and one For Hire channel (`HIRING` and `FOR_HIRE`); a category can also have its own channel in `LISTING_CHANNELS`. Set the two badge roles in `BADGE_ROLES` (Trusted Developer, and Famous Developer which shows “Contributed to 5M+ Visits”). Optionally set `MARKETPLACE_STAFF_CHANNEL_ID` to be pinged about new submissions and reports. Anything left as a placeholder is reported in the dashboard rather than failing silently: a skill without a role can't be granted, and a category without a channel can't be published.
3. **Marketplace Staff roles:** fill the four `MARKETPLACE_STAFF` role IDs in `config/department-roles.ts`, and give those people one of the staff access roles so they can sign in at staff.devlounge.cc.
4. **Permissions in Discord:** the DevLounge bot needs Send Messages and Embed Links in the listing channels and `#posting-logs`, and Manage Roles with its role **above** the 21 skill roles. Nothing else is needed.
5. **The DevLounge bot:** it must have the same `STAFF_API_SECRET` as this site (already needed for the dashboard). Run **Register Discord commands** so `/post`, `/apply` and `/status` appear. The DevLounge bot has no migration for this.

### Listings typed in Discord
People can type a listing in a market channel. The bot sends it to `/internal/marketplace` (action `typed`), and `src/worker/market-typed.mjs` checks, saves and posts it.

- **Who decides:** `src/worker/market-check.mjs` asks an AI model on Cloudflare Workers AI (the `AI` binding in `wrangler.jsonc`). A listing goes live by itself only when the AI finds nothing wrong, the price is really in the text, no word is on the watch list, and it has no pictures and no links outside roblox.com. Everything else waits for staff, who see why. When the AI is down or over its limit, staff decide too.
- **For Hire:** a picture is optional here, unlike on the form. With one, staff check it first.
- **Limit:** the free plan has 10,000 Neurons a day for the whole account. By our estimate that is about 150 listings.
- **Staff first:** set `TYPED_LISTINGS` to `staff` in `wrangler.jsonc` and every typed listing waits for staff.
- **Turning it on:** apply migration `0020_typed_listings.sql`, deploy this site, then the bot. In Discord, give the bot **Manage Messages** in the market channels and let members **Send Messages** there. Text channels only: in a forum, use the form.

**Verification site:** add `verify.devlounge.cc` as a third custom domain on the `devlounge-web` Worker (Settings, Domains and Routes). Then run `/verifymessage` in Discord, in the channel where people should verify. Migration `0004_verification.sql` must be applied first (`npm run db:migrate`). Re-register the bot's commands after deploying the DevLounge bot, because `/verifymessage` and `/view alts` are new.

**Updating an existing deployment to the dashboard:** run `npm run db:migrate` (it applies `0003_staff_dashboard.sql`) **before** the new code goes live, otherwise the dashboard pages fail. The migration only adds tables.

`SITE_URL` is a plain variable set in `wrangler.jsonc`. It must be exactly the address people visit, without a trailing slash.

## 6. Check it
Open the site, then `/signup` and sign in with Discord. After the DevLounge bot has issued a warning to that account, `/history` lists it and the link in the DM opens the modlog.

## 7. When you buy a domain
1. Add the domain to Cloudflare (change the nameservers at your registrar).
2. Worker → **Settings → Domains & Routes → Add → Custom domain**: add `yourdomain` and `staff.yourdomain`.
3. Change `SITE_URL` in `wrangler.jsonc` to `https://yourdomain` and push. Do the same in the `loungebot` repository, because modlog links in DMs use it.
4. In the Developer Portal add the redirects `https://yourdomain/auth/callback` `https://staff.yourdomain/auth/callback` and `https://appeal.yourdomain/auth/callback`. Also add `appeal.yourdomain` as a custom domain on the `devlounge-web` Worker (the same way as `staff.` and `verify.`).
5. Open `https://staff.yourdomain` and log in with Discord.

If you want `STAFF_URL` to be something other than `staff.<your domain>`, add it as a variable.
