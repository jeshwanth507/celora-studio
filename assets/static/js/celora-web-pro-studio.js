/**
 * Celora Web Photo Edit Studio — Full 10-Panel Lightroom-Grade Darkroom UI
 * Inspired by pro 3-column studio workspaces:
 * - Left floating toolbar: Presets (+ .XMP), Light, Color, 4-Ch Tone Curve,
 *   8-Band HSL Mixer, 3-Way Color Grading, Detail/Effects, Crop/Lens/Perspective,
 *   Camera Calibration, and Local Masks (Radial & Linear Gradient).
 * - Center darkroom canvas: Draggable Before/After split slider, live RGB histogram,
 *   Zoom (25%–200%), Undo/Redo, dimensions bar, and clean bottom-right "Celora Studio"
 *   corner watermark for free users (100% removed for Pro/Admin accounts).
 * - Right filmstrip queue: Up to 15 photos per session with per-photo edit state.
 * - Celora Pro Plans & "Remove Watermark" Upgrade Modal wired to /api/waitlist.
 */
(function (global) {
  'use strict';

  const MAX_QUEUE = 15;
  const TOOL_TABS = [
    { id: 'presets',   label: 'Presets' },
    { id: 'light',     label: 'Light' },
    { id: 'color',     label: 'Color' },
    { id: 'curve',     label: 'Curve' },
    { id: 'hsl',       label: 'HSL' },
    { id: 'grade',     label: 'Grading' },
    { id: 'effects',   label: 'Effects' },
    { id: 'crop',      label: 'Crop' },
    { id: 'calibrate', label: 'Calibrate' },
    { id: 'masks',     label: 'Masks' },
  ];

  function injectStudioStyles() {
    if (document.getElementById('celora-pro-studio-css')) return;
    const style = document.createElement('style');
    style.id = 'celora-pro-studio-css';
    style.textContent = `
      .cps-root {
        position: relative;
        background: #050608;
        border: 1px solid rgba(255,255,255,0.09);
        border-radius: 22px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        color: #f3f6f9;
        font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
        box-shadow: 0 28px 80px rgba(0,0,0,0.65);
      }
      .cps-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 12px 18px;
        background: #0a0c10;
        border-bottom: 1px solid rgba(255,255,255,0.08);
      }
      .cps-brand { display: flex; align-items: center; gap: 10px; }
      .cps-brand strong { font-size: 15px; font-weight: 800; letter-spacing: -0.02em; color: #fff; }
      .cps-badge {
        padding: 3px 10px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.04em;
        text-transform: uppercase;
      }
      .cps-badge.free {
        background: rgba(255,90,60,0.14);
        border: 1px solid rgba(255,90,60,0.42);
        color: #ffb4a2;
        cursor: pointer;
      }
      .cps-badge.pro {
        background: rgba(16,185,129,0.16);
        border: 1px solid rgba(16,185,129,0.45);
        color: #6ee7b7;
      }
      .cps-top-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
      .cps-btn {
        height: 34px;
        padding: 0 12px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,0.13);
        background: rgba(255,255,255,0.05);
        color: #e2e8f0;
        font-family: inherit;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: background 140ms ease, border-color 140ms ease, transform 100ms ease;
      }
      .cps-btn:hover:not(:disabled) { background: rgba(255,255,255,0.11); border-color: rgba(255,255,255,0.24); }
      .cps-btn:disabled { opacity: 0.4; cursor: not-allowed; }
      .cps-btn.active { background: rgba(255,90,60,0.2); border-color: rgba(255,90,60,0.6); color: #fff; }
      .cps-btn-primary {
        height: 36px;
        padding: 0 16px;
        border-radius: 999px;
        border: none;
        background: linear-gradient(135deg, #f43f5e, #e0231c);
        color: #fff;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        box-shadow: 0 6px 18px rgba(224,35,28,0.34);
        transition: filter 140ms ease, transform 100ms ease;
      }
      .cps-btn-primary:hover:not(:disabled) { filter: brightness(1.08); }
      .cps-btn-primary:disabled { opacity: 0.45; cursor: not-allowed; }
      .cps-btn-upgrade {
        height: 36px;
        padding: 0 14px;
        border-radius: 999px;
        border: 1px solid rgba(244,63,94,0.55);
        background: rgba(244,63,94,0.14);
        color: #fda4af;
        font-family: inherit;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .cps-btn-upgrade:hover { background: rgba(244,63,94,0.26); color: #fff; }

      .cps-workspace {
        display: grid;
        grid-template-columns: 304px minmax(0, 1fr) 168px;
        min-height: 600px;
        background: #040507;
      }
      .cps-workspace.queue-collapsed { grid-template-columns: 304px minmax(0, 1fr) 0px; }

      /* Left Floating Pro Toolbar */
      .cps-left {
        background: #0b0d12;
        border-right: 1px solid rgba(255,255,255,0.08);
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        max-height: 660px;
        overflow: hidden;
      }
      .cps-left-title {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 10.5px;
        font-weight: 700;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        color: #8b95a5;
        padding: 0 2px;
      }
      .cps-tool-tabs {
        display: grid;
        grid-template-columns: repeat(5, 1fr);
        gap: 4px;
        background: #06080c;
        padding: 4px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,0.07);
      }
      .cps-tab-btn {
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: #94a3b8;
        font-family: inherit;
        font-size: 10.5px;
        font-weight: 600;
        padding: 7px 2px;
        cursor: pointer;
        text-align: center;
        transition: background 140ms ease, color 140ms ease;
      }
      .cps-tab-btn:hover { color: #f8fafc; background: rgba(255,255,255,0.05); }
      .cps-tab-btn.active {
        background: linear-gradient(135deg, rgba(244,63,94,0.26), rgba(224,35,28,0.22));
        color: #fff;
        box-shadow: inset 0 0 0 1px rgba(244,63,94,0.5);
      }
      .cps-panel-body {
        flex: 1;
        overflow-y: auto;
        padding-right: 4px;
        display: flex;
        flex-direction: column;
        gap: 11px;
      }
      .cps-panel-body::-webkit-scrollbar { width: 5px; }
      .cps-panel-body::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.14); border-radius: 99px; }

      .cps-slider-row { display: flex; flex-direction: column; gap: 4px; }
      .cps-slider-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 12px;
        color: #cbd5e1;
      }
      .cps-slider-val {
        font-family: 'JetBrains Mono', monospace;
        font-size: 11px;
        color: #94a3b8;
        font-variant-numeric: tabular-nums;
      }
      .cps-range {
        width: 100%;
        height: 4px;
        accent-color: #f43f5e;
        cursor: pointer;
      }
      .cps-preset-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 7px;
      }
      .cps-preset-card {
        border: 1px solid rgba(255,255,255,0.1);
        background: #12151d;
        border-radius: 11px;
        padding: 8px 9px;
        text-align: left;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 8px;
        color: #e2e8f0;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 600;
        transition: border-color 140ms ease, transform 100ms ease;
      }
      .cps-preset-card:hover { border-color: rgba(244,63,94,0.65); transform: translateY(-1px); }
      .cps-preset-dot { width: 16px; height: 16px; border-radius: 999px; flex-shrink: 0; border: 1px solid rgba(255,255,255,0.22); }
      .cps-pill-row { display: flex; gap: 5px; flex-wrap: wrap; }
      .cps-mini-pill {
        padding: 5px 9px;
        border-radius: 8px;
        border: 1px solid rgba(255,255,255,0.12);
        background: rgba(255,255,255,0.05);
        color: #cbd5e1;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .cps-mini-pill.active {
        background: #f43f5e;
        border-color: #f43f5e;
        color: #fff;
      }
      .cps-hsl-dots { display: flex; gap: 6px; flex-wrap: wrap; padding: 2px 0; }
      .cps-hsl-dot {
        width: 24px;
        height: 24px;
        border-radius: 999px;
        border: 2px solid transparent;
        cursor: pointer;
        transition: transform 120ms ease, border-color 120ms ease;
      }
      .cps-hsl-dot.active { border-color: #ffffff; transform: scale(1.14); }
      .cps-curve-box {
        background: #06080c;
        border: 1px solid rgba(255,255,255,0.1);
        border-radius: 12px;
        padding: 8px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .cps-curve-canvas {
        width: 100%;
        height: 196px;
        border-radius: 8px;
        background: #0a0d14;
        cursor: crosshair;
        touch-action: none;
      }
      .cps-section-card {
        background: rgba(255,255,255,0.03);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 12px;
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .cps-check-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 12px;
        color: #e2e8f0;
        cursor: pointer;
      }
      .cps-check-row input { accent-color: #f43f5e; }

      /* Center Interactive Darkroom Canvas */
      .cps-center {
        position: relative;
        display: flex;
        flex-direction: column;
        background: #030406;
        min-height: 600px;
        overflow: hidden;
      }
      .cps-stage {
        flex: 1;
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        padding: 18px;
        user-select: none;
      }
      .cps-compare-frame {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 10px;
        overflow: hidden;
        box-shadow: 0 22px 60px rgba(0,0,0,0.72);
        transform-origin: center center;
        transition: transform 100ms ease-out;
        max-width: 100%;
        max-height: 540px;
      }
      .cps-before-img {
        display: block;
        max-width: 100%;
        max-height: 540px;
        width: auto;
        height: auto;
        object-fit: contain;
        pointer-events: none;
      }
      .cps-after-wrap {
        position: absolute;
        inset: 0;
        overflow: hidden;
      }
      .cps-after-canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        display: block;
      }
      .cps-split-line {
        position: absolute;
        top: 0;
        bottom: 0;
        width: 2px;
        background: rgba(255,255,255,0.92);
        box-shadow: 0 0 12px rgba(0,0,0,0.65);
        z-index: 6;
        cursor: ew-resize;
        transform: translateX(-1px);
      }
      .cps-split-knob {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: 34px;
        height: 34px;
        border-radius: 999px;
        background: #ffffff;
        color: #0b0d12;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 14px;
        font-weight: 800;
        box-shadow: 0 4px 16px rgba(0,0,0,0.5);
        pointer-events: none;
      }
      .cps-ba-pill {
        position: absolute;
        top: 14px;
        z-index: 5;
        padding: 5px 12px;
        border-radius: 999px;
        background: rgba(15,18,24,0.72);
        backdrop-filter: blur(8px);
        color: #fff;
        font-size: 11.5px;
        font-weight: 700;
        pointer-events: none;
      }
      .cps-ba-pill.before { left: 14px; }
      .cps-ba-pill.after { right: 14px; }

      /* Clean Bottom-Right Corner Watermark Badge (Non-Pro) */
      .cps-wm-badge {
        position: absolute;
        right: 12px;
        bottom: 12px;
        z-index: 5;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 11px;
        border-radius: 999px;
        background: rgba(9, 11, 16, 0.72);
        backdrop-filter: blur(8px);
        border: 1px solid rgba(255,255,255,0.22);
        color: #ffffff;
        font-size: 11.5px;
        font-weight: 700;
        letter-spacing: 0.02em;
        pointer-events: none;
        box-shadow: 0 6px 18px rgba(0,0,0,0.45);
      }
      .cps-wm-dot {
        width: 14px;
        height: 14px;
        border-radius: 4px;
        background: linear-gradient(135deg, #f43f5e, #ff5a3c);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 9px;
        font-weight: 900;
        color: #fff;
      }

      .cps-hist-float {
        position: absolute;
        top: 14px;
        right: 14px;
        z-index: 8;
        background: rgba(10,12,18,0.86);
        backdrop-filter: blur(10px);
        border: 1px solid rgba(255,255,255,0.14);
        border-radius: 12px;
        padding: 8px;
        display: none;
        flex-direction: column;
        gap: 4px;
      }
      .cps-hist-float.open { display: flex; }
      .cps-hist-float span { font-size: 10px; font-weight: 700; color: #94a3b8; letter-spacing: 0.08em; text-transform: uppercase; }

      .cps-empty {
        text-align: center;
        padding: 40px 24px;
        color: #94a3b8;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
      }

      /* Bottom Status & Zoom Bar */
      .cps-bottombar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 10px 18px;
        background: #0a0c10;
        border-top: 1px solid rgba(255,255,255,0.08);
        font-size: 12px;
        color: #94a3b8;
      }
      .cps-dims { display: flex; gap: 14px; font-family: 'JetBrains Mono', monospace; font-size: 11.5px; }
      .cps-dims strong { color: #f8fafc; }
      .cps-zoom-box { display: flex; align-items: center; gap: 8px; }
      .cps-zoom-box input { width: 110px; accent-color: #f43f5e; cursor: pointer; }
      .cps-zoom-pct { min-width: 38px; text-align: right; font-family: 'JetBrains Mono', monospace; color: #f8fafc; font-size: 11.5px; }

      /* Right Photo Queue Tray */
      .cps-right {
        background: #0b0d12;
        border-left: 1px solid rgba(255,255,255,0.08);
        padding: 12px 10px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        max-height: 660px;
        overflow: hidden;
      }
      .cps-queue-list {
        flex: 1;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .cps-queue-item {
        position: relative;
        border-radius: 10px;
        overflow: hidden;
        border: 2px solid transparent;
        cursor: pointer;
        aspect-ratio: 4 / 5;
        background: #131722;
        flex-shrink: 0;
      }
      .cps-queue-item.active { border-color: #ffffff; }
      .cps-queue-item img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .cps-queue-check {
        position: absolute;
        top: 6px;
        left: 6px;
        width: 18px;
        height: 18px;
        border-radius: 999px;
        background: #ffffff;
        color: #0b0d12;
        font-size: 11px;
        font-weight: 900;
        display: none;
        align-items: center;
        justify-content: center;
      }
      .cps-queue-item.active .cps-queue-check { display: flex; }
      .cps-queue-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11px;
        color: #94a3b8;
        font-family: 'JetBrains Mono', monospace;
      }

      /* Strict Auth & Pro Subscription Lock Overlay */
      .cps-gate-overlay {
        position: absolute;
        inset: 0;
        z-index: 35;
        background: rgba(5, 7, 11, 0.64);
        backdrop-filter: blur(9px);
        -webkit-backdrop-filter: blur(9px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      .cps-gate-overlay.unlocked { display: none; }
      .cps-gate-card {
        width: min(400px, 100%);
        background: rgba(13, 16, 23, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 22px;
        padding: 28px 26px;
        text-align: center;
        box-shadow: 0 24px 70px rgba(0, 0, 0, 0.65);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
      }
      .cps-gate-icon {
        width: 48px;
        height: 48px;
        border-radius: 14px;
        background: linear-gradient(135deg, rgba(244,63,94,0.22), rgba(224,35,28,0.18));
        border: 1px solid rgba(244,63,94,0.45);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 22px;
      }
      .cps-gate-card h4 { margin: 0; font-size: 20px; font-weight: 800; color: #ffffff; letter-spacing: -0.02em; }
      .cps-gate-card p { margin: 0; font-size: 13px; line-height: 1.5; color: #94a3b8; }

      /* Pro Plans / Remove Watermark Modal (Editorial Split-Hero Sheet) */
      .cps-pro-modal-bg {
        position: fixed;
        inset: 0;
        z-index: 420;
        background: rgba(4,6,10,0.82);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 18px;
      }
      .cps-pro-modal-bg.open { display: flex; }
      .cps-pro-modal {
        width: min(460px, 100%);
        max-height: 92vh;
        overflow-y: auto;
        background: #f9fafb;
        border-radius: 26px;
        color: #0d1117;
        box-shadow: 0 32px 90px rgba(0,0,0,0.75);
        display: flex;
        flex-direction: column;
        overflow-x: hidden;
        animation: cpsModalPop 240ms cubic-bezier(0.16, 1, 0.3, 1);
      }
      @keyframes cpsModalPop {
        from { opacity: 0; transform: translateY(14px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .cps-pro-hero {
        position: relative;
        width: 100%;
        height: 244px;
        background: #111318;
        overflow: hidden;
        flex-shrink: 0;
      }
      .cps-pro-hero img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 22%;
        display: block;
      }
      .cps-pro-close {
        position: absolute;
        top: 14px;
        left: 14px;
        width: 34px;
        height: 34px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,0.28);
        background: rgba(12,14,18,0.42);
        backdrop-filter: blur(8px);
        color: #ffffff;
        font-size: 20px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      .cps-pro-close:hover { background: rgba(12,14,18,0.72); }
      .cps-pro-tag {
        position: absolute;
        bottom: 12px;
        padding: 4px 12px;
        border-radius: 999px;
        background: rgba(12,14,18,0.74);
        backdrop-filter: blur(8px);
        color: #ffffff;
        font-size: 11.5px;
        font-weight: 700;
        pointer-events: none;
      }
      .cps-pro-tag.before { left: 14px; }
      .cps-pro-tag.after { right: 14px; }
      .cps-pro-body {
        padding: 24px 26px 24px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        text-align: center;
      }
      .cps-pro-body h3 {
        margin: 0;
        font-size: 25px;
        font-weight: 800;
        letter-spacing: -0.025em;
        color: #0b0d12;
      }
      .cps-pro-sub {
        margin: -6px 0 6px;
        font-size: 13.5px;
        color: #5b6472;
      }
      .cps-plan-stack { display: flex; flex-direction: column; gap: 10px; }
      .cps-plan-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 18px;
        border-radius: 15px;
        background: #ffffff;
        border: 1.5px solid #e2e6ec;
        cursor: pointer;
        text-align: left;
        transition: border-color 140ms ease, box-shadow 140ms ease, transform 100ms ease;
      }
      .cps-plan-row:hover { border-color: #cbd5e1; }
      .cps-plan-row.selected {
        border-color: #f43f5e;
        box-shadow: 0 0 0 1px #f43f5e, 0 8px 22px rgba(244,63,94,0.1);
      }
      .cps-plan-left strong {
        display: block;
        font-size: 15.5px;
        font-weight: 800;
        color: #0b0d12;
      }
      .cps-plan-left span {
        display: block;
        font-size: 12px;
        font-weight: 700;
        color: #f43f5e;
        margin-top: 2px;
      }
      .cps-plan-right { text-align: right; flex-shrink: 0; }
      .cps-plan-right strong {
        display: block;
        font-size: 15px;
        font-weight: 800;
        color: #f43f5e;
      }
      .cps-plan-right span {
        display: block;
        font-size: 12px;
        font-weight: 600;
        color: #4b5563;
        margin-top: 1px;
      }
      .cps-pro-email {
        width: 100%;
        padding: 11px 14px;
        border-radius: 12px;
        border: 1.5px solid #dfe4ec;
        background: #ffffff;
        color: #0d1117;
        font-size: 13.5px;
        margin-top: 2px;
      }
      .cps-pro-email:focus { outline: none; border-color: #0d1117; }
      .cps-pro-cta {
        width: 100%;
        height: 50px;
        border: 0;
        border-radius: 999px;
        background: #0b0d12;
        color: #ffffff;
        font-family: inherit;
        font-size: 15px;
        font-weight: 700;
        cursor: pointer;
        margin-top: 4px;
        transition: background 140ms ease, transform 100ms ease;
      }
      .cps-pro-cta:hover { background: #1e2430; }
      .cps-pro-cta:active { transform: scale(0.99); }
      .cps-pro-cta:disabled { opacity: 0.6; cursor: not-allowed; }
      .cps-pro-fine {
        font-size: 12px;
        color: #6b7280;
        margin: 0;
      }
      .cps-pro-fine strong { color: #0b0d12; }
      .cps-other-link {
        background: none;
        border: 0;
        color: #0b0d12;
        font-family: inherit;
        font-size: 13px;
        font-weight: 700;
        text-decoration: underline;
        text-underline-offset: 3px;
        cursor: pointer;
        margin-top: 2px;
      }

      .cps-stage { touch-action: pan-y; }
      .cps-split-knob, .cps-split-line { touch-action: none; }
      .cps-pro-modal {
        max-height: 92dvh;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }

      /* Apple-Style Liquid Glass Buttons inside Pro Studio */
      .cps-btn,
      .cps-tab-btn,
      .cps-preset-chip {
        position: relative;
        overflow: hidden;
        background: linear-gradient(155deg, rgba(255,255,255,0.13) 0%, rgba(255,255,255,0.04) 55%, rgba(255,255,255,0.08) 100%) !important;
        border: 1px solid rgba(255,255,255,0.2) !important;
        backdrop-filter: blur(16px) saturate(180%) brightness(1.08) !important;
        -webkit-backdrop-filter: blur(16px) saturate(180%) brightness(1.08) !important;
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.38), inset 0 -1px 0 rgba(255,255,255,0.1), 0 8px 20px rgba(0,0,0,0.3) !important;
        transition: transform 180ms cubic-bezier(0.22,1,0.36,1), border-color 180ms ease, box-shadow 180ms ease, background 180ms ease !important;
      }
      .cps-btn:hover:not(:disabled),
      .cps-tab-btn:hover,
      .cps-preset-chip:hover {
        background: linear-gradient(155deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.08) 55%, rgba(255,255,255,0.14) 100%) !important;
        border-color: rgba(255,255,255,0.38) !important;
        box-shadow: inset 0 1.5px 0 rgba(255,255,255,0.56), 0 10px 26px rgba(0,0,0,0.4) !important;
        transform: translateY(-1px);
      }
      .cps-btn.active,
      .cps-tab-btn.active,
      .cps-preset-chip.active,
      .cps-btn-primary,
      .cps-gate-btn {
        background: linear-gradient(145deg, rgba(255,96,62,0.8) 0%, rgba(224,35,28,0.66) 100%) !important;
        border: 1px solid rgba(255,195,180,0.52) !important;
        color: #ffffff !important;
        backdrop-filter: blur(16px) saturate(185%) !important;
        -webkit-backdrop-filter: blur(16px) saturate(185%) !important;
        box-shadow: inset 0 1.5px 0 rgba(255,232,224,0.62), inset 0 -1px 0 rgba(160,20,10,0.35), 0 10px 26px rgba(224,35,28,0.38) !important;
      }
      .cps-btn-upgrade {
        background: linear-gradient(145deg, rgba(244,63,94,0.26) 0%, rgba(224,35,28,0.14) 100%) !important;
        border: 1px solid rgba(253,164,175,0.48) !important;
        backdrop-filter: blur(16px) saturate(180%) !important;
        -webkit-backdrop-filter: blur(16px) saturate(180%) !important;
        box-shadow: inset 0 1px 0 rgba(255,220,226,0.45), 0 8px 22px rgba(244,63,94,0.22) !important;
      }
      .cps-pro-cta {
        background: linear-gradient(155deg, rgba(24,28,38,0.94) 0%, rgba(10,12,18,0.98) 100%) !important;
        border: 1px solid rgba(255,255,255,0.18) !important;
        box-shadow: inset 0 1.5px 0 rgba(255,255,255,0.32), 0 10px 24px rgba(10,12,18,0.28) !important;
      }

      @media (max-width: 1020px) {
        .cps-workspace { grid-template-columns: 280px minmax(0, 1fr); }
        .cps-right { display: none; }
      }
      @media (max-width: 780px) {
        .cps-root { border-radius: 16px; }
        .cps-topbar {
          padding: 10px 12px;
          gap: 8px;
        }
        .cps-brand {
          width: 100%;
          justify-content: space-between;
        }
        .cps-brand strong { font-size: 14px; }
        .cps-top-actions {
          width: 100%;
          flex-wrap: nowrap;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
          scrollbar-width: none;
          padding-bottom: 2px;
        }
        .cps-top-actions::-webkit-scrollbar { display: none; }
        .cps-top-actions > * { flex-shrink: 0; }
        .cps-btn, .cps-btn-primary, .cps-btn-upgrade {
          height: 36px;
          font-size: 12px;
          padding: 0 12px;
          white-space: nowrap;
        }
        .cps-workspace {
          grid-template-columns: 1fr;
          min-height: auto;
        }
        .cps-center {
          order: 1;
          min-height: 310px;
        }
        .cps-stage {
          min-height: 270px;
          max-height: 52dvh;
        }
        .cps-bottombar {
          padding: 10px 12px;
          gap: 8px;
          flex-wrap: wrap;
          justify-content: space-between;
        }
        .cps-left {
          order: 2;
          max-height: 410px;
          border-right: 0;
          border-top: 1px solid rgba(255,255,255,0.08);
        }
        .cps-tab-btn {
          min-height: 36px;
          padding: 7px 11px;
          font-size: 11.5px;
        }
        .cps-gate-card {
          width: calc(100% - 24px);
          max-width: 340px;
          padding: 20px 16px;
        }
        .cps-gate-card h4 { font-size: 18px; }
        .cps-pro-modal-bg { padding: 12px; }
        .cps-pro-modal {
          width: 100%;
          max-width: 420px;
          border-radius: 22px;
        }
        .cps-pro-hero { height: 175px; }
        .cps-pro-body { padding: 18px 16px 20px; gap: 10px; }
        .cps-pro-body h3 { font-size: 22px; }
        .cps-plan-grid { grid-template-columns: 1fr; }
      }
    `;
    document.head.appendChild(style);
  }

  function bakeCornerWatermark(sourceCanvas) {
    const out = document.createElement('canvas');
    out.width = sourceCanvas.width;
    out.height = sourceCanvas.height;
    const ctx = out.getContext('2d');
    ctx.drawImage(sourceCanvas, 0, 0);

    const minDim = Math.min(out.width, out.height);
    const scale = Math.max(0.75, Math.min(2.6, minDim / 900));
    const padX = Math.round(18 * scale);
    const padY = Math.round(10 * scale);
    const margin = Math.round(24 * scale);
    const fontSize = Math.round(18 * scale);
    const iconSize = Math.round(22 * scale);
    const gap = Math.round(10 * scale);

    ctx.save();
    ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const label = 'Celora Studio';
    const textW = ctx.measureText(label).width;
    const badgeW = padX * 2 + iconSize + gap + textW;
    const badgeH = Math.max(iconSize, fontSize) + padY * 2;
    const x = out.width - badgeW - margin;
    const y = out.height - badgeH - margin;
    const r = badgeH / 2;

    // Frosted dark pill background
    ctx.beginPath();
    ctx.roundRect(x, y, badgeW, badgeH, r);
    ctx.fillStyle = 'rgba(9, 11, 16, 0.72)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, 1.5 * scale);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.stroke();

    // Vermilion emblem square
    const ix = x + padX;
    const iy = y + (badgeH - iconSize) / 2;
    const grad = ctx.createLinearGradient(ix, iy, ix + iconSize, iy + iconSize);
    grad.addColorStop(0, '#f43f5e');
    grad.addColorStop(1, '#ff5a3c');
    ctx.beginPath();
    ctx.roundRect(ix, iy, iconSize, iconSize, Math.round(6 * scale));
    ctx.fillStyle = grad;
    ctx.fill();

    // "C" inside emblem
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.round(iconSize * 0.62)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('C', ix + iconSize / 2, iy + iconSize / 2 + scale * 0.5);

    // "Celora Studio" wordmark
    ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.fillText(label, ix + iconSize + gap, y + badgeH / 2 + scale * 0.5);
    ctx.restore();
    return out;
  }

  function createWebProStudio(container, initialPro) {
    const LR = global.CeloraLightroom;
    if (!container || !LR) return null;
    injectStudioStyles();

    const state = {
      isAuthenticated: false,
      isPro: Boolean(initialPro),
      proExpires: null,
      activeTab: 'light',
      hslBand: 0,
      gradeZone: 'shadows',
      curveCh: 'rgb',
      activeMaskIdx: -1,
      showOverlay: false,
      showCompare: true,
      splitPct: 50,
      zoomPct: 100,
      showHist: false,
      queue: [], // [{id, name, src, img, adj, undoStack, redoStack}]
      activeQueueIdx: -1,
    };

    container.style.gridTemplateColumns = '1fr';
    container.textContent = '';

    const root = document.createElement('div');
    root.className = 'cps-root';

    // Hidden file inputs (multi-photo + .XMP preset)
    const photoInput = document.createElement('input');
    photoInput.type = 'file';
    photoInput.accept = 'image/*';
    photoInput.multiple = true;
    photoInput.style.display = 'none';

    const xmpInput = document.createElement('input');
    xmpInput.type = 'file';
    xmpInput.accept = '.xmp,.XMP,application/xml,text/xml';
    xmpInput.style.display = 'none';

    // --- TOP BAR ---
    const topbar = document.createElement('div');
    topbar.className = 'cps-topbar';
    const brandBox = document.createElement('div');
    brandBox.className = 'cps-brand';
    const brandTitle = document.createElement('strong');
    brandTitle.textContent = 'Celora Photo Edit Studio';
    const statusBadge = document.createElement('span');
    statusBadge.className = 'cps-badge free';
    brandBox.append(brandTitle, statusBadge);

    const topActions = document.createElement('div');
    topActions.className = 'cps-top-actions';
    function mkTopBtn(text, onClick) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cps-btn';
      b.textContent = text;
      b.addEventListener('click', onClick);
      return b;
    }

    const undoBtn = mkTopBtn('Undo', () => doUndo());
    const redoBtn = mkTopBtn('Redo', () => doRedo());
    const autoBtn = mkTopBtn('Auto Tone', () => {
      if (!engine.image) return;
      pushHistory();
      Object.assign(engine.adj, LR.computeAutoTone(engine.image));
      renderAndSync();
    });
    const wbBtn = mkTopBtn('Auto WB', () => {
      if (!engine.image) return;
      pushHistory();
      const wb = LR.computeAutoWhiteBalance(engine.image);
      engine.adj.temperature = wb.temperature;
      engine.adj.tint = wb.tint;
      renderAndSync();
    });
    const histBtn = mkTopBtn('Histogram', () => {
      state.showHist = !state.showHist;
      histBtn.classList.toggle('active', state.showHist);
      histFloat.classList.toggle('open', state.showHist);
      if (state.showHist) updateHistogram();
    });
    const splitBtn = mkTopBtn('Split B/A', () => {
      state.showCompare = !state.showCompare;
      splitBtn.classList.toggle('active', state.showCompare);
      updateSplitUI();
    });
    splitBtn.classList.add('active');
    const resetBtn = mkTopBtn('Reset', () => {
      if (!engine.image) return;
      pushHistory();
      engine.adj = LR.createDefaultAdjustments();
      state.activeMaskIdx = -1;
      engine.overlayMaskIdx = -1;
      renderAndSync();
    });

    const removeWmBtn = document.createElement('button');
    removeWmBtn.type = 'button';
    removeWmBtn.className = 'cps-btn-upgrade';
    removeWmBtn.textContent = 'Remove Watermark';
    removeWmBtn.addEventListener('click', () => openProModal());

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'cps-btn-primary';
    downloadBtn.textContent = 'Download';
    downloadBtn.disabled = true;
    downloadBtn.addEventListener('click', () => handleDownload());

    topActions.append(undoBtn, redoBtn, autoBtn, wbBtn, histBtn, splitBtn, resetBtn, removeWmBtn, downloadBtn);
    topbar.append(brandBox, topActions);

    // --- 3-COLUMN WORKSPACE ---
    const workspace = document.createElement('div');
    workspace.className = 'cps-workspace';

    // LEFT FLOATING TOOLBAR
    const leftPanel = document.createElement('aside');
    leftPanel.className = 'cps-left';
    const leftHead = document.createElement('div');
    leftHead.className = 'cps-left-title';
    const leftHeadText = document.createElement('span');
    leftHeadText.textContent = 'PRO DEVELOP TOOLBAR';
    leftHead.append(leftHeadText);

    const tabGrid = document.createElement('div');
    tabGrid.className = 'cps-tool-tabs';
    const tabBtns = {};
    TOOL_TABS.forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cps-tab-btn' + (t.id === state.activeTab ? ' active' : '');
      b.textContent = t.label;
      b.addEventListener('click', () => {
        state.activeTab = t.id;
        Object.keys(tabBtns).forEach((k) => tabBtns[k].classList.toggle('active', k === t.id));
        renderToolPanel();
      });
      tabBtns[t.id] = b;
      tabGrid.appendChild(b);
    });

    const panelBody = document.createElement('div');
    panelBody.className = 'cps-panel-body';
    leftPanel.append(leftHead, tabGrid, panelBody);

    // CENTER DARKROOM STAGE
    const centerPanel = document.createElement('div');
    centerPanel.className = 'cps-center';
    const stage = document.createElement('div');
    stage.className = 'cps-stage';

    const emptyBox = document.createElement('div');
    emptyBox.className = 'cps-empty';
    const emptyText = document.createElement('p');
    emptyText.textContent = 'Upload a photo to edit with full GPU-accelerated Lightroom controls.';
    const emptyBtn = document.createElement('button');
    emptyBtn.type = 'button';
    emptyBtn.className = 'cps-btn-primary';
    emptyBtn.textContent = 'Upload Photo';
    emptyBtn.addEventListener('click', () => { if (requireProAccess()) photoInput.click(); });
    emptyBox.append(emptyText, emptyBtn);

    const compareFrame = document.createElement('div');
    compareFrame.className = 'cps-compare-frame';
    compareFrame.style.display = 'none';

    const beforeImg = document.createElement('img');
    beforeImg.className = 'cps-before-img';
    beforeImg.alt = 'Original photo';

    const afterWrap = document.createElement('div');
    afterWrap.className = 'cps-after-wrap';
    const editCanvas = document.createElement('canvas');
    editCanvas.className = 'cps-after-canvas';
    afterWrap.appendChild(editCanvas);

    const beforePill = document.createElement('span');
    beforePill.className = 'cps-ba-pill before';
    beforePill.textContent = 'Before';
    const afterPill = document.createElement('span');
    afterPill.className = 'cps-ba-pill after';
    afterPill.textContent = 'After';

    const splitLine = document.createElement('div');
    splitLine.className = 'cps-split-line';
    const splitKnob = document.createElement('div');
    splitKnob.className = 'cps-split-knob';
    splitKnob.textContent = '↔';
    splitLine.appendChild(splitKnob);

    // Clean Bottom-Right Corner Watermark Badge
    const wmBadge = document.createElement('div');
    wmBadge.className = 'cps-wm-badge';
    const wmDot = document.createElement('span');
    wmDot.className = 'cps-wm-dot';
    wmDot.textContent = 'C';
    const wmTxt = document.createElement('span');
    wmTxt.textContent = 'Celora Studio';
    wmBadge.append(wmDot, wmTxt);

    compareFrame.append(beforeImg, afterWrap, beforePill, afterPill, splitLine, wmBadge);

    // Floating RGB Histogram
    const histFloat = document.createElement('div');
    histFloat.className = 'cps-hist-float';
    const histLbl = document.createElement('span');
    histLbl.textContent = 'RGB Histogram';
    const histCanvas = document.createElement('canvas');
    histCanvas.width = 210;
    histCanvas.height = 84;
    histFloat.append(histLbl, histCanvas);

    stage.append(emptyBox, compareFrame, histFloat);

    // BOTTOM STATUS BAR
    const bottomBar = document.createElement('div');
    bottomBar.className = 'cps-bottombar';
    const dimsBox = document.createElement('div');
    dimsBox.className = 'cps-dims';
    const dimW = document.createElement('span');
    const dimH = document.createElement('span');
    dimW.textContent = 'Width: —';
    dimH.textContent = 'Height: —';
    dimsBox.append(dimW, dimH);

    const zoomBox = document.createElement('div');
    zoomBox.className = 'cps-zoom-box';
    const zoomPctLbl = document.createElement('span');
    zoomPctLbl.className = 'cps-zoom-pct';
    zoomPctLbl.textContent = '100%';
    const zoomOutBtn = mkTopBtn('−', () => setZoom(state.zoomPct - 15));
    zoomOutBtn.style.height = '28px'; zoomOutBtn.style.padding = '0 9px';
    const zoomRange = document.createElement('input');
    zoomRange.type = 'range'; zoomRange.min = '25'; zoomRange.max = '200'; zoomRange.value = '100';
    zoomRange.addEventListener('input', () => setZoom(parseInt(zoomRange.value, 10)));
    const zoomInBtn = mkTopBtn('+', () => setZoom(state.zoomPct + 15));
    zoomInBtn.style.height = '28px'; zoomInBtn.style.padding = '0 9px';
    const zoomFitBtn = mkTopBtn('Fit', () => setZoom(100));
    zoomFitBtn.style.height = '28px'; zoomFitBtn.style.padding = '0 9px';
    zoomBox.append(zoomPctLbl, zoomOutBtn, zoomRange, zoomInBtn, zoomFitBtn);

    const newUploadBtn = document.createElement('button');
    newUploadBtn.type = 'button';
    newUploadBtn.className = 'cps-btn-primary';
    newUploadBtn.style.height = '32px';
    newUploadBtn.style.padding = '0 14px';
    newUploadBtn.textContent = 'New upload';
    newUploadBtn.addEventListener('click', () => { if (requireProAccess()) photoInput.click(); });

    bottomBar.append(dimsBox, zoomBox, newUploadBtn);
    centerPanel.append(stage, bottomBar);

    // RIGHT PHOTO QUEUE TRAY
    const rightPanel = document.createElement('aside');
    rightPanel.className = 'cps-right';
    const queueList = document.createElement('div');
    queueList.className = 'cps-queue-list';
    const queueMeta = document.createElement('div');
    queueMeta.className = 'cps-queue-meta';
    const queueCount = document.createElement('span');
    queueCount.textContent = '0 / 15';
    queueMeta.appendChild(queueCount);
    const addPhotosBtn = mkTopBtn('Add photos', () => { if (requireProAccess()) photoInput.click(); });
    addPhotosBtn.style.justifyContent = 'center';
    addPhotosBtn.style.width = '100%';
    addPhotosBtn.style.borderRadius = '999px';
    rightPanel.append(queueList, queueMeta, addPhotosBtn);

    workspace.append(leftPanel, centerPanel, rightPanel);
    root.append(topbar, workspace, photoInput, xmpInput);
    container.appendChild(root);

    // --- STRICT AUTH & PRO ACCESS GUARD ---
    function openLoginModal() {
      const m = document.getElementById('webAuthModal');
      if (m) {
        m.classList.add('open');
      } else {
        const trig = document.getElementById('webAuthTrigger');
        if (trig) trig.click();
      }
    }

    function requireProAccess() {
      if (!state.isAuthenticated) {
        openLoginModal();
        return false;
      }
      if (!state.isPro) {
        openProModal();
        return false;
      }
      return true;
    }

    const gateOverlay = document.createElement('div');
    gateOverlay.className = 'cps-gate-overlay';
    const gateCard = document.createElement('div');
    gateCard.className = 'cps-gate-card';
    const gateIcon = document.createElement('div');
    gateIcon.className = 'cps-gate-icon';
    gateIcon.textContent = '🔒';
    const gateTitle = document.createElement('h4');
    const gateDesc = document.createElement('p');
    const gateBtn = document.createElement('button');
    gateBtn.type = 'button';
    gateBtn.className = 'cps-btn-primary';
    gateBtn.style.cssText = 'width:100%;height:44px;justify-content:center;font-size:14px;margin-top:4px;';
    gateBtn.addEventListener('click', () => {
      if (!state.isAuthenticated) openLoginModal();
      else openProModal();
    });
    gateCard.append(gateIcon, gateTitle, gateDesc, gateBtn);
    gateOverlay.appendChild(gateCard);
    root.appendChild(gateOverlay);


    // --- CELORA PRO PLANS / REMOVE WATERMARK MODAL (EDITORIAL HERO SHEET) ---
    const proModalBg = document.createElement('div');
    proModalBg.className = 'cps-pro-modal-bg';
    proModalBg.id = 'celoraProUpgradeModal';
    const proModal = document.createElement('div');
    proModal.className = 'cps-pro-modal';

    // Top Full-Bleed Before/After Hero Banner
    const hero = document.createElement('div');
    hero.className = 'cps-pro-hero';
    const heroImg = document.createElement('img');
    heroImg.src = '/static/celora-pro-hero.jpg';
    heroImg.alt = 'Celora Pro Before and After enhancement preview';
    const pmClose = document.createElement('button');
    pmClose.type = 'button';
    pmClose.className = 'cps-pro-close';
    pmClose.setAttribute('aria-label', 'Close plans');
    pmClose.textContent = '×';
    pmClose.addEventListener('click', () => proModalBg.classList.remove('open'));
    const tagBefore = document.createElement('span');
    tagBefore.className = 'cps-pro-tag before';
    tagBefore.textContent = 'Before';
    const tagAfter = document.createElement('span');
    tagAfter.className = 'cps-pro-tag after';
    tagAfter.textContent = 'After';
    hero.append(heroImg, pmClose, tagBefore, tagAfter);

    // Bottom Pure-White Plan Selector Sheet
    const pmBody = document.createElement('div');
    pmBody.className = 'cps-pro-body';
    const pmH = document.createElement('h3');
    pmH.textContent = 'Choose your plan';
    const pmSub = document.createElement('p');
    pmSub.className = 'cps-pro-sub';
    pmSub.textContent = 'Unlimited HD edits & conversions without watermark';

    const PLANS = [
      { id: 'welcome', title: 'Welcome offer', sub: '', duration: '30 days', priceLabel: 'at ₹299', fineBold: '₹299 for 30 days,', fineRest: ' cancel anytime', primary: true },
      { id: 'trial',   title: 'Trial Plan', sub: 'Try now for free', duration: '7 days', priceLabel: 'at ₹0/week', fineBold: '₹0 for the first 7 days,', fineRest: ' then ₹299/month', primary: true },
      { id: 'yearly',  title: 'Pro Yearly', sub: 'Best value · Save 35%', duration: '1 year', priceLabel: 'at ₹2,299', fineBold: '₹2,299 billed yearly,', fineRest: ' includes priority HD', primary: false },
      { id: 'lifetime', title: 'Lifetime Pro', sub: 'One-time studio pass', duration: 'Forever', priceLabel: 'at ₹4,999', fineBold: 'One-time ₹4,999,', fineRest: ' permanent watermark-free access', primary: false },
    ];
    let selectedPlan = PLANS[0];
    let showingOther = false;

    const planStack = document.createElement('div');
    planStack.className = 'cps-plan-stack';
    const extraStack = document.createElement('div');
    extraStack.className = 'cps-plan-stack';
    extraStack.style.display = 'none';

    const fineLine = document.createElement('p');
    fineLine.className = 'cps-pro-fine';
    const allPlanRows = [];

    function updateFineLine() {
      fineLine.textContent = '';
      const b = document.createElement('strong');
      b.textContent = selectedPlan.fineBold;
      fineLine.append(b, selectedPlan.fineRest);
    }

    PLANS.forEach((pl) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'cps-plan-row' + (pl.id === selectedPlan.id ? ' selected' : '');
      const left = document.createElement('div');
      left.className = 'cps-plan-left';
      const st = document.createElement('strong');
      st.textContent = pl.title;
      left.appendChild(st);
      if (pl.sub) {
        const sp = document.createElement('span');
        sp.textContent = pl.sub;
        left.appendChild(sp);
      }
      const right = document.createElement('div');
      right.className = 'cps-plan-right';
      const dur = document.createElement('strong');
      dur.textContent = pl.duration;
      const pr = document.createElement('span');
      pr.textContent = pl.priceLabel;
      right.append(dur, pr);
      row.append(left, right);
      row.addEventListener('click', () => {
        selectedPlan = pl;
        allPlanRows.forEach((r) => r.classList.remove('selected'));
        row.classList.add('selected');
        updateFineLine();
      });
      allPlanRows.push(row);
      (pl.primary ? planStack : extraStack).appendChild(row);
    });
    updateFineLine();

    const reqEmail = document.createElement('input');
    reqEmail.type = 'email';
    reqEmail.className = 'cps-pro-email';
    reqEmail.placeholder = 'Enter your Celora account email';

    const reqMsg = document.createElement('div');
    reqMsg.style.cssText = 'font-size:12.5px;display:none;padding:8px 12px;border-radius:10px;text-align:left;';

    const continueBtn = document.createElement('button');
    continueBtn.type = 'button';
    continueBtn.className = 'cps-pro-cta';
    continueBtn.textContent = 'Continue';
    continueBtn.addEventListener('click', async () => {
      const em = reqEmail.value.trim();
      if (!em || !em.includes('@')) {
        reqMsg.style.display = 'block';
        reqMsg.style.background = '#fef2f2';
        reqMsg.style.color = '#b91c1c';
        reqMsg.textContent = 'Please enter your Celora account email so we can activate Pro for you.';
        reqEmail.focus();
        return;
      }
      continueBtn.disabled = true;
      continueBtn.textContent = 'Activating request...';
      try {
        const r = await fetch('/api/waitlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: em, feature: `Celora Pro — ${selectedPlan.title} (${selectedPlan.duration} ${selectedPlan.priceLabel})` }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) {
          if (d && d.code === 'account_required') {
            reqMsg.style.display = 'block';
            reqMsg.style.background = '#fef2f2';
            reqMsg.style.color = '#b91c1c';
            reqMsg.innerHTML = '';
            const span = document.createElement('span');
            span.textContent = (d.error || 'No Celora account found for this email.') + ' ';
            const link = document.createElement('button');
            link.type = 'button';
            link.textContent = 'Create Account →';
            link.style.cssText = 'border:0;background:transparent;color:#991b1b;font-weight:700;text-decoration:underline;cursor:pointer;padding:0;font-size:inherit;';
            link.addEventListener('click', () => {
              proModalBg.classList.remove('open');
              const authTrigger = document.getElementById('webAuthTrigger');
              if (authTrigger) authTrigger.click();
              setTimeout(() => {
                const regTab = document.querySelector('#webAuthModal [data-auth-tab="register"], #wmTabReg');
                if (regTab) regTab.click();
                const emIn = document.getElementById('wmEmail');
                if (emIn) emIn.value = em;
              }, 80);
            });
            reqMsg.append(span, link);
            return;
          }
          throw new Error(d.error || 'Could not submit request.');
        }
        reqMsg.style.display = 'block';
        reqMsg.style.background = '#ecfdf5';
        reqMsg.style.color = '#047857';
        reqMsg.textContent = `Request sent for ${selectedPlan.title}! Once approved, your watermark is removed automatically.`;
      } catch (err) {
        reqMsg.style.display = 'block';
        reqMsg.style.background = '#fef2f2';
        reqMsg.style.color = '#b91c1c';
        reqMsg.textContent = err.message;
      } finally {
        continueBtn.disabled = false;
        continueBtn.textContent = 'Continue';
      }
    });

    const otherBtn = document.createElement('button');
    otherBtn.type = 'button';
    otherBtn.className = 'cps-other-link';
    otherBtn.textContent = 'Other plans';
    otherBtn.addEventListener('click', () => {
      showingOther = !showingOther;
      extraStack.style.display = showingOther ? 'flex' : 'none';
      otherBtn.textContent = showingOther ? 'Hide other plans' : 'Other plans';
    });

    pmBody.append(pmH, pmSub, planStack, extraStack, reqEmail, reqMsg, continueBtn, fineLine, otherBtn);
    proModal.append(hero, pmBody);
    proModalBg.appendChild(proModal);
    proModalBg.addEventListener('click', (e) => { if (e.target === proModalBg) proModalBg.classList.remove('open'); });
    document.body.appendChild(proModalBg);

    function openProModal() {
      try {
        const u = JSON.parse(localStorage.getItem('celora_user') || 'null');
        if (u && u.email && !reqEmail.value) reqEmail.value = u.email;
      } catch (_) {}
      reqMsg.style.display = 'none';
      proModalBg.classList.add('open');
    }
    statusBadge.addEventListener('click', () => { if (!state.isPro) openProModal(); });

    // --- ENGINE & HISTORY ---
    const engine = new LR.LightroomEngine(editCanvas);

    function activeItem() {
      return state.queue[state.activeQueueIdx] || null;
    }

    function pushHistory() {
      const item = activeItem();
      if (!item) return;
      item.undoStack.push(LR.cloneAdjustments(engine.adj));
      if (item.undoStack.length > 35) item.undoStack.shift();
      item.redoStack = [];
      syncUndoRedoButtons();
    }

    function doUndo() {
      const item = activeItem();
      if (!item || !item.undoStack.length) return;
      item.redoStack.push(LR.cloneAdjustments(engine.adj));
      engine.adj = item.undoStack.pop();
      item.adj = LR.cloneAdjustments(engine.adj);
      renderAndSync();
    }

    function doRedo() {
      const item = activeItem();
      if (!item || !item.redoStack.length) return;
      item.undoStack.push(LR.cloneAdjustments(engine.adj));
      engine.adj = item.redoStack.pop();
      item.adj = LR.cloneAdjustments(engine.adj);
      renderAndSync();
    }

    function syncUndoRedoButtons() {
      const item = activeItem();
      undoBtn.disabled = !item || !item.undoStack.length;
      redoBtn.disabled = !item || !item.redoStack.length;
    }

    function updateHistogram() {
      if (!state.showHist || !engine.image) return;
      try { LR.renderHistogram(editCanvas, histCanvas); } catch (_) {}
    }

    function updateSplitUI() {
      if (!state.showCompare) {
        afterWrap.style.clipPath = 'inset(0 0 0 0)';
        splitLine.style.display = 'none';
        beforePill.style.display = 'none';
        afterPill.style.display = 'none';
        return;
      }
      const p = Math.max(2, Math.min(98, state.splitPct));
      afterWrap.style.clipPath = `inset(0 0 0 ${p}%)`;
      splitLine.style.display = 'block';
      splitLine.style.left = p + '%';
      beforePill.style.display = p > 14 ? 'block' : 'none';
      afterPill.style.display = p < 86 ? 'block' : 'none';
    }

    // Drag Before/After split slider
    let draggingSplit = false;
    function moveSplit(clientX) {
      const rect = compareFrame.getBoundingClientRect();
      if (!rect.width) return;
      state.splitPct = Math.max(2, Math.min(98, ((clientX - rect.left) / rect.width) * 100));
      updateSplitUI();
    }
    splitLine.addEventListener('pointerdown', (e) => {
      draggingSplit = true;
      splitLine.setPointerCapture(e.pointerId);
      moveSplit(e.clientX);
    });
    window.addEventListener('pointermove', (e) => { if (draggingSplit) moveSplit(e.clientX); });
    window.addEventListener('pointerup', () => { draggingSplit = false; });

    function setZoom(pct) {
      state.zoomPct = Math.max(25, Math.min(200, Math.round(pct)));
      zoomRange.value = String(state.zoomPct);
      zoomPctLbl.textContent = state.zoomPct + '%';
      compareFrame.style.transform = `scale(${(state.zoomPct / 100).toFixed(2)})`;
    }

    function syncProUI() {
      if (state.isAuthenticated && state.isPro) {
        statusBadge.className = 'cps-badge pro';
        statusBadge.textContent = state.proExpires ? ('PRO · Until ' + state.proExpires) : 'PRO · WATERMARK-FREE';
        removeWmBtn.style.display = 'none';
        downloadBtn.textContent = 'Download Full-Res';
        wmBadge.style.display = 'none';
        gateOverlay.classList.add('unlocked');
      } else if (state.isAuthenticated) {
        statusBadge.className = 'cps-badge free';
        statusBadge.textContent = 'PRO LOCKED';
        removeWmBtn.style.display = 'inline-flex';
        downloadBtn.textContent = 'Unlock Pro';
        wmBadge.style.display = 'inline-flex';
        gateOverlay.classList.remove('unlocked');
        gateIcon.textContent = '✦';
        gateTitle.textContent = 'Celora Pro Required';
        gateDesc.textContent = 'Upgrade to Celora Pro to unlock the full 10-panel GPU Photo Edit Studio with watermark-free full-resolution exports.';
        gateBtn.textContent = 'View Pro Plans';
      } else {
        statusBadge.className = 'cps-badge free';
        statusBadge.textContent = 'SIGN IN REQUIRED';
        removeWmBtn.style.display = 'inline-flex';
        downloadBtn.textContent = 'Sign In';
        wmBadge.style.display = 'inline-flex';
        gateOverlay.classList.remove('unlocked');
        gateIcon.textContent = '🔒';
        gateTitle.textContent = 'Sign in to access Photo Edit Pro';
        gateDesc.textContent = 'Sign in with your Celora account to verify your Pro access and start editing in full HD.';
        gateBtn.textContent = 'Sign In / Create Account';
      }
    }

    function renderAndSync() {
      const item = activeItem();
      if (item) item.adj = LR.cloneAdjustments(engine.adj);
      engine.overlayMaskIdx = state.showOverlay ? state.activeMaskIdx : -1;
      engine._maskDirty = true;
      engine.render();
      syncUndoRedoButtons();
      renderToolPanel();
      updateHistogram();
    }

    // --- SLIDER FACTORY ---
    function mkSlider(label, value, min, max, step, fmt, onChange, onCommit) {
      const row = document.createElement('div');
      row.className = 'cps-slider-row';
      const head = document.createElement('div');
      head.className = 'cps-slider-head';
      const lbl = document.createElement('span');
      lbl.textContent = label;
      const val = document.createElement('span');
      val.className = 'cps-slider-val';
      val.textContent = fmt ? fmt(value) : String(Math.round(value));
      head.append(lbl, val);

      const inp = document.createElement('input');
      inp.type = 'range';
      inp.className = 'cps-range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(value);

      let pushed = false;
      inp.addEventListener('pointerdown', () => { pushed = false; });
      inp.addEventListener('input', () => {
        if (!pushed) { pushHistory(); pushed = true; }
        const v = parseFloat(inp.value);
        val.textContent = fmt ? fmt(v) : String(Math.round(v));
        onChange(v);
        const item = activeItem();
        if (item) item.adj = LR.cloneAdjustments(engine.adj);
        engine.render();
        updateHistogram();
      });
      inp.addEventListener('change', () => { if (onCommit) onCommit(parseFloat(inp.value)); });
      // Double-click resets slider to 0
      inp.addEventListener('dblclick', () => {
        pushHistory();
        const zero = min <= 0 && max >= 0 ? 0 : min;
        inp.value = String(zero);
        val.textContent = fmt ? fmt(zero) : String(zero);
        onChange(zero);
        renderAndSync();
      });
      row.append(head, inp);
      return row;
    }

    // --- INTERACTIVE TONE CURVE CANVAS ---
    function buildCurveEditor() {
      const box = document.createElement('div');
      box.className = 'cps-curve-box';

      const chRow = document.createElement('div');
      chRow.className = 'cps-pill-row';
      const channels = [
        { id: 'rgb', label: 'RGB', color: '#ffffff' },
        { id: 'r',   label: 'Red', color: '#f87171' },
        { id: 'g',   label: 'Green', color: '#4ade80' },
        { id: 'b',   label: 'Blue', color: '#60a5fa' },
      ];
      channels.forEach((ch) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cps-mini-pill' + (state.curveCh === ch.id ? ' active' : '');
        b.textContent = ch.label;
        b.addEventListener('click', () => { state.curveCh = ch.id; renderToolPanel(); });
        chRow.appendChild(b);
      });
      const resetChBtn = document.createElement('button');
      resetChBtn.type = 'button';
      resetChBtn.className = 'cps-mini-pill';
      resetChBtn.style.marginLeft = 'auto';
      resetChBtn.textContent = 'Reset';
      resetChBtn.addEventListener('click', () => {
        pushHistory();
        engine.adj.curve[state.curveCh] = [[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [1, 1]];
        renderAndSync();
      });
      chRow.appendChild(resetChBtn);

      const cv = document.createElement('canvas');
      cv.className = 'cps-curve-canvas';
      cv.width = 256;
      cv.height = 196;

      function drawCurve() {
        const ctx = cv.getContext('2d');
        const w = cv.width, h = cv.height;
        ctx.clearRect(0, 0, w, h);
        // 4x4 darkroom grid
        ctx.strokeStyle = 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 1;
        for (let i = 1; i < 4; i++) {
          ctx.beginPath(); ctx.moveTo((w * i) / 4, 0); ctx.lineTo((w * i) / 4, h); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(0, (h * i) / 4); ctx.lineTo(w, (h * i) / 4); ctx.stroke();
        }
        // Diagonal reference line
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(0, h); ctx.lineTo(w, 0); ctx.stroke();
        ctx.setLineDash([]);

        const pts = engine.adj.curve[state.curveCh];
        const lut = LR.buildCurveLUT(pts);
        const col = (channels.find((c) => c.id === state.curveCh) || channels[0]).color;
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i < 256; i++) {
          const x = (i / 255) * w;
          const y = h - (lut[i] / 255) * h;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();

        pts.forEach(([px, py]) => {
          ctx.beginPath();
          ctx.arc(px * w, h - py * h, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#0a0d14';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = col;
          ctx.stroke();
        });
      }

      let dragIdx = -1;
      function getNorm(e) {
        const r = cv.getBoundingClientRect();
        return [
          Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
          Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height)),
        ];
      }
      cv.addEventListener('pointerdown', (e) => {
        const [nx, ny] = getNorm(e);
        const pts = engine.adj.curve[state.curveCh];
        let best = -1, bestD = 0.09;
        pts.forEach(([px, py], i) => {
          const d = Math.hypot(px - nx, py - ny);
          if (d < bestD) { bestD = d; best = i; }
        });
        if (best >= 0) {
          pushHistory();
          dragIdx = best;
          cv.setPointerCapture(e.pointerId);
        }
      });
      cv.addEventListener('pointermove', (e) => {
        if (dragIdx < 0) return;
        const [nx, ny] = getNorm(e);
        const pts = engine.adj.curve[state.curveCh];
        const minX = dragIdx === 0 ? 0 : pts[dragIdx - 1][0] + 0.03;
        const maxX = dragIdx === pts.length - 1 ? 1 : pts[dragIdx + 1][0] - 0.03;
        pts[dragIdx] = [dragIdx === 0 ? 0 : (dragIdx === pts.length - 1 ? 1 : Math.max(minX, Math.min(maxX, nx))), ny];
        drawCurve();
        engine.render();
        updateHistogram();
      });
      cv.addEventListener('pointerup', () => { dragIdx = -1; });

      drawCurve();
      const hint = document.createElement('div');
      hint.style.cssText = 'font-size:11px;color:#64748b;';
      hint.textContent = 'Drag the 5 tonal control points (Blacks → Highlights).';
      box.append(chRow, cv, hint);
      return box;
    }

    // --- RENDER ACTIVE LEFT TOOL PANEL ---
    function renderToolPanel() {
      panelBody.textContent = '';
      const a = engine.adj;
      const tab = state.activeTab;

      if (tab === 'presets') {
        const grid = document.createElement('div');
        grid.className = 'cps-preset-grid';
        LR.PRESETS.forEach((p) => {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'cps-preset-card';
          const dot = document.createElement('span');
          dot.className = 'cps-preset-dot';
          dot.style.background = p.swatch || '#f43f5e';
          const lbl = document.createElement('span');
          lbl.textContent = p.name;
          card.append(dot, lbl);
          card.addEventListener('click', () => {
            if (!engine.image) return;
            pushHistory();
            const fresh = LR.createDefaultAdjustments();
            Object.assign(fresh, JSON.parse(JSON.stringify(p.values || {})));
            engine.adj = fresh;
            renderAndSync();
          });
          grid.appendChild(card);
        });
        const xmpBtn = mkTopBtn('Import Lightroom .XMP Preset', () => { if (requireProAccess()) xmpInput.click(); });
        xmpBtn.style.width = '100%';
        xmpBtn.style.justifyContent = 'center';
        panelBody.append(grid, xmpBtn);
        return;
      }

      if (tab === 'light') {
        panelBody.append(
          mkSlider('Exposure', a.exposure, -4, 4, 0.05, (v) => (v >= 0 ? '+' : '') + v.toFixed(2), (v) => { a.exposure = v; }),
          mkSlider('Contrast', a.contrast, -100, 100, 1, null, (v) => { a.contrast = v; }),
          mkSlider('Highlights', a.highlights, -100, 100, 1, null, (v) => { a.highlights = v; }),
          mkSlider('Shadows', a.shadows, -100, 100, 1, null, (v) => { a.shadows = v; }),
          mkSlider('Whites', a.whites, -100, 100, 1, null, (v) => { a.whites = v; }),
          mkSlider('Blacks', a.blacks, -100, 100, 1, null, (v) => { a.blacks = v; }),
        );
        return;
      }

      if (tab === 'color') {
        const monoRow = document.createElement('label');
        monoRow.className = 'cps-check-row';
        const monoSpan = document.createElement('span');
        monoSpan.textContent = 'Black & White (Monochrome)';
        const monoChk = document.createElement('input');
        monoChk.type = 'checkbox';
        monoChk.checked = Boolean(a.monochrome);
        monoChk.addEventListener('change', () => { pushHistory(); a.monochrome = monoChk.checked; renderAndSync(); });
        monoRow.append(monoSpan, monoChk);
        panelBody.append(
          mkSlider('Temperature', a.temperature, -100, 100, 1, null, (v) => { a.temperature = v; }),
          mkSlider('Tint', a.tint, -100, 100, 1, null, (v) => { a.tint = v; }),
          mkSlider('Vibrance', a.vibrance, -100, 100, 1, null, (v) => { a.vibrance = v; }),
          mkSlider('Saturation', a.saturation, -100, 100, 1, null, (v) => { a.saturation = v; }),
          monoRow,
        );
        return;
      }

      if (tab === 'curve') {
        panelBody.appendChild(buildCurveEditor());
        return;
      }

      if (tab === 'hsl') {
        const dots = document.createElement('div');
        dots.className = 'cps-hsl-dots';
        LR.HSL_BANDS.forEach((b, idx) => {
          const d = document.createElement('button');
          d.type = 'button';
          d.className = 'cps-hsl-dot' + (state.hslBand === idx ? ' active' : '');
          d.style.background = b.color;
          d.title = b.label;
          d.addEventListener('click', () => { state.hslBand = idx; renderToolPanel(); });
          dots.appendChild(d);
        });
        const band = LR.HSL_BANDS[state.hslBand];
        const title = document.createElement('div');
        title.style.cssText = 'font-size:12px;font-weight:700;color:#fff;';
        title.textContent = band.label + ' Channel';
        const idx = state.hslBand;
        panelBody.append(
          dots,
          title,
          mkSlider('Hue', a.hsl.hue[idx], -100, 100, 1, null, (v) => { a.hsl.hue[idx] = v; }),
          mkSlider('Saturation', a.hsl.sat[idx], -100, 100, 1, null, (v) => { a.hsl.sat[idx] = v; }),
          mkSlider('Luminance', a.hsl.lum[idx], -100, 100, 1, null, (v) => { a.hsl.lum[idx] = v; }),
        );
        return;
      }

      if (tab === 'grade') {
        const zRow = document.createElement('div');
        zRow.className = 'cps-pill-row';
        ['shadows', 'midtones', 'highlights'].forEach((z) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cps-mini-pill' + (state.gradeZone === z ? ' active' : '');
          b.textContent = z.charAt(0).toUpperCase() + z.slice(1);
          b.addEventListener('click', () => { state.gradeZone = z; renderToolPanel(); });
          zRow.appendChild(b);
        });
        const g = a.grade[state.gradeZone];
        const swatch = document.createElement('div');
        swatch.style.cssText = `height:22px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);background:hsl(${g.h},${Math.min(100, g.s * 1.4)}%,50%);`;
        panelBody.append(
          zRow,
          swatch,
          mkSlider('Hue', g.h, 0, 360, 1, (v) => Math.round(v) + '°', (v) => {
            g.h = v;
            swatch.style.background = `hsl(${g.h},${Math.min(100, g.s * 1.4)}%,50%)`;
          }),
          mkSlider('Saturation', g.s, 0, 100, 1, null, (v) => {
            g.s = v;
            swatch.style.background = `hsl(${g.h},${Math.min(100, g.s * 1.4)}%,50%)`;
          }),
          mkSlider('Luminance', g.l, -50, 50, 1, null, (v) => { g.l = v; }),
        );
        return;
      }

      if (tab === 'effects') {
        panelBody.append(
          mkSlider('Texture', a.texture, -100, 100, 1, null, (v) => { a.texture = v; }),
          mkSlider('Clarity', a.clarity, -100, 100, 1, null, (v) => { a.clarity = v; }),
          mkSlider('Dehaze', a.dehaze, -100, 100, 1, null, (v) => { a.dehaze = v; }),
          mkSlider('Sharpen', a.sharpen, 0, 100, 1, null, (v) => { a.sharpen = v; }),
          mkSlider('Vignette', a.vignette, -100, 100, 1, null, (v) => { a.vignette = v; }),
          mkSlider('Vignette Midpoint', a.vignetteMidpoint, 0, 100, 1, null, (v) => { a.vignetteMidpoint = v; }),
          mkSlider('Film Grain', a.grain, 0, 100, 1, null, (v) => { a.grain = v; }),
        );
        return;
      }

      if (tab === 'crop') {
        const aspectLbl = document.createElement('div');
        aspectLbl.style.cssText = 'font-size:11px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:0.06em;';
        aspectLbl.textContent = 'Aspect Ratio';
        const aspectRow = document.createElement('div');
        aspectRow.className = 'cps-pill-row';
        ['free', '1:1', '4:5', '3:4', '16:9', '3:2'].forEach((ar) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cps-mini-pill' + (a.aspect === ar ? ' active' : '');
          b.textContent = ar.toUpperCase();
          b.addEventListener('click', () => { pushHistory(); a.aspect = ar; renderAndSync(); });
          aspectRow.appendChild(b);
        });

        const geomRow = document.createElement('div');
        geomRow.className = 'cps-pill-row';
        const rotL = mkTopBtn('↺ -90°', () => { pushHistory(); a.rotate = (a.rotate + 270) % 360; renderAndSync(); });
        const rotR = mkTopBtn('↻ +90°', () => { pushHistory(); a.rotate = (a.rotate + 90) % 360; renderAndSync(); });
        const flH = mkTopBtn('Flip H', () => { pushHistory(); a.flipH = !a.flipH; renderAndSync(); });
        const flV = mkTopBtn('Flip V', () => { pushHistory(); a.flipV = !a.flipV; renderAndSync(); });
        [rotL, rotR, flH, flV].forEach((b) => { b.style.height = '30px'; b.style.padding = '0 9px'; });
        geomRow.append(rotL, rotR, flH, flV);

        panelBody.append(
          aspectLbl,
          aspectRow,
          geomRow,
          mkSlider('Straighten', a.straighten, -45, 45, 0.5, (v) => v.toFixed(1) + '°', (v) => { a.straighten = v; }),
          mkSlider('Lens Distortion', a.lensDistortion, -100, 100, 1, null, (v) => { a.lensDistortion = v; }),
          mkSlider('Vertical Perspective', a.perspV, -100, 100, 1, null, (v) => { a.perspV = v; }),
          mkSlider('Horizontal Perspective', a.perspH, -100, 100, 1, null, (v) => { a.perspH = v; }),
          mkSlider('Scale', a.perspScale, 50, 150, 1, (v) => Math.round(v) + '%', (v) => { a.perspScale = v; }),
        );
        return;
      }

      if (tab === 'calibrate') {
        const c = a.calibration;
        panelBody.append(
          mkSlider('Shadows Tint', c.shadowsTint, -100, 100, 1, null, (v) => { c.shadowsTint = v; }),
          mkSlider('Red Primary Hue', c.redHue, -100, 100, 1, null, (v) => { c.redHue = v; }),
          mkSlider('Red Primary Sat', c.redSat, -100, 100, 1, null, (v) => { c.redSat = v; }),
          mkSlider('Green Primary Hue', c.greenHue, -100, 100, 1, null, (v) => { c.greenHue = v; }),
          mkSlider('Green Primary Sat', c.greenSat, -100, 100, 1, null, (v) => { c.greenSat = v; }),
          mkSlider('Blue Primary Hue', c.blueHue, -100, 100, 1, null, (v) => { c.blueHue = v; }),
          mkSlider('Blue Primary Sat', c.blueSat, -100, 100, 1, null, (v) => { c.blueSat = v; }),
        );
        return;
      }

      if (tab === 'masks') {
        const addRow = document.createElement('div');
        addRow.className = 'cps-pill-row';
        const addRad = mkTopBtn('+ Radial Mask', () => {
          if (a.masks.length >= LR.MAX_MASKS) return;
          pushHistory();
          a.masks.push(LR.createMask('radial', a.masks.length));
          state.activeMaskIdx = a.masks.length - 1;
          renderAndSync();
        });
        const addLin = mkTopBtn('+ Linear Mask', () => {
          if (a.masks.length >= LR.MAX_MASKS) return;
          pushHistory();
          a.masks.push(LR.createMask('linear', a.masks.length));
          state.activeMaskIdx = a.masks.length - 1;
          renderAndSync();
        });
        addRad.disabled = a.masks.length >= LR.MAX_MASKS;
        addLin.disabled = a.masks.length >= LR.MAX_MASKS;
        addRow.append(addRad, addLin);
        panelBody.appendChild(addRow);

        if (!a.masks.length) {
          const hint = document.createElement('div');
          hint.style.cssText = 'font-size:12px;color:#94a3b8;padding:8px 2px;line-height:1.5;';
          hint.textContent = 'Add up to 4 non-destructive Radial or Linear Gradient masks to adjust subjects or skies selectively.';
          panelBody.appendChild(hint);
          return;
        }

        const listRow = document.createElement('div');
        listRow.className = 'cps-pill-row';
        a.masks.forEach((m, idx) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cps-mini-pill' + (state.activeMaskIdx === idx ? ' active' : '');
          b.textContent = m.name;
          b.addEventListener('click', () => { state.activeMaskIdx = idx; renderAndSync(); });
          listRow.appendChild(b);
        });
        panelBody.appendChild(listRow);

        if (state.activeMaskIdx < 0 || state.activeMaskIdx >= a.masks.length) state.activeMaskIdx = 0;
        const m = a.masks[state.activeMaskIdx];
        const card = document.createElement('div');
        card.className = 'cps-section-card';

        const chkInv = document.createElement('label');
        chkInv.className = 'cps-check-row';
        const invSp = document.createElement('span'); invSp.textContent = 'Invert Mask';
        const invIn = document.createElement('input'); invIn.type = 'checkbox'; invIn.checked = Boolean(m.invert);
        invIn.addEventListener('change', () => { pushHistory(); m.invert = invIn.checked; renderAndSync(); });
        chkInv.append(invSp, invIn);

        const chkOv = document.createElement('label');
        chkOv.className = 'cps-check-row';
        const ovSp = document.createElement('span'); ovSp.textContent = 'Show Ruby Overlay';
        const ovIn = document.createElement('input'); ovIn.type = 'checkbox'; ovIn.checked = state.showOverlay;
        ovIn.addEventListener('change', () => { state.showOverlay = ovIn.checked; renderAndSync(); });
        chkOv.append(ovSp, ovIn);

        const delMaskBtn = mkTopBtn('Delete Mask', () => {
          pushHistory();
          a.masks.splice(state.activeMaskIdx, 1);
          state.activeMaskIdx = a.masks.length ? 0 : -1;
          renderAndSync();
        });
        delMaskBtn.style.color = '#fda4af';

        card.append(chkInv, chkOv);
        if (m.type === 'radial') {
          card.append(
            mkSlider('Center X', m.cx * 100, 0, 100, 1, (v) => Math.round(v) + '%', (v) => { m.cx = v / 100; engine._maskDirty = true; }),
            mkSlider('Center Y', m.cy * 100, 0, 100, 1, (v) => Math.round(v) + '%', (v) => { m.cy = v / 100; engine._maskDirty = true; }),
            mkSlider('Radius', m.rx * 100, 5, 80, 1, (v) => Math.round(v) + '%', (v) => { m.rx = v / 100; m.ry = v / 100; engine._maskDirty = true; }),
          );
        } else {
          card.append(
            mkSlider('Start Y', m.y1 * 100, 0, 100, 1, (v) => Math.round(v) + '%', (v) => { m.y1 = v / 100; engine._maskDirty = true; }),
            mkSlider('End Y', m.y2 * 100, 0, 100, 1, (v) => Math.round(v) + '%', (v) => { m.y2 = v / 100; engine._maskDirty = true; }),
          );
        }
        card.append(
          mkSlider('Feather', m.feather, 0, 100, 1, null, (v) => { m.feather = v; engine._maskDirty = true; }),
          mkSlider('Local Exposure', m.exposure, -3, 3, 0.05, (v) => (v >= 0 ? '+' : '') + v.toFixed(2), (v) => { m.exposure = v; }),
          mkSlider('Local Contrast', m.contrast, -100, 100, 1, null, (v) => { m.contrast = v; }),
          mkSlider('Local Highlights', m.highlights, -100, 100, 1, null, (v) => { m.highlights = v; }),
          mkSlider('Local Shadows', m.shadows, -100, 100, 1, null, (v) => { m.shadows = v; }),
          mkSlider('Local Temperature', m.temperature, -100, 100, 1, null, (v) => { m.temperature = v; }),
          mkSlider('Local Saturation', m.saturation, -100, 100, 1, null, (v) => { m.saturation = v; }),
          mkSlider('Local Clarity', m.clarity, -100, 100, 1, null, (v) => { m.clarity = v; }),
          mkSlider('Local Dehaze', m.dehaze, -100, 100, 1, null, (v) => { m.dehaze = v; }),
          delMaskBtn,
        );
        panelBody.appendChild(card);
      }
    }

    // --- MULTI-PHOTO QUEUE ---
    function renderQueue() {
      queueList.textContent = '';
      queueCount.textContent = `${state.queue.length} / ${MAX_QUEUE}`;
      state.queue.forEach((item, idx) => {
        const box = document.createElement('div');
        box.className = 'cps-queue-item' + (idx === state.activeQueueIdx ? ' active' : '');
        const img = document.createElement('img');
        img.src = item.src;
        img.alt = item.name || 'Photo';
        const chk = document.createElement('span');
        chk.className = 'cps-queue-check';
        chk.textContent = '✓';
        box.append(img, chk);
        box.addEventListener('click', () => selectQueueItem(idx));
        queueList.appendChild(box);
      });
    }

    function selectQueueItem(idx) {
      if (idx < 0 || idx >= state.queue.length) return;
      const prev = activeItem();
      if (prev) prev.adj = LR.cloneAdjustments(engine.adj);

      state.activeQueueIdx = idx;
      const item = state.queue[idx];
      emptyBox.style.display = 'none';
      compareFrame.style.display = 'inline-flex';
      beforeImg.src = item.src;
      dimW.textContent = '';
      dimW.append('Width: ', Object.assign(document.createElement('strong'), { textContent: item.img.naturalWidth + 'px' }));
      dimH.textContent = '';
      dimH.append('Height: ', Object.assign(document.createElement('strong'), { textContent: item.img.naturalHeight + 'px' }));

      engine.adj = LR.cloneAdjustments(item.adj);
      engine.setImage(item.img);
      downloadBtn.disabled = false;
      state.activeMaskIdx = engine.adj.masks.length ? 0 : -1;
      updateSplitUI();
      renderQueue();
      renderAndSync();
    }

    function loadImageUrlIntoQueue(url, name, initialPresetId) {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => {
        if (state.queue.length >= MAX_QUEUE) state.queue.shift();
        const adj = LR.createDefaultAdjustments();
        if (initialPresetId) {
          const pr = LR.PRESETS.find((p) => p.id === initialPresetId);
          if (pr && pr.values) Object.assign(adj, JSON.parse(JSON.stringify(pr.values)));
        }
        state.queue.push({
          id: 'q_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          name: name || 'Photo',
          src: url,
          img: im,
          adj,
          undoStack: [],
          redoStack: [],
        });
        selectQueueItem(state.queue.length - 1);
      };
      im.src = url;
    }

    photoInput.addEventListener('change', (e) => {
      if (!requireProAccess()) { e.target.value = ''; return; }
      const files = Array.from(e.target.files || []);
      files.slice(0, MAX_QUEUE).forEach((f) => {
        const reader = new FileReader();
        reader.onload = () => loadImageUrlIntoQueue(reader.result, f.name);
        reader.readAsDataURL(f);
      });
      e.target.value = '';
    });

    xmpInput.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f || !engine.image) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = LR.parseXmpPreset(String(reader.result || ''));
          if (parsed) {
            pushHistory();
            Object.assign(engine.adj, parsed);
            renderAndSync();
          }
        } catch (_) {}
      };
      reader.readAsText(f);
      e.target.value = '';
    });

    // --- DOWNLOAD (WATERMARKED FOR FREE, CLEAN FULL-RES FOR PRO) ---
    function handleDownload() {
      if (!requireProAccess() || !engine.image) return;
      const expCanvas = document.createElement('canvas');
      const expEngine = new LR.LightroomEngine(expCanvas);
      expEngine.adj = LR.cloneAdjustments(engine.adj);
      expEngine.overlayMaskIdx = -1;
      expEngine._maskDirty = true;
      expEngine.image = engine.image;
      expEngine._uploadPreparedTexture(3200);
      expEngine._lastGeomKey = `${expEngine.adj.rotate}|${expEngine.adj.aspect}|1440`;
      expEngine.render();

      const finalCanvas = state.isPro ? expCanvas : bakeCornerWatermark(expCanvas);
      const dataUrl = finalCanvas.toDataURL('image/jpeg', 0.94);
      // Also save a copy into My Creations (7-day Celora Cloud) when signed in
        try {
          const tok = localStorage.getItem('celora_token') || '';
          if (tok && finalCanvas) {
            const jpegData = finalCanvas.toDataURL('image/jpeg', 0.88);
            fetch('/api/creations/save', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok },
              body: JSON.stringify({ image_data: jpegData, title: 'Pro Darkroom Edit' })
            }).catch(() => {});
          }
        } catch (_) {}
        const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `celora_edit_${state.isPro ? 'pro' : 'studio'}_${Date.now()}.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    // Initialize UI + preload Celora sample portrait so the Before/After split shines immediately
    syncProUI();
    renderToolPanel();
    loadImageUrlIntoQueue('/static/celora_samples/sample_orig.jpg', 'Sample Portrait', 'portra');

    return {
      setAuthState(isAuthenticated, isPro, expiresAt) {
        state.isAuthenticated = Boolean(isAuthenticated);
        state.isPro = Boolean(isAuthenticated && isPro);
        state.proExpires = expiresAt || null;
        syncProUI();
      },
      setProStatus(isPro, expiresAt) {
        state.isPro = Boolean(state.isAuthenticated && isPro);
        state.proExpires = expiresAt || null;
        syncProUI();
      },
      onTabActivated() {
        if (!state.isAuthenticated) {
          openLoginModal();
          return false;
        }
        if (!state.isPro) {
          openProModal();
          return false;
        }
        return true;
      },
      openProModal,
    };
  }

  global.CeloraWebProStudio = { create: createWebProStudio };
})(window);
