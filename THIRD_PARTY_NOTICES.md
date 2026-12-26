# Third-Party Notices — Celora Studio

Celora Studio incorporates open-source software and AI inference libraries. All trademarks belong to their respective owners.

## Core Open-Source Dependencies
- **Django** — BSD-3-Clause License
- **Capacitor & @capacitor/* plugins** — MIT License
- **OpenCV / NumPy / Pillow** — Apache-2.0 / BSD / HPND Licenses
- **ONNX Runtime** — MIT License
- **Uiverse.io Share Tooltip component** — MIT License
- **GSAP 3.15.1 + ScrollTrigger** — GreenSock Standard "No Charge" License (https://gsap.com/standard-license); vendored in `assets/static/js/vendor/` with copyright notices intact
- **Lenis 1.3.32** — MIT License (see `assets/static/js/vendor/licenses/LENIS-LICENSE.txt`)
- **lottie-web 5.13.0 (light player)** — MIT License (see `assets/static/js/vendor/licenses/LOTTIE-WEB-LICENSE.md`)

## AI Model Weights & Commercial Licensing Notice
- Bundled ONNX stylization weights (`AnimeGANv3_Hayao_36.onnx`, `Shinkai_53.onnx`, `face_paint_512_v2_0.onnx`) and external cloud inference tiers are subject to their respective upstream model licenses.
- Commercial use of any non-commercial model weight or external Space is prohibited without obtaining the corresponding upstream license or replacing the model with an Apache-2.0 / MIT licensed equivalent.

## Batch I Neural Models (HF Space worker, lazy-downloaded)
- **RMBG-1.4 (BRIA)** — background removal. **BRIA / CC BY-NC non-commercial licence.** Testing/non-commercial use only.
- **GFPGAN v1.4** — face restoration. Upstream Apache-2.0 but incorporates StyleGAN2/DFDNet-derived components; commercial clearance is grey-area.
- **YuNet (OpenCV)** — face detection, Apache-2.0.
- **Real-ESRGAN** — super-resolution, BSD-3-Clause.
- ⚠️ **Before monetizing Celora:** swap RMBG-1.4 → MODNet (Apache-2.0) or BiRefNet-lite (MIT), and drop/replace GFPGAN. Do not charge money while non-commercial weights are in the pipeline.

## Batch M Magic Eraser
- **LaMa (big-lama)** — object-removal inpainting, Apache-2.0 code/weights
  (advimman/lama), ONNX export `lama_fp32.onnx` (Carve/LaMa-ONNX, mirrored
  at edgetools/lama), lazy-downloaded by the HF Space worker only.
  Trained on Places2 — keep attribution if redistributing weights.
