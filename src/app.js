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
    const says = { Scripter: 'I make it work.', Programmer: 'I fix what broke.', Modeler: 'I make it look good.', 'UI Designer': 'I make the buttons.', 'GFX Maker': 'I make the thumbnail.', 'VFX Designer': 'I make it explode.', 'SFX Designer': 'I make it go boom.' };
    const other = ['dog', 'xtreme', 'cat', 'neon', 'cowboy'];
    const greet = e => {
      const me = $('#try-me', demo).value, need = $('#try-need', demo).value;
      if (e) other.push(other.shift()); // someone new shows up each time
      $('.stage .need', demo).className = `pal ${me === need ? 'veyra' : other[0]} need`;
      $('[data-say="me"]', demo).textContent = says[me];
      $('[data-say="need"]', demo).textContent = me === need ? 'Wait, same.' : says[need];
    };
    const fill = e => {
      greet(e);
      for (const k of ['me', 'need']) { const v = $(`#try-${k}`, demo).value; $$(`[data-${k}]`, demo).forEach(el => { el.textContent = v; }); }
      demo.classList.remove('go'); void demo.offsetWidth; demo.classList.add('go');
    };
    demo.addEventListener('change', fill);
    fill(); // the browser may have kept an earlier choice
  }

  // The staff jump when poked, and the ones at the bottom answer
  const words = {
    veyra: ['hi', 'nice click', 'it works on my machine'], xtreme: ['tell your friends', 'join DevLounge', 'W marketing'],
    neon: ['boo', 'i only code at night', 'who turned the lights on?'],
    cat: ['did you read the rules?', 'grr', 'open a ticket'], dog: ['woof', 'again!', 'five more minutes'], cowboy: ['howdy', 'ow', 'this server is big enough for all of us'],
  };
  const bubble = $('[data-poke]');
  const said = {};
  let quiet;
  $$('.pal').forEach(p => {
    p.addEventListener('click', () => {
      p.classList.add('hop'); // already in the air: let it land first
      if (!bubble || p.parentElement !== bubble.parentElement) return;
      const who = p.classList[1];
      said[who] = (said[who] ?? -1) + 1;
      bubble.textContent = words[who][said[who] % words[who].length];
      bubble.hidden = false;
      const room = bubble.parentElement.getBoundingClientRect(), half = bubble.offsetWidth / 2, middle = p.offsetLeft + p.offsetWidth / 2;
      bubble.style.left = `${middle + Math.max(0, 12 - room.left - middle + half) - Math.max(0, room.left + middle + half + 12 - document.documentElement.clientWidth)}px`;
      clearTimeout(quiet);
      quiet = setTimeout(() => { bubble.hidden = true; }, 1800);
    });
    p.addEventListener('animationend', e => { if (e.animationName === 'hop') p.classList.remove('hop'); });
  });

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
