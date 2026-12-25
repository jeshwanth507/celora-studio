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
