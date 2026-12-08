# Celora Studio (v1.2)

AI Photo, Video (with FFmpeg audio preservation), and Animated GIF stylization suite—combining a Django 5.2 LTS web studio with a Capacitor Android mobile/tablet app.

## Architecture
- **Backend & Website:** Django 5.2 LTS + WhiteNoise + Gunicorn (`Dockerfile`) deployed on Render
- **Database:** Supabase PostgreSQL (`DATABASE_URL`)
- **Email OTP & Password Reset:** Brevo Transactional Email API (`BREVO_API_KEY`, `EMAIL_FROM`)
- **AI Engines:** Cloud HD (`FLUX.1-Kontext-Dev` on Hugging Face ZeroGPU) + Local ONNX (`AnimeGANv3`, `Portrait v2`, `Shinkai`) & OpenCV (`Comic Ink`, `Cel Shader`)
- **Mobile App:** Capacitor 6 Android Release APK (`mobile/`) targeting API 36, signed automatically via GitHub Actions

## Local Development
1. Copy `.env.example` to `.env` and fill in any optional keys.
2. Install dependencies: `pip install -r requirements.txt`
3. Run migrations & tests:
   ```bash
   python manage.py migrate
   python manage.py test userapp
   python manage.py runserver
   ```

## Production Environment Variables (Render)
See `.env.example` for all supported variables (`SECRET_KEY`, `ALLOWED_HOSTS`, `DATABASE_URL`, `BREVO_API_KEY`, `EMAIL_FROM`, `HF_TOKEN`, `ALLOWED_EMAILS`).
