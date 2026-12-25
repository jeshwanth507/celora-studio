/**
 * Celora Motion Controller — All 30 Micro-Animations (Web + Mobile + Shared)
 * GPU-accelerated, zero dependencies, prefers-reduced-motion safe.
 */
(function (global) {
  'use strict';
  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let hudTimer = null;
  function showKeyHud(keyText, label) {
    if (reduced()) return;
    let el = document.getElementById('cmKeyHud');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cmKeyHud';
      el.className = 'cm-hud-pill';
      document.body.appendChild(el);
    }
    el.innerHTML = (keyText ? '<span class="cm-keycap">' + keyText + '</span>' : '') + '<span>' + (label || '') + '</span>';
    el.classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => el.classList.remove('show'), 1100);
  }

  function celebrateCrown() {
    if (reduced()) return;
    document.querySelectorAll('.celora-royal-crown').forEach((c) => {
      c.classList.remove('cm-crown-celebrate');
      void c.offsetWidth;
      c.classList.add('cm-crown-celebrate');
      setTimeout(() => c.classList.remove('cm-crown-celebrate'), 950);
    });
  }

  function triggerMagicCurtain(el) {
    if (reduced() || !el) return;
    el.classList.remove('cm-magic-curtain');
    void el.offsetWidth;
    el.classList.add('cm-magic-curtain');
    setTimeout(() => el.classList.remove('cm-magic-curtain'), 520);
  }

  function triggerPresetPulse(el) {
    if (reduced() || !el) return;
    el.classList.remove('cm-preset-pulse');
    void el.offsetWidth;
    el.classList.add('cm-preset-pulse');
    setTimeout(() => el.classList.remove('cm-preset-pulse'), 320);
  }

  function triggerOdometer(el) {
    if (reduced() || !el) return;
    el.classList.remove('cm-odometer-flip');
    void el.offsetWidth;
    el.classList.add('cm-odometer-flip');
    setTimeout(() => el.classList.remove('cm-odometer-flip'), 420);
  }

  function initMotion() {
    if (reduced()) return;

    // 1. Scroll-Linked Glass Navbar Condensation (Web #3)
    const nav = document.querySelector('.nav');
    if (nav) {
      const onScroll = () => nav.classList.toggle('cm-scrolled', window.scrollY > 36);
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }

    // 2. Magnetic Primary CTAs on Desktop Hover (Web #1)
    if (window.matchMedia && window.matchMedia('(hover: hover)').matches) {
      document.addEventListener('mousemove', (ev) => {
        const btn = ev.target && ev.target.closest && ev.target.closest('.btn-blue, .celora-select-btn');
        if (!btn) return;
        const r = btn.getBoundingClientRect();
        const dx = ((ev.clientX - (r.left + r.width / 2)) / (r.width / 2)) * 3;
        const dy = ((ev.clientY - (r.top + r.height / 2)) / (r.height / 2)) * 2.5;
        btn.style.transform = 'translate(' + dx.toFixed(1) + 'px, ' + dy.toFixed(1) + 'px)';
      }, { passive: true });
      document.addEventListener('mouseout', (ev) => {
        const btn = ev.target && ev.target.closest && ev.target.closest('.btn-blue, .celora-select-btn');
        if (btn) btn.style.transform = '';
      }, { passive: true });

      // 3. Pricing Card Cursor Spotlight Border (Web #10)
      document.querySelectorAll('.p-card').forEach((card) => {
        card.addEventListener('mousemove', (ev) => {
          const r = card.getBoundingClientRect();
          card.style.setProperty('--mx', (ev.clientX - r.left) + 'px');
          card.style.setProperty('--my', (ev.clientY - r.top) + 'px');
        }, { passive: true });
      });
    }

    // 4. Touch-Press Scale Compression (Mobile #3) + Star Burst (Mobile #9) + Undo/Redo Nudge (Shared #5)
    document.addEventListener('pointerdown', (ev) => {
      const t = ev.target && ev.target.closest && ev.target.closest('.t1-btn, .dock-btn, .chip-btn, .ed-chip-btn, .thumb-item, .start-tile, .style-card, .icon-btn, .celora-filter-chip');
      if (t) {
        t.classList.add('cm-pressed');
        const up = () => { t.classList.remove('cm-pressed'); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
        window.addEventListener('pointerup', up, { once: true });
        window.addEventListener('pointercancel', up, { once: true });
      }
    }, { passive: true });

    document.addEventListener('click', (ev) => {
      const fav = ev.target && ev.target.closest && ev.target.closest('.celora-fav-btn');
      if (fav) {
        fav.classList.remove('cm-star-burst');
        void fav.offsetWidth;
        fav.classList.add('cm-star-burst');
      }
      const undo = ev.target && ev.target.closest && ev.target.closest('#stUndoBtn, #edUndoBtn');
      if (undo) {
        undo.classList.remove('cm-nudge-left'); void undo.offsetWidth; undo.classList.add('cm-nudge-left');
      }
      const redo = ev.target && ev.target.closest && ev.target.closest('#stRedoBtn, #edRedoBtn');
      if (redo) {
        redo.classList.remove('cm-nudge-right'); void redo.offsetWidth; redo.classList.add('cm-nudge-right');
      }
      const sync = ev.target && ev.target.closest && ev.target.closest('#stSyncBtn, #cloudRefreshBtn, #topCloudBtn');
      if (sync) {
        sync.classList.remove('cm-spin-once'); void sync.offsetWidth; sync.classList.add('cm-spin-once');
      }
      const mascot = ev.target && ev.target.closest && ev.target.closest('.mascot-opt, #stMascotPicker button');
      if (mascot) {
        mascot.classList.remove('cm-mascot-boing'); void mascot.offsetWidth; mascot.classList.add('cm-mascot-boing');
      }
    });

    // 5. Slider Live Floating Value Bubble (Mobile #4) & Double-Tap Reset Pulse (Mobile #5)
    let bubble = null;
    let bubbleHide = null;
    const ensureBubble = () => {
      if (!bubble) {
        bubble = document.createElement('div');
        bubble.className = 'cm-slider-bubble';
        document.body.appendChild(bubble);
      }
      return bubble;
    };
    document.addEventListener('input', (ev) => {
      const r = ev.target;
      if (!r || r.tagName !== 'INPUT' || r.type !== 'range') return;
      const rect = r.getBoundingClientRect();
      const min = parseFloat(r.min || '0');
      const max = parseFloat(r.max || '100');
      const val = parseFloat(r.value || '0');
      const pct = max > min ? (val - min) / (max - min) : 0.5;
      const b = ensureBubble();
      b.textContent = (val > 0 && min < 0 ? '+' : '') + (Math.abs(val) < 5 && !Number.isInteger(val) ? val.toFixed(2) : Math.round(val));
      b.style.left = (rect.left + rect.width * pct) + 'px';
      b.style.top = (rect.top - 6) + 'px';
      b.classList.add('show');
      clearTimeout(bubbleHide);
      bubbleHide = setTimeout(() => b.classList.remove('show'), 650);
    }, { passive: true });

    document.addEventListener('dblclick', (ev) => {
      const r = ev.target;
      if (r && r.tagName === 'INPUT' && r.type === 'range') {
        r.classList.remove('cm-reset-pop');
        void r.offsetWidth;
        r.classList.add('cm-reset-pop');
      }
    });

    // 6. Drag-and-Drop Halo on Document (Web #6)
    document.addEventListener('dragover', (ev) => {
      const dz = document.querySelector('#stDropZone, .celora-empty-drop');
      if (dz) dz.classList.add('cm-drag-halo');
    });
    ['dragleave', 'drop'].forEach((evt) => {
      document.addEventListener(evt, () => {
        document.querySelectorAll('.cm-drag-halo').forEach((d) => d.classList.remove('cm-drag-halo'));
      });
    });

    // 7. Keyboard Shortcut HUD Flash (Web #7)
    window.addEventListener('keydown', (ev) => {
      if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
      const mod = ev.ctrlKey || ev.metaKey;
      const k = ev.key.toLowerCase();
      if (mod && k === 'z') showKeyHud(ev.shiftKey ? 'Ctrl+Shift+Z' : 'Ctrl+Z', ev.shiftKey ? 'Redo' : 'Undo');
      else if (mod && k === 'y') showKeyHud('Ctrl+Y', 'Redo');
      else if (ev.key === '\\') showKeyHud('\\', 'Before / After');
      else if (ev.key === '+' || ev.key === '=') showKeyHud('+', 'Zoom In');
      else if (ev.key === '-') showKeyHud('-', 'Zoom Out');
      else if (ev.key === '0') showKeyHud('0', 'Reset Zoom');
    });

    // 8. Swipe-to-Dismiss Toast Pill (Mobile #10)
    ['toast', 'stToast'].forEach((id) => {
      const t = document.getElementById(id);
      if (!t) return;
      let startY = 0;
      t.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; }, { passive: true });
      t.addEventListener('touchmove', (e) => {
        const dy = e.touches[0].clientY - startY;
        if (dy > 24) t.classList.remove('show');
      }, { passive: true });
    });
  }

  /* Liquid Glass Batch A+B: reduce-transparency toggle + dock pill.
     Runs even under prefers-reduced-motion (toggle is accessibility). */
  var GLASS_KEY = 'celora-reduce-transparency';
  function applyReduceTransparency(on) {
    document.documentElement.classList.toggle('reduce-transparency', !!on);
    var sw = document.getElementById('setReduceTransparencySwitch');
    if (sw) sw.classList.toggle('on', !!on);
    document.querySelectorAll('[data-reduce-transparency-toggle]').forEach(function (el) {
      el.classList.toggle('on', !!on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    try { localStorage.setItem(GLASS_KEY, on ? '1' : '0'); } catch (e) {}
  }
  function initGlass() {
    var stored = null;
    try { stored = localStorage.getItem(GLASS_KEY); } catch (e) {}
    var osPref = window.matchMedia &&
      window.matchMedia('(prefers-reduced-transparency: reduce)').matches;
    applyReduceTransparency(stored === null ? !!osPref : stored === '1');
    document.querySelectorAll('[data-reduce-transparency-toggle]').forEach(function (el) {
      el.addEventListener('click', function () {
        applyReduceTransparency(
          !document.documentElement.classList.contains('reduce-transparency'));
      });
    });

    // Sliding gold pill behind the active dock tab (transform/width only).
    var dock = document.getElementById('bottomDock');
    if (dock) {
      var pill = document.createElement('span');
      pill.className = 'dock-glass-pill';
      pill.setAttribute('aria-hidden', 'true');
      dock.insertBefore(pill, dock.firstChild);
      var movePill = function () {
        var active = dock.querySelector('.dock-btn.active');
        if (!active) { pill.style.width = '0px'; return; }
        pill.style.width = active.offsetWidth + 'px';
        pill.style.transform = 'translateX(' + active.offsetLeft + 'px)';
      };
      movePill();
      window.addEventListener('resize', movePill, { passive: true });
      if (window.MutationObserver) {
        new MutationObserver(movePill).observe(dock,
          { attributes: true, subtree: true, attributeFilter: ['class'] });
      }
      dock.addEventListener('click', function () { setTimeout(movePill, 30); });

      // Shrink dock while scrolling content, restore near top (scale only).
      if (!reduced()) {
        var ticking = false;
        document.addEventListener('scroll', function (ev) {
          if (ticking) return; ticking = true;
          requestAnimationFrame(function () {
            ticking = false;
            var t = ev.target;
            var y = (t === document || t === window)
              ? window.scrollY
              : (t && t.scrollTop) || 0;
            dock.classList.toggle('dock-compact', y > 90);
          });
        }, { passive: true, capture: true });
      }
    }
  }

  function initAll() { initGlass(); initMotion(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAll);
  else initAll();

  global.CeloraMotion = {
    showKeyHud,
    celebrateCrown,
    triggerMagicCurtain,
    triggerPresetPulse,
    triggerOdometer,
    setReduceTransparency: applyReduceTransparency,
  };
})(window);
