document.addEventListener("DOMContentLoaded", () => {
  // 1. Drag & Drop Upload Preview
  document.querySelectorAll(".dropzone").forEach((zone) => {
    const input = zone.querySelector('input[type="file"]');
    const previewBox = zone.parentElement.querySelector(".preview-box");
    const fileLabel = zone.querySelector(".dropzone-filename");
    if (!input) return;

    const handleFile = (file) => {
      if (!file) return;
      if (fileLabel) fileLabel.textContent = `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`;
      if (!previewBox) return;
      const url = URL.createObjectURL(file);
      previewBox.style.display = "block";
      if (file.type.startsWith("video/")) {
        previewBox.innerHTML = `<video src="${url}" controls muted playsinline></video>`;
      } else if (file.type.startsWith("image/")) {
        previewBox.innerHTML = `<img src="${url}" alt="Selected preview">`;
      }
    };

    input.addEventListener("change", () => handleFile(input.files[0]));
    zone.addEventListener("dragover", (e) => {
      e.preventDefault();
      zone.classList.add("dragover");
    });
    zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      zone.classList.remove("dragover");
      if (e.dataTransfer.files.length) {
        input.files = e.dataTransfer.files;
        handleFile(e.dataTransfer.files[0]);
      }
    });
  });

  // 2. Live Processing Overlay with Elapsed Timer & Stage Messages
  const showLoadingOverlay = () => {
    const overlay = document.getElementById("loadingOverlay");
    if (!overlay) return;
    overlay.classList.add("active");
    const timerEl = document.getElementById("loadingTimer");
    const stageEl = document.getElementById("loadingStage");
    const stages = [
      "Preparing media & preprocessing...",
      "Running AI stylization model...",
      "Refining colors, edges & output..."
    ];
    const start = Date.now();
    setInterval(() => {
      const sec = (Date.now() - start) / 1000;
      if (timerEl) timerEl.textContent = `${sec.toFixed(1)}s`;
      if (stageEl) {
        if (sec < 3) stageEl.textContent = stages[0];
        else if (sec < 12) stageEl.textContent = stages[1];
        else stageEl.textContent = stages[2];
      }
    }, 100);
  };

  document.querySelectorAll("form[data-loading]").forEach((form) => {
    form.addEventListener("submit", showLoadingOverlay);
  });

  document.querySelectorAll("a[data-loading-link]").forEach((link) => {
    link.addEventListener("click", showLoadingOverlay);
  });

  // 3. Before / After Interactive Comparison Slider
  const wrapper = document.querySelector(".compare-wrapper");
  if (wrapper) {
    const range = wrapper.querySelector(".compare-range");
    const overlay = wrapper.querySelector(".compare-overlay");
    const handle = wrapper.querySelector(".compare-handle");
    const overlayImg = overlay.querySelector("img");
    const baseImg = wrapper.querySelector(".compare-base");

    const syncWidth = () => {
      if (baseImg && overlayImg && baseImg.clientWidth > 0) {
        overlayImg.style.width = `${baseImg.clientWidth}px`;
      }
    };

    const updateSplit = (val) => {
      overlay.style.width = `${val}%`;
      handle.style.left = `${val}%`;
    };

    window.addEventListener("resize", syncWidth);
    if (baseImg) baseImg.addEventListener("load", syncWidth);
    syncWidth();
    range.addEventListener("input", (e) => updateSplit(e.target.value));
  }

  // 4. Image Result View Mode Switcher (Slider | Side-by-Side | Output Only)
  const viewTabs = document.querySelectorAll(".view-tab[data-view]");
  if (viewTabs.length) {
    viewTabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.view;
        viewTabs.forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".result-view-panel").forEach((panel) => {
          panel.style.display = panel.dataset.panel === mode ? "block" : "none";
        });
        window.dispatchEvent(new Event("resize"));
      });
    });
  }
});
