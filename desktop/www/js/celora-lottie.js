/**
 * Celora Lottie helper — gold processing animation (Web Studio + Mobile).
 *
 * Progressive enhancement only: if lottie-web or the animation JSON is
 * unavailable, or the user prefers reduced motion, this does nothing and
 * the existing spinner / status text remains the visible feedback.
 *
 * Usage:
 *   <div class="celora-lottie" data-celora-lottie
 *        data-lottie-src="/static/lottie/celora-processing.json"
 *        aria-hidden="true"></div>
 * Elements are mounted lazily when they first become visible and paused
 * whenever they leave the viewport or the document is hidden.
 * Programmatic: window.CeloraLottie.mount(el), .pauseAll(), .playAll()
 */
(function (global) {
  'use strict';

  var reduced = function () {
    return !!(global.matchMedia &&
      global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };

  var instances = []; // { el, anim, visible }
  var dataCache = {}; // src -> Promise<animationData|null>

  function loadData(src) {
    if (!dataCache[src]) {
      dataCache[src] = fetch(src, { credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    return dataCache[src];
  }

  function syncPlayback(entry) {
    if (!entry.anim) return;
    if (entry.visible && !document.hidden) entry.anim.play();
    else entry.anim.pause();
  }

  function pruneDetached() {
    for (var i = instances.length - 1; i >= 0; i--) {
      if (!instances[i].el.isConnected) {
        if (instances[i].anim) instances[i].anim.destroy();
        if (instances[i].io) instances[i].io.disconnect();
        instances.splice(i, 1);
      }
    }
  }

  function mount(el) {
    pruneDetached();
    if (!el || el.dataset.celoraLottieMounted === '1') return null;
    if (reduced() || !global.lottie || typeof global.lottie.loadAnimation !== 'function') {
      return null; // fallback UI (spinner/text) stays in charge
    }
    var src = el.getAttribute('data-lottie-src');
    if (!src) return null;
    el.dataset.celoraLottieMounted = '1';

    var entry = { el: el, anim: null, visible: false };
    instances.push(entry);

    loadData(src).then(function (data) {
      if (!data || !el.isConnected) { el.dataset.celoraLottieMounted = ''; return; }
      try {
        entry.anim = global.lottie.loadAnimation({
          container: el,
          renderer: 'svg',
          loop: true,
          autoplay: false,
          animationData: data,
          rendererSettings: { preserveAspectRatio: 'xMidYMid meet' }
        });
        el.classList.add('celora-lottie-on');
        syncPlayback(entry);
      } catch (e) {
        el.dataset.celoraLottieMounted = '';
        entry.anim = null;
      }
    });

    if ('IntersectionObserver' in global) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          entry.visible = en.isIntersecting;
          syncPlayback(entry);
        });
      }, { threshold: 0.05 });
      entry.io = io;
      io.observe(el);
    } else {
      entry.visible = true;
    }
    return entry;
  }

  function scan(root) {
    (root || document).querySelectorAll('[data-celora-lottie]').forEach(mount);
  }

  document.addEventListener('visibilitychange', function () {
    instances.forEach(syncPlayback);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { scan(); });
  } else {
    scan();
  }

  global.CeloraLottie = {
    mount: mount,
    scan: scan,
    pauseAll: function () { instances.forEach(function (e) { if (e.anim) e.anim.pause(); }); },
    playAll: function () { instances.forEach(syncPlayback); }
  };
})(window);
