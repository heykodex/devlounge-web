// The chat in tickets and staff rooms: sends without reloading and shows new messages by itself. Without this script the page still works as a form.
(() => {
  const thread = document.querySelector('[data-chat]'), form = document.querySelector('[data-chat-form]');
  if (!thread || !form) return;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  let after = Number(thread.dataset.after) || 0, busy = false, again = false;

  const bottom = () => { thread.scrollTop = thread.scrollHeight; };
  bottom();

  function add(m) {
    const li = make('li', `msg ${m.type}`), who = make('div', 'who');
    const name = make('b', '', m.name);
    if (m.avatar) { const face = make('img'); face.src = m.avatar; face.width = face.height = 22; face.alt = ''; name.prepend(face); }
    who.append(name, make('time', '', m.at)); li.append(who);
    if (m.body) li.append(make('div', 'body', m.body));
    if (m.pics.length) {
      const p = make('p', 'pics tk-pics');
      for (const id of m.pics) { const a = make('a'), img = make('img'); a.href = img.src = thread.dataset.image + id; a.target = '_blank'; a.rel = 'noopener'; img.alt = 'Attached picture'; a.append(img); p.append(a); }
      li.append(p);
    }
    const low = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80; // don't pull someone away from older messages
    thread.append(li);
    if (low) bottom();
  }
  async function tick() {
    if (busy) { again = true; return; }
    if (document.hidden) return;
    busy = true;
    try {
      const res = await fetch(`${thread.dataset.poll}?after=${after}`, { credentials: 'same-origin' });
      if (res.ok) {
        const data = await res.json();
        for (const m of data.messages) if (m.id > after) { add(m); after = m.id; }
        if (after) document.querySelector('[data-chat-empty]')?.remove();
        document.getElementById('chat-status')?.replaceChildren(make('span', data.pill, data.label));
        if (data.closed) { form.remove(); document.querySelector('[data-chat-close]')?.remove(); document.querySelector('[data-chat-closed]').hidden = false; clearInterval(timer); }
      }
    } catch { /* offline: the next try catches up */ }
    busy = false;
    if (again) { again = false; tick(); }
  }
  const timer = setInterval(tick, 8000);
  document.addEventListener('visibilitychange', tick);

  const box = form.querySelector('textarea'), button = form.querySelector('button[type=submit]'), note = make('p', 'chat-error');
  note.setAttribute('role', 'alert'); note.hidden = true; form.append(note);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (button.disabled) return;
    button.disabled = true; note.hidden = true;
    try {
      const res = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { 'x-chat': '1' }, credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || (res.status === 401 ? 'You’ve been signed out. Copy your message, then reload the page.' : 'That didn’t send. Try again.'));
      form.reset(); await tick();
    } catch (err) { note.textContent = err instanceof TypeError ? 'You seem to be offline. Try again.' : err.message; note.hidden = false; }
    button.disabled = false; box.focus();
  });
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(hover:hover)').matches) { e.preventDefault(); form.requestSubmit(); } });
})();
