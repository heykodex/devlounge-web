// Zero-dependency static build: partials + config -> dist/
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const read = p => readFileSync(join(root, p), 'utf8');
const config = JSON.parse(read('site.config.json'));
if (process.env.DISCORD_INVITE_URL) config.discordInvite = process.env.DISCORD_INVITE_URL;

const invite = config.discordInvite;
const inviteOk = /^https:\/\/(discord\.gg|discord\.com\/invite)\/[\w-]+$/.test(invite);
if (!inviteOk && invite !== '[DISCORD_INVITE_URL]') throw new Error(`Not a Discord invite URL: ${invite}`);
if (!inviteOk) {
  if (process.argv.includes('--strict')) throw new Error('Set DISCORD_INVITE_URL (or discordInvite in site.config.json) before a production build.');
  console.warn('Warning: Discord invite is not set. Invite buttons show a notice until it is.');
}

const out = resolve(root, process.env.OUT_DIR || 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'src/assets'), join(out, 'assets'), { recursive: true });
for (const f of ['styles.css', 'landing.css', 'landing.js', 'marketplace.css', 'app.js', 'staff.css', 'staff-app.css', 'staff.js', 'appeals.css', 'appeals.js', 'tickets.css', 'chat.js', 'room.js', 'picker.js', 'emoji.js', 'push.js', 'staff-sw.js', 'staff.webmanifest']) cpSync(join(root, 'src', f), join(out, f));

const fill = (html, vars) => html
  .replace(/\{\{> (\w+)\}\}/g, (_, name) => fill(read(`src/partials/${name}.html`), vars))
  .replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in vars)) throw new Error(`Unknown template variable: ${key}`);
    return vars[key];
  });

// Frame for the pages the Worker renders (sign-up, history, modlogs).
writeFileSync(join(out, 'app-shell.html'), fill(read('src/shell.html'), config));

const paths = ['/marketplace/rules', '/marketplace/skill']; // the Worker's pages that search engines may list (forSearch in web.mjs)
for (const file of readdirSync(join(root, 'src/pages'))) {
  const source = read(`src/pages/${file}`);
  const meta = JSON.parse(source.match(/^<!--meta (.*) -->/)[1]);
  writeFileSync(join(out, file), fill(source.replace(/^<!--meta .*-->\n/, ''), { ...config, ...meta }));
  if (file !== '404.html') paths.push(meta.path);
}
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${config.siteUrl}/sitemap.xml\n`);
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.sort().map(p => `  <url><loc>${config.siteUrl}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
console.log(`Built ${out}`);
