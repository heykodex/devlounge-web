# DevLounge website

The public site for DevLounge, plus everything that needs a login: Discord sign-in, private modlog pages, each member's moderation history and the staff portal. It is one [Cloudflare Worker](https://developers.cloudflare.com/workers/) on the free plan, with a free [Turso](https://turso.tech) database.

The moderation bot that creates the records lives in [`heykodex/loungebot`](https://github.com/heykodex/loungebot). The two share one database and nothing else.

| Page | What it is |
| --- | --- |
| `/` | Landing page, privacy policy and terms |
| `/network`, `/api/network` | The Network Tree: servers connected to the DevLounge Network, with their name, icon and member count. The list comes from the Network bot |
| `/api/online` | How many people are online in Discord, for the box on the landing page. Two numbers, no names |
| `/signup`, `/history` | Sign in with Discord and see your own warnings, mutes and bans |
| `/modlogs/<id>` | A private modlog, readable by anyone holding its random link. Staff see notes and edit history too |
| `/tickets` | Private chat with staff. Members open one here or with the DevLounge bot in Discord; staff answer in the staff portal under Support |
| `/scams` | Scam awareness: common scams, what to do, videos and official guides |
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

## Marketplace

The Marketplace (`/marketplace`) lets members post Looking For Developers and For Hire listings and apply for skill roles; Marketplace Staff review them in the staff dashboard under **Marketplace** (`/market/...`). `marketplace.mjs` is the public site, `marketplace-data.mjs` the shared rules (validation, queue positions, Discord publishing, skill roles, evidence deletion), `staff-marketplace.mjs` the review pages, `marketplace-api.mjs` the signed endpoint the DevLounge bot calls, and `config/marketplace-roles.ts` the one place for skill roles, listing channels and `#posting-logs`. Queue positions are counted, never stored. Setup is in `docs/SETUP.md`.

Portfolios and matchmaking (`/portfolios`) are in `portfolios.mjs`, and `staff-portfolios.mjs` is where Marketplace Staff check projects (`/market/portfolios`). A portfolio is public once one of its projects is approved. `fit()` decides who matches and why.

The rules at `/marketplace/rules` are in `market-rules.mjs`. The DevLounge bot's `/panel` market rules message has a short version, so change them together. Old `/cross-posting` links lead there.

## Staff portal

`staff.<domain>` is the staff dashboard. Everyone signs in with Discord, and their roles are read from Discord on every request, so promotions show up straight away and losing every access role ends the session. If Discord is unreachable it asks the visitor to retry and never falls back to old role data. Role IDs go in `config/staff-roles.ts` and `config/department-roles.ts`; what each rank may do goes in `config/staff-permissions.ts`, which holds no role IDs.

### Verification, alts and the launch spin

- `verify.<domain>` is a small landing page with a Start verification button. Sign-in itself always happens on the main site, because the session cookie belongs to it. After login the member lands on `/connections`, where Roblox linking shows as "Coming soon" and goes nowhere.
- On every sign-in the address Cloudflare saw is compared with the saved ones. The first account on an address keeps it. Another account arriving from the same address is recorded as that account's **alt** and its own address is never stored. Staff see links with `/view alts` in Discord (Discord IDs only, never addresses). Addresses and the event log are on `/adminlogs`, a plain HTML page for Administrators, checked against Discord on every request.
- The first 100 real accounts to sign in get one spin (50% BrikAI 500 credits, 30% VigiMod 5-day Pro trial, 15% BrikAI 1,500 credits, 4% 50 Robux, 1% 200 Robux), drawn on the server. Prizes go to `/inventory`, where each says to contact Kodex on Discord. Nothing is paid out automatically.
- Marketplace and Shop are "Coming soon" pages that say plainly they're under work and not promises.
- Shared addresses (family, school, mobile carriers) can wrongly flag two real people as alts, so treat `/view alts` as a lead, not proof.

### Appeals portal

- `appeal.<domain>` is where members appeal their own warnings, mutes and bans. They sign in with Discord (its own session and redirect `https://appeal.<domain>/auth/callback`), pick an eligible record, explain, and can attach up to 5 links and 3 images (checked by content, stored in the database, never as Discord links). Each moderation action can be appealed **once**; a Senior Moderator can reopen a closed ticket.
- Tickets point at `moderation_records`; nothing is copied. Members see only their own tickets (someone else's ticket is a 404), reply while it's open, and can't edit or delete messages. Moderators appear to members as "DevLounge Moderation".
- Staff: Moderator > Ban / Mute / Warning Appeals, with status filters, sorting and search. **A claimed ticket is private to its assignee and to Senior/Head Moderators, Administrators and management**, enforced in the SQL of every list and on every page, file and form; refused attempts are written to the audit trail. Ordinary moderators claim a ticket before messaging, deciding or closing; Seniors can act without claiming and can reassign and reopen.
- A decision is Accepted or Rejected (a rejection needs an explanation). Accepting can lift the original action, but only for someone with a moderation rank, with an explicit confirmation box, through the DevLounge bot's existing `edit` + `revoke`, so the original record stays and is marked lifted. Nothing is lifted automatically.
- Members get a portal notification and a Discord DM with a link (the DM never contains the message text). Failed DMs are retried hourly for a day; members with closed DMs still see the notification in the portal.
- Messages, evidence, assignments, decisions and the audit trail are append-only (database triggers). The ticket page updates by polling every 8 seconds.
- Tickets: who handles each kind is `TICKET_TEAMS` in `src/worker/staff-permissions.mjs`; the questions are in `src/worker/tickets-data.mjs` (the DevLounge bot shows the same ones). Optional variable `TICKETS_CHANNEL_ID` posts "new ticket" to a private staff channel, without what it says.
- Optional variable `APPEALS_CHANNEL_ID` posts "new appeal" pings (no appeal text) to a staff channel. `APPEAL_URL` overrides the default host.

What's in the dashboard (the brief is in [docs/roadmap/STAFF_DASHBOARD.md](docs/roadmap/STAFF_DASHBOARD.md)):

| Area | Pages |
| --- | --- |
| Everyone | Assigned Tasks (counts, task window, details, Mark done), Documents (guides per team and for all staff, in Markdown), notifications |
| Moderator | Commands (warn, mute, ban, note, edit, edit note, timeline, run by the DevLounge bot), Modlogs (search, member history, staff view with timeline), Appeals (placeholder), Assign Tasks |
| Event Team | Event Calendar, Events (propose, approve, schedule, assign, conclude), QOTDs, Winner Log, Blog (Markdown, review, public `/blogs`), Assign Tasks, Approval |

How it is built:

- `staff-permissions.mjs` answers every "may this person…?" question; `staff-app.mjs` is the one router, which re-checks roles, permissions and the CSRF token for every request. Pages are server-rendered; the one script (`staff.js`) only remembers collapsed categories, closes the mobile menu and drives the Markdown preview.
- Actions and their audit rows are written together. The audit log, winner payment history and event winners cannot be updated or deleted, even directly in the database.
- Moderation actions are not duplicated here: the dashboard calls the DevLounge bot's signed `/internal/staff-action`, so the slash commands and the dashboard share one set of rules and one database.
- **Documents** are written in the portal (`staff-documents.mjs`). A team's head writes for their team; Administrators, founders and management write for every team and for all staff. The team (trials included) and everyone with a global view role can read them. Drafts are only visible to people who can edit them. The rules are `DOCUMENT_AUDIENCES` in `staff-permissions.mjs`.
- The "Welcome Back" screen is decided on the server from the time since the person's last page view (`STAFF_WELCOME_HOURS`, default 4.5), not from the login session.

Assumptions you can change in `config/staff-permissions.ts`: Department Heads, Equity and Administrators can open every department's pages (read-only unless another rule gives them more); only Administrators see winner payment details or mark winners paid; Senior and above can assign tasks and approve.

## Before you launch

- Put your Discord invite link in `site.config.json` (`discordInvite`). Until then the join buttons show a notice, and `npm run build:prod` refuses to run.
- The contact route is Discord, because no email address was given.
- The privacy policy and terms are plain-language drafts. Have them reviewed.
- Check that `marketplace.devlounge.cc` and `shop.devlounge.cc` are live before launch, since the site links to both.

## Not verified yet

- The tests run the real code against a real libSQL database in Node, with Discord simulated. It has **not** been run in the Workers runtime against Turso, or against live Discord.
- The deployed Worker has not been tested on Cloudflare yet.
- The dashboard has been tested end to end in Node with Discord and the DevLounge bot simulated, and checked visually in a browser. Live Discord and the DevLounge bot link have not been exercised.

## Known limits

- The logo was masked out of the supplied 720×480 artwork (not redrawn), so it is only 269×233 px. Swap in an original SVG or large PNG as `src/assets/logo.png` / `logo.webp` for sharper display.
- The hero side strips are also crops of that artwork and are deliberately dimmed.
- Listings, products and channel names on the page are illustrations, not live data.
- Font: Nunito Sans, SIL Open Font License (`src/assets/font-LICENSE.txt`).
