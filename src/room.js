// The staff chats: live updates, pings, replies, reactions, emojis and GIFs. Reading and sending also work without this file.
(() => {
  const thread = document.querySelector('[data-room]');
  if (!thread) return;
  const base = thread.dataset.room, form = document.querySelector('[data-room-form]');
  const html = new Map([...thread.children].map(li => [li.id, li.outerHTML])); // what the server sent, to change only what is different
  let version = thread.dataset.version, busy = false, again = false;
  thread.classList.add('live');

  // Times in your own time zone, the colors of names, and a line between days
  const clock = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }), date = new Intl.DateTimeFormat([], { dateStyle: 'long' }), day = d => d.toDateString();
  function dress() {
    const today = new Date(), yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
    thread.querySelectorAll('.day').forEach(d => d.remove());
    let last = null;
    for (const li of [...thread.children]) {
      const t = li.querySelector('time'), at = new Date(t.dateTime);
      t.title = at.toLocaleString();
      t.textContent = li.classList.contains('more') || day(at) === day(today) ? clock.format(at) : day(at) === day(yesterday) ? `Yesterday at ${clock.format(at)}` : `${at.toLocaleDateString()} ${clock.format(at)}`;
      li.querySelectorAll('[data-color]').forEach(b => { b.style.color = b.dataset.color; });
      if (last && last !== day(at)) { const line = document.createElement('li'); line.className = 'day'; line.textContent = date.format(at); li.before(line); }
      last = day(at);
    }
  }
  dress();

  const bottom = () => { thread.scrollTop = thread.scrollHeight; };
  function jump(id, behavior = 'auto') {
    const li = document.getElementById(id);
    if (!li || !thread.contains(li)) return false;
    li.scrollIntoView({ block: 'center', behavior });
    li.classList.remove('found'); void li.offsetWidth; li.classList.add('found');
    return true;
  }
  if (!jump(location.hash.slice(1))) bottom();
  addEventListener('hashchange', () => jump(location.hash.slice(1)));

  function show(fresh) {
    const low = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80; // don't pull someone away from older messages
    const list = document.createElement('template');
    list.innerHTML = fresh; // made by the portal, with everything people wrote escaped
    const ids = new Set();
    for (const li of [...list.content.children]) {
      const old = document.getElementById(li.id), text = li.outerHTML;
      ids.add(li.id);
      if (!old) thread.append(li); else if (html.get(li.id) !== text) old.replaceWith(li);
      html.set(li.id, text);
    }
    for (const li of thread.querySelectorAll('.m')) if (!ids.has(li.id)) { html.delete(li.id); li.remove(); }
    dress();
    document.querySelector('[data-room-empty]').hidden = ids.size > 0;
    if (low) bottom();
  }
  async function tick() {
    if (busy) { again = true; return; }
    if (document.hidden) return;
    busy = true;
    try {
      const res = await fetch(`${base}/poll?v=${version}`, { credentials: 'same-origin' });
      if (res.ok) { const data = await res.json(); if (!data.same) { show(data.html); version = data.version; } }
    } catch { /* offline: the next try catches up */ }
    busy = false;
    if (again) { again = false; await tick(); }
  }
  setInterval(tick, 8000);
  document.addEventListener('visibilitychange', tick);

  const note = document.createElement('p');
  note.className = 'chat-error'; note.setAttribute('role', 'alert'); note.hidden = true;
  if (form) form.append(note); else thread.after(note);
  const say = text => { note.textContent = text; note.hidden = false; };
  async function post(url, data) {
    note.hidden = true;
    try {
      const res = await fetch(url, { method: 'POST', body: data, headers: { 'x-chat': '1' }, credentials: 'same-origin' });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(answer.error || (res.status === 401 ? 'You’ve been signed out. Copy your message, then reload the page.' : res.status === 429 ? 'That’s a lot at once. Wait a minute.' : 'That didn’t work. Try again.'));
      await tick();
      return true;
    } catch (e) { say(e instanceof TypeError ? 'You seem to be offline. Try again.' : e.message); return false; }
  }

  thread.addEventListener('submit', e => { e.preventDefault(); if (confirm('Delete this message?')) post(e.target.action, new FormData(e.target)); });
  thread.addEventListener('click', e => {
    const quote = e.target.closest('a.re');
    if (quote) { e.preventDefault(); if (!jump(quote.hash.slice(1), 'smooth')) say('That message is too old to show here.'); }
  });
  if (!form) return;

  const box = form.querySelector('textarea'), button = form.querySelector('button[type=submit]'), answers = form.elements.reply_to, bar = form.querySelector('[data-replying]');
  const touch = !matchMedia('(hover:hover)').matches, picker = () => import('/picker.js');
  const grow = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight}px`; };

  // Reactions and replies
  function react(id, emoji) {
    const mine = [...document.querySelectorAll(`#m${id} .chip`)].find(b => b.dataset.react === emoji)?.getAttribute('aria-pressed') === 'true';
    const data = new FormData(); data.set('csrf', form.elements.csrf.value); data.set('emoji', emoji); data.set('on', mine ? '0' : '1');
    post(`${base}/${id}/react`, data);
  }
  thread.addEventListener('click', async e => {
    const b = e.target.closest('button'), li = b?.closest('.m'), id = li?.dataset.id;
    if (!li) return;
    if (b.dataset.react) react(id, b.dataset.react);
    else if ('pick' in b.dataset) { const p = await picker(); li.classList.add('picking'); p.open(b, { emoji: tag => react(id, tag), closed: () => document.querySelectorAll('.picking').forEach(x => x.classList.remove('picking')) }); }
    else if ('reply' in b.dataset) { answers.value = id; bar.firstElementChild.textContent = `Replying to ${li.dataset.name}`; bar.hidden = false; box.focus(); }
  });
  const stop = () => { answers.value = ''; bar.hidden = true; };
  bar.querySelector('button').addEventListener('click', () => { stop(); box.focus(); });

  // Emojis and GIFs in a message
  function insert(text) { const end = box.selectionEnd, gap = box.value.slice(0, box.selectionStart).match(/\S$/) && text.startsWith(':') ? ' ' : ''; box.setRangeText(gap + text + (text.startsWith(':') ? ' ' : ''), box.selectionStart, end, 'end'); grow(); if (!touch) box.focus(); }
  async function gif(url) { const data = new FormData(form); data.set('body', url); if (await post(form.action, data)) { stop(); bottom(); } }
  form.addEventListener('click', async e => { const b = e.target.closest('[data-open]'); if (b) (await picker()).open(b, { emoji: (tag, text) => insert(text), gif }, b.dataset.open); });

  // Pings: type @ and pick a name
  const names = JSON.parse(box.dataset.people), menu = document.createElement('ul');
  menu.className = 'names'; menu.id = 'names'; menu.setAttribute('role', 'listbox'); menu.setAttribute('aria-label', 'People to ping'); menu.hidden = true;
  box.setAttribute('aria-controls', 'names'); box.setAttribute('aria-autocomplete', 'list'); form.append(menu);
  let at = -1, active = 0;
  const close = () => { menu.hidden = true; box.removeAttribute('aria-activedescendant'); };
  const mark = n => { active = (n + menu.children.length) % menu.children.length; [...menu.children].forEach((li, i) => li.setAttribute('aria-selected', i === active)); box.setAttribute('aria-activedescendant', `name-${active}`); menu.children[active].scrollIntoView({ block: 'nearest' }); };
  function suggest() {
    const before = box.value.slice(0, box.selectionStart);
    at = before.lastIndexOf('@');
    const word = before.slice(at + 1).toLowerCase();
    const found = at < 0 || (at > 0 && !/\s/.test(before[at - 1])) || /\n/.test(word) ? [] : names.filter(n => n.toLowerCase().startsWith(word) || n.toLowerCase().includes(` ${word}`));
    if (!found.length) return close();
    menu.replaceChildren(...found.map((n, i) => { const li = document.createElement('li'); li.id = `name-${i}`; li.setAttribute('role', 'option'); li.textContent = n; return li; }));
    menu.hidden = false; mark(0);
  }
  function choose(name) { box.setRangeText(`@${name} `, at, box.selectionStart, 'end'); close(); grow(); box.focus(); }
  box.addEventListener('input', () => { suggest(); grow(); });
  box.addEventListener('blur', () => setTimeout(close, 150));
  menu.addEventListener('pointerdown', e => { e.preventDefault(); });
  menu.addEventListener('click', e => { const li = e.target.closest('li'); if (li) choose(li.textContent); });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    const data = new FormData(form), wrote = box.value;
    if (await post(form.action, data)) { if (box.value === wrote) box.value = ''; grow(); stop(); bottom(); }
    button.disabled = false; box.focus();
  });
  box.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (!menu.hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mark(active + (e.key === 'ArrowDown' ? 1 : -1)); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(menu.children[active].textContent); return; }
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    }
    if (e.key === 'Escape' && !bar.hidden) stop();
    if (e.key === 'Enter' && !e.shiftKey && !touch) { e.preventDefault(); if (box.value.trim()) form.requestSubmit(); }
  });
})();
