# Cartoonify Studio — Image, Video & GIF Cartoonization (GAN + OpenCV)

A modernized Django web application for cartoonizing **images, videos, and GIFs** using **AnimeGAN ONNX** models and **OpenCV**, built with a dark creative studio UI and lightweight **Python 3.10+ / ONNX Runtime** inference.

## Features

- **GAN Image Cartoonization:** Real-time anime/cartoon stylization powered by `onnxruntime` (auto-discovers all `.onnx` models in `pb_and_onnx_model/`, such as `Shinkai_53.onnx`, `Hayao_64.onnx`, `Paprika_54.onnx`) plus a built-in **OpenCV Comic** filter.
- **OpenCV Image Enhancement Pipeline:**
  - **Image Denoising** (`cv2.fastNlMeansDenoisingColored`)
  - **2x Image Upscaling** (OpenCV DNN Super-Resolution FSRCNN/EDSR when weights are provided, with Lanczos4 + unsharp-mask enhancement built in)
  - **Auto-Brightness Matching** to preserve natural source luminance
- **Interactive Before / After Comparison Slider:** Drag to inspect original vs. cartoonized images in real time.
- **Video Cartoonization with Audio Preservation:** Frame-by-frame GAN/OpenCV stylization encoded to browser-compatible H.264 MP4 with original audio extracted and merged back automatically via FFmpeg (`imageio-ffmpeg`).
- **GIF Cartoonization & Video-to-GIF Export:** Convert animated GIFs or short video clips directly into cartoonized looping GIFs with configurable FPS and resolution.
- **User Accounts:** Custom email authentication, profile management, and password reset.

## Quick Start (Python 3.10 – 3.12)

1. **Copy your ONNX model(s)** (such as `Shinkai_53.onnx`) into `pb_and_onnx_model/`.
2. **Create and activate a virtual environment:**
   ```bash
   python -m venv venv
   # Windows PowerShell:
   .\venv\Scripts\Activate.ps1
   # macOS / Linux:
   source venv/bin/activate
   ```
3. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```
4. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   *(On Windows CMD: `copy .env.example .env`)*
5. **Run database migrations and start the server:**
   ```bash
   python manage.py makemigrations userapp
   python manage.py migrate
   python manage.py runserver
   ```
6. Open **http://127.0.0.1:8000/** in your browser.

## Adding More AnimeGAN Styles

Any `.onnx` AnimeGANv2 model placed inside `pb_and_onnx_model/` is automatically detected and shown as a selectable style card in the UI (e.g., `Shinkai_53.onnx`, `Hayao_64.onnx`, `Paprika_54.onnx`).

## Project Structure

```text
Cartoonify/
├── assets/
│   ├── static/css/studio.css     # Dark creative studio theme
│   ├── static/js/studio.js       # Drag-drop upload & before/after slider
│   └── templates/                # Redesigned Django HTML templates
├── cartoonify/                   # Django settings, URLs, WSGI/ASGI
├── mainapp/                      # Public landing, about, contact views
├── userapp/
│   ├── cartoon_engine.py         # ONNX Runtime + OpenCV + FFmpeg + GIF engine
│   ├── models.py                 # MyUser, Profile, Image_c, Video_c, Gif_c
│   └── views.py                  # Auth & conversion views
├── pb_and_onnx_model/            # Place .onnx models here (e.g., Shinkai_53.onnx)
├── manage.py
├── requirements.txt
└── .env.example
```

## Reference

Based on *"Cartoonization of Images and Videos Using GAN and OpenCV"* (IJARESM, Vol. 9, Issue 4, April 2021) and AnimeGANv2 ONNX inference.
