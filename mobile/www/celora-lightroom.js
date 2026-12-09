/**
 * Celora Lightroom-Grade GPU Photo Edit Engine (WebGL2 + Canvas 2D Fallback)
 * Ported & adapted from LightPhotos' open-source (MIT/Apache-2.0) develop pipeline:
 * Exposure, Tone (Contrast/Highlights/Shadows/Whites/Blacks), White Balance,
 * Vibrance/Saturation, Monochrome, 4-Channel Cubic Spline Tone Curve,
 * 8-Band HSL Color Mixer, 3-Way Color Grading Wheels, Clarity/Texture/Dehaze/
 * Sharpening, Vignette, Film Grain, Crop/Straighten/Rotate/Flip, Auto-Tone,
 * Built-in Presets, and Live RGB Histogram.
 */
(function (global) {
  'use strict';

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

  function createDefaultAdjustments() {
    return {
      // Light
      exposure: 0,       // -5 .. +5 stops
      contrast: 0,       // -100 .. +100
      highlights: 0,     // -100 .. +100
      shadows: 0,        // -100 .. +100
      whites: 0,         // -100 .. +100
      blacks: 0,         // -100 .. +100
      // Color
      temperature: 0,    // -100 .. +100
      tint: 0,           // -100 .. +100
      vibrance: 0,       // -100 .. +100
      saturation: 0,     // -100 .. +100
      monochrome: false,
      // Tone Curve (4 channels)
      curve: {
        rgb: defaultCurvePoints(),
        r: defaultCurvePoints(),
        g: defaultCurvePoints(),
        b: defaultCurvePoints()
      },
      // 8-channel HSL Color Mixer (-100 .. +100)
      hsl: {
        hue: [0, 0, 0, 0, 0, 0, 0, 0],
        sat: [0, 0, 0, 0, 0, 0, 0, 0],
        lum: [0, 0, 0, 0, 0, 0, 0, 0]
      },
      // 3-way Color Grading (h: 0..360, s: 0..100, l: -100..100)
      grade: {
        shadows:    { h: 210, s: 0, l: 0 },
        midtones:   { h: 35,  s: 0, l: 0 },
        highlights: { h: 40,  s: 0, l: 0 }
      },
      // Detail & Effects
      clarity: 0,          // -100 .. +100
      texture: 0,          // -100 .. +100
      dehaze: 0,           // -100 .. +100
      sharpen: 0,          // 0 .. 100
      vignette: 0,         // -100 .. +100
      vignetteMidpoint: 50,// 0 .. 100
      grain: 0,            // 0 .. 100
      // Geometry
      rotate: 0,           // 0 | 90 | 180 | 270
      straighten: 0,       // -45 .. +45
      flipH: false,
      flipV: false,
      aspect: 'free'       // 'free' | '1:1' | '4:5' | '16:9' | '9:16' | '3:2'
    };
  }

  function cloneAdjustments(adj) {
    return JSON.parse(JSON.stringify(adj || createDefaultAdjustments()));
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
      name: 'Kodak Portra',
      swatch: 'linear-gradient(135deg,#f59e0b,#d97706,#78350f)',
      values: {
        exposure: 0.15, contrast: 8, highlights: -18, shadows: 22, whites: 10, blacks: -8,
        temperature: 14, tint: 6, vibrance: 16, saturation: -4, clarity: 6, grain: 18, vignette: -12,
        grade: { shadows: { h: 215, s: 12, l: -4 }, midtones: { h: 36, s: 14, l: 4 }, highlights: { h: 42, s: 16, l: 4 } }
      }
    },
    {
      id: 'velvia',
      name: 'Fuji Velvia',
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

  // Monotone Cubic Hermite Spline (Fritsch-Carlson) for 256-entry Tone Curve LUT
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
      if (ds[i - 1] * ds[i] <= 0) ms[i] = 0;
      else ms[i] = (ds[i - 1] + ds[i]) * 0.5;
    }
    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(ds[i]) < 1e-6) {
        ms[i] = 0;
        ms[i + 1] = 0;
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
        const t2 = t * t;
        const t3 = t2 * t;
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

  // Vertex Shader (WebGL2)
  const VERT_SRC = `#version 300 es
  in vec2 a_pos;
  out vec2 v_uv;
  void main() {
    v_uv = a_pos * 0.5 + 0.5;
    v_uv.y = 1.0 - v_uv.y;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }`;

  // Fragment Shader (WebGL2) - Ported LightPhotos develop pipeline
  const FRAG_SRC = `#version 300 es
  precision highp float;

  in vec2 v_uv;
  out vec4 outColor;

  uniform sampler2D u_tex;
  uniform sampler2D u_curveTex;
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

  // Color Grading (x=hueDeg, y=sat 0..1, z=lum -1..1)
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

  // Geometry
  uniform float u_angleRad;
  uniform vec2 u_flip;
  uniform float u_zoom;

  const vec3 LUMA_W = vec3(0.2126, 0.7152, 0.0722);

  vec3 srgbToLin(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(2.2));
  }
  vec3 linToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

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
    // Straighten + Flip
    vec2 uv = v_uv - 0.5;
    uv *= u_flip;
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

    // 1. White Balance (Temperature & Tint)
    float temp = u_temp * 0.01;
    float tint = u_tint * 0.01;
    c.r *= 1.0 + temp * 0.32 + tint * 0.10;
    c.g *= 1.0 - tint * 0.22;
    c.b *= 1.0 - temp * 0.32 + tint * 0.10;
    c = max(c, vec3(0.0));

    // 2. Exposure (in stops)
    c *= exp2(u_exposure);

    // 3. Dehaze (dark-channel atmospheric lift/cut)
    if (abs(u_dehaze) > 0.5) {
      float dh = u_dehaze * 0.01;
      float minC = min(c.r, min(c.g, c.b));
      vec3 air = vec3(0.85);
      if (dh > 0.0) {
        c = max(vec3(0.0), (c - minC * dh * 0.42) / max(0.35, 1.0 - dh * 0.38));
      } else {
        c = mix(c, air, -dh * 0.35);
      }
    }

    // Back to perceptual sRGB for tonal zone sculpting
    c = clamp(linToSrgb(c), 0.0, 1.0);

    // 4. Highlights, Shadows, Whites, Blacks
    float lum = dot(c, LUMA_W);
    float shMask = pow(1.0 - lum, 2.2);
    float hiMask = pow(lum, 2.2);
    float bkMask = pow(clamp(1.0 - lum * 2.2, 0.0, 1.0), 2.0);
    float whMask = pow(clamp((lum - 0.55) * 2.22, 0.0, 1.0), 2.0);

    float toneDelta =
      (u_shadows * 0.0055) * shMask +
      (u_highlights * 0.0055) * hiMask +
      (u_blacks * 0.0045) * bkMask +
      (u_whites * 0.0045) * whMask;
    c = clamp(c + toneDelta, 0.0, 1.0);

    // 5. Contrast (S-curve around 0.5)
    if (abs(u_contrast) > 0.5) {
      float k = u_contrast * 0.01;
      float slope = k >= 0.0 ? (1.0 + k * 0.85) : (1.0 + k * 0.55);
      c = clamp((c - 0.5) * slope + 0.5, 0.0, 1.0);
    }

    // 6. Tone Curve LUT (RGB + R/G/B)
    float cr = texture(u_curveTex, vec2(c.r, 0.5)).r;
    float cg = texture(u_curveTex, vec2(c.g, 0.5)).g;
    float cb = texture(u_curveTex, vec2(c.b, 0.5)).b;
    c = vec3(cr, cg, cb);

    // 7. Clarity, Texture & Sharpening (local multi-radius unsharp mask)
    if (abs(u_clarity) > 0.5 || abs(u_texture) > 0.5 || u_sharpen > 0.5) {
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
      c += detailMid * (u_clarity * 0.0085) * midWeight;
      c += detailFine * (u_texture * 0.0065 + u_sharpen * 0.011);
      c = clamp(c, 0.0, 1.0);
    }

    // 8. 8-Band HSL Color Mixer
    vec3 hsl = rgbToHsl(c);
    if (hsl.y > 0.015) {
      float centers[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 235.0, 275.0, 320.0);
      float widths[8]  = float[8](38.0, 34.0, 42.0, 56.0, 52.0, 48.0, 44.0, 44.0);
      float dH = 0.0, dS = 0.0, dL = 0.0;
      for (int i = 0; i < 8; i++) {
        float w = bandWeight(hsl.x, centers[i], widths[i]);
        dH += w * u_hslHue[i];
        dS += w * u_hslSat[i];
        dL += w * u_hslLum[i];
      }
      hsl.x = mod(hsl.x + dH * 0.35 + 360.0, 360.0);
      hsl.y = clamp(hsl.y * (1.0 + dS * 0.01), 0.0, 1.0);
      hsl.z = clamp(hsl.z + dL * 0.0032 * hsl.y, 0.0, 1.0);
      c = hslToRgb(hsl);
    }

    // 9. Vibrance & Saturation
    float gray = dot(c, LUMA_W);
    if (abs(u_vibrance) > 0.5) {
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float curSat = mx - mn;
      float vibAmt = (u_vibrance * 0.01) * (1.0 - curSat) * 0.85;
      c = mix(vec3(gray), c, 1.0 + vibAmt);
    }
    if (abs(u_saturation) > 0.5) {
      c = mix(vec3(gray), c, 1.0 + u_saturation * 0.01);
    }
    c = clamp(c, 0.0, 1.0);

    // 10. Monochrome (B&W)
    if (u_monochrome > 0.5) {
      float bw = dot(c, vec3(0.299, 0.587, 0.114));
      c = vec3(bw);
    }

    // 11. 3-Way Color Grading (Shadows / Midtones / Highlights)
    float gLum = dot(c, LUMA_W);
    float wSh = pow(clamp(1.0 - gLum * 1.6, 0.0, 1.0), 1.6);
    float wHi = pow(clamp((gLum - 0.35) * 1.54, 0.0, 1.0), 1.6);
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

    // 13. Organic Film Grain
    if (u_grain > 0.5) {
      float n = (hash12(gl_FragCoord.xy) - 0.5) * 2.0;
      float gAmt = u_grain * 0.0024 * (0.55 + 0.45 * (1.0 - abs(gLum * 2.0 - 1.0)));
      c = clamp(c + n * gAmt, 0.0, 1.0);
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

  class LightroomEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: true });
      this.useWebGL = !!this.gl;
      this.image = null;
      this.sourceCanvas = null; // holds rotated/cropped source when needed
      this.adj = createDefaultAdjustments();
      this.showOriginal = false;

      if (this.useWebGL) {
        try {
          this._initGL();
        } catch (err) {
          console.warn('CeloraLightroom WebGL2 fallback to 2D:', err);
          this.useWebGL = false;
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

      this.u = {};
      const names = [
        'u_tex', 'u_curveTex', 'u_texel',
        'u_exposure', 'u_contrast', 'u_highlights', 'u_shadows', 'u_whites', 'u_blacks',
        'u_temp', 'u_tint', 'u_vibrance', 'u_saturation', 'u_monochrome',
        'u_hslHue', 'u_hslSat', 'u_hslLum',
        'u_gradeSh', 'u_gradeMid', 'u_gradeHi',
        'u_clarity', 'u_texture', 'u_dehaze', 'u_sharpen',
        'u_vignette', 'u_vignetteMid', 'u_grain',
        'u_angleRad', 'u_flip', 'u_zoom'
      ];
      names.forEach((n) => { this.u[n] = gl.getUniformLocation(prog, n); });
    }

    setImage(img) {
      this.image = img;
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

      // Apply aspect ratio crop centered
      let sx = 0, sy = 0, cw = w, ch = h;
      const aspectMap = { '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9, '9:16': 9 / 16, '3:2': 3 / 2 };
      const targetRatio = aspectMap[this.adj.aspect];
      if (targetRatio) {
        const curRatio = w / h;
        if (curRatio > targetRatio) {
          cw = Math.round(h * targetRatio);
          sx = Math.round((w - cw) * 0.5);
        } else {
          ch = Math.round(w / targetRatio);
          sy = Math.round((h - ch) * 0.5);
        }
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
      const drawW = rawW * scale;
      const drawH = rawH * scale;
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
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
      if (this.useWebGL) {
        this._renderGL(activeAdj);
      } else {
        this._render2D(activeAdj);
      }
    }

    _renderGL(a) {
      const gl = this.gl;
      gl.useProgram(this.prog);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);

      // Update curve LUT texture
      const curveRGBA = buildCombinedCurveRGBA(a.curve);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveRGBA);

      gl.uniform1i(this.u.u_tex, 0);
      gl.uniform1i(this.u.u_curveTex, 1);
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
      // Auto-zoom slightly when straightening so corners stay filled
      const zoom = 1.0 + Math.abs(Math.sin(rad)) * 0.65;
      gl.uniform1f(this.u.u_angleRad, rad);
      gl.uniform2f(this.u.u_flip, a.flipH ? -1.0 : 1.0, a.flipV ? -1.0 : 1.0);
      gl.uniform1f(this.u.u_zoom, zoom);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    _render2D(a) {
      const ctx = this.ctx2d;
      if (!ctx || !this.sourceCanvas) return;
      const w = this.canvas.width;
      const h = this.canvas.height;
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
      const expEngine = new LightroomEngine(expCanvas);
      expEngine.adj = cloneAdjustments(this.adj);
      expEngine.image = this.image;
      expEngine._uploadPreparedTexture(3200);
      expEngine._lastGeomKey = `${expEngine.adj.rotate}|${expEngine.adj.aspect}|1440`;
      expEngine.render();
      const dataUrl = expCanvas.toDataURL(mimeType || 'image/jpeg', quality != null ? quality : 0.94);
      return dataUrl;
    }
  }

  // Auto-Tone analyzer (inspired by LightPhotos autotone.rs)
  function computeAutoTone(img) {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 160, 160);
    const data = ctx.getImageData(0, 0, 160, 160).data;
    const lums = [];
    let sumSat = 0;
    const count = 160 * 160;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lums.push(l);
      sumSat += Math.max(r, g, b) - Math.min(r, g, b);
    }
    lums.sort((a, b) => a - b);
    const p02 = lums[Math.floor(count * 0.02)];
    const p50 = lums[Math.floor(count * 0.50)];
    const p98 = lums[Math.floor(count * 0.98)];
    const avgSat = sumSat / count;

    const exposure = Math.max(-1.6, Math.min(1.6, Math.round(((0.48 - p50) * 1.9) * 20) / 20));
    const spread = p98 - p02;
    const contrast = Math.max(-20, Math.min(34, Math.round((0.76 - spread) * 55)));
    const highlights = p98 > 0.92 ? -Math.min(45, Math.round((p98 - 0.88) * 320)) : 8;
    const shadows = p02 < 0.08 ? Math.min(42, Math.round((0.12 - p02) * 260)) : -4;
    const whites = p98 < 0.9 ? Math.min(28, Math.round((0.95 - p98) * 110)) : -8;
    const blacks = p02 > 0.06 ? -Math.min(24, Math.round((p02 - 0.03) * 140)) : 6;
    const vibrance = avgSat < 0.28 ? Math.min(28, Math.round((0.30 - avgSat) * 110)) : 6;

    return { exposure, contrast, highlights, shadows, whites, blacks, vibrance, clarity: 10 };
  }

  // Live RGB Histogram renderer
  function renderHistogram(sourceCanvas, histCanvas) {
    if (!sourceCanvas || !histCanvas) return;
    const sample = document.createElement('canvas');
    sample.width = 128;
    sample.height = 96;
    const sctx = sample.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(sourceCanvas, 0, 0, 128, 96);
    const data = sctx.getImageData(0, 0, 128, 96).data;

    const bins = 64;
    const rB = new Uint32Array(bins);
    const gB = new Uint32Array(bins);
    const bB = new Uint32Array(bins);
    const lB = new Uint32Array(bins);

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
      rB[r >> 2]++;
      gB[g >> 2]++;
      bB[b >> 2]++;
      lB[l >> 2]++;
    }

    let peak = 1;
    for (let i = 1; i < bins - 1; i++) {
      if (rB[i] > peak) peak = rB[i];
      if (gB[i] > peak) peak = gB[i];
      if (bB[i] > peak) peak = bB[i];
      if (lB[i] > peak) peak = lB[i];
    }

    const w = histCanvas.width;
    const h = histCanvas.height;
    const ctx = histCanvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    // Subtle vertical quarter gridlines
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    for (let q = 1; q <= 3; q++) {
      const x = Math.round((w * q) / 4) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    function drawChannel(arr, fill, stroke) {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < bins; i++) {
        const x = (i / (bins - 1)) * w;
        const y = h - Math.min(1, arr[i] / peak) * (h - 4);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    ctx.globalCompositeOperation = 'screen';
    drawChannel(rB, 'rgba(239,68,68,0.28)', 'rgba(248,113,113,0.75)');
    drawChannel(gB, 'rgba(34,197,94,0.26)', 'rgba(74,222,128,0.75)');
    drawChannel(bB, 'rgba(59,130,246,0.28)', 'rgba(96,165,250,0.75)');
    ctx.globalCompositeOperation = 'source-over';
    drawChannel(lB, 'rgba(255,255,255,0.12)', 'rgba(255,255,255,0.45)');
  }

  global.CeloraLightroom = {
    HSL_BANDS,
    PRESETS,
    createDefaultAdjustments,
    cloneAdjustments,
    buildCurveLUT,
    computeAutoTone,
    renderHistogram,
    LightroomEngine
  };
})(window);
