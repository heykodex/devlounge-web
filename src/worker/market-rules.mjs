/** The Market Rules at /marketplace/rules. The DevLounge bot's /marketrules message has a short version of these: change them together. */
import { renderMarkdown } from './markdown.mjs';

export const RULES = `These rules apply to everyone who posts or answers a listing on the DevLounge Marketplace, on this website and in our Discord server.

## The short version

- Be honest about what you offer, what it costs and what you own.
- No scams, stolen work, malware, harassment or sexual content.
- Never share a password, cookie or login code with anyone.
- DevLounge doesn’t handle payments and can’t guarantee a deal.

## 1. Posting a listing

- **Looking For Developers** is for paid work you need someone to do.
- **For Hire** is for work you offer. The website form needs at least one picture of something you made. In Discord it’s optional, and staff check listings with a picture first.

There are two ways to post:

- **In Discord:** type it in our Hiring or For Hire channel, in your own words. The bot deletes your message, checks it and posts it as a clean listing with **Contact**, **Delete** and **Report** buttons.
- **On this website:** fill in the form.

Every listing needs a clear title, a category, a description that says what you want or offer, and a real price.

Every listing is checked before it’s posted. An automatic check reads the ones typed in Discord and can post them right away. If it isn’t sure, or there’s a picture or a link to look at, staff check it first. Staff check every listing sent on this website. Listings can’t be edited after you send them, so if something changes, take yours down and post it again. Take it down when it’s filled too, and don’t post the same listing twice while it’s still up.

## 2. What isn’t allowed

**Scams and lying**
- Fake offers, misleading prices, or changing the deal after someone agrees
- Pretending to be another person, studio or DevLounge staff
- Fake portfolios, reviews or experience

**Stolen work**
- Selling or sharing assets you don’t have the right to
- Claiming someone else’s work, or copying their listing

**Anything harmful**
- Malware, phishing links, or trying to get into someone’s account
- Exploits, cheats, or selling accounts
- Buying or selling fake visits, likes, followers or members
- Gambling, betting and case-opening sites, including ads for them and work on them. Random items inside a Roblox game are fine if they follow Roblox’s rules.

**Abuse**
- Harassment, threats, hate speech or slurs
- Sexual content of any kind
- Sharing someone’s personal information without their permission
- Spam, or trying to get around moderation, limits or a block

Discord’s and Roblox’s own rules apply too, including their minimum ages.

## 3. Payments and deals

Agree on the price, the work, the deadline, revisions and who owns the result **before** you start, and keep it in writing.

Deals are between the people who make them. DevLounge isn’t part of them. It doesn’t hold money, check every seller, or guarantee that anyone will pay or finish the work. If you think you were scammed, report it.

## 4. Talking to people

- Be respectful, and accept a no.
- Don’t share your address, phone number, real-life school or passwords.
- Don’t pressure anyone to share personal details or move to another app.

If anyone makes you uncomfortable, stop replying, report it, and tell an adult you trust if you’re under 18.

## 5. Your listing

You still own what you post. By posting, you allow DevLounge to show your listing on this website and in our Discord server while it’s up. You can take it down at any time with **Delete** in Discord or under My listings.

## 6. Reports and decisions

Use **Report** in Discord or **Report this listing** on the website. Don’t send reports you know are false.

Depending on how serious it is, staff can reject or remove your listing, or warn, mute or ban you in DevLounge. Serious cases, such as scams, threats or malware, can go straight to a ban.

If your listing is refused or rejected, you’re told why. If you think that’s wrong, [open a ticket](/tickets/new/market).

## 7. Changes

We may update these rules as the Marketplace grows. Questions? [Open a ticket](/tickets/new/market).
`;
export const rulesHtml = renderMarkdown(RULES);
