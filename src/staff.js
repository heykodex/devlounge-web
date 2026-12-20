// Small conveniences for the staff dashboard. Every page works without this file.
(() => {
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };

  // Remember which sidebar categories are collapsed.
  document.querySelectorAll('details.cat[data-cat]').forEach(d => {
    if (store.get('cat:' + d.dataset.cat) === 'closed' && !d.querySelector('[aria-current=page]')) d.open = false;
    d.addEventListener('toggle', () => store.set('cat:' + d.dataset.cat, d.open ? 'open' : 'closed'));
  });

  // Close the mobile menu after choosing a page, and show progress while the next page loads.
  const toggle = document.getElementById('nav-toggle');
  const busy = () => document.documentElement.classList.add('is-loading');
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.origin !== location.origin) return;
    if (a.getAttribute('href').startsWith('#')) return;
    if (toggle) toggle.checked = false;
    busy();
  });
  document.addEventListener('submit', e => { if (!e.defaultPrevented) busy(); });
  addEventListener('pageshow', () => document.documentElement.classList.remove('is-loading'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (toggle) toggle.checked = false; if (location.hash.length > 1) history.replaceState(null, '', location.pathname + location.search); } });

  // Live Markdown preview: the server renders it, so what you see is what gets published.
  const source = document.querySelector('[data-preview-source]'), target = document.querySelector('[data-preview-target]');
  if (source && target) {
    let timer, last = '', seq = 0;
    const token = source.dataset.csrf;
    const run = async () => {
      if (source.value === last) return; last = source.value;
      const mine = ++seq;
      target.classList.add('skeleton');
      try {
        const res = await fetch('/api/markdown', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-csrf': token }, body: source.value });
        if (mine === seq && res.ok) target.innerHTML = await res.text();
      } catch {} finally { if (mine === seq) target.classList.remove('skeleton'); }
    };
    source.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  }
})();
