/* C-1 micro-interactions (shared web + mobile, synced).
   Additive only: observes/delegates, preserves ids, bindings, Back stack.
   Guardrails: reduced-motion, 44px untouched, no new libraries. */
(function () {
  'use strict';
  var reduced = function () { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; };
  var $ = function (id) { return document.getElementById(id); };

  /* #12: observers are scoped to the app/studio containers that can
     actually contain the target nodes — never document.body subtree,
     which fired on every DOM change anywhere (toasts, sparks, canvas
     overlays). Nested roots are de-duplicated. If no known container
     exists on this page, no observer is installed at all. */
  function scopedRoots() {
    var sels = ['.studio-shell', '#appShell', '#editorScreen', '#mobSelectBar',
      '#stSelectBar', '.sheet-backdrop', '.auth-screen', '.lg-popover'];
    var roots = [];
    sels.forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (el) {
        var covered = roots.some(function (r) { return r === el || r.contains(el); });
        if (!covered) roots.push(el);
      });
    });
    return roots;
  }
  function observeScoped(observer, opts) {
    scopedRoots().forEach(function (root) { observer.observe(root, opts); });
  }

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
    steps.forEach(function (s, i) {
      var nextCls = 'cm-step' + (i < n ? ' done' : i === n ? ' on' : '');
      if (s.className !== nextCls) s.className = nextCls;
    });
    lines.forEach(function (l, i) {
      var want = i < n;
      if (l.classList.contains('cm-line-done') !== want) l.classList.toggle('cm-line-done', want);
    });
  }
  function steppers() {
    /* #7: the fixed Upload -> Processing -> Done stepper claimed stages
       the app does not actually know (save/share/batch are not uploads,
       and a server stage label is the only honest stage signal). It is
       no longer auto-inserted; progress shows a real % or an
       indeterminate indicator plus the caller's stage label instead.
       makeStepper/setStep stay exported for compatibility only. */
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
    var describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    if (describedBy.indexOf(m.id) === -1) describedBy.push(m.id);
    input.setAttribute('aria-describedby', describedBy.join(' '));
  }
  function inputs() {
    document.addEventListener('input', function (e) {
      var t = e.target; if (!t || t.tagName !== 'INPUT') return;
      var v = t.value.trim(), id = (t.id || '').toLowerCase();
      if (t.type === 'email' || /email/.test(id)) feedback(t, /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), v ? (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? 'Looks good' : 'Enter a valid email') : '');
      else if (t.type === 'password' || /pass/.test(id)) feedback(t, v.length >= 6, v ? (v.length >= 6 ? 'Password length OK' : 'At least 6 characters') : '');
      else if (/look|code|redeem/.test(id)) feedback(t, /^[A-Za-z0-9\-_]{4,}$/.test(v), v ? (/^[A-Za-z0-9\-_]{4,}$/.test(v) ? 'Code format OK' : 'Check the code and try again') : '');
    });
  }

  /* 7+8. Spark burst + pulse/check on save/share success toasts. */
  var lastSaveBtn = null;
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button');
    if (b && /save|share|download|export/i.test(b.id + ' ' + b.textContent)) lastSaveBtn = b;
  }, true);
  function celebrate() {
    var b = lastSaveBtn; if (!b || !b.isConnected || reduced()) return;
    var r = b.getBoundingClientRect(); if (!r.width && !r.height) return;
    b.classList.remove('cm-pulse'); void b.offsetWidth; b.classList.add('cm-pulse');
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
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
      if (!b || b.classList.contains('celora-fav-btn')) return;
      if (/fav|heart|play|pause/i.test(b.id + ' ' + (b.getAttribute('aria-label') || '') + ' ' + b.className)) {
        b.classList.remove('cm-icon-swap'); void b.offsetWidth; b.classList.add('cm-icon-swap');
      }
    });
  }

  /* 11. Mask reveal on result / split overlay; yields to interaction. */
  function masks() {
    ['stSplitOverlay'].forEach(function (id) {
      var el = $(id); if (!el) return;
      var wasVis = false;
      new MutationObserver(function () {
        var isVis = el.style.display !== 'none' && !el.hidden && el.offsetWidth > 0;
        var justOpened = !wasVis && isVis;
        wasVis = isVis;
        if (!justOpened || reduced() || el.classList.contains('cm-mask-reveal')) return;
        el.classList.add('cm-mask-reveal');
        setTimeout(function () { el.classList.remove('cm-mask-reveal'); }, 650);
      }).observe(el, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
      el.addEventListener('pointerdown', function () { el.classList.remove('cm-mask-reveal'); });
    });
  }


  /* ==================== C-2 MICRO-INTERACTIONS (App + Web) ==================== */
  var THINK_STAGES = ['Working', 'Working', 'Finishing touches']; // legacy setStage(idx) only; prefer setStageLabel(text)
  var cometUid = 0;

  /* 4. Comet Ring (16-20px thin ring with glowing Neon Lime comet head) */
  function createCometRing(size) {
    var sz = Math.max(14, Math.min(28, size || 18));
    var id = 'cmCometGrad' + (++cometUid);
    var span = document.createElement('span');
    span.className = 'cm-comet';
    span.style.setProperty('--cm-comet-sz', sz + 'px');
    span.setAttribute('aria-hidden', 'true'); // decorative; button label/aria-busy announces state
    span.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
        '<defs>' +
          '<linearGradient id="' + id + '" x1="0%" y1="0%" x2="100%" y2="0%">' +
            '<stop offset="0%" stop-color="#CDF22B" stop-opacity="0"/>' +
            '<stop offset="70%" stop-color="#CDF22B" stop-opacity="0.72"/>' +
            '<stop offset="100%" stop-color="#CDF22B" stop-opacity="1"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<circle cx="12" cy="12" r="9" stroke="var(--cm-track, rgba(128,128,128,0.22))" stroke-width="2.2"/>' +
        '<path d="M12 3 A9 9 0 0 1 21 12" stroke="url(#' + id + ')" stroke-width="2.4" stroke-linecap="round"/>' +
        '<circle cx="21" cy="12" r="1.7" fill="#CDF22B"/>' +
      '</svg>';
    return span;
  }

  /* 2. Odometer (vertical rolling tabular digits) */
  function createOdometer(initialPct, standalone) {
    var root = document.createElement('span');
    root.className = 'cm-odo' + (standalone ? ' cm-odo-standalone' : '');
    root.setAttribute('aria-hidden', 'true');
    var cols = [];
    for (var c = 0; c < 3; c++) {
      var col = document.createElement('span');
      col.className = 'cm-odo-col';
      var strip = document.createElement('span');
      strip.className = 'cm-odo-strip';
      var digits = '';
      for (var d = 0; d <= 9; d++) digits += '<span>' + d + '</span>';
      strip.innerHTML = digits;
      col.appendChild(strip);
      root.appendChild(col);
      cols.push({ col: col, strip: strip });
    }
    var unit = document.createElement('span');
    unit.className = 'cm-odo-unit';
    unit.textContent = '%';
    root.appendChild(unit);

    function setValue(val) {
      var n = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
      var str = String(n);
      // Show only active digits cleanly without jitter
      var pad = str.length === 1 ? [null, null, Number(str[0])]
              : str.length === 2 ? [null, Number(str[0]), Number(str[1])]
              : [Number(str[0]), Number(str[1]), Number(str[2])];
      for (var i = 0; i < 3; i++) {
        if (pad[i] === null) {
          cols[i].col.style.display = 'none';
        } else {
          cols[i].col.style.display = 'inline-block';
          cols[i].strip.style.setProperty('--cm-d', pad[i]);
        }
      }
    }
    setValue(initialPct || 0);
    return { el: root, setValue: setValue };
  }

  /* 5. Thinking Text (synced to C-1 stepper stages, polite aria-live on stage change only) */
  function createThinkingText(initialStage) {
    var wrap = document.createElement('div');
    wrap.className = 'cm-thinking';
    var live = document.createElement('span');
    live.className = 'cm-thinking-stage';
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    var dots = document.createElement('span');
    dots.className = 'cm-thinking-dots';
    dots.setAttribute('aria-hidden', 'true');
    dots.innerHTML = '<i>.</i><i>.</i><i>.</i>';
    wrap.appendChild(live);
    wrap.appendChild(dots);

    var curStage = -1;
    function setStage(idx) {
      var s = Math.max(0, Math.min(THINK_STAGES.length - 1, Number(idx) || 0));
      if (s === curStage) return;
      curStage = s;
      live.textContent = THINK_STAGES[s];
    }
    function setStageLabel(text) {
      var label = String(text || '').replace(/[.…]+\s*$/, '').trim() || 'Working';
      if (live.textContent !== label) live.textContent = label;
      curStage = -1;
    }
    setStage(initialStage || 0);
    return { el: wrap, setStage: setStage, setStageLabel: setStageLabel };
  }

  /* 1. Liquid Fill (Neon Lime wave + dual-layer clipped Odometer + honest progress) */
  function createLiquidFill() {
    var wrap = document.createElement('div');
    wrap.className = 'cm-liquid-wrap';

    var circle = document.createElement('div');
    circle.className = 'cm-liquid';
    circle.setAttribute('role', 'progressbar');
    circle.setAttribute('aria-valuemin', '0');
    circle.setAttribute('aria-valuemax', '100');
    circle.setAttribute('aria-valuenow', '0');

    var fill = document.createElement('div');
    fill.className = 'cm-liquid-fill';
    var waveSvg =
      '<svg class="cm-liquid-wave" viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true">' +
        '<path d="M0 7 Q25 0 50 7 T100 7 T150 7 T200 7 L200 14 L0 14 Z" fill="#CDF22B"/>' +
      '</svg>' +
      '<svg class="cm-liquid-wave cm-wave-b" viewBox="0 0 200 14" preserveAspectRatio="none" aria-hidden="true">' +
        '<path d="M0 7 Q25 14 50 7 T100 7 T150 7 T200 7 L200 14 L0 14 Z" fill="#CDF22B"/>' +
      '</svg>';
    fill.innerHTML = waveSvg + '<div class="cm-liquid-body"></div>';

    var baseLayer = document.createElement('div');
    baseLayer.className = 'cm-liquid-num-layer cm-liquid-num-base';
    var odoBase = createOdometer(0, false);
    baseLayer.appendChild(odoBase.el);

    var clipLayer = document.createElement('div');
    clipLayer.className = 'cm-liquid-num-layer cm-liquid-num-clip';
    var odoClip = createOdometer(0, false);
    clipLayer.appendChild(odoClip.el);

    circle.appendChild(fill);
    circle.appendChild(baseLayer);
    circle.appendChild(clipLayer);

    var thinking = createThinkingText(0);
    wrap.classList.add('cm-liquid-indeterminate');
    circle.removeAttribute('aria-valuenow');
    circle.setAttribute('aria-valuetext', 'Working');
    wrap.appendChild(circle);
    wrap.appendChild(thinking.el);

    var currentPct = 0;
    var hasRealPct = false;
    var isDone = false;

    function render(pct) {
      var clamped = isDone ? Math.min(100, Math.max(0, pct)) : Math.min(99, Math.max(0, pct));
      // #7 monotonic: within one showing, never move backwards.
      if (hasRealPct && clamped < currentPct) clamped = currentPct;
      currentPct = clamped;
      hasRealPct = true;
      wrap.classList.remove('cm-liquid-indeterminate');
      var rounded = Math.round(clamped);
      circle.style.setProperty('--cm-pct', clamped.toFixed(1) + '%');
      circle.setAttribute('aria-valuenow', String(rounded));
      circle.removeAttribute('aria-valuetext');
      odoBase.setValue(rounded);
      odoClip.setValue(rounded);
      // No stage is inferred from the percentage; the caller/server
      // stage label (setStageLabel) is the only stage signal.
    }

    function setIndeterminate(label) {
      if (isDone) return;
      if (hasRealPct) { // keep last real % rather than regressing
        if (label) thinking.setStageLabel(label);
        return;
      }
      wrap.classList.add('cm-liquid-indeterminate');
      circle.removeAttribute('aria-valuenow');
      circle.setAttribute('aria-valuetext', label || 'Working');
      if (label) thinking.setStageLabel(label);
    }

    function setProgress(pct, doneFlag, label) {
      if (doneFlag) {
        isDone = true;
        render(100);
        thinking.setStageLabel('Complete');
        return;
      }
      isDone = false;
      if (typeof pct !== 'number' || !isFinite(pct)) { setIndeterminate(label); return; }
      render(Math.min(99, pct));
      if (label) thinking.setStageLabel(label);
    }

    /* Back-compat name only: this used to run a fake time-based crawl
       (8% -> 94% on a timer). It now shows an honest indeterminate
       state until a real percentage arrives. */
    function startStageCrawl(label) { setIndeterminate(label); }
    function stopCrawl() { /* no timer exists any more */ }

    function reset() {
      isDone = false;
      hasRealPct = false;
      currentPct = 0;
      wrap.classList.remove('cm-liquid-indeterminate');
      circle.style.setProperty('--cm-pct', '0%');
      circle.setAttribute('aria-valuenow', '0');
      circle.removeAttribute('aria-valuetext');
      odoBase.setValue(0);
      odoClip.setValue(0);
      thinking.setStageLabel('Working');
    }

    return {
      el: wrap,
      setProgress: setProgress,
      setIndeterminate: setIndeterminate,
      setStage: thinking.setStage,
      setStageLabel: thinking.setStageLabel,
      startStageCrawl: startStageCrawl,
      stopCrawl: stopCrawl,
      reset: reset
    };
  }

  /* Wire Liquid Fill + Odometer + Thinking Text into Mobile #progressModal & Web Studio */
  function attachLiquidProcessing() {
    // A. Mobile #progressModal
    var modal = $('progressModal');
    if (modal && !modal.dataset.cmLiquidMounted) {
      modal.dataset.cmLiquidMounted = '1';
      var card = modal.querySelector('.progress-card');
      if (card) {
        var liq = createLiquidFill();
        var orb = card.querySelector('.celora-golden-orb');
        if (orb && orb.parentNode) {
          card.classList.add('cm-liquid-active');
          var pctEl = $('progPct'); if (pctEl) { pctEl.classList.add('cm-legacy-pct-only'); if (pctEl.parentNode && pctEl.parentNode !== card) pctEl.parentNode.classList.add('cm-legacy-pct-row'); }
          orb.parentNode.insertBefore(liq.el, orb);
        } else {
          card.insertBefore(liq.el, card.firstChild);
        }
        var lastOpen = null;
        var lastKey = null;
        var syncModal = function () {
          var isOpen = modal.classList.contains('open');
          var pctNode = $('progPct');
          var subNode = $('progSub');
          var pctText = pctNode ? pctNode.textContent.trim() : '';
          var subText = subNode ? subNode.textContent.trim() : '';
          // #7: only an exact "NN%" is a real percentage; empty means
          // indeterminate (stage label only), never a fake crawl.
          var rawPct = /^\d+%$/.test(pctText) ? parseInt(pctText, 10) : null;
          var key = (isOpen ? '1' : '0') + '|' + pctText + '|' + subText;
          if (key === lastKey) return;
          lastOpen = isOpen;
          lastKey = key;
          if (!isOpen) { liq.reset(); return; }
          if (rawPct != null) liq.setProgress(rawPct, rawPct >= 100, subText);
          else liq.setIndeterminate(subText);
        };
        // Observe ONLY modal's own class + the two label nodes (scoped,
        // no subtree) so Liquid Fill DOM updates cannot re-trigger this.
        new MutationObserver(syncModal).observe(modal, {
          attributes: true,
          attributeFilter: ['class']
        });
        ['progPct', 'progSub'].forEach(function (id) {
          var node = $(id);
          if (node) new MutationObserver(syncModal).observe(node, {
            subtree: true, characterData: true, childList: true
          });
        });
      }
    }

    // B. Web Studio dynamic .celora-lottie-lg AI processing panel.
    // #12: observed only inside the studio/app containers, not body.
    var activeWebLiq = null;
    window.__celoraSetWebLiquid = function (pct, doneFlag) {
      if (!activeWebLiq || !activeWebLiq.el.isConnected) return;
      if (doneFlag) { activeWebLiq.setProgress(100, true); return; }
      if (typeof pct === 'number' && isFinite(pct) && pct > 0) {
        activeWebLiq.setProgress(pct, false);
      } else {
        activeWebLiq.setIndeterminate();
      }
    };
    var liqRaf = 0;
    var liqObserver = new MutationObserver(function () {
      if (liqRaf) return;
      liqRaf = requestAnimationFrame(function () {
        liqRaf = 0;
        document.querySelectorAll('.celora-lottie-lg:not([data-cm-liquid])').forEach(function (el) {
          if (el.closest('#progressModal')) return;
          el.dataset.cmLiquid = '1';
          var parent = el.parentNode;
          if (!parent) return;
          parent.classList.add('cm-liquid-active');
          var liq = createLiquidFill();
          activeWebLiq = liq;
          parent.insertBefore(liq.el, el);
          var initPct = parseInt(el.getAttribute('data-init-pct') || '0', 10) || 0;
          // #7: no crawl when the server has not reported a real %.
          if (initPct > 0) liq.setProgress(initPct, false);
          else liq.setIndeterminate();
        });
      });
    });
    observeScoped(liqObserver, { childList: true, subtree: true });
  }

  /* 3. Button Morph (Generate / Apply buttons, App + Web) */
  function prepareMorphButton(btn) {
    if (!btn || btn.dataset.cmMorphReady) return;
    btn.dataset.cmMorphReady = '1';
    if (window.getComputedStyle) { var br = getComputedStyle(btn).borderRadius; if (br) btn.style.setProperty('--cm-btn-r', br); }
    btn.classList.add('cm-morph-btn');
    btn.addEventListener('click', function (e) {
      if (btn.dataset.cmMorphing === '1') { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    var origText = btn.textContent.trim();
    btn.dataset.cmOrigLabel = origText;
    // Wrap existing label nodes cleanly
    var lbl = document.createElement('span');
    lbl.className = 'cm-morph-lbl';
    while (btn.firstChild) lbl.appendChild(btn.firstChild);
    var ind = document.createElement('span');
    ind.className = 'cm-morph-ind';
    ind.appendChild(createCometRing(18));
    btn.appendChild(lbl);
    btn.appendChild(ind);
  }

  function startButtonMorph(btn) {
    if (!btn || btn.dataset.cmMorphing === '1') return;
    prepareMorphButton(btn);
    btn.dataset.cmMorphing = '1';
    btn.setAttribute('aria-busy', 'true');
    // #21: disabling the focused button drops focus to <body>; keep it
    // focusable with aria-disabled (clicks are blocked above) instead.
    if (document.activeElement === btn) btn.setAttribute('aria-disabled', 'true');
    else btn.disabled = true;
    var lbl = btn.querySelector('.cm-morph-lbl');
    if (reduced()) {
      if (lbl) lbl.textContent = 'Working\u2026';
      btn.classList.add('cm-morphing');
      return;
    }
    var rect = btn.getBoundingClientRect();
    var h = Math.max(36, rect.height || 42);
    var w = Math.max(h, rect.width || 120);
    var insetPx = Math.max(0, (w - h) / 2);
    btn.style.setProperty('--cm-morph-inset', insetPx.toFixed(1) + 'px');
    btn.classList.remove('cm-morph-ok');
    btn.classList.add('cm-morphing');
  }

  function endButtonMorph(btn, success) {
    if (!btn || btn.dataset.cmMorphing !== '1') return;
    btn.dataset.cmMorphing = '0';
    btn.removeAttribute('aria-busy');
    btn.removeAttribute('aria-disabled');
    btn.disabled = false;
    btn.classList.remove('cm-morphing');
    var lbl = btn.querySelector('.cm-morph-lbl');
    var orig = btn.dataset.cmOrigLabel || 'Done';
    if (success && lbl) {
      btn.classList.add('cm-morph-ok');
      lbl.innerHTML = '<span class="cm-morph-check" aria-hidden="true">\u2713</span><span>' + orig + '</span>';
      setTimeout(function () {
        btn.classList.remove('cm-morph-ok');
        if (lbl && btn.dataset.cmMorphing !== '1') lbl.textContent = orig;
      }, 1200);
    } else if (lbl) {
      lbl.textContent = orig;
    }
  }

  function morphButton(btn, taskPromise) {
    if (!btn) return Promise.resolve();
    startButtonMorph(btn);
    return Promise.resolve(taskPromise).then(function (res) {
      endButtonMorph(btn, true);
      return res;
    }, function (err) {
      endButtonMorph(btn, false);
      throw err;
    });
  }

  /* Auto-upgrade generic spinners to Comet Ring & observe Generate/Apply buttons */
  function attachCometAndMorphObservers() {
    var upgradeSpinners = function (root) {
      if (!root || !root.querySelectorAll) return;
      root.querySelectorAll('.spinner, .loading-spinner, [data-cm-comet]').forEach(function (el) {
        if (el.dataset.cmCometDone) return;
        el.dataset.cmCometDone = '1';
        var sz = parseInt(el.getAttribute('data-cm-comet'), 10) || 18;
        el.innerHTML = '';
        el.appendChild(createCometRing(sz));
      });
    };
    upgradeSpinners(document);

    // Observe busy Generate / Apply / Save buttons (rAF-batched, exits cleanly for any label)
    var BUSY_RE = /^(generating|applying|saving|exporting|working)/i;
    var pendingSpinnerNodes = [];
    var pendingButtons = new Set();
    var morphRaf = 0;
    function flushMorphMutations() {
      morphRaf = 0;
      while (pendingSpinnerNodes.length) {
        var n = pendingSpinnerNodes.pop();
        if (n && n.isConnected) upgradeSpinners(n);
      }
      pendingButtons.forEach(function (t) {
        if (!t || !t.isConnected) return;
        var txt = (t.textContent || '').trim();
        if (t.disabled && BUSY_RE.test(txt) && t.dataset.cmMorphing !== '1') {
          if (!t.dataset.cmOrigLabel) {
            t.dataset.cmOrigLabel = txt.indexOf('Depth') !== -1 ? 'Apply Depth Blur + Relight'
              : (txt.indexOf('Saving') !== -1 ? 'Save' : 'Generate AI Style');
          }
          startButtonMorph(t);
        } else if (!t.disabled && t.dataset.cmMorphing === '1') {
          if (txt && !BUSY_RE.test(txt)) t.dataset.cmOrigLabel = txt;
          endButtonMorph(t, true);
        }
      });
      pendingButtons.clear();
    }
    var morphObserver = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === 'childList') {
          for (var j = 0; j < m.addedNodes.length; j++) {
            var an = m.addedNodes[j];
            if (an.nodeType === 1) pendingSpinnerNodes.push(an);
          }
        }
        var t = m.target;
        if (t && t.nodeType === 1 && t.tagName === 'BUTTON') pendingButtons.add(t);
      }
      if (!morphRaf && (pendingSpinnerNodes.length || pendingButtons.size)) {
        morphRaf = requestAnimationFrame(flushMorphMutations);
      }
    });
    // #12: scoped to app/studio containers, not whole-document.
    observeScoped(morphObserver, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled']
    });
  }

  function init() { skeletons(); steppers(); stacks(); hold(); empties(); inputs(); toasts(); expand(); icons(); masks(); attachLiquidProcessing(); attachCometAndMorphObservers(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.CeloraMicro = { setStep: setStep, feedback: feedback, celebrate: celebrate, createLiquidFill: createLiquidFill, createOdometer: createOdometer, createCometRing: createCometRing, createThinkingText: createThinkingText, morphButton: morphButton, startButtonMorph: startButtonMorph, endButtonMorph: endButtonMorph, setWebLiquidProgress: function (pct, doneFlag) { if (window.__celoraSetWebLiquid) window.__celoraSetWebLiquid(pct, doneFlag); } };
})();
