# DevLounge website

The public site for DevLounge, plus everything that needs a login: Discord sign-in, private modlog pages, each member's moderation history and the staff portal. It is one [Cloudflare Worker](https://developers.cloudflare.com/workers/) on the free plan, with a free [Turso](https://turso.tech) database.

The moderation bot that creates the records lives in [`heykodex/loungebot`](https://github.com/heykodex/loungebot). The two share one database and nothing else.

| Page | What it is |
| --- | --- |
| `/` | Landing page, privacy policy and terms |
| `/signup`, `/history` | Sign in with Discord and see your own warnings, mutes and bans |
| `/modlogs/<id>` | A private modlog, readable by anyone holding its random link. Staff see notes and edit history too |
| `staff.<your domain>` | Staff portal: Discord login, live department and rank. See [docs/SETUP.md](docs/SETUP.md) |

Deploy it from this repository by following [docs/SETUP.md](docs/SETUP.md). No domain is needed to start.

## Develop

Needs Node 22.18 or newer.

```sh
npm ci
npm start             # builds and serves the site on http://localhost:4173
npm test              # site checks, plus the real Worker against a real libSQL database with Discord simulated
npm run test:browser  # needs `npx playwright install chromium`; checks desktop, tablet, mobile, reduced motion, no JavaScript
npm run check:worker  # builds and bundles the Worker without deploying it
```

| Path | Contents |
| --- | --- |
| `src/pages/`, `src/partials/` | Page templates and the shared head, navigation and footer |
| `src/styles.css`, `src/app.js`, `src/staff.css` | Site and staff portal styles, small interactions |
| `src/assets/` | Logo, artwork strips, social image, font |
| `src/worker/` | The Worker: sign-in, modlog pages, staff portal, scheduled clean-up |
| `config/` | Discord role IDs for the staff portal (the only place they live) |
| `migrations/` | Database schema, shared with the bot |
| `scripts/` | Build, local server, preview, migrate |
| `docs/` | Setup guide and the roadmap for the full staff dashboard |

### Shared database, shared files

`migrations/` is identical in both repositories and each migration is applied once, whichever repository runs `npm run db:migrate`. When you add a migration, copy it to the other repository. `src/worker/util.mjs`, `db.mjs`, `duration.mjs`, `discord.mjs` and `permissions.mjs` are also kept identical to the bot's copies.

## Staff portal

`staff.<domain>` is a minimal Discord-login portal. It reads the visitor's roles from Discord on every visit, so promotions show up straight away and losing every access role ends the session. If Discord is unreachable it asks the visitor to retry and never falls back to old role data. It needs a hostname of its own, so it goes live once you attach a custom domain. Role IDs go in `config/staff-roles.ts` and `config/department-roles.ts`. The full dashboard (tasks, moderator and event-team tools) is specified in [docs/roadmap/STAFF_DASHBOARD.md](docs/roadmap/STAFF_DASHBOARD.md) and is not built yet.

## Before you launch

- Put your Discord invite link in `site.config.json` (`discordInvite`). Until then the join buttons show a notice, and `npm run build:prod` refuses to run.
- The contact route is Discord, because no email address was given.
- The privacy policy and terms are plain-language drafts. Have them reviewed.
- Check that `marketplace.devlounge.cc` and `shop.devlounge.cc` are live before launch, since the site links to both.

## Not verified yet

- The tests run the real code against a real libSQL database in Node, with Discord simulated. It has **not** been run in the Workers runtime against Turso, or against live Discord.
- The deployed Worker has not been tested on Cloudflare yet.

## Known limits

- The logo was masked out of the supplied 720×480 artwork (not redrawn), so it is only 269×233 px. Swap in an original SVG or large PNG as `src/assets/logo.png` / `logo.webp` for sharper display.
- The hero side strips are also crops of that artwork and are deliberately dimmed.
- Listings, products and channel names on the page are illustrations, not live data.
- Font: Nunito Sans, SIL Open Font License (`src/assets/font-LICENSE.txt`).
