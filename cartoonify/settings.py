"""
Django settings for Celora Studio (Hardened Production Configuration).
"""

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

IS_RENDER = bool(os.getenv("RENDER"))
# Safe-by-default: DEBUG is OFF unless explicitly enabled via DEBUG=True
DEBUG = os.getenv("DEBUG", "False").lower() in ("true", "1", "yes")

SECRET_KEY = os.getenv("SECRET_KEY", "").strip()
if not SECRET_KEY:
    if DEBUG:
        SECRET_KEY = "django-insecure-local-dev-only-key"
    else:
        raise RuntimeError("SECRET_KEY environment variable must be set when DEBUG=False.")

ALLOWED_HOSTS = [
    h.strip()
    for h in os.getenv("ALLOWED_HOSTS", "127.0.0.1,localhost,celora-studio.onrender.com,celorastudio.qd.je,www.celorastudio.qd.je").split(",")
    if h.strip()
]

# Strict CORS allowlist (website + Capacitor Android/iOS WebView + local dev)
_DEFAULT_CORS_ORIGINS = [
    "https://celora-studio.onrender.com",
    "https://celorastudio.qd.je",
    "https://www.celorastudio.qd.je",
    "https://localhost",
    "http://localhost",
    "capacitor://localhost",
    "ionic://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
]
if DEBUG:
    _DEFAULT_CORS_ORIGINS.extend([
        "http://127.0.0.1:8000",
        "http://localhost:8000",
    ])
_EXTRA_CORS = [
    o.strip().rstrip("/")
    for o in os.getenv("CORS_ALLOWED_ORIGINS", "").split(",")
    if o.strip()
]
CORS_ALLOWED_ORIGINS = list(dict.fromkeys(_DEFAULT_CORS_ORIGINS + _EXTRA_CORS))

CSRF_TRUSTED_ORIGINS = [
    o.strip().rstrip("/")
    for o in os.getenv(
        "CSRF_TRUSTED_ORIGINS",
        "https://celora-studio.onrender.com,https://celorastudio.qd.je,https://www.celorastudio.qd.je,http://127.0.0.1:8000,http://localhost:8000",
    ).split(",")
    if o.strip()
]

# Configurable Django admin path (override via ADMIN_URL_PATH env var on Render to hide /admin/)
_raw_admin_path = os.getenv("ADMIN_URL_PATH", "admin/").strip().strip("/")
ADMIN_URL_PATH = f"{_raw_admin_path}/" if _raw_admin_path else "admin/"

# Secret Owner Command Dashboard URL (override via OWNER_DASHBOARD_PATH on Render)
_raw_owner_path = os.getenv("OWNER_DASHBOARD_PATH", "celora-command/").strip().strip("/")
OWNER_DASHBOARD_PATH = f"{_raw_owner_path}/" if _raw_owner_path else "celora-command/"

# Optional Google Sign-In OAuth 2.0 Web Client ID
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "mainapp",
    "userapp",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.middleware.gzip.GZipMiddleware",
    "cartoonify.middleware.CeloraSecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "cartoonify.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "assets" / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "cartoonify.middleware.csp_nonce",
            ],
        },
    },
]

WSGI_APPLICATION = "cartoonify.wsgi.application"
ASGI_APPLICATION = "cartoonify.asgi.application"

# Database: Supabase Postgres via DATABASE_URL (SSL enforced) -> MySQL -> SQLite local fallback
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
if DATABASE_URL:
    import dj_database_url
    DATABASES = {
        "default": dj_database_url.parse(
            DATABASE_URL,
            conn_max_age=600,
            conn_health_checks=True,
            ssl_require=True,
        )
    }
elif os.getenv("DB_ENGINE", "sqlite").lower() == "mysql":
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.mysql",
            "NAME": os.getenv("DB_NAME", "cartoonify"),
            "USER": os.getenv("DB_USER", "root"),
            "PASSWORD": os.getenv("DB_PASSWORD", ""),
            "HOST": os.getenv("DB_HOST", "localhost"),
            "PORT": os.getenv("DB_PORT", "3306"),
            "CONN_HEALTH_CHECKS": True,
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
            "CONN_HEALTH_CHECKS": True,
        }
    }

# Strong password hashing (PBKDF2-SHA256 with Django 5.2's high iteration count)
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher",
]

# Security headers, HTTPS enforcement & hardened cookies
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"

if not DEBUG:
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    SECURE_SSL_REDIRECT = os.getenv("SECURE_SSL_REDIRECT", "True").lower() in ("true", "1", "yes")
    SECURE_REDIRECT_EXEMPT = [r"^health$"]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

# Static, Media & Output files
STATIC_URL = "/static/"
STATICFILES_DIRS = [BASE_DIR / "assets" / "static"]
STATIC_ROOT = BASE_DIR / "staticfiles"

MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

OUTPUT_URL = "/output/"
OUTPUT_DIRS = BASE_DIR / "output"

for _dir in (MEDIA_ROOT, OUTPUT_DIRS, BASE_DIR / "pb_and_onnx_model"):
    os.makedirs(_dir, exist_ok=True)

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "userapp.MyUser"

# Email: uses SMTP when credentials are provided in .env, otherwise logs to console
EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")
if EMAIL_HOST_USER and EMAIL_HOST_PASSWORD:
    EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
    EMAIL_HOST = os.getenv("EMAIL_HOST", "smtp.gmail.com")
    EMAIL_USE_TLS = True
    EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
else:
    EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"

# Upload size limits (30 MB ceiling to protect Render memory)
DATA_UPLOAD_MAX_MEMORY_SIZE = 31457280
FILE_UPLOAD_MAX_MEMORY_SIZE = 31457280

# P1 #23: Keep short 1-hour cache while static filenames are unhashed (CompressedStaticFilesStorage)
# so users never get stuck with stale CSS/JS after deployments.
WHITENOISE_MAX_AGE = 3600

STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}
