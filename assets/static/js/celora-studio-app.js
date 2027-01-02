/**
 * CeloraPRO Web Studio v2.0 — Desktop Workspace & Editor Controller
 * Shared rendering engine: window.CeloraProEngine
 */
(function () {
  'use strict';


  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl || '').split(',');
    const mimeMatch = (parts[0] || '').match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bstr = atob(parts[1] || '');
    const u8 = new Uint8Array(bstr.length);
    for (let i = 0; i < bstr.length; i++) u8[i] = bstr.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }

  const _inFlightGets = new Map();

  function celoraTimezone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (_) { return 'UTC'; }
  }

  const DESKTOP_MODE = Boolean(typeof window !== 'undefined' && window.CELORA_DESKTOP);
  const API_BASE = (typeof window !== 'undefined' && window.CELORA_API_BASE)
    ? String(window.CELORA_API_BASE).replace(/\/+$/, '')
    : '';
  function resolveApiUrl(url) {
    if (API_BASE && typeof url === 'string' && url.startsWith('/')) return API_BASE + url;
    return url;
  }

  async function celoraFetch(url, opts, timeoutMs) {
    url = resolveApiUrl(url);
    if (DESKTOP_MODE && typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Offline mode — AI & cloud features require an internet connection. Darkroom & Text Studio work 100% offline.');
    }
    opts = Object.assign({}, opts || {});
    if (!opts.credentials) opts.credentials = DESKTOP_MODE ? 'omit' : 'include';
    opts.headers = Object.assign({}, opts.headers || {});
    if (!opts.headers['X-User-Timezone']) opts.headers['X-User-Timezone'] = celoraTimezone();
    const method = ((opts && opts.method) || 'GET').toUpperCase();
    const isGet = method === 'GET';
    const dedupKey = isGet ? (url + '|' + ((opts && opts.headers && opts.headers.Authorization) || '')) : null;
    if (dedupKey && _inFlightGets.has(dedupKey)) {
      const shared = await _inFlightGets.get(dedupKey);
      return shared.clone();
    }
    const run = (async () => {
      const ms = timeoutMs || 45000;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
      try {
        const merged = Object.assign({}, opts || {}, ctrl ? { signal: ctrl.signal } : {});
        return await fetch(url, merged);
      } catch (err) {
        if (err && err.name === 'AbortError') {
          throw new Error('Request timed out — server may be waking up, please retry.');
        }
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();
    if (dedupKey) {
      _inFlightGets.set(dedupKey, run);
      try {
        const res = await run;
        return res.clone();
      } finally {
        _inFlightGets.delete(dedupKey);
      }
    }
    return run;
  }

  async function safeJson(res) {
    const text = await res.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch (_) {
      if (!res.ok) throw new Error('Server is waking up (HTTP ' + res.status + ') — please try again in a few seconds.');
      return {};
    }
  }
  const E = window.CeloraProEngine;
  const escapeHtml = (E && E.escapeHtml) || function (v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  if (!E) return;

  // Fix-3 (C-02/C-03): safe-scheme media URLs for innerHTML/attributes,
  // and an allowlist for server-supplied APK download URLs.
  function safeMediaUrl(url) {
    const u = String(url == null ? '' : url).trim();
    if (!u) return '';
    if (/^(https:|blob:)/i.test(u)) return u;
    if (/^data:(image|video)\//i.test(u)) return u;
    if (/^\//.test(u) && !/^\/\//.test(u)) return u;
    return '';
  }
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

  const $ = (id) => document.getElementById(id);
  const qs = (sel, root) => (root || document).querySelector(sel);
  const qsa = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const SAMPLES = [
    { id: 'smp_1', title: 'Coastal Portrait', url: '/static/celora_samples/sample_orig.jpg', kind: 'sample', mediaType: 'image' },
    { id: 'smp_2', title: 'Painted Anime', url: '/static/celora_samples/sample_painted_anime.jpg', kind: 'ai', mediaType: 'image' },
    { id: 'smp_3', title: 'Stylized 3D', url: '/static/celora_samples/sample_stylized_3d.jpg', kind: 'ai', mediaType: 'image' },
    { id: 'smp_4', title: 'Anime Cinema', url: '/static/celora_samples/sample_anime_cinema.jpg', kind: 'ai', mediaType: 'image' },
    { id: 'smp_5', title: 'Pastoral Sky', url: '/static/celora_samples/sample_shinkai.jpg', kind: 'ai', mediaType: 'image' },
    { id: 'smp_6', title: 'Comic Ink', url: '/static/celora_samples/sample_comic.jpg', kind: 'ai', mediaType: 'image' },
  ];

  const AI_STYLES = [
    { id: 'cloud_ghibli', name: 'Painted Anime', thumb: '/static/celora_samples/sample_painted_anime.jpg' },
    { id: 'cloud_pixar', name: 'Stylized 3D', thumb: '/static/celora_samples/sample_stylized_3d.jpg' },
    { id: 'cloud_anime_hd', name: 'Anime Cinema', thumb: '/static/celora_samples/sample_anime_cinema.jpg' },
    { id: 'Shinkai_53', name: 'Pastoral Sky', thumb: '/static/celora_samples/sample_shinkai.jpg' },
    { id: 'cloud_comic', name: 'Comic Ink', thumb: '/static/celora_samples/sample_comic.jpg' },
    { id: 'opencv_cel', name: 'Clean Cel', thumb: '/static/celora_samples/sample_cel.jpg' },
  ];

  const WORKFLOWS = [
    { id: 'wf_anime', label: 'AI Anime', pro: false, action: () => openSampleOrLatest({ tool: 'ai', aiTab: 'photo', aiStyle: 'cloud_ghibli' }) },
    { id: 'wf_3d', label: '3D Cinema', pro: false, action: () => openSampleOrLatest({ tool: 'ai', aiTab: 'photo', aiStyle: 'cloud_pixar' }) },
    { id: 'wf_light', label: 'Fix Lighting', pro: true, action: () => isProUser() ? openSampleOrLatest({ tool: 'edit', auto: true }) : openProGate('Web Darkroom Editor') },
    { id: 'wf_color', label: 'Color Grade', pro: true, action: () => isProUser() ? openSampleOrLatest({ tool: 'edit', openSec: 'color' }) : openProGate('Color Grading Studio') },
    { id: 'wf_bw', label: 'B&W Noir', pro: true, action: () => isProUser() ? openSampleOrLatest({ tool: 'presets', presetId: 'pr_noir_bw' }) : openProGate('Pro Presets') },
  ];

  const CHECKLIST_ITEMS = [
    { key: 'upload', label: 'Add or paste a photo' },
    { key: 'edit', label: 'Try Auto or a Preset' },
    { key: 'ai', label: 'Explore AI Styles' },
    { key: 'export', label: 'Export your creation' },
  ];

  // #15: a legacy persisted token is taken into memory for this page
  // only and erased from storage; the httpOnly cookie is the durable
  // credential (every request sends credentials:'include').
  let _legacyToken = '';
  try {
    _legacyToken = localStorage.getItem('celora_token') || localStorage.getItem('cs_auth_token') || '';
    localStorage.removeItem('celora_token');
    localStorage.removeItem('cs_auth_token');
  } catch (_) {}

  const app = {
    token: _legacyToken,
    user: null,
    authMode: 'login',
    view: 'home',
    recentTab: 'all',
    album: 'All Photos',
    search: '',
    photos: [],
    cloudOffset: 0, cloudHasMore: false, cloudLoadingMore: false,
    checklist: loadJson('celora_st_checklist', { upload: true }),
    userPresets: loadJson('celora_st_presets', []),
    copiedState: null,

    // Editor state
    editorOpen: false,
    activePhoto: null,
    sourceImg: null,
    state: E.createDefaultState(),
    undoStack: [],
    redoStack: [],
    tool: 'edit',
    openSections: { light: true, color: true, effects: false, blur: false, detail: false, optics: false },
    activeHsl: 'red',
    activeCurveCh: 'rgb',
    showCurve: false,
    showGrain: false,
    showGlow: false,
    eydropperActive: false,
    splitActive: false,
    splitPos: 50,
    beforeHeld: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    presetCat: 'All',
    aiTab: 'photo',
    aiStyle: 'cloud_ghibli',
    aiPrompt: '',
    maskBrushSize: 0.06,
    maskErase: false,
    maskBusy: false,
    removeBrushSize: 0.045,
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
    exportOpts: { format: 'image/jpeg', maxDim: 2048, quality: 0.94, signatureOn: false, signatureText: '', preset: 'orig', faceSafe: true, baLayout: 'side' },
    aiBusy: false,
    aiStatus: '',
    blendOriginal: null, // Batch F: true original Image for style-intensity blend
    remixKey: '',
    rafId: 0,
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }

  let toastTimer = 0;
  function showToast(msg) {
    const el = $('stToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function completeCheck(key) {
    if (app.checklist[key]) return;
    app.checklist[key] = true;
    saveJson('celora_st_checklist', app.checklist);
    renderChecklist();
  }

  function closeAllPopovers() {
    qsa('.st-pop.open').forEach((p) => p.classList.remove('open'));
  }

  function togglePopover(id) {
    const el = $(id);
    if (!el) return;
    const wasOpen = el.classList.contains('open');
    closeAllPopovers();
    if (!wasOpen) el.classList.add('open');
  }

  function isProUser() {
    return Boolean(app.user && (app.user.is_pro || app.user.is_owner));
  }

  function getProEngineFlag() {
    if (!isProUser()) return '0';
    const saved = localStorage.getItem('celora_pro_engine');
    return saved === '0' ? '0' : '1';
  }

  function syncProEngineUI() {
    const row = $('stProEngineRow');
    if (!row) return;
    if (!isProUser()) { row.style.display = 'none'; return; }
    row.style.display = 'flex';
    const on = getProEngineFlag() === '1';
    if ($('stProEngineToggle')) $('stProEngineToggle').checked = on;
    if ($('stProEngineTrack')) $('stProEngineTrack').style.background = on ? 'var(--blue)' : 'rgba(255,255,255,0.2)';
    if ($('stProEngineKnob')) $('stProEngineKnob').style.left = on ? '18px' : '2px';
    if ($('stProEngineSub')) $('stProEngineSub').textContent = on ? 'Priority Pro active' : 'Standard mode';
  }

  function authHeaders(extra) {
    const h = Object.assign({}, extra || {});
    if (app.token) h['Authorization'] = 'Bearer ' + app.token;
    h['X-User-Timezone'] = celoraTimezone();
    return h;
  }

  function openProGate(featureLabel) {
    if ($('stProTitle')) $('stProTitle').textContent = featureLabel ? ('Unlock ' + featureLabel) : 'Upgrade to CeloraPRO';
    if ($('stProWaitEmail')) $('stProWaitEmail').value = (app.user && app.user.email) || '';
    if ($('stProWaitMsg')) $('stProWaitMsg').textContent = '';
    $('stProModal').classList.add('open');
    mountCardMascots();
  }

  function mountCardMascots() {
    if (!window.CeloraUI || !window.CeloraUI.mountBot) return;
    const saved = window.CeloraUI.getSavedBotType ? window.CeloraUI.getSavedBotType() : 'star';
    const savedColor = localStorage.getItem('celora_bot_avatar_color') || null;
    ['stAuthMascot', 'stProMascot'].forEach((id) => {
      const el = $(id);
      if (el) {
        el.innerHTML = '';
        window.CeloraUI.mountBot(el, { type: saved, size: 22, color: savedColor, interactive: false });
      }
    });
  }

  // =========================================================================
  // MASCOT & ACCOUNT
  // =========================================================================
  function buildRoyalCrownHtml(sizeCls) {
    return '<svg class="celora-royal-crown ' + (sizeCls || '') + '" viewBox="0 0 48 32" fill="none" aria-hidden="true">' +
      '<defs><linearGradient id="cgGoldS" x1="0" y1="0" x2="48" y2="32" gradientUnits="userSpaceOnUse">' +
      '<stop offset="0%" stop-color="#FEF3C7"/><stop offset="35%" stop-color="#FDE68A"/>' +
      '<stop offset="70%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#B45309"/></linearGradient></defs>' +
      '<path d="M5 24L2 9L14 17L24 5L34 17L46 9L43 24H5Z" fill="url(#cgGoldS)" stroke="#78350F" stroke-width="1.2" stroke-linejoin="round"/>' +
      '<rect x="5" y="23.5" width="38" height="5.5" rx="2.2" fill="url(#cgGoldS)" stroke="#78350F" stroke-width="1.1"/>' +
      '<circle cx="2" cy="8.5" r="2.1" fill="#FEF3C7" stroke="#B45309" stroke-width="0.9"/>' +
      '<circle cx="24" cy="4.2" r="2.5" fill="#FEF3C7" stroke="#B45309" stroke-width="0.9"/>' +
      '<circle cx="46" cy="8.5" r="2.1" fill="#FEF3C7" stroke="#B45309" stroke-width="0.9"/>' +
      '<circle cx="15" cy="26.2" r="1.9" fill="#1D4ED8" stroke="#93C5FD" stroke-width="0.6"/>' +
      '<circle cx="24" cy="26.2" r="2.1" fill="#2563EB" stroke="#BFDBFE" stroke-width="0.6"/>' +
      '<circle cx="33" cy="26.2" r="1.9" fill="#1D4ED8" stroke="#93C5FD" stroke-width="0.6"/>' +
      '<path class="crown-shine" d="M10 23L20 7L24 7L14 23Z" fill="rgba(255,255,255,0.82)"/>' +
      '</svg>';
  }

  function attachCrown(hostEl, show, sizeCls) {
    if (!hostEl) return;
    const old = hostEl.querySelector('.celora-royal-crown');
    if (old) old.remove();
    if (show) {
      hostEl.classList.add('celora-crown-host');
      hostEl.insertAdjacentHTML('beforeend', buildRoyalCrownHtml(sizeCls));
    }
  }

  function syncDrop1BrandUI() {
    const signedIn = Boolean(app.user);
    const pro = isProUser();
    document.body.classList.toggle('celora-is-pro', pro);

    const wm = $('stBrandWordmark');
    if (wm) {
      if (!signedIn) wm.innerHTML = 'Celora';
      else if (pro) wm.innerHTML = 'Celora<span class="celora-tier-pro">PRO</span>';
      else wm.innerHTML = 'Celora<span class="celora-tier-free">Free</span>';
    }
    document.title = pro ? 'Celora PRO' : 'Celora Studio';

    attachCrown($('stTopMascot'), pro, 'sm');
    const accBtn = $('stAccBtn');
    if (accBtn) {
      accBtn.classList.toggle('celora-pro-avatar-ring', pro);
      attachCrown(accBtn, pro, 'sm');
    }

    const proSlot = $('stProCardSlot');
    if (proSlot) {
      if (!signedIn) {
        proSlot.innerHTML = '';
      } else if (pro) {
        const sub = app.user.is_owner ? 'Owner · Lifetime Priority' : (app.user.pro_expires_at ? ('Active until ' + app.user.pro_expires_at) : 'Priority AI Active');
        proSlot.innerHTML = '<div class="celora-pro-gold-card"><div><div class="cpg-title">Celora PRO Active</div><div class="cpg-sub">' + escapeHtml(sub) + '</div></div><span style="font-size:15px;">👑</span></div>';
      } else {
        proSlot.innerHTML = '<button class="celora-free-upgrade-cta" id="stAccUpgradeBtn" type="button"><span>Upgrade to Celora PRO</span><span>→</span></button>';
        const upBtn = $('stAccUpgradeBtn');
        if (upBtn) upBtn.addEventListener('click', (ev) => { ev.stopPropagation(); closeAllPopovers(); openProGate('Celora PRO'); });
      }
    }

    const pill = $('stUsagePill');
    const pillTxt = $('stUsagePillTxt');
    if (pill && pillTxt) {
      if (!signedIn) {
        pill.style.display = 'none';
      } else {
        pill.style.display = 'inline-flex';
        pill.classList.toggle('is-pro', pro);
        if (pro) {
          pillTxt.textContent = 'Priority Pro';
        } else {
          const lim = Number(app.user.daily_ai_limit || 5);
          const used = Number(app.user.daily_ai_used || 0);
          const left = Math.max(0, lim - used);
          pillTxt.textContent = left + '/' + lim + ' Free AI left';
        }
      }
    }
  }

  function mountMascots() {
    if (!window.CeloraUI) return;
    const topEl = $('stTopMascot');
    const pro = isProUser();
    const types = window.CeloraUI.BOT_TYPES || ['celora', 'orb', 'pixel', 'cat', 'star', 'ghost'];
    let saved = window.CeloraUI.getSavedBotType ? window.CeloraUI.getSavedBotType() : types[0];
    const savedIdx = types.indexOf(saved);
    if (!pro && savedIdx >= 3) {
      saved = types[0];
      if (window.CeloraUI.setSavedBotType) window.CeloraUI.setSavedBotType(saved);
    }
    if (topEl && window.CeloraUI.mountBot) {
      topEl.innerHTML = '';
      window.CeloraUI.mountBot(topEl, { type: saved, size: 26, interactive: true });
      attachCrown(topEl, pro, 'sm');
    }
    const picker = $('stMascotPicker');
    if (!picker) return;
    picker.innerHTML = '';
    types.forEach((t, idx) => {
      const isProMascot = idx >= 3;
      const locked = isProMascot && !pro;
      const btn = document.createElement('button');
      btn.className = (locked ? 'celora-mascot-locked' : '') + (isProMascot && pro ? ' celora-mascot-pro-aura' : '');
      btn.style.cssText = 'position:relative;width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:1.5px solid ' +
        (t === saved ? (pro ? '#F59E0B' : 'var(--blue-hi)') : 'var(--border)') + ';background:rgba(255,255,255,0.05);';
      btn.title = locked ? (t + ' (Celora PRO Exclusive)') : t;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (locked) {
          closeAllPopovers();
          openProGate('Pro Exclusive Mascots');
          return;
        }
        if (window.CeloraUI.setSavedBotType) window.CeloraUI.setSavedBotType(t);
        mountMascots();
        showToast('Mascot updated');
      });
      picker.appendChild(btn);
      if (window.CeloraUI.mountBot) {
        window.CeloraUI.mountBot(btn, { type: t, size: 24, interactive: false });
      }
      if (locked) {
        btn.insertAdjacentHTML('beforeend', '<span class="celora-mascot-lock-dot" title="Celora PRO">👑</span>');
      }
    });
  }

  async function fetchApkLink() {
    try {
      const res = await celoraFetch('/api/app/version');
      if (!res.ok) return;
      const data = await safeJson(res);
      const safeApkUrl = data ? validateUpdateUrl(data.download_url) : '';
      if (safeApkUrl) {
        const topLink = $('stApkLink');
        if (topLink) {
          topLink.href = safeApkUrl;
          const ver = data.latest_version || data.version_name;
          if (ver) topLink.textContent = 'Mobile v' + ver;
        }
        const promoLink = qs('.promo-card a');
        if (promoLink) promoLink.href = safeApkUrl;
      }
    } catch (_) {}
  }

  async function fetchAuthAndCloud() {
    let prevEmail = '';
    try {
      prevEmail = String((app.user && app.user.email) ||
        (JSON.parse(localStorage.getItem('celora_user') || 'null') || {}).email || '').toLowerCase();
    } catch (_) {}
    try {
      const res = await celoraFetch('/api/auth/me', { credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }) });
      const data = await safeJson(res);
      if (res.ok && data && (data.authenticated || data.ok) && data.user) {
        const nextEmail = String(data.user.email || '').toLowerCase();
        if (prevEmail && nextEmail && prevEmail !== nextEmail) clearWebUserState();
        app.user = data.user;
        try { localStorage.setItem('celora_user', JSON.stringify(data.user)); } catch (_) {}
        document.body.classList.remove('studio-locked');
        if (app.user) $('stAuthModal').classList.remove('open');
        if ($('stProModal')) $('stProModal').classList.remove('open');
        if ($('stPresetModal')) $('stPresetModal').classList.remove('open');
        const fullName = (data.user.fullname || data.user.name || '').trim();
        const initial = (fullName || data.user.email || 'U').charAt(0).toUpperCase();
        if ($('stAccInitial')) $('stAccInitial').textContent = initial;
        else $('stAccBtn').textContent = initial;
        $('stAccName').textContent = (fullName || 'Creator') + (isProUser() ? ' · PRO' : ' · Free');
        $('stAccEmail').textContent = data.user.email || '';
        $('stSignInOutLbl').textContent = 'Sign Out';
        $('stWelcomeTitle').textContent = fullName
          ? ('Welcome back, ' + fullName.split(' ')[0])
          : (isProUser() ? 'Welcome to Celora PRO' : 'Welcome to Celora');
        window.__celoraUser = data.user;
        $('stOwnerLink').style.display = (data.user.is_owner || data.user.is_admin) ? 'flex' : 'none';
        if ($('stOpenRefBtn')) $('stOpenRefBtn').style.display = isProUser() ? 'none' : 'flex';
        syncProEngineUI();
        syncDrop1BrandUI();
        mountMascots();
        renderWorkflows();
        await pullWorkspaceFromCloud();
        await syncCloudGallery(true);
      } else {
        clearWebUserState();
        if ($('stAccInitial')) $('stAccInitial').textContent = 'U';
        else $('stAccBtn').textContent = 'U';
        $('stAccName').textContent = 'Guest';
        $('stAccEmail').textContent = 'Sign in required';
        $('stSignInOutLbl').textContent = 'Sign In';
        $('stWelcomeTitle').textContent = 'Welcome to Celora';
        window.__celoraUser = null;
        $('stOwnerLink').style.display = 'none';
        if ($('stOpenRefBtn')) $('stOpenRefBtn').style.display = 'none';
        syncProEngineUI();
        syncDrop1BrandUI();
        mountMascots();
        if (DESKTOP_MODE) {
          document.body.classList.remove('studio-locked');
          if ($('stAccName')) $('stAccName').textContent = 'Local Studio';
          if ($('stAccEmail')) $('stAccEmail').textContent = 'Offline Darkroom ready · Sign in for AI';
        } else {
          document.body.classList.add('studio-locked');
          openAuthModal('login', true);
        }
      }
    } catch (_) {
      // Network failure: hide the previous library in-memory, but keep
      // local stores/drafts until we know the session is really gone.
      clearWebUserState({ localStores: false });
      if (DESKTOP_MODE) {
        document.body.classList.remove('studio-locked');
        if ($('stAccName')) $('stAccName').textContent = 'Offline Darkroom';
        if ($('stAccEmail')) $('stAccEmail').textContent = 'Offline · Connect internet for AI';
      } else {
        document.body.classList.add('studio-locked');
        openAuthModal('login', true);
      }
    }
  }

  const CLOUD_PAGE = 60;
  async function syncCloudGallery(silent, append) {
    if (!app.user) {
      if (!silent) {
        openAuthModal('login');
        showToast('Sign in to sync your Cloud Gallery');
      }
      return;
    }
    if (append && (app.cloudLoadingMore || !app.cloudHasMore)) return;
    if (append) app.cloudLoadingMore = true;
    updateLoadMoreBtn();
    const showSkel = !append && !app.photos.length;
    if (showSkel) {
      ['stRecentGrid', 'stPhotosGrid'].forEach((gid) => {
        const g = $(gid);
        if (g && !g.children.length) {
          g.innerHTML = Array.from({ length: 6 }, () => '<div class="celora-skeleton-card" aria-hidden="true"></div>').join('');
        }
      });
    }
    try {
      const offset = append ? app.cloudOffset : 0;
      const res = await celoraFetch('/api/history?limit=' + CLOUD_PAGE + '&offset=' + offset, { credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }) });
      if (!res.ok) throw new Error('Sync failed');
      const data = await safeJson(res);
      if (typeof data.trash_count === 'number' && $('stTrashBadge')) {
        $('stTrashBadge').textContent = String(data.trash_count);
      }
      const rawItems = data.history || data.items || [];
      const items = rawItems.map((item) => {
        const url = item.output_url || item.url || item.result_url || '';
        const isVid = /\.mp4(\?|$)/i.test(url) || (item.kind || '').includes('video') || (item.mode || '').includes('video');
        const isGif = /\.gif(\?|$)/i.test(url) || (item.kind || '').includes('gif');
        if (isVid || isGif) return null;
        return {
          id: 'cloud_' + (item.job_id || item.id || Math.random().toString(36).slice(2, 8)),
          jobId: item.job_id || item.id,
          title: item.style_name || item.style || 'Cloud Creation',
          styleId: item.style || '',
          url,
          kind: (item.kind === 'edit' || item.style === 'CeloraPRO Edit') ? 'edited' : 'ai',
          mediaType: 'image',
          expiresInDays: typeof item.expires_in_days === 'number' ? item.expires_in_days : null,
          cloud: true,
        };
      }).filter((x) => x && x.url);
      // #14: advance by the RAW page size (video/gif rows filtered out
      // below still occupy server offsets), or pages would repeat/skip.
      app.cloudOffset = offset + rawItems.length;
      app.cloudHasMore = typeof data.has_more === 'boolean' ? data.has_more
        : (typeof data.total === 'number' ? app.cloudOffset < data.total
        : rawItems.length === CLOUD_PAGE);
      mergePhotos(items, append);
      if (!silent) showToast(append
        ? (items.length ? 'Loaded ' + items.length + ' more cloud items' : 'No more cloud items')
        : 'Synced ' + items.length + ' cloud items');
    } catch (_) {
      if (!silent) showToast(append ? 'Could not load more — check connection and retry' : 'Could not refresh cloud gallery');
    } finally {
      app.cloudLoadingMore = false;
      updateLoadMoreBtn();
    }
  }

  function updateLoadMoreBtn() {
    const btn = $('stLoadMoreBtn');
    if (!btn) return;
    btn.style.display = (app.user && app.cloudHasMore) ? 'block' : 'none';
    btn.disabled = !!app.cloudLoadingMore;
    btn.textContent = app.cloudLoadingMore ? 'Loading more…' : 'Load more from Cloud Gallery';
    btn.setAttribute('aria-busy', app.cloudLoadingMore ? 'true' : 'false');
  }

  function mergePhotos(cloudItems, append) {
    // Append keeps everything already shown (locals + earlier pages);
    // a fresh sync keeps only locals and replaces the cloud set.
    const base = append ? app.photos.slice() : app.photos.filter((p) => p.local);
    const seen = new Set();
    const combined = [];
    [...base, ...cloudItems].forEach((p) => {
      const key = p.jobId ? 'job:'+p.jobId : p.url; // Fix-4 signed URLs change; dedupe by job
      if (!p.url || seen.has(key)) return;
      seen.add(key);
      combined.push(p);
    });
    app.photos = combined;
    renderRecentGrid();
    renderPhotosGrid();
  }

  // Fix-3 (H12): one clearing path for sign-out, account deletion,
  // expired session and account switch. The previous user's cloud +
  // local edits, presets, favourites and drafts must not stay visible
  // (mergePhotos([]) used to keep local edits) for the next user.
  const WEB_PER_USER_KEYS = [
    'celora_token', 'cs_auth_token', 'celora_user', 'cs_user',
    'celora_st_presets', 'celora_st_checklist', 'celora_fav_ids_v1',
    'celora_remix_meta_v1', 'celora_fav_styles_v1',
    'celora_recent_styles_v1', 'celora_fav_profiles_v1',
    'celora_copied_recipe',
  ];
  function clearWebUserState(opts) {
    const o = opts || {};
    app.token = '';
    app.user = null;
    (app.photos || []).forEach((ph) => {
      if (ph && typeof ph.url === 'string' && ph.url.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(ph.url); } catch (_) {}
      }
    });
    app.photos = [];
    app.cloudOffset = 0; app.cloudHasMore = false; app.cloudLoadingMore = false;
    app.userPresets = [];
    app.checklist = { upload: true };
    app.copiedState = null;
    app.search = '';
    if ($('stSearchInput')) $('stSearchInput').value = '';
    try { favIds = new Set(); } catch (_) {}
    try { webSelectedKeys.clear(); webSelectMode = false; } catch (_) {}
    if (o.localStores !== false) {
      WEB_PER_USER_KEYS.forEach((k) => { try { localStorage.removeItem(k); } catch (_) {} });
      try { sessionStorage.clear(); } catch (_) {}
      try {
        Object.keys(localStorage).forEach((k) => {
          if (/^celora_/i.test(k) && k !== 'celora_theme') localStorage.removeItem(k);
        });
      } catch (_) {}
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        try { navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_USER_CACHE' }); } catch (_) {}
      }
      if (E.offlineStore && E.offlineStore.clearAllDrafts) {
        E.offlineStore.clearAllDrafts().catch(() => {});
      }
    }
    clearTimeout(app._draftTimer);
    app.aiCancelRequested = true;
    app.aiJobId = '';
    app.activePhoto = null;
    app.activeMediaPhoto = null;
    app.sourceImg = null;
    app.state = E.createDefaultState();
    app.undoStack = [];
    app.redoStack = [];
    app.healUndoStack = [];
    app.removeStrokes = [];
    app.blendOriginal = null;
    app.remixKey = '';
    if (app.editorOpen) closeEditor();
    if ($('stTrashList')) $('stTrashList').innerHTML = '';
    if ($('stTrashBadge')) $('stTrashBadge').textContent = '0';
    renderChecklist();
    renderRecentGrid();
    renderPhotosGrid();
    renderStylesView();
    updateWebSelectBar();
  }

  // =========================================================================
  // VIEWS & GRIDS
  // =========================================================================
  function switchView(view) {
    app.view = view;
    closeAllPopovers();
    if (app.editorOpen) closeEditor();
    qsa('.rail-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $('viewHome').classList.toggle('active', view === 'home');
    $('viewPhotos').classList.toggle('active', view === 'photos');
    $('viewStyles').classList.toggle('active', view === 'styles');
    if (view === 'photos') renderPhotosGrid();
    if (view === 'styles') renderStylesView();
  }

  function renderChecklist() {
    const grid = $('stChecklistGrid');
    if (!grid) return;
    const doneCount = CHECKLIST_ITEMS.filter((i) => app.checklist[i.key]).length;
    const pct = Math.round((doneCount / CHECKLIST_ITEMS.length) * 100);
    $('stCheckPct').textContent = pct + '%';
    $('stCheckFill').style.width = pct + '%';
    grid.innerHTML = '';
    CHECKLIST_ITEMS.forEach((item) => {
      const done = !!app.checklist[item.key];
      const btn = document.createElement('button');
      btn.className = 'check-item' + (done ? ' done' : '');
      btn.innerHTML = '<span class="check-dot">' + (done ? '✓' : '') + '</span><span>' + escapeHtml(item.label) + '</span>';
      btn.addEventListener('click', () => {
        if (item.key === 'upload') $('stPhotoInput').click();
        else if (item.key === 'edit') openSampleOrLatest({ tool: 'edit', auto: true });
        else if (item.key === 'ai') openSampleOrLatest({ tool: 'ai' });
        else openSampleOrLatest({ tool: 'edit' });
      });
      grid.appendChild(btn);
    });
  }

  const WORKFLOW_ICONS = {
    wf_anime: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8z"/><path d="M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/></svg>',
    wf_3d: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5L20 7v10l-8 4.5L4 17V7l8-4.5z"/><path d="M12 11.5L20 7"/><path d="M12 11.5L4 7"/><path d="M12 11.5v10"/></svg>',
    wf_light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>',
    wf_color: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18h1.3a2.2 2.2 0 0 0 1.6-3.7 2 2 0 0 1 1.4-3.4H18a3 3 0 0 0 3-3A7.9 7.9 0 0 0 12 3z"/><circle cx="7.5" cy="11.5" r="1" fill="currentColor"/><circle cx="10.5" cy="7.5" r="1" fill="currentColor"/><circle cx="15" cy="8" r="1" fill="currentColor"/></svg>',
    wf_bw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18V3z" fill="currentColor"/></svg>',
    wf_video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="13.5" height="12" rx="2.4"/><path d="M16 10l5.5-3.2v10.4L16 14z"/></svg>',
    wf_gif: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 21l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  };

  function renderWorkflows() {
    const row = $('stWorkflowRow');
    if (!row) return;
    row.innerHTML = '';
    WORKFLOWS.forEach((wf) => {
      const btn = document.createElement('button');
      btn.className = 'wf-btn';
      const badge = (wf.pro && !isProUser()) ? '<span class="pro-pill-tag" style="margin-top:2px;">PRO</span>' : '';
      const iconSvg = WORKFLOW_ICONS[wf.id] || WORKFLOW_ICONS.wf_anime;
      btn.innerHTML = iconSvg + '<span>' + escapeHtml(wf.label) + '</span>' + badge;
      btn.addEventListener('click', wf.action);
      row.appendChild(btn);
    });
  }

  const FAV_KEY = 'celora_fav_ids_v1';
  let favIds = new Set();
  try { favIds = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')); } catch (_) {}
  function saveFavs() {
    try { localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(favIds))); } catch (_) {}
    scheduleWorkspaceSync();
  }
  function getPhotoFavKey(p) { return String(p.jobId || p.id || p.url || ''); }
  function toggleFavPhoto(p) {
    const k = getPhotoFavKey(p);
    if (!k) return;
    if (favIds.has(k)) { favIds.delete(k); showToast('Removed from Favorites'); }
    else { favIds.add(k); showToast('Added to Favorites ★'); }
    saveFavs();
    renderRecentGrid();
    renderPhotosGrid();
  }

  let webSelectMode = false;
  const webSelectedKeys = new Set();

  let webBatchSaveBusy = false;
  function updateWebSelectBar() {
    const bar = $('stSelectBar');
    const lbl = $('stSelectCountLbl');
    const delBtn = $('stDeleteSelectedBtn');
    const saveBtn = $('stSaveSelectedBtn');
    const pasteBtn = $('stPasteSelectedBtn');
    const colBtn = $('stCollageSelectedBtn');
    const zipBtn = $('stZipSelectedBtn');
    const togBtn = $('stSelectToggleBtn');
    const grid = $('stPhotosGrid');
    const recGrid = $('stRecentGrid');
    if (grid) grid.classList.toggle('st-select-mode', webSelectMode);
    if (recGrid) recGrid.classList.toggle('st-select-mode', webSelectMode);
    if (togBtn) togBtn.textContent = webSelectMode ? 'Done' : 'Select';
    if (lbl) lbl.textContent = webSelectedKeys.size + ' selected';
    let hasCopiedRecipe = Boolean(app.copiedState);
    if (!hasCopiedRecipe) {
      try { hasCopiedRecipe = Boolean(localStorage.getItem('celora_copied_recipe')); } catch (_) {}
    }
    if (delBtn) delBtn.disabled = webBatchSaveBusy || webSelectedKeys.size === 0;
    if (saveBtn) saveBtn.disabled = webBatchSaveBusy || webSelectedKeys.size === 0;
    if (pasteBtn) pasteBtn.disabled = webBatchSaveBusy || webSelectedKeys.size === 0 || !hasCopiedRecipe;
    if (colBtn) colBtn.disabled = webBatchSaveBusy || webSelectedKeys.size < 2 || webSelectedKeys.size > 4;
    if (zipBtn) zipBtn.disabled = webBatchSaveBusy || webSelectedKeys.size === 0;
    if (bar) bar.classList.toggle('open', webSelectMode);
  }

  function setWebSelectMode(on) {
    webSelectMode = Boolean(on);
    if (!webSelectMode) webSelectedKeys.clear();
    updateWebSelectBar();
    renderRecentGrid();
    renderPhotosGrid();
  }


  // Batch H: multi-select batch save. Sequential downloads (one blob in
  // memory at a time); failures stay selected for retry. Browsers may ask
  // once to allow multiple downloads from this site.
  const WEB_SAVE_EXT = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/gif': 'gif', 'image/avif': 'avif', 'video/mp4': 'mp4',
    'video/webm': 'webm', 'video/quicktime': 'mov',
  };
  function webSaveFilename(photo, blob, index, stamp) {
    let ext = WEB_SAVE_EXT[String((blob && blob.type) || '').split(';')[0].trim().toLowerCase()] || '';
    if (!ext) {
      const m = String(photo.url || '').split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i);
      ext = m ? m[1].toLowerCase() : (photo.mediaType === 'video' ? 'mp4' : (photo.mediaType === 'gif' ? 'gif' : 'jpg'));
      if (ext === 'jpeg') ext = 'jpg';
    }
    const base = String(photo.title || 'CeloraPRO_creation')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'CeloraPRO_creation';
    return base + '_' + stamp + '_' + (index + 1) + '.' + ext;
  }
  async function webSaveOneCreation(photo, index, stamp) {
    const src = String(photo.url || '');
    if (!src) throw new Error('missing source');
    // Auth headers only same-origin: adding them to signed cross-origin
    // URLs triggers a CORS preflight those hosts usually reject.
    const sameOrigin = !/^https?:\/\//i.test(src) || src.indexOf(window.location.origin) === 0;
    let res;
    try {
      res = sameOrigin
        ? await fetch(src, { credentials: 'include', headers: authHeaders() })
        : await fetch(src);
    } catch (_) {
      res = await fetch(src);
    }
    if (!res.ok) throw new Error('download failed (' + res.status + ')');
    const blob = await res.blob();
    const type = String(blob.type || '').split(';')[0].trim().toLowerCase();
    if (!blob.size || type === 'text/html' || type === 'application/json') {
      throw new Error('unexpected response');
    }
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = webSaveFilename(photo, blob, index, stamp);
      document.body.appendChild(a);
      a.click();
      a.remove();
      await new Promise((r) => setTimeout(r, 400));
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  }

  // Batch O: true batch ZIP export of selected photos (max 50).
  async function executeWebBatchZip() {
    if (webBatchSaveBusy || !webSelectedKeys.size) return;
    const items = app.photos.filter((ph) => webSelectedKeys.has(getPhotoFavKey(ph)));
    if (!items.length) { showToast('Nothing to export'); return; }
    if (items.length > 50) { showToast('ZIP export is limited to 50 items'); return; }
    webBatchSaveBusy = true; updateWebSelectBar();
    const entries = []; const stamp = Date.now(); let failed = 0;
    try {
      for (let i = 0; i < items.length; i += 1) {
        showToast('Packing ZIP ' + (i + 1) + ' of ' + items.length + '…');
        try {
          const src = String(items[i].url || '');
          const sameOrigin = !/^https?:\/\//i.test(src) || src.indexOf(window.location.origin) === 0;
          let res;
          try { res = sameOrigin ? await fetch(src, { credentials: 'include', headers: authHeaders() }) : await fetch(src); }
          catch (_) { res = await fetch(src); }
          if (!res.ok) throw new Error('download failed');
          const blob = await res.blob();
          const type = String(blob.type || '').split(';')[0].trim().toLowerCase();
          if (!blob.size || type === 'text/html' || type === 'application/json') throw new Error('unexpected response');
          entries.push({ name: webSaveFilename(items[i], blob, i, stamp), data: new Uint8Array(await blob.arrayBuffer()) });
        } catch (_) { failed += 1; }
      }
    } finally { webBatchSaveBusy = false; updateWebSelectBar(); }
    if (!entries.length) { showToast('ZIP export failed — nothing packed'); return; }
    const url = URL.createObjectURL(E.buildZipBlob(entries));
    const a = document.createElement('a');
    a.href = url; a.download = 'celora_export_' + stamp + '.zip';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast('ZIP exported: ' + entries.length + ' files' + (failed ? ' (' + failed + ' failed)' : ''));
    setWebSelectMode(false);
  }

  async function executeWebBatchSave() {
    if (webBatchSaveBusy || !webSelectedKeys.size) return;
    const items = app.photos.filter((ph) => webSelectedKeys.has(getPhotoFavKey(ph)));
    if (!items.length) { showToast('Nothing to save'); return; }
    webBatchSaveBusy = true;
    const saveBtn = $('stSaveSelectedBtn');
    const saveLabel = saveBtn ? saveBtn.textContent : '';
    updateWebSelectBar();
    const stamp = Date.now();
    const failedKeys = [];
    let saved = 0;
    try {
      for (let i = 0; i < items.length; i += 1) {
        if (saveBtn) saveBtn.textContent = 'Saving ' + (i + 1) + '/' + items.length + '…';
        showToast('Saving ' + (i + 1) + ' of ' + items.length + '…');
        try {
          await webSaveOneCreation(items[i], i, stamp);
          saved += 1;
        } catch (_) {
          failedKeys.push(getPhotoFavKey(items[i]));
        }
      }
    } finally {
      webBatchSaveBusy = false;
      if (saveBtn) saveBtn.textContent = saveLabel || 'Save Selected';
    }
    if (failedKeys.length) {
      webSelectedKeys.clear();
      failedKeys.forEach((k) => webSelectedKeys.add(k));
      updateWebSelectBar();
      renderRecentGrid();
      renderPhotosGrid();
      showToast('Saved ' + saved + ' of ' + items.length + ' — ' + failedKeys.length + ' failed, still selected');
    } else {
      showToast('Saved ' + saved + (saved === 1 ? ' creation' : ' creations'));
      setWebSelectMode(false);
    }
  }

  // Batch J fix: never persist mask alphaData (large dataURLs) in
  // celora_copied_recipe — it can blow the localStorage quota silently.
  function persistCopiedRecipe() {
    try {
      const slim = E.cloneState(app.copiedState);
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

  async function executeWebBatchPaste() {
    if (webBatchSaveBusy || !webSelectedKeys.size) return;
    let recipe = app.copiedState;
    if (!recipe) {
      try { recipe = JSON.parse(localStorage.getItem('celora_copied_recipe') || 'null'); } catch (_) {}
    }
    if (!recipe) {
      showToast('Copy settings from a photo in the editor first');
      return;
    }
    const items = app.photos.filter((ph) => webSelectedKeys.has(getPhotoFavKey(ph)) && ph.mediaType !== 'video' && ph.mediaType !== 'gif');
    if (!items.length) { showToast('Select at least 1 photo to paste edits'); return; }
    if (items.length > 20) { showToast('Batch paste is limited to 20 photos at a time'); return; }

    // Apply tone/color/effects/profile without forcing source crop/rotation onto other aspect ratios
    const cleanRecipe = E.cloneState(recipe);
    cleanRecipe.crop = { x: 0, y: 0, w: 1, h: 1 };
    cleanRecipe.rotate90 = 0;
    cleanRecipe.straighten = 0;
    cleanRecipe.perspV = 0;
    cleanRecipe.perspH = 0;
    cleanRecipe.flipH = false;
    cleanRecipe.flipV = false;
    cleanRecipe.masks = []; // Batch J fix: source-photo masks must not paste onto other photos
    cleanRecipe.mask = E.createDefaultState().mask;
    cleanRecipe.doubleExp = { enabled: false, mode: 'screen', opacity: 50, imgId: '' };
    cleanRecipe.textOverlays = [];
    cleanRecipe.layers = []; cleanRecipe.activeLayerIndex = -1; // Batch M
    cleanRecipe.lutId = ''; // Batch K fix: match persistCopiedRecipe (LUT registry is session-local)
    cleanRecipe.lutTitle = '';
    cleanRecipe.activeMaskIndex = 0;

    webBatchSaveBusy = true;
    const pasteBtn = $('stPasteSelectedBtn');
    const prevLbl = pasteBtn ? pasteBtn.textContent : 'Paste Edits';
    updateWebSelectBar();
    let applied = 0;
    let failed = 0;
    try {
      for (let i = 0; i < items.length; i += 1) {
        if (pasteBtn) pasteBtn.textContent = 'Pasting ' + (i + 1) + '/' + items.length + '…';
        try {
          const img = await new Promise((resolve, reject) => {
            const im = new Image();
            im.crossOrigin = 'anonymous';
            im.onload = () => resolve(im);
            im.onerror = () => reject(new Error('load'));
            im.src = items[i].url;
          });
          const dataUrl = E.exportImage(img, cleanRecipe, { format: 'image/jpeg', quality: 0.92, maxDim: 1600 });
          app.photos.unshift({
            id: 'batch_' + Date.now() + '_' + i,
            title: (items[i].title || 'Photo') + ' · Edited',
            url: dataUrl,
            kind: 'local',
            mediaType: 'image',
            createdAt: new Date().toISOString(),
          });
          applied += 1;
        } catch (_) {
          failed += 1;
        }
      }
    } finally {
      webBatchSaveBusy = false;
      if (pasteBtn) pasteBtn.textContent = prevLbl || 'Paste Edits';
    }
    renderRecentGrid();
    renderPhotosGrid();
    if (applied > 0) {
      showToast('Applied edits to ' + applied + (applied === 1 ? ' photo' : ' photos') + (failed ? ' (' + failed + ' skipped)' : '') + ' — session only, save to keep');
      setWebSelectMode(false);
    } else {
      updateWebSelectBar();
      showToast('Could not apply edits to selected photos');
    }
  }

  async function executeWebCollage() {
    if (webBatchSaveBusy) return;
    const items = app.photos.filter((ph) => webSelectedKeys.has(getPhotoFavKey(ph)) && ph.mediaType !== 'video' && ph.mediaType !== 'gif');
    if (items.length < 2 || items.length > 4) {
      showToast('Select 2 to 4 photos to build a collage');
      return;
    }
    webBatchSaveBusy = true;
    updateWebSelectBar();
    try {
      const imgs = [];
      for (let i = 0; i < items.length; i++) {
        const im = await new Promise((resolve, reject) => {
          const el = new Image();
          el.crossOrigin = 'anonymous';
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('load'));
          el.src = items[i].url;
        });
        imgs.push(im);
      }
      const dataUrl = E.renderCollageDataUrl(imgs, { size: 1400, aspect: 1, gap: 16, radius: 18, bg: '#0B0C10' });
      const entry = {
        id: 'col_' + Date.now(),
        title: 'Collage (' + imgs.length + ' photos)',
        url: dataUrl,
        kind: 'local',
        mediaType: 'image',
        createdAt: new Date().toISOString(),
      };
      app.photos.unshift(entry);
      renderRecentGrid();
      renderPhotosGrid();
      setWebSelectMode(false);
      showToast('Collage created — opening in Editor');
      openEditor(entry);
    } catch (_) {
      showToast('Could not build collage from selected photos');
    } finally {
      webBatchSaveBusy = false;
      updateWebSelectBar();
    }
  }

  async function executeWebBatchDelete() {
    if (!webSelectedKeys.size) return;
    const delSet = new Set(webSelectedKeys);
    const prevPhotos = app.photos.slice();
    const prevFavs = new Set(favIds);
    const selected = app.photos.filter((p) => delSet.has(getPhotoFavKey(p)));
    const cloudJobIds = selected.filter((p) => p.cloud && p.jobId).map((p) => p.jobId);
    const n = selected.length;

    // Optimistic UI update: remove immediately, roll back if server rejects
    app.photos = app.photos.filter((p) => !delSet.has(getPhotoFavKey(p)));
    delSet.forEach((k) => favIds.delete(k));
    saveFavs();
    setWebSelectMode(false);

    if (cloudJobIds.length) {
      try {
        const r = await celoraFetch('/api/creations/batch-delete', {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ job_ids: cloudJobIds }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.ok) {
          app.photos = prevPhotos;
          favIds = prevFavs;
          saveFavs();
          renderRecentGrid();
          renderPhotosGrid();
          showToast(d.error || 'Could not move items to Trash');
          return;
        }
        if ($('stTrashBadge')) {
          const cur = parseInt($('stTrashBadge').textContent || '0', 10) || 0;
          $('stTrashBadge').textContent = String(cur + (d.deleted_count || cloudJobIds.length));
        }
      } catch (_) {
        app.photos = prevPhotos;
        favIds = prevFavs;
        saveFavs();
        renderRecentGrid();
        renderPhotosGrid();
        showToast('Network error — restored items');
        return;
      }
    }
    showToast('Moved ' + n + (n === 1 ? ' item' : ' items') + ' to Trash (restorable for 7 days)');
  }

  // Batch F: Remix metadata. Server history stores only the style name, so
  // style/blend for creations made in this browser are kept locally (capped).
  const REMIX_META_KEY = 'celora_remix_meta_v1';
  function loadRemixMeta() {
    try { return JSON.parse(localStorage.getItem(REMIX_META_KEY) || '{}') || {}; } catch (_) { return {}; }
  }
  function saveRemixMeta(key, meta) {
    if (!key || !meta) return;
    try {
      const all = loadRemixMeta();
      all[String(key)] = Object.assign({}, all[String(key)] || {}, meta, { ts: Date.now() });
      const keys = Object.keys(all).sort((a, b) => (all[b].ts || 0) - (all[a].ts || 0));
      keys.slice(60).forEach((k) => delete all[k]);
      localStorage.setItem(REMIX_META_KEY, JSON.stringify(all));
    } catch (_) {}
  }
  function remixPhoto(photo) {
    if (!photo || !photo.url) return;
    const meta = loadRemixMeta()[String(photo.jobId || '')] || loadRemixMeta()[String(photo.url || '')] || {};
    const wanted = [photo.styleId, meta.styleId, photo.title].filter(Boolean)
      .map((x) => String(x).replace(/^AI\s*·\s*/i, '').toLowerCase());
    const hit = AI_STYLES.find((st) => wanted.includes(st.id.toLowerCase()) || wanted.includes(st.name.toLowerCase()));
    openEditor(photo, {
      tool: 'ai', aiTab: 'photo',
      aiStyle: hit ? hit.id : app.aiStyle,
      remixKey: String(photo.jobId || photo.url || ''), styleBlend: meta.styleBlend, // Fix-4
    });
    showToast(hit ? ('Remix ready — ' + hit.name + ' pre-selected') : 'Remix ready — pick a style');
  }

  function makeMediaTile(photo) {
    const tile = document.createElement('div');
    tile.className = 'media-tile';
    tile.setAttribute('role', 'listitem');
    const fKey = getPhotoFavKey(photo);
    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'celora-fav-btn' + (favIds.has(fKey) ? ' is-fav' : '');
    favBtn.title = favIds.has(fKey) ? 'Remove from Favorites' : 'Add to Favorites';
    favBtn.setAttribute('aria-label', favBtn.title + ': ' + (photo.title || 'Photo'));
    favBtn.setAttribute('aria-pressed', favIds.has(fKey) ? 'true' : 'false');
    favBtn.textContent = favIds.has(fKey) ? '★' : '☆';
    favBtn.addEventListener('click', (ev) => { ev.stopPropagation(); toggleFavPhoto(photo); });
    tile.appendChild(favBtn);
    if (photo.mediaType !== 'video' && photo.mediaType !== 'gif' && (photo.kind === 'ai' || photo.kind === 'edited' || photo.cloud)) {
      const remixBtn = document.createElement('button');
      remixBtn.type = 'button';
      remixBtn.className = 'celora-remix-btn';
      remixBtn.textContent = 'Remix';
      remixBtn.title = 'Remix this creation';
      remixBtn.addEventListener('click', (ev) => { ev.stopPropagation(); remixPhoto(photo); });
      tile.appendChild(remixBtn);
    }
    if (photo.cloud && photo.jobId) {
      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'celora-share-btn';
      shareBtn.title = 'Create expiring share link';
      shareBtn.setAttribute('aria-label', 'Create expiring share link for ' + (photo.title || 'Photo'));
      shareBtn.textContent = '↗';
      shareBtn.style.cssText = 'position:absolute;top:6px;right:6px;z-index:4;width:24px;height:24px;min-width:24px;min-height:24px;padding:0;font-size:12px;display:inline-flex;align-items:center;justify-content:center;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(8,9,11,0.56);color:#FAF8F3;backdrop-filter:blur(6px);cursor:pointer;';
      shareBtn.addEventListener('click', (ev) => { ev.stopPropagation(); shareCreation(photo.jobId); });
      tile.appendChild(shareBtn);
    }
    if (photo.mediaType === 'video') {
      const vid = document.createElement('video');
      vid.src = photo.url;
      vid.muted = true;
      vid.loop = true;
      vid.playsInline = true;
      vid.preload = 'metadata';
      vid.addEventListener('mouseenter', () => vid.play().catch(() => {}));
      vid.addEventListener('mouseleave', () => vid.pause());
      tile.appendChild(vid);
      const b = document.createElement('span');
      b.className = 'tile-badge';
      b.textContent = 'VIDEO';
      tile.appendChild(b);
    } else {
      const img = document.createElement('img');
      img.src = photo.url;
      img.alt = photo.title || 'Photo';
      img.loading = 'lazy';
      tile.appendChild(img);
      if (photo.mediaType === 'gif' || photo.cloud || photo.kind === 'edited') {
        const b = document.createElement('span');
        b.className = 'tile-badge';
        b.textContent = photo.mediaType === 'gif' ? 'GIF' : (photo.kind === 'edited' ? 'EDITED' : 'CLOUD');
        tile.appendChild(b);
      }
      if (photo.kind === 'ai') {
        const aiB = document.createElement('span');
        aiB.className = 'celora-ai-badge';
        aiB.textContent = 'AI Styled';
        tile.appendChild(aiB);
      }
    }
    if (photo.cloud && typeof photo.expiresInDays === 'number' && photo.expiresInDays <= 2) {
      const expB = document.createElement('span');
      expB.className = 'celora-exp-badge';
      expB.textContent = photo.expiresInDays <= 1 ? 'Expires today' : (photo.expiresInDays + 'd left');
      tile.appendChild(expB);
    }
    const chk = document.createElement('span');
    chk.className = 'cm-select-check';
    chk.textContent = webSelectedKeys.has(fKey) ? '✓' : '';
    tile.appendChild(chk);
    if (webSelectedKeys.has(fKey)) tile.classList.add('selected');

    // #21: a real button covering the tile makes it keyboard-operable
    // (Enter/Space) with a proper name; fav/remix/share sit above it.
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'media-tile-open';
    const selected = webSelectedKeys.has(fKey);
    openBtn.setAttribute('aria-label', webSelectMode
      ? ((selected ? 'Deselect ' : 'Select ') + (photo.title || 'Photo'))
      : ('Open ' + (photo.title || 'Photo') + ' in editor'));
    if (webSelectMode) openBtn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    tile.appendChild(openBtn);

    tile.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (!webSelectMode) webSelectMode = true;
      if (webSelectedKeys.has(fKey)) webSelectedKeys.delete(fKey);
      else webSelectedKeys.add(fKey);
      updateWebSelectBar();
      renderRecentGrid();
      renderPhotosGrid();
    });
    tile.addEventListener('click', (ev) => {
      if (ev.shiftKey && !webSelectMode) {
        webSelectMode = true;
      }
      if (webSelectMode) {
        if (webSelectedKeys.has(fKey)) webSelectedKeys.delete(fKey);
        else webSelectedKeys.add(fKey);
        updateWebSelectBar();
        renderRecentGrid();
        renderPhotosGrid();
        return;
      }
      openEditor(photo);
    });
    return tile;
  }

  function buildSelectPhotosEmptyCard(compact) {
    const wrap = document.createElement('div');
    wrap.className = 'celora-empty-drop' + (compact ? ' compact' : '');
    wrap.innerHTML =
      '<div class="celora-empty-icon"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>' +
      '<div class="celora-empty-title">Drag and drop your files</div>' +
      '<div class="celora-empty-sub">or, select files from your computer.</div>' +
      '<div class="celora-empty-actions">' +
        '<button type="button" class="celora-select-btn">+ Select photos</button>' +
        '<button type="button" class="celora-sample-btn">Try sample photo</button>' +
      '</div>';
    wrap.querySelector('.celora-select-btn').addEventListener('click', () => { if ($('stPhotoInput')) $('stPhotoInput').click(); });
    wrap.querySelector('.celora-sample-btn').addEventListener('click', () => {
      openEditor({ id: 'smp_1', title: 'Sample Portrait', url: '/static/celora_samples/sample_orig.jpg', kind: 'sample', mediaType: 'image' });
    });
    wrap.addEventListener('dragover', (ev) => { ev.preventDefault(); wrap.style.borderColor = '#60A5FA'; });
    wrap.addEventListener('dragleave', () => { wrap.style.borderColor = ''; });
    wrap.addEventListener('drop', (ev) => {
      ev.preventDefault();
      wrap.style.borderColor = '';
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
        handleLocalFiles(ev.dataTransfer.files);
      }
    });
    return wrap;
  }

  function renderRecentGrid() {
    const grid = $('stRecentGrid');
    if (!grid) return;
    const q = app.search.trim().toLowerCase();
    let list = app.photos.filter((p) => {
      if (app.recentTab === 'edits' && p.kind === 'sample') return false;
      if (q && !(p.title || '').toLowerCase().includes(q)) return false;
      return true;
    });
    grid.innerHTML = '';
    if (!list.length) {
      if (q) {
        grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);padding:18px 0;">No photos match your search.</div>';
      } else {
        grid.appendChild(buildSelectPhotosEmptyCard(true));
      }
      return;
    }
    list.slice(0, 14).forEach((p) => grid.appendChild(makeMediaTile(p)));
  }

  function renderPhotosGrid() {
    const q = app.search.trim().toLowerCase();
    const all = app.photos;
    const edited = all.filter((p) => p.kind === 'edited');
    const ai = all.filter((p) => p.kind === 'ai');

    $('albCntAll').textContent = all.length;
    $('albCntEd').textContent = edited.length;
    $('albCntAi').textContent = ai.length;

    let list = all;
    if (app.album === 'Edited') list = edited;
    else if (app.album === 'AI Stylized') list = ai;
    const mf = app.mediaFilter || 'all';
    if (mf === 'favorites') list = list.filter((p) => favIds.has(getPhotoFavKey(p)));
    if (q) list = list.filter((p) => (p.title || '').toLowerCase().includes(q));

    $('stPhotosHeading').textContent = app.album;
    $('stPhotosCount').textContent = list.length + (list.length === 1 ? ' item' : ' items');
    const rBar = $('stRetentionBar');
    const rTxt = $('stRetentionText');
    const rPill = $('stRetentionPill');
    if (rBar && rTxt && rPill) {
      const cloudOnly = all.filter((p) => p.cloud);
      if (!cloudOnly.length) {
        rBar.style.display = 'none';
      } else {
        const days = cloudOnly.map((p) => p.expiresInDays).filter((d) => typeof d === 'number' && d >= 0);
        const minDays = days.length ? Math.min.apply(null, days) : null;
        const urgentCount = days.filter((d) => d <= 2).length;
        const countLabel = cloudOnly.length + (cloudOnly.length === 1 ? ' cloud creation shown' : ' cloud creations shown');
        const expLabel = minDays === null ? 'stored up to 7 days' : (minDays <= 1 ? 'oldest expires today' : ('oldest expires in ' + minDays + ' days'));
        rTxt.textContent = countLabel + ' · ' + expLabel;
        rBar.classList.toggle('is-urgent', urgentCount > 0);
        rPill.textContent = urgentCount > 0 ? (urgentCount + ' expiring soon — save favorites') : '7-day cloud window';
        rBar.style.display = 'flex';
      }
    }
    const grid = $('stPhotosGrid');
    grid.innerHTML = '';
    if (!list.length) {
      if (q || mf !== 'all' || app.album !== 'All Photos') {
        grid.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);padding:24px 0;">No items in this filter yet.</div>';
      } else {
        grid.appendChild(buildSelectPhotosEmptyCard(false));
      }
      return;
    }
    list.forEach((p) => grid.appendChild(makeMediaTile(p)));
    updateLoadMoreBtn();
  }

  const STYLE_FAV_KEY = 'celora_fav_styles_v1';
  const STYLE_RECENT_KEY = 'celora_recent_styles_v1';
  let webStyleFilter = 'all';

  function getFavStyleSet() {
    try { return new Set(JSON.parse(localStorage.getItem(STYLE_FAV_KEY) || '[]')); } catch (_) { return new Set(); }
  }
  function toggleFavStyle(styleKey, label) {
    const s = getFavStyleSet();
    const added = !s.has(styleKey);
    if (added) s.add(styleKey); else s.delete(styleKey);
    try { localStorage.setItem(STYLE_FAV_KEY, JSON.stringify(Array.from(s))); } catch (_) {}
    showToast(added ? ('Starred "' + label + '"') : ('Removed "' + label + '" from favorites'));
    renderStylesView();
  }
  function recordRecentStyle(styleKey) {
    let arr = [];
    try { arr = JSON.parse(localStorage.getItem(STYLE_RECENT_KEY) || '[]'); } catch (_) {}
    arr = [styleKey].concat(arr.filter((k) => k !== styleKey)).slice(0, 10);
    try { localStorage.setItem(STYLE_RECENT_KEY, JSON.stringify(arr)); } catch (_) {}
  }

  function renderStylesView() {
    const grid = $('stStylesGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const favSet = getFavStyleSet();
    let recentArr = [];
    try { recentArr = JSON.parse(localStorage.getItem(STYLE_RECENT_KEY) || '[]'); } catch (_) {}
    const recentOrder = new Map(recentArr.map((k, idx) => [k, idx]));

    const cards = [];
    AI_STYLES.forEach((st) => {
      cards.push({
        key: 'ai:' + st.id,
        kind: 'ai',
        name: st.name,
        badge: st.name,
        thumb: st.thumb,
        onOpen: () => { recordRecentStyle('ai:' + st.id); openSampleOrLatest({ tool: 'ai', aiTab: 'photo', aiStyle: st.id }); },
      });
    });
    E.BUILTIN_PRESETS.slice(0, 8).forEach((pr) => {
      cards.push({
        key: 'preset:' + pr.id,
        kind: 'presets',
        name: pr.name,
        badge: 'Preset · ' + pr.name,
        thumb: '/static/celora_samples/sample_orig.jpg',
        onOpen: () => {
          if (!isProUser()) return openProGate('Pro Presets');
          recordRecentStyle('preset:' + pr.id);
          openSampleOrLatest({ tool: 'presets', presetId: pr.id });
        },
      });
    });

    let list = cards;
    if (webStyleFilter === 'favorites') list = cards.filter((c) => favSet.has(c.key));
    else if (webStyleFilter === 'recent') list = cards.filter((c) => recentOrder.has(c.key)).sort((a, b) => recentOrder.get(a.key) - recentOrder.get(b.key));
    else if (webStyleFilter === 'ai') list = cards.filter((c) => c.kind === 'ai');
    else if (webStyleFilter === 'presets') list = cards.filter((c) => c.kind === 'presets');

    if (!list.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;padding:28px 12px;text-align:center;color:var(--muted);font-size:13px;">' +
        (webStyleFilter === 'favorites' ? 'Tap ★ on any style or preset to save your favorites here.' : 'No recently used styles yet — pick any style to get started.') +
        '</div>';
      return;
    }

    list.forEach((c) => {
      const tile = document.createElement('div');
      tile.className = 'media-tile';
      tile.setAttribute('role', 'listitem');
      const isFav = favSet.has(c.key);
      tile.innerHTML = '<img src="' + escapeHtml(safeMediaUrl(c.thumb)) + '" alt="' + escapeHtml(c.name) + '" />' +
        '<button type="button" class="style-fav-btn" aria-label="Favorite ' + escapeHtml(c.name) + '" aria-pressed="' + isFav + '" style="position:absolute;top:6px;right:6px;width:24px;height:24px;min-width:24px;min-height:24px;padding:0;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(8,9,11,0.56);color:' + (isFav ? '#CDF22B' : '#FAF8F3') + ';font-size:12px;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:2;">' + (isFav ? '★' : '☆') + '</button>' +
        '<span class="tile-badge">' + escapeHtml(c.badge) + '</span>';
      tile.querySelector('.style-fav-btn').addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleFavStyle(c.key, c.name);
      });
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'media-tile-open';
      openBtn.setAttribute('aria-label', 'Open ' + c.name);
      tile.appendChild(openBtn);
      tile.addEventListener('click', c.onOpen);
      grid.appendChild(tile);
    });
  }

  function openMediaModal(photo) {
    if (!$('stMediaModal') || !$('stMediaVid') || !$('stMediaImg')) {
      showToast('Celora is now photo-only — video & GIF playback was retired.');
      return;
    }
    app.activeMediaPhoto = photo;
    $('stMediaTitle').textContent = photo.title || 'AI Creation';
    if ($('stMediaShareBtn')) $('stMediaShareBtn').style.display = (photo.cloud && photo.jobId) ? '' : 'none';
    const vid = $('stMediaVid');
    const img = $('stMediaImg');
    const dl = $('stMediaDlBtn');
    dl.href = safeMediaUrl(photo.url) || '#';
    dl.download = (photo.title || 'celorapro').replace(/\s+/g, '_') + (photo.mediaType === 'video' ? '.mp4' : '.gif');
    if (photo.mediaType === 'video') {
      img.style.display = 'none';
      vid.style.display = 'block';
      vid.src = photo.url;
      vid.play().catch(() => {});
    } else {
      vid.pause();
      vid.style.display = 'none';
      img.style.display = 'block';
      img.src = photo.url;
    }
    $('stMediaModal').classList.add('open');
  }

  // =========================================================================
  // FILE UPLOAD, DRAG-AND-DROP & CLIPBOARD PASTE
  // =========================================================================
  function ingestFiles(fileList) {
    if (!fileList || !fileList.length) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (!files.length) {
      showToast('Please select an image file');
      return;
    }
    let firstPhoto = null;
    files.forEach((file) => {
      const url = URL.createObjectURL(file);
      const item = {
        id: 'loc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        title: file.name.replace(/\.[^.]+$/, '') || 'Uploaded Photo',
        url,
        file,
        kind: 'local',
        mediaType: 'image',
        local: true,
      };
      app.photos.unshift(item);
      if (!firstPhoto) firstPhoto = item;
    });
    completeCheck('upload');
    renderRecentGrid();
    renderPhotosGrid();
    if (firstPhoto) {
      const pending = app.pendingWorkflowOpts || undefined;
      app.pendingWorkflowOpts = null;
      openEditor(firstPhoto, pending);
    }
  }

  // =========================================================================
  // DESKTOP PHOTO EDITOR
  // =========================================================================
  function openSampleOrLatest(opts) {
    const target = app.photos.find((p) => p.mediaType === 'image' && p.kind !== 'sample');
    if (target) {
      openEditor(target, opts);
      return;
    }
    app.pendingWorkflowOpts = opts || null;
    showToast('Select a photo to start');
    if ($('stPhotoInput')) $('stPhotoInput').click();
  }

  function openEditor(photo, opts) {
    clearTimeout(app._draftTimer);
    const o = opts || {};
    app.activePhoto = photo;
    app.editorOpen = true;
    app.state = E.createDefaultState();
    app.undoStack = [];
    app.removeStrokes = [];
    app.healUndoStack = [];
    app.redoStack = [];
    app.zoom = 1;
    app.panX = 0;
    app.panY = 0;
    app.splitActive = false;
    app.beforeHeld = false;
    app.eydropperActive = false;
    const reqTool = o.tool || (isProUser() ? 'edit' : 'ai');
    app.tool = (!isProUser() && (reqTool === 'edit' || reqTool === 'presets' || reqTool === 'crop')) ? 'ai' : reqTool;
    if (o.openSec) app.openSections[o.openSec] = true;
    if (o.aiTab) app.aiTab = o.aiTab;
    if (o.aiStyle) app.aiStyle = o.aiStyle;
    app.blendOriginal = o.blendOriginal || null;
    app.remixKey = o.remixKey || '';
    if (o.styleBlend != null) app.state.styleBlend = Math.max(0, Math.min(100, o.styleBlend));

    $('stEdTitle').textContent = photo.title || 'Photo';
    $('stEditorView').classList.add('open');
    $('stSplitOverlay').classList.remove('show');
    $('stSplitBtn').classList.remove('active');
    $('stBeforeCanvas').classList.remove('show');
    $('stBeforeBadge').classList.remove('show');
    updateZoomUI();
    updateToolRailUI();

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      app.sourceImg = img;
      // Draw original onto before canvas
      // Batch J: Client-side Photo Quality Pre-Check for user photos
      if (photo && photo.kind === 'local' && E && typeof E.analyzePhotoQuality === 'function') {
        const qa = E.analyzePhotoQuality(img);
        if (qa && !qa.ok && qa.warnings && qa.warnings.length) {
          setTimeout(() => showToast('Photo check: ' + qa.warnings[0]), 450);
        }
      }
      // Batch L: Restore unsaved offline draft from IndexedDB if user reopens photo
      if (photo && !o.auto && !o.presetId && E && E.offlineStore) {
        const draftKey = E.offlineStore.draftKey('web', photo.jobId || photo.id || photo.url || photo.title || 'photo');
        E.offlineStore.loadDraft(draftKey).then((saved) => {
          if (saved && saved.state && app.activePhoto === photo && app.editorOpen && !E.offlineStore.isStateModified(app.state)) {
            pushUndo(); // Fix-2: Undo reverts the draft restore
            app.state = E.mergePreset(E.createDefaultState(), saved.state);
            renderInspector();
            scheduleRender(true);
            showToast('Restored unsaved edits' + ((saved.state._draftStripped||[]).length ? ' — re-import ' + saved.state._draftStripped.join(', ') : '') + ' — Undo/Reset to revert');
          }
        }).catch(() => {});
      }
      const bc = $('stBeforeCanvas');
      if (app.blendOriginal) {
        E.renderToCanvas(img, bc, E.createDefaultState(), { maxDim: 1280, blendOriginal: app.blendOriginal, showOriginal: true });
      } else {
        E.renderToCanvas(img, bc, E.createDefaultState(), { maxDim: 1280 });
      }
      if (o.auto) {
        applyAuto();
      } else if (o.presetId) {
        const pr = E.BUILTIN_PRESETS.find((x) => x.id === o.presetId);
        if (pr) {
          pushUndo();
          app.state = E.applyPresetPreserving(app.state, pr.adj);
          completeCheck('edit');
        }
      }
      renderInspector();
      scheduleRender(true);
    };
    img.onerror = () => showToast('Could not load image');
    img.src = photo.url;
  }

  function closeEditor() {
    clearTimeout(app._draftTimer);
    app.editorOpen = false;
    app.eydropperActive = false;
    $('stEditorView').classList.remove('open');
    closeAllPopovers();
  }

  // Batch F: cap heal/source history (full data URLs) to bound memory.
  function pushHealUndo(src) {
    if (!src) return;
    app.healUndoStack.push({ src, state: E.cloneState(app.state) });
    while (app.healUndoStack.length > 8) app.healUndoStack.shift();
  }
  function popHealUndo() {
    const entry = app.healUndoStack.pop();
    if (!entry) return null;
    return typeof entry === 'string' ? { src: entry, state: null } : entry;
  }
  // Fix-2 (A4) web parity: geometry-baked AI source + no re-apply.
  function aiSourceDataUrl(maxDim, quality) {
    return E.exportImage(app.sourceImg, E.geometryOnlyState(app.state), {
      format: 'image/jpeg', quality: quality || 0.94, maxDim: maxDim || 1600,
    });
  }
  function adoptAiResultImage(img, opts) {
    app.sourceImg = img;
    app.state = E.resetGeometryAfterAi(app.state, opts || {});
  }

  function pushUndo() {
    app.undoStack.push(E.cloneState(app.state));
    if (app.undoStack.length > 40) app.undoStack.shift();
    app.redoStack = [];
  }

  function doUndo() {
    if (!app.undoStack.length) return showToast('Nothing to undo');
    app.redoStack.push(E.cloneState(app.state));
    app.state = app.undoStack.pop();
    renderInspector();
    scheduleRender(true);
  }

  function doRedo() {
    if (!app.redoStack.length) return showToast('Nothing to redo');
    app.undoStack.push(E.cloneState(app.state));
    app.state = app.redoStack.pop();
    renderInspector();
    scheduleRender(true);
  }

  function fitWebCanvasWrap() {
    const stage = $('stEdStage');
    const wrap = $('stCanvasWrap');
    const cv = $('stEditorCanvas');
    if (!stage || !wrap || !cv || !cv.width || !cv.height) return;
    const availW = Math.max(1, stage.clientWidth * 0.94);
    const availH = Math.max(1, stage.clientHeight * 0.94);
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

  function renderWebBeforeCanvas(highRes) {
    if (!app.sourceImg) return;
    const bc = $('stBeforeCanvas');
    if (!bc) return;
    const maxDim = highRes ? 1280 : 760;
    E.renderToCanvas(app.sourceImg, bc, app.state, {
      maxDim,
      showOriginal: true,
      blendOriginal: app.blendOriginal,
    });
  }

  function scheduleRender(highRes) {
    if (app.rafId) cancelAnimationFrame(app.rafId);
    app.rafId = requestAnimationFrame(() => {
      app.rafId = 0;
      if (!app.sourceImg) return;
      const canvas = $('stEditorCanvas');
      const maxDim = highRes ? 1280 : 760;
      const animT = (app._textAnimPlaying || app._textAnimScrubMs != null)
        ? (app._textAnimScrubMs != null ? app._textAnimScrubMs : (performance.now() - (app._textAnimStartMs || 0)))
        : null;
      E.renderToCanvas(app.sourceImg, canvas, app.state, {
        maxDim,
        blendOriginal: app.blendOriginal,
        animTimeMs: animT,
        forceAnimate: !!app._textAnimPlaying || app._textAnimScrubMs != null,
        onAsyncReady: () => scheduleRender(false),
      });
      if (window.CeloraTextStudio && app.state.textOverlays && app.state.textOverlays.length) {
        if (!app._ctsCanvasCtrl) {
          app._ctsCanvasCtrl = window.CeloraTextStudio.attachCanvasInteraction({
            canvas,
            getState: () => app.state,
            getActiveIndex: () => (app._activeTextIdx != null ? app._activeTextIdx : 0),
            setActiveIndex: (i) => { app._activeTextIdx = i; },
            onCommitUndo: () => pushUndo(),
            onChange: (commit) => { scheduleRender(!!commit); if (commit && app._ctsPanelApi) app._ctsPanelApi.refresh(); },
            onDoubleTapEdit: (idx) => {
              const ov = app.state.textOverlays[idx];
              if (!ov) return;
              pushUndo();
              window.CeloraTextStudio.openInlineEditor(ov.text, (val) => {
                ov.text = val;
                scheduleRender(false);
              }, () => {
                if (app._ctsPanelApi) app._ctsPanelApi.refresh();
                scheduleRender(true);
              });
            },
          });
        }
        const aIdx = app._activeTextIdx != null ? app._activeTextIdx : (app.state.textOverlays.length - 1);
        const activeOv = app.state.textOverlays[aIdx];
        if (activeOv && !app._textAnimPlaying) {
          const ctx2 = canvas.getContext('2d');
          const norm = window.CeloraTextStudio.normalizeOverlay(activeOv);
          const fontPx = Math.max(12, Math.round((norm.size / 1000) * Math.min(canvas.width, canvas.height) * 1.45));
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
            cx: norm.x * canvas.width,
            cy: norm.y * canvas.height,
            rotRad: (norm.rotation * Math.PI) / 180,
            boxW: Math.max(fontPx * 1.4, maxW) + (norm.bgStyle !== 'none' ? padX * 2 : fontPx * 0.35),
            boxH: lines.length * fontPx * norm.lineHeight + (norm.bgStyle !== 'none' ? padY * 2 : fontPx * 0.2),
          }, app._ctsCanvasCtrl && app._ctsCanvasCtrl.getSnapState());
        }
      }
      fitWebCanvasWrap();
      if (app.splitActive || app.beforeHeld) {
        renderWebBeforeCanvas(highRes);
      }
      if (app.tool === 'remove' && app.removeStrokes.length) {
        const rc = document.createElement('canvas');
        rc.width = canvas.width; rc.height = canvas.height;
        const rctx = rc.getContext('2d');
        for (let i = 0; i < app.removeStrokes.length; i++) {
          const s = app.removeStrokes[i];
          rctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
          rctx.fillStyle = s.erase ? 'rgba(0,0,0,1)' : 'rgba(239, 68, 68, 0.58)';
          rctx.beginPath();
          rctx.arc(s.x * rc.width, s.y * rc.height, Math.max(4, s.r * Math.min(rc.width, rc.height)), 0, Math.PI * 2);
          rctx.fill();
        }
        canvas.getContext('2d').drawImage(rc, 0, 0);
      }
      updateSplitClip();
      drawHistogram(canvas);
      // Batch L: debounced offline draft auto-save (snapshot now; unmodified deletes draft)
      if (app.activePhoto && E && E.offlineStore) {
        clearTimeout(app._draftTimer);
        const draftKey = E.offlineStore.draftKey('web', app.activePhoto.jobId || app.activePhoto.id || app.activePhoto.url || app.activePhoto.title || 'photo');
        const draftName = app.activePhoto.title || 'Photo';
        const snapshot = E.cloneState(app.state);
        app._draftTimer = setTimeout(() => {
          if (E.offlineStore.isStateModified(snapshot)) {
            E.offlineStore.saveDraft(draftKey, draftName, snapshot).catch(() => {});
          } else {
            E.offlineStore.deleteDraft(draftKey).catch(() => {});
          }
        }, 2500);
      }
    });
  }

  function drawHistogram(sourceCanvas) {
    const hc = $('stHistogram');
    if (!hc || !sourceCanvas.width || !sourceCanvas.height) return;
    const ctx = hc.getContext('2d');
    const w = hc.width;
    const h = hc.height;
    ctx.clearRect(0, 0, w, h);

    // Sample downscaled pixels for fast real-time RGB histogram
    const sctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    let data;
    try {
      data = sctx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height).data;
    } catch (_) {
      return;
    }
    const bins = 64;
    const rH = new Uint32Array(bins);
    const gH = new Uint32Array(bins);
    const bH = new Uint32Array(bins);
    const step = Math.max(4, Math.floor((data.length / 4) / 3600) * 4);
    for (let i = 0; i < data.length; i += step) {
      rH[data[i] >> 2]++;
      gH[data[i + 1] >> 2]++;
      bH[data[i + 2] >> 2]++;
    }
    let maxV = 1;
    for (let i = 1; i < bins - 1; i++) {
      if (rH[i] > maxV) maxV = rH[i];
      if (gH[i] > maxV) maxV = gH[i];
      if (bH[i] > maxV) maxV = bH[i];
    }

    ctx.globalCompositeOperation = 'screen';
    const drawCh = (arr, color) => {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < bins; i++) {
        const x = (i / (bins - 1)) * w;
        const y = h - Math.min(1, arr[i] / maxV) * (h - 6);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    drawCh(rH, 'rgba(239, 68, 68, 0.58)');
    drawCh(gH, 'rgba(34, 197, 94, 0.58)');
    drawCh(bH, 'rgba(59, 130, 246, 0.65)');
    ctx.globalCompositeOperation = 'source-over';
  }

  function updateZoomUI() {
    $('stZoomLbl').textContent = Math.round(app.zoom * 100) + '%';
    const wrap = $('stCanvasWrap');
    if (wrap) {
      wrap.style.transform = 'translate(' + app.panX + 'px,' + app.panY + 'px) scale(' + app.zoom + ')';
    }
  }

  function updateSplitClip() {
    const bc = $('stBeforeCanvas');
    const ov = $('stSplitOverlay');
    const line = $('stSplitLine');
    if (!bc || !ov || !line) return;
    if (app.beforeHeld) {
      renderWebBeforeCanvas(true);
      fitWebCanvasWrap();
      bc.classList.add('show');
      ov.classList.remove('show');
      bc.style.clipPath = 'inset(0 0 0 0)';
      return;
    }
    if (app.splitActive) {
      fitWebCanvasWrap();
      bc.classList.add('show');
      ov.classList.add('show');
      const pos = Math.max(2, Math.min(98, app.splitPos));
      bc.style.clipPath = 'inset(0 ' + (100 - pos) + '% 0 0)';
      line.style.left = pos + '%';
    } else {
      bc.classList.remove('show');
      ov.classList.remove('show');
      bc.style.clipPath = '';
    }
  }

  function toggleSplit() {
    app.splitActive = !app.splitActive;
    $('stSplitBtn').classList.toggle('active', app.splitActive);
    if (app.splitActive) renderWebBeforeCanvas(true);
    updateSplitClip();
  }

  function applyAuto() {
    if (!app.sourceImg) return;
    pushUndo();
    const tmp = document.createElement('canvas');
    E.renderToCanvas(app.sourceImg, tmp, E.createDefaultState(), { maxDim: 320 });
    const adj = E.computeAutoAdjustments(tmp);
    app.state = E.mergePreset(app.state, adj);
    completeCheck('edit');
    renderInspector();
    scheduleRender(true);
    showToast('Auto tone applied');
  }

  function updateToolRailUI() {
    qsa('.ed-right-rail .icon-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === app.tool);
    });
  }

  // =========================================================================
  // INSPECTOR RENDERING (EDIT / PRESETS / CROP / EXPAND / AI / MASKING / REMOVE / RETOUCH)
  // =========================================================================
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

  function makeSlider(label, value, min, max, step, defVal, extraClass, onChange, gradStyle) {
    const wrap = document.createElement('div');
    wrap.className = 'd-slider';
    const fmt = (v) => (step < 1 ? (v > 0 ? '+' : '') + Number(v).toFixed(2) : (v > 0 && min < 0 ? '+' : '') + Math.round(v));
    wrap.innerHTML = '<div class="d-slider-head"><span class="d-slider-lbl"></span><span class="d-slider-val">' + fmt(value) + '</span></div>' +
      '<input type="range" class="' + (extraClass || '') + (gradStyle ? ' grad-hsl' : '') + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '" />';
    wrap.querySelector('.d-slider-lbl').textContent = label; // Batch K fix: labels may carry untrusted LUT titles
    const valEl = qs('.d-slider-val', wrap);
    const inp = qs('input', wrap);
    if (gradStyle) {
      inp.style.background = gradStyle;
      inp.dataset.spectrum = '1';
    }

    let sliderUndoPushed = false;
    inp.addEventListener('input', () => {
      if (!sliderUndoPushed) { sliderUndoPushed = true; pushUndo(); }
      const v = parseFloat(inp.value);
      valEl.textContent = fmt(v);
      onChange(v, false);
    });
    inp.addEventListener('change', () => {
      sliderUndoPushed = false;
      const v = parseFloat(inp.value);
      onChange(v, true);
      completeCheck('edit');
    });
    inp.addEventListener('blur', () => { sliderUndoPushed = false; });
    // Double-click to reset slider to default
    const resetFn = () => {
      pushUndo();
      inp.value = defVal;
      valEl.textContent = fmt(defVal);
      onChange(defVal, true);
      showToast(label + ' reset');
    };
    inp.addEventListener('dblclick', resetFn);
    qs('.d-slider-head', wrap).addEventListener('dblclick', resetFn);
    return wrap;
  }

  function makeAccordion(id, title, onReset, buildBody) {
    const sec = document.createElement('div');
    sec.className = 'acc-sec' + (app.openSections[id] ? '' : ' collapsed');
    const head = document.createElement('div');
    head.className = 'acc-head';
    head.style.cursor = 'pointer';
    head.innerHTML = '<span>' + escapeHtml(title) + '</span>' +
      (onReset ? '<button class="acc-reset" type="button">Reset</button>' : '') +
      '<span style="color:var(--muted);font-size:11px;">' + (app.openSections[id] ? '▾' : '▸') + '</span>';

    head.addEventListener('click', (ev) => {
      if (ev.target.classList.contains('acc-reset')) {
        ev.stopPropagation();
        pushUndo();
        onReset();
        renderInspector();
        scheduleRender(true);
        showToast(title + ' reset');
        return;
      }
      app.openSections[id] = !app.openSections[id];
      sec.classList.toggle('collapsed', !app.openSections[id]);
      head.lastElementChild.textContent = app.openSections[id] ? '▾' : '▸';
    });

    const body = document.createElement('div');
    body.className = 'acc-body';
    buildBody(body);
    sec.appendChild(head);
    sec.appendChild(body);
    return sec;
  }

  function renderInspector() {
    const root = $('stInspectorBody');
    if (!root) return;
    root.innerHTML = '';

    if (app.tool === 'edit') renderEditInspector(root);
    else if (app.tool === 'presets') renderPresetsInspector(root);
    else if (app.tool === 'crop') renderCropInspector(root);
    else if (app.tool === 'ai') renderAiInspector(root);
    else if (app.tool === 'masking') renderMaskingInspector(root);
    else if (app.tool === 'remove') renderRemoveInspector(root);
    else if (app.tool === 'retouch') renderRetouchInspector(root);
    else if (app.tool === 'enhance') renderEnhanceInspector(root);
    else if (app.tool === 'layers') renderLayersInspector(root);
  }

  function renderEditInspector(root) {
    // Quick row: Auto | B&W | HDR
    const quick = document.createElement('div');
    quick.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;';
    const mkBtn = (label, active, fn) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (active ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };
    quick.appendChild(mkBtn('Auto', false, applyAuto));
    quick.appendChild(mkBtn('B&W', !!app.state.bw, () => {
      pushUndo(); app.state.bw = app.state.bw ? 0 : 1; renderInspector(); scheduleRender(true);
    }));
    quick.appendChild(mkBtn('HDR', !!app.state.hdr, () => {
      pushUndo(); app.state.hdr = app.state.hdr ? 0 : 1; renderInspector(); scheduleRender(true);
    }));
    root.appendChild(quick);

    // Profile selector
    const profRow = document.createElement('div');
    profRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:10px;border-bottom:1px solid var(--border);margin-bottom:4px;';
    profRow.innerHTML = '<span style="font-size:12px;color:var(--muted);">Profile</span>';
    const sel = document.createElement('select');
    sel.style.cssText = 'background:var(--panel-2);border:1px solid var(--border-hi);border-radius:8px;padding:5px 8px;font-size:12.5px;color:var(--text);flex:1;max-width:190px;';
    E.PROFILES.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      if (p.id === app.state.profile) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => {
      pushUndo();
      app.state.profile = sel.value;
      scheduleRender(true);
    });
    profRow.appendChild(sel);
    root.appendChild(profRow);

    // 1. LIGHT + INLINE POINT CURVE
    root.appendChild(makeAccordion('light', 'Light', () => {
      const d = E.createDefaultState();
      ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'].forEach((k) => { app.state[k] = d[k]; });
      app.state.curves = d.curves;
    }, (body) => {
      body.appendChild(makeSlider('Exposure', app.state.exposure, -3, 3, 0.05, 0, '', (v, f) => { app.state.exposure = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Contrast', app.state.contrast, -100, 100, 1, 0, '', (v, f) => { app.state.contrast = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Highlights', app.state.highlights, -100, 100, 1, 0, '', (v, f) => { app.state.highlights = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Shadows', app.state.shadows, -100, 100, 1, 0, '', (v, f) => { app.state.shadows = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Whites', app.state.whites, -100, 100, 1, 0, '', (v, f) => { app.state.whites = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Blacks', app.state.blacks, -100, 100, 1, 0, '', (v, f) => { app.state.blacks = v; scheduleRender(f); }));

      const curveToggle = document.createElement('button');
      curveToggle.className = 'pill-btn ghost';
      curveToggle.style.cssText = 'width:100%;justify-content:center;margin-top:4px;';
      curveToggle.textContent = app.showCurve ? 'Hide Point Curve' : 'Point Curve';
      curveToggle.addEventListener('click', () => { app.showCurve = !app.showCurve; renderInspector(); });
      body.appendChild(curveToggle);
      if (app.showCurve) body.appendChild(buildPointCurveWidget());
    }));

    // 2. COLOR + EYEDROPPER + 8-COLOR MIXER + 3-WHEEL GRADING TRIANGLE
    root.appendChild(makeAccordion('color', 'Color', () => {
      const d = E.createDefaultState();
      app.state.temp = 0; app.state.tint = 0; app.state.vibrance = 0; app.state.saturation = 0;
      app.state.hsl = d.hsl; app.state.grading = d.grading;
    }, (body) => {
      const wbRow = document.createElement('div');
      wbRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;';
      wbRow.innerHTML = '<span style="font-size:12px;color:var(--muted);">White Balance</span>';
      const eyeBtn = document.createElement('button');
      eyeBtn.className = 'pill-btn ' + (app.eydropperActive ? '' : 'ghost');
      eyeBtn.textContent = app.eydropperActive ? 'Click Neutral Pixel' : 'Eyedropper';
      eyeBtn.addEventListener('click', () => {
        app.eydropperActive = !app.eydropperActive;
        $('stEditorCanvas').style.cursor = app.eydropperActive ? 'crosshair' : '';
        renderInspector();
      });
      wbRow.appendChild(eyeBtn);
      body.appendChild(wbRow);

      body.appendChild(makeSlider('Temp', app.state.temp, -100, 100, 1, 0, 'grad-temp', (v, f) => { app.state.temp = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Tint', app.state.tint, -100, 100, 1, 0, 'grad-tint', (v, f) => { app.state.tint = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Vibrance', app.state.vibrance, -100, 100, 1, 0, 'grad-vib', (v, f) => { app.state.vibrance = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Saturation', app.state.saturation, -100, 100, 1, 0, 'grad-sat', (v, f) => { app.state.saturation = v; scheduleRender(f); }));

      // 8-Color Mixer
      const mixTitle = document.createElement('div');
      mixTitle.style.cssText = 'font-size:11.5px;color:var(--muted);margin:12px 0 4px;font-weight:600;';
      mixTitle.textContent = 'COLOR MIXER';
      body.appendChild(mixTitle);

      const hslRow = document.createElement('div');
      hslRow.className = 'hsl-row';
      E.HSL_CHANNELS.forEach((ch) => {
        const dot = document.createElement('button');
        dot.className = 'hsl-c' + (ch.id === app.activeHsl ? ' active' : '');
        dot.style.setProperty('--c', ch.hex);
        dot.title = ch.label;
        dot.addEventListener('click', () => { app.activeHsl = ch.id; renderInspector(); });
        hslRow.appendChild(dot);
      });
      body.appendChild(hslRow);

      const curHsl = app.state.hsl[app.activeHsl];
      const hslGrads = hslGradientsFor(app.activeHsl);
      body.appendChild(makeSlider('Hue', curHsl.h, -100, 100, 1, 0, '', (v, f) => { curHsl.h = v; scheduleRender(f); }, hslGrads.hue));
      body.appendChild(makeSlider('Saturation', curHsl.s, -100, 100, 1, 0, '', (v, f) => { curHsl.s = v; scheduleRender(f); }, hslGrads.sat));
      body.appendChild(makeSlider('Luminance', curHsl.l, -100, 100, 1, 0, '', (v, f) => { curHsl.l = v; scheduleRender(f); }, hslGrads.lum));

      // 3-Wheel Grading Triangle
      const grTitle = document.createElement('div');
      grTitle.style.cssText = 'font-size:11.5px;color:var(--muted);margin:12px 0 6px;font-weight:600;';
      grTitle.textContent = 'COLOR GRADING';
      body.appendChild(grTitle);
      body.appendChild(buildThreeWheelsTriangle());
    }));

    // 3. EFFECTS + GRAIN + GLOW
    root.appendChild(makeAccordion('effects', 'Effects', () => {
      app.state.texture = 0; app.state.clarity = 0; app.state.dehaze = 0; app.state.vignette = 0;
      app.state.grain = 0; app.state.glow = 0;
    }, (body) => {
      body.appendChild(makeSlider('Texture', app.state.texture, -100, 100, 1, 0, '', (v, f) => { app.state.texture = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Clarity', app.state.clarity, -100, 100, 1, 0, '', (v, f) => { app.state.clarity = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Dehaze', app.state.dehaze, -100, 100, 1, 0, '', (v, f) => { app.state.dehaze = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Vignette', app.state.vignette, -100, 100, 1, 0, '', (v, f) => { app.state.vignette = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Grain', app.state.grain, 0, 100, 1, 0, '', (v, f) => { app.state.grain = v; scheduleRender(f); }));
      if (app.state.glow > 0) {
        const gsRow = document.createElement('div');
        gsRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin:4px 0 8px;';
        gsRow.innerHTML = '<span style="font-size:12px;color:var(--muted);">Glow Style</span>' +
          '<select id="stGlowStyleSel" style="background:rgba(255,255,255,0.08);border:1px solid var(--border);border-radius:8px;padding:4px 8px;font-size:12px;color:var(--text);">' +
          '<option value="Bloom">Bloom</option><option value="Diffusion">Diffusion</option><option value="Halation">Halation</option><option value="Motion">Motion</option><option value="Streak">Streak</option></select>';
        const gSel = gsRow.querySelector('#stGlowStyleSel');
        gSel.value = app.state.glowStyle || 'Bloom';
        gSel.addEventListener('change', () => { pushUndo(); app.state.glowStyle = gSel.value; scheduleRender(true); });
        body.appendChild(gsRow);
      }
      body.appendChild(makeSlider('Glow', app.state.glow, 0, 100, 1, 0, '', (v, f) => {
        const wasZero = (app.state.glow || 0) === 0;
        app.state.glow = v;
        scheduleRender(f);
        if (f && ((wasZero && v > 0) || (!wasZero && v === 0))) renderInspector();
      }));
      if (app.state.glow > 0) {
        body.appendChild(makeSlider('Glow Range', app.state.glowRange != null ? app.state.glowRange : 50, 0, 100, 1, 50, '', (v, f) => { app.state.glowRange = v; scheduleRender(f); }));
        body.appendChild(makeSlider('Glow Spread', app.state.glowSpread, 0, 100, 1, 50, '', (v, f) => { app.state.glowSpread = v; scheduleRender(f); }));
        body.appendChild(makeSlider('Glow Warmth', app.state.glowWarmth, -100, 100, 1, 0, '', (v, f) => { app.state.glowWarmth = v; scheduleRender(f); }));
      }
    }));

    // 3B. Celora Pro Text Studio (59 Fonts, Direct Manipulation, 15 Kinetic Animations + GIF)
    function toggleWebTextAnim(forcePlay) {
      const next = forcePlay !== undefined ? !!forcePlay : !app._textAnimPlaying;
      app._textAnimPlaying = next;
      app._textAnimScrubMs = null;
      if (app._textAnimRaf) { cancelAnimationFrame(app._textAnimRaf); app._textAnimRaf = 0; }
      if (next) {
        app._textAnimStartMs = performance.now();
        const tick = () => {
          if (!app._textAnimPlaying || !app.editorOpen) { app._textAnimRaf = 0; return; }
          scheduleRender(false);
          app._textAnimRaf = requestAnimationFrame(tick);
        };
        app._textAnimRaf = requestAnimationFrame(tick);
      } else {
        scheduleRender(true);
      }
    }
    async function exportWebAnimatedGif(onProgress) {
      if (!app.sourceImg || !window.CeloraTextStudio) return;
      const baseC = document.createElement('canvas');
      E.renderToCanvas(app.sourceImg, baseC, app.state, { maxDim: 720, blendOriginal: app.blendOriginal, isExport: true, skipTextOverlays: true });
      try {
        const blob = await window.CeloraTextStudio.exportAnimatedGif({
          baseCanvas: baseC,
          state: app.state,
          fps: 18,
          maxDim: 720,
          onProgress,
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'celora_animated_text_' + Date.now() + '.gif';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast('Exported Animated GIF!');
      } catch (err) {
        showToast('GIF export failed: ' + (err && err.message ? err.message : 'try again'));
      } finally {
        baseC.width = 0; baseC.height = 0;
      }
    }
    root.appendChild(makeAccordion('creative_text', 'Text Studio (59 Fonts)', () => {
      toggleWebTextAnim(false);
      app.state.textOverlays = [];
    }, (body) => {
      if (!Array.isArray(app.state.textOverlays)) app.state.textOverlays = [];
      if (window.CeloraTextStudio && typeof window.CeloraTextStudio.mountPanel === 'function') {
        app._ctsPanelApi = window.CeloraTextStudio.mountPanel(body, {
          getState: () => app.state,
          getActiveIndex: () => (app._activeTextIdx != null ? app._activeTextIdx : 0),
          setActiveIndex: (i) => { app._activeTextIdx = i; },
          onCommitUndo: () => pushUndo(),
          onUpdate: (commit) => scheduleRender(!!commit),
          isPlaying: () => !!app._textAnimPlaying,
          getTimeMs: () => (app._textAnimScrubMs != null ? app._textAnimScrubMs : (app._textAnimPlaying ? (performance.now() - (app._textAnimStartMs || 0)) : 0)),
          onPlayToggle: (forcePlay) => toggleWebTextAnim(forcePlay),
          onScrub: (ms) => { app._textAnimPlaying = false; app._textAnimScrubMs = ms; scheduleRender(false); },
          onExportGif: exportWebAnimatedGif,
        });
      }
    }));

    root.appendChild(makeAccordion('creative_blend', 'Double Exposure', () => {
      app.state.doubleExp = { enabled: false, mode: 'screen', opacity: 50, imgId: '' };
    }, (body) => {
      const de = app.state.doubleExp || (app.state.doubleExp = { enabled: false, mode: 'screen', opacity: 50, imgId: '' });
      const pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.className = 'pill-btn ghost';
      pickBtn.style.cssText = 'width:100%;justify-content:center;font-size:12px;margin-bottom:8px;';
      pickBtn.textContent = de.enabled ? 'Change Overlay Photo' : 'Pick Second Photo to Blend';
      pickBtn.addEventListener('click', () => {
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
            de.imgId = E.registerOverlayImage(im);
            de.enabled = true;
            renderInspector();
            scheduleRender(true);
            showToast('Double Exposure layer added');
          };
          im.onerror = () => { URL.revokeObjectURL(url); showToast('Could not load overlay photo'); };
          im.src = url;
        };
        inp.click();
      });
      body.appendChild(pickBtn);
      if (de.enabled) {
        const modes = document.createElement('div');
        modes.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px;';
        [['screen', 'Screen'], ['multiply', 'Multiply'], ['overlay', 'Overlay'], ['lighten', 'Lighten'], ['soft-light', 'Soft']].forEach(([m, lbl]) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pill-btn ' + (de.mode === m ? '' : 'ghost');
          b.style.cssText = 'font-size:11px;padding:4px 8px;';
          b.textContent = lbl;
          b.addEventListener('click', () => { pushUndo(); de.mode = m; renderInspector(); scheduleRender(true); });
          modes.appendChild(b);
        });
        body.appendChild(modes);
        body.appendChild(makeSlider('Blend Opacity', de.opacity, 0, 100, 1, 50, '%', (v, f) => { de.opacity = v; scheduleRender(f); }));
      }
    }));

    // 4. LENS BLUR
    root.appendChild(makeAccordion('blur', 'Lens Blur', () => {
      app.state.blur = 0; app.state.blurFeather = 50;
    }, (body) => {
      body.appendChild(makeSlider('Blur Amount', app.state.blur, 0, 100, 1, 0, '', (v, f) => { app.state.blur = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Focus Feather', app.state.blurFeather, 0, 100, 1, 50, '', (v, f) => { app.state.blurFeather = v; scheduleRender(f); }));
    }));

    // 5. DETAIL (Sharpening + Noise Reduction + Color Noise)
    root.appendChild(makeAccordion('detail', 'Detail', () => {
      app.state.sharpening = 0; app.state.noiseLum = 0; app.state.noiseDetail = 50; app.state.noiseContrast = 0;
      app.state.colorNoise = 0; app.state.colorNoiseDetail = 50; app.state.colorNoiseSmooth = 50;
    }, (body) => {
      body.appendChild(makeSlider('Sharpening', app.state.sharpening, 0, 100, 1, 0, '', (v, f) => { app.state.sharpening = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Noise Reduction', app.state.noiseLum, 0, 100, 1, 0, '', (v, f) => { app.state.noiseLum = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Preserve Detail', app.state.noiseDetail, 0, 100, 1, 50, '', (v, f) => { app.state.noiseDetail = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Contrast', app.state.noiseContrast, 0, 100, 1, 0, '', (v, f) => { app.state.noiseContrast = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Color Noise', app.state.colorNoise, 0, 100, 1, 0, '', (v, f) => { app.state.colorNoise = v; scheduleRender(f); }));
      body.appendChild(makeSlider('Smoothness', app.state.colorNoiseSmooth, 0, 100, 1, 50, '', (v, f) => { app.state.colorNoiseSmooth = v; scheduleRender(f); }));
    }));

    // 6. OPTICS
    root.appendChild(makeAccordion('optics', 'Optics', () => {
      app.state.opticCA = 0; app.state.opticLens = 0;
    }, (body) => {
      const mkCheck = (label, key) => {
        const row = document.createElement('label');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:6px 0;font-size:12.5px;cursor:pointer;';
        row.innerHTML = '<span>' + escapeHtml(label) + '</span><input type="checkbox" ' + (app.state[key] ? 'checked' : '') + ' />';
        qs('input', row).addEventListener('change', (ev) => {
          pushUndo(); app.state[key] = ev.target.checked ? 1 : 0; scheduleRender(true);
        });
        return row;
      };
      body.appendChild(mkCheck('Remove Chromatic Aberration', 'opticCA'));
      body.appendChild(mkCheck('Enable Lens Corrections', 'opticLens'));
    }));
  }

  function buildPointCurveWidget() {
    const box = document.createElement('div');
    box.style.cssText = 'margin-top:10px;background:var(--panel-2);border:1px solid var(--border);border-radius:10px;padding:8px;';
    const tabs = document.createElement('div');
    tabs.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;';
    const chs = [
      { id: 'rgb', label: 'RGB', col: '#F5F5F7' },
      { id: 'r', label: 'R', col: '#EF4444' },
      { id: 'g', label: 'G', col: '#22C55E' },
      { id: 'b', label: 'B', col: '#3B82F6' },
    ];
    chs.forEach((c) => {
      const b = document.createElement('button');
      b.className = 'tab-chip' + (app.activeCurveCh === c.id ? ' active' : '');
      b.textContent = c.label;
      b.addEventListener('click', () => { app.activeCurveCh = c.id; renderInspector(); });
      tabs.appendChild(b);
    });
    box.appendChild(tabs);

    const cv = document.createElement('canvas');
    cv.width = 264; cv.height = 170;
    cv.style.cssText = 'width:100%;height:170px;display:block;cursor:crosshair;border-radius:6px;background:#09090B;';
    box.appendChild(cv);

    const draw = () => {
      const ctx = cv.getContext('2d');
      const w = cv.width, h = cv.height;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo((w * i) / 4, 0); ctx.lineTo((w * i) / 4, h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, (h * i) / 4); ctx.lineTo(w, (h * i) / 4); ctx.stroke();
      }
      const pts = app.state.curves[app.activeCurveCh];
      const lut = E.buildCurveLUT(pts);
      const col = (chs.find((c) => c.id === app.activeCurveCh) || chs[0]).col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        const y = h - (lut[i] / 255) * h;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      pts.forEach((p) => {
        ctx.beginPath();
        ctx.arc(p[0] * w, (1 - p[1]) * h, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#0B0B0D';
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    };

    let dragIdx = -1;
    const getPos = (ev) => {
      const r = cv.getBoundingClientRect();
      return [
        Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)),
        Math.max(0, Math.min(1, 1 - (ev.clientY - r.top) / r.height)),
      ];
    };
    cv.addEventListener('pointerdown', (ev) => {
      const [nx, ny] = getPos(ev);
      const pts = app.state.curves[app.activeCurveCh];
      let best = -1, bestD = 0.08;
      pts.forEach((p, idx) => {
        const d = Math.hypot(p[0] - nx, p[1] - ny);
        if (d < bestD) { bestD = d; best = idx; }
      });
      pushUndo();
      if (best === -1) {
        pts.push([nx, ny]);
        pts.sort((a, b) => a[0] - b[0]);
        dragIdx = pts.findIndex((p) => p[0] === nx && p[1] === ny);
      } else {
        dragIdx = best;
      }
      cv.setPointerCapture(ev.pointerId);
      draw();
      scheduleRender(false);
    });
    cv.addEventListener('pointermove', (ev) => {
      if (dragIdx < 0) return;
      const [nx, ny] = getPos(ev);
      const pts = app.state.curves[app.activeCurveCh];
      if (dragIdx === 0) pts[0][1] = ny;
      else if (dragIdx === pts.length - 1) pts[dragIdx][1] = ny;
      else {
        const lo = pts[dragIdx - 1][0] + 0.02;
        const hi = pts[dragIdx + 1][0] - 0.02;
        pts[dragIdx][0] = Math.max(lo, Math.min(hi, nx));
        pts[dragIdx][1] = ny;
      }
      draw();
      scheduleRender(false);
    });
    cv.addEventListener('pointerup', () => {
      if (dragIdx >= 0) { dragIdx = -1; scheduleRender(true); }
    });
    draw();
    return box;
  }

  function buildThreeWheelsTriangle() {
    const wrap = document.createElement('div');
    wrap.className = 'wheels-triangle';
    const mkWheel = (key, label) => {
      const box = document.createElement('div');
      box.className = 'mini-wheel-box';
      const wheel = document.createElement('div');
      wheel.className = 'mini-wheel';
      const knob = document.createElement('div');
      knob.className = 'mini-wheel-knob';
      wheel.appendChild(knob);
      box.appendChild(wheel);
      const lbl = document.createElement('span');
      lbl.textContent = label;
      box.appendChild(lbl);

      const syncKnob = () => {
        const g = app.state.grading[key];
        const rad = (g.h * Math.PI) / 180;
        const dist = (g.s / 100) * 42;
        knob.style.left = (50 + Math.cos(rad) * dist) + '%';
        knob.style.top = (50 + Math.sin(rad) * dist) + '%';
      };
      syncKnob();

      const applyPt = (ev, final) => {
        const r = wheel.getBoundingClientRect();
        const dx = (ev.clientX - (r.left + r.width / 2)) / (r.width / 2);
        const dy = (ev.clientY - (r.top + r.height / 2)) / (r.height / 2);
        const sat = Math.min(1, Math.hypot(dx, dy)) * 100;
        let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (hue < 0) hue += 360;
        app.state.grading[key].h = Math.round(hue);
        app.state.grading[key].s = Math.round(sat);
        syncKnob();
        scheduleRender(final);
      };
      let dragging = false;
      wheel.addEventListener('pointerdown', (ev) => {
        pushUndo(); dragging = true; wheel.setPointerCapture(ev.pointerId); applyPt(ev, false);
      });
      wheel.addEventListener('pointermove', (ev) => { if (dragging) applyPt(ev, false); });
      wheel.addEventListener('pointerup', (ev) => { if (dragging) { dragging = false; applyPt(ev, true); } });
      wheel.addEventListener('dblclick', () => {
        pushUndo(); app.state.grading[key] = { h: 0, s: 0, l: 0 }; syncKnob(); scheduleRender(true); showToast(label + ' wheel reset');
      });
      return box;
    };

    const topRow = document.createElement('div');
    topRow.className = 'wheels-row';
    topRow.appendChild(mkWheel('midtones', 'Midtones'));
    const botRow = document.createElement('div');
    botRow.className = 'wheels-row';
    botRow.appendChild(mkWheel('shadows', 'Shadows'));
    botRow.appendChild(mkWheel('highlights', 'Highlights'));
    wrap.appendChild(topRow);
    wrap.appendChild(botRow);
    return wrap;
  }


  // Batch O: edit stack, Recipes, templates/stickers/fonts, brand kit, bg studio
  let _stackDisabled = {};
  function _loadRecipes() {
    try { return E.sanitizeRecipeList(JSON.parse(localStorage.getItem('celora_recipes_v1') || '[]')); } catch (_) { return []; }
  }
  function _saveRecipes(list) {
    try { localStorage.setItem('celora_recipes_v1', JSON.stringify(E.sanitizeRecipeList(list))); return true; } catch (_) { return false; }
  }
  function _loadBrand() {
    try { return E.sanitizeBrandKit(JSON.parse(localStorage.getItem('celora_brand_v1') || 'null')); } catch (_) { return E.sanitizeBrandKit(null); }
  }
  // C-4: Auto & Named Versions + Category-Selective Copy Settings (Web Studio)
  function _webVersionsKey() {
    const k = (app.activePhoto && (app.activePhoto.id || app.activePhoto.name)) || 'studio_photo';
    return 'celora_versions_v1:' + String(k).slice(0, 80);
  }
  function _loadWebVersions() {
    try {
      const arr = JSON.parse(localStorage.getItem(_webVersionsKey()) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }
  function _saveWebVersions(list) {
    try { localStorage.setItem(_webVersionsKey(), JSON.stringify((list || []).slice(-12))); } catch (_) {}
  }
  function _slimVersionState(st) {
    const c = E.cloneState(st);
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
  function _recordWebVersion(label, isAuto) {
    const list = _loadWebVersions();
    const clean = String(label || 'Version').trim().slice(0, 40) || 'Version';
    const entry = { id: 'v_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), label: clean, auto: !!isAuto, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), state: _slimVersionState(app.state) };
    const filtered = isAuto ? list.filter((v) => !(v.auto && v.label === clean)) : list;
    filtered.push(entry);
    _saveWebVersions(filtered);
    return filtered;
  }
  function _openWebSaveVersionModal() {
    let modal = document.getElementById('stSaveVersionModal');
    if (modal) modal.remove();
    const defName = 'Version ' + (_loadWebVersions().length + 1);
    modal = document.createElement('div');
    modal.id = 'stSaveVersionModal';
    modal.className = 'modal-bg open';
    modal.innerHTML =
      '<div class="modal-card" style="max-width:360px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
          '<h3 style="margin:0;font-size:16px;">Save Named Version</h3>' +
          '<button type="button" id="stSvClose" class="icon-btn" aria-label="Close">✕</button>' +
        '</div>' +
        '<p style="margin:0 0 10px;font-size:12px;color:var(--muted);">Snapshot your current adjustments so you can restore this look anytime.</p>' +
        '<input type="text" id="stSvNameInput" maxlength="40" placeholder="e.g. Warm Film" style="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:rgba(255,255,255,0.06);color:var(--text);font-size:13.5px;margin-bottom:14px;box-sizing:border-box;" />' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;">' +
          '<button type="button" class="pill-btn ghost" id="stSvCancel">Cancel</button>' +
          '<button type="button" class="pill-btn primary" id="stSvConfirm">Save Version</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
    const inp = modal.querySelector('#stSvNameInput');
    inp.value = defName;
    const close = () => modal.remove();
    const save = () => {
      const name = (inp.value || '').trim() || defName;
      _recordWebVersion(name, false);
      close();
      renderInspector();
      showToast('Saved version "' + name + '"');
    };
    modal.querySelector('#stSvClose').addEventListener('click', close);
    modal.querySelector('#stSvCancel').addEventListener('click', close);
    modal.querySelector('#stSvConfirm').addEventListener('click', save);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') save(); if (ev.key === 'Escape') close(); });
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  }

  function openWebCopySettingsDialog() {
    let modal = document.getElementById('stCopySettingsModal');
    if (modal) modal.remove();
    const modified = new Set(E.detectModifiedCategories(app.state));
    const selected = new Set(modified.size ? Array.from(modified) : E.COPY_CATEGORIES.map((c) => c.id));

    modal = document.createElement('div');
    modal.id = 'stCopySettingsModal';
    modal.className = 'modal-bg open';
    modal.innerHTML =
      '<div class="modal-card" style="max-width:380px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
          '<h3 style="margin:0;font-size:16px;">Copy Settings</h3>' +
          '<button type="button" id="stCopySetClose" class="icon-btn" aria-label="Close">✕</button>' +
        '</div>' +
        '<p style="margin:0 0 10px;font-size:12px;color:var(--muted);">Choose which edit categories to copy so pasting never overwrites unrelated adjustments.</p>' +
        '<div style="display:flex;gap:6px;margin-bottom:12px;">' +
          '<button type="button" class="tab-chip" id="stCopyModChip">Modified</button>' +
          '<button type="button" class="tab-chip" id="stCopyAllChip">All</button>' +
          '<button type="button" class="tab-chip" id="stCopyNoneChip">None</button>' +
        '</div>' +
        '<div id="stCopyCatList" style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px;"></div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;">' +
          '<button type="button" class="pill-btn ghost" id="stCopySetCancel">Cancel</button>' +
          '<button type="button" class="pill-btn primary" id="stCopySetConfirm">Copy Selected</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);

    const listEl = modal.querySelector('#stCopyCatList');
    function renderChecks() {
      listEl.innerHTML = '';
      E.COPY_CATEGORIES.forEach((cat) => {
        const lbl = document.createElement('label');
        lbl.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;cursor:pointer;font-size:13px;';
        const left = document.createElement('span');
        left.style.cssText = 'display:flex;align-items:center;gap:8px;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selected.has(cat.id);
        cb.dataset.catId = cat.id;
        cb.addEventListener('change', () => {
          if (cb.checked) selected.add(cat.id); else selected.delete(cat.id);
        });
        left.appendChild(cb);
        const nm = document.createElement('span');
        nm.textContent = cat.label;
        left.appendChild(nm);
        lbl.appendChild(left);
        if (modified.has(cat.id)) {
          const dot = document.createElement('span');
          dot.textContent = 'Edited';
          dot.style.cssText = 'font-size:10.5px;color:#F4C95D;font-weight:600;';
          lbl.appendChild(dot);
        }
        listEl.appendChild(lbl);
      });
    }
    renderChecks();

    const close = () => modal.remove();
    modal.querySelector('#stCopySetClose').addEventListener('click', close);
    modal.querySelector('#stCopySetCancel').addEventListener('click', close);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
    modal.querySelector('#stCopyModChip').addEventListener('click', () => {
      selected.clear();
      (modified.size ? modified : new Set(E.COPY_CATEGORIES.map((c) => c.id))).forEach((id) => selected.add(id));
      renderChecks();
    });
    modal.querySelector('#stCopyAllChip').addEventListener('click', () => {
      E.COPY_CATEGORIES.forEach((c) => selected.add(c.id));
      renderChecks();
    });
    modal.querySelector('#stCopyNoneChip').addEventListener('click', () => {
      selected.clear();
      renderChecks();
    });
    modal.querySelector('#stCopySetConfirm').addEventListener('click', () => {
      const ids = Array.from(selected);
      if (!ids.length) return showToast('Select at least one category');
      app.copiedState = E.extractCategoryPatch(app.state, ids);
      persistCopiedRecipe();
      close();
      showToast('Copied ' + ids.length + (ids.length === 1 ? ' category' : ' categories'));
    });
  }

  function renderWebVersionsCard(body) {
    const card = document.createElement('div');
    card.id = 'stVersionsCard';
    card.style.cssText = 'margin:0 0 10px;padding:10px;border:1px solid var(--border);border-radius:12px;background:rgba(255,255,255,0.02);';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;';
    const title = document.createElement('strong');
    title.style.fontSize = '12.5px';
    title.textContent = 'Versions';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.id = 'stSaveNamedVersionBtn';
    saveBtn.className = 'pill-btn ghost';
    saveBtn.style.cssText = 'font-size:11px;padding:4px 9px;';
    saveBtn.textContent = '+ Save Version';
    saveBtn.addEventListener('click', () => _openWebSaveVersionModal());
    head.appendChild(title);
    head.appendChild(saveBtn);
    card.appendChild(head);

    const list = _loadWebVersions();
    const rowOrig = document.createElement('div');
    rowOrig.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 0;border-top:1px solid var(--border);font-size:12px;';
    const origLbl = document.createElement('span');
    origLbl.textContent = 'Original (Unedited)';
    origLbl.style.color = 'var(--muted)';
    const origBtn = document.createElement('button');
    origBtn.type = 'button';
    origBtn.className = 'pill-btn ghost';
    origBtn.style.cssText = 'font-size:11px;padding:3px 8px;';
    origBtn.textContent = 'Restore';
    origBtn.addEventListener('click', () => {
      pushUndo();
      app.state = E.createDefaultState();
      app._activePreset = null;
      renderInspector();
      scheduleRender(true);
      showToast('Restored Original');
    });
    rowOrig.appendChild(origLbl);
    rowOrig.appendChild(origBtn);
    card.appendChild(rowOrig);

    list.slice().reverse().slice(0, 6).forEach((ver) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 0;border-top:1px solid var(--border);font-size:12px;';
      const left = document.createElement('div');
      left.style.cssText = 'min-width:0;overflow:hidden;';
      const lbl = document.createElement('div');
      lbl.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500;';
      lbl.textContent = (ver.auto ? 'Auto · ' : '') + ver.label;
      const tm = document.createElement('div');
      tm.style.cssText = 'font-size:10.5px;color:var(--muted);';
      tm.textContent = ver.time || '';
      left.appendChild(lbl);
      left.appendChild(tm);
      const acts = document.createElement('div');
      acts.style.cssText = 'display:flex;gap:4px;flex-shrink:0;';
      const rBtn = document.createElement('button');
      rBtn.type = 'button';
      rBtn.className = 'pill-btn ghost';
      rBtn.style.cssText = 'font-size:11px;padding:3px 8px;';
      rBtn.textContent = 'Restore';
      rBtn.addEventListener('click', () => {
        pushUndo();
        app.state = E.cloneState(ver.state);
        renderInspector();
        scheduleRender(true);
        showToast('Restored "' + ver.label + '"');
      });
      acts.appendChild(rBtn);
      const dBtn = document.createElement('button');
      dBtn.type = 'button';
      dBtn.className = 'pill-btn ghost';
      dBtn.style.cssText = 'font-size:11px;padding:3px 6px;color:#F87171;';
      dBtn.textContent = '×';
      dBtn.setAttribute('aria-label', 'Delete version');
      dBtn.addEventListener('click', () => {
        const next = _loadWebVersions().filter((x) => x.id !== ver.id);
        _saveWebVersions(next);
        renderInspector();
      });
      acts.appendChild(dBtn);
      row.appendChild(left);
      row.appendChild(acts);
      card.appendChild(row);
    });
    body.appendChild(card);
  }

  function renderBatchOPanel(body) {
    renderWebVersionsCard(body);
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin:4px 0 14px;padding:12px;border:1px solid var(--border,rgba(255,255,255,.12));border-radius:14px;';
    const head = document.createElement('div');
    head.style.cssText = 'font-weight:700;margin-bottom:8px;';
    head.textContent = '✦ Stack · Recipes · Templates';
    wrap.appendChild(head);
    const mkBtn = (label, fn) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ghost'; b.type = 'button';
      b.style.cssText = 'min-height:44px;justify-content:center;';
      b.textContent = label; b.addEventListener('click', fn); return b;
    };
    const row = (cols) => { const d = document.createElement('div'); d.style.cssText = 'display:grid;grid-template-columns:repeat(' + cols + ',1fr);gap:6px;margin-bottom:8px;'; return d; };
    const note = (txt) => { const d = document.createElement('div'); d.style.cssText = 'font-size:11.5px;color:var(--muted);margin:8px 0 6px;'; d.textContent = txt; return d; };

    // Non-destructive edit stack
    wrap.appendChild(note('Edit stack — toggle a step off/on, nothing is destroyed'));
    const stack = E.deriveEditStack(app.state, _stackDisabled);
    if (!stack.length) wrap.appendChild(note('No edits yet — make an edit and it appears here.'));
    stack.forEach((step) => {
      const b = mkBtn((step.enabled ? '● ' : '○ ') + step.label, () => {
        pushUndo();
        const res = E.toggleStackGroup(app.state, step.id, _stackDisabled[step.id] || null);
        app.state = res.state;
        if (res.snapshot) _stackDisabled[step.id] = res.snapshot; else delete _stackDisabled[step.id];
        scheduleRender(true); renderInspector();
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
        list.unshift(E.makeRecipe(name || 'My recipe', app.state));
        showToast(_saveRecipes(list) ? 'Recipe saved' : 'Could not save recipe (storage full)');
        renderInspector();
      };
      const name = window.prompt('Recipe name', 'My recipe'); if (name !== null) save(name);
    }));
    recRow.appendChild(mkBtn('Apply Brand Kit', () => {
      pushUndo(); app.state = E.applyBrandKit(app.state, _loadBrand());
      scheduleRender(true); renderInspector(); showToast('Brand kit applied');
    }));
    wrap.appendChild(recRow);
    _loadRecipes().forEach((rec) => {
      const r = row(2);
      r.appendChild(mkBtn('▶ ' + rec.name, () => {
        pushUndo(); app.state = E.applyRecipe(app.state, rec);
        _stackDisabled = {}; scheduleRender(true); renderInspector(); showToast('Recipe applied: ' + rec.name);
      }));
      r.appendChild(mkBtn('Delete', () => {
        _saveRecipes(_loadRecipes().filter((x) => x.id !== rec.id)); renderInspector(); showToast('Recipe deleted');
      }));
      wrap.appendChild(r);
    });

    // Templates + stickers (original Celora designs/glyphs)
    wrap.appendChild(note('Templates'));
    const tplRow = row(3);
    E.TEMPLATES.forEach((tpl) => tplRow.appendChild(mkBtn(tpl.name, () => {
      pushUndo(); app.state = E.applyTemplate(app.state, tpl.id, _loadBrand());
      scheduleRender(true); renderInspector(); showToast(tpl.name + ' template applied');
    })));
    wrap.appendChild(tplRow);
    wrap.appendChild(note('Stickers'));
    const stkRow = row(6);
    E.STICKERS.forEach((stk) => {
      const b = mkBtn(stk.glyph, () => {
        pushUndo(); app.state = E.applySticker(app.state, stk.id, _loadBrand());
        scheduleRender(true); renderInspector();
      });
      b.setAttribute('aria-label', stk.label); stkRow.appendChild(b);
    });
    wrap.appendChild(stkRow);
    wrap.appendChild(note('Fonts: ' + E.FONT_STACKS.map((f) => f.label).join(' · ') + ' (bundled + system)'));

    // Brand kit + background studio
    const brand = _loadBrand();
    wrap.appendChild(note('Brand kit' + (brand.name ? ': ' + brand.name : '') + ' · accent ' + brand.accent));
    const brandRow = row(2);
    brandRow.appendChild(mkBtn('Edit Brand Kit', () => {
      const saveBrand = (name, accent) => {
        const kit = E.sanitizeBrandKit(Object.assign({}, _loadBrand(), { name, accent }));
        try { localStorage.setItem('celora_brand_v1', JSON.stringify(kit)); } catch (_) {}
        showToast('Brand kit saved'); renderInspector();
      };
      const name = window.prompt('Brand name', _loadBrand().name || ''); if (name === null) return; const accent = window.prompt('Accent hex (#RRGGBB)', _loadBrand().accent); saveBrand(name, accent || _loadBrand().accent);
    }));
    const bs = (app.state.bgStudio) || { enabled: false };
    brandRow.appendChild(mkBtn(bs.enabled ? 'BG Studio: On' : 'BG Studio: Off', () => {
      pushUndo();
      const cur = Object.assign({ enabled: false, color: '#15161B', shadow: 50, relight: 0, pad: 8 }, app.state.bgStudio || {});
      cur.enabled = !cur.enabled; app.state.bgStudio = cur;
      scheduleRender(true); renderInspector();
      showToast(cur.enabled ? 'Background studio frame on' : 'Background studio off');
    }));
    wrap.appendChild(brandRow);
    if (bs.enabled) wrap.appendChild(note('BG studio: framed presentation + shadow/relight (not subject cutout). Adjust in state via templates/brand colour.'));
    body.appendChild(wrap);
  }

  function renderPresetsInspector(root) {
    // Pick #9: Persistent Copy/Paste Recipe + Preset Pack Export/Import
    const recipeBar = document.createElement('div');
    recipeBar.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    const mkRBtn = (lbl, fn) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ghost';
      b.style.cssText = 'justify-content:center;font-size:11.5px;padding:6px 8px;';
      b.textContent = lbl;
      b.addEventListener('click', fn);
      return b;
    };
    recipeBar.appendChild(mkRBtn('Copy Edits…', () => openWebCopySettingsDialog()));
    recipeBar.appendChild(mkRBtn('Paste Edits', () => {
      let rec = app.copiedState;
      if (!rec) {
        try { rec = JSON.parse(localStorage.getItem('celora_copied_recipe') || 'null'); } catch (_) {}
      }
      if (!rec) return showToast('Copy edits from a photo first');
      pushUndo();
      app.state = E.applyCategoryPatch(app.state, rec);
      renderInspector();
      scheduleRender(true);
      showToast(rec.__celoraCopyPatch ? ('Pasted ' + rec.categories.length + ' category group(s)') : 'Edit recipe pasted');
    }));
    recipeBar.appendChild(mkRBtn('Export Presets', () => {
      const payload = JSON.stringify({ celora_presets_v1: app.userPresets || [] }, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'celorapro_presets.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast('Exported ' + (app.userPresets || []).length + ' custom preset(s)');
    }));
    recipeBar.appendChild(mkRBtn('Import .cube LUT', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.cube,text/plain';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        if (f.size > 8 * 1024 * 1024) return showToast('.cube file too large (max 8 MB)');
        const rd = new FileReader();
        rd.onload = () => {
          try {
            const lut = E.parseCubeLut(String(rd.result || ''));
            pushUndo();
            app.state.lutId = E.registerLut(lut);
            app.state.lutTitle = lut.title || f.name.replace(/\.cube$/i, '');
            app.state.lutIntensity = 100;
            renderInspector();
            scheduleRender(true);
            showToast('Applied 3D LUT: ' + app.state.lutTitle);
          } catch (err) {
            showToast('Invalid .cube LUT: ' + (err && err.message ? err.message : 'parse error'));
          }
        };
        rd.readAsText(f);
      };
      inp.click();
    }));
    recipeBar.appendChild(mkRBtn('Share Look Code', () => {
      try {
        const code = E.encodeLookRecipe(app.state);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).then(() => showToast('Look code copied to clipboard')).catch(() => window.prompt('Copy your Celora Look Code:', code));
        } else {
          window.prompt('Copy your Celora Look Code:', code);
        }
      } catch (_) {
        showToast('Could not generate Look Code');
      }
    }));
    recipeBar.appendChild(mkRBtn('Import Look Code', () => {
      const code = window.prompt('Paste a Celora Look Code (CELORA1:...):');
      if (!code) return;
      try {
        const adj = E.decodeLookRecipeAdj(code);
        pushUndo();
        app.state = E.applyPresetPreserving(app.state, adj);
        renderInspector();
        scheduleRender(true);
        showToast('Look Code applied');
      } catch (err) {
        showToast(err && err.message ? err.message : 'Invalid Look Code');
      }
    }));
    recipeBar.appendChild(mkRBtn('Import Presets', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json,application/json';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        const fr = new FileReader();
        fr.onload = () => {
          try {
            const parsed = JSON.parse(String(fr.result || '{}'));
            const arr = Array.isArray(parsed.celora_presets_v1) ? parsed.celora_presets_v1 : (Array.isArray(parsed) ? parsed : []);
            if (!arr.length) return showToast('No presets found in file');
            let added = 0;
            arr.forEach((pr) => {
              if (pr && pr.name && pr.adj) {
                app.userPresets.unshift({ id: 'up_' + Date.now() + '_' + added, name: String(pr.name).slice(0, 40), cat: 'Yours', adj: E.slimPresetAdj(pr.adj) });
                added++;
              }
            });
            saveJson('celora_st_presets', app.userPresets);
            scheduleWorkspaceSync();
            app.presetCat = 'Yours';
            renderInspector();
            showToast('Imported ' + added + ' preset(s)');
          } catch (_) { showToast('Invalid preset file'); }
        };
        fr.readAsText(f);
      };
      inp.click();
    }));
    root.appendChild(recipeBar);
    if (app.state.lutId) {
      const lutBox = document.createElement('div');
      lutBox.style.cssText = 'padding:8px 10px;border:1px solid var(--border);border-radius:10px;margin-bottom:10px;background:rgba(244,201,93,0.06);';
      const lutHead = document.createElement('div');
      lutHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-bottom:4px;';
      const lutName = document.createElement('strong');
      lutName.textContent = '3D LUT: ' + (app.state.lutTitle || 'Custom'); // Batch K fix: untrusted .cube TITLE/filename, never innerHTML
      const lutClear = document.createElement('button');
      lutClear.type = 'button'; lutClear.id = 'stClearLutBtn';
      lutClear.style.cssText = 'color:#F87171;font-size:11px;cursor:pointer;';
      lutClear.textContent = 'Clear';
      lutHead.appendChild(lutName); lutHead.appendChild(lutClear);
      lutBox.appendChild(lutHead);
      lutBox.querySelector('#stClearLutBtn').addEventListener('click', () => {
        pushUndo(); app.state.lutId = ''; app.state.lutTitle = ''; renderInspector(); scheduleRender(true);
      });
      lutBox.appendChild(makeSlider('LUT Intensity', app.state.lutIntensity != null ? app.state.lutIntensity : 100, 0, 100, 1, 100, '%', (v, f) => {
        app.state.lutIntensity = v; scheduleRender(f);
      }));
      root.appendChild(lutBox);
    }

    // Drop 2: One-Tap Match Look Color Transfer + Batch Apply (.zip)
    const d2Bar = document.createElement('div');
    d2Bar.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    d2Bar.appendChild(mkRBtn('🎨 Match Look', () => {
      if (!app.sourceImg) return showToast('Open a photo first');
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
            const adj = E.matchLookFromReference(refImg, app.sourceImg, 0.85);
            app.state = E.applyPresetPreserving(app.state, adj);
            completeCheck('edit');
            renderInspector();
            scheduleRender(true);
            showToast('Matched color & tone from reference!');
          } catch (_) { showToast('Could not match reference look'); }
        };
        refImg.src = url;
      };
      inp.click();
    }));
    d2Bar.appendChild(mkRBtn('📦 Batch (.zip)', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
      inp.onchange = async () => {
        const files = Array.from(inp.files || []);
        if (!files.length) return;
        showToast('Batch applying look to ' + files.length + ' photo(s)...');
        const entries = [];
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const url = URL.createObjectURL(f);
          try {
            const img = await new Promise((resolve, reject) => {
              const im = new Image();
              im.onload = () => resolve(im);
              im.onerror = reject;
              im.src = url;
            });
            const dataUrl = E.exportImage(img, app.state, { format: 'image/jpeg', quality: 0.92, maxDim: 2048 });
            const base = (f.name || ('photo_' + (i + 1))).replace(/\.[^.]+$/, '');
            entries.push({ name: base + '_celora.jpg', dataUrl });
            showToast('Processed ' + (i + 1) + '/' + files.length + '...');
          } catch (_) {} finally {
            URL.revokeObjectURL(url);
          }
        }
        if (!entries.length) return showToast('No valid images processed');
        const zipBlob = E.buildZipBlob(entries);
        const zipUrl = URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = zipUrl;
        a.download = 'celora_batch_' + Date.now() + '.zip';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(zipUrl), 4000);
        showToast('Exported ' + entries.length + ' edited photos in .zip!');
      };
      inp.click();
    }));
    root.appendChild(d2Bar);
    renderBatchOPanel(root);

    const cats = ['All', 'Film', 'Color', 'Creative', 'Portraits', 'B&W', 'Yours'];
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;';
    cats.forEach((c) => {
      const b = document.createElement('button');
      b.className = 'tab-chip' + (app.presetCat === c ? ' active' : '');
      b.textContent = c;
      b.addEventListener('click', () => { app.presetCat = c; renderInspector(); });
      bar.appendChild(b);
    });
    root.appendChild(bar);

    const list = app.presetCat === 'Yours'
      ? app.userPresets
      : E.BUILTIN_PRESETS.filter((p) => app.presetCat === 'All' || p.group === app.presetCat);

    if (!list.length) {
      root.innerHTML += '<div style="color:var(--muted);font-size:12.5px;padding:12px 0;">No saved presets yet. Use the ··· menu → Create preset.</div>';
      return;
    }

    if (app._activePreset) {
      const ap = app._activePreset;
      const amtBox = document.createElement('div');
      amtBox.id = 'stPresetAmountBox';
      amtBox.style.cssText = 'margin:0 0 10px;padding:10px;border:1px solid rgba(244,201,93,0.35);border-radius:12px;background:rgba(244,201,93,0.06);';
      const amtHead = document.createElement('div');
      amtHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;font-size:12px;';
      const amtName = document.createElement('strong');
      amtName.textContent = 'Preset: ' + ap.name;
      const amtReset = document.createElement('button');
      amtReset.type = 'button';
      amtReset.style.cssText = 'font-size:11px;color:#F4C95D;cursor:pointer;';
      amtReset.textContent = '100%';
      amtReset.addEventListener('click', () => {
        ap.amount = 100;
        app.state = E.applyPresetPreserving(app.state, E.scalePresetAdj(ap.adj, 100));
        renderInspector();
        scheduleRender(true);
      });
      amtHead.appendChild(amtName);
      amtHead.appendChild(amtReset);
      amtBox.appendChild(amtHead);
      amtBox.appendChild(makeSlider('Amount', ap.amount, 0, 200, 1, 100, '', (v, f) => {
        ap.amount = v;
        app.state = E.applyPresetPreserving(app.state, E.scalePresetAdj(ap.adj, v));
        scheduleRender(f);
      }));
      root.appendChild(amtBox);
    }

    list.forEach((pr) => {
      const btn = document.createElement('button');
      btn.className = 'st-pop-item';
      const isAct = app._activePreset && app._activePreset.name === pr.name;
      btn.style.cssText = 'border:1px solid ' + (isAct ? 'rgba(244,201,93,0.65)' : 'var(--border)') + ';margin-bottom:6px;background:rgba(255,255,255,0.03);';
      btn.innerHTML = '<span>' + escapeHtml(pr.name) + '</span><span style="font-size:11px;color:var(--muted);">' + escapeHtml(pr.cat || 'Custom') + '</span>';
      btn.addEventListener('click', () => {
        pushUndo();
        app._activePreset = { name: pr.name, adj: pr.adj, amount: 100 };
        app.state = E.applyPresetPreserving(app.state, E.scalePresetAdj(pr.adj, 100));
        _recordWebVersion(pr.name, true);
        completeCheck('edit');
        renderInspector();
        scheduleRender(true);
        showToast('Applied ' + pr.name); if (window.CeloraMotion) window.CeloraMotion.triggerPresetPulse($('stEditorCanvas'));
      });
      root.appendChild(btn);
    });
  }

  function renderCropInspector(root) {
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:600;margin-bottom:10px;';
    title.textContent = 'Crop & Straighten';
    root.appendChild(title);

    const ratios = [
      { label: 'Original', r: null },
      { label: '1:1', r: 1 },
      { label: '4:5', r: 4 / 5 },
      { label: '3:2', r: 3 / 2 },
      { label: '16:9', r: 16 / 9 },
      { label: '9:16', r: 9 / 16 },
    ];
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:14px;';
    ratios.forEach((item) => {
      const isAct = (app._cropRatioLabel || 'Original') === item.label;
      const b = document.createElement('button');
      b.className = 'pill-btn' + (isAct ? '' : ' ghost');
      b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
      b.style.justifyContent = 'center';
      b.textContent = item.label;
      b.addEventListener('click', () => {
        if (!app.sourceImg) return;
        pushUndo();
        app._cropRatioLabel = item.label;
        if (!item.r) {
          app.state.crop = { x: 0, y: 0, w: 1, h: 1 };
          app.state.straighten = 0;
          app.state.perspV = 0;
          app.state.perspH = 0;
          app.state.rotate90 = 0;
          app.state.flipH = false;
          app.state.flipV = false;
        } else {
          const rot = ((app.state.rotate90 || 0) % 360 + 360) % 360;
          const swap = rot === 90 || rot === 270;
          const bw = swap ? app.sourceImg.naturalHeight : app.sourceImg.naturalWidth;
          const bh = swap ? app.sourceImg.naturalWidth : app.sourceImg.naturalHeight;
          const cur = app.state.crop || { x: 0, y: 0, w: 1, h: 1 };
          app.state.crop = E.cropRectForAspect(bw, bh, item.r, { x: cur.x + cur.w / 2, y: cur.y + cur.h / 2 });
        }
        renderInspector();
        scheduleRender(true);
      });
      grid.appendChild(b);
    });
    root.appendChild(grid);

    root.appendChild(makeSlider('Straighten', app.state.straighten, -45, 45, 0.5, 0, '', (v, f) => {
      app.state.straighten = v; scheduleRender(f);
    }));
    root.appendChild(makeSlider('Vertical Tilt', app.state.perspV || 0, -45, 45, 1, 0, '', (v, f) => {
      app.state.perspV = v; scheduleRender(f);
    }));
    root.appendChild(makeSlider('Horizontal Tilt', app.state.perspH || 0, -45, 45, 1, 0, '', (v, f) => {
      app.state.perspH = v; scheduleRender(f);
    }));

    const acts = document.createElement('div');
    acts.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:12px;';
    const mk = (lbl, fn) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ghost';
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', () => { pushUndo(); fn(); scheduleRender(true); });
      return b;
    };
    acts.appendChild(mk('Rotate 90°', () => { app.state.rotate90 = (app.state.rotate90 + 90) % 360; }));
    acts.appendChild(mk('Flip H', () => { app.state.flipH = !app.state.flipH; }));
    acts.appendChild(mk('Flip V', () => { app.state.flipV = !app.state.flipV; }));
    root.appendChild(acts);

    // Phase 3: Generative Expand (Outpaint)
    const expSep = document.createElement('div');
    expSep.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid var(--border);';
    expSep.innerHTML = '<strong style="font-size:13.5px;">Generative Expand</strong>' +
      '<div style="font-size:11.5px;color:var(--muted);margin-top:4px;line-height:1.45;">Extend the frame outward without cropping your original photo.</div>';
    root.appendChild(expSep);

    const expGrid = document.createElement('div');
    expGrid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0;';
    [['16:9', '16:9'], ['9:16', '9:16'], ['4:5', '4:5'], ['1:1', '1:1'], ['3:2', '3:2'], ['custom', 'Pad Out']].forEach(([val, lbl]) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (app.expand.aspect === val ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', () => { app.expand.aspect = val; renderInspector(); });
      expGrid.appendChild(b);
    });
    root.appendChild(expGrid);

    if (app.expand.aspect === 'custom') {
      root.appendChild(makeSlider('Expand Margin %', app.expand.padPct, 10, 40, 2, 22, '', (v) => { app.expand.padPct = v; }));
    }

    const expModeRow = document.createElement('div');
    expModeRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px;';
    [['ai', 'AI Expand (Pro)'], ['seamless', 'Seamless']].forEach(([id, lbl]) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (app.expand.mode === id ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', () => { app.expand.mode = id; renderInspector(); });
      expModeRow.appendChild(b);
    });
    root.appendChild(expModeRow);

    if (app.expand.mode === 'ai') {
      const ep = document.createElement('div');
      ep.style.cssText = 'margin-bottom:8px;';
      ep.innerHTML = '<input id="stExpPrompt" type="text" placeholder="Optional: scene hint (e.g. ocean horizon)" value="' + escapeHtml(app.expand.prompt || '') + '" style="width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2,rgba(128,128,128,0.08));color:var(--text);font-size:12px;" />';
      qs('#stExpPrompt', ep).addEventListener('input', (e) => { app.expand.prompt = e.target.value; });
      root.appendChild(ep);
    }

    const expRun = document.createElement('button');
    expRun.className = 'pill-btn';
    expRun.style.cssText = 'width:100%;justify-content:center;padding:10px;';
    expRun.disabled = !!app.expand.busy;
    expRun.textContent = app.expand.busy ? 'Expanding Frame...' : 'Expand Frame';
    expRun.addEventListener('click', runGenerativeExpand);
    root.appendChild(expRun);

    if (app.healUndoStack.length) {
      const undoExp = document.createElement('button');
      undoExp.className = 'pill-btn ghost';
      undoExp.style.cssText = 'width:100%;justify-content:center;margin-top:6px;';
      undoExp.textContent = 'Undo Last AI Edit';
      undoExp.addEventListener('click', undoLastSourceEdit);
      root.appendChild(undoExp);
    }
  }

  function renderAiInspector(root) {
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;';
    AI_STYLES.forEach((st) => {
      const card = document.createElement('button');
      card.style.cssText = 'border-radius:10px;overflow:hidden;border:2px solid ' +
        (app.aiStyle === st.id ? 'var(--blue-hi)' : 'var(--border)') + ';background:var(--panel-2);text-align:left;';
      card.innerHTML = '<img src="' + escapeHtml(safeMediaUrl(st.thumb)) + '" alt="' + escapeHtml(st.name) + '" style="width:100%;height:72px;object-fit:cover;display:block;" />' +
        '<div style="padding:6px 8px;font-size:12px;font-weight:500;">' + escapeHtml(st.name) + '</div>';
      card.addEventListener('click', () => { app.aiStyle = st.id; renderInspector(); });
      grid.appendChild(card);
    });
    root.appendChild(grid);

    if (app.aiBusy) {
      // Fix-3 (H13) web parity: a real cancel that hits the server job.
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.id = 'stAiCancelBtn';
      cancelBtn.className = 'pill-btn ghost';
      cancelBtn.style.cssText = 'width:100%;justify-content:center;margin-bottom:10px;';
      cancelBtn.textContent = 'Cancel AI job';
      cancelBtn.addEventListener('click', () => cancelAiJob());
      root.appendChild(cancelBtn);
      const stLbl = document.createElement('div');
      stLbl.id = 'stAiLiveStatus';
      stLbl.setAttribute('aria-live', 'polite');
      stLbl.style.cssText = 'font-size:12px;color:var(--muted);text-align:center;margin:6px 0 2px;';
      stLbl.textContent = app.aiStatus || 'Rendering AI creation...';
      root.appendChild(stLbl);
      const prog = document.createElement('div');
      prog.id = 'stAiProgress';
      prog.setAttribute('role', 'progressbar');
      prog.setAttribute('aria-label', 'AI generation progress');
      prog.setAttribute('aria-valuemin', '0');
      prog.setAttribute('aria-valuemax', '100');
      if (app.aiServerPct != null) prog.setAttribute('aria-valuenow', String(app.aiServerPct));
      prog.style.cssText = 'height:6px;border-radius:999px;background:rgba(127,127,127,0.25);overflow:hidden;margin:6px 0;';
      const progFill = document.createElement('div');
      progFill.id = 'stAiProgressFill';
      progFill.style.cssText = 'height:100%;border-radius:999px;background:#CDF22B;transition:width 0.4s ease;width:' +
        (app.aiServerPct != null ? app.aiServerPct : 0) + '%;';
      prog.appendChild(progFill);
      root.appendChild(prog);
      const lottieEl = document.createElement('div');
      lottieEl.className = 'celora-lottie celora-lottie-lg';
      lottieEl.setAttribute('data-celora-lottie', '');
      lottieEl.setAttribute('data-lottie-src', '/static/lottie/celora-processing.json');
      lottieEl.setAttribute('data-init-pct', String(app.aiJobPct || 0));
      lottieEl.setAttribute('aria-hidden', 'true');
      root.appendChild(lottieEl);
      if (window.CeloraLottie) window.CeloraLottie.mount(lottieEl);
    }

    // Batch F: style-intensity blend slider (only when original retained)
    if (app.blendOriginal && app.aiTab === 'photo') {
      const wrap = document.createElement('div');
      wrap.className = 'celora-blend-row';
      const cur = app.state.styleBlend == null ? 100 : app.state.styleBlend;
      wrap.innerHTML = '<div class="celora-blend-head"><span>Style intensity</span><span id="stBlendVal">' + escapeHtml(cur) + '%</span></div>' +
        '<input type="range" id="stBlendSlider" min="0" max="100" step="1" value="' + escapeHtml(cur) + '" aria-label="Style intensity" />' +
        '<div class="celora-blend-scale"><span>Original</span><span>Full style</span></div>';
      root.appendChild(wrap);
      const slider = wrap.querySelector('#stBlendSlider');
      let blendUndoPushed = false;
      const armBlendUndo = () => { if (!blendUndoPushed) { pushUndo(); blendUndoPushed = true; } };
      slider.addEventListener('pointerdown', armBlendUndo);
      slider.addEventListener('keydown', armBlendUndo);
      slider.addEventListener('input', () => {
        armBlendUndo();
        app.state.styleBlend = parseInt(slider.value, 10);
        const v = wrap.querySelector('#stBlendVal');
        if (v) v.textContent = slider.value + '%';
        scheduleRender(false);
      });
      slider.addEventListener('change', () => {
        blendUndoPushed = false;
        saveRemixMeta(app.remixKey, { styleId: app.aiStyle, styleBlend: app.state.styleBlend });
        scheduleRender(true);
      });
    }

    const runBtn = document.createElement('button');
    runBtn.className = 'pill-btn';
    runBtn.style.cssText = 'width:100%;justify-content:center;padding:11px;';
    runBtn.disabled = app.aiBusy;
    runBtn.textContent = app.aiBusy ? (app.aiStatus || 'Generating...') : 'Generate AI Style';
    runBtn.addEventListener('click', runAiGeneration);
    root.appendChild(runBtn);

    if (app.aiStatus) {
      const st = document.createElement('div');
      st.style.cssText = 'margin-top:10px;font-size:12px;color:var(--blue-hi);text-align:center;';
      st.textContent = app.aiStatus;
      root.appendChild(st);
    }
  }

  function ensureMaskLayers() {
    if (!Array.isArray(app.state.masks) || !app.state.masks.length) {
      const seed = app.state.mask ? Object.assign(E.createMaskLayer(app.state.mask.type || 'radial', 'Mask 1'), app.state.mask) : E.createMaskLayer('radial', 'Mask 1');
      seed.enabled = !!(app.state.mask && app.state.mask.enabled); // Fix-2 A7
      app.state.masks = [seed];
      app.state.activeMaskIndex = 0;
    }
    const idx = Math.max(0, Math.min(app.state.masks.length - 1, app.state.activeMaskIndex || 0));
    app.state.activeMaskIndex = idx;
    return app.state.masks[idx];
  }

  async function runSmartAutoMask(target) {
    if (app.maskBusy || !app.sourceImg) return;
    app.maskBusy = true;
    renderInspector();
    try {
      const baseDataUrl = aiSourceDataUrl(1200, 0.9);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'photo.jpg');
      fd.append('target', target);
      const res = await celoraFetch('/api/mask/auto', {
        method: 'POST', body: fd, credentials: 'include', headers: authHeaders(),
      });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.mask_data) throw new Error(data.error || 'Auto-mask failed');

      pushUndo();
      const labelMap = { subject: 'AI Subject', sky: 'AI Sky', background: 'AI Background', skin: 'AI Skin', hair: 'AI Hair', clothes: 'AI Clothes' };
      const layer = E.createMaskLayer(target, labelMap[target] || 'AI Mask');
      layer.alphaData = data.mask_data;
      layer.overlay = true;
      if (!Array.isArray(app.state.masks)) app.state.masks = [];
      app.state.masks.push(layer);
      app.state.activeMaskIndex = app.state.masks.length - 1;
      E.preloadMaskAlpha(data.mask_data, () => {
        renderInspector();
        scheduleRender(true);
      });
      showToast(layer.name + ' mask ready');
    } catch (err) {
      showToast(err.message || 'Auto-mask failed');
    } finally {
      app.maskBusy = false;
      renderInspector();
    }
  }

  function renderMaskingInspector(root) {
    const m = ensureMaskLayers(); // Fix-2 A7: opening does not enable

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;';
    head.innerHTML = '<strong style="font-size:14px;">Smart Masking</strong><button class="acc-reset" id="stResetMaskBtn" type="button">Reset All</button>';
    root.appendChild(head);
    qs('#stResetMaskBtn', head).addEventListener('click', () => {
      pushUndo();
      const _rm = E.createMaskLayer('radial', 'Mask 1'); _rm.enabled = false; app.state.masks = [_rm];
      app.state.activeMaskIndex = 0;
      renderInspector();
      scheduleRender(true);
      showToast('Masks reset');
    });

    const aiLabel = document.createElement('div');
    aiLabel.style.cssText = 'font-size:11px;color:var(--muted);font-weight:600;margin-bottom:6px;letter-spacing:0.04em;';
    aiLabel.textContent = app.maskBusy ? 'DETECTING AI MASK...' : 'ADD AI AUTO-MASK';
    root.appendChild(aiLabel);

    const aiRow = document.createElement('div');
    aiRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;';
    [['subject', 'Subject'], ['sky', 'Sky'], ['background', 'Background'], ['skin', 'Skin'], ['hair', 'Hair'], ['clothes', 'Clothes']].forEach(([t, lbl]) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ghost';
      b.style.cssText = 'justify-content:center;font-size:12px;padding:7px 6px;';
      b.disabled = app.maskBusy;
      b.textContent = lbl;
      b.addEventListener('click', () => runSmartAutoMask(t));
      aiRow.appendChild(b);
    });
    root.appendChild(aiRow);

    const layerBox = document.createElement('div');
    layerBox.style.cssText = 'display:flex;flex-direction:column;gap:5px;margin-bottom:10px;padding:8px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid var(--border);';
    const lHead = document.createElement('div');
    lHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;font-size:11px;color:var(--muted);font-weight:600;margin-bottom:2px;';
    lHead.innerHTML = '<span>MASK LAYERS (' + app.state.masks.length + ')</span><button id="stAddManualMaskBtn" type="button" style="background:none;border:none;color:var(--accent);font-size:11.5px;font-weight:600;cursor:pointer;">+ New Mask</button>';
    layerBox.appendChild(lHead);
    qs('#stAddManualMaskBtn', lHead).addEventListener('click', () => {
      pushUndo();
      const next = E.createMaskLayer('radial', 'Mask ' + (app.state.masks.length + 1));
      app.state.masks.push(next);
      app.state.activeMaskIndex = app.state.masks.length - 1;
      renderInspector();
      scheduleRender(true);
    });

    app.state.masks.forEach((layer, idx) => {
      const row = document.createElement('div');
      const isAct = idx === app.state.activeMaskIndex;
      row.style.cssText = 'display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:8px;cursor:pointer;' +
        (isAct ? 'background:rgba(59,130,246,0.18);border:1px solid rgba(59,130,246,0.45);' : 'background:rgba(255,255,255,0.02);border:1px solid transparent;');
      const vis = document.createElement('input');
      vis.type = 'checkbox';
      vis.checked = !!layer.enabled;
      vis.title = 'Toggle mask visibility';
      vis.addEventListener('click', (ev) => ev.stopPropagation());
      vis.addEventListener('change', () => { pushUndo(); layer.enabled = vis.checked; scheduleRender(true); });
      const title = document.createElement('span');
      title.style.cssText = 'flex:1;font-size:12px;font-weight:' + (isAct ? '600' : '400') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      title.textContent = layer.name || ('Mask ' + (idx + 1));
      row.appendChild(vis);
      row.appendChild(title);
      if (app.state.masks.length > 1) {
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '×';
        del.title = 'Delete mask';
        del.style.cssText = 'background:none;border:none;color:var(--muted);font-size:15px;cursor:pointer;padding:0 4px;';
        del.addEventListener('click', (ev) => {
          ev.stopPropagation();
          pushUndo();
          app.state.masks.splice(idx, 1);
          app.state.activeMaskIndex = Math.max(0, Math.min(app.state.activeMaskIndex, app.state.masks.length - 1));
          renderInspector();
          scheduleRender(true);
        });
        row.appendChild(del);
      }
      row.addEventListener('click', () => {
        app.state.activeMaskIndex = idx;
        renderInspector();
        scheduleRender(true);
      });
      layerBox.appendChild(row);
    });
    root.appendChild(layerBox);

    const isAiMask = ['subject','sky','background','skin','hair','clothes'].indexOf(m.type) >= 0;
    if (!isAiMask) {
      const modes = document.createElement('div');
      modes.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;';
      [['radial', 'Radial'], ['linear', 'Linear'], ['brush', 'Brush']].forEach(([id, lbl]) => {
        const b = document.createElement('button');
        b.className = 'pill-btn ' + (m.type === id ? '' : 'ghost');
        b.style.justifyContent = 'center';
        b.textContent = lbl;
        b.addEventListener('click', () => {
          pushUndo(); m.type = id; renderInspector(); scheduleRender(true);
        });
        modes.appendChild(b);
      });
      root.appendChild(modes);
    }

    const hint = document.createElement('div');
    hint.style.cssText = 'font-size:11.5px;color:var(--muted);margin-bottom:10px;';
    hint.textContent = isAiMask
      ? 'Paint or erase directly on the photo to refine this AI mask.'
      : (m.type === 'brush'
        ? 'Drag directly on the photo to paint or erase your mask.'
        : (m.type === 'linear' ? 'Drag across the photo to place the gradient.' : 'Click or drag on the photo to move the radial spotlight.'));
    root.appendChild(hint);

    const togRow = document.createElement('div');
    togRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    const mkTog = (lbl, active, fn) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (active ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', fn);
      return b;
    };
    togRow.appendChild(mkTog('Show Overlay', !!m.overlay, () => { m.overlay = !m.overlay; renderInspector(); scheduleRender(true); }));
    togRow.appendChild(mkTog('Invert Mask', !!m.invert, () => { pushUndo(); m.invert = !m.invert; renderInspector(); scheduleRender(true); }));
    root.appendChild(togRow);

    if (m.type === 'brush' || isAiMask) {
      const refineRow = document.createElement('div');
      refineRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
      refineRow.appendChild(mkTog('Brush (+)', !app.maskErase, () => { app.maskErase = false; renderInspector(); }));
      refineRow.appendChild(mkTog('Erase (-)', !!app.maskErase, () => { app.maskErase = true; renderInspector(); }));
      root.appendChild(refineRow);
      root.appendChild(makeSlider('Brush Size', Math.round(app.maskBrushSize * 100), 2, 20, 1, 6, '', (v) => { app.maskBrushSize = v / 100; }));
    } else if (m.type === 'radial') {
      root.appendChild(makeSlider('Radius', Math.round((m.rx || 0.34) * 100), 10, 80, 1, 34, '', (v, f) => { m.rx = v / 100; m.ry = v / 100; scheduleRender(f); }));
    }
    root.appendChild(makeSlider('Opacity', m.opacity != null ? m.opacity : 100, 0, 100, 1, 100, '', (v, f) => { m.opacity = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Feather', m.feather, 5, 100, 1, 50, '', (v, f) => { m.feather = v; scheduleRender(f); }));

    const sep = document.createElement('div');
    sep.style.cssText = 'font-size:11.5px;color:var(--muted);font-weight:600;margin:12px 0 8px;padding-top:10px;border-top:1px solid var(--border);';
    sep.textContent = 'MASK ADJUSTMENTS';
    root.appendChild(sep);

    root.appendChild(makeSlider('Exposure', m.adj.exposure || 0, -2.5, 2.5, 0.05, 0, '', (v, f) => { m.adj.exposure = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Contrast', m.adj.contrast || 0, -100, 100, 1, 0, '', (v, f) => { m.adj.contrast = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Highlights', m.adj.highlights || 0, -100, 100, 1, 0, '', (v, f) => { m.adj.highlights = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Shadows', m.adj.shadows || 0, -100, 100, 1, 0, '', (v, f) => { m.adj.shadows = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Temp', m.adj.temp || 0, -100, 100, 1, 0, 'grad-temp', (v, f) => { m.adj.temp = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Saturation', m.adj.saturation || 0, -100, 100, 1, 0, 'grad-sat', (v, f) => { m.adj.saturation = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Clarity', m.adj.clarity || 0, -100, 100, 1, 0, '', (v, f) => { m.adj.clarity = v; scheduleRender(f); }));
  }

  function renderRemoveInspector(root) {
    const head = document.createElement('div');
    head.style.cssText = 'margin-bottom:10px;';
    head.innerHTML = '<strong style="font-size:14px;">Object Remove &amp; Heal</strong>' +
      '<div style="font-size:12px;color:var(--muted);margin-top:4px;line-height:1.45;">Paint over blemishes, wires, or unwanted objects directly on the photo, then choose Instant Heal or AI Remove.</div>';
    root.appendChild(head);

    const modeRow = document.createElement('div');
    modeRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    [['quick', 'Instant Heal'], ['lama', 'Magic Eraser'], ['ai', 'AI Remove (Pro)']].forEach(([id, lbl]) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (app.removeMode === id ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', () => { app.removeMode = id; renderInspector(); });
      modeRow.appendChild(b);
    });
    root.appendChild(modeRow);

    if (app.removeMode === 'ai') {
      const pWrap = document.createElement('div');
      pWrap.style.cssText = 'margin-bottom:10px;';
      pWrap.innerHTML = '<input id="stRemPrompt" type="text" placeholder="Optional: background hint (e.g. clean sky)" value="' + escapeHtml(app.removePrompt || '') + '" style="width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2,rgba(128,128,128,0.08));color:var(--text);font-size:12px;" />' +
        '<div style="font-size:11px;color:var(--muted);margin-top:4px;">Uses your active ' + (getProEngineFlag() === '1' ? 'Priority Pro' : 'Standard') + ' Render Engine.</div>';
      qs('#stRemPrompt', pWrap).addEventListener('input', (e) => { app.removePrompt = e.target.value; });
      root.appendChild(pWrap);
    }

    const brushRow = document.createElement('div');
    brushRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    [['paint', 'Paint (+)', false], ['erase', 'Eraser (-)', true]].forEach(([, lbl, isEr]) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (app.removeErase === isEr ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', () => { app.removeErase = isEr; renderInspector(); });
      brushRow.appendChild(b);
    });
    root.appendChild(brushRow);

    root.appendChild(makeSlider('Brush Size', Math.round(app.removeBrushSize * 100), 1, 16, 1, 5, '', (v) => { app.removeBrushSize = v / 100; }));

    const runBtn = document.createElement('button');
    runBtn.className = 'pill-btn';
    runBtn.style.cssText = 'width:100%;justify-content:center;padding:11px;margin-top:8px;';
    runBtn.disabled = app.removeBusy || !app.removeStrokes.length;
    runBtn.textContent = app.removeBusy
      ? (app.removeMode === 'ai' ? 'AI Removing...' : (app.removeMode === 'lama' ? 'Magic Erasing...' : 'Healing...'))
      : ((app.removeMode === 'ai' ? 'AI Remove Object' : (app.removeMode === 'lama' ? 'Magic Erase' : 'Remove Object')) + (app.removeStrokes.length ? '' : ' (Paint first)'));
    runBtn.addEventListener('click', runObjectRemove);
    root.appendChild(runBtn);

    const acts = document.createElement('div');
    acts.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px;';
    const clearBtn = document.createElement('button');
    clearBtn.className = 'pill-btn ghost';
    clearBtn.style.justifyContent = 'center';
    clearBtn.textContent = 'Clear Paint';
    clearBtn.addEventListener('click', () => { app.removeStrokes = []; renderInspector(); scheduleRender(true); });
    const undoHealBtn = document.createElement('button');
    undoHealBtn.className = 'pill-btn ghost';
    undoHealBtn.style.justifyContent = 'center';
    undoHealBtn.disabled = !app.healUndoStack.length;
    undoHealBtn.textContent = 'Undo Heal';
    undoHealBtn.addEventListener('click', () => {
      const entry = popHealUndo();
      if (!entry) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        app.sourceImg = img;
        if (entry.state) app.state = E.cloneState(entry.state);
        app.removeStrokes = [];
        renderInspector();
        scheduleRender(true);
        showToast('Reverted last removal');
      };
      img.src = entry.src;
    });
    acts.appendChild(clearBtn);
    acts.appendChild(undoHealBtn);
    root.appendChild(acts);
  }

  async function runObjectRemove() {
    if (app.removeBusy || !app.sourceImg || !app.removeStrokes.length) return;
    app.removeBusy = true;
    renderInspector();
    try {
      const baseDataUrl = aiSourceDataUrl(1600);
      const imgBlob = dataUrlToBlob(baseDataUrl);

      const cv = $('stEditorCanvas');
      const alphaC = document.createElement('canvas');
      alphaC.width = cv.width; alphaC.height = cv.height;
      const actx = alphaC.getContext('2d');
      for (let i = 0; i < app.removeStrokes.length; i++) {
        const s = app.removeStrokes[i];
        actx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
        actx.fillStyle = '#FFFFFF';
        actx.beginPath();
        actx.arc(s.x * alphaC.width, s.y * alphaC.height, Math.max(5, s.r * Math.min(alphaC.width, alphaC.height)), 0, Math.PI * 2);
        actx.fill();
      }
      const mCanvas = document.createElement('canvas');
      mCanvas.width = cv.width; mCanvas.height = cv.height;
      const mctx = mCanvas.getContext('2d');
      mctx.fillStyle = '#000000';
      mctx.fillRect(0, 0, mCanvas.width, mCanvas.height);
      mctx.drawImage(alphaC, 0, 0);
      const maskBlob = await new Promise((resolve) => mCanvas.toBlob(resolve, 'image/png'));

      const fd = new FormData();
      fd.append('image', imgBlob, 'photo.jpg');
      fd.append('mask', maskBlob, 'mask.png');
      fd.append('radius', '7');
      fd.append('mode', app.removeMode || 'quick');
      if (app.removeMode === 'ai' && (app.removePrompt || '').trim()) {
        fd.append('prompt', app.removePrompt.trim());
      }
      fd.append('use_pro_token', getProEngineFlag());

      const res = await celoraFetch('/api/inpaint', {
        method: 'POST', body: fd, credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }),
      });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.image_data) throw new Error(data.error || data.message || 'Removal failed');

      pushHealUndo(app.sourceImg.src);
      const healedImg = new Image();
      healedImg.crossOrigin = 'anonymous';
      healedImg.onload = () => {
        adoptAiResultImage(healedImg);
        app.removeStrokes = [];
        const bc = $('stBeforeCanvas');
        E.renderToCanvas(healedImg, bc, E.createDefaultState(), { maxDim: 1280 });
        renderInspector();
        scheduleRender(true);
        if (data.engine_used === 'ai') showToast('Object removed with CeloraPRO AI');
        else if (data.engine_used === 'lama') showToast('Magic Eraser done');
        else if (data.engine_used === 'telea_fallback') showToast('Magic Eraser busy — healed with Seamless Heal');
        else if (data.engine_used === 'heal_fallback') showToast('Cloud AI busy — healed with Seamless Heal');
        else showToast('Object removed cleanly');
      };
      healedImg.src = data.image_data;
    } catch (err) {
      showToast(err.message || 'Could not remove object');
    } finally {
      app.removeBusy = false;
      renderInspector();
    }
  }

  function undoLastSourceEdit() {
    const entry = popHealUndo();
    if (!entry) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      app.sourceImg = img;
      if (entry.state) app.state = E.cloneState(entry.state);
      app.removeStrokes = [];
      const bc = $('stBeforeCanvas');
      E.renderToCanvas(img, bc, E.createDefaultState(), { maxDim: 1280 });
      renderInspector();
      scheduleRender(true);
      showToast('Reverted last edit');
    };
    img.src = entry.src;
  }

  // Batch M: true layers + subject lift (web parity with mobile)
  function ensureWebLayers() {
    if (!Array.isArray(app.state.layers)) app.state.layers = [];
    app.state.layers = app.state.layers.slice(0, 12).map((l) => E.sanitizeLayer(l)).filter(Boolean);
    if (app.state.activeLayerIndex == null || app.state.activeLayerIndex >= app.state.layers.length) {
      app.state.activeLayerIndex = app.state.layers.length - 1;
    }
    return app.state.layers;
  }
  function addWebLayerFromImage(img, name) {
    const layers = ensureWebLayers();
    if (layers.length >= 12) { showToast('Maximum 12 layers'); return; }
    pushUndo();
    layers.push(E.createLayer('image', { name: name || 'Image layer', imgId: E.registerOverlayImage(img), scale: 0.62 }));
    app.state.activeLayerIndex = layers.length - 1;
    renderInspector(); scheduleRender(true);
    showToast('Layer added');
  }
  async function liftWebSubjectToLayer() {
    if (app.layerBusy || !app.sourceImg) return;
    app.layerBusy = true; renderInspector();
    try {
      const fd = new FormData();
      fd.append('image', dataUrlToBlob(aiSourceDataUrl(1600)), 'lift_src.jpg');
      fd.append('bg_mode', 'transparent');
      fd.append('blur_strength', '28');
      const res = await celoraFetch('/api/bg-remove', { method: 'POST', body: fd, credentials: 'include', headers: authHeaders() });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.image_data) throw new Error(data.error || 'Subject lift failed');
      const img = new Image();
      img.onload = () => { app.layerBusy = false; addWebLayerFromImage(img, 'Lifted subject'); };
      img.onerror = () => { app.layerBusy = false; renderInspector(); showToast('Subject lift failed'); };
      img.src = data.image_data;
    } catch (err) {
      app.layerBusy = false; renderInspector();
      showToast(err.message || 'Subject lift failed');
    }
  }
  function renderLayersInspector(root) {
    const layers = ensureWebLayers();
    const idx = app.state.activeLayerIndex;
    const ly = layers[idx] || null;
    const head = document.createElement('div');
    head.style.cssText = 'margin-bottom:10px;';
    head.innerHTML = '<strong style="font-size:14px;">Layers &amp; Subject Lift</strong>' +
      '<div style="font-size:12px;color:var(--muted);margin-top:4px;">Lift the subject or add photos/text as movable layers.</div>';
    root.appendChild(head);
    const row = document.createElement('div');
    row.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:10px;';
    const mk = (lbl, fn, dis) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ghost'; b.style.cssText = 'justify-content:center;min-height:44px;';
      b.textContent = lbl; b.disabled = !!dis;
      b.addEventListener('click', fn); return b;
    };
    row.appendChild(mk(app.layerBusy ? 'Lifting...' : '✂ Lift Subject', liftWebSubjectToLayer, app.layerBusy));
    row.appendChild(mk('+ Photo', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        if (f.size > 25 * 1024 * 1024) return showToast('Image too large (max 25 MB)');
        const url = URL.createObjectURL(f);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); addWebLayerFromImage(img, f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Photo layer'); };
        img.onerror = () => { URL.revokeObjectURL(url); showToast('Could not load image'); };
        img.src = url;
      };
      inp.click();
    }));
    row.appendChild(mk('+ Text', () => {
      const txt = (window.prompt('Text layer', '') || '').trim().slice(0, 120);
      if (!txt) return;
      if (ensureWebLayers().length >= 12) return showToast('Maximum 12 layers');
      pushUndo();
      app.state.layers.push(E.createLayer('text', { name: txt.slice(0, 30), text: txt, scale: 0.55, y: 0.82 }));
      app.state.activeLayerIndex = app.state.layers.length - 1;
      renderInspector(); scheduleRender(true);
    }));
    root.appendChild(row);
    if (layers.length) {
      const chips = document.createElement('div');
      chips.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;';
      layers.forEach((l, i) => {
        const b = mk((l.visible ? '● ' : '○ ') + l.name, () => {
          app.state.activeLayerIndex = i; renderInspector(); scheduleRender(true);
        });
        if (i === idx) b.className = 'pill-btn';
        chips.appendChild(b);
      });
      root.appendChild(chips);
    }
    if (!ly) return;
    const acts = document.createElement('div');
    acts.style.cssText = 'display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:10px;';
    acts.appendChild(mk(ly.visible ? 'Hide' : 'Show', () => { pushUndo(); ly.visible = !ly.visible; renderInspector(); scheduleRender(true); }));
    const move = (dir) => {
      const j = idx + dir;
      if (j < 0 || j >= layers.length) return;
      pushUndo();
      const tmp = layers[idx]; layers[idx] = layers[j]; layers[j] = tmp;
      app.state.activeLayerIndex = j; renderInspector(); scheduleRender(true);
    };
    acts.appendChild(mk('↑', () => move(1)));
    acts.appendChild(mk('↓', () => move(-1)));
    acts.appendChild(mk('Duplicate', () => {
      if (layers.length >= 12) return showToast('Maximum 12 layers');
      pushUndo();
      layers.splice(idx + 1, 0, E.sanitizeLayer(Object.assign({}, ly, { id: undefined, name: (ly.name + ' copy').slice(0, 60), x: Math.min(1.2, ly.x + 0.04), y: Math.min(1.2, ly.y + 0.04) })));
      app.state.activeLayerIndex = idx + 1; renderInspector(); scheduleRender(true);
    }));
    acts.appendChild(mk('Delete', () => {
      pushUndo(); layers.splice(idx, 1);
      app.state.activeLayerIndex = Math.min(idx, layers.length - 1);
      renderInspector(); scheduleRender(true);
    }));
    root.appendChild(acts);
    const blends = document.createElement('div');
    blends.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;';
    E.LAYER_BLENDS.forEach((bname) => {
      const b = mk(bname, () => { pushUndo(); ly.blend = bname; renderInspector(); scheduleRender(true); });
      if (ly.blend === bname) b.className = 'pill-btn';
      blends.appendChild(b);
    });
    root.appendChild(blends);
    root.appendChild(makeSlider('Position X', Math.round(ly.x * 100), -20, 120, 1, 50, '', (v, f) => { ly.x = v / 100; scheduleRender(f); }));
    root.appendChild(makeSlider('Position Y', Math.round(ly.y * 100), -20, 120, 1, 50, '', (v, f) => { ly.y = v / 100; scheduleRender(f); }));
    root.appendChild(makeSlider('Scale', Math.round(ly.scale * 100), 5, 200, 1, 62, '', (v, f) => { ly.scale = v / 100; scheduleRender(f); }));
    root.appendChild(makeSlider('Rotation', Math.round(ly.rotation), -180, 180, 1, 0, '', (v, f) => { ly.rotation = v; scheduleRender(f); }));
    root.appendChild(makeSlider('Opacity', Math.round(ly.opacity), 0, 100, 1, 100, '', (v, f) => { ly.opacity = v; scheduleRender(f); }));
  }


  function renderRetouchInspector(root) {
    const rt = app.retouch;
    const head = document.createElement('div');
    head.style.cssText = 'margin-bottom:10px;';
    head.innerHTML = '<strong style="font-size:14px;">AI Portrait Retouch</strong>' +
      '<div style="font-size:12px;color:var(--muted);margin-top:4px;line-height:1.45;">Skin-aware smoothing, blemish clear, face glow, eye pop, and smile brightening that keeps hair &amp; eyes crisp.</div>';
    root.appendChild(head);

    const presets = [
      { label: 'Natural', v: { smooth: 25, blemish: 20, brighten: 10, eyes: 20, teeth: 10, hair: 15, master: 80 } },
      { label: 'Studio', v: { smooth: 45, blemish: 35, brighten: 20, eyes: 35, teeth: 20, hair: 30, master: 100 } },
      { label: 'Editorial', v: { smooth: 60, blemish: 45, brighten: 28, eyes: 45, teeth: 25, hair: 40, master: 100 } },
    ];
    const pRow = document.createElement('div');
    pRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:12px;';
    presets.forEach((pr) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ghost';
      b.style.justifyContent = 'center';
      b.textContent = pr.label;
      b.addEventListener('click', () => {
        Object.assign(rt, pr.v);
        renderInspector();
      });
      pRow.appendChild(b);
    });
    root.appendChild(pRow);

    root.appendChild(makeSlider('Skin Smooth', rt.smooth, 0, 100, 1, 35, '', (v) => { rt.smooth = v; }));
    root.appendChild(makeSlider('Blemish Clear', rt.blemish, 0, 100, 1, 25, '', (v) => { rt.blemish = v; }));
    root.appendChild(makeSlider('Face Glow', rt.brighten, 0, 100, 1, 15, '', (v) => { rt.brighten = v; }));
    root.appendChild(makeSlider('Eye Detail', rt.eyes, 0, 100, 1, 25, '', (v) => { rt.eyes = v; }));
    root.appendChild(makeSlider('Smile Brighten', rt.teeth, 0, 100, 1, 15, '', (v) => { rt.teeth = v; }));
    root.appendChild(makeSlider('Hair Shine', rt.hair, 0, 100, 1, 20, '', (v) => { rt.hair = v; }));
    root.appendChild(makeSlider('Overall Strength', rt.master, 0, 100, 1, 100, '', (v) => { rt.master = v; }));
    const pdHead = document.createElement('div');
    pdHead.style.cssText = 'margin-top:14px;padding-top:12px;border-top:1px solid var(--border);margin-bottom:8px;';
    pdHead.innerHTML = '<strong style="font-size:14px;">Portrait Depth &amp; Relight</strong>';
    root.appendChild(pdHead);
    const pd = app.portraitDepth;
    root.appendChild(makeSlider('Depth Blur', pd.blur, 0, 100, 1, 45, '', (v) => { pd.blur = v; }));
    root.appendChild(makeSlider('Face Relight', pd.relight, 0, 100, 1, 25, '', (v) => { pd.relight = v; }));
    root.appendChild(makeSlider('Background Grade', pd.bgGrade, 0, 100, 1, 20, '', (v) => { pd.bgGrade = v; }));
    root.appendChild(makeSlider('Focus X', pd.focusX, 0, 100, 1, 50, '', (v) => { pd.focusX = v; }));
    root.appendChild(makeSlider('Focus Y', pd.focusY, 0, 100, 1, 42, '', (v) => { pd.focusY = v; }));
    const pdBtn = document.createElement('button');
    pdBtn.className = 'pill-btn ghost'; pdBtn.style.cssText = 'width:100%;justify-content:center;padding:11px;min-height:44px;';
    pdBtn.disabled = !!pd.busy; pdBtn.textContent = pd.busy ? 'Applying Depth...' : 'Apply Depth Blur + Relight';
    pdBtn.addEventListener('click', () => runWebBatchN('depth'));
    root.appendChild(pdBtn);

    const runBtn = document.createElement('button');
    runBtn.className = 'pill-btn';
    runBtn.style.cssText = 'width:100%;justify-content:center;padding:11px;margin-top:10px;';
    runBtn.disabled = !!rt.busy;
    runBtn.textContent = rt.busy ? 'Retouching Portrait...' : 'Apply AI Retouch';
    runBtn.addEventListener('click', runPortraitRetouch);
    root.appendChild(runBtn);

    if (app.healUndoStack.length) {
      const undoBtn = document.createElement('button');
      undoBtn.className = 'pill-btn ghost';
      undoBtn.style.cssText = 'width:100%;justify-content:center;margin-top:8px;';
      undoBtn.textContent = 'Undo Retouch';
      undoBtn.addEventListener('click', undoLastSourceEdit);
      root.appendChild(undoBtn);
    }
  }

  async function runPortraitRetouch() {
    if (app.retouch.busy || !app.sourceImg) return;
    app.retouch.busy = true;
    renderInspector();
    try {
      const baseDataUrl = aiSourceDataUrl(1600);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'portrait.jpg');
      fd.append('smooth', String(app.retouch.smooth));
      fd.append('blemish', String(app.retouch.blemish));
      fd.append('brighten', String(app.retouch.brighten));
      fd.append('eyes', String(app.retouch.eyes));
      fd.append('teeth', String(app.retouch.teeth));
      fd.append('hair', String(app.retouch.hair || 0));
      fd.append('master', String(app.retouch.master == null ? 100 : app.retouch.master));
      const res = await celoraFetch('/api/retouch', {
        method: 'POST', body: fd, credentials: 'include', headers: authHeaders(),
      });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.image_data) throw new Error(data.error || 'Retouch failed');

      pushHealUndo(app.sourceImg.src);
      const outImg = new Image();
      outImg.crossOrigin = 'anonymous';
      outImg.onload = () => {
        adoptAiResultImage(outImg);
        const bc = $('stBeforeCanvas');
        E.renderToCanvas(outImg, bc, E.createDefaultState(), { maxDim: 1280 });
        renderInspector();
        scheduleRender(true);
        const fNote = data.faces_detected ? ` (${data.faces_detected} face${data.faces_detected > 1 ? 's' : ''} enhanced)` : '';
        showToast('AI Portrait Retouch applied' + fNote);
      };
      outImg.src = data.image_data;
    } catch (err) {
      showToast(err.message || 'Portrait retouch failed');
    } finally {
      app.retouch.busy = false;
      renderInspector();
    }
  }


  async function runWebBatchN(kind) {
    const cfg = kind === 'depth'
      ? { state: app.portraitDepth, url: '/api/portrait-depth', file: 'depth_src.jpg',
          fields: [['blur', app.portraitDepth.blur], ['relight', app.portraitDepth.relight], ['bg_grade', app.portraitDepth.bgGrade], ['focus_x', app.portraitDepth.focusX], ['focus_y', app.portraitDepth.focusY]],
          ok: 'Portrait depth applied', fail: 'Portrait depth failed' }
      : { state: app.enhance, url: '/api/enhance', file: 'enhance_src.jpg',
          fields: [['denoise', app.enhance.denoise], ['dehaze', app.enhance.dehaze], ['sharpen', app.enhance.sharpen], ['detail', app.enhance.detail], ['face_strength', app.enhance.face], ['bg_strength', app.enhance.bg], ['restore', app.enhance.restore], ['colourise', app.enhance.colourise]],
          ok: 'Enhance applied', fail: 'Enhance failed' };
    if (cfg.state.busy || !app.sourceImg) return;
    cfg.state.busy = true; renderInspector();
    try {
      const blob = dataUrlToBlob(E.exportImage(app.sourceImg, E.createDefaultState(), { format: 'image/jpeg', quality: 0.94, maxDim: 1600 }));
      const fd = new FormData(); fd.append('image', blob, cfg.file);
      cfg.fields.forEach(([k, v]) => fd.append(k, String(v)));
      const res = await celoraFetch(cfg.url, { method: 'POST', body: fd, credentials: 'include', headers: authHeaders() });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.image_data) throw new Error(data.error || cfg.fail);
      pushHealUndo(app.sourceImg.src);
      const outImg = new Image(); outImg.crossOrigin = 'anonymous';
      outImg.onload = () => {
        app.sourceImg = outImg;
        E.renderToCanvas(outImg, $('stBeforeCanvas'), E.createDefaultState(), { maxDim: 1280 });
        renderInspector(); scheduleRender(true); showToast(cfg.ok);
      };
      outImg.src = data.image_data;
    } catch (err) { showToast(err.message || cfg.fail); }
    finally { cfg.state.busy = false; renderInspector(); }
  }

  async function runGenerativeExpand() {
    if (app.expand.busy || !app.sourceImg) return;
    app.expand.busy = true;
    renderInspector();
    try {
      const baseDataUrl = aiSourceDataUrl(1400);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'expand_src.jpg');
      fd.append('aspect', app.expand.aspect || '16:9');
      fd.append('pad_pct', String(app.expand.padPct || 22));
      fd.append('mode', app.expand.mode || 'ai');
      if (app.expand.mode === 'ai' && (app.expand.prompt || '').trim()) {
        fd.append('prompt', app.expand.prompt.trim());
      }
      fd.append('use_pro_token', getProEngineFlag());

      const res = await celoraFetch('/api/expand', {
        method: 'POST', body: fd, credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }),
      });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.image_data) throw new Error(data.error || data.message || 'Expand failed');

      pushHealUndo(app.sourceImg.src);
      const outImg = new Image();
      outImg.crossOrigin = 'anonymous';
      outImg.onload = () => {
        adoptAiResultImage(outImg, { frameChanged: true });
        const bc = $('stBeforeCanvas');
        E.renderToCanvas(outImg, bc, E.createDefaultState(), { maxDim: 1280 });
        renderInspector();
        scheduleRender(true);
        if (data.engine_used === 'ai') showToast('Frame expanded with CeloraPRO AI');
        else if (data.engine_used === 'seamless_fallback') showToast('Cloud AI busy — expanded seamlessly');
        else showToast('Frame expanded seamlessly');
      };
      outImg.src = data.image_data;
    } catch (err) {
      showToast(err.message || 'Generative expand failed');
    } finally {
      app.expand.busy = false;
      renderInspector();
    }
  }

  function renderEnhanceInspector(root) {
    // Pick #7: AI 2x/4x Upscale & Denoise
    const up = app.upscale;
    const upHead = document.createElement('div');
    upHead.style.cssText = 'margin-bottom:10px;';
    upHead.innerHTML = '<strong style="font-size:14px;">AI Super-Resolution Upscale</strong>' +
      '<div style="font-size:12px;color:var(--muted);margin-top:4px;line-height:1.45;">Boost resolution 2x or 4x with multi-scale detail recovery and low-light chromatic denoise.</div>';
    root.appendChild(upHead);

    const scRow = document.createElement('div');
    scRow.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    [[2, '2x HD'], [4, '4x Ultra']].forEach(([sc, lbl]) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (up.scale === sc ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', () => { up.scale = sc; renderInspector(); });
      scRow.appendChild(b);
    });
    root.appendChild(scRow);

    root.appendChild(makeSlider('Detail Sharpen', up.sharpen, 0, 100, 1, 35, '', (v) => { up.sharpen = v; }));
    root.appendChild(makeSlider('Low-Light Denoise', up.denoise, 0, 100, 1, 20, '', (v) => { up.denoise = v; }));

    const upBtn = document.createElement('button');
    upBtn.className = 'pill-btn';
    upBtn.style.cssText = 'width:100%;justify-content:center;padding:10px;margin-top:6px;';
    upBtn.disabled = !!up.busy;
    upBtn.textContent = up.busy ? ('Upscaling ' + up.scale + 'x...') : ('Upscale ' + up.scale + 'x Now');
    upBtn.addEventListener('click', runAiUpscale);
    root.appendChild(upBtn);

    const enHead = document.createElement('div');
    enHead.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid var(--border);margin-bottom:10px;';
    enHead.innerHTML = '<strong style="font-size:14px;">Enhance &amp; Old-Photo Restore</strong>' +
      '<div style="font-size:12px;color:var(--muted);margin-top:4px;">Denoise, dehaze, detail, face/background strength, restore and heuristic colourise.</div>';
    root.appendChild(enHead);
    const en = app.enhance;
    [['Denoise','denoise',20],['Dehaze','dehaze',20],['Sharpen','sharpen',30],['Detail','detail',25],['Face Strength','face',60],['Background Strength','bg',60],['Old-Photo Restore','restore',0],['Colourise (heuristic)','colourise',0]].forEach(([lbl,key,def]) => {
      root.appendChild(makeSlider(lbl, en[key], 0, 100, 1, def, '', (v) => { en[key] = v; }));
    });
    const enBtn = document.createElement('button');
    enBtn.className = 'pill-btn'; enBtn.style.cssText = 'width:100%;justify-content:center;padding:11px;min-height:44px;';
    enBtn.disabled = !!en.busy; enBtn.textContent = en.busy ? 'Enhancing...' : 'Apply Enhance / Restore';
    enBtn.addEventListener('click', () => runWebBatchN('enhance'));
    root.appendChild(enBtn);

    // Pick #8: Background Remove & DSLR Bokeh Studio
    const bg = app.bgStudio;
    const bgSep = document.createElement('div');
    bgSep.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid var(--border);margin-bottom:10px;';
    bgSep.innerHTML = '<strong style="font-size:14px;">Background &amp; DSLR Bokeh Studio</strong>' +
      '<div style="font-size:12px;color:var(--muted);margin-top:4px;line-height:1.45;">Cut out subjects to Transparent PNG or apply creamy f/1.4 bokeh &amp; studio backdrops in one click.</div>';
    root.appendChild(bgSep);

    const bgGrid = document.createElement('div');
    bgGrid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;';
    [
      ['bokeh', 'DSLR Bokeh'],
      ['transparent', 'Transparent PNG'],
      ['white', 'Pure White'],
      ['obsidian', 'Obsidian Dark'],
      ['gradient', 'Studio Glow'],
    ].forEach(([id, lbl]) => {
      const b = document.createElement('button');
      b.className = 'pill-btn ' + (bg.mode === id ? '' : 'ghost');
      b.style.justifyContent = 'center';
      b.textContent = lbl;
      b.addEventListener('click', () => { bg.mode = id; renderInspector(); });
      bgGrid.appendChild(b);
    });
    root.appendChild(bgGrid);

    if (bg.mode === 'bokeh') {
      root.appendChild(makeSlider('Bokeh Blur', bg.blur, 8, 60, 1, 28, '', (v) => { bg.blur = v; }));
    }

    const bgBtn = document.createElement('button');
    bgBtn.className = 'pill-btn';
    bgBtn.style.cssText = 'width:100%;justify-content:center;padding:10px;margin-top:4px;';
    bgBtn.disabled = !!bg.busy;
    bgBtn.textContent = bg.busy
      ? 'Processing Subject...'
      : (bg.mode === 'transparent' ? 'Cutout & Download PNG' : 'Apply Studio Backdrop');
    bgBtn.addEventListener('click', runBgStudio);
    root.appendChild(bgBtn);

    if (app.healUndoStack.length) {
      const undoBtn = document.createElement('button');
      undoBtn.className = 'pill-btn ghost';
      undoBtn.style.cssText = 'width:100%;justify-content:center;margin-top:8px;';
      undoBtn.textContent = 'Undo Last AI Edit';
      undoBtn.addEventListener('click', undoLastSourceEdit);
      root.appendChild(undoBtn);
    }
  }

  async function runAiUpscale() {
    if (app.upscale.busy || !app.sourceImg) return;
    app.upscale.busy = true;
    renderInspector();
    try {
      const baseDataUrl = aiSourceDataUrl(2048);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'upscale_src.jpg');
      fd.append('scale', String(app.upscale.scale));
      fd.append('sharpen', String(app.upscale.sharpen));
      fd.append('denoise', String(app.upscale.denoise));
      const res = await celoraFetch('/api/upscale', { method: 'POST', body: fd, credentials: 'include', headers: authHeaders() });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.image_data) throw new Error(data.error || data.message || 'Upscale failed');

      pushHealUndo(app.sourceImg.src);
      const outImg = new Image();
      outImg.crossOrigin = 'anonymous';
      outImg.onload = () => {
        adoptAiResultImage(outImg);
        const bc = $('stBeforeCanvas');
        E.renderToCanvas(outImg, bc, E.createDefaultState(), { maxDim: 1280 });
        renderInspector();
        scheduleRender(true);
        showToast('Upscaled ' + data.scale + 'x (' + data.width + '×' + data.height + ')');
      };
      outImg.src = data.image_data;
    } catch (err) {
      showToast(err.message || 'Upscale failed');
    } finally {
      app.upscale.busy = false;
      renderInspector();
    }
  }

  async function runBgStudio() {
    if (app.bgStudio.busy || !app.sourceImg) return;
    app.bgStudio.busy = true;
    renderInspector();
    try {
      const baseDataUrl = aiSourceDataUrl(1600);
      const blob = dataUrlToBlob(baseDataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'bg_src.jpg');
      fd.append('bg_mode', app.bgStudio.mode);
      fd.append('blur_strength', String(app.bgStudio.blur));
      const res = await celoraFetch('/api/bg-remove', { method: 'POST', body: fd, credentials: 'include', headers: authHeaders() });
      const data = await safeJson(res);
      if (!res.ok || !data.ok || !data.image_data) throw new Error(data.error || 'Background studio failed');

      if (data.bg_mode === 'transparent') {
        const a = document.createElement('a');
        a.href = data.image_data;
        a.download = ((app.activePhoto && app.activePhoto.title) || 'celorapro_cutout').replace(/\s+/g, '_') + '_cutout.png';
        document.body.appendChild(a); a.click(); a.remove();
        showToast('Transparent PNG downloaded');
      } else {
        pushHealUndo(app.sourceImg.src);
        const outImg = new Image();
        outImg.crossOrigin = 'anonymous';
        outImg.onload = () => {
          adoptAiResultImage(outImg);
          const bc = $('stBeforeCanvas');
          E.renderToCanvas(outImg, bc, E.createDefaultState(), { maxDim: 1280 });
          renderInspector();
          scheduleRender(true);
          showToast('Studio backdrop applied');
        };
        outImg.src = data.image_data;
      }
    } catch (err) {
      showToast(err.message || 'Background studio failed');
    } finally {
      app.bgStudio.busy = false;
      renderInspector();
    }
  }

  // Pick #10: Smart Export Studio Modal
  function openSmartExportModal() {
    if (!app.sourceImg) return showToast('Open a photo first');
    const ex = app.exportOpts;
    let modal = document.getElementById('stSmartExportModal');
    if (modal) modal.remove();
    modal = document.createElement('div');
    modal.id = 'stSmartExportModal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:1200;background:rgba(4,6,12,0.78);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:16px;';
    modal.innerHTML = `
      <div style="width:100%;max-width:440px;background:var(--panel);border:1px solid var(--border-hi);border-radius:18px;padding:22px;color:var(--text);box-shadow:0 24px 70px rgba(0,0,0,0.65);">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
          <div>
            <div style="font-size:16px;font-weight:700;">Celora Smart Export</div>
            <div style="font-size:12px;color:var(--muted);margin-top:2px;">EXIF/GPS stripped automatically · Zero default watermarks</div>
          </div>
          <button id="stExpClose" type="button" style="background:none;border:none;color:var(--muted);font-size:20px;cursor:pointer;">×</button>
        </div>
        <div style="font-size:11px;color:var(--muted);font-weight:600;margin-bottom:6px;">FORMAT</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:12px;">
          <button class="pill-btn ${ex.format === 'image/jpeg' ? '' : 'ghost'}" data-exf="image/jpeg" style="justify-content:center;">JPG</button>
          <button class="pill-btn ${ex.format === 'image/png' ? '' : 'ghost'}" data-exf="image/png" style="justify-content:center;">PNG</button>
          <button class="pill-btn ${ex.format === 'image/webp' ? '' : 'ghost'}" data-exf="image/webp" style="justify-content:center;">WebP</button>
        </div>
        <div style="font-size:11px;color:var(--muted);font-weight:600;margin-bottom:6px;">PLATFORM CROP PRESET</div>
        <div class="celora-export-presets" role="group" aria-label="Platform crop presets" style="margin-bottom:8px;">
          ${(E.EXPORT_PRESETS || []).map((p) => { const on = (ex.preset || 'orig') === p.id; return `<button type="button" class="celora-preset-pill ${on ? 'active' : ''}" data-expreset="${escapeHtml(p.id)}" aria-pressed="${on ? 'true' : 'false'}">${escapeHtml(p.label)}</button>`; }).join('')}
        </div>
        <label class="celora-face-safe-row" for="stExpFaceSafe" style="margin-bottom:12px;">
          <span>Face-safe auto-center crop</span>
          <input id="stExpFaceSafe" type="checkbox" ${ex.faceSafe !== false ? 'checked' : ''} />
        </label>
        <div style="font-size:11px;color:var(--muted);font-weight:600;margin-bottom:6px;">RESOLUTION</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:12px;">
          <button class="pill-btn ${ex.maxDim === 4096 ? '' : 'ghost'}" data-exd="4096" style="justify-content:center;">Original HD</button>
          <button class="pill-btn ${ex.maxDim === 2048 ? '' : 'ghost'}" data-exd="2048" style="justify-content:center;">2048px Web</button>
          <button class="pill-btn ${ex.maxDim === 1080 ? '' : 'ghost'}" data-exd="1080" style="justify-content:center;">1080px</button>
        </div>
        <div style="margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;"><span>Quality</span><span id="stExpQVal">${Math.round(ex.quality * 100)}%</span></div>
          <input id="stExpQ" type="range" min="70" max="100" step="1" value="${Math.round(ex.quality * 100)}" style="width:100%;" />
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.08));border:1px solid var(--border);margin-bottom:12px;">
          <label style="display:flex;align-items:center;justify-content:space-between;font-size:12.5px;cursor:pointer;">
            <span>Optional Creator Signature</span>
            <input id="stExpSigOn" type="checkbox" ${ex.signatureOn ? 'checked' : ''} />
          </label>
          <input id="stExpSigTxt" type="text" placeholder="e.g. © Your Name" value="${escapeHtml(ex.signatureText || '')}" style="display:${ex.signatureOn ? 'block' : 'none'};width:100%;margin-top:8px;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:12px;" />
        </div>
        <div style="font-size:11px;color:var(--muted);font-weight:600;margin-bottom:6px;">SHARE CARD LAYOUT</div>
        <div class="celora-ba-layouts" role="group" aria-label="Share card layout">
          <button type="button" class="celora-preset-pill ${(ex.baLayout || 'side') === 'side' ? 'active' : ''}" data-exba="side" aria-pressed="${(ex.baLayout || 'side') === 'side' ? 'true' : 'false'}">Side-by-Side</button>
          <button type="button" class="celora-preset-pill ${ex.baLayout === 'split' ? 'active' : ''}" data-exba="split" aria-pressed="${ex.baLayout === 'split' ? 'true' : 'false'}">Split Wipe</button>
          <button type="button" class="celora-preset-pill ${ex.baLayout === 'story' ? 'active' : ''}" data-exba="story" aria-pressed="${ex.baLayout === 'story' ? 'true' : 'false'}">9:16 Story</button>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-2,rgba(128,128,128,0.08));border:1px solid var(--border);margin-bottom:12px;">
          <label style="display:flex;align-items:center;justify-content:space-between;font-size:12px;cursor:pointer;color:var(--text);">
            <span>Include "Edited in Celora" footer on Share Card</span>
            <input id="stExpBaTag" type="checkbox" ${ex.baTag !== false ? 'checked' : ''} />
          </label>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button id="stExpGoBtn" class="pill-btn" style="justify-content:center;padding:11px;font-weight:600;">Export Photo</button>
          <button id="stExpBaBtn" class="pill-btn ghost" style="justify-content:center;padding:11px;font-weight:600;">Before / After Card</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    const closeM = () => modal.remove();
    qs('#stExpClose', modal).addEventListener('click', closeM);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) closeM(); });
    qsa('[data-exf]', modal).forEach((b) => b.addEventListener('click', () => { ex.format = b.dataset.exf; openSmartExportModal(); }));
    qsa('[data-exd]', modal).forEach((b) => b.addEventListener('click', () => { ex.maxDim = parseInt(b.dataset.exd, 10) || 2048; openSmartExportModal(); }));
    qsa('[data-expreset]', modal).forEach((b) => b.addEventListener('click', () => { ex.preset = b.dataset.expreset || 'orig'; openSmartExportModal(); }));
    qsa('[data-exba]', modal).forEach((b) => b.addEventListener('click', () => { ex.baLayout = b.dataset.exba || 'side'; openSmartExportModal(); }));
    qs('#stExpFaceSafe', modal).addEventListener('change', (e) => { ex.faceSafe = !!e.target.checked; });
    qs('#stExpBaTag', modal).addEventListener('change', (e) => { ex.baTag = !!e.target.checked; });
    qs('#stExpQ', modal).addEventListener('input', (e) => { ex.quality = (parseInt(e.target.value, 10) || 94) / 100; qs('#stExpQVal', modal).textContent = e.target.value + '%'; });
    qs('#stExpSigOn', modal).addEventListener('change', (e) => { ex.signatureOn = e.target.checked; qs('#stExpSigTxt', modal).style.display = ex.signatureOn ? 'block' : 'none'; });
    qs('#stExpSigTxt', modal).addEventListener('input', (e) => { ex.signatureText = e.target.value; });
    qs('#stExpGoBtn', modal).addEventListener('click', async () => {
      closeM();
      const preset = (E.EXPORT_PRESETS || []).find((p) => p.id === ex.preset) || { aspect: null, maxDim: null };
      const cappedDim = preset.maxDim ? Math.min(ex.maxDim || 2048, preset.maxDim) : (ex.maxDim || 2048);
      const faceAnchor = preset.aspect
        ? (ex.faceSafe !== false && typeof E.detectFaceAnchor === 'function'
          ? await E.detectFaceAnchor(app.sourceImg, app.state, { blendOriginal: app.blendOriginal })
          : { cx: 0.5, cy: 0.5, detected: false })
        : null;
      exportCurrent({
        format: ex.format,
        maxDim: cappedDim,
        quality: ex.quality,
        aspectRatio: preset.aspect,
        faceAnchor,
        signature: ex.signatureOn ? (ex.signatureText || '').trim() : '',
      });
    });
    qs('#stExpBaBtn', modal).addEventListener('click', async () => {
      const showTag = qs('#stExpBaTag', modal) ? qs('#stExpBaTag', modal).checked : true;
      closeM();
      try {
        const faceAnchor = ex.faceSafe !== false && typeof E.detectFaceAnchor === 'function'
          ? await E.detectFaceAnchor(app.sourceImg, app.state, { blendOriginal: app.blendOriginal })
          : { cx: 0.5, cy: 0.5, detected: false };
        const dataUrl = E.exportBeforeAfterCard(app.sourceImg, app.state, {
          format: ex.format,
          quality: ex.quality,
          maxDim: Math.min(ex.maxDim || 1440, 1440),
          showTag,
          layout: ex.baLayout || 'side',
          faceAnchor,
          isPro: isProUser(),
          blendOriginal: app.blendOriginal,
        });
        const ext = dataUrl.startsWith('data:image/webp') ? 'webp' : (dataUrl.startsWith('data:image/png') ? 'png' : 'jpg');
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = 'celora_before_after_' + Date.now() + '.' + ext;
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast('Before / After Share Card exported');
      } catch (err) {
        showToast('Share card export failed');
      }
    });
  }

  // =========================================================================
  // AI GENERATION & POLLING (/api/image, /api/job/<id>)
  // =========================================================================
  async function requestServerJobCancel(jobId) {
    if (!jobId) return 0;
    try {
      const r = await celoraFetch('/api/job/' + encodeURIComponent(jobId) + '/cancel', {
        method: 'POST', credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }),
      });
      return r.status;
    } catch (_) {
      return 0;
    }
  }

  async function cancelAiJob() {
    if (!app.aiBusy) return false;
    app.aiCancelRequested = true;
    app.aiStatus = 'Cancelling…';
    renderInspector();
    const jobId = app.aiJobId;
    if (!jobId) return true; // upload in flight; cancelled on job_id
    const status = await requestServerJobCancel(jobId);
    if (status === 409) {
      showToast('Job already finished — check your Library');
      syncCloudGallery(true);
    } else if (status >= 200 && status < 300) {
      showToast('AI job cancelled');
    } else {
      showToast('Cancel requested — the job may still finish');
    }
    return true;
  }

  async function runAiGeneration() {
    if (app.aiBusy || !app.sourceImg) return;
    app.aiBusy = true;
    app.aiCancelRequested = false;
    app.aiJobId = '';
    app.aiJobPct = 0;
    app.aiServerPct = null; // #7: no invented percentages
    app.aiStatus = 'Uploading photo...';
    renderInspector();
    try {
      const blendOriginalImg = app.sourceImg;
      const dataUrl = E.exportImage(app.sourceImg, app.state, { format: 'image/jpeg', quality: 0.9, maxDim: 1280, blendOriginal: app.blendOriginal });
      const blob = dataUrlToBlob(dataUrl);
      const fd = new FormData();
      fd.append('image', blob, 'studio_input.jpg');
      fd.append('file', blob, 'studio_input.jpg');
      fd.append('filter', app.aiStyle);
      fd.append('async', '1');
      fd.append('use_pro_token', getProEngineFlag());
      const endpoint = '/api/image';
      // #8: uploads on slow links need longer than the 45s default.
      const res = await celoraFetch(endpoint, { method: 'POST', body: fd, credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }) }, 120000);
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Generation request failed');

      if (data.job_id) app.aiJobId = String(data.job_id);
      if (app.aiCancelRequested) {
        if (data.job_id) await requestServerJobCancel(String(data.job_id));
        throw new Error('AI job cancelled');
      }
      let resultUrl = data.output_url || data.url || data.result_url || (data.result && (data.result.output_url || data.result.url)) || '';
      if (!resultUrl && data.job_id) {
        app.aiStatus = 'Rendering AI creation...';
        const liveEl = $('stAiLiveStatus');
        if (liveEl) liveEl.textContent = app.aiStatus;
        resultUrl = await pollAiJob(data.job_id);
      }
      if (!resultUrl) throw new Error('No output URL returned');

      completeCheck('ai');
      if (window.CeloraMotion && window.CeloraMotion.haptic) window.CeloraMotion.haptic('SUCCESS');
      const remixKey = String(data.job_id || resultUrl);
      saveRemixMeta(remixKey, { styleId: app.aiStyle, styleBlend: 100 });
      const created = {
        id: 'ai_' + Date.now(),
        jobId: data.job_id || '',
        styleId: app.aiStyle,
        title: 'AI · ' + app.aiStyle,
        url: resultUrl,
        kind: 'ai',
        mediaType: 'image',
        cloud: true,
      };
      app.photos.unshift(created);
      renderRecentGrid();
      renderPhotosGrid();
      app.aiStatus = 'Done!';
      showToast('AI creation ready!');
      openEditor(created, { tool: 'ai', aiTab: 'photo', blendOriginal: blendOriginalImg, remixKey });
    } catch (err) {
      app.aiStatus = err.message || 'Generation failed';
      showToast(app.aiStatus);
      // A client-side timeout does not mean the server job died.
      if (/timed out/i.test(app.aiStatus)) syncCloudGallery(true);
    } finally {
      app.aiBusy = false;
      app.aiJobId = '';
      renderInspector();
    }
  }

  async function pollAiJob(jobId) {
    // #8: wall-clock deadline (not a fixed poll count a hung request can
    // stretch), short per-poll timeout, and transient network/5xx errors
    // retry instead of failing a job that is still rendering server-side.
    const deadline = Date.now() + 5 * 60 * 1000;
    const started = Date.now();
    let failures = 0;
    while (Date.now() < deadline) {
      if (app.aiCancelRequested) throw new Error('AI job cancelled');
      await new Promise((r) => setTimeout(r, 2000));
      if (app.aiCancelRequested) throw new Error('AI job cancelled');
      let data;
      try {
        const res = await celoraFetch('/api/job/' + encodeURIComponent(jobId),
          { credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }) }, 15000);
        if (!res.ok && res.status >= 500) throw new Error('poll ' + res.status);
        if (!res.ok) continue;
        data = await safeJson(res);
        failures = 0;
      } catch (err) {
        if (app.aiCancelRequested) throw new Error('AI job cancelled');
        failures += 1;
        const secs = Math.round((Date.now() - started) / 1000);
        app.aiStatus = 'Connection hiccup — still checking on your render… ' + secs + 's';
        const liveEl = $('stAiLiveStatus');
        if (liveEl) liveEl.textContent = app.aiStatus;
        continue;
      }
      if (data.status === 'failed' || data.status === 'cancelled' || data.error) throw new Error(data.error || (data.status === 'cancelled' ? 'AI job cancelled' : 'AI job failed'));
      const out = data.output_url || data.url || data.result_url || (data.result && (data.result.output_url || data.result.url));
      const secs = Math.round((Date.now() - started) / 1000);
      if (data.percent != null && isFinite(Number(data.percent))) {
        const srvPct = Math.max(0, Math.min(99, Math.round(Number(data.percent))));
        if (app.aiServerPct == null || srvPct > app.aiServerPct) app.aiServerPct = srvPct;
        app.aiJobPct = app.aiServerPct;
      }
      app.aiStatus = (data.stage || 'Rendering AI creation...')
        + (app.aiServerPct != null ? ' ' + app.aiServerPct + '%' : '')
        + ' · ' + secs + 's';
      const liveEl = $('stAiLiveStatus');
      if (liveEl) liveEl.textContent = app.aiStatus;
      const prog = $('stAiProgress'), fill = $('stAiProgressFill');
      if (prog && app.aiServerPct != null) prog.setAttribute('aria-valuenow', String(app.aiServerPct));
      if (fill && app.aiServerPct != null) fill.style.width = app.aiServerPct + '%';
      if (window.CeloraMicro && window.CeloraMicro.setWebLiquidProgress && app.aiServerPct != null) {
        window.CeloraMicro.setWebLiquidProgress(app.aiServerPct, false);
      }
      if (out && (data.status === 'completed' || data.status === 'done' || data.status === 'succeeded' || !data.status)) {
        app.aiJobPct = 100;
        app.aiServerPct = 100;
        if (window.CeloraMicro && window.CeloraMicro.setWebLiquidProgress) window.CeloraMicro.setWebLiquidProgress(100, true);
        return out;
      }
    }
    throw new Error('Generation timed out after 5 minutes — it may still finish; check your Library in a bit.');
  }

  // =========================================================================
  // EXPORT & CLOUD SAVE
  // =========================================================================
  async function exportCurrent(opts) {
    if (!app.sourceImg) return;
    const o = opts || {};
    const fmt = o.format || 'image/jpeg';
    const ext = fmt === 'image/png' ? '.png' : (fmt === 'image/webp' ? '.webp' : '.jpg');
    let dataUrl = E.exportImage(app.sourceImg, app.state, {
      format: fmt,
      quality: o.quality || 0.94,
      maxDim: o.maxDim || 2048,
      addBorder: !!o.addBorder,
      aspectRatio: o.aspectRatio || null,
      faceAnchor: o.faceAnchor || null,
      blendOriginal: app.blendOriginal,
    });
    if (o.signature) {
      const tmp = new Image();
      await new Promise((res) => { tmp.onload = res; tmp.src = dataUrl; });
      const c = document.createElement('canvas');
      c.width = tmp.naturalWidth; c.height = tmp.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(tmp, 0, 0);
      const fs = Math.max(16, Math.round(Math.min(c.width, c.height) * 0.024));
      g.font = '600 ' + fs + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      g.textAlign = 'right';
      g.textBaseline = 'bottom';
      g.shadowColor = 'rgba(0,0,0,0.65)';
      g.shadowBlur = 8;
      g.fillStyle = 'rgba(255,255,255,0.88)';
      g.fillText(o.signature, c.width - Math.round(fs * 1.1), c.height - Math.round(fs * 0.9));
      dataUrl = c.toDataURL(fmt, o.quality || 0.94);
    }
    const actualExt = dataUrl.startsWith('data:image/webp') ? '.webp' : (dataUrl.startsWith('data:image/png') ? '.png' : '.jpg');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = ((app.activePhoto && app.activePhoto.title) || 'celorapro_edit').replace(/\s+/g, '_') + actualExt;
    document.body.appendChild(a);
    a.click();
    a.remove();

    completeCheck('export');
    const savedLocal = {
      id: 'ed_' + Date.now(),
      title: ((app.activePhoto && app.activePhoto.title) || 'Photo') + ' (Edit)',
      url: dataUrl,
      kind: 'edited',
      mediaType: 'image',
      local: true,
    };
    app.photos.unshift(savedLocal);
    renderRecentGrid();
    renderPhotosGrid();
    showToast('Exported full-resolution image');

    // Sync to Cloud Gallery if signed in (honest failure feedback)
    if (app.user) {
      try {
        const sr = await celoraFetch('/api/creations/save', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          credentials: 'include',
          body: JSON.stringify({
            image_data: dataUrl,
            style: 'CeloraPRO Edit',
            kind: 'edit',
          }),
        });
        if (!sr.ok) showToast('Exported locally — cloud sync failed');
      } catch (_) {
        showToast('Exported locally — cloud sync unavailable');
      }
    }
  }

  // =========================================================================
  // AUTH MODAL
  // =========================================================================
  function openAuthModal(mode, mandatory) {
    app.authMode = mode || 'login';
    const isReg = app.authMode === 'register';
    const isForgot = app.authMode === 'forgot';
    $('stAuthTitle').textContent = isReg ? 'Create CeloraPRO Account' : (isForgot ? 'Reset Password' : 'Sign in to CeloraPRO');
    $('stAuthSubmitBtn').textContent = isReg ? 'Create Account' : (isForgot ? 'Reset Password' : 'Sign In');
    $('stAuthToggleBtn').textContent = isReg ? 'Already have an account? Sign in' : (isForgot ? 'Back to Sign In' : 'Create a new account');
    $('stAuthName').style.display = isReg ? 'block' : 'none';
    $('stAuthPass').placeholder = isForgot ? 'New password' : 'Password';
    $('stAuthOtpRow').style.display = (isReg || isForgot) ? 'flex' : 'none';
    if ($('stAuthConsentRow')) $('stAuthConsentRow').style.display = isReg ? 'flex' : 'none';
    if ($('stAuthConsent')) $('stAuthConsent').checked = false;
    if ($('stAuthForgotBtn')) $('stAuthForgotBtn').style.display = isForgot ? 'none' : 'inline';
    const locked = Boolean(mandatory || !app.user);
    if ($('stAuthCloseBtn')) $('stAuthCloseBtn').style.display = locked ? 'none' : 'inline';
    if ($('stAuthHomeLink')) $('stAuthHomeLink').style.display = locked ? 'inline' : 'none';
    $('stAuthErr').textContent = '';
    $('stAuthModal').classList.add('open');
    mountCardMascots();
  }

  async function submitAuth() {
    const email = $('stAuthEmail').value.trim();
    const password = $('stAuthPass').value;
    const name = $('stAuthName').value.trim();
    const otp = $('stAuthOtp').value.trim();
    $('stAuthErr').textContent = '';
    if (!email) { $('stAuthErr').textContent = 'Please enter your email address.'; return; }
    try {
      if (app.authMode === 'forgot') {
        if (!otp || !password) { $('stAuthErr').textContent = 'Enter your 6-digit code and new password.'; return; }
        const res = await celoraFetch('/api/auth/reset-password', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, otp_code: otp, new_password: password }),
        });
        const data = await safeJson(res);
        if (!res.ok || !data.ok) throw new Error(data.error || 'Password reset failed');
        showToast('Password updated — please sign in');
        openAuthModal('login', !app.user);
        return;
      }
      if (app.authMode === 'register' && $('stAuthConsent') && !$('stAuthConsent').checked) {
        $('stAuthErr').textContent = 'Please agree to the Terms & Conditions and Privacy Policy.';
        return;
      }
      const url = app.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const devName = DESKTOP_MODE ? 'Celora Studio Windows' : 'CeloraPRO Web Studio';
      const body = app.authMode === 'register'
        ? { fullname: name, email, password, otp_code: otp, accepted_terms: true, device_name: devName }
        : { email, password, device_name: devName };
      const res = await celoraFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: DESKTOP_MODE ? 'omit' : 'include',
        body: JSON.stringify(body),
      });
      const data = await safeJson(res);
      if (!res.ok || !data.ok) throw new Error(data.error || 'Authentication failed');
      if (data.token) {
        app.token = data.token; // memory only (#15) on Web; Windows Credential Manager on Desktop
        if (DESKTOP_MODE && window.CeloraDesktop && window.CeloraDesktop.saveToken) {
          window.CeloraDesktop.saveToken(data.token);
        }
      }
      $('stAuthModal').classList.remove('open');
      document.body.classList.remove('studio-locked');
      await fetchAuthAndCloud();
      showToast('Signed in to CeloraPRO');
    } catch (err) {
      $('stAuthErr').textContent = err.message || 'Sign in failed';
    }
  }

  // =========================================================================
  // EVENTS & KEYBOARD SHORTCUTS
  // =========================================================================
  function bindEvents() {
    // Left rail navigation
    qsa('.rail-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    $('stPlusBtn').addEventListener('click', (ev) => { ev.stopPropagation(); togglePopover('stPlusPop'); });
    $('popUploadPhoto').addEventListener('click', () => { closeAllPopovers(); $('stPhotoInput').click(); });

    // Top bar
    $('stSyncBtn').addEventListener('click', () => syncCloudGallery(false));
    if ($('stLoadMoreBtn')) $('stLoadMoreBtn').addEventListener('click', () => syncCloudGallery(false, true));
    $('stShortcutsBtn').addEventListener('click', () => $('stShortcutsModal').classList.add('open'));
    if ($('stUsagePill')) {
      $('stUsagePill').addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (isProUser()) togglePopover('stAccPop');
        else openProGate('Priority AI Access');
      });
    }
    $('stShortcutsClose').addEventListener('click', () => $('stShortcutsModal').classList.remove('open'));

    // Drop 2: Media Filter Chips
    qsa('#stMediaFilterBar .celora-filter-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.mediaFilter = btn.dataset.mf || 'all';
        qsa('#stMediaFilterBar .celora-filter-chip').forEach((b) => b.classList.toggle('active', b === btn));
        renderPhotosGrid();
      });
    });

    // Drop 2: Referral Rewards Modal
    function openReferralModal() {
      if (!app.user) return openAuthModal('login', false);
      if (isProUser()) return;
      const code = app.user.referral_code || '--------';
      const cnt = Number(app.user.referral_count || 0);
      if ($('stRefCodeVal')) $('stRefCodeVal').textContent = code;
      if ($('stRefCountLbl')) $('stRefCountLbl').textContent = cnt + (cnt === 1 ? ' friend invited' : ' friends invited');
      if ($('stRefRedeemWrap')) $('stRefRedeemWrap').style.display = app.user.referred_by_used ? 'none' : 'block';
      if ($('stRefRedeemMsg')) $('stRefRedeemMsg').textContent = '';
      if ($('stReferralModal')) $('stReferralModal').classList.add('open');
    }
    if ($('stOpenRefBtn')) $('stOpenRefBtn').addEventListener('click', () => { closeAllPopovers(); openReferralModal(); });
    if ($('stReferralClose')) $('stReferralClose').addEventListener('click', () => $('stReferralModal').classList.remove('open'));
    if ($('stSelectToggleBtn')) $('stSelectToggleBtn').addEventListener('click', () => setWebSelectMode(!webSelectMode));
    if ($('stSelectCancelBtn')) $('stSelectCancelBtn').addEventListener('click', () => setWebSelectMode(false));
    if ($('stSelectAllBtn')) {
      $('stSelectAllBtn').addEventListener('click', () => {
        if (webSelectedKeys.size === app.photos.length) webSelectedKeys.clear();
        else app.photos.forEach((p) => webSelectedKeys.add(getPhotoFavKey(p)));
        updateWebSelectBar();
        renderRecentGrid();
        renderPhotosGrid();
      });
    }
    if ($('stSaveSelectedBtn')) {
      $('stSaveSelectedBtn').addEventListener('click', () => { executeWebBatchSave(); });
    if ($('stZipSelectedBtn')) $('stZipSelectedBtn').addEventListener('click', () => { executeWebBatchZip(); });
    }
    if ($('stPasteSelectedBtn')) {
      $('stPasteSelectedBtn').addEventListener('click', () => { executeWebBatchPaste(); });
    }
    if ($('stCollageSelectedBtn')) {
      $('stCollageSelectedBtn').addEventListener('click', () => { executeWebCollage(); });
    }
    const sfBar = $('stStylesFilterBar');
    if (sfBar) {
      sfBar.addEventListener('click', (e) => {
        const chip = e.target.closest('.celora-filter-chip');
        if (!chip) return;
        webStyleFilter = chip.dataset.sf || 'all';
        sfBar.querySelectorAll('.celora-filter-chip').forEach((b) => b.classList.toggle('active', b === chip));
        renderStylesView();
      });
    }
    if ($('stDeleteSelectedBtn')) {
      $('stDeleteSelectedBtn').addEventListener('click', () => {
        if (!webSelectedKeys.size) return;
        const n = webSelectedKeys.size;
        if ($('stDelConfirmText')) $('stDelConfirmText').textContent = 'Permanently delete ' + n + (n === 1 ? ' selected item' : ' selected items') + ' from your private Cloud storage? This cannot be undone.';
        if ($('stDeleteConfirmModal')) $('stDeleteConfirmModal').classList.add('open');
      });
    }
    if ($('stDelCancelBtn')) $('stDelCancelBtn').addEventListener('click', () => $('stDeleteConfirmModal').classList.remove('open'));
    if ($('stDelConfirmClose')) $('stDelConfirmClose').addEventListener('click', () => $('stDeleteConfirmModal').classList.remove('open'));
    if ($('stDelConfirmBtn')) {
      $('stDelConfirmBtn').addEventListener('click', async () => {
        $('stDeleteConfirmModal').classList.remove('open');
        await executeWebBatchDelete();
      });
    }
    if ($('stCopyRefBtn')) {
      $('stCopyRefBtn').addEventListener('click', () => {
        const code = (app.user && app.user.referral_code) || '';
        const link = 'https://celorastudio.qd.je/?ref=' + code;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(link).then(() => showToast('Invite link copied!')).catch(() => showToast('Code: ' + code));
        } else {
          showToast('Code: ' + code);
        }
      });
    }
    if ($('stRefRedeemBtn')) {
      $('stRefRedeemBtn').addEventListener('click', async () => {
        const code = ($('stRefRedeemInput').value || '').trim().toUpperCase();
        const msg = $('stRefRedeemMsg');
        if (!code) { msg.style.color = '#F87171'; msg.textContent = 'Enter a referral code first.'; return; }
        msg.style.color = 'var(--muted)'; msg.textContent = 'Redeeming...';
        try {
          const r = await celoraFetch('/api/referral/redeem', {
            method: 'POST',
            credentials: 'include',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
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
          await fetchAuthAndCloud();
          showToast('Celora PRO unlocked! 👑'); if (window.CeloraMotion) window.CeloraMotion.celebrateCrown();
        } catch (_) {
          msg.style.color = '#F87171';
          msg.textContent = 'Network error — try again.';
        }
      });
    }
    $('stAccBtn').addEventListener('click', (ev) => { ev.stopPropagation(); togglePopover('stAccPop'); });
    $('stMascotTintBtn').addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (window.CeloraUI && window.CeloraUI.openBotColorPopover) {
        window.CeloraUI.openBotColorPopover(ev.currentTarget);
      }
    });
    $('stSignInOutBtn').addEventListener('click', async () => {
      closeAllPopovers();
      if (app.user) {
        if (app.aiJobId) await requestServerJobCancel(app.aiJobId);
        try {
          await celoraFetch('/api/auth/logout', { method: 'POST', credentials: 'include', headers: authHeaders({ 'X-Pro-Engine': getProEngineFlag() }) });
        } catch (_) {}
        clearWebUserState();
        await fetchAuthAndCloud();
        showToast('Signed out');
      } else {
        openAuthModal('login');
      }
    });

    // Auth form submit guard (prevents native page reload on Enter)
    if ($('stAuthForm')) {
      $('stAuthForm').addEventListener('submit', (ev) => {
        ev.preventDefault();
        if ($('stAuthSubmitBtn')) $('stAuthSubmitBtn').click();
      });
    }

    // Global Search (guarded against browser password-manager autofill on page load)
    (function setupStudioSearch() {
      const searchEl = $('stSearchInput');
      if (!searchEl) return;
      let searchUserInteracted = false;
      const unlockSearch = () => {
        searchUserInteracted = true;
        if (searchEl.hasAttribute('readonly')) searchEl.removeAttribute('readonly');
      };
      searchEl.addEventListener('pointerdown', unlockSearch);
      searchEl.addEventListener('mousedown', unlockSearch);
      searchEl.addEventListener('touchstart', unlockSearch, { passive: true });
      searchEl.addEventListener('keydown', unlockSearch);
      searchEl.addEventListener('focus', (ev) => {
        if (ev.isTrusted) unlockSearch();
      });
      const clearGhostAutofill = () => {
        if (!searchUserInteracted && searchEl.value) {
          searchEl.value = '';
          app.search = '';
          renderRecentGrid();
          renderPhotosGrid();
        }
      };
      setTimeout(clearGhostAutofill, 150);
      setTimeout(clearGhostAutofill, 650);
      setTimeout(clearGhostAutofill, 1500);
      searchEl.addEventListener('input', (ev) => {
        if (!searchUserInteracted) {
          searchEl.value = '';
          app.search = '';
          return;
        }
        app.search = ev.target.value;
        renderRecentGrid();
        renderPhotosGrid();
      });
    })();

    // Home view controls
    $('stSelectPhotosBtn').addEventListener('click', () => $('stPhotoInput').click());
    if ($('stTrySampleBtn')) {
      $('stTrySampleBtn').addEventListener('click', () => {
        openEditor({ id: 'smp_1', title: 'Sample Portrait', url: '/static/celora_samples/sample_orig.jpg', kind: 'sample', mediaType: 'image' });
      });
    }
    if ($('stPrivacyCard')) {
      try {
        if (localStorage.getItem('celora_privacy_card_dismissed_v1') === '1') {
          $('stPrivacyCard').style.display = 'none';
        }
      } catch (_) {}
      if ($('stPrivacyDismiss')) {
        $('stPrivacyDismiss').addEventListener('click', () => {
          $('stPrivacyCard').style.display = 'none';
          try { localStorage.setItem('celora_privacy_card_dismissed_v1', '1'); } catch (_) {}
        });
      }
    }
    $('stSideAddBtn').addEventListener('click', () => $('stPhotoInput').click());
    $('stPhotoInput').addEventListener('change', (ev) => {
      ingestFiles(ev.target.files);
      ev.target.value = '';
    });

    $('stHideTopRowBtn').addEventListener('click', () => {
      const row = $('stTopCardsRow');
      const hidden = row.style.display === 'none';
      row.style.display = hidden ? '' : 'none';
      $('stHideTopRowBtn').textContent = hidden ? 'Hide' : 'Show';
    });

    qsa('.tab-chip[data-rec]').forEach((b) => {
      b.addEventListener('click', () => {
        app.recentTab = b.dataset.rec;
        qsa('.tab-chip[data-rec]').forEach((x) => x.classList.toggle('active', x === b));
        renderRecentGrid();
      });
    });

    qsa('.album-btn').forEach((b) => {
      b.addEventListener('click', () => {
        app.album = b.dataset.alb;
        qsa('.album-btn').forEach((x) => x.classList.toggle('active', x === b));
        renderPhotosGrid();
      });
    });

    // Drag & Drop (DropZone + Full Window)
    const dz = $('stDropZone');
    window.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      if (dz) dz.classList.add('dragover');
    });
    window.addEventListener('dragleave', (ev) => {
      if (ev.relatedTarget === null && dz) dz.classList.remove('dragover');
    });
    window.addEventListener('drop', (ev) => {
      ev.preventDefault();
      if (dz) dz.classList.remove('dragover');
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
        ingestFiles(ev.dataTransfer.files);
      }
    });

    // Clipboard Paste (Ctrl+V)
    window.addEventListener('paste', (ev) => {
      if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) return;
      const items = ev.clipboardData && ev.clipboardData.items;
      if (!items) return;
      const files = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) ingestFiles(files);
    });

    // Editor Header & Tool Rail
    $('stEdBackBtn').addEventListener('click', closeEditor);
    $('stUndoBtn').addEventListener('click', doUndo);
    $('stRedoBtn').addEventListener('click', doRedo);
    $('stSplitBtn').addEventListener('click', toggleSplit);
    $('stResetAllBtn').addEventListener('click', () => {
      pushUndo();
      app.state = E.createDefaultState();
      clearTimeout(app._draftTimer);
      if (app.activePhoto && E && E.offlineStore) {
        E.offlineStore.deleteDraft(E.offlineStore.draftKey('web', app.activePhoto.jobId || app.activePhoto.id || app.activePhoto.url || app.activePhoto.title || 'photo')).catch(() => {});
      }
      renderInspector();
      scheduleRender(true);
      showToast('All adjustments reset');
    });
    $('stExportBtn').addEventListener('click', () => openSmartExportModal());
    $('stEdMoreBtn').addEventListener('click', (ev) => { ev.stopPropagation(); togglePopover('stEdMorePop'); });

    $('stCopySettingsBtn').addEventListener('click', () => {
      closeAllPopovers();
      openWebCopySettingsDialog();
    });
    $('stPasteSettingsBtn').addEventListener('click', () => {
      closeAllPopovers();
      if (!app.copiedState) {
        try { app.copiedState = JSON.parse(localStorage.getItem('celora_copied_recipe') || 'null'); } catch (_) {}
      }
      if (!app.copiedState) return showToast('No copied settings yet');
      pushUndo();
      app.state = E.applyCategoryPatch(app.state, app.copiedState);
      renderInspector();
      scheduleRender(true);
      showToast(app.copiedState.__celoraCopyPatch ? ('Pasted ' + app.copiedState.categories.length + ' category group(s)') : 'Settings pasted');
    });
    $('stSavePresetBtn').addEventListener('click', () => {
      closeAllPopovers();
      if (!isProUser()) { openProGate('Custom Presets'); return; }
      $('stPresetNameInput').value = 'My Preset ' + (app.userPresets.length + 1);
      $('stPresetModal').classList.add('open');
      setTimeout(() => $('stPresetNameInput').focus(), 60);
    });
    const closePresetModal = () => $('stPresetModal').classList.remove('open');
    $('stPresetCloseBtn').addEventListener('click', closePresetModal);
    $('stPresetCancelBtn').addEventListener('click', closePresetModal);
    $('stPresetConfirmBtn').addEventListener('click', () => {
      const name = ($('stPresetNameInput').value || '').trim();
      if (!name) return;
      app.userPresets.unshift({ id: 'up_' + Date.now(), name, cat: 'Yours', adj: E.slimPresetAdj(app.state) });
      saveJson('celora_st_presets', app.userPresets);
      scheduleWorkspaceSync();
      closePresetModal();
      showToast('Saved preset "' + name + '"');
      if (app.tool === 'presets') renderInspector();
    });
    $('stExportBorderBtn').addEventListener('click', () => { closeAllPopovers(); exportCurrent({ addBorder: true }); });
    $('stExportPngBtn').addEventListener('click', () => { closeAllPopovers(); exportCurrent({ format: 'image/png' }); });

    qsa('.ed-right-rail .icon-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.tool;
        if (!isProUser() && (t === 'edit' || t === 'presets' || t === 'crop' || t === 'masking' || t === 'remove')) {
          openProGate(t === 'edit' ? 'Web Darkroom Editor' : (t === 'presets' ? 'Pro Presets' : 'Crop & Straighten'));
          return;
        }
        app.tool = t;
        updateToolRailUI();
        renderInspector();
      });
    });

    // Zoom & Pan & Eyedropper
    $('stZoomInBtn').addEventListener('click', () => { app.zoom = Math.min(4, app.zoom + 0.25); updateZoomUI(); });
    $('stZoomOutBtn').addEventListener('click', () => { app.zoom = Math.max(0.5, app.zoom - 0.25); if (app.zoom <= 1) { app.panX = 0; app.panY = 0; } updateZoomUI(); });
    $('stZoomFitBtn').addEventListener('click', () => { app.zoom = 1; app.panX = 0; app.panY = 0; updateZoomUI(); });

    const stage = $('stEdStage');
    stage.addEventListener('wheel', (ev) => {
      if (!app.editorOpen) return;
      ev.preventDefault();
      app.zoom = Math.max(0.5, Math.min(4, app.zoom + (ev.deltaY < 0 ? 0.15 : -0.15)));
      if (app.zoom <= 1) { app.panX = 0; app.panY = 0; }
      updateZoomUI();
    }, { passive: false });

    if ($('stProEngineToggle')) {
      $('stProEngineToggle').addEventListener('change', (ev) => {
        const val = ev.target.checked ? '1' : '0';
        localStorage.setItem('celora_pro_engine', val);
        syncProEngineUI();
        showToast(val === '1' ? 'Switched to Priority Pro Engine' : 'Switched to Standard Engine');
      });
    }

    let panning = false, paintingCanvas = false, panStartX = 0, panStartY = 0;
    // Batch C+: pinch-to-zoom, double-tap zoom, press-and-hold original.
    const stagePtrs = new Map();
    let pinchStartDist = 0, pinchStartZoom = 1, pinchMidX = 0, pinchMidY = 0;
    let holdTimer = 0, lastStageTap = 0, holdStartX = 0, holdStartY = 0;
    const brushModeActive = () =>
      app.tool === 'masking' || app.tool === 'remove' ||
      app.tool === 'crop' || app.eydropperActive;
    const endBeforeHold = () => {
      clearTimeout(holdTimer);
      if (app.beforeHeld) {
        app.beforeHeld = false;
        $('stBeforeBadge').classList.remove('show');
        updateSplitClip();
      }
    };
    const canvasNormPos = (ev) => {
      const cv = $('stEditorCanvas');
      const r = cv.getBoundingClientRect();
      return [
        Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)),
        Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)),
      ];
    };
    const applyCanvasPaint = (ev, isStart) => {
      const [nx, ny] = canvasNormPos(ev);
      if (app.tool === 'remove') {
        app.removeStrokes.push({ x: nx, y: ny, r: app.removeBrushSize, erase: !!app.removeErase });
        scheduleRender(false);
        return;
      }
      if (app.tool === 'masking') {
        const m = ensureMaskLayers();
        m.enabled = true;
        if (m.type === 'brush' || m.type === 'subject' || m.type === 'sky' || m.type === 'background') {
          if (!Array.isArray(m.strokes)) m.strokes = [];
          m.strokes.push({ x: nx, y: ny, r: app.maskBrushSize, erase: !!app.maskErase });
        } else if (m.type === 'radial') {
          m.cx = nx; m.cy = ny;
        } else if (m.type === 'linear') {
          if (isStart) { m.x1 = nx; m.y1 = ny; m.x2 = nx; m.y2 = Math.min(1, ny + 0.25); }
          else { m.x2 = nx; m.y2 = ny; }
        }
        scheduleRender(false);
      }
    };

    const clampWebPan = () => {
      if (app.zoom <= 1.02) { app.panX = 0; app.panY = 0; return; }
      const cv = $('stEditorCanvas');
      const r = cv.getBoundingClientRect();
      const sr = stage.getBoundingClientRect();
      const maxX = Math.max(0, (r.width - sr.width) / 2) + 60;
      const maxY = Math.max(0, (r.height - sr.height) / 2) + 60;
      app.panX = Math.max(-maxX, Math.min(maxX, app.panX));
      app.panY = Math.max(-maxY, Math.min(maxY, app.panY));
    };
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.target === $('stEditorCanvas')) {
        // Fix-2: while painting, extra pointers never start pinch/pan.
        if ((app.tool === 'masking' || app.tool === 'remove') && paintingCanvas) return;
        stagePtrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (stagePtrs.size === 2) {
          if (brushModeActive()) { stagePtrs.delete(ev.pointerId); return; }
          // 2nd finger = pinch: cancel press-and-hold + painting.
          endBeforeHold();
          paintingCanvas = false;
          panning = false;
          const pts = Array.from(stagePtrs.values());
          pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
          pinchStartZoom = app.zoom;
          pinchMidX = (pts[0].x + pts[1].x) / 2;
          pinchMidY = (pts[0].y + pts[1].y) / 2;
          return;
        }
        if (stagePtrs.size === 1 && !brushModeActive()) {
          const now = Date.now();
          if (now - lastStageTap < 280) {
            clearTimeout(holdTimer);
            lastStageTap = 0;
            app.zoom = app.zoom > 1.05 ? 1 : 2.2;
            if (app.zoom === 1) { app.panX = 0; app.panY = 0; }
            updateZoomUI();
            return;
          }
          lastStageTap = now;
          holdStartX = ev.clientX; holdStartY = ev.clientY;
          if (!app.splitActive) {
            holdTimer = setTimeout(() => {
              if (stagePtrs.size !== 1 || brushModeActive()) return;
              app.beforeHeld = true;
              $('stBeforeBadge').classList.add('show');
              updateSplitClip();
            }, 250);
          }
        }
      }
      if ((app.tool === 'masking' || app.tool === 'remove') && ev.target === $('stEditorCanvas')) {
        paintingCanvas = true;
        if (app.tool === 'masking') pushUndo();
        applyCanvasPaint(ev, true);
        return;
      }
      if (app.eydropperActive && ev.target === $('stEditorCanvas')) {
        const cv = $('stEditorCanvas');
        const r = cv.getBoundingClientRect();
        const nx = (ev.clientX - r.left) / r.width;
        const ny = (ev.clientY - r.top) / r.height;
        pushUndo();
        const wb = E.computeWhiteBalanceFromPoint(cv, nx, ny);
        app.state.temp = wb.temp;
        app.state.tint = wb.tint;
        app.eydropperActive = false;
        cv.style.cursor = '';
        renderInspector();
        scheduleRender(true);
        showToast('White balance sampled');
        return;
      }
      if (app.zoom > 1 && !brushModeActive() && ev.target.closest('#stCanvasWrap')) {
        panning = true;
        panStartX = ev.clientX - app.panX;
        panStartY = ev.clientY - app.panY;
      }
    });
    window.addEventListener('pointermove', (ev) => {
      if (stagePtrs.has(ev.pointerId)) {
        stagePtrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (stagePtrs.size === 2 && !brushModeActive() && !paintingCanvas) {
          const pts = Array.from(stagePtrs.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          app.zoom = Math.max(1, Math.min(4, pinchStartZoom * (dist / pinchStartDist)));
          const midX = (pts[0].x + pts[1].x) / 2;
          const midY = (pts[0].y + pts[1].y) / 2;
          if (app.zoom > 1.02) {
            app.panX += midX - pinchMidX;
            app.panY += midY - pinchMidY;
          }
          pinchMidX = midX; pinchMidY = midY;
          if (app.zoom <= 1.02) { app.zoom = 1; app.panX = 0; app.panY = 0; }
          clampWebPan();
          updateZoomUI();
          return;
        }
        if (stagePtrs.size === 1 &&
            Math.hypot(ev.clientX - holdStartX, ev.clientY - holdStartY) > 8) {
          endBeforeHold(); // movement cancels press-and-hold
        }
      }
      if (paintingCanvas) { applyCanvasPaint(ev, false); return; }
      if (!panning || brushModeActive()) return;
      app.panX = ev.clientX - panStartX;
      app.panY = ev.clientY - panStartY;
      clampWebPan();
      updateZoomUI();
    });
    const onStagePtrEnd = (ev) => {
      if (ev && ev.pointerId !== undefined) stagePtrs.delete(ev.pointerId);
      if (stagePtrs.size === 1 && app.zoom > 1 && !brushModeActive()) {
        const remaining = Array.from(stagePtrs.values())[0];
        panning = true;
        panStartX = remaining.x - app.panX;
        panStartY = remaining.y - app.panY;
      }
      endBeforeHold();
      if (paintingCanvas) { paintingCanvas = false; renderInspector(); scheduleRender(true); }
      panning = false;
    };
    window.addEventListener('pointerup', onStagePtrEnd);
    window.addEventListener('pointercancel', onStagePtrEnd);

    // Split Wipe Drag (measured strictly against the fitted photo box, works when zoomed/panned)
    let draggingSplit = false;
    const splitLineEl = $('stSplitLine');
    splitLineEl.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      draggingSplit = true;
      if (splitLineEl.setPointerCapture) {
        try { splitLineEl.setPointerCapture(ev.pointerId); } catch (_) {}
      }
    });
    const updateSplitFromClientX = (clientX) => {
      const wrap = $('stCanvasWrap') || $('stEditorCanvas');
      if (!wrap) return;
      const r = wrap.getBoundingClientRect();
      if (!r.width) return;
      app.splitPos = Math.max(2, Math.min(98, ((clientX - r.left) / r.width) * 100));
      updateSplitClip();
    };
    window.addEventListener('pointermove', (ev) => {
      if (!draggingSplit) return;
      ev.preventDefault();
      updateSplitFromClientX(ev.clientX);
    });
    const endSplitDrag = () => { draggingSplit = false; };
    window.addEventListener('pointerup', endSplitDrag);
    window.addEventListener('pointercancel', endSplitDrag);
    window.addEventListener('resize', () => { if (app.editorOpen) fitWebCanvasWrap(); });

    // Modals
    $('stAuthCloseBtn').addEventListener('click', () => { if (app.user) $('stAuthModal').classList.remove('open'); });
    $('stAuthToggleBtn').addEventListener('click', () => openAuthModal(app.authMode === 'login' ? 'register' : 'login', !app.user));
    if ($('stAuthForgotBtn')) $('stAuthForgotBtn').addEventListener('click', () => openAuthModal('forgot', !app.user));
    $('stAuthSubmitBtn').addEventListener('click', submitAuth);
    $('stSendOtpBtn').addEventListener('click', async () => {
      const email = $('stAuthEmail').value.trim();
      if (!email) return ($('stAuthErr').textContent = 'Enter your email first');
      try {
        const ep = app.authMode === 'forgot' ? '/api/auth/forgot-password' : '/api/auth/send-otp';
        const res = await celoraFetch(ep, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
        });
        const data = await safeJson(res);
        if (!res.ok || !data.ok) throw new Error(data.error || 'Could not send code');
        showToast('6-digit code sent to ' + email);
      } catch (err) {
        $('stAuthErr').textContent = err.message;
      }
    });
    if ($('stProCloseBtn')) $('stProCloseBtn').addEventListener('click', () => $('stProModal').classList.remove('open'));
    if ($('stProWaitBtn')) $('stProWaitBtn').addEventListener('click', async () => {
      const email = ($('stProWaitEmail').value || '').trim();
      const msg = $('stProWaitMsg');
      if (!email || !email.includes('@')) { msg.style.color = '#F87171'; msg.textContent = 'Enter a valid email address.'; return; }
      $('stProWaitBtn').disabled = true;
      try {
        const res = await celoraFetch('/api/waitlist', {
          method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ email, source: 'web_studio_pro_gate' }),
        });
        const data = await safeJson(res);
        if (!res.ok || !data.ok) throw new Error(data.error || 'Could not join waitlist');
        msg.style.color = 'var(--success)';
        msg.textContent = "You're on the CeloraPRO priority waitlist!";
        showToast('Joined CeloraPRO Waitlist');
      } catch (err) {
        msg.style.color = '#F87171';
        msg.textContent = err.message;
      } finally {
        $('stProWaitBtn').disabled = false;
      }
    });


    // Global click to dismiss popovers
    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('.st-pop') && !ev.target.closest('#stPlusBtn') && !ev.target.closest('#stAccBtn') && !ev.target.closest('#stEdMoreBtn')) {
        closeAllPopovers();
      }
    });

    // Keyboard Shortcuts
    window.addEventListener('keydown', (ev) => {
      if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'SELECT')) {
        return;
      }
      if (ev.key === '?' && !ev.ctrlKey && !ev.metaKey) {
        $('stShortcutsModal').classList.toggle('open');
        return;
      }
      if (ev.key === 'Escape') {
        closeAllPopovers();
        $('stShortcutsModal').classList.remove('open');
        $('stAuthModal').classList.remove('open');
        const sem = $('stSmartExportModal'); if (sem) sem.remove();
        const pm = $('stProModal'); if (pm) pm.classList.remove('open');
        return;
      }
      if (!app.editorOpen) return;

      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) doRedo(); else doUndo();
      } else if (mod && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        doRedo();
      } else if (mod && ev.key.toLowerCase() === 'e') {
        ev.preventDefault();
        openSmartExportModal();
      } else if (ev.key === '\\') {
        if (!app.beforeHeld) {
          app.beforeHeld = true;
          $('stBeforeBadge').classList.add('show');
          updateSplitClip();
        }
      } else if (ev.shiftKey && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        toggleSplit();
      } else if (!mod && !ev.shiftKey) {
        const k = ev.key.toLowerCase();
        if (k === 'e') { if (!isProUser()) { openProGate('Web Darkroom Editor'); return; } app.tool = 'edit'; updateToolRailUI(); renderInspector(); }
        else if (k === 'p') { if (!isProUser()) { openProGate('Pro Presets'); return; } app.tool = 'presets'; updateToolRailUI(); renderInspector(); }
        else if (k === 'c') { if (!isProUser()) { openProGate('Crop & Straighten'); return; } app.tool = 'crop'; updateToolRailUI(); renderInspector(); }
        else if (k === 'm') { if (!isProUser()) { openProGate('Masking Studio'); return; } app.tool = 'masking'; updateToolRailUI(); renderInspector(); }
        else if (k === 'r') { if (!isProUser()) { openProGate('Object Remove'); return; } app.tool = 'remove'; updateToolRailUI(); renderInspector(); }
        else if (k === 'a') { app.tool = 'ai'; updateToolRailUI(); renderInspector(); }
        else if (ev.key === '+' || ev.key === '=') { app.zoom = Math.min(4, (app.zoom || 1) + 0.25); if ($('stCanvasWrap')) $('stCanvasWrap').style.transform = 'scale(' + app.zoom + ')'; }
        else if (ev.key === '-') { app.zoom = Math.max(0.5, (app.zoom || 1) - 0.25); if ($('stCanvasWrap')) $('stCanvasWrap').style.transform = 'scale(' + app.zoom + ')'; }
        else if (ev.key === '0') { app.zoom = 1; if ($('stCanvasWrap')) $('stCanvasWrap').style.transform = 'scale(1)'; }
      }
    });

    window.addEventListener('keyup', (ev) => {
      if (ev.key === '\\' && app.beforeHeld) {
        app.beforeHeld = false;
        $('stBeforeBadge').classList.remove('show');
        updateSplitClip();
      }
    });
  }


  // =========================================================================
  // COMPLIANCE & DATA-LOSS SAFETY UI (Data Export, Typed Delete, Trash, A11y)
  // =========================================================================
  function bindComplianceAndSafetyUI() {
    let lastFocusEl = null;
    const openModalA11y = (id) => {
      lastFocusEl = document.activeElement;
      const m = $(id);
      if (m) {
        m.classList.add('open');
        const firstInput = m.querySelector('input, button');
        if (firstInput) setTimeout(() => firstInput.focus(), 40);
      }
    };
    const closeModalA11y = (id) => {
      const m = $(id);
      if (m) m.classList.remove('open');
      if (lastFocusEl && typeof lastFocusEl.focus === 'function') {
        try { lastFocusEl.focus(); } catch (_) {}
      }
    };

    // WCAG 2.2 AA: Escape closes any open dialog/modal and returns focus
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ['stDeleteAccModal', 'stTrashModal', 'stProModal', 'stPresetModal'].forEach((id) => {
          const m = $(id);
          if (m && m.classList.contains('open')) closeModalA11y(id);
        });
      }
    });

    // Self-service JSON Data Export (#13)
    const expBtn = $('stExportDataBtn');
    if (expBtn) {
      expBtn.addEventListener('click', async () => {
        closeAllPopovers();
        if (!app.user) { openAuthModal('login'); return; }
        showToast('Preparing your data export...');
        try {
          const r = await celoraFetch('/api/account/export?format=zip', { credentials: 'include', headers: authHeaders() });
          if (!r.ok) throw new Error('Export failed');
          const blob = await r.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'celora-account-export.zip';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          showToast('Downloaded celora-account-export.zip');
        } catch (_) {
          showToast('Could not export account data');
        }
      });
    }

    // Typed-Confirmation Delete Account (#10)
    const delAccBtn = $('stDeleteAccountBtn');
    const delAccInput = $('stDelAccInput');
    const delAccConfirm = $('stDelAccConfirmBtn');
    const delAccErr = $('stDelAccErr');
    if (delAccBtn) {
      delAccBtn.addEventListener('click', () => {
        closeAllPopovers();
        if (!app.user) { openAuthModal('login'); return; }
        if (delAccInput) delAccInput.value = '';
        if (delAccErr) delAccErr.textContent = '';
        if (delAccConfirm) { delAccConfirm.disabled = true; delAccConfirm.style.opacity = '0.45'; }
        openModalA11y('stDeleteAccModal');
      });
    }
    if (delAccInput && delAccConfirm) {
      delAccInput.addEventListener('input', () => {
        const ok = delAccInput.value.trim().toUpperCase() === 'DELETE';
        delAccConfirm.disabled = !ok;
        delAccConfirm.style.opacity = ok ? '1' : '0.45';
      });
    }
    ['stDelAccCloseBtn', 'stDelAccCancelBtn'].forEach((id) => {
      if ($(id)) $(id).addEventListener('click', () => closeModalA11y('stDeleteAccModal'));
    });
    if (delAccConfirm) {
      delAccConfirm.addEventListener('click', async () => {
        if (!delAccInput || delAccInput.value.trim().toUpperCase() !== 'DELETE') return;
        delAccConfirm.disabled = true;
        try {
          const sendDelete = (extra) => celoraFetch('/api/auth/delete-account', {
            method: 'POST',
            credentials: 'include',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(Object.assign({ confirm_text: 'DELETE' }, extra || {})),
          });
          let r = await sendDelete({});
          if (r.status === 403) {
            const first = await r.clone().json().catch(() => ({}));
            if (first.code === 'otp_required') {
              await celoraFetch('/api/auth/send-otp', {
                method: 'POST',
                credentials: 'include',
                headers: authHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ email: app.user.email, purpose: 'delete_account' }),
              });
              const otp = window.prompt('Enter the 6-digit code sent to your email to confirm permanent account deletion:');
              if (!otp) { delAccConfirm.disabled = false; return; }
              r = await sendDelete({ otp_code: otp.trim() });
            } else {
              const pw = window.prompt('Enter your current Celora password to confirm permanent account deletion:');
              if (!pw) { delAccConfirm.disabled = false; return; }
              r = await sendDelete({ password: pw });
            }
          }
          if (!r.ok) {
            const errData = await r.json().catch(() => ({}));
            throw new Error(errData.error || 'Delete failed');
          }
          clearWebUserState();
          closeModalA11y('stDeleteAccModal');
          showToast('Account permanently deleted');
          setTimeout(() => window.location.href = '/', 900);
        } catch (_) {
          if (delAccErr) delAccErr.textContent = 'Could not delete account. Please try again.';
          delAccConfirm.disabled = false;
        }
      });
    }

    // Soft-Delete Trash & Restore (#11)
    async function renderWebTrash() {
      const listEl = $('stTrashList');
      if (!listEl) return;
      listEl.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:12.5px;">Loading Trash...</div>';
      try {
        const r = await celoraFetch('/api/creations/trash', { credentials: 'include', headers: authHeaders() });
        const d = await safeJson(r);
        const items = (d && d.items) || [];
        if ($('stTrashBadge')) $('stTrashBadge').textContent = String(items.length);
        if (!items.length) {
          listEl.innerHTML = '<div style="grid-column:1/-1;color:var(--muted);font-size:13px;padding:18px 0;text-align:center;">Trash is empty.</div>';
          return;
        }
        listEl.innerHTML = '';
        items.forEach((it) => {
          const card = document.createElement('div');
          card.style.cssText = 'border:1px solid var(--border);border-radius:10px;overflow:hidden;background:rgba(255,255,255,0.03);display:flex;flex-direction:column;';
          card.innerHTML = `
            <img src="${escapeHtml(safeMediaUrl(it.output_url))}" alt="${escapeHtml(it.style || 'Trashed item')}" loading="lazy" style="width:100%;aspect-ratio:1/1;object-fit:cover;" />
            <div style="padding:7px;display:flex;flex-direction:column;gap:5px;">
              <span style="font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(it.style || 'Creation')} · ${escapeHtml(it.expires_in_days)}d left</span>
              <button type="button" class="pill-btn ghost" style="padding:4px 8px;font-size:11px;justify-content:center;">Restore</button>
            </div>`;
          card.querySelector('button').addEventListener('click', async () => {
            try {
              const rr = await celoraFetch('/api/creations/' + encodeURIComponent(it.job_id) + '/restore', {
                method: 'POST',
                credentials: 'include',
                headers: authHeaders(),
              });
              if (rr.ok) {
                showToast('Restored to Cloud Gallery');
                await Promise.allSettled([renderWebTrash(), syncCloudGallery(true)]);
              }
            } catch (_) { showToast('Could not restore item'); }
          });
          listEl.appendChild(card);
        });
      } catch (_) {
        listEl.innerHTML = '<div style="grid-column:1/-1;color:#F87171;font-size:12.5px;">Could not load Trash.</div>';
      }
    }

    if ($('stOpenTrashBtn')) {
      $('stOpenTrashBtn').addEventListener('click', () => {
        closeAllPopovers();
        if (!app.user) { openAuthModal('login'); return; }
        openModalA11y('stTrashModal');
        renderWebTrash();
      });
    }
    ['stTrashCloseBtn', 'stTrashDoneBtn'].forEach((id) => {
      if ($(id)) $(id).addEventListener('click', () => closeModalA11y('stTrashModal'));
    });
    if ($('stTrashEmptyBtn')) {
      $('stTrashEmptyBtn').addEventListener('click', async () => {
        try {
          const r = await celoraFetch('/api/creations/trash/empty', {
            method: 'POST',
            credentials: 'include',
            headers: authHeaders(),
          });
          if (r.ok) {
            showToast('Trash emptied permanently');
            renderWebTrash();
          } else {
            const d = await safeJson(r).catch(() => ({}));
            showToast(d.error || 'Could not empty Trash');
            renderWebTrash();
          }
        } catch (_) { showToast('Could not empty Trash'); }
      });
    }
  }


  // =========================================================================
  // BATCH 6: SHARE LINKS, WORKSPACE SYNC, PROFILE & SESSIONS
  // =========================================================================
  let workspaceSyncTimer = null;
  let workspaceSyncInFlight = false;

  function scheduleWorkspaceSync() {
    if (!app.user) return;
    clearTimeout(workspaceSyncTimer);
    workspaceSyncTimer = setTimeout(() => { syncWorkspaceToCloud(false); }, 900);
  }

  async function syncWorkspaceToCloud(showResult) {
    if (!app.user || workspaceSyncInFlight) return false;
    workspaceSyncInFlight = true;
    try {
      const r = await celoraFetch('/api/workspace/sync', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          custom_presets: (app.userPresets || []).slice(0, 50),
          favorite_styles: Array.from(favIds).slice(0, 100),
          preferences: { favorite_profiles: loadJson('celora_fav_profiles_v1', []) },
        }),
      });
      const d = await safeJson(r);
      if (!r.ok || !d.ok) throw new Error(d.error || 'Sync failed');
      if (showResult) showToast('Presets & favorites synced');
      return true;
    } catch (err) {
      if (showResult) showToast(err.message || 'Could not sync workspace');
      return false;
    } finally {
      workspaceSyncInFlight = false;
    }
  }

  async function pullWorkspaceFromCloud() {
    if (!app.user) return;
    try {
      const r = await celoraFetch('/api/workspace/sync', { credentials: 'include', headers: authHeaders() });
      const d = await safeJson(r);
      if (!r.ok || !d.ok) return;
      const cloudPresets = Array.isArray(d.custom_presets) ? d.custom_presets : [];
      const seen = new Set((app.userPresets || []).map((p) => String(p.id || p.name || '')));
      cloudPresets.forEach((p) => {
        const key = String((p && (p.id || p.name)) || '');
        if (p && p.name && p.adj && key && !seen.has(key)) {
          app.userPresets.push(p);
          seen.add(key);
        }
      });
      app.userPresets = (app.userPresets || []).slice(0, 50);
      saveJson('celora_st_presets', app.userPresets);
      if (Array.isArray(d.favorite_styles)) {
        d.favorite_styles.forEach((id) => favIds.add(String(id)));
        try { localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(favIds))); } catch (_) {}
      }
      if (d.preferences && Array.isArray(d.preferences.favorite_profiles)) {
        saveJson('celora_fav_profiles_v1', d.preferences.favorite_profiles);
      }
      renderRecentGrid();
      renderPhotosGrid();
      // Upload the merged local+cloud state so deletions/additions converge.
      scheduleWorkspaceSync();
    } catch (_) {}
  }

  async function shareCreation(jobId) {
    if (!app.user) { openAuthModal('login'); return; }
    if (!jobId) { showToast('Save this creation to Cloud first'); return; }
    try {
      const r = await celoraFetch('/api/creations/' + encodeURIComponent(jobId) + '/share', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ expires_hours: 72, allow_download: true }),
      });
      const d = await safeJson(r);
      if (!r.ok || !d.share_url) throw new Error(d.error || 'Could not create share link');
      if (navigator.share) {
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
  window.celoraShareCreation = shareCreation;
  window.celoraSyncWorkspaceToCloud = () => syncWorkspaceToCloud(true);

  async function editProfile() {
    if (!app.user) { openAuthModal('login'); return; }
    const fullname = window.prompt('Display name', app.user.fullname || '');
    if (fullname === null) return;
    const city = window.prompt('City (optional)', app.user.city || '');
    if (city === null) return;
    try {
      const r = await celoraFetch('/api/account/profile', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ fullname: fullname.trim(), city: city.trim() }),
      });
      const d = await safeJson(r);
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not update profile');
      if (d.user) {
        app.user = Object.assign({}, app.user, d.user);
        try { localStorage.setItem('celora_user', JSON.stringify(app.user)); } catch (_) {}
        $('stAccName').textContent = ((app.user.fullname || 'Creator') + (isProUser() ? ' · PRO' : ' · Free'));
      }
      showToast('Profile updated');
    } catch (err) {
      showToast(err.message || 'Could not update profile');
    }
  }

  async function revokeOtherDevices() {
    if (!app.user) { openAuthModal('login'); return; }
    if (!window.confirm('Sign out all other devices? This device stays signed in.')) return;
    try {
      const r = await celoraFetch('/api/account/sessions/revoke-all', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      });
      const d = await safeJson(r);
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not revoke sessions');
      showToast('Signed out ' + (d.revoked_count || 0) + ' other device session(s)');
    } catch (err) {
      showToast(err.message || 'Could not revoke sessions');
    }
  }

  function bindBatch6AccountUI() {
    if ($('stEditProfileBtn')) $('stEditProfileBtn').addEventListener('click', () => { closeAllPopovers(); editProfile(); });
    if ($('stWorkspaceSyncBtn')) $('stWorkspaceSyncBtn').addEventListener('click', async () => {
      closeAllPopovers();
      if (!app.user) { openAuthModal('login'); return; }
      await pullWorkspaceFromCloud();
      await syncWorkspaceToCloud(true);
    });
    if ($('stRevokeDevicesBtn')) $('stRevokeDevicesBtn').addEventListener('click', () => { closeAllPopovers(); revokeOtherDevices(); });
    if ($('stMediaShareBtn')) $('stMediaShareBtn').addEventListener('click', () => {
      const p = app.activeMediaPhoto;
      if (p && p.jobId) shareCreation(p.jobId);
    });
  }

  // =========================================================================
  // BOOT
  // =========================================================================
  function init() {
    mountMascots();
    renderChecklist();
    renderWorkflows();
    bindEvents();
    bindComplianceAndSafetyUI();
    bindBatch6AccountUI();
    Promise.allSettled([fetchApkLink(), fetchAuthAndCloud()]);

    // Support direct ?tool=ai or ?view=styles deep links from landing page
    const params = new URLSearchParams(window.location.search);
    const v = params.get('view');
    const t = params.get('tool');
    if (v === 'photos' || v === 'styles') switchView(v);
    if (t === 'ai' || t === 'presets' || t === 'edit') {
      setTimeout(() => openSampleOrLatest({ tool: t }), 250);
    }
  }

  // v2.2.0: Desktop bridge hooks (Windows Tauri v2)
  window.CeloraStudioHooks = {
    ingestFiles: (files) => ingestFiles(files),
    setAuthToken: (tok) => {
      app.token = tok ? String(tok) : '';
    },
    refreshAuth: () => fetchAuthAndCloud(),
    openAuthModal: (mode) => openAuthModal(mode || 'login', false),
    toast: (msg) => showToast(msg),
    getActiveCanvas: () => $('stCanvas'),
  };
  if (DESKTOP_MODE) {
    document.body.classList.remove('studio-locked');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();


  // Pick #3: Contextual Sticky Banner (shown only to Free-tier signed-in users)
  function initStudioStickyBanner() {
    const bar = document.getElementById('stStickyBanner');
    const closeBtn = document.getElementById('stStickyClose');
    const ctaBtn = document.getElementById('stStickyCta');
    if (!bar) return;
    const u = (typeof state !== 'undefined' && state && state.user) || window.__celoraUser || null;
    const isPro = !!(u && (u.has_active_pro || u.is_pro || u.is_admin || u.is_owner));
    const dismissed = localStorage.getItem('celora_st_banner_v1') === '1';
    bar.style.display = (!isPro && u && !dismissed) ? 'flex' : 'none';
    if (closeBtn && !closeBtn.dataset.wired) {
      closeBtn.dataset.wired = '1';
      closeBtn.addEventListener('click', () => {
        bar.style.display = 'none';
        localStorage.setItem('celora_st_banner_v1', '1');
      });
    }
    if (ctaBtn && !ctaBtn.dataset.wired) {
      ctaBtn.dataset.wired = '1';
      ctaBtn.addEventListener('click', () => {
        const acc = document.getElementById('stAccBtn');
        if (acc) acc.click();
      });
    }
  }

  setTimeout(initStudioStickyBanner, 1200);

  // Drop A #8: Flowbite-style Ctrl+K Command Palette for Web Studio
  (function initStudioCommandPalette() {
    const backdrop = document.getElementById('stCmdBackdrop');
    const input = document.getElementById('stCmdInput');
    const list = document.getElementById('stCmdList');
    if (!backdrop || !input || !list) return;

    const actions = [
      { label: 'Upload Photos to Studio', kbd: 'U', run: () => { const p = document.getElementById('stPhotoInput'); if (p) p.click(); } },
      { label: 'Go to Studio Home', kbd: '1', run: () => { const b = document.querySelector('.rail-btn[data-view="home"]'); if (b) b.click(); } },
      { label: 'Go to My Library', kbd: '2', run: () => { const b = document.querySelector('.rail-btn[data-view="photos"]'); if (b) b.click(); } },
      { label: 'Go to AI Styles & Presets', kbd: '3', run: () => { const b = document.querySelector('.rail-btn[data-view="styles"]'); if (b) b.click(); } },
      { label: 'Sync 7-Day Cloud Gallery', kbd: 'S', run: () => { const b = document.getElementById('stSyncBtn'); if (b) b.click(); } },
      { label: 'Open Account & Celora PRO', kbd: 'A', run: () => { const b = document.getElementById('stAccBtn'); if (b) b.click(); } },
      { label: 'View Keyboard Shortcuts', kbd: '?', run: () => { const b = document.getElementById('stShortcutsBtn'); if (b) b.click(); } },
    ];

    function render(q) {
      list.innerHTML = '';
      const low = (q || '').trim().toLowerCase();
      actions.filter((a) => !low || a.label.toLowerCase().includes(low)).forEach((a) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'st-cmd-item';
        const sp1 = document.createElement('span'); sp1.textContent = a.label;
        const sp2 = document.createElement('span'); sp2.className = 'st-cmd-kbd'; sp2.textContent = a.kbd;
        btn.append(sp1, sp2);
        btn.addEventListener('click', () => { close(); a.run(); });
        list.appendChild(btn);
      });
    }
    function open() {
      backdrop.classList.add('open');
      backdrop.setAttribute('aria-hidden', 'false');
      input.value = '';
      render('');
      setTimeout(() => input.focus(), 40);
    }
    function close() {
      backdrop.classList.remove('open');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    input.addEventListener('input', (e) => render(e.target.value));
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (backdrop.classList.contains('open')) close(); else open();
      } else if (e.key === 'Escape' && backdrop.classList.contains('open')) {
        close();
      }
    });
  })();



// Batch L: Offline-aware status notifications (local darkroom stays 100% usable offline)
// #19: honest wording — only work already open on this device is safe
// offline; sign-in, cloud gallery and AI all need the network.
function celoraNetToast(msg, ms) {
  try {
    const t = document.getElementById('stToast');
    if (t) { t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), ms); }
  } catch (_) {}
}
window.addEventListener('offline', () => {
  celoraNetToast('You are offline — edits already open stay on this device; sign-in, Cloud Gallery and AI are paused until you reconnect.', 5200);
});
window.addEventListener('online', () => {
  celoraNetToast('Back online — Cloud Gallery and AI can reconnect now.', 3000);
});
if (typeof navigator !== 'undefined' && navigator.onLine === false) {
  setTimeout(() => celoraNetToast('You are offline — sign-in, Cloud Gallery and AI need a connection; only edits already open on this device are available.', 5200), 600);
}

/* P2 #53: Register Celora Studio PWA Service Worker for offline darkroom shell */
if (!window.CELORA_DESKTOP && 'serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

;(function(){var k=document.getElementById('stCmdKbd');if(!k)return;var f=function(){window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));};k.addEventListener('click',f);k.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();f();}});})();
