(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  document.documentElement.classList.add('js');
  if (/(^|; )dl_in=1/.test(document.cookie)) $$('[data-account]').forEach(a => { a.textContent = 'My history'; a.href = '/history'; });

  // Ask visitors who aren't signed in to start verification
  // On the homepage it waits until the four facts at the top are out of the way.
  if (!/(^|; )dl_in=1/.test(document.cookie)) {
    const facts = $('.only'), ask = on => $$('[data-verify]').forEach(a => { a.hidden = !on; });
    if (facts && 'IntersectionObserver' in window) new IntersectionObserver(([e]) => ask(!e.isIntersecting), { rootMargin: '0px 0px 99999px 0px' }).observe(facts); // still to come counts as in view
    else ask(true);
  }

  // Mobile menu
  const nav = $('.nav'), burger = $('.burger');
  const setMenu = open => { nav.classList.toggle('open', open); burger.setAttribute('aria-expanded', open); };
  burger.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  $$('nav a', nav).forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open')) { setMenu(false); burger.focus(); } });

  // Until a real invite is configured, explain instead of opening a broken link
  const toast = $('.toast');
  let timer;
  $$('a[data-invite]').filter(a => a.getAttribute('href').startsWith('[')).forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    toast.textContent = 'The Discord invite link hasn’t been set yet.';
    toast.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { toast.hidden = true; }, 3500);
  }));

  // How many people are online in Discord. Without an answer the box simply shows no numbers.
  const live = $('[data-live]');
  if (live) {
    const now = $('[data-online]', live), all = $('[data-members]', live), number = n => n.toLocaleString('en');
    let asked = 0;
    const count = async () => {
      if (document.hidden || Date.now() - asked < 55000) return;
      asked = Date.now();
      try {
        const res = await fetch('/api/online');
        if (!res.ok) return;
        const { online, members } = await res.json();
        if (!Number.isInteger(online) || !Number.isInteger(members)) return;
        now.textContent = `${number(online)} online`;
        now.hidden = false;
        all.textContent = `${number(members)} members`;
      } catch { /* offline, or the count isn't available */ }
    };
    const start = () => { count(); setInterval(count, 60000); document.addEventListener('visibilitychange', count); };
    if ('IntersectionObserver' in window) {
      const near = new IntersectionObserver(([e]) => { if (e.isIntersecting) { near.disconnect(); start(); } }, { rootMargin: '600px' });
      near.observe(live);
    } else start();
  }

  // Try a match: change what you do or need, and the example changes with it
  const demo = $('[data-try]');
  if (demo) {
    const kind = v => v.split(' ')[0].toLowerCase(); // UI Designer -> ui, which is also its colour and its hat
    const says = { scripter: 'I make it work.', programmer: 'I fix what broke.', modeler: 'I make it look good.', ui: 'I make the buttons.', gfx: 'I make the thumbnail.', vfx: 'I make it explode.', sfx: 'I make it go boom.' };
    const dress = () => {
      const me = kind($('#try-me', demo).value), need = kind($('#try-need', demo).value);
      for (const [k, v] of [['me', me], ['need', need]]) {
        const bit = $(`.stage .${k}`, demo);
        bit.setAttribute('class', `bit ${v} ${k}`);
        $('.hat', bit).setAttribute('href', `#h-${v}`);
        $(`[data-say="${k}"]`, demo).textContent = k === 'need' && me === need ? 'Wait, same.' : says[v];
      }
    };
    const fill = () => {
      dress();
      for (const k of ['me', 'need']) { const v = $(`#try-${k}`, demo).value; $$(`[data-${k}]`, demo).forEach(el => { el.textContent = v; }); }
      demo.classList.remove('go'); void demo.offsetWidth; demo.classList.add('go');
    };
    demo.addEventListener('change', fill);
    fill(); // the browser may have kept an earlier choice
  }

  // The brick people: they look at the pointer, and jump when poked
  const bits = $$('.bit');
  if (bits.length) {
    let px = 0, py = 0, looking = false;
    const look = () => {
      looking = false;
      const seen = bits.map(b => [b, b.getBoundingClientRect()]).filter(([, r]) => r.bottom > 0 && r.top < innerHeight);
      for (const [b, r] of seen) {
        const x = px - r.left - r.width / 2, y = py - r.top - r.height / 2, far = Math.hypot(x, y) || 1, reach = Math.min(5, far / 12);
        b.style.setProperty('--ex', `${(x / far * reach).toFixed(1)}px`);
        b.style.setProperty('--ey', `${(y / far * reach).toFixed(1)}px`);
      }
    };
    addEventListener('pointermove', e => {
      if (e.pointerType === 'touch' || still.matches) return;
      px = e.clientX; py = e.clientY;
      if (!looking) { looking = true; requestAnimationFrame(look); }
    }, { passive: true });

    const words = ['hi', 'ow', 'again!', 'hire me', 'it works on my machine', 'who pushed to main?', 'five more minutes', 'nice click'];
    const bubble = $('[data-poke]');
    let said = 0, quiet;
    bits.forEach(b => {
      b.addEventListener('click', () => {
        b.classList.remove('hop'); void b.getBoundingClientRect(); b.classList.add('hop');
        if (!bubble || b.parentElement !== bubble.parentElement) return;
        bubble.textContent = words[said++ % words.length];
        bubble.hidden = false;
        const box = bubble.parentElement.getBoundingClientRect(), r = b.getBoundingClientRect(), half = bubble.offsetWidth / 2;
        bubble.style.left = `${Math.max(half + 12, Math.min(box.width - half - 12, r.left - box.left + r.width / 2))}px`;
        clearTimeout(quiet);
        quiet = setTimeout(() => { bubble.hidden = true; }, 1800);
      });
      b.addEventListener('animationend', e => { if (e.animationName === 'hop') b.classList.remove('hop'); });
    });
  }

  // Scroll reveals
  const items = $$('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => entries.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { threshold: 0.12, rootMargin: '99999px 0px 0px 0px' }); // scrolled past too fast still counts
    items.forEach(el => io.observe(el));
  } else items.forEach(el => el.classList.add('in'));

  document.documentElement.classList.add('ready'); // without this, the page shows everything (see head.html)

  // Parallax
  const layers = $$('[data-depth]');
  let queued = false;
  const onScroll = () => {
    queued = false;
    if (still.matches) return layers.forEach(el => el.style.removeProperty('--py'));
    for (const el of layers) {
      const r = el.parentElement.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue;
      const offset = el.closest('.hero') ? scrollY : r.top + r.height / 2 - innerHeight / 2;
      el.style.setProperty('--py', `${(offset * el.dataset.depth).toFixed(1)}px`);
    }
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(onScroll); } };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  onScroll();

  // Hero particles, paused when off screen, hidden or reduced motion
  const canvas = $('.particles'), ctx = canvas && canvas.getContext('2d');
  if (!ctx) return;
  let dots = [], w = 0, h = 0, frame = 0, visible = true;
  const size = () => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * ratio; canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    dots = Array.from({ length: Math.min(70, Math.round(w / 18)) }, () => ({
      x: Math.random() * w, y: Math.random() * h, r: Math.random() * 2.2 + 0.6, v: Math.random() * 0.35 + 0.08,
    }));
    paint(false);
  };
  const paint = move => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#62c4ff';
    for (const d of dots) {
      if (move) { d.y -= d.v; if (d.y < -4) d.y = h + 4; }
      ctx.globalAlpha = 0.2 + d.r / 5;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
    }
  };
  const loop = () => { paint(true); frame = requestAnimationFrame(loop); };
  const sync = () => {
    cancelAnimationFrame(frame);
    if (visible && !document.hidden && !still.matches) frame = requestAnimationFrame(loop);
  };
  size(); sync();
  addEventListener('resize', size);
  document.addEventListener('visibilitychange', sync);
  still.addEventListener('change', () => { sync(); queue(); });
  if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }).observe(canvas);
})();
