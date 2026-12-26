/* Celora C-2: Dark/Light theme switch — WEBSITE ONLY.
   The zero-FOUC head snippet (inline in every web template) sets
   documentElement.dataset.theme before first paint; this file only
   injects the switch button and animates changes. Android app never
   loads it. Vanilla JS, no libraries. */
(function () {
  'use strict';
  var KEY = 'celora_theme';
  var META = { dark: '#08090B', light: '#FAF8F3' };
  var root = document.documentElement;

  function current() {
    return root.dataset.theme === 'light' ? 'light' : 'dark';
  }
  function applyMeta(theme) {
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', META[theme]);
  }
  function reducedMotion() {
    return window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  var SUN = '<svg class="ct-ico ct-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg class="ct-ico ct-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function syncButton(btn) {
    var light = current() === 'light';
    btn.setAttribute('aria-pressed', light ? 'true' : 'false');
    btn.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    btn.title = light ? 'Dark theme' : 'Light theme';
  }

  function setTheme(next, btn) {
    var doApply = function () {
      root.dataset.theme = next;
      applyMeta(next);
      try { localStorage.setItem(KEY, next); } catch (e) { /* private mode */ }
      if (btn) syncButton(btn);
    };
    if (reducedMotion() || !btn) { doApply(); return; }

    if (document.startViewTransition) {
      var r = btn.getBoundingClientRect();
      var x = r.left + r.width / 2, y = r.top + r.height / 2;
      var R = Math.hypot(Math.max(x, window.innerWidth - x),
                         Math.max(y, window.innerHeight - y));
      var vt = document.startViewTransition(doApply);
      if (vt && vt.ready && vt.ready.then) {
        vt.ready.then(function () {
          root.animate(
            { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)',
                         'circle(' + R + 'px at ' + x + 'px ' + y + 'px)'] },
            { duration: 460, easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)' });
        }).catch(function () { /* wipe is progressive enhancement */ });
      }
    } else {
      /* Fallback: brief opacity crossfade */
      root.classList.add('ct-fading', 'ct-fade-out');
      setTimeout(function () {
        doApply();
        root.classList.remove('ct-fade-out');
        setTimeout(function () { root.classList.remove('ct-fading'); }, 200);
      }, 180);
    }
    btn.classList.remove('ct-pulse');
    void btn.offsetWidth; /* restart pulse */
    btn.classList.add('ct-pulse');
  }

  function mount() {
    if (document.querySelector('.celora-theme-switch')) return;
    var host = document.querySelector('.nav-actions') ||
               document.querySelector('.st-top-right') ||
               document.querySelector('.nav-inner') ||
               document.querySelector('.head');
    if (!host) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'celora-theme-switch';
    btn.innerHTML = SUN + MOON;
    syncButton(btn);
    btn.addEventListener('click', function () {
      setTheme(current() === 'light' ? 'dark' : 'light', btn);
    });
    /* Landing: before account button; Studio: before account avatar;
       legal/share: append to header row. */
    var anchor = host.querySelector('#landAccBtn, #stAccBtn');
    if (anchor) host.insertBefore(btn, anchor);
    else host.appendChild(btn);
    applyMeta(current());
  }

  /* Follow OS changes only while the user has not chosen explicitly */
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: light)');
    var onOs = function (e) {
      var saved = null;
      try { saved = localStorage.getItem(KEY); } catch (err) { /* ignore */ }
      if (saved) return;
      root.dataset.theme = e.matches ? 'light' : 'dark';
      applyMeta(current());
      var b = document.querySelector('.celora-theme-switch');
      if (b) syncButton(b);
    };
    if (mq.addEventListener) mq.addEventListener('change', onOs);
    else if (mq.addListener) mq.addListener(onOs);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else { mount(); }
})();
