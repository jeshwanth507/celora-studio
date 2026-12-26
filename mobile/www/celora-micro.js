/* C-1 micro-interactions (shared web + mobile, synced).
   Additive only: observes/delegates, preserves ids, bindings, Back stack.
   Guardrails: reduced-motion, 44px untouched, no new libraries. */
(function () {
  'use strict';
  var reduced = function () { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; };
  var $ = function (id) { return document.getElementById(id); };

  /* 1. Skeletons: fill empty grids, remove when real content arrives. */
  var GRIDS = ['stRecentGrid','stPhotosGrid','stStylesGrid','cloudPhotoGrid','devicePhotoGrid','stylesMasonryGrid'];
  var GRID_EMPTY = { cloudPhotoGrid: 'cloudEmptyState', devicePhotoGrid: 'deviceEmptyState' };
  function emptyVisible(id) {
    var el = GRID_EMPTY[id] && $(GRID_EMPTY[id]); if (!el) return false;
    if (el.hidden) return false;
    var cs = window.getComputedStyle ? getComputedStyle(el) : null;
    return !cs || (cs.display !== 'none' && cs.visibility !== 'hidden');
  }
  function skeletons() {
    GRIDS.forEach(function (id) {
      var g = $(id); if (!g || g.children.length || g.dataset.cmSkel) return;
      if (emptyVisible(id)) return; // empty-state showing: no 12s skeletons
      g.dataset.cmSkel = '1'; g.setAttribute('aria-busy', 'true');
      for (var i = 0; i < 8; i++) { var s = document.createElement('div'); s.className = 'cm-skel'; s.setAttribute('aria-hidden','true'); g.appendChild(s); }
      var timer = null, obs = null, emptyObs = null;
      var clear = function () {
        g.querySelectorAll('.cm-skel').forEach(function (s) { s.remove(); });
        g.removeAttribute('aria-busy'); clearTimeout(timer);
        if (obs) obs.disconnect(); if (emptyObs) emptyObs.disconnect();
      };
      obs = new MutationObserver(function () {
        var real = Array.prototype.some.call(g.children, function (c) { return !c.classList.contains('cm-skel'); });
        if (real) clear();
      });
      obs.observe(g, { childList: true });
      var emptyEl = GRID_EMPTY[id] && $(GRID_EMPTY[id]);
      if (emptyEl) {
        emptyObs = new MutationObserver(function () { if (emptyVisible(id)) clear(); });
        emptyObs.observe(emptyEl, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
      }
      timer = setTimeout(clear, 12000);
    });
  }
  document.addEventListener('load', function (e) {
    if (e.target && e.target.tagName === 'IMG' && !reduced()) e.target.classList.add('cm-img-in');
  }, true);

  /* 2. Connected stepper around orb / progress. */
  function makeStepper() {
    var w = document.createElement('div'); w.className = 'cm-stepper'; w.setAttribute('aria-hidden', 'true');
    w.innerHTML = ['Upload','Processing','Done'].map(function (l, i) {
      return (i ? '<span class="cm-step-line"><i></i></span>' : '') +
        '<span class="cm-step"><span class="cm-step-dot">' + (i + 1) + '</span><span class="cm-step-lbl">' + l + '</span></span>';
    }).join('');
    return w;
  }
  function setStep(w, n) {
    var steps = w.querySelectorAll('.cm-step'), lines = w.querySelectorAll('.cm-step-line');
    steps.forEach(function (s, i) { s.className = 'cm-step' + (i < n ? ' done' : i === n ? ' on' : ''); });
    lines.forEach(function (l, i) { l.classList.toggle('cm-line-done', i < n); });
  }
  function steppers() {
    var modal = $('progressModal');
    if (modal && !modal.querySelector('.cm-stepper')) {
      var card = modal.querySelector('.progress-card') || modal;
      var w = makeStepper(); card.appendChild(w); setStep(w, 1);
      new MutationObserver(function () {
        var pct = parseInt(($('progPct') || {}).textContent, 10) || 0;
        setStep(w, pct >= 100 ? 2 : pct > 0 ? 1 : 0);
      }).observe(modal, { subtree: true, characterData: true, childList: true });
    }
    // Web: AI busy Lottie appears dynamically in inspector.
    new MutationObserver(function () {
      document.querySelectorAll('.celora-lottie-lg').forEach(function (el) {
        if (el.dataset.cmStep || el.closest('#progressModal')) return;
        el.dataset.cmStep = '1'; var w = makeStepper(); setStep(w, 1);
        el.parentNode.insertBefore(w, el.nextSibling);
      });
    }).observe(document.body, { childList: true, subtree: true });
  }

  /* 3. Selection stack visual inside existing select bars. */
  function stacks() {
    [['stSelectBar','stSelectCountLbl'], ['mobSelectBar','mobSelectCountLbl']].forEach(function (pair) {
      var bar = $(pair[0]), lbl = $(pair[1]); if (!bar || !lbl || bar.querySelector('.cm-stack')) return;
      var st = document.createElement('span'); st.className = 'cm-stack'; st.setAttribute('aria-hidden','true');
      st.innerHTML = '<i></i><i></i><b>0</b>'; bar.insertBefore(st, bar.firstChild);
      var sync = function () { var n = parseInt(lbl.textContent, 10) || 0; st.querySelector('b').textContent = n; st.style.display = n ? '' : 'none'; };
      new MutationObserver(sync).observe(lbl, { childList: true, characterData: true, subtree: true }); sync();
    });
  }

  /* 4. Hold-to-confirm destructive finals. Keyboard (click detail 0)
     keeps the existing confirm flow; pointer must hold ~700ms. */
  var HOLD_IDS = ['stDelConfirmBtn','mobDelConfirmBtn','stTrashEmptyBtn','mobTrashEmptyBtn'];
  function hold() {
    HOLD_IDS.forEach(function (id) {
      var b = $(id); if (!b || b.dataset.cmHold) return; b.dataset.cmHold = '1'; b.classList.add('cm-hold');
      b.title = 'Press and hold to confirm';
      var timer = null, armed = false;
      var cancel = function () { clearTimeout(timer); timer = null; b.classList.remove('cm-holding'); };
      b.addEventListener('pointerdown', function (e) {
        if (b.disabled) return; b.classList.add('cm-holding');
        timer = setTimeout(function () { armed = true; b.classList.remove('cm-holding'); b.click(); }, 700);
      });
      ['pointerup','pointerleave','pointercancel'].forEach(function (ev) { b.addEventListener(ev, cancel); });
      b.addEventListener('click', function (e) {
        if (armed) { armed = false; return; }        // hold completed: allow
        if (e.detail === 0) return;                  // keyboard: existing flow
        e.preventDefault(); e.stopImmediatePropagation(); // short tap: block
      }, true);
    });
  }

  /* 5. Animated empty states (existing Lottie asset, text fallback kept). */
  function empties() {
    document.querySelectorAll('.empty-state').forEach(function (el) {
      if (el.querySelector('.cm-empty-lottie')) return;
      var d = document.createElement('div');
      d.className = 'celora-lottie cm-empty-lottie'; d.setAttribute('aria-hidden','true');
      d.setAttribute('data-celora-lottie','');
      d.setAttribute('data-lottie-src', location.protocol === 'file:' || /mobile|capacitor/i.test(location.href) || !$('stPhotosGrid')
        ? 'lottie/celora-processing.json' : '/static/lottie/celora-processing.json');
      el.insertBefore(d, el.firstChild);
      if (window.CeloraLottie) window.CeloraLottie.mount(d);
    });
  }

  /* 6. Real-time input feedback (not colour-only: icon + text + aria). */
  function feedback(input, ok, msg) {
    var m = input.parentNode.querySelector('.cm-field-msg[data-for="' + input.id + '"]');
    if (!m) { m = document.createElement('span'); m.className = 'cm-field-msg'; m.dataset.for = input.id;
      m.id = input.id + '-cmmsg'; input.parentNode.insertBefore(m, input.nextSibling); }
    m.className = 'cm-field-msg ' + (ok ? 'cm-ok' : 'cm-err');
    m.textContent = msg ? ((ok ? '✓ ' : '⚠ ') + msg) : '';
    input.classList.toggle('cm-valid', !!ok && !!msg); input.classList.toggle('cm-invalid', !ok && !!msg);
    input.setAttribute('aria-invalid', ok ? 'false' : 'true');
    input.setAttribute('aria-describedby', m.id);
  }
  function inputs() {
    document.addEventListener('input', function (e) {
      var t = e.target; if (!t || t.tagName !== 'INPUT') return;
      var v = t.value.trim(), id = (t.id || '').toLowerCase();
      if (t.type === 'email' || /email/.test(id)) feedback(t, /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), v ? (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? 'Looks good' : 'Enter a valid email') : '');
      else if (t.type === 'password' || /pass/.test(id)) feedback(t, v.length >= 6, v ? (v.length >= 6 ? 'Password length OK' : 'At least 6 characters') : '');
      else if (/look|code|redeem/.test(id)) feedback(t, /^[A-Za-z0-9\-_]{4,}$/.test(v), v ? (/^[A-Za-z0-9\-_]{4,}$/.test(v) ? 'Code format OK' : 'Check the code and try again') : '');
      else if (/search/.test(id)) feedback(t, true, v ? 'Searching for “' + v.slice(0, 30) + '”' : '');
    });
  }

  /* 7+8. Spark burst + pulse/check on save/share success toasts. */
  var lastSaveBtn = null;
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button');
    if (b && /save|share|download|export/i.test(b.id + ' ' + b.textContent)) lastSaveBtn = b;
  }, true);
  function celebrate() {
    var b = lastSaveBtn; if (!b || reduced()) return;
    b.classList.remove('cm-pulse'); void b.offsetWidth; b.classList.add('cm-pulse');
    var r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    for (var i = 0; i < 10; i++) {
      var s = document.createElement('span'); s.className = 'cm-spark';
      var a = (i / 10) * Math.PI * 2;
      s.style.left = cx + 'px'; s.style.top = cy + 'px';
      s.style.setProperty('--dx', Math.cos(a) * 44 + 'px'); s.style.setProperty('--dy', Math.sin(a) * 34 + 'px');
      document.body.appendChild(s); setTimeout(function (el) { el.remove(); }, 700, s);
    }
  }
  var lastCelebrate = 0;
  function toasts() {
    ['toastPill', 'stToast', 'toast'].forEach(function (id) {
      var el = $(id); if (!el) return;
      new MutationObserver(function () {
        var txt = el.textContent || '';
        if (!/saved|shared|downloaded|exported/i.test(txt) || /fail|error/i.test(txt)) return;
        var now = Date.now();
        if (now - lastCelebrate < 600) return; // debounce duplicate mutations
        lastCelebrate = now; celebrate();
      }).observe(el, { subtree: true, characterData: true, childList: true });
    });
  }

  /* 9. Expand same element: FLIP clone from library card toward centre.
     Non-blocking overlay; navigation/Back untouched. */
  function expand() {
    document.addEventListener('click', function (e) {
      if (reduced()) return;
      if (document.querySelector('#mobSelectBar.open,#stSelectBar.open,.st-select-mode')) return;
      var img = e.target.closest && e.target.closest('#stPhotosGrid img,#stRecentGrid img,#cloudPhotoGrid img,#devicePhotoGrid img');
      if (!img) return;
      var r = img.getBoundingClientRect(); if (!r.width) return;
      var c = img.cloneNode(); c.className = 'cm-expand-clone'; c.removeAttribute('id');
      c.style.cssText = 'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
      document.body.appendChild(c);
      requestAnimationFrame(function () {
        var w = Math.min(innerWidth * .86, 560), h = w * (r.height / r.width);
        c.style.left = (innerWidth - w) / 2 + 'px'; c.style.top = Math.max(24, (innerHeight - h) / 2) + 'px';
        c.style.width = w + 'px'; c.style.height = h + 'px'; c.style.opacity = '.92';
      });
      setTimeout(function () { c.style.opacity = '0'; }, 430);
      setTimeout(function () { c.remove(); }, 650);
    });
  }

  /* 10. Icon crossfade on favourite / play-pause swaps. */
  function icons() {
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button');
      if (b && /fav|heart|play|pause/i.test(b.id + ' ' + (b.getAttribute('aria-label') || '') + ' ' + b.className)) {
        b.classList.remove('cm-icon-swap'); void b.offsetWidth; b.classList.add('cm-icon-swap');
      }
    });
  }

  /* 11. Mask reveal on result / split overlay; yields to interaction. */
  function masks() {
    ['stSplitOverlay'].forEach(function (id) {
      var el = $(id); if (!el) return;
      new MutationObserver(function () {
        if (reduced() || el.classList.contains('cm-mask-reveal')) return;
        el.classList.add('cm-mask-reveal');
        setTimeout(function () { el.classList.remove('cm-mask-reveal'); }, 650);
      }).observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
      el.addEventListener('pointerdown', function () { el.classList.remove('cm-mask-reveal'); });
    });
  }

  function init() { skeletons(); steppers(); stacks(); hold(); empties(); inputs(); toasts(); expand(); icons(); masks(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.CeloraMicro = { setStep: setStep, feedback: feedback, celebrate: celebrate };
})();
