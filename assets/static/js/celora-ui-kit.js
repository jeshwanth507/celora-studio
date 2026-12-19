/**
 * Celora Shared UI Kit v1.0 (Vanilla JS, Zero Dependencies, 60fps Web & Android WebView)
 * Includes:
 *   1. CeloraBotAvatar   — 2D Canvas 3D-lit interactive mascot (default / working / sleeping + Pro crown)
 *   2. CeloraFloatingPanel — Button-to-panel spring FLIP morph (Quick Create, Tint Swatches, Prompt Notes, Preview)
 *   3. CeloraExpandableScreen — Pill-to-fullscreen 24px editorial Pro Upgrade / Waitlist morph (/api/waitlist)
 *   4. CeloraLogoCarousel — Staggered-column vertical flip capabilities & formats strip
 */
(function (global) {
  'use strict';

  const REDUCED_MOTION =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* =========================================================================
     0. INJECT SHARED STYLES ONCE
     ========================================================================= */
  function injectKitStyles() {
    if (document.getElementById('celora-ui-kit-styles')) return;
    const style = document.createElement('style');
    style.id = 'celora-ui-kit-styles';
    style.textContent = `
      /* --- 1. Bot Avatar --- */
      .celora-bot-host {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        position: relative;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
        cursor: pointer;
        vertical-align: middle;
      }
      .celora-bot-host canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
      .celora-avatar-picker {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        margin-top: 8px;
      }
      .celora-avatar-opt {
        width: 34px;
        height: 34px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.04);
        padding: 3px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: transform 0.16s ease, border-color 0.16s ease, background 0.16s ease;
      }
      .celora-avatar-opt:hover { transform: translateY(-1px); background: rgba(255, 255, 255, 0.09); }
      .celora-avatar-opt.active {
        border-color: #ff5a3c;
        background: rgba(255, 90, 60, 0.16);
      }

      /* --- 2. FloatingPanel (Spring FLIP Morph) --- */
      .cfp-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9990;
        background: rgba(4, 6, 10, 0.34);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease;
      }
      .cfp-backdrop.open {
        opacity: 1;
        pointer-events: auto;
      }
      .cfp-panel {
        position: fixed;
        z-index: 9995;
        min-width: 224px;
        max-width: min(320px, calc(100vw - 24px));
        border-radius: 16px;
        background: rgba(15, 18, 26, 0.96);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.68), inset 0 1px 0 rgba(255, 255, 255, 0.18);
        color: #f3f6fa;
        overflow: hidden;
        transform-origin: top left;
        opacity: 0;
        transform: scale(0.86) translateY(-6px);
        transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
      }
      .cfp-panel.open {
        opacity: 1;
        transform: scale(1) translateY(0);
      }
      .cfp-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 11px 14px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: rgba(236, 240, 245, 0.72);
      }
      .cfp-close {
        width: 24px;
        height: 24px;
        border-radius: 7px;
        border: none;
        background: rgba(255, 255, 255, 0.06);
        color: #cbd5e1;
        font-size: 15px;
        line-height: 1;
        cursor: pointer;
      }
      .cfp-close:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
      .cfp-body { padding: 10px 12px; }
      .cfp-action-btn {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 9px 10px;
        border: none;
        border-radius: 10px;
        background: transparent;
        color: #eef2f7;
        font-size: 13px;
        font-weight: 600;
        text-align: left;
        cursor: pointer;
        opacity: 0;
        transform: translateY(-6px);
        transition: background 0.14s ease, opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .cfp-panel.open .cfp-action-btn {
        opacity: 1;
        transform: translateY(0);
      }
      .cfp-action-btn:hover { background: rgba(255, 255, 255, 0.09); }
      .cfp-action-ico {
        width: 26px;
        height: 26px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.1);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #ff7a5c;
        flex: 0 0 26px;
      }
      .cfp-swatch-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
      }
      .cfp-swatch-btn {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 5px;
        padding: 8px 4px;
        border-radius: 11px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.03);
        color: #cbd5e1;
        font-size: 10.5px;
        font-weight: 600;
        cursor: pointer;
        transition: transform 0.16s ease, border-color 0.16s ease;
      }
      .cfp-swatch-btn:hover { transform: scale(1.05); border-color: rgba(255, 255, 255, 0.3); color: #fff; }
      .cfp-swatch-dot {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        border: 2px solid rgba(255, 255, 255, 0.22);
      }
      .cfp-note-area {
        width: 100%;
        min-height: 82px;
        resize: vertical;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.05);
        color: #f8fafc;
        padding: 9px 10px;
        font-size: 12.5px;
        font-family: inherit;
        outline: none;
        box-sizing: border-box;
      }
      .cfp-note-area:focus { border-color: #ff5a3c; }
      .cfp-note-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        margin-top: 8px;
        max-height: 120px;
        overflow-y: auto;
      }
      .cfp-note-chip {
        padding: 6px 9px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.04);
        color: #cbd5e1;
        font-size: 11.5px;
        text-align: left;
        cursor: pointer;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .cfp-note-chip:hover { background: rgba(255, 255, 255, 0.1); color: #fff; }
      .cfp-foot {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        padding: 9px 12px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
      }
      .cfp-btn-pri {
        padding: 7px 13px;
        border-radius: 9px;
        border: none;
        background: #ff5a3c;
        color: #fff;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      .cfp-btn-sec {
        padding: 7px 11px;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: transparent;
        color: #cbd5e1;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }

      /* --- 3. ExpandableScreen (Pill-to-Fullscreen 24px Pro Sheet) --- */
      .ces-overlay {
        position: fixed;
        inset: 0;
        z-index: 10020;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgba(5, 7, 11, 0.78);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.26s ease;
      }
      .ces-overlay.open {
        opacity: 1;
        pointer-events: auto;
      }
      .ces-sheet {
        position: relative;
        width: min(1040px, 100%);
        max-height: min(92dvh, 720px);
        overflow-y: auto;
        border-radius: 24px;
        background: linear-gradient(150deg, #13161f 0%, #0b0d13 55%, #161114 100%);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 36px 96px rgba(0, 0, 0, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.16);
        color: #f8fafc;
        transform: scale(0.92) translateY(20px);
        opacity: 0;
        transition: transform 0.38s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease;
      }
      .ces-overlay.open .ces-sheet {
        transform: scale(1) translateY(0);
        opacity: 1;
      }
      .ces-close {
        position: absolute;
        top: 16px;
        right: 16px;
        z-index: 4;
        width: 36px;
        height: 36px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.06);
        color: #f8fafc;
        font-size: 20px;
        line-height: 1;
        cursor: pointer;
      }
      .ces-close:hover { background: rgba(255, 255, 255, 0.14); }
      .ces-grid {
        display: grid;
        grid-template-columns: 1.05fr 1fr;
        gap: 36px;
        padding: 40px 44px;
        align-items: center;
      }
      @media (max-width: 820px) {
        .ces-grid {
          grid-template-columns: 1fr;
          gap: 24px;
          padding: 28px 22px 26px;
        }
      }
      .ces-kicker {
        display: inline-flex;
        align-items: center;
        gap: 9px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: rgba(236, 240, 245, 0.65);
        margin-bottom: 10px;
      }
      .ces-kicker::before {
        content: "";
        width: 18px;
        height: 1.5px;
        background: #ff5a3c;
      }
      .ces-title {
        margin: 0 0 12px;
        font-size: clamp(26px, 3.6vw, 42px);
        font-weight: 700;
        line-height: 1.06;
        letter-spacing: -0.03em;
        background: linear-gradient(180deg, #ffffff 0%, rgba(255, 255, 255, 0.68) 100%);
        -webkit-background-clip: text;
        -webkit-text-fill-color: transparent;
      }
      .ces-perks {
        display: flex;
        flex-direction: column;
        gap: 14px;
        margin-top: 20px;
      }
      .ces-perk {
        display: flex;
        align-items: flex-start;
        gap: 12px;
      }
      .ces-perk-ico {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        background: rgba(255, 90, 60, 0.12);
        border: 1px solid rgba(255, 90, 60, 0.28);
        color: #ff7a5c;
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 36px;
      }
      .ces-perk strong { display: block; font-size: 14px; color: #ffffff; }
      .ces-perk span { display: block; font-size: 12.5px; color: #94a3b8; line-height: 1.45; margin-top: 2px; }
      .ces-form-card {
        background: #ffffff;
        color: #0e131b;
        border-radius: 18px;
        padding: 24px 22px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
      }
      .ces-field-label {
        display: block;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #475569;
        margin-bottom: 5px;
      }
      .ces-input {
        width: 100%;
        box-sizing: border-box;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px solid #d8e1ec;
        background: #f4f7fb;
        color: #0f172a;
        font-size: 13.5px;
        font-family: inherit;
        outline: none;
        margin-bottom: 12px;
      }
      .ces-input:focus { border-color: #0f172a; background: #ffffff; }
      .ces-submit {
        width: 100%;
        padding: 12px 18px;
        border-radius: 999px;
        border: none;
        background: #0f1522;
        color: #ffffff;
        font-size: 14px;
        font-weight: 700;
        cursor: pointer;
        transition: opacity 0.16s ease, transform 0.16s ease;
      }
      .ces-submit:hover { opacity: 0.92; transform: translateY(-1px); }
      .ces-submit:disabled { opacity: 0.55; cursor: not-allowed; }
      .ces-status {
        margin-top: 10px;
        font-size: 12.5px;
        font-weight: 600;
        text-align: center;
        min-height: 18px;
        color: #0f766e;
      }

      /* --- 4. GradientHeading + LogoCarousel (Capabilities Flip Strip) --- */
      .celora-grad-heading {
        background: linear-gradient(180deg, #ffffff 0%, rgba(255, 255, 255, 0.64) 100%);
        -webkit-background-clip: text;
        -webkit-text-fill-color: transparent;
      }
      .celora-cap-strip {
        width: 100%;
        max-width: 1120px;
        margin: 0 auto;
        padding: 28px 20px 12px;
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 14px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      @media (max-width: 760px) {
        .celora-cap-strip {
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px;
          padding: 18px 16px;
        }
      }
      .celora-cap-col {
        position: relative;
        height: 44px;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .celora-cap-item {
        position: absolute;
        inset: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 9px;
        font-size: 13px;
        font-weight: 600;
        letter-spacing: -0.01em;
        color: rgba(241, 245, 249, 0.78);
        opacity: 0;
        transform: translateY(14px);
        filter: blur(4px);
        transition: opacity 0.48s ease, transform 0.48s cubic-bezier(0.22, 1, 0.36, 1), filter 0.42s ease;
        pointer-events: none;
      }
      .celora-cap-item.active {
        opacity: 1;
        transform: translateY(0);
        filter: blur(0);
      }
      .celora-cap-item.exit {
        opacity: 0;
        transform: translateY(-14px);
        filter: blur(4px);
      }
      .celora-cap-item svg { color: rgba(255, 255, 255, 0.52); flex: 0 0 auto; }

      /* --- 5. Feedback Popover & Category Pills --- */
      .cfp-cat-row {
        display: flex;
        gap: 6px;
        margin-bottom: 8px;
      }
      .cfp-cat-btn {
        flex: 1;
        padding: 5px 6px;
        border-radius: 7px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.04);
        color: #94a3b8;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .cfp-cat-btn.active {
        border-color: #ff5a3c;
        background: rgba(255, 90, 60, 0.16);
        color: #ffffff;
      }
      .cfp-msg {
        font-size: 11.5px;
        color: #34d399;
        margin-top: 6px;
        min-height: 15px;
      }

      /* --- 6. 3-Step Interactive Studio Onboarding --- */
      .cob-overlay {
        position: fixed;
        inset: 0;
        z-index: 10030;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgba(5, 7, 11, 0.8);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.24s ease;
      }
      .cob-overlay.open { opacity: 1; pointer-events: auto; }
      .cob-shell {
        width: min(760px, 100%);
        max-height: min(90dvh, 660px);
        overflow-y: auto;
        border-radius: 22px;
        padding: 26px 26px 22px;
        background: linear-gradient(155deg, #121620 0%, #0b0e15 100%);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 32px 90px rgba(0, 0, 0, 0.78), inset 0 1px 0 rgba(255, 255, 255, 0.16);
        color: #f8fafc;
        position: relative;
        transform: scale(0.95) translateY(14px);
        transition: transform 0.32s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .cob-overlay.open .cob-shell { transform: scale(1) translateY(0); }
      .cob-close {
        position: absolute;
        top: 14px;
        right: 14px;
        width: 32px;
        height: 32px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.05);
        color: #cbd5e1;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
      }
      .cob-head { text-align: center; margin-bottom: 18px; }
      .cob-head h2 {
        margin: 0 0 6px;
        font-size: clamp(21px, 3vw, 28px);
        font-weight: 700;
        letter-spacing: -0.025em;
        color: #ffffff;
      }
      .cob-head p { margin: 0; font-size: 13.5px; color: #94a3b8; }
      .cob-dots {
        display: inline-flex;
        gap: 6px;
        margin-top: 12px;
      }
      .cob-dot {
        height: 5px;
        width: 18px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.16);
        transition: width 0.24s ease, background 0.24s ease;
      }
      .cob-dot.active { width: 34px; background: #ff5a3c; }
      .cob-dot.done { background: rgba(255, 90, 60, 0.5); }
      .cob-split {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 18px;
        align-items: center;
      }
      @media (max-width: 660px) {
        .cob-split { grid-template-columns: 1fr; }
        .cob-shell { padding: 20px 18px 18px; }
      }
      .cob-feat-list { display: flex; flex-direction: column; gap: 8px; }
      .cob-feat-btn {
        text-align: left;
        padding: 12px 13px;
        border-radius: 13px;
        border: 1px solid transparent;
        background: rgba(255, 255, 255, 0.03);
        color: #e2e8f0;
        cursor: pointer;
        transition: background 0.16s ease, border-color 0.16s ease;
      }
      .cob-feat-btn:hover { background: rgba(255, 255, 255, 0.06); }
      .cob-feat-btn.active {
        border-color: rgba(255, 90, 60, 0.45);
        background: rgba(255, 90, 60, 0.1);
      }
      .cob-feat-btn strong { display: block; font-size: 13.5px; color: #fff; }
      .cob-feat-btn span { display: block; font-size: 12px; color: #94a3b8; margin-top: 3px; line-height: 1.45; }
      .cob-preview {
        aspect-ratio: 4 / 3;
        border-radius: 14px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: #090b10;
      }
      .cob-preview img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .cob-choice-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 9px;
      }
      @media (max-width: 560px) {
        .cob-choice-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      .cob-choice {
        padding: 12px 11px;
        border-radius: 12px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.04);
        color: #e2e8f0;
        font-size: 13px;
        font-weight: 600;
        text-align: left;
        cursor: pointer;
        transition: border-color 0.16s ease, background 0.16s ease, transform 0.14s ease;
      }
      .cob-choice:hover { background: rgba(255, 255, 255, 0.08); transform: translateY(-1px); }
      .cob-choice.active {
        border-color: #ff5a3c;
        background: rgba(255, 90, 60, 0.16);
        color: #ffffff;
      }
      .cob-tips { display: flex; flex-direction: column; gap: 12px; }
      .cob-tip { display: flex; align-items: flex-start; gap: 10px; font-size: 13px; color: #cbd5e1; line-height: 1.45; }
      .cob-tip-num {
        width: 24px;
        height: 24px;
        border-radius: 7px;
        background: rgba(255, 90, 60, 0.16);
        border: 1px solid rgba(255, 90, 60, 0.35);
        color: #ffb4a2;
        font-size: 12px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 24px;
      }
      .cob-nav {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-top: 20px;
        padding-top: 14px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
      }

      @media (prefers-reduced-motion: reduce) {
        .cfp-panel, .ces-sheet, .celora-cap-item { transition: none !important; filter: none !important; }
      }
    `;
    document.head.appendChild(style);
  }

  /* =========================================================================
     1. CELORA BOT AVATAR (2D Canvas 3D-Lit Interactive Mascot)
     ========================================================================= */
  const BOT_COLORS = {
    star: '#f59e0b',
    clover: '#10b981',
    cat: '#ff5a3c',
    cloud: '#38bdf8',
    droid: '#64748b',
    ghost: '#e2e8f0',
    circle: '#ff6b4a',
  };

  function traceShape(ctx, type) {
    ctx.beginPath();
    if (type === 'star') {
      const spikes = 5, outer = 38, inner = 22;
      for (let i = 0; i < spikes * 2; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const a = (i * Math.PI) / spikes - Math.PI / 2;
        const x = Math.cos(a) * r, y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    } else if (type === 'clover') {
      const lobes = 4, R = 21, d = 15;
      for (let i = 0; i < lobes; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        ctx.moveTo(Math.cos(a) * d + R, Math.sin(a) * d);
        ctx.arc(Math.cos(a) * d, Math.sin(a) * d, R, 0, Math.PI * 2);
      }
    } else if (type === 'cat') {
      ctx.moveTo(-26, -12);
      ctx.lineTo(-30, -35);
      ctx.lineTo(-10, -24);
      ctx.quadraticCurveTo(0, -28, 10, -24);
      ctx.lineTo(30, -35);
      ctx.lineTo(26, -12);
      ctx.quadraticCurveTo(36, 18, 20, 30);
      ctx.quadraticCurveTo(0, 36, -20, 30);
      ctx.quadraticCurveTo(-36, 18, -26, -12);
      ctx.closePath();
    } else if (type === 'cloud') {
      ctx.arc(-16, 4, 18, 0, Math.PI * 2);
      ctx.arc(16, 4, 18, 0, Math.PI * 2);
      ctx.arc(0, -10, 22, 0, Math.PI * 2);
      ctx.arc(0, 10, 20, 0, Math.PI * 2);
    } else if (type === 'droid') {
      const r = 14, w = 62, h = 54, x = -w / 2, y = -h / 2 + 3;
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    } else if (type === 'ghost') {
      ctx.arc(0, -6, 30, Math.PI, 0, false);
      ctx.lineTo(30, 26);
      ctx.quadraticCurveTo(20, 18, 10, 27);
      ctx.quadraticCurveTo(0, 18, -10, 27);
      ctx.quadraticCurveTo(-20, 18, -30, 26);
      ctx.closePath();
    } else {
      ctx.arc(0, 0, 33, 0, Math.PI * 2);
    }
  }

  function shadeHex(hex, factor) {
    const h = (hex || '#ff5a3c').replace('#', '');
    const num = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16) || 0xff5a3c;
    const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 255) * factor)));
    const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 255) * factor)));
    const b = Math.max(0, Math.min(255, Math.round((num & 255) * factor)));
    return `rgb(${r},${g},${b})`;
  }

  function mountBot(container, opts) {
    injectKitStyles();
    const cfg = Object.assign(
      {
        type: 'star',
        state: 'default',
        face: 'eyes',
        hat: 'none',
        size: 64,
        color: null,
        interactive: true,
        seed: Math.random(),
      },
      opts || {}
    );

    container.classList.add('celora-bot-host');
    container.style.width = cfg.size + 'px';
    container.style.height = cfg.size + 'px';
    container.setAttribute('role', 'img');
    container.setAttribute('aria-label', `Celora ${cfg.type} mascot (${cfg.state})`);
    container.innerHTML = '';

    const canvas = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = cfg.size * dpr;
    canvas.height = cfg.size * dpr;
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    let lookX = 0, lookY = 0;
    let hopT = 0;
    let inView = true;
    let rafId = 0;
    const startTs = performance.now() - cfg.seed * 6000;

    if (cfg.interactive) {
      const onMove = (e) => {
        if (!inView) return;
        const r = container.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = (e.clientX - cx) / 140;
        const dy = (e.clientY - cy) / 140;
        lookX = Math.max(-1, Math.min(1, dx));
        lookY = Math.max(-1, Math.min(1, dy));
      };
      window.addEventListener('pointermove', onMove, { passive: true });
      container.addEventListener('click', () => { hopT = 1.0; });
    }

    if (typeof IntersectionObserver !== 'undefined') {
      const io = new IntersectionObserver((entries) => {
        inView = entries[0] && entries[0].isIntersecting;
      });
      io.observe(container);
    }

    let wasConnected = false;
    function draw(now) {
      if (container.isConnected) wasConnected = true;
      else if (wasConnected) return;
      if (inView) {
        const t = REDUCED_MOTION ? 0 : (now - startTs) / 1000;
        const w = canvas.width, h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.scale(w / 100, h / 100);

        let bobY = 0, scaleX = 1, scaleY = 1, rot = 0;
        if (cfg.state === 'working') {
          const cyc = (t * 2.4) % 1;
          bobY = -Math.abs(Math.sin(cyc * Math.PI)) * 10;
          scaleX = 1 + Math.cos(cyc * Math.PI * 2) * 0.06;
          scaleY = 1 - Math.cos(cyc * Math.PI * 2) * 0.06;
          rot = Math.sin(t * 3.8) * 0.14;
        } else if (cfg.state === 'sleeping') {
          bobY = Math.sin(t * 1.4) * 1.6 + 4;
          scaleY = 0.96 + Math.sin(t * 1.4) * 0.025;
          scaleX = 1.03 - Math.sin(t * 1.4) * 0.02;
        } else {
          bobY = Math.sin(t * 2.2) * 2.2;
          if (hopT > 0) {
            hopT = Math.max(0, hopT - 0.045);
            const p = Math.sin(hopT * Math.PI);
            bobY -= p * 14;
            rot = (1 - hopT) * Math.PI * 2 * (hopT > 0.1 ? 1 : 0);
            scaleY = 1 + p * 0.12;
            scaleX = 1 - p * 0.08;
          }
        }

        // Ground shadow
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath();
        ctx.ellipse(50, 88, 22 - Math.abs(bobY) * 0.45, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Working motion whirl ring
        if (cfg.state === 'working' && !REDUCED_MOTION) {
          ctx.save();
          ctx.translate(50, 52 + bobY * 0.5);
          ctx.rotate(t * 2.6);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(0, 0, 41, 0, Math.PI * 1.25);
          ctx.stroke();
          ctx.restore();
        }

        ctx.translate(50, 52 + bobY);
        ctx.rotate(rot);
        ctx.scale(scaleX, scaleY);

        // 3D Lit Body
        const baseColor = cfg.color || localStorage.getItem('celora_bot_avatar_color') || BOT_COLORS[cfg.type] || '#ff5a3c';
        traceShape(ctx, cfg.type);
        const grad = ctx.createRadialGradient(-13, -15, 4, 0, 0, 42);
        grad.addColorStop(0, shadeHex(baseColor, 1.38));
        grad.addColorStop(0.55, baseColor);
        grad.addColorStop(1, shadeHex(baseColor, 0.58));
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp specular rim
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(255,255,255,0.34)';
        ctx.stroke();

        // Glossy top-left studio highlight
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.beginPath();
        ctx.ellipse(-12, -14, 10, 5.5, -0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Droid antenna
        if (cfg.type === 'droid') {
          ctx.strokeStyle = 'rgba(255,255,255,0.5)';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(0, -24);
          ctx.lineTo(0, -34);
          ctx.stroke();
          ctx.fillStyle = '#ff5a3c';
          ctx.beginPath();
          ctx.arc(0, -36, 3.6, 0, Math.PI * 2);
          ctx.fill();
        }

        // Pro Crown accessory
        if (cfg.hat === 'crown') {
          ctx.save();
          ctx.translate(0, -31);
          ctx.beginPath();
          ctx.moveTo(-13, 6);
          ctx.lineTo(-15, -6);
          ctx.lineTo(-6, 0);
          ctx.lineTo(0, -10);
          ctx.lineTo(6, 0);
          ctx.lineTo(15, -6);
          ctx.lineTo(13, 6);
          ctx.closePath();
          const cg = ctx.createLinearGradient(0, -10, 0, 6);
          cg.addColorStop(0, '#fef08a');
          cg.addColorStop(0.55, '#f59e0b');
          cg.addColorStop(1, '#b45309');
          ctx.fillStyle = cg;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.restore();
        }

        // Face (Eyes + Optional Mouth)
        const gx = cfg.state === 'sleeping' ? 0 : lookX * 4.2;
        const gy = cfg.state === 'sleeping' ? 3.5 : lookY * 3.0;
        const blink = !REDUCED_MOTION && cfg.state !== 'sleeping' && (t % 4.1 > 3.94);
        const ink = cfg.type === 'ghost' ? '#0f172a' : '#0b0e14';

        ctx.fillStyle = ink;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';

        if (cfg.state === 'sleeping' || blink) {
          [-10, 10].forEach((ex) => {
            ctx.beginPath();
            ctx.arc(ex + gx, gy + 1, 4.2, 0.15 * Math.PI, 0.85 * Math.PI);
            ctx.stroke();
          });
        } else {
          [-10, 10].forEach((ex) => {
            ctx.beginPath();
            ctx.arc(ex + gx, gy, 4.6, 0, Math.PI * 2);
            ctx.fill();
            // Bead eye catchlight
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(ex + gx - 1.5, gy - 1.5, 1.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = ink;
          });
        }

        if (cfg.face === 'mouth' || cfg.state === 'working') {
          ctx.beginPath();
          ctx.arc(gx, gy + 8.5, 4.2, 0.1 * Math.PI, 0.9 * Math.PI);
          ctx.stroke();
        }

        ctx.restore();
      }
      if (!REDUCED_MOTION && isVisible && !document.hidden) {
        rafId = requestAnimationFrame(draw);
      } else {
        rafId = 0;
      }
    }

    let isVisible = true;
    function resumeDraw() {
      if (!REDUCED_MOTION && isVisible && !document.hidden && !rafId) {
        rafId = requestAnimationFrame(draw);
      }
    }
    if ('IntersectionObserver' in window) {
      const visIo = new IntersectionObserver((entries) => {
        isVisible = !!entries[0]?.isIntersecting;
        if (isVisible) resumeDraw();
        else if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      }, { threshold: 0.05 });
      visIo.observe(canvas);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      else resumeDraw();
    });

    draw(performance.now());

    return {
      setState(nextState) {
        cfg.state = nextState;
        container.setAttribute('aria-label', `Celora ${cfg.type} mascot (${cfg.state})`);
        if (REDUCED_MOTION) draw(performance.now());
      },
      setType(nextType) {
        cfg.type = nextType;
        if (REDUCED_MOTION) draw(performance.now());
      },
      setHat(nextHat) {
        cfg.hat = nextHat;
        if (REDUCED_MOTION) draw(performance.now());
      },
      destroy() {
        cancelAnimationFrame(rafId);
      },
    };
  }

  /* =========================================================================
     2. CELORA FLOATING PANEL (Spring FLIP Morph Popover)
     ========================================================================= */
  let activePanel = null;
  let backdropEl = null;

  function closeFloatingPanel() {
    if (activePanel) {
      activePanel.classList.remove('open');
      const old = activePanel;
      activePanel = null;
      setTimeout(() => { if (old && old.parentNode) old.parentNode.removeChild(old); }, 220);
    }
    if (backdropEl) {
      backdropEl.classList.remove('open');
    }
  }

  function openFloatingPanel(triggerEl, config) {
    injectKitStyles();
    closeFloatingPanel();

    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.className = 'cfp-backdrop';
      backdropEl.addEventListener('click', closeFloatingPanel);
      document.body.appendChild(backdropEl);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeFloatingPanel();
      });
    }

    const panel = document.createElement('div');
    panel.className = 'cfp-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', config.title || 'Panel');

    const head = document.createElement('div');
    head.className = 'cfp-head';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = config.title || 'Actions';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'cfp-close';
    closeBtn.innerHTML = '&times;';
    closeBtn.addEventListener('click', closeFloatingPanel);
    head.appendChild(titleSpan);
    head.appendChild(closeBtn);
    panel.appendChild(head);

    const body = document.createElement('div');
    body.className = 'cfp-body';

    if (config.mode === 'actions' && Array.isArray(config.actions)) {
      config.actions.forEach((act, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cfp-action-btn';
        b.style.transitionDelay = (idx * 35) + 'ms';
        const ico = document.createElement('span');
        ico.className = 'cfp-action-ico';
        ico.innerHTML = act.icon || '+';
        const lbl = document.createElement('span');
        lbl.textContent = act.label;
        b.appendChild(ico);
        b.appendChild(lbl);
        b.addEventListener('click', () => {
          closeFloatingPanel();
          if (typeof act.onClick === 'function') act.onClick();
        });
        body.appendChild(b);
      });
    } else if (config.mode === 'swatches' && Array.isArray(config.swatches)) {
      const grid = document.createElement('div');
      grid.className = 'cfp-swatch-grid';
      config.swatches.forEach((sw) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cfp-swatch-btn';
        const dot = document.createElement('span');
        dot.className = 'cfp-swatch-dot';
        dot.style.background = sw.color;
        const lbl = document.createElement('span');
        lbl.textContent = sw.label;
        b.appendChild(dot);
        b.appendChild(lbl);
        b.addEventListener('click', () => {
          closeFloatingPanel();
          if (typeof sw.onSelect === 'function') sw.onSelect(sw);
        });
        grid.appendChild(b);
      });
      body.appendChild(grid);
    } else if (config.mode === 'notes') {
      const storageKey = config.storageKey || 'celora_saved_prompts_v1';
      let saved = [];
      try { saved = JSON.parse(localStorage.getItem(storageKey) || '[]'); } catch (_) { saved = []; }

      const ta = document.createElement('textarea');
      ta.className = 'cfp-note-area';
      ta.placeholder = config.placeholder || 'Write a reusable video prompt or studio note...';
      ta.value = config.initialValue || '';
      body.appendChild(ta);

      const list = document.createElement('div');
      list.className = 'cfp-note-list';
      function renderNotes() {
        list.textContent = '';
        saved.slice(0, 6).forEach((note) => {
          const c = document.createElement('button');
          c.type = 'button';
          c.className = 'cfp-note-chip';
          c.textContent = note;
          c.addEventListener('click', () => {
            if (typeof config.onUse === 'function') config.onUse(note);
            closeFloatingPanel();
          });
          list.appendChild(c);
        });
      }
      renderNotes();
      body.appendChild(list);

      const foot = document.createElement('div');
      foot.className = 'cfp-foot';
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'cfp-btn-pri';
      saveBtn.textContent = 'Save & Use';
      saveBtn.addEventListener('click', () => {
        const val = ta.value.trim();
        if (!val) return;
        saved = [val].concat(saved.filter((x) => x !== val)).slice(0, 8);
        try { localStorage.setItem(storageKey, JSON.stringify(saved)); } catch (_) {}
        if (typeof config.onUse === 'function') config.onUse(val);
        closeFloatingPanel();
      });
      foot.appendChild(saveBtn);
      panel.appendChild(body);
      panel.appendChild(foot);
    } else if (config.mode === 'preview') {
      if (config.imageUrl) {
        const img = document.createElement('img');
        img.src = config.imageUrl;
        img.alt = config.caption || 'Last export';
        img.style.cssText = 'width:100%;max-height:190px;object-fit:cover;border-radius:10px;display:block;background:#000;';
        body.appendChild(img);
      }
      const p = document.createElement('p');
      p.style.cssText = 'margin:8px 0 0;font-size:12px;color:#94a3b8;';
      p.textContent = config.caption || 'No recent export yet. Stylize a photo to preview it here.';
      body.appendChild(p);
      panel.appendChild(body);
      if (config.downloadUrl) {
        const foot = document.createElement('div');
        foot.className = 'cfp-foot';
        const dl = document.createElement('a');
        dl.className = 'cfp-btn-pri';
        dl.href = config.downloadUrl;
        dl.download = config.filename || 'celora-export.png';
        dl.style.textDecoration = 'none';
        dl.textContent = 'Download';
        foot.appendChild(dl);
        panel.appendChild(foot);
      }
    }

    if (!body.parentNode) panel.appendChild(body);
    document.body.appendChild(panel);
    activePanel = panel;

    // Position cleanly near trigger without overflowing viewport
    const rect = triggerEl ? triggerEl.getBoundingClientRect() : { left: 20, top: 80, bottom: 110, width: 120 };
    const pw = panel.offsetWidth || 260;
    const ph = panel.offsetHeight || 220;
    let left = Math.min(window.innerWidth - pw - 12, Math.max(12, rect.left));
    let top = rect.bottom + 8;
    if (top + ph > window.innerHeight - 16) {
      top = Math.max(12, rect.top - ph - 8);
      panel.style.transformOrigin = 'bottom left';
    }
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';

    requestAnimationFrame(() => {
      backdropEl.classList.add('open');
      panel.classList.add('open');
    });
  }

  /* =========================================================================
     3. CELORA EXPANDABLE SCREEN (Pill-to-Fullscreen Pro Upgrade / Waitlist)
     ========================================================================= */
  let expandableOverlay = null;

  function openProExpandableScreen(opts) {
    injectKitStyles();
    const cfg = opts || {};
    const serverBase = (cfg.serverUrl || '').replace(/\/+$/, '');
    const user = cfg.user || {};

    if (!expandableOverlay) {
      expandableOverlay = document.createElement('div');
      expandableOverlay.className = 'ces-overlay';
      expandableOverlay.id = 'celoraProExpandable';
      expandableOverlay.innerHTML = `
        <div class="ces-sheet" role="dialog" aria-modal="true" aria-label="Celora Pro Early Access">
          <button type="button" class="ces-close" id="cesCloseBtn" aria-label="Close">&times;</button>
          <div class="ces-grid">
            <div>
              <div class="ces-kicker">CELORA PRO STUDIO</div>
              <h2 class="ces-title">Reserve your Pro spot.</h2>
              <p style="margin:0;font-size:14px;color:#94a3b8;line-height:1.55;">
                Unlock the full AI Video Studio and watermark-free darkroom workflow across Web and Android.
              </p>
              <div class="ces-perks">
                <div class="ces-perk">
                  <div class="ces-perk-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg></div>
                  <div><strong>Pro AI Video Studio</strong><span>Text-to-Video with synced audio, Image-to-Video, and Video-to-Video clips.</span></div>
                </div>
                <div class="ces-perk">
                  <div class="ces-perk-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3 7h7l-5.5 4 2 7L12 16l-6.5 4 2-7L2 9h7z"/></svg></div>
                  <div><strong>Zero Watermark + Priority Queue</strong><span>Full-resolution HD exports with priority cloud processing and Pro Crown avatar.</span></div>
                </div>
                <div class="ces-perk">
                  <div class="ces-perk-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg></div>
                  <div><strong>7-Day Cross-Device Cloud Gallery</strong><span>Every stylized photo, Pro Darkroom edit, and AI video synced automatically.</span></div>
                </div>
              </div>
            </div>
            <div class="ces-form-card">
              <form id="cesProForm">
                <label class="ces-field-label" for="cesName">Full Name</label>
                <input class="ces-input" id="cesName" type="text" placeholder="Your name">
                <label class="ces-field-label" for="cesEmail">Email Address *</label>
                <input class="ces-input" id="cesEmail" type="email" required placeholder="you@example.com">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                  <div>
                    <label class="ces-field-label" for="cesPlan">Preferred Plan</label>
                    <select class="ces-input" id="cesPlan">
                      <option value="monthly">Pro Monthly</option>
                      <option value="yearly" selected>Pro Yearly (Save 37%)</option>
                    </select>
                  </div>
                  <div>
                    <label class="ces-field-label" for="cesUseCase">Primary Use</label>
                    <select class="ces-input" id="cesUseCase">
                      <option value="video_reels">AI Video &amp; Reels</option>
                      <option value="photo_darkroom">Photo Darkroom</option>
                      <option value="creative_team">Client / Studio</option>
                    </select>
                  </div>
                </div>
                <button type="submit" class="ces-submit" id="cesSubmitBtn">Request Celora Pro Access</button>
                <div class="ces-status" id="cesStatus"></div>
              </form>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(expandableOverlay);

      const close = () => expandableOverlay.classList.remove('open');
      expandableOverlay.querySelector('#cesCloseBtn').addEventListener('click', close);
      expandableOverlay.addEventListener('click', (e) => { if (e.target === expandableOverlay) close(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

      expandableOverlay.querySelector('#cesProForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = expandableOverlay.querySelector('#cesSubmitBtn');
        const st = expandableOverlay.querySelector('#cesStatus');
        const email = expandableOverlay.querySelector('#cesEmail').value.trim();
        const plan = expandableOverlay.querySelector('#cesPlan').value;
        const base = expandableOverlay.dataset.serverBase || '';
        if (!email) { st.textContent = 'Please enter your email.'; return; }
        btn.disabled = true;
        st.textContent = 'Submitting request...';
        try {
          const r = await fetch(base + '/api/waitlist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, plan, source: 'expandable_pro_screen' }),
          });
          const d = await r.json();
          if (r.ok && d.ok) {
            st.style.color = '#047857';
            st.textContent = d.message || 'You are on the Celora Pro priority list!';
          } else {
            st.style.color = '#b91c1c';
            st.textContent = d.error || 'Could not submit request.';
          }
        } catch (_) {
          st.style.color = '#b91c1c';
          st.textContent = 'Network error. Please try again.';
        } finally {
          btn.disabled = false;
        }
      });
    }

    expandableOverlay.dataset.serverBase = serverBase;
    if (user.fullname) expandableOverlay.querySelector('#cesName').value = user.fullname;
    if (user.email) expandableOverlay.querySelector('#cesEmail').value = user.email;
    expandableOverlay.querySelector('#cesStatus').textContent = '';

    requestAnimationFrame(() => expandableOverlay.classList.add('open'));
  }

  /* =========================================================================
     4. CELORA LOGO / CAPABILITIES CAROUSEL (Staggered Vertical Flip Strip)
     ========================================================================= */
  function mountCapabilitiesCarousel(container) {
    injectKitStyles();
    if (!container) return;
    const columns = [
      [
        { label: 'HD Photo Stylizer', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>' },
        { label: 'Pro AI Video', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>' },
        { label: 'Animated GIF Loop', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>' },
      ],
      [
        { label: '16:9 Cinema', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="6" width="20" height="12" rx="2"/></svg>' },
        { label: '9:16 Vertical Reels', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="6" y="2" width="12" height="20" rx="2"/></svg>' },
        { label: '4:5 Editorial Portrait', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="3" width="16" height="18" rx="2"/></svg>' },
      ],
      [
        { label: '10-Panel Darkroom', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/></svg>' },
        { label: '7-Day Cloud Sync', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>' },
        { label: 'Zero Watermark', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>' },
      ],
      [
        { label: 'Web Studio', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>' },
        { label: 'Android Native APK', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>' },
        { label: 'iOS Home Screen', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="2" width="16" height="20" rx="3"/><line x1="9" y1="19" x2="15" y2="19"/></svg>' },
      ],
    ];

    container.className = 'celora-cap-strip';
    container.textContent = '';

    const colNodes = columns.map((items, colIdx) => {
      const col = document.createElement('div');
      col.className = 'celora-cap-col';
      const nodes = items.map((it, i) => {
        const el = document.createElement('div');
        el.className = 'celora-cap-item' + (i === 0 ? ' active' : '');
        el.innerHTML = it.icon;
        const sp = document.createElement('span');
        sp.textContent = it.label;
        el.appendChild(sp);
        col.appendChild(el);
        return el;
      });
      container.appendChild(col);
      return { nodes, idx: 0, delay: colIdx * 240 };
    });

    if (REDUCED_MOTION) return;

    setInterval(() => {
      if (document.hidden) return;
      colNodes.forEach((c) => {
        setTimeout(() => {
          const prev = c.nodes[c.idx];
          c.idx = (c.idx + 1) % c.nodes.length;
          const next = c.nodes[c.idx];
          prev.classList.remove('active');
          prev.classList.add('exit');
          next.classList.remove('exit');
          next.classList.add('active');
          setTimeout(() => prev.classList.remove('exit'), 500);
        }, c.delay);
      });
    }, 3200);
  }


  /* =========================================================================
     5. POPOVER: SEND FEEDBACK & MASCOT COLOR PICKER
     ========================================================================= */
  function openFeedbackPopover(triggerEl, opts) {
    injectKitStyles();
    closeFloatingPanel();
    const cfg = opts || {};
    const serverBase = (cfg.serverUrl || '').replace(/\/+$/, '');
    const source = cfg.source || 'web';
    const token = cfg.token || '';

    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.className = 'cfp-backdrop';
      backdropEl.addEventListener('click', closeFloatingPanel);
      document.body.appendChild(backdropEl);
    }

    const panel = document.createElement('div');
    panel.className = 'cfp-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Send Feedback');

    let category = 'idea';
    panel.innerHTML = `
      <div class="cfp-head"><span>Send Feedback</span><button type="button" class="cfp-close">&times;</button></div>
      <div class="cfp-body">
        <div class="cfp-cat-row">
          <button type="button" class="cfp-cat-btn active" data-cat="idea">Idea</button>
          <button type="button" class="cfp-cat-btn" data-cat="bug">Bug</button>
          <button type="button" class="cfp-cat-btn" data-cat="praise">Praise</button>
        </div>
        <textarea class="cfp-note-area" placeholder="Tell us what to improve or report an issue..."></textarea>
        <div class="cfp-msg"></div>
      </div>
      <div class="cfp-foot">
        <button type="button" class="cfp-btn-sec">Close</button>
        <button type="button" class="cfp-btn-pri">Submit</button>
      </div>
    `;

    const closeBtn = panel.querySelector('.cfp-close');
    const secBtn = panel.querySelector('.cfp-btn-sec');
    const subBtn = panel.querySelector('.cfp-btn-pri');
    const ta = panel.querySelector('.cfp-note-area');
    const msg = panel.querySelector('.cfp-msg');

    closeBtn.addEventListener('click', closeFloatingPanel);
    secBtn.addEventListener('click', closeFloatingPanel);
    panel.querySelectorAll('.cfp-cat-btn').forEach((b) => {
      b.addEventListener('click', () => {
        category = b.dataset.cat;
        panel.querySelectorAll('.cfp-cat-btn').forEach((x) => x.classList.toggle('active', x === b));
      });
    });

    subBtn.addEventListener('click', async () => {
      const text = ta.value.trim();
      if (text.length < 3) { msg.style.color = '#fca5a5'; msg.textContent = 'Enter a short message first.'; return; }
      subBtn.disabled = true;
      msg.style.color = '#94a3b8';
      msg.textContent = 'Sending...';
      try {
        const hdrs = { 'Content-Type': 'application/json' };
        if (token) hdrs['Authorization'] = 'Bearer ' + token;
        const r = await fetch(serverBase + '/api/feedback', {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify({ message: text, category, source }),
        });
        const d = await r.json();
        if (r.ok && d.ok) {
          msg.style.color = '#34d399';
          msg.textContent = d.message || 'Feedback sent!';
          ta.value = '';
          setTimeout(closeFloatingPanel, 1200);
        } else {
          msg.style.color = '#fca5a5';
          msg.textContent = d.error || 'Could not send feedback.';
        }
      } catch (_) {
        msg.style.color = '#fca5a5';
        msg.textContent = 'Network error. Please try again.';
      } finally {
        subBtn.disabled = false;
      }
    });

    document.body.appendChild(panel);
    activePanel = panel;
    const rect = triggerEl ? triggerEl.getBoundingClientRect() : { left: 20, top: 80, bottom: 110 };
    const pw = panel.offsetWidth || 280;
    const ph = panel.offsetHeight || 230;
    panel.style.left = Math.min(window.innerWidth - pw - 12, Math.max(12, rect.left)) + 'px';
    let top = rect.bottom + 8;
    if (top + ph > window.innerHeight - 16) {
      top = Math.max(12, rect.top - ph - 8);
      panel.style.transformOrigin = 'bottom left';
    }
    panel.style.top = top + 'px';
    requestAnimationFrame(() => { backdropEl.classList.add('open'); panel.classList.add('open'); ta.focus(); });
  }

  function openBotColorPopover(triggerEl, onPick) {
    const swatches = [
      { label: 'Vermilion', color: '#ff5a3c' },
      { label: 'Amber', color: '#f59e0b' },
      { label: 'Emerald', color: '#10b981' },
      { label: 'Sky', color: '#38bdf8' },
      { label: 'Rose', color: '#f43f5e' },
      { label: 'Default', color: '' },
    ].map((sw) => ({
      label: sw.label,
      color: sw.color || '#334155',
      onSelect() {
        try {
          if (sw.color) localStorage.setItem('celora_bot_avatar_color', sw.color);
          else localStorage.removeItem('celora_bot_avatar_color');
        } catch (_) {}
        if (typeof onPick === 'function') onPick(sw.color || null);
      },
    }));
    openFloatingPanel(triggerEl, { title: 'Mascot Color', mode: 'swatches', swatches });
  }

  /* =========================================================================
     6. 3-STEP INTERACTIVE STUDIO ONBOARDING (FeatureCarousel + Personalizer + Tips)
     ========================================================================= */
  let onboardOverlay = null;

  function openStudioOnboarding(opts) {
    injectKitStyles();
    const cfg = opts || {};
    const imgBase = cfg.imageBase || '/static/';
    const features = [
      { title: 'Studio HD & Instant Styles', desc: 'Transform portraits and scenes in seconds with side-by-side drag compare.', img: cfg.featImages ? cfg.featImages[0] : (imgBase + 'celora-app-showcase.jpg') },
      { title: '10-Panel Pro Darkroom', desc: 'Fine-tune exposure, tone curves, color grading, and cinematic film looks.', img: cfg.featImages ? cfg.featImages[1] : (imgBase + 'celora-faq-darkroom.jpg') },
      { title: 'Pro AI Video & 7-Day Cloud', desc: 'Generate Text, Image & Video clips with synced audio — auto-saved 7 days.', img: cfg.featImages ? cfg.featImages[2] : (imgBase + 'celora-pricing-showcase.jpg') },
    ];
    const roles = ['Photographer', 'Content Creator', 'Designer', 'Filmmaker', 'Personal / Fun', 'Studio / Team'];
    const goals = [
      { id: 'photo', label: 'Stylize Portraits & Photos' },
      { id: 'edit', label: 'Color Grade in Darkroom' },
      { id: 'video', label: 'Generate Pro AI Videos' },
      { id: 'gif', label: 'Create Animated GIF Loops' },
    ];
    const tips = [
      'Drag across any stylized photo to compare Original vs. Studio HD in real time.',
      'Your finished photos, darkroom edits, and AI videos stay synced for 7 days in My Creations.',
      'Use + Quick Create or Film Tint popovers to switch tools and color looks in one tap.',
    ];

    if (onboardOverlay && onboardOverlay.parentNode) onboardOverlay.parentNode.removeChild(onboardOverlay);
    onboardOverlay = document.createElement('div');
    onboardOverlay.className = 'cob-overlay';
    onboardOverlay.id = 'celoraStudioOnboarding';

    let step = 1;
    let featIdx = 0;
    let qIdx = 1;
    let role = localStorage.getItem('celora_pref_role') || '';
    let goal = localStorage.getItem('celora_pref_goal') || '';

    function close(markDone) {
      if (markDone) {
        try { localStorage.setItem('celora_tour_v1', '1'); } catch (_) {}
      }
      onboardOverlay.classList.remove('open');
      setTimeout(() => { if (onboardOverlay && onboardOverlay.parentNode) onboardOverlay.parentNode.removeChild(onboardOverlay); }, 250);
    }

    function render() {
      const titles = [
        ['Welcome to Celora Studio', 'Everything you need to stylize, grade, and animate.'],
        ['Personalize your workspace', 'Pick your creative focus so we open the right studio first.'],
        ['You are ready to create', 'Three quick tips to get the most out of Celora.'],
      ];
      const [h, sub] = titles[step - 1];
      let bodyHtml = '';

      if (step === 1) {
        const f = features[featIdx];
        bodyHtml = `
          <div class="cob-split">
            <div class="cob-feat-list">
              ${features.map((it, i) => `
                <button type="button" class="cob-feat-btn${i === featIdx ? ' active' : ''}" data-fidx="${i}">
                  <strong>${it.title}</strong>
                  ${i === featIdx ? `<span>${it.desc}</span>` : ''}
                </button>
              `).join('')}
            </div>
            <div class="cob-preview"><img src="${f.img}" alt="${f.title}"></div>
          </div>
        `;
      } else if (step === 2) {
        if (qIdx === 1) {
          bodyHtml = `
            <div style="margin-bottom:10px;font-size:13.5px;font-weight:600;color:#e2e8f0;">1. What best describes you?</div>
            <div class="cob-choice-grid">
              ${roles.map((r) => `<button type="button" class="cob-choice${role === r ? ' active' : ''}" data-role="${r}">${r}</button>`).join('')}
            </div>
            <div style="margin-top:10px;font-size:11.5px;color:#94a3b8;">Question 1 of 2</div>
          `;
        } else {
          bodyHtml = `
            <div style="margin-bottom:10px;font-size:13.5px;font-weight:600;color:#e2e8f0;">2. What do you want to create first?</div>
            <div class="cob-choice-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));">
              ${goals.map((g) => `<button type="button" class="cob-choice${goal === g.id ? ' active' : ''}" data-goal="${g.id}">${g.label}</button>`).join('')}
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;">
              <button type="button" class="cfp-btn-sec" id="cobBackQ1">&larr; Back to question 1</button>
              <span style="font-size:11.5px;color:#94a3b8;">Question 2 of 2</span>
            </div>
          `;
        }
      } else {
        bodyHtml = `
          <div class="cob-split">
            <div class="cob-tips">
              ${tips.map((t, i) => `<div class="cob-tip"><span class="cob-tip-num">${i + 1}</span><span>${t}</span></div>`).join('')}
            </div>
            <div class="cob-preview"><img src="${features[0].img}" alt="Celora Studio preview"></div>
          </div>
        `;
      }

      onboardOverlay.innerHTML = `
        <div class="cob-shell" role="dialog" aria-modal="true" aria-label="Celora Studio Onboarding">
          <button type="button" class="cob-close" id="cobCloseBtn" aria-label="Close">&times;</button>
          <div class="cob-head">
            <h2>${h}</h2>
            <p>${sub}</p>
            <div class="cob-dots">
              <span class="cob-dot${step === 1 ? ' active' : ' done'}"></span>
              <span class="cob-dot${step === 2 ? ' active' : (step > 2 ? ' done' : '')}"></span>
              <span class="cob-dot${step === 3 ? ' active' : ''}"></span>
            </div>
          </div>
          <div>${bodyHtml}</div>
          <div class="cob-nav">
            <button type="button" class="cfp-btn-sec" id="cobPrevBtn">${step === 1 ? 'Skip' : 'Back'}</button>
            <button type="button" class="cfp-btn-pri" id="cobNextBtn">${step === 3 ? 'Start Creating' : 'Continue'}</button>
          </div>
        </div>
      `;

      onboardOverlay.querySelector('#cobCloseBtn').addEventListener('click', () => close(true));
      onboardOverlay.querySelector('#cobPrevBtn').addEventListener('click', () => {
        if (step === 1) { close(true); return; }
        step -= 1;
        render();
      });
      onboardOverlay.querySelector('#cobNextBtn').addEventListener('click', () => {
        if (step < 3) {
          step += 1;
          render();
        } else {
          try {
            if (role) localStorage.setItem('celora_pref_role', role);
            if (goal) localStorage.setItem('celora_pref_goal', goal);
          } catch (_) {}
          close(true);
          if (typeof cfg.onComplete === 'function') cfg.onComplete({ role, goal });
        }
      });

      onboardOverlay.querySelectorAll('[data-fidx]').forEach((b) => {
        b.addEventListener('click', () => { featIdx = Number(b.dataset.fidx); render(); });
      });
      onboardOverlay.querySelectorAll('[data-role]').forEach((b) => {
        b.addEventListener('click', () => { role = b.dataset.role; qIdx = 2; render(); });
      });
      onboardOverlay.querySelectorAll('[data-goal]').forEach((b) => {
        b.addEventListener('click', () => { goal = b.dataset.goal; step = 3; render(); });
      });
      const backQ1 = onboardOverlay.querySelector('#cobBackQ1');
      if (backQ1) backQ1.addEventListener('click', () => { qIdx = 1; render(); });
    }

    render();
    document.body.appendChild(onboardOverlay);
    onboardOverlay.addEventListener('click', (e) => { if (e.target === onboardOverlay) close(true); });
    requestAnimationFrame(() => onboardOverlay.classList.add('open'));
  }

  /* =========================================================================
     PUBLIC API
     ========================================================================= */

  /* =========================================================================
     PRO SQUISH SWITCH (Spring stretch/squash + animated 24k golden shimmer)
     ========================================================================= */
  function ensureGoldSquishStyles() {
    if (document.getElementById('celora-gold-squish-css')) return;
    var st = document.createElement('style');
    st.id = 'celora-gold-squish-css';
    st.textContent = [
      '@keyframes celoraGoldShimmer { 0%{background-position:200% 50%;} 100%{background-position:-200% 50%;} }',
      '@keyframes celoraGoldHalo { 0%,100%{box-shadow:0 0 14px rgba(245,208,97,0.42),0 10px 26px rgba(0,0,0,0.48),inset 0 1px 0 rgba(255,248,200,0.45);} 50%{box-shadow:0 0 24px rgba(250,214,105,0.72),0 10px 28px rgba(0,0,0,0.52),inset 0 1px 0 rgba(255,252,225,0.75);} }',
      '@keyframes celoraGoldSpark { 0%{transform:scale(0.6) rotate(0deg);opacity:0.55;} 50%{transform:scale(1.22) rotate(18deg);opacity:1;} 100%{transform:scale(0.95) rotate(0deg);opacity:0.9;} }',
      '.celora-squish-pill.is-gold-pro { border-color:rgba(245,208,97,0.78) !important; background:linear-gradient(125deg,rgba(46,34,10,0.92),rgba(24,18,8,0.96),rgba(52,38,12,0.92)) !important; animation:celoraGoldHalo 2.6s ease-in-out infinite; }',
      '.celora-squish-pill.is-gold-pro .celora-squish-track { background:linear-gradient(110deg,#a16207 0%,#f5d061 24%,#fff7cc 48%,#eab308 72%,#a16207 100%) !important; background-size:240% 100% !important; animation:celoraGoldShimmer 2.4s linear infinite; box-shadow:0 0 16px rgba(245,208,97,0.65),inset 0 1px 1px rgba(255,255,255,0.55) !important; }',
      '.celora-squish-pill.is-gold-pro .celora-squish-thumb { background:radial-gradient(circle at 32% 28%,#ffffff 0%,#fef3c7 65%,#f59e0b 100%) !important; box-shadow:0 2px 10px rgba(180,115,0,0.65),inset 0 1px 2px #ffffff !important; }',
      '.celora-squish-pill.is-gold-pro .celora-squish-label { background:linear-gradient(90deg,#fde68a 0%,#fffbeb 40%,#f59e0b 75%,#fde68a 100%); background-size:200% auto; -webkit-background-clip:text; background-clip:text; color:transparent !important; animation:celoraGoldShimmer 2.6s linear infinite; }',
      '.celora-squish-pill.is-gold-pro .celora-squish-spark { display:inline-flex !important; color:#fde68a; text-shadow:0 0 8px rgba(245,208,97,0.9); animation:celoraGoldSpark 1.8s ease-in-out infinite; }'
    ].join(' ');
    document.head.appendChild(st);
  }

  function mountSquishSwitch(host, opts) {
    if (!host) return null;
    opts = opts || {};
    ensureGoldSquishStyles();

    var checked = Boolean(opts.checked);
    var locked = Boolean(opts.locked);
    var label = opts.label || 'Pro';

    host.innerHTML = '';
    var wrap = document.createElement('button');
    wrap.type = 'button';
    wrap.className = 'celora-squish-pill';
    wrap.setAttribute('role', 'switch');
    wrap.setAttribute('aria-checked', (checked && !locked) ? 'true' : 'false');
    wrap.style.cssText = [
      'display:inline-flex', 'align-items:center', 'gap:8px',
      'padding:7px 13px 7px 9px', 'border-radius:999px',
      'border:1px solid rgba(255,255,255,0.14)',
      'background:linear-gradient(135deg, rgba(24,20,24,0.86), rgba(14,16,24,0.94))',
      'backdrop-filter:blur(18px)', '-webkit-backdrop-filter:blur(18px)',
      'box-shadow:0 10px 28px rgba(0,0,0,0.42), inset 0 1px 0 rgba(255,255,255,0.12)',
      'color:#f4f4f6', 'font-size:12.5px', 'font-weight:800',
      'letter-spacing:0.04em', 'cursor:pointer', 'user-select:none',
      'transition:border-color .22s ease, box-shadow .22s ease, background .22s ease',
      'flex-shrink:0', 'white-space:nowrap'
    ].join(';');

    var track = document.createElement('span');
    track.className = 'celora-squish-track';
    track.style.cssText = [
      'position:relative', 'display:inline-block',
      'width:42px', 'height:24px', 'border-radius:999px',
      'background:rgba(255,255,255,0.14)',
      'box-shadow:inset 0 1px 3px rgba(0,0,0,0.45)',
      'transition:background .22s ease, box-shadow .22s ease',
      'flex-shrink:0'
    ].join(';');

    var thumb = document.createElement('span');
    thumb.className = 'celora-squish-thumb';
    thumb.style.cssText = [
      'position:absolute', 'top:3px', 'left:3px',
      'width:18px', 'height:18px', 'border-radius:999px',
      'background:#ffffff', 'box-shadow:0 2px 6px rgba(0,0,0,0.35)',
      'transform-origin:center center', 'will-change:transform'
    ].join(';');
    track.appendChild(thumb);

    var lbl = document.createElement('span');
    lbl.className = 'celora-squish-label';
    lbl.textContent = label;
    lbl.style.cssText = 'display:inline-flex;align-items:center;gap:4px;';

    var sparkEl = document.createElement('span');
    sparkEl.className = 'celora-squish-spark';
    sparkEl.textContent = '✦';
    sparkEl.style.cssText = 'display:none;align-items:center;font-size:11px;line-height:1;';

    var lockEl = document.createElement('span');
    lockEl.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
    lockEl.style.cssText = 'display:none;align-items:center;opacity:0.7;';

    wrap.appendChild(track);
    wrap.appendChild(lbl);
    wrap.appendChild(sparkEl);
    wrap.appendChild(lockEl);
    host.appendChild(wrap);

    var TRAVEL = 18;
    var x = (checked && !locked) ? TRAVEL : 0;
    var v = 0;
    var rafId = null;

    function applyVisualState() {
      var active = checked && !locked;
      wrap.setAttribute('aria-checked', active ? 'true' : 'false');
      wrap.classList.toggle('is-gold-pro', active);
      lockEl.style.display = locked ? 'inline-flex' : 'none';
      if (active) {
        wrap.title = 'Pro Engine ON (Dedicated Pro GPU pool). Click to switch to Standard.';
      } else if (locked) {
        track.style.background = 'rgba(255,255,255,0.10)';
        track.style.boxShadow = 'inset 0 1px 3px rgba(0,0,0,0.45)';
        wrap.style.borderColor = 'rgba(255,255,255,0.12)';
        wrap.title = 'Upgrade to Celora Pro to unlock the dedicated Pro GPU engine.';
      } else {
        track.style.background = 'rgba(255,255,255,0.16)';
        track.style.boxShadow = 'inset 0 1px 3px rgba(0,0,0,0.45)';
        wrap.style.borderColor = 'rgba(255,255,255,0.15)';
        wrap.title = 'Pro Engine OFF (Using Standard GPU pool). Click to activate Pro.';
      }
    }

    function stepSpring() {
      var target = (checked && !locked) ? TRAVEL : 0;
      var dt = 1 / 60;
      var k = 380;
      var damp = 24;
      var force = -k * (x - target) - damp * v;
      v += force * dt;
      x += v * dt;

      var speed = Math.abs(v);
      var sx = 1;
      var sy = 1;
      if ((x <= 0.7 && target === 0 && speed > 14) || (x >= TRAVEL - 0.7 && target === TRAVEL && speed > 14)) {
        var sq = Math.min(speed / 320, 0.24);
        sx = 1 - sq;
        sy = 1 + sq * 0.9;
      } else {
        var st = Math.min(speed / 240, 0.42);
        sx = 1 + st;
        sy = 1 - st * 0.34;
      }

      var clampedX = Math.max(-1.2, Math.min(TRAVEL + 1.2, x));
      thumb.style.transform = 'translate3d(' + clampedX.toFixed(2) + 'px, 0, 0) scaleX(' + sx.toFixed(3) + ') scaleY(' + sy.toFixed(3) + ')';

      if (Math.abs(x - target) < 0.08 && speed < 0.35) {
        x = target;
        v = 0;
        thumb.style.transform = 'translate3d(' + target + 'px, 0, 0) scaleX(1) scaleY(1)';
        rafId = null;
        return;
      }
      rafId = requestAnimationFrame(stepSpring);
    }

    function kickSpring(impulse) {
      v += impulse;
      if (!rafId) rafId = requestAnimationFrame(stepSpring);
    }

    thumb.style.transform = 'translate3d(' + x + 'px, 0, 0) scaleX(1) scaleY(1)';
    applyVisualState();

    wrap.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (locked) {
        kickSpring(42);
        if (typeof opts.onLockedClick === 'function') opts.onLockedClick();
        return;
      }
      checked = !checked;
      applyVisualState();
      kickSpring(checked ? 165 : -165);
      if (typeof opts.onChange === 'function') opts.onChange(checked);
    });

    return {
      update: function (nextOpts) {
        nextOpts = nextOpts || {};
        var nextLocked = Boolean(nextOpts.locked);
        var nextChecked = nextLocked ? false : Boolean(nextOpts.checked);
        var changed = (nextLocked !== locked) || (nextChecked !== checked);
        locked = nextLocked;
        checked = nextChecked;
        applyVisualState();
        if (changed) kickSpring(checked ? 140 : -140);
      }
    };
  }

  global.CeloraUI = {
    mountBot,
    openFloatingPanel,
    closeFloatingPanel,
    openProExpandableScreen,
    mountCapabilitiesCarousel,
    openFeedbackPopover,
    openBotColorPopover,
    openStudioOnboarding,
    mountSquishSwitch,
    BOT_TYPES: ['star', 'clover', 'cat', 'cloud', 'droid', 'ghost'],
    getSavedBotType() {
      return localStorage.getItem('celora_bot_avatar_type') || 'star';
    },
    setSavedBotType(type) {
      try { localStorage.setItem('celora_bot_avatar_type', type); } catch (_) {}
    },
  };
})(window);
