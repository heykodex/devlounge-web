// Live updates for a ticket: checks for new messages every few seconds while the page is open. The page works without this.
(() => {
  const thread = document.getElementById('thread');
  if (!thread || thread.dataset.closed) return;
  const status = document.getElementById('status');
  let after = Number(thread.dataset.after) || 0, busy = false;
  const add = m => {
    const li = document.createElement('li'); li.className = `msg ${m.type}`; li.dataset.id = m.id;
    const who = document.createElement('div'); who.className = 'who';
    const b = document.createElement('b'); b.textContent = m.name;
    const t = document.createElement('time'); t.textContent = m.at;
    who.append(b, t);
    const body = document.createElement('div'); body.className = 'body'; body.textContent = m.body;
    li.append(who, body); thread.append(li);
  };
  async function tick() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const res = await fetch(`${thread.dataset.poll}?after=${after}`, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      if (!res.ok) return;
      const data = await res.json();
      for (const m of data.messages) { if (m.id > after) { add(m); after = m.id; } }
      if (data.messages.length) document.getElementById('no-messages')?.remove();
      if (status) { const p = document.createElement('span'); p.className = `pill ${data.tone || ''}`; p.textContent = data.label; status.replaceChildren(p); }
      if (data.closed) { thread.dataset.closed = '1'; document.getElementById('composer').innerHTML = '<p class="closed-note">This ticket is closed, so you can’t reply.</p>'; clearInterval(timer); }
    } catch { /* offline: try again next time */ } finally { busy = false; }
  }
  const timer = setInterval(tick, 8000);
  document.addEventListener('visibilitychange', tick);
})();
