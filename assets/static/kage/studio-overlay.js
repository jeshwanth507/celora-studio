(function () {
  const backdrop = document.getElementById('ks-backdrop');
  if (!backdrop) return;

  const csrfInput = backdrop.querySelector('input[name="csrfmiddlewaretoken"]');
  const getCSRF = () => (csrfInput ? csrfInput.value : '');

  const tabs = Array.from(backdrop.querySelectorAll('.ks-tab'));
  const panels = Array.from(backdrop.querySelectorAll('.ks-panel'));
  const closeBtn = document.getElementById('ks-close');

  const state = {
    activeTab: 'image',
    lastImageId: null,
    timers: {},
  };

  function setTab(tabName, preferredStyle) {
    const valid = ['image', 'video', 'gif'].includes(tabName) ? tabName : 'image';
    state.activeTab = valid;
    tabs.forEach(t => t.classList.toggle('is-active', t.dataset.ksTab === valid));
    panels.forEach(p => p.classList.toggle('is-active', p.dataset.ksPanel === valid));

    if (preferredStyle) {
      const panel = backdrop.querySelector(`.ks-panel[data-ks-panel="${valid}"]`);
      const btn = panel && panel.querySelector(`.ks-style-btn[data-style-id="${preferredStyle}"]`);
      if (btn) selectStyleButton(panel, btn);
    }
  }

  function openStudio(tabName, preferredStyle) {
    setTab(tabName || state.activeTab, preferredStyle);
    backdrop.classList.add('is-open');
    backdrop.setAttribute('aria-hidden', 'false');
    document.body.classList.add('ks-open');
  }

  function closeStudio() {
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('ks-open');
  }

  window.openKageStudio = openStudio;
  window.closeKageStudio = closeStudio;

  // Bind all studio triggers across the Kage page
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-open-studio]');
    if (!trigger) return;
    e.preventDefault();
    const tab = trigger.getAttribute('data-open-studio') || 'image';
    const style = trigger.getAttribute('data-style') || '';
    openStudio(tab, style);
  });

  tabs.forEach(t => t.addEventListener('click', () => setTab(t.dataset.ksTab)));
  if (closeBtn) closeBtn.addEventListener('click', closeStudio);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeStudio();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && backdrop.classList.contains('is-open')) closeStudio();
  });

  // Style card selection helper
  function selectStyleButton(panel, btn) {
    panel.querySelectorAll('.ks-style-btn').forEach(b => b.classList.remove('is-selected'));
    btn.classList.add('is-selected');
    const hidden = panel.querySelector('input[name="filter"]');
    if (hidden) hidden.value = btn.dataset.styleId;
  }

  panels.forEach(panel => {
    const btns = panel.querySelectorAll('.ks-style-btn');
    btns.forEach(btn => btn.addEventListener('click', () => selectStyleButton(panel, btn)));
    if (btns.length && !panel.querySelector('.ks-style-btn.is-selected')) {
      selectStyleButton(panel, btns[0]);
    }
  });

  // File dropzone preview helper
  function wireDropzone(inputId, zoneId, thumbId, isVideo) {
    const input = document.getElementById(inputId);
    const zone = document.getElementById(zoneId);
    const thumb = document.getElementById(thumbId);
    if (!input || !zone || !thumb) return;

    const showFile = (file) => {
      if (!file) return;
      const url = URL.createObjectURL(file);
      const nameEl = thumb.querySelector('.ks-file-name');
      if (nameEl) nameEl.textContent = `${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`;
      if (isVideo) {
        const v = thumb.querySelector('video');
        if (v) { v.src = url; }
      } else {
        const img = thumb.querySelector('img');
        if (img) { img.src = url; }
      }
      thumb.classList.add('has-file');
    };

    input.addEventListener('change', () => {
      if (input.files && input.files[0]) showFile(input.files[0]);
    });
    ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, (e) => {
      e.preventDefault(); zone.classList.add('is-drag');
    }));
    ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, (e) => {
      e.preventDefault(); zone.classList.remove('is-drag');
    }));
    zone.addEventListener('drop', (e) => {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        input.files = e.dataTransfer.files;
        showFile(e.dataTransfer.files[0]);
      }
    });
  }

  wireDropzone('ks-img-file', 'ks-img-zone', 'ks-img-thumb', false);
  wireDropzone('ks-vid-file', 'ks-vid-zone', 'ks-vid-thumb', true);
  wireDropzone('ks-gif-file', 'ks-gif-zone', 'ks-gif-thumb', false);

  // Live timer helper
  function startStatus(key, statusEl, text) {
    stopStatus(key);
    statusEl.classList.remove('is-error');
    statusEl.classList.add('is-show');
    const msgEl = statusEl.querySelector('.ks-status-text');
    const spinEl = statusEl.querySelector('.ks-spinner');
    const timerEl = statusEl.querySelector('.ks-timer');
    if (msgEl) msgEl.textContent = text;
    if (spinEl) spinEl.style.display = '';
    const t0 = performance.now();
    if (timerEl) timerEl.textContent = '0.0s';
    state.timers[key] = setInterval(() => {
      if (timerEl) timerEl.textContent = ((performance.now() - t0) / 1000).toFixed(1) + 's';
    }, 100);
  }

  function stopStatus(key) {
    if (state.timers[key]) {
      clearInterval(state.timers[key]);
      delete state.timers[key];
    }
  }

  function showError(key, statusEl, message) {
    stopStatus(key);
    statusEl.classList.add('is-show', 'is-error');
    const msgEl = statusEl.querySelector('.ks-status-text');
    const spinEl = statusEl.querySelector('.ks-spinner');
    const timerEl = statusEl.querySelector('.ks-timer');
    if (msgEl) msgEl.textContent = message || 'Conversion failed.';
    if (spinEl) spinEl.style.display = 'none';
    if (timerEl) timerEl.textContent = '';
  }

  // Before/After comparison slider
  const cmpRange = document.getElementById('ks-cmp-range');
  const cmpBefore = document.getElementById('ks-cmp-before');
  const cmpLine = document.getElementById('ks-cmp-line');
  const cmpKnob = document.getElementById('ks-cmp-knob');
  if (cmpRange && cmpBefore && cmpLine && cmpKnob) {
    const updateSplit = (val) => {
      const pct = Math.max(0, Math.min(100, Number(val)));
      cmpBefore.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
      cmpLine.style.left = pct + '%';
      cmpKnob.style.left = pct + '%';
    };
    cmpRange.addEventListener('input', () => updateSplit(cmpRange.value));
    updateSplit(50);
  }

  // Result view mode switcher (slider | side | output)
  const viewBtns = Array.from(backdrop.querySelectorAll('.ks-view-btn'));
  const cmpBox = document.getElementById('ks-cmp-box');
  const sideBox = document.getElementById('ks-side-box');
  const outBox = document.getElementById('ks-out-box');
  viewBtns.forEach(b => b.addEventListener('click', () => {
    const mode = b.dataset.viewMode;
    viewBtns.forEach(x => x.classList.toggle('is-active', x === b));
    if (cmpBox) cmpBox.style.display = mode === 'slider' ? '' : 'none';
    if (sideBox) sideBox.classList.toggle('is-show', mode === 'side');
    if (outBox) outBox.classList.toggle('is-show', mode === 'output');
  }));

  // -------------------------------------------------------------------------
  // IMAGE STUDIO SUBMIT + 1-CLICK RESTYLE
  // -------------------------------------------------------------------------
  const imgForm = document.getElementById('ks-img-form');
  const imgBtn = document.getElementById('ks-img-submit');
  const imgStatus = document.getElementById('ks-img-status');
  const imgEmpty = document.getElementById('ks-img-empty');
  const imgResult = document.getElementById('ks-img-result');

  async function runImageConvert(overrideStyleId) {
    const fileInput = document.getElementById('ks-img-file');
    const hasNewFile = fileInput && fileInput.files && fileInput.files[0];
    if (!hasNewFile && !state.lastImageId) {
      showError('img', imgStatus, 'Please select or drop an image first.');
      return;
    }

    const fd = new FormData(imgForm);
    if (overrideStyleId) {
      fd.set('filter', overrideStyleId);
      const panel = backdrop.querySelector('.ks-panel[data-ks-panel="image"]');
      const matchingBtn = panel && panel.querySelector(`.ks-style-btn[data-style-id="${overrideStyleId}"]`);
      if (matchingBtn) selectStyleButton(panel, matchingBtn);
    }
    if (overrideStyleId && state.lastImageId) {
      fd.delete('image');
      fd.set('image_id', String(state.lastImageId));
    } else if (!hasNewFile && state.lastImageId) {
      fd.set('image_id', String(state.lastImageId));
    }

    const chosenStyle = fd.get('filter') || '';
    const isCloud = String(chosenStyle).startsWith('cloud_');
    imgBtn.disabled = true;
    startStatus(
      'img',
      imgStatus,
      isCloud
        ? 'Generating Cloud HD artwork via FLUX.1-Kontext-Dev (typically 15–35s)...'
        : 'Stylizing locally via ONNX / OpenCV...'
    );

    try {
      const resp = await fetch('/api/image', {
        method: 'POST',
        headers: { 'X-CSRFToken': getCSRF() },
        body: fd,
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Image conversion failed.');
      }

      stopStatus('img');
      imgStatus.classList.remove('is-show');
      state.lastImageId = data.id;

      // Populate slider, side-by-side, and output-only views
      document.getElementById('ks-cmp-orig').src = data.original_url;
      document.getElementById('ks-cmp-out').src = data.output_url;
      document.getElementById('ks-side-orig').src = data.original_url;
      document.getElementById('ks-side-out').src = data.output_url;
      document.getElementById('ks-out-img').src = data.output_url;

      const dl = document.getElementById('ks-img-dl');
      dl.href = data.download_url;
      dl.setAttribute('download', data.filename || 'cartoonified.png');

      const statsEl = document.getElementById('ks-img-stats');
      if (statsEl && data.stats) {
        const s = data.stats;
        const parts = [];
        if (s.style_name || data.style_used) parts.push(s.style_name || data.style_used);
        const elSec = s.elapsed_s != null ? s.elapsed_s : s.elapsed_sec; if (elSec != null) parts.push(`${elSec}s`);
        if (s.output_size) parts.push(Array.isArray(s.output_size) ? s.output_size.join('×') : s.output_size);
        statsEl.textContent = parts.join(' · ');
      }

      // Highlight active restyle pill
      backdrop.querySelectorAll('.ks-restyle-pill').forEach(p => {
        p.classList.toggle('is-active', p.dataset.restyle === data.style_used);
      });

      imgEmpty.style.display = 'none';
      imgResult.classList.add('is-show');
    } catch (err) {
      showError('img', imgStatus, err.message);
    } finally {
      imgBtn.disabled = false;
    }
  }

  if (imgForm) {
    imgForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runImageConvert(null);
    });
  }

  backdrop.querySelectorAll('.ks-restyle-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      if (!state.lastImageId) return;
      runImageConvert(pill.dataset.restyle);
    });
  });

  // -------------------------------------------------------------------------
  // VIDEO STUDIO SUBMIT
  // -------------------------------------------------------------------------
  const vidForm = document.getElementById('ks-vid-form');
  const vidBtn = document.getElementById('ks-vid-submit');
  const vidStatus = document.getElementById('ks-vid-status');
  const vidEmpty = document.getElementById('ks-vid-empty');
  const vidResult = document.getElementById('ks-vid-result');

  if (vidForm) {
    vidForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileInput = document.getElementById('ks-vid-file');
      if (!fileInput || !fileInput.files || !fileInput.files[0]) {
        showError('vid', vidStatus, 'Please select or drop a video clip first.');
        return;
      }

      const fd = new FormData(vidForm);
      vidBtn.disabled = true;
      startStatus('vid', vidStatus, 'Stylizing video frames & preserving audio track...');

      try {
        const resp = await fetch('/api/video', {
          method: 'POST',
          headers: { 'X-CSRFToken': getCSRF() },
          body: fd,
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'Video conversion failed.');

        stopStatus('vid');
        vidStatus.classList.remove('is-show');

        const player = document.getElementById('ks-vid-player');
        player.src = data.output_url;
        player.load();

        const dl = document.getElementById('ks-vid-dl');
        dl.href = data.download_url;
        dl.setAttribute('download', data.filename || 'cartoonified.mp4');

        const gifDl = document.getElementById('ks-vid-gif-dl');
        if (data.gif_url) {
          gifDl.href = data.gif_url;
          gifDl.style.display = 'inline-flex';
        } else {
          gifDl.style.display = 'none';
        }

        const statsEl = document.getElementById('ks-vid-stats');
        if (statsEl && data.stats) {
          const s = data.stats;
          const parts = [data.style_used];
          if (s.frames != null) parts.push(`${s.frames} frames`);
          const elSec = s.elapsed_s != null ? s.elapsed_s : s.elapsed_sec; if (elSec != null) parts.push(`${elSec}s`);
          if (s.audio_preserved) parts.push('Audio preserved');
          statsEl.textContent = parts.join(' · ');
        }

        vidEmpty.style.display = 'none';
        vidResult.classList.add('is-show');
      } catch (err) {
        showError('vid', vidStatus, err.message);
      } finally {
        vidBtn.disabled = false;
      }
    });
  }

  // -------------------------------------------------------------------------
  // GIF STUDIO SUBMIT
  // -------------------------------------------------------------------------
  const gifForm = document.getElementById('ks-gif-form');
  const gifBtn = document.getElementById('ks-gif-submit');
  const gifStatus = document.getElementById('ks-gif-status');
  const gifEmpty = document.getElementById('ks-gif-empty');
  const gifResult = document.getElementById('ks-gif-result');

  if (gifForm) {
    gifForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileInput = document.getElementById('ks-gif-file');
      if (!fileInput || !fileInput.files || !fileInput.files[0]) {
        showError('gif', gifStatus, 'Please select or drop a GIF or short video first.');
        return;
      }

      const fd = new FormData(gifForm);
      gifBtn.disabled = true;
      startStatus('gif', gifStatus, 'Stylizing frames & encoding looping GIF...');

      try {
        const resp = await fetch('/api/gif', {
          method: 'POST',
          headers: { 'X-CSRFToken': getCSRF() },
          body: fd,
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'GIF conversion failed.');

        stopStatus('gif');
        gifStatus.classList.remove('is-show');

        document.getElementById('ks-gif-out').src = data.output_url;
        const dl = document.getElementById('ks-gif-dl');
        dl.href = data.download_url;
        dl.setAttribute('download', data.filename || 'cartoonified.gif');

        const statsEl = document.getElementById('ks-gif-stats');
        if (statsEl && data.stats) {
          const s = data.stats;
          const parts = [data.style_used];
          if (s.frames != null) parts.push(`${s.frames} frames`);
          const elSec = s.elapsed_s != null ? s.elapsed_s : s.elapsed_sec; if (elSec != null) parts.push(`${elSec}s`);
          statsEl.textContent = parts.join(' · ');
        }

        gifEmpty.style.display = 'none';
        gifResult.classList.add('is-show');
      } catch (err) {
        showError('gif', gifStatus, err.message);
      } finally {
        gifBtn.disabled = false;
      }
    });
  }
})();
