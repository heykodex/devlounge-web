/**
 * The DevLounge Network Marketplace Policy, word for word. The original is docs/marketplace-policy.md in the
 * network's own project. When it changes, copy the whole text here again.
 */
import { esc } from './web.mjs';
import { renderMarkdown } from './markdown.mjs';

export const POLICY = `# DevLounge Network Marketplace Policy

**Draft, not in force yet.** Version 1.0

DevLounge Network shares marketplace listings between Roblox development servers on Discord. You post once, and your listing can appear in other servers that take part.

This policy applies to everyone who posts or answers a listing on the Network, and to every server that connects to it. Servers can add their own rules, but they can't weaken these.

## The short version

- Be honest about what you offer, what it costs and what you own.
- No scams, stolen work, malware, harassment or sexual content.
- Your listing goes to other servers only if you agree. You can take it down whenever you want.
- Never share a password, cookie or login code with anyone.
- DevLounge doesn't handle payments and can't guarantee a deal.

## 1. Posting a listing

Every listing needs:

- a clear title
- a category
- a description that says what you want or offer
- a way to contact you
- a price or budget, or a note that it's negotiable. This is optional for collaborations.

| Category | Use it for |
| --- | --- |
| **Hiring** | Paid work you need someone to do |
| **Services** | Work you offer, including commissions |
| **Assets for sale** | Models, scripts, maps, UI kits and other assets you have the right to sell |
| **Collaboration** | Finding teammates or partners for a project |

Keep your listing up to date, and take it down when it's filled or sold. Listings end after 30 days. Don't post the same listing again while it's still up.

## 2. What isn't allowed

**Scams and lying**
- Fake offers, misleading prices, or changing the deal after someone agrees
- Pretending to be another person, studio or DevLounge staff
- Fake portfolios, reviews or experience

**Stolen work**
- Selling or sharing assets you don't have the right to
- Claiming someone else's work, or copying their listing

**Anything harmful**
- Malware, phishing links, or trying to get into someone's account
- Exploits, cheats, or selling accounts
- Buying or selling fake visits, likes, followers or members
- Gambling, betting and case-opening sites, including ads for them and work on them. Random items inside a Roblox game are fine if they follow Roblox's rules.

**Abuse**
- Harassment, threats, hate speech or slurs
- Sexual content of any kind
- Sharing someone's personal information without their permission
- Spam, or trying to get around moderation, limits or a block

Discord's and Roblox's own rules apply too, including their minimum ages.

## 3. Payments and deals

Agree on the price, the work, the deadline, revisions and who owns the result **before** you start, and keep it in writing.

Deals are between the people who make them. DevLounge isn't part of them. It doesn't hold money, check every seller, or guarantee that anyone will pay or finish the work. If you think you were scammed, report it.

## 4. Talking to people

The **Contact** button connects you with the person who posted, usually in a private Discord thread. If you don't share a server, the bot passes your messages between you.

- Be respectful, and accept a no.
- Don't share your address, phone number, real-life school or passwords.
- Don't pressure anyone to share personal details or move to another app.
- Staff in a server may be able to see threads there.
- You can close a conversation or report it at any time. If it's about your listing, you can also block the other person.

If anyone makes you uncomfortable, stop replying, report it, and tell an adult you trust if you're under 18.

## 5. Your listing and where it goes

- **You decide.** The first time you post, the bot asks if you agree to share your listings with other servers. If you say no, it isn't sent to them. If this policy changes in a way that matters, you're asked again.
- **You still own it.** Sharing a listing doesn't give DevLounge or any server ownership of it. You allow them to show it while it's up.
- **You get the credit.** Each copy shows your name, the server it came from and DevLounge Network.
- **You control it.** Editing your post updates the copies. Deleting it, or using \`/listing\`, takes them down. If a copy can't be removed, for example because the bot was kicked from that server, contact us.

Nobody may edit a copy to change what your listing says. Links to sites that aren't approved may be removed from copies.

Some servers turn a typed listing into a neat card. The card stays in that server unless you agree to share it.

## 6. Reports, decisions and appeals

Use the **Report** button on a listing or in a conversation. Don't send reports you know are false.

If several different people report the same listing, it's hidden everywhere until staff check it. We tell the person who posted it, but not who reported it. If nothing is wrong, we put it back.

Depending on how serious it is, staff can:

1. ask you to fix the listing
2. reject or remove it
3. stop you from using the Network for a while
4. remove you from the Network permanently

Serious cases, such as scams, threats or malware, can go straight to the last step.

We tell you when your listing is rejected or removed, and why. Automatic checks can get it wrong, so you can ask a person to look again with \`/listing\`.

A ban in one server doesn't ban you from the whole Network.

## 7. Rules for partner servers

If you connect your server, you agree to:

- keep active moderators and enforce this policy
- connect only channels meant for listings
- keep the bot's permissions working
- remove listings that break the rules, and help with reports
- leave the creator's name and the original server on every copy
- keep private what your staff see in reports and Contact threads
- never use listings or member information for anything else

Your server stays yours. You choose which categories you send and receive, which servers you share with, and whether your staff approve listings first. You can pause or disconnect at any time. When you disconnect, listings from your server are taken down.

We can suspend or remove a server that keeps breaking this policy, shares banned content on purpose, or puts people at risk. We'll give a warning and a chance to fix it when it's safe to.

## 8. Your information

The bot reads messages in the channels a server connects, and saves only what it needs to run listings, conversations and moderation. It doesn't save your Contact messages unless one of you reports the conversation. In that case, up to 20 recent messages are kept until staff settle the report, for 90 days at most.

Use \`/listing\` to take your listings down and delete what we hold. Some safety records, such as active restrictions, are kept. The Privacy Policy has the details.

## 9. Changes

We may update this policy as the Network grows. We'll tell partner servers about important changes before they start.

Questions? Open a ticket in the DevLounge Discord server.
`;

const cells = line => line.split('|').slice(1, -1).map(c => renderMarkdown(c.trim()).replace(/^<p>|<\/p>$/g, ''));
const table = ([head, , ...rows]) => `<table><thead><tr>${cells(head).map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
/** The site's own Markdown, plus tables, which it doesn't have. */
const render = md => md.split(/\n{2,}/).map(part => (part.startsWith('|') ? table(part.trim().split('\n')) : renderMarkdown(part))).join('\n');

const [, title, body] = POLICY.match(/^# (.+)\n([^]*)$/);
export const policyTitle = title;
export const isDraft = /^\*\*Draft/m.test(POLICY);
export const policyHtml = `<div class="n-doc is-single"><article class="n-prose">${render(body.trim())}</article></div>`;
