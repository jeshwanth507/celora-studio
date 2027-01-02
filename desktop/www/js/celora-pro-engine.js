/**
 * CeloraPRO — Real-Time Non-Destructive Photo Engine
 * Fast proxy-canvas preview during scrubbing + full-res export pipeline.
 */
(function (global) {
  'use strict';

  const HSL_CHANNELS = [
    { id: 'red',     label: 'Red',     hex: '#EF4444', center: 0,   width: 32 },
    { id: 'orange',  label: 'Orange',  hex: '#F97316', center: 30,  width: 28 },
    { id: 'yellow',  label: 'Yellow',  hex: '#EAB308', center: 60,  width: 30 },
    { id: 'green',   label: 'Green',   hex: '#22C55E', center: 120, width: 42 },
    { id: 'aqua',    label: 'Aqua',    hex: '#06B6D4', center: 180, width: 34 },
    { id: 'blue',    label: 'Blue',    hex: '#3B82F6', center: 230, width: 38 },
    { id: 'purple',  label: 'Purple',  hex: '#A855F7', center: 278, width: 32 },
    { id: 'magenta', label: 'Magenta', hex: '#EC4899', center: 322, width: 34 },
  ];

  const PROFILES = [
    { id: 'color',      name: 'Color',      desc: 'Balanced natural color',       adj: {} },
    { id: 'monochrome', name: 'Monochrome', desc: 'Crisp high-contrast B&W',      adj: { bw: 1, contrast: 18, blacks: -10 } },
    { id: 'cinema',     name: 'Cinema',     desc: 'Teal shadows & warm highlights', adj: { contrast: 14, shadows: 12, highlights: -14, temp: 6, vibrance: 10, grading: { shadows: { h: 205, s: 24, l: -4 }, highlights: { h: 38, s: 20, l: 2 } } } },
    { id: 'vintage',    name: 'Vintage',    desc: 'Lifted matte film fade',       adj: { contrast: -8, blacks: 22, temp: 14, saturation: -14, grain: 22, vignette: -18 } },
    { id: 'vivid',      name: 'Vivid',      desc: 'Rich punchy color & clarity',  adj: { contrast: 16, vibrance: 28, saturation: 10, clarity: 14 } },
    { id: 'matte',      name: 'Matte',      desc: 'Soft editorial low-contrast',  adj: { contrast: -12, highlights: -16, shadows: 18, blacks: 26, saturation: -8 } },
    { id: 'portrait',   name: 'Portrait',   desc: 'Warm flattering skin tones',   adj: { exposure: 0.12, highlights: -12, shadows: 16, temp: 8, vibrance: 10, glow: 14 } },
    { id: 'noir',       name: 'Noir',       desc: 'Deep dramatic silver gelatin', adj: { bw: 1, contrast: 36, blacks: -28, highlights: 12, grain: 28, vignette: -32 } },
  ];

  const BUILTIN_PRESETS = [
    { id: 'pr_natural',   name: 'Natural Pop',    cat: 'Subtle',  group: 'Color',     adj: { exposure: 0.1, contrast: 10, highlights: -14, shadows: 18, vibrance: 16, clarity: 8 } },
    { id: 'pr_golden',    name: 'Golden Hour',    cat: 'Warm',    group: 'Color',     adj: { exposure: 0.15, contrast: 8, highlights: -18, shadows: 22, temp: 24, tint: 6, vibrance: 18, glow: 18, glowWarmth: 24 } },
    { id: 'pr_nordic',    name: 'Nordic Cool',    cat: 'Cool',    group: 'Color',     adj: { contrast: 14, highlights: -12, shadows: 10, temp: -22, tint: -4, saturation: -10, clarity: 12 } },
    { id: 'pr_moody',     name: 'Moody Dark',     cat: 'Strong',  group: 'Creative',  adj: { exposure: -0.22, contrast: 24, highlights: -24, shadows: -12, blacks: -18, vibrance: -8, clarity: 18, vignette: -28 } },
    { id: 'pr_cinema_ts', name: 'Teal & Amber',   cat: 'Strong',  group: 'Creative',  adj: { contrast: 18, highlights: -16, shadows: 14, temp: 8, vibrance: 16, grading: { shadows: { h: 198, s: 32, l: -4 }, highlights: { h: 36, s: 28, l: 2 } } } },
    { id: 'pr_film35',    name: '35mm Film',      cat: 'Warm',    group: 'Creative',  adj: { contrast: -6, highlights: -10, shadows: 14, blacks: 20, temp: 12, saturation: -10, grain: 30, grainSize: 32, vignette: -14 } },
    { id: 'pr_clean_bw',  name: 'Clean Silver',   cat: 'B&W',     group: 'B&W',       adj: { bw: 1, contrast: 22, highlights: -10, shadows: 14, blacks: -14, clarity: 14 } },
    { id: 'pr_noir_bw',   name: 'Dramatic Noir',  cat: 'B&W',     group: 'B&W',       adj: { bw: 1, contrast: 42, highlights: 10, shadows: -16, blacks: -26, grain: 26, vignette: -34 } },
    { id: 'pr_soft_port', name: 'Soft Portrait',  cat: 'Subtle',  group: 'Portraits', adj: { exposure: 0.16, contrast: -4, highlights: -16, shadows: 24, temp: 8, vibrance: 12, texture: -10, glow: 16 } },
    { id: 'pr_editorial', name: 'Editorial Crisp',cat: 'Strong',  group: 'Portraits', adj: { contrast: 20, highlights: -18, shadows: 12, whites: 10, blacks: -12, clarity: 16, sharpening: 24 } },
    { id: 'pr_dreamy',    name: 'Dreamy Bloom',   cat: 'Warm',    group: 'Creative',  adj: { exposure: 0.12, contrast: -8, highlights: 14, shadows: 20, temp: 14, glow: 42, glowStyle: 'Bloom', glowSpread: 65, glowWarmth: 20 } },
    { id: 'pr_cobalt',    name: 'Cobalt Night',   cat: 'Cool',    group: 'Creative',  adj: { exposure: -0.14, contrast: 20, temp: -28, tint: 8, vibrance: 22, dehaze: 16, vignette: -22 } },
    // Analog Film & Cinema LUT Collection (Drop 1)
    { id: 'pr_portra_warm',   name: 'Warm Studio 400',        cat: 'Film', group: 'Film', adj: { exposure: 0.14, contrast: -6, highlights: -16, shadows: 22, blacks: 12, temp: 16, tint: 6, vibrance: 10, saturation: -4, grain: 22, grainSize: 28, grading: { highlights: { h: 40, s: 18, l: 2 }, shadows: { h: 205, s: 10, l: 2 } } } },
    { id: 'pr_velvia_vivid',  name: 'Vivid Chrome 50',       cat: 'Film', group: 'Film', adj: { exposure: 0.04, contrast: 22, highlights: -10, shadows: 8, blacks: -12, temp: 4, tint: 8, vibrance: 32, saturation: 18, clarity: 14, grain: 12, vignette: -12 } },
    { id: 'pr_cinestill_800', name: 'Halation 800T',     cat: 'Film', group: 'Film', adj: { exposure: 0.06, contrast: 16, highlights: -12, shadows: 14, blacks: -10, temp: -20, tint: 10, vibrance: 18, glow: 20, glowWarmth: 26, grain: 28, grainSize: 34, grading: { shadows: { h: 196, s: 36, l: -4 }, highlights: { h: 16, s: 24, l: 4 } } } },
    { id: 'pr_ilford_hp5',    name: 'Silver Grain 400',    cat: 'B&W',  group: 'Film', adj: { bw: 1, exposure: 0.05, contrast: 28, highlights: -8, shadows: 10, blacks: -16, clarity: 16, grain: 38, grainSize: 36, vignette: -22 } },
    { id: 'pr_golden_35mm',   name: 'Golden Hour 35mm',   cat: 'Film', group: 'Film', adj: { exposure: 0.16, contrast: 6, highlights: -20, shadows: 24, blacks: 10, temp: 26, tint: 8, vibrance: 16, glow: 22, glowWarmth: 30, grain: 24, grainSize: 30, vignette: -10 } },
    { id: 'pr_moody_ta',      name: 'Moody Teal & Amber', cat: 'Film', group: 'Film', adj: { exposure: -0.14, contrast: 22, highlights: -18, shadows: 10, blacks: -14, temp: 6, vibrance: 14, saturation: -6, clarity: 14, grain: 20, vignette: -24, grading: { shadows: { h: 192, s: 38, l: -5 }, highlights: { h: 34, s: 30, l: 2 } } } },
    { id: 'pr_kodachrome',    name: 'Heritage 64', cat: 'Film', group: 'Film', adj: { exposure: 0.06, contrast: 18, highlights: -14, shadows: 12, blacks: -8, temp: 12, tint: -2, vibrance: 20, saturation: 8, clarity: 12, grain: 18, grainSize: 24, grading: { midtones: { h: 32, s: 14, l: 0 }, shadows: { h: 215, s: 14, l: -2 } } } },
    { id: 'pr_tokyo_night',   name: 'Tokyo Night Glow',   cat: 'Film', group: 'Film', adj: { exposure: -0.06, contrast: 20, highlights: -14, shadows: 18, blacks: -14, temp: -18, tint: 18, vibrance: 26, glow: 26, glowWarmth: -10, clarity: 10, grain: 22, vignette: -20, grading: { shadows: { h: 220, s: 34, l: -4 }, highlights: { h: 315, s: 24, l: 4 } } } },
  ];


  const _alphaMaskCache = new Map();
  const _lutRegistry = new Map();       // Batch K: bounded LRU (max 8 parsed .cube LUTs)
  const _overlayImgRegistry = new Map(); // Batch K/M: bounded LRU (max 12 overlay/layer images)

  function registerLut(parsedLut) {
    if (!parsedLut || !parsedLut.data || !parsedLut.size) return '';
    const id = 'lut_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    if (_lutRegistry.size >= 8) {
      const oldest = _lutRegistry.keys().next().value;
      if (oldest) _lutRegistry.delete(oldest);
    }
    _lutRegistry.set(id, parsedLut);
    return id;
  }

  function getLut(id) {
    return id ? (_lutRegistry.get(id) || null) : null;
  }

  function registerOverlayImage(img) {
    if (!img) return '';
    // Batch K fix: cap stored overlay at 2048px (registry holds up to 6);
    // always copy to canvas so callers can revoke the ObjectURL safely.
    try {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      if (iw && ih && typeof document !== 'undefined') {
        const scale = Math.min(1, 2048 / Math.max(iw, ih));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(iw * scale));
        c.height = Math.max(1, Math.round(ih * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        img = c;
      }
    } catch (_) {}
    const id = 'ov_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    if (_overlayImgRegistry.size >= 12) {
      const oldest = _overlayImgRegistry.keys().next().value;
      if (oldest) _overlayImgRegistry.delete(oldest);
    }
    _overlayImgRegistry.set(id, img);
    return id;
  }

  function getOverlayImage(id) {
    return id ? (_overlayImgRegistry.get(id) || null) : null;
  }

  // Batch K: Parse Adobe .cube 3D LUT file (supports LUT_3D_SIZE 2..65)
  function parseCubeLut(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Empty .cube file');
    if (text.length > 8 * 1024 * 1024) throw new Error('.cube file too large (max 8 MB)');
    const lines = text.split(/\r?\n/);
    let size = 0;
    let title = 'Custom LUT';
    let min = [0, 0, 0];
    let max = [1, 1, 1];
    const triplets = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].trim();
      if (!ln || ln.startsWith('#')) continue;
      if (ln.startsWith('TITLE')) {
        title = ln.replace(/^TITLE\s+/, '').replace(/^"|"$/g, '').trim() || 'Custom LUT';
        continue;
      }
      if (ln.startsWith('LUT_3D_SIZE')) {
        size = parseInt(ln.split(/\s+/)[1], 10) || 0;
        if (size < 2 || size > 65) throw new Error('Unsupported LUT_3D_SIZE (must be 2..65)');
        continue;
      }
      if (ln.startsWith('DOMAIN_MIN')) {
        const parts = ln.split(/\s+/).slice(1).map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) min = parts;
        continue;
      }
      if (ln.startsWith('DOMAIN_MAX')) {
        const parts = ln.split(/\s+/).slice(1).map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) max = parts;
        continue;
      }
      if (/^[A-Z_]+/.test(ln)) continue;
      const p = ln.split(/\s+/);
      if (p.length >= 3) {
        const r = parseFloat(p[0]), g = parseFloat(p[1]), b = parseFloat(p[2]);
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
          triplets.push(r, g, b);
        }
      }
    }
    if (!size) throw new Error('Missing LUT_3D_SIZE in .cube file');
    const expected = size * size * size * 3;
    if (triplets.length < expected) throw new Error('Incomplete .cube LUT data');
    return { title: title.slice(0, 48), size, min, max, data: new Float32Array(triplets.slice(0, expected)) };
  }

  // Batch K: Trilinear 3D LUT interpolation on ImageData
  function applyCubeLutToImageData(imgData, lut, intensityPct) {
    if (!lut || !lut.data || !lut.size) return;
    const amt = clamp((intensityPct != null ? intensityPct : 100) / 100, 0, 1);
    if (amt <= 0.005) return;
    const d = imgData.data;
    const sz = lut.size;
    const maxIdx = sz - 1;
    const data = lut.data;
    const rMin = lut.min[0], gMin = lut.min[1], bMin = lut.min[2];
    const rInv = 1 / Math.max(1e-5, lut.max[0] - rMin);
    const gInv = 1 / Math.max(1e-5, lut.max[1] - gMin);
    const bInv = 1 / Math.max(1e-5, lut.max[2] - bMin);
    const sz2 = sz * sz;

    for (let i = 0; i < d.length; i += 4) {
      const rn = clamp((d[i] / 255 - rMin) * rInv, 0, 1) * maxIdx;
      const gn = clamp((d[i + 1] / 255 - gMin) * gInv, 0, 1) * maxIdx;
      const bn = clamp((d[i + 2] / 255 - bMin) * bInv, 0, 1) * maxIdx;

      const r0 = Math.floor(rn), g0 = Math.floor(gn), b0 = Math.floor(bn);
      const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
      const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
      const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;
      const dr = rn - r0, dg = gn - g0, db = bn - b0;

      // Standard .cube layout: R varies fastest, then G, then B
      const c000 = (b0 * sz2 + g0 * sz + r0) * 3;
      const c100 = (b0 * sz2 + g0 * sz + r1) * 3;
      const c010 = (b0 * sz2 + g1 * sz + r0) * 3;
      const c110 = (b0 * sz2 + g1 * sz + r1) * 3;
      const c001 = (b1 * sz2 + g0 * sz + r0) * 3;
      const c101 = (b1 * sz2 + g0 * sz + r1) * 3;
      const c011 = (b1 * sz2 + g1 * sz + r0) * 3;
      const c111 = (b1 * sz2 + g1 * sz + r1) * 3;

      for (let ch = 0; ch < 3; ch++) {
        const c00 = data[c000 + ch] * (1 - dr) + data[c100 + ch] * dr;
        const c10 = data[c010 + ch] * (1 - dr) + data[c110 + ch] * dr;
        const c01 = data[c001 + ch] * (1 - dr) + data[c101 + ch] * dr;
        const c11 = data[c011 + ch] * (1 - dr) + data[c111 + ch] * dr;
        const c0 = c00 * (1 - dg) + c10 * dg;
        const c1 = c01 * (1 - dg) + c11 * dg;
        const outV = clamp((c0 * (1 - db) + c1 * db) * 255, 0, 255);
        d[i + ch] = d[i + ch] * (1 - amt) + outV * amt;
      }
    }
  }

  function createMaskLayer(type, name) {
    const t = type || 'radial';
    const labelMap = {
      radial: 'Radial Mask',
      linear: 'Linear Gradient',
      brush: 'Brush Mask',
      subject: 'AI Subject',
      sky: 'AI Sky',
      background: 'AI Background',
      skin: 'AI Skin',
      hair: 'AI Hair',
      clothes: 'AI Clothes',
    };
    return {
      id: 'm_' + Math.random().toString(36).slice(2, 9),
      name: name || labelMap[t] || 'Mask',
      enabled: true,
      type: t,
      cx: 0.5, cy: 0.5, rx: 0.34, ry: 0.34,
      x1: 0.5, y1: 0.0, x2: 0.5, y2: 0.65,
      feather: 50,
      opacity: 100,
      invert: false,
      overlay: false,
      alphaData: null,
      strokes: [],
      adj: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, saturation: 0, clarity: 0 },
    };
  }

  // Batch M: true element layers (image / text), max 12, drawn in order
  // above base edits + double-exposure, below legacy text overlays.
  const LAYER_BLENDS = ['normal', 'screen', 'multiply', 'overlay', 'lighten', 'darken', 'soft-light'];
  function createLayer(kind, opts) {
    const o = opts || {};
    return {
      id: 'ly_' + Math.random().toString(36).slice(2, 9),
      kind: kind === 'text' ? 'text' : 'image',
      name: String(o.name || (kind === 'text' ? 'Text layer' : 'Image layer')).slice(0, 60),
      imgId: o.imgId || '',
      text: String(o.text || '').slice(0, 120),
      color: /^#[0-9a-fA-F]{6}$/.test(o.color || '') ? o.color : '#FFFFFF',
      x: clamp(Number(o.x != null ? o.x : 0.5), -0.5, 1.5),
      y: clamp(Number(o.y != null ? o.y : 0.5), -0.5, 1.5),
      scale: clamp(Number(o.scale != null ? o.scale : 0.55), 0.05, 3),
      rotation: clamp(Number(o.rotation || 0), -180, 180),
      opacity: clamp(Number(o.opacity != null ? o.opacity : 100), 0, 100),
      blend: LAYER_BLENDS.indexOf(o.blend) >= 0 ? o.blend : 'normal',
      visible: o.visible !== false,
    };
  }
  function sanitizeLayer(layer) {
    if (!layer || typeof layer !== 'object') return null;
    const out = createLayer(layer.kind, layer);
    out.id = String(layer.id || out.id).slice(0, 40);
    return out;
  }
  function drawLayers(ctx, state, w, h) {
    const layers = (state && Array.isArray(state.layers)) ? state.layers.slice(0, 12) : [];
    for (let i = 0; i < layers.length; i++) {
      const raw = layers[i];
      if (!raw || raw.visible === false) continue;
      const ly = sanitizeLayer(raw);
      if (!ly) continue;
      ctx.save();
      ctx.globalAlpha = ly.opacity / 100;
      ctx.globalCompositeOperation = ly.blend === 'normal' ? 'source-over' : ly.blend;
      ctx.translate(ly.x * w, ly.y * h);
      ctx.rotate((ly.rotation * Math.PI) / 180);
      if (ly.kind === 'text') {
        const txt = ly.text.trim();
        if (txt) {
          const fontPx = Math.max(12, Math.round(ly.scale * Math.min(w, h) * 0.14));
          ctx.font = '800 ' + fontPx + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.shadowColor = 'rgba(0,0,0,0.65)';
          ctx.shadowBlur = Math.max(3, Math.round(fontPx * 0.18));
          ctx.fillStyle = ly.color;
          ctx.fillText(txt, 0, 0, w * 0.94);
        }
      } else {
        const img = getOverlayImage(ly.imgId);
        if (img) {
          const iw = img.naturalWidth || img.width || 0;
          const ih = img.naturalHeight || img.height || 0;
          if (iw > 0 && ih > 0) {
            const dw = ly.scale * w;
            const dh = dw * (ih / iw);
            ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          }
        }
      }
      ctx.restore();
    }
  }


  function preloadMaskAlpha(dataUrl, onReady) {
    if (!dataUrl) return;
    if (_alphaMaskCache.has(dataUrl)) {
      if (onReady) onReady(_alphaMaskCache.get(dataUrl));
      return;
    }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const id = g.getImageData(0, 0, c.width, c.height);
      const d = id.data;
      // Convert grayscale luminance into white-with-alpha for crisp destination-in compositing
      for (let i = 0; i < d.length; i += 4) {
        const a = d[i];
        d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = a;
      }
      g.putImageData(id, 0, 0);
      if (_alphaMaskCache.size >= 12) {
        const oldestKey = _alphaMaskCache.keys().next().value;
        const oldC = _alphaMaskCache.get(oldestKey);
        if (oldC) { oldC.width = 0; oldC.height = 0; }
        _alphaMaskCache.delete(oldestKey);
      }
      _alphaMaskCache.set(dataUrl, c);
      if (onReady) onReady(c);
    };
    img.src = dataUrl;
  }

  function createDefaultState() {
    const hsl = {};
    HSL_CHANNELS.forEach((c) => { hsl[c.id] = { h: 0, s: 0, l: 0 }; });
    return {
      // Light
      hdr: 0,
      exposure: 0,      // -3.00 .. +3.00
      contrast: 0,      // -100 .. +100
      highlights: 0,    // -100 .. +100
      shadows: 0,       // -100 .. +100
      whites: 0,        // -100 .. +100
      blacks: 0,        // -100 .. +100
      curves: {
        rgb: [[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [1, 1]],
        r:   [[0, 0], [0.5, 0.5], [1, 1]],
        g:   [[0, 0], [0.5, 0.5], [1, 1]],
        b:   [[0, 0], [0.5, 0.5], [1, 1]],
      },
      // Color
      bw: 0,
      wbMode: 'As shot',
      temp: 0,          // -100 .. +100
      tint: 0,          // -100 .. +100
      vibrance: 0,      // -100 .. +100
      saturation: 0,    // -100 .. +100
      grading: {
        shadows:    { h: 0, s: 0, l: 0 },
        midtones:   { h: 0, s: 0, l: 0 },
        highlights: { h: 0, s: 0, l: 0 },
        global:     { h: 0, s: 0, l: 0 },
      },
      hsl,
      // Blur
      blur: 0,          // 0 .. 100
      blurFeather: 50,  // 0 .. 100
      // Effects
      texture: 0,       // -100 .. +100
      clarity: 0,       // -100 .. +100
      dehaze: 0,        // -100 .. +100
      vignette: 0,      // -100 .. +100
      vigMidpoint: 50,  // 0 .. 100
      vigFeather: 50,   // 0 .. 100
      grain: 0,         // 0 .. 100
      grainSize: 25,    // 0 .. 100
      grainRoughness: 50, // 0 .. 100
      glow: 0,          // 0 .. 100
      glowStyle: 'Bloom', // Bloom | Diffusion | Halation | Motion | Streak
      glowRange: 50,    // 0 .. 100
      glowSpread: 50,   // 0 .. 100
      glowWarmth: 0,    // -100 .. +100
      // Detail
      sharpening: 0,    // 0 .. 100
      sharpRadius: 1.0, // 0.5 .. 3.0
      sharpDetail: 25,  // 0 .. 100
      sharpMasking: 0,  // 0 .. 100
      noiseLum: 0,      // 0 .. 100
      noiseDetail: 50,  // 0 .. 100
      noiseContrast: 0, // 0 .. 100
      colorNoise: 0,    // 0 .. 100
      colorNoiseDetail: 50, // 0 .. 100
      colorNoiseSmooth: 50, // 0 .. 100
      // Optics
      opticCA: 0,
      opticLens: 0,
      // Profile
      profile: 'color',
      styleBlend: 100, // Batch F: AI style intensity 0..100 (100 = full styled)
      // Crop & Geometry
      crop: { x: 0, y: 0, w: 1, h: 1 },
      straighten: 0,    // -45 .. +45 deg
      perspV: 0,        // Batch J: vertical perspective tilt (-45 .. +45)
      perspH: 0,        // Batch J: horizontal perspective tilt (-45 .. +45)
      rotate90: 0,      // 0, 90, 180, 270
      flipH: false,
      flipV: false,
      // Phase 2 Multi-Mask + Smart Auto-Masking (backwards-compatible with state.mask)
      mask: {
        id: 'm_primary',
        name: 'Mask 1',
        enabled: false,
        type: 'radial',
        cx: 0.5, cy: 0.5, rx: 0.34, ry: 0.34,
        x1: 0.5, y1: 0.0, x2: 0.5, y2: 0.65,
        feather: 50,
        opacity: 100,
        invert: false,
        overlay: false,
        alphaData: null,
        strokes: [],
        adj: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, saturation: 0, clarity: 0 },
      },
      masks: [],
      activeMaskIndex: 0,
      // Batch K: Creative Layers (.cube 3D LUT, Double Exposure, Text Overlays)
      lutId: '',
      lutTitle: '',
      lutIntensity: 100,
      doubleExp: { enabled: false, mode: 'screen', opacity: 50, imgId: '' },
      textOverlays: [],
      layers: [], // Batch M true element layers
      activeLayerIndex: -1,
      bgStudio: { enabled: false, color: '#15161B', shadow: 50, relight: 0, pad: 8 }, // Batch O
    };
  }

  function cloneState(st) {
    return JSON.parse(JSON.stringify(st));
  }

  function mergePreset(base, adj) {
    const out = cloneState(base);
    if (!adj) return out;
    // Fix-2 (A17): deep-clone adj values so curve point arrays / nested
    // objects are never shared with the preset/look source object.
    const deep = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
    Object.keys(adj).forEach((k) => {
      if (k === 'grading' && adj.grading) {
        Object.keys(adj.grading).forEach((w) => {
          out.grading[w] = Object.assign({}, out.grading[w], deep(adj.grading[w]));
        });
      } else if (k === 'hsl' && adj.hsl) {
        Object.keys(adj.hsl).forEach((c) => {
          out.hsl[c] = Object.assign({}, out.hsl[c], deep(adj.hsl[c]));
        });
      } else if (k === 'curves' && adj.curves) {
        out.curves = Object.assign({}, out.curves, deep(adj.curves));
      } else {
        out[k] = deep(adj[k]);
      }
    });
    return out;
  }

  // Fix-2 (A3): a colour preset/look must not wipe the user's crop,
  // geometry, masks, text, LUT, double-exposure or style blend.
  // Adjustment keys reset to default then take the preset's values
  // (switching presets does not stack), preserved keys come from the
  // current state unless the caller explicitly opts a key in via
  // opts.includePreserved (e.g. a recipe that truly carries geometry).
  const PRESERVED_STATE_KEYS = [
    'crop', 'straighten', 'perspV', 'perspH', 'rotate90', 'flipH', 'flipV',
    'mask', 'masks', 'activeMaskIndex', 'textOverlays',
    'lutId', 'lutTitle', 'lutIntensity', 'doubleExp', 'styleBlend', 'layers', 'activeLayerIndex',
  ];
  function applyPresetPreserving(current, adj, opts) {
    const include = new Set((opts && opts.includePreserved) || []);
    const cleanAdj = {};
    Object.keys(adj || {}).forEach((k) => {
      if (PRESERVED_STATE_KEYS.indexOf(k) >= 0 && !include.has(k)) return;
      cleanAdj[k] = adj[k];
    });
    const out = mergePreset(createDefaultState(), cleanAdj);
    const cur = current || createDefaultState();
    PRESERVED_STATE_KEYS.forEach((k) => {
      if (include.has(k) && adj && adj[k] !== undefined) return; // explicit wins
      if (cur[k] !== undefined) out[k] = JSON.parse(JSON.stringify(cur[k]));
    });
    return out;
  }
  // Strip preserved/geometry/layer keys before saving a custom preset,
  // so applying it later cannot paste another photo's crop/masks/LUT.
  function slimPresetAdj(state) {
    const out = {};
    Object.keys(state || {}).forEach((k) => {
      if (PRESERVED_STATE_KEYS.indexOf(k) >= 0) return;
      out[k] = JSON.parse(JSON.stringify(state[k]));
    });
    return out;
  }
  // Fix-2 (A4): geometry-only state for AI ops — crop/rotate/flip/
  // straighten/perspective baked into the sent image, colour adjustments
  // zeroed so they re-apply once on the result, no masks/text/LUT baked.
  function geometryOnlyState(state) {
    const out = createDefaultState();
    const st = state || {};
    if (st.crop) out.crop = Object.assign({}, st.crop);
    out.straighten = st.straighten || 0;
    out.perspV = st.perspV || 0;
    out.perspH = st.perspH || 0;
    out.rotate90 = st.rotate90 || 0;
    out.flipH = !!st.flipH;
    out.flipV = !!st.flipV;
    return out;
  }
  function hasGeometry(state) {
    const g = geometryOnlyState(state);
    const c = g.crop || {};
    return !!(c.x || c.y || (c.w != null && c.w !== 1) || (c.h != null && c.h !== 1) ||
      g.straighten || g.perspV || g.perspH || g.rotate90 || g.flipH || g.flipV);
  }
  // After an AI result replaces the source, geometry is already baked
  // into the pixels — reset it so it is not applied a second time.
  // Masks/text/LUT/adjustments stay (same frame, except expand where
  // alpha masks would stretch: those are disabled, not deleted).
  function resetGeometryAfterAi(state, opts) {
    const out = cloneState(state || createDefaultState());
    out.crop = { x: 0, y: 0, w: 1, h: 1 };
    out.straighten = 0; out.perspV = 0; out.perspH = 0;
    out.rotate90 = 0; out.flipH = false; out.flipV = false;
    if (opts && opts.frameChanged) {
      if (Array.isArray(out.masks)) {
        out.masks = out.masks.map((m) => (m && m.alphaData ? Object.assign({}, m, { enabled: false }) : m));
      }
      if (out.mask && out.mask.alphaData) {
        out.mask = Object.assign({}, out.mask, { enabled: false });
      }
    }
    return out;
  }
  // Fix-2 (A5/C-06): pure crop math (stub-testable).
  // baseW/baseH are the rotated frame dims; ratio is display w/h.
  function cropRectForAspect(baseW, baseH, ratio, center) {
    const bw = Math.max(1, baseW || 1), bh = Math.max(1, baseH || 1);
    const r = Math.max(0.05, Math.min(20, Number(ratio) || 1));
    const imgRatio = bw / bh;
    let w = 1, h = 1;
    if (r > imgRatio) h = imgRatio / r; else w = r / imgRatio;
    const cx = center && Number.isFinite(center.x) ? center.x : 0.5;
    const cy = center && Number.isFinite(center.y) ? center.y : 0.5;
    return {
      x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h,
    };
  }
  // handle: 'move'|'tl'|'tr'|'bl'|'br'|'l'|'r'|'t'|'b'; dx/dy in frame
  // fractions. aspect (display ratio) + baseRatio (baseW/baseH) lock ratio
  // on corner/edge resizes. Min size 8% of frame per axis.
  function resizeCropRect(crop, handle, dx, dy, aspect, baseRatio) {
    const MIN = 0.08;
    let { x, y, w, h } = crop || { x: 0, y: 0, w: 1, h: 1 };
    dx = Number(dx) || 0; dy = Number(dy) || 0;
    if (handle === 'move') {
      x = clamp(x + dx, 0, 1 - w); y = clamp(y + dy, 0, 1 - h);
      return { x, y, w, h };
    }
    let x1 = x, y1 = y, x2 = x + w, y2 = y + h;
    if (handle.indexOf('l') >= 0) x1 += dx;
    if (handle.indexOf('r') >= 0) x2 += dx;
    if (handle.indexOf('t') >= 0) y1 += dy;
    if (handle.indexOf('b') >= 0) y2 += dy;
    x1 = clamp(x1, 0, 1 - MIN); x2 = clamp(x2, MIN, 1);
    y1 = clamp(y1, 0, 1 - MIN); y2 = clamp(y2, MIN, 1);
    if (x2 - x1 < MIN) { if (handle.indexOf('l') >= 0) x1 = x2 - MIN; else x2 = x1 + MIN; }
    if (y2 - y1 < MIN) { if (handle.indexOf('t') >= 0) y1 = y2 - MIN; else y2 = y1 + MIN; }
    w = x2 - x1; h = y2 - y1;
    if (aspect && baseRatio) {
      // display ratio = (w*baseW)/(h*baseH) = w*baseRatio/h
      if (handle === 't' || handle === 'b') {
        const cx = x1 + w / 2;
        let nw = (h * aspect) / baseRatio;
        if (nw > 1) { nw = 1; h = (nw * baseRatio) / aspect; }
        if (nw < MIN) { nw = MIN; h = (nw * baseRatio) / aspect; }
        if (handle === 't') y1 = clamp(y2 - h, 0, 1 - h); else y1 = clamp(y1, 0, 1 - h);
        w = nw; x1 = clamp(cx - w / 2, 0, 1 - w);
      } else if (handle === 'l' || handle === 'r') {
        const cy = y1 + h / 2;
        let nh = (w * baseRatio) / aspect;
        if (nh > 1) { nh = 1; w = (nh * aspect) / baseRatio; }
        if (nh < MIN) { nh = MIN; w = (nh * aspect) / baseRatio; }
        if (handle === 'l') x1 = clamp(x2 - w, 0, 1 - w); else x1 = clamp(x1, 0, 1 - w);
        h = nh; y1 = clamp(cy - h / 2, 0, 1 - h);
      } else {
        // Corner handle: enforce aspect ratio and re-solve paired axis if clamped
        let nh = (w * baseRatio) / aspect;
        let ny1 = handle.indexOf('t') >= 0 ? y2 - nh : y1;
        if (ny1 < 0) { ny1 = 0; nh = y2; }
        if (ny1 + nh > 1) { nh = 1 - ny1; }
        if (nh < MIN) { nh = MIN; ny1 = handle.indexOf('t') >= 0 ? Math.max(0, y2 - nh) : Math.min(1 - nh, y1); }
        let nw = (nh * aspect) / baseRatio;
        let nx1 = handle.indexOf('l') >= 0 ? x2 - nw : x1;
        if (nx1 < 0) { nx1 = 0; nw = x2; nh = (nw * baseRatio) / aspect; ny1 = handle.indexOf('t') >= 0 ? y2 - nh : y1; }
        if (nx1 + nw > 1) { nw = 1 - nx1; nh = (nw * baseRatio) / aspect; ny1 = handle.indexOf('t') >= 0 ? y2 - nh : y1; }
        x1 = clamp(nx1, 0, 1 - nw); y1 = clamp(ny1, 0, 1 - nh); w = nw; h = nh;
      }
    }
    return { x: clamp(x1, 0, 1 - MIN), y: clamp(y1, 0, 1 - MIN), w: clamp(w, MIN, 1), h: clamp(h, MIN, 1) };
  }
  // Fix-2 (C-04): pure Android Back decision (stub-testable). Flags are
  // booleans gathered by the app; returns the single topmost action.
  function resolveBackAction(f) {
    const x = f || {};
    if (x.promptSheet) return 'prompt-sheet';
    if (x.authModal) return 'auth-modal';
    if (x.authScreen) return x.authScreenClosable ? 'auth-screen' : 'exit';
    if (x.progress) return 'progress-cancel';
    if (x.mediaPlayer) return 'media-player';
    if (x.popover) return 'popover';
    if (x.editorSubModal) return 'editor-submodal';
    if (x.selectMode) return 'select-mode';
    if (x.sheet) return 'sheet';
    if (x.editor) return 'editor';
    if (x.tab && x.tab !== 'home') return 'tab-home';
    return 'exit';
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // Monotone cubic Hermite / piecewise linear spline LUT (256 entries)
  function buildCurveLUT(points) {
    const lut = new Uint8Array(256);
    if (!points || points.length < 2) {
      for (let i = 0; i < 256; i++) lut[i] = i;
      return lut;
    }
    const pts = points.slice().sort((a, b) => a[0] - b[0]);
    const n = pts.length;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const d = [];
    for (let i = 0; i < n - 1; i++) {
      const dx = Math.max(1e-5, xs[i + 1] - xs[i]);
      d.push((ys[i + 1] - ys[i]) / dx);
    }
    const m = new Array(n).fill(0);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0;
      else m[i] = (d[i - 1] + d[i]) * 0.5;
    }
    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(d[i]) < 1e-6) {
        m[i] = 0; m[i + 1] = 0;
      } else {
        const a = m[i] / d[i];
        const b = m[i + 1] / d[i];
        const s = a * a + b * b;
        if (s > 9) {
          const t = 3 / Math.sqrt(s);
          m[i] = t * a * d[i];
          m[i + 1] = t * b * d[i];
        }
      }
    }
    let seg = 0;
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      if (x <= xs[0]) { lut[i] = Math.round(clamp(ys[0], 0, 1) * 255); continue; }
      if (x >= xs[n - 1]) { lut[i] = Math.round(clamp(ys[n - 1], 0, 1) * 255); continue; }
      while (seg < n - 2 && x > xs[seg + 1]) seg++;
      const h = Math.max(1e-5, xs[seg + 1] - xs[seg]);
      const t = (x - xs[seg]) / h;
      const t2 = t * t, t3 = t2 * t;
      const y = (2 * t3 - 3 * t2 + 1) * ys[seg]
              + (t3 - 2 * t2 + t) * h * m[seg]
              + (-2 * t3 + 3 * t2) * ys[seg + 1]
              + (t3 - t2) * h * m[seg + 1];
      lut[i] = Math.round(clamp(y, 0, 1) * 255);
    }
    return lut;
  }

  function hslToRgbUnit(hDeg, sUnit) {
    const h = ((hDeg % 360) + 360) % 360;
    const c = sUnit;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    let r = 0, g = 0, b = 0;
    if (h < 60)      { r = c; g = x; }
    else if (h < 120){ r = x; g = c; }
    else if (h < 180){ g = c; b = x; }
    else if (h < 240){ g = x; b = c; }
    else if (h < 300){ r = x; b = c; }
    else             { r = c; b = x; }
    const avg = (r + g + b) / 3;
    return [r - avg, g - avg, b - avg];
  }

  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) * 0.5;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
  }

  function hslToRgb(h, s, l) {
    if (s <= 0) return [l, l, l];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hk = (((h % 360) + 360) % 360) / 360;
    const tc = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [tc(hk + 1 / 3), tc(hk), tc(hk - 1 / 3)];
  }

  function hasActiveHsl(hsl) {
    if (!hsl) return false;
    for (let i = 0; i < HSL_CHANNELS.length; i++) {
      const ch = hsl[HSL_CHANNELS[i].id];
      if (ch && (ch.h !== 0 || ch.s !== 0 || ch.l !== 0)) return true;
    }
    return false;
  }

  function hasActiveGrading(g) {
    if (!g) return false;
    const keys = ['shadows', 'midtones', 'highlights', 'global'];
    for (let i = 0; i < keys.length; i++) {
      const w = g[keys[i]];
      if (w && (w.s > 0 || w.l !== 0)) return true;
    }
    return false;
  }

  // Build effective state combining selected Profile + user adjustments
  function resolveEffectiveState(st) {
    const prof = PROFILES.find((p) => p.id === st.profile);
    if (!prof || !prof.adj || Object.keys(prof.adj).length === 0) return st;
    const eff = cloneState(st);
    const a = prof.adj;
    ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'vibrance', 'saturation', 'clarity', 'vignette', 'grain', 'glow'].forEach((k) => {
      if (typeof a[k] === 'number') eff[k] = (eff[k] || 0) + a[k];
    });
    if (a.bw) eff.bw = 1;
    if (a.grading) {
      Object.keys(a.grading).forEach((w) => {
        if (eff.grading[w].s === 0 && a.grading[w].s > 0) {
          eff.grading[w] = Object.assign({}, a.grading[w]);
        }
      });
    }
    return eff;
  }

  // Render source image with crop/straighten/rotate/flip onto target canvas
  function drawGeometryToCanvas(img, canvas, st, maxDim, blendOriginal, showOriginal) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const rot = ((st.rotate90 || 0) % 360 + 360) % 360;
    const swap = rot === 90 || rot === 270;
    const baseW = swap ? ih : iw;
    const baseH = swap ? iw : ih;

    const crop = st.crop || { x: 0, y: 0, w: 1, h: 1 };
    let outW = Math.max(1, Math.round(baseW * crop.w));
    let outH = Math.max(1, Math.round(baseH * crop.h));
    if (maxDim && Math.max(outW, outH) > maxDim) {
      const sc = maxDim / Math.max(outW, outH);
      outW = Math.max(1, Math.round(outW * sc));
      outH = Math.max(1, Math.round(outH * sc));
    }

    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, outW, outH);

    // Scale factor from full baseW/H to cropped canvas
    const sx = outW / (baseW * crop.w);
    const sy = outH / (baseH * crop.h);
    const cxCrop = (crop.x + crop.w * 0.5) * baseW;
    const cyCrop = (crop.y + crop.h * 0.5) * baseH;

    ctx.translate(outW * 0.5, outH * 0.5);
    ctx.scale(sx, sy);
    ctx.translate(baseW * 0.5 - cxCrop, baseH * 0.5 - cyCrop);

    // Straighten angle auto-zoom so no black corners appear
    const angleDeg = st.straighten || 0;
    if (Math.abs(angleDeg) > 0.01) {
      const rad = (angleDeg * Math.PI) / 180;
      const cos = Math.abs(Math.cos(rad));
      const sin = Math.abs(Math.sin(rad));
      const zoom = Math.max(
        (baseW * cos + baseH * sin) / baseW,
        (baseW * sin + baseH * cos) / baseH
      );
      ctx.scale(zoom, zoom);
      ctx.rotate(rad);
    }

    if (st.flipH) ctx.scale(-1, 1);
    if (st.flipV) ctx.scale(1, -1);
    if (rot) ctx.rotate((rot * Math.PI) / 180);

    // Batch F: style-intensity blend. Base is the styled image; the true
    // original is composited over it at (100 - styleBlend)% alpha, cover-fit
    // to the styled frame. showOriginal draws the true original only, so
    // press-and-hold compare never shows a blended frame.
    const drawCover = (src) => {
      const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
      if (!sw || !sh) return;
      const sc = Math.max(iw / sw, ih / sh);
      ctx.drawImage(src, -sw * sc * 0.5, -sh * sc * 0.5, sw * sc, sh * sc);
    };
    if (showOriginal && blendOriginal) {
      drawCover(blendOriginal);
    } else {
      ctx.drawImage(img, -iw * 0.5, -ih * 0.5, iw, ih);
      const blend = st.styleBlend == null ? 100 : clamp(st.styleBlend, 0, 100);
      if (blendOriginal && blend < 100) {
        ctx.globalAlpha = 1 - blend / 100;
        drawCover(blendOriginal);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();

    // Batch J: Perspective Tilt (Vertical / Horizontal keystone correction with auto-zoom)
    const pv = clamp(Number(st.perspV) || 0, -45, 45);
    const ph = clamp(Number(st.perspH) || 0, -45, 45);
    // Batch J fix: press-and-hold / Before pane must show the true original,
    // so perspective tilt never applies when showOriginal is true.
    if (!showOriginal && (Math.abs(pv) > 0.25 || Math.abs(ph) > 0.25)) {
      const tmp = document.createElement('canvas');
      tmp.width = outW;
      tmp.height = outH;
      tmp.getContext('2d').drawImage(canvas, 0, 0);

      // Vertical keystone via horizontal strips
      if (Math.abs(pv) > 0.25) {
        const kV = (pv / 45) * 0.22;
        const zoomV = 1 / Math.max(0.55, 1 - Math.abs(kV));
        const strips = Math.max(24, Math.min(120, Math.round(outH / 6)));
        const sh = outH / strips;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, outW, outH);
        for (let i = 0; i < strips; i++) {
          const t = (i + 0.5) / strips; // 0 top .. 1 bottom
          const rowScale = (1 + kV * (1 - 2 * t)) * zoomV;
          const dw = outW * rowScale;
          const dx = (outW - dw) * 0.5;
          const sy = i * sh;
          ctx.drawImage(tmp, 0, sy, outW, sh + 0.75, dx, sy, dw, sh + 0.75);
        }
        if (Math.abs(ph) > 0.25) {
          tmp.getContext('2d').clearRect(0, 0, outW, outH);
          tmp.getContext('2d').drawImage(canvas, 0, 0);
        }
      }

      // Horizontal keystone via vertical strips
      if (Math.abs(ph) > 0.25) {
        const kH = (ph / 45) * 0.22;
        const zoomH = 1 / Math.max(0.55, 1 - Math.abs(kH));
        const strips = Math.max(24, Math.min(120, Math.round(outW / 6)));
        const sw = outW / strips;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, outW, outH);
        for (let i = 0; i < strips; i++) {
          const t = (i + 0.5) / strips; // 0 left .. 1 right
          const colScale = (1 + kH * (1 - 2 * t)) * zoomH;
          const dh = outH * colScale;
          const dy = (outH - dh) * 0.5;
          const sx = i * sw;
          ctx.drawImage(tmp, sx, 0, sw + 0.75, outH, sx, dy, sw + 0.75, dh);
        }
      }
    }

    return ctx;
  }

  // Fast 3x3 unsharp mask / detail / noise blend
  function applySpatialPass(imgData, eff) {
    const sharpAmt = (eff.sharpening || 0) / 100;
    const texAmt = (eff.texture || 0) / 100;
    const clarityAmt = (eff.clarity || 0) / 100;
    const noiseAmt = (eff.noiseLum || 0) / 100;
    const colorNoiseAmt = (eff.colorNoise || 0) / 100;
    const caFix = !!eff.opticCA;

    // Batch J: wire sharpRadius, sharpDetail, noiseDetail, noiseContrast, colorNoiseDetail, colorNoiseSmooth
    const sharpRadius = clamp(Math.round(eff.sharpRadius != null ? eff.sharpRadius : 1), 1, 3);
    const sharpDetailK = 0.65 + (clamp(eff.sharpDetail != null ? eff.sharpDetail : 25, 0, 100) / 100) * 0.75;
    const totalDetail = sharpAmt * 0.95 * sharpDetailK + texAmt * 0.55 + clarityAmt * 0.45;
    if (Math.abs(totalDetail) < 0.02 && noiseAmt < 0.02 && colorNoiseAmt < 0.02 && !caFix) return;

    const w = imgData.width, h = imgData.height;
    const src = new Uint8ClampedArray(imgData.data);
    const dst = imgData.data;
    const maskThresh = ((eff.sharpMasking || 0) / 100) * 36;
    const noiseDetailNorm = clamp((eff.noiseDetail != null ? eff.noiseDetail : 50) / 100, 0, 1);
    const noiseEdgeLimit = 24 + (1 - noiseDetailNorm) * 68;
    const noiseContrastGain = clamp((eff.noiseContrast != null ? eff.noiseContrast : 0) / 100, 0, 1) * 0.35;
    const cNoiseDetailNorm = clamp((eff.colorNoiseDetail != null ? eff.colorNoiseDetail : 50) / 100, 0, 1);
    const cNoiseEdgeLimit = 35 + (1 - cNoiseDetailNorm) * 110;
    const cNoiseSmoothScale = 0.45 + clamp((eff.colorNoiseSmooth != null ? eff.colorNoiseSmooth : 50) / 100, 0, 1) * 0.5;
    const resScale = clamp(Math.max(w, h) / 760, 1, 4);
    const step = sharpAmt >= 0.02 ? clamp(Math.round(sharpRadius * resScale), 1, 8) : 1;

    for (let y = step; y < h - step; y++) {
      const row = y * w;
      for (let x = step; x < w - step; x++) {
        const i = (row + x) * 4;
        const up = ((y - step) * w + x) * 4;
        const dn = ((y + step) * w + x) * 4;
        const lt = (row + x - step) * 4;
        const rt = (row + x + step) * 4;

        let r = src[i], g = src[i + 1], b = src[i + 2];
        const avgR = (src[up] + src[dn] + src[lt] + src[rt]) * 0.25;
        const avgG = (src[up + 1] + src[dn + 1] + src[lt + 1] + src[rt + 1]) * 0.25;
        const avgB = (src[up + 2] + src[dn + 2] + src[lt + 2] + src[rt + 2]) * 0.25;

        if (Math.abs(totalDetail) >= 0.02) {
          const edge = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);
          if (edge >= maskThresh || totalDetail < 0) {
            r = r + (r - avgR) * totalDetail;
            g = g + (g - avgG) * totalDetail;
            b = b + (b - avgB) * totalDetail;
          }
        }

        if (noiseAmt >= 0.02) {
          const diff = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);
          if (diff < noiseEdgeLimit) {
            const k = noiseAmt * 0.68 * (1 - diff / noiseEdgeLimit);
            r = r * (1 - k) + avgR * k;
            g = g * (1 - k) + avgG * k;
            b = b * (1 - k) + avgB * k;
          }
          if (noiseContrastGain > 0.01) {
            r = r + (r - avgR) * noiseContrastGain;
            g = g + (g - avgG) * noiseContrastGain;
            b = b + (b - avgB) * noiseContrastGain;
          }
        }

        if (colorNoiseAmt >= 0.02 || caFix) {
          const cDiff = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);
          const edgeAtten = cDiff < cNoiseEdgeLimit ? (1 - 0.5 * (cDiff / cNoiseEdgeLimit)) : 0.25;
          const k = Math.max(colorNoiseAmt * cNoiseSmoothScale * edgeAtten, caFix ? 0.35 : 0);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const avgLum = 0.299 * avgR + 0.587 * avgG + 0.114 * avgB;
          const nr = avgR + (lum - avgLum);
          const ng = avgG + (lum - avgLum);
          const nb = avgB + (lum - avgLum);
          r = r * (1 - k) + nr * k;
          g = g * (1 - k) + ng * k;
          b = b * (1 - k) + nb * k;
        }

        dst[i]     = clamp(r, 0, 255);
        dst[i + 1] = clamp(g, 0, 255);
        dst[i + 2] = clamp(b, 0, 255);
      }
    }
  }

  // =========================================================================
  // Batch L: WebGL2 GPU Tone/Color Shader Fast-Path (auto-fallback to 2D CPU)
  // =========================================================================
  let _glState = null;
  let _glDisabled = false;

  const _GL_VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

  const _GL_FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_expMul;
