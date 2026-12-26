/**
 * Celora Landing Motion — GSAP + ScrollTrigger + Lenis (desktop landing only).
 *
 * Progressive enhancement: if GSAP failed to load or the user prefers
 * reduced motion, this removes the pending class and the existing CSS
 * hero/reveal animations take over unchanged. Content is never hidden
 * by CSS waiting for GSAP — all entrances use gsap.from().
 *
 * Lenis runs only on wide, fine-pointer (mouse) viewports. It is never
 * loaded in the Studio/editor or the Android app.
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduced = !!(window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function bail() {
    root.classList.remove('celora-motion-pending');
  }

  if (reduced || !window.gsap) { bail(); return; }

  var gsap = window.gsap;
  var hasScrollTrigger = typeof window.ScrollTrigger !== 'undefined';
  if (hasScrollTrigger) gsap.registerPlugin(window.ScrollTrigger);

  root.classList.add('celora-gsap-on');
  root.classList.remove('celora-motion-pending');

  var EASE = 'power3.out';

  /* ---------- Lenis smooth scroll (desktop landing only) ---------- */
  var lenis = null;
  var desktopPointer = window.matchMedia &&
    window.matchMedia('(min-width: 1024px) and (pointer: fine) and (hover: hover)').matches;

  if (desktopPointer && typeof window.Lenis === 'function') {
    try {
      lenis = new window.Lenis({
        duration: 1.05,
        smoothWheel: true,
        // Nested scrollers (auth modal, account popover) keep native scroll.
        prevent: function (node) {
          return !!(node.closest && node.closest(
            '.land-modal-bg, .acc-pop, .nav-mobile-drawer, [data-lenis-prevent]'));
        }
      });
      if (hasScrollTrigger) lenis.on('scroll', window.ScrollTrigger.update);
      gsap.ticker.add(function (time) { lenis.raf(time * 1000); });
      gsap.ticker.lagSmoothing(0);

      // Anchor links glide through Lenis; everything else stays native.
      document.addEventListener('click', function (ev) {
        var a = ev.target && ev.target.closest && ev.target.closest('a[href^="#"]');
        if (!a) return;
        var id = a.getAttribute('href');
        if (!id || id === '#') return;
        var target = document.querySelector(id);
        if (!target) return;
        ev.preventDefault();
        lenis.scrollTo(target, { offset: -76, duration: 1.1 });
        if (history.replaceState) history.replaceState(null, '', id);
      });

      // Pause smooth scroll while the auth modal is open.
      var authModal = document.getElementById('landAuthModal');
      if (authModal && 'MutationObserver' in window) {
        new MutationObserver(function () {
          if (authModal.classList.contains('open')) lenis.stop();
          else lenis.start();
        }).observe(authModal, { attributes: true, attributeFilter: ['class'] });
      }
    } catch (e) {
      lenis = null; // native scroll remains fully functional
    }
  }

  /* ---------- Hero entrance ---------- */
  var heroItems = gsap.utils.toArray('.hero [data-enter]');
  if (heroItems.length) {
    gsap.from(heroItems, {
      y: 18,
      autoAlpha: 0,
      duration: 0.7,
      ease: EASE,
      stagger: 0.08,
      clearProps: 'transform,opacity,visibility'
    });
  }
  var heroVisual = document.querySelector('.hero-visual');
  if (heroVisual) {
    gsap.from(heroVisual, {
      y: 24,
      scale: 0.985,
      autoAlpha: 0,
      duration: 0.85,
      delay: 0.12,
      ease: EASE,
      clearProps: 'transform,opacity,visibility'
    });
  }

  if (!hasScrollTrigger) return;
  var ST = window.ScrollTrigger;

  /* ---------- Before/after compare intro ---------- */
  var cmp = document.getElementById('celoraCompare');
  if (cmp) {
    var interacted = false;
    ['pointerdown', 'mousemove', 'keydown'].forEach(function (evt) {
      cmp.addEventListener(evt, function () { interacted = true; }, { once: true, passive: true });
    });
    var beam = { pos: 16 };
    gsap.from('.compare-frame', {
      y: 26, autoAlpha: 0, duration: 0.8, ease: EASE,
      clearProps: 'transform,opacity,visibility',
      scrollTrigger: { trigger: '.compare-showcase', start: 'top 78%', once: true }
    });
    gsap.to(beam, {
      pos: 50,
      duration: 0.9,
      ease: 'power2.inOut',
      onUpdate: function () {
        if (interacted) return;
        cmp.style.setProperty('--pos', beam.pos.toFixed(2) + '%');
        cmp.setAttribute('aria-valuenow', String(Math.round(beam.pos)));
      },
      scrollTrigger: { trigger: '.compare-showcase', start: 'top 70%', once: true }
    });
    gsap.from('.compare-style-btn', {
      y: 12, autoAlpha: 0, duration: 0.55, ease: EASE, stagger: 0.07,
      clearProps: 'transform,opacity,visibility',
      scrollTrigger: { trigger: '#compareStylesBar', start: 'top 92%', once: true }
    });
  }

  /* ---------- Scroll-triggered section reveals ---------- */
  gsap.utils.toArray('.celora-reveal').forEach(function (el) {
    el.classList.add('in'); // neutralise the CSS-hidden state; GSAP owns it now
    gsap.from(el, {
      y: 22,
      autoAlpha: 0,
      duration: 0.75,
      ease: EASE,
      clearProps: 'transform,opacity,visibility',
      scrollTrigger: { trigger: el, start: 'top 88%', once: true }
    });
  });

  /* ---------- Card / pill staggers ---------- */
  [
    { items: '.cards-3 .f-card', trigger: '.cards-3' },
    { items: '.bento-style-pills span', trigger: '.bento-style-pills' },
    { items: '.p-card', trigger: '#pricing' }
  ].forEach(function (group) {
    var items = gsap.utils.toArray(group.items);
    var trigger = document.querySelector(group.trigger);
    if (!items.length || !trigger) return;
    gsap.from(items, {
      y: 16, autoAlpha: 0, duration: 0.6, ease: EASE, stagger: 0.08,
      clearProps: 'transform,opacity,visibility',
      scrollTrigger: { trigger: trigger, start: 'top 85%', once: true }
    });
  });

  // Recalculate trigger positions once images/fonts settle.
  window.addEventListener('load', function () { ST.refresh(); });
})();

