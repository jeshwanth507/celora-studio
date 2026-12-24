/**
 * Celora Celora Darkroom GPU Photo Edit Engine (WebGL2 + Canvas 2D Fallback)
 * Ported & adapted from LightPhotos' open-source (MIT/Apache-2.0) develop pipeline:
 * Step 1: Exposure, 6-Zone Tone, White Balance, Vibrance/Sat, Monochrome,
 *         4-Channel Cubic Spline Tone Curve, 8-Band HSL Mixer, 3-Way Color Grading,
 *         Clarity/Texture/Dehaze/Sharpen, Vignette, Film Grain, Crop/Straighten/Flip,
 *         Auto-Tone, Presets, and Live RGB Histogram.
 * Step 2: Up to 4 Non-Destructive Local Masks (Linear Gradient, Radial Gradient,
 *         Freehand Brush + Eraser, Invert, Feather, Ruby Overlay) + Celora Darkroom
 *         .XMP Preset Importer.
 */
(function (global) {
  'use strict';

  const MAX_MASKS = 4;

  const HSL_BANDS = [
    { id: 'red',     label: 'Red',     color: '#ef4444', center: 0.0 },
    { id: 'orange',  label: 'Orange',  color: '#f97316', center: 30.0 },
    { id: 'yellow',  label: 'Yellow',  color: '#eab308', center: 60.0 },
    { id: 'green',   label: 'Green',   color: '#22c55e', center: 120.0 },
    { id: 'aqua',    label: 'Aqua',    color: '#06b6d4', center: 180.0 },
    { id: 'blue',    label: 'Blue',    color: '#3b82f6', center: 235.0 },
    { id: 'purple',  label: 'Purple',  color: '#a855f7', center: 275.0 },
    { id: 'magenta', label: 'Magenta', color: '#ec4899', center: 320.0 }
  ];

  function defaultCurvePoints() {
    return [[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [1, 1]];
  }

  function createMask(type, index) {
    const num = (index || 0) + 1;
    const base = {
      id: 'm_' + Date.now() + '_' + Math.floor(Math.random() * 9999),
      name: type === 'linear' ? `Linear ${num}` : type === 'radial' ? `Radial ${num}` : `Brush ${num}`,
      type: type || 'radial',
      enabled: true,
      invert: false,
      feather: 50,
      brushSize: 12,
      // Geometry
      x1: 0.5, y1: 0.12, x2: 0.5, y2: 0.58, // linear
      cx: 0.5, cy: 0.45, rx: 0.28, ry: 0.28, // radial
      strokes: [], // brush: [{x, y, r, erase}]
      // Local adjustments
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      temperature: 0,
      saturation: 0,
      clarity: 0,
      dehaze: 0
    };
    return base;
  }

  function createDefaultAdjustments() {
    return {
      // Light
      exposure: 0,
      contrast: 0,
      highlights: 0,
      shadows: 0,
      whites: 0,
      blacks: 0,
      // Color
      temperature: 0,
      tint: 0,
      vibrance: 0,
      saturation: 0,
      monochrome: false,
      // Tone Curve (4 channels)
      curve: {
        rgb: defaultCurvePoints(),
        r: defaultCurvePoints(),
        g: defaultCurvePoints(),
        b: defaultCurvePoints()
      },
      // 8-channel HSL Color Mixer
      hsl: {
        hue: [0, 0, 0, 0, 0, 0, 0, 0],
        sat: [0, 0, 0, 0, 0, 0, 0, 0],
        lum: [0, 0, 0, 0, 0, 0, 0, 0]
      },
      // 3-way Color Grading
      grade: {
        shadows:    { h: 210, s: 0, l: 0 },
        midtones:   { h: 35,  s: 0, l: 0 },
        highlights: { h: 40,  s: 0, l: 0 }
      },
      // Detail & Effects
      clarity: 0,
      texture: 0,
      dehaze: 0,
      sharpen: 0,
      vignette: 0,
      vignetteMidpoint: 50,
      grain: 0,
      // Geometry, Perspective & Lens
      rotate: 0,
      straighten: 0,
      flipH: false,
      flipV: false,
      aspect: 'free',
      lensDistortion: 0,
      perspV: 0,
      perspH: 0,
      perspScale: 100,
      // Step 3: Camera Calibration (RGB Primaries)
      calibration: {
        shadowsTint: 0,
        redHue: 0, redSat: 0,
        greenHue: 0, greenSat: 0,
        blueHue: 0, blueSat: 0
      },
      // Step 2: Local Masks (up to 4)
      masks: []
    };
  }

  function cloneAdjustments(adj) {
    const out = JSON.parse(JSON.stringify(adj || createDefaultAdjustments()));
    if (!Array.isArray(out.masks)) out.masks = [];
    return out;
  }

  const PRESETS = [
    {
      id: 'original',
      name: 'Original',
      swatch: 'linear-gradient(135deg,#334155,#1e293b)',
      values: {}
    },
    {
      id: 'portra',
      name: 'Warm Studio 400',
      swatch: 'linear-gradient(135deg,#f59e0b,#d97706,#78350f)',
      values: {
        exposure: 0.15, contrast: 8, highlights: -18, shadows: 22, whites: 10, blacks: -8,
        temperature: 14, tint: 6, vibrance: 16, saturation: -4, clarity: 6, grain: 18, vignette: -12,
        grade: { shadows: { h: 215, s: 12, l: -4 }, midtones: { h: 36, s: 14, l: 4 }, highlights: { h: 42, s: 16, l: 4 } }
      }
    },
    {
      id: 'velvia',
      name: 'Vivid Chrome 50',
      swatch: 'linear-gradient(135deg,#10b981,#0284c7,#7c3aed)',
      values: {
        exposure: 0.05, contrast: 24, highlights: -12, shadows: -6, whites: 16, blacks: -14,
        temperature: -4, tint: 8, vibrance: 34, saturation: 18, clarity: 18, dehaze: 14, sharpen: 22
      }
    },
    {
      id: 'teal_orange',
      name: 'Teal & Orange',
      swatch: 'linear-gradient(135deg,#06b6d4,#0f172a,#f97316)',
      values: {
        exposure: 0.0, contrast: 22, highlights: -24, shadows: 14, blacks: -12,
        temperature: 10, vibrance: 20, saturation: -6, clarity: 16, dehaze: 10, vignette: -20,
        hsl: {
          hue: [6, -6, -18, -32, -10, -14, 0, 0],
          sat: [12, 24, -18, -42, 22, 18, -30, -25],
          lum: [0, 8, 0, -10, -4, -10, 0, 0]
        },
        grade: { shadows: { h: 192, s: 32, l: -6 }, midtones: { h: 28, s: 14, l: 0 }, highlights: { h: 34, s: 24, l: 6 } }
      }
    },
    {
      id: 'moody_matte',
      name: 'Moody Matte',
      swatch: 'linear-gradient(135deg,#475569,#1e293b,#0f172a)',
      values: {
        exposure: -0.2, contrast: 14, highlights: -30, shadows: 16, whites: -14, blacks: 18,
        temperature: -6, vibrance: -10, saturation: -22, clarity: 14, dehaze: 8, vignette: -28, grain: 22,
        curve: {
          rgb: [[0, 0.07], [0.25, 0.22], [0.5, 0.49], [0.75, 0.77], [1, 0.94]],
          r: defaultCurvePoints(), g: defaultCurvePoints(), b: defaultCurvePoints()
        }
      }
    },
    {
      id: 'golden_hour',
      name: 'Golden Hour',
      swatch: 'linear-gradient(135deg,#fbbf24,#fb7185,#7c2d12)',
      values: {
        exposure: 0.2, contrast: 10, highlights: -22, shadows: 26, whites: 12, blacks: -6,
        temperature: 32, tint: 10, vibrance: 24, saturation: 8, clarity: -6, dehaze: -8, vignette: -14,
        grade: { shadows: { h: 26, s: 18, l: 0 }, midtones: { h: 38, s: 20, l: 4 }, highlights: { h: 46, s: 26, l: 6 } }
      }
    },
    {
      id: 'airy_highkey',
      name: 'Airy High-Key',
      swatch: 'linear-gradient(135deg,#e2e8f0,#bae6fd,#fda4af)',
      values: {
        exposure: 0.45, contrast: -12, highlights: -16, shadows: 42, whites: 20, blacks: 10,
        temperature: 6, tint: 4, vibrance: 12, saturation: -8, clarity: -10, texture: -6
      }
    },
    {
      id: 'classic_bw',
      name: 'Classic B&W',
      swatch: 'linear-gradient(135deg,#f8fafc,#64748b,#09090b)',
      values: {
        exposure: 0.05, contrast: 32, highlights: -14, shadows: 12, whites: 20, blacks: -18,
        monochrome: true, clarity: 26, dehaze: 10, sharpen: 24, vignette: -22, grain: 26
      }
    }
  ];

  // ISO .XMP Preset Parser (ported from LightPhotos lr_preset.rs)
  function parseXmpPreset(xmlText, fallbackName) {
    const text = String(xmlText || '');
    const values = {};

    function readField(key) {
      // Attribute form: crs:Exposure2012="+0.45"
      const attrRe = new RegExp(`crs:${key}\\s*=\\s*"([^"]+)"`, 'i');
      const m1 = text.match(attrRe);
      if (m1) return m1[1].trim();
      // Element form: <crs:Exposure2012>+0.45</crs:Exposure2012>
      const elRe = new RegExp(`<crs:${key}[^>]*>([^<]+)</crs:${key}>`, 'i');
      const m2 = text.match(elRe);
      if (m2) return m2[1].trim();
      return null;
    }

    function readNum(key, min, max) {
      const raw = readField(key);
      if (raw == null) return null;
      const n = parseFloat(raw);
      if (!Number.isFinite(n)) return null;
      return Math.max(min, Math.min(max, n));
    }

    // Preset name
    let name = null;
    const nameBlock = text.match(/<crs:Name>[\s\S]*?<rdf:li[^>]*>([^<]+)<\/rdf:li>/i);
    if (nameBlock && nameBlock[1]) name = nameBlock[1].trim();
    if (!name) name = (fallbackName || 'Imported XMP').replace(/\.xmp$/i, '').slice(0, 24);

    // Core sliders
    const map = [
      ['Exposure2012', 'exposure', -5, 5],
      ['Contrast2012', 'contrast', -100, 100],
      ['Highlights2012', 'highlights', -100, 100],
      ['Shadows2012', 'shadows', -100, 100],
      ['Whites2012', 'whites', -100, 100],
      ['Blacks2012', 'blacks', -100, 100],
      ['IncrementalTemperature', 'temperature', -100, 100],
      ['IncrementalTint', 'tint', -100, 100],
      ['Vibrance', 'vibrance', -100, 100],
      ['Saturation', 'saturation', -100, 100],
      ['Clarity2012', 'clarity', -100, 100],
      ['Texture', 'texture', -100, 100],
      ['Dehaze', 'dehaze', -100, 100],
      ['Sharpness', 'sharpen', 0, 100],
      ['PostCropVignetteAmount', 'vignette', -100, 100],
      ['PostCropVignetteMidpoint', 'vignetteMidpoint', 0, 100],
      ['GrainAmount', 'grain', 0, 100]
    ];
    map.forEach(([xKey, adjKey, mn, mx]) => {
      const v = readNum(xKey, mn, mx);
      if (v != null) values[adjKey] = v;
    });

    const bw = readField('ConvertToGrayscale');
    if (bw && bw.toLowerCase() === 'true') values.monochrome = true;

    // 8-Band HSL
    const bandNames = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
    const hsl = { hue: [0,0,0,0,0,0,0,0], sat: [0,0,0,0,0,0,0,0], lum: [0,0,0,0,0,0,0,0] };
    let hasHsl = false;
    bandNames.forEach((bn, idx) => {
      const h = readNum(`HueAdjustment${bn}`, -100, 100);
      const s = readNum(`SaturationAdjustment${bn}`, -100, 100);
      const l = readNum(`LuminanceAdjustment${bn}`, -100, 100);
      if (h != null) { hsl.hue[idx] = h; hasHsl = true; }
      if (s != null) { hsl.sat[idx] = s; hasHsl = true; }
      if (l != null) { hsl.lum[idx] = l; hasHsl = true; }
    });
    if (hasHsl) values.hsl = hsl;

    // 3-Way Color Grading
    const grade = {
      shadows:    { h: 210, s: 0, l: 0 },
      midtones:   { h: 35,  s: 0, l: 0 },
      highlights: { h: 40,  s: 0, l: 0 }
    };
    let hasGrade = false;
    [['Shadow', 'shadows'], ['Midtone', 'midtones'], ['Highlight', 'highlights']].forEach(([xk, gk]) => {
      const h = readNum(`ColorGrade${xk}Hue`, 0, 360);
      const s = readNum(`ColorGrade${xk}Sat`, 0, 100);
      const l = readNum(`ColorGrade${xk}Lum`, -100, 100);
      if (h != null) { grade[gk].h = h; hasGrade = true; }
      if (s != null) { grade[gk].s = s; hasGrade = true; }
      if (l != null) { grade[gk].l = l; hasGrade = true; }
    });
    if (hasGrade) values.grade = grade;

    // Tone Curves (ToneCurvePV2012, Red, Green, Blue)
    function parseCurveTag(tag) {
      const m = text.match(new RegExp(`<crs:${tag}>([\\s\\S]*?)</crs:${tag}>`, 'i'));
      if (!m) return null;
      const pts = [];
      const liRe = /<rdf:li[^>]*>\s*([0-9.]+)\s*,\s*([0-9.]+)\s*<\/rdf:li>/gi;
      let match;
      while ((match = liRe.exec(m[1])) !== null) {
        pts.push([
          Math.max(0, Math.min(1, parseFloat(match[1]) / 255)),
          Math.max(0, Math.min(1, parseFloat(match[2]) / 255))
        ]);
      }
      return pts.length >= 2 ? pts : null;
    }
    const cRgb = parseCurveTag('ToneCurvePV2012');
    const cR = parseCurveTag('ToneCurvePV2012Red');
    const cG = parseCurveTag('ToneCurvePV2012Green');
    const cB = parseCurveTag('ToneCurvePV2012Blue');
    if (cRgb || cR || cG || cB) {
      values.curve = {
        rgb: cRgb || defaultCurvePoints(),
        r: cR || defaultCurvePoints(),
        g: cG || defaultCurvePoints(),
        b: cB || defaultCurvePoints()
      };
    }

    // Camera Calibration (RGB Primaries)
    const cal = { shadowsTint: 0, redHue: 0, redSat: 0, greenHue: 0, greenSat: 0, blueHue: 0, blueSat: 0 };
    let hasCal = false;
    [
      ['ShadowTint', 'shadowsTint'],
      ['RedHue', 'redHue'], ['RedSaturation', 'redSat'],
      ['GreenHue', 'greenHue'], ['GreenSaturation', 'greenSat'],
      ['BlueHue', 'blueHue'], ['BlueSaturation', 'blueSat']
    ].forEach(([xk, ck]) => {
      const v = readNum(xk, -100, 100);
      if (v != null) { cal[ck] = v; hasCal = true; }
    });
    if (hasCal) values.calibration = cal;

    const hues = ['#ff5a3c', '#06b6d4', '#f59e0b', '#10b981', '#fb7185'];
    const c1 = hues[name.length % hues.length];
    const c2 = hues[(name.length + 2) % hues.length];

    return {
      id: 'xmp_' + Date.now() + '_' + Math.floor(Math.random() * 999),
      name,
      custom: true,
      swatch: `linear-gradient(135deg,${c1},#0f172a,${c2})`,
      values
    };
  }

  // Monotone Cubic Hermite Spline (Fritsch-Carlson)
  function buildCurveLUT(points) {
    const pts = (points && points.length >= 2 ? points : defaultCurvePoints())
      .map((p) => [Math.max(0, Math.min(1, p[0])), Math.max(0, Math.min(1, p[1]))])
      .sort((a, b) => a[0] - b[0]);

    const n = pts.length;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const ds = new Array(n - 1);
    const ms = new Array(n);

    for (let i = 0; i < n - 1; i++) {
      const dx = Math.max(1e-5, xs[i + 1] - xs[i]);
      ds[i] = (ys[i + 1] - ys[i]) / dx;
    }
    ms[0] = ds[0];
    ms[n - 1] = ds[n - 2];
    for (let i = 1; i < n - 1; i++) {
      ms[i] = (ds[i - 1] * ds[i] <= 0) ? 0 : (ds[i - 1] + ds[i]) * 0.5;
    }
    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(ds[i]) < 1e-6) {
        ms[i] = 0; ms[i + 1] = 0;
      } else {
        const a = ms[i] / ds[i];
        const b = ms[i + 1] / ds[i];
        const sq = a * a + b * b;
        if (sq > 9) {
          const t = 3 / Math.sqrt(sq);
          ms[i] = t * a * ds[i];
          ms[i + 1] = t * b * ds[i];
        }
      }
    }

    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      let y;
      if (x <= xs[0]) y = ys[0];
      else if (x >= xs[n - 1]) y = ys[n - 1];
      else {
        let seg = 0;
        while (seg < n - 2 && x > xs[seg + 1]) seg++;
        const h = Math.max(1e-5, xs[seg + 1] - xs[seg]);
        const t = (x - xs[seg]) / h;
        const t2 = t * t, t3 = t2 * t;
        y = (2 * t3 - 3 * t2 + 1) * ys[seg] +
            (t3 - 2 * t2 + t) * h * ms[seg] +
            (-2 * t3 + 3 * t2) * ys[seg + 1] +
            (t3 - t2) * h * ms[seg + 1];
      }
      lut[i] = Math.max(0, Math.min(255, Math.round(y * 255)));
    }
    return lut;
  }

  function buildCombinedCurveRGBA(curve) {
    const rgb = buildCurveLUT(curve && curve.rgb);
    const r = buildCurveLUT(curve && curve.r);
    const g = buildCurveLUT(curve && curve.g);
    const b = buildCurveLUT(curve && curve.b);
    const out = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      out[i * 4 + 0] = r[rgb[i]];
      out[i * 4 + 1] = g[rgb[i]];
      out[i * 4 + 2] = b[rgb[i]];
      out[i * 4 + 3] = 255;
    }
    return out;
  }

  // Rasterize up to 4 local masks (Linear, Radial, Brush) into a packed 384x384 RGBA texture
  function rasterizeMasksRGBA(masks, size) {
    const S = size || 384;
    const out = new Uint8Array(S * S * 4);
    const list = (masks || []).slice(0, MAX_MASKS);
    if (!list.length) return out;

    const tmp = document.createElement('canvas');
    tmp.width = S;
    tmp.height = S;
    const ctx = tmp.getContext('2d', { willReadFrequently: true });

    list.forEach((m, ch) => {
      if (!m || !m.enabled) return;
      ctx.clearRect(0, 0, S, S);
      const feather = Math.max(0.04, (m.feather != null ? m.feather : 50) / 100);

      if (m.type === 'linear') {
        const x1 = (m.x1 != null ? m.x1 : 0.5) * S;
        const y1 = (m.y1 != null ? m.y1 : 0.12) * S;
        const x2 = (m.x2 != null ? m.x2 : 0.5) * S;
        const y2 = (m.y2 != null ? m.y2 : 0.58) * S;
        const grad = ctx.createLinearGradient(x1, y1, x2, y2);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(Math.max(0.05, 1 - feather), 'rgba(255,255,255,0.85)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, S, S);
      } else if (m.type === 'radial') {
        const cx = (m.cx != null ? m.cx : 0.5) * S;
        const cy = (m.cy != null ? m.cy : 0.45) * S;
        const rx = Math.max(8, (m.rx != null ? m.rx : 0.28) * S);
        const ry = Math.max(8, (m.ry != null ? m.ry : 0.28) * S);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(rx, ry);
        const innerR = Math.max(0, 1 - feather);
        const grad = ctx.createRadialGradient(0, 0, innerR, 0, 0, 1);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, 1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (m.type === 'brush' && Array.isArray(m.strokes)) {
        m.strokes.forEach((st) => {
          const px = st.x * S;
          const py = st.y * S;
          const rad = Math.max(4, (st.r || 0.08) * S);
          ctx.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over';
          const grad = ctx.createRadialGradient(px, py, rad * Math.max(0.05, 1 - feather), px, py, rad);
          grad.addColorStop(0, 'rgba(255,255,255,1)');
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.globalCompositeOperation = 'source-over';
      }

      const imgData = ctx.getImageData(0, 0, S, S).data;
      for (let p = 0; p < S * S; p++) {
        let aVal = imgData[p * 4 + 3];
        if (m.invert) aVal = 255 - aVal;
        out[p * 4 + ch] = aVal;
      }
    });

    return out;
  }

  const VERT_SRC = `#version 300 es
  precision highp float;
  in vec2 a_pos;
  out vec2 v_uv;
  void main() {
    v_uv = a_pos * 0.5 + 0.5;
    v_uv.y = 1.0 - v_uv.y;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }`;

  const FRAG_SRC = `#version 300 es
  precision highp float;
  precision highp int;

  in vec2 v_uv;
  out vec4 outColor;

  uniform sampler2D u_tex;
  uniform sampler2D u_curveTex;
  uniform sampler2D u_maskTex;
  uniform vec2 u_texel;

  // Light
  uniform float u_exposure;
  uniform float u_contrast;
  uniform float u_highlights;
  uniform float u_shadows;
  uniform float u_whites;
  uniform float u_blacks;

  // Color
  uniform float u_temp;
  uniform float u_tint;
  uniform float u_vibrance;
  uniform float u_saturation;
  uniform float u_monochrome;

  // HSL 8-band mixer
  uniform float u_hslHue[8];
  uniform float u_hslSat[8];
  uniform float u_hslLum[8];

  // Color Grading
  uniform vec3 u_gradeSh;
  uniform vec3 u_gradeMid;
  uniform vec3 u_gradeHi;

  // Detail & Effects
  uniform float u_clarity;
  uniform float u_texture;
  uniform float u_dehaze;
  uniform float u_sharpen;
  uniform float u_vignette;
  uniform float u_vignetteMid;
  uniform float u_grain;

  // Geometry, Perspective & Lens
  uniform float u_angleRad;
  uniform vec2 u_flip;
  uniform float u_zoom;
  uniform float u_lensDist;
  uniform vec2 u_persp;

  // Step 3: Camera Calibration (RGB Primaries)
  uniform float u_calShadowTint;
  uniform vec2 u_calRed;
  uniform vec2 u_calGreen;
  uniform vec2 u_calBlue;

  // Step 2: 4 Local Masks (A = exposure, contrast, highlights, shadows; B = temp, sat, clarity, dehaze)
  uniform int u_maskCount;
  uniform vec4 u_maskA[4];
  uniform vec4 u_maskB[4];
  uniform int u_overlayMaskIdx; // -1 = none, 0..3 = ruby mask preview

  const vec3 LUMA_W = vec3(0.2126, 0.7152, 0.0722);
  const float HSL_CENTERS[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 235.0, 275.0, 320.0);
  const float HSL_WIDTHS[8]  = float[8](38.0, 34.0, 42.0, 56.0, 52.0, 48.0, 44.0, 44.0);

  vec3 srgbToLin(vec3 c) { return pow(max(c, vec3(1e-5)), vec3(2.2)); }
  vec3 linToSrgb(vec3 c) { return pow(max(c, vec3(1e-5)), vec3(1.0 / 2.2)); }

  vec3 rgbToHsl(vec3 c) {
    float maxC = max(c.r, max(c.g, c.b));
    float minC = min(c.r, min(c.g, c.b));
    float l = (maxC + minC) * 0.5;
    float d = maxC - minC;
    if (d < 1e-5) return vec3(0.0, 0.0, l);
    float s = l > 0.5 ? d / max(1e-5, 2.0 - maxC - minC) : d / max(1e-5, maxC + minC);
    float h = 0.0;
    if (maxC == c.r) h = mod((c.g - c.b) / d, 6.0);
    else if (maxC == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h *= 60.0;
    if (h < 0.0) h += 360.0;
    return vec3(h, s, l);
  }

  float hue2rgb(float p, float q, float t) {
    if (t < 0.0) t += 1.0;
    if (t > 1.0) t -= 1.0;
    if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
    if (t < 0.5) return q;
    if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
    return p;
  }

  vec3 hslToRgb(vec3 hsl) {
    float h = mod(hsl.x, 360.0) / 360.0;
    float s = clamp(hsl.y, 0.0, 1.0);
    float l = clamp(hsl.z, 0.0, 1.0);
    if (s < 1e-5) return vec3(l);
    float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
    float p = 2.0 * l - q;
    return vec3(hue2rgb(p, q, h + 1.0 / 3.0), hue2rgb(p, q, h), hue2rgb(p, q, h - 1.0 / 3.0));
  }

  float bandWeight(float hue, float center, float width) {
    float diff = abs(hue - center);
    diff = min(diff, 360.0 - diff);
    float t = clamp(1.0 - diff / width, 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  vec3 gradeTint(float hueDeg) {
    return hslToRgb(vec3(hueDeg, 0.85, 0.5)) - vec3(0.5);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec2 uv = v_uv - 0.5;
    uv *= u_flip;
    // Perspective Vertical & Horizontal keystone
    float pv = u_persp.x * 0.0055;
    float ph = u_persp.y * 0.0055;
    float denom = max(0.25, 1.0 + uv.y * pv + uv.x * ph);
    uv = uv / denom;
    // Radial Lens Distortion (barrel / pincushion)
    if (abs(u_lensDist) > 0.5) {
      float k = u_lensDist * 0.0042;
      float r2 = dot(uv, uv);
      uv *= (1.0 + k * r2);
      if (k < 0.0) uv /= (1.0 + k * 0.35);
    }
    float ca = cos(u_angleRad);
    float sa = sin(u_angleRad);
    uv = mat2(ca, -sa, sa, ca) * uv;
    uv /= max(0.2, u_zoom);
    uv += 0.5;

    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      outColor = vec4(0.02, 0.03, 0.04, 1.0);
      return;
    }

    vec4 src = texture(u_tex, uv);
    vec3 c = srgbToLin(src.rgb);

    // Local mask weights (in display space v_uv) — unrolled for strict mobile GLSL ES 3.00 drivers
    vec4 mCov = (u_maskCount > 0) ? texture(u_maskTex, v_uv) : vec4(0.0);
    float locExp = 0.0, locCon = 0.0, locHi = 0.0, locSh = 0.0;
    float locTemp = 0.0, locSat = 0.0, locClar = 0.0, locDehaze = 0.0;
    if (u_maskCount > 0 && mCov.r > 0.002) {
      float w = mCov.r;
      locExp += w * u_maskA[0].x; locCon += w * u_maskA[0].y; locHi += w * u_maskA[0].z; locSh += w * u_maskA[0].w;
      locTemp += w * u_maskB[0].x; locSat += w * u_maskB[0].y; locClar += w * u_maskB[0].z; locDehaze += w * u_maskB[0].w;
    }
    if (u_maskCount > 1 && mCov.g > 0.002) {
      float w = mCov.g;
      locExp += w * u_maskA[1].x; locCon += w * u_maskA[1].y; locHi += w * u_maskA[1].z; locSh += w * u_maskA[1].w;
      locTemp += w * u_maskB[1].x; locSat += w * u_maskB[1].y; locClar += w * u_maskB[1].z; locDehaze += w * u_maskB[1].w;
    }
    if (u_maskCount > 2 && mCov.b > 0.002) {
      float w = mCov.b;
      locExp += w * u_maskA[2].x; locCon += w * u_maskA[2].y; locHi += w * u_maskA[2].z; locSh += w * u_maskA[2].w;
      locTemp += w * u_maskB[2].x; locSat += w * u_maskB[2].y; locClar += w * u_maskB[2].z; locDehaze += w * u_maskB[2].w;
    }
    if (u_maskCount > 3 && mCov.a > 0.002) {
      float w = mCov.a;
      locExp += w * u_maskA[3].x; locCon += w * u_maskA[3].y; locHi += w * u_maskA[3].z; locSh += w * u_maskA[3].w;
      locTemp += w * u_maskB[3].x; locSat += w * u_maskB[3].y; locClar += w * u_maskB[3].z; locDehaze += w * u_maskB[3].w;
    }

    // 1. White Balance (Global + Local)
    float temp = (u_temp + locTemp) * 0.01;
    float tint = u_tint * 0.01;
    c.r *= 1.0 + temp * 0.32 + tint * 0.10;
    c.g *= 1.0 - tint * 0.22;
    c.b *= 1.0 - temp * 0.32 + tint * 0.10;
    c = max(c, vec3(0.0));

    // 1b. Camera Calibration (RGB Primary Hue/Sat Matrix + Shadow Tint)
    if (abs(u_calShadowTint) > 0.5 || abs(u_calRed.x) > 0.5 || abs(u_calRed.y) > 0.5 ||
        abs(u_calGreen.x) > 0.5 || abs(u_calGreen.y) > 0.5 || abs(u_calBlue.x) > 0.5 || abs(u_calBlue.y) > 0.5) {
      float rH = u_calRed.x * 0.0032,   rS = u_calRed.y * 0.0045;
      float gH = u_calGreen.x * 0.0032, gS = u_calGreen.y * 0.0045;
      float bH = u_calBlue.x * 0.0032,  bS = u_calBlue.y * 0.0045;

      vec3 rCol = vec3(1.0 + rS * 0.5, max(0.0, rH), max(0.0, -rH) * 0.85) - vec3(0.0, rS * 0.25, rS * 0.25);
      vec3 gCol = vec3(max(0.0, -gH) * 0.85, 1.0 + gS * 0.5, max(0.0, gH)) - vec3(gS * 0.25, 0.0, gS * 0.25);
      vec3 bCol = vec3(max(0.0, bH) * 0.85, max(0.0, -bH), 1.0 + bS * 0.5) - vec3(bS * 0.25, bS * 0.25, 0.0);

      c = max(vec3(0.0), c.r * rCol + c.g * gCol + c.b * bCol);

      if (abs(u_calShadowTint) > 0.5) {
        float st = u_calShadowTint * 0.0018;
        float shW = pow(clamp(1.0 - dot(c, LUMA_W) * 2.2, 1e-5, 1.0), 1.8);
        c.g = max(0.0, c.g - st * shW);
        c.r = max(0.0, c.r + st * 0.5 * shW);
        c.b = max(0.0, c.b + st * 0.5 * shW);
      }
    }

    // 2. Exposure (Global + Local)
    c *= exp2(u_exposure + locExp);

    // 3. Dehaze (Global + Local)
    float totalDehaze = u_dehaze + locDehaze;
    if (abs(totalDehaze) > 0.5) {
      float dh = totalDehaze * 0.01;
      float minC = min(c.r, min(c.g, c.b));
      vec3 air = vec3(0.85);
      if (dh > 0.0) c = max(vec3(0.0), (c - minC * dh * 0.42) / max(0.35, 1.0 - dh * 0.38));
      else c = mix(c, air, -dh * 0.35);
    }

    c = clamp(linToSrgb(c), 0.0, 1.0);

    // 4. Highlights, Shadows, Whites, Blacks (Global + Local)
    float lum = dot(c, LUMA_W);
    float shMask = pow(max(1e-5, 1.0 - lum), 2.2);
    float hiMask = pow(max(1e-5, lum), 2.2);
    float bkMask = pow(clamp(1.0 - lum * 2.2, 1e-5, 1.0), 2.0);
    float whMask = pow(clamp((lum - 0.55) * 2.22, 1e-5, 1.0), 2.0);

    float toneDelta =
      ((u_shadows + locSh) * 0.0055) * shMask +
      ((u_highlights + locHi) * 0.0055) * hiMask +
      (u_blacks * 0.0045) * bkMask +
      (u_whites * 0.0045) * whMask;
    c = clamp(c + toneDelta, 0.0, 1.0);

    // 5. Contrast (Global + Local)
    float totalContrast = u_contrast + locCon;
    if (abs(totalContrast) > 0.5) {
      float k = totalContrast * 0.01;
      float slope = k >= 0.0 ? (1.0 + k * 0.85) : (1.0 + k * 0.55);
      c = clamp((c - 0.5) * slope + 0.5, 0.0, 1.0);
    }

    // 6. Tone Curve LUT
    float cr = texture(u_curveTex, vec2(c.r, 0.5)).r;
    float cg = texture(u_curveTex, vec2(c.g, 0.5)).g;
    float cb = texture(u_curveTex, vec2(c.b, 0.5)).b;
    c = vec3(cr, cg, cb);

    // 7. Clarity, Texture & Sharpening (Global + Local Clarity)
    float totalClarity = u_clarity + locClar;
    if (abs(totalClarity) > 0.5 || abs(u_texture) > 0.5 || u_sharpen > 0.5) {
      vec3 blurFine = (
        texture(u_tex, uv + vec2(u_texel.x, 0.0)).rgb +
        texture(u_tex, uv - vec2(u_texel.x, 0.0)).rgb +
        texture(u_tex, uv + vec2(0.0, u_texel.y)).rgb +
        texture(u_tex, uv - vec2(0.0, u_texel.y)).rgb
      ) * 0.25;
      vec3 blurMid = (
        texture(u_tex, uv + vec2(u_texel.x * 3.0, u_texel.y * 3.0)).rgb +
        texture(u_tex, uv + vec2(-u_texel.x * 3.0, u_texel.y * 3.0)).rgb +
        texture(u_tex, uv + vec2(u_texel.x * 3.0, -u_texel.y * 3.0)).rgb +
        texture(u_tex, uv + vec2(-u_texel.x * 3.0, -u_texel.y * 3.0)).rgb
      ) * 0.25;
      vec3 detailFine = src.rgb - blurFine;
      vec3 detailMid = src.rgb - blurMid;
      float midWeight = 4.0 * lum * (1.0 - lum);
      c += detailMid * (totalClarity * 0.0085) * midWeight;
      c += detailFine * (u_texture * 0.0065 + u_sharpen * 0.011);
      c = clamp(c, 0.0, 1.0);
    }

    // 8. 8-Band HSL Color Mixer
    vec3 hsl = rgbToHsl(c);
    if (hsl.y > 0.015) {
      float dH = 0.0, dS = 0.0, dL = 0.0;
      for (int i = 0; i < 8; i++) {
        float w = bandWeight(hsl.x, HSL_CENTERS[i], HSL_WIDTHS[i]);
        dH += w * u_hslHue[i];
        dS += w * u_hslSat[i];
        dL += w * u_hslLum[i];
      }
      hsl.x = mod(hsl.x + dH * 0.35 + 360.0, 360.0);
      hsl.y = clamp(hsl.y * (1.0 + dS * 0.01), 0.0, 1.0);
      hsl.z = clamp(hsl.z + dL * 0.0032 * hsl.y, 0.0, 1.0);
      c = hslToRgb(hsl);
    }

    // 9. Vibrance & Saturation (Global + Local Sat)
    float gray = dot(c, LUMA_W);
    if (abs(u_vibrance) > 0.5) {
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float curSat = mx - mn;
      float vibAmt = (u_vibrance * 0.01) * (1.0 - curSat) * 0.85;
      c = mix(vec3(gray), c, 1.0 + vibAmt);
    }
    float totalSat = u_saturation + locSat;
    if (abs(totalSat) > 0.5) {
      c = mix(vec3(gray), c, 1.0 + totalSat * 0.01);
    }
    c = clamp(c, 0.0, 1.0);

    // 10. Monochrome (B&W)
    if (u_monochrome > 0.5) {
      c = vec3(dot(c, vec3(0.299, 0.587, 0.114)));
    }

    // 11. 3-Way Color Grading
    float gLum = dot(c, LUMA_W);
    float wSh = pow(clamp(1.0 - gLum * 1.6, 1e-5, 1.0), 1.6);
    float wHi = pow(clamp((gLum - 0.35) * 1.54, 1e-5, 1.0), 1.6);
    float wMid = clamp(1.0 - wSh - wHi, 0.0, 1.0);
    if (u_gradeSh.y > 0.005 || abs(u_gradeSh.z) > 0.005) {
      c += gradeTint(u_gradeSh.x) * (u_gradeSh.y * 0.32 * wSh) + (u_gradeSh.z * 0.16 * wSh);
    }
    if (u_gradeMid.y > 0.005 || abs(u_gradeMid.z) > 0.005) {
      c += gradeTint(u_gradeMid.x) * (u_gradeMid.y * 0.28 * wMid) + (u_gradeMid.z * 0.14 * wMid);
    }
    if (u_gradeHi.y > 0.005 || abs(u_gradeHi.z) > 0.005) {
      c += gradeTint(u_gradeHi.x) * (u_gradeHi.y * 0.32 * wHi) + (u_gradeHi.z * 0.16 * wHi);
    }
    c = clamp(c, 0.0, 1.0);

    // 12. Vignette
    if (abs(u_vignette) > 0.5) {
      vec2 d = (v_uv - 0.5) * 1.42;
      float dist = length(d);
      float mid = mix(0.22, 0.88, clamp(u_vignetteMid * 0.01, 0.0, 1.0));
      float vig = smoothstep(mid, 1.25, dist);
      float amt = u_vignette * 0.01;
      if (amt < 0.0) c *= (1.0 + amt * 0.85 * vig);
      else c = mix(c, vec3(1.0), amt * 0.72 * vig);
    }

    // 13. Film Grain
    if (u_grain > 0.5) {
      float n = (hash12(gl_FragCoord.xy) - 0.5) * 2.0;
      float gAmt = u_grain * 0.0024 * (0.55 + 0.45 * (1.0 - abs(gLum * 2.0 - 1.0)));
      c = clamp(c + n * gAmt, 0.0, 1.0);
    }

    // 14. Optional Ruby Mask Overlay (for preview while editing a mask)
    if (u_overlayMaskIdx >= 0 && u_overlayMaskIdx < 4) {
      float ov = 0.0;
      if (u_overlayMaskIdx == 0) ov = mCov.r;
      else if (u_overlayMaskIdx == 1) ov = mCov.g;
      else if (u_overlayMaskIdx == 2) ov = mCov.b;
      else if (u_overlayMaskIdx == 3) ov = mCov.a;
      c = mix(c, vec3(1.0, 0.28, 0.22), ov * 0.46);
    }

    outColor = vec4(c, src.a);
  }`;

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error('WebGL shader compile error: ' + log);
    }
    return sh;
  }

  function probeWebGL2Support() {
    try {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      const gl = probe.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false });
      if (!gl) return false;
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      const ok = !!gl.getProgramParameter(prog, gl.LINK_STATUS);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return ok;
    } catch (err) {
      console.warn('CeloraDarkroom WebGL2 probe failed, using 2D fallback:', err);
      return false;
    }
  }

  class CeloraDarkroomEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = null;
      this.ctx2d = null;
      this.useWebGL = false;
      this.image = null;
      this.sourceCanvas = null;
      this.adj = createDefaultAdjustments();
      this.showOriginal = false;
      this.overlayMaskIdx = -1;
      this._maskDirty = true;

      // Probe WebGL2 + shader compile on an offscreen canvas first so we NEVER lock
      // the visible <canvas> to a broken WebGL context (which makes getContext('2d') return null).
      if (probeWebGL2Support()) {
        this.gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: true });
        if (this.gl) {
          try {
            this._initGL();
            this.useWebGL = true;
            canvas.addEventListener('webglcontextlost', (e) => {
              e.preventDefault();
            }, false);
            canvas.addEventListener('webglcontextrestored', () => {
              try {
                this._initGL();
                this._maskDirty = true;
                this._lastGeomKey = '';
                if (this.image) {
                  this._uploadPreparedTexture(1440);
                  this.render();
                }
              } catch (_) {}
            }, false);
          } catch (err) {
            console.warn('CeloraDarkroom WebGL2 init error:', err);
            this.useWebGL = false;
          }
        }
      }
      if (!this.useWebGL) {
        this.ctx2d = canvas.getContext('2d', { willReadFrequently: true });
      }
    }

    _initGL() {
      const gl = this.gl;
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog));
      }
      this.prog = prog;
      gl.useProgram(prog);

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const posLoc = gl.getAttribLocation(prog, 'a_pos');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      this.tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      this.curveTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      this.maskTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

      this.u = {};
      const names = [
        'u_tex', 'u_curveTex', 'u_maskTex', 'u_texel',
        'u_exposure', 'u_contrast', 'u_highlights', 'u_shadows', 'u_whites', 'u_blacks',
        'u_temp', 'u_tint', 'u_vibrance', 'u_saturation', 'u_monochrome',
        'u_hslHue', 'u_hslSat', 'u_hslLum',
        'u_gradeSh', 'u_gradeMid', 'u_gradeHi',
        'u_clarity', 'u_texture', 'u_dehaze', 'u_sharpen',
        'u_vignette', 'u_vignetteMid', 'u_grain',
        'u_angleRad', 'u_flip', 'u_zoom', 'u_lensDist', 'u_persp', 'u_calShadowTint', 'u_calRed', 'u_calGreen', 'u_calBlue',
        'u_maskCount', 'u_maskA', 'u_maskB', 'u_overlayMaskIdx'
      ];
      names.forEach((n) => { this.u[n] = gl.getUniformLocation(prog, n); });
    }

    markMasksDirty() {
      this._maskDirty = true;
    }

    setImage(img) {
      this.image = img;
      this._maskDirty = true;
      this._uploadPreparedTexture(1440);
      this.render();
    }

    _prepareOrientedCanvas(img, maxDim) {
      const rot = ((this.adj.rotate || 0) % 360 + 360) % 360;
      const swap = rot === 90 || rot === 270;
      const rawW = img.naturalWidth || img.width || 1;
      const rawH = img.naturalHeight || img.height || 1;
      let w = swap ? rawH : rawW;
      let h = swap ? rawW : rawH;

      let cw = w, ch = h;
      const aspectMap = { '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9, '9:16': 9 / 16, '3:2': 3 / 2 };
      const targetRatio = aspectMap[this.adj.aspect];
      if (targetRatio) {
        const curRatio = w / h;
        if (curRatio > targetRatio) cw = Math.round(h * targetRatio);
        else ch = Math.round(w / targetRatio);
      }

      const scale = maxDim ? Math.min(1, maxDim / Math.max(cw, ch)) : 1;
      const outW = Math.max(1, Math.round(cw * scale));
      const outH = Math.max(1, Math.round(ch * scale));

      const tmp = document.createElement('canvas');
      tmp.width = outW;
      tmp.height = outH;
      const ctx = tmp.getContext('2d');
      ctx.save();
      ctx.translate(outW / 2, outH / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(img, -(rawW * scale) / 2, -(rawH * scale) / 2, rawW * scale, rawH * scale);
      ctx.restore();
      return tmp;
    }

    _uploadPreparedTexture(maxDim) {
      if (!this.image) return;
      const prep = this._prepareOrientedCanvas(this.image, maxDim);
      this.sourceCanvas = prep;
      this.canvas.width = prep.width;
      this.canvas.height = prep.height;

      if (this.useWebGL) {
        const gl = this.gl;
        gl.viewport(0, 0, prep.width, prep.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, prep);
      }
      this._lastGeomKey = `${this.adj.rotate}|${this.adj.aspect}|${maxDim}`;
    }

    render() {
      if (!this.image) return;
      const geomKey = `${this.adj.rotate}|${this.adj.aspect}|1440`;
      if (this._lastGeomKey !== geomKey) {
        this._uploadPreparedTexture(1440);
      }
      const activeAdj = this.showOriginal ? createDefaultAdjustments() : this.adj;
      if (this.useWebGL) this._renderGL(activeAdj);
      else this._render2D(activeAdj);
    }

    _renderGL(a) {
      const gl = this.gl;
      if (!gl || gl.isContextLost()) return;
      gl.useProgram(this.prog);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);

      const curveRGBA = buildCombinedCurveRGBA(a.curve);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveRGBA);

      const masks = Array.isArray(a.masks) ? a.masks.slice(0, MAX_MASKS) : [];
      if (this._maskDirty && !this.showOriginal) {
        const mSize = masks.length ? 384 : 1;
        const mRGBA = masks.length ? rasterizeMasksRGBA(masks, mSize) : new Uint8Array([0, 0, 0, 0]);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, mSize, mSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, mRGBA);
        this._maskDirty = false;
      }

      gl.uniform1i(this.u.u_tex, 0);
      gl.uniform1i(this.u.u_curveTex, 1);
      gl.uniform1i(this.u.u_maskTex, 2);
      gl.uniform2f(this.u.u_texel, 1 / Math.max(1, this.canvas.width), 1 / Math.max(1, this.canvas.height));

      gl.uniform1f(this.u.u_exposure, a.exposure || 0);
      gl.uniform1f(this.u.u_contrast, a.contrast || 0);
      gl.uniform1f(this.u.u_highlights, a.highlights || 0);
      gl.uniform1f(this.u.u_shadows, a.shadows || 0);
      gl.uniform1f(this.u.u_whites, a.whites || 0);
      gl.uniform1f(this.u.u_blacks, a.blacks || 0);

      gl.uniform1f(this.u.u_temp, a.temperature || 0);
      gl.uniform1f(this.u.u_tint, a.tint || 0);
      gl.uniform1f(this.u.u_vibrance, a.vibrance || 0);
      gl.uniform1f(this.u.u_saturation, a.saturation || 0);
      gl.uniform1f(this.u.u_monochrome, a.monochrome ? 1.0 : 0.0);

      gl.uniform1fv(this.u.u_hslHue, new Float32Array((a.hsl && a.hsl.hue) || [0,0,0,0,0,0,0,0]));
      gl.uniform1fv(this.u.u_hslSat, new Float32Array((a.hsl && a.hsl.sat) || [0,0,0,0,0,0,0,0]));
      gl.uniform1fv(this.u.u_hslLum, new Float32Array((a.hsl && a.hsl.lum) || [0,0,0,0,0,0,0,0]));

      const gSh = (a.grade && a.grade.shadows) || { h: 0, s: 0, l: 0 };
      const gMid = (a.grade && a.grade.midtones) || { h: 0, s: 0, l: 0 };
      const gHi = (a.grade && a.grade.highlights) || { h: 0, s: 0, l: 0 };
      gl.uniform3f(this.u.u_gradeSh, gSh.h, (gSh.s || 0) * 0.01, (gSh.l || 0) * 0.01);
      gl.uniform3f(this.u.u_gradeMid, gMid.h, (gMid.s || 0) * 0.01, (gMid.l || 0) * 0.01);
      gl.uniform3f(this.u.u_gradeHi, gHi.h, (gHi.s || 0) * 0.01, (gHi.l || 0) * 0.01);

      gl.uniform1f(this.u.u_clarity, a.clarity || 0);
      gl.uniform1f(this.u.u_texture, a.texture || 0);
      gl.uniform1f(this.u.u_dehaze, a.dehaze || 0);
      gl.uniform1f(this.u.u_sharpen, a.sharpen || 0);
      gl.uniform1f(this.u.u_vignette, a.vignette || 0);
      gl.uniform1f(this.u.u_vignetteMid, a.vignetteMidpoint != null ? a.vignetteMidpoint : 50);
      gl.uniform1f(this.u.u_grain, a.grain || 0);

      const rad = ((a.straighten || 0) * Math.PI) / 180;
      const pScale = (a.perspScale != null ? a.perspScale : 100) * 0.01;
      const zoom = (1.0 + Math.abs(Math.sin(rad)) * 0.65) * pScale;
      gl.uniform1f(this.u.u_angleRad, rad);
      gl.uniform2f(this.u.u_flip, a.flipH ? -1.0 : 1.0, a.flipV ? -1.0 : 1.0);
      gl.uniform1f(this.u.u_zoom, zoom);
      gl.uniform1f(this.u.u_lensDist, a.lensDistortion || 0);
      gl.uniform2f(this.u.u_persp, a.perspV || 0, a.perspH || 0);

      const cal = a.calibration || {};
      gl.uniform1f(this.u.u_calShadowTint, cal.shadowsTint || 0);
      gl.uniform2f(this.u.u_calRed, cal.redHue || 0, cal.redSat || 0);
      gl.uniform2f(this.u.u_calGreen, cal.greenHue || 0, cal.greenSat || 0);
      gl.uniform2f(this.u.u_calBlue, cal.blueHue || 0, cal.blueSat || 0);

      // Local Mask Uniforms
      const mA = new Float32Array(16);
      const mB = new Float32Array(16);
      masks.forEach((m, i) => {
        mA[i * 4 + 0] = m.exposure || 0;
        mA[i * 4 + 1] = m.contrast || 0;
        mA[i * 4 + 2] = m.highlights || 0;
        mA[i * 4 + 3] = m.shadows || 0;
        mB[i * 4 + 0] = m.temperature || 0;
        mB[i * 4 + 1] = m.saturation || 0;
        mB[i * 4 + 2] = m.clarity || 0;
        mB[i * 4 + 3] = m.dehaze || 0;
      });
      gl.uniform1i(this.u.u_maskCount, this.showOriginal ? 0 : masks.length);
      gl.uniform4fv(this.u.u_maskA, mA);
      gl.uniform4fv(this.u.u_maskB, mB);
      gl.uniform1i(this.u.u_overlayMaskIdx, this.showOriginal ? -1 : this.overlayMaskIdx);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    _render2D(a) {
      const ctx = this.ctx2d;
      if (!ctx || !this.sourceCanvas) return;
      const w = this.canvas.width, h = this.canvas.height;
      ctx.save();
      ctx.clearRect(0, 0, w, h);
      const bright = Math.pow(2, (a.exposure || 0) * 0.45);
      const contr = 1 + (a.contrast || 0) * 0.008;
      const sat = a.monochrome ? 0 : Math.max(0, 1 + ((a.saturation || 0) + (a.vibrance || 0) * 0.6) * 0.01);
      ctx.filter = `brightness(${bright.toFixed(3)}) contrast(${contr.toFixed(3)}) saturate(${sat.toFixed(3)})`;
      ctx.translate(w / 2, h / 2);
      ctx.scale(a.flipH ? -1 : 1, a.flipV ? -1 : 1);
      if (a.straighten) ctx.rotate((a.straighten * Math.PI) / 180);
      ctx.drawImage(this.sourceCanvas, -w / 2, -h / 2, w, h);
      ctx.restore();
    }

    exportFullRes(mimeType, quality) {
      if (!this.image) return null;
      const expCanvas = document.createElement('canvas');
      const expEngine = new CeloraDarkroomEngine(expCanvas);
      expEngine.adj = cloneAdjustments(this.adj);
      expEngine.overlayMaskIdx = -1; // never bake ruby preview overlay into export
      expEngine._maskDirty = true;
      expEngine.image = this.image;
      expEngine._uploadPreparedTexture(3200);
      expEngine._lastGeomKey = `${expEngine.adj.rotate}|${expEngine.adj.aspect}|1440`;
      expEngine.render();
      return expCanvas.toDataURL(mimeType || 'image/jpeg', quality != null ? quality : 0.94);
    }
  }

  function computeAutoTone(img) {
    const c = document.createElement('canvas');
    c.width = 160; c.height = 160;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 160, 160);
    const data = ctx.getImageData(0, 0, 160, 160).data;
    const lums = [];
    let sumSat = 0;
    const count = 160 * 160;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      lums.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
      sumSat += Math.max(r, g, b) - Math.min(r, g, b);
    }
    lums.sort((a, b) => a - b);
    const p02 = lums[Math.floor(count * 0.02)];
    const p50 = lums[Math.floor(count * 0.50)];
    const p98 = lums[Math.floor(count * 0.98)];
    const avgSat = sumSat / count;

    return {
      exposure: Math.max(-1.6, Math.min(1.6, Math.round(((0.48 - p50) * 1.9) * 20) / 20)),
      contrast: Math.max(-20, Math.min(34, Math.round((0.76 - (p98 - p02)) * 55))),
      highlights: p98 > 0.92 ? -Math.min(45, Math.round((p98 - 0.88) * 320)) : 8,
      shadows: p02 < 0.08 ? Math.min(42, Math.round((0.12 - p02) * 260)) : -4,
      whites: p98 < 0.9 ? Math.min(28, Math.round((0.95 - p98) * 110)) : -8,
      blacks: p02 > 0.06 ? -Math.min(24, Math.round((p02 - 0.03) * 140)) : 6,
      vibrance: avgSat < 0.28 ? Math.min(28, Math.round((0.30 - avgSat) * 110)) : 6,
      clarity: 10
    };
  }

  function renderHistogram(sourceCanvas, histCanvas) {
    if (!sourceCanvas || !histCanvas) return;
    const sample = document.createElement('canvas');
    sample.width = 128; sample.height = 96;
    const sctx = sample.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(sourceCanvas, 0, 0, 128, 96);
    const data = sctx.getImageData(0, 0, 128, 96).data;

    const bins = 64;
    const rB = new Uint32Array(bins), gB = new Uint32Array(bins), bB = new Uint32Array(bins), lB = new Uint32Array(bins);
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
      rB[r >> 2]++; gB[g >> 2]++; bB[b >> 2]++; lB[l >> 2]++;
    }
    let peak = 1;
    for (let i = 1; i < bins - 1; i++) {
      if (rB[i] > peak) peak = rB[i];
      if (gB[i] > peak) peak = gB[i];
      if (bB[i] > peak) peak = bB[i];
      if (lB[i] > peak) peak = lB[i];
    }

    const w = histCanvas.width, h = histCanvas.height;
    const ctx = histCanvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    for (let q = 1; q <= 3; q++) {
      const x = Math.round((w * q) / 4) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    function drawChannel(arr, fill, stroke) {
      ctx.beginPath(); ctx.moveTo(0, h);
      for (let i = 0; i < bins; i++) {
        ctx.lineTo((i / (bins - 1)) * w, h - Math.min(1, arr[i] / peak) * (h - 4));
      }
      ctx.lineTo(w, h); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.strokeStyle = stroke; ctx.lineWidth = 1.1; ctx.stroke();
    }
    ctx.globalCompositeOperation = 'screen';
    drawChannel(rB, 'rgba(239,68,68,0.28)', 'rgba(248,113,113,0.75)');
    drawChannel(gB, 'rgba(34,197,94,0.26)', 'rgba(74,222,128,0.75)');
    drawChannel(bB, 'rgba(59,130,246,0.28)', 'rgba(96,165,250,0.75)');
    ctx.globalCompositeOperation = 'source-over';
    drawChannel(lB, 'rgba(255,255,255,0.12)', 'rgba(255,255,255,0.45)');
  }

  function computeAutoWhiteBalance(img) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 128, 128);
    const data = ctx.getImageData(0, 0, 128, 128).data;
    let sumR = 0, sumG = 0, sumB = 0, weight = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      // Weight mid-to-bright, low-saturation pixels strongest (neutral surfaces)
      if (lum > 0.14 && lum < 0.94 && sat < 0.35) {
        const w = (1.0 - sat * 2.0) * (0.4 + lum * 0.6);
        sumR += r * w; sumG += g * w; sumB += b * w; weight += w;
      }
    }
    if (weight < 1) return { temperature: 0, tint: 0 };
    const avgR = sumR / weight, avgG = sumG / weight, avgB = sumB / weight;
    const avg = (avgR + avgG + avgB) / 3;
    const temperature = Math.max(-75, Math.min(75, Math.round(((avgB - avgR) / Math.max(0.08, avg)) * 115)));
    const tint = Math.max(-60, Math.min(60, Math.round(((avgG - (avgR + avgB) * 0.5) / Math.max(0.08, avg)) * 135)));
    return { temperature, tint };
  }

  function pickWhiteBalanceAt(sourceCanvas, nx, ny) {
    if (!sourceCanvas) return { temperature: 0, tint: 0 };
    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    const w = sourceCanvas.width, h = sourceCanvas.height;
    const cx = Math.max(3, Math.min(w - 4, Math.round(nx * w)));
    const cy = Math.max(3, Math.min(h - 4, Math.round(ny * h)));
    const data = ctx.getImageData(cx - 3, cy - 3, 7, 7).data;
    let sumR = 0, sumG = 0, sumB = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      sumR += data[i] / 255; sumG += data[i + 1] / 255; sumB += data[i + 2] / 255; n++;
    }
    const r = sumR / n, g = sumG / n, b = sumB / n;
    const avg = Math.max(0.06, (r + g + b) / 3);
    const temperature = Math.max(-100, Math.min(100, Math.round(((b - r) / avg) * 140)));
    const tint = Math.max(-100, Math.min(100, Math.round(((g - (r + b) * 0.5) / avg) * 165)));
    return { temperature, tint };
  }

  global.CeloraDarkroom = {
    MAX_MASKS,
    HSL_BANDS,
    PRESETS,
    createMask,
    createDefaultAdjustments,
    cloneAdjustments,
    parseXmpPreset,
    buildCurveLUT,
    computeAutoTone,
    computeAutoWhiteBalance,
    pickWhiteBalanceAt,
    renderHistogram,
    CeloraDarkroomEngine
  };
})(window);
