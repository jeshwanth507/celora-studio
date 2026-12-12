# Celora Studio — AI Stylization & Photo Darkroom

**Celora Studio** (`celorastudio.qd.je`) is a web and Android (Capacitor) non-destructive photo darkroom and AI stylization platform for photos, videos, and GIFs.

## Highlights
- **Non-Destructive Darkroom**: Exposure, Tone Curves, 8-Color HSL Mixer, 3-Wheel Color Grading, Film Grain, Bloom Glow, and live RGB Histogram.
- **AI Stylization**: Multi-style AI photo, video, and GIF rendering with automatic fallback to Celora's ONNX engine.
- **Cross-Device Sync**: 7-day Cloud Gallery synced across Web Studio and Android Mobile, with automatic 7-day expiry and full cloud deletion on account removal.
- **Security & Compliance**: SHA-256 hashed Bearer tokens, 6-digit email OTP auth, magic-byte upload validation, EXIF/GPS stripping, strict CSP, and DPDP Act 2023 compliance pages (`/privacy/`, `/refunds/`, `/contact/`, `/terms/`).

## Local Setup
```bash
pip install -r requirements.txt
DEBUG=True python3 manage.py migrate
DEBUG=True python3 manage.py test userapp --verbosity=1
DEBUG=True python3 manage.py runserver
```

## Scheduled 7-Day Cloud Purge
```bash
python3 manage.py purge_expired_creations
```

## Mobile Build (Capacitor Android)
```bash
cd mobile
npm install
npx cap sync android
```

Operated by **Jeshwanth Pamidi** · Hyderabad, Telangana, India.
