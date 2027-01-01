/** Fills the Network Tree with the servers that are connected right now. Without an answer, the page still shows DevLounge and the free spot. */
(() => {
  const tree = document.querySelector('[data-tree]'), $ = s => tree.querySelector(s), branches = $('[data-branches]'), free = branches.lastElementChild;
  const number = n => n.toLocaleString('en'), members = n => `${number(n)} ${n === 1 ? 'member' : 'members'}`;
  const el = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
  const letter = name => { const i = el('i', (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '#').toUpperCase()); i.setAttribute('aria-hidden', 'true'); return i; };

  function branch({ name, icon, members: n, invite, soon }) {
    const link = invite?.startsWith('https://discord.gg/'), li = el('li'), card = el(link ? 'a' : 'div'), words = el('div');
    words.append(el('b', name), el('span', soon ? `${members(n)}, joining soon` : members(n)));
    if (soon) li.className = 'nt-soon';
    if (link) { card.href = invite; card.target = '_blank'; card.rel = 'noopener'; }
    if (icon?.startsWith('https://cdn.discordapp.com/icons/')) {
      const img = new Image(56, 56);
      img.alt = ''; img.loading = 'lazy'; img.src = icon;
      img.addEventListener('error', () => img.replaceWith(letter(name)));
      card.append(img);
    } else card.append(letter(name));
    card.append(words);
    if (link) card.append(el('em', 'Join'));
    li.append(card);
    return li;
  }
  async function load() {
    const res = await fetch('/api/network');
    if (!res.ok) return;
    const { members: home, servers } = await res.json();
    if (Number.isInteger(home)) $('[data-home]').textContent = members(home);
    for (const s of servers) branches.insertBefore(branch(s), free);
    const on = servers.filter(s => !s.soon); // the total is only about servers that are really connected
    if (on.length && Number.isInteger(home)) {
      const total = $('[data-total]'), all = on.reduce((n, s) => n + s.members, home);
      total.append(el('b', `${on.length + 1} servers`), ' and ', el('b', members(all)), ' together. Someone in two servers counts twice.');
      total.hidden = false;
    }
  }
  const grow = () => {
    if (!('IntersectionObserver' in window)) return tree.classList.add('in');
    const near = new IntersectionObserver(([e]) => { if (e.isIntersecting) { near.disconnect(); tree.classList.add('in'); } }, { rootMargin: '0px 0px -15% 0px' });
    near.observe(tree);
  };
  load().catch(() => {}).finally(grow);
})();
