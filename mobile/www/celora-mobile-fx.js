/**
 * Celora Mobile Drop B — 10 Buttery-Smooth Native-Grade Micro-Interactions
 * (Bottom Sheet Swipe-Dismiss, Confetti Burst, Circular AI Ring, Sliding Segmented Pill,
 *  Swipeable Dynamic-Island Toast, Star Favorite Pop, Shimmer Decode, Staggered Speed-Dial)
 */
(function initCeloraMobileDropB() {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* 1. Bottom Sheet Swipe-Down-to-Dismiss Gesture (Flowbite-style) */
  function wireSheetSwipe() {
    document.querySelectorAll('.sheet-backdrop:not(.fullscreen)').forEach((backdrop) => {
      const sheet = backdrop.querySelector('.sheet-panel, .sheet, .bottom-sheet, .modal-card');
      if (!sheet || sheet.dataset.swipeWired || sheet.classList.contains('progress-card')) return;
      sheet.dataset.swipeWired = '1';

      if (!sheet.querySelector('.celora-drag-handle')) {
        const handle = document.createElement('div');
        handle.className = 'celora-drag-handle';
        handle.setAttribute('aria-hidden', 'true');
        sheet.insertBefore(handle, sheet.firstChild);
      }

      let startY = 0;
      let curDy = 0;
      let dragging = false;

      sheet.addEventListener('touchstart', (e) => {
        if (sheet.scrollTop > 4) return;
        startY = e.touches[0].clientY;
        curDy = 0;
        dragging = true;
        sheet.style.transition = 'none';
      }, { passive: true });

      sheet.addEventListener('touchmove', (e) => {
        if (!dragging) return;
        const dy = e.touches[0].clientY - startY;
        if (dy > 0) {
          curDy = dy;
          sheet.style.transform = `translateY(${dy}px)`;
        }
      }, { passive: true });

      sheet.addEventListener('touchend', () => {
        if (!dragging) return;
        dragging = false;
        sheet.style.transition = 'transform 0.42s cubic-bezier(0.22, 1, 0.36, 1)';
        if (curDy > 95) {
          sheet.style.transform = 'translateY(110%)';
          setTimeout(() => {
            backdrop.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch (_) {} });
            backdrop.classList.remove('open', 'show', 'active');
            sheet.style.transform = '';
          }, 280);
        } else {
          sheet.style.transform = 'translateY(0)';
        }
      });
    });
  }

  /* 2. Cool Mode / Gold Confetti Burst (Magic UI-style, auto-cleans after ~1.1s) */
  window.celoraBurst = function celoraBurst(originX, originY) {
    if (reduced) return;
    const cvs = document.createElement('canvas');
    cvs.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9999;';
    document.body.appendChild(cvs);
    const ctx = cvs.getContext('2d');
    const w = (cvs.width = window.innerWidth);
    const h = (cvs.height = window.innerHeight);
    const ox = typeof originX === 'number' ? originX : w / 2;
    const oy = typeof originY === 'number' ? originY : h * 0.44;
    const colors = ['#F5C451', '#00E5FF', '#5B6CFF', '#FFE49E', '#FFFFFF'];
    const parts = Array.from({ length: 34 }, () => {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.6 + Math.random() * 6.4;
      return {
        x: ox, y: oy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 2.6,
        size: 3 + Math.random() * 4.5,
        rot: Math.random() * 360,
        vrot: (Math.random() - 0.5) * 14,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 1,
      };
    });

    function frame() {
      ctx.clearRect(0, 0, w, h);
      let alive = false;
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22;
        p.vx *= 0.985;
        p.rot += p.vrot;
        p.life -= 0.016;
        if (p.life > 0) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.life);
          ctx.translate(p.x, p.y);
          ctx.rotate((p.rot * Math.PI) / 180);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
          ctx.restore();
        }
      }
      if (alive) requestAnimationFrame(frame);
      else cvs.remove();
    }
    requestAnimationFrame(frame);
  };

  /* 8. Animated Circular Progress Ring synced live to #progPct */
  function wireCircularProgressRing() {
    const pctEl = document.getElementById('progPct');
    const arcEl = document.getElementById('progRingArc');
    const ringVal = document.getElementById('progRingVal');
    if (!pctEl || !arcEl) return;
    const CIRC = 226.2; // 2 * PI * 36
    let lastDone = false;

    function sync() {
      const m = (pctEl.textContent || '').match(/\d+/);
      const val = m ? Math.max(0, Math.min(100, parseInt(m[0], 10))) : 0;
      arcEl.style.strokeDashoffset = String(CIRC * (1 - val / 100));
      if (ringVal) ringVal.textContent = `${val}%`;
      if (val >= 100 && !lastDone) {
        lastDone = true;
        setTimeout(() => window.celoraBurst && window.celoraBurst(), 200);
      } else if (val < 50) {
        lastDone = false;
      }
    }
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(pctEl, { characterData: true, childList: true, subtree: true });
  }

  /* 5. Sliding Segmented Pill Indicator (Photo AI / Video AI / GIF AI + Cloud Filter Bar) */
  let lastAiModeLeft = null;
  let lastAiModeWidth = null;

  function wireSegmentedContainer(wrap, isDynamicAi) {
    if (!wrap || wrap.dataset.segWired) return;
    wrap.dataset.segWired = '1';
    wrap.classList.add('celora-seg-wrap');
    const thumb = document.createElement('span');
    thumb.className = 'celora-seg-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    wrap.insertBefore(thumb, wrap.firstChild);

    function positionThumb(instant) {
      const active = wrap.querySelector('.active, [aria-selected="true"]');
      if (!active) { thumb.style.opacity = '0'; return; }
      const targetLeft = active.offsetLeft;
      const targetWidth = active.offsetWidth;
      if (instant) {
        thumb.style.transition = 'none';
      } else {
        thumb.style.transition = '';
      }
      thumb.style.opacity = '1';
      thumb.style.width = targetWidth + 'px';
      thumb.style.transform = `translateX(${targetLeft}px)`;
      if (isDynamicAi) {
        lastAiModeLeft = targetLeft;
        lastAiModeWidth = targetWidth;
      }
    }

    if (isDynamicAi && lastAiModeLeft !== null && !reduced) {
      thumb.style.transition = 'none';
      thumb.style.opacity = '1';
      thumb.style.width = lastAiModeWidth + 'px';
      thumb.style.transform = `translateX(${lastAiModeLeft}px)`;
      requestAnimationFrame(() => requestAnimationFrame(() => positionThumb(false)));
    } else {
      requestAnimationFrame(() => positionThumb(true));
    }

    wrap.addEventListener('click', () => setTimeout(() => positionThumb(false), 16));
    window.addEventListener('resize', () => positionThumb(true));
  }

  function wireSegmentedPills() {
    document.querySelectorAll('.ai-mode-pills').forEach((w) => wireSegmentedContainer(w, true));
    document.querySelectorAll('.celora-filter-bar, .ai-mode-tabs, .seg-tabs').forEach((w) => wireSegmentedContainer(w, false));
  }

  /* 9. Swipeable Dynamic-Island Toast Pill */
  function wireSwipeableToast() {
    const toast = document.getElementById('toastPill');
    if (!toast || toast.dataset.swipeWired) return;
    toast.dataset.swipeWired = '1';
    let sy = 0;
    toast.addEventListener('touchstart', (e) => { sy = e.touches[0].clientY; }, { passive: true });
    toast.addEventListener('touchend', (e) => {
      const dy = (e.changedTouches[0]?.clientY || sy) - sy;
      if (Math.abs(dy) > 22) {
        toast.classList.remove('show', 'open', 'visible');
      }
    }, { passive: true });
  }

  /* 10. Animated Star / Favorite Micro-Burst on Tap */
  function wireFavoriteBurst() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.celora-fav-btn, .fav-btn, .gal-fav-btn, [data-fav]');
      if (!btn || reduced) return;
      btn.classList.remove('celora-fav-pop');
      void btn.offsetWidth;
      btn.classList.add('celora-fav-pop');

      const r = btn.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      for (let i = 0; i < 6; i++) {
        const dot = document.createElement('span');
        dot.className = 'celora-star-spark';
        const ang = (i / 6) * Math.PI * 2;
        dot.style.left = cx + 'px';
        dot.style.top = cy + 'px';
        dot.style.setProperty('--tx', Math.cos(ang) * 24 + 'px');
        dot.style.setProperty('--ty', Math.sin(ang) * 24 + 'px');
        document.body.appendChild(dot);
        setTimeout(() => dot.remove(), 580);
      }
    }, true);
  }

  /* 6. Smooth Shimmer-to-Fade Image Decode on Gallery & Style Tiles */
  function wireGalleryShimmer() {
    function enhance(img) {
      if (!img || img.dataset.shimmerWired) return;
      img.dataset.shimmerWired = '1';
      if (!img.complete) {
        img.classList.add('celora-img-loading');
        const done = () => img.classList.remove('celora-img-loading');
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      }
    }
    document.querySelectorAll('.photo-grid img, .gal-grid img, .recent-strip img, .thumb-box img').forEach(enhance);

    let moRaf = 0;
    const mo = new MutationObserver(() => {
      if (moRaf) return;
      moRaf = requestAnimationFrame(() => {
        moRaf = 0;
        document.querySelectorAll('.photo-grid img:not([data-shimmer-wired]), .gal-grid img:not([data-shimmer-wired]), .recent-strip img:not([data-shimmer-wired]), .thumb-box img:not([data-shimmer-wired])').forEach(enhance);
        if (document.querySelector('.ai-mode-pills:not([data-seg-wired])')) wireSegmentedPills();
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  
  /* 0. Celora Opening Launch Splash Dismiss (smooth 1.3s cinematic intro, zero blocking) */
  function wireOpeningSplash() {
    const el = document.getElementById('celoraLaunchSplash');
    if (!el || el.dataset.dismissWired) return;
    el.dataset.dismissWired = '1';
    const holdMs = reduced ? 240 : 1220;
    const dismiss = () => {
      if (el.classList.contains('exiting')) return;
      el.classList.add('exiting');
      setTimeout(() => {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, reduced ? 120 : 520);
    };
    setTimeout(dismiss, holdMs);
    // Hard fail-safe so splash can never stick
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 2400);
  }

  function boot() {
    wireOpeningSplash();
    wireSheetSwipe();
    wireCircularProgressRing();
    wireSegmentedPills();
    wireSwipeableToast();
    wireFavoriteBurst();
    wireGalleryShimmer();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
