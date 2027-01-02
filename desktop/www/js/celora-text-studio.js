/* ============================================================================
 * Celora Pro Text Studio (v2.1.7)
 * Shared Web & Capacitor Mobile Module:
 *  - 59 Curated Fonts (3 local offline + 56 Google Fonts across 7 categories)
 *  - Multi-layer direct-manipulation Canvas2D text (drag, snap, scale, rotate, pinch)
 *  - Rich styles: colors, gradients, 5 backgrounds (Instagram pill, box, frosted, outline),
 *    stroke, shadow, neon glow, curved arc, spacing, alignment, blend modes
 *  - 15 deterministic kinetic text animations (live preview + scrubber)
 *  - Pure-JS CSP-safe Animated GIF89a encoder (median-cut 256-color + LZW + loop)
 * ============================================================================ */
(function (global) {
  'use strict';

  var FONT_CATEGORIES = [
    { id: 'all', label: 'All (59)' },
    { id: 'celora', label: 'Offline' },
    { id: 'serif', label: 'Editorial' },
    { id: 'sans', label: 'Modern' },
    { id: 'display', label: 'Display' },
    { id: 'script', label: 'Script' },
    { id: 'condensed', label: 'Condensed' },
    { id: 'retro', label: 'Retro' },
    { id: 'mono', label: 'Mono' }
  ];

  // 59 unique fonts: 3 local bundled offline + 56 curated Google Fonts (7 x 8)
  var FONTS = [
    // Bundled Offline Core (3)
    { id: 'clash', name: 'Clash Display', cat: 'celora', family: 'Clash Display', fallback: 'Georgia, serif', weights: [500, 600, 700], italic: false, local: true },
    { id: 'general', name: 'General Sans', cat: 'celora', family: 'General Sans', fallback: '-apple-system, sans-serif', weights: [400, 600, 700], italic: false, local: true },
    { id: 'jetbrains', name: 'JetBrains Mono', cat: 'celora', family: 'JetBrains Mono', fallback: 'ui-monospace, monospace', weights: [400, 600, 700], italic: false, local: true },

    // Editorial Serif (8)
    { id: 'playfair', name: 'Playfair Display', cat: 'serif', family: 'Playfair Display', fallback: 'Georgia, serif', weights: [400, 600, 700, 800], italic: true },
    { id: 'cormorant', name: 'Cormorant Garamond', cat: 'serif', family: 'Cormorant Garamond', fallback: 'Georgia, serif', weights: [400, 600, 700], italic: true },
    { id: 'dm_serif', name: 'DM Serif Display', cat: 'serif', family: 'DM Serif Display', fallback: 'Georgia, serif', weights: [400], italic: true },
    { id: 'fraunces', name: 'Fraunces', cat: 'serif', family: 'Fraunces', fallback: 'Georgia, serif', weights: [400, 600, 700, 800], italic: true },
    { id: 'libre_baskerville', name: 'Libre Baskerville', cat: 'serif', family: 'Libre Baskerville', fallback: 'Georgia, serif', weights: [400, 700], italic: true },
    { id: 'instrument_serif', name: 'Instrument Serif', cat: 'serif', family: 'Instrument Serif', fallback: 'Georgia, serif', weights: [400], italic: true },
    { id: 'lora', name: 'Lora', cat: 'serif', family: 'Lora', fallback: 'Georgia, serif', weights: [400, 600, 700], italic: true },
    { id: 'merriweather', name: 'Merriweather', cat: 'serif', family: 'Merriweather', fallback: 'Georgia, serif', weights: [400, 700, 900], italic: true },

    // Modern Sans (8)
    { id: 'inter', name: 'Inter', cat: 'sans', family: 'Inter', fallback: 'sans-serif', weights: [400, 600, 700, 800, 900], italic: false },
    { id: 'jakarta', name: 'Plus Jakarta Sans', cat: 'sans', family: 'Plus Jakarta Sans', fallback: 'sans-serif', weights: [400, 600, 700, 800], italic: false },
    { id: 'dm_sans', name: 'DM Sans', cat: 'sans', family: 'DM Sans', fallback: 'sans-serif', weights: [400, 600, 700, 800], italic: true },
    { id: 'montserrat', name: 'Montserrat', cat: 'sans', family: 'Montserrat', fallback: 'sans-serif', weights: [400, 600, 700, 800, 900], italic: true },
    { id: 'poppins', name: 'Poppins', cat: 'sans', family: 'Poppins', fallback: 'sans-serif', weights: [400, 600, 700, 800], italic: true },
    { id: 'manrope', name: 'Manrope', cat: 'sans', family: 'Manrope', fallback: 'sans-serif', weights: [400, 600, 700, 800], italic: false },
    { id: 'outfit', name: 'Outfit', cat: 'sans', family: 'Outfit', fallback: 'sans-serif', weights: [400, 600, 700, 800], italic: false },
    { id: 'sora', name: 'Sora', cat: 'sans', family: 'Sora', fallback: 'sans-serif', weights: [400, 600, 700, 800], italic: false },

    // Bold Display / Poster (8)
    { id: 'anton', name: 'Anton', cat: 'display', family: 'Anton', fallback: 'Impact, sans-serif', weights: [400], italic: false },
    { id: 'archivo_black', name: 'Archivo Black', cat: 'display', family: 'Archivo Black', fallback: 'Impact, sans-serif', weights: [400], italic: false },
    { id: 'syne', name: 'Syne', cat: 'display', family: 'Syne', fallback: 'sans-serif', weights: [600, 700, 800], italic: false },
    { id: 'bricolage', name: 'Bricolage Grotesque', cat: 'display', family: 'Bricolage Grotesque', fallback: 'sans-serif', weights: [500, 700, 800], italic: false },
    { id: 'unbounded', name: 'Unbounded', cat: 'display', family: 'Unbounded', fallback: 'sans-serif', weights: [500, 700, 900], italic: false },
    { id: 'abril', name: 'Abril Fatface', cat: 'display', family: 'Abril Fatface', fallback: 'Georgia, serif', weights: [400], italic: false },
    { id: 'ultra', name: 'Ultra', cat: 'display', family: 'Ultra', fallback: 'Georgia, serif', weights: [400], italic: false },
    { id: 'rubik_mono', name: 'Rubik Mono One', cat: 'display', family: 'Rubik Mono One', fallback: 'monospace', weights: [400], italic: false },

    // Handwritten / Script (8)
    { id: 'pacifico', name: 'Pacifico', cat: 'script', family: 'Pacifico', fallback: 'cursive', weights: [400], italic: false },
    { id: 'caveat', name: 'Caveat', cat: 'script', family: 'Caveat', fallback: 'cursive', weights: [500, 700], italic: false },
    { id: 'satisfy', name: 'Satisfy', cat: 'script', family: 'Satisfy', fallback: 'cursive', weights: [400], italic: false },
    { id: 'dancing', name: 'Dancing Script', cat: 'script', family: 'Dancing Script', fallback: 'cursive', weights: [500, 700], italic: false },
    { id: 'great_vibes', name: 'Great Vibes', cat: 'script', family: 'Great Vibes', fallback: 'cursive', weights: [400], italic: false },
    { id: 'kalam', name: 'Kalam', cat: 'script', family: 'Kalam', fallback: 'cursive', weights: [400, 700], italic: false },
    { id: 'shadows_light', name: 'Shadows Into Light', cat: 'script', family: 'Shadows Into Light', fallback: 'cursive', weights: [400], italic: false },
    { id: 'homemade_apple', name: 'Homemade Apple', cat: 'script', family: 'Homemade Apple', fallback: 'cursive', weights: [400], italic: false },

    // Condensed / Impact (8)
    { id: 'bebas', name: 'Bebas Neue', cat: 'condensed', family: 'Bebas Neue', fallback: 'Impact, sans-serif', weights: [400], italic: false },
    { id: 'oswald', name: 'Oswald', cat: 'condensed', family: 'Oswald', fallback: 'sans-serif', weights: [400, 600, 700], italic: false },
    { id: 'barlow_cond', name: 'Barlow Condensed', cat: 'condensed', family: 'Barlow Condensed', fallback: 'sans-serif', weights: [500, 700, 800], italic: true },
    { id: 'big_shoulders', name: 'Big Shoulders Display', cat: 'condensed', family: 'Big Shoulders Display', fallback: 'sans-serif', weights: [600, 800, 900], italic: false },
    { id: 'antonio', name: 'Antonio', cat: 'condensed', family: 'Antonio', fallback: 'sans-serif', weights: [400, 700], italic: false },
    { id: 'league_gothic', name: 'League Gothic', cat: 'condensed', family: 'League Gothic', fallback: 'sans-serif', weights: [400], italic: false },
    { id: 'teko', name: 'Teko', cat: 'condensed', family: 'Teko', fallback: 'sans-serif', weights: [500, 700], italic: false },
    { id: 'fjalla', name: 'Fjalla One', cat: 'condensed', family: 'Fjalla One', fallback: 'sans-serif', weights: [400], italic: false },

    // Retro / Groovy (8)
    { id: 'shrikhand', name: 'Shrikhand', cat: 'retro', family: 'Shrikhand', fallback: 'Georgia, serif', weights: [400], italic: false },
    { id: 'righteous', name: 'Righteous', cat: 'retro', family: 'Righteous', fallback: 'sans-serif', weights: [400], italic: false },
    { id: 'lobster', name: 'Lobster', cat: 'retro', family: 'Lobster', fallback: 'cursive', weights: [400], italic: false },
    { id: 'bungee', name: 'Bungee', cat: 'retro', family: 'Bungee', fallback: 'Impact, sans-serif', weights: [400], italic: false },
    { id: 'monoton', name: 'Monoton', cat: 'retro', family: 'Monoton', fallback: 'sans-serif', weights: [400], italic: false },
    { id: 'press_start', name: 'Press Start 2P', cat: 'retro', family: 'Press Start 2P', fallback: 'monospace', weights: [400], italic: false },
    { id: 'fascinate', name: 'Fascinate', cat: 'retro', family: 'Fascinate', fallback: 'serif', weights: [400], italic: false },
    { id: 'caprasimo', name: 'Caprasimo', cat: 'retro', family: 'Caprasimo', fallback: 'Georgia, serif', weights: [400], italic: false },

    // Mono / Tech (8)
    { id: 'space_mono', name: 'Space Mono', cat: 'mono', family: 'Space Mono', fallback: 'monospace', weights: [400, 700], italic: true },
    { id: 'ibm_mono', name: 'IBM Plex Mono', cat: 'mono', family: 'IBM Plex Mono', fallback: 'monospace', weights: [400, 600, 700], italic: true },
    { id: 'fira_code', name: 'Fira Code', cat: 'mono', family: 'Fira Code', fallback: 'monospace', weights: [400, 600, 700], italic: false },
    { id: 'roboto_mono', name: 'Roboto Mono', cat: 'mono', family: 'Roboto Mono', fallback: 'monospace', weights: [400, 600, 700], italic: true },
    { id: 'courier_prime', name: 'Courier Prime', cat: 'mono', family: 'Courier Prime', fallback: 'monospace', weights: [400, 700], italic: true },
    { id: 'vt323', name: 'VT323', cat: 'mono', family: 'VT323', fallback: 'monospace', weights: [400], italic: false },
    { id: 'share_tech', name: 'Share Tech Mono', cat: 'mono', family: 'Share Tech Mono', fallback: 'monospace', weights: [400], italic: false },
    { id: 'syne_mono', name: 'Syne Mono', cat: 'mono', family: 'Syne Mono', fallback: 'monospace', weights: [400], italic: false }
  ];

  var LEGACY_FONT_MAP = {
    display: 'playfair',
    sans: 'inter',
    mono: 'jetbrains',
    script: 'dancing',
    clash: 'clash',
    general: 'general',
    jetbrains: 'jetbrains'
  };

  var FONT_BY_ID = {};
  FONTS.forEach(function (f) { FONT_BY_ID[f.id] = f; });

  var ANIMATIONS = [
    { id: 'none', label: 'None', unit: 'block' },
    { id: 'fade_rise', label: 'Fade Rise', unit: 'line' },
    { id: 'kinetic_slide', label: 'Kinetic Slide', unit: 'line' },
    { id: 'typewriter', label: 'Typewriter', unit: 'char' },
    { id: 'word_pop', label: 'Word Pop', unit: 'word' },
    { id: 'blur_reveal', label: 'Blur Reveal', unit: 'line' },
    { id: 'tracking_expand', label: 'Tracking', unit: 'char' },
    { id: 'wave_float', label: 'Wave Float', unit: 'char' },
    { id: 'split_mask', label: 'Split Mask', unit: 'line' },
    { id: 'neon_flicker', label: 'Neon Flicker', unit: 'char' },
    { id: 'glitch_shift', label: 'Glitch Shift', unit: 'line' },
    { id: 'drop_cascade', label: 'Drop Cascade', unit: 'word' },
    { id: 'highlight_wipe', label: 'Highlight Wipe', unit: 'line' },
    { id: 'cinema_credits', label: 'Cinema Roll', unit: 'block' },
    { id: 'stamp_impact', label: 'Stamp Impact', unit: 'block' },
    { id: 'mask_wipe', label: 'Mask Wipe', unit: 'line' }
  ];

  var SWATCH_COLORS = [
    '#FFFFFF', '#08090B', '#CDF22B', '#FAF8F3',
    '#F4C95D', '#FF5C5C', '#60A5FA', '#C084FC',
    '#34D399', '#FB923C'
  ];

  var BG_STYLES = [
    { id: 'none', label: 'None' },
    { id: 'pill', label: 'IG Pill' },
    { id: 'box', label: 'Box' },
    { id: 'frosted', label: 'Frosted' },
    { id: 'outline', label: 'Outline' }
  ];

  var BLEND_MODES = [
    { id: 'source-over', label: 'Normal' },
    { id: 'screen', label: 'Screen' },
    { id: 'multiply', label: 'Multiply' },
    { id: 'overlay', label: 'Overlay' },
    { id: 'soft-light', label: 'Soft Light' }
  ];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function resolveFontMeta(fontIdOrFamily) {
    if (!fontIdOrFamily) return FONT_BY_ID.clash;
    var key = String(fontIdOrFamily);
    if (FONT_BY_ID[key]) return FONT_BY_ID[key];
    if (LEGACY_FONT_MAP[key] && FONT_BY_ID[LEGACY_FONT_MAP[key]]) return FONT_BY_ID[LEGACY_FONT_MAP[key]];
    var low = key.toLowerCase();
    for (var i = 0; i < FONTS.length; i++) {
      if (FONTS[i].family.toLowerCase() === low || FONTS[i].name.toLowerCase() === low) return FONTS[i];
    }
    return FONT_BY_ID.general;
  }

  function pickClosestWeight(meta, desired) {
    var ws = (meta && meta.weights && meta.weights.length) ? meta.weights : [400];
    var best = ws[0];
    var bestDist = Math.abs(best - desired);
    for (var i = 1; i < ws.length; i++) {
      var d = Math.abs(ws[i] - desired);
      if (d < bestDist) { best = ws[i]; bestDist = d; }
    }
    return best;
  }

  // ---- Font Loader (isolated preview subsets + on-demand full load) ----
  var _loadedPreviewIds = {};
  var _loadedFullKeys = {};
  var _loadingFullPromises = {};

  function loadPreviewFont(meta) {
    if (!meta || meta.local || global.CELORA_OFFLINE_FONTS || _loadedPreviewIds[meta.id]) return;
    if (typeof document === 'undefined' || !document.head) return;
    _loadedPreviewIds[meta.id] = true;
    var w = pickClosestWeight(meta, 600);
    var fam = meta.family.replace(/ /g, '+');
    var txt = encodeURIComponent(meta.name);
    var href = 'https://fonts.googleapis.com/css2?family=' + fam + ':wght@' + w + '&text=' + txt + '&display=swap';
    // Inject stylesheet for DOM picker swatch only; full canvas load always loads non-subset stylesheet
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.ctsPrev = meta.id;
    document.head.appendChild(link);
  }

  function ensureFullFont(fontIdOrFamily, desiredWeight, italic) {
    var meta = resolveFontMeta(fontIdOrFamily);
    var weight = pickClosestWeight(meta, desiredWeight || 700);
    var style = (italic && meta.italic) ? 'italic' : 'normal';
    var key = meta.id + ':' + style + ':' + weight;
    if (_loadedFullKeys[key]) return Promise.resolve(true);
    if (_loadingFullPromises[key]) return _loadingFullPromises[key];
    if (typeof document === 'undefined') return Promise.resolve(true);

    var p = new Promise(function (resolve) {
      var spec = style + ' ' + weight + ' 48px "' + meta.family + '"';
      function waitFontFace() {
        if (!document.fonts || !document.fonts.load) {
          _loadedFullKeys[key] = true;
          resolve(true);
          return;
        }
        var done = false;
        var timer = setTimeout(function () {
          if (!done) { done = true; _loadedFullKeys[key] = true; resolve(false); }
        }, 4000);
        document.fonts.load(spec, 'HgAa0123456789').then(function () {
          if (!done) {
            done = true;
            clearTimeout(timer);
            _loadedFullKeys[key] = true;
            resolve(true);
          }
        }).catch(function () {
          if (!done) { done = true; clearTimeout(timer); resolve(false); }
        });
      }

      if (meta.local || global.CELORA_OFFLINE_FONTS) {
        waitFontFace();
        return;
      }
      var existing = document.querySelector('link[data-cts-full="' + key + '"]');
      if (existing) {
        waitFontFace();
        return;
      }
      var fam = meta.family.replace(/ /g, '+');
      var axis = meta.italic
        ? ':ital,wght@' + (style === 'italic' ? '1' : '0') + ',' + weight
        : ':wght@' + weight;
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=' + fam + axis + '&display=swap';
      link.dataset.ctsFull = key;
      link.onload = waitFontFace;
      link.onerror = function () { resolve(false); };
      document.head.appendChild(link);
    });

    _loadingFullPromises[key] = p;
    return p;
  }

  // ---- Overlay Data Model & Normalization ----
  function createTextOverlay(text, overrides) {
    var base = {
      id: 'txt_' + Date.now() + '_' + Math.floor(Math.random() * 9999),
      text: (text != null && String(text).length) ? String(text).slice(0, 240) : 'CELORA STUDIO',
      x: 0.5,
      y: 0.78,
      size: 56,            // relative scale (12..160)
      maxWidth: 0.86,      // wrap width ratio (0.25..0.96)
      rotation: 0,         // degrees (-180..180)
      font: 'clash',
      fontWeight: 700,
      italic: false,
      uppercase: false,
      align: 'center',     // left | center | right
      lineHeight: 1.18,
      letterSpacing: 0,    // em (-0.08..0.45)
      color: '#FFFFFF',
      gradient: { enabled: false, color2: '#CDF22B', angle: 90 },
      opacity: 100,
      blend: 'source-over',
      bgStyle: 'none',     // none | pill | box | frosted | outline
      bgColor: '#08090B',
      bgAlpha: 78,
      bgPadding: 0.34,
      bgRadius: 0.24,
      stroke: { enabled: false, color: '#08090B', width: 0.1 },
      shadow: { enabled: true, color: '#000000', blur: 0.22, offsetY: 0.06, neon: false },
      arc: 0,              // -100..100
      anim: { preset: 'none', durationMs: 2400, staggerMs: 55, loop: true }
    };
    if (overrides && typeof overrides === 'object') {
      Object.keys(overrides).forEach(function (k) {
        if (overrides[k] !== undefined) base[k] = overrides[k];
      });
    }
    return normalizeOverlay(base);
  }

  function normalizeOverlay(raw) {
    if (!raw || typeof raw !== 'object') return createTextOverlay('CELORA STUDIO');
    var fontMeta = resolveFontMeta(raw.font || 'clash');
    var bgStyle = raw.bgStyle;
    if (!bgStyle) bgStyle = raw.bgPill ? 'pill' : 'none';
    var shadowObj;
    if (typeof raw.shadow === 'boolean') {
      shadowObj = { enabled: raw.shadow, color: '#000000', blur: 0.22, offsetY: 0.06, neon: false };
    } else if (raw.shadow && typeof raw.shadow === 'object') {
      shadowObj = {
        enabled: raw.shadow.enabled !== false,
        color: raw.shadow.color || '#000000',
        blur: clamp(Number(raw.shadow.blur != null ? raw.shadow.blur : 0.22), 0, 1.2),
        offsetY: clamp(Number(raw.shadow.offsetY != null ? raw.shadow.offsetY : 0.06), -0.4, 0.4),
        neon: !!raw.shadow.neon
      };
    } else {
      shadowObj = { enabled: true, color: '#000000', blur: 0.22, offsetY: 0.06, neon: false };
    }
    var strokeObj = (raw.stroke && typeof raw.stroke === 'object') ? {
      enabled: !!raw.stroke.enabled,
      color: raw.stroke.color || '#08090B',
      width: clamp(Number(raw.stroke.width != null ? raw.stroke.width : 0.1), 0.02, 0.35)
    } : { enabled: false, color: '#08090B', width: 0.1 };
    var gradObj = (raw.gradient && typeof raw.gradient === 'object') ? {
      enabled: !!raw.gradient.enabled,
      color2: raw.gradient.color2 || '#CDF22B',
      angle: clamp(Number(raw.gradient.angle != null ? raw.gradient.angle : 90), 0, 360)
    } : { enabled: false, color2: '#CDF22B', angle: 90 };
    var animObj = (raw.anim && typeof raw.anim === 'object') ? {
      preset: String(raw.anim.preset || 'none'),
      durationMs: clamp(Number(raw.anim.durationMs || 2400), 600, 6000),
      staggerMs: clamp(Number(raw.anim.staggerMs != null ? raw.anim.staggerMs : 55), 0, 180),
      loop: raw.anim.loop !== false
    } : { preset: 'none', durationMs: 2400, staggerMs: 55, loop: true };

    return {
      id: raw.id || ('txt_' + Date.now()),
      text: String(raw.text != null ? raw.text : '').slice(0, 240),
      x: clamp(Number(raw.x != null ? raw.x : 0.5), 0.02, 0.98),
      y: clamp(Number(raw.y != null ? raw.y : 0.8), 0.02, 0.98),
      size: clamp(Number(raw.size != null ? raw.size : 54), 12, 160),
      maxWidth: clamp(Number(raw.maxWidth != null ? raw.maxWidth : 0.86), 0.22, 0.96),
      rotation: clamp(Number(raw.rotation || 0), -180, 180),
      font: fontMeta.id,
      fontWeight: pickClosestWeight(fontMeta, Number(raw.fontWeight || 700)),
      italic: !!(raw.italic && fontMeta.italic),
      uppercase: !!raw.uppercase,
      align: (raw.align === 'left' || raw.align === 'right') ? raw.align : 'center',
      lineHeight: clamp(Number(raw.lineHeight != null ? raw.lineHeight : 1.18), 0.85, 2.0),
      letterSpacing: clamp(Number(raw.letterSpacing || 0), -0.08, 0.45),
      color: /^#[0-9a-fA-F]{6}$/.test(String(raw.color || '')) ? raw.color : '#FFFFFF',
      gradient: gradObj,
      opacity: clamp(Number(raw.opacity != null ? raw.opacity : 100), 10, 100),
      blend: raw.blend || 'source-over',
      bgStyle: (bgStyle === 'pill' || bgStyle === 'box' || bgStyle === 'frosted' || bgStyle === 'outline') ? bgStyle : 'none',
      bgColor: /^#[0-9a-fA-F]{6}$/.test(String(raw.bgColor || '')) ? raw.bgColor : '#08090B',
      bgAlpha: clamp(Number(raw.bgAlpha != null ? raw.bgAlpha : 78), 0, 100),
      bgPadding: clamp(Number(raw.bgPadding != null ? raw.bgPadding : 0.34), 0.1, 0.8),
      bgRadius: clamp(Number(raw.bgRadius != null ? raw.bgRadius : 0.24), 0, 0.6),
      stroke: strokeObj,
      shadow: shadowObj,
      arc: clamp(Number(raw.arc || 0), -100, 100),
      anim: animObj
    };
  }

  // ---- Typography Helpers ----
  var _graphemeSeg = (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function')
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

  function splitGraphemes(str) {
    if (!str) return [];
    if (_graphemeSeg) {
      var out = [];
      var it = _graphemeSeg.segment(str);
      for (var seg of it) out.push(seg.segment);
      return out;
    }
    return Array.from(str);
  }

  var _hasNativeLetterSpacing = (typeof CanvasRenderingContext2D !== 'undefined' &&
    'letterSpacing' in CanvasRenderingContext2D.prototype);

  function hexToRgba(hex, alpha01) {
    var h = String(hex || '#000000').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16) || 0;
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + clamp(alpha01, 0, 1).toFixed(3) + ')';
  }

  function buildFontString(ov, fontPx) {
    var meta = resolveFontMeta(ov.font);
    var style = (ov.italic && meta.italic) ? 'italic ' : '';
    var weight = pickClosestWeight(meta, ov.fontWeight || 700);
    return style + weight + ' ' + fontPx + 'px "' + meta.family + '", ' + meta.fallback;
  }

  function measureTracked(ctx, text, lsPx) {
    if (!text) return 0;
    if (!lsPx || _hasNativeLetterSpacing) {
      if (_hasNativeLetterSpacing) ctx.letterSpacing = (lsPx || 0) + 'px';
      var w = ctx.measureText(text).width;
      if (_hasNativeLetterSpacing) ctx.letterSpacing = '0px';
      return w;
    }
    var chars = splitGraphemes(text);
    var total = 0;
    for (var i = 0; i < chars.length; i++) {
      total += ctx.measureText(chars[i]).width + (i < chars.length - 1 ? lsPx : 0);
    }
    return total;
  }

  function drawTracked(ctx, text, x, y, lsPx, mode) {
    if (!text) return;
    if (!lsPx || _hasNativeLetterSpacing) {
      if (_hasNativeLetterSpacing) ctx.letterSpacing = (lsPx || 0) + 'px';
      if (mode === 'stroke') ctx.strokeText(text, x, y);
      else ctx.fillText(text, x, y);
      if (_hasNativeLetterSpacing) ctx.letterSpacing = '0px';
      return;
    }
    var chars = splitGraphemes(text);
    var total = measureTracked(ctx, text, lsPx);
    var cur = x;
    if (ctx.textAlign === 'center') cur = x - total / 2;
    else if (ctx.textAlign === 'right') cur = x - total;
    var prevAlign = ctx.textAlign;
    ctx.textAlign = 'left';
    for (var i = 0; i < chars.length; i++) {
      if (mode === 'stroke') ctx.strokeText(chars[i], cur, y);
      else ctx.fillText(chars[i], cur, y);
      cur += ctx.measureText(chars[i]).width + lsPx;
    }
    ctx.textAlign = prevAlign;
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    var rad = Math.min(Math.max(0, r), w / 2, h / 2);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, rad);
      return;
    }
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function computeLayout(ctx, ov, w, h) {
    var fontPx = Math.max(12, Math.round((ov.size / 1000) * Math.min(w, h) * 1.45));
    var lsPx = (ov.letterSpacing || 0) * fontPx;
    ctx.font = buildFontString(ov, fontPx);
    var rawText = ov.uppercase ? ov.text.toUpperCase() : ov.text;
    var maxW = Math.max(fontPx * 2, w * ov.maxWidth);
    var paragraphs = rawText.split('\n');
    var lines = [];

    for (var p = 0; p < paragraphs.length; p++) {
      var para = paragraphs[p];
      if (!para) { lines.push(''); continue; }
      var words = para.split(/(\s+)/);
      var current = '';
      for (var wi = 0; wi < words.length; wi++) {
        var token = words[wi];
        if (!token) continue;
        var candidate = current + token;
        if (!current || measureTracked(ctx, candidate.trimEnd(), lsPx) <= maxW) {
          current = candidate;
        } else {
          if (current.trim()) lines.push(current.trimEnd());
          // Long single word fallback
          if (measureTracked(ctx, token.trim(), lsPx) > maxW) {
            var gs = splitGraphemes(token.trim());
            var chunk = '';
            for (var gi = 0; gi < gs.length; gi++) {
              if (chunk && measureTracked(ctx, chunk + gs[gi], lsPx) > maxW) {
                lines.push(chunk);
                chunk = gs[gi];
              } else {
                chunk += gs[gi];
              }
            }
            current = chunk;
          } else {
            current = token.trimStart();
          }
        }
      }
      if (current.trim() || !para.trim()) lines.push(current.trimEnd());
    }
    if (!lines.length) lines = [''];

    var refMetrics = ctx.measureText('Hg');
    var ascent = refMetrics.fontBoundingBoxAscent || refMetrics.actualBoundingBoxAscent || fontPx * 0.78;
    var descent = refMetrics.fontBoundingBoxDescent || refMetrics.actualBoundingBoxDescent || fontPx * 0.22;
    var lineBoxH = fontPx * ov.lineHeight;
    var blockH = lines.length * lineBoxH;
    var maxLineW = 0;
    var lineInfos = [];
    for (var i = 0; i < lines.length; i++) {
      var lw = measureTracked(ctx, lines[i], lsPx);
      if (lw > maxLineW) maxLineW = lw;
      var baselineY = -blockH / 2 + i * lineBoxH + lineBoxH / 2 + (ascent - descent) / 2;
      lineInfos.push({
        text: lines[i],
        width: lw,
        top: -blockH / 2 + i * lineBoxH,
        height: lineBoxH,
        baselineY: baselineY
      });
    }
    var padX = fontPx * ov.bgPadding;
    var padY = fontPx * (ov.bgPadding * 0.52);
    var boxW = Math.max(fontPx * 1.4, maxLineW) + (ov.bgStyle !== 'none' ? padX * 2 : fontPx * 0.35);
    var boxH = blockH + (ov.bgStyle !== 'none' ? padY * 2 : fontPx * 0.2);

    return {
      fontPx: fontPx,
      lsPx: lsPx,
      ascent: ascent,
      descent: descent,
      lineBoxH: lineBoxH,
      blockH: blockH,
      maxLineW: maxLineW,
      padX: padX,
      padY: padY,
      boxW: boxW,
      boxH: boxH,
      lines: lineInfos
    };
  }

  // ---- Deterministic Easing & Seeded Hash ----
  function easeOutCubic(t) { return 1 - Math.pow(1 - clamp(t, 0, 1), 3); }
  function easeOutQuint(t) { return 1 - Math.pow(1 - clamp(t, 0, 1), 5); }
  function easeInOutCubic(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutBack(t) {
    t = clamp(t, 0, 1);
    var c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }
  function dampedSpring(t) {
    t = clamp(t, 0, 1);
    if (t === 0) return 0;
    if (t === 1) return 1;
    return 1 - Math.exp(-6.2 * t) * Math.cos(14.5 * t);
  }
  function seededHash(seed, a, b) {
    var h = (seed ^ (a * 374761393) ^ (b * 668265263)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  // ---- Background Renderers ----
  function drawBackground(ctx, ov, layout, sourceCanvas, w, h, cx, cy, rotRad, wipeProgress) {
    if (ov.bgStyle === 'none' || ov.bgAlpha <= 0) return;
    var alpha = clamp(ov.bgAlpha / 100, 0, 1);
    var padX = layout.padX;
    var padY = layout.padY;
    var rad = layout.fontPx * ov.bgRadius;
    var rx = -layout.maxLineW / 2 - padX;
    var ry = -layout.blockH / 2 - padY;
    var rw = layout.maxLineW + padX * 2;
    var rh = layout.blockH + padY * 2;
    if (wipeProgress != null && wipeProgress < 1) {
      rw *= clamp(wipeProgress, 0.01, 1);
    }

    ctx.save();
    if (ov.bgStyle === 'frosted') {
      drawRoundedRectPath(ctx, rx, ry, rw, rh, rad);
      ctx.clip();
      if (sourceCanvas) {
        ctx.save();
        ctx.rotate(-rotRad);
        ctx.translate(-cx, -cy);
        if (typeof ctx.filter === 'string') {
          ctx.filter = 'blur(' + Math.max(4, Math.round(layout.fontPx * 0.22)) + 'px)';
        }
        ctx.drawImage(sourceCanvas, 0, 0, w, h);
        ctx.filter = 'none';
        ctx.restore();
      }
      ctx.fillStyle = hexToRgba(ov.bgColor, alpha * 0.48);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = 'rgba(255,255,255,0.34)';
      ctx.lineWidth = Math.max(1, layout.fontPx * 0.03);
      drawRoundedRectPath(ctx, rx, ry, rw, rh, rad);
      ctx.stroke();
    } else if (ov.bgStyle === 'outline') {
      ctx.strokeStyle = hexToRgba(ov.bgColor, alpha);
      ctx.lineWidth = Math.max(1.5, layout.fontPx * 0.055);
      drawRoundedRectPath(ctx, rx, ry, rw, rh, rad);
      ctx.stroke();
    } else if (ov.bgStyle === 'box') {
      ctx.fillStyle = hexToRgba(ov.bgColor, alpha);
      drawRoundedRectPath(ctx, rx, ry, rw, rh, rad);
      ctx.fill();
    } else if (ov.bgStyle === 'pill') {
      // Instagram-style per-line adaptive rounded highlight pill
      // Draw on a single path / unified offscreen alpha so overlapping lines never double-darken
      var pillRects = [];
      for (var i = 0; i < layout.lines.length; i++) {
        var li = layout.lines[i];
        if (!li.text.trim()) continue;
        var lx;
        if (ov.align === 'left') lx = -layout.maxLineW / 2 - padX;
        else if (ov.align === 'right') lx = layout.maxLineW / 2 - li.width - padX;
        else lx = -li.width / 2 - padX;
        var lineW = (li.width + padX * 2) * (wipeProgress != null ? clamp(wipeProgress, 0.01, 1) : 1);
        pillRects.push({
          x: lx,
          y: li.top - padY * 0.42,
          w: lineW,
          h: li.height + padY * 0.84
        });
      }
      if (pillRects.length === 1) {
        ctx.fillStyle = hexToRgba(ov.bgColor, alpha);
        drawRoundedRectPath(ctx, pillRects[0].x, pillRects[0].y, pillRects[0].w, pillRects[0].h, rad);
        ctx.fill();
      } else if (pillRects.length > 1) {
        // Offscreen solid fill then composite once with alpha -> zero double-darken overlap!
        var off = document.createElement('canvas');
        var bw = Math.ceil(layout.maxLineW + padX * 4);
        var bh = Math.ceil(layout.blockH + padY * 4);
        off.width = Math.max(2, bw);
        off.height = Math.max(2, bh);
        var octx = off.getContext('2d');
        octx.translate(bw / 2, bh / 2);
        octx.fillStyle = ov.bgColor;
        for (var j = 0; j < pillRects.length; j++) {
          var pr = pillRects[j];
          drawRoundedRectPath(octx, pr.x, pr.y, pr.w, pr.h, rad);
          octx.fill();
        }
        ctx.globalAlpha *= alpha;
        ctx.drawImage(off, -bw / 2, -bh / 2);
        off.width = 0; off.height = 0;
      }
    }
    ctx.restore();
  }

  function makeFillStyle(ctx, ov, layout) {
    if (ov.gradient && ov.gradient.enabled) {
      var ang = ((ov.gradient.angle || 90) * Math.PI) / 180;
      var hw = Math.max(layout.maxLineW / 2, layout.fontPx);
      var hh = Math.max(layout.blockH / 2, layout.fontPx);
      var dx = Math.cos(ang) * hw;
      var dy = Math.sin(ang) * hh;
      var g = ctx.createLinearGradient(-dx, -dy, dx, dy);
      g.addColorStop(0, ov.color);
      g.addColorStop(1, ov.gradient.color2 || '#CDF22B');
      return g;
    }
    return ov.color;
  }

  function drawStyledTextUnit(ctx, ov, layout, text, x, y, lsPx, extraGlowMul) {
    if (!text) return;
    var fontPx = layout.fontPx;
    // 1. Stroke BEFORE fill (round joins prevent spikes on M/A/V/W)
    if (ov.stroke && ov.stroke.enabled) {
      ctx.save();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.miterLimit = 2;
      ctx.strokeStyle = ov.stroke.color || '#08090B';
      ctx.lineWidth = Math.max(1, fontPx * (ov.stroke.width || 0.1) * 2);
      drawTracked(ctx, text, x, y, lsPx, 'stroke');
      ctx.restore();
    }

    // 2. Neon multi-pass glow or soft drop shadow
    if (ov.shadow && ov.shadow.enabled) {
      var glowMul = extraGlowMul != null ? extraGlowMul : 1;
      if (ov.shadow.neon) {
        var glowCol = ov.shadow.color || ov.color;
        var radii = [0.18, 0.45, 0.85];
        ctx.save();
        ctx.fillStyle = glowCol;
        for (var r = 0; r < radii.length; r++) {
          ctx.shadowColor = glowCol;
          ctx.shadowBlur = Math.max(2, fontPx * radii[r] * glowMul);
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 0;
          drawTracked(ctx, text, x, y, lsPx, 'fill');
        }
        ctx.restore();
      } else {
        ctx.save();
        ctx.fillStyle = makeFillStyle(ctx, ov, layout);
        ctx.shadowColor = hexToRgba(ov.shadow.color || '#000000', 0.65);
        ctx.shadowBlur = Math.max(2, fontPx * (ov.shadow.blur || 0.22));
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = Math.round(fontPx * (ov.shadow.offsetY || 0.06));
        drawTracked(ctx, text, x, y, lsPx, 'fill');
        ctx.restore();
        return;
      }
    }

    // 3. Crisp core fill
    ctx.save();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.fillStyle = makeFillStyle(ctx, ov, layout);
    drawTracked(ctx, text, x, y, lsPx, 'fill');
    ctx.restore();
  }

  function drawCurvedArcLine(ctx, ov, layout, text, arcVal) {
    var chars = splitGraphemes(text);
    if (!chars.length) return;
    var sign = arcVal > 0 ? 1 : -1;
    var strength = Math.abs(arcVal) / 100; // 0..1
    var totalW = measureTracked(ctx, text, layout.lsPx);
    var radius = Math.max(layout.fontPx * 1.4, (totalW / Math.max(0.25, strength * Math.PI * 1.35)));
    var totalAngle = totalW / radius;
    var angle = -totalAngle / 2;
    ctx.save();
    ctx.translate(0, sign * radius);
    ctx.textAlign = 'center';
    for (var i = 0; i < chars.length; i++) {
      var cw = ctx.measureText(chars[i]).width;
      angle += (cw / 2) / radius;
      ctx.save();
      ctx.rotate(sign * angle);
      ctx.translate(0, -sign * radius);
      drawStyledTextUnit(ctx, ov, layout, chars[i], 0, 0, 0);
      ctx.restore();
      angle += (cw / 2 + layout.lsPx) / radius;
    }
    ctx.restore();
  }

  // ---- Deterministic Kinetic Text Renderer ----
  function renderSingleOverlay(ctx, rawOv, w, h, tMs, opts) {
    var ov = normalizeOverlay(rawOv);
    if (!ov.text || !ov.text.trim()) return null;

    var layout = computeLayout(ctx, ov, w, h);
    var cx = ov.x * w;
    var cy = ov.y * h;
    var rotRad = (ov.rotation * Math.PI) / 180;
    var isExport = !!(opts && opts.isExport);
    var preset = (ov.anim && ov.anim.preset) || 'none';
    var reduced = !isExport && !(opts && opts.forceAnimate) &&
      typeof window !== 'undefined' && window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || tMs == null) preset = 'none';

    var dur = (ov.anim && ov.anim.durationMs) || 2400;
    var stagger = (ov.anim && ov.anim.staggerMs != null) ? ov.anim.staggerMs : 55;
    var localT = (tMs != null) ? (ov.anim && ov.anim.loop !== false ? (tMs % dur) : clamp(tMs, 0, dur)) : dur * 0.5;
    var inDur = Math.max(280, Math.min(dur * 0.58, 1200));
    var pBlock = clamp(localT / inDur, 0, 1);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotRad);
    ctx.globalAlpha = clamp(ov.opacity / 100, 0.05, 1);
    ctx.globalCompositeOperation = ov.blend || 'source-over';
    ctx.font = buildFontString(ov, layout.fontPx);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = ov.align;

    var wipeProg = (preset === 'highlight_wipe') ? easeInOutCubic(pBlock) : null;
    if (preset === 'fade_rise' || preset === 'blur_reveal' || preset === 'stamp_impact') {
      ctx.globalAlpha *= easeOutCubic(pBlock);
    }

    drawBackground(ctx, ov, layout, opts && opts.sourceCanvas, w, h, cx, cy, rotRad, wipeProg);

    var anchorX = ov.align === 'left' ? -layout.maxLineW / 2 : (ov.align === 'right' ? layout.maxLineW / 2 : 0);

    // Curved arc text (single-line / first line)
    if (ov.arc && Math.abs(ov.arc) >= 3 && preset === 'none') {
      drawCurvedArcLine(ctx, ov, layout, layout.lines.map(function (l) { return l.text; }).join(' '), ov.arc);
      ctx.restore();
      return { cx: cx, cy: cy, rotRad: rotRad, boxW: layout.boxW, boxH: layout.boxH, layout: layout };
    }

    // Whole-block animations
    if (preset === 'cinema_credits') {
      var travel = layout.blockH + layout.fontPx * 2.2;
      var scrollY = (0.5 - (localT / dur)) * travel;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-layout.boxW, -layout.boxH * 0.75, layout.boxW * 2, layout.boxH * 1.5);
      ctx.clip();
      ctx.translate(0, scrollY);
      for (var ci = 0; ci < layout.lines.length; ci++) {
        drawStyledTextUnit(ctx, ov, layout, layout.lines[ci].text, anchorX, layout.lines[ci].baselineY, layout.lsPx);
      }
      ctx.restore();
      ctx.restore();
      return { cx: cx, cy: cy, rotRad: rotRad, boxW: layout.boxW, boxH: layout.boxH, layout: layout };
    }

    if (preset === 'stamp_impact') {
      var sp = clamp(localT / 320, 0, 1);
      var sc = 2.15 - 1.15 * easeOutQuint(sp);
      var shakeT = Math.max(0, (localT - 160) / 360);
      var shake = (shakeT > 0 && shakeT < 1) ? Math.exp(-5 * shakeT) * Math.sin(36 * shakeT) * layout.fontPx * 0.08 : 0;
      ctx.save();
      ctx.translate(shake, -shake * 0.6);
      ctx.scale(sc, sc);
      for (var si = 0; si < layout.lines.length; si++) {
        drawStyledTextUnit(ctx, ov, layout, layout.lines[si].text, anchorX, layout.lines[si].baselineY, layout.lsPx);
      }
      ctx.restore();
      ctx.restore();
      return { cx: cx, cy: cy, rotRad: rotRad, boxW: layout.boxW, boxH: layout.boxH, layout: layout };
    }

    // Line / Word / Char animations
    var globalCharIdx = 0;
    var globalWordIdx = 0;
    for (var liIdx = 0; liIdx < layout.lines.length; liIdx++) {
      var line = layout.lines[liIdx];
      var uLine = clamp((localT - liIdx * stagger * 1.6) / Math.max(240, inDur * 0.65), 0, 1);

      if (preset === 'none' || preset === 'highlight_wipe') {
        drawStyledTextUnit(ctx, ov, layout, line.text, anchorX, line.baselineY, layout.lsPx);
      } else if (preset === 'fade_rise') {
        var efr = easeOutCubic(uLine);
        ctx.save();
        ctx.globalAlpha *= efr;
        ctx.translate(0, (1 - efr) * layout.fontPx * 0.48);
        drawStyledTextUnit(ctx, ov, layout, line.text, anchorX, line.baselineY, layout.lsPx);
        ctx.restore();
      } else if (preset === 'kinetic_slide') {
        var eks = easeOutQuint(uLine);
        var dx = -(1 - eks) * (layout.maxLineW * 0.45 + layout.fontPx);
        var skew = (1 - eks) * -0.18;
        ctx.save();
        ctx.globalAlpha *= clamp(uLine * 2.2, 0, 1);
        ctx.transform(1, 0, skew, 1, dx, 0);
        drawStyledTextUnit(ctx, ov, layout, line.text, anchorX, line.baselineY, layout.lsPx);
        ctx.restore();
      } else if (preset === 'blur_reveal') {
        var ebr = easeOutCubic(uLine);
        var blurPx = (1 - ebr) * Math.max(4, layout.fontPx * 0.22);
        ctx.save();
        ctx.globalAlpha *= ebr;
        ctx.translate(0, (1 - ebr) * layout.fontPx * 0.16);
        if (typeof ctx.filter === 'string' && blurPx > 0.4) {
          ctx.filter = 'blur(' + blurPx.toFixed(1) + 'px)';
          drawStyledTextUnit(ctx, ov, layout, line.text, anchorX, line.baselineY, layout.lsPx);
          ctx.filter = 'none';
        } else if (blurPx > 0.5) {
          // Cross-platform soft blur fallback
          ctx.globalAlpha *= 0.45;
          drawStyledTextUnit(ctx, ov, layout, line.text, anchorX - blurPx * 0.35, line.baselineY, layout.lsPx);
          drawStyledTextUnit(ctx, ov, layout, line.text, anchorX + blurPx * 0.35, line.baselineY, layout.lsPx);
        } else {
          drawStyledTextUnit(ctx, ov, layout, line.text, anchorX, line.baselineY, layout.lsPx);
        }
        ctx.restore();
      } else if (preset === 'split_mask') {
        var esm = easeInOutCubic(uLine);
        ctx.save();
        ctx.beginPath();
        ctx.rect(-layout.boxW, line.top - layout.fontPx * 0.1, layout.boxW * 2, line.height + layout.fontPx * 0.2);
        ctx.clip();
        ctx.translate(0, (1 - esm) * line.height * 1.15);
        drawStyledTextUnit(ctx, ov, layout, line.text, anchorX, line.baselineY, layout.lsPx);
        ctx.restore();
      } else if (preset === 'mask_wipe') {
        var emw = easeOutCubic(uLine);
        var startX = -layout.maxLineW / 2 - layout.padX;
        var fullW = layout.maxLineW + layout.padX * 2;
        ctx.save();
        ctx.beginPath();
        ctx.rect(startX, line.top - layout.fontPx * 0.2, fullW * emw, line.height + layout.fontPx * 0.4);
        ctx.clip();
        drawStyledTextUnit(ctx, ov, layout, line.text, anchorX, line.baselineY, layout.lsPx);
        ctx.restore();
      } else if (preset === 'glitch_shift') {
        var bucket = Math.floor(localT / 75);
        var hVal = seededHash(911, liIdx, bucket);
        var glitchOn = hVal > 0.62;
        var jitter = glitchOn ? (seededHash(337, liIdx, bucket) - 0.5) * layout.fontPx * 0.28 : 0;
        if (glitchOn) {
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.fillStyle = '#00F0FF';
          drawTracked(ctx, line.text, anchorX - Math.abs(jitter), line.baselineY, layout.lsPx, 'fill');
          ctx.fillStyle = '#FF004C';
          drawTracked(ctx, line.text, anchorX + Math.abs(jitter), line.baselineY, layout.lsPx, 'fill');
          ctx.restore();
        }
        drawStyledTextUnit(ctx, ov, layout, line.text, anchorX + jitter * 0.35, line.baselineY, layout.lsPx);
      } else if (preset === 'word_pop' || preset === 'drop_cascade') {
        var tokens = line.text.split(/(\s+)/);
        var curX = ov.align === 'left' ? -layout.maxLineW / 2 : (ov.align === 'right' ? layout.maxLineW / 2 - line.width : -line.width / 2);
        var prevAlignW = ctx.textAlign;
        ctx.textAlign = 'left';
        for (var tw = 0; tw < tokens.length; tw++) {
          var tok = tokens[tw];
          if (!tok) continue;
          var twW = measureTracked(ctx, tok, layout.lsPx);
          if (tok.trim()) {
            var uW = clamp((localT - globalWordIdx * (stagger * 1.3)) / 420, 0, 1);
            ctx.save();
            if (preset === 'word_pop') {
              var sPop = 0.55 + 0.45 * dampedSpring(uW);
              ctx.globalAlpha *= clamp(uW * 2.5, 0, 1);
              ctx.translate(curX + twW / 2, line.baselineY - layout.fontPx * 0.3);
              ctx.scale(sPop, sPop);
              drawStyledTextUnit(ctx, ov, layout, tok, -twW / 2, layout.fontPx * 0.3, layout.lsPx);
            } else {
              var eb = easeOutBack(uW);
              var rotW = (1 - uW) * (seededHash(42, globalWordIdx, 1) - 0.5) * 0.22;
              ctx.globalAlpha *= clamp(uW * 2.2, 0, 1);
              ctx.translate(curX + twW / 2, line.baselineY - (1 - eb) * layout.fontPx * 0.85);
              ctx.rotate(rotW);
              drawStyledTextUnit(ctx, ov, layout, tok, -twW / 2, 0, layout.lsPx);
            }
            ctx.restore();
            globalWordIdx++;
          }
          curX += twW + (layout.lsPx || 0);
        }
        ctx.textAlign = prevAlignW;
      } else {
        // Per-character presets: typewriter, tracking_expand, wave_float, neon_flicker
        var chars = splitGraphemes(line.text);
        var extraTrack = preset === 'tracking_expand'
          ? (1 - easeOutCubic(uLine)) * layout.fontPx * 0.26
          : 0;
        var baseCharStartX = ov.align === 'left'
          ? -layout.maxLineW / 2
          : (ov.align === 'right' ? layout.maxLineW / 2 - line.width : -line.width / 2);
        var prevAlignC = ctx.textAlign;
        ctx.textAlign = 'left';
        var lastVisX = baseCharStartX;
        var prefix = '';
        for (var ci2 = 0; ci2 < chars.length; ci2++) {
          var ch = chars[ci2];
          var prevW = prefix ? measureTracked(ctx, prefix, layout.lsPx) : 0;
          prefix += ch;
          var nextW = measureTracked(ctx, prefix, layout.lsPx);
          var chX = baseCharStartX + prevW;
          var chCenterOffset = (ci2 - (chars.length - 1) / 2) * extraTrack;

          if (preset === 'typewriter') {
            var charAppearT = globalCharIdx * Math.max(28, stagger);
            if (localT >= charAppearT) {
              drawStyledTextUnit(ctx, ov, layout, ch, chX, line.baselineY, 0);
              lastVisX = baseCharStartX + nextW;
            }
          } else if (preset === 'tracking_expand') {
            ctx.save();
            ctx.globalAlpha *= easeOutCubic(uLine);
            drawStyledTextUnit(ctx, ov, layout, ch, chX + chCenterOffset, line.baselineY, 0);
            ctx.restore();
          } else if (preset === 'wave_float') {
            var loopPhase = (localT / dur) * Math.PI * 2;
            var dyW = Math.sin(loopPhase * 2 - globalCharIdx * 0.48) * layout.fontPx * 0.14;
            drawStyledTextUnit(ctx, ov, layout, ch, chX, line.baselineY + dyW, 0);
          } else if (preset === 'neon_flicker') {
            var fBucket = Math.floor(localT / 65);
            var hF = seededHash(707, globalCharIdx, fBucket);
            var onLevel = hF < 0.16 ? 0.25 : (hF < 0.32 ? 0.65 : 1.0);
            ctx.save();
            ctx.globalAlpha *= onLevel;
            drawStyledTextUnit(ctx, ov, layout, ch, chX, line.baselineY, 0, onLevel * 1.35);
            ctx.restore();
          }
          globalCharIdx++;
        }
        if (preset === 'typewriter' && liIdx === layout.lines.length - 1) {
          if (Math.floor(localT / 420) % 2 === 0) {
            ctx.fillStyle = ov.color;
            ctx.fillRect(lastVisX + 2, line.baselineY - layout.ascent * 0.9, Math.max(2, layout.fontPx * 0.06), layout.ascent * 1.05);
          }
        }
        ctx.textAlign = prevAlignC;
      }
    }

    ctx.restore();
    return { cx: cx, cy: cy, rotRad: rotRad, boxW: layout.boxW, boxH: layout.boxH, layout: layout };
  }

  function renderTextLayers(ctx, w, h, state, tMs, opts) {
    if (!state || !Array.isArray(state.textOverlays) || !state.textOverlays.length) return [];
    var boxes = [];
    var list = state.textOverlays.slice(0, 12);
    var srcCanvas = null;
    var needsFrosted = list.some(function (t) { return t && t.bgStyle === 'frosted'; });
    if (needsFrosted && ctx.canvas) {
      srcCanvas = document.createElement('canvas');
      srcCanvas.width = w;
      srcCanvas.height = h;
      srcCanvas.getContext('2d').drawImage(ctx.canvas, 0, 0, w, h);
    }
    var passOpts = Object.assign({}, opts || {}, { sourceCanvas: srcCanvas });
    for (var i = 0; i < list.length; i++) {
      boxes.push(renderSingleOverlay(ctx, list[i], w, h, tMs, passOpts));
    }
    if (srcCanvas) { srcCanvas.width = 0; srcCanvas.height = 0; }
    return boxes;
  }

  function hasActiveAnimation(state) {
    if (!state || !Array.isArray(state.textOverlays)) return false;
    return state.textOverlays.some(function (t) {
      return t && t.anim && t.anim.preset && t.anim.preset !== 'none';
    });
  }

  // ---- Selection Overlay Drawing (handles + magnetic snap guides) ----
  function drawSelectionHandles(ctx, box, snapState) {
    if (!box) return;
    ctx.save();
    // Snap guides (canvas space)
    if (snapState) {
      ctx.strokeStyle = '#CDF22B';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      if (snapState.snapX != null) {
        ctx.beginPath();
        ctx.moveTo(snapState.snapX, 0);
        ctx.lineTo(snapState.snapX, ctx.canvas.height);
        ctx.stroke();
      }
      if (snapState.snapY != null) {
        ctx.beginPath();
        ctx.moveTo(0, snapState.snapY);
        ctx.lineTo(ctx.canvas.width, snapState.snapY);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    ctx.translate(box.cx, box.cy);
    ctx.rotate(box.rotRad);
    var hw = box.boxW / 2 + 8;
    var hh = box.boxH / 2 + 8;

    ctx.strokeStyle = '#CDF22B';
    ctx.lineWidth = 2;
    ctx.strokeRect(-hw, -hh, hw * 2, hh * 2);

    // Rotation stem & knob
    var knobY = -hh - 26;
    ctx.beginPath();
    ctx.moveTo(0, -hh);
    ctx.lineTo(0, knobY);
    ctx.stroke();

    ctx.fillStyle = '#CDF22B';
    ctx.strokeStyle = '#08090B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, knobY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 4 Corner scale handles
    var corners = [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh]];
    for (var i = 0; i < corners.length; i++) {
      ctx.fillStyle = '#FAF8F3';
      ctx.strokeStyle = '#08090B';
      ctx.beginPath();
      ctx.arc(corners[i][0], corners[i][1], 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---- Pure-JS Deterministic GIF89a Encoder (Median-Cut 256-Color + Bayer + LZW) ----
  var BAYER_4X4 = [
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5
  ];

  function quantizeRGB555(rgba) {
    // 1. Build 5-bit per channel histogram (32768 buckets)
    var counts = new Uint32Array(32768);
    var len = rgba.length;
    for (var i = 0; i < len; i += 4) {
      var idx = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
      counts[idx]++;
    }
    var colors = [];
    for (var k = 0; k < 32768; k++) {
      if (counts[k] > 0) {
        colors.push({
          r: (k >> 10) & 31,
          g: (k >> 5) & 31,
          b: k & 31,
          count: counts[k]
        });
      }
    }
    if (!colors.length) colors.push({ r: 0, g: 0, b: 0, count: 1 });

    // 2. Median-cut into up to 256 boxes
    function makeBox(list) {
      var rMin = 31, rMax = 0, gMin = 31, gMax = 0, bMin = 31, bMax = 0, total = 0;
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.r < rMin) rMin = c.r; if (c.r > rMax) rMax = c.r;
        if (c.g < gMin) gMin = c.g; if (c.g > gMax) gMax = c.g;
        if (c.b < bMin) bMin = c.b; if (c.b > bMax) bMax = c.b;
        total += c.count;
      }
      return { list: list, rSpan: rMax - rMin, gSpan: gMax - gMin, bSpan: bMax - bMin, total: total };
    }
    var boxes = [makeBox(colors)];
    while (boxes.length < 256) {
      var bestIdx = -1, bestScore = -1;
      for (var bi = 0; bi < boxes.length; bi++) {
        var b = boxes[bi];
        if (b.list.length < 2) continue;
        var span = Math.max(b.rSpan, b.gSpan, b.bSpan);
        var score = span * Math.sqrt(b.total);
        if (score > bestScore) { bestScore = score; bestIdx = bi; }
      }
      if (bestIdx === -1) break;
      var box = boxes.splice(bestIdx, 1)[0];
      var axis = (box.rSpan >= box.gSpan && box.rSpan >= box.bSpan) ? 'r' : (box.gSpan >= box.bSpan ? 'g' : 'b');
      box.list.sort(function (a, c) { return a[axis] - c[axis]; });
      var half = box.total / 2, acc = 0, split = 1;
      for (var si = 0; si < box.list.length - 1; si++) {
        acc += box.list[si].count;
        if (acc >= half) { split = si + 1; break; }
      }
      boxes.push(makeBox(box.list.slice(0, split)));
      boxes.push(makeBox(box.list.slice(split)));
    }

    var palette = new Uint8Array(256 * 3);
    var pCount = Math.min(256, boxes.length);
    for (var pi = 0; pi < pCount; pi++) {
      var bl = boxes[pi].list;
      var sr = 0, sg = 0, sb = 0, sc = 0;
      for (var j = 0; j < bl.length; j++) {
        sr += bl[j].r * bl[j].count;
        sg += bl[j].g * bl[j].count;
        sb += bl[j].b * bl[j].count;
        sc += bl[j].count;
      }
      palette[pi * 3] = Math.round((sr / sc) * 255 / 31);
      palette[pi * 3 + 1] = Math.round((sg / sc) * 255 / 31);
      palette[pi * 3 + 2] = Math.round((sb / sc) * 255 / 31);
    }

    // 3. Lazy-filled 32K RGB555 -> palette index LUT
    var lut = new Int16Array(32768);
    lut.fill(-1);
    return { palette: palette, lut: lut, pCount: pCount };
  }

  function mapFrameToIndices(rgba, w, h, q) {
    var out = new Uint8Array(w * h);
    var pal = q.palette;
    var lut = q.lut;
    var pCount = q.pCount;
    for (var y = 0; y < h; y++) {
      var rowOff = (y & 3) << 2;
      for (var x = 0; x < w; x++) {
        var p = (y * w + x) * 4;
        var d = (BAYER_4X4[rowOff + (x & 3)] - 7.5) * 0.9;
        var r = clamp((rgba[p] + d) | 0, 0, 255);
        var g = clamp((rgba[p + 1] + d) | 0, 0, 255);
        var b = clamp((rgba[p + 2] + d) | 0, 0, 255);
        var key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        var mapped = lut[key];
        if (mapped === -1) {
          var best = 0, bestD = 1e9;
          for (var i = 0; i < pCount; i++) {
            var dr = r - pal[i * 3];
            var dg = g - pal[i * 3 + 1];
            var db = b - pal[i * 3 + 2];
            var dist = dr * dr * 2 + dg * dg * 4 + db * db;
            if (dist < bestD) { bestD = dist; best = i; if (dist === 0) break; }
          }
          lut[key] = mapped = best;
        }
        out[y * w + x] = mapped;
      }
    }
    return out;
  }

  function lzwEncodeGif(indices, minCodeSize) {
    var clearCode = 1 << minCodeSize;
    var eoiCode = clearCode + 1;
    var codeSize = minCodeSize + 1;
    var nextCode = eoiCode + 1;
    var maxCode = (1 << codeSize) - 1;
    // Compact hash map for LZW dictionary (fast, low RAM)
    var hashKeys = new Int32Array(8192);
    var hashVals = new Int16Array(8192);
    hashKeys.fill(-1);

    function resetTable() {
      hashKeys.fill(-1);
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
      maxCode = (1 << codeSize) - 1;
    }

    var bytes = [];
    var bitBuf = 0;
    var bitCount = 0;
    function writeCode(code) {
      bitBuf |= (code << bitCount);
      bitCount += codeSize;
      while (bitCount >= 8) {
        bytes.push(bitBuf & 255);
        bitBuf >>= 8;
        bitCount -= 8;
      }
    }

    writeCode(clearCode);
    var prefix = indices[0];
    for (var i = 1; i < indices.length; i++) {
      var k = indices[i];
      var key = (prefix << 8) | k;
      var slot = ((key * 2654435761) >>> 19) & 8191;
      var found = -1;
      while (hashKeys[slot] !== -1) {
        if (hashKeys[slot] === key) { found = hashVals[slot]; break; }
        slot = (slot + 1) & 8191;
      }
      if (found !== -1) {
        prefix = found;
      } else {
        writeCode(prefix);
        if (nextCode < 4096) {
          hashKeys[slot] = key;
          hashVals[slot] = nextCode++;
          if (nextCode > maxCode + 1 && codeSize < 12) {
            codeSize++;
            maxCode = (1 << codeSize) - 1;
          }
        } else {
          writeCode(clearCode);
          resetTable();
        }
        prefix = k;
      }
    }
    writeCode(prefix);
    writeCode(eoiCode);
    if (bitCount > 0) bytes.push(bitBuf & 255);

    // Pack into GIF sub-blocks (max 255 bytes each)
    var out = [minCodeSize];
    for (var pos = 0; pos < bytes.length; pos += 255) {
      var subLen = Math.min(255, bytes.length - pos);
      out.push(subLen);
      for (var s = 0; s < subLen; s++) out.push(bytes[pos + s]);
    }
    out.push(0); // block terminator
    return new Uint8Array(out);
  }

  function exportAnimatedGif(opts) {
    // opts: { baseCanvas, state, fps, durationMs, maxDim, onProgress, signal }
    var fps = clamp(Number((opts && opts.fps) || 18), 8, 25);
    var maxDim = clamp(Number((opts && opts.maxDim) || 720), 240, 1080);
    var state = opts && opts.state;
    var baseCanvas = opts && opts.baseCanvas;
    if (!baseCanvas || !state) return Promise.reject(new Error('Missing canvas or state'));

    var srcW = baseCanvas.width || 720;
    var srcH = baseCanvas.height || 720;
    var scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    var w = Math.max(16, Math.round(srcW * scale));
    var h = Math.max(16, Math.round(srcH * scale));

    var dur = (opts && opts.durationMs) || 2400;
    if (Array.isArray(state.textOverlays)) {
      state.textOverlays.forEach(function (t) {
        if (t && t.anim && t.anim.preset !== 'none' && t.anim.durationMs) {
          dur = Math.max(dur, Number(t.anim.durationMs));
        }
      });
    }
    var frameCount = Math.max(6, Math.min(90, Math.round((dur / 1000) * fps)));
    var delayCs = Math.max(2, Math.round(100 / fps)); // centiseconds

    var work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    var wctx = work.getContext('2d', { willReadFrequently: true });

    // Ensure all fonts used in overlays are loaded before encoding
    var fontPromises = (state.textOverlays || []).map(function (t) {
      return ensureFullFont(t.font, t.fontWeight, t.italic);
    });

    return Promise.all(fontPromises).then(function () {
      // Sample mid-frame for global 256-color palette (fast & zero flicker)
      wctx.clearRect(0, 0, w, h);
      wctx.drawImage(baseCanvas, 0, 0, w, h);
      renderTextLayers(wctx, w, h, state, dur * 0.65, { isExport: true, forceAnimate: true });
      var midRgba = wctx.getImageData(0, 0, w, h).data;
      var q = quantizeRGB555(midRgba);

      var chunks = [];
      // GIF89a Header + Logical Screen Descriptor (Global Color Table 256 colors)
      var header = new Uint8Array([
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
        w & 255, (w >> 8) & 255,
        h & 255, (h >> 8) & 255,
        0xF7, 0x00, 0x00 // GCT flag=1, colorRes=7, sort=0, size=7 (256 colors)
      ]);
      chunks.push(header);
      chunks.push(q.palette);
      // NETSCAPE2.0 Infinite Loop Application Extension
      chunks.push(new Uint8Array([
        0x21, 0xFF, 0x0B,
        0x4E, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2E, 0x30,
        0x03, 0x01, 0x00, 0x00, 0x00
      ]));

      var frameIdx = 0;
      return new Promise(function (resolve, reject) {
        function step() {
          if (opts && opts.signal && opts.signal.aborted) {
            work.width = 0; work.height = 0;
            reject(new Error('GIF export cancelled'));
            return;
          }
          if (frameIdx >= frameCount) {
            chunks.push(new Uint8Array([0x3B])); // GIF trailer
            work.width = 0; work.height = 0;
            if (opts && opts.onProgress) opts.onProgress(100, frameCount, frameCount);
            resolve(new Blob(chunks, { type: 'image/gif' }));
            return;
          }
          var tMs = (frameIdx / frameCount) * dur;
          wctx.clearRect(0, 0, w, h);
          wctx.drawImage(baseCanvas, 0, 0, w, h);
          renderTextLayers(wctx, w, h, state, tMs, { isExport: true, forceAnimate: true });
          var rgba = wctx.getImageData(0, 0, w, h).data;
          var indices = mapFrameToIndices(rgba, w, h, q);
          var lzw = lzwEncodeGif(indices, 8);

          // Graphic Control Extension + Image Descriptor
          chunks.push(new Uint8Array([
            0x21, 0xF9, 0x04, 0x04,
            delayCs & 255, (delayCs >> 8) & 255,
            0x00, 0x00,
            0x2C,
            0x00, 0x00, 0x00, 0x00,
            w & 255, (w >> 8) & 255,
            h & 255, (h >> 8) & 255,
            0x00
          ]));
          chunks.push(lzw);

          frameIdx++;
          if (opts && opts.onProgress) {
            opts.onProgress(Math.round((frameIdx / frameCount) * 98), frameIdx, frameCount);
          }
          setTimeout(step, 0);
        }
        step();
      });
    });
  }

  // ---- Direct-Manipulation Canvas Controller ----
  function attachCanvasInteraction(opts) {
    // opts: { canvas, getState, getActiveIndex, setActiveIndex, onChange, onCommitUndo, onDoubleTapEdit }
    var canvas = opts.canvas;
    if (!canvas) return { destroy: function () {}, getSnapState: function () { return null; } };
    var activePointers = new Map();
    var mode = null; // 'move' | 'scale' | 'rotate' | 'pinch'
    var dragStart = null;
    var snapState = null;
    var lastSnapKey = '';
    var lastTap = { time: 0, idx: -1, x: 0, y: 0 };

    function toCanvasCoords(ev) {
      var rect = canvas.getBoundingClientRect();
      var sx = canvas.width / Math.max(1, rect.width);
      var sy = canvas.height / Math.max(1, rect.height);
      return { x: (ev.clientX - rect.left) * sx, y: (ev.clientY - rect.top) * sy, sx: sx };
    }

    function toLocal(px, py, box) {
      var dx = px - box.cx, dy = py - box.cy;
      var c = Math.cos(-box.rotRad), s = Math.sin(-box.rotRad);
      return { x: dx * c - dy * s, y: dx * s + dy * c };
    }

    function getBoxes() {
      var st = opts.getState();
      if (!st || !Array.isArray(st.textOverlays) || !st.textOverlays.length) return [];
      var ctx = canvas.getContext('2d');
      var w = canvas.width, h = canvas.height;
      return st.textOverlays.map(function (raw) {
        var ov = normalizeOverlay(raw);
        var layout = computeLayout(ctx, ov, w, h);
        return {
          cx: ov.x * w,
          cy: ov.y * h,
          rotRad: (ov.rotation * Math.PI) / 180,
          boxW: layout.boxW,
          boxH: layout.boxH
        };
      });
    }

    function hitTest(px, py, scaleFactor) {
      var boxes = getBoxes();
      var hitR = Math.max(22, 22 * (scaleFactor || 1));
      var activeIdx = opts.getActiveIndex();

      // Check active layer handles first
      if (activeIdx >= 0 && boxes[activeIdx]) {
        var ab = boxes[activeIdx];
        var loc = toLocal(px, py, ab);
        var hw = ab.boxW / 2 + 8;
        var hh = ab.boxH / 2 + 8;
        if (Math.hypot(loc.x, loc.y - (-hh - 26)) <= hitR) {
          return { idx: activeIdx, mode: 'rotate', box: ab };
        }
        var corners = [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh]];
        for (var ci = 0; ci < corners.length; ci++) {
          if (Math.hypot(loc.x - corners[ci][0], loc.y - corners[ci][1]) <= hitR) {
            return { idx: activeIdx, mode: 'scale', box: ab };
          }
        }
      }

      // Check layer bodies top-to-bottom
      for (var i = boxes.length - 1; i >= 0; i--) {
        var b = boxes[i];
        var l = toLocal(px, py, b);
        if (Math.abs(l.x) <= b.boxW / 2 + 14 && Math.abs(l.y) <= b.boxH / 2 + 14) {
          return { idx: i, mode: 'move', box: b };
        }
      }
      return null;
    }

    function onPointerDown(ev) {
      var st = opts.getState();
      if (!st || !Array.isArray(st.textOverlays) || !st.textOverlays.length) return;
      var pt = toCanvasCoords(ev);
      activePointers.set(ev.pointerId, pt);

      if (activePointers.size === 2) {
        var activeIdx = opts.getActiveIndex();
        if (activeIdx >= 0 && st.textOverlays[activeIdx]) {
          var pts = Array.from(activePointers.values());
          var ov2 = normalizeOverlay(st.textOverlays[activeIdx]);
          mode = 'pinch';
          dragStart = {
            idx: activeIdx,
            dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
            angle: Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x),
            midX: (pts[0].x + pts[1].x) / 2,
            midY: (pts[0].y + pts[1].y) / 2,
            startSize: ov2.size,
            startRot: ov2.rotation,
            startX: ov2.x,
            startY: ov2.y,
            moved: false
          };
          ev.preventDefault();
        }
        return;
      }

      var hit = hitTest(pt.x, pt.y, pt.sx);
      if (!hit) return;

      ev.preventDefault();
      ev.stopPropagation();
      try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}

      // Double-tap inline edit detection
      var now = Date.now();
      if (hit.mode === 'move' && lastTap.idx === hit.idx && (now - lastTap.time) < 330 &&
          Math.hypot(pt.x - lastTap.x, pt.y - lastTap.y) < 30) {
        lastTap.time = 0;
        if (opts.onDoubleTapEdit) opts.onDoubleTapEdit(hit.idx);
        return;
      }
      lastTap = { time: now, idx: hit.idx, x: pt.x, y: pt.y };

      opts.setActiveIndex(hit.idx);
      var ov = normalizeOverlay(st.textOverlays[hit.idx]);
      mode = hit.mode;
      dragStart = {
        idx: hit.idx,
        px: pt.x,
        py: pt.y,
        cx: hit.box.cx,
        cy: hit.box.cy,
        startX: ov.x,
        startY: ov.y,
        startSize: ov.size,
        startRot: ov.rotation,
        startDist: Math.max(10, Math.hypot(pt.x - hit.box.cx, pt.y - hit.box.cy)),
        startAng: Math.atan2(pt.y - hit.box.cy, pt.x - hit.box.cx),
        moved: false
      };
      if (opts.onChange) opts.onChange(false);
    }

    function onPointerMove(ev) {
      if (!mode || !dragStart) return;
      var st = opts.getState();
      if (!st || !st.textOverlays || !st.textOverlays[dragStart.idx]) return;
      var pt = toCanvasCoords(ev);
      activePointers.set(ev.pointerId, pt);
      var target = st.textOverlays[dragStart.idx];
      var w = canvas.width || 1, h = canvas.height || 1;

      if (!dragStart.moved) {
        dragStart.moved = true;
        if (opts.onCommitUndo) opts.onCommitUndo();
      }

      if (mode === 'pinch' && activePointers.size === 2) {
        var pts = Array.from(activePointers.values());
        var dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        var ang = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
        var midX = (pts[0].x + pts[1].x) / 2;
        var midY = (pts[0].y + pts[1].y) / 2;
        target.size = Math.round(clamp(dragStart.startSize * (dist / dragStart.dist), 12, 160));
        var deg = dragStart.startRot + ((ang - dragStart.angle) * 180) / Math.PI;
        target.rotation = Math.round(clamp(((deg + 180) % 360 + 360) % 360 - 180, -180, 180));
        target.x = clamp(dragStart.startX + (midX - dragStart.midX) / w, 0.02, 0.98);
        target.y = clamp(dragStart.startY + (midY - dragStart.midY) / h, 0.02, 0.98);
      } else if (mode === 'move') {
        var nx = clamp(dragStart.startX + (pt.x - dragStart.px) / w, 0.02, 0.98);
        var ny = clamp(dragStart.startY + (pt.y - dragStart.py) / h, 0.02, 0.98);
        var threshX = 10 / w, threshY = 10 / h;
        var snapX = null, snapY = null;
        var xTargets = [0.5, 0.08, 0.92];
        var yTargets = [0.5, 0.12, 0.88];
        for (var xi = 0; xi < xTargets.length; xi++) {
          if (Math.abs(nx - xTargets[xi]) < threshX) { nx = xTargets[xi]; snapX = nx * w; break; }
        }
        for (var yi = 0; yi < yTargets.length; yi++) {
          if (Math.abs(ny - yTargets[yi]) < threshY) { ny = yTargets[yi]; snapY = ny * h; break; }
        }
        snapState = (snapX != null || snapY != null) ? { snapX: snapX, snapY: snapY } : null;
        var sKey = String(snapX) + ':' + String(snapY);
        if (snapState && sKey !== lastSnapKey && typeof navigator !== 'undefined' && navigator.vibrate) {
          try { navigator.vibrate(8); } catch (_) {}
        }
        lastSnapKey = sKey;
        target.x = nx;
        target.y = ny;
      } else if (mode === 'scale') {
        var dNow = Math.max(10, Math.hypot(pt.x - dragStart.cx, pt.y - dragStart.cy));
        target.size = Math.round(clamp(dragStart.startSize * (dNow / dragStart.startDist), 12, 160));
      } else if (mode === 'rotate') {
        var aNow = Math.atan2(pt.y - dragStart.cy, pt.x - dragStart.cx);
        var rawDeg = dragStart.startRot + ((aNow - dragStart.startAng) * 180) / Math.PI;
        rawDeg = ((rawDeg + 180) % 360 + 360) % 360 - 180;
        var snapAngles = [-180, -135, -90, -45, 0, 45, 90, 135, 180];
        for (var ai = 0; ai < snapAngles.length; ai++) {
          if (Math.abs(rawDeg - snapAngles[ai]) < 4) { rawDeg = snapAngles[ai]; break; }
        }
        target.rotation = Math.round(rawDeg);
      }

      ev.preventDefault();
      if (opts.onChange) opts.onChange(false);
    }

    function onPointerEnd(ev) {
      activePointers.delete(ev.pointerId);
      if (activePointers.size === 0) {
        var wasMoved = dragStart && dragStart.moved;
        mode = null;
        dragStart = null;
        snapState = null;
        lastSnapKey = '';
        if (wasMoved && opts.onChange) opts.onChange(true);
      }
    }

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);

    return {
      getSnapState: function () { return snapState; },
      destroy: function () {
        canvas.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
      }
    };
  }

  // ---- Floating Keyboard-Safe Inline Text Editor ----
  var _inlineBar = null;
  function openInlineEditor(initialText, onInput, onDone) {
    if (typeof document === 'undefined') return;
    if (!_inlineBar) {
      _inlineBar = document.createElement('div');
      _inlineBar.className = 'cts-inline-editor';
      _inlineBar.innerHTML =
        '<textarea class="cts-textarea" id="ctsInlineTa" rows="2" maxlength="240" placeholder="Type your text..."></textarea>' +
        '<button type="button" class="cts-btn primary" id="ctsInlineDone">Done</button>';
      document.body.appendChild(_inlineBar);
    }
    var ta = _inlineBar.querySelector('#ctsInlineTa');
    var doneBtn = _inlineBar.querySelector('#ctsInlineDone');
    ta.value = initialText || '';
    _inlineBar.classList.add('open');
    setTimeout(function () { ta.focus(); ta.select(); }, 30);

    function handleInput() { if (onInput) onInput(ta.value); }
    function close() {
      ta.removeEventListener('input', handleInput);
      doneBtn.removeEventListener('click', close);
      ta.removeEventListener('keydown', onKey);
      _inlineBar.classList.remove('open');
      if (onDone) onDone(ta.value);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    }
    ta.addEventListener('input', handleInput);
    doneBtn.addEventListener('click', close);
    ta.addEventListener('keydown', onKey);
  }

  // ---- Shared Inspector UI Panel (4 Tabs: Text | Fonts | Style | Animate) ----
  function mountPanel(container, opts) {
    // opts: { getState, getActiveIndex, setActiveIndex, onUpdate, onCommitUndo, onPlayToggle, onScrub, isPlaying, getTimeMs, onExportGif }
    if (!container) return;
    var uiState = container._ctsUi || (container._ctsUi = {
      tab: 'text',
      fontCat: 'all',
      fontQuery: '',
      gifBusy: false
    });

    function getList() {
      var st = opts.getState();
      if (!st.textOverlays) st.textOverlays = [];
      return st.textOverlays;
    }

    function getActive() {
      var list = getList();
      if (!list.length) return null;
      var idx = clamp(opts.getActiveIndex(), 0, list.length - 1);
      opts.setActiveIndex(idx);
      list[idx] = normalizeOverlay(list[idx]);
      return list[idx];
    }

    function makeSlider(label, value, min, max, step, unit, onVal) {
      var wrap = document.createElement('div');
      wrap.className = 'cts-slider-wrap';
      var head = document.createElement('div');
      head.className = 'cts-slider-head';
      var lbl = document.createElement('span');
      lbl.textContent = label;
      var valEl = document.createElement('span');
      valEl.className = 'cts-slider-val';
      valEl.textContent = value + (unit || '');
      head.appendChild(lbl);
      head.appendChild(valEl);
      var inp = document.createElement('input');
      inp.type = 'range';
      inp.className = 'cts-range';
      inp.min = min; inp.max = max; inp.step = step; inp.value = value;
      var committed = false;
      inp.addEventListener('input', function () {
        if (!committed && opts.onCommitUndo) { committed = true; opts.onCommitUndo(); }
        var v = Number(inp.value);
        valEl.textContent = (step < 1 ? v.toFixed(2) : Math.round(v)) + (unit || '');
        onVal(v);
        if (opts.onUpdate) opts.onUpdate(false);
      });
      inp.addEventListener('change', function () {
        committed = false;
        if (opts.onUpdate) opts.onUpdate(true);
      });
      wrap.appendChild(head);
      wrap.appendChild(inp);
      return wrap;
    }

    function render() {
      container.innerHTML = '';
      var root = document.createElement('div');
      root.className = 'cts-root';

      var list = getList();
      var active = getActive();

      // Layer strip + Add button
      var topRow = document.createElement('div');
      topRow.className = 'cts-row-between';
      var addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'cts-btn primary sm';
      addBtn.textContent = '+ Add Text';
      addBtn.addEventListener('click', function () {
        if (list.length >= 12) return;
        if (opts.onCommitUndo) opts.onCommitUndo();
        var item = createTextOverlay(list.length === 0 ? 'CELORA STUDIO' : 'NEW TEXT', {
          y: clamp(0.76 - list.length * 0.1, 0.18, 0.86)
        });
        list.push(item);
        opts.setActiveIndex(list.length - 1);
        if (opts.onUpdate) opts.onUpdate(true);
        render();
      });
      topRow.appendChild(addBtn);

      if (active) {
        var dupBtn = document.createElement('button');
        dupBtn.type = 'button';
        dupBtn.className = 'cts-btn sm';
        dupBtn.textContent = 'Duplicate';
        dupBtn.addEventListener('click', function () {
          if (list.length >= 12) return;
          if (opts.onCommitUndo) opts.onCommitUndo();
          var copy = normalizeOverlay(JSON.parse(JSON.stringify(active)));
          copy.id = 'txt_' + Date.now();
          copy.y = clamp(copy.y + 0.06, 0.08, 0.92);
          list.push(copy);
          opts.setActiveIndex(list.length - 1);
          if (opts.onUpdate) opts.onUpdate(true);
          render();
        });
        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'cts-btn danger sm';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', function () {
          if (opts.onCommitUndo) opts.onCommitUndo();
          var idx = opts.getActiveIndex();
          list.splice(idx, 1);
          opts.setActiveIndex(Math.max(0, list.length - 1));
          if (opts.onUpdate) opts.onUpdate(true);
          render();
        });
        var actions = document.createElement('div');
        actions.className = 'cts-row';
        actions.appendChild(dupBtn);
        actions.appendChild(delBtn);
        topRow.appendChild(actions);
      }
      root.appendChild(topRow);

      if (list.length > 0) {
        var layerStrip = document.createElement('div');
        layerStrip.className = 'cts-layers';
        list.forEach(function (ov, idx) {
          var chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'cts-layer-chip' + (idx === opts.getActiveIndex() ? ' active' : '');
          chip.textContent = (idx + 1) + '. ' + (ov.text || 'Text').replace(/\n/g, ' ').slice(0, 14);
          chip.addEventListener('click', function () {
            opts.setActiveIndex(idx);
            if (opts.onUpdate) opts.onUpdate(false);
            render();
          });
          layerStrip.appendChild(chip);
        });
        root.appendChild(layerStrip);
      }

      if (!active) {
        var emptyHint = document.createElement('div');
        emptyHint.className = 'cts-hint';
        emptyHint.textContent = 'Tap "+ Add Text" to place customizable typography anywhere on your photo. Drag, pinch, or rotate directly on the canvas.';
        root.appendChild(emptyHint);
        container.appendChild(root);
        return;
      }

      // 4 Sub-Tabs
      var tabs = document.createElement('div');
      tabs.className = 'cts-tabs';
      [
        { id: 'text', label: 'Text' },
        { id: 'fonts', label: 'Fonts (59)' },
        { id: 'style', label: 'Style' },
        { id: 'animate', label: 'Animate' }
      ].forEach(function (t) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'cts-tab' + (uiState.tab === t.id ? ' active' : '');
        b.textContent = t.label;
        b.addEventListener('click', function () {
          uiState.tab = t.id;
          render();
        });
        tabs.appendChild(b);
      });
      root.appendChild(tabs);

      var sec = document.createElement('div');
      sec.className = 'cts-section';

      if (uiState.tab === 'text') {
        var ta = document.createElement('textarea');
        ta.className = 'cts-textarea';
        ta.maxLength = 240;
        ta.value = active.text;
        ta.placeholder = 'Enter text (multi-line supported)...';
        var taUndo = false;
        ta.addEventListener('input', function () {
          if (!taUndo && opts.onCommitUndo) { taUndo = true; opts.onCommitUndo(); }
          active.text = ta.value;
          if (opts.onUpdate) opts.onUpdate(false);
        });
        ta.addEventListener('blur', function () { taUndo = false; });
        sec.appendChild(ta);

        // Align & Casing / Italic row
        var fmtRow = document.createElement('div');
        fmtRow.className = 'cts-row';
        ['left', 'center', 'right'].forEach(function (al) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'cts-btn sm' + (active.align === al ? ' active' : '');
          b.textContent = al[0].toUpperCase() + al.slice(1);
          b.addEventListener('click', function () {
            if (opts.onCommitUndo) opts.onCommitUndo();
            active.align = al;
            if (opts.onUpdate) opts.onUpdate(true);
            render();
          });
          fmtRow.appendChild(b);
        });
        var upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'cts-btn sm' + (active.uppercase ? ' active' : '');
        upBtn.textContent = 'AA';
        upBtn.addEventListener('click', function () {
          if (opts.onCommitUndo) opts.onCommitUndo();
          active.uppercase = !active.uppercase;
          if (opts.onUpdate) opts.onUpdate(true);
          render();
        });
        fmtRow.appendChild(upBtn);

        var meta = resolveFontMeta(active.font);
        if (meta.italic) {
          var itBtn = document.createElement('button');
          itBtn.type = 'button';
          itBtn.className = 'cts-btn sm' + (active.italic ? ' active' : '');
          itBtn.textContent = 'Italic';
          itBtn.addEventListener('click', function () {
            if (opts.onCommitUndo) opts.onCommitUndo();
            active.italic = !active.italic;
            ensureFullFont(active.font, active.fontWeight, active.italic).then(function () {
              if (opts.onUpdate) opts.onUpdate(true);
            });
            render();
          });
          fmtRow.appendChild(itBtn);
        }
        sec.appendChild(fmtRow);

        sec.appendChild(makeSlider('Size', Math.round(active.size), 12, 160, 1, '', function (v) { active.size = v; }));
        sec.appendChild(makeSlider('Rotation', Math.round(active.rotation), -180, 180, 1, '°', function (v) { active.rotation = v; }));
        sec.appendChild(makeSlider('Position X', Math.round(active.x * 100), 2, 98, 1, '%', function (v) { active.x = v / 100; }));
        sec.appendChild(makeSlider('Position Y', Math.round(active.y * 100), 2, 98, 1, '%', function (v) { active.y = v / 100; }));

        var hint = document.createElement('div');
        hint.className = 'cts-hint';
        hint.textContent = 'Tip: Drag text anywhere on the photo, use corner dots to resize, top dot to rotate, or double-tap text to edit.';
        sec.appendChild(hint);

      } else if (uiState.tab === 'fonts') {
        var search = document.createElement('input');
        search.type = 'search';
        search.className = 'cts-input';
        search.placeholder = 'Search 59 fonts...';
        search.value = uiState.fontQuery;
        search.addEventListener('input', function () {
          uiState.fontQuery = search.value;
          renderFontGrid();
        });
        sec.appendChild(search);

        var cats = document.createElement('div');
        cats.className = 'cts-font-cats';
        FONT_CATEGORIES.forEach(function (c) {
          var p = document.createElement('button');
          p.type = 'button';
          p.className = 'cts-cat-pill' + (uiState.fontCat === c.id ? ' active' : '');
          p.textContent = c.label;
          p.addEventListener('click', function () {
            uiState.fontCat = c.id;
            render();
          });
          cats.appendChild(p);
        });
        sec.appendChild(cats);

        var grid = document.createElement('div');
        grid.className = 'cts-font-grid';
        sec.appendChild(grid);

        var io = (typeof IntersectionObserver !== 'undefined')
          ? new IntersectionObserver(function (entries) {
              entries.forEach(function (en) {
                if (en.isIntersecting) {
                  var fid = en.target.dataset.fid;
                  if (FONT_BY_ID[fid]) loadPreviewFont(FONT_BY_ID[fid]);
                  io.unobserve(en.target);
                }
              });
            }, { root: grid, rootMargin: '80px' })
          : null;

        function renderFontGrid() {
          grid.innerHTML = '';
          var q = (uiState.fontQuery || '').trim().toLowerCase();
          FONTS.forEach(function (f) {
            if (uiState.fontCat !== 'all' && f.cat !== uiState.fontCat) return;
            if (q && f.name.toLowerCase().indexOf(q) === -1 && f.cat.indexOf(q) === -1) return;
            var card = document.createElement('button');
            card.type = 'button';
            card.className = 'cts-font-card' + (active.font === f.id ? ' active' : '');
            card.dataset.fid = f.id;
            var sample = document.createElement('span');
            sample.className = 'cts-font-sample';
            sample.style.fontFamily = '"' + f.family + '", ' + f.fallback;
            sample.textContent = f.name;
            var metaEl = document.createElement('span');
            metaEl.className = 'cts-font-meta';
            metaEl.textContent = f.local ? 'Offline' : f.cat;
            card.appendChild(sample);
            card.appendChild(metaEl);
            card.addEventListener('click', function () {
              if (opts.onCommitUndo) opts.onCommitUndo();
              active.font = f.id;
              active.fontWeight = pickClosestWeight(f, active.fontWeight || 700);
              if (!f.italic) active.italic = false;
              ensureFullFont(f.id, active.fontWeight, active.italic).then(function () {
                if (opts.onUpdate) opts.onUpdate(true);
              });
              if (opts.onUpdate) opts.onUpdate(true);
              render();
            });
            grid.appendChild(card);
            if (io) io.observe(card); else loadPreviewFont(f);
          });
        }
        renderFontGrid();

      } else if (uiState.tab === 'style') {
        // Text Color Swatches + Native Picker
        var cLbl = document.createElement('div');
        cLbl.className = 'cts-label';
        cLbl.textContent = 'Text Color & Gradient';
        sec.appendChild(cLbl);

        var swRow = document.createElement('div');
        swRow.className = 'cts-swatches';
        SWATCH_COLORS.forEach(function (hex) {
          var sw = document.createElement('button');
          sw.type = 'button';
          sw.className = 'cts-swatch' + (active.color.toUpperCase() === hex ? ' active' : '');
          sw.style.background = hex;
          sw.title = hex;
          sw.addEventListener('click', function () {
            if (opts.onCommitUndo) opts.onCommitUndo();
            active.color = hex;
            if (opts.onUpdate) opts.onUpdate(true);
            render();
          });
          swRow.appendChild(sw);
        });
        var nativeCol = document.createElement('input');
        nativeCol.type = 'color';
        nativeCol.className = 'cts-color-native';
        nativeCol.value = active.color;
        nativeCol.addEventListener('input', function () {
          active.color = nativeCol.value;
          if (opts.onUpdate) opts.onUpdate(false);
        });
        swRow.appendChild(nativeCol);
        sec.appendChild(swRow);

        // Gradient toggle + second color
        var gradRow = document.createElement('div');
        gradRow.className = 'cts-row';
        var gradBtn = document.createElement('button');
        gradBtn.type = 'button';
        gradBtn.className = 'cts-btn sm' + (active.gradient.enabled ? ' active' : '');
        gradBtn.textContent = 'Gradient Fill';
        gradBtn.addEventListener('click', function () {
          if (opts.onCommitUndo) opts.onCommitUndo();
          active.gradient.enabled = !active.gradient.enabled;
          if (opts.onUpdate) opts.onUpdate(true);
          render();
        });
        gradRow.appendChild(gradBtn);
        if (active.gradient.enabled) {
          var gCol2 = document.createElement('input');
          gCol2.type = 'color';
          gCol2.className = 'cts-color-native';
          gCol2.value = active.gradient.color2 || '#CDF22B';
          gCol2.addEventListener('input', function () {
            active.gradient.color2 = gCol2.value;
            if (opts.onUpdate) opts.onUpdate(false);
          });
          gradRow.appendChild(gCol2);
        }
        sec.appendChild(gradRow);

        // Background styles
        var bgLbl = document.createElement('div');
        bgLbl.className = 'cts-label';
        bgLbl.textContent = 'Background Style';
        sec.appendChild(bgLbl);
        var bgRow = document.createElement('div');
        bgRow.className = 'cts-row';
        BG_STYLES.forEach(function (bs) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'cts-btn sm' + (active.bgStyle === bs.id ? ' active' : '');
          b.textContent = bs.label;
          b.addEventListener('click', function () {
            if (opts.onCommitUndo) opts.onCommitUndo();
            active.bgStyle = bs.id;
            if (opts.onUpdate) opts.onUpdate(true);
            render();
          });
          bgRow.appendChild(b);
        });
        sec.appendChild(bgRow);

        if (active.bgStyle !== 'none') {
          var bgColRow = document.createElement('div');
          bgColRow.className = 'cts-swatches';
          ['#08090B', '#FAF8F3', '#CDF22B', '#FF5C5C', '#2563EB', '#7C3AED'].forEach(function (hex) {
            var sw = document.createElement('button');
            sw.type = 'button';
            sw.className = 'cts-swatch' + (active.bgColor.toUpperCase() === hex ? ' active' : '');
            sw.style.background = hex;
            sw.addEventListener('click', function () {
              if (opts.onCommitUndo) opts.onCommitUndo();
              active.bgColor = hex;
              if (opts.onUpdate) opts.onUpdate(true);
              render();
            });
            bgColRow.appendChild(sw);
          });
          var bgNat = document.createElement('input');
          bgNat.type = 'color';
          bgNat.className = 'cts-color-native';
          bgNat.value = active.bgColor;
          bgNat.addEventListener('input', function () {
            active.bgColor = bgNat.value;
            if (opts.onUpdate) opts.onUpdate(false);
          });
          bgColRow.appendChild(bgNat);
          sec.appendChild(bgColRow);
          sec.appendChild(makeSlider('BG Opacity', Math.round(active.bgAlpha), 10, 100, 1, '%', function (v) { active.bgAlpha = v; }));
          sec.appendChild(makeSlider('BG Radius', Math.round(active.bgRadius * 100), 0, 60, 2, '', function (v) { active.bgRadius = v / 100; }));
        }

        // Effects toggles: Outline, Shadow, Neon Glow
        var fxRow = document.createElement('div');
        fxRow.className = 'cts-row';
        var stBtn = document.createElement('button');
        stBtn.type = 'button';
        stBtn.className = 'cts-btn sm' + (active.stroke.enabled ? ' active' : '');
        stBtn.textContent = 'Outline';
        stBtn.addEventListener('click', function () {
          if (opts.onCommitUndo) opts.onCommitUndo();
          active.stroke.enabled = !active.stroke.enabled;
          if (opts.onUpdate) opts.onUpdate(true);
          render();
        });
        var shBtn = document.createElement('button');
        shBtn.type = 'button';
        shBtn.className = 'cts-btn sm' + (active.shadow.enabled && !active.shadow.neon ? ' active' : '');
        shBtn.textContent = 'Shadow';
        shBtn.addEventListener('click', function () {
          if (opts.onCommitUndo) opts.onCommitUndo();
          if (active.shadow.enabled && !active.shadow.neon) active.shadow.enabled = false;
          else { active.shadow.enabled = true; active.shadow.neon = false; }
          if (opts.onUpdate) opts.onUpdate(true);
          render();
        });
        var neoBtn = document.createElement('button');
        neoBtn.type = 'button';
        neoBtn.className = 'cts-btn sm' + (active.shadow.enabled && active.shadow.neon ? ' active' : '');
        neoBtn.textContent = 'Neon Glow';
        neoBtn.addEventListener('click', function () {
          if (opts.onCommitUndo) opts.onCommitUndo();
          if (active.shadow.enabled && active.shadow.neon) { active.shadow.neon = false; active.shadow.enabled = false; }
          else { active.shadow.enabled = true; active.shadow.neon = true; active.shadow.color = active.color; }
          if (opts.onUpdate) opts.onUpdate(true);
          render();
        });
        fxRow.appendChild(stBtn);
        fxRow.appendChild(shBtn);
        fxRow.appendChild(neoBtn);
        sec.appendChild(fxRow);

        if (active.stroke.enabled) {
          var stColRow = document.createElement('div');
          stColRow.className = 'cts-row';
          var stColLbl = document.createElement('span');
          stColLbl.className = 'cts-label';
          stColLbl.textContent = 'Outline Color';
          var stCol = document.createElement('input');
          stCol.type = 'color';
          stCol.className = 'cts-color-native';
          stCol.value = active.stroke.color;
          stCol.addEventListener('input', function () { active.stroke.color = stCol.value; if (opts.onUpdate) opts.onUpdate(false); });
          stColRow.appendChild(stColLbl);
          stColRow.appendChild(stCol);
          sec.appendChild(stColRow);
          sec.appendChild(makeSlider('Outline Width', Math.round(active.stroke.width * 100), 2, 32, 1, '', function (v) { active.stroke.width = v / 100; }));
        }

        sec.appendChild(makeSlider('Letter Spacing', Math.round(active.letterSpacing * 100), -6, 40, 1, '', function (v) { active.letterSpacing = v / 100; }));
        sec.appendChild(makeSlider('Line Height', Number(active.lineHeight.toFixed(2)), 0.85, 1.9, 0.05, 'x', function (v) { active.lineHeight = v; }));
        sec.appendChild(makeSlider('Curve / Arc', Math.round(active.arc), -100, 100, 2, '', function (v) { active.arc = v; }));
        sec.appendChild(makeSlider('Opacity', Math.round(active.opacity), 10, 100, 1, '%', function (v) { active.opacity = v; }));

        var blendSel = document.createElement('select');
        blendSel.className = 'cts-select';
        BLEND_MODES.forEach(function (bm) {
          var opt = document.createElement('option');
          opt.value = bm.id;
          opt.textContent = 'Blend: ' + bm.label;
          if (active.blend === bm.id) opt.selected = true;
          blendSel.appendChild(opt);
        });
        blendSel.addEventListener('change', function () {
          if (opts.onCommitUndo) opts.onCommitUndo();
          active.blend = blendSel.value;
          if (opts.onUpdate) opts.onUpdate(true);
        });
        sec.appendChild(blendSel);

      } else if (uiState.tab === 'animate') {
        var animGrid = document.createElement('div');
        animGrid.className = 'cts-anim-grid';
        ANIMATIONS.forEach(function (an) {
          var card = document.createElement('button');
          card.type = 'button';
          card.className = 'cts-anim-card' + (active.anim.preset === an.id ? ' active' : '');
          card.textContent = an.label;
          card.addEventListener('click', function () {
            if (opts.onCommitUndo) opts.onCommitUndo();
            active.anim.preset = an.id;
            if (an.id !== 'none' && opts.onPlayToggle && !(opts.isPlaying && opts.isPlaying())) {
              opts.onPlayToggle(true);
            }
            if (opts.onUpdate) opts.onUpdate(true);
            render();
          });
          animGrid.appendChild(card);
        });
        sec.appendChild(animGrid);

        // Timeline playback + scrubber
        var tl = document.createElement('div');
        tl.className = 'cts-timeline';
        var playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'cts-btn primary sm';
        playBtn.textContent = (opts.isPlaying && opts.isPlaying()) ? 'Pause' : 'Play';
        playBtn.addEventListener('click', function () {
          if (opts.onPlayToggle) opts.onPlayToggle();
          render();
        });
        var scrub = document.createElement('input');
        scrub.type = 'range';
        scrub.className = 'cts-range';
        scrub.min = 0;
        scrub.max = active.anim.durationMs || 2400;
        scrub.step = 20;
        scrub.value = opts.getTimeMs ? Math.round(opts.getTimeMs() % (active.anim.durationMs || 2400)) : 0;
        scrub.addEventListener('input', function () {
          if (opts.onScrub) opts.onScrub(Number(scrub.value));
        });
        tl.appendChild(playBtn);
        tl.appendChild(scrub);
        sec.appendChild(tl);

        sec.appendChild(makeSlider('Duration', Number((active.anim.durationMs / 1000).toFixed(1)), 0.8, 5.0, 0.2, 's', function (v) {
          active.anim.durationMs = Math.round(v * 1000);
        }));
        sec.appendChild(makeSlider('Stagger', Math.round(active.anim.staggerMs), 0, 140, 5, 'ms', function (v) {
          active.anim.staggerMs = v;
        }));

        if (opts.onExportGif) {
          var progWrap = document.createElement('div');
          progWrap.className = 'cts-gif-progress';
          var progBar = document.createElement('div');
          progBar.className = 'cts-gif-progress-bar';
          progWrap.appendChild(progBar);

          var gifBtn = document.createElement('button');
          gifBtn.type = 'button';
          gifBtn.className = 'cts-btn primary';
          gifBtn.textContent = uiState.gifBusy ? 'Encoding GIF...' : 'Export Animated GIF';
          gifBtn.disabled = uiState.gifBusy;
          gifBtn.addEventListener('click', function () {
            if (uiState.gifBusy) return;
            uiState.gifBusy = true;
            gifBtn.disabled = true;
            gifBtn.textContent = 'Encoding GIF 0%...';
            progWrap.classList.add('active');
            Promise.resolve(opts.onExportGif(function (pct) {
              gifBtn.textContent = 'Encoding GIF ' + pct + '%...';
              progBar.style.transform = 'scaleX(' + (clamp(pct, 0, 100) / 100) + ')';
            })).finally(function () {
              uiState.gifBusy = false;
              gifBtn.disabled = false;
              gifBtn.textContent = 'Export Animated GIF';
              progWrap.classList.remove('active');
              progBar.style.transform = 'scaleX(0)';
            });
          });
          sec.appendChild(gifBtn);
          sec.appendChild(progWrap);
        }
      }

      root.appendChild(sec);
      container.appendChild(root);
    }

    render();
    return { refresh: render };
  }

  global.CeloraTextStudio = {
    VERSION: '2.1.7',
    FONT_CATEGORIES: FONT_CATEGORIES,
    FONTS: FONTS,
    ANIMATIONS: ANIMATIONS,
    SWATCH_COLORS: SWATCH_COLORS,
    BG_STYLES: BG_STYLES,
    resolveFontMeta: resolveFontMeta,
    loadPreviewFont: loadPreviewFont,
    ensureFullFont: ensureFullFont,
    createTextOverlay: createTextOverlay,
    normalizeOverlay: normalizeOverlay,
    renderTextLayers: renderTextLayers,
    hasActiveAnimation: hasActiveAnimation,
    drawSelectionHandles: drawSelectionHandles,
    attachCanvasInteraction: attachCanvasInteraction,
    openInlineEditor: openInlineEditor,
    exportAnimatedGif: exportAnimatedGif,
    mountPanel: mountPanel
  };
})(typeof window !== 'undefined' ? window : globalThis);
