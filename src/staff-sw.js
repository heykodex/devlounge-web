// Shows push notifications from the staff portal. The push is empty: what it says is fetched here, signed in as you.
const shown = (title, options) => self.registration.showNotification(title, { icon: '/assets/logo.png', ...options });
self.addEventListener('push', event => event.waitUntil((async () => {
  let list = [];
  try {
    const sub = await self.registration.pushManager.getSubscription();
    const res = await fetch('/api/push', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'next', endpoint: sub.endpoint }) });
    if (res.status === 401 || res.status === 403) { await sub.unsubscribe(); return shown('DevLounge Staff', { body: 'You’re logged out. Log in and turn push on again to keep getting notifications.', tag: 'staff', data: '/' }); }
    if (res.ok) list = (await res.json()).notifications;
  } catch { /* offline: the plain one below */ }
  if (!list.length) return shown('DevLounge Staff', { body: 'You have a new notification.', tag: 'staff', data: '/notifications' });
  await Promise.all(list.map(n => shown(n.title, { body: n.body, tag: `n${n.id}`, data: n.link })));
})()));
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data || '/notifications', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window' })).find(c => new URL(c.url).pathname === url.pathname);
    if (!open) return self.clients.openWindow(url.href);
    await open.focus();
    return open.navigate(url.href).catch(() => {});
  })());
});