/* =========================================================================
   VU-1: Landing Interactive Motion (Cursor Hero Glow, Vertical Slider,
         Horizontal Parallax Style Strip) — Landing Page Only
   ========================================================================= */
(function initVU1Landing() {
  'use strict';
  var reduced = !!(window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var finePointer = !!(window.matchMedia &&
    window.matchMedia('(pointer: fine) and (hover: hover)').matches);
  var wideDesktop = !!(window.matchMedia &&
    window.matchMedia('(min-width: 1024px)').matches);

  /* ---------- 1. Cursor-Follow Hero Glow (rAF lerp, pauses off-screen) ---------- */
  (function setupHeroGlow() {
    if (reduced || !finePointer) return;
    var hero = document.getElementById('main-content');
    var glow = document.getElementById('vu1HeroGlow');
    if (!hero || !glow) return;

    var inView = true;
    var active = false;
    var rafId = 0;
    var tx = 50, ty = 40;
    var cx = 50, cy = 40;

    function tick() {
      rafId = 0;
      if (!inView || document.hidden) return;
      cx += (tx - cx) * 0.09;
      cy += (ty - cy) * 0.09;
      glow.style.setProperty('--mx', cx.toFixed(2) + '%');
      glow.style.setProperty('--my', cy.toFixed(2) + '%');
      if (Math.abs(tx - cx) > 0.08 || Math.abs(ty - cy) > 0.08) {
        rafId = requestAnimationFrame(tick);
      }
    }
    function schedule() {
      if (!rafId && inView && !document.hidden) rafId = requestAnimationFrame(tick);
    }

    hero.addEventListener('pointermove', function (ev) {
      if (ev.pointerType && ev.pointerType !== 'mouse') return;
      var r = hero.getBoundingClientRect();
      if (!r.width || !r.height) return;
      tx = Math.max(0, Math.min(100, ((ev.clientX - r.left) / r.width) * 100));
      ty = Math.max(0, Math.min(100, ((ev.clientY - r.top) / r.height) * 100));
      if (!active) { active = true; hero.classList.add('vu1-glow-ready'); }
      schedule();
    }, { passive: true });

    hero.addEventListener('pointerleave', function () {
      tx = 50; ty = 40;
      schedule();
    }, { passive: true });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        inView = !!(entries[0] && entries[0].isIntersecting);
        if (!inView && rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      }, { threshold: 0.02 }).observe(hero);
    }
  })();

  /* ---------- 2. Vertical Hero Slider (4s auto-cycle, pause on hover/focus/hidden) ---------- */
  (function setupVerticalHeroSlider() {
    var root = document.getElementById('vu1HeroSlider');
    var track = document.getElementById('vu1VSliderTrack');
    if (!root || !track) return;
    var slides = Array.prototype.slice.call(track.querySelectorAll('.vu1-vslide'));
    if (slides.length < 2) return;

    var copyEl = document.getElementById('vu1VSliderCopy');
    var tagEl = document.getElementById('vu1VSliderTag');
    var titleEl = document.getElementById('vu1VSliderTitle');
    var subEl = document.getElementById('vu1VSliderSub');
    var dots = Array.prototype.slice.call(root.querySelectorAll('.vu1-vdot'));
    var prevBtn = document.getElementById('vu1VPrev');
    var nextBtn = document.getElementById('vu1VNext');

    var idx = 0;
    var timer = null;
    var paused = false;
    var inView = true;

    function go(nextIdx) {
      idx = (nextIdx + slides.length) % slides.length;
      track.style.transform = 'translate3d(0, -' + (idx * 100) + '%, 0)';
      slides.forEach(function (s, i) { s.classList.toggle('is-active', i === idx); });
      dots.forEach(function (d, i) {
        d.classList.toggle('is-active', i === idx);
        d.setAttribute('aria-selected', i === idx ? 'true' : 'false');
      });
      var cur = slides[idx];
      if (copyEl && cur) {
        if (reduced) {
          if (tagEl) tagEl.textContent = cur.dataset.tag || '';
          if (titleEl) titleEl.textContent = cur.dataset.title || '';
          if (subEl) subEl.textContent = cur.dataset.sub || '';
        } else {
          copyEl.classList.add('is-fading');
          setTimeout(function () {
            if (tagEl) tagEl.textContent = cur.dataset.tag || '';
            if (titleEl) titleEl.textContent = cur.dataset.title || '';
            if (subEl) subEl.textContent = cur.dataset.sub || '';
            copyEl.classList.remove('is-fading');
          }, 180);
        }
      }
    }

    function stopAuto() {
      if (timer) { clearInterval(timer); timer = null; }
    }
    function startAuto() {
      stopAuto();
      if (reduced || paused || !inView || document.hidden) return;
      timer = setInterval(function () { go(idx + 1); }, 4000);
    }

    if (prevBtn) prevBtn.addEventListener('click', function () { go(idx - 1); startAuto(); });
    if (nextBtn) nextBtn.addEventListener('click', function () { go(idx + 1); startAuto(); });
    dots.forEach(function (d) {
      d.addEventListener('click', function () {
        var n = parseInt(d.dataset.idx || '0', 10);
        if (!isNaN(n)) { go(n); startAuto(); }
      });
    });

    root.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') { ev.preventDefault(); go(idx + 1); startAuto(); }
      else if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') { ev.preventDefault(); go(idx - 1); startAuto(); }
    });

    root.addEventListener('mouseenter', function () { paused = true; stopAuto(); });
    root.addEventListener('mouseleave', function () { paused = false; startAuto(); });
    root.addEventListener('focusin', function () { paused = true; stopAuto(); });
    root.addEventListener('focusout', function () { paused = false; startAuto(); });
    root.addEventListener('touchstart', function () { paused = true; stopAuto(); }, { passive: true });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stopAuto(); else startAuto();
    });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        inView = !!(entries[0] && entries[0].isIntersecting);
        if (inView) startAuto(); else stopAuto();
      }, { threshold: 0.15 }).observe(root);
    }

    startAuto();
  })();

  /* ---------- 3. Horizontal Parallax Style Strip (Desktop GSAP ScrollTrigger) ---------- */
  (function setupParallaxStyleStrip() {
    if (reduced || !finePointer || !wideDesktop) return;
    if (!window.gsap || typeof window.ScrollTrigger === 'undefined') return;
    var sec = document.getElementById('vu1StyleStrip');
    var viewport = document.getElementById('vu1StripViewport');
    var track = document.getElementById('vu1StripTrack');
    if (!sec || !viewport || !track) return;

    var gsap = window.gsap;
    var ST = window.ScrollTrigger;
    gsap.registerPlugin(ST);

    function maxShift() {
      return Math.max(0, track.scrollWidth - viewport.clientWidth);
    }
    if (maxShift() <= 20) return;

    gsap.to(track, {
      x: function () { return -maxShift(); },
      ease: 'none',
      scrollTrigger: {
        trigger: sec,
        start: 'top 85%',
        end: 'bottom 20%',
        scrub: 0.85,
        invalidateOnRefresh: true
      }
    });

    // Subtle counter-parallax on card images inside their frames
    var imgs = track.querySelectorAll('.vu1-scard-media img');
    if (imgs.length) {
      gsap.fromTo(imgs,
        { xPercent: -4 },
        {
          xPercent: 4,
          ease: 'none',
          scrollTrigger: {
            trigger: sec,
            start: 'top 90%',
            end: 'bottom 15%',
            scrub: 0.85
          }
        }
      );
    }
  })();
})();
