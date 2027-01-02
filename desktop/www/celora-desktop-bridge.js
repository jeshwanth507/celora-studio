/**
 * Celora Studio Windows Desktop Bridge (Tauri v2)
 * - Custom Ivory Lime frameless titlebar (min/max/close/fullscreen)
 * - Single-instance & cold-start "Open with Celora Studio" file loading
 * - OS Drag-and-Drop + fast Ctrl+V clipboard image paste
 * - Native Save As dialog remembering last export folder + binary FS writes
 * - Windows Credential Manager token storage (keyring v3) + system-browser loopback auth
 * - Offline Darkroom / Online AI live status pill + signed GitHub Release updater
 */
(function () {
  'use strict';

  const T = window.__TAURI__;
  const core = T && T.core;
  const winApi = T && T.window;
  const evApi = T && T.event;
  const dlgApi = T && T.dialog;
  const openerApi = T && T.opener;
  const updaterApi = T && T.updater;

  const isTauri = Boolean(core && typeof core.invoke === 'function');
  const appWindow = winApi && typeof winApi.getCurrentWindow === 'function'
    ? winApi.getCurrentWindow()
    : null;

  function b64ToFile(base64, name, mime) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name || 'photo.jpg', { type: mime || 'image/jpeg' });
  }

  function dirnameOf(filePath) {
    const norm = String(filePath || '').replace(/\//g, '\\');
    const idx = norm.lastIndexOf('\\');
    return idx > 0 ? norm.slice(0, idx) : '';
  }

  async function openLocalPaths(paths) {
    if (!isTauri || !Array.isArray(paths) || !paths.length) return;
    const files = [];
    for (const p of paths) {
      try {
        const payload = await core.invoke('read_local_image', { path: String(p) });
        if (payload && payload.base64) {
          files.push(b64ToFile(payload.base64, payload.name, payload.mime));
        }
      } catch (err) {
        console.warn('[CeloraDesktop] Could not open image:', p, err);
      }
    }
    if (files.length && window.CeloraStudioHooks && window.CeloraStudioHooks.ingestFiles) {
      window.CeloraStudioHooks.ingestFiles(files);
      if (window.CeloraStudioHooks.toast) {
        window.CeloraStudioHooks.toast(
          files.length === 1 ? ('Opened ' + files[0].name) : ('Opened ' + files.length + ' photos')
        );
      }
    }
  }

  async function saveBlobNatively(blob, suggestedName) {
    if (!isTauri || !dlgApi || typeof dlgApi.save !== 'function') return false;
    const name = suggestedName || 'celora-export.png';
    const ext = (name.split('.').pop() || 'png').toLowerCase();
    const filterMap = {
      gif: [{ name: 'Animated GIF', extensions: ['gif'] }],
      png: [{ name: 'PNG Image', extensions: ['png'] }],
      jpg: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
      jpeg: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
      webp: [{ name: 'WebP Image', extensions: ['webp'] }],
      json: [{ name: 'Celora Preset JSON', extensions: ['json'] }],
      zip: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    };
    const filters = filterMap[ext] || [{ name: 'Image', extensions: ['png', 'jpg', 'webp', 'gif'] }];

    let defaultPath = name;
    try {
      const lastDir = await core.invoke('get_last_export_dir');
      if (lastDir) defaultPath = lastDir.replace(/[\\/]+$/, '') + '\\' + name;
    } catch (_) {}

    const chosen = await dlgApi.save({ defaultPath, filters });
    if (!chosen) return true; // user cancelled cleanly

    const ab = await blob.arrayBuffer();
    const bytes = Array.from(new Uint8Array(ab));
    await core.invoke('write_export_file', { path: chosen, bytes });
    const dir = dirnameOf(chosen);
    if (dir) core.invoke('set_last_export_dir', { dir }).catch(() => {});
    if (window.CeloraStudioHooks && window.CeloraStudioHooks.toast) {
      window.CeloraStudioHooks.toast('Saved to ' + chosen.split(/[\\/]/).pop());
    }
    return true;
  }

  // Intercept <a download="..."> clicks so Static PNG, JPEG, WebP & Animated GIF89a use native Save As
  document.addEventListener('click', (ev) => {
    if (!isTauri) return;
    const a = ev.target && ev.target.closest && ev.target.closest('a[download]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (!href.startsWith('blob:') && !href.startsWith('data:')) return;
    ev.preventDefault();
    ev.stopPropagation();
    const fname = a.getAttribute('download') || 'celora-export.png';
    fetch(href)
      .then((r) => r.blob())
      .then((blob) => saveBlobNatively(blob, fname))
      .catch((err) => {
        console.warn('[CeloraDesktop] Native save failed:', err);
        if (window.CeloraStudioHooks && window.CeloraStudioHooks.toast) {
          window.CeloraStudioHooks.toast('Save failed: ' + (err && err.message ? err.message : err));
        }
      });
  }, true);

  // Desktop bridge API exposed to celora-studio-app.js
  window.CeloraDesktop = {
    isTauri,
    saveBlob: saveBlobNatively,
    async saveToken(token) {
      if (!isTauri || !token) return;
      try { await core.invoke('cred_set_token', { token: String(token) }); } catch (_) {}
    },
    async clearToken() {
      if (!isTauri) return;
      try { await core.invoke('cred_delete_token'); } catch (_) {}
    },
    async openSystemBrowserAuth() {
      if (!isTauri || !openerApi) return;
      const state = Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map((b) => b.toString(16).padStart(2, '0')).join('');
      const port = await core.invoke('start_desktop_auth_loopback', { expectedState: state });
      const apiBase = (window.CELORA_API_BASE || 'https://celorastudio.qd.je').replace(/\/+$/, '');
      const url = apiBase + '/studio/?desktop_port=' + encodeURIComponent(String(port)) + '&desktop_state=' + encodeURIComponent(state);
      await openerApi.openUrl(url);
    },
    async openNativePicker() {
      if (!isTauri || !dlgApi || typeof dlgApi.open !== 'function') {
        const inp = document.getElementById('stPhotoInput');
        if (inp) inp.click();
        return;
      }
      const res = await dlgApi.open({
        multiple: true,
        filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'avif'] }],
      });
      if (!res) return;
      const paths = Array.isArray(res) ? res : [res];
      await openLocalPaths(paths);
    },
  };

  function updateNetworkPill() {
    const pill = document.getElementById('celoraWinNetPill');
    const lbl = document.getElementById('celoraWinNetLabel');
    if (!pill || !lbl) return;
    const online = navigator.onLine !== false;
    pill.classList.toggle('offline', !online);
    lbl.textContent = online ? 'Offline Darkroom · AI Ready' : 'Offline Mode · Darkroom Ready';
  }

  function wireTitlebar() {
    const minBtn = document.getElementById('celoraWinMin');
    const maxBtn = document.getElementById('celoraWinMax');
    const closeBtn = document.getElementById('celoraWinClose');
    const dragBar = document.getElementById('celoraWinDrag');

    if (minBtn) minBtn.addEventListener('click', () => appWindow && appWindow.minimize());
    if (maxBtn) maxBtn.addEventListener('click', () => appWindow && appWindow.toggleMaximize());
    if (closeBtn) closeBtn.addEventListener('click', () => appWindow && appWindow.close());
    if (dragBar) {
      dragBar.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        if (appWindow) appWindow.toggleMaximize();
      });
    }
  }

  function wireDesktopShortcuts() {
    window.addEventListener('keydown', (ev) => {
      const tag = (ev.target && ev.target.tagName || '').toUpperCase();
      const editingText = tag === 'INPUT' || tag === 'TEXTAREA' || (ev.target && ev.target.isContentEditable);

      if (ev.key === 'F11' && appWindow) {
        ev.preventDefault();
        appWindow.isFullscreen().then((fs) => appWindow.setFullscreen(!fs)).catch(() => {});
        return;
      }
      if (editingText) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'o') {
        ev.preventDefault();
        window.CeloraDesktop.openNativePicker();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        const expBtn = document.getElementById('stExportBtn') || document.getElementById('stSmartExportBtn');
        if (expBtn) expBtn.click();
      }
    });

    // Fast Ctrl+V image paste using standard Clipboard API (avoids slow RGBA IPC)
    window.addEventListener('paste', (ev) => {
      const tag = (ev.target && ev.target.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (ev.target && ev.target.isContentEditable)) return;
      const items = ev.clipboardData && ev.clipboardData.items;
      if (!items) return;
      const files = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length && window.CeloraStudioHooks && window.CeloraStudioHooks.ingestFiles) {
        ev.preventDefault();
        window.CeloraStudioHooks.ingestFiles(files);
        if (window.CeloraStudioHooks.toast) window.CeloraStudioHooks.toast('Pasted image from clipboard');
      }
    });
  }

  async function checkUpdates() {
    if (!isTauri || !updaterApi || typeof updaterApi.check !== 'function' || navigator.onLine === false) return;
    try {
      const update = await updaterApi.check();
      if (!update || !update.available) return;
      const btn = document.getElementById('celoraWinUpdateBtn');
      if (!btn) return;
      btn.textContent = 'Update v' + update.version;
      btn.classList.add('visible');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'Updating...';
        try {
          await update.downloadAndInstall();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Update v' + update.version;
          if (window.CeloraStudioHooks && window.CeloraStudioHooks.toast) {
            window.CeloraStudioHooks.toast('Update failed: ' + (err && err.message ? err.message : err));
          }
        }
      }, { once: true });
    } catch (_) {
      // Silent when pubkey not configured yet or offline
    }
  }

  async function boot() {
    document.body.classList.add('celora-desktop');
    wireTitlebar();
    wireDesktopShortcuts();
    updateNetworkPill();
    window.addEventListener('online', updateNetworkPill);
    window.addEventListener('offline', updateNetworkPill);

    if (!isTauri) return;

    // 1. Restore saved Bearer token from Windows Credential Manager
    try {
      const savedTok = await core.invoke('cred_get_token');
      if (savedTok && window.CeloraStudioHooks && window.CeloraStudioHooks.setAuthToken) {
        window.CeloraStudioHooks.setAuthToken(savedTok);
        if (navigator.onLine !== false && window.CeloraStudioHooks.refreshAuth) {
          window.CeloraStudioHooks.refreshAuth();
        }
      }
    } catch (_) {}

    // 2. Listen for warm-start "Open with Celora Studio" files & OS drag-and-drop
    if (evApi && typeof evApi.listen === 'function') {
      evApi.listen('celora://open-files', (e) => openLocalPaths(e.payload));
      evApi.listen('tauri://drag-drop', (e) => {
        const paths = (e.payload && e.payload.paths) || (Array.isArray(e.payload) ? e.payload : []);
        openLocalPaths(paths);
      });
      evApi.listen('celora://auth-callback', async (e) => {
        const tok = e.payload && e.payload.token;
        if (!tok) return;
        await window.CeloraDesktop.saveToken(tok);
        if (window.CeloraStudioHooks) {
          window.CeloraStudioHooks.setAuthToken(tok);
          window.CeloraStudioHooks.refreshAuth();
          window.CeloraStudioHooks.toast('Signed in to Celora Studio');
        }
      });
    }

    // 3. Drain cold-start CLI file arguments ("Open with Celora Studio")
    try {
      const pending = await core.invoke('get_pending_files');
      if (pending && pending.length) {
        setTimeout(() => openLocalPaths(pending), 350);
      }
    } catch (_) {}

    // 4. Silent cryptographic update check (GitHub Releases latest.json)
    setTimeout(checkUpdates, 4500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
