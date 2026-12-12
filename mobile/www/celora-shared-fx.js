/**
 * Celora Drop C — 10 Shared UI & Animation Upgrades (Web + Mobile)
 * Deliberate, buttery-smooth pacing (360ms-540ms) with prefers-reduced-motion safety.
 */
(function initCeloraSharedDropC() {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* 3. Scroll Progress Hairline Bar (auto-hides on non-scrolling app views) */
  function wireScrollProgress() {
    if (document.getElementById('celoraScrollBar')) return;
    const bar = document.createElement('div');
    bar.id = 'celoraScrollBar';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);

    let raf = 0;
    function update() {
      raf = 0;
      const doc = document.documentElement;
      const maxScroll = doc.scrollHeight - window.innerHeight;
      if (maxScroll < 160) {
        bar.classList.remove('visible');
        return;
      }
      const p = Math.max(0, Math.min(1, window.scrollY / maxScroll));
      bar.style.transform = `scaleX(${p.toFixed(4)})`;
      bar.classList.toggle('visible', window.scrollY > 24);
    }
    window.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(update); }, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    update();
  }

  /* 4. Blur-Fade Staggered Reveal Engine */
  function wireBlurFade() {
    if (reduced || !('IntersectionObserver' in window)) return;
    const targets = document.querySelectorAll('.bento-card, .pricing-card, .faq-item, .feature-card, .gal-card');
    if (!targets.length) return;

    const io = new IntersectionObserver((entries) => {
      let batchIdx = 0;
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        el.style.setProperty('--bf-delay', `${Math.min(batchIdx * 75, 360)}ms`);
        batchIdx += 1;
        el.classList.remove('celora-bf-pending');
        el.classList.add('celora-bf-in');
        io.unobserve(el);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' });

    targets.forEach((el) => {
      if (el.getBoundingClientRect().top > window.innerHeight * 0.92) {
        el.classList.add('celora-bf-pending');
        io.observe(el);
      }
    });
  }

  /* 5. Magnetic Pointer Spotlight on Dark Cards */
  function wireCardSpotlight() {
    if (reduced || (window.matchMedia && window.matchMedia('(hover: none)').matches)) return;
    const selector = '.modal-card, .celora-card-modal, .auth-card, .progress-card, .bento-card, .pricing-card';
    document.querySelectorAll(selector).forEach((el) => el.classList.add('celora-spot-card'));

    document.addEventListener('pointermove', (e) => {
      const card = e.target.closest(selector);
      if (!card) return;
      if (!card.classList.contains('celora-spot-card')) card.classList.add('celora-spot-card');
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
      card.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
    }, { passive: true });
  }

  /* 7. Tactile Touch / Click Ripple Halo */
  function wireRippleHalo() {
    if (reduced) return;
    const selector = '.btn-primary, .btn-blue, .celora-select-btn, .celora-filter-chip, .ed-chip-btn, .pop-item, .hero-cta';
    document.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest(selector);
      if (!btn || btn.disabled) return;
      const cs = getComputedStyle(btn);
      if (cs.position === 'static') btn.style.position = 'relative';
      if (cs.overflow !== 'hidden') btn.style.overflow = 'hidden';

      const r = btn.getBoundingClientRect();
      const size = Math.max(r.width, r.height) * 0.72;
      const wave = document.createElement('span');
      wave.className = 'celora-ripple-wave';
      wave.style.width = `${size}px`;
      wave.style.height = `${size}px`;
      wave.style.left = `${e.clientX - r.left}px`;
      wave.style.top = `${e.clientY - r.top}px`;
      btn.appendChild(wave);
      setTimeout(() => wave.remove(), 560);
    }, { passive: true });
  }

  /* 8. Precision Darkroom Range Sliders (live fill track sync) */
  function syncRange(el) {
    if (!el || el.type !== 'range') return;
    el.classList.add('celora-range-fx');
    const min = parseFloat(el.min || '0');
    const max = parseFloat(el.max || '100');
    const val = parseFloat(el.value || '0');
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    el.style.setProperty('--celora-pct', `${Math.max(0, Math.min(100, pct)).toFixed(2)}%`);
  }

  function wireRangeSliders() {
    document.querySelectorAll('input[type="range"]').forEach(syncRange);
    document.addEventListener('input', (e) => {
      if (e.target && e.target.matches && e.target.matches('input[type="range"]')) {
        syncRange(e.target);
      }
    }, true);

    const mo = new MutationObserver((muts) => {
      muts.forEach((m) => {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          if (n.tagName === 'INPUT' && n.type === 'range') syncRange(n);
          else if (n.querySelectorAll) n.querySelectorAll('input[type="range"]').forEach(syncRange);
        });
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  /* 9. Interactive Copy-to-Clipboard Confirmation Morph */
  function wireCopyMorph() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-copy], #copyRefBtn, #mobCopyRefBtn, #stCopyRefBtn, .copy-btn');
      if (!btn) return;
      btn.classList.remove('celora-copied-ok');
      void btn.offsetWidth;
      btn.classList.add('celora-copied-ok');
      setTimeout(() => btn.classList.remove('celora-copied-ok'), 1100);
    }, true);
  }

  /* 10. Number Ticker Smooth Counter */
  function wireNumberTickers() {
    if (reduced || !('IntersectionObserver' in window)) return;
    const els = document.querySelectorAll('[data-ticker], .stat-val, .kpi-val');
    if (!els.length) return;

    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        io.unobserve(el);
        if (el.dataset.tickerDone) return;
        el.dataset.tickerDone = '1';

        const raw = (el.textContent || '').trim();
        const m = raw.match(/^([^0-9.-]*)([0-9]+(?:\.[0-9]+)?)(.*)$/);
        if (!m) return;
        const prefix = m[1];
        const target = parseFloat(m[2]);
        const decimals = (m[2].split('.')[1] || '').length;
        const suffix = m[3];
        if (!isFinite(target) || target === 0) return;

        const dur = 680;
        const start = performance.now();
        function step(now) {
          const t = Math.min(1, (now - start) / dur);
          const eased = 1 - Math.pow(1 - t, 3);
          const cur = target * eased;
          el.textContent = `${prefix}${decimals ? cur.toFixed(decimals) : Math.round(cur)}${suffix}`;
          if (t < 1) requestAnimationFrame(step);
          else el.textContent = raw;
        }
        requestAnimationFrame(step);
      });
    }, { threshold: 0.35 });

    els.forEach((el) => io.observe(el));
  }

  function boot() {
    wireScrollProgress();
    wireBlurFade();
    wireCardSpotlight();
    wireRippleHalo();
    wireRangeSliders();
    wireCopyMorph();
    wireNumberTickers();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
