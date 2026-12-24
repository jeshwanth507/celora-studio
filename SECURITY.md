# Security Policy

## Reporting a vulnerability

Please report security issues privately to the repository owner instead of opening a public issue with exploit details. Include the affected route or feature, reproduction steps, and the impact you observed.

## Production secrets

Never commit real values for `SECRET_KEY`, database URLs, Supabase keys, Hugging Face tokens, Brevo keys, Google client secrets, Android keystores, or `CELORA_WORKER_SECRET`. Configure them in Render, Hugging Face Space secrets, and GitHub Actions secrets.

## Storage and worker checklist

- Keep the Supabase creations bucket private and set `SUPABASE_PRIVATE_BUCKET=True`.
- Use the same `CELORA_WORKER_SECRET` on Render and the Hugging Face worker.
- Set `CELORA_WORKER_REQUIRE_SECRET=True` on the worker so it fails closed.