uniform float u_contrastF;
uniform float u_dehaze;
uniform float u_hi;
uniform float u_sh;
uniform float u_wh;
uniform float u_bl;
uniform vec3 u_wbShift;
uniform float u_satMul;
uniform float u_vibAmt;
uniform float u_isBW;
uniform float u_vig;
uniform float u_vigMid;
uniform float u_vigFeather;
in vec2 v_uv;
out vec4 fragColor;

void main() {
  vec4 smp = texture(u_tex, v_uv);
  vec3 c = smp.rgb * 255.0;
  // CPU-parity order/formulas (renderToCanvas): WB, exposure, dehaze,
  // tone 68/58, contrast, vibrance, saturation, vignette.
  c += u_wbShift;
  c *= u_expMul;
  if (u_dehaze != 0.0) {
    float dFactor = 1.0 + u_dehaze * 0.35;
    c = (c - 128.0) * dFactor + 128.0 - vec3(u_dehaze * 18.0);
  }
  float clum = clamp((0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255.0, 0.0, 1.0);
  float shW = (1.0 - clum) * (1.0 - clum);
  float hiW = clum * clum;
  float blW = pow(1.0 - clum, 4.0);
  float whW = pow(clum, 4.0);
  c += vec3((u_sh * shW * 68.0) + (u_hi * hiW * 68.0) + (u_bl * blW * 58.0) + (u_wh * whW * 58.0));
  c = (c - 128.0) * u_contrastF + 128.0;
  if (u_isBW > 0.5) {
    c = vec3(0.299 * c.r + 0.587 * c.g + 0.114 * c.b);
  } else {
    if (u_vibAmt != 0.0) {
      float mx = max(c.r, max(c.g, c.b));
      float av = (c.r + c.g + c.b) / 3.0;
      float amt = ((abs(mx - av) * 2.0) / 255.0) * (-u_vibAmt);
      float k = u_vibAmt + amt * 0.5;
      c += (c - vec3(av)) * k * 0.7;
    }
    float lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    c = vec3(lum) + (c - vec3(lum)) * u_satMul;
  }
  if (abs(u_vig) > 0.01) {
    vec2 d = (v_uv - 0.5) * 2.0;
    float dist = length(d) / 1.4142;
    float edge = clamp((dist - u_vigMid * 0.7) / u_vigFeather, 0.0, 1.0);
    float vMask = edge * edge * u_vig;
    if (vMask < 0.0) {
      c *= (1.0 + vMask * 0.92);
    } else {
      c += (vec3(255.0) - c) * vMask * 0.8;
    }
  }
  fragColor = vec4(clamp(c / 255.0, 0.0, 1.0), smp.a);
}
`;

  function _initWebGL2() {
    if (_glDisabled || typeof document === 'undefined') return null;
    if (_glState) return _glState;
    try {
      const cv = document.createElement('canvas');
      const gl = cv.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
      if (!gl) { _glDisabled = true; return null; }
      cv.addEventListener('webglcontextlost', (e) => {
        if (e && e.preventDefault) e.preventDefault();
        _glState = null;
        _glDisabled = true;
      }, false);
      cv.addEventListener('webglcontextrestored', () => {
        _glState = null;
        _glDisabled = false;
      }, false);

      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };
      const vs = compile(gl.VERTEX_SHADER, _GL_VS);
      const fs = compile(gl.FRAGMENT_SHADER, _GL_FS);
      if (!vs || !fs) { _glDisabled = true; return null; }
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { _glDisabled = true; return null; }

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const locPos = gl.getAttribLocation(prog, 'a_pos');
      gl.enableVertexAttribArray(locPos);
      gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      const u = {};
      ['u_tex', 'u_expMul', 'u_contrastF', 'u_dehaze', 'u_hi', 'u_sh', 'u_wh', 'u_bl', 'u_wbShift', 'u_satMul', 'u_vibAmt', 'u_isBW', 'u_vig', 'u_vigMid', 'u_vigFeather'].forEach((k) => {
        u[k] = gl.getUniformLocation(prog, k);
      });
      _glState = { cv, gl, prog, tex, u };
      return _glState;
    } catch (_) {
      _glDisabled = true;
      return null;
    }
  }

  function _isCurveIdentity(pts) {
    if (!Array.isArray(pts) || pts.length < 2) return true;
    for (let i = 0; i < pts.length; i++) {
      if (Math.abs((pts[i][0] || 0) - (pts[i][1] || 0)) > 0.005) return false;
    }
    return true;
  }

  function _hasActiveCurves(curves) {
    if (!curves) return false;
    return !_isCurveIdentity(curves.rgb) || !_isCurveIdentity(curves.r) || !_isCurveIdentity(curves.g) || !_isCurveIdentity(curves.b);
  }

  function _canUseWebGL2FastPath(eff, state) {
    if (_glDisabled || typeof document === 'undefined') return false;
    if (state && state.lutId) return false;
    if (_hasActiveCurves(eff.curves)) return false;
    if (hasActiveGrading(eff.grading)) return false;
    if (hasActiveHsl(eff.hsl)) return false;
    if ((eff.grain || 0) !== 0) return false;
    if (eff.opticLens || eff.opticCA) return false;
    if ((eff.sharpening || 0) !== 0 || (eff.texture || 0) !== 0 || (eff.clarity || 0) !== 0) return false;
    if ((eff.noiseLum || 0) !== 0 || (eff.colorNoise || 0) !== 0) return false;
    return true;
  }

  function _tryWebGL2ColorPass(canvas, eff) {
    const gs = _initWebGL2();
    if (!gs) return false;
    try {
      const { cv, gl, prog, tex, u } = gs;
      const w = canvas.width, h = canvas.height;
      if (!w || !h) return false;
      if (w * h < 16384) return false; // tiny canvas: CPU cheaper than upload/readback
      if (gl.isContextLost && gl.isContextLost()) { _glDisabled = true; return false; }
      const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
      if (maxTex && (w > maxTex || h > maxTex)) return false; // CPU fallback, GPU stays enabled
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.uniform1i(u.u_tex, 0);

      const expMul = Math.pow(2, (eff.exposure || 0) * 0.85);
      const contrastF = 1 + (eff.contrast || 0) / 100;
      const dehaze = (eff.dehaze || 0) / 100;
      const hdrBoost = eff.hdr ? 0.22 : 0;
      const hi = (eff.highlights || 0) / 100 - hdrBoost * 0.5;
      const sh = (eff.shadows || 0) / 100 + hdrBoost * 0.8;
      const wh = (eff.whites || 0) / 100;
      const bl = (eff.blacks || 0) / 100;
      const tempR = (eff.temp || 0) * 0.42;
      const tempB = -(eff.temp || 0) * 0.42;
      const tintG = -(eff.tint || 0) * 0.34;
      const tintRB = (eff.tint || 0) * 0.17;
      const satMul = 1 + (eff.saturation || 0) / 100;
      const vibAmt = (eff.vibrance || 0) / 100;
      const vig = (eff.vignette || 0) / 100;
      const vigMid = 0.25 + ((eff.vigMidpoint != null ? eff.vigMidpoint : 50) / 100) * 0.55;
      const vigFeather = Math.max(0.12, ((eff.vigFeather != null ? eff.vigFeather : 50) / 100) * 0.85);

      gl.uniform1f(u.u_expMul, expMul);
      gl.uniform1f(u.u_contrastF, contrastF);
      gl.uniform1f(u.u_dehaze, dehaze);
      gl.uniform1f(u.u_hi, hi);
      gl.uniform1f(u.u_sh, sh);
      gl.uniform1f(u.u_wh, wh);
      gl.uniform1f(u.u_bl, bl);
      gl.uniform3f(u.u_wbShift, tempR + tintRB, tintG, tempB + tintRB);
      gl.uniform1f(u.u_satMul, satMul);
      gl.uniform1f(u.u_vibAmt, vibAmt);
      gl.uniform1f(u.u_isBW, eff.bw ? 1.0 : 0.0);
      gl.uniform1f(u.u_vig, vig);
      gl.uniform1f(u.u_vigMid, vigMid);
      gl.uniform1f(u.u_vigFeather, vigFeather);

      if (gl.getError() !== gl.NO_ERROR) return false; // canvas untouched -> CPU fallback
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if ((gl.isContextLost && gl.isContextLost()) || gl.getError() !== gl.NO_ERROR) {
        if (gl.isContextLost && gl.isContextLost()) _glDisabled = true;
        return false; // same-frame CPU fallback; canvas not yet cleared
      }
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(cv, 0, 0, w, h);
      return true;
    } catch (_) {
      return false;
    }
  }

  function isWebGL2Ready() {
    return Boolean(_initWebGL2());
  }

  // Main render function
  function renderToCanvas(img, canvas, state, opts) {
    if (!img || !canvas) return;
    const options = opts || {};
    const maxDim = options.maxDim || 760;
    const showOriginal = !!options.showOriginal;

    const ctx = drawGeometryToCanvas(img, canvas, state, maxDim, options.blendOriginal || null, showOriginal);
    if (showOriginal) return;

    const eff = resolveEffectiveState(state);
    const w = canvas.width, h = canvas.height;
    const usedGpu = _canUseWebGL2FastPath(eff, state) && _tryWebGL2ColorPass(canvas, eff);
    if (!usedGpu) {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // Precompute tone params
    const expMul = Math.pow(2, (eff.exposure || 0) * 0.85);
    const contrastF = 1 + (eff.contrast || 0) / 100;
    const dehaze = (eff.dehaze || 0) / 100;
    const hdrBoost = eff.hdr ? 0.22 : 0;
    const hi = (eff.highlights || 0) / 100 - hdrBoost * 0.5;
    const sh = (eff.shadows || 0) / 100 + hdrBoost * 0.8;
    const wh = (eff.whites || 0) / 100;
    const bl = (eff.blacks || 0) / 100;

    const tempR = (eff.temp || 0) * 0.42;
    const tempB = -(eff.temp || 0) * 0.42;
    const tintG = -(eff.tint || 0) * 0.34;
    const tintRB = (eff.tint || 0) * 0.17;

    const satMul = 1 + (eff.saturation || 0) / 100;
    const vibAmt = (eff.vibrance || 0) / 100;
    const isBW = !!eff.bw;

    // Curve LUTs
    const lutRGB = buildCurveLUT(eff.curves && eff.curves.rgb);
    const lutR = buildCurveLUT(eff.curves && eff.curves.r);
    const lutG = buildCurveLUT(eff.curves && eff.curves.g);
    const lutB = buildCurveLUT(eff.curves && eff.curves.b);

    // Color grading RGB tint vectors
    const useGrading = hasActiveGrading(eff.grading);
    const gSh = useGrading ? hslToRgbUnit(eff.grading.shadows.h, (eff.grading.shadows.s || 0) / 100) : [0, 0, 0];
    const gMi = useGrading ? hslToRgbUnit(eff.grading.midtones.h, (eff.grading.midtones.s || 0) / 100) : [0, 0, 0];
    const gHi = useGrading ? hslToRgbUnit(eff.grading.highlights.h, (eff.grading.highlights.s || 0) / 100) : [0, 0, 0];
    const gGl = useGrading ? hslToRgbUnit(eff.grading.global.h, (eff.grading.global.s || 0) / 100) : [0, 0, 0];
    const gShL = useGrading ? (eff.grading.shadows.l || 0) * 0.45 : 0;
    const gMiL = useGrading ? (eff.grading.midtones.l || 0) * 0.45 : 0;
    const gHiL = useGrading ? (eff.grading.highlights.l || 0) * 0.45 : 0;
    const gGlL = useGrading ? (eff.grading.global.l || 0) * 0.45 : 0;

    const useHsl = !isBW && hasActiveHsl(eff.hsl);
    const vigAmt = ((eff.vignette || 0) / 100) + (eff.opticLens ? 0.14 : 0);
    const vigMid = 0.25 + ((eff.vigMidpoint != null ? eff.vigMidpoint : 50) / 100) * 0.55;
    const vigFea = Math.max(0.12, ((eff.vigFeather != null ? eff.vigFeather : 50) / 100) * 0.85);
    const grainAmt = (eff.grain || 0) / 100;
    const grainScale = 1 + ((eff.grainSize != null ? eff.grainSize : 25) / 100) * 2.2;
    const grainRough = 0.55 + ((eff.grainRoughness != null ? eff.grainRoughness : 50) / 100) * 0.9;

    const cx = w * 0.5, cy = h * 0.5;
    const maxDist = Math.sqrt(cx * cx + cy * cy) || 1;
    let seed = 1337;

    for (let y = 0; y < h; y++) {
      const dy = (y - cy) / cy;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        let r = data[i];
        let g = data[i + 1];
        let b = data[i + 2];

        // 1. White balance (Temp & Tint)
        if (tempR !== 0 || tintG !== 0) {
          r += tempR + tintRB;
          g += tintG;
          b += tempB + tintRB;
        }

        // 2. Exposure
        if (expMul !== 1) {
          r *= expMul; g *= expMul; b *= expMul;
        }

        // 3. Dehaze (dark channel lift/crush + contrast)
        if (dehaze !== 0) {
          const dFactor = 1 + dehaze * 0.35;
          r = (r - 128) * dFactor + 128 - dehaze * 18;
          g = (g - 128) * dFactor + 128 - dehaze * 18;
          b = (b - 128) * dFactor + 128 - dehaze * 18;
        }

        // 4. Highlights, Shadows, Whites, Blacks
        const lum0 = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const clum = clamp(lum0, 0, 1);
        if (hi !== 0 || sh !== 0 || wh !== 0 || bl !== 0) {
          const shW = (1 - clum) * (1 - clum);
          const hiW = clum * clum;
          const blW = Math.pow(1 - clum, 4);
          const whW = Math.pow(clum, 4);
          const delta = (sh * shW * 68) + (hi * hiW * 68) + (bl * blW * 58) + (wh * whW * 58);
          r += delta; g += delta; b += delta;
        }

        // 5. Contrast
        if (contrastF !== 1) {
          r = (r - 128) * contrastF + 128;
          g = (g - 128) * contrastF + 128;
          b = (b - 128) * contrastF + 128;
        }

        // 6. Tone Curves (RGB + individual channels)
        r = lutR[lutRGB[clamp(Math.round(r), 0, 255)]];
        g = lutG[lutRGB[clamp(Math.round(g), 0, 255)]];
        b = lutB[lutRGB[clamp(Math.round(b), 0, 255)]];

        // 7. Color Grading (Shadows / Midtones / Highlights / Global)
        if (useGrading) {
          const l1 = clamp((0.299 * r + 0.587 * g + 0.114 * b) / 255, 0, 1);
          const wS = Math.max(0, 1 - l1 * 2);
          const wH = Math.max(0, l1 * 2 - 1);
          const wM = 1 - Math.abs(l1 - 0.5) * 2;
          const strength = 78;
          r += (gSh[0] * wS + gMi[0] * wM + gHi[0] * wH + gGl[0]) * strength + gShL * wS + gMiL * wM + gHiL * wH + gGlL;
          g += (gSh[1] * wS + gMi[1] * wM + gHi[1] * wH + gGl[1]) * strength + gShL * wS + gMiL * wM + gHiL * wH + gGlL;
          b += (gSh[2] * wS + gMi[2] * wM + gHi[2] * wH + gGl[2]) * strength + gShL * wS + gMiL * wM + gHiL * wH + gGlL;
        }

        // 8. 8-Color Mix HSL
        if (useHsl) {
          const rn = clamp(r, 0, 255) / 255;
          const gn = clamp(g, 0, 255) / 255;
          const bn = clamp(b, 0, 255) / 255;
          const hslv = rgbToHsl(rn, gn, bn);
          if (hslv[1] > 0.03) {
            let dh = 0, ds = 0, dl = 0;
            for (let c = 0; c < HSL_CHANNELS.length; c++) {
              const def = HSL_CHANNELS[c];
              const adj = eff.hsl[def.id];
              if (!adj || (adj.h === 0 && adj.s === 0 && adj.l === 0)) continue;
              let dist = Math.abs(hslv[0] - def.center);
              if (dist > 180) dist = 360 - dist;
              if (dist < def.width) {
                const wt = 1 - dist / def.width;
                dh += (adj.h / 100) * 36 * wt;
                ds += (adj.s / 100) * 0.65 * wt;
                dl += (adj.l / 100) * 0.35 * wt;
              }
            }
            if (dh !== 0 || ds !== 0 || dl !== 0) {
              const rgbOut = hslToRgb(hslv[0] + dh, clamp(hslv[1] + ds, 0, 1), clamp(hslv[2] + dl, 0, 1));
              r = rgbOut[0] * 255;
              g = rgbOut[1] * 255;
              b = rgbOut[2] * 255;
            }
          }
        }

        // 9. B&W / Vibrance / Saturation
        if (isBW) {
          const gray = 0.299 * r + 0.587 * g + 0.114 * b;
          r = g = b = gray;
        } else {
          if (vibAmt !== 0) {
            const mx = Math.max(r, g, b);
            const av = (r + g + b) / 3;
            const amt = ((Math.abs(mx - av) * 2) / 255) * (-vibAmt);
            const k = vibAmt + amt * 0.5;
            r += (r - av) * k * 0.7;
            g += (g - av) * k * 0.7;
            b += (b - av) * k * 0.7;
          }
          if (satMul !== 1) {
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            r = lum + (r - lum) * satMul;
            g = lum + (g - lum) * satMul;
            b = lum + (b - lum) * satMul;
          }
        }

        // 10. Vignette
        if (Math.abs(vigAmt) > 0.01) {
          const dx = (x - cx) / cx;
          const dist = Math.sqrt(dx * dx + dy * dy) / 1.4142;
          const edge = clamp((dist - vigMid * 0.7) / vigFea, 0, 1);
          const vMask = edge * edge * vigAmt;
          if (vMask < 0) {
            const mult = 1 + vMask * 0.92;
            r *= mult; g *= mult; b *= mult;
          } else {
            r += (255 - r) * vMask * 0.8;
            g += (255 - g) * vMask * 0.8;
            b += (255 - b) * vMask * 0.8;
          }
        }

        // 11. Film Grain (2D resolution-independent hash clumps)
        if (grainAmt > 0.01) {
          const gCell = Math.max(1, grainScale * (Math.min(w, h) / 760));
          const gx = (x / gCell) | 0;
          const gy = (y / gCell) | 0;
          let gh = (gx * 374761393 + gy * 668265263 + 1337) >>> 0;
          gh = Math.imul(gh ^ (gh >>> 13), 1274126177) >>> 0;
          const n = (((gh ^ (gh >>> 16)) >>> 0) / 4294967295 - 0.5) * 68 * grainAmt * grainRough;
          r += n; g += n; b += n;
        }

        data[i]     = clamp(r, 0, 255);
        data[i + 1] = clamp(g, 0, 255);
        data[i + 2] = clamp(b, 0, 255);
      }
    }

    // Spatial pass (Sharpening, Texture, Clarity, Noise, Color Noise, CA)
    applySpatialPass(imgData, eff);
    if (state && state.lutId) {
      const activeLut = getLut(state.lutId);
      if (activeLut) applyCubeLutToImageData(imgData, activeLut, state.lutIntensity);
    }
    ctx.putImageData(imgData, 0, 0);
    }

    // 12. Glow (Bloom / Diffusion / Halation / Motion / Streak)
    if ((eff.glow || 0) > 0.5) {
      const glowCanvas = document.createElement('canvas');
      glowCanvas.width = w;
      glowCanvas.height = h;
      const gctx = glowCanvas.getContext('2d');
      const spreadPx = Math.max(2, ((eff.glowSpread != null ? eff.glowSpread : 50) / 100) * (Math.min(w, h) * 0.045));
      const rangeNorm = clamp((eff.glowRange != null ? eff.glowRange : 50) / 100, 0, 1);
      const rangeBright = (0.85 + rangeNorm * 0.45).toFixed(2);
      const rangeContrast = (1.45 - rangeNorm * 0.55).toFixed(2);
      const style = eff.glowStyle || 'Bloom';
      gctx.save();
      const warm = (eff.glowWarmth || 0) / 100;
      const warmFilter = warm > 0.02
        ? ` sepia(${(warm * 0.48).toFixed(2)}) saturate(${(1 + warm * 0.35).toFixed(2)})`
        : (warm < -0.02 ? ` sepia(${(-warm * 0.35).toFixed(2)}) hue-rotate(${(185 + warm * 20).toFixed(0)}deg) saturate(${(1 - warm * 0.4).toFixed(2)})` : '');
      if (style === 'Halation') {
        gctx.filter = `blur(${spreadPx.toFixed(1)}px) brightness(${rangeBright}) contrast(${rangeContrast}) saturate(1.8) sepia(0.55) hue-rotate(-28deg)${warmFilter}`;
      } else if (style === 'Diffusion') {
        gctx.filter = `blur(${(spreadPx * 1.4).toFixed(1)}px) brightness(${rangeBright}) contrast(${rangeContrast})${warmFilter}`;
      } else if (style === 'Streak') {
        gctx.translate(w * 0.5, h * 0.5);
        gctx.scale(1.06, 0.99);
        gctx.translate(-w * 0.5, -h * 0.5);
        gctx.filter = `blur(${(spreadPx * 1.2).toFixed(1)}px) brightness(${rangeBright}) contrast(${rangeContrast})${warmFilter}`;
      } else if (style === 'Motion') {
        gctx.translate(spreadPx * 0.35, 0);
        gctx.filter = `blur(${(spreadPx * 0.9).toFixed(1)}px) brightness(${rangeBright})${warmFilter}`;
      } else {
        gctx.filter = `blur(${spreadPx.toFixed(1)}px) brightness(${rangeBright}) contrast(${rangeContrast})${warmFilter}`;
      }
      gctx.drawImage(canvas, 0, 0);
      gctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = style === 'Diffusion' ? 'lighten' : 'screen';
      ctx.globalAlpha = clamp((eff.glow / 100) * 0.72, 0, 0.78);
      ctx.drawImage(glowCanvas, 0, 0);
      ctx.restore();
      glowCanvas.width = 0; glowCanvas.height = 0;
    }

    // 13. Depth / Radial Blur
    if ((eff.blur || 0) > 0.5) {
      const blurCanvas = document.createElement('canvas');
      blurCanvas.width = w;
      blurCanvas.height = h;
      const bctx = blurCanvas.getContext('2d');
      const px = ((eff.blur / 100) * (Math.min(w, h) * 0.025)).toFixed(1);
      bctx.filter = `blur(${px}px)`;
      bctx.drawImage(canvas, 0, 0);

      // Mask center sharp, edges blurred
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = w;
      maskCanvas.height = h;
      const mctx = maskCanvas.getContext('2d');
      mctx.drawImage(blurCanvas, 0, 0);
      mctx.globalCompositeOperation = 'destination-out';
      const bf = eff.blurFeather != null ? eff.blurFeather : 50;
      const innerR = Math.min(w, h) * (0.18 + (bf / 100) * 0.14);
      const outerR = Math.max(w, h) * 0.65;
      const grad = mctx.createRadialGradient(w * 0.5, h * 0.46, innerR, w * 0.5, h * 0.46, outerR);
      grad.addColorStop(0, 'rgba(0,0,0,1)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      mctx.fillStyle = grad;
      mctx.fillRect(0, 0, w, h);

      ctx.drawImage(maskCanvas, 0, 0);
      blurCanvas.width = 0; blurCanvas.height = 0;
      maskCanvas.width = 0; maskCanvas.height = 0;
    }
    // 14. Phase 2 Multi-Mask & Smart Auto-Masking (Radial, Linear, Brush, AI Subject/Sky/Background)
    const maskList = (state && Array.isArray(state.masks) && state.masks.length)
      ? state.masks
      : (state && state.mask ? [state.mask] : []);

    for (let mi = 0; mi < maskList.length; mi++) {
      const m = maskList[mi];
      if (!m || !m.enabled) continue;

      const mCanvas = document.createElement('canvas');
      mCanvas.width = w;
      mCanvas.height = h;
      const mctx = mCanvas.getContext('2d');
      const featherFrac = clamp((m.feather != null ? m.feather : 50) / 100, 0.05, 0.98);
      const opacityFrac = clamp((m.opacity != null ? m.opacity : 100) / 100, 0, 1);

      if (['subject', 'sky', 'background', 'skin', 'hair', 'clothes'].indexOf(m.type) >= 0 && m.alphaData) {
        const cached = _alphaMaskCache.get(m.alphaData);
        if (cached) {
          mctx.drawImage(cached, 0, 0, w, h);
        } else {
          preloadMaskAlpha(m.alphaData, opts && opts.onAsyncReady);
          mCanvas.width = 0; mCanvas.height = 0;
          continue;
        }
      } else if (m.type === 'linear') {
        const gx1 = (m.x1 != null ? m.x1 : 0.5) * w;
        const gy1 = (m.y1 != null ? m.y1 : 0.0) * h;
        const gx2 = (m.x2 != null ? m.x2 : 0.5) * w;
        const gy2 = (m.y2 != null ? m.y2 : 0.65) * h;
        const g = mctx.createLinearGradient(gx1, gy1, gx2, gy2);
        const midStop = clamp(1 - featherFrac, 0.02, 0.95);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(midStop, 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        mctx.fillStyle = g;
        mctx.fillRect(0, 0, w, h);
      } else if (m.type === 'radial') {
        const cx = (m.cx != null ? m.cx : 0.5) * w;
        const cy = (m.cy != null ? m.cy : 0.5) * h;
        const rxPx = Math.max(12, Math.min(w, h) * (m.rx != null ? m.rx : 0.34));
        const ryPx = Math.max(12, Math.min(w, h) * (m.ry != null ? m.ry : (m.rx != null ? m.rx : 0.34)));
        const inner = rxPx * clamp(1 - featherFrac * 0.85, 0.02, 0.92);
        mctx.save();
        mctx.translate(cx, cy);
        mctx.scale(1, ryPx / rxPx);
        const g = mctx.createRadialGradient(0, 0, inner, 0, 0, rxPx);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        mctx.fillStyle = g;
        mctx.fillRect(-w, -h, w * 2, h * 2);
        mctx.restore();
      }

      // Apply brush add/erase refinement strokes (works on Brush masks AND AI Auto-Masks!)
      const strokes = m.strokes || [];
      if (strokes.length && ['brush', 'subject', 'sky', 'background', 'skin', 'hair', 'clothes'].indexOf(m.type) >= 0) {
        for (let si = 0; si < strokes.length; si++) {
          const s = strokes[si];
          const sx = s.x * w;
          const sy = s.y * h;
          const sr = Math.max(4, (s.r || 0.06) * Math.min(w, h));
          const inner = sr * clamp(1 - featherFrac * 0.85, 0.05, 0.92);
          mctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
          const g = mctx.createRadialGradient(sx, sy, inner, sx, sy, sr);
          g.addColorStop(0, s.erase ? 'rgba(0,0,0,1.0)' : 'rgba(255,255,255,0.92)');
          g.addColorStop(1, s.erase ? 'rgba(0,0,0,0)' : 'rgba(255,255,255,0)');
          mctx.fillStyle = g;
          mctx.beginPath();
          mctx.arc(sx, sy, sr, 0, Math.PI * 2);
          mctx.fill();
        }
        mctx.globalCompositeOperation = 'source-over';
      }

      if (m.invert) {
        mctx.globalCompositeOperation = 'source-out';
        mctx.fillStyle = '#FFFFFF';
        mctx.fillRect(0, 0, w, h);
        mctx.globalCompositeOperation = 'source-over';
      }

      const adj = m.adj || {};
      const hasAdj = Math.abs(adj.exposure || 0) > 0.01 || Math.abs(adj.contrast || 0) > 0.5 ||
        Math.abs(adj.highlights || 0) > 0.5 || Math.abs(adj.shadows || 0) > 0.5 ||
        Math.abs(adj.temp || 0) > 0.5 || Math.abs(adj.saturation || 0) > 0.5 || Math.abs(adj.clarity || 0) > 0.5;

      if (hasAdj && opacityFrac > 0.005) {
        const adjCanvas = document.createElement('canvas');
        adjCanvas.width = w;
        adjCanvas.height = h;
        const actx = adjCanvas.getContext('2d', { willReadFrequently: true });
        actx.drawImage(canvas, 0, 0);
        const imgD = actx.getImageData(0, 0, w, h);
        const d = imgD.data;
        const expMul = Math.pow(2, adj.exposure || 0);
        const cFac = 1 + (adj.contrast || 0) / 100 + (adj.clarity || 0) / 260;
        const tShift = (adj.temp || 0) * 0.45;
        const satFac = 1 + (adj.saturation || 0) / 100;
        const hlShift = (adj.highlights || 0) * 0.55;
        const shShift = (adj.shadows || 0) * 0.55;
        for (let i = 0; i < d.length; i += 4) {
          let r = d[i] * expMul + tShift;
          let g = d[i + 1] * expMul;
          let b = d[i + 2] * expMul - tShift;
          if (hlShift !== 0 || shShift !== 0) {
            const lum0 = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            const hlW = Math.max(0, (lum0 - 0.5) * 2);
            const shW = Math.max(0, (0.5 - lum0) * 2);
            const delta = hlShift * hlW + shShift * shW;
            r += delta; g += delta; b += delta;
          }
          r = (r - 128) * cFac + 128;
          g = (g - 128) * cFac + 128;
          b = (b - 128) * cFac + 128;
          if (satFac !== 1) {
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            r = lum + (r - lum) * satFac;
            g = lum + (g - lum) * satFac;
            b = lum + (b - lum) * satFac;
          }
          d[i] = clamp(r, 0, 255);
          d[i + 1] = clamp(g, 0, 255);
          d[i + 2] = clamp(b, 0, 255);
        }
        actx.putImageData(imgD, 0, 0);
        actx.globalCompositeOperation = 'destination-in';
        actx.drawImage(mCanvas, 0, 0);
        actx.globalCompositeOperation = 'source-over';
        ctx.save();
        ctx.globalAlpha = opacityFrac;
        ctx.drawImage(adjCanvas, 0, 0);
        ctx.restore();
      }

      // Red overlay preview (never baked into exports)
      if (m.overlay && !(opts && opts.isExport)) {
        const ov = document.createElement('canvas');
        ov.width = w;
        ov.height = h;
        const octx = ov.getContext('2d');
        octx.fillStyle = 'rgba(239, 68, 68, 0.38)';
        octx.fillRect(0, 0, w, h);
        octx.globalCompositeOperation = 'destination-in';
        octx.drawImage(mCanvas, 0, 0);
        ctx.drawImage(ov, 0, 0);
      }
    }

    // 15. Batch K: Double Exposure Blend Layer
    if (state && state.doubleExp && state.doubleExp.enabled && state.doubleExp.imgId) {
      const ovImg = getOverlayImage(state.doubleExp.imgId);
      if (ovImg) {
        const ow = ovImg.naturalWidth || ovImg.width || 0;
        const oh = ovImg.naturalHeight || ovImg.height || 0;
        if (ow > 0 && oh > 0) {
          const validModes = ['screen', 'multiply', 'overlay', 'lighten', 'soft-light'];
          const mode = validModes.indexOf(state.doubleExp.mode) >= 0 ? state.doubleExp.mode : 'screen';
          const alpha = clamp((state.doubleExp.opacity != null ? state.doubleExp.opacity : 50) / 100, 0, 1);
          const sc = Math.max(w / ow, h / oh);
          const dw = ow * sc, dh = oh * sc;
          ctx.save();
          ctx.globalCompositeOperation = mode;
          ctx.globalAlpha = alpha;
          ctx.drawImage(ovImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
          ctx.restore();
        }
      }
    }

    // 15a. Batch O: Background studio presentation frame (honest: framed
    // product presentation with shadow/relight, not subject cutout).
    if (state && state.bgStudio && state.bgStudio.enabled) {
      try {
        const bs = state.bgStudio;
        const snap = document.createElement('canvas'); snap.width = w; snap.height = h;
        snap.getContext('2d').drawImage(canvas, 0, 0);
        const padF = clamp(Number(bs.pad != null ? bs.pad : 8), 0, 25) / 100;
        const px = Math.round(w * padF), py = Math.round(h * padF);
        ctx.save();
        ctx.fillStyle = /^#[0-9a-fA-F]{6}$/.test(String(bs.color || '')) ? bs.color : '#15161B';
        ctx.fillRect(0, 0, w, h);
        ctx.shadowColor = 'rgba(0,0,0,' + (clamp(Number(bs.shadow != null ? bs.shadow : 50), 0, 100) / 100 * 0.75).toFixed(3) + ')';
        ctx.shadowBlur = Math.round(Math.min(w, h) * 0.045);
        ctx.shadowOffsetY = Math.round(Math.min(w, h) * 0.02);
        ctx.drawImage(snap, px, py, Math.max(1, w - px * 2), Math.max(1, h - py * 2));
        ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
        const rel = clamp(Number(bs.relight || 0), -100, 100);
        if (rel) {
          const gr = ctx.createLinearGradient(0, 0, w, h);
          const a = Math.abs(rel) / 100 * 0.28;
          gr.addColorStop(0, rel > 0 ? 'rgba(255,214,140,' + a + ')' : 'rgba(20,30,60,' + a + ')');
          gr.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
        }
        ctx.restore();
      } catch (_) {}
    }

    // 15b. Batch M: true element layers (never on showOriginal: early return above)
    drawLayers(ctx, state, w, h);

    // 16. Celora Pro Text Studio (v2.1.7) with legacy fallback
    if (!(opts && opts.skipTextOverlays) && state && Array.isArray(state.textOverlays) && state.textOverlays.length) {
      if (global.CeloraTextStudio && typeof global.CeloraTextStudio.renderTextLayers === 'function') {
        global.CeloraTextStudio.renderTextLayers(ctx, w, h, state, opts && opts.animTimeMs != null ? opts.animTimeMs : null, {
          isExport: !!(opts && opts.isExport),
          forceAnimate: !!(opts && opts.forceAnimate),
        });
        return;
      }
      const fontMap = {
        display: '700 {px}px Georgia, "Times New Roman", serif',
        sans: '800 {px}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        mono: '700 {px}px ui-monospace, SFMono-Regular, Menlo, monospace',
        script: 'italic 600 {px}px Georgia, "Palatino Linotype", serif',
        clash: '700 {px}px "Clash Display", Georgia, serif',
        general: '600 {px}px "General Sans", -apple-system, sans-serif',
        jetbrains: '700 {px}px "JetBrains Mono", ui-monospace, monospace',
      };
      const items = state.textOverlays.slice(0, 8);
      for (let ti = 0; ti < items.length; ti++) {
        const t = items[ti];
        const txt = String((t && t.text) || '').trim().slice(0, 120);
        if (!txt) continue;
        const fontPx = Math.max(14, Math.round((clamp(Number(t.size) || 44, 16, 140) / 1000) * Math.min(w, h) * 1.45));
        const tx = clamp(Number(t.x != null ? t.x : 0.5), 0.05, 0.95) * w;
        const ty = clamp(Number(t.y != null ? t.y : 0.84), 0.06, 0.95) * h;
        const tmpl = fontMap[t.font] || fontMap.display;
        ctx.save();
        ctx.font = tmpl.replace('{px}', String(fontPx));
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.globalAlpha = clamp((t.opacity != null ? t.opacity : 100) / 100, 0.1, 1);
        if (t.bgPill) {
          const metrics = ctx.measureText(txt);
          const padX = Math.round(fontPx * 0.55);
          const padY = Math.round(fontPx * 0.30);
          const bw = metrics.width + padX * 2;
          const bh = fontPx + padY * 2;
          ctx.fillStyle = 'rgba(11, 12, 16, 0.72)';
          _roundedPath(ctx, tx - bw * 0.5, ty - bh * 0.5, bw, bh, bh * 0.45);
          ctx.fill();
        }
        if (t.shadow !== false) {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
          ctx.shadowBlur = Math.max(4, Math.round(fontPx * 0.22));
          ctx.shadowOffsetY = Math.max(2, Math.round(fontPx * 0.06));
        }
        ctx.fillStyle = t.color || '#FFFFFF';
        ctx.fillText(txt, tx, ty, w * 0.92);
        ctx.restore();
      }
    }
  }

  // Real histogram-based Auto-Enhance
  function computeAutoAdjustments(img) {
    const c = document.createElement('canvas');
    c.width = 160; c.height = 160;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 160, 160);
    const d = ctx.getImageData(0, 0, 160, 160).data;
    let sumL = 0, darkCount = 0, brightCount = 0, satSum = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      sumL += l;
      if (l < 45) darkCount++;
      if (l > 215) brightCount++;
      satSum += (Math.max(r, g, b) - Math.min(r, g, b));
    }
    const meanL = sumL / n;
    const meanSat = satSum / n;
    const exp = clamp((124 - meanL) / 140, -0.65, 0.75);
    const shadows = darkCount / n > 0.22 ? 26 : 12;
    const highlights = brightCount / n > 0.16 ? -24 : -10;
    const contrast = meanL > 100 && meanL < 155 ? 14 : 8;
    const vibrance = meanSat < 42 ? 22 : 12;
    return {
      exposure: Math.round(exp * 100) / 100,
      contrast,
      highlights,
      shadows,
      whites: 6,
      blacks: -8,
      vibrance,
      clarity: 6,
    };
  }

  // Sample pixel at normalized (nx, ny) for White Balance Eyedropper
  function computeWhiteBalanceFromPoint(canvas, nx, ny) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const sw = Math.min(5, Math.max(1, canvas.width));
    const sh = Math.min(5, Math.max(1, canvas.height));
    const px = clamp(Math.round(nx * canvas.width) - (sw >> 1), 0, Math.max(0, canvas.width - sw));
    const py = clamp(Math.round(ny * canvas.height) - (sh >> 1), 0, Math.max(0, canvas.height - sh));
    const d = ctx.getImageData(px, py, sw, sh).data;
    let r = 0, g = 0, b = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    r /= n; g /= n; b /= n;
    const temp = Math.round(clamp((b - r) * 0.65, -75, 75));
    const tint = Math.round(clamp((g - (r + b) * 0.5) * 0.75, -60, 60));
    return { temp, tint, wbMode: 'Custom' };
  }

  // Batch G: Platform Export Presets & Face-Safe Smart Crop
  const EXPORT_PRESETS = [
    { id: 'orig', label: 'Original', aspect: null, maxDim: null },
    { id: 'ig45', label: 'IG 4:5', aspect: 4 / 5, maxDim: 1350 },
    { id: 'story916', label: 'Story 9:16', aspect: 9 / 16, maxDim: 1920 },
    { id: 'avatar11', label: 'Avatar 1:1', aspect: 1, maxDim: 1080 },
    { id: 'hd169', label: 'HD 16:9', aspect: 16 / 9, maxDim: 1920 },
  ];

  function _normalizeFormat(fmt) {
    if (fmt === 'image/png') return 'image/png';
    if (fmt === 'image/webp') return 'image/webp';
    return 'image/jpeg';
  }

  function _roundedPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  // Lightweight client-side face anchor detection on edited canvas with portrait-safe fallback
  async function detectFaceAnchor(img, state, opts) {
    const fallback = { cx: 0.5, cy: 0.32, detected: false };
    if (!img) return fallback;
    try {
      if (typeof window === 'undefined' || typeof window.FaceDetector !== 'function') return fallback;
      const iw = img.naturalWidth || img.width || 0;
      const ih = img.naturalHeight || img.height || 0;
      if (!iw || !ih) return fallback;
      const probe = document.createElement('canvas');
      if (state) {
        renderToCanvas(img, probe, state, {
          maxDim: 480,
          blendOriginal: opts && opts.blendOriginal ? opts.blendOriginal : null,
        });
      } else {
        const scale = Math.min(1, 480 / Math.max(iw, ih));
        probe.width = Math.max(1, Math.round(iw * scale));
        probe.height = Math.max(1, Math.round(ih * scale));
        probe.getContext('2d').drawImage(img, 0, 0, probe.width, probe.height);
      }
      const pw = probe.width;
      const ph = probe.height;
      if (!pw || !ph) return fallback;

      const detector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 3 });
      const faces = await Promise.race([
        detector.detect(probe),
        new Promise((resolve) => setTimeout(() => resolve([]), 350)),
      ]);
      if (!Array.isArray(faces) || !faces.length) return fallback;

      let best = null;
      let bestArea = -1;
      for (const f of faces) {
        const b = f && f.boundingBox;
        if (!b || !b.width || !b.height) continue;
        const area = b.width * b.height;
        if (area > bestArea) { bestArea = area; best = b; }
      }
      if (!best) return fallback;
      return {
        cx: clamp((best.x + best.width * 0.5) / pw, 0.15, 0.85),
        cy: clamp((best.y + best.height * 0.42) / ph, 0.12, 0.85),
        detected: true,
      };
    } catch (_) {
      return fallback;
    }
  }

  function computeSmartCropRect(srcW, srcH, targetAspect, anchor) {
    if (!targetAspect || targetAspect <= 0 || !srcW || !srcH) {
      return { sx: 0, sy: 0, sw: srcW, sh: srcH };
    }
    const srcAspect = srcW / srcH;
    if (Math.abs(srcAspect - targetAspect) < 0.005) {
      return { sx: 0, sy: 0, sw: srcW, sh: srcH };
    }
    const cx = anchor && anchor.cx != null ? clamp(anchor.cx, 0.1, 0.9) : 0.5;
    const cy = anchor && anchor.cy != null ? clamp(anchor.cy, 0.1, 0.9) : 0.32;
    if (srcAspect > targetAspect) {
      const sw = Math.max(1, Math.round(srcH * targetAspect));
      const sx = Math.round(clamp(cx * srcW - sw * 0.5, 0, Math.max(0, srcW - sw)));
      return { sx, sy: 0, sw, sh: srcH };
    }
    const sh = Math.max(1, Math.round(srcW / targetAspect));
    const sy = Math.round(clamp(cy * srcH - sh * 0.44, 0, Math.max(0, srcH - sh)));
    return { sx: 0, sy, sw: srcW, sh };
  }

  // Export full-res dataURL (with optional face-safe aspect crop & crisp white border)
  function exportImage(img, state, opts) {
    const o = opts || {};
    const format = _normalizeFormat(o.format);
    const quality = o.quality != null ? o.quality : 0.92;
    // Fix-4: maxDim null/0 = Original preset -> source size (8192 canvas-safety cap only), not silent 2048 downscale.
    const srcMax = Math.max(img && (img.naturalWidth || img.width) || 0, img && (img.naturalHeight || img.height) || 0);
    const maxDim = o.maxDim ? o.maxDim : Math.min(8192, srcMax || 2048);
    const addBorder = !!o.addBorder;

    let work = document.createElement('canvas');
    renderToCanvas(img, work, state, { maxDim, isExport: true, blendOriginal: o.blendOriginal || null });

    if (o.aspectRatio && o.aspectRatio > 0) {
      const rect = computeSmartCropRect(work.width, work.height, o.aspectRatio, o.faceAnchor);
      const cropped = document.createElement('canvas');
      cropped.width = rect.sw;
      cropped.height = rect.sh;
      cropped.getContext('2d').drawImage(work, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, rect.sw, rect.sh);
      work.width = 0; work.height = 0;
      work = cropped;
    }

    if (!addBorder) {
      const out = work.toDataURL(format, quality);
      work.width = 0; work.height = 0;
      return out;
    }

    const pad = Math.max(8, Math.round(Math.min(work.width, work.height) * 0.055));
    const framed = document.createElement('canvas');
    framed.width = work.width + pad * 2;
    framed.height = work.height + pad * 2;
    const fctx = framed.getContext('2d');
    fctx.fillStyle = '#FFFFFF';
    fctx.fillRect(0, 0, framed.width, framed.height);
    fctx.drawImage(work, pad, pad);
    work.width = 0; work.height = 0;
    const out = framed.toDataURL(format, quality);
    framed.width = 0; framed.height = 0;
    return out;
  }


  // Batch G: Upgraded Before / After Share Card Exporter (Side-by-Side, Split Wipe, 9:16 Story)
  function exportBeforeAfterCard(img, state, opts) {
    const o = opts || {};
    const format = _normalizeFormat(o.format);
    const quality = o.quality != null ? o.quality : 0.93;
    const maxPane = o.maxDim || 1080;
    const showTag = o.showTag !== false;
    const layout = (o.layout === 'split' || o.layout === 'story') ? o.layout : 'side';
    const brandText = o.isPro ? 'Edited in Celora PRO' : 'Edited in Celora';
    const accentGold = '#F4C95D';

    // Render untouched BEFORE (respecting crop/rotation if set) and edited AFTER
    const baseState = createDefaultState();
    if (state && state.crop) baseState.crop = Object.assign({}, state.crop);
    baseState.rotate90 = (state && state.rotate90) || 0;
    baseState.straighten = (state && state.straighten) || 0;
    baseState.perspV = (state && state.perspV) || 0;
    baseState.perspH = (state && state.perspH) || 0;
    baseState.flipH = !!(state && state.flipH);
    baseState.flipV = !!(state && state.flipV);

    const beforeC = document.createElement('canvas');
    const afterC = document.createElement('canvas');
    renderToCanvas(img, beforeC, baseState, { maxDim: maxPane, blendOriginal: o.blendOriginal || null, showOriginal: !!o.blendOriginal, isExport: true });
    renderToCanvas(img, afterC, state, { maxDim: maxPane, blendOriginal: o.blendOriginal || null, isExport: true });

    const drawPill = (ctx, bx, by, label, isAfter, fontSize, alignRight) => {
      ctx.save();
      ctx.font = '700 ' + fontSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const tw = ctx.measureText(label).width;
      const bpx = Math.round(fontSize * 0.72);
      const bpy = Math.round(fontSize * 0.38);
      const bw = tw + bpx * 2;
      const bh = fontSize + bpy * 2;
      const px = alignRight ? (bx - bw) : bx;
      ctx.fillStyle = isAfter ? 'rgba(11,12,16,0.86)' : 'rgba(11,12,16,0.74)';
      _roundedPath(ctx, px, by, bw, bh, bh / 2);
      ctx.fill();
      ctx.strokeStyle = isAfter ? 'rgba(244,201,93,0.78)' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = isAfter ? '#F4C95D' : '#F7F5EF';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px + bpx, by + bh / 2 + 0.5);
      ctx.restore();
    };

    const drawBackdrop = (ctx, w, h) => {
      const bgGrad = ctx.createLinearGradient(0, 0, w, h);
      bgGrad.addColorStop(0, '#0B0C10');
      bgGrad.addColorStop(1, '#15161B');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);
    };

    const drawFooter = (ctx, w, yCenter, footerH) => {
      if (!showTag) return;
      const fSize = Math.round(Math.max(15, footerH * 0.36));
      ctx.save();
      ctx.font = '600 ' + fSize + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = o.isPro ? accentGold : 'rgba(247,245,239,0.78)';
      ctx.fillText(brandText, w / 2, yCenter);
      ctx.restore();
    };

    const card = document.createElement('canvas');

    if (layout === 'split') {
      const pw = Math.max(1, afterC.width);
      const ph = Math.max(1, afterC.height);
      const pad = Math.round(Math.max(20, Math.min(pw, ph) * 0.035));
      const footerH = showTag ? Math.round(Math.max(46, pad * 1.95)) : 0;
      const r = Math.round(Math.max(12, Math.min(pw, ph) * 0.022));

      card.width = pad * 2 + pw;
      card.height = pad * 2 + ph + footerH;
      const ctx = card.getContext('2d');
      drawBackdrop(ctx, card.width, card.height);

      const x = pad;
      const y = pad;
      const midX = x + Math.round(pw / 2);

      // Left half: BEFORE, Right half: AFTER
      ctx.save();
      _roundedPath(ctx, x, y, pw, ph, r);
      ctx.clip();
      ctx.drawImage(beforeC, x, y, pw, ph);
      ctx.save();
      ctx.beginPath();
      ctx.rect(midX, y, pw - (midX - x), ph);
      ctx.clip();
      ctx.drawImage(afterC, x, y, pw, ph);
      ctx.restore();

      // Gold vertical split line & handle
      ctx.strokeStyle = accentGold;
      ctx.lineWidth = Math.max(2.5, Math.round(pw * 0.003));
      ctx.beginPath();
      ctx.moveTo(midX, y);
      ctx.lineTo(midX, y + ph);
      ctx.stroke();

      const hr = Math.round(Math.max(15, Math.min(pw, ph) * 0.028));
      const cy = y + ph / 2;
      ctx.fillStyle = '#0B0C10';
      ctx.beginPath();
      ctx.arc(midX, cy, hr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = accentGold;
      ctx.lineWidth = Math.max(2, hr * 0.14);
      ctx.stroke();

      ctx.fillStyle = accentGold;
      ctx.font = '700 ' + Math.round(hr * 0.95) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('‹ ›', midX, cy + 0.5);
      ctx.restore();

      // Frame border
      ctx.save();
      ctx.strokeStyle = 'rgba(244,201,93,0.42)';
      ctx.lineWidth = Math.max(1.5, pad * 0.06);
      _roundedPath(ctx, x, y, pw, ph, r);
      ctx.stroke();
      ctx.restore();

      const fontSize = Math.round(Math.max(14, Math.min(pw, ph) * 0.026));
      const inset = Math.round(pad * 0.65);
      drawPill(ctx, x + inset, y + inset, 'BEFORE', false, fontSize, false);
      drawPill(ctx, x + pw - inset, y + inset, 'AFTER', true, fontSize, true);
      drawFooter(ctx, card.width, pad + ph + footerH * 0.58, footerH);
      return card.toDataURL(format, quality);
    }

    if (layout === 'story') {
      const cw = Math.min(1080, Math.max(720, maxPane));
      const ch = Math.round(cw * 16 / 9);
      const pad = Math.round(cw * 0.048);
      const gap = Math.round(cw * 0.028);
      const footerH = showTag ? Math.round(cw * 0.095) : 0;
      const paneW = cw - pad * 2;
      const paneH = Math.max(120, Math.floor((ch - pad * 2 - gap - footerH) / 2));
      const r = Math.round(cw * 0.028);
      const paneAspect = paneW / paneH;

      card.width = cw;
      card.height = ch;
      const ctx = card.getContext('2d');
      drawBackdrop(ctx, cw, ch);

      const drawStoryPane = (srcCanvas, y, label, isAfter) => {
        const crop = computeSmartCropRect(srcCanvas.width, srcCanvas.height, paneAspect, o.faceAnchor);
        ctx.save();
        _roundedPath(ctx, pad, y, paneW, paneH, r);
        ctx.clip();
        ctx.drawImage(srcCanvas, crop.sx, crop.sy, crop.sw, crop.sh, pad, y, paneW, paneH);
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = isAfter ? 'rgba(244,201,93,0.58)' : 'rgba(255,255,255,0.14)';
        ctx.lineWidth = 2;
        _roundedPath(ctx, pad, y, paneW, paneH, r);
        ctx.stroke();
        ctx.restore();

        const fontSize = Math.round(Math.max(18, cw * 0.024));
        const inset = Math.round(pad * 0.55);
        drawPill(ctx, pad + inset, y + inset, label, isAfter, fontSize, false);
      };

      drawStoryPane(beforeC, pad, 'BEFORE', false);
      drawStoryPane(afterC, pad + paneH + gap, 'AFTER', true);
      drawFooter(ctx, cw, pad + paneH * 2 + gap + footerH * 0.6, footerH);
      return card.toDataURL(format, quality);
    }

    // Default: Side-by-Side ('side')
    const pw = Math.max(1, afterC.width);
    const ph = Math.max(1, afterC.height);
    const pad = Math.round(Math.max(20, Math.min(pw, ph) * 0.035));
    const gap = Math.round(Math.max(12, pad * 0.55));
    const footerH = showTag ? Math.round(Math.max(44, pad * 1.9)) : 0;

    card.width = pad * 2 + pw * 2 + gap;
    card.height = pad * 2 + ph + footerH;
    const ctx = card.getContext('2d');
    drawBackdrop(ctx, card.width, card.height);

    const drawPane = (srcCanvas, x, y, label, isAfter) => {
      const r = Math.round(Math.max(10, Math.min(pw, ph) * 0.02));
      ctx.save();
      _roundedPath(ctx, x, y, pw, ph, r);
      ctx.clip();
      ctx.drawImage(srcCanvas, x, y, pw, ph);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = isAfter ? 'rgba(244,201,93,0.55)' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = Math.max(1.5, pad * 0.06);
      _roundedPath(ctx, x, y, pw, ph, r);
      ctx.stroke();
      ctx.restore();

      const fontSize = Math.round(Math.max(14, Math.min(pw, ph) * 0.026));
      drawPill(ctx, x + Math.round(pad * 0.65), y + Math.round(pad * 0.65), label, isAfter, fontSize, false);
    };

    drawPane(beforeC, pad, pad, 'BEFORE', false);
    drawPane(afterC, pad + pw + gap, pad, 'AFTER', true);
    drawFooter(ctx, card.width, pad + ph + footerH * 0.58, footerH);
    return card.toDataURL(format, quality);
  }


  // Drop 2 (C): One-Tap "Match Look" Color & Tone Transfer
  function _analyzeImageStats(img) {
    const c = document.createElement('canvas');
    const size = 96;
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    const n = size * size;
    let sumL = 0, sumL2 = 0, sumR = 0, sumG = 0, sumB = 0, sumSat = 0;
    let shR = 0, shG = 0, shB = 0, shN = 0;
    let hiR = 0, hiG = 0, hiB = 0, hiN = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = mx > 0.001 ? (mx - mn) / mx : 0;
      sumL += l; sumL2 += l * l;
      sumR += r; sumG += g; sumB += b;
      sumSat += sat;
      if (l < 0.34) { shR += r; shG += g; shB += b; shN++; }
      else if (l > 0.66) { hiR += r; hiG += g; hiB += b; hiN++; }
    }
    const meanL = sumL / n;
    const stdL = Math.sqrt(Math.max(0.0001, sumL2 / n - meanL * meanL));
    const meanR = sumR / n, meanG = sumG / n, meanB = sumB / n;
    const meanSat = sumSat / n;
    const rgbToHueSat = (rr, gg, bb) => {
      const mx = Math.max(rr, gg, bb), mn = Math.min(rr, gg, bb), d = mx - mn;
      if (d < 0.015) return { h: 0, s: 0 };
      let h = 0;
      if (mx === rr) h = ((gg - bb) / d) % 6;
      else if (mx === gg) h = (bb - rr) / d + 2;
      else h = (rr - gg) / d + 4;
      h = Math.round((h * 60 + 360) % 360);
      const s = Math.round(clamp((d / Math.max(0.05, mx)) * 55, 0, 38));
      return { h, s };
    };
    const shTint = shN > 20 ? rgbToHueSat(shR / shN, shG / shN, shB / shN) : { h: 0, s: 0 };
    const hiTint = hiN > 20 ? rgbToHueSat(hiR / hiN, hiG / hiN, hiB / hiN) : { h: 0, s: 0 };
    return {
      meanL, stdL, meanSat,
      warmth: meanR - meanB,
      tint: meanG - (meanR + meanB) * 0.5,
      shTint, hiTint,
    };
  }

  function matchLookFromReference(refImg, srcImg, strength) {
    const k = clamp(strength != null ? strength : 0.85, 0.1, 1.0);
    const ref = _analyzeImageStats(refImg);
    const src = _analyzeImageStats(srcImg);

    const dExp = clamp((ref.meanL - src.meanL) * 2.1 * k, -1.2, 1.2);
    const dCon = Math.round(clamp((ref.stdL - src.stdL) * 145 * k, -42, 48));
    const dTemp = Math.round(clamp((ref.warmth - src.warmth) * 165 * k, -55, 55));
    const dTint = Math.round(clamp((ref.tint - src.tint) * -140 * k, -40, 40));
    const dSat = Math.round(clamp((ref.meanSat - src.meanSat) * 95 * k, -45, 45));
    const dVib = Math.round(clamp((ref.meanSat - src.meanSat) * 70 * k, -30, 35));
    const isBwRef = ref.meanSat < 0.045;

    return {
      bw: isBwRef ? 1 : 0,
      exposure: Math.round(dExp * 100) / 100,
      contrast: dCon,
      highlights: Math.round(clamp(-dExp * 14, -22, 22)),
      shadows: Math.round(clamp(dExp * 16, -20, 26)),
      temp: isBwRef ? 0 : dTemp,
      tint: isBwRef ? 0 : dTint,
      vibrance: isBwRef ? 0 : dVib,
      saturation: isBwRef ? 0 : dSat,
      grading: isBwRef ? { shadows: { h: 0, s: 0, l: 0 }, midtones: { h: 0, s: 0, l: 0 }, highlights: { h: 0, s: 0, l: 0 }, global: { h: 0, s: 0, l: 0 } } : {
        shadows: { h: ref.shTint.h, s: Math.round(ref.shTint.s * 0.65 * k), l: 0 },
        midtones: { h: 0, s: 0, l: 0 },
        highlights: { h: ref.hiTint.h, s: Math.round(ref.hiTint.s * 0.65 * k), l: 0 },
      },
    };
  }

  // Drop 2 (F): Zero-Dependency Pure-JS Client-Side ZIP Builder (STORE + IEEE CRC-32)
  const _CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function _crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = _CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function _dataUrlToUint8(dataUrl) {
    const b64 = String(dataUrl).split(',')[1] || '';
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function buildZipBlob(entries) {
    const MAX_ZIP_ENTRIES = 100;
    const MAX_ZIP_TOTAL_BYTES = 200 * 1024 * 1024;
    const list = (entries || []).slice(0, MAX_ZIP_ENTRIES);
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    let totalBytes = 0;
    let includedCount = 0;

    for (let idx = 0; idx < list.length; idx++) {
      const ent = list[idx];
      const nameBytes = enc.encode(String(ent.name || 'photo.jpg'));
      const dataBytes = ent.data instanceof Uint8Array ? ent.data : _dataUrlToUint8(ent.dataUrl || '');
      if (totalBytes + dataBytes.length > MAX_ZIP_TOTAL_BYTES) break;
      totalBytes += dataBytes.length;
      includedCount += 1;
      const crc = _crc32(dataBytes);
      const size = dataBytes.length;

      const lh = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034B50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0, true);
      ldv.setUint16(8, 0, true); // STORE
      ldv.setUint16(10, 0, true);
      ldv.setUint16(12, 0, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, size, true);
      ldv.setUint32(22, size, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014B50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, 0, true);
      cdv.setUint16(14, 0, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, size, true);
      cdv.setUint32(24, size, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centralParts.push(ch);

      offset += lh.length + dataBytes.length;
    }

    let cdSize = 0;
    centralParts.forEach((p) => { cdSize += p.length; });

    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054B50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, includedCount, true);
    edv.setUint16(10, includedCount, true);
    edv.setUint32(12, cdSize, true);
    edv.setUint32(16, offset, true);
    edv.setUint16(20, 0, true);

    return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
  }

  // Batch J: Client-Side Photo Quality Pre-Check (Resolution, Exposure, Laplacian Blur)
  function analyzePhotoQuality(img) {
    try {
      if (!img) return { ok: true, level: 'good', warnings: [], stats: null };
      const nw = img.naturalWidth || img.width || 0;
      const nh = img.naturalHeight || img.height || 0;
      if (!nw || !nh) return { ok: true, level: 'good', warnings: [], stats: null };

      const maxS = 160;
      const sc = Math.min(1, maxS / Math.max(nw, nh));
      const sw = Math.max(24, Math.round(nw * sc));
      const sh = Math.max(24, Math.round(nh * sc));
      const c = document.createElement('canvas');
      c.width = sw;
      c.height = sh;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, sw, sh);
      const data = g.getImageData(0, 0, sw, sh).data;

      const gray = new Float32Array(sw * sh);
      let lumSum = 0;
      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        gray[p] = y;
        lumSum += y;
      }
      const meanLum = lumSum / (sw * sh);

      // Laplacian variance for focus/sharpness
      let lapSum = 0;
      let lapSqSum = 0;
      let count = 0;
      for (let y = 1; y < sh - 1; y++) {
        const row = y * sw;
        for (let x = 1; x < sw - 1; x++) {
          const v = (
            gray[row - sw + x] +
            gray[row + sw + x] +
            gray[row + x - 1] +
            gray[row + x + 1] -
            4 * gray[row + x]
          );
          lapSum += v;
          lapSqSum += v * v;
          count++;
        }
      }
      const lapMean = count ? lapSum / count : 0;
      const lapVar = count ? Math.max(0, lapSqSum / count - lapMean * lapMean) : 100;

      const warnings = [];
      if (Math.min(nw, nh) < 420) {
        warnings.push('Low resolution (' + nw + '×' + nh + ') — try AI Upscale 2×');
      }
      if (lapVar < 52) {
        warnings.push('Soft focus detected — try Sharpening or AI Upscale');
      }
      if (meanLum < 42) {
        warnings.push('Very dark photo — try Auto Enhance first');
      } else if (meanLum > 228) {
        warnings.push('Overexposed highlights — lower Highlights first');
      }
      return {
        ok: warnings.length === 0,
        level: warnings.length ? 'warn' : 'good',
        warnings,
        stats: { w: nw, h: nh, brightness: Math.round(meanLum), sharpness: Math.round(lapVar) },
      };
    } catch (_) {
      return { ok: true, level: 'good', warnings: [], stats: null };
    }
  }

  // Batch K: Compact Shareable Look Code (CELORA1:...)
  const LOOK_SAFE_KEYS = [
    'hdr', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
    'bw', 'temp', 'tint', 'vibrance', 'saturation', 'blur', 'blurFeather',
    'texture', 'clarity', 'dehaze', 'vignette', 'vigMidpoint', 'vigFeather',
    'grain', 'grainSize', 'grainRoughness', 'glow', 'glowStyle', 'glowRange',
    'glowSpread', 'glowWarmth', 'sharpening', 'sharpRadius', 'sharpDetail',
    'sharpMasking', 'noiseLum', 'noiseDetail', 'noiseContrast', 'colorNoise',
    'colorNoiseDetail', 'colorNoiseSmooth', 'profile', 'styleBlend', 'opticCA', 'opticLens', 'lutIntensity',
  ];

  function encodeLookRecipe(state) {
    const def = createDefaultState();
    const diff = {};
    LOOK_SAFE_KEYS.forEach((k) => {
      if (state && state[k] !== undefined && state[k] !== def[k]) diff[k] = state[k];
    });
    if (state && state.curves) {
      const defC = def.curves;
      const cDiff = {};
      ['rgb', 'r', 'g', 'b'].forEach((ch) => {
        const cur = state.curves[ch];
        if (Array.isArray(cur) && JSON.stringify(cur) !== JSON.stringify(defC[ch])) {
          cDiff[ch] = cur.map((pt) => [Number(pt[0]) || 0, Number(pt[1]) || 0]);
        }
      });
      if (Object.keys(cDiff).length) diff.curves = cDiff;
    }
    if (state && state.hsl) {
      const hDiff = {};
      Object.keys(state.hsl).forEach((ch) => {
        const cur = state.hsl[ch];
        if (cur && (cur.h || cur.s || cur.l)) hDiff[ch] = { h: cur.h || 0, s: cur.s || 0, l: cur.l || 0 };
      });
      if (Object.keys(hDiff).length) diff.hsl = hDiff;
    }
    if (state && state.grading) {
      const gDiff = {};
      Object.keys(state.grading).forEach((w) => {
        const cur = state.grading[w];
        if (cur && (cur.h || cur.s || cur.l)) gDiff[w] = { h: cur.h || 0, s: cur.s || 0, l: cur.l || 0 };
      });
      if (Object.keys(gDiff).length) diff.grading = gDiff;
    }
    const json = JSON.stringify(diff);
    const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'CELORA1:' + b64;
  }

  // Batch K fix: shared Look Codes are untrusted input — coerce + clamp
  // every field to its slider range, whitelist string enums, validate grading.
  const LOOK_RANGES = {
    hdr: [0, 1], exposure: [-3, 3],
    contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100],
    whites: [-100, 100], blacks: [-100, 100], bw: [0, 1],
    temp: [-100, 100], tint: [-100, 100], vibrance: [-100, 100], saturation: [-100, 100],
    blur: [0, 100], blurFeather: [0, 100], texture: [-100, 100], clarity: [-100, 100],
    dehaze: [-100, 100], vignette: [-100, 100], vigMidpoint: [0, 100], vigFeather: [0, 100],
    grain: [0, 100], grainSize: [0, 100], grainRoughness: [0, 100],
    glow: [0, 100], glowRange: [0, 100], glowSpread: [0, 100], glowWarmth: [-100, 100],
    sharpening: [0, 100], sharpRadius: [0.5, 3], sharpDetail: [0, 100], sharpMasking: [0, 100],
    noiseLum: [0, 100], noiseDetail: [0, 100], noiseContrast: [0, 100],
    colorNoise: [0, 100], colorNoiseDetail: [0, 100], colorNoiseSmooth: [0, 100],
    styleBlend: [0, 100], opticCA: [-100, 100], opticLens: [-100, 100], lutIntensity: [0, 100],
  };
  const LOOK_GLOW_STYLES = ['Bloom', 'Diffusion', 'Halation', 'Motion', 'Streak'];

  function decodeLookRecipeAdj(code) {
    const raw = String(code || '').trim();
    if (raw.length > 20000) throw new Error('Look Code too large');
    if (!raw.startsWith('CELORA1:')) throw new Error('Invalid Look Code (must start with CELORA1:)');
    let b64 = raw.slice(8).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const parsed = JSON.parse(decodeURIComponent(escape(atob(b64))));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Malformed Look Code');
    const clean = {};
    LOOK_SAFE_KEYS.forEach((k) => {
      if (parsed[k] === undefined) return;
      if (k === 'glowStyle') {
        if (LOOK_GLOW_STYLES.indexOf(parsed[k]) >= 0) clean[k] = parsed[k];
      } else if (k === 'profile') {
        if (PROFILES.some((p) => p.id === parsed[k])) clean[k] = parsed[k];
      } else if (LOOK_RANGES[k]) {
        const v = Number(parsed[k]);
        if (Number.isFinite(v)) clean[k] = clamp(v, LOOK_RANGES[k][0], LOOK_RANGES[k][1]);
      }
    });
    if (parsed.curves && typeof parsed.curves === 'object' && !Array.isArray(parsed.curves)) {
      const curves = {};
      ['rgb', 'r', 'g', 'b'].forEach((ch) => {
        const pts = parsed.curves[ch];
        if (!Array.isArray(pts) || pts.length < 2 || pts.length > 12) return;
        const cleanPts = [];
        let ok = true;
        pts.forEach((pt) => {
          if (!Array.isArray(pt) || pt.length < 2) { ok = false; return; }
          const px = Number(pt[0]), py = Number(pt[1]);
          if (!Number.isFinite(px) || !Number.isFinite(py)) { ok = false; return; }
          cleanPts.push([clamp(px, 0, 1), clamp(py, 0, 1)]);
        });
        if (ok) curves[ch] = cleanPts;
      });
      if (Object.keys(curves).length) clean.curves = curves;
    }
    if (parsed.hsl && typeof parsed.hsl === 'object' && !Array.isArray(parsed.hsl)) {
      const hsl = {};
      HSL_CHANNELS.forEach((ch) => {
        const cur = parsed.hsl[ch.id];
        if (!cur || typeof cur !== 'object') return;
        const hv = Number(cur.h), sv = Number(cur.s), lv = Number(cur.l);
        hsl[ch.id] = {
          h: Number.isFinite(hv) ? clamp(hv, -100, 100) : 0,
          s: Number.isFinite(sv) ? clamp(sv, -100, 100) : 0,
          l: Number.isFinite(lv) ? clamp(lv, -100, 100) : 0,
        };
      });
      if (Object.keys(hsl).length) clean.hsl = hsl;
    }
    if (parsed.grading && typeof parsed.grading === 'object' && !Array.isArray(parsed.grading)) {
      const g = {};
      ['shadows', 'midtones', 'highlights', 'global'].forEach((w) => {
        const cur = parsed.grading[w];
        if (!cur || typeof cur !== 'object') return;
        const h = Number(cur.h), s = Number(cur.s), l = Number(cur.l);
        g[w] = {
          h: Number.isFinite(h) ? ((h % 360) + 360) % 360 : 0,
          s: Number.isFinite(s) ? clamp(s, 0, 100) : 0,
          l: Number.isFinite(l) ? clamp(l, -100, 100) : 0,
        };
      });
      if (Object.keys(g).length) clean.grading = g;
    }
    return clean;
  }
  function decodeLookRecipe(code) {
    return mergePreset(createDefaultState(), decodeLookRecipeAdj(code));
  }

  // Batch K: 2-4 Photo Smart Collage Renderer (client-side, zero quota)
  function renderCollageDataUrl(images, opts) {
    const list = (images || []).filter(Boolean).slice(0, 4);
    if (list.length < 2) throw new Error('Select 2 to 4 photos for a collage');
    const o = opts || {};
    const size = Math.min(1600, Math.max(640, Number(o.size) || 1400));
    const aspect = Number(o.aspect) || 1; // 1 = 1:1 square
    const cw = aspect >= 1 ? size : Math.round(size * aspect);
    const ch = aspect >= 1 ? Math.round(size / aspect) : size;
    const gap = clamp(Number(o.gap != null ? o.gap : 16), 0, 48);
    const rad = clamp(Number(o.radius != null ? o.radius : 18), 0, 40);
    const bg = o.bg || '#0B0C10';

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cw, ch);

    const innerW = cw - gap * 2;
    const innerH = ch - gap * 2;
    const slots = [];
    if (list.length === 2) {
      const hw = (innerW - gap) * 0.5;
      slots.push({ x: gap, y: gap, w: hw, h: innerH });
      slots.push({ x: gap + hw + gap, y: gap, w: hw, h: innerH });
    } else if (list.length === 3) {
      const lw = (innerW - gap) * 0.55;
      const rw = innerW - gap - lw;
      const rh = (innerH - gap) * 0.5;
      slots.push({ x: gap, y: gap, w: lw, h: innerH });
      slots.push({ x: gap + lw + gap, y: gap, w: rw, h: rh });
      slots.push({ x: gap + lw + gap, y: gap + rh + gap, w: rw, h: rh });
    } else {
      const hw = (innerW - gap) * 0.5;
      const hh = (innerH - gap) * 0.5;
      slots.push({ x: gap, y: gap, w: hw, h: hh });
      slots.push({ x: gap + hw + gap, y: gap, w: hw, h: hh });
      slots.push({ x: gap, y: gap + hh + gap, w: hw, h: hh });
      slots.push({ x: gap + hw + gap, y: gap + hh + gap, w: hw, h: hh });
    }

    for (let i = 0; i < slots.length; i++) {
      const im = list[i];
      const sl = slots[i];
      const sw = im.naturalWidth || im.width;
      const sh = im.naturalHeight || im.height;
      if (!sw || !sh) continue;
      const rect = computeSmartCropRect(sw, sh, sl.w / sl.h, { cx: 0.5, cy: 0.35 });
      ctx.save();
      _roundedPath(ctx, sl.x, sl.y, sl.w, sl.h, rad);
      ctx.clip();
      ctx.drawImage(im, rect.sx, rect.sy, rect.sw, rect.sh, sl.x, sl.y, sl.w, sl.h);
      ctx.restore();
    }

    return canvas.toDataURL('image/jpeg', 0.93);
  }

  // Batch L descoped: no OffscreenCanvas worker / async export (main-thread exportImage only).

  // Batch L: Bounded IndexedDB Offline Draft Store (descoped: no offline AI queue / job recovery)
  const offlineStore = (function () {
    const DB_NAME = 'celora_offline_v1';
    const DB_VER = 1;
    const MAX_DRAFTS = 12;
    const DRAFT_TTL_MS = 7 * 24 * 3600 * 1000;
    let _dbPromise = null;

    function _open() {
      if (typeof indexedDB === 'undefined') return Promise.resolve(null);
      if (_dbPromise) return _dbPromise;
      _dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VER);
          req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'key' });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
      return _dbPromise;
    }

    function draftKey(prefix, identity) {
      const s = String(identity || 'photo');
      let h1 = 0x811c9dc5, h2 = 0x01000193;
      for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 ^= c; h1 = Math.imul(h1, 0x01000193) >>> 0; h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0; h2 ^= h2 >>> 13; }
      return String(prefix || 'draft') + ':' + h1.toString(36) + h2.toString(36) + ':' + s.length;
    }

    function sanitizeDraftState(state) {
      const slim = cloneState(state || createDefaultState());
      if (Array.isArray(slim.masks)) slim.masks = slim.masks.map((m) => Object.assign({}, m, { alphaData: null }));
      if (slim.mask) slim.mask = Object.assign({}, slim.mask, { alphaData: null });
      // Fix-4: keep LUT/double-exp metadata (title/mode/opacity/intensity/styleBlend)
      // so restore can tell the user what to re-import; registry images cannot persist.
      const de = slim.doubleExp || {};
      slim._draftStripped = [];
      if (slim.lutId || slim.lutTitle) slim._draftStripped.push('LUT' + (slim.lutTitle ? ' “' + String(slim.lutTitle).slice(0, 40) + '”' : ''));
      if (de.enabled) slim._draftStripped.push('double-exposure overlay');
      if ((slim.masks || []).some((m) => m && m.alphaData) || (slim.mask && slim.mask.alphaData)) slim._draftStripped.push('mask paint');
      slim.doubleExp = { enabled: false, mode: de.mode || 'screen', opacity: de.opacity != null ? de.opacity : 50, imgId: '' };
      // Batch M: image-layer pixels are session registry only; text layers persist.
      if (Array.isArray(slim.layers) && slim.layers.some((l) => l && l.kind !== 'text')) slim._draftStripped.push('image layers');
      slim.layers = (Array.isArray(slim.layers) ? slim.layers : []).filter((l) => l && l.kind === 'text').map((l) => sanitizeLayer(l)).filter(Boolean);
      slim.activeLayerIndex = slim.layers.length ? 0 : -1;
      slim.lutId = ''; // registry id is session-only; lutTitle kept for re-import prompt
      return slim;
    }

    function isStateModified(state) {
      if (!state) return false;
      const def = createDefaultState();
      const keys = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'vibrance', 'saturation', 'bw', 'hdr', 'clarity', 'dehaze', 'texture', 'vignette', 'vigMidpoint', 'vigFeather', 'grain', 'grainSize', 'grainRoughness', 'glow', 'glowRange', 'glowSpread', 'glowWarmth', 'blur', 'blurFeather', 'sharpening', 'sharpRadius', 'sharpDetail', 'sharpMasking', 'noiseLum', 'noiseDetail', 'noiseContrast', 'colorNoise', 'colorNoiseDetail', 'colorNoiseSmooth', 'opticCA', 'opticLens', 'straighten', 'perspV', 'perspH', 'rotate90'];
      for (let i = 0; i < keys.length; i++) {
        if (state[keys[i]] !== def[keys[i]]) return true;
      }
      if (state.profile && state.profile !== 'color') return true;
      if (state.flipH || state.flipV) return true;
      if (Array.isArray(state.textOverlays) && state.textOverlays.length > 0) return true;
      if (Array.isArray(state.layers) && state.layers.length > 0) return true;
      if (_hasActiveCurves(state.curves)) return true;
      if (hasActiveGrading(state.grading)) return true;
      if (hasActiveHsl(state.hsl)) return true;
      if (state.lutId) return true;
      if (state.styleBlend != null && state.styleBlend !== 100) return true;
      if (state.doubleExp && state.doubleExp.enabled) return true;
      if (state.bgStudio && state.bgStudio.enabled) return true;
      if (state.mask && state.mask.enabled) return true;
      if (state.wbMode && state.wbMode !== 'As shot') return true;
      if (state.glowStyle && state.glowStyle !== 'Bloom' && state.glow) return true;
      if (state.crop && (state.crop.x || state.crop.y || (state.crop.w != null && state.crop.w !== 1) || (state.crop.h != null && state.crop.h !== 1))) return true;
      if (Array.isArray(state.masks) && state.masks.some((m) => m && m.enabled)) return true;
      return false;
    }

    async function saveDraft(key, name, state) {
      const k = String(key || '').trim().slice(0, 120);
      if (!k) return false;
      if (!isStateModified(state)) { await deleteDraft(k); return false; }
      const db = await _open();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('drafts', 'readwrite');
          const store = tx.objectStore('drafts');
          store.put({ key: k, name: String(name || 'Photo').slice(0, 80), state: sanitizeDraftState(state), updatedAt: Date.now() });
          const getAll = store.getAll();
          getAll.onsuccess = () => {
            const all = (getAll.result || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            const cutoff = Date.now() - DRAFT_TTL_MS;
            all.forEach((row, idx) => {
              if (idx >= MAX_DRAFTS || (row.updatedAt || 0) < cutoff) {
                try { store.delete(row.key); } catch (_) {}
              }
            });
          };
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    }

    async function loadDraft(key) {
      const k = String(key || '').trim().slice(0, 120);
      if (!k) return null;
      const db = await _open();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('drafts', 'readonly');
          const req = tx.objectStore('drafts').get(k);
          req.onsuccess = () => {
            const row = req.result;
            if (!row || !row.state || (Date.now() - (row.updatedAt || 0)) > DRAFT_TTL_MS) return resolve(null);
            resolve(row);
          };
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    }

    async function deleteDraft(key) {
      const k = String(key || '').trim().slice(0, 120);
      if (!k) return false;
      const db = await _open();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('drafts', 'readwrite');
          tx.objectStore('drafts').delete(k);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    }

    async function clearAllDrafts() {
      // Fix-3 (H12): sign-out / account deletion / account switch must
      // not leave the previous user's unsaved edits restorable by the
      // next user of this browser/device. Draft keys are not namespaced
      // per user, so clearing the whole store is the safe option.
      const db = await _open();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('drafts', 'readwrite');
          tx.objectStore('drafts').clear();
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    }

    return { sanitizeDraftState, isStateModified, saveDraft, loadDraft, deleteDraft, draftKey, clearAllDrafts };
  })();


  // =========================================================================
  // Batch O: non-destructive edit stack, Recipes, templates/stickers/fonts,
  // brand kit. All content below is original Celora copy/glyphs (licence-safe;
  // fonts are the already-bundled Clash/General/JetBrains + system stacks).
  // =========================================================================
  const STACK_GROUPS = [
    { id: 'geometry', label: 'Crop & geometry', fields: ['crop', 'straighten', 'perspV', 'perspH', 'rotate90', 'flipH', 'flipV'] },
    { id: 'light', label: 'Light', fields: ['hdr', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
    { id: 'color', label: 'Colour', fields: ['bw', 'wbMode', 'temp', 'tint', 'vibrance', 'saturation', 'profile'] },
    { id: 'curves', label: 'Curves', fields: ['curves'] },
    { id: 'hsl', label: 'Colour mix (HSL)', fields: ['hsl'] },
    { id: 'grading', label: 'Colour grading', fields: ['grading'] },
    { id: 'effects', label: 'Effects', fields: ['blur', 'blurFeather', 'texture', 'clarity', 'dehaze', 'vignette', 'vigMidpoint', 'vigFeather', 'grain', 'grainSize', 'grainRoughness', 'glow', 'glowStyle', 'glowRange', 'glowSpread', 'glowWarmth'] },
    { id: 'detail', label: 'Detail', fields: ['sharpening', 'sharpRadius', 'sharpDetail', 'sharpMasking', 'noiseLum', 'noiseDetail', 'noiseContrast', 'colorNoise', 'colorNoiseDetail', 'colorNoiseSmooth'] },
    { id: 'optics', label: 'Optics', fields: ['opticCA', 'opticLens'] },
    { id: 'masks', label: 'Masks', fields: ['mask', 'masks', 'activeMaskIndex'] },
    { id: 'lut', label: '3D LUT', fields: ['lutId', 'lutTitle', 'lutIntensity'] },
    { id: 'doubleExp', label: 'Double exposure', fields: ['doubleExp'] },
    { id: 'text', label: 'Text', fields: ['textOverlays'] },
    { id: 'layers', label: 'Layers', fields: ['layers', 'activeLayerIndex'] },
    { id: 'blend', label: 'Style blend', fields: ['styleBlend'] },
    { id: 'bgStudio', label: 'Background studio', fields: ['bgStudio'] },
  ];
  function _stackGroupActive(state, group, def) {
    return group.fields.some((f) => JSON.stringify(state ? state[f] : undefined) !== JSON.stringify(def[f]));
  }
  function deriveEditStack(state, disabled) {
    const def = createDefaultState();
    const off = disabled || {};
    return STACK_GROUPS
      .filter((g) => _stackGroupActive(state, g, def) || off[g.id])
      .map((g) => ({ id: g.id, label: g.label, enabled: !off[g.id], fields: g.fields.slice() }));
  }
  // Toggle one stack group off/on without destroying it: disabling returns a
  // snapshot to keep in memory; enabling restores from that snapshot.
  function toggleStackGroup(state, groupId, snapshot) {
    const group = STACK_GROUPS.find((g) => g.id === groupId);
    if (!group) return { state, snapshot: null };
    const def = createDefaultState();
    const out = cloneState(state || def);
    if (snapshot) {
      group.fields.forEach((f) => { if (snapshot[f] !== undefined) out[f] = JSON.parse(JSON.stringify(snapshot[f])); });
      return { state: out, snapshot: null };
    }
    const snap = {};
    group.fields.forEach((f) => { snap[f] = JSON.parse(JSON.stringify(out[f])); out[f] = JSON.parse(JSON.stringify(def[f])); });
    return { state: out, snapshot: snap };
  }

  const FONT_STACKS = [
    { id: 'clash', label: 'Clash Display' }, { id: 'general', label: 'General Sans' },
    { id: 'jetbrains', label: 'JetBrains Mono' }, { id: 'display', label: 'Serif Display' },
    { id: 'sans', label: 'Sans Bold' }, { id: 'mono', label: 'Mono' }, { id: 'script', label: 'Script' },
  ];
  const STICKERS = ['★', '✦', '♥', '☀', '☾', '⚡', '●', '▲', '◆', '✿', '♡', '➜']
    .map((glyph, i) => ({ id: 'stk' + i, glyph, label: 'Sticker ' + glyph }));
  const TEMPLATES = [
    { id: 'tpl_sale', name: 'Story Sale', adj: { contrast: 12, vibrance: 18 }, texts: [
      { text: 'SALE', x: 0.5, y: 0.14, size: 92, color: '#F5C518', font: 'clash', bgPill: true },
      { text: 'Up to 50% off', x: 0.5, y: 0.88, size: 44, color: '#FFFFFF', font: 'general', bgPill: true }] },
    { id: 'tpl_quote', name: 'Quote', adj: { exposure: -0.12, saturation: -12 }, texts: [
      { text: '“Your words here”', x: 0.5, y: 0.5, size: 54, color: '#FFFFFF', font: 'script' },
      { text: '— Celora', x: 0.5, y: 0.64, size: 34, color: '#F5C518', font: 'general' }] },
    { id: 'tpl_product', name: 'Product', adj: { clarity: 14, sharpening: 18 }, bgStudio: { enabled: true, color: '#15161B', shadow: 60, relight: 25, pad: 8 }, texts: [
      { text: 'New arrival', x: 0.5, y: 0.9, size: 46, color: '#FFFFFF', font: 'clash', bgPill: true }] },
    { id: 'tpl_birthday', name: 'Birthday', adj: { vibrance: 24, glow: 18 }, texts: [
      { text: 'Happy Birthday ★', x: 0.5, y: 0.16, size: 62, color: '#F5C518', font: 'clash', bgPill: true }] },
    { id: 'tpl_minimal', name: 'Minimal', adj: { saturation: -18, contrast: 8 }, texts: [
      { text: 'less, but better', x: 0.5, y: 0.92, size: 36, color: '#FFFFFF', font: 'jetbrains' }] },
    { id: 'tpl_beforeafter', name: 'Before / After', adj: { contrast: 10, clarity: 10 }, texts: [
      { text: 'AFTER ✦', x: 0.5, y: 0.1, size: 48, color: '#F5C518', font: 'clash', bgPill: true }] },
  ];
  function _cleanTextOverlay(t) {
    return {
      text: String((t && t.text) || '').slice(0, 120),
      x: clamp(Number(t && t.x != null ? t.x : 0.5), 0.05, 0.95),
      y: clamp(Number(t && t.y != null ? t.y : 0.84), 0.06, 0.95),
      size: clamp(Number(t && t.size) || 44, 16, 140),
      color: /^#[0-9a-fA-F]{6}$/.test(String((t && t.color) || '')) ? t.color : '#FFFFFF',
      font: FONT_STACKS.some((f) => f.id === (t && t.font)) ? t.font : 'display',
      bgPill: !!(t && t.bgPill), opacity: clamp(Number(t && t.opacity != null ? t.opacity : 100), 10, 100),
    };
  }
  function applyTemplate(state, templateId, brand) {
    const tpl = TEMPLATES.find((x) => x.id === templateId);
    if (!tpl) return state;
    let out = applyPresetPreserving(state, tpl.adj || {});
    out = cloneState(out);
    const accent = brand && /^#[0-9a-fA-F]{6}$/.test(String(brand.accent || '')) ? brand.accent : null;
    out.textOverlays = (tpl.texts || []).map((t) => _cleanTextOverlay(
      accent && t.color === '#F5C518' ? Object.assign({}, t, { color: accent, font: brand.font || t.font }) : t));
    if (tpl.bgStudio) out.bgStudio = Object.assign({}, tpl.bgStudio);
    return out;
  }
  function applySticker(state, stickerId, brand) {
    const stk = STICKERS.find((x) => x.id === stickerId);
    if (!stk) return state;
    const out = cloneState(state || createDefaultState());
    out.textOverlays = (out.textOverlays || []).slice(0, 7);
    out.textOverlays.push(_cleanTextOverlay({
      text: stk.glyph, x: 0.82, y: 0.16, size: 84,
      color: brand && /^#[0-9a-fA-F]{6}$/.test(String(brand.accent || '')) ? brand.accent : '#F5C518',
      font: 'sans',
    }));
    return out;
  }
  function sanitizeBrandKit(raw) {
    const b = raw && typeof raw === 'object' ? raw : {};
    const hex = (v, d) => (/^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? v : d);
    return {
      name: String(b.name || '').slice(0, 40),
      accent: hex(b.accent, '#F5C518'), ink: hex(b.ink, '#FFFFFF'), bg: hex(b.bg, '#15161B'),
      font: FONT_STACKS.some((f) => f.id === b.font) ? b.font : 'clash',
    };
  }
  function applyBrandKit(state, brandRaw) {
    const brand = sanitizeBrandKit(brandRaw);
    const out = cloneState(state || createDefaultState());
    out.textOverlays = (out.textOverlays || []).map((t) => _cleanTextOverlay(
      Object.assign({}, t, { font: brand.font, color: t.bgPill ? brand.accent : brand.ink })));
    if (brand.name) {
      out.textOverlays = out.textOverlays.slice(0, 7);
      out.textOverlays.push(_cleanTextOverlay({
        text: brand.name, x: 0.5, y: 0.94, size: 34, color: brand.accent, font: brand.font, bgPill: true,
      }));
    }
    if (out.bgStudio && out.bgStudio.enabled) out.bgStudio.color = brand.bg;
    return out;
  }

  // Recipes: named, reusable edit stacks. Stored locally by the apps
  // (celora_recipes_v1, max 24); code carries colour, state carries the rest
  // minus session-only pixels (mask paint, LUT registry, image layers).
  function makeRecipe(name, state, now) {
    const slim = cloneState(state || createDefaultState());
    if (Array.isArray(slim.masks)) slim.masks = slim.masks.map((m) => Object.assign({}, m, { alphaData: null }));
    if (slim.mask) slim.mask = Object.assign({}, slim.mask, { alphaData: null });
    slim.doubleExp = { enabled: false, mode: 'screen', opacity: 50, imgId: '' };
    slim.layers = (slim.layers || []).filter((l) => l && l.kind === 'text');
    slim.activeLayerIndex = slim.layers.length ? 0 : -1;
    slim.lutId = '';
    return {
      id: 'rec_' + (Number(now) || Date.now()).toString(36),
      name: String(name || 'My recipe').trim().slice(0, 48) || 'My recipe',
      createdAt: Number(now) || Date.now(),
      code: encodeLookRecipe(state),
      state: slim,
    };
  }
  function sanitizeRecipeList(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter((r) => r && typeof r === 'object' && r.state && typeof r.state === 'object')
      .slice(0, 24)
      .map((r) => ({
        id: String(r.id || '').slice(0, 40), name: String(r.name || 'Recipe').slice(0, 48),
        createdAt: Number(r.createdAt) || 0,
        code: typeof r.code === 'string' && r.code.length <= 20000 ? r.code : '',
        state: r.state,
      }));
  }
  function applyRecipe(state, recipe) {
    if (!recipe || !recipe.state) return state;
    const keep = cloneState(state || createDefaultState());
    const out = cloneState(recipe.state);
    // Geometry/masks of the current photo are never overwritten by a recipe.
    ['crop', 'straighten', 'perspV', 'perspH', 'rotate90', 'flipH', 'flipV', 'mask', 'masks', 'activeMaskIndex']
      .forEach((f) => { out[f] = keep[f]; });
    out.lutId = keep.lutId; out.lutTitle = keep.lutTitle;
    return out;
  }

  // Fix-1: shared HTML escaping (Masking/Remove/Expand/Export drawers).
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }


  // =========================================================================
  // C-4: Preset Amount (0-200%), Category-Selective Copy Settings & Patch Merge
  // =========================================================================
  const COPY_CATEGORIES = [
    { id: 'light',    label: 'Light',           fields: ['hdr', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] },
    { id: 'color',    label: 'Color & HSL',     fields: ['bw', 'wbMode', 'temp', 'tint', 'vibrance', 'saturation', 'profile', 'hsl', 'curves'] },
    { id: 'grading',  label: 'Color Grading',   fields: ['grading'] },
    { id: 'effects',  label: 'Effects & Glow',  fields: ['blur', 'blurFeather', 'texture', 'clarity', 'dehaze', 'vignette', 'vigMidpoint', 'vigFeather', 'grain', 'grainSize', 'grainRoughness', 'glow', 'glowStyle', 'glowRange', 'glowSpread', 'glowWarmth'] },
    { id: 'detail',   label: 'Detail & Optics', fields: ['sharpening', 'sharpRadius', 'sharpDetail', 'sharpMasking', 'noiseLum', 'noiseDetail', 'noiseContrast', 'colorNoise', 'colorNoiseDetail', 'colorNoiseSmooth', 'opticCA', 'opticLens'] },
    { id: 'geometry', label: 'Crop & Geometry', fields: ['crop', 'straighten', 'perspV', 'perspH', 'rotate90', 'flipH', 'flipV'] },
  ];

  const SCALAR_LIMITS = {
    exposure: [-3, 3],
    contrast: [-100, 100], highlights: [-100, 100], shadows: [-100, 100],
    whites: [-100, 100], blacks: [-100, 100],
    temp: [-100, 100], tint: [-100, 100], vibrance: [-100, 100], saturation: [-100, 100],
    texture: [-100, 100], clarity: [-100, 100], dehaze: [-100, 100],
    vignette: [-100, 100], vigMidpoint: [0, 100], vigFeather: [0, 100],
    grain: [0, 100], grainSize: [0, 100], grainRoughness: [0, 100],
    glow: [0, 100], glowRange: [0, 100], glowSpread: [0, 100], glowWarmth: [-100, 100],
    sharpening: [0, 100], sharpRadius: [0.5, 3.0], sharpDetail: [0, 100], sharpMasking: [0, 100],
    noiseLum: [0, 100], noiseDetail: [0, 100], noiseContrast: [0, 100],
    colorNoise: [0, 100], colorNoiseDetail: [0, 100], colorNoiseSmooth: [0, 100],
    blur: [0, 100], blurFeather: [0, 100], lutIntensity: [0, 100],
  };

  function _clampNum(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function scalePresetAdj(adj, amountPct) {
    const pct = _clampNum(Number(amountPct == null ? 100 : amountPct), 0, 200);
    const scale = pct / 100;
    const def = createDefaultState();
    const out = {};
    if (!adj || typeof adj !== 'object') return out;
    if (pct === 0) return out;

    Object.keys(adj).forEach((k) => {
      const v = adj[k];
      if (v === undefined) return;
      if (k === 'hsl' && v && typeof v === 'object') {
        const scaledHsl = {};
        Object.keys(v).forEach((ch) => {
          const c = v[ch] || {};
          scaledHsl[ch] = {
            h: Math.round(_clampNum((Number(c.h) || 0) * scale, -100, 100)),
            s: Math.round(_clampNum((Number(c.s) || 0) * scale, -100, 100)),
            l: Math.round(_clampNum((Number(c.l) || 0) * scale, -100, 100)),
          };
        });
        out.hsl = scaledHsl;
      } else if (k === 'grading' && v && typeof v === 'object') {
        const sg = {};
        ['shadows', 'midtones', 'highlights', 'global'].forEach((w) => {
          if (v[w]) {
            sg[w] = {
              h: Number(v[w].h) || 0,
              s: Math.round(_clampNum((Number(v[w].s) || 0) * scale, 0, 100)),
              l: Math.round(_clampNum((Number(v[w].l) || 0) * scale, -100, 100)),
            };
          }
        });
        out.grading = sg;
      } else if (k === 'curves' && v && typeof v === 'object') {
        const sc = {};
        Object.keys(v).forEach((ck) => {
          const pts = v[ck];
          if (Array.isArray(pts)) {
            sc[ck] = pts.map((pt) => {
              const x = Number(pt[0]) || 0;
              const y = Number(pt[1]) || 0;
              const ny = Math.round(_clampNum(x + (y - x) * scale, 0, 1) * 10000) / 10000;
              return [x, ny];
            });
          }
        });
        out.curves = sc;
      } else if (typeof v === 'number' && SCALAR_LIMITS[k]) {
        const base = typeof def[k] === 'number' ? def[k] : 0;
        const [lo, hi] = SCALAR_LIMITS[k];
        const raw = base + (v - base) * scale;
        out[k] = k === 'exposure' || k === 'sharpRadius'
          ? Math.round(_clampNum(raw, lo, hi) * 100) / 100
          : Math.round(_clampNum(raw, lo, hi));
      } else {
        out[k] = JSON.parse(JSON.stringify(v));
      }
    });
    return out;
  }

  function detectModifiedCategories(state) {
    const def = createDefaultState();
    const st = state || def;
    return COPY_CATEGORIES.filter((cat) =>
      cat.fields.some((f) => JSON.stringify(st[f]) !== JSON.stringify(def[f]))
    ).map((cat) => cat.id);
  }

  function extractCategoryPatch(state, categoryIds) {
    const ids = Array.isArray(categoryIds) && categoryIds.length
      ? categoryIds
      : COPY_CATEGORIES.map((c) => c.id);
    const idSet = new Set(ids);
    const fields = {};
    COPY_CATEGORIES.forEach((cat) => {
      if (!idSet.has(cat.id)) return;
      cat.fields.forEach((f) => {
        if (state && state[f] !== undefined) {
          fields[f] = JSON.parse(JSON.stringify(state[f]));
        }
      });
    });
    return { __celoraCopyPatch: true, categories: Array.from(idSet), fields };
  }

  function applyCategoryPatch(targetState, patch) {
    const base = cloneState(targetState || createDefaultState());
    if (!patch || typeof patch !== 'object') return base;
    if (patch.__celoraCopyPatch && patch.fields && typeof patch.fields === 'object') {
      Object.keys(patch.fields).forEach((f) => {
        base[f] = JSON.parse(JSON.stringify(patch.fields[f]));
      });
      return base;
    }
    return cloneState(patch);
  }

  global.CeloraProEngine = {
    escapeHtml,
    HSL_CHANNELS,
    PROFILES,
    BUILTIN_PRESETS,
    EXPORT_PRESETS,
    detectFaceAnchor,
    computeSmartCropRect,
    createDefaultState,
    createMaskLayer,
    createLayer,
    sanitizeLayer,
    LAYER_BLENDS,
    preloadMaskAlpha,
    cloneState,
    mergePreset,
    PRESERVED_STATE_KEYS,
    applyPresetPreserving,
    slimPresetAdj,
    geometryOnlyState,
    hasGeometry,
    resetGeometryAfterAi,
    cropRectForAspect,
    resizeCropRect,
    resolveBackAction,
    renderToCanvas,
    computeAutoAdjustments,
    computeWhiteBalanceFromPoint,
    exportImage,
    exportBeforeAfterCard,
    matchLookFromReference,
    buildZipBlob,
    buildCurveLUT,
    analyzePhotoQuality,
    parseCubeLut,
    registerLut,
    getLut,
    registerOverlayImage,
    getOverlayImage,
    encodeLookRecipe,
    decodeLookRecipe,
    decodeLookRecipeAdj,
    renderCollageDataUrl,
    isWebGL2Ready,
    offlineStore,
    STACK_GROUPS, deriveEditStack, toggleStackGroup,
    FONT_STACKS, STICKERS, TEMPLATES, applyTemplate, applySticker,
    sanitizeBrandKit, applyBrandKit, makeRecipe, sanitizeRecipeList, applyRecipe,
    COPY_CATEGORIES, scalePresetAdj, detectModifiedCategories, extractCategoryPatch, applyCategoryPatch,
  };
})(window);
