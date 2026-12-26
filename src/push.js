// The "Push on this device" switch in Notification settings.
(async () => {
  const root = document.querySelector('[data-push]');
  if (!root) return;
  const text = root.querySelector('[data-push-text]'), button = root.querySelector('[data-push-button]');
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    text.textContent = ios ? 'Add the staff portal to your Home Screen first.' : 'This browser can’t show push notifications.';
    root.querySelector('[data-push-ios]').hidden = !ios;
    return;
  }
  const api = async (action, sub) => {
    const res = await fetch('/api/push', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, endpoint: sub.endpoint }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'That didn’t work. Reload the page and try again.');
  };
  const key = () => Uint8Array.from(atob(root.dataset.push.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  let sub = null;
  const show = message => {
    button.hidden = Notification.permission === 'denied' && !sub;
    button.textContent = sub ? 'Turn off on this device' : 'Turn on push';
    text.textContent = message || (sub ? 'Push is on. You get notifications here, even when the staff portal is closed.' : button.hidden ? 'Notifications are blocked for this site. Allow them in your browser’s settings, then reload.' : 'Get a notification here, even when the staff portal is closed.');
  };
  try {
    const reg = await navigator.serviceWorker.register('/staff-sw.js');
    sub = await reg.pushManager.getSubscription();
    if (sub) await api('on', sub).catch(() => {}); // someone else may have used this browser
    show();
    button.addEventListener('click', async () => {
      button.disabled = true;
      let problem = '';
      try {
        if (sub) { await api('off', sub); await sub.unsubscribe(); sub = null; } else if (await Notification.requestPermission() === 'granted') {
          await navigator.serviceWorker.ready;
          const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key() });
          try { await api('on', fresh); sub = fresh; } catch (e) { await fresh.unsubscribe(); throw e; }
        }
      } catch (e) { problem = e.name === 'AbortError' || e.name === 'NotAllowedError' ? 'Your browser didn’t allow it. Check its notification settings and try again.' : e.message; }
      button.disabled = false;
      show(problem);
    });
  } catch { text.textContent = 'Push couldn’t start in this browser. A private window can cause that.'; }
})();
