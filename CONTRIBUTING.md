# Contributing

1. Create a branch from `main`.
2. Keep web and mobile shared assets in sync with `python scripts/sync_shared_assets.py`.
3. Run `python manage.py makemigrations --check --dry-run` and `python manage.py test userapp`.
4. Run `node --check` on changed JavaScript files.
5. Do not commit secrets, generated APK/AAB files, local media, or model weights.
6. Describe user-visible behavior, migration impact, and production configuration changes in the pull request.
