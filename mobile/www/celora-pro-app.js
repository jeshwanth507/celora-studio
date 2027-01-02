/**
 * CeloraPRO — Mobile App Controller
 * Connects the iOS Liquid Glass Dark UI to CeloraProEngine, Capacitor native APIs,
 * and the Celora backend (https://celorastudio.qd.je).
 */
(function () {
  'use strict';

  // Batch 6: send the device timezone on every Celora API request so the
  // free daily AI quota resets at the user's local midnight.
  const _celoraNativeFetch = window.fetch.bind(window);
  // #8: every network fetch gets a timeout, even call sites that pass no
  // signal. Long AI/export endpoints get a generous budget; a caller
  // signal (user cancel / _mobFetchWithTimeout) is honoured by combining
  // it with the timeout controller, never replaced. blob:/data:/local
  // sample reads are not network waits and are left alone.
  function _fetchTimeoutMs(url) {
    if (!/^https?:\/\//i.test(url)) return 0;
    if (/\/api\/(inpaint|retouch|expand|bg-remove|upscale|mask\/auto|image)\b/.test(url)) return 180000;
    if (/\/api\/(creations\/save|account\/export)\b/.test(url)) return 180000;
    if (/\/api\/creations\//.test(url)) return 120000;
    return 30000;
  }
  window.fetch = function (input, init) {
    let _timeoutCtrl = null, _timeoutTimer = null, _callerSignal = null, _onCallerAbort = null;
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.indexOf('/api/') !== -1) {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        if (typeof Request !== 'undefined' && input instanceof Request && !init) {
          const headers = new Headers(input.headers);
          if (!headers.has('X-User-Timezone')) headers.set('X-User-Timezone', tz);
          input = new Request(input, { headers });
        } else {
          init = Object.assign({}, init || {});
          const headers = new Headers(init.headers || (input && input.headers) || {});
          if (!headers.has('X-User-Timezone')) headers.set('X-User-Timezone', tz);
          init.headers = headers;
        }
      }
      const timeoutMs = _fetchTimeoutMs(url);
      if (timeoutMs && typeof AbortController !== 'undefined') {
        _callerSignal = (init && init.signal) || (input && input.signal) || null;
        _timeoutCtrl = new AbortController();
        _timeoutTimer = setTimeout(() => {
          try { _timeoutCtrl.abort(new DOMException('Request timed out', 'TimeoutError')); }
          catch (_) { try { _timeoutCtrl.abort(); } catch (__) {} }
        }, timeoutMs);
        if (_callerSignal) {
          if (_callerSignal.aborted) _timeoutCtrl.abort(_callerSignal.reason);
          else {
            _onCallerAbort = () => { try { _timeoutCtrl.abort(_callerSignal.reason); } catch (_) { _timeoutCtrl.abort(); } };
            _callerSignal.addEventListener('abort', _onCallerAbort, { once: true });
          }
        }
        if (typeof Request !== 'undefined' && input instanceof Request && !init) {
          input = new Request(input, { signal: _timeoutCtrl.signal });
        } else {
          init = Object.assign({}, init || {}, { signal: _timeoutCtrl.signal });
        }
      }
    } catch (_) {}
    const _cleanup = () => {
      if (_timeoutTimer) clearTimeout(_timeoutTimer);
      if (_callerSignal && _onCallerAbort) {
        try { _callerSignal.removeEventListener('abort', _onCallerAbort); } catch (_) {}
      }
    };
    // On resolve the timer/listener stay armed so a hung body read
    // (r.json()/blob()) still times out / honours user cancel; firing
    // after the body is consumed is a no-op for that request.
    return _celoraNativeFetch(input, init).then(
      (res) => res,
      (err) => { _cleanup(); throw err; }
    );
  };


  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl || '').split(',');
    const mimeMatch = (parts[0] || '').match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(parts[1] || '');
    const u8 = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) u8[i] = bstr.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }
  const DEFAULT_SERVER_URL = 'https://celorastudio.qd.je';
  const APP_VERSION = window.CELORA_APP_VERSION || '2.1.6';
  const Engine = window.CeloraProEngine;
  const escapeHtml = (Engine && Engine.escapeHtml) || function (v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  const $ = (id) => document.getElementById(id);

  // Fix-3 (C-02/C-03): media URLs interpolated into innerHTML must use a
  // safe scheme; names/titles are always escapeHtml'd at those sites.
  function safeMediaUrl(url) {
    const u = String(url == null ? '' : url).trim();
    if (!u) return '';
    if (/^(https:|blob:)/i.test(u)) return u;
    if (/^data:(image|video)\//i.test(u)) return u;
    if (/^(samples\/|\/)/.test(u) && !/^\/\//.test(u)) return u;
    return '';
  }

  // Fix-3 (C-03): the stored server base carried the bearer token to any
  // origin localStorage named. Only known Celora origins are honoured;
  // anything else is dropped and the default is used.
  const ALLOWED_SERVER_ORIGINS = [
    'https://celorastudio.qd.je',
    'https://www.celorastudio.qd.je',
    'https://celora-studio.onrender.com',
  ];
  function validateServerUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      const origin = u.protocol + '//' + u.host;
      if (ALLOWED_SERVER_ORIGINS.indexOf(origin) !== -1 && !u.username && !u.password) {
        return origin;
      }
    } catch (_) {}
    return DEFAULT_SERVER_URL;
  }

  // Fix-3 (C-03): an update/APK URL is only opened when it is an https
  // .apk on the project's GitHub releases path or the Celora site.
  function validateUpdateUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      if (u.protocol !== 'https:' || u.username || u.password) return '';
      if (!/\.apk$/i.test(u.pathname)) return '';
      if (u.host === 'github.com' &&
          u.pathname.indexOf('/jeshwanth507/celora-studio/releases/') === 0) return u.href;
      if (u.host === 'celorastudio.qd.je' || u.host === 'www.celorastudio.qd.je') return u.href;
    } catch (_) {}
    return '';
  }

  // =========================================================
  // PERSISTENT APP STATE
  // =========================================================
  // #15: auth token lives in memory (app.token). Persistence prefers the
  // Capacitor Preferences plugin (native store, outside WebView
  // localStorage) when the installed build provides it; the legacy
  // localStorage copy is then migrated and purged. NOTE: Preferences is
  // NOT in mobile/package.json in this build, so until that plugin is
  // added (outside this change's file scope) persistToken falls back to
  // localStorage to keep the user signed in across cold starts.
  function _capPreferences() {
    try {
      const prefs = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Preferences;
      return (prefs && prefs.get && prefs.set && prefs.remove) ? prefs : null;
    } catch (_) { return null; }
  }
  let _tokenPersistChain = Promise.resolve();
  function _purgeLegacyToken() {
    try { localStorage.removeItem('celora_token'); localStorage.removeItem('cs_auth_token'); } catch (_) {}
  }
  function persistToken(token) {
    const value = token || '';
    const prefs = _capPreferences();
    window.__celoraTokenStorage = prefs ? 'capacitor-preferences' : 'localstorage-fallback';
    _tokenPersistChain = _tokenPersistChain.then(async () => {
      if (prefs) {
        try {
          if (value) await prefs.set({ key: 'celora_token', value });
          else await prefs.remove({ key: 'celora_token' });
          _purgeLegacyToken();
          return;
        } catch (_) { /* fall through to fallback below */ }
      }
      try {
        if (value) localStorage.setItem('celora_token', value);
        else _purgeLegacyToken();
      } catch (_) {}
    });
    return _tokenPersistChain;
  }
  async function hydrateTokenFromPreferences() {
    const prefs = _capPreferences();
    window.__celoraTokenStorage = prefs ? 'capacitor-preferences' : 'localstorage-fallback';
    if (!prefs) return;
    try {
      const got = await prefs.get({ key: 'celora_token' });
      const stored = got && got.value ? String(got.value) : '';
      if (stored) {
        app.token = stored;
        _purgeLegacyToken();
      } else if (app.token) {
        await persistToken(app.token); // migrate legacy copy, then purge it
      }
    } catch (_) {}
  }

  const app = {
    serverUrl: validateServerUrl(localStorage.getItem('celora_server_url') || localStorage.getItem('cs_server_url') || DEFAULT_SERVER_URL),
    token: localStorage.getItem('celora_token') || localStorage.getItem('cs_auth_token') || '',
    user: (() => {
      try { return JSON.parse(localStorage.getItem('celora_user') || localStorage.getItem('cs_user') || 'null'); } catch (_) { return null; }
    })(),
    activeTab: 'home',
    gridMode: 'square', // square | justified
    selectMode: false,
    selectedIds: new Set(),
    cloudAlbum: 'All photos',
    deviceAlbum: 'Recents', deviceFilter: 'all', deviceSort: 'newest', // Fix-4 dead UI wired
    stylesFilter: 'All',
    devicePhotos: [],   // { id, src, name, date, isEdit, kind }
    cloudItems: [],     // loaded from /api/history
    aiStyles: [
      { id: 'cloud_ghibli',     name: 'Pastoral Watercolor', tier: 'Signature', img: 'samples/sample_painted_anime.jpg' },
      { id: 'cloud_pixar',         name: '3D Cinema',           tier: 'Signature', img: 'samples/sample_stylized_3d.jpg' },
      { id: 'cloud_anime_hd',   name: 'Celestial Anime',     tier: 'Signature', img: 'samples/sample_anime_cinema.jpg' },
      { id: 'cloud_comic',      name: 'Graphic Novel',       tier: 'Signature', img: 'samples/sample_comic.jpg' },
      { id: 'Shinkai_53',       name: 'Sunlit Meadow',       tier: 'Instant',   img: 'samples/sample_shinkai.jpg' },
      { id: 'opencv_cel',       name: 'Cel Shaded',          tier: 'Instant',   img: 'samples/sample_cel.jpg' },
      { id: 'opencv_comic',     name: 'Ink Comic',           tier: 'Instant',   img: 'samples/sample_comic.jpg' },
    ],
    customPresets: (() => {
      try { return JSON.parse(localStorage.getItem('celora_custom_presets_v1') || '[]'); } catch (_) { return []; }
    })(),
    favProfiles: (() => {
      try { return JSON.parse(localStorage.getItem('celora_fav_profiles_v1') || '["color","monochrome"]'); } catch (_) { return ['color', 'monochrome']; }
    })(),
    copiedSettings: null,
    pendingUpdate: null,
    lastUpdateCheckAt: 0,
    authMode: 'login',
  };

  // Fix-3 (C-03): forget any stored server override that is not allowlisted.
  try {
    ['celora_server_url', 'cs_server_url'].forEach((k) => {
      const v = localStorage.getItem(k);
      if (v && validateServerUrl(v) !== v.replace(/\/+$/, '')) localStorage.removeItem(k);
    });
  } catch (_) {}

  // Seed default sample photos so Home & Device are immediately rich even before first import
  const SEED_SAMPLES = [
    { id: 'seed_1', src: 'samples/sample_orig.jpg',          name: 'Portrait Sample',     date: 'Sample', isEdit: false, kind: 'photo' },
    { id: 'seed_2', src: 'samples/sample_painted_anime.jpg', name: 'Pastoral Watercolor', date: 'Sample', isEdit: true,  kind: 'ai' },
    { id: 'seed_3', src: 'samples/sample_stylized_3d.jpg',   name: '3D Cinema',           date: 'Sample', isEdit: true,  kind: 'ai' },
    { id: 'seed_4', src: 'samples/sample_anime_cinema.jpg',  name: 'Celestial Anime',     date: 'Sample', isEdit: true,  kind: 'ai' },
  ];

  // =========================================================
  // EDITOR STATE
  // =========================================================
  const ed = {
    open: false,
    img: null,
    srcUrl: '',
    sourceFile: null,
    name: 'Photo',
    state: Engine.createDefaultState(),
    undoStack: [],
    redoStack: [],
    versions: [],
    tier1: 'edit',      // ai | presets | crop | edit
    tier2: 'light',     // auto | light | color | blur | effects | detail | optics | profiles
    effectsTab: 'effects', // effects | vignette | grain | glow
    detailTab: 'sharpening', // sharpening | noise | color_noise
    presetTab: 'Recommended', // Recommended | Categories | Yours
    presetChip: 'All',
    subModal: null,     // null | 'curve' | 'grading' | 'colormix'
    curveChannel: 'rgb',
    gradingWheel: 'shadows',
    hslChannel: 'red',
    wbEyedropper: false,
    maskBrushSize: 0.06,
    maskErase: false,
    maskBusy: false,
    removeBrushSize: 0.05,
    removeErase: false,
    removeMode: 'quick',
    removePrompt: '',
    removeStrokes: [],
    removeBusy: false,
    healUndoStack: [],
    retouch: { smooth: 35, blemish: 25, brighten: 15, eyes: 25, teeth: 15, hair: 20, master: 100, busy: false },
    portraitDepth: { blur: 45, relight: 25, bgGrade: 20, focusX: 50, focusY: 42, busy: false },
    enhance: { denoise: 20, dehaze: 20, sharpen: 30, detail: 25, face: 60, bg: 60, restore: 0, colourise: 0, busy: false },
    expand: { aspect: '16:9', padPct: 22, mode: 'ai', prompt: '', busy: false },
    upscale: { scale: 2, sharpen: 35, denoise: 20, busy: false },
    bgStudio: { mode: 'bokeh', blur: 28, busy: false },
    layerBusy: false,
    aiMode: 'image',    // image | video | gif
    aiSelectedStyle: 'cloud_ghibli',
    snapshotBeforeModal: null,
    cropAspect: null, // Fix-2: locked display aspect while cropping (null = free)
    renderRaf: 0,
    isScrubbing: false,
    jobCancelled: false,
    currentJobId: '',
    zoom: 1,
    panX: 0,
    panY: 0,
    splitWipe: false,
    splitRatio: 0.5,
    blendOriginal: null, // Batch F: true original Image for style-intensity blend
    exportPreset: 'orig', // Batch G: active platform export preset id
    faceSafe: true,       // Batch G: face-safe auto-center toggle
    baLayout: 'side',     // Batch G: share card layout ('side' | 'split' | 'story')
    _faceAnchorImg: null,
    _faceAnchor: null,
    remixKey: '',
    showHistogram: false,
    activeMedia: null,
  };

  // =========================================================
  // HELPERS & TOAST / HAPTICS
  // =========================================================
  let _toastTimer = 0;
  function showToast(msg) {
    const el = $('toastPill');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function haptic(style) {
    // Batch C+: shared safe helper (feature check + try/catch +
    // reduced-motion + SUCCESS/WARNING/ERROR via notification API).
    try {
      if (window.CeloraMotion && window.CeloraMotion.haptic) {
        window.CeloraMotion.haptic(style);
        return;
      }
      const H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics;
      if (!H) return;
      const kind = String(style || 'LIGHT').toUpperCase();
      let call = null;
      if ((kind === 'SUCCESS' || kind === 'WARNING' || kind === 'ERROR') && H.notification) {
        call = H.notification({ type: kind });
      } else if (H.impact) {
        call = H.impact({ style: (kind === 'MEDIUM' || kind === 'HEAVY') ? kind : 'LIGHT' });
      }
      if (call && call.catch) call.catch(() => {});
    } catch (_) {}
  }

  function closeAllPopovers() {
    document.querySelectorAll('.lg-popover.open').forEach((p) => p.classList.remove('open'));
  }

  function togglePopover(id) {
    const el = $(id);
    if (!el) return;
    const wasOpen = el.classList.contains('open');
    closeAllPopovers();
    if (!wasOpen) el.classList.add('open');
  }

  // #11: focus guard. Re-opening an already-open sheet (progress ticks
  // call showProgress -> openSheet every poll) must not steal focus or
  // overwrite the return-focus target; opening a sheet must not yank
  // focus out of a text field the user is typing in; closing restores
  // focus only when focus is inside the closing sheet (or nowhere).
  const _sheetReturnFocus = new Map();
  const _sheetStack = [];
  function _sheetPanel(el) { return el.querySelector('.sheet-panel') || el; }
  function openSheet(id) {
    closeAllPopovers();
    const el = $(id);
    if (!el || el.classList.contains('open')) return;
    const panel = _sheetPanel(el);
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true');
    if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
    const active = document.activeElement;
    _sheetReturnFocus.set(id,
      (active && active !== document.body && !el.contains(active)) ? active : null);
    el.classList.add('open');
    document.body.classList.add('sheet-open');
    if (_sheetStack.indexOf(id) === -1) _sheetStack.push(id);
    const typing = active && (active.isContentEditable ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName || ''));
    if (!typing && !(active && panel.contains(active))) {
      setTimeout(() => {
        // Re-check at fire time: user may have tapped a field meanwhile.
        const now = document.activeElement;
        const nowTyping = now && (now.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(now.tagName || ''));
        if (el.classList.contains('open') && !nowTyping && !panel.contains(now)) {
          try { panel.focus({ preventScroll: true }); } catch (_) {}
        }
      }, 30);
    }
  }
  function closeSheet(id) {
    const el = $(id);
    if (el) el.classList.remove('open');
    const idx = _sheetStack.indexOf(id);
    if (idx !== -1) _sheetStack.splice(idx, 1);
    if (!document.querySelector('.sheet-backdrop.open')) document.body.classList.remove('sheet-open');
    const ret = _sheetReturnFocus.get(id);
    _sheetReturnFocus.delete(id);
    const active = document.activeElement;
    const focusInside = !!(el && active && el.contains(active));
    if (ret && ret.isConnected && ret.focus &&
        (focusInside || !active || active === document.body)) {
      try { ret.focus({ preventScroll: true }); } catch (_) {}
    }
  }
  // One trap for the topmost open sheet (replaces per-panel onkeydown,
  // which missed focus that the guard deliberately left in a field).
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' && ev.key !== 'Tab') return;
    let topId = null;
    for (let i = _sheetStack.length - 1; i >= 0; i--) {
      const el = $(_sheetStack[i]);
      if (el && el.classList.contains('open')) { topId = _sheetStack[i]; break; }
    }
    if (!topId) return;
    if (ev.key === 'Escape') {
      if (topId !== 'progressModal') closeSheet(topId);
      return;
    }
    const panel = _sheetPanel($(topId));
    const f = [...panel.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
      .filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) { ev.preventDefault(); return; }
    const firstEl = f[0], lastEl = f[f.length - 1];
    if (!panel.contains(document.activeElement)) {
      ev.preventDefault(); (ev.shiftKey ? lastEl : firstEl).focus();
    } else if (ev.shiftKey && document.activeElement === firstEl) {
      ev.preventDefault(); lastEl.focus();
    } else if (!ev.shiftKey && document.activeElement === lastEl) {
      ev.preventDefault(); firstEl.focus();
    }
  });

  // #21: keep aria-pressed in step with .active on filter chips (their
  // click handlers live in other mobile scripts), and make role=switch
  // rows operable with Enter/Space, not just tap.
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('.chip-btn,.celora-filter-chip');
    if (!b || !b.parentElement) return;
    const group = b.parentElement;
    setTimeout(() => {
      group.querySelectorAll('.chip-btn,.celora-filter-chip').forEach((x) => {
        x.setAttribute('aria-pressed', x.classList.contains('active') ? 'true' : 'false');
      });
    }, 0);
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const sw = ev.target.closest && ev.target.closest('[role="switch"]');
    if (!sw) return;
    ev.preventDefault();
    sw.click();
  });

  // Fix-2: in-app prompt sheet replaces window.prompt (look codes,
  // profile edit, referral link, delete-account OTP/password).
  // fields: [{id,label,value,type,placeholder,multiline,readonly}]
  let _promptSheetState = null;
  function closePromptSheet(cancelled) {
    const cfg = _promptSheetState;
    _promptSheetState = null;
    const el = $('mobPromptSheet');
    if (el) el.classList.remove('open');
    if (cancelled && cfg && cfg.onCancel) cfg.onCancel();
  }
  function askPromptSheet(cfg) {
    return new Promise((resolve) => {
      openPromptSheet(Object.assign({}, cfg, {
        onConfirm: (values) => resolve(values),
        onCancel: () => resolve(null),
      }));
    });
  }
  function openPromptSheet(cfg) {
    const sheet = $('mobPromptSheet');
    if (!sheet) { // very old cached HTML fallback
      const v = window.prompt(cfg.title || '', (cfg.fields && cfg.fields[0] && cfg.fields[0].value) || '');
      if (v !== null && cfg.onConfirm) cfg.onConfirm({ value: v });
      return;
    }
    _promptSheetState = cfg;
    $('mobPromptTitle').textContent = cfg.title || '';
    const sub = $('mobPromptSub');
    sub.textContent = cfg.sub || '';
    sub.style.display = cfg.sub ? 'block' : 'none';
    const mount = $('mobPromptFields');
    mount.innerHTML = '';
    (cfg.fields || []).forEach((f) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'margin-bottom:10px;text-align:left;';
      if (f.label) {
        const lab = document.createElement('label');
        lab.textContent = f.label;
        lab.style.cssText = 'display:block;font-size:12px;color:var(--muted);margin-bottom:5px;';
        lab.htmlFor = 'mobPrompt_' + f.id;
        wrap.appendChild(lab);
      }
      const inp = document.createElement(f.multiline ? 'textarea' : 'input');
      inp.id = 'mobPrompt_' + f.id;
      inp.className = 'auth-field';
      inp.style.cssText = 'margin:0;width:100%;box-sizing:border-box;' + (f.multiline ? 'min-height:84px;resize:vertical;word-break:break-all;' : '');
      if (!f.multiline) inp.type = f.type || 'text';
      if (f.placeholder) inp.placeholder = f.placeholder;
      if (f.readonly) inp.readOnly = true;
      inp.value = f.value || '';
      wrap.appendChild(inp);
      mount.appendChild(wrap);
    });
    $('mobPromptConfirmBtn').textContent = cfg.confirmLabel || 'Done';
    const copyBtn = $('mobPromptCopyBtn');
    copyBtn.style.display = cfg.copyValue ? 'block' : 'none';
    sheet.classList.add('open');
    const first = mount.querySelector('input,textarea');
    if (first && !first.readOnly) setTimeout(() => first.focus(), 60);
    else if (first) setTimeout(() => first.select(), 60);
  }
  function bindPromptSheet() {
    if (!$('mobPromptSheet')) return;
    $('mobPromptCancelBtn').addEventListener('click', () => closePromptSheet(true));
    $('mobPromptCopyBtn').addEventListener('click', async () => {
      const cfg = _promptSheetState;
      if (!cfg || !cfg.copyValue) return;
      try {
        await navigator.clipboard.writeText(cfg.copyValue);
        showToast(cfg.copyToast || 'Copied');
      } catch (_) {
        const inp = $('mobPromptFields').querySelector('input,textarea');
        if (inp) { inp.focus(); inp.select(); }
        showToast('Select the text and copy it');
      }
    });
    $('mobPromptConfirmBtn').addEventListener('click', () => {
      const cfg = _promptSheetState;
      if (!cfg) return closePromptSheet();
      const values = {};
      (cfg.fields || []).forEach((f) => {
        const inp = $('mobPrompt_' + f.id);
        values[f.id] = inp ? inp.value : '';
      });
      closePromptSheet();
      if (cfg.onConfirm) cfg.onConfirm(values);
    });
  }

  // Batch J: removed dead showComingSoon() helper (all tools live)

  // #7/#8: honest progress. pct is a REAL percentage (server-reported or
  // count-based) or null/undefined for indeterminate (stage label only,
  // no invented %). Within one showing the bar is monotonic: a lower or
  // missing later value never moves it backwards. Cancel is real only
  // when the caller supplies opts.onCancel (or an AI job is running);
  // otherwise the button is disabled and relabelled "Please wait…"
  // instead of pretending to cancel work that keeps running.
  let _progMaxPct = null;
  let _progCancelHandler = null;
  function showProgress(title, sub, pct, opts) {
    const modal = $('progressModal');
    if (!modal || !modal.classList.contains('open')) {
      _progMaxPct = null;
      _progCancelHandler = null;
    }
    if (opts && Object.prototype.hasOwnProperty.call(opts, 'onCancel')) {
      _progCancelHandler = typeof opts.onCancel === 'function' ? opts.onCancel : null;
    }
    const titleEl = $('progTitle'), subEl = $('progSub');
    if (titleEl && titleEl.textContent !== title) titleEl.textContent = title;
    if (subEl && subEl.textContent !== sub) subEl.textContent = sub;
    const pctEl = $('progPct'), fillEl = $('progFill'), barEl = $('progBar');
    if (typeof pct === 'number' && isFinite(pct)) {
      const clamped = Math.min(100, Math.max(0, pct));
      _progMaxPct = _progMaxPct == null ? clamped : Math.max(_progMaxPct, clamped);
    }
    if (_progMaxPct != null) {
      const shown = Math.round(_progMaxPct);
      if (pctEl) pctEl.textContent = shown + '%';
      if (fillEl) { fillEl.classList.remove('prog-indeterminate'); fillEl.style.width = _progMaxPct + '%'; }
      if (barEl) { barEl.setAttribute('aria-valuenow', String(shown)); barEl.removeAttribute('aria-valuetext'); }
    } else {
      if (pctEl) pctEl.textContent = '';
      if (fillEl) { fillEl.classList.add('prog-indeterminate'); fillEl.style.width = ''; }
      if (barEl) { barEl.removeAttribute('aria-valuenow'); barEl.setAttribute('aria-valuetext', sub || 'Working'); }
    }
    const cancelBtn = $('progCancelBtn');
    if (cancelBtn) {
      const done = _progMaxPct != null && _progMaxPct >= 100;
      const cancellable = !done && (!!_progCancelHandler || !!ed._aiJobRunning);
      cancelBtn.disabled = !cancellable;
      cancelBtn.textContent = done ? 'Done' : cancellable ? 'Cancel' : 'Please wait…';
      cancelBtn.setAttribute('aria-disabled', cancellable ? 'false' : 'true');
    }
    openSheet('progressModal');
  }

  function hideProgress() {
    ed._aiJobRunning = false;
    _progCancelHandler = null;
    _progMaxPct = null;
    closeSheet('progressModal');
  }

  // Single honest cancel path for the button and Android Back.
  function requestProgressCancel() {
    if (_progCancelHandler) {
      const btn = $('progCancelBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Cancelling…'; }
      _progCancelHandler();
      return true;
    }
    if (ed._aiJobRunning) { cancelAiJob(); return true; }
    showToast('Still working — please wait');
    return false;
  }

  function isVideoItem(item) {
    if (!item) return false;
    const s = String(item.src || '').toLowerCase();
    return item.kind === 'video' || s.endsWith('.mp4') || s.endsWith('.webm') || s.endsWith('.mov') || s.includes('/video');
  }

  function isGifItem(item) {
    if (!item) return false;
    const s = String(item.src || '').toLowerCase();
    return item.kind === 'gif' || s.endsWith('.gif');
  }

  function openMediaPlayer(item) {
    const modal = $('mediaPlayerModal');
    const vid = $('mediaPlayerVideo');
    const img = $('mediaPlayerImg');
    const title = $('mediaPlayerTitle');
    if (!modal || !vid || !img || !title) {
      showToast('Celora is now photo-only — video & GIF playback was retired.');
      return;
    }
    ed.activeMedia = item;
    title.textContent = (item && item.name) || 'Media';
    if (isVideoItem(item)) {
      img.style.display = 'none';
      vid.style.display = 'block';
      vid.src = item.src;
      vid.play().catch(() => {});
    } else {
      vid.pause();
      vid.style.display = 'none';
      img.style.display = 'block';
      img.src = item.src;
    }
    openSheet('mediaPlayerModal');
  }

  function closeMediaPlayer() {
    const vid = $('mediaPlayerVideo');
    if (vid) { vid.pause(); vid.removeAttribute('src'); }
    if ($('mediaPlayerModal')) closeSheet('mediaPlayerModal');
  }

  // =========================================================
  // TAB NAVIGATION
  // =========================================================
  const SWIPE_TAB_ORDER = ['home', 'styles', 'cloud', 'device'];

  function switchTab(tab, slideDir) {
    const prevTab = app.activeTab;
    app.activeTab = tab;
    closeAllPopovers();
    document.querySelectorAll('.dock-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const map = { home: 'viewHome', device: 'viewDevice', cloud: 'viewCloud', styles: 'viewStyles' };
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    Object.keys(map).forEach((k) => {
      const el = $(map[k]);
      if (!el) return;
      el.classList.remove('tab-enter-left', 'tab-enter-right', 'swipe-dragging', 'swipe-settle');
      el.style.transform = '';
      el.classList.toggle('active', k === tab);
      if (k === tab && !reduceMotion && slideDir && prevTab && prevTab !== tab) {
        void el.offsetWidth;
        el.classList.add(slideDir > 0 ? 'tab-enter-right' : 'tab-enter-left');
      }
    });
    const fab = $('splitFab');
    if (fab) fab.classList.toggle('show', tab === 'device' || tab === 'cloud');
    haptic('LIGHT');
  }

  function initSwipeAndDockDrag() {
    const mainEl = $('main-content');
    const dockEl = $('bottomDock');
    const map = { home: 'viewHome', device: 'viewDevice', cloud: 'viewCloud', styles: 'viewStyles' };
    const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function isSwipeBlocked(target) {
      if ($('editorScreen') && $('editorScreen').classList.contains('open')) return true;
      if ($('authScreen') && $('authScreen').classList.contains('open')) return true;
      if (document.querySelector('.sheet-backdrop.open')) return true;
      if (!target || !target.closest) return false;
      if (target.closest('input, textarea, select, [data-no-tab-swipe]')) return true;
      // Don't hijack horizontal scrollable strips/carousels
      let node = target;
      while (node && node !== mainEl && node !== document.body) {
        if (node.scrollWidth > node.clientWidth + 6) {
          const cs = window.getComputedStyle ? getComputedStyle(node) : null;
          if (cs && (cs.overflowX === 'auto' || cs.overflowX === 'scroll')) return true;
        }
        node = node.parentElement;
      }
      return false;
    }

    // 1. Instagram-style screen horizontal swipe across tabs
    if (mainEl && !mainEl.dataset.swipeBound) {
      mainEl.dataset.swipeBound = '1';
      let sx = 0, sy = 0, st = 0, dx = 0, locked = 0; // 0=undecided, 1=horiz, -1=vert
      let activePane = null;

      mainEl.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1 || isSwipeBlocked(e.target)) { locked = -1; return; }
        sx = e.touches[0].clientX;
        sy = e.touches[0].clientY;
        st = Date.now();
        dx = 0;
        locked = 0;
        activePane = $(map[app.activeTab]) || null;
      }, { passive: true });

      mainEl.addEventListener('touchmove', (e) => {
        if (locked === -1 || !e.touches || e.touches.length !== 1) return;
        const cx = e.touches[0].clientX;
        const cy = e.touches[0].clientY;
        const adx = Math.abs(cx - sx);
        const ady = Math.abs(cy - sy);
        if (locked === 0) {
          if (adx < 12 && ady < 12) return;
          if (adx > ady * 1.35) {
            locked = 1;
            if (activePane && !reduceMotion()) {
              activePane.classList.remove('swipe-settle', 'tab-enter-left', 'tab-enter-right');
              activePane.classList.add('swipe-dragging');
            }
          } else {
            locked = -1;
            return;
          }
        }
        dx = cx - sx;
        if (activePane && !reduceMotion()) {
          const idx = SWIPE_TAB_ORDER.indexOf(app.activeTab);
          const atEdge = (idx <= 0 && dx > 0) || (idx >= SWIPE_TAB_ORDER.length - 1 && dx < 0);
          const tx = atEdge ? dx * 0.2 : Math.max(-110, Math.min(110, dx * 0.55));
          activePane.style.transform = 'translate3d(' + tx.toFixed(1) + 'px,0,0)';
        }
      }, { passive: true });

      const endSwipe = () => {
        if (locked !== 1) { locked = 0; return; }
        locked = 0;
        const dt = Math.max(1, Date.now() - st);
        const vel = Math.abs(dx) / dt;
        const idx = SWIPE_TAB_ORDER.indexOf(app.activeTab);
        const shouldSwitch = Math.abs(dx) > 52 || (Math.abs(dx) > 26 && vel > 0.35);
        if (shouldSwitch && idx !== -1) {
          const dir = dx < 0 ? 1 : -1; // swipe left -> next tab, swipe right -> prev tab
          const nextIdx = idx + dir;
          if (nextIdx >= 0 && nextIdx < SWIPE_TAB_ORDER.length) {
            switchTab(SWIPE_TAB_ORDER[nextIdx], dir);
            activePane = null;
            return;
          }
        }
        if (activePane) {
          activePane.classList.remove('swipe-dragging');
          activePane.classList.add('swipe-settle');
          activePane.style.transform = '';
          const paneRef = activePane;
          setTimeout(() => { paneRef.classList.remove('swipe-settle'); }, 280);
          activePane = null;
        }
      };
      mainEl.addEventListener('touchend', endSwipe, { passive: true });
      mainEl.addEventListener('touchcancel', endSwipe, { passive: true });
    }

    // 2. Smooth drag-through-buttons directly across the bottom dock
    if (dockEl && !dockEl.dataset.dragBound) {
      dockEl.dataset.dragBound = '1';
      let draggingDock = false;
      let dockStartX = 0;
      let lastHoverTab = null;

      dockEl.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        draggingDock = false;
        dockStartX = e.touches[0].clientX;
        lastHoverTab = app.activeTab;
      }, { passive: true });

      dockEl.addEventListener('touchmove', (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        const t = e.touches[0];
        if (!draggingDock && Math.abs(t.clientX - dockStartX) > 10) draggingDock = true;
        if (!draggingDock) return;
        const hit = document.elementFromPoint(t.clientX, t.clientY);
        const btn = hit && hit.closest ? hit.closest('.dock-btn[data-tab]') : null;
        if (btn && btn.dataset.tab && btn.dataset.tab !== lastHoverTab) {
          const oldIdx = SWIPE_TAB_ORDER.indexOf(lastHoverTab);
          const newIdx = SWIPE_TAB_ORDER.indexOf(btn.dataset.tab);
          lastHoverTab = btn.dataset.tab;
          switchTab(btn.dataset.tab, newIdx >= oldIdx ? 1 : -1);
        }
      }, { passive: true });

      dockEl.addEventListener('touchend', () => { draggingDock = false; lastHoverTab = null; }, { passive: true });
      dockEl.addEventListener('touchcancel', () => { draggingDock = false; lastHoverTab = null; }, { passive: true });
    }
  }

  // =========================================================
  // RENDER HOME / DEVICE / CELORAPRO / STYLES
  // =========================================================
  function getAllEdits() {
    const merged = [];
    app.cloudItems.forEach((it) => merged.push(it));
    app.devicePhotos.filter((p) => p.isEdit).forEach((p) => merged.push(p));
    return merged;
  }

  function getRecentPhotos() {
    const seen = new Set();
    return app.devicePhotos.filter((it) => {
      if (!it || !it.src || seen.has(it.src)) return false;
      seen.add(it.src);
      return true;
    }).slice(0, 14);
  }

  function pickOrOpenUserPhoto(onReady) {
    const latest = app.devicePhotos.find((p) => p && p.src && p.kind !== 'video');
    if (latest) {
      openEditorWithSrc(latest.src, latest.name || 'Photo', latest.file || null, onReady);
      return;
    }
    app.pendingOnReady = onReady || null;
    showToast('Select a photo to start');
    if ($('filePhotoInput')) $('filePhotoInput').click();
  }

  function renderHome() {
    const edits = getAllEdits();
    $('homeEditsCount').textContent = edits.length ? `${edits.length} items` : '';
    const editsStrip = $('homeEditsStrip');
    editsStrip.innerHTML = '';
    edits.slice(0, 10).forEach((item) => {
      const card = document.createElement('div');
      card.className = 'edit-card';
      const isVid = isVideoItem(item);
      const isGif = isGifItem(item);
      const mediaHtml = isVid
        ? `<video src="${escapeHtml(safeMediaUrl(item.src))}#t=0.1" muted playsinline preload="metadata"></video><span class="media-play-badge">▶ VIDEO</span>`
        : `<img src="${escapeHtml(safeMediaUrl(item.src))}" alt="${escapeHtml(item.name || 'Edit')}" loading="lazy" />${isGif ? '<span class="media-play-badge">GIF</span>' : ''}`;
      card.innerHTML = `
        ${mediaHtml}
        <button class="edit-card-share" aria-label="Share">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
        </button>`;
      card.addEventListener('click', (e) => {
        if (isVid || isGif) {
          openMediaPlayer(item);
        } else if (e.target.closest('.edit-card-share')) {
          if (item.jobId) shareMobCreation(item.jobId);
          else openEditorWithSrc(item.src, item.name || 'Edit', null, () => openShareSheet());
        } else {
          openEditorWithSrc(item.src, item.name || 'Edit');
        }
      });
      if (!isVid && !isGif) {
        const remixBtn = document.createElement('button');
        remixBtn.type = 'button';
        remixBtn.className = 'celora-remix-btn';
        remixBtn.textContent = 'Remix';
        remixBtn.setAttribute('aria-label', 'Remix this creation');
        remixBtn.addEventListener('click', (ev) => { ev.stopPropagation(); remixItem(item); });
        card.appendChild(remixBtn);
      }
      editsStrip.appendChild(card);
    });

    if (!edits.length) {
      editsStrip.innerHTML = '<div style="font-size:12.5px;color:var(--muted);padding:10px 2px;">No edits yet — select a photo below to start.</div>';
    }

    const recentStrip = $('homeRecentStrip');
    recentStrip.innerHTML = '';
    const recentList = getRecentPhotos();
    if (!recentList.length) {
      const emptyWrap = document.createElement('div');
      emptyWrap.className = 'celora-empty-drop compact';
      emptyWrap.style.minWidth = '100%';
      emptyWrap.innerHTML =
        '<div class="celora-empty-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>' +
        '<div class="celora-empty-title">Select your photos</div>' +
        '<div class="celora-empty-sub">Pick a photo from your device to edit or apply AI styles.</div>' +
        '<button type="button" class="celora-select-btn">+ Select photos</button>';
      emptyWrap.querySelector('.celora-select-btn').addEventListener('click', () => $('filePhotoInput').click());
      recentStrip.appendChild(emptyWrap);
    } else {
      recentList.forEach((item) => {
        const card = document.createElement('div');
        card.className = 'recent-card';
        card.innerHTML = `<img src="${escapeHtml(safeMediaUrl(item.src))}" alt="${escapeHtml(item.name || 'Photo')}" loading="lazy" />`;
        card.addEventListener('click', () => openEditorWithSrc(item.src, item.name || 'Photo', item.file || null));
        recentStrip.appendChild(card);
      });
    }

    const startGrid = $('homeStartGrid');
    startGrid.innerHTML = '';
    const tiles = [
      { type: 'icon', label: 'Open photo', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>', act: () => $('filePhotoInput').click() },
      { type: 'split', label: 'Colour grade', a: 'samples/sample_orig.jpg', b: 'samples/sample_shinkai.jpg', act: () => pickOrOpenUserPhoto(() => { setEditorTier1('edit'); setEditorTier2('color'); }) },
      { type: 'split', label: 'Fix lighting', a: 'samples/sample_orig.jpg', b: 'samples/home-hero.jpg', act: () => pickOrOpenUserPhoto(() => { setEditorTier1('edit'); setEditorTier2('light'); }) },
      { type: 'split', label: 'AI Anime', a: 'samples/sample_orig.jpg', b: 'samples/sample_anime_cinema.jpg', act: () => pickOrOpenUserPhoto(() => { ed.aiMode = 'image'; ed.aiSelectedStyle = 'cloud_anime_hd'; setEditorTier1('ai'); }) },
      { type: 'split', label: '3D Cinema', a: 'samples/sample_orig.jpg', b: 'samples/sample_stylized_3d.jpg', act: () => pickOrOpenUserPhoto(() => { ed.aiMode = 'image'; ed.aiSelectedStyle = 'cloud_pixar'; setEditorTier1('ai'); }) },
      { type: 'split', label: 'Watercolour', a: 'samples/sample_orig.jpg', b: 'samples/sample_painted_anime.jpg', act: () => pickOrOpenUserPhoto(() => { ed.aiMode = 'image'; ed.aiSelectedStyle = 'cloud_ghibli'; setEditorTier1('ai'); }) },
    ];
    tiles.forEach((t) => {
      const btn = document.createElement('button');
      btn.className = 'start-tile';
      if (t.type === 'icon') {
        btn.innerHTML = `<div class="start-box">${t.icon}</div><span class="start-label">${escapeHtml(t.label)}</span>`;
      } else {
        btn.innerHTML = `<div class="start-box"><div class="start-split"><img src="${escapeHtml(safeMediaUrl(t.a))}" alt=""/><img src="${escapeHtml(safeMediaUrl(t.b))}" alt=""/></div></div><span class="start-label">${escapeHtml(t.label)}</span>`;
      }
      btn.addEventListener('click', t.act);
      startGrid.appendChild(btn);
    });
  }

  const MOB_FAV_KEY = 'celora_fav_ids_v1';
  let mobFavIds = new Set();
  try { mobFavIds = new Set(JSON.parse(localStorage.getItem(MOB_FAV_KEY) || '[]')); } catch (_) {}
  function saveMobFavs() {
    try { localStorage.setItem(MOB_FAV_KEY, JSON.stringify(Array.from(mobFavIds))); } catch (_) {}
    scheduleMobWorkspaceSync();
  }
  function getMobFavKey(item) { return String(item.jobId || item.id || item.src || ''); }
  function toggleMobFav(item) {
    const k = getMobFavKey(item);
    if (!k) return;
    if (mobFavIds.has(k)) { mobFavIds.delete(k); showToast('Removed from Favorites'); }
    else { mobFavIds.add(k); showToast('Added to Favorites ★'); }
    saveMobFavs();
    haptic('LIGHT');
    renderAllLibraries();
  }

  // Batch F: Remix metadata. Server history stores only the style name, so
  // style/blend for creations made on this device are kept locally (capped).
  const MOB_REMIX_KEY = 'celora_remix_meta_v1';
  function loadRemixMeta() {
    try { return JSON.parse(localStorage.getItem(MOB_REMIX_KEY) || '{}') || {}; } catch (_) { return {}; }
  }
  function saveRemixMeta(key, meta) {
    if (!key || !meta) return;
    try {
      const all = loadRemixMeta();
      all[String(key)] = Object.assign({}, all[String(key)] || {}, meta, { ts: Date.now() });
      const keys = Object.keys(all).sort((a, b) => (all[b].ts || 0) - (all[a].ts || 0));
      keys.slice(60).forEach((k) => delete all[k]);
      localStorage.setItem(MOB_REMIX_KEY, JSON.stringify(all));
    } catch (_) {}
  }
  function resolveRemixStyle(item) {
    const meta = loadRemixMeta()[String(item.jobId || item.id || '')] || loadRemixMeta()[String(item.src || '')] || {};
    const wanted = [item.styleId, meta.styleId, item.name].filter(Boolean).map((x) => String(x).toLowerCase());
    const hit = app.aiStyles.find((st) => wanted.includes(String(st.id).toLowerCase()) || wanted.includes(String(st.name).toLowerCase()));
    return { styleId: hit ? hit.id : null, styleName: hit ? hit.name : null, styleBlend: meta.styleBlend };
  }
  function remixItem(item) {
    if (!item || !item.src) return;
    const r = resolveRemixStyle(item);
    haptic('LIGHT');
    openEditorWithSrc(item.src, item.name || 'Remix', item.file || null, () => {
      if (r.styleId) ed.aiSelectedStyle = r.styleId;
      if (r.styleBlend != null && Number.isFinite(Number(r.styleBlend))) ed.state.styleBlend = Math.max(0, Math.min(100, Number(r.styleBlend))); // Fix-4 remix blend
      ed.aiMode = 'image';
      setEditorTier1('ai');
      showToast(r.styleId ? ('Remix ready — ' + r.styleName + ' pre-selected') : 'Remix ready — pick a style');
    }, { remixKey: String(item.jobId || item.id || item.src || '') });
  }

  let mobBatchSaveBusy = false;
  function updateMobSelectBar() {
    const bar = $('mobSelectBar');
    const lbl = $('mobSelectCountLbl');
    const delBtn = $('mobDeleteSelectedBtn');
    const saveBtn = $('mobSaveSelectedBtn');
    const pasteBtn = $('mobPasteSelectedBtn');
    const colBtn = $('mobCollageSelectedBtn');
    const zipBtn = $('mobZipSelectedBtn');
    let hasCopied = Boolean(app.copiedSettings);
    if (!hasCopied) {
      try { hasCopied = Boolean(localStorage.getItem('celora_copied_recipe')); } catch (_) {}
    }
    if (lbl) lbl.textContent = app.selectedIds.size + ' selected';
    if (delBtn) delBtn.disabled = mobBatchSaveBusy || app.selectedIds.size === 0;
    if (saveBtn) saveBtn.disabled = mobBatchSaveBusy || app.selectedIds.size === 0;
    if (pasteBtn) pasteBtn.disabled = mobBatchSaveBusy || app.selectedIds.size === 0 || !hasCopied;
    if (colBtn) colBtn.disabled = mobBatchSaveBusy || app.selectedIds.size < 2 || app.selectedIds.size > 4;
    if (zipBtn) zipBtn.disabled = mobBatchSaveBusy || app.selectedIds.size === 0;
    if (bar) bar.classList.toggle('open', Boolean(app.selectMode));
  }

  function exitMobSelectMode() {
    app.selectMode = false;
    app.selectedIds.clear();
    updateMobSelectBar();
    renderAllLibraries();
  }

  const _mobInFlightGets = new Map();
  async function dedupMobFetch(url, opts) {
    const method = ((opts && opts.method) || 'GET').toUpperCase();
    if (method !== 'GET') return fetch(url, opts);
    const key = url + '|' + ((opts && opts.headers && opts.headers.Authorization) || '');
    if (_mobInFlightGets.has(key)) {
      const shared = await _mobInFlightGets.get(key);
      return shared.clone();
    }
    const prom = fetch(url, opts);
    _mobInFlightGets.set(key, prom);
    try {
      const res = await prom;
      return res.clone();
    } finally {
      _mobInFlightGets.delete(key);
    }
  }


  // Batch H: multi-select batch save. Sequential (one blob in memory at a
  // time) so large selections cannot OOM the WebView; failures stay
  // selected so the user can retry just those.
  const MOB_SAVE_EXT = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/gif': 'gif', 'image/avif': 'avif', 'video/mp4': 'mp4',
    'video/webm': 'webm', 'video/quicktime': 'mov',
  };
  function mobSaveFilename(item, blob, index, stamp) {
    let ext = MOB_SAVE_EXT[String((blob && blob.type) || '').split(';')[0].trim().toLowerCase()] || '';
    if (!ext) {
      const m = String(item.src || '').split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i);
      ext = m ? m[1].toLowerCase() : (isVideoItem(item) ? 'mp4' : (isGifItem(item) ? 'gif' : 'jpg'));
      if (ext === 'jpeg') ext = 'jpg';
    }
    const base = String(item.name || 'CeloraPRO_creation')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'CeloraPRO_creation';
    return base + '_' + stamp + '_' + (index + 1) + '.' + ext;
  }
  async function mobFetchCreationBlob(item) {
    const src = String(item.src || '');
    if (!src) throw new Error('missing source');
    let res = await fetch(src);
    if (!res.ok && app.token && app.serverUrl && src.indexOf(app.serverUrl) === 0) {
      res = await fetch(src, { headers: { Authorization: 'Bearer ' + app.token } });
    }
    if (!res.ok) throw new Error('download failed (' + res.status + ')');
    const blob = await res.blob();
    const type = String(blob.type || '').split(';')[0].trim().toLowerCase();
    if (!blob.size || type === 'text/html' || type === 'application/json') {
      throw new Error('unexpected response');
    }
    return blob;
  }
  function mobBlobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(blob);
    });
  }

  // Fix-1: Android WebView ignores <a download> on blob:/data: URLs.
  // Route saves through Capacitor Filesystem (Share fallback), web anchor last.
  async function mobSaveBlobToDevice(blob, fname, opts) {
    const o = opts || {};
    const capFs = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem;
    const capShare = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;
    if (capFs && capFs.writeFile) {
      const b64 = await mobBlobToBase64(blob);
      if (!b64) throw new Error('encode failed');
      const primary = o.documents
        ? { path: fname, data: b64, directory: 'DOCUMENTS' }
        : { path: 'Pictures/CeloraPRO/' + fname, data: b64, directory: 'EXTERNAL_STORAGE', recursive: true };
      try {
        await capFs.writeFile(primary);
        return o.documents ? 'documents' : 'gallery';
      } catch (_) {
        try {
          await capFs.writeFile({ path: fname, data: b64, directory: 'DOCUMENTS' });
          return 'documents';
        } catch (__) {
          if (capShare && capShare.share) {
            const written = await capFs.writeFile({ path: fname, data: b64, directory: 'CACHE' });
            await capShare.share({ title: fname, url: written.uri });
            return 'share';
          }
          throw __;
        }
      }
    }
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = fname;
      document.body.appendChild(a);
      a.click();
      a.remove();
      await new Promise((r) => setTimeout(r, 350));
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
    return 'download';
  }
  async function mobSaveOneCreation(item, index, stamp) {
    const blob = await mobFetchCreationBlob(item);
    const fname = mobSaveFilename(item, blob, index, stamp);
    return mobSaveBlobToDevice(blob, fname);
  }
  async function executeMobBatchSave() {
    if (mobBatchSaveBusy || !app.selectedIds.size) return;
    const seen = new Set();
    const items = [];
    app.cloudItems.concat(app.devicePhotos).forEach((it) => {
      if (app.selectedIds.has(it.id) && !seen.has(it.id)) { seen.add(it.id); items.push(it); }
    });
    if (!items.length) { showToast('Nothing to save'); return; }
    mobBatchSaveBusy = true;
    const saveBtn = $('mobSaveSelectedBtn');
    const saveLabel = saveBtn ? (saveBtn.dataset.cmOrigLabel || saveBtn.textContent) : '';
    if (saveBtn) {
      if (window.CeloraMicro && window.CeloraMicro.startButtonMorph) window.CeloraMicro.startButtonMorph(saveBtn);
      else saveBtn.textContent = 'Saving…';
    }
    updateMobSelectBar();
    const stamp = Date.now();
    const failedIds = [];
    let saved = 0;
    let batchSaveCancelled = false;
    let savedToDocs = 0;
    let savedViaDownload = 0;
    try {
      for (let i = 0; i < items.length; i += 1) {
        if (batchSaveCancelled) break;
        showProgress('Saving creations', 'Saving ' + (i + 1) + ' of ' + items.length + '…',
          Math.round((i / items.length) * 100),
          { onCancel: () => { batchSaveCancelled = true; showToast('Cancelling after this item…'); } });
        try {
          const where = await mobSaveOneCreation(items[i], i, stamp);
          if (where === 'documents') savedToDocs += 1;
          if (where === 'download') savedToDocs += 0, savedViaDownload += 1;
          saved += 1;
        } catch (_) {
          failedIds.push(items[i].id);
        }
      }
      if (!batchSaveCancelled) {
        showProgress('Saving creations', 'Saved ' + saved + ' of ' + items.length, 100);
        await new Promise((r) => setTimeout(r, 350));
      } else {
        showToast('Save cancelled — ' + saved + ' of ' + items.length + ' saved');
      }
    } finally {
      hideProgress();
      mobBatchSaveBusy = false;
      if (saveBtn) {
        if (window.CeloraMicro && window.CeloraMicro.endButtonMorph) {
          window.CeloraMicro.endButtonMorph(saveBtn, !failedIds.length);
        } else {
          saveBtn.textContent = saveLabel || 'Save';
        }
      }
    }
    if (failedIds.length) {
      app.selectedIds = new Set(failedIds);
      updateMobSelectBar();
      renderAllLibraries();
      haptic('WARNING');
      showToast('Saved ' + saved + ' of ' + items.length + ' — ' + failedIds.length + ' failed, still selected');
    } else {
      haptic('SUCCESS');
      showToast(savedToDocs
        ? 'Saved ' + saved + ' — ' + savedToDocs + ' to app documents (not in gallery)'
        : savedViaDownload
          ? 'Downloaded ' + saved + (saved === 1 ? ' creation' : ' creations')
          : 'Saved ' + saved + (saved === 1 ? ' creation' : ' creations') + ' to Pictures/CeloraPRO');
      exitMobSelectMode();
    }
  }

  // Batch J fix: never persist mask alphaData (large dataURLs) in
  // celora_copied_recipe — it can blow the localStorage quota silently.
  function persistCopiedRecipe() {
    try {
      const slim = Engine.cloneState(app.copiedSettings);
      if (Array.isArray(slim.masks)) slim.masks = slim.masks.map((m) => Object.assign({}, m, { alphaData: null }));
      if (slim.mask) slim.mask = Object.assign({}, slim.mask, { alphaData: null });
      slim.doubleExp = { enabled: false, mode: 'screen', opacity: 50, imgId: '' };
      slim.textOverlays = [];
      slim.layers = []; slim.activeLayerIndex = -1; // Batch M: layer pixels session-only
      slim.lutId = '';
      slim.lutTitle = '';
      localStorage.setItem('celora_copied_recipe', JSON.stringify(slim));
    } catch (_) {}
  }

  async function executeMobBatchPaste() {
    if (mobBatchSaveBusy || !app.selectedIds.size) return;
    let recipe = app.copiedSettings;
    if (!recipe) {
      try { recipe = JSON.parse(localStorage.getItem('celora_copied_recipe') || 'null'); } catch (_) {}
    }
    if (!recipe) {
      showToast('Copy settings from a photo in the editor first');
      return;
    }
    const seen = new Set();
    const items = [];
    app.cloudItems.concat(app.devicePhotos).forEach((it) => {
      if (app.selectedIds.has(it.id) && !seen.has(it.id) && !isVideoItem(it) && !isGifItem(it)) {
        seen.add(it.id);
        items.push(it);
      }
    });
    if (!items.length) { showToast('Select at least 1 photo to paste edits'); return; }
    if (items.length > 20) { showToast('Batch paste is limited to 20 photos at a time'); return; }

    const cleanRecipe = Engine.cloneState(recipe);
    cleanRecipe.crop = { x: 0, y: 0, w: 1, h: 1 };
    cleanRecipe.rotate90 = 0;
    cleanRecipe.straighten = 0;
    cleanRecipe.perspV = 0;
    cleanRecipe.perspH = 0;
    cleanRecipe.flipH = false;
    cleanRecipe.flipV = false;
    cleanRecipe.masks = []; // Batch J fix: source-photo masks must not paste onto other photos
    cleanRecipe.mask = Engine.createDefaultState().mask;
    cleanRecipe.doubleExp = { enabled: false, mode: 'screen', opacity: 50, imgId: '' };
    cleanRecipe.textOverlays = [];
    cleanRecipe.layers = []; cleanRecipe.activeLayerIndex = -1; // Batch M
    cleanRecipe.lutId = ''; // Batch K fix: match persistCopiedRecipe (LUT registry is session-local)
    cleanRecipe.lutTitle = '';
    cleanRecipe.activeMaskIndex = 0;

    mobBatchSaveBusy = true;
    const pasteBtn = $('mobPasteSelectedBtn');
    const prevLbl = pasteBtn ? pasteBtn.textContent : 'Paste';
    updateMobSelectBar();
    let applied = 0;
    let failed = 0;
    try {
      for (let i = 0; i < items.length; i += 1) {
        if (pasteBtn) pasteBtn.textContent = (i + 1) + '/' + items.length;
        try {
          const src = items[i].src || items[i].url || items[i].image_url;
          const img = await new Promise((resolve, reject) => {
            const im = new Image();
            im.crossOrigin = 'anonymous';
            im.onload = () => resolve(im);
            im.onerror = () => reject(new Error('load'));
            im.src = src;
          });
          const dataUrl = Engine.exportImage(img, cleanRecipe, { format: 'image/jpeg', quality: 0.92, maxDim: 1600 });
          app.devicePhotos.unshift({
            id: 'batch_' + Date.now() + '_' + i,
            src: dataUrl,
            name: (items[i].name || 'Photo') + ' · Edited',
            date: new Date().toLocaleDateString(),
            isEdit: true,
            kind: 'photo',
          });
          applied += 1;
        } catch (_) {
          failed += 1;
        }
      }
    } finally {
      mobBatchSaveBusy = false;
      if (pasteBtn) pasteBtn.textContent = prevLbl || 'Paste';
    }
    if (applied > 0) {
      haptic('MEDIUM');
      showToast('Applied edits to ' + applied + (applied === 1 ? ' photo' : ' photos') + (failed ? ' (' + failed + ' skipped)' : '') + ' — session only, save to keep');
      exitMobSelectMode();
    } else {
      updateMobSelectBar();
      showToast('Could not apply edits to selected photos');
    }
  }

  async function executeMobCollage() {
    if (mobBatchSaveBusy) return;
    const seen = new Set();
    const items = [];
    app.cloudItems.concat(app.devicePhotos).forEach((it) => {
      if (app.selectedIds.has(it.id) && !seen.has(it.id) && !isVideoItem(it) && !isGifItem(it)) {
        seen.add(it.id);
        items.push(it);
      }
    });
    if (items.length < 2 || items.length > 4) {
      showToast('Select 2 to 4 photos for a collage');
      return;
    }
    mobBatchSaveBusy = true;
    updateMobSelectBar();
    try {
      const imgs = [];
      for (let i = 0; i < items.length; i++) {
        const src = items[i].src || items[i].url || items[i].image_url;
        const im = await new Promise((resolve, reject) => {
          const el = new Image();
          el.crossOrigin = 'anonymous';
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('load'));
          el.src = src;
        });
        imgs.push(im);
      }
      const dataUrl = Engine.renderCollageDataUrl(imgs, { size: 1400, aspect: 1, gap: 16, radius: 18, bg: '#0B0C10' });
      const entry = {
        id: 'col_' + Date.now(),
        src: dataUrl,
        name: 'Collage (' + imgs.length + ' photos)',
        date: new Date().toLocaleDateString(),
        isEdit: true,
        kind: 'photo',
      };
      app.devicePhotos.unshift(entry);
      haptic('MEDIUM');
      exitMobSelectMode();
      showToast('Collage created — opening in Editor');
      openEditorWithSrc(dataUrl, entry.name, null);
    } catch (_) {
      showToast('Could not build collage from selected photos');
    } finally {
      mobBatchSaveBusy = false;
      updateMobSelectBar();
    }
  }


  // Batch O: true batch ZIP export of selected library items (max 50).
  async function executeMobBatchZip() {
    if (mobBatchSaveBusy || !app.selectedIds.size) return;
    const seen = new Set(); const items = [];
    app.cloudItems.concat(app.devicePhotos).forEach((it) => {
      if (app.selectedIds.has(it.id) && !seen.has(it.id)) { seen.add(it.id); items.push(it); }
    });
    if (!items.length) { showToast('Nothing to export'); return; }
    if (items.length > 50) { showToast('ZIP export is limited to 50 items'); return; }
    mobBatchSaveBusy = true; updateMobSelectBar();
    const entries = []; const stamp = Date.now(); let failed = 0;
    let zipCancelled = false;
    try {
      for (let i = 0; i < items.length; i += 1) {
        if (zipCancelled) break;
        showProgress('ZIP export', 'Packing ' + (i + 1) + ' of ' + items.length + '…',
          Math.round((i / items.length) * 100),
          { onCancel: () => { zipCancelled = true; showToast('Cancelling after this item…'); } });
        try {
          const blob = await mobFetchCreationBlob(items[i]);
          entries.push({ name: mobSaveFilename(items[i], blob, i, stamp), data: new Uint8Array(await blob.arrayBuffer()) });
        } catch (_) { failed += 1; }
      }
    } finally { hideProgress(); mobBatchSaveBusy = false; updateMobSelectBar(); }
    if (zipCancelled) { showToast('ZIP export cancelled — nothing saved'); return; }
    if (!entries.length) { showToast('ZIP export failed — nothing packed'); return; }
    const where = await mobSaveBlobToDevice(Engine.buildZipBlob(entries), 'celora_export_' + stamp + '.zip', { documents: true });
    haptic('SUCCESS');
    showToast('ZIP exported: ' + entries.length + ' files' + (failed ? ' (' + failed + ' failed)' : '') + (where === 'share' ? ' — ready to share' : ''));
    exitMobSelectMode();
  }

  async function executeMobBatchDelete() {
    if (!app.selectedIds.size) return;
    const selIds = new Set(app.selectedIds);
    const prevCloud = app.cloudItems.slice();
    const prevDevice = app.devicePhotos.slice();
    const cloudMatches = app.cloudItems.filter((it) => selIds.has(it.id));
    const cloudJobIds = cloudMatches.map((it) => it.jobId || it.id).filter(Boolean);
    const delCount = selIds.size;

    // Optimistic UI update: remove immediately, roll back if server rejects
    app.cloudItems = app.cloudItems.filter((it) => !selIds.has(it.id));
    app.devicePhotos = app.devicePhotos.filter((it) => !selIds.has(it.id));
    exitMobSelectMode();

    if (cloudJobIds.length && app.token) {
      try {
        const r = await fetch(app.serverUrl + '/api/creations/batch-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + app.token },
          body: JSON.stringify({ job_ids: cloudJobIds }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.ok) {
          app.cloudItems = prevCloud;
          app.devicePhotos = prevDevice;
          renderAllLibraries();
          showToast(d.error || 'Could not move items to Trash');
          return;
        }
      } catch (_) {
        app.cloudItems = prevCloud;
        app.devicePhotos = prevDevice;
        renderAllLibraries();
        showToast('Network error — restored items');
        return;
      }
    }
    haptic('SUCCESS');
    showToast('Moved ' + delCount + (delCount === 1 ? ' item' : ' items') + ' to Trash (7-day restore)');
  }

  function renderPhotoGrid(gridEl, emptyEl, items, countEl) {
    gridEl.className = 'photo-grid'
      + (app.gridMode === 'justified' ? ' justified' : '')
      + (app.selectMode ? ' select-mode' : '');
    if (countEl) countEl.textContent = `${items.length} ${items.length === 1 ? 'photo' : 'photos'}`;
    gridEl.innerHTML = '';
    if (!items.length) {
      if (emptyEl) emptyEl.style.display = 'flex';
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';
    items.forEach((item) => {
      const cell = document.createElement('div');
      cell.className = 'photo-cell' + (app.selectedIds.has(item.id) ? ' selected' : '');
      const isVid = isVideoItem(item);
      const isGif = isGifItem(item);
      cell.innerHTML = `
        ${isVid ? `<video src="${escapeHtml(safeMediaUrl(item.src))}#t=0.1" muted playsinline preload="metadata"></video>` : `<img src="${escapeHtml(safeMediaUrl(item.src))}" alt="${escapeHtml(item.name || '')}" loading="lazy" />`}
        ${isVid ? '<span class="media-play-badge">▶ VIDEO</span>' : (item.kind === 'ai' ? '<span class="celora-ai-badge">AI Styled</span>' : (item.badge ? `<span class="photo-badge">${escapeHtml(item.badge)}</span>` : ''))}
        ${(typeof item.expiresInDays === 'number' && item.expiresInDays <= 2) ? `<span class="celora-exp-badge">${item.expiresInDays <= 1 ? 'Expires today' : item.expiresInDays + 'd left'}</span>` : ''}
        <span class="photo-check">${app.selectedIds.has(item.id) ? '✓' : ''}</span>`;
      let lpTimer = null;
      let lpFired = false;
      const startLP = () => {
        lpFired = false;
        clearTimeout(lpTimer);
        lpTimer = setTimeout(() => {
          lpFired = true;
          app.selectMode = true;
          app.selectedIds.add(item.id);
          haptic('MEDIUM');
          updateMobSelectBar();
          renderAllLibraries();
        }, 450);
      };
      const cancelLP = () => { clearTimeout(lpTimer); };
      cell.addEventListener('pointerdown', startLP, { passive: true });
      cell.addEventListener('pointerup', cancelLP, { passive: true });
      cell.addEventListener('pointermove', cancelLP, { passive: true });
      cell.addEventListener('pointercancel', cancelLP, { passive: true });
      cell.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        app.selectMode = true;
        app.selectedIds.add(item.id);
        updateMobSelectBar();
        renderAllLibraries();
      });
      cell.addEventListener('click', () => {
        if (lpFired) { lpFired = false; return; }
        if (app.selectMode) {
          if (app.selectedIds.has(item.id)) app.selectedIds.delete(item.id);
          else app.selectedIds.add(item.id);
          haptic('LIGHT');
          updateMobSelectBar();
          renderAllLibraries();
        } else if (isVid || isGif) {
          openMediaPlayer(item);
        } else {
          openEditorWithSrc(item.src, item.name || 'Photo', item.file || null);
        }
      });
      const fKey = getMobFavKey(item);
      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.className = 'celora-fav-btn' + (mobFavIds.has(fKey) ? ' is-fav' : '');
      favBtn.textContent = mobFavIds.has(fKey) ? '★' : '☆';
      favBtn.addEventListener('click', (ev) => { ev.stopPropagation(); toggleMobFav(item); });
      cell.appendChild(favBtn);
      if (!isVid && !isGif && (item.kind === 'ai' || item.isEdit)) {
        const remixBtn = document.createElement('button');
        remixBtn.type = 'button';
        remixBtn.className = 'celora-remix-btn';
        remixBtn.textContent = 'Remix';
        remixBtn.setAttribute('aria-label', 'Remix this creation');
        remixBtn.addEventListener('click', (ev) => { ev.stopPropagation(); remixItem(item); });
        cell.appendChild(remixBtn);
      }
      gridEl.appendChild(cell);
    });
  }

  function getFilteredCloudItems() {
    let list = app.cloudItems.concat(app.devicePhotos.filter((p) => p.isEdit));
    if (app.cloudAlbum === 'Your edits') list = list.filter((i) => i.isEdit);
    else if (app.cloudAlbum === 'AI Stylized') list = list.filter((i) => i.kind === 'ai');
    else if (app.cloudAlbum === 'Imports') list = app.devicePhotos;

    const mf = app.cloudMediaFilter || 'all';
    if (mf === 'favorites') list = list.filter((i) => mobFavIds.has(getMobFavKey(i)));
    return list;
  }

  function updateMobRetentionBar() {
    const bar = $('mobRetentionBar');
    const txt = $('mobRetentionText');
    const pill = $('mobRetentionPill');
    if (!bar || !txt || !pill) return;
    const items = app.cloudItems || [];
    if (!items.length) {
      bar.style.display = 'none';
      return;
    }
    const days = items.map((it) => it.expiresInDays).filter((d) => typeof d === 'number' && d >= 0);
    const minDays = days.length ? Math.min.apply(null, days) : null;
    const urgentCount = days.filter((d) => d <= 2).length;
    const label = items.length + (items.length === 1 ? ' cloud creation shown' : ' cloud creations shown');
    let expiryText = 'stored up to 7 days';
    if (minDays !== null) {
      expiryText = minDays <= 1 ? 'oldest expires today' : ('oldest expires in ' + minDays + ' days');
    }
    txt.textContent = label + ' · ' + expiryText;
    bar.classList.toggle('is-urgent', urgentCount > 0);
    pill.textContent = urgentCount > 0
      ? (urgentCount + ' expiring soon — save favorites')
      : '7-day cloud window';
    bar.style.display = 'flex';
  }

  function renderAllLibraries() {
    renderHome();
    let devItems = app.devicePhotos.slice();
    if (app.deviceAlbum === 'Edits') devItems = devItems.filter((p) => p.isEdit);
    else if (app.deviceAlbum === 'Imports') devItems = devItems.filter((p) => !p.isEdit);
    if (app.deviceFilter === 'photos') devItems = devItems.filter((p) => p.kind !== 'video' && p.kind !== 'gif');
    else if (app.deviceFilter === 'videos') devItems = devItems.filter((p) => p.kind === 'video' || p.kind === 'gif');
    else if (app.deviceFilter === 'favorites') devItems = devItems.filter((p) => p.fav || (typeof isFavItem === 'function' && isFavItem(p)));
    if (app.deviceSort === 'oldest') devItems.reverse();
    else if (app.deviceSort === 'name') devItems.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||'')));
    if ($('deviceAlbumLabel')) $('deviceAlbumLabel').textContent = app.deviceAlbum;
    renderPhotoGrid($('devicePhotoGrid'), $('deviceEmptyState'), devItems, $('deviceCountLabel'));
    $('cloudAlbumLabel').textContent = app.cloudAlbum;
    updateMobRetentionBar();
    const cloudList = getFilteredCloudItems();
    renderPhotoGrid($('cloudPhotoGrid'), $('cloudEmptyState'), cloudList, $('cloudCountLabel'));
  }

  const MOB_STYLE_FAV_KEY = 'celora_fav_styles_v1';
  const MOB_STYLE_RECENT_KEY = 'celora_recent_styles_v1';

  function getMobFavStyles() {
    try { return new Set(JSON.parse(localStorage.getItem(MOB_STYLE_FAV_KEY) || '[]')); } catch (_) { return new Set(); }
  }
  function toggleMobFavStyle(styleKey, label) {
    const s = getMobFavStyles();
    const added = !s.has(styleKey);
    if (added) s.add(styleKey); else s.delete(styleKey);
    try { localStorage.setItem(MOB_STYLE_FAV_KEY, JSON.stringify(Array.from(s))); } catch (_) {}
    haptic('LIGHT');
    showToast(added ? `Starred "${label}"` : `Removed "${label}" from favorites`);
    renderStylesShowcase();
  }
  function recordMobRecentStyle(styleKey) {
    let arr = [];
    try { arr = JSON.parse(localStorage.getItem(MOB_STYLE_RECENT_KEY) || '[]'); } catch (_) {}
    arr = [styleKey].concat(arr.filter((k) => k !== styleKey)).slice(0, 10);
    try { localStorage.setItem(MOB_STYLE_RECENT_KEY, JSON.stringify(arr)); } catch (_) {}
  }

  function renderStylesShowcase() {
    const grid = $('stylesMasonryGrid');
    grid.innerHTML = '';
    const favSet = getMobFavStyles();
    let recentArr = [];
    try { recentArr = JSON.parse(localStorage.getItem(MOB_STYLE_RECENT_KEY) || '[]'); } catch (_) {}
    const recentOrder = new Map(recentArr.map((k, idx) => [k, idx]));

    const cards = [];
    app.aiStyles.forEach((s) => {
      cards.push({ key: 'ai:' + s.id, name: s.name, tag: s.tier === 'Signature' ? 'AI HD' : 'Instant', cat: s.tier, img: s.img, type: 'ai', id: s.id });
    });
    Engine.BUILTIN_PRESETS.forEach((p, idx) => {
      const sampleImgs = ['samples/sample_shinkai.jpg', 'samples/home-hero.jpg', 'samples/sample_painted_anime.jpg', 'samples/sample_orig.jpg'];
      cards.push({ key: 'preset:' + p.id, name: p.name, tag: p.group, cat: p.group, img: sampleImgs[idx % sampleImgs.length], type: 'preset', id: p.id, adj: p.adj });
    });

    let filtered = cards;
    if (app.stylesFilter === 'Favorites') {
      filtered = cards.filter((c) => favSet.has(c.key));
    } else if (app.stylesFilter === 'Recent') {
      filtered = cards.filter((c) => recentOrder.has(c.key)).sort((a, b) => recentOrder.get(a.key) - recentOrder.get(b.key));
    } else if (app.stylesFilter !== 'All') {
      filtered = cards.filter((c) => c.cat === app.stylesFilter);
    }

    if (!filtered.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;padding:28px 14px;text-align:center;color:var(--muted);font-size:13px;">${
        app.stylesFilter === 'Favorites'
          ? 'Tap ★ on any style or preset to save favorites here.'
          : 'No recently used styles yet — pick any style to get started.'
      }</div>`;
      return;
    }

    filtered.forEach((c) => {
      const el = document.createElement('div');
      el.className = 'style-card';
      el.style.position = 'relative';
      const isFav = favSet.has(c.key);
      el.innerHTML = `
        <img src="${escapeHtml(safeMediaUrl(c.img))}" alt="${escapeHtml(c.name)}" loading="lazy" />
        <button type="button" class="style-fav-btn" aria-label="Favorite ${escapeHtml(c.name)}" aria-pressed="${isFav}" style="position:absolute;top:2px;right:2px;width:44px;height:44px;min-width:44px;min-height:44px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(11,12,16,0.7);color:${isFav ? '#F4C95D' : '#D1D1D6'};font-size:14px;display:flex;align-items:center;justify-content:center;z-index:2;">${isFav ? '★' : '☆'}</button>
        <div class="style-card-meta">
          <span class="style-card-name">${escapeHtml(c.name)}</span>
          <span class="style-card-tag">${escapeHtml(c.tag)}</span>
        </div>`;
      el.querySelector('.style-fav-btn').addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleMobFavStyle(c.key, c.name);
      });
      el.addEventListener('click', () => {
        recordMobRecentStyle(c.key);
        pickOrOpenUserPhoto(() => {
          if (c.type === 'ai') {
            ed.aiMode = 'image';
            ed.aiSelectedStyle = c.id;
            setEditorTier1('ai');
          } else {
            pushUndo();
            ed.state = Engine.applyPresetPreserving(ed.state, c.adj);
            scheduleRender();
            setEditorTier1('presets');
            showToast(`Applied "${c.name}" preset`);
          }
        });
      });
      grid.appendChild(el);
    });
  }

  // =========================================================
  // FILE IMPORT & CAMERA
  // =========================================================
  function handleImportedFile(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const entry = {
      id: 'dev_' + Date.now(),
      src: url,
      file,
      name: file.name || 'Imported Photo',
      date: new Date().toLocaleDateString(),
      isEdit: false,
      kind: file.type.startsWith('video/') ? 'video' : 'photo',
    };
    app.devicePhotos.unshift(entry);
    renderAllLibraries();
    showToast('1 Photo successfully imported');
    const pending = app.pendingOnReady || null;
    app.pendingOnReady = null;
    openEditorWithSrc(url, entry.name, file, pending);
  }

  // =========================================================
  // FULL-BLEED CELORAPRO EDITOR
  // =========================================================
  function mobDraftKey() {
    const f = ed.sourceFile;
    const identity = f ? ('file:' + (f.name || ed.name || '') + ':' + (f.size || 0) + ':' + (f.lastModified || 0))
      : (ed.srcUrl || ed.name || 'photo');
    return Engine.offlineStore.draftKey('mob', identity);
  }

  function openEditorWithSrc(src, name, file, onReady, opts) {
    clearTimeout(ed._draftTimer);
    const openOpts = opts || {};
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ed.img = img;
      ed.srcUrl = src;
      ed.sourceFile = file || null;
      ed.name = name || 'Photo';
      ed.state = Engine.createDefaultState();
      ed.undoStack = [];
    ed.removeStrokes = [];
    ed.healUndoStack = [];
      ed.redoStack = [];
      ed.versions = [{ label: 'Original', time: 'Start', state: Engine.cloneState(ed.state) }];
      ed.subModal = null;
      ed.wbEyedropper = false;
      ed.zoom = 1; ed.panX = 0; ed.panY = 0;
      ed.splitWipe = false; ed.splitRatio = 0.5;
      ed.blendOriginal = openOpts.blendOriginal || null;
      ed.remixKey = openOpts.remixKey || '';
      if (openOpts.styleBlend != null) ed.state.styleBlend = Math.max(0, Math.min(100, openOpts.styleBlend));
      ed.open = true;
      applyCanvasTransform();
      $('editorScreen').classList.add('open');
      $('cropOverlay').classList.remove('show');
      $('wbLoupe').classList.remove('show');
      $('splitWipeOverlay').classList.remove('show');
      $('splitBeforeCanvas').classList.remove('show');
      $('scrubPill').classList.remove('show');
      setEditorTier1('edit');
      setEditorTier2('light');
      scheduleRender();
      if (file && Engine && typeof Engine.analyzePhotoQuality === 'function') {
        const qa = Engine.analyzePhotoQuality(img);
        if (qa && !qa.ok && qa.warnings && qa.warnings.length) {
          setTimeout(() => showToast('Photo check: ' + qa.warnings[0]), 450);
        }
      }
      if (!onReady && Engine && Engine.offlineStore) {
        const draftKey = mobDraftKey();
        const openedSrc = src;
        Engine.offlineStore.loadDraft(draftKey).then((saved) => {
          if (saved && saved.state && ed.open && ed.srcUrl === openedSrc && !Engine.offlineStore.isStateModified(ed.state)) {
            pushUndo(); // Fix-2: Undo reverts the draft restore itself
            ed.state = Engine.mergePreset(Engine.createDefaultState(), saved.state);
            scheduleRender();
            renderEditorDrawer();
            showToast('Restored unsaved edits' + ((saved.state._draftStripped||[]).length ? ' — re-import ' + saved.state._draftStripped.join(', ') : '') + ' — Undo/Reset to revert');
          }
        }).catch(() => {});
      }
      if (typeof onReady === 'function') onReady();
    };
    img.onerror = () => showToast('Could not load photo.');
    img.src = src;
  }

  function closeEditor() {
    clearTimeout(ed._draftTimer);
    ed.open = false;
    ed.wbEyedropper = false;
    $('editorScreen').classList.remove('open');
    closeAllPopovers();
  }

  // Batch F: cap heal/source history (full data URLs) to avoid Android OOM.
  function pushHealUndo(src) {
    if (!src) return;
    // Fix-2: keep the pre-AI state too, so Undo Heal restores the
    // geometry that belonged to the restored source image.
    ed.healUndoStack.push({ src, state: Engine.cloneState(ed.state) });
    while (ed.healUndoStack.length > 8) ed.healUndoStack.shift();
  }
  function popHealUndo() {
    const entry = ed.healUndoStack.pop();
    if (!entry) return null;
    return typeof entry === 'string' ? { src: entry, state: null } : entry;
  }
  function restoreHealUndo(onDone) {
    const entry = popHealUndo();
    if (!entry) return false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      ed.img = img;
      if (entry.state) ed.state = Engine.cloneState(entry.state);
      if (onDone) onDone();
      renderEditorDrawer();
      scheduleRender(true);
    };
    img.src = entry.src;
    return true;
  }

  function pushUndo() {
    ed.undoStack.push(Engine.cloneState(ed.state));
    if (ed.undoStack.length > 30) ed.undoStack.shift();
    ed.redoStack = [];
  }
  // Fix-2 (A2): Apply must push the PRE-change snapshot, not current.
  function pushUndoSnapshot(snap) {
    if (!snap) { pushUndo(); return; }
    if (JSON.stringify(snap) === JSON.stringify(ed.state)) return; // no-op Apply
    ed.undoStack.push(Engine.cloneState(snap));
    if (ed.undoStack.length > 30) ed.undoStack.shift();
    ed.redoStack = [];
  }
  // Fix-2 (A4): AI ops send the geometry-baked frame so painted masks /
  // auto-mask alpha align with what the user sees.
  function aiSourceDataUrl(maxDim, quality) {
    return Engine.exportImage(ed.img, Engine.geometryOnlyState(ed.state), {
      format: 'image/jpeg', quality: quality || 0.94, maxDim: maxDim || 1600,
    });
  }
  function adoptAiResultImage(img, opts) {
    ed.img = img;
    ed.state = Engine.resetGeometryAfterAi(ed.state, opts || {});
    ed.cropAspect = null;
  }

  function doUndo() {
    if (!ed.undoStack.length) { showToast('Nothing to undo'); return; }
    ed.redoStack.push(Engine.cloneState(ed.state));
    ed.state = ed.undoStack.pop();
    scheduleRender();
    renderEditorDrawer();
    haptic('LIGHT');
    showToast('Undid last change');
  }

  function doRedo() {
    if (!ed.redoStack.length) { showToast('Nothing to redo'); return; }
    ed.undoStack.push(Engine.cloneState(ed.state));
    ed.state = ed.redoStack.pop();
    scheduleRender();
    renderEditorDrawer();
    haptic('LIGHT');
    showToast('Redid change');
  }

  function fitMobileCanvasWrap() {
    const stage = $('edStage');
    const wrap = $('edCanvasWrap');
    const cv = $('editorCanvas');
    if (!stage || !wrap || !cv || !cv.width || !cv.height) return;
    const cs = window.getComputedStyle(stage);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const availW = Math.max(1, stage.clientWidth - padX);
    const availH = Math.max(1, stage.clientHeight - padY);
    const ratio = cv.width / cv.height;
    let fitW = availW;
    let fitH = fitW / ratio;
    if (fitH > availH) {
      fitH = availH;
      fitW = fitH * ratio;
    }
    wrap.style.width = Math.round(fitW) + 'px';
    wrap.style.height = Math.round(fitH) + 'px';
  }

  function applyCanvasTransform() {
    const wrap = $('edCanvasWrap');
    if (wrap) wrap.style.transform = `translate(${ed.panX}px, ${ed.panY}px) scale(${ed.zoom})`;
    if (ed.tier1 === 'crop') positionCropFrame();
  }

  function updateSplitWipeUI() {
    const ov = $('splitWipeOverlay');
    const bef = $('splitBeforeCanvas');
    const line = $('splitWipeLine');
    if (!ov || !bef || !line) return;
    ov.classList.toggle('show', ed.splitWipe);
    bef.classList.toggle('show', ed.splitWipe);
    if (ed.splitWipe && ed.img) {
      fitMobileCanvasWrap();
      const pct = Math.max(2, Math.min(98, ed.splitRatio * 100));
      line.style.left = pct + '%';
      bef.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    } else {
      bef.style.clipPath = '';
    }
  }

  function drawHistogram() {
    const hc = $('edHistogram');
    if (!hc || !ed.showHistogram) return;
    const src = $('editorCanvas');
    if (!src || !src.width || !src.height) return;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    const data = sctx.getImageData(0, 0, src.width, src.height).data;
    const binsR = new Uint32Array(64), binsG = new Uint32Array(64), binsB = new Uint32Array(64);
    const step = Math.max(4, Math.floor((src.width * src.height) / 3500)) * 4;
    let maxVal = 1;
    for (let i = 0; i < data.length; i += step) {
      const r = data[i] >> 2, g = data[i + 1] >> 2, b = data[i + 2] >> 2;
      binsR[r]++; binsG[g]++; binsB[b]++;
      if (binsR[r] > maxVal) maxVal = binsR[r];
      if (binsG[g] > maxVal) maxVal = binsG[g];
      if (binsB[b] > maxVal) maxVal = binsB[b];
    }
    const ctx = hc.getContext('2d');
    const W = hc.width, H = hc.height;
    ctx.clearRect(0, 0, W, H);
    const drawChan = (bins, col) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let i = 0; i < 64; i++) {
        const x = (i / 63) * W;
        const y = H - (bins[i] / maxVal) * (H - 6);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    };
    ctx.globalCompositeOperation = 'lighter';
    drawChan(binsR, 'rgba(239,68,68,0.55)');
    drawChan(binsG, 'rgba(34,197,94,0.55)');
    drawChan(binsB, 'rgba(59,130,246,0.65)');
    ctx.globalCompositeOperation = 'source-over';
  }

  function updateModifiedDots() {
    const s = ed.state;
    const mod = {
      light: !!(s.hdr || s.exposure || s.contrast || s.highlights || s.shadows || s.whites || s.blacks),
      color: !!(s.bw || s.temp || s.tint || s.vibrance || s.saturation || Object.values(s.hsl || {}).some((c) => c.h || c.s || c.l) || Object.values(s.grading || {}).some((g) => g.s || g.l)),
      blur: !!(s.blur),
      effects: !!(s.texture || s.clarity || s.dehaze || s.vignette || s.grain || s.glow),
      detail: !!(s.sharpening || s.noiseLum || s.colorNoise),
      optics: !!(s.opticCA || s.opticLens),
      profiles: s.profile && s.profile !== 'color',
    };
    document.querySelectorAll('.t2-btn').forEach((b) => {
      b.classList.toggle('has-edits', !!mod[b.dataset.t2]);
    });
  }

  // Fix-1: mirror web signature scheduleRender(highRes, showOriginal).
  // scheduleRender(true) = high-res EDITED preview (24 call sites);
  // only press-and-hold peek passes showOriginal=true explicitly.
  function scheduleRender(highRes, showOriginal) {
    cancelAnimationFrame(ed.renderRaf);
    ed.renderRaf = requestAnimationFrame(() => {
      if (!ed.img) return;
      const maxDim = ed.isScrubbing ? 560 : (highRes ? 1280 : 880);
      // Fix-2 (A5): while cropping, preview the FULL frame and let the
      // frame overlay show the crop — no crop-of-a-crop double visual.
      let renderState = ed.state;
      if (!showOriginal && ed.tier1 === 'crop' && !ed.subModal) {
        renderState = Engine.cloneState(ed.state);
        renderState.crop = { x: 0, y: 0, w: 1, h: 1 };
      }
      const animT = (!showOriginal && (ed._textAnimPlaying || ed._textAnimScrubMs != null))
        ? (ed._textAnimScrubMs != null ? ed._textAnimScrubMs : (performance.now() - (ed._textAnimStartMs || 0)))
        : null;
      Engine.renderToCanvas(ed.img, $('editorCanvas'), renderState, {
        maxDim,
        showOriginal: !!showOriginal,
        blendOriginal: ed.blendOriginal,
        animTimeMs: animT,
        forceAnimate: !!ed._textAnimPlaying || ed._textAnimScrubMs != null,
        onAsyncReady: () => scheduleRender(false),
      });
      if (!showOriginal && window.CeloraTextStudio && ed.state.textOverlays && ed.state.textOverlays.length) {
        const cv = $('editorCanvas');
        if (!ed._ctsCanvasCtrl) {
          ed._ctsCanvasCtrl = window.CeloraTextStudio.attachCanvasInteraction({
            canvas: cv,
            getState: () => ed.state,
            getActiveIndex: () => (ed._activeTextIdx != null ? ed._activeTextIdx : 0),
            setActiveIndex: (i) => { ed._activeTextIdx = i; },
            onCommitUndo: () => pushUndo(),
            onChange: (commit) => { scheduleRender(!!commit); if (commit && ed._ctsPanelApi) ed._ctsPanelApi.refresh(); },
            onDoubleTapEdit: (idx) => {
              const ov = ed.state.textOverlays[idx];
              if (!ov) return;
              pushUndo();
              window.CeloraTextStudio.openInlineEditor(ov.text, (val) => {
                ov.text = val;
                scheduleRender(false);
              }, () => {
                if (ed._ctsPanelApi) ed._ctsPanelApi.refresh();
                scheduleRender(true);
              });
            },
          });
        }
        const aIdx = ed._activeTextIdx != null ? ed._activeTextIdx : (ed.state.textOverlays.length - 1);
        const activeOv = ed.state.textOverlays[aIdx];
        if (activeOv && !ed._textAnimPlaying && ed.tier1 === 'effects' && ed.effectsTab === 'text') {
          const ctx2 = cv.getContext('2d');
          const norm = window.CeloraTextStudio.normalizeOverlay(activeOv);
          const fontPx = Math.max(12, Math.round((norm.size / 1000) * Math.min(cv.width, cv.height) * 1.45));
          ctx2.save();
          const fMeta = window.CeloraTextStudio.resolveFontMeta(norm.font);
          ctx2.font = (norm.italic && fMeta.italic ? 'italic ' : '') + norm.fontWeight + ' ' + fontPx + 'px "' + fMeta.family + '", ' + fMeta.fallback;
          const lines = (norm.uppercase ? norm.text.toUpperCase() : norm.text).split('\n');
          let maxW = 0;
          lines.forEach((l) => { maxW = Math.max(maxW, ctx2.measureText(l).width); });
          ctx2.restore();
          const padX = fontPx * norm.bgPadding;
          const padY = fontPx * (norm.bgPadding * 0.52);
          window.CeloraTextStudio.drawSelectionHandles(ctx2, {
            cx: norm.x * cv.width,
            cy: norm.y * cv.height,
            rotRad: (norm.rotation * Math.PI) / 180,
            boxW: Math.max(fontPx * 1.4, maxW) + (norm.bgStyle !== 'none' ? padX * 2 : fontPx * 0.35),
            boxH: lines.length * fontPx * norm.lineHeight + (norm.bgStyle !== 'none' ? padY * 2 : fontPx * 0.2),
          }, ed._ctsCanvasCtrl && ed._ctsCanvasCtrl.getSnapState());
        }
      }
      fitMobileCanvasWrap();
      if (!showOriginal && ed.tier1 === 'remove' && ed.removeStrokes && ed.removeStrokes.length) {
        const cv = $('editorCanvas');
        const rc = document.createElement('canvas');
        rc.width = cv.width; rc.height = cv.height;
        const rctx = rc.getContext('2d');
        for (let i = 0; i < ed.removeStrokes.length; i++) {
          const s = ed.removeStrokes[i];
          rctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
          rctx.fillStyle = s.erase ? 'rgba(0,0,0,1)' : 'rgba(239, 68, 68, 0.58)';
          rctx.beginPath();
          rctx.arc(s.x * rc.width, s.y * rc.height, Math.max(5, s.r * Math.min(rc.width, rc.height)), 0, Math.PI * 2);
          rctx.fill();
        }
        cv.getContext('2d').drawImage(rc, 0, 0);
      }
      if (ed.splitWipe) {
        Engine.renderToCanvas(ed.img, $('splitBeforeCanvas'), ed.state, { maxDim, showOriginal: true, blendOriginal: ed.blendOriginal });
        updateSplitWipeUI();
      }
      if (ed.showHistogram) drawHistogram();
      updateModifiedDots();
      if (ed.tier1 === 'crop') positionCropFrame();
      if (!showOriginal && ed.open && Engine && Engine.offlineStore) {
        clearTimeout(ed._draftTimer);
        const draftKey = mobDraftKey();
        const draftName = ed.name || 'Photo';
        const snapshot = Engine.cloneState(ed.state);
        ed._draftTimer = setTimeout(() => {
          if (Engine.offlineStore.isStateModified(snapshot)) {
            Engine.offlineStore.saveDraft(draftKey, draftName, snapshot).catch(() => {});
          } else {
            Engine.offlineStore.deleteDraft(draftKey).catch(() => {});
          }
        }, 2500);
      }
    });
  }

  function setConfirmMode(active, title) {
    $('edConfirmBar').classList.toggle('show', active);
    $('edConfirmTitle').textContent = title || '';
    $('edTier1Bar').style.display = active ? 'none' : 'flex';
    $('edTier2Bar').style.display = (!active && ed.tier1 === 'edit') ? 'flex' : 'none';
  }


  function ensureMobileMaskLayers() {
    if (!Array.isArray(ed.state.masks) || !ed.state.masks.length) {
      const seed = ed.state.mask
        ? Object.assign(Engine.createMaskLayer(ed.state.mask.type || 'radial', 'Mask 1'), ed.state.mask)
        : Engine.createMaskLayer('radial', 'Mask 1');
      // Fix-2 (A7): opening Masking must not enable/dirty a mask.
      seed.enabled = !!(ed.state.mask && ed.state.mask.enabled);
      ed.state.masks = [seed];
      ed.state.activeMaskIndex = 0;
    }
    const idx = Math.max(0, Math.min(ed.state.masks.length - 1, ed.state.activeMaskIndex || 0));
    ed.state.activeMaskIndex = idx;
    return ed.state.masks[idx];
  }

  async function runMobileAutoMask(target) {
    if (ed.maskBusy || !ed.img) return;
    ed.maskBusy = true;
    renderEditorDrawer();
    try {
      const baseDataUrl = aiSourceDataUrl(1200, 0.9); // geometry-baked: alpha aligns with cropped preview
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'photo.jpg');
      fd.append('target', target);
      const r = await fetch(app.serverUrl + '/api/mask/auto', {
        method: 'POST', headers: { Authorization: 'Bearer ' + app.token }, body: fd,
      });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.mask_data) throw new Error(d.error || 'Auto-mask failed');

      pushUndo();
      const labelMap = { subject: 'AI Subject', sky: 'AI Sky', background: 'AI Background', skin: 'AI Skin', hair: 'AI Hair', clothes: 'AI Clothes' };
      const layer = Engine.createMaskLayer(target, labelMap[target] || 'AI Mask');
      layer.alphaData = d.mask_data;
      layer.overlay = true;
      if (!Array.isArray(ed.state.masks)) ed.state.masks = [];
      ed.state.masks.push(layer);
      ed.state.activeMaskIndex = ed.state.masks.length - 1;
      Engine.preloadMaskAlpha(d.mask_data, () => {
        renderEditorDrawer();
        scheduleRender(true);
      });
      haptic('LIGHT');
      showToast(layer.name + ' mask ready');
    } catch (err) {
      showToast(err.message || 'Auto-mask failed');
    } finally {
      ed.maskBusy = false;
      renderEditorDrawer();
    }
  }

  function renderMaskingDrawer(body) {
    const m = ensureMobileMaskLayers();
    const isAiMask = ['subject','sky','background','skin','hair','clothes'].indexOf(m.type) >= 0;
    const layerChips = ed.state.masks.map((l, idx) => {
      const act = idx === ed.state.activeMaskIndex;
      return `<button class="ed-chip-btn ${act ? 'active' : ''}" data-mlayer="${idx}" style="font-size:11.5px;padding:5px 9px;">${l.enabled ? '● ' : '○ '}${escapeHtml(l.name || ('Mask ' + (idx + 1)))}</button>`;
    }).join('');

    body.innerHTML = `
      <div style="font-size:10.5px;color:var(--muted);font-weight:700;letter-spacing:0.04em;margin-bottom:6px;">${ed.maskBusy ? 'DETECTING AI MASK...' : 'ADD AI AUTO-MASK'}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;">
        ${[['subject','Subject'],['sky','Sky'],['background','Background'],['skin','Skin'],['hair','Hair'],['clothes','Clothes']].map(([id,lbl]) => `<button class="ed-chip-btn" data-mauto="${id}" style="min-height:44px;" ${ed.maskBusy ? 'disabled' : ''}>${lbl}</button>`).join('')}
      </div>
      <div style="display:flex;align-items:center;gap:6px;overflow-x:auto;padding-bottom:6px;margin-bottom:8px;">
        ${layerChips}
        <button class="ed-chip-btn" id="mobAddMaskBtn" style="font-size:11.5px;padding:5px 9px;">+ New</button>
        ${ed.state.masks.length > 1 ? '<button class="ed-chip-btn" id="mobDelMaskBtn" style="font-size:11.5px;padding:5px 9px;color:#f87171;">Delete</button>' : ''}
        <button class="ed-chip-btn" id="mobResetMaskBtn" style="font-size:11.5px;padding:5px 9px;">Reset</button>
      </div>
      ${!isAiMask ? `
      <div style="display:flex;gap:6px;margin-bottom:8px;">
        <button class="ed-chip-btn ${m.type === 'radial' ? 'active' : ''}" data-mm="radial" style="flex:1;">Radial</button>
        <button class="ed-chip-btn ${m.type === 'linear' ? 'active' : ''}" data-mm="linear" style="flex:1;">Linear</button>
        <button class="ed-chip-btn ${m.type === 'brush' ? 'active' : ''}" data-mm="brush" style="flex:1;">Brush</button>
      </div>` : ''}
      <div style="display:flex;gap:6px;margin-bottom:8px;">
        <button class="ed-chip-btn ${m.enabled ? 'active' : ''}" id="mobMaskOnBtn" style="flex:1;">${m.enabled ? '● Enabled' : '○ Disabled'}</button>
        <button class="ed-chip-btn ${m.overlay ? 'active' : ''}" id="mobMaskOvBtn" style="flex:1;">Red Overlay</button>
        <button class="ed-chip-btn ${m.invert ? 'active' : ''}" id="mobMaskInvBtn" style="flex:1;">Invert</button>
        ${(m.type === 'brush' || isAiMask) ? `<button class="ed-chip-btn ${ed.maskErase ? 'active' : ''}" id="mobMaskEraseBtn" style="flex:1;">${ed.maskErase ? 'Erase (-)' : 'Brush (+)'}</button>` : ''}
      </div>
      <div style="font-size:11.5px;color:var(--muted);margin-bottom:8px;">${
        isAiMask ? 'Touch & drag on the photo to refine this AI mask.' : (m.type === 'brush' ? 'Touch & drag on the photo to paint or erase.' : (m.type === 'linear' ? 'Drag across the photo to set gradient.' : 'Tap or drag on the photo to move spotlight.'))
      }</div>
      <div id="mobMaskSliders"></div>
    `;
    body.querySelectorAll('[data-mauto]').forEach((b) => {
      b.addEventListener('click', () => runMobileAutoMask(b.dataset.mauto));
    });
    body.querySelectorAll('[data-mlayer]').forEach((b) => {
      b.addEventListener('click', () => {
        ed.state.activeMaskIndex = parseInt(b.dataset.mlayer, 10) || 0;
        renderEditorDrawer();
        scheduleRender(true);
      });
    });
    $('mobAddMaskBtn').addEventListener('click', () => {
      pushUndo();
      ed.state.masks.push(Engine.createMaskLayer('radial', 'Mask ' + (ed.state.masks.length + 1)));
      ed.state.activeMaskIndex = ed.state.masks.length - 1;
      renderEditorDrawer();
      scheduleRender(true);
    });
    if ($('mobDelMaskBtn')) {
      $('mobDelMaskBtn').addEventListener('click', () => {
        pushUndo();
        ed.state.masks.splice(ed.state.activeMaskIndex, 1);
        ed.state.activeMaskIndex = Math.max(0, Math.min(ed.state.activeMaskIndex, ed.state.masks.length - 1));
        renderEditorDrawer();
        scheduleRender(true);
      });
    }
    body.querySelectorAll('[data-mm]').forEach((b) => {
      b.addEventListener('click', () => { pushUndo(); m.type = b.dataset.mm; renderEditorDrawer(); scheduleRender(true); });
    });
    $('mobResetMaskBtn').addEventListener('click', () => {
      pushUndo(); const _rm = Engine.createMaskLayer('radial', 'Mask 1'); _rm.enabled = false; ed.state.masks = [_rm]; ed.state.activeMaskIndex = 0; renderEditorDrawer(); scheduleRender(true); showToast('Masks reset');
    });
    $('mobMaskOnBtn').addEventListener('click', () => { pushUndo(); m.enabled = !m.enabled; renderEditorDrawer(); scheduleRender(true); });
    $('mobMaskOvBtn').addEventListener('click', () => { m.overlay = !m.overlay; renderEditorDrawer(); scheduleRender(true); });
    $('mobMaskInvBtn').addEventListener('click', () => { pushUndo(); m.invert = !m.invert; renderEditorDrawer(); scheduleRender(true); });
    if ($('mobMaskEraseBtn')) {
      $('mobMaskEraseBtn').addEventListener('click', () => { ed.maskErase = !ed.maskErase; renderEditorDrawer(); });
    }

    const sl = $('mobMaskSliders');
    const addSl = (lbl, val, min, max, step, onCh) => {
      const row = document.createElement('div');
      row.style.cssText = 'margin-bottom:10px;';
      row.innerHTML = `<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>${escapeHtml(lbl)}</span><span style="color:var(--muted);">${step < 1 ? Number(val).toFixed(2) : Math.round(val)}</span></div><input type="range" min="${min}" max="${max}" step="${step}" value="${val}" style="width:100%;" />`;
      const vEl = row.querySelector('span:last-child');
      const inp = row.querySelector('input');
      let undoArmed = false;
      const armUndo = () => { if (!undoArmed && lbl !== 'Brush Size') { pushUndo(); undoArmed = true; } };
      inp.addEventListener('pointerdown', armUndo);
      inp.addEventListener('keydown', armUndo);
      inp.addEventListener('input', () => { armUndo(); const v = parseFloat(inp.value); vEl.textContent = step < 1 ? v.toFixed(2) : Math.round(v); onCh(v, false); });
      inp.addEventListener('change', () => { undoArmed = false; onCh(parseFloat(inp.value), true); });
      sl.appendChild(row);
    };
    if (m.type === 'brush' || isAiMask) addSl('Brush Size', Math.round(ed.maskBrushSize * 100), 2, 20, 1, (v) => { ed.maskBrushSize = v / 100; });
    else if (m.type === 'radial') addSl('Radius', Math.round((m.rx || 0.34) * 100), 10, 80, 1, (v, f) => { m.rx = v / 100; m.ry = v / 100; scheduleRender(f); });
    addSl('Opacity', m.opacity != null ? m.opacity : 100, 0, 100, 1, (v, f) => { m.opacity = v; scheduleRender(f); });
    addSl('Feather', m.feather, 5, 100, 1, (v, f) => { m.feather = v; scheduleRender(f); });
    addSl('Exposure', m.adj.exposure || 0, -2.5, 2.5, 0.05, (v, f) => { m.adj.exposure = v; scheduleRender(f); });
    addSl('Contrast', m.adj.contrast || 0, -100, 100, 1, (v, f) => { m.adj.contrast = v; scheduleRender(f); });
    addSl('Highlights', m.adj.highlights || 0, -100, 100, 1, (v, f) => { m.adj.highlights = v; scheduleRender(f); });
    addSl('Shadows', m.adj.shadows || 0, -100, 100, 1, (v, f) => { m.adj.shadows = v; scheduleRender(f); });
    addSl('Temp', m.adj.temp || 0, -100, 100, 1, (v, f) => { m.adj.temp = v; scheduleRender(f); });
    addSl('Saturation', m.adj.saturation || 0, -100, 100, 1, (v, f) => { m.adj.saturation = v; scheduleRender(f); });
  }

  function renderRemoveDrawer(body) {
    body.innerHTML = `
      <div style="display:flex;gap:6px;margin-bottom:10px;">
        <button class="ed-chip-btn ${ed.removeMode === 'quick' ? 'active' : ''}" id="mobRemQuickBtn" style="flex:1;min-height:44px;">Instant Heal</button>
        <button class="ed-chip-btn ${ed.removeMode === 'lama' ? 'active' : ''}" id="mobRemLamaBtn" style="flex:1;min-height:44px;">Magic Eraser</button>
        <button class="ed-chip-btn ${ed.removeMode === 'ai' ? 'active' : ''}" id="mobRemAiBtn" style="flex:1;min-height:44px;">AI Remove</button>
      </div>
      ${ed.removeMode === 'ai' ? `
      <div style="margin-bottom:10px;">
        <input id="mobRemPrompt" type="text" placeholder="Optional: background hint (e.g. clean grass)" value="${escapeHtml(ed.removePrompt || '')}" style="width:100%;padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2,rgba(128,128,128,0.08));color:var(--text);font-size:12.5px;" />
      </div>` : ''}
      <div style="display:flex;gap:6px;margin-bottom:10px;">
        <button class="ed-chip-btn ${!ed.removeErase ? 'active' : ''}" id="mobRemPaintBtn" style="flex:1;">Paint (+)</button>
        <button class="ed-chip-btn ${ed.removeErase ? 'active' : ''}" id="mobRemEraseBtn" style="flex:1;">Eraser (-)</button>
      </div>
      <div style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>Brush Size</span><span id="mobRemSizeVal">${Math.round(ed.removeBrushSize * 100)}</span></div>
        <input id="mobRemSize" type="range" min="2" max="16" step="1" value="${Math.round(ed.removeBrushSize * 100)}" style="width:100%;" />
      </div>
      <button class="btn-blue" id="mobRemRunBtn" ${ed.removeBusy || !ed.removeStrokes.length ? 'disabled' : ''}>${
        ed.removeBusy
          ? (ed.removeMode === 'ai' ? 'AI Removing...' : (ed.removeMode === 'lama' ? 'Magic Erasing...' : 'Healing...'))
          : (ed.removeStrokes.length ? (ed.removeMode === 'ai' ? 'AI Remove Object' : (ed.removeMode === 'lama' ? 'Magic Erase' : 'Remove Object')) : 'Paint on photo first')
      }</button>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button class="ed-chip-btn" id="mobRemClearBtn" style="flex:1;">Clear Paint</button>
        <button class="ed-chip-btn" id="mobRemUndoBtn" style="flex:1;" ${!ed.healUndoStack.length ? 'disabled' : ''}>Undo Heal</button>
      </div>
    `;
    $('mobRemQuickBtn').addEventListener('click', () => { ed.removeMode = 'quick'; renderEditorDrawer(); });
    $('mobRemLamaBtn').addEventListener('click', () => { ed.removeMode = 'lama'; renderEditorDrawer(); });
    $('mobRemAiBtn').addEventListener('click', () => { ed.removeMode = 'ai'; renderEditorDrawer(); });
    if ($('mobRemPrompt')) $('mobRemPrompt').addEventListener('input', (e) => { ed.removePrompt = e.target.value; });
    $('mobRemPaintBtn').addEventListener('click', () => { ed.removeErase = false; renderEditorDrawer(); });
    $('mobRemEraseBtn').addEventListener('click', () => { ed.removeErase = true; renderEditorDrawer(); });
    $('mobRemSize').addEventListener('input', (e) => { ed.removeBrushSize = parseFloat(e.target.value) / 100; $('mobRemSizeVal').textContent = e.target.value; });
    $('mobRemClearBtn').addEventListener('click', () => { ed.removeStrokes = []; renderEditorDrawer(); scheduleRender(true); });
    $('mobRemUndoBtn').addEventListener('click', () => {
      restoreHealUndo(() => { ed.removeStrokes = []; showToast('Reverted removal'); });
    });
    $('mobRemRunBtn').addEventListener('click', runMobileObjectRemove);
  }

  async function runMobileObjectRemove() {
    if (ed.removeBusy || !ed.img || !ed.removeStrokes.length) return;
    ed.removeBusy = true;
    renderEditorDrawer();
    try {
      const baseDataUrl = aiSourceDataUrl(1600);
      const imgBlob = dataUrlToBlob(baseDataUrl);
      const cv = $('editorCanvas');
      const alphaC = document.createElement('canvas');
      alphaC.width = cv.width; alphaC.height = cv.height;
      const actx = alphaC.getContext('2d');
      for (let i = 0; i < ed.removeStrokes.length; i++) {
        const s = ed.removeStrokes[i];
        actx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
        actx.fillStyle = '#FFFFFF';
        actx.beginPath();
        actx.arc(s.x * alphaC.width, s.y * alphaC.height, Math.max(5, s.r * Math.min(alphaC.width, alphaC.height)), 0, Math.PI * 2);
        actx.fill();
      }
      const mCanvas = document.createElement('canvas');
      mCanvas.width = cv.width; mCanvas.height = cv.height;
      const mctx = mCanvas.getContext('2d');
      mctx.fillStyle = '#000000'; mctx.fillRect(0, 0, mCanvas.width, mCanvas.height);
      mctx.drawImage(alphaC, 0, 0);
      const maskBlob = await new Promise((res) => mCanvas.toBlob(res, 'image/png'));

      const fd = new FormData();
      fd.append('image', imgBlob, 'photo.jpg');
      fd.append('mask', maskBlob, 'mask.png');
      fd.append('radius', '7');
      fd.append('mode', ed.removeMode || 'quick');
      if (ed.removeMode === 'ai' && (ed.removePrompt || '').trim()) {
        fd.append('prompt', ed.removePrompt.trim());
      }
      fd.append('use_pro_token', getProEngineFlag());

      const r = await fetch(app.serverUrl + '/api/inpaint', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + app.token, 'X-Pro-Engine': getProEngineFlag() },
        body: fd,
      });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_data) throw new Error(d.error || d.message || 'Removal failed');
      pushHealUndo(ed.img.src);
      const healed = new Image();
      healed.crossOrigin = 'anonymous';
      healed.onload = () => {
        adoptAiResultImage(healed);
        ed.removeStrokes = [];
        renderEditorDrawer();
        scheduleRender(true);
        if (d.engine_used === 'ai') showToast('Object removed with CeloraPRO AI');
        else if (d.engine_used === 'lama') showToast('Magic Eraser done');
        else if (d.engine_used === 'telea_fallback') showToast('Magic Eraser busy — healed with Seamless Heal');
        else if (d.engine_used === 'heal_fallback') showToast('Cloud AI busy — healed with Seamless Heal');
        else showToast('Object removed cleanly');
      };
      healed.src = d.image_data;
    } catch (err) {
      showToast(err.message || 'Could not remove object');
    } finally {
      ed.removeBusy = false;
      renderEditorDrawer();
    }
  }

  function renderRetouchDrawer(body) {
    const rt = ed.retouch;
    body.innerHTML = `
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Skin-aware portrait retouch that keeps eyes, brows, and hair crisp.</div>
      <div style="display:flex;gap:6px;margin-bottom:10px;">
        <button class="ed-chip-btn" data-rtp="natural" style="flex:1;">Natural</button>
        <button class="ed-chip-btn" data-rtp="studio" style="flex:1;">Studio</button>
        <button class="ed-chip-btn" data-rtp="editorial" style="flex:1;">Editorial</button>
      </div>
      <div id="mobRetouchSliders"></div>
      <div style="margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.08);font-size:11px;color:var(--muted);font-weight:700;">PORTRAIT DEPTH &amp; RELIGHT</div>
      <div id="mobDepthSliders"></div>
      <button class="ed-chip-btn" id="mobDepthRunBtn" style="width:100%;min-height:44px;margin-bottom:10px;" ${ed.portraitDepth.busy ? 'disabled' : ''}>${ed.portraitDepth.busy ? 'Applying Depth...' : 'Apply Depth Blur + Relight'}</button>
      <button class="btn-blue" id="mobRetouchRunBtn" ${rt.busy ? 'disabled' : ''}>${rt.busy ? 'Retouching...' : 'Apply AI Retouch'}</button>
      ${ed.healUndoStack.length ? '<button class="ed-chip-btn" id="mobRetouchUndoBtn" style="width:100%;margin-top:8px;">Undo Last Edit</button>' : ''}
    `;
    const presets = {
      natural:   { smooth: 25, blemish: 20, brighten: 10, eyes: 20, teeth: 10, hair: 15, master: 80 },
      studio:    { smooth: 45, blemish: 35, brighten: 20, eyes: 35, teeth: 20, hair: 30, master: 100 },
      editorial: { smooth: 60, blemish: 45, brighten: 28, eyes: 45, teeth: 25, hair: 40, master: 100 },
    };
    body.querySelectorAll('[data-rtp]').forEach((b) => {
      b.addEventListener('click', () => { Object.assign(rt, presets[b.dataset.rtp]); renderEditorDrawer(); });
    });
    const sl = $('mobRetouchSliders');
    [
      ['Skin Smooth', 'smooth'],
      ['Blemish Clear', 'blemish'],
      ['Face Glow', 'brighten'],
      ['Eye Detail', 'eyes'],
      ['Smile Brighten', 'teeth'],
      ['Hair Shine', 'hair'],
      ['Overall Strength', 'master'],
    ].forEach(([lbl, key]) => {
      const row = document.createElement('div');
      row.style.cssText = 'margin-bottom:9px;';
      row.innerHTML = `<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>${escapeHtml(lbl)}</span><span style="color:var(--muted);">${rt[key]}</span></div><input type="range" min="0" max="100" step="1" value="${rt[key]}" style="width:100%;" />`;
      const vEl = row.querySelector('span:last-child');
      const inp = row.querySelector('input');
      inp.addEventListener('input', () => { rt[key] = parseInt(inp.value, 10) || 0; vEl.textContent = rt[key]; });
      sl.appendChild(row);
    });
    const pd = ed.portraitDepth;
    [['Depth Blur','blur'],['Face Relight','relight'],['Background Grade','bgGrade'],['Focus X','focusX'],['Focus Y','focusY']].forEach(([lbl,key]) => {
      const row = document.createElement('div'); row.style.cssText='margin-bottom:9px;';
      row.innerHTML = `<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>${lbl}</span><span style="color:var(--muted);">${pd[key]}</span></div><input type="range" min="0" max="100" step="1" value="${pd[key]}" style="width:100%;min-height:44px;" aria-label="${lbl}" />`;
      const vEl=row.querySelector('span:last-child'), inp=row.querySelector('input');
      inp.addEventListener('input',()=>{pd[key]=parseInt(inp.value,10)||0;vEl.textContent=pd[key];});
      $('mobDepthSliders').appendChild(row);
    });
    $('mobDepthRunBtn').addEventListener('click', runMobilePortraitDepth);
    $('mobRetouchRunBtn').addEventListener('click', runMobilePortraitRetouch);
    if ($('mobRetouchUndoBtn')) {
      $('mobRetouchUndoBtn').addEventListener('click', () => {
        restoreHealUndo(() => showToast('Reverted edit'));
      });
    }
  }

  async function runMobilePortraitRetouch() {
    if (ed.retouch.busy || !ed.img) return;
    ed.retouch.busy = true;
    renderEditorDrawer();
    try {
      const baseDataUrl = aiSourceDataUrl(1600);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'portrait.jpg');
      fd.append('smooth', String(ed.retouch.smooth));
      fd.append('blemish', String(ed.retouch.blemish));
      fd.append('brighten', String(ed.retouch.brighten));
      fd.append('eyes', String(ed.retouch.eyes));
      fd.append('teeth', String(ed.retouch.teeth));
      fd.append('hair', String(ed.retouch.hair || 0));
      fd.append('master', String(ed.retouch.master == null ? 100 : ed.retouch.master));
      const r = await fetch(app.serverUrl + '/api/retouch', {
        method: 'POST', headers: { Authorization: 'Bearer ' + app.token }, body: fd,
      });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_data) throw new Error(d.error || 'Retouch failed');
      pushHealUndo(ed.img.src);
      const outImg = new Image();
      outImg.crossOrigin = 'anonymous';
      outImg.onload = () => {
        adoptAiResultImage(outImg);
        renderEditorDrawer();
        scheduleRender(true);
        haptic('LIGHT');
        const fNote = d.faces_detected ? ` (${d.faces_detected} face${d.faces_detected > 1 ? 's' : ''})` : '';
        showToast('AI Portrait Retouch applied' + fNote);
      };
      outImg.src = d.image_data;
    } catch (err) {
      showToast(err.message || 'Portrait retouch failed');
    } finally {
      ed.retouch.busy = false;
      renderEditorDrawer();
    }
  }


  async function runMobileBatchN(kind) {
    const cfg = kind === 'depth'
      ? { state: ed.portraitDepth, url: '/api/portrait-depth', file: 'depth_src.jpg',
          fields: [['blur', ed.portraitDepth.blur], ['relight', ed.portraitDepth.relight], ['bg_grade', ed.portraitDepth.bgGrade], ['focus_x', ed.portraitDepth.focusX], ['focus_y', ed.portraitDepth.focusY]],
          ok: 'Portrait depth applied', fail: 'Portrait depth failed' }
      : { state: ed.enhance, url: '/api/enhance', file: 'enhance_src.jpg',
          fields: [['denoise', ed.enhance.denoise], ['dehaze', ed.enhance.dehaze], ['sharpen', ed.enhance.sharpen], ['detail', ed.enhance.detail], ['face_strength', ed.enhance.face], ['bg_strength', ed.enhance.bg], ['restore', ed.enhance.restore], ['colourise', ed.enhance.colourise]],
          ok: 'Enhance applied', fail: 'Enhance failed' };
    if (cfg.state.busy || !ed.img) return;
    cfg.state.busy = true; renderEditorDrawer();
    try {
      const blob = dataUrlToBlob(Engine.exportImage(ed.img, Engine.createDefaultState(), { format: 'image/jpeg', quality: 0.94, maxDim: 1600 }));
      const fd = new FormData(); fd.append('image', blob, cfg.file);
      cfg.fields.forEach(([k, v]) => fd.append(k, String(v)));
      const r = await fetch(app.serverUrl + cfg.url, { method: 'POST', headers: { Authorization: 'Bearer ' + app.token }, body: fd });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_data) throw new Error(d.error || cfg.fail);
      pushHealUndo(ed.img.src);
      const outImg = new Image(); outImg.crossOrigin = 'anonymous';
      outImg.onload = () => { ed.img = outImg; renderEditorDrawer(); scheduleRender(true); haptic('LIGHT'); showToast(cfg.ok); };
      outImg.src = d.image_data;
    } catch (err) { showToast(err.message || cfg.fail); }
    finally { cfg.state.busy = false; renderEditorDrawer(); }
  }
  function runMobilePortraitDepth() { return runMobileBatchN('depth'); }
  function runMobileEnhance() { return runMobileBatchN('enhance'); }

  function renderExpandDrawer(body) {
    const ex = ed.expand;
    body.innerHTML = `
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Extend your photo outward without cropping the original frame.</div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px;">
        ${[['16:9','16:9'],['9:16','9:16'],['4:5','4:5'],['1:1','1:1'],['3:2','3:2'],['custom','Pad Out']].map(([v, l]) =>
          `<button class="ed-chip-btn ${ex.aspect === v ? 'active' : ''}" data-expa="${v}">${l}</button>`
        ).join('')}
      </div>
      ${ex.aspect === 'custom' ? `
      <div style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>Expand Margin %</span><span id="mobExpPadVal">${ex.padPct}%</span></div>
        <input id="mobExpPad" type="range" min="10" max="40" step="2" value="${ex.padPct}" style="width:100%;" />
      </div>` : ''}
      <div style="display:flex;gap:6px;margin-bottom:10px;">
        <button class="ed-chip-btn ${ex.mode === 'ai' ? 'active' : ''}" id="mobExpAiBtn" style="flex:1;">AI Expand (Pro)</button>
        <button class="ed-chip-btn ${ex.mode === 'seamless' ? 'active' : ''}" id="mobExpSeamBtn" style="flex:1;">Seamless</button>
      </div>
      ${ex.mode === 'ai' ? `
      <div style="margin-bottom:10px;">
        <input id="mobExpPrompt" type="text" placeholder="Optional: scene hint (e.g. mountain sky)" value="${escapeHtml(ex.prompt || '')}" style="width:100%;padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2,rgba(128,128,128,0.08));color:var(--text);font-size:12.5px;" />
      </div>` : ''}
      <button class="btn-blue" id="mobExpRunBtn" ${ex.busy ? 'disabled' : ''}>${ex.busy ? 'Expanding Frame...' : 'Expand Frame'}</button>
      ${ed.healUndoStack.length ? '<button class="ed-chip-btn" id="mobExpUndoBtn" style="width:100%;margin-top:8px;">Undo Last Edit</button>' : ''}
    `;
    body.querySelectorAll('[data-expa]').forEach((b) => {
      b.addEventListener('click', () => { ex.aspect = b.dataset.expa; renderEditorDrawer(); });
    });
    if ($('mobExpPad')) $('mobExpPad').addEventListener('input', (e) => { ex.padPct = parseInt(e.target.value, 10) || 22; $('mobExpPadVal').textContent = ex.padPct + '%'; });
    $('mobExpAiBtn').addEventListener('click', () => { ex.mode = 'ai'; renderEditorDrawer(); });
    $('mobExpSeamBtn').addEventListener('click', () => { ex.mode = 'seamless'; renderEditorDrawer(); });
    if ($('mobExpPrompt')) $('mobExpPrompt').addEventListener('input', (e) => { ex.prompt = e.target.value; });
    $('mobExpRunBtn').addEventListener('click', runMobileGenerativeExpand);
    if ($('mobExpUndoBtn')) {
      $('mobExpUndoBtn').addEventListener('click', () => {
        restoreHealUndo(() => showToast('Reverted edit'));
      });
    }
  }

  async function runMobileGenerativeExpand() {
    if (ed.expand.busy || !ed.img) return;
    ed.expand.busy = true;
    renderEditorDrawer();
    try {
      const baseDataUrl = aiSourceDataUrl(1400);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'expand_src.jpg');
      fd.append('aspect', ed.expand.aspect || '16:9');
      fd.append('pad_pct', String(ed.expand.padPct || 22));
      fd.append('mode', ed.expand.mode || 'ai');
      if (ed.expand.mode === 'ai' && (ed.expand.prompt || '').trim()) {
        fd.append('prompt', ed.expand.prompt.trim());
      }
      fd.append('use_pro_token', getProEngineFlag());

      const r = await fetch(app.serverUrl + '/api/expand', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + app.token, 'X-Pro-Engine': getProEngineFlag() },
        body: fd,
      });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_data) throw new Error(d.error || d.message || 'Expand failed');
      pushHealUndo(ed.img.src);
      const outImg = new Image();
      outImg.crossOrigin = 'anonymous';
      outImg.onload = () => {
        adoptAiResultImage(outImg, { frameChanged: true });
        renderEditorDrawer();
        scheduleRender(true);
        haptic('LIGHT');
        if (d.engine_used === 'ai') showToast('Frame expanded with CeloraPRO AI');
        else if (d.engine_used === 'seamless_fallback') showToast('Cloud AI busy — expanded seamlessly');
        else showToast('Frame expanded seamlessly');
      };
      outImg.src = d.image_data;
    } catch (err) {
      showToast(err.message || 'Generative expand failed');
    } finally {
      ed.expand.busy = false;
      renderEditorDrawer();
    }
  }

  // Batch M: true layers + subject lift
  function ensureLayers() {
    if (!Array.isArray(ed.state.layers)) ed.state.layers = [];
    ed.state.layers = ed.state.layers.slice(0, 12).map((l) => Engine.sanitizeLayer(l)).filter(Boolean);
    if (ed.state.activeLayerIndex == null || ed.state.activeLayerIndex >= ed.state.layers.length) {
      ed.state.activeLayerIndex = ed.state.layers.length - 1;
    }
    return ed.state.layers;
  }
  function addLayerFromImage(img, name) {
    const layers = ensureLayers();
    if (layers.length >= 12) { showToast('Maximum 12 layers'); return; }
    pushUndo();
    const layer = Engine.createLayer('image', { name: name || 'Image layer', imgId: Engine.registerOverlayImage(img), scale: 0.62 });
    layers.push(layer);
    ed.state.activeLayerIndex = layers.length - 1;
    renderEditorDrawer(); scheduleRender(true); haptic('LIGHT');
    showToast('Layer added');
  }
  async function liftSubjectToLayer() {
    if (ed.layerBusy || !ed.img) return;
    ed.layerBusy = true; renderEditorDrawer();
    try {
      const fd = new FormData();
      fd.append('image', dataUrlToBlob(aiSourceDataUrl(1600)), 'lift_src.jpg');
      fd.append('bg_mode', 'transparent');
      fd.append('blur_strength', '28');
      const r = await fetch(app.serverUrl + '/api/bg-remove', {
        method: 'POST', headers: { Authorization: 'Bearer ' + app.token }, body: fd,
      });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_data) throw new Error(d.error || 'Subject lift failed');
      const img = new Image();
      img.onload = () => { ed.layerBusy = false; addLayerFromImage(img, 'Lifted subject'); };
      img.onerror = () => { ed.layerBusy = false; renderEditorDrawer(); showToast('Subject lift failed'); };
      img.src = d.image_data;
    } catch (err) {
      ed.layerBusy = false; renderEditorDrawer();
      showToast(err.message || 'Subject lift failed');
    }
  }
  function renderLayersDrawer(body) {
    const layers = ensureLayers();
    const idx = ed.state.activeLayerIndex;
    const ly = layers[idx] || null;
    const chips = layers.map((l, i) =>
      `<button class="ed-chip-btn ${i === idx ? 'active' : ''}" data-layer="${i}" style="min-height:44px;">${l.visible ? '●' : '○'} ${escapeHtml(l.name)}</button>`).join('');
    body.innerHTML = `
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Lift the subject or add photos/text as movable layers. Order, blend and opacity are yours.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;">
        <button class="ed-chip-btn" id="mobLiftBtn" style="min-height:44px;" ${ed.layerBusy ? 'disabled' : ''}>${ed.layerBusy ? 'Lifting...' : '✂ Lift Subject'}</button>
        <button class="ed-chip-btn" id="mobAddPhotoLayerBtn" style="min-height:44px;">+ Photo</button>
        <button class="ed-chip-btn" id="mobAddTextLayerBtn" style="min-height:44px;">+ Text</button>
      </div>
      ${layers.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">${chips}</div>` : '<div style="font-size:12px;color:var(--muted);margin-bottom:10px;">No layers yet.</div>'}
      ${ly ? `
      <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:10px;">
        <button class="ed-chip-btn" id="mobLayerVisBtn" style="min-height:44px;">${ly.visible ? 'Hide' : 'Show'}</button>
        <button class="ed-chip-btn" id="mobLayerUpBtn" style="min-height:44px;" aria-label="Move layer up">↑</button>
        <button class="ed-chip-btn" id="mobLayerDownBtn" style="min-height:44px;" aria-label="Move layer down">↓</button>
        <button class="ed-chip-btn" id="mobLayerDupBtn" style="min-height:44px;">Duplicate</button>
        <button class="ed-chip-btn" id="mobLayerDelBtn" style="min-height:44px;color:#f87171;">Delete</button>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
        ${Engine.LAYER_BLENDS.map((b) => `<button class="ed-chip-btn ${ly.blend === b ? 'active' : ''}" data-blend="${b}" style="min-height:44px;">${b}</button>`).join('')}
      </div>
      <div id="mobLayerSliders"></div>` : ''}
    `;
    $('mobLiftBtn').addEventListener('click', liftSubjectToLayer);
    $('mobAddPhotoLayerBtn').addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        if (f.size > 25 * 1024 * 1024) return showToast('Image too large (max 25 MB)');
        const url = URL.createObjectURL(f);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); addLayerFromImage(img, f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Photo layer'); };
        img.onerror = () => { URL.revokeObjectURL(url); showToast('Could not load image'); };
        img.src = url;
      };
      inp.click();
    });
    $('mobAddTextLayerBtn').addEventListener('click', () => {
      openPromptSheet({
        title: 'Add Text Layer',
        fields: [{ id: 'text', label: 'Text', placeholder: 'Your text' }],
        confirmLabel: 'Add Layer',
        onConfirm: (values) => {
          const txt = (values.text || '').trim().slice(0, 120);
          if (!txt) return;
          if (ensureLayers().length >= 12) return showToast('Maximum 12 layers');
          pushUndo();
          ed.state.layers.push(Engine.createLayer('text', { name: txt.slice(0, 30), text: txt, scale: 0.55, y: 0.82 }));
          ed.state.activeLayerIndex = ed.state.layers.length - 1;
          renderEditorDrawer(); scheduleRender(true);
        },
      });
    });
    body.querySelectorAll('[data-layer]').forEach((b) => b.addEventListener('click', () => {
      ed.state.activeLayerIndex = parseInt(b.dataset.layer, 10) || 0;
      renderEditorDrawer(); scheduleRender(true);
    }));
    if (!ly) return;
    $('mobLayerVisBtn').addEventListener('click', () => { pushUndo(); ly.visible = !ly.visible; renderEditorDrawer(); scheduleRender(true); });
    $('mobLayerDelBtn').addEventListener('click', () => {
      pushUndo(); layers.splice(idx, 1);
      ed.state.activeLayerIndex = Math.min(idx, layers.length - 1);
      renderEditorDrawer(); scheduleRender(true);
    });
    $('mobLayerDupBtn').addEventListener('click', () => {
      if (layers.length >= 12) return showToast('Maximum 12 layers');
      pushUndo();
      const copy = Engine.sanitizeLayer(Object.assign({}, ly, { id: undefined, name: (ly.name + ' copy').slice(0, 60), x: Math.min(1.2, ly.x + 0.04), y: Math.min(1.2, ly.y + 0.04) }));
      layers.splice(idx + 1, 0, copy);
      ed.state.activeLayerIndex = idx + 1;
      renderEditorDrawer(); scheduleRender(true);
    });
    const move = (dir) => {
      const j = idx + dir;
      if (j < 0 || j >= layers.length) return;
      pushUndo();
      const tmp = layers[idx]; layers[idx] = layers[j]; layers[j] = tmp;
      ed.state.activeLayerIndex = j;
      renderEditorDrawer(); scheduleRender(true);
    };
    $('mobLayerUpBtn').addEventListener('click', () => move(1));
    $('mobLayerDownBtn').addEventListener('click', () => move(-1));
    body.querySelectorAll('[data-blend]').forEach((b) => b.addEventListener('click', () => {
      pushUndo(); ly.blend = b.dataset.blend; renderEditorDrawer(); scheduleRender(true);
    }));
    const sl = $('mobLayerSliders');
    [
      { label: 'Position X', min: -20, max: 120, get: () => Math.round(ly.x * 100), set: (v) => { ly.x = v / 100; } },
      { label: 'Position Y', min: -20, max: 120, get: () => Math.round(ly.y * 100), set: (v) => { ly.y = v / 100; } },
      { label: 'Scale', min: 5, max: 200, get: () => Math.round(ly.scale * 100), set: (v) => { ly.scale = v / 100; } },
      { label: 'Rotation', min: -180, max: 180, get: () => Math.round(ly.rotation), set: (v) => { ly.rotation = v; } },
      { label: 'Opacity', min: 0, max: 100, get: () => Math.round(ly.opacity), set: (v) => { ly.opacity = v; } },
    ].forEach((cfg) => sl.appendChild(buildSlider(Object.assign({ step: 1, def: cfg.get() }, cfg))));
  }


  function renderEnhanceDrawer(body) {
    const up = ed.upscale;
    const bg = ed.bgStudio;
    body.innerHTML = `
      <div style="font-size:11px;color:var(--muted);font-weight:700;letter-spacing:0.04em;margin-bottom:6px;">AI SUPER-RESOLUTION UPSCALE (PRO)</div>
      <div style="display:flex;gap:6px;margin-bottom:8px;">
        <button class="ed-chip-btn ${up.scale === 2 ? 'active' : ''}" id="mobUp2x" style="flex:1;">2x HD</button>
        <button class="ed-chip-btn ${up.scale === 4 ? 'active' : ''}" id="mobUp4x" style="flex:1;">4x Ultra</button>
      </div>
      <div style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;"><span>Detail Sharpen</span><span id="mobUpShVal">${up.sharpen}</span></div>
        <input id="mobUpSh" type="range" min="0" max="100" step="1" value="${up.sharpen}" style="width:100%;" />
      </div>
      <div style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;"><span>Low-Light Denoise</span><span id="mobUpDnVal">${up.denoise}</span></div>
        <input id="mobUpDn" type="range" min="0" max="100" step="1" value="${up.denoise}" style="width:100%;" />
      </div>
      <button class="btn-blue" id="mobUpRunBtn" ${up.busy ? 'disabled' : ''}>${up.busy ? ('Upscaling ' + up.scale + 'x...') : ('Upscale ' + up.scale + 'x Now')}</button>

      <div style="margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.08);font-size:11px;color:var(--muted);font-weight:700;letter-spacing:0.04em;margin-bottom:6px;">ENHANCE &amp; OLD-PHOTO RESTORE</div>
      <div id="mobEnhanceSliders"></div>
      <button class="btn-blue" id="mobEnhRunBtn" ${ed.enhance.busy ? 'disabled' : ''}>${ed.enhance.busy ? 'Enhancing...' : 'Apply Enhance / Restore'}</button>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.08);font-size:11px;color:var(--muted);font-weight:700;letter-spacing:0.04em;margin-bottom:6px;">BACKGROUND &amp; DSLR BOKEH STUDIO</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px;">
        ${[['bokeh','DSLR Bokeh'],['transparent','Transparent PNG'],['white','Pure White'],['obsidian','Obsidian Dark'],['gradient','Studio Glow']].map(([id, lbl]) =>
          `<button class="ed-chip-btn ${bg.mode === id ? 'active' : ''}" data-mbg="${id}">${lbl}</button>`
        ).join('')}
      </div>
      ${bg.mode === 'bokeh' ? `
      <div style="margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;"><span>Bokeh Blur</span><span id="mobBgBlurVal">${bg.blur}</span></div>
        <input id="mobBgBlur" type="range" min="8" max="60" step="1" value="${bg.blur}" style="width:100%;" />
      </div>` : ''}
      <button class="btn-blue" id="mobBgRunBtn" ${bg.busy ? 'disabled' : ''}>${bg.busy ? 'Processing...' : (bg.mode === 'transparent' ? 'Cutout & Save PNG' : 'Apply Backdrop')}</button>
      ${ed.healUndoStack.length ? '<button class="ed-chip-btn" id="mobEnhUndoBtn" style="width:100%;margin-top:8px;">Undo Last AI Edit</button>' : ''}
    `;
    $('mobUp2x').addEventListener('click', () => { up.scale = 2; renderEditorDrawer(); });
    $('mobUp4x').addEventListener('click', () => { up.scale = 4; renderEditorDrawer(); });
    $('mobUpSh').addEventListener('input', (e) => { up.sharpen = parseInt(e.target.value, 10) || 0; $('mobUpShVal').textContent = up.sharpen; });
    $('mobUpDn').addEventListener('input', (e) => { up.denoise = parseInt(e.target.value, 10) || 0; $('mobUpDnVal').textContent = up.denoise; });
    $('mobUpRunBtn').addEventListener('click', runMobileUpscale);
    const en = ed.enhance;
    [['Denoise','denoise'],['Dehaze','dehaze'],['Sharpen','sharpen'],['Detail','detail'],['Face Strength','face'],['Background Strength','bg'],['Old-Photo Restore','restore'],['Colourise (heuristic)','colourise']].forEach(([lbl,key]) => {
      const row=document.createElement('div'); row.style.cssText='margin-bottom:8px;';
      row.innerHTML=`<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;"><span>${lbl}</span><span style="color:var(--muted);">${en[key]}</span></div><input type="range" min="0" max="100" step="1" value="${en[key]}" style="width:100%;min-height:44px;" aria-label="${lbl}" />`;
      const vEl=row.querySelector('span:last-child'), inp=row.querySelector('input');
      inp.addEventListener('input',()=>{en[key]=parseInt(inp.value,10)||0;vEl.textContent=en[key];});
      $('mobEnhanceSliders').appendChild(row);
    });
    $('mobEnhRunBtn').addEventListener('click', runMobileEnhance);
    body.querySelectorAll('[data-mbg]').forEach((b) => b.addEventListener('click', () => { bg.mode = b.dataset.mbg; renderEditorDrawer(); }));
    if ($('mobBgBlur')) $('mobBgBlur').addEventListener('input', (e) => { bg.blur = parseInt(e.target.value, 10) || 28; $('mobBgBlurVal').textContent = bg.blur; });
    $('mobBgRunBtn').addEventListener('click', runMobileBgStudio);
    if ($('mobEnhUndoBtn')) {
      $('mobEnhUndoBtn').addEventListener('click', () => {
        restoreHealUndo(() => showToast('Reverted edit'));
      });
    }
  }

  async function runMobileUpscale() {
    if (!isProUser()) { openProGate('AI Upscale 2x / 4x'); return; }
    if (ed.upscale.busy || !ed.img) return;
    ed.upscale.busy = true;
    renderEditorDrawer();
    try {
      const baseDataUrl = aiSourceDataUrl(2048);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'upscale_src.jpg');
      fd.append('scale', String(ed.upscale.scale));
      fd.append('sharpen', String(ed.upscale.sharpen));
      fd.append('denoise', String(ed.upscale.denoise));
      const r = await fetch(app.serverUrl + '/api/upscale', {
        method: 'POST', headers: { Authorization: 'Bearer ' + app.token }, body: fd,
      });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_data) throw new Error(d.error || d.message || 'Upscale failed');
      pushHealUndo(ed.img.src);
      const outImg = new Image();
      outImg.crossOrigin = 'anonymous';
      outImg.onload = () => { adoptAiResultImage(outImg); renderEditorDrawer(); scheduleRender(true); haptic('LIGHT'); showToast('Upscaled ' + d.scale + 'x (' + d.width + '×' + d.height + ')'); };
      outImg.src = d.image_data;
    } catch (err) {
      showToast(err.message || 'Upscale failed');
    } finally {
      ed.upscale.busy = false;
      renderEditorDrawer();
    }
  }

  async function runMobileBgStudio() {
    if (ed.bgStudio.busy || !ed.img) return;
    ed.bgStudio.busy = true;
    renderEditorDrawer();
    try {
      const baseDataUrl = aiSourceDataUrl(1600);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'bg_src.jpg');
      fd.append('bg_mode', ed.bgStudio.mode);
      fd.append('blur_strength', String(ed.bgStudio.blur));
      const r = await fetch(app.serverUrl + '/api/bg-remove', {
        method: 'POST', headers: { Authorization: 'Bearer ' + app.token }, body: fd,
      });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_data) throw new Error(d.error || 'Background studio failed');
      if (d.bg_mode === 'transparent') {
        const savedVia = await mobSaveBlobToDevice(dataUrlToBlob(d.image_data), 'celorapro_cutout.png');
        haptic('LIGHT');
        showToast(savedVia === 'share' ? 'Transparent PNG ready to share' : 'Transparent PNG saved');
      } else {
        pushHealUndo(ed.img.src);
        const outImg = new Image();
        outImg.crossOrigin = 'anonymous';
        outImg.onload = () => { adoptAiResultImage(outImg); renderEditorDrawer(); scheduleRender(true); haptic('LIGHT'); showToast('Studio backdrop applied'); };
        outImg.src = d.image_data;
      }
    } catch (err) {
      showToast(err.message || 'Background studio failed');
    } finally {
      ed.bgStudio.busy = false;
      renderEditorDrawer();
    }
  }

  function setEditorTier1(t1) {

    if (t1 === 'remove' && !isProUser()) {
      openProGate('Object Remove & Heal');
      return;
    }
    // Fix-2 (A7): entering Masking does not enable any mask.
    ed.tier1 = t1;
    ed.subModal = null;
    ed.wbEyedropper = false;
    $('wbLoupe').classList.remove('show');
    $('cropOverlay').classList.toggle('show', t1 === 'crop');

    document.querySelectorAll('.t1-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.t1 === t1);
      b.setAttribute('aria-pressed', b.dataset.t1 === t1 ? 'true' : 'false');
    });
    if (t1 === 'crop' || t1 === 'presets') {
      ed.snapshotBeforeModal = Engine.cloneState(ed.state);
      setConfirmMode(true, t1 === 'crop' ? 'Crop' : 'Presets');
    } else {
      setConfirmMode(false);
    }
    renderEditorDrawer();
    if (t1 === 'crop') {
      ed.zoom = 1; ed.panX = 0; ed.panY = 0; applyCanvasTransform();
      scheduleRender(true);
      setTimeout(positionCropFrame, 60);
    }
  }

  function setEditorTier2(t2) {
    if (t2 === 'auto') {
      pushUndo();
      const autoAdj = Engine.computeAutoAdjustments(ed.img);
      Object.assign(ed.state, autoAdj);
      scheduleRender();
      showToast('Auto-enhanced Light & Color');
      renderEditorDrawer();
      return;
    }
    ed.tier2 = t2;
    ed.subModal = null;
    ed.wbEyedropper = false;
    $('wbLoupe').classList.remove('show');
    document.querySelectorAll('.t2-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.t2 === t2);
      b.setAttribute('aria-pressed', b.dataset.t2 === t2 ? 'true' : 'false');
    });
    if (t2 === 'profiles') {
      ed.snapshotBeforeModal = Engine.cloneState(ed.state);
      setConfirmMode(true, 'Profiles');
    } else {
      setConfirmMode(false);
    }
    renderEditorDrawer();
  }

  // Build a Directional Gesture-Locked Custom Touch Slider with Double-Tap Reset
  function buildSlider(cfg) {
    const row = document.createElement('div');
    const def = cfg.def || 0;
    const step = cfg.step || 1;
    const min = cfg.min;
    const max = cfg.max;
    const fmt = cfg.fmt || ((v) => (step < 1 ? (v > 0 ? '+' : '') + Number(v).toFixed(2) : (v > 0 && min < 0 ? '+' + Math.round(v) : String(Math.round(v)))));

    row.className = 'slider-row';
    row.innerHTML = `
      <div class="slider-head">
        <span class="slider-lbl"></span>
        <span class="slider-val"></span>
      </div>
      <div class="cp-slider-box">
        <div class="cp-slider-track ${cfg.grad || ''}${cfg.gradStyle ? ' grad-custom' : ''}">
          <div class="cp-slider-fill"></div>
          <div class="cp-slider-thumb"></div>
        </div>
      </div>`;
    row.querySelector('.slider-lbl').textContent = cfg.label; // labels may carry untrusted LUT titles
    if (cfg.gradStyle) {
      const trk = row.querySelector('.cp-slider-track');
      if (trk) { trk.style.background = cfg.gradStyle; trk.dataset.spectrum = '1'; }
    }

    const valEl = row.querySelector('.slider-val');
    const box = row.querySelector('.cp-slider-box');
    const fill = row.querySelector('.cp-slider-fill');
    const thumb = row.querySelector('.cp-slider-thumb');

    function syncVisual(v) {
      const pct = ((v - min) / (max - min)) * 100;
      const defPct = ((def - min) / (max - min)) * 100;
      thumb.style.left = pct + '%';
      fill.style.left = Math.min(pct, defPct) + '%';
      fill.style.width = Math.abs(pct - defPct) + '%';
      valEl.textContent = fmt(v);
      row.classList.toggle('modified', Math.abs(v - def) > 0.001);
    }
    syncVisual(cfg.get());

    function resetToDefault() {
      pushUndo();
      cfg.set(def);
      syncVisual(def);
      scheduleRender();
      haptic('MEDIUM');
      showToast(`${cfg.label} reset`);
      if (cfg.onRelease) cfg.onRelease();
    }

    function valueFromClientX(clientX) {
      const r = box.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      let raw = min + ratio * (max - min);
      raw = Math.round(raw / step) * step;
      if (step < 1) raw = Math.round(raw * 100) / 100;
      return Math.max(min, Math.min(max, raw));
    }

    let lastTapAt = 0;
    let tracking = false;
    let lockMode = null; // null | 'scroll' | 'scrub'
    let startX = 0, startY = 0;
    let pointerId = null;

    const finishScrub = () => {
      if (lockMode === 'scrub') {
        ed.isScrubbing = false;
        row.classList.remove('is-active-slider');
        $('editorScreen').classList.remove('scrubbing');
        $('scrubPill').classList.remove('show');
        scheduleRender();
        if (cfg.onRelease) cfg.onRelease();
      }
      tracking = false;
      lockMode = null;
      pointerId = null;
    };

    // Double-tap anywhere on the entire slider row (header OR track) resets it
    row.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.cp-slider-box')) {
        tracking = true;
        lockMode = null;
        startX = e.clientX;
        startY = e.clientY;
        pointerId = e.pointerId;
      } else {
        const now = Date.now();
        if (now - lastTapAt < 320) {
          lastTapAt = 0;
          resetToDefault();
        } else {
          lastTapAt = now;
        }
      }
    });

    box.addEventListener('pointermove', (e) => {
      if (!tracking || e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!lockMode) {
        if (Math.abs(dy) > Math.abs(dx) + 2 && Math.abs(dy) > 6) {
          // Vertical scroll intent: release slider completely
          lockMode = 'scroll';
          return;
        }
        if (Math.abs(dx) >= 6 && Math.abs(dx) >= Math.abs(dy)) {
          // Horizontal scrub intent: lock to slider & enter Focus-Scrub
          lockMode = 'scrub';
          try { box.setPointerCapture(pointerId); } catch (_) {}
          pushUndo();
          ed.isScrubbing = true;
          row.classList.add('is-active-slider');
          $('editorScreen').classList.add('scrubbing');
          $('scrubPill').classList.add('show');
        } else {
          return;
        }
      }
      if (lockMode === 'scrub') {
        const v = valueFromClientX(e.clientX);
        cfg.set(v);
        syncVisual(v);
        $('scrubPill').textContent = `${cfg.label}: ${fmt(v)}`;
        scheduleRender();
      }
    });

    box.setAttribute('role', 'slider');
    box.setAttribute('tabindex', '0');
    box.setAttribute('aria-label', cfg.label);
    box.setAttribute('aria-valuemin', String(cfg.min));
    box.setAttribute('aria-valuemax', String(cfg.max));
    box.setAttribute('aria-valuenow', String(cfg.get()));
    box.addEventListener('keydown', (e) => {
      const step = cfg.step || 1;
      let cur = cfg.get();
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') cur = Math.min(cfg.max, cur + step);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') cur = Math.max(cfg.min, cur - step);
      else if (e.key === 'Home') cur = cfg.min;
      else if (e.key === 'End') cur = cfg.max;
      else return;
      e.preventDefault();
      pushUndo();
      cfg.set(cur);
      syncVisual(cur);
      box.setAttribute('aria-valuenow', String(cur));
      scheduleRender(true);
    });
    box.addEventListener('pointerup', (e) => {
      if (!tracking || e.pointerId !== pointerId) return;
      if (!lockMode) {
        const now = Date.now();
        if (now - lastTapAt < 320) {
          lastTapAt = 0;
          resetToDefault();
        } else {
          lastTapAt = now;
          const v = valueFromClientX(e.clientX);
          pushUndo();
          cfg.set(v);
          syncVisual(v);
          box.setAttribute('aria-valuenow', String(v));
          scheduleRender(true);
        }
      }
      finishScrub();
    });
    box.addEventListener('pointercancel', finishScrub);

    return row;
  }

  // =========================================================
  // RENDER EDITOR DRAWER (ALL TOOLS & SUB-MODALS)
  // =========================================================
  function renderEditorDrawer() {
    const body = $('edDrawerBody');
    body.innerHTML = '';

    // 1. Sub-modals (Tone Curve / Color Grading / 8-Color Mix)
    if (ed.subModal === 'curve') { renderCurvePanel(body); return; }
    if (ed.subModal === 'grading') { renderGradingPanel(body); return; }
    if (ed.subModal === 'colormix') { renderColorMixPanel(body); return; }

    // 2. Tier 1 Panels
    if (ed.tier1 === 'ai') { renderAiStylesPanel(body); return; }
    if (ed.tier1 === 'presets') { renderPresetsPanel(body); return; }
    if (ed.tier1 === 'crop') { renderCropPanel(body); return; }
    if (ed.tier1 === 'masking') { renderMaskingDrawer(body); return; }
    if (ed.subModal === 'expand') { renderExpandDrawer(body); return; }
    if (ed.tier1 === 'remove') { renderRemoveDrawer(body); return; }
    if (ed.tier1 === 'retouch') { renderRetouchDrawer(body); return; }
    if (ed.tier1 === 'enhance') { renderEnhanceDrawer(body); return; }
    if (ed.tier1 === 'layers') { renderLayersDrawer(body); return; }

    // 3. Tier 2 Edit Sub-Panels
    if (ed.tier2 === 'light') {
      const aux = document.createElement('div');
      aux.className = 'ed-aux-row';
      aux.innerHTML = `
        <button class="pill-toggle" id="hdrToggleBtn">
          <span class="ios-switch ${ed.state.hdr ? 'on' : ''}"></span>
          <span>HDR</span>
        </button>
        <button class="ed-chip-btn" id="openCurveBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 20C9 20 15 4 21 4"/></svg>
          <span>Curve</span>
        </button>`;
      body.appendChild(aux);
      aux.querySelector('#hdrToggleBtn').addEventListener('click', () => {
        pushUndo();
        ed.state.hdr = ed.state.hdr ? 0 : 1;
        scheduleRender();
        renderEditorDrawer();
      });
      aux.querySelector('#openCurveBtn').addEventListener('click', () => {
        ed.snapshotBeforeModal = Engine.cloneState(ed.state);
        ed.subModal = 'curve';
        setConfirmMode(true, 'Curve');
        renderEditorDrawer();
      });
      [
        { label: 'Exposure',   key: 'exposure',   min: -3,   max: 3,   step: 0.02 },
        { label: 'Contrast',   key: 'contrast',   min: -100, max: 100, step: 1 },
        { label: 'Highlights', key: 'highlights', min: -100, max: 100, step: 1 },
        { label: 'Shadows',    key: 'shadows',    min: -100, max: 100, step: 1 },
        { label: 'Whites',     key: 'whites',     min: -100, max: 100, step: 1 },
        { label: 'Blacks',     key: 'blacks',     min: -100, max: 100, step: 1 },
      ].forEach((s) => body.appendChild(buildSlider({
        label: s.label, min: s.min, max: s.max, step: s.step, def: 0,
        get: () => ed.state[s.key], set: (v) => { ed.state[s.key] = v; }
      })));

      const rRow = document.createElement('div');
      rRow.className = 'panel-reset-row';
      rRow.innerHTML = '<button class="panel-reset-btn">Reset Light</button>';
      rRow.querySelector('button').addEventListener('click', () => {
        pushUndo();
        const defSt = Engine.createDefaultState();
        ['hdr','exposure','contrast','highlights','shadows','whites','blacks','curves'].forEach((k) => { ed.state[k] = defSt[k]; });
        scheduleRender();
        renderEditorDrawer();
        showToast('Light reset');
      });
      body.appendChild(rRow);
      return;
    }

    if (ed.tier2 === 'color') {
      const aux = document.createElement('div');
      aux.className = 'ed-aux-row';
      aux.innerHTML = `
        <button class="pill-toggle" id="bwToggleBtn">
          <span class="ios-switch ${ed.state.bw ? 'on' : ''}"></span>
          <span>B&amp;W</span>
        </button>
        <div style="display:flex;gap:6px;">
          <button class="ed-chip-btn" id="openGradingBtn">Grading</button>
          <button class="ed-chip-btn" id="openColorMixBtn">Color mix</button>
        </div>`;
      body.appendChild(aux);
      aux.querySelector('#bwToggleBtn').addEventListener('click', () => {
        pushUndo();
        ed.state.bw = ed.state.bw ? 0 : 1;
        scheduleRender();
        renderEditorDrawer();
      });
      aux.querySelector('#openGradingBtn').addEventListener('click', () => {
        ed.snapshotBeforeModal = Engine.cloneState(ed.state);
        ed.subModal = 'grading';
        setConfirmMode(true, 'Color grading');
        renderEditorDrawer();
      });
      aux.querySelector('#openColorMixBtn').addEventListener('click', () => {
        ed.snapshotBeforeModal = Engine.cloneState(ed.state);
        ed.subModal = 'colormix';
        setConfirmMode(true, 'Color mix');
        renderEditorDrawer();
      });

      const wbRow = document.createElement('div');
      wbRow.className = 'ed-aux-row';
      wbRow.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;font-size:13px;">
          <span style="color:var(--muted);">White balance</span>
          <select id="wbModeSel" style="background:var(--surface-2,rgba(128,128,128,0.12));border:1px solid var(--border);border-radius:8px;padding:4px 8px;font-size:12.5px;color:var(--text);">
            <option value="As shot">As shot</option>
            <option value="Auto">Auto</option>
            <option value="Custom">Custom</option>
          </select>
        </div>
        <button class="ed-chip-btn ${ed.wbEyedropper ? 'active' : ''}" id="wbDropBtn" title="Eyedropper">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 22l4-1 11-11-3-3L3 18l-1 4z"/><path d="M14 7l3 3"/></svg>
        </button>`;
      body.appendChild(wbRow);
      const wbSel = wbRow.querySelector('#wbModeSel');
      wbSel.value = ed.state.wbMode || 'As shot';
      wbSel.addEventListener('change', () => {
        pushUndo();
        ed.state.wbMode = wbSel.value;
        if (wbSel.value === 'As shot') { ed.state.temp = 0; ed.state.tint = 0; }
        else if (wbSel.value === 'Auto') { ed.state.temp = 6; ed.state.tint = -2; }
        scheduleRender();
        renderEditorDrawer();
      });
      wbRow.querySelector('#wbDropBtn').addEventListener('click', () => {
        ed.wbEyedropper = !ed.wbEyedropper;
        if (!ed.wbEyedropper) $('wbLoupe').classList.remove('show');
        else showToast('Tap any neutral area on the photo');
        renderEditorDrawer();
      });

      [
        { label: 'Temp',       key: 'temp',       grad: 'grad-temp' },
        { label: 'Tint',       key: 'tint',       grad: 'grad-tint' },
        { label: 'Vibrance',   key: 'vibrance',   grad: 'grad-vib' },
        { label: 'Saturation', key: 'saturation', grad: 'grad-sat' },
      ].forEach((s) => body.appendChild(buildSlider({
        label: s.label, min: -100, max: 100, step: 1, def: 0, grad: s.grad,
        get: () => ed.state[s.key], set: (v) => { ed.state[s.key] = v; }
      })));

      const rRow = document.createElement('div');
      rRow.className = 'panel-reset-row';
      rRow.innerHTML = '<button class="panel-reset-btn">Reset Color</button>';
      rRow.querySelector('button').addEventListener('click', () => {
        pushUndo();
        const defSt = Engine.createDefaultState();
        ['bw','wbMode','temp','tint','vibrance','saturation','grading','hsl'].forEach((k) => { ed.state[k] = defSt[k]; });
        scheduleRender();
        renderEditorDrawer();
        showToast('Color reset');
      });
      body.appendChild(rRow);
      return;
    }

    if (ed.tier2 === 'blur') {
      body.appendChild(buildSlider({
        label: 'Blur Amount', min: 0, max: 100, step: 1, def: 0,
        get: () => ed.state.blur, set: (v) => { ed.state.blur = v; },
        onRelease: () => renderEditorDrawer()
      }));
      if (ed.state.blur > 0) {
        body.appendChild(buildSlider({
          label: 'Focus Feather', min: 0, max: 100, step: 1, def: 50,
          get: () => ed.state.blurFeather, set: (v) => { ed.state.blurFeather = v; }
        }));
      }
      return;
    }

    if (ed.tier2 === 'effects') {
      const tabs = document.createElement('div');
      tabs.className = 'ed-subtabs';
      [['effects', 'Effects'], ['vignette', 'Vignette'], ['grain', 'Grain'], ['glow', 'Glow'], ['text', 'Text'], ['blend', 'Blend']].forEach(([id, lbl]) => {
        const b = document.createElement('button');
        b.className = 'ed-subtab' + (ed.effectsTab === id ? ' active' : '');
        b.textContent = lbl;
        b.addEventListener('click', () => { ed.effectsTab = id; renderEditorDrawer(); });
        tabs.appendChild(b);
      });
      body.appendChild(tabs);

      if (ed.effectsTab === 'effects') {
        ['Texture', 'Clarity', 'Dehaze'].forEach((lbl) => {
          const k = lbl.toLowerCase();
          body.appendChild(buildSlider({
            label: lbl, min: -100, max: 100, step: 1, def: 0,
            get: () => ed.state[k], set: (v) => { ed.state[k] = v; }
          }));
        });
      } else if (ed.effectsTab === 'vignette') {
        body.appendChild(buildSlider({
          label: 'Vignette', min: -100, max: 100, step: 1, def: 0,
          get: () => ed.state.vignette, set: (v) => { ed.state.vignette = v; },
          onRelease: () => renderEditorDrawer()
        }));
        if (Math.abs(ed.state.vignette) > 0) {
          body.appendChild(buildSlider({ label: 'Midpoint', min: 0, max: 100, step: 1, def: 50, get: () => ed.state.vigMidpoint, set: (v) => { ed.state.vigMidpoint = v; } }));
          body.appendChild(buildSlider({ label: 'Feather',  min: 0, max: 100, step: 1, def: 50, get: () => ed.state.vigFeather,  set: (v) => { ed.state.vigFeather = v; } }));
        }
      } else if (ed.effectsTab === 'grain') {
        body.appendChild(buildSlider({
          label: 'Grain', min: 0, max: 100, step: 1, def: 0,
          get: () => ed.state.grain, set: (v) => { ed.state.grain = v; },
          onRelease: () => renderEditorDrawer()
        }));
        if (ed.state.grain > 0) {
          body.appendChild(buildSlider({ label: 'Size',      min: 0, max: 100, step: 1, def: 25, get: () => ed.state.grainSize,      set: (v) => { ed.state.grainSize = v; } }));
          body.appendChild(buildSlider({ label: 'Roughness', min: 0, max: 100, step: 1, def: 50, get: () => ed.state.grainRoughness, set: (v) => { ed.state.grainRoughness = v; } }));
        }
      } else if (ed.effectsTab === 'glow') {
        if (ed.state.glow > 0) {
          const stRow = document.createElement('div');
          stRow.className = 'ed-aux-row';
          stRow.innerHTML = `
            <span style="color:var(--muted);font-size:13px;">Style</span>
            <select id="glowStyleSel" style="background:var(--surface-2,rgba(128,128,128,0.12));border:1px solid var(--border);border-radius:8px;padding:5px 10px;font-size:13px;color:var(--text);">
              <option value="Bloom">Bloom</option>
              <option value="Diffusion">Diffusion</option>
              <option value="Halation">Halation</option>
              <option value="Motion">Motion</option>
              <option value="Streak">Streak</option>
            </select>`;
          body.appendChild(stRow);
          const sel = stRow.querySelector('#glowStyleSel');
          sel.value = ed.state.glowStyle || 'Bloom';
          sel.addEventListener('change', () => { pushUndo(); ed.state.glowStyle = sel.value; scheduleRender(); });
        }
        body.appendChild(buildSlider({
          label: 'Glow', min: 0, max: 100, step: 1, def: 0,
          get: () => ed.state.glow, set: (v) => { ed.state.glow = v; },
          onRelease: () => renderEditorDrawer()
        }));
        if (ed.state.glow > 0) {
          body.appendChild(buildSlider({ label: 'Range',  min: 0,    max: 100, step: 1, def: 50, get: () => ed.state.glowRange,  set: (v) => { ed.state.glowRange = v; } }));
          body.appendChild(buildSlider({ label: 'Spread', min: 0,    max: 100, step: 1, def: 50, get: () => ed.state.glowSpread, set: (v) => { ed.state.glowSpread = v; } }));
          body.appendChild(buildSlider({ label: 'Warmth', min: -100, max: 100, step: 1, def: 0,  get: () => ed.state.glowWarmth, set: (v) => { ed.state.glowWarmth = v; } }));
        }
      } else if (ed.effectsTab === 'text') {
        if (!Array.isArray(ed.state.textOverlays)) ed.state.textOverlays = [];
        function toggleMobTextAnim(forcePlay) {
          const next = forcePlay !== undefined ? !!forcePlay : !ed._textAnimPlaying;
          ed._textAnimPlaying = next;
          ed._textAnimScrubMs = null;
          if (ed._textAnimRaf) { cancelAnimationFrame(ed._textAnimRaf); ed._textAnimRaf = 0; }
          if (next) {
            ed._textAnimStartMs = performance.now();
            const tick = () => {
              if (!ed._textAnimPlaying || !ed.open) { ed._textAnimRaf = 0; return; }
              scheduleRender(false);
              ed._textAnimRaf = requestAnimationFrame(tick);
            };
            ed._textAnimRaf = requestAnimationFrame(tick);
          } else {
            scheduleRender(true);
          }
        }
        async function exportMobAnimatedGif(onProgress) {
          if (!ed.img || !window.CeloraTextStudio) return;
          const baseC = document.createElement('canvas');
          Engine.renderToCanvas(ed.img, baseC, ed.state, { maxDim: 720, blendOriginal: ed.blendOriginal, isExport: true, skipTextOverlays: true });
          try {
            const blob = await window.CeloraTextStudio.exportAnimatedGif({
              baseCanvas: baseC,
              state: ed.state,
              fps: 18,
              maxDim: 720,
              onProgress,
            });
            await mobSaveBlobToDevice(blob, 'celora_text_' + Date.now() + '.gif', { share: true });
            haptic('SUCCESS');
            showToast('Animated GIF saved & ready to share!');
          } catch (err) {
            showToast('GIF export failed: ' + (err && err.message ? err.message : 'try again'));
          } finally {
            baseC.width = 0; baseC.height = 0;
          }
        }
        if (window.CeloraTextStudio && typeof window.CeloraTextStudio.mountPanel === 'function') {
          ed._ctsPanelApi = window.CeloraTextStudio.mountPanel(body, {
            getState: () => ed.state,
            getActiveIndex: () => (ed._activeTextIdx != null ? ed._activeTextIdx : 0),
            setActiveIndex: (i) => { ed._activeTextIdx = i; },
            onCommitUndo: () => pushUndo(),
            onUpdate: (commit) => scheduleRender(!!commit),
            isPlaying: () => !!ed._textAnimPlaying,
            getTimeMs: () => (ed._textAnimScrubMs != null ? ed._textAnimScrubMs : (ed._textAnimPlaying ? (performance.now() - (ed._textAnimStartMs || 0)) : 0)),
            onPlayToggle: (forcePlay) => toggleMobTextAnim(forcePlay),
            onScrub: (ms) => { ed._textAnimPlaying = false; ed._textAnimScrubMs = ms; scheduleRender(false); },
            onExportGif: exportMobAnimatedGif,
          });
        }
      } else if (ed.effectsTab === 'blend') {
        const de = ed.state.doubleExp || (ed.state.doubleExp = { enabled: false, mode: 'screen', opacity: 50, imgId: '' });
        const bRow = document.createElement('div');
        bRow.className = 'ed-aux-row';
        bRow.innerHTML = `<button type="button" class="ed-chip-btn" id="mobPickBlendBtn">${de.enabled ? 'Change Overlay' : 'Pick 2nd Photo'}</button>${de.enabled ? '<button type="button" class="ed-chip-btn" id="mobClearBlendBtn" style="color:#F87171;">Clear</button>' : ''}`;
        body.appendChild(bRow);
        bRow.querySelector('#mobPickBlendBtn').addEventListener('click', () => {
          const inp = document.createElement('input');
          inp.type = 'file'; inp.accept = 'image/*';
          inp.onchange = () => {
            const f = inp.files && inp.files[0];
            if (!f) return;
            if (f.size > 25 * 1024 * 1024) return showToast('Overlay photo too large (max 25 MB)');
            const url = URL.createObjectURL(f);
            const im = new Image();
            im.onload = () => {
              URL.revokeObjectURL(url); // register copies/downscales to canvas
              pushUndo();
              de.imgId = Engine.registerOverlayImage(im);
              de.enabled = true;
              scheduleRender();
              renderEditorDrawer();
              showToast('Double Exposure added');
            };
            im.onerror = () => { URL.revokeObjectURL(url); showToast('Could not load overlay photo'); };
            im.src = url;
          };
          inp.click();
        });
        if (de.enabled && bRow.querySelector('#mobClearBlendBtn')) {
          bRow.querySelector('#mobClearBlendBtn').addEventListener('click', () => {
            pushUndo(); de.enabled = false; de.imgId = ''; scheduleRender(); renderEditorDrawer();
          });
        }
        if (de.enabled) {
          const mRow = document.createElement('div');
          mRow.className = 'ed-aux-row';
          [['screen', 'Screen'], ['multiply', 'Multiply'], ['overlay', 'Overlay'], ['lighten', 'Lighten']].forEach(([m, lbl]) => {
            const mb = document.createElement('button');
            mb.className = 'ed-chip-btn' + (de.mode === m ? ' active' : '');
            mb.textContent = lbl;
            mb.addEventListener('click', () => { pushUndo(); de.mode = m; scheduleRender(); renderEditorDrawer(); });
            mRow.appendChild(mb);
          });
          body.appendChild(mRow);
          body.appendChild(buildSlider({ label: 'Opacity', min: 0, max: 100, step: 1, def: 50, get: () => de.opacity, set: (v) => { de.opacity = v; } }));
        }
      }
      return;
    }

    if (ed.tier2 === 'detail') {
      const tabs = document.createElement('div');
      tabs.className = 'ed-subtabs';
      [['sharpening', 'Sharpening'], ['noise', 'Noise'], ['color_noise', 'Color noise']].forEach(([id, lbl]) => {
        const b = document.createElement('button');
        b.className = 'ed-subtab' + (ed.detailTab === id ? ' active' : '');
        b.textContent = lbl;
        b.addEventListener('click', () => { ed.detailTab = id; renderEditorDrawer(); });
        tabs.appendChild(b);
      });
      body.appendChild(tabs);

      if (ed.detailTab === 'sharpening') {
        body.appendChild(buildSlider({
          label: 'Sharpening', min: 0, max: 100, step: 1, def: 0,
          get: () => ed.state.sharpening, set: (v) => { ed.state.sharpening = v; },
          onRelease: () => renderEditorDrawer()
        }));
        if (ed.state.sharpening > 0) {
          body.appendChild(buildSlider({ label: 'Radius',  min: 0.5, max: 3.0, step: 0.1, def: 1.0, fmt: (v) => Number(v).toFixed(1), get: () => ed.state.sharpRadius, set: (v) => { ed.state.sharpRadius = v; } }));
          body.appendChild(buildSlider({ label: 'Detail',  min: 0,   max: 100, step: 1,   def: 25,  get: () => ed.state.sharpDetail,  set: (v) => { ed.state.sharpDetail = v; } }));
          body.appendChild(buildSlider({ label: 'Masking', min: 0,   max: 100, step: 1,   def: 0,   get: () => ed.state.sharpMasking, set: (v) => { ed.state.sharpMasking = v; } }));
        }
      } else if (ed.detailTab === 'noise') {
        body.appendChild(buildSlider({
          label: 'Noise Reduction', min: 0, max: 100, step: 1, def: 0,
          get: () => ed.state.noiseLum, set: (v) => { ed.state.noiseLum = v; },
          onRelease: () => renderEditorDrawer()
        }));
        if (ed.state.noiseLum > 0) {
          body.appendChild(buildSlider({ label: 'Preserve Detail', min: 0, max: 100, step: 1, def: 50, get: () => ed.state.noiseDetail,   set: (v) => { ed.state.noiseDetail = v; } }));
          body.appendChild(buildSlider({ label: 'Smoothness',      min: 0, max: 100, step: 1, def: 50, get: () => ed.state.noiseContrast, set: (v) => { ed.state.noiseContrast = v; } }));
        }
      } else {
        body.appendChild(buildSlider({
          label: 'Color Noise Reduction', min: 0, max: 100, step: 1, def: 0,
          get: () => ed.state.colorNoise, set: (v) => { ed.state.colorNoise = v; },
          onRelease: () => renderEditorDrawer()
        }));
        if (ed.state.colorNoise > 0) {
          body.appendChild(buildSlider({ label: 'Color Detail', min: 0, max: 100, step: 1, def: 50, get: () => ed.state.colorNoiseDetail, set: (v) => { ed.state.colorNoiseDetail = v; } }));
          body.appendChild(buildSlider({ label: 'Smoothness',   min: 0, max: 100, step: 1, def: 50, get: () => ed.state.colorNoiseSmooth, set: (v) => { ed.state.colorNoiseSmooth = v; } }));
        }
      }
      return;
    }

    if (ed.tier2 === 'optics') {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:14px;padding:6px 0;';
      wrap.innerHTML = `
        <button class="pill-toggle" id="optCaBtn"><span class="ios-switch ${ed.state.opticCA ? 'on' : ''}"></span><span>Remove chromatic aberration</span></button>
        <button class="pill-toggle" id="optLensBtn"><span class="ios-switch ${ed.state.opticLens ? 'on' : ''}"></span><span>Enable lens corrections</span></button>`;
      body.appendChild(wrap);
      wrap.querySelector('#optCaBtn').addEventListener('click', () => { pushUndo(); ed.state.opticCA = ed.state.opticCA ? 0 : 1; scheduleRender(); renderEditorDrawer(); });
      wrap.querySelector('#optLensBtn').addEventListener('click', () => { pushUndo(); ed.state.opticLens = ed.state.opticLens ? 0 : 1; scheduleRender(); renderEditorDrawer(); });
      return;
    }

    if (ed.tier2 === 'profiles') {
      const strip = document.createElement('div');
      strip.className = 'thumb-strip';
      Engine.PROFILES.forEach((p) => {
        const isFav = app.favProfiles.includes(p.id);
        const item = document.createElement('button');
        item.className = 'thumb-item' + (ed.state.profile === p.id ? ' active' : '');
        item.innerHTML = `<div class="thumb-box"><canvas width="74" height="74"></canvas>${isFav ? '<span class="thumb-fav">★</span>' : ''}</div><span class="thumb-lbl">${escapeHtml(p.name)}</span>`;
        const c = item.querySelector('canvas');
        const st = Engine.geometryOnlyState(ed.state);
        st.profile = p.id;
        Engine.renderToCanvas(ed.img, c, st, { maxDim: 96 });
        let pressTimer = 0;
        item.addEventListener('pointerdown', () => {
          pressTimer = setTimeout(() => {
            const idx = app.favProfiles.indexOf(p.id);
            if (idx >= 0) app.favProfiles.splice(idx, 1); else app.favProfiles.push(p.id);
            try { localStorage.setItem('celora_fav_profiles_v1', JSON.stringify(app.favProfiles)); } catch (_) {}
            scheduleMobWorkspaceSync();
            showToast(idx >= 0 ? `Removed ${p.name} from favorites` : `Added ${p.name} to favorites`);
            renderEditorDrawer();
          }, 550);
        });
        item.addEventListener('pointerup', () => clearTimeout(pressTimer));
        item.addEventListener('click', () => {
          ed.state.profile = p.id;
          scheduleRender();
          renderEditorDrawer();
        });
        strip.appendChild(item);
      });
      body.appendChild(strip);
    }
  }

  // =========================================================
  // TONE CURVE, COLOR GRADING WHEELS, 8-COLOR MIX HSL
  // =========================================================
  function renderCurvePanel(body) {
    const box = document.createElement('div');
    box.className = 'curve-box';
    box.innerHTML = `
      <div class="curve-canvas-wrap"><canvas id="curveCanvas" width="220" height="150"></canvas></div>
      <div class="curve-channels">
        <button class="curve-dot ${ed.curveChannel === 'rgb' ? 'active' : ''}" data-ch="rgb" style="color:var(--text)"></button>
        <button class="curve-dot ${ed.curveChannel === 'r' ? 'active' : ''}"   data-ch="r"   style="color:#EF4444"></button>
        <button class="curve-dot ${ed.curveChannel === 'g' ? 'active' : ''}"   data-ch="g"   style="color:#22C55E"></button>
        <button class="curve-dot ${ed.curveChannel === 'b' ? 'active' : ''}"   data-ch="b"   style="color:#3B82F6"></button>
        <button class="ed-chip-btn" id="resetCurveBtn" style="margin-left:6px;padding:4px 10px;">Reset</button>
      </div>`;
    body.appendChild(box);
    box.querySelectorAll('.curve-dot').forEach((d) => {
      d.addEventListener('click', () => { ed.curveChannel = d.dataset.ch; renderEditorDrawer(); });
    });
    box.querySelector('#resetCurveBtn').addEventListener('click', () => {
      pushUndo();
      ed.state.curves[ed.curveChannel] = ed.curveChannel === 'rgb'
        ? [[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [1, 1]]
        : [[0, 0], [0.5, 0.5], [1, 1]];
      scheduleRender(true);
      drawCurveCanvas();
    });

    const cv = box.querySelector('#curveCanvas');
    const ctx = cv.getContext('2d');
    const colorMap = { rgb: '#FFFFFF', r: '#EF4444', g: '#22C55E', b: '#3B82F6' };

    function drawCurveCanvas() {
      const W = cv.width, H = cv.height;
      ctx.clearRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo((W * i) / 4, 0); ctx.lineTo((W * i) / 4, H); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, (H * i) / 4); ctx.lineTo(W, (H * i) / 4); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(W, 0); ctx.stroke();

      const pts = ed.state.curves[ed.curveChannel];
      const lut = Engine.buildCurveLUT(pts);
      ctx.strokeStyle = colorMap[ed.curveChannel];
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * W;
        const y = (1 - lut[i] / 255) * H;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      pts.forEach((p) => {
        ctx.beginPath();
        ctx.arc(p[0] * W, (1 - p[1]) * H, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#1C1C1E';
        ctx.fill();
        ctx.strokeStyle = colorMap[ed.curveChannel];
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    }
    drawCurveCanvas();

    let dragIdx = -1;
    let lastCurveTap = { time: 0, idx: -1 };
    cv.addEventListener('pointerdown', (e) => {
      const r = cv.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const ny = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
      const pts = ed.state.curves[ed.curveChannel];
      let best = -1, bestD = 0.14;
      pts.forEach((p, idx) => {
        const d = Math.hypot(p[0] - nx, p[1] - ny);
        if (d < bestD) { bestD = d; best = idx; }
      });
      if (best >= 0) {
        const now = Date.now();
        if (best > 0 && best < pts.length - 1 && lastCurveTap.idx === best && (now - lastCurveTap.time) < 320) {
          pushUndo();
          pts.splice(best, 1);
          lastCurveTap.time = 0;
          drawCurveCanvas();
          scheduleRender(true);
          return;
        }
        lastCurveTap = { time: now, idx: best };
        pushUndo();
        dragIdx = best;
        cv.setPointerCapture(e.pointerId);
      } else if (pts.length < 9) {
        pushUndo();
        pts.push([nx, ny]);
        pts.sort((a, b) => a[0] - b[0]);
        dragIdx = pts.findIndex((p) => p[0] === nx && p[1] === ny);
        cv.setPointerCapture(e.pointerId);
        drawCurveCanvas();
        scheduleRender();
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (dragIdx < 0) return;
      const r = cv.getBoundingClientRect();
      const pts = ed.state.curves[ed.curveChannel];
      const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const ny = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
      if (dragIdx > 0 && dragIdx < pts.length - 1) {
        const minX = pts[dragIdx - 1][0] + 0.02;
        const maxX = pts[dragIdx + 1][0] - 0.02;
        pts[dragIdx][0] = Math.max(minX, Math.min(maxX, nx));
      }
      pts[dragIdx][1] = ny;
      drawCurveCanvas();
      scheduleRender();
    });
    cv.addEventListener('pointerup', () => { dragIdx = -1; });
    cv.addEventListener('pointercancel', () => { dragIdx = -1; });
  }

  function renderGradingPanel(body) {
    const wKey = ed.gradingWheel;
    const g = ed.state.grading[wKey];
    const wrap = document.createElement('div');
    wrap.className = 'wheel-wrap';
    wrap.innerHTML = `
      <div class="wheel-tabs">
        <button class="wheel-tab-dot ${wKey === 'shadows' ? 'active' : ''}" data-w="shadows" title="Shadows">S</button>
        <button class="wheel-tab-dot ${wKey === 'midtones' ? 'active' : ''}" data-w="midtones" title="Midtones">M</button>
        <button class="wheel-tab-dot ${wKey === 'highlights' ? 'active' : ''}" data-w="highlights" title="Highlights">H</button>
        <button class="wheel-tab-dot ${wKey === 'global' ? 'active' : ''}" data-w="global" title="Global">G</button>
      </div>
      <div class="color-wheel" id="colorWheel"><div class="wheel-knob" id="wheelKnob"></div></div>
      <div style="font-size:12px;color:var(--muted);" id="wheelReadout">${wKey.charAt(0).toUpperCase() + wKey.slice(1)} · Hue ${Math.round(g.h)} · Sat ${Math.round(g.s)}</div>`;
    body.appendChild(wrap);
    wrap.querySelectorAll('.wheel-tab-dot').forEach((b) => {
      b.addEventListener('click', () => { ed.gradingWheel = b.dataset.w; renderEditorDrawer(); });
    });

    const wheel = wrap.querySelector('#colorWheel');
    const knob = wrap.querySelector('#wheelKnob');
    const readout = wrap.querySelector('#wheelReadout');

    function placeKnob() {
      const rad = (g.h * Math.PI) / 180;
      const dist = (g.s / 100) * 56;
      knob.style.left = (66 + Math.cos(rad) * dist) + 'px';
      knob.style.top = (66 + Math.sin(rad) * dist) + 'px';
      readout.textContent = `${wKey.charAt(0).toUpperCase() + wKey.slice(1)} · Hue ${Math.round(g.h)} · Sat ${Math.round(g.s)}`;
    }
    placeKnob();

    let dragging = false;
    function updateFromEvent(e) {
      const r = wheel.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const dist = Math.min(r.width / 2 - 6, Math.hypot(dx, dy));
      const ang = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      g.h = Math.round(ang);
      g.s = Math.round((dist / (r.width / 2 - 6)) * 100);
      placeKnob();
      scheduleRender();
    }
    wheel.addEventListener('pointerdown', (e) => { dragging = true; wheel.setPointerCapture(e.pointerId); updateFromEvent(e); });
    wheel.addEventListener('pointermove', (e) => { if (dragging) updateFromEvent(e); });
    wheel.addEventListener('pointerup', () => { dragging = false; });
    wheel.addEventListener('dblclick', () => { g.h = 0; g.s = 0; g.l = 0; placeKnob(); scheduleRender(); renderEditorDrawer(); });

    body.appendChild(buildSlider({
      label: 'Luminance', min: -100, max: 100, step: 1, def: 0,
      get: () => g.l, set: (v) => { g.l = v; }
    }));
  }

  const HSL_GRADIENTS = {
    red:     { prev: '#E11D8F', base: '#EF4444', next: '#F97316' },
    orange:  { prev: '#EF4444', base: '#F97316', next: '#EAB308' },
    yellow:  { prev: '#F97316', base: '#EAB308', next: '#22C55E' },
    green:   { prev: '#EAB308', base: '#22C55E', next: '#06B6D4' },
    aqua:    { prev: '#22C55E', base: '#06B6D4', next: '#3B82F6' },
    blue:    { prev: '#06B6D4', base: '#3B82F6', next: '#8B5CF6' },
    purple:  { prev: '#3B82F6', base: '#8B5CF6', next: '#EC4899' },
    magenta: { prev: '#8B5CF6', base: '#EC4899', next: '#EF4444' },
  };
  function hslGradientsFor(chId) {
    const g = HSL_GRADIENTS[chId] || HSL_GRADIENTS.red;
    return {
      hue: 'linear-gradient(90deg, ' + g.prev + ' 0%, ' + g.base + ' 50%, ' + g.next + ' 100%)',
      sat: 'linear-gradient(90deg, #5A5E66 0%, ' + g.base + ' 100%)',
      lum: 'linear-gradient(90deg, #111318 0%, ' + g.base + ' 50%, #F7F5EF 100%)',
    };
  }

  function renderColorMixPanel(body) {
    const wrap = document.createElement('div');
    wrap.className = 'ed-colormix-wrap';
    const dots = document.createElement('div');
    dots.className = 'hsl-dots';
    Engine.HSL_CHANNELS.forEach((ch) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hsl-dot' + (ed.hslChannel === ch.id ? ' active' : '');
      b.style.setProperty('--c', ch.hex);
      b.title = ch.label;
      b.setAttribute('aria-label', ch.label + ' channel');
      b.setAttribute('aria-pressed', ed.hslChannel === ch.id ? 'true' : 'false');
      b.addEventListener('click', () => { ed.hslChannel = ch.id; renderEditorDrawer(); });
      dots.appendChild(b);
    });
    wrap.appendChild(dots);
    const cur = ed.state.hsl[ed.hslChannel];
    const grads = hslGradientsFor(ed.hslChannel);
    wrap.appendChild(buildSlider({ label: 'Hue',        min: -100, max: 100, step: 1, def: 0, gradStyle: grads.hue, get: () => cur.h, set: (v) => { cur.h = v; } }));
    wrap.appendChild(buildSlider({ label: 'Saturation', min: -100, max: 100, step: 1, def: 0, gradStyle: grads.sat, get: () => cur.s, set: (v) => { cur.s = v; } }));
    wrap.appendChild(buildSlider({ label: 'Luminance',  min: -100, max: 100, step: 1, def: 0, gradStyle: grads.lum, get: () => cur.l, set: (v) => { cur.l = v; } }));
    body.appendChild(wrap);
  }

  // =========================================================
  // PRESETS PANEL
  // =========================================================

  // Batch O: edit stack, Recipes, templates/stickers/fonts, brand kit, bg studio
  let _stackDisabled = {};
  function _loadRecipes() {
    try { return Engine.sanitizeRecipeList(JSON.parse(localStorage.getItem('celora_recipes_v1') || '[]')); } catch (_) { return []; }
  }
  function _saveRecipes(list) {
    try { localStorage.setItem('celora_recipes_v1', JSON.stringify(Engine.sanitizeRecipeList(list))); return true; } catch (_) { return false; }
  }
  function _loadBrand() {
    try { return Engine.sanitizeBrandKit(JSON.parse(localStorage.getItem('celora_brand_v1') || 'null')); } catch (_) { return Engine.sanitizeBrandKit(null); }
  }
  // C-4: Category-Selective Copy Settings & Persistent Auto/Named Versions (Mobile)
  function _mobVersionsKey() {
    return 'celora_mob_versions_v1:' + String(ed.photoName || 'photo').slice(0, 64);
  }
  function _persistMobVersions() {
    try { localStorage.setItem(_mobVersionsKey(), JSON.stringify((ed.versions || []).slice(-12))); } catch (_) {}
  }
  function _slimMobVersionState(st) {
    const c = Engine.cloneState(st);
    if (c.mask && typeof c.mask === 'object' && c.mask.dataUrl) c.mask.dataUrl = '';
    if (Array.isArray(c.masks)) {
      c.masks.forEach((m) => { if (m && typeof m === 'object' && m.dataUrl) m.dataUrl = ''; });
    }
    if (Array.isArray(c.layers)) {
      c.layers = c.layers.filter((ly) => !(ly && ly.kind === 'image' && ly.imgDataUrl));
    }
    if (c.doubleExp && typeof c.doubleExp === 'object' && c.doubleExp.dataUrl) c.doubleExp.dataUrl = '';
    return c;
  }
  function _recordMobVersion(label, isAuto) {
    if (!Array.isArray(ed.versions) || !ed.versions.length) {
      ed.versions = [{ label: 'Original', time: 'Start', auto: false, state: Engine.createDefaultState() }];
    }
    const clean = String(label || 'Version').trim().slice(0, 36) || 'Version';
    const entry = { label: clean, auto: !!isAuto, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), state: _slimMobVersionState(ed.state) };
    if (isAuto) ed.versions = ed.versions.filter((v) => !(v.auto && v.label === clean));
    ed.versions.push(entry);
    if (ed.versions.length > 12) ed.versions = [ed.versions[0]].concat(ed.versions.slice(-11));
    _persistMobVersions();
  }

  function openMobCopySettingsModal() {
    let modal = document.getElementById('mobCopySettingsModal');
    if (modal) modal.remove();
    const modified = new Set(Engine.detectModifiedCategories(ed.state));
    const selected = new Set(modified.size ? Array.from(modified) : Engine.COPY_CATEGORIES.map((c) => c.id));

    modal = document.createElement('div');
    modal.id = 'mobCopySettingsModal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.68);backdrop-filter:blur(10px);display:flex;align-items:flex-end;justify-content:center;padding:16px;';
    modal.innerHTML =
      '<div style="width:100%;max-width:420px;background:#16171C;border:1px solid rgba(255,255,255,0.14);border-radius:22px;padding:18px;color:#F7F5EF;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
          '<strong style="font-size:16px;">Copy Settings</strong>' +
          '<button type="button" id="mobCopyCloseBtn" style="min-width:44px;min-height:44px;border-radius:999px;background:var(--surface-2,rgba(128,128,128,0.16));color:var(--text);">✕</button>' +
        '</div>' +
        '<p style="margin:0 0 10px;font-size:12px;color:var(--muted);">Pick which edit groups to copy so pasting keeps your target photo\'s crop or other settings intact.</p>' +
        '<div style="display:flex;gap:8px;margin-bottom:12px;">' +
          '<button type="button" class="ed-chip-btn" id="mobCopyModChip">Modified</button>' +
          '<button type="button" class="ed-chip-btn" id="mobCopyAllChip">All</button>' +
          '<button type="button" class="ed-chip-btn" id="mobCopyNoneChip">None</button>' +
        '</div>' +
        '<div id="mobCopyCatList" style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;max-height:44vh;overflow-y:auto;"></div>' +
        '<button type="button" id="mobCopyConfirmBtn" style="width:100%;min-height:46px;border-radius:999px;background:#F4C95D;color:#111318;font-weight:700;font-size:14px;">Copy Selected</button>' +
      '</div>';
    document.body.appendChild(modal);

    const listEl = modal.querySelector('#mobCopyCatList');
    function renderChecks() {
      listEl.innerHTML = '';
      Engine.COPY_CATEGORIES.forEach((cat) => {
        const lbl = document.createElement('label');
        lbl.style.cssText = 'display:flex;align-items:center;justify-content:space-between;min-height:44px;padding:0 12px;border:1px solid rgba(255,255,255,0.12);border-radius:12px;font-size:13.5px;';
        const left = document.createElement('span');
        left.style.cssText = 'display:flex;align-items:center;gap:10px;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selected.has(cat.id);
        cb.style.cssText = 'width:18px;height:18px;accent-color:#F4C95D;';
        cb.addEventListener('change', () => { if (cb.checked) selected.add(cat.id); else selected.delete(cat.id); });
        left.appendChild(cb);
        const nm = document.createElement('span');
        nm.textContent = cat.label;
        left.appendChild(nm);
        lbl.appendChild(left);
        if (modified.has(cat.id)) {
          const dot = document.createElement('span');
          dot.textContent = 'Edited';
          dot.style.cssText = 'font-size:11px;color:#F4C95D;font-weight:600;';
          lbl.appendChild(dot);
        }
        listEl.appendChild(lbl);
      });
    }
    renderChecks();

    const close = () => modal.remove();
    modal.querySelector('#mobCopyCloseBtn').addEventListener('click', close);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
    modal.querySelector('#mobCopyModChip').addEventListener('click', () => {
      selected.clear();
      (modified.size ? modified : new Set(Engine.COPY_CATEGORIES.map((c) => c.id))).forEach((id) => selected.add(id));
      renderChecks();
    });
    modal.querySelector('#mobCopyAllChip').addEventListener('click', () => { Engine.COPY_CATEGORIES.forEach((c) => selected.add(c.id)); renderChecks(); });
    modal.querySelector('#mobCopyNoneChip').addEventListener('click', () => { selected.clear(); renderChecks(); });
    modal.querySelector('#mobCopyConfirmBtn').addEventListener('click', () => {
      const ids = Array.from(selected);
      if (!ids.length) return showToast('Select at least one category');
      app.copiedSettings = Engine.extractCategoryPatch(ed.state, ids);
      persistCopiedRecipe();
      close();
      haptic('LIGHT');
      showToast('Copied ' + ids.length + (ids.length === 1 ? ' category' : ' categories'));
    });
  }

  function renderBatchOPanel(body) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin:4px 0 14px;padding:12px;border:1px solid var(--border,rgba(255,255,255,.12));border-radius:14px;';
    const head = document.createElement('div');
    head.style.cssText = 'font-weight:700;margin-bottom:8px;';
    head.textContent = '✦ Stack · Recipes · Templates';
    wrap.appendChild(head);
    const mkBtn = (label, fn) => {
      const b = document.createElement('button');
      b.className = 'ed-chip-btn'; b.type = 'button';
      b.style.cssText = 'min-height:44px;justify-content:center;';
      b.textContent = label; b.addEventListener('click', fn); return b;
    };
    const row = (cols) => { const d = document.createElement('div'); d.style.cssText = 'display:grid;grid-template-columns:repeat(' + cols + ',1fr);gap:6px;margin-bottom:8px;'; return d; };
    const note = (txt) => { const d = document.createElement('div'); d.style.cssText = 'font-size:11.5px;color:var(--muted);margin:8px 0 6px;'; d.textContent = txt; return d; };

    // Non-destructive edit stack
    wrap.appendChild(note('Edit stack — toggle a step off/on, nothing is destroyed'));
    const stack = Engine.deriveEditStack(ed.state, _stackDisabled);
    if (!stack.length) wrap.appendChild(note('No edits yet — make an edit and it appears here.'));
    stack.forEach((step) => {
      const b = mkBtn((step.enabled ? '● ' : '○ ') + step.label, () => {
        pushUndo();
        const res = Engine.toggleStackGroup(ed.state, step.id, _stackDisabled[step.id] || null);
        ed.state = res.state;
        if (res.snapshot) _stackDisabled[step.id] = res.snapshot; else delete _stackDisabled[step.id];
        scheduleRender(true); renderEditorDrawer();
      });
      b.setAttribute('aria-pressed', step.enabled ? 'true' : 'false');
      b.style.cssText += 'width:100%;text-align:left;margin-bottom:6px;opacity:' + (step.enabled ? '1' : '.55') + ';';
      wrap.appendChild(b);
    });

    // Recipes
    wrap.appendChild(note('Recipes — named edit stacks, saved on this device (max 24)'));
    const recRow = row(2);
    recRow.appendChild(mkBtn('Save Recipe', () => {
      const save = (name) => {
        const list = _loadRecipes();
        list.unshift(Engine.makeRecipe(name || 'My recipe', ed.state));
        showToast(_saveRecipes(list) ? 'Recipe saved' : 'Could not save recipe (storage full)');
        renderEditorDrawer();
      };
      openPromptSheet({ title: 'Save Recipe', fields: [{ id: 'name', label: 'Recipe name', placeholder: 'Golden portrait' }], confirmLabel: 'Save', onConfirm: (values) => save(values.name) });
    }));
    recRow.appendChild(mkBtn('Apply Brand Kit', () => {
      pushUndo(); ed.state = Engine.applyBrandKit(ed.state, _loadBrand());
      scheduleRender(true); renderEditorDrawer(); showToast('Brand kit applied');
    }));
    wrap.appendChild(recRow);
    _loadRecipes().forEach((rec) => {
      const r = row(2);
      r.appendChild(mkBtn('▶ ' + rec.name, () => {
        pushUndo(); ed.state = Engine.applyRecipe(ed.state, rec);
        _stackDisabled = {}; scheduleRender(true); renderEditorDrawer(); showToast('Recipe applied: ' + rec.name);
      }));
      r.appendChild(mkBtn('Delete', () => {
        _saveRecipes(_loadRecipes().filter((x) => x.id !== rec.id)); renderEditorDrawer(); showToast('Recipe deleted');
      }));
      wrap.appendChild(r);
    });

    // Templates + stickers (original Celora designs/glyphs)
    wrap.appendChild(note('Templates'));
    const tplRow = row(3);
    Engine.TEMPLATES.forEach((tpl) => tplRow.appendChild(mkBtn(tpl.name, () => {
      pushUndo(); ed.state = Engine.applyTemplate(ed.state, tpl.id, _loadBrand());
      scheduleRender(true); renderEditorDrawer(); showToast(tpl.name + ' template applied');
    })));
    wrap.appendChild(tplRow);
    wrap.appendChild(note('Stickers'));
    const stkRow = row(6);
    Engine.STICKERS.forEach((stk) => {
      const b = mkBtn(stk.glyph, () => {
        pushUndo(); ed.state = Engine.applySticker(ed.state, stk.id, _loadBrand());
        scheduleRender(true); renderEditorDrawer();
      });
      b.setAttribute('aria-label', stk.label); stkRow.appendChild(b);
    });
    wrap.appendChild(stkRow);
    wrap.appendChild(note('Fonts: ' + Engine.FONT_STACKS.map((f) => f.label).join(' · ') + ' (bundled + system)'));

    // Brand kit + background studio
    const brand = _loadBrand();
    wrap.appendChild(note('Brand kit' + (brand.name ? ': ' + brand.name : '') + ' · accent ' + brand.accent));
    const brandRow = row(2);
    brandRow.appendChild(mkBtn('Edit Brand Kit', () => {
      const saveBrand = (name, accent) => {
        const kit = Engine.sanitizeBrandKit(Object.assign({}, _loadBrand(), { name, accent }));
        try { localStorage.setItem('celora_brand_v1', JSON.stringify(kit)); } catch (_) {}
        showToast('Brand kit saved'); renderEditorDrawer();
      };
      openPromptSheet({ title: 'Edit Brand Kit', fields: [{ id: 'name', label: 'Brand name', placeholder: 'Celora Studio' }, { id: 'accent', label: 'Accent hex', placeholder: '#F5C518' }], confirmLabel: 'Save', onConfirm: (values) => saveBrand(values.name, values.accent) });
    }));
    const bs = (ed.state.bgStudio) || { enabled: false };
    brandRow.appendChild(mkBtn(bs.enabled ? 'BG Studio: On' : 'BG Studio: Off', () => {
      pushUndo();
      const cur = Object.assign({ enabled: false, color: '#15161B', shadow: 50, relight: 0, pad: 8 }, ed.state.bgStudio || {});
      cur.enabled = !cur.enabled; ed.state.bgStudio = cur;
      scheduleRender(true); renderEditorDrawer();
      showToast(cur.enabled ? 'Background studio frame on' : 'Background studio off');
    }));
    wrap.appendChild(brandRow);
    if (bs.enabled) wrap.appendChild(note('BG studio: framed presentation + shadow/relight (not subject cutout). Adjust in state via templates/brand colour.'));
    body.appendChild(wrap);
  }

  function renderPresetsPanel(body) {
    const rBar = document.createElement('div');
    rBar.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    rBar.innerHTML = `
      <button class="ed-chip-btn" id="mobCopyRecBtn">Copy Edits</button>
      <button class="ed-chip-btn" id="mobPasteRecBtn">Paste Edits</button>`;
    body.appendChild(rBar);
    rBar.querySelector('#mobCopyRecBtn').addEventListener('click', () => openMobCopySettingsModal());
    rBar.querySelector('#mobPasteRecBtn').addEventListener('click', () => {
      let rec = app.copiedSettings;
      if (!rec) { try { rec = JSON.parse(localStorage.getItem('celora_copied_recipe') || 'null'); } catch (_) {} }
      if (!rec) return showToast('Copy edits from a photo first');
      pushUndo();
      ed.state = Engine.applyCategoryPatch(ed.state, rec);
      scheduleRender(true);
      renderEditorDrawer();
      haptic('LIGHT');
      showToast(rec.__celoraCopyPatch ? ('Pasted ' + rec.categories.length + ' category group(s)') : 'Edit recipe pasted');
    });

    const kBar = document.createElement('div');
    kBar.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;';
    kBar.innerHTML = `
      <button class="ed-chip-btn" id="mobCubeLutBtn">.cube LUT</button>
      <button class="ed-chip-btn" id="mobShareLookBtn">Share Look</button>
      <button class="ed-chip-btn" id="mobImportLookBtn">Import Look</button>`;
    body.appendChild(kBar);
    kBar.querySelector('#mobCubeLutBtn').addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.cube,text/plain';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        if (f.size > 8 * 1024 * 1024) return showToast('.cube file too large (max 8 MB)');
        const rd = new FileReader();
        rd.onload = () => {
          try {
            const lut = Engine.parseCubeLut(String(rd.result || ''));
            pushUndo();
            ed.state.lutId = Engine.registerLut(lut);
            ed.state.lutTitle = lut.title || f.name.replace(/\.cube$/i, '');
            ed.state.lutIntensity = 100;
            scheduleRender(true);
            renderEditorDrawer();
            showToast('Applied 3D LUT: ' + ed.state.lutTitle);
          } catch (err) {
            showToast('Invalid .cube LUT: ' + (err && err.message ? err.message : 'error'));
          }
        };
        rd.readAsText(f);
      };
      inp.click();
    });
    kBar.querySelector('#mobShareLookBtn').addEventListener('click', () => {
      try {
        const code = Engine.encodeLookRecipe(ed.state);
        openPromptSheet({
          title: 'Share Look Code',
          sub: 'Colour, curves, HSL and grading travel in the code. Crop, masks, text and LUT stay on this photo.',
          fields: [{ id: 'code', label: 'Look code', value: code, multiline: true, readonly: true }],
          confirmLabel: 'Done', copyValue: code, copyToast: 'Look code copied',
        });
      } catch (_) { showToast('Could not generate Look Code'); }
    });
    kBar.querySelector('#mobImportLookBtn').addEventListener('click', () => {
      openPromptSheet({
        title: 'Import Look Code',
        sub: 'Your crop, masks, text and LUT are kept.',
        fields: [{ id: 'code', label: 'Paste Celora Look Code (CELORA1:...)', multiline: true, placeholder: 'CELORA1:...' }],
        confirmLabel: 'Apply Look',
        onConfirm: (values) => {
          const code = (values.code || '').trim();
          if (!code) return;
          try {
            const adj = Engine.decodeLookRecipeAdj(code);
            pushUndo();
            ed.state = Engine.applyPresetPreserving(ed.state, adj);
            scheduleRender(true);
            renderEditorDrawer();
            showToast('Look Code applied');
          } catch (err) { showToast(err && err.message ? err.message : 'Invalid Look Code'); }
        },
      });
    });
    if (ed.state.lutId) {
      body.appendChild(buildSlider({
        label: 'LUT · ' + (ed.state.lutTitle || 'Custom'), min: 0, max: 100, step: 1, def: 100,
        get: () => ed.state.lutIntensity != null ? ed.state.lutIntensity : 100,
        set: (v) => { ed.state.lutIntensity = v; }
      }));
    }

    const d2Bar = document.createElement('div');
    d2Bar.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    d2Bar.innerHTML = `
      <button class="ed-chip-btn" id="mobMatchLookBtn">🎨 Match Look</button>
      <button class="ed-chip-btn" id="mobBatchZipBtn">📦 Batch (.zip)</button>`;
    body.appendChild(d2Bar);
    d2Bar.querySelector('#mobMatchLookBtn').addEventListener('click', () => {
      if (!ed.img) return showToast('Open a photo first');
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        const url = URL.createObjectURL(f);
        const refImg = new Image();
        refImg.onerror = () => { URL.revokeObjectURL(url); showToast('Could not load reference photo'); };
        refImg.onload = () => {
          URL.revokeObjectURL(url);
          try {
            pushUndo();
            const adj = Engine.matchLookFromReference(refImg, ed.img, 0.85);
            ed.state = Engine.applyPresetPreserving(ed.state, adj);
            scheduleRender(true);
            haptic('SUCCESS');
            showToast('Matched color & tone from reference!');
          } catch (_) { showToast('Could not match reference look'); }
        };
        refImg.src = url;
      };
      inp.click();
    });
    d2Bar.querySelector('#mobBatchZipBtn').addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
      inp.onchange = async () => {
        const files = Array.from(inp.files || []);
        if (!files.length) return;
        let batchApplyCancelled = false;
        showProgress('Batch Apply', 'Processing 1 of ' + files.length + '...', 0,
          { onCancel: () => { batchApplyCancelled = true; showToast('Cancelling after this photo…'); } });
        const entries = [];
        for (let i = 0; i < files.length; i++) {
          if (batchApplyCancelled) break;
          const f = files[i];
          const url = URL.createObjectURL(f);
          try {
            const img = await new Promise((resolve, reject) => {
              const im = new Image();
              im.onload = () => resolve(im);
              im.onerror = reject;
              im.src = url;
            });
            const dataUrl = Engine.exportImage(img, ed.state, { format: 'image/jpeg', quality: 0.9, maxDim: 1600 });
            const base = (f.name || ('photo_' + (i + 1))).replace(/\.[^.]+$/, '');
            entries.push({ name: base + '_celora.jpg', dataUrl });
            showProgress('Batch Apply', 'Processed ' + (i + 1) + ' of ' + files.length + '...', Math.round(((i + 1) / files.length) * 100));
          } catch (_) {} finally {
            URL.revokeObjectURL(url);
          }
        }
        hideProgress();
        if (batchApplyCancelled) return showToast('Batch Apply cancelled — nothing saved');
        if (!entries.length) return showToast('No valid images processed');
        const zipBlob = Engine.buildZipBlob(entries);
        const savedVia = await mobSaveBlobToDevice(zipBlob, 'celora_batch_' + Date.now() + '.zip', { documents: true });
        haptic('SUCCESS');
        showToast(savedVia === 'share' ? 'Batch .zip ready to share' : 'Exported ' + entries.length + ' photos in .zip!');
      };
      inp.click();
    });

    renderBatchOPanel(body);

    const tabs = document.createElement('div');
    tabs.className = 'ed-subtabs';
    ['Recommended', 'Categories', 'Yours'].forEach((t) => {
      const b = document.createElement('button');
      b.className = 'ed-subtab' + (ed.presetTab === t ? ' active' : '');
      b.textContent = t;
      b.addEventListener('click', () => { ed.presetTab = t; renderEditorDrawer(); });
      tabs.appendChild(b);
    });
    body.appendChild(tabs);

    if (ed.presetTab === 'Recommended') {
      const chips = document.createElement('div');
      chips.className = 'chip-row';
      chips.style.padding = '0 0 10px';
      ['All', 'Film', 'Subtle', 'Strong', 'B&W', 'Cool', 'Warm'].forEach((c) => {
        const b = document.createElement('button');
        b.className = 'chip-btn' + (ed.presetChip === c ? ' active' : '');
        b.textContent = c;
        b.addEventListener('click', () => { ed.presetChip = c; renderEditorDrawer(); });
        chips.appendChild(b);
      });
      body.appendChild(chips);

      if (ed._activePreset) {
        const ap = ed._activePreset;
        const amtWrap = document.createElement('div');
        amtWrap.id = 'mobPresetAmountWrap';
        amtWrap.style.cssText = 'margin:0 0 8px;padding:8px 10px;border:1px solid rgba(244,201,93,0.32);border-radius:12px;background:rgba(244,201,93,0.06);';
        amtWrap.appendChild(buildSlider({
          label: 'Amount · ' + ap.name, min: 0, max: 200, step: 1, def: 100,
          fmt: (v) => Math.round(v) + '%',
          get: () => ap.amount,
          set: (v) => {
            ap.amount = v;
            ed.state = Engine.applyPresetPreserving(ed.state, Engine.scalePresetAdj(ap.adj, v));
          }
        }));
        body.appendChild(amtWrap);
      }
      const strip = document.createElement('div');
      strip.className = 'thumb-strip';
      const list = ed.presetChip === 'All' ? Engine.BUILTIN_PRESETS : Engine.BUILTIN_PRESETS.filter((p) => p.cat === ed.presetChip || p.group === ed.presetChip);
      list.forEach((p) => {
        const item = document.createElement('button');
        item.className = 'thumb-item' + (ed._activePreset && ed._activePreset.name === p.name ? ' active' : '');
        item.innerHTML = `<div class="thumb-box"><canvas width="74" height="74"></canvas></div><span class="thumb-lbl">${escapeHtml(p.name)}</span>`;
        Engine.renderToCanvas(ed.img, item.querySelector('canvas'), Engine.applyPresetPreserving(ed.state, p.adj), { maxDim: 96 });
        item.addEventListener('click', () => {
          pushUndo();
          ed._activePreset = { name: p.name, adj: p.adj, amount: 100 };
          ed.state = Engine.applyPresetPreserving(ed.state, Engine.scalePresetAdj(p.adj, 100));
          _recordMobVersion(p.name, true);
          scheduleRender();
          renderEditorDrawer();
          showToast(p.name);
        });
        strip.appendChild(item);
      });
      body.appendChild(strip);
      return;
    }

    if (ed.presetTab === 'Categories') {
      const groups = ['Film', 'Color', 'Creative', 'B&W', 'Portraits'];
      groups.forEach((g) => {
        const count = Engine.BUILTIN_PRESETS.filter((p) => p.group === g).length;
        const row = document.createElement('button');
        row.className = 'set-row';
        row.style.padding = '11px 2px';
        row.innerHTML = `<span>${escapeHtml(g)}</span><span style="color:var(--muted)">${count} ›</span>`;
        row.addEventListener('click', () => { ed.presetTab = 'Recommended'; ed.presetChip = (g === 'B&W' || g === 'Film') ? g : 'All'; renderEditorDrawer(); });
        body.appendChild(row);
      });
      return;
    }

    // Yours tab
    if (!app.customPresets.length) {
      body.innerHTML += `<div style="text-align:center;color:var(--muted);padding:18px 8px;font-size:13px;">No saved presets yet. Tap <strong>··· → Create preset</strong> in the editor to save your current look.</div>`;
    } else {
      const strip = document.createElement('div');
      strip.className = 'thumb-strip';
      app.customPresets.forEach((p) => {
        const item = document.createElement('button');
        item.className = 'thumb-item';
        item.innerHTML = `<div class="thumb-box"><canvas width="74" height="74"></canvas></div><span class="thumb-lbl">${escapeHtml(p.name)}</span>`;
        Engine.renderToCanvas(ed.img, item.querySelector('canvas'), Engine.applyPresetPreserving(ed.state, p.adj), { maxDim: 96 });
        item.addEventListener('click', () => {
          ed.state = Engine.applyPresetPreserving(ed.state, p.adj);
          scheduleRender();
          showToast(p.name);
        });
        strip.appendChild(item);
      });
      body.appendChild(strip);
    }
  }

  // =========================================================
  // CROP & STRAIGHTEN PANEL
  // =========================================================
  function positionCropFrame() {
    const cv = $('editorCanvas');
    const stage = $('edStage');
    const frame = $('cropFrame');
    if (!cv || !frame || !stage) return;
    const sr = stage.getBoundingClientRect();
    const cr = cv.getBoundingClientRect();
    const c = ed.state.crop;
    frame.style.left = (cr.left - sr.left + c.x * cr.width) + 'px';
    frame.style.top = (cr.top - sr.top + c.y * cr.height) + 'px';
    frame.style.width = (c.w * cr.width) + 'px';
    frame.style.height = (c.h * cr.height) + 'px';
  }

  function cropBaseDims() {
    const iw = (ed.img && ed.img.naturalWidth) || 1, ih = (ed.img && ed.img.naturalHeight) || 1;
    const rot = ((ed.state.rotate90 || 0) % 360 + 360) % 360;
    return (rot === 90 || rot === 270) ? { w: ih, h: iw } : { w: iw, h: ih };
  }
  function applyAspectRatio(ratio) {
    if (!ed.img) return;
    const base = cropBaseDims(); // Fix-2: ratio in rotated display space
    const cur = ed.state.crop || { x: 0, y: 0, w: 1, h: 1 };
    ed.cropAspect = ratio || null;
    if (ratio) {
      ed.state.crop = Engine.cropRectForAspect(base.w, base.h, ratio, { x: cur.x + cur.w / 2, y: cur.y + cur.h / 2 });
    } // Free: keep current frame, drag to resize without aspect lock
    closeAllPopovers();
    scheduleRender(true);
    setTimeout(positionCropFrame, 60);
  }
  // Fix-2 (A5/C-06): draggable/resizable crop frame (touch + mouse).
  // Frame lives over the uncropped preview; fractions map 1:1 to state.crop.
  function bindCropFrameDrag() {
    const frame = $('cropFrame');
    const cv = $('editorCanvas');
    if (!frame || !cv || frame._celoraCropBound) return;
    frame._celoraCropBound = true;
    let drag = null;
    frame.addEventListener('pointerdown', (ev) => {
      if (ed.tier1 !== 'crop' || ed.subModal) return;
      ev.preventDefault();
      ev.stopPropagation();
      const fr = frame.getBoundingClientRect();
      const edge = 30; // generous touch hit zone around corners/edges
      const nearL = ev.clientX - fr.left < edge, nearR = fr.right - ev.clientX < edge;
      const nearT = ev.clientY - fr.top < edge, nearB = fr.bottom - ev.clientY < edge;
      let handle = 'move';
      if ((nearT || nearB) && (nearL || nearR)) handle = (nearT ? 't' : 'b') + (nearL ? 'l' : 'r');
      else if (nearL) handle = 'l';
      else if (nearR) handle = 'r';
      else if (nearT) handle = 't';
      else if (nearB) handle = 'b';
      const corner = ev.target && ev.target.dataset ? ev.target.dataset.corner : null;
      if (corner) handle = corner === 'tl' ? 'tl' : corner === 'tr' ? 'tr' : corner === 'bl' ? 'bl' : 'br';
      drag = {
        id: ev.pointerId, handle,
        startX: ev.clientX, startY: ev.clientY,
        startCrop: Object.assign({}, ed.state.crop),
        rect: cv.getBoundingClientRect(),
      };
      try { frame.setPointerCapture(ev.pointerId); } catch (_) {}
    });
    frame.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      ev.preventDefault();
      const dx = (ev.clientX - drag.startX) / Math.max(1, drag.rect.width);
      const dy = (ev.clientY - drag.startY) / Math.max(1, drag.rect.height);
      const base = cropBaseDims();
      ed.state.crop = Engine.resizeCropRect(
        drag.startCrop, drag.handle, dx, dy, ed.cropAspect, base.w / base.h);
      positionCropFrame();
    });
    const endDrag = (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      drag = null;
      scheduleRender(true); // refresh draft/histogram; preview stays full-frame
      setTimeout(positionCropFrame, 60);
    };
    frame.addEventListener('pointerup', endDrag);
    frame.addEventListener('pointercancel', endDrag);
  }

  function renderCropPanel(body) {
    const dial = document.createElement('div');
    dial.className = 'dial-wrap';
    dial.innerHTML = `<span class="dial-val">${(ed.state.straighten || 0).toFixed(1)}°</span>`;
    dial.appendChild(buildSlider({
      label: 'Straighten', min: -45, max: 45, step: 0.5, def: 0,
      fmt: (v) => `${Number(v).toFixed(1)}°`,
      get: () => ed.state.straighten || 0,
      set: (v) => { ed.state.straighten = v; dial.querySelector('.dial-val').textContent = `${Number(v).toFixed(1)}°`; }
    }));
    body.appendChild(dial);
    body.appendChild(buildSlider({
      label: 'Vertical Tilt', min: -45, max: 45, step: 1, def: 0,
      fmt: (v) => `${Math.round(v)}`,
      get: () => ed.state.perspV || 0,
      set: (v) => { ed.state.perspV = v; }
    }));
    body.appendChild(buildSlider({
      label: 'Horizontal Tilt', min: -45, max: 45, step: 1, def: 0,
      fmt: (v) => `${Math.round(v)}`,
      get: () => ed.state.perspH || 0,
      set: (v) => { ed.state.perspH = v; }
    }));

    const row = document.createElement('div');
    row.className = 'ed-aux-row';
    row.style.justifyContent = 'space-around';
    row.innerHTML = `
      <button class="ed-chip-btn" id="cropExpandBtn">Expand</button>
      <button class="ed-chip-btn" id="cropOrigBtn">Original</button>
      <button class="ed-chip-btn" id="cropRatiosBtn">Ratios ▾</button>
      <button class="ed-chip-btn" id="cropIgBtn">Aspect ▾</button>
      <button class="ed-chip-btn" id="cropFlipHBtn">Flip H</button>
      <button class="ed-chip-btn" id="cropFlipVBtn">Flip V</button>
      <button class="ed-chip-btn" id="cropRotBtn">90°</button>`;
    body.appendChild(row);

    row.querySelector('#cropExpandBtn').addEventListener('click', () => {
      if (!isProUser()) { openProGate('Generative Expand'); return; }
      ed.subModal = 'expand';
      $('cropOverlay').classList.remove('show');
      setConfirmMode(true, 'Generative Expand');
      renderEditorDrawer();
    });
    row.querySelector('#cropOrigBtn').addEventListener('click', () => {
      pushUndo();
      ed.state.crop = { x: 0, y: 0, w: 1, h: 1 };
      ed.state.straighten = 0;
      ed.state.perspV = 0;
      ed.state.perspH = 0;
      ed.state.rotate90 = 0;
      ed.state.flipH = false;
      ed.state.flipV = false;
      ed.cropAspect = null;
      scheduleRender(true);
      renderEditorDrawer();
      setTimeout(positionCropFrame, 60);
    });
    row.querySelector('#cropFlipHBtn').addEventListener('click', () => {
      pushUndo();
      ed.state.flipH = !ed.state.flipH;
      scheduleRender(true);
      setTimeout(positionCropFrame, 60);
    });
    row.querySelector('#cropFlipVBtn').addEventListener('click', () => {
      pushUndo();
      ed.state.flipV = !ed.state.flipV;
      scheduleRender(true);
      setTimeout(positionCropFrame, 60);
    });
    row.querySelector('#cropRotBtn').addEventListener('click', () => {
      pushUndo();
      ed.state.rotate90 = ((ed.state.rotate90 || 0) + 90) % 360;
      if (ed.cropAspect) ed.cropAspect = 1 / ed.cropAspect;
      scheduleRender(true);
      setTimeout(positionCropFrame, 60);
    });
    row.querySelector('#cropRatiosBtn').addEventListener('click', () => {
      const pop = $('cropRatioPop');
      pop.innerHTML = '';
      [['Free (drag frame)', null], ['1 × 1', 1], ['2 × 3', 2/3], ['3 × 4', 3/4], ['4 × 5', 4/5], ['5 × 7', 5/7], ['9 × 16', 9/16], ['16 × 9', 16/9]].forEach(([lbl, r]) => {
        const b = document.createElement('button');
        b.className = 'pop-item';
        b.textContent = lbl;
        b.addEventListener('click', () => applyAspectRatio(r));
        pop.appendChild(b);
      });
      togglePopover('cropRatioPop');
    });
    row.querySelector('#cropIgBtn').addEventListener('click', () => {
      const pop = $('cropRatioPop');
      pop.innerHTML = '';
      [['Square (1:1)', 1], ['Vertical (9:16)', 9/16], ['Portrait (4:5)', 4/5], ['Landscape (1.91:1)', 1.91], ['Widescreen (16:9)', 16/9]].forEach(([lbl, r]) => {
        const b = document.createElement('button');
        b.className = 'pop-item';
        b.textContent = lbl;
        b.addEventListener('click', () => applyAspectRatio(r));
        pop.appendChild(b);
      });
      togglePopover('cropRatioPop');
    });
  }

  // =========================================================
  // AI STYLES PANEL (PHOTO / VIDEO / GIF BACKEND INTEGRATION)
  // =========================================================
  function renderAiStylesPanel(body) {

    const strip = document.createElement('div');
    strip.className = 'thumb-strip';
    app.aiStyles.forEach((s) => {
      const item = document.createElement('button');
      item.className = 'thumb-item' + (ed.aiSelectedStyle === s.id ? ' active' : '');
      item.innerHTML = `<div class="thumb-box"><img src="${escapeHtml(safeMediaUrl(s.img))}" alt="${escapeHtml(s.name)}"/></div><span class="thumb-lbl">${escapeHtml(s.name)}</span>`;
      item.addEventListener('click', () => { ed.aiSelectedStyle = s.id; renderEditorDrawer(); });
      strip.appendChild(item);
    });
    body.appendChild(strip);

    // Batch F: style-intensity blend slider (only when original retained)
    if (ed.blendOriginal) {
      const wrap = document.createElement('div');
      wrap.className = 'celora-blend-row';
      const cur = ed.state.styleBlend == null ? 100 : ed.state.styleBlend;
      wrap.innerHTML = '<div class="celora-blend-head"><span>Style intensity</span><span id="mobBlendVal">' + escapeHtml(cur) + '%</span></div>' +
        '<input type="range" id="mobBlendSlider" min="0" max="100" step="1" value="' + escapeHtml(cur) + '" aria-label="Style intensity" />' +
        '<div class="celora-blend-scale"><span>Original</span><span>Full style</span></div>';
      body.appendChild(wrap);
      const slider = wrap.querySelector('#mobBlendSlider');
      let blendUndoPushed = false;
      const armBlendUndo = () => { if (!blendUndoPushed) { pushUndo(); blendUndoPushed = true; } };
      slider.addEventListener('pointerdown', armBlendUndo);
      slider.addEventListener('keydown', armBlendUndo);
      slider.addEventListener('input', () => {
        armBlendUndo();
        ed.state.styleBlend = parseInt(slider.value, 10);
        const v = wrap.querySelector('#mobBlendVal');
        if (v) v.textContent = slider.value + '%';
        scheduleRender();
      });
      slider.addEventListener('change', () => {
        blendUndoPushed = false;
        saveRemixMeta(ed.remixKey, { styleId: ed.aiSelectedStyle, styleBlend: ed.state.styleBlend });
        haptic('LIGHT');
      });
    }

    const goBtn = document.createElement('button');
    goBtn.className = 'btn-blue';
    goBtn.style.marginTop = '8px';
    goBtn.textContent = 'Apply AI Style to Photo';
    goBtn.addEventListener('click', () => runAiStylizeJob());
    body.appendChild(goBtn);
  }

  async function runAiStylizeJob() {
    if (!app.token) {
      showToast('Sign in to use CeloraPRO AI Styles');
      openAuthScreen('login');
      return;
    }

    // Convert current edited canvas to JPEG blob for AI stylization
    const dataUrl = Engine.exportImage(ed.img, ed.state, { maxDim: 1280, quality: 0.9, blendOriginal: ed.blendOriginal });
    const blob = dataUrlToBlob(dataUrl);
    const file = new File([blob], 'celora_photo.jpg', { type: 'image/jpeg' });
    await submitAiJob('/api/image', file, 'image');
  }

  // Fix-3 (H13): cancelling progress must cancel the server job, not
  // just hide the modal while quota keeps burning.
  async function requestServerJobCancel(jobId) {
    if (!jobId || !app.token) return 0;
    try {
      const r = await _mobFetchWithTimeout(app.serverUrl + '/api/job/' + encodeURIComponent(jobId) + '/cancel', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + app.token },
      }, 10000);
      return r.status;
    } catch (_) {
      return 0;
    }
  }

  async function _mobFetchWithTimeout(url, opts, timeoutMs, outerSignal) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 25000);
    const onOuterAbort = () => ctrl.abort();
    if (outerSignal) {
      if (outerSignal.aborted) { clearTimeout(timer); ctrl.abort(); }
      else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
    try {
      return await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal }));
    } finally {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }

  async function cancelAiJob() {
    if (!ed._aiJobRunning) return false;
    ed._aiRunToken = (ed._aiRunToken || 0) + 1;
    ed.jobCancelled = true;
    if (ed._aiAbort) { try { ed._aiAbort.abort(); } catch (_) {} ed._aiAbort = null; }
    hideProgress();
    const jobId = ed.currentJobId;
    if (!jobId) {
      showToast('AI job cancelled');
      return true;
    }
    showToast('Cancelling…');
    const status = await requestServerJobCancel(jobId);
    if (status === 409) {
      showToast('Job already finished — check your Library');
      loadCloudHistory();
    } else if (status >= 200 && status < 300) {
      showToast('AI job cancelled');
    } else {
      showToast('Cancel requested — check Library if it still finishes');
    }
    return true;
  }

  async function submitAiJob(endpoint, file, fieldName) {
    if (ed._aiAbort) { try { ed._aiAbort.abort(); } catch (_) {} }
    ed._aiRunToken = (ed._aiRunToken || 0) + 1;
    const myToken = ed._aiRunToken;
    const jobCtrl = new AbortController();
    ed._aiAbort = jobCtrl;
    ed.jobCancelled = false;
    ed.currentJobId = '';
    ed._aiJobRunning = true;
    let maxPct = null; // #7: no seeded %; null = indeterminate until server reports
    const isStale = () => (myToken !== ed._aiRunToken || ed.jobCancelled);
    const blendOriginalImg = endpoint === '/api/image' ? ed.img : null;
    showProgress('Celora AI', 'Uploading to studio...', maxPct, { onCancel: () => cancelAiJob() });
    try {
      const fd = new FormData();
      let styleId = ed.aiSelectedStyle || 'cloud_ghibli';
      if (endpoint !== '/api/image' && String(styleId).startsWith('cloud_')) {
        styleId = 'AnimeGANv3_Hayao_36';
      }
      fd.append('filter', styleId);
      fd.append('async', '1');
      fd.append(fieldName, file);
      fd.append('use_pro_token', getProEngineFlag());
      const r = await _mobFetchWithTimeout(app.serverUrl + endpoint, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + app.token, 'X-Pro-Engine': getProEngineFlag() },
        body: fd,
      }, 45000, jobCtrl.signal);
      const d = await r.json().catch(() => ({}));
      if (isStale()) {
        if (d && d.job_id) await requestServerJobCancel(String(d.job_id));
        throw new Error('Cancelled');
      }
      if (!r.ok || !d.ok) throw new Error(d.error || d.message || 'Could not start AI job.');

      if (d.job_id) ed.currentJobId = String(d.job_id);
      if (!d.job_id && d.output_url) {
        if (isStale()) throw new Error('Cancelled');
        hideProgress();
        const fullUrl = d.output_url.startsWith('http') ? d.output_url : app.serverUrl + d.output_url;
        if (endpoint === '/api/image') {
          const remixKeySync = String(d.id || fullUrl);
          saveRemixMeta(remixKeySync, { styleId, styleBlend: 100 });
          app.cloudItems.unshift({ id: String(d.id || Date.now()), jobId: String(d.id || ''), src: fullUrl, name: styleId, styleId, isEdit: true, kind: 'ai', badge: 'AI' });
          if (app.user && !isProUser()) { app.user.daily_ai_used = Number(app.user.daily_ai_used || 0) + 1; updateSettingsUI(); }
          renderAllLibraries();
          openEditorWithSrc(fullUrl, 'AI Styled', null, () => setEditorTier1('ai'), { blendOriginal: blendOriginalImg, remixKey: remixKeySync });
          haptic('SUCCESS'); showToast('AI style applied!'); if (window.CeloraMotion) window.CeloraMotion.triggerMagicCurtain($('editorCanvas'));
        } else {
          haptic('SUCCESS'); showToast('AI render complete! Check Cloud gallery.');
          loadCloudHistory();
        }
        return;
      }
      if (!d.job_id) throw new Error(d.error || 'Could not start AI job.');

      // Poll /api/job/<id> with monotonic % and per-request timeout
      for (let i = 0; i < 120; i++) {
        if (isStale()) throw new Error('Cancelled');
        await new Promise((res) => setTimeout(res, 1500));
        if (isStale()) throw new Error('Cancelled');
        let pr;
        try {
          pr = await _mobFetchWithTimeout(app.serverUrl + '/api/job/' + d.job_id, {
            headers: { 'Authorization': 'Bearer ' + app.token },
          }, 15000, jobCtrl.signal);
        } catch (netErr) {
          if (isStale() || (netErr && netErr.name === 'AbortError' && ed.jobCancelled)) throw new Error('Cancelled');
          continue; // transient poll timeout — retry next tick
        }
        if (!pr.ok) continue;
        const pd = await pr.json().catch(() => ({}));
        if (isStale()) throw new Error('Cancelled');
        const srvPct = typeof pd.percent === 'number' && isFinite(pd.percent) ? pd.percent : null;
        if (srvPct != null) {
          const capped = Math.min(99, Math.max(0, srvPct));
          maxPct = maxPct == null ? capped : Math.max(maxPct, capped);
        }
        showProgress('CeloraPRO AI', pd.stage || 'Rendering style...', maxPct);
        if (pd.status === 'done' || pd.status === 'completed') {
          if (isStale()) throw new Error('Cancelled');
          showProgress('CeloraPRO AI', 'Complete!', 100);
          hideProgress();
          const outUrl = pd.output_url || (pd.result && pd.result.output_url);
          if (outUrl && endpoint === '/api/image') {
            const fullUrl = outUrl.startsWith('http') ? outUrl : app.serverUrl + outUrl;
            saveRemixMeta(String(d.job_id || fullUrl), { styleId, styleBlend: 100 });
            app.cloudItems.unshift({ id: d.job_id, jobId: d.job_id, src: fullUrl, name: styleId, styleId, isEdit: true, kind: 'ai', badge: 'AI' });
            renderAllLibraries();
            openEditorWithSrc(fullUrl, 'AI Styled', null, () => setEditorTier1('ai'), { blendOriginal: blendOriginalImg, remixKey: String(d.job_id || fullUrl) });
            haptic('SUCCESS'); showToast('AI style applied!'); if (window.CeloraMotion) window.CeloraMotion.triggerMagicCurtain($('editorCanvas'));
          } else {
            haptic('SUCCESS'); showToast('AI render complete! Check CeloraPRO gallery.');
            loadCloudHistory();
          }
          return;
        }
        if (pd.status === 'cancelled') throw new Error('Cancelled');
        if (pd.status === 'failed' || pd.status === 'error') throw new Error(pd.error || 'AI render failed.');
      }
      throw new Error('Render timed out. Please try again.');
    } catch (err) {
      if (myToken === ed._aiRunToken) hideProgress();
      // A timeout abort is not a user cancel: only jobCancelled counts.
      const cancelled = isStale() || (err && (err.message === 'Cancelled' ||
        (err.name === 'AbortError' && ed.jobCancelled)));
      if (!cancelled) {
        const msg = (!navigator.onLine) ? 'You appear to be offline'
          : (err && (err.name === 'TimeoutError' || err.name === 'AbortError'))
            ? 'Request timed out — please try again'
            : (err && err.message ? err.message : 'AI error');
        showToast(msg);
      }
    } finally {
      if (myToken === ed._aiRunToken) {
        ed.currentJobId = '';
        ed._aiJobRunning = false;
        ed._aiAbort = null;
      }
    }
  }

  // =========================================================
  // EXPORT & SHARE (CAPACITOR + WEB + CLOUD SYNC)
  // =========================================================
  function _getActiveMobilePreset() {
    const list = Engine.EXPORT_PRESETS || [];
    return list.find((p) => p.id === ed.exportPreset) || { id: 'orig', aspect: null, maxDim: null };
  }

  function _actualMimeAndExt(dataUrl, fallbackMime) {
    if (typeof dataUrl === 'string') {
      if (dataUrl.startsWith('data:image/webp')) return { mime: 'image/webp', ext: 'webp' };
      if (dataUrl.startsWith('data:image/png')) return { mime: 'image/png', ext: 'png' };
      if (dataUrl.startsWith('data:image/jpeg')) return { mime: 'image/jpeg', ext: 'jpg' };
    }
    const m = fallbackMime === 'image/png' ? 'image/png' : (fallbackMime === 'image/webp' ? 'image/webp' : 'image/jpeg');
    return { mime: m, ext: m === 'image/png' ? 'png' : (m === 'image/webp' ? 'webp' : 'jpg') };
  }

  function _mobileFaceAnchorKey() {
    const s = ed.state || {};
    return [
      ed.img ? (ed.img.src || 'img') : '',
      s.rotate90 || 0,
      s.straighten || 0,
      s.flipH ? 1 : 0,
      s.flipV ? 1 : 0,
      s.crop ? [s.crop.x, s.crop.y, s.crop.w, s.crop.h].join(',') : '',
    ].join('|');
  }

  async function _resolveMobileFaceAnchor() {
    if (!ed.faceSafe) return { cx: 0.5, cy: 0.5, detected: false };
    const key = _mobileFaceAnchorKey();
    if (ed._faceAnchorImg === key && ed._faceAnchor) return ed._faceAnchor;
    const anchor = typeof Engine.detectFaceAnchor === 'function'
      ? await Engine.detectFaceAnchor(ed.img, ed.state, { blendOriginal: ed.blendOriginal })
      : { cx: 0.5, cy: 0.32, detected: false };
    ed._faceAnchorImg = key;
    ed._faceAnchor = anchor;
    return anchor;
  }

  function _refreshSharePreview(anchor) {
    if (!ed.img || !$('sharePreviewImg')) return;
    const preset = _getActiveMobilePreset();
    const useAnchor = ed.faceSafe ? (anchor || ed._faceAnchor || { cx: 0.5, cy: 0.32, detected: false }) : { cx: 0.5, cy: 0.5, detected: false };
    const badge = $('mobFaceSafeBadge');
    if (badge) {
      badge.textContent = !ed.faceSafe ? 'Center crop' : (useAnchor.detected ? 'Face centered' : 'Portrait-safe');
    }
    const previewUrl = Engine.exportImage(ed.img, ed.state, {
      maxDim: 640,
      quality: 0.85,
      blendOriginal: ed.blendOriginal,
      aspectRatio: preset.aspect,
      faceAnchor: preset.aspect ? useAnchor : null,
    });
    $('sharePreviewImg').src = previewUrl;
  }

  function openShareSheet() {
    if (!ed.img) return;
    if ($('mobFaceSafeChk')) $('mobFaceSafeChk').checked = !!ed.faceSafe;
    document.querySelectorAll('#mobExpPresets .celora-preset-pill').forEach((b) => {
      const on = b.dataset.preset === ed.exportPreset;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    document.querySelectorAll('#mobBaLayouts .celora-preset-pill').forEach((b) => {
      const on = b.dataset.balayout === ed.baLayout;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    _refreshSharePreview();
    openSheet('shareSheet');
    _resolveMobileFaceAnchor().then((anchor) => {
      if (ed.img) _refreshSharePreview(anchor);
    });
  }


  async function saveBeforeAfterCardToDevice() {
    if (!ed.img) return;
    closeSheet('shareSheet');
    showProgress('Share Card', 'Building Before / After card...', null, { onCancel: null });
    await new Promise((r) => setTimeout(r, 80));
    try {
      const fmtSel = $('mobExpFmt') ? $('mobExpFmt').value : 'image/jpeg';
      const format = fmtSel === 'image/png' ? 'image/png' : (fmtSel === 'image/webp' ? 'image/webp' : 'image/jpeg');
      const showTag = $('mobExpBaTag') ? $('mobExpBaTag').checked : true;
      const anchor = await _resolveMobileFaceAnchor();
      const dataUrl = Engine.exportBeforeAfterCard(ed.img, ed.state, {
        format,
        quality: 0.93,
        maxDim: 1280,
        showTag,
        layout: ed.baLayout || 'side',
        faceAnchor: anchor,
        isPro: isProUser(),
        blendOriginal: ed.blendOriginal,
      });
      const resolved = _actualMimeAndExt(dataUrl, format);
      const fname = 'celora_before_after_' + Date.now() + '.' + resolved.ext;
      const savedVia = await mobSaveBlobToDevice(dataUrlToBlob(dataUrl), fname);
      hideProgress();
      haptic('SUCCESS');
      showToast(savedVia === 'gallery' ? 'Share card saved to Pictures/CeloraPRO'
        : savedVia === 'documents' ? 'Share card saved to app documents (not in gallery)'
        : savedVia === 'share' ? 'Share card ready to share' : 'Before / After Share Card saved');
    } catch (err) {
      hideProgress();
      showToast('Share card export failed');
    }
  }

  async function savePhotoToDevice(opts) {
    if (!ed.img || ed._exporting) return;
    ed._exporting = true;
    const o = opts || {};
    closeSheet('shareSheet');
    showProgress('Save Photo', o.addBorder ? 'Adding border & exporting...' : 'Exporting 1 of 1...', null, { onCancel: null });
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 40)));
    try {
      const fmtSel = $('mobExpFmt') ? $('mobExpFmt').value : (o.png ? 'image/png' : 'image/jpeg');
      const dimSel = $('mobExpDim') ? (parseInt($('mobExpDim').value, 10) || 2048) : 2048;
      const sigTxt = $('mobExpSig') ? ($('mobExpSig').value || '').trim() : '';
      const fmt = o.png ? 'image/png' : fmtSel;
      const preset = _getActiveMobilePreset();
      const anchor = preset.aspect ? await _resolveMobileFaceAnchor() : null;
      let dataUrl = Engine.exportImage(ed.img, ed.state, {
        format: fmt,
        quality: 0.93,
        maxDim: preset.maxDim ? Math.min(dimSel, preset.maxDim) : dimSel,
        addBorder: !!o.addBorder,
        aspectRatio: preset.aspect,
        faceAnchor: anchor,
        blendOriginal: ed.blendOriginal,
      });
      if (sigTxt) {
        const tmp = new Image();
        const loaded = await new Promise((res) => {
          tmp.onload = () => res(true);
          tmp.onerror = () => res(false);
          tmp.src = dataUrl;
        });
        if (loaded && tmp.naturalWidth && tmp.naturalHeight) {
          const sc = document.createElement('canvas');
          sc.width = tmp.naturalWidth; sc.height = tmp.naturalHeight;
          const sg = sc.getContext('2d');
          sg.drawImage(tmp, 0, 0);
          const fs = Math.max(16, Math.round(Math.min(sc.width, sc.height) * 0.024));
          sg.font = '600 ' + fs + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
          sg.textAlign = 'right'; sg.textBaseline = 'bottom';
          sg.shadowColor = 'rgba(0,0,0,0.65)'; sg.shadowBlur = 8;
          sg.fillStyle = 'rgba(255,255,255,0.88)';
          sg.fillText(sigTxt, sc.width - Math.round(fs * 1.1), sc.height - Math.round(fs * 0.9));
          dataUrl = sc.toDataURL(fmt, 0.93);
          sc.width = 0; sc.height = 0;
        }
      }
      showProgress('Save Photo', 'Saving...', null);
      await new Promise((r) => setTimeout(r, 16));

      // Queue local edits list update (defer DOM re-render until after file I/O)
      app.devicePhotos.unshift({
        id: 'edit_' + Date.now(),
        src: dataUrl,
        name: ed.name + (o.addBorder ? ' (Framed)' : ' (Edited)'),
        date: 'Today',
        isEdit: true,
        kind: 'photo',
        badge: 'EDIT',
      });

      // Background sync to CeloraPRO Cloud if signed in (honest failure feedback)
      if (app.token) {
        fetch(app.serverUrl + '/api/creations/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + app.token },
          body: JSON.stringify({ image_data: dataUrl, title: ed.name || 'CeloraPRO Edit' }),
        }).then((r) => {
          if (!r.ok) showToast('Saved locally — cloud sync failed');
        }).catch(() => {
          showToast('Saved locally — cloud sync unavailable');
        });
      }

      const resolved = _actualMimeAndExt(dataUrl, fmt);
      const fname = `CeloraPRO_${Date.now()}.${resolved.ext}`;
      const capFs = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem;
      const capShare = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;

      if (capFs && capFs.writeFile) {
        const base64 = dataUrl.split(',')[1];
        let written = null;
        let savedWhere = '';
        try {
          written = await capFs.writeFile({ path: 'Pictures/CeloraPRO/' + fname, data: base64, directory: 'EXTERNAL_STORAGE', recursive: true });
          savedWhere = 'gallery';
        } catch (_) {
          try {
            written = await capFs.writeFile({ path: fname, data: base64, directory: 'DOCUMENTS' });
            savedWhere = 'documents';
          } catch (__) {
            if (!(o.share && capShare && capShare.share)) throw __;
            written = await capFs.writeFile({ path: fname, data: base64, directory: 'CACHE' });
            savedWhere = 'cache';
          }
        }
        if (o.share && capShare && capShare.share) {
          // Ensure Android FileProvider URI is always backed by <cache-path> when DOCUMENTS fallback was used
          let shareUri = written && written.uri;
          if (savedWhere !== 'cache') {
            try {
              const cached = await capFs.writeFile({ path: fname, data: base64, directory: 'CACHE' });
              if (cached && cached.uri) shareUri = cached.uri;
            } catch (_) {}
          }
          hideProgress();
          setTimeout(() => renderAllLibraries(), 60);
          await capShare.share({ title: 'CeloraPRO Photo', url: shareUri });
          showToast(savedWhere === 'gallery' ? 'Saved to Pictures/CeloraPRO' : 'Ready to share');
          return;
        }
        if (o.share && !(capShare && capShare.share)) {
          hideProgress();
          setTimeout(() => renderAllLibraries(), 60);
          showToast(savedWhere === 'gallery'
            ? 'Saved to Pictures/CeloraPRO — share from your gallery'
            : 'Saved to app documents — share is unavailable here');
          return;
        }
        showProgress('Save Photo', 'Exported 1 of 1', 100);
        setTimeout(() => {
          hideProgress();
          renderAllLibraries();
          showToast(savedWhere === 'gallery' ? 'Saved to Pictures/CeloraPRO' : 'Saved to app documents (not in gallery)');
        }, 350);
        return;
      } else if (o.share && navigator.share) {
        const blob = dataUrlToBlob(dataUrl);
        const f = new File([blob], fname, { type: resolved.mime });
        hideProgress();
        setTimeout(() => renderAllLibraries(), 60);
        await navigator.share({ files: [f], title: 'CeloraPRO Photo' });
        return;
      } else {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = fname;
        a.click();
      }
      showProgress('Save Photo', 'Exported 1 of 1', 100);
      setTimeout(() => { hideProgress(); renderAllLibraries(); showToast('Saved to device'); }, 350);
    } catch (err) {
      hideProgress();
      setTimeout(() => renderAllLibraries(), 60);
      if (err && err.name === 'AbortError') showToast('Share cancelled');
      else showToast('Export failed: ' + (err && err.message ? err.message : 'Unknown error'));
    } finally {
      ed._exporting = false;
    }
  }

  // =========================================================
  // BACKEND SYNC: CLOUD HISTORY, AUTH, AUTO-UPDATER
  // =========================================================

  // =========================================================
  // BATCH 6: SHARE LINKS, WORKSPACE SYNC, PROFILE & SESSIONS
  // =========================================================
  let mobWorkspaceSyncTimer = null;
  let mobWorkspaceSyncInFlight = false;

  function mobAuthHeaders(extra) {
    return Object.assign({}, extra || {}, { Authorization: 'Bearer ' + app.token });
  }

  function scheduleMobWorkspaceSync() {
    if (!app.token) return;
    clearTimeout(mobWorkspaceSyncTimer);
    mobWorkspaceSyncTimer = setTimeout(() => { syncMobWorkspaceToCloud(false); }, 900);
  }

  async function syncMobWorkspaceToCloud(showResult) {
    if (!app.token || mobWorkspaceSyncInFlight) return false;
    mobWorkspaceSyncInFlight = true;
    try {
      const r = await fetch(app.serverUrl + '/api/workspace/sync', {
        method: 'POST',
        headers: mobAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          custom_presets: (app.customPresets || []).slice(0, 50),
          favorite_styles: Array.from(mobFavIds).slice(0, 100),
          preferences: { favorite_profiles: app.favProfiles || [] },
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || 'Sync failed');
      if (showResult) showToast('Presets & favorites synced');
      return true;
    } catch (err) {
      if (showResult) showToast(err.message || 'Could not sync workspace');
      return false;
    } finally {
      mobWorkspaceSyncInFlight = false;
    }
  }

  async function pullMobWorkspaceFromCloud() {
    if (!app.token) return;
    try {
      const r = await fetch(app.serverUrl + '/api/workspace/sync', { headers: mobAuthHeaders() });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) return;
      const seen = new Set((app.customPresets || []).map((p) => String(p.id || p.name || '')));
      (Array.isArray(d.custom_presets) ? d.custom_presets : []).forEach((p) => {
        const key = String((p && (p.id || p.name)) || '');
        if (p && p.name && p.adj && key && !seen.has(key)) {
          app.customPresets.push(p);
          seen.add(key);
        }
      });
      app.customPresets = (app.customPresets || []).slice(0, 50);
      try { localStorage.setItem('celora_custom_presets_v1', JSON.stringify(app.customPresets)); } catch (_) {}
      if (Array.isArray(d.favorite_styles)) {
        d.favorite_styles.forEach((id) => mobFavIds.add(String(id)));
        try { localStorage.setItem(MOB_FAV_KEY, JSON.stringify(Array.from(mobFavIds))); } catch (_) {}
      }
      if (d.preferences && Array.isArray(d.preferences.favorite_profiles)) {
        app.favProfiles = d.preferences.favorite_profiles;
        try { localStorage.setItem('celora_fav_profiles_v1', JSON.stringify(app.favProfiles)); } catch (_) {}
      }
      renderAllLibraries();
      scheduleMobWorkspaceSync();
    } catch (_) {}
  }

  async function shareMobCreation(jobId) {
    if (!app.token) { openAuthScreen('login'); return null; }
    if (!jobId) { showToast('Save this creation to Cloud first'); return null; }
    try {
      const r = await fetch(app.serverUrl + '/api/creations/' + encodeURIComponent(jobId) + '/share', {
        method: 'POST',
        headers: mobAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ expires_hours: 72, allow_download: true }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.share_url) throw new Error(d.error || 'Could not create share link');
      const capShare = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;
      if (capShare && capShare.share) {
        await capShare.share({ title: 'Celora Studio creation', url: d.share_url }).catch(() => {});
      } else if (navigator.share) {
        await navigator.share({ title: 'Celora Studio creation', url: d.share_url }).catch(() => {});
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(d.share_url);
      }
      showToast('Expiring share link ready (72 hours)');
      return d.share_url;
    } catch (err) {
      showToast(err.message || 'Share failed');
      return null;
    }
  }

  async function editMobProfile() {
    if (!app.token || !app.user) { openAuthScreen('login'); return; }
    openPromptSheet({
      title: 'Edit profile',
      fields: [
        { id: 'fullname', label: 'Display name', value: app.user.fullname || '' },
        { id: 'city', label: 'City (optional)', value: app.user.city || '' },
      ],
      confirmLabel: 'Save profile',
      onConfirm: (values) => saveMobProfile(values.fullname || '', values.city || ''),
    });
  }
  async function saveMobProfile(fullname, city) {
    try {
      const r = await fetch(app.serverUrl + '/api/account/profile', {
        method: 'POST',
        headers: mobAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ fullname: fullname.trim(), city: city.trim() }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not update profile');
      if (d.user) {
        app.user = Object.assign({}, app.user, d.user);
        localStorage.setItem('celora_user', JSON.stringify(app.user));
        updateSettingsUI();
      }
      showToast('Profile updated');
    } catch (err) {
      showToast(err.message || 'Could not update profile');
    }
  }

  async function revokeMobOtherDevices() {
    if (!app.token) { openAuthScreen('login'); return; }
    if (!window.confirm('Sign out all other devices? This device stays signed in.')) return;
    try {
      const r = await fetch(app.serverUrl + '/api/account/sessions/revoke-all', {
        method: 'POST',
        headers: mobAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not revoke sessions');
      showToast('Signed out ' + (d.revoked_count || 0) + ' other device session(s)');
    } catch (err) {
      showToast(err.message || 'Could not revoke sessions');
    }
  }

  async function loadCloudHistory(append) {
    if (!app.token) return;
    const offset = append ? (app._cloudOffset || app.cloudItems.length || 0) : 0;
    const cloudGrid = $('cloudPhotoGrid');
    if (!append && cloudGrid && !app.cloudItems.length && !cloudGrid.children.length) {
      cloudGrid.innerHTML = Array.from({ length: 6 }, () => '<div class="celora-skeleton-card" aria-hidden="true"></div>').join('');
    }
    try {
      const r = await dedupMobFetch(app.serverUrl + '/api/history?limit=60&offset=' + offset, {
        headers: { 'Authorization': 'Bearer ' + app.token },
      });
      const d = await r.json();
      if (typeof d.trash_count === 'number' && $('setTrashBadge')) {
        $('setTrashBadge').textContent = d.trash_count + ' ›';
      }
      if (r.ok && d.ok && Array.isArray(d.items)) {
        const mapped = d.items.map((it) => {
          const raw = it.output_url || it.download_url || '';
          const src = raw.startsWith('http') ? raw : (raw ? app.serverUrl + raw : '');
          return {
            id: it.job_id || ('cloud_' + Math.random()),
            jobId: it.job_id || '',
            src,
            name: it.style || 'CeloraPRO Cloud',
            styleId: it.style || '',
            date: it.created_at || '',
            expiresInDays: typeof it.expires_in_days === 'number' ? it.expires_in_days : null,
            isEdit: true,
            kind: (it.media_type === 'video' || it.media_type === 'gif') ? it.media_type : 'ai',
            badge: 'CLOUD',
          };
        }).filter((x) => x.src && x.kind !== 'video' && x.kind !== 'gif' && !isVideoItem(x) && !isGifItem(x));
        const combined = append ? app.cloudItems.concat(mapped) : mapped;
        app.cloudItems = combined.filter((x, i, a) => a.findIndex((y) => y.src === x.src) === i);
        app._cloudOffset = offset + d.items.length;
        app._cloudHasMore = !!(d.pagination && d.pagination.has_more);
        renderAllLibraries();
        const existingMore = $('mobCloudLoadMoreBtn');
        if (existingMore) existingMore.remove();
        if (app._cloudHasMore && cloudGrid && cloudGrid.parentNode) {
          const moreBtn = document.createElement('button');
          moreBtn.id = 'mobCloudLoadMoreBtn';
          moreBtn.type = 'button';
          moreBtn.className = 'celora-load-more-btn';
          moreBtn.textContent = 'Load more creations';
          moreBtn.addEventListener('click', () => { moreBtn.disabled = true; moreBtn.textContent = 'Loading…'; loadCloudHistory(true); });
          cloudGrid.parentNode.insertBefore(moreBtn, cloudGrid.nextSibling);
        }
      }
    } catch (_) {}
  }

  async function loadServerStyles() {
    try {
      const r = await fetch(app.serverUrl + '/api/styles');
      const d = await r.json();
      if (r.ok && d.ok && Array.isArray(d.styles) && d.styles.length) {
        const fallbackImgs = [
          'samples/sample_painted_anime.jpg',
          'samples/sample_stylized_3d.jpg',
          'samples/sample_anime_cinema.jpg',
          'samples/sample_comic.jpg',
          'samples/sample_shinkai.jpg',
          'samples/sample_cel.jpg',
        ];
        app.aiStyles = d.styles.map((s, i) => ({
          id: s.id,
          name: s.title || s.name || s.label || s.id,
          tier: String(s.id).startsWith('cloud_') ? 'Signature' : 'Instant',
          img: fallbackImgs[i % fallbackImgs.length],
        }));
        renderStylesShowcase();
      }
    } catch (_) {}
  }

  // Fix-3 (H12): one clearing path for sign-out, account deletion,
  // expired-session (401) and account switch. Removes the token, the
  // in-memory cloud/device libraries, per-user local stores (presets,
  // favourites, remix meta, copied recipe) and editor drafts, then
  // re-renders so the previous user's creations are never left on
  // screen for the next user. Device-level prefs (mascot, pro-engine
  // toggle, privacy-card dismissal, validated server origin) are kept.
  const MOB_PER_USER_KEYS = [
    'celora_token', 'cs_auth_token', 'celora_user', 'cs_user',
    'celora_custom_presets_v1', 'celora_fav_profiles_v1',
    'celora_fav_ids_v1', 'celora_remix_meta_v1',
    'celora_fav_styles_v1', 'celora_recent_styles_v1',
    'celora_copied_recipe',
  ];
  function clearMobUserState() {
    app.token = '';
    persistToken(''); // #15: also removes the Preferences copy
    app.user = null;
    app.cloudItems = [];
    (app.devicePhotos || []).forEach((it) => {
      if (it && typeof it.src === 'string' && it.src.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(it.src); } catch (_) {}
      }
    });
    app.devicePhotos = [];
    app.customPresets = [];
    app.favProfiles = ['color', 'monochrome'];
    app.copiedSettings = null;
    app.selectedIds = new Set();
    app.selectMode = false;
    app.cloudAlbum = 'All photos';
    try { mobFavIds = new Set(); } catch (_) {}
    MOB_PER_USER_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} });
    try { sessionStorage.clear(); } catch (_) {}
    try {
      Object.keys(localStorage).forEach((k) => {
        if (/^celora_/i.test(k) && k !== 'celora_theme' && k !== 'celora_mascot_tint') localStorage.removeItem(k);
      });
    } catch (_) {}
    app._cloudOffset = 0; app._cloudHasMore = false;
    const moreBtn = $('mobCloudLoadMoreBtn'); if (moreBtn) moreBtn.remove();
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      try { navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_USER_CACHE' }); } catch (_) {}
    }
    if (Engine && Engine.offlineStore && Engine.offlineStore.clearAllDrafts) {
      Engine.offlineStore.clearAllDrafts().catch(() => {});
    }
    clearTimeout(ed._draftTimer);
    ed.jobCancelled = true;
    ed.currentJobId = '';
    ed.activeMedia = null;
    ed.img = null;
    ed.srcUrl = '';
    ed.sourceFile = null;
    ed.name = 'Photo';
    ed.state = Engine.createDefaultState();
    ed.undoStack = [];
    ed.redoStack = [];
    ed.versions = [];
    ed.healUndoStack = [];
    ed.blendOriginal = null;
    ed.remixKey = '';
    if (ed.open) closeEditor();
    closeMediaPlayer();
    hideProgress();
    if ($('mobTrashList')) $('mobTrashList').innerHTML = '';
    if ($('setTrashBadge')) $('setTrashBadge').textContent = '›';
    updateMobSelectBar();
    updateSettingsUI();
    renderAllLibraries();
    renderStylesShowcase();
  }

  async function signOutMob() {
    const token = app.token;
    if (token && ed.currentJobId) await requestServerJobCancel(ed.currentJobId);
    let serverOk = false;
    if (token) {
      try {
        const r = await fetch(app.serverUrl + '/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token },
        });
        serverOk = r.ok;
      } catch (_) {}
    }
    clearMobUserState();
    showToast(serverOk || !token ? 'Signed out' : 'Signed out on this device');
  }

  function attachCrown(hostEl) {
    if (!hostEl) return;
    const old = hostEl.querySelector('.celora-royal-crown');
    if (old) old.remove();
    hostEl.classList.remove('celora-crown-host');
  }

  function updateSettingsUI() {
    $('appVersionTap').textContent = 'v' + APP_VERSION;
    const signedIn = Boolean(app.user);
    const pro = isProUser();
    document.body.classList.toggle('celora-is-pro', pro);

    const wm = $('mobBrandWordmark');
    if (wm) {
      if (!signedIn) wm.innerHTML = 'Celora';
      else if (pro) wm.innerHTML = 'Celora<span class="celora-tier-pro">PRO</span>';
      else wm.innerHTML = 'Celora<span class="celora-tier-free">Free</span>';
    }
    document.title = pro ? 'Celora PRO' : (signedIn ? 'Celora Free' : 'Celora');
    if ($('mobCloudTabLbl')) $('mobCloudTabLbl').textContent = 'Library';

    const usagePill = $('mobUsagePill');
    const usageTxt = $('mobUsagePillTxt');
    if (usagePill && usageTxt) {
      if (!signedIn) {
        usagePill.style.display = 'none';
      } else {
        usagePill.style.display = 'inline-flex';
        usagePill.classList.toggle('is-pro', pro);
        if (pro) {
          usageTxt.textContent = 'Celora PRO';
        } else {
          const lim = Number(app.user.daily_ai_limit || 5);
          const used = Number(app.user.daily_ai_used || 0);
          const left = Math.max(0, lim - used);
          usageTxt.textContent = left + '/' + lim + ' Free AI';
        }
      }
    }

    const proSlot = $('mobProCardSlot');
    if (signedIn) {
      $('settingsUserName').textContent = app.user.fullname || app.user.name || 'Celora Creator';
      $('settingsUserEmail').textContent = app.user.email || '';
      $('settingsPlanBadge').textContent = pro ? 'Celora PRO Active' : 'Celora Free';
      $('settingsPlanBadge').style.color = pro ? '#4A6400' : '#94A3B8';
      $('setSignInOutLbl').textContent = 'Sign Out';
      $('setDeleteAccBtn').style.display = 'flex';
      $('cloudSyncDot').style.background = 'var(--success)';
      if (proSlot) {
        if (pro) {
          const sub = app.user.is_owner ? 'Owner · Lifetime Access' : (app.user.pro_expires_at ? ('Active until ' + app.user.pro_expires_at) : 'Celora PRO Active');
          proSlot.innerHTML = '<div class="celora-pro-lime-card"><div><div class="cpg-title">Celora PRO Active</div><div class="cpg-sub">' + escapeHtml(sub) + '</div></div><span class="cpg-pill">PRO</span></div>';
        } else {
          proSlot.innerHTML = '<button class="celora-free-upgrade-cta" id="mobSettingsUpgradeBtn" type="button"><span>Upgrade to Celora PRO</span><span>→</span></button>';
          const upBtn = $('mobSettingsUpgradeBtn');
          if (upBtn) upBtn.addEventListener('click', () => { closeSheet('settingsSheet'); openProGate('Celora PRO'); });
        }
      }
    } else {
      $('settingsUserName').textContent = 'Guest';
      $('settingsUserEmail').textContent = 'Sign in to sync Cloud Gallery & AI';
      $('settingsPlanBadge').textContent = 'Offline Mode';
      $('settingsPlanBadge').style.color = 'var(--muted)';
      $('setSignInOutLbl').textContent = 'Sign In';
      $('setDeleteAccBtn').style.display = 'none';
      $('cloudSyncDot').style.background = 'var(--muted)';
      if (proSlot) proSlot.innerHTML = '';
    }

    const refCard = $('mobRefCard');
    if (refCard) {
      if (signedIn && !pro) {
        refCard.style.display = 'block';
        if ($('mobRefCodeVal')) $('mobRefCodeVal').textContent = app.user.referral_code || '--------';
        const rc = Number(app.user.referral_count || 0);
        if ($('mobRefCountLbl')) $('mobRefCountLbl').textContent = rc + ' invited';
        if ($('mobRefRedeemWrap')) $('mobRefRedeemWrap').style.display = app.user.referred_by_used ? 'none' : 'block';
      } else {
        refCard.style.display = 'none';
      }
    }

    const peRow = $('setProEngineRow');
    if (peRow) {
      if (pro) {
        peRow.style.display = 'flex';
        const on = getProEngineFlag() === '1';
        peRow.setAttribute('aria-checked', on ? 'true' : 'false');
        if ($('setProEngineSwitch')) $('setProEngineSwitch').classList.toggle('on', on);
        if ($('setProEngineSub')) $('setProEngineSub').textContent = on ? 'Pro engine active' : 'Standard mode';
      } else {
        peRow.style.display = 'none';
      }
    }

    // Mount live animated Studio Mascot in top-left & Settings picker (last 3 Pro-exclusive)
    const savedColor = localStorage.getItem('celora_bot_avatar_color') || null;
    const types = (window.CeloraUI && window.CeloraUI.BOT_TYPES) || ['star', 'droid', 'cloud', 'cat', 'ghost', 'orb'];
    let curType = window.CeloraUI ? window.CeloraUI.getSavedBotType() : types[0];
    if (!pro && types.indexOf(curType) >= 3) {
      curType = types[0];
      if (window.CeloraUI) window.CeloraUI.setSavedBotType(curType);
    }

    const topBtn = $('topMascotBtn');
    if (topBtn) {
      if (!topBtn.querySelector('svg[data-aperture-c="1"]')) {
        topBtn.innerHTML = '<svg data-aperture-c="1" viewBox="0 0 64 64" width="28" height="28" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="display:block;pointer-events:none;">' +
          '<path d="M46 17 A19 19 0 1 0 46 47" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" />' +
          '<g stroke="#CDF22B" stroke-width="3.6" stroke-linecap="round"><path d="M32 19 L39 32" /><path d="M19 27 L32 32" /><path d="M32 45 L25 32" /></g>' +
          '<circle cx="32" cy="32" r="4.2" fill="#CDF22B" /></svg>';
      }
      topBtn.classList.remove('celora-pro-avatar-ring');
      attachCrown(topBtn, false, 'sm');
    }
    const mount = $('settingsMascotMount');
    const picker = $('settingsMascotPicker');
    if (window.CeloraUI && mount && picker) {
      mount.innerHTML = '<div class="bot-slot" style="width:46px;height:46px;pointer-events:none;"></div>';
      window.CeloraUI.mountBot(mount.firstChild, { type: curType, size: 46, color: savedColor });
      mount.classList.toggle('celora-pro-avatar-ring', pro);
      attachCrown(mount, pro, 'lg');
      picker.innerHTML = '';
      types.forEach((t, idx) => {
        const isProMascot = idx >= 3;
        const locked = isProMascot && !pro;
        const b = document.createElement('button');
        b.className = 'mascot-opt' + (t === curType ? ' active' : '') + (locked ? ' celora-mascot-locked' : '') + (isProMascot && pro ? ' celora-mascot-pro-aura' : '');
        b.style.position = 'relative';
        b.innerHTML = '<div class="bot-slot"></div>';
        b.addEventListener('click', () => {
          if (locked) {
            closeSheet('settingsSheet');
            openProGate('Pro Exclusive Mascots');
            return;
          }
          window.CeloraUI.setSavedBotType(t);
          haptic('LIGHT');
          updateSettingsUI();
        });
        picker.appendChild(b);
        window.CeloraUI.mountBot(b.firstChild, { type: t, size: 34, color: t === curType ? savedColor : null });
        if (locked) {
          b.insertAdjacentHTML('beforeend', '<span class="celora-mascot-lock-dot" title="Celora PRO">PRO</span>');
        }
      });
    }
  }

  function isProUser() {
    return Boolean(app.user && (app.user.is_pro || app.user.is_owner));
  }
  function getProEngineFlag() {
    if (!isProUser()) return '0';
    return localStorage.getItem('celora_pro_engine') === '0' ? '0' : '1';
  }


  function mountMobileCardMascot(elId) {
    const el = $(elId);
    if (!el || !window.CeloraUI || !window.CeloraUI.mountBot) return;
    const t = window.CeloraUI.getSavedBotType ? window.CeloraUI.getSavedBotType() : 'star';
    const c = localStorage.getItem('celora_bot_avatar_color') || null;
    el.innerHTML = '';
    window.CeloraUI.mountBot(el, { type: t, size: 28, color: c, interactive: false });
  }

  function openProGate(label) {
    if ($('proGateTitle')) $('proGateTitle').textContent = label || 'CeloraPRO Exclusive';
    if ($('proGateEmail')) $('proGateEmail').value = (app.user && app.user.email) || '';
    if ($('proGateMsg')) $('proGateMsg').textContent = '';
    $('proGateModal').classList.add('open');
    mountMobileCardMascot('proGateMascot');
  }

  async function refreshUserProfile() {
    if (!app.token) return;
    try {
      const r = await fetch(app.serverUrl + '/api/auth/me', { headers: { Authorization: 'Bearer ' + app.token } });
      if (r.status === 401) {
        clearMobUserState();
        openAuthScreen('login');
        return;
      }
      const d = await r.json();
      if (r.ok && d && d.user) {
        app.user = d.user;
        localStorage.setItem('celora_user', JSON.stringify(d.user));
        updateSettingsUI();
        pullMobWorkspaceFromCloud();
      }
    } catch (_) {}
  }

  function openAuthScreen(mode) {
    app.authMode = mode || 'login';
    const isReg = app.authMode === 'register';
    const isForgot = app.authMode === 'forgot';
    $('authName').style.display = isReg ? 'block' : 'none';
    $('authPass').placeholder = isForgot ? 'New password' : 'Password';
    $('authOtpRow').style.display = (isReg || isForgot) ? 'flex' : 'none';
    if ($('authConsentRow')) $('authConsentRow').style.display = isReg ? 'flex' : 'none';
    if ($('authConsent')) $('authConsent').checked = false;
    if ($('authForgotBtn')) $('authForgotBtn').style.display = isForgot ? 'none' : 'inline';
    $('authSubmitBtn').textContent = isReg ? 'Create Account' : (isForgot ? 'Reset Password' : 'Sign In');
    $('authToggleModeBtn').textContent = isReg ? 'Have an account? Sign In' : (isForgot ? 'Back to Sign In' : 'Create account');
    $('authErr').classList.remove('show');
    $('authScreen').classList.add('open');
    mountMobileCardMascot('authCardMascot');
  }

  function compareSemver(a, b) {
    const pa = String(a || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return 1;
      if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    }
    return 0;
  }

  async function checkForUpdates(manual, isRetry) {
    try {
      if (!manual && !isRetry && (Date.now() - app.lastUpdateCheckAt < 300000)) return;
      app.lastUpdateCheckAt = Date.now();
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
      if (manual) showToast('Checking for updates...');
      const qs = manual ? `?fresh=1&t=${Date.now()}` : `?t=${Math.floor(Date.now() / 60000)}`;
      const r = await fetch(app.serverUrl + '/api/app/version' + qs, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
      if (timer) clearTimeout(timer);
      const d = await r.json();
      if (!r.ok || !d || !d.latest_version || d.fallback) {
        if (manual) showToast('Could not reach update server — try again shortly.');
        return;
      }
      if (compareSemver(d.latest_version, APP_VERSION) > 0) {
        if (!manual && sessionStorage.getItem('celora_dismissed_ver') === d.latest_version) return;
        // Fix-3 (C-03): never offer an update whose APK URL is not on
        // the allowlisted release hosts/paths.
        const safeUrl = validateUpdateUrl(d.download_url);
        if (!safeUrl) {
          if (manual) showToast('Update download link could not be verified');
          return;
        }
        d.download_url = safeUrl;
        app.pendingUpdate = d;
        $('updateVerLine').textContent = `v${APP_VERSION}  →  v${d.latest_version}`;
        $('updateNotesBox').textContent = d.release_notes || 'CeloraPRO improvements and bug fixes.';
        closeSheet('settingsSheet');
        openSheet('updateSheet');
      } else if (manual) {
        showToast(`CeloraPRO v${APP_VERSION} is up to date (latest: v${d.latest_version})`);
      }
    } catch (_) {
      if (!manual && !isRetry) setTimeout(() => checkForUpdates(false, true), 14000);
      else if (manual) showToast('Update check failed — check internet');
    }
  }

  // =========================================================
  // WIRE EVENTS
  // =========================================================
  function bindEvents() {
    // Bottom dock tabs
    initSwipeAndDockDrag();
    document.querySelectorAll('.dock-btn').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.action === 'create') {
          haptic('LIGHT');
          if ($('filePhotoInput')) $('filePhotoInput').click();
          return;
        }
        switchTab(b.dataset.tab);
      });
    });
    if ($('homeCreateBtn')) $('homeCreateBtn').addEventListener('click', () => $('filePhotoInput').click());
    const openSamplePortrait = () => {
      haptic('LIGHT');
      openEditorWithSrc('samples/sample_orig.jpg', 'Sample Portrait', null, () => setEditorTier1('ai'));
    };
    if ($('homeTrySampleBtn')) $('homeTrySampleBtn').addEventListener('click', openSamplePortrait);
    if ($('cloudTrySampleBtn')) $('cloudTrySampleBtn').addEventListener('click', openSamplePortrait);
    if ($('mobPrivacyCard')) {
      try {
        if (localStorage.getItem('celora_privacy_card_dismissed_v1') === '1') {
          $('mobPrivacyCard').style.display = 'none';
        }
      } catch (_) {}
      if ($('mobPrivacyDismiss')) {
        $('mobPrivacyDismiss').addEventListener('click', () => {
          $('mobPrivacyCard').style.display = 'none';
          try { localStorage.setItem('celora_privacy_card_dismissed_v1', '1'); } catch (_) {}
        });
      }
    }
    if ($('homeStylesBtn')) $('homeStylesBtn').addEventListener('click', () => switchTab('styles'));

    // Global click to dismiss popovers
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.lg-popover') && !e.target.closest('#topMoreBtn') && !e.target.closest('#fabImportBtn') && !e.target.closest('#edUndoBtn') && !e.target.closest('#edMoreBtn') && !e.target.closest('#cropRatiosBtn') && !e.target.closest('#cropIgBtn')) {
        closeAllPopovers();
      }
    });

    // Close sheet buttons
    document.querySelectorAll('[data-close]').forEach((b) => {
      b.addEventListener('click', () => closeSheet(b.dataset.close));
    });

    // Top bar actions (live animated Studio Mascot!)
    const openSettingsClean = () => {
      openSheet('settingsSheet');
      requestAnimationFrame(() => updateSettingsUI());
    };
    $('topMascotBtn').addEventListener('click', () => {
      const b = $('topMascotBtn');
      b.classList.remove('boing');
      void b.offsetWidth;
      b.classList.add('boing');
      haptic('LIGHT');
      setTimeout(openSettingsClean, 180);
    });
    $('topProBtn').addEventListener('click', openSettingsClean);
    if ($('mascotTintBtn')) {
      $('mascotTintBtn').addEventListener('click', () => {
        if (window.CeloraUI && window.CeloraUI.openBotColorPopover) {
          window.CeloraUI.openBotColorPopover($('mascotTintBtn'), () => updateSettingsUI());
        }
      });
    }
    if ($('closeMediaPlayerBtn')) $('closeMediaPlayerBtn').addEventListener('click', closeMediaPlayer);
    if ($('mediaDownloadBtn')) {
      $('mediaDownloadBtn').addEventListener('click', async () => {
        if (!ed.activeMedia) return;
        const fname = (ed.activeMedia.name || 'CeloraPRO_media').replace(/\.[^.]+$/, '') + (isVideoItem(ed.activeMedia) ? '.mp4' : '.gif');
        showToast('Downloading media...');
        try {
          const blob = String(ed.activeMedia.src).startsWith('data:')
            ? dataUrlToBlob(ed.activeMedia.src)
            : await (await fetch(ed.activeMedia.src)).blob();
          const savedVia = await mobSaveBlobToDevice(blob, fname);
          showToast(savedVia === 'share' ? 'Media ready to share' : 'Media saved');
        } catch (_) {
          showToast('Could not download media');
        }
      });
    }
    if ($('mediaShareBtn')) {
      $('mediaShareBtn').addEventListener('click', async () => {
        if (!ed.activeMedia) return;
        if (ed.activeMedia.jobId) { await shareMobCreation(ed.activeMedia.jobId); return; }
        const src = String(ed.activeMedia.src || '');
        // Fix-2: only claim what actually happened. data:/blob: URLs are
        // not shareable links — share the file or say so honestly.
        try {
          if (/^https?:\/\//i.test(src)) {
            const capShare = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;
            if (capShare && capShare.share) { await capShare.share({ title: 'CeloraPRO', url: src }); return; }
            if (navigator.share) { await navigator.share({ title: 'CeloraPRO', url: src }); return; }
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(src);
              showToast('Link copied');
              return;
            }
            showToast('Sharing is not available here');
            return;
          }
          const blob = src.startsWith('data:') ? dataUrlToBlob(src) : await (await fetch(src)).blob();
          const ext = isVideoItem(ed.activeMedia) ? 'mp4' : (isGifItem(ed.activeMedia) ? 'gif' : 'jpg');
          const fname = 'CeloraPRO_media.' + ext;
          const capFs = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem;
          const capShare = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;
          if (capFs && capFs.writeFile && capShare && capShare.share) {
            const written = await capFs.writeFile({ path: fname, data: await mobBlobToBase64(blob), directory: 'CACHE' });
            await capShare.share({ title: 'CeloraPRO', url: written.uri });
            return;
          }
          if (navigator.share && navigator.canShare) {
            const file = new File([blob], fname, { type: blob.type || 'application/octet-stream' });
            if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'CeloraPRO' }); return; }
          }
          const savedVia = await mobSaveBlobToDevice(blob, fname);
          showToast(savedVia === 'share' ? 'Media ready to share' : 'Saved to device — share it from your gallery/files');
        } catch (err) {
          if (err && err.name === 'AbortError') return; // user dismissed share sheet
          showToast('Could not share media');
        }
      });
    }
    $('topNotifBtn').addEventListener('click', () => openSheet('notifSheet'));
    $('topCloudBtn').addEventListener('click', () => { loadCloudHistory(); showToast('Syncing CeloraPRO Cloud...'); });
    $('topMoreBtn').addEventListener('click', (e) => { e.stopPropagation(); togglePopover('topMorePop'); });

    // Top "..." popover
    $('popSelectBtn').addEventListener('click', () => {
      app.selectMode = !app.selectMode;
      app.selectedIds.clear();
      closeAllPopovers();
      renderAllLibraries();
    });
    $('popSquareGridBtn').addEventListener('click', () => {
      app.gridMode = 'square';
      $('popSquareGridBtn').classList.add('active');
      $('popSquareGridBtn').setAttribute('aria-pressed', 'true');
      $('popJustifiedGridBtn').classList.remove('active');
      $('popJustifiedGridBtn').setAttribute('aria-pressed', 'false');
      closeAllPopovers();
      renderAllLibraries();
    });
    $('popJustifiedGridBtn').addEventListener('click', () => {
      app.gridMode = 'justified';
      $('popJustifiedGridBtn').classList.add('active');
      $('popJustifiedGridBtn').setAttribute('aria-pressed', 'true');
      $('popSquareGridBtn').classList.remove('active');
      $('popSquareGridBtn').setAttribute('aria-pressed', 'false');
      closeAllPopovers();
      renderAllLibraries();
    });
    $('popOpenSettingsBtn').addEventListener('click', () => { closeAllPopovers(); openSettingsClean(); });

    // FAB Import / Camera
    $('fabImportBtn').addEventListener('click', (e) => { e.stopPropagation(); togglePopover('fabAddPop'); });
    $('fabCameraBtn').addEventListener('click', () => $('fileCameraInput').click());
    $('popImportDeviceBtn').addEventListener('click', () => { closeAllPopovers(); $('filePhotoInput').click(); });
    $('popImportFilesBtn').addEventListener('click', () => { closeAllPopovers(); $('filePhotoInput').click(); });
    $('popImportCameraBtn').addEventListener('click', () => { closeAllPopovers(); $('fileCameraInput').click(); });

    if ($('cloudEmptySelectBtn')) $('cloudEmptySelectBtn').addEventListener('click', () => { if ($('filePhotoInput')) $('filePhotoInput').click(); });
  $('filePhotoInput').addEventListener('change', (e) => { if (e.target.files[0]) handleImportedFile(e.target.files[0]); e.target.value = ''; });
    $('fileCameraInput').addEventListener('change', (e) => { if (e.target.files[0]) handleImportedFile(e.target.files[0]); e.target.value = ''; });

    // Albums modal
    // Fix-4: Device Album/Filter/Sort were dead controls — wire cycles with toast.
    if ($('deviceAlbumBtn')) $('deviceAlbumBtn').addEventListener('click', () => { const opts=['Recents','Edits','Imports']; app.deviceAlbum=opts[(opts.indexOf(app.deviceAlbum)+1)%opts.length]; haptic('LIGHT'); renderAllLibraries(); showToast('Album: '+app.deviceAlbum); });
    if ($('deviceFilterBtn')) $('deviceFilterBtn').addEventListener('click', () => { const opts=['all','photos','favorites']; app.deviceFilter=opts[(opts.indexOf(app.deviceFilter)+1)%opts.length]; haptic('LIGHT'); renderAllLibraries(); showToast('Filter: '+app.deviceFilter); });
    if ($('deviceSortBtn')) $('deviceSortBtn').addEventListener('click', () => { const opts=['newest','oldest','name']; app.deviceSort=opts[(opts.indexOf(app.deviceSort)+1)%opts.length]; haptic('LIGHT'); renderAllLibraries(); showToast('Sort: '+app.deviceSort); });
    $('cloudAlbumBtn').addEventListener('click', () => {
      const mount = $('albumsListMount');
      mount.innerHTML = '';
      const allCount = app.cloudItems.length + app.devicePhotos.filter((p) => p.isEdit).length;
      [
        ['All photos', allCount],
        ['Your edits', app.devicePhotos.filter((p) => p.isEdit).length],
        ['AI Stylized', app.cloudItems.filter((i) => i.kind === 'ai').length],
        ['Imports', app.devicePhotos.length],
      ].forEach(([name, cnt]) => {
        const row = document.createElement('button');
        row.className = 'set-row';
        row.innerHTML = `<span>${escapeHtml(name)}</span><span style="color:var(--muted)">${cnt}</span>`;
        row.addEventListener('click', () => {
          app.cloudAlbum = name;
          closeSheet('albumsSheet');
          renderAllLibraries();
        });
        mount.appendChild(row);
      });
      openSheet('albumsSheet');
    });
    $('cloudRefreshBtn').addEventListener('click', () => { loadCloudHistory(); showToast('Refreshed CeloraPRO Cloud'); });

    // Styles filter chips
    $('stylesFilterChips').addEventListener('click', (e) => {
      const btn = e.target.closest('.chip-btn');
      if (!btn) return;
      app.stylesFilter = btn.dataset.cat;
      $('stylesFilterChips').querySelectorAll('.chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderStylesShowcase();
    });

    // Editor Top Controls
    $('edBackBtn').addEventListener('click', closeEditor);
    $('edUndoBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const vList = $('popVersionsList');
      vList.innerHTML = '';
      ed.versions.slice(-4).forEach((v) => {
        const b = document.createElement('button');
        b.className = 'pop-item';
        b.innerHTML = `<span style="font-size:13px;color:var(--muted)">↺ ${escapeHtml(v.label)}</span>`;
        b.addEventListener('click', () => {
          pushUndo();
          ed.state = Engine.cloneState(v.state);
          scheduleRender();
          renderEditorDrawer();
          closeAllPopovers();
          showToast(`Restored "${v.label}"`);
        });
        vList.appendChild(b);
      });
      togglePopover('edUndoPop');
    });
    $('popUndoStepBtn').addEventListener('click', () => { closeAllPopovers(); doUndo(); });
    $('popRedoStepBtn').addEventListener('click', () => { closeAllPopovers(); doRedo(); });
    $('popResetEditsBtn').addEventListener('click', () => {
      closeAllPopovers();
      pushUndo();
      ed.state = Engine.createDefaultState();
      clearTimeout(ed._draftTimer);
      if (Engine && Engine.offlineStore) Engine.offlineStore.deleteDraft(mobDraftKey()).catch(() => {});
      scheduleRender();
      renderEditorDrawer();
      showToast('Reset all adjustments');
    });
    $('popSaveVersionBtn').addEventListener('click', () => {
      closeAllPopovers();
      const defLabel = 'Version ' + (ed.versions ? ed.versions.length : 1);
      openPromptSheet({
        title: 'Save Named Version',
        sub: 'Snapshot your current edit so you can return to it anytime.',
        fields: [{ id: 'name', label: 'Version name', value: defLabel, placeholder: 'e.g. Warm Film' }],
        confirmLabel: 'Save Version',
        onConfirm: (vals) => {
          const label = (vals.name || defLabel).trim() || defLabel;
          _recordMobVersion(label, false);
          showToast('Saved "' + label + '"');
        }
      });
    });

    $('edShareBtn').addEventListener('click', openShareSheet);
    $('edSaveBtn').addEventListener('click', () => savePhotoToDevice({}));
    $('edMoreBtn').addEventListener('click', (e) => { e.stopPropagation(); togglePopover('edMorePop'); });

    $('popCopySettingsBtn').addEventListener('click', () => {
      closeAllPopovers();
      openMobCopySettingsModal();
    });
    $('popPasteSettingsBtn').addEventListener('click', () => {
      closeAllPopovers();
      if (!app.copiedSettings) {
        try { app.copiedSettings = JSON.parse(localStorage.getItem('celora_copied_recipe') || 'null'); } catch (_) {}
      }
      if (!app.copiedSettings) { showToast('No copied settings yet'); return; }
      pushUndo();
      ed.state = Engine.applyCategoryPatch(ed.state, app.copiedSettings);
      scheduleRender();
      renderEditorDrawer();
      showToast(app.copiedSettings.__celoraCopyPatch ? ('Pasted ' + app.copiedSettings.categories.length + ' category group(s)') : 'Pasted settings');
    });
    $('popCreatePresetBtn').addEventListener('click', () => {
      closeAllPopovers();
      const name = 'My Preset ' + (app.customPresets.length + 1);
      app.customPresets.unshift({ id: 'usr_' + Date.now(), name, adj: Engine.slimPresetAdj(ed.state) }); // Fix-2: no crop/masks/LUT in presets
      try { localStorage.setItem('celora_custom_presets_v1', JSON.stringify(app.customPresets)); } catch (_) {}
      scheduleMobWorkspaceSync();
      showToast(`Saved "${name}" to Presets → Yours`);
    });
    $('popSplitWipeBtn').addEventListener('click', () => {
      ed.splitWipe = !ed.splitWipe;
      $('popSplitWipeBtn').classList.toggle('active', ed.splitWipe);
      closeAllPopovers();
      scheduleRender();
      showToast(ed.splitWipe ? 'Drag divider to compare Before / After' : 'Split compare off');
    });
    $('popHistogramBtn').addEventListener('click', () => {
      ed.showHistogram = !ed.showHistogram;
      $('popHistogramBtn').classList.toggle('active', ed.showHistogram);
      $('edHistogram').classList.toggle('show', ed.showHistogram);
      closeAllPopovers();
      if (ed.showHistogram) drawHistogram();
    });
    $('popResetZoomBtn').addEventListener('click', () => {
      ed.zoom = 1; ed.panX = 0; ed.panY = 0;
      applyCanvasTransform();
      closeAllPopovers();
    });

    // Draggable Split Wipe Handle (measured strictly against the fitted photo box, works when zoomed/panned)
    const wipeLine = $('splitWipeLine');
    if (wipeLine) {
      let wiping = false;
      wipeLine.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        wiping = true;
        try { wipeLine.setPointerCapture(e.pointerId); } catch (_) {}
      });
      wipeLine.addEventListener('pointermove', (e) => {
        if (!wiping) return;
        e.preventDefault();
        const wrap = $('edCanvasWrap') || $('editorCanvas');
        if (!wrap) return;
        const r = wrap.getBoundingClientRect();
        if (!r.width) return;
        ed.splitRatio = Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width));
        updateSplitWipeUI();
      });
      wipeLine.addEventListener('pointerup', () => { wiping = false; });
      wipeLine.addEventListener('pointercancel', () => { wiping = false; });
    }
    window.addEventListener('resize', () => {
      if (ed.open) {
        fitMobileCanvasWrap();
        if (ed.tier1 === 'crop') positionCropFrame();
      }
    });

    // Editor Tier 1 & Tier 2
    bindCropFrameDrag();
    bindPromptSheet();
    document.querySelectorAll('.t1-btn').forEach((b) => b.addEventListener('click', () => setEditorTier1(b.dataset.t1)));
    document.querySelectorAll('.t2-btn').forEach((b) => b.addEventListener('click', () => setEditorTier2(b.dataset.t2)));

    // Modal Confirm Bar (Cancel / Apply)
    // Fix-2 (A2): Apply pushes the PRE-modal snapshot so the first Undo
    // actually reverts; Cancel restores it and clears stale redo/snapshot.
    window.__celoraCancelConfirm = () => {
      if (ed.snapshotBeforeModal) ed.state = Engine.cloneState(ed.snapshotBeforeModal);
      ed.snapshotBeforeModal = null;
      ed.redoStack = [];
      ed.subModal = null;
      ed.cropAspect = null;
      $('cropOverlay').classList.remove('show');
      setEditorTier1('edit');
      scheduleRender(true);
    };
    $('edConfirmCancel').addEventListener('click', () => window.__celoraCancelConfirm());
    $('edConfirmOk').addEventListener('click', () => {
      pushUndoSnapshot(ed.snapshotBeforeModal);
      ed.snapshotBeforeModal = null;
      ed.subModal = null;
      ed.cropAspect = null;
      $('cropOverlay').classList.remove('show');
      setEditorTier1('edit');
      scheduleRender(true);
    });

    // Canvas interactions: Pinch-to-Zoom (4x), Pan, Double-tap Zoom Reset, Eyedropper & Long-press Before/After
    const cv = $('editorCanvas');
    let holdTimer = 0;
    let showingBefore = false;
    let lastCanvasTap = 0;
    const activePtrs = new Map();
    let pinchStartDist = 0, pinchStartZoom = 1;
    let pinchMidX = 0, pinchMidY = 0;
    let panStartX = 0, panStartY = 0, panOrigX = 0, panOrigY = 0;
    // Batch C+ guardrail: no press-and-hold compare while a brush /
    // inpaint / crop tool owns the canvas.
    const brushModeActive = () =>
      ed.tier1 === 'masking' || ed.tier1 === 'remove' ||
      ed.tier1 === 'crop' || ed.wbEyedropper;

    const endBeforeHold = () => {
      clearTimeout(holdTimer);
      if (showingBefore) {
        showingBefore = false;
        $('scrubPill').classList.remove('show');
        scheduleRender(false);
      }
    };

    const clampPan = () => {
      if (ed.zoom <= 1.02) { ed.panX = 0; ed.panY = 0; return; }
      const stage = $('edStage');
      const r = cv.getBoundingClientRect();
      const sr = stage ? stage.getBoundingClientRect() : r;
      const maxX = Math.max(0, (r.width - sr.width) / 2) + 60;
      const maxY = Math.max(0, (r.height - sr.height) / 2) + 60;
      ed.panX = Math.max(-maxX, Math.min(maxX, ed.panX));
      ed.panY = Math.max(-maxY, Math.min(maxY, ed.panY));
    };
    window.__celoraClampPan = clampPan;
    cv.addEventListener('pointerdown', (e) => {
      // Fix-2 (A8/C-05): brush/crop tools own the canvas — painting must
      // never pan, pinch-zoom, double-tap-zoom or arm press-and-hold.
      // (Paint handler is registered later on the same element, so
      // stopPropagation there could never stop this listener.)
      if (ed.tier1 === 'masking' || ed.tier1 === 'remove' || ed.tier1 === 'crop') {
        clearTimeout(holdTimer);
        return;
      }
      if (ed.wbEyedropper) {
        const r = cv.getBoundingClientRect();
        const nx = (e.clientX - r.left) / r.width;
        const ny = (e.clientY - r.top) / r.height;
        pushUndo();
        const wb = Engine.computeWhiteBalanceFromPoint(cv, nx, ny);
        Object.assign(ed.state, wb);
        ed.wbEyedropper = false;
        $('wbLoupe').classList.remove('show');
        scheduleRender();
        renderEditorDrawer();
        showToast('White balance sampled');
        return;
      }
      activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      if (activePtrs.size === 2) {
        // 2nd finger = pinch: cancel any press-and-hold immediately.
        endBeforeHold();
        const pts = Array.from(activePtrs.values());
        pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        pinchStartZoom = ed.zoom;
        pinchMidX = (pts[0].x + pts[1].x) / 2;
        pinchMidY = (pts[0].y + pts[1].y) / 2;
        return;
      }
      if (activePtrs.size === 1) {
        panStartX = e.clientX; panStartY = e.clientY;
        panOrigX = ed.panX; panOrigY = ed.panY;
        const now = Date.now();
        if (now - lastCanvasTap < 280) {
          // Double-tap zoom toggle; kill any pending hold first.
          clearTimeout(holdTimer);
          lastCanvasTap = 0;
          ed.zoom = ed.zoom > 1.05 ? 1 : 2.2;
          if (ed.zoom === 1) { ed.panX = 0; ed.panY = 0; }
          haptic('LIGHT');
          applyCanvasTransform();
          return;
        }
        lastCanvasTap = now;
        // Press-and-hold peek: 1 finger, still ~250ms, <8px movement
        // (movement cancels in pointermove below). Works zoomed too;
        // pan only starts once movement passes the 8px threshold.
        if (!ed.splitWipe && !brushModeActive()) {
          holdTimer = setTimeout(() => {
            if (activePtrs.size !== 1 || brushModeActive()) return;
            showingBefore = true;
            $('scrubPill').textContent = 'Before';
            $('scrubPill').classList.add('show');
            scheduleRender(false, true);
          }, 250);
        }
      }
    });

    cv.addEventListener('pointermove', (e) => {
      if (brushModeActive()) return;
      if (!activePtrs.has(e.pointerId)) return;
      activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePtrs.size === 2) {
        const pts = Array.from(activePtrs.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        ed.zoom = Math.max(1, Math.min(4, pinchStartZoom * (dist / pinchStartDist)));
        // Pan follows the pinch midpoint so zooming feels anchored.
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        if (ed.zoom > 1.02) {
          ed.panX += midX - pinchMidX;
          ed.panY += midY - pinchMidY;
        }
        pinchMidX = midX; pinchMidY = midY;
        if (ed.zoom <= 1.02) { ed.zoom = 1; ed.panX = 0; ed.panY = 0; }
        clampPan();
        applyCanvasTransform();
        return;
      }
      if (activePtrs.size === 1) {
        const dx = e.clientX - panStartX, dy = e.clientY - panStartY;
        // >8px movement cancels press-and-hold, even if already peeking.
        if (Math.hypot(dx, dy) > 8) endBeforeHold();
        if (ed.zoom > 1.05) {
          ed.panX = panOrigX + dx;
          ed.panY = panOrigY + dy;
          clampPan();
          applyCanvasTransform();
        }
      }
    });

    const onPtrEnd = (e) => {
      activePtrs.delete(e.pointerId);
      // Fix-2 (C-05): re-seed pan origin for the remaining pinch finger
      // so lifting one finger does not make the photo jump.
      if (activePtrs.size === 1) {
        const remaining = Array.from(activePtrs.values())[0];
        panStartX = remaining.x; panStartY = remaining.y;
        panOrigX = ed.panX; panOrigY = ed.panY;
      }
      endBeforeHold();
    };
    cv.addEventListener('pointerup', onPtrEnd);
    cv.addEventListener('pointercancel', onPtrEnd);
    cv.addEventListener('pointerleave', onPtrEnd);
    window.addEventListener('touchend', endBeforeHold, { passive: true });
    window.addEventListener('touchcancel', endBeforeHold, { passive: true });

    // Share Sheet actions
    $('shareNativeBtn').addEventListener('click', () => savePhotoToDevice({ share: true }));
    $('shareBorderBtn').addEventListener('click', () => savePhotoToDevice({ addBorder: true, share: true }));
    $('sharePngBtn').addEventListener('click', () => savePhotoToDevice({ png: true }));
    $('shareSaveDeviceBtn').addEventListener('click', () => savePhotoToDevice({}));
    $('shareSaveCloudBtn').addEventListener('click', () => {
      if (!app.token) { showToast('Sign in to sync Cloud'); openAuthScreen('login'); return; }
      savePhotoToDevice({});
    });
    $('shareWithBorderRow').addEventListener('click', () => savePhotoToDevice({ addBorder: true }));
    document.querySelectorAll('#mobExpPresets .celora-preset-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        ed.exportPreset = btn.dataset.preset || 'orig';
        document.querySelectorAll('#mobExpPresets .celora-preset-pill').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        haptic('LIGHT');
        _refreshSharePreview();
      });
    });
    if ($('mobFaceSafeChk')) {
      $('mobFaceSafeChk').addEventListener('change', (e) => {
        ed.faceSafe = !!e.target.checked;
        haptic('LIGHT');
        _resolveMobileFaceAnchor().then((anchor) => _refreshSharePreview(anchor));
      });
    }
    document.querySelectorAll('#mobBaLayouts .celora-preset-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        ed.baLayout = btn.dataset.balayout || 'side';
        document.querySelectorAll('#mobBaLayouts .celora-preset-pill').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        haptic('LIGHT');
      });
    });
    if ($('shareBeforeAfterRow')) {
      $('shareBeforeAfterRow').addEventListener('click', () => saveBeforeAfterCardToDevice());
    document.querySelectorAll('#mobCloudFilterBar .celora-filter-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.cloudMediaFilter = btn.dataset.mf || 'all';
        document.querySelectorAll('#mobCloudFilterBar .celora-filter-chip').forEach((b) => b.classList.toggle('active', b === btn));
        haptic('LIGHT');
        renderAllLibraries();
      });
    });
        if ($('mobSelectCancelBtn')) $('mobSelectCancelBtn').addEventListener('click', exitMobSelectMode);
    if ($('mobSelectAllBtn')) {
      $('mobSelectAllBtn').addEventListener('click', () => {
        const pool = app.activeTab === 'device' ? app.devicePhotos : getFilteredCloudItems();
        if (app.selectedIds.size >= pool.length && pool.length > 0) app.selectedIds.clear();
        else pool.forEach((it) => app.selectedIds.add(it.id));
        haptic('LIGHT');
        updateMobSelectBar();
        renderAllLibraries();
      });
    }
    if ($('mobSaveSelectedBtn')) {
      $('mobSaveSelectedBtn').addEventListener('click', () => { executeMobBatchSave(); });
    if ($('mobZipSelectedBtn')) $('mobZipSelectedBtn').addEventListener('click', () => { executeMobBatchZip(); });
    }
    if ($('mobPasteSelectedBtn')) {
      $('mobPasteSelectedBtn').addEventListener('click', () => { executeMobBatchPaste(); });
    }
    if ($('mobCollageSelectedBtn')) {
      $('mobCollageSelectedBtn').addEventListener('click', () => { executeMobCollage(); });
    }
    if ($('mobDeleteSelectedBtn')) {
      $('mobDeleteSelectedBtn').addEventListener('click', () => {
        if (!app.selectedIds.size) return;
        const n = app.selectedIds.size;
        if ($('mobDelConfirmText')) $('mobDelConfirmText').textContent = 'Permanently delete ' + n + (n === 1 ? ' selected item' : ' selected items') + ' from your private Cloud storage?';
        if ($('mobDeleteConfirmModal')) $('mobDeleteConfirmModal').classList.add('open');
      });
    }
    if ($('mobDelCancelBtn')) $('mobDelCancelBtn').addEventListener('click', () => $('mobDeleteConfirmModal').classList.remove('open'));
    if ($('mobDelConfirmBtn')) {
      $('mobDelConfirmBtn').addEventListener('click', async () => {
        $('mobDeleteConfirmModal').classList.remove('open');
        await executeMobBatchDelete();
      });
    }
    if ($('mobCopyRefBtn')) {
      $('mobCopyRefBtn').addEventListener('click', () => {
        const code = (app.user && app.user.referral_code) || '';
        const link = 'https://celorastudio.qd.je/?ref=' + code;
        const showRefSheet = () => openPromptSheet({
          title: 'Invite link',
          sub: code ? ('Your referral code: ' + code) : 'Sign in to get your referral code.',
          fields: [{ id: 'link', label: 'Invite link', value: link, readonly: true }],
          confirmLabel: 'Done', copyValue: link, copyToast: 'Invite link copied!',
        });
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(link).then(() => showToast('Invite link copied!')).catch(showRefSheet);
        } else {
          showRefSheet();
        }
        haptic('LIGHT');
      });
    }
    if ($('mobRefRedeemBtn')) {
      $('mobRefRedeemBtn').addEventListener('click', async () => {
        const code = ($('mobRefRedeemInput').value || '').trim().toUpperCase();
        const msg = $('mobRefRedeemMsg');
        if (!code) { msg.style.color = '#F87171'; msg.textContent = 'Enter a code first.'; return; }
        msg.style.color = 'var(--muted)'; msg.textContent = 'Redeeming...';
        try {
          const r = await fetch(app.serverUrl + '/api/referral/redeem', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + app.token },
            body: JSON.stringify({ code }),
          });
          const d = await r.json();
          if (!r.ok || !d.ok) {
            msg.style.color = '#F87171';
            msg.textContent = d.error || 'Could not redeem code.';
            return;
          }
          msg.style.color = '#4ADE80';
          msg.textContent = d.message || '+3 days of Celora PRO unlocked!';
          if (d.user) {
            app.user = d.user;
            try { localStorage.setItem('celora_user', JSON.stringify(d.user)); } catch (_) {}
          }
          updateSettingsUI();
          haptic('SUCCESS');
          showToast('Celora PRO unlocked!');
        } catch (_) {
          msg.style.color = '#F87171';
          msg.textContent = 'Network error — try again.';
        }
      });
    }
    }
    if ($('mobUsagePill')) {
      $('mobUsagePill').addEventListener('click', () => {
        if (isProUser()) openSettingsClean();
        else openProGate('Celora PRO');
      });
    }

    // Progress Cancel — Fix-3 (H13): AI jobs are cancelled on the
    // server; non-cancellable progress (save/batch) is not hidden
    // invisibly while it keeps running.
    $('progCancelBtn').addEventListener('click', () => { requestProgressCancel(); });

    // Settings Actions
    window.addEventListener('offline', () => showToast('Offline — local editing still works'));
    window.addEventListener('online', () => showToast('Back online'));
    $('setCheckUpdateBtn').addEventListener('click', () => { showToast('Checking for updates...'); checkForUpdates(true); });
    $('setAboutBtn').addEventListener('click', () => showToast(`CeloraPRO v${APP_VERSION} · celorastudio.qd.je`));
    $('setProBtn').addEventListener('click', () => showToast('Celora PRO: AI Photo Styles + Cloud Gallery'));
    $('setCloudBtn').addEventListener('click', () => { loadCloudHistory(); showToast('Cloud Gallery synced'); });
    $('setSignInOutBtn').addEventListener('click', () => {
      if (app.token) {
        signOutMob();
      } else {
        closeSheet('settingsSheet');
        openAuthScreen('login');
      }
    });
    // Typed-Confirmation Delete Account Modal (Data-Loss Control #10)
    $('setDeleteAccBtn').addEventListener('click', () => {
      if (!app.token) return;
      closeSheet('settingsSheet');
      const inp = $('mobDelAccInput');
      const btn = $('mobDelAccConfirmBtn');
      if (inp) inp.value = '';
      if (btn) { btn.disabled = true; btn.style.opacity = '0.45'; }
      if ($('mobDeleteAccModal')) $('mobDeleteAccModal').classList.add('open');
    });
    if ($('mobDelAccInput') && $('mobDelAccConfirmBtn')) {
      $('mobDelAccInput').addEventListener('input', () => {
        const ok = $('mobDelAccInput').value.trim().toUpperCase() === 'DELETE';
        $('mobDelAccConfirmBtn').disabled = !ok;
        $('mobDelAccConfirmBtn').style.opacity = ok ? '1' : '0.45';
      });
    }
    if ($('mobDelAccCancelBtn')) {
      $('mobDelAccCancelBtn').addEventListener('click', () => {
        if ($('mobDeleteAccModal')) $('mobDeleteAccModal').classList.remove('open');
      });
    }
    if ($('mobDelAccConfirmBtn')) {
      $('mobDelAccConfirmBtn').addEventListener('click', async () => {
        if (!app.token || !$('mobDelAccInput') || $('mobDelAccInput').value.trim().toUpperCase() !== 'DELETE') return;
        $('mobDelAccConfirmBtn').disabled = true;
        try {
          const sendDelete = (extra) => fetch(app.serverUrl + '/api/auth/delete-account', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + app.token, 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign({ confirm_text: 'DELETE' }, extra || {})),
          });
          let r = await sendDelete({});
          if (r.status === 403) {
            const first = await r.clone().json().catch(() => ({}));
            if (first.code === 'otp_required') {
              await fetch(app.serverUrl + '/api/auth/send-otp', {
                method: 'POST',
                headers: { 'Authorization': 'Bearer ' + app.token, 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: app.user.email, purpose: 'delete_account' }),
              });
              const vals = await askPromptSheet({
                title: 'Confirm account deletion',
                sub: 'Enter the 6-digit code sent to your email.',
                fields: [{ id: 'otp', label: 'Email code', placeholder: '6-digit code' }],
                confirmLabel: 'Delete permanently',
              });
              if (!vals || !vals.otp) { $('mobDelAccConfirmBtn').disabled = false; return; }
              r = await sendDelete({ otp_code: vals.otp.trim() });
            } else {
              const vals = await askPromptSheet({
                title: 'Confirm account deletion',
                sub: 'Enter your current Celora password.',
                fields: [{ id: 'password', label: 'Password', type: 'password' }],
                confirmLabel: 'Delete permanently',
              });
              if (!vals || !vals.password) { $('mobDelAccConfirmBtn').disabled = false; return; }
              r = await sendDelete({ password: vals.password });
            }
          }
          if (!r.ok) {
            const errData = await r.json().catch(() => ({}));
            showToast(errData.error || 'Could not delete account');
            $('mobDelAccConfirmBtn').disabled = false;
            return;
          }
          if (r.ok) {
            if ($('mobDeleteAccModal')) $('mobDeleteAccModal').classList.remove('open');
            clearMobUserState();
            showToast('Account deleted permanently');
            openAuthScreen('login');
          }
        } catch (_) {
          showToast('Could not delete account');
          $('mobDelAccConfirmBtn').disabled = false;
        }
      });
    }

    if ($('setEditProfileBtn')) $('setEditProfileBtn').addEventListener('click', editMobProfile);
    if ($('setWorkspaceSyncBtn')) $('setWorkspaceSyncBtn').addEventListener('click', async () => {
      if (!app.token) { openAuthScreen('login'); return; }
      await pullMobWorkspaceFromCloud();
      await syncMobWorkspaceToCloud(true);
    });
    if ($('setRevokeDevicesBtn')) $('setRevokeDevicesBtn').addEventListener('click', revokeMobOtherDevices);
    if ($('shareLinkBtn')) $('shareLinkBtn').addEventListener('click', async () => {
      const item = ed.activeMedia || app.cloudItems.find((it) => it.src === ed.srcUrl);
      if (item && item.jobId) await shareMobCreation(item.jobId);
      else showToast('Save this creation to Cloud first');
    });

    // Download My Data (ZIP) — Launch Checklist #13
    if ($('setExportDataBtn')) {
      $('setExportDataBtn').addEventListener('click', async () => {
        if (!app.token) { showToast('Sign in to export your data'); return; }
        showToast('Exporting account data...');
        try {
          const r = await fetch(app.serverUrl + '/api/account/export?format=zip', {
            headers: { 'Authorization': 'Bearer ' + app.token },
          });
          if (!r.ok) throw new Error('Export failed');
          const blob = await r.blob();
          const savedVia = await mobSaveBlobToDevice(blob, 'celora-account-export.zip', { documents: true });
          showToast(savedVia === 'share' ? 'Account export ready to share' : 'Saved celora-account-export.zip');
        } catch (_) { showToast('Could not export account data'); }
      });
    }

    // Open-Source Licenses Modal — Launch Checklist #34
    if ($('setNoticesBtn')) {
      $('setNoticesBtn').addEventListener('click', () => {
        closeSheet('settingsSheet');
        if ($('mobNoticesModal')) $('mobNoticesModal').classList.add('open');
      });
    }
    if ($('mobNoticesCloseBtn')) {
      $('mobNoticesCloseBtn').addEventListener('click', () => {
        if ($('mobNoticesModal')) $('mobNoticesModal').classList.remove('open');
      });
    }

    // Soft-Delete Cloud Trash & Restore — Data-Loss Control #11
    async function renderMobTrash() {
      const listEl = $('mobTrashList');
      if (!listEl || !app.token) return;
      listEl.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12px;text-align:center;">Loading Trash...</div>';
      try {
        const r = await fetch(app.serverUrl + '/api/creations/trash', {
          headers: { 'Authorization': 'Bearer ' + app.token },
        });
        const d = await r.json();
        const items = (d && d.items) || [];
        if ($('setTrashBadge')) $('setTrashBadge').textContent = items.length + ' ›';
        if (!items.length) {
          listEl.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12.5px;padding:16px 0;text-align:center;">Trash is empty.</div>';
          return;
        }
        listEl.innerHTML = '';
        items.forEach((it) => {
          const raw = it.output_url || '';
          const src = raw.startsWith('http') ? raw : (raw ? app.serverUrl + raw : '');
          const card = document.createElement('div');
          card.style.cssText = 'border:1px solid rgba(255,255,255,0.1);border-radius:10px;overflow:hidden;background:rgba(255,255,255,0.03);';
          card.innerHTML = `
            <img src="${escapeHtml(safeMediaUrl(src))}" alt="${escapeHtml(it.style || 'Trashed item')}" loading="lazy" style="width:100%;aspect-ratio:1/1;object-fit:cover;" />
            <div style="padding:6px;display:flex;flex-direction:column;gap:4px;">
              <span style="font-size:10.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(it.expires_in_days)}d left</span>
              <button type="button" class="ed-chip-btn" style="padding:4px 6px;font-size:11px;width:100%;">Restore</button>
            </div>`;
          card.querySelector('button').addEventListener('click', async () => {
            try {
              const rr = await fetch(app.serverUrl + '/api/creations/' + encodeURIComponent(it.job_id) + '/restore', {
                method: 'POST',
                headers: { 'Authorization': 'Bearer ' + app.token },
              });
              if (rr.ok) {
                showToast('Restored to Cloud Gallery');
                await Promise.allSettled([renderMobTrash(), loadCloudHistory()]);
              }
            } catch (_) { showToast('Could not restore item'); }
          });
          listEl.appendChild(card);
        });
      } catch (_) {
        listEl.innerHTML = '<div style="grid-column:1/-1;color:#F87171;font-size:12px;">Could not load Trash.</div>';
      }
    }
    if ($('setTrashBtn')) {
      $('setTrashBtn').addEventListener('click', () => {
        if (!app.token) { showToast('Sign in to view Cloud Trash'); return; }
        closeSheet('settingsSheet');
        if ($('mobTrashModal')) $('mobTrashModal').classList.add('open');
        renderMobTrash();
      });
    }
    ['mobTrashCloseBtn', 'mobTrashDoneBtn'].forEach((id) => {
      if ($(id)) $(id).addEventListener('click', () => {
        if ($('mobTrashModal')) $('mobTrashModal').classList.remove('open');
      });
    });
    if ($('mobTrashEmptyBtn')) {
      $('mobTrashEmptyBtn').addEventListener('click', async () => {
        if (!app.token) return;
        try {
          const r = await fetch(app.serverUrl + '/api/creations/trash/empty', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + app.token },
          });
          if (r.ok) {
            showToast('Trash emptied permanently');
            renderMobTrash();
          } else {
            const d = await r.json().catch(() => ({}));
            showToast(d.error || 'Could not empty Trash');
            renderMobTrash();
          }
        } catch (_) { showToast('Could not empty Trash'); }
      });
    }
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && window.__celoraHandleBack) window.__celoraHandleBack(false);
    });

    // Update Sheet buttons
    $('laterUpdateBtn').addEventListener('click', () => {
      if (app.pendingUpdate && app.pendingUpdate.latest_version) {
        sessionStorage.setItem('celora_dismissed_ver', app.pendingUpdate.latest_version);
      }
      closeSheet('updateSheet');
    });
    $('installUpdateBtn').addEventListener('click', () => {
      if (!app.pendingUpdate || !app.pendingUpdate.download_url) return;
      const url = validateUpdateUrl(app.pendingUpdate.download_url);
      if (!url) { showToast('Update download link could not be verified'); return; }
      closeSheet('updateSheet');
      showToast('Downloading CeloraPRO APK...');
      try {
        const B = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
        if (B && B.open) { B.open({ url }); return; }
      } catch (_) {}
      window.open(url, '_blank');
    });

    // Auth Screen events
    $('authToggleModeBtn').addEventListener('click', () => openAuthScreen(app.authMode === 'login' ? 'register' : 'login'));
    if ($('authForgotBtn')) $('authForgotBtn').addEventListener('click', () => openAuthScreen('forgot'));
    if ($('proGateCloseBtn')) $('proGateCloseBtn').addEventListener('click', () => $('proGateModal').classList.remove('open'));
    if ($('proGateJoinBtn')) $('proGateJoinBtn').addEventListener('click', async () => {
      const email = ($('proGateEmail').value || '').trim();
      const msg = $('proGateMsg');
      if (!email || !email.includes('@')) { msg.style.color = '#F87171'; msg.textContent = 'Enter a valid email.'; return; }
      $('proGateJoinBtn').disabled = true;
      try {
        const r = await fetch(app.serverUrl + '/api/waitlist', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, source: 'mobile_pro_gate' }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || 'Could not join waitlist');
        msg.style.color = '#4ADE80';
        msg.textContent = "You're on the CeloraPRO waitlist!";
        showToast('Joined CeloraPRO Waitlist');
      } catch (err) {
        msg.style.color = '#F87171';
        msg.textContent = err.message;
      } finally {
        $('proGateJoinBtn').disabled = false;
      }
    });
    $('sendOtpBtn').addEventListener('click', async () => {
      const email = $('authEmail').value.trim();
      if (!email) { $('authErr').textContent = 'Enter your email first.'; $('authErr').classList.add('show'); return; }
      $('sendOtpBtn').textContent = 'Sending...';
      try {
        const otpEp = app.authMode === 'forgot' ? '/api/auth/forgot-password' : '/api/auth/send-otp';
        const r = await fetch(app.serverUrl + otpEp, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || 'Could not send code');
        $('sendOtpBtn').textContent = 'Sent ✓';
      } catch (err) {
        $('authErr').textContent = err.message;
        $('authErr').classList.add('show');
        $('sendOtpBtn').textContent = 'Send code';
      }
    });
    $('authSubmitBtn').addEventListener('click', async () => {
      const email = $('authEmail').value.trim();
      const password = $('authPass').value;
      const fullname = $('authName').value.trim();
      const otp_code = $('authOtp').value.trim();
      if (!email || !password) { $('authErr').textContent = 'Email and password required.'; $('authErr').classList.add('show'); return; }
      if (app.authMode === 'register' && $('authConsent') && !$('authConsent').checked) { $('authErr').textContent = 'Please agree to the Terms & Privacy Policy.'; $('authErr').classList.add('show'); return; }
      $('authSubmitBtn').disabled = true;
      $('authErr').classList.remove('show');
      try {
        if (app.authMode === 'forgot') {
          const rr = await fetch(app.serverUrl + '/api/auth/reset-password', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, otp_code, new_password: password }),
          });
          const rd = await rr.json();
          if (!rr.ok || !rd.ok) throw new Error(rd.error || 'Password reset failed');
          showToast('Password updated — please sign in');
          openAuthScreen('login');
          return;
        }
        const ep = app.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
        const r = await fetch(app.serverUrl + ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, fullname, otp_code, accepted_terms: app.authMode === 'register', device_name: 'CeloraPRO Mobile' }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok || !d.token) throw new Error(d.error || 'Authentication failed');
        // Fix-3 (H12): signing in as a different account must not inherit
        // the previous user's library/presets/drafts on this device.
        const prevEmail = app.user && app.user.email ? String(app.user.email).toLowerCase() : '';
        const nextEmail = String((d.user && d.user.email) || email || '').toLowerCase();
        if (prevEmail && nextEmail && prevEmail !== nextEmail) clearMobUserState();
        app.token = d.token;
        app.user = d.user || { email };
        persistToken(app.token); // #15: Preferences when available, else fallback
        localStorage.setItem('celora_user', JSON.stringify(app.user));
        $('authScreen').classList.remove('open');
        updateSettingsUI();
        pullMobWorkspaceFromCloud();
        loadCloudHistory();
        showToast('Signed in to CeloraPRO');
      } catch (err) {
        $('authErr').textContent = err.message;
        $('authErr').classList.add('show');
      } finally {
        $('authSubmitBtn').disabled = false;
      }
    });

    if ($('setProEngineRow')) {
      $('setProEngineRow').addEventListener('click', () => {
        if (!isProUser()) return;
        const next = getProEngineFlag() === '1' ? '0' : '1';
        localStorage.setItem('celora_pro_engine', next);
        haptic('LIGHT');
        updateSettingsUI();
        showToast(next === '1' ? 'Switched to Pro Engine' : 'Switched to Standard Engine');
      });
    }

    // Touch / pointer painting on #editorCanvas for Masking & Object Remove
    const edCv = $('editorCanvas');
    if (edCv) {
      let mobPainting = false;
      const paintAt = (ev, isStart) => {
        const r = edCv.getBoundingClientRect();
        const nx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        const ny = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
        if (ed.tier1 === 'remove') {
          ed.removeStrokes.push({ x: nx, y: ny, r: ed.removeBrushSize, erase: !!ed.removeErase });
          scheduleRender(false);
        } else if (ed.tier1 === 'masking') {
          const m = ensureMobileMaskLayers();
          m.enabled = true;
          if (m.type === 'brush' || m.type === 'subject' || m.type === 'sky' || m.type === 'background') {
            if (!Array.isArray(m.strokes)) m.strokes = [];
            m.strokes.push({ x: nx, y: ny, r: ed.maskBrushSize, erase: !!ed.maskErase });
          } else if (m.type === 'radial') { m.cx = nx; m.cy = ny; }
          else if (m.type === 'linear') {
            if (isStart) { m.x1 = nx; m.y1 = ny; m.x2 = nx; m.y2 = Math.min(1, ny + 0.25); }
            else { m.x2 = nx; m.y2 = ny; }
          }
          scheduleRender(false);
        }
      };
      let paintPtrId = null;
      edCv.addEventListener('pointerdown', (ev) => {
        // Fix-2: first finger owns the stroke; extra fingers are ignored
        // (no pinch-zoom/pan while painting, stroke is not cancelled).
        if (paintPtrId !== null) return;
        if (ed.tier1 === 'masking' || ed.tier1 === 'remove') {
          ev.stopPropagation();
          ev.preventDefault();
          mobPainting = true;
          paintPtrId = ev.pointerId;
          try { edCv.setPointerCapture(ev.pointerId); } catch (_) {}
          if (ed.tier1 === 'masking') pushUndo();
          paintAt(ev, true);
        }
      });
      edCv.addEventListener('pointermove', (ev) => { if (mobPainting && ev.pointerId === paintPtrId) { ev.stopPropagation(); paintAt(ev, false); } });
      const endPaintPtr = (ev) => {
        if (ev.pointerId !== paintPtrId) return;
        paintPtrId = null;
        if (mobPainting) { mobPainting = false; renderEditorDrawer(); scheduleRender(true); }
      };
      edCv.addEventListener('pointerup', endPaintPtr);
      edCv.addEventListener('pointercancel', endPaintPtr);
    }

    // Android hardware back button & app resume update check
    // Fix-2 (C-04): one topmost-layer stack for Back + Escape:
    // prompt sheet > auth-screen modals > auth screen > progress (cancel)
    // > media player (pause) > popovers > editor sub-modal/confirm
    // (cancel-restore) > select mode (clear) > sheets > editor > tab.
    const AUTH_MODAL_IDS = ['proGateModal', 'mobDeleteConfirmModal', 'mobDeleteAccModal', 'mobTrashModal', 'mobNoticesModal'];
    const handleBackPress = (allowExit) => {
      const openAuthModal = AUTH_MODAL_IDS.map((id) => $(id)).find((el) => el && el.classList.contains('open'));
      const openSheets = Array.from(document.querySelectorAll('.sheet-backdrop.open'))
        .filter((el) => el.id !== 'progressModal' && el.id !== 'mediaPlayerModal');
      const action = Engine.resolveBackAction({
        promptSheet: !!($('mobPromptSheet') && $('mobPromptSheet').classList.contains('open')),
        authModal: !!openAuthModal,
        authScreen: !!($('authScreen') && $('authScreen').classList.contains('open')),
        authScreenClosable: !!(app.token || ed.open),
        progress: !!($('progressModal') && $('progressModal').classList.contains('open')),
        mediaPlayer: !!($('mediaPlayerModal') && $('mediaPlayerModal').classList.contains('open')),
        popover: !!document.querySelector('.lg-popover.open'),
        editorSubModal: !!(ed.open && (ed.subModal || ($('edConfirmBar') && $('edConfirmBar').classList.contains('show')))),
        selectMode: !!app.selectMode,
        sheet: openSheets.length > 0,
        editor: !!ed.open,
        tab: app.activeTab,
      });
      switch (action) {
        case 'prompt-sheet': closePromptSheet(true); return;
        case 'auth-modal': openAuthModal.classList.remove('open'); return;
        case 'auth-screen': $('authScreen').classList.remove('open'); return;
        case 'progress-cancel':
          // #8: Back cancels only work that can really stop (AI job,
          // batch loops between items); otherwise it says so and the
          // progress stays visible instead of hiding running work.
          requestProgressCancel();
          return;
        case 'media-player': closeMediaPlayer(); return;
        case 'popover': closeAllPopovers(); return;
        case 'editor-submodal':
          if (ed.subModal === 'expand') {
            // Expand was opened from Crop: Back returns to Crop, edits kept,
            // and the original pre-Crop snapshot survives for Apply/Cancel.
            const snap = ed.snapshotBeforeModal;
            ed.subModal = null;
            setEditorTier1('crop');
            ed.snapshotBeforeModal = snap;
            scheduleRender(true);
          } else if (window.__celoraCancelConfirm) {
            window.__celoraCancelConfirm();
          }
          return;
        case 'select-mode': exitMobSelectMode(); return;
        case 'sheet': openSheets[openSheets.length - 1].classList.remove('open'); return;
        case 'editor': closeEditor(); return;
        case 'tab-home': switchTab('home'); return;
        default: {
          if (!allowExit) return;
          const CapApp2 = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
          if (CapApp2 && CapApp2.exitApp) CapApp2.exitApp();
        }
      }
    };
    window.__celoraHandleBack = handleBackPress;
    try {
      const CapApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (CapApp && CapApp.addListener) {
        CapApp.addListener('backButton', () => handleBackPress(true));
        CapApp.addListener('appStateChange', (st) => {
          if (st && st.isActive) checkForUpdates(false);
        });
      }
    } catch (_) {}
  }

  // =========================================================
  // BOOT
  // =========================================================
  bindEvents();
  updateSettingsUI();
  renderAllLibraries();
  renderStylesShowcase();
  // #15: restore a Preferences-held token (if the plugin exists) before
  // deciding whether to show the auth screen; resolves immediately when
  // the plugin is absent and the legacy copy was already read above.
  hydrateTokenFromPreferences().then(() => {
    updateSettingsUI();
    if (!app.token) {
      loadServerStyles();
      openAuthScreen('login');
    } else {
      Promise.allSettled([loadServerStyles(), refreshUserProfile(), loadCloudHistory()]);
    }
  });
  window.addEventListener('offline', () => showToast('Offline — local editing still works; AI resumes online'));
  window.addEventListener('online', () => {
    showToast('Back online — syncing Cloud');
    if (app.token) loadCloudHistory();
  });
  // Batch L descoped: no offline AI queue / pending-job recovery.
  setTimeout(() => checkForUpdates(false), 3200);
})();
