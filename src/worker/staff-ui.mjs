/** The dashboard's look: layout, sidebar, and the small pieces every page is built from. */
import { esc, stamp } from './web.mjs';
import { navFor } from './staff-permissions.mjs';

const ICON = {
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.01M15 9.5v.01"/>', reply: '<path d="M9 7 4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 6 6v1"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>', send: '<path d="M4 12 20 4l-5 16-3-7-8-1Z"/>',
  bell: '<path d="M6 9a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  docs: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  bridge: '<path d="M3 17h18M5 17V9m14 8V9M5 9c3 5 11 5 14 0"/>',
  inbox: '<path d="M4 13l2-8h12l2 8v6H4z"/><path d="M4 13h5l1 2h4l1-2h5"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4m6-4v4"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
};
export const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name] ?? ''}</svg>`;

export const pill = (text, tone = '') => `<span class="pill ${tone}">${esc(text)}</span>`;
export const when = ts => (ts ? esc(stamp(ts)) : '—');
export const day = ts => (ts ? esc(new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })) : '—');

export const empty = (name, title, text, action = '') =>
  `<div class="empty">${icon(name)}<h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;

export const csrfField = c => `<input type="hidden" name="csrf" value="${esc(c.csrf)}">`;

/** A button that opens a confirmation dialog (pure CSS, works without scripts) and a form that does the thing. */
export function confirm(c, { id, open, title, text, action, confirmLabel, fields = '', danger = false, button = 'btn sm' }) {
  return `<a class="${button}" href="#${esc(id)}">${esc(open)}</a>
<div class="modal" id="${esc(id)}" role="dialog" aria-modal="true" aria-labelledby="${esc(id)}-t"><div class="card">
  <h3 id="${esc(id)}-t">${esc(title)}</h3><p class="sub">${esc(text)}</p>
  <form method="post" action="${esc(action)}" class="stack">${csrfField(c)}${fields}
    <div class="actions"><a class="ghost sm" href="#">Cancel</a><button class="btn sm${danger ? ' danger' : ''}" type="submit">${esc(confirmLabel)}</button></div>
  </form></div></div>`;
}

const toast = flash => (flash ? `<div class="toast${flash.t === 'err' ? ' err' : ''}" role="status">${esc(flash.m)}</div>` : '');

function sidebar(c, active) {
  const cats = navFor(c.p).map(sec => `<details class="cat" data-cat="${esc(sec.id)}" open><summary>${esc(sec.title)}</summary><div class="nav">${
    sec.items.map(i => `<a href="${esc(i.href)}"${i.id === active ? ' aria-current="page"' : ''}>${esc(i.label)}${i.id === 'tasks' && c.open ? `<span class="count">${c.open}</span>` : ''}</a>`).join('')}</div></details>`).join('');
  return `<aside class="side" aria-label="Staff navigation">
  <a class="brand" href="/"><img src="/assets/logo.webp" width="38" height="33" alt=""><span><b>DevLounge</b><small>Staff Portal</small></span></a>
  <div class="me"><img src="${esc(c.p.avatar)}" width="34" height="34" alt=""><span>${esc(c.p.name)}<small>${esc(c.titleLine)}</small></span></div>
  <nav class="nav-wrap">${cats}</nav>
  <div class="side-foot"><form method="post" action="/auth/logout">${csrfField(c)}<button class="ghost sm" type="submit">Log out</button></form></div></aside>`;
}

/** @returns a full HTML page. `body` is trusted markup built with esc(). */
export function layout(c, { title, active, body, status = 200, markdown = false, script = '' }) {
  const welcome = c.welcome ? `<div class="welcome" aria-hidden="true"><div class="w-load"><img src="/assets/logo.webp" width="84" height="73" alt=""><i></i></div>
  <div class="w-hello"><img src="${esc(c.p.avatar)}" width="104" height="104" alt=""><h2>Welcome Back, ${esc(c.p.name)}!</h2></div></div>` : '';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#080A0E"><meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | DevLounge Staff</title><link rel="icon" href="/assets/favicon.png" type="image/png"><link rel="manifest" href="/staff.webmanifest"><link rel="apple-touch-icon" href="/assets/apple-touch-icon.png"><link rel="stylesheet" href="/staff.css"><link rel="stylesheet" href="/staff-app.css"><script src="/staff.js" defer></script>${script ? `<script src="${esc(script)}" defer></script>` : ''}</head>
<body class="app">${welcome}<input class="sr" type="checkbox" id="nav-toggle" aria-label="Open menu">
<div class="shell">${sidebar(c, active)}<div class="work">
  <header class="top"><label class="icon-btn burger" for="nav-toggle" aria-label="Menu">${icon('menu')}</label><h1>${esc(title)}</h1>
    <a class="icon-btn" href="/notifications" aria-label="Notifications${c.unread ? `, ${c.unread} unread` : ''}">${icon('bell')}${c.unread ? `<span class="badge">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</a></header>
  <main class="page">${body}</main></div></div><label class="scrim" for="nav-toggle"></label>${toast(c.flash)}</body></html>`;
  return { html, status, markdown };
}

export const notice = text => `<p class="notice-bar">${text}</p>`;
