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


## Production Configuration Checklist (Batch 6)

Before deploying Batch 6:

1. Run database migrations. Batch 6 adds `ai_usage_events` for accurate daily AI quota counting across synchronous and asynchronous tools.
2. In Supabase Storage, set the `celora-creations` bucket to **Private**.
3. In Render, set `SUPABASE_PRIVATE_BUCKET=True` (already the `render.yaml` default).
4. Generate one long random `CELORA_WORKER_SECRET` and set the **same value** in Render and in the Hugging Face worker Space secrets.
5. In the Hugging Face worker Space, set `CELORA_WORKER_REQUIRE_SECRET=True` so the worker fails closed if its secret is missing.
6. Verify `/health` reports `private_bucket: true` and `worker_secret_configured: true` after deployment.
7. Existing creations that only have old public Supabase URLs may stop loading after the bucket is made private unless their `storage_path` is present so Celora can mint a fresh signed URL.
