// The Studio section: scrolling drives the build. Without this file, or with reduced motion, the scenes are simply stacked and fully drawn.
(() => {
  const studio = document.querySelector('.studio');
  if (!studio) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const scenes = [...studio.querySelectorAll('.scene')], n = scenes.length;
  const jumps = [...studio.querySelectorAll('[data-scene]')], fill = studio.querySelector('.bar i'), line = studio.querySelector('.out-line');
  const names = ['Skill Roles', 'Developer Portfolios', 'Matchmaking', 'Hiring Marketplace', 'DevLounge Network'];
  const root = document.documentElement;
  const clamp = v => Math.min(1, Math.max(0, v));
  let frame = 0, shown = -1;

  const update = () => {
    frame = 0;
    const r = studio.getBoundingClientRect(), span = r.height - innerHeight;
    if (span <= 0) return;
    const p = clamp(-r.top / span), f = p * n, now = Math.min(n - 1, Math.floor(f));
    scenes.forEach((s, i) => s.style.setProperty('--t', clamp((f - i) * 1.25).toFixed(3)));
    if (fill) fill.style.width = `${(p * 100).toFixed(1)}%`;
    if (now === shown) return;
    shown = now;
    scenes.forEach((s, i) => s.classList.toggle('on', i === now));
    jumps.forEach(b => b.setAttribute('aria-current', Number(b.dataset.scene) === now));
    if (line) line.textContent = `Building ${names[now]} (${now + 1} of ${n})`;
  };
  const queue = () => { if (!frame) frame = requestAnimationFrame(update); };

  const setup = () => {
    const pin = !still.matches;
    root.classList.toggle('pin', pin);
    if (!pin) { scenes.forEach(s => { s.style.removeProperty('--t'); s.classList.remove('on'); }); shown = -1; return; }
    shown = -1; update();
  };
  jumps.forEach(b => b.addEventListener('click', () => {
    if (!root.classList.contains('pin')) return;
    const span = studio.offsetHeight - innerHeight, top = studio.getBoundingClientRect().top + scrollY;
    scrollTo({ top: top + span * ((Number(b.dataset.scene) + 0.85) / n), behavior: 'smooth' });
  }));

  // The example match also changes the two pieces being drawn
  const me = document.getElementById('try-me'), need = document.getElementById('try-need');
  const pieces = () => {
    const a = studio.querySelector('[data-piece-me]'), b = studio.querySelector('[data-piece-need]');
    if (a && me) a.textContent = me.value;
    if (b && need) b.textContent = need.value;
  };
  [me, need].forEach(el => el && el.addEventListener('change', pieces));
  pieces();

  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  still.addEventListener('change', setup);
  setup();
})();
