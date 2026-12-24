# Deploying the website from GitHub

No domain needed to start. The site gets a free `workers.dev` address. Everything except the staff portal works on it; the portal needs its own hostname, so it waits for a domain.

You need a Cloudflare account, a Turso account, a Discord server you manage and Node 22.18 or newer on your computer (once, to create the tables).

## 1. Database
Skip this if you already did it for LoungeBot. The two projects share one database.

```sh
turso db create devlounge
turso db show devlounge --url          # TURSO_DATABASE_URL
turso db tokens create devlounge       # TURSO_AUTH_TOKEN
npm ci
TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... npm run db:migrate
```

## 2. Discord application
Use the same application as LoungeBot. In the [Developer Portal](https://discord.com/developers/applications) open **OAuth2**:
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
| `BOT_API_URL` | LoungeBot's address, for example `https://loungebot.<your-workers-subdomain>.workers.dev` |
| `STAFF_API_SECRET` | A long random string. Set the same value on LoungeBot |

Set `VERIFIED_ROLE_ID` to the ID of your **Community Verified** role: real accounts get it when they sign in (alts don't). LoungeBot's role must sit above it with Manage Roles. Optional: `KODEX_DISCORD_ID` (your Discord user ID, which turns "Contact Kodex on Discord" on a prize into a direct link; without it the page just tells the member to message you), and `STAFF_WELCOME_HOURS` (hours away before the "Welcome Back" screen shows again, default 4.5). Without the two settings above everything else works, and the Commands page says what's missing.

For DevLounge Network at `/cross-posting`, also add:

| Name | Value |
| --- | --- |
| `NETWORK_API_URL` | The network API's address. It must be HTTPS |
| `NETWORK_API_SECRET` | The same value as `API_SIGNING_SECRET` on the network bot, at least 32 characters |

Without both, `/cross-posting` shows the introduction and guides and says the dashboard isn't connected. No migration is needed.

**Verification site:** add `verify.devlounge.cc` as a third custom domain on the `devlounge-web` Worker (Settings, Domains and Routes). Then run `/verifymessage` in Discord, in the channel where people should verify. Migration `0004_verification.sql` must be applied first (`npm run db:migrate`). Re-register the bot's commands after deploying LoungeBot, because `/verifymessage` and `/view alts` are new.

**Updating an existing deployment to the dashboard:** run `npm run db:migrate` (it applies `0003_staff_dashboard.sql`) **before** the new code goes live, otherwise the dashboard pages fail. The migration only adds tables.

`SITE_URL` is a plain variable set in `wrangler.jsonc`. It must be exactly the address people visit, without a trailing slash.

## 6. Check it
Open the site, then `/signup` and sign in with Discord. After LoungeBot has issued a warning to that account, `/history` lists it and the link in the DM opens the modlog.

## 7. When you buy a domain
1. Add the domain to Cloudflare (change the nameservers at your registrar).
2. Worker → **Settings → Domains & Routes → Add → Custom domain**: add `yourdomain` and `staff.yourdomain`.
3. Change `SITE_URL` in `wrangler.jsonc` to `https://yourdomain` and push. Do the same in the `loungebot` repository, because modlog links in DMs use it.
4. In the Developer Portal add the redirects `https://yourdomain/auth/callback` `https://staff.yourdomain/auth/callback` and `https://appeal.yourdomain/auth/callback`. Also add `appeal.yourdomain` as a custom domain on the `devlounge-web` Worker (the same way as `staff.` and `verify.`).
5. Open `https://staff.yourdomain` and log in with Discord.

If you want `STAFF_URL` to be something other than `staff.<your domain>`, add it as a variable.
