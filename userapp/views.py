import base64
"""
Celora Studio API Views.
- Hardened Email OTP + SHA-256 Bearer token auth (shared by web & mobile)
- Private HMAC-signed, expiring media/output delivery with strict HTTP Range parsing
- Persistent DB-backed async conversion jobs with cooperative cancellation
- Rate-limited Django admin login & full account/file deletion
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import hashlib
import json
import requests
import logging
import re

logger = logging.getLogger(__name__)
import mimetypes
import os
from pathlib import Path
from PIL import Image, ImageOps

# Prevent image decompression-bomb OOM attacks (25 MP cap)
Image.MAX_IMAGE_PIXELS = 25_000_000
import secrets
import time
import threading
import uuid
from cartoonify.middleware import is_same_origin_request

import requests as _http
from django.conf import settings
from django.contrib.auth import authenticate, login as django_auth_login, logout as django_auth_logout
from django.core.mail import send_mail
from django.core.signing import BadSignature, SignatureExpired, TimestampSigner
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import FileResponse, Http404, HttpResponse, JsonResponse, StreamingHttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from userapp.cartoon_engine import (
    JobCancelledError,
    cartoonize_gif_or_video_to_gif,
    cartoonize_image,
    cartoonize_video,
    check_video_duration,
    get_available_styles,
)
from userapp import cloud_storage, video_ai_engine
from userapp.models import (
    AiUsageEvent,
    ConversionJob,
    CreationShareLink,
    ProWaitlist,
    EmailOTP,
    Gif_c,
    Image_c,
    MobileAuthToken,
    MyUser,
    Profile,
    RateLimitEvent,
    TermsAcceptance,
    UserActivityLog,
    UserWorkspaceSync,
    Video_c,
)


def _is_truthy(val) -> bool:
    return str(val).strip().lower() in ("true", "1", "on", "yes")


_LOGIN_ATTEMPTS = {}
_OTP_ATTEMPTS = {}
_SLIDING_RATE_HITS = {}


def _check_sliding_rate_limit(key: str, max_hits: int, window_sec: int, msg: str = "Too many requests. Please try again later."):
    """P0 #5: Persistent DB-backed sliding-window rate limiter (works across workers & restarts at $0)."""
    clean_key = str(key or "")[:160]
    try:
        now_dt = timezone.now()
        cutoff = now_dt - timedelta(seconds=max(1, int(window_sec)))
        with transaction.atomic():
            count = RateLimitEvent.objects.filter(key=clean_key, created_at__gte=cutoff).count()
            if count >= max_hits:
                return False, msg
            RateLimitEvent.objects.create(key=clean_key)
        # Opportunistically prune old events for this key + periodic global prune (>24h)
        RateLimitEvent.objects.filter(key=clean_key, created_at__lt=cutoff).delete()
        if secrets.randbelow(50) == 0:
            RateLimitEvent.objects.filter(created_at__lt=now_dt - timedelta(hours=24)).delete()
        return True, None
    except Exception:
        # Graceful fallback to in-memory if DB table is not migrated yet
        now = time.time()
        hits = [t for t in _SLIDING_RATE_HITS.get(clean_key, []) if now - t < window_sec]
        if len(hits) >= max_hits:
            _SLIDING_RATE_HITS[clean_key] = hits
            return False, msg
        hits.append(now)
        _SLIDING_RATE_HITS[clean_key] = hits
        return True, None


def _sanitize_text(val, max_len: int = 80, default: str = "") -> str:
    cleaned = re.sub(r"<[^>]*>", "", str(val or ""))
    cleaned = re.sub(r"[\x00-\x1f\x7f]", "", cleaned).strip()
    return (cleaned[:max_len] or default)


def _is_path_within(base_dir: Path, target: Path) -> bool:
    try:
        return os.path.commonpath([str(base_dir.resolve()), str(target.resolve())]) == str(base_dir.resolve())
    except ValueError:
        return False


def _safe_error_message(exc: Exception, fallback: str = "An internal error occurred. Please try again.") -> str:
    logger.exception("API error: %s", exc)
    return str(exc) if settings.DEBUG else fallback
_JOB_EXECUTOR = ThreadPoolExecutor(max_workers=max(1, int(os.getenv("JOB_WORKERS", "1"))))
_FILE_SIGNER = TimestampSigner(salt="celora-private-media-v1")

ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".avi", ".mkv", ".webm"}
ALLOWED_GIF_EXTS = {".gif", ".mp4", ".mov", ".webm", ".jpg", ".jpeg", ".png", ".webp"}  # Fix-1: web photo-to-GIF
MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_VIDEO_BYTES = 25 * 1024 * 1024


_CLOUD_USER_HITS = {}
_APP_VERSION_CACHE = {"ts": 0.0, "data": None}


def _sanitize_uploaded_image(path: Path) :
    """Verify real image magic bytes via Pillow, apply EXIF orientation, and strip EXIF/GPS metadata."""
    try:
        with Image.open(path) as im:
            im.verify()
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im)
            fmt = (im.format or "PNG").upper()
            if fmt not in ("JPEG", "PNG", "WEBP", "BMP"):
                fmt = "PNG"
            if fmt == "JPEG" and im.mode not in ("RGB", "L"):
                im = im.convert("RGB")
            elif fmt != "JPEG" and im.mode not in ("RGB", "RGBA", "L"):
                im = im.convert("RGBA")
            # Re-saving without exif= kwarg strips all EXIF/GPS metadata
            if fmt == "JPEG":
                im.save(path, format="JPEG", quality=94)
            else:
                im.save(path, format=fmt)
        return None
    except Exception:
        return "Uploaded file is not a valid image."

_PROHIBITED_PROMPT_RE = re.compile(
    r"\b("
    r"csam|child\s*porn|underage\s*(nude|sex|nsfw)|loli|shota|"
    r"deepfake\s*(nude|porn|sex)|non[- ]?consensual\s*(nude|intimate)|revenge\s*porn|"
    r"nude\s*minor|sexual\s*assault|rape|bestiality|snuff\s*film|"
    r"terrorist\s*attack|bomb\s*making|self[- ]?harm|suicide\s*tutorial"
    r")\b",
    re.IGNORECASE,
)


def _validate_safe_prompt(prompt: str):
    """Screen AI generation prompts against Celora Acceptable Use & Safety Policy."""
    if not prompt:
        return None
    if _PROHIBITED_PROMPT_RE.search(prompt):
        return "This prompt violates Celora's Acceptable Use & Safety Policy and cannot be processed."
    return None




def _resolve_hf_token(request, user):
    """Resolve the Hugging Face token for Cloud HD & Pro Video requests.

    Strict Pro-only isolation:
    - Only authenticated users with `user.has_active_pro` can activate `HF_PRO_TOKEN`
      when the Studio Pro toggle (`use_pro_token=1`) is turned ON.
    - Free users (or Pro users with the toggle OFF) strictly use the normal `HF_TOKEN`.
    """
    # P0 #7: Never trust client-supplied HF tokens from headers/POST; enforce server-side Pro isolation.
    use_pro = _is_truthy(
        request.POST.get("use_pro_token")
        or request.headers.get("X-Pro-Engine")
        or "0"
    )
    if use_pro and getattr(user, "has_active_pro", False):
        pro_tok = (os.getenv("HF_PRO_TOKEN") or "").strip()
        if pro_tok:
            return pro_tok
    return None


def _expire_stale_jobs(user, max_age_minutes: int = 15) -> None:
    """Auto-expire orphaned queued/running jobs older than max_age_minutes so users are never stuck."""
    stale_cutoff = timezone.now() - timedelta(minutes=max_age_minutes)
    stale_job_ids = list(
        ConversionJob.objects.filter(
            owner=user,
            status__in=("queued", "running"),
            created_at__lt=stale_cutoff,
        ).values_list("job_id", flat=True)
    )
    if stale_job_ids:
        ConversionJob.objects.filter(job_id__in=stale_job_ids).update(
            status="error", percent=100, stage="Timed out", error="Job timed out. Please try again."
        )
        AiUsageEvent.objects.filter(user=user, job_id__in=stale_job_ids, status="reserved").update(
            status="failed", completed_at=timezone.now()
        )


def _request_timezone(request) -> str:
    """Return a validated IANA timezone from the client, or UTC."""
    raw = ""
    try:
        raw = str(request.headers.get("X-User-Timezone", "") or "").strip()[:64]
    except Exception:
        raw = ""
    if not raw:
        return "UTC"
    try:
        from zoneinfo import ZoneInfo
        ZoneInfo(raw)
        return raw
    except Exception:
        return "UTC"


def _daily_ai_limit_response(used: int, free_limit: int):
    return _cors(
        JsonResponse(
            {
                "ok": False,
                "code": "daily_ai_limit_reached",
                "error": f"You've used all {free_limit}/{free_limit} free AI generations today. Upgrade to Celora PRO or invite a friend for unlimited AI.",
                "daily_ai_used": used,
                "daily_ai_limit": free_limit,
            },
            status=429,
        )
    )


def _check_daily_ai_limit(user, tz_name: str = ""):
    """P0 #3: Enforce Free daily AI quota server-side (Pro & Owner are unlimited)."""
    from userapp.owner_views import is_owner_user
    if is_owner_user(user) or getattr(user, "has_active_pro", False):
        return None
    free_limit = max(1, int(os.getenv("CELORA_FREE_DAILY_AI_LIMIT", "5")))
    used = _get_daily_ai_usage(user, tz_name=tz_name)
    if used >= free_limit:
        return _daily_ai_limit_response(used, free_limit)
    return None


def _reserve_ai_usage(user, kind: str, request=None, tz_name: str = "", job_id: str = ""):
    """Atomically reserve one AI operation before processing starts.

    Returns (event, error_response). Holding select_for_update() on the user
    row serializes quota reservations for that account, including synchronous
    tools that never create a ConversionJob.
    """
    from userapp.owner_views import is_owner_user

    tz = tz_name or (_request_timezone(request) if request is not None else "UTC")
    free_limit = max(1, int(os.getenv("CELORA_FREE_DAILY_AI_LIMIT", "5")))
    with transaction.atomic():
        locked_user = MyUser.objects.select_for_update().filter(pk=user.pk).first() or user
        privileged = is_owner_user(locked_user) or getattr(locked_user, "has_active_pro", False)
        used = _get_daily_ai_usage(locked_user, tz_name=tz)
        if not privileged and used >= free_limit:
            return None, _daily_ai_limit_response(used, free_limit)
        event = AiUsageEvent.objects.create(
            user=locked_user,
            kind=str(kind or "ai")[:40],
            status="reserved",
            job_id=str(job_id or "")[:32],
            timezone_name=tz[:64],
        )
    return event, None


def _finish_ai_usage(event, success: bool = True) -> None:
    """Mark a reservation completed/failed; failed work does not consume quota."""
    if not event:
        return
    try:
        AiUsageEvent.objects.filter(pk=event.pk, status="reserved").update(
            status="completed" if success else "failed",
            completed_at=timezone.now(),
        )
    except Exception:
        logger.exception("Could not finish AI usage event %s", getattr(event, "pk", None))


def _check_user_job_limits(user, is_cloud: bool = False, check_daily_ai: bool = True, tz_name: str = ""):
    """P0 #6 & #3: Unified active-job cap (1 Free / 2 Pro), Free daily AI cap, and hourly Cloud HD quota."""
    from userapp.owner_views import is_owner_user
    _expire_stale_jobs(user, max_age_minutes=15)
    is_privileged = is_owner_user(user) or getattr(user, "has_active_pro", False)
    max_active = 2 if is_privileged else 1
    active_count = ConversionJob.objects.filter(
        owner=user,
        status__in=("queued", "running"),
    ).count()
    if active_count >= max_active:
        msg = (
            "You already have 2 active jobs running. Please wait for one to finish."
            if max_active > 1
            else "You already have the maximum active jobs in progress. Please wait or cancel it first."
        )
        return _cors(JsonResponse({"ok": False, "error": msg}, status=429))
    if check_daily_ai:
        daily_err = _check_daily_ai_limit(user, tz_name=tz_name)
        if daily_err:
            return daily_err
    if is_cloud and not getattr(user, "has_active_pro", False):
        limit = int(os.getenv("CLOUD_HD_HOURLY_LIMIT", "15"))
        if limit > 0:
            ok_cloud, cloud_msg = _check_sliding_rate_limit(
                f"cloud_hd:{user.id}",
                max_hits=limit,
                window_sec=3600,
                msg=f"Hourly studio HD limit ({limit}/hr) reached. Try an Instant style or check back soon.",
            )
            if not ok_cloud:
                return _cors(JsonResponse({"ok": False, "error": cloud_msg}, status=429))
    return None


def _validate_upload(uploaded, allowed_exts, max_bytes, label="File"):
    ext = Path(uploaded.name or "").suffix.lower()
    if ext not in allowed_exts:
        return f"Unsupported {label.lower()} format ({ext or 'unknown'})."
    if uploaded.size and uploaded.size > max_bytes:
        return f"{label} exceeds the {max_bytes // (1024 * 1024)} MB limit."
    return None


def _validate_style_id(style_id: str, include_cloud: bool = True):
    valid_ids = {s["id"] for s in get_available_styles(include_cloud=include_cloud)}
    if style_id not in valid_ids:
        return None
    return style_id


def _check_otp_rate_limit(key: str):
    return _check_sliding_rate_limit(
        f"otp:{key}",
        max_hits=3,
        window_sec=900,
        msg="Too many verification code requests. Please wait 15 minutes.",
    )


def _cors(response):
    # Strict allowlisted CORS headers are applied centrally by CeloraSecurityMiddleware
    # so untrusted origins never receive Access-Control-Allow-Origin.
    return response


def _signed_file_url(request, kind: str, rel_path: str, owner_id=None) -> str:
    """Create a cryptographically signed, time-limited (24h) URL for private media/output."""
    token = _FILE_SIGNER.sign_object({"k": kind, "p": rel_path.replace("\\", "/"), "u": owner_id})
    return request.build_absolute_uri(f"/api/file/{token}")


def _parse_byte_range(range_hdr: str, file_size: int):
    """Parse a single HTTP byte range header; raise ValueError for any malformed/unsatisfiable range."""
    if file_size <= 0:
        raise ValueError("Empty file.")
    spec = range_hdr[len("bytes="):].strip()
    if not spec or "," in spec or "-" not in spec:
        raise ValueError("Invalid range format.")
    start_s, end_s = spec.split("-", 1)
    start_s = start_s.strip()
    end_s = end_s.strip()
    if not start_s and not end_s:
        raise ValueError("Empty byte range.")

    if not start_s:
        # Suffix range: bytes=-N (last N bytes)
        suffix_len = int(end_s)
        if suffix_len <= 0:
            raise ValueError("Invalid suffix length.")
        start = max(0, file_size - suffix_len)
        end = file_size - 1
    else:
        start = int(start_s)
        end = int(end_s) if end_s else file_size - 1
        if start < 0 or end < 0 or start >= file_size or start > end:
            raise ValueError("Range out of bounds.")
        end = min(end, file_size - 1)
    return start, end


@csrf_exempt
def api_signed_file(request, signed_token: str):
    """Serve private media/output ONLY via valid HMAC-signed, non-expired token."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    try:
        info = _FILE_SIGNER.unsign_object(signed_token, max_age=86400)  # 24 hours
    except (BadSignature, SignatureExpired, ValueError):
        raise Http404("File link expired or invalid.")

    kind = info.get("k")
    rel_path = str(info.get("p", "")).lstrip("/")
    base_dir = Path(settings.MEDIA_ROOT if kind == "media" else settings.OUTPUT_DIRS).resolve()
    target = (base_dir / rel_path).resolve()

    # Prevent path traversal outside MEDIA_ROOT / OUTPUT_DIRS
    if not _is_path_within(base_dir, target) or not target.is_file():
        raise Http404("File not found.")

    ctype, _ = mimetypes.guess_type(str(target))
    ctype = ctype or "application/octet-stream"
    file_size = target.stat().st_size
    range_hdr = (request.headers.get("Range") or "").strip()
    if range_hdr:
        if not range_hdr.startswith("bytes="):
            resp = HttpResponse(status=416)
            resp["Content-Range"] = f"bytes */{file_size}"
            resp["Accept-Ranges"] = "bytes"
            return _cors(resp)
        try:
            start, end = _parse_byte_range(range_hdr, file_size)
        except ValueError:
            resp = HttpResponse(status=416)
            resp["Content-Range"] = f"bytes */{file_size}"
            resp["Accept-Ranges"] = "bytes"
            return _cors(resp)

        length = end - start + 1

        def _range_iter(path, offset, count, chunk=65536):
            with open(path, "rb") as fh:
                fh.seek(offset)
                rem = count
                while rem > 0:
                    buf = fh.read(min(chunk, rem))
                    if not buf:
                        break
                    rem -= len(buf)
                    yield buf

        resp = StreamingHttpResponse(_range_iter(target, start, length), status=206, content_type=ctype)
        resp["Content-Length"] = str(length)
        resp["Content-Range"] = f"bytes {start}-{end}/{file_size}"
        resp["Accept-Ranges"] = "bytes"
        resp["Cache-Control"] = "private, max-age=3600"
        return _cors(resp)

    resp = FileResponse(open(target, "rb"), content_type=ctype)
    resp["Accept-Ranges"] = "bytes"
    resp["Content-Length"] = str(file_size)
    resp["Cache-Control"] = "private, max-age=3600"
    return _cors(resp)


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _get_bearer_user(request):
    if getattr(request, "user", None) and request.user.is_authenticated:
        return request.user
    auth_hdr = request.headers.get("Authorization", "")
    if not auth_hdr.startswith("Bearer "):
        return None
    raw = auth_hdr[7:].strip()
    if not raw:
        return None
    tok = (
        MobileAuthToken.objects.select_related("user")
        .filter(token_hash=_hash_token(raw), expires_at__gt=timezone.now(), user__is_active=True)
        .first()
    )
    return tok.user if tok else None


def _require_auth(request):
    has_bearer = (request.META.get("HTTP_AUTHORIZATION") or "").strip().lower().startswith("bearer ")
    if not has_bearer and request.method in ("POST", "PUT", "PATCH", "DELETE"):
        if not is_same_origin_request(request):
            return None, _cors(
                JsonResponse({"ok": False, "error": "Cross-site request rejected."}, status=403)
            )
    user = _get_bearer_user(request)
    if user is None:
        return None, _cors(
            JsonResponse({"ok": False, "error": "Authentication required. Please sign in."}, status=401)
        )
    return user, None


def _client_ip(request) -> str:
    fwd = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if fwd:
        return fwd.split(",")[-1].strip()
    return request.META.get("REMOTE_ADDR", "unknown")


def _check_rate_limit(key: str):
    """#5: DB-backed login/admin brute-force lockout (5 failures in 15 min -> 15 min lock)."""
    db_key = f"lockout:{key}"[:160]
    try:
        cutoff = timezone.now() - timedelta(seconds=900)
        count = RateLimitEvent.objects.filter(key=db_key, created_at__gte=cutoff).count()
        if count >= 5:
            return False, "Too many failed attempts. Try again in 15 min."
        return True, None
    except Exception:
        now = time.time()
        count, lock_until = _LOGIN_ATTEMPTS.get(key, (0, 0.0))
        if lock_until > now:
            wait_min = max(1, int((lock_until - now) // 60) + 1)
            return False, f"Too many failed attempts. Try again in {wait_min} min."
        return True, None


def _record_login_failure(key: str):
    db_key = f"lockout:{key}"[:160]
    try:
        RateLimitEvent.objects.create(key=db_key)
    except Exception:
        now = time.time()
        count, lock_until = _LOGIN_ATTEMPTS.get(key, (0, 0.0))
        if lock_until <= now and count >= 5:
            count = 0
        count += 1
        _LOGIN_ATTEMPTS[key] = (count, now + 900 if count >= 5 else 0.0)


def _clear_login_failures(key: str):
    _LOGIN_ATTEMPTS.pop(key, None)
    try:
        RateLimitEvent.objects.filter(key=f"lockout:{key}"[:160]).delete()
    except Exception:
        pass


def _validate_strong_password(pw: str):
    if len(pw) < 8:
        return "Password must be at least 8 characters."
    if not any(c.isupper() for c in pw) or not any(c.islower() for c in pw) or not any(c.isdigit() for c in pw):
        return "Password must include uppercase, lowercase, and a number."
    return None


def _audit(event_type: str, request=None, user=None, email: str = "", device_name: str = "", detail: str = "") -> None:
    try:
        from userapp.models import UserActivityLog
        ip = _client_ip(request) if request is not None else ""
        em = (email or (user.email if user else "")).strip().lower()[:255]
        dev = (device_name or (request.headers.get("User-Agent", "")[:100] if request is not None else ""))[:120]
        UserActivityLog.objects.create(
            user=user if (user and getattr(user, "pk", None)) else None,
            email=em,
            event_type=str(event_type)[:40],
            ip_address=str(ip)[:64],
            device_name=str(dev)[:120],
            detail=str(detail or "")[:500],
        )
    except Exception:
        pass


def _daily_window_start(tz_name: str = ""):
    now_utc = timezone.now()
    day_start = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
    if tz_name:
        try:
            from zoneinfo import ZoneInfo
            tz = ZoneInfo(str(tz_name).strip())
            local_now = now_utc.astimezone(tz)
            day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
        except Exception:
            pass
    return day_start


def _get_daily_ai_usage(user: MyUser, tz_name: str = "") -> int:
    """Count today's reserved/completed AI operations in the user's timezone.

    Batch 6 records every AI endpoint in AiUsageEvent. Legacy ConversionJobs
    from before that table existed are still counted, excluding any job that
    already has a usage event so async work is never double-counted.
    """
    day_start = _daily_window_start(tz_name)
    event_qs = AiUsageEvent.objects.filter(
        user=user,
        created_at__gte=day_start,
    ).exclude(status="failed")
    event_count = event_qs.count()
    counted_job_ids = event_qs.exclude(job_id="").values_list("job_id", flat=True)
    legacy_count = (
        ConversionJob.objects.filter(owner=user, created_at__gte=day_start)
        .exclude(status__in=("failed", "error", "cancelled"))
        .exclude(stage="Saved to My Creations")
        .exclude(result_json__contains='"is_pro_edit": true')
        .exclude(job_id__in=counted_job_ids)
        .count()
    )
    return event_count + legacy_count


def _user_auth_payload(user: MyUser, tz_name: str = "") -> dict:
    from userapp.owner_views import is_owner_user
    owner = is_owner_user(user)
    is_pro = bool(user.has_active_pro)
    free_limit = max(1, int(os.getenv("CELORA_FREE_DAILY_AI_LIMIT", "5")))
    daily_used = _get_daily_ai_usage(user, tz_name=tz_name)
    data = {
        "email": user.email,
        "fullname": user.fullname,
        "city": user.city,
        "is_pro": is_pro,
        "pro_expires_at": user.pro_expires_at.strftime("%b %d, %Y") if user.pro_expires_at else None,
        "daily_ai_used": daily_used,
        "daily_ai_limit": None if (is_pro or owner) else free_limit,
        "referral_code": user.ensure_referral_code(),
        "referral_count": int(user.referral_count or 0),
        "referred_by_used": bool(user.referred_by_id),
    }
    if owner:
        data["is_owner"] = True
        data["owner_dashboard_url"] = "/" + getattr(settings, "OWNER_DASHBOARD_PATH", "celora-command/").lstrip("/")
    return data


def _issue_token(user: MyUser, device_name: str = "Celora Device") -> str:
    raw = secrets.token_urlsafe(48)
    MobileAuthToken.objects.create(
        user=user,
        token_hash=_hash_token(raw),
        device_name=device_name[:120],
        expires_at=timezone.now() + timedelta(days=30),
    )
    return raw


def _send_generic_email(to_email: str, subject: str, html_body: str, plain_body: str) -> None:
    brevo_key = os.getenv("BREVO_API_KEY", "").strip()
    if brevo_key:
        from_email = os.getenv("EMAIL_FROM", "").strip() or settings.EMAIL_HOST_USER or "noreply@celora.studio"
        r = _http.post(
            "https://api.brevo.com/v3/smtp/email",
            headers={"api-key": brevo_key, "Content-Type": "application/json"},
            json={
                "sender": {"name": "Celora Studio", "email": from_email},
                "to": [{"email": to_email}],
                "subject": subject,
                "htmlContent": html_body,
            },
            timeout=15,
        )
        if r.status_code not in (200, 201, 202):
            raise RuntimeError(f"Brevo email failed ({r.status_code}): {r.text[:160]}")
        return
    resend_key = os.getenv("RESEND_API_KEY", "").strip()
    if resend_key:
        from_addr = os.getenv("EMAIL_FROM", "Celora Studio <onboarding@resend.dev>")
        r = _http.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
            json={"from": from_addr, "to": [to_email], "subject": subject, "html": html_body},
            timeout=15,
        )
        if r.status_code not in (200, 201):
            raise RuntimeError(f"Resend email failed ({r.status_code}): {r.text[:160]}")
        return
    if settings.EMAIL_HOST_USER and settings.EMAIL_HOST_PASSWORD:
        send_mail(subject, plain_body, settings.EMAIL_HOST_USER, [to_email], fail_silently=False)
        return
    if not settings.DEBUG:
        raise RuntimeError("Email delivery is not configured on the server (set BREVO_API_KEY or RESEND_API_KEY).")
    send_mail(subject, plain_body, "noreply@celora.local", [to_email], fail_silently=False)


def _send_otp_email(to_email: str, code: str) -> None:
    """Send 6-digit OTP via Brevo API, Resend API, or SMTP; fail clearly in production if unset."""
    subject = "Your Celora Verification Code"
    html_body = (
        f"<div style='font-family:sans-serif;background:#05070a;color:#f3f6f4;padding:28px;border-radius:12px;'>"
        f"<h2 style='margin:0 0 10px;color:#ff5a3c;'>Celora Studio</h2>"
        f"<p style='color:#9aa6a0;'>Enter this 6-digit code to verify your email (valid for 10 minutes):</p>"
        f"<div style='font-size:32px;font-weight:700;letter-spacing:8px;margin:18px 0;color:#ffffff;'>{code}</div>"
        f"<p style='font-size:12px;color:#687575;'>If you didn't request this code, you can safely ignore this email.</p>"
        f"</div>"
    )
    plain_body = f"Your Celora verification code is: {code} (valid for 10 minutes)."
    _send_generic_email(to_email, subject, html_body, plain_body)


@csrf_exempt
def api_auth_send_otp(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    try:
        body = json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST

    email = str(body.get("email", "")).strip().lower()
    if not email or "@" not in email:
        return _cors(JsonResponse({"ok": False, "error": "Please enter a valid email address."}, status=400))
    allowed_raw = os.getenv("ALLOWED_EMAILS", "").strip()
    if allowed_raw:
        allowed_set = {e.strip().lower() for e in allowed_raw.split(",") if e.strip()}
        if email not in allowed_set:
            return _cors(JsonResponse({"ok": False, "error": "This private studio is restricted to invited emails."}, status=403))
    purpose = str(body.get("purpose", "register") or "register").strip().lower()
    if purpose not in ("register", "delete_account"):
        return _cors(JsonResponse({"ok": False, "error": "Invalid verification purpose."}, status=400))
    if purpose == "delete_account":
        auth_user, auth_err = _require_auth(request)
        if auth_err:
            return auth_err
        if auth_user.email.lower() != email:
            return _cors(JsonResponse({"ok": False, "error": "Verification email must match your account."}, status=403))
    ok_rl, rl_msg = _check_otp_rate_limit(f"{_client_ip(request)}:{email}:{purpose}")
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))
    # Batch 6: do not reveal whether an account exists during registration OTP.
    if purpose == "register" and MyUser.objects.filter(email=email).exists():
        return _cors(JsonResponse({"ok": True, "message": "If this email can be registered, a 6-digit verification code has been sent."}))

    code = f"{secrets.randbelow(900000) + 100000}"
    otp_email_key = email if purpose == "register" else f"delete:{email}"
    EmailOTP.objects.filter(email=otp_email_key).delete()
    EmailOTP.objects.create(
        email=otp_email_key,
        code_hash=_hash_token(f"{otp_email_key}:{code}"),
        expires_at=timezone.now() + timedelta(minutes=10),
    )
    try:
        _send_otp_email(email, code)
    except Exception as exc:
        return _cors(JsonResponse({"ok": False, "error": _safe_error_message(exc)}, status=500))

    return _cors(JsonResponse({"ok": True, "message": "6-digit verification code sent to your email."}))



CURRENT_TERMS_VERSION = "2026-12"
CURRENT_PRIVACY_VERSION = "2026-12"
MAX_BATCH_DELETE = 50


def _record_terms_acceptance(user, request, method: str = "email_signup") -> None:
    """Append-only record of Terms acceptance & Privacy Policy acknowledgement (Launch #04)."""
    if not user:
        return
    ip = _client_ip(request)
    try:
        TermsAcceptance.objects.bulk_create([
            TermsAcceptance(
                user=user,
                email=user.email,
                doc_type="terms",
                version=CURRENT_TERMS_VERSION,
                method=method,
                ip_address=ip,
            ),
            TermsAcceptance(
                user=user,
                email=user.email,
                doc_type="privacy",
                version=CURRENT_PRIVACY_VERSION,
                method=method,
                ip_address=ip,
            ),
        ])
    except Exception as exc:
        logger.warning("TermsAcceptance log skipped: %s", exc)


@csrf_exempt
def api_auth_register(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    try:
        body = json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST

    ok_ip, ip_msg = _check_sliding_rate_limit(f"reg_ip:{_client_ip(request)}", 10, 900, "Too many registration attempts. Please try again later.")
    if not ok_ip:
        return _cors(JsonResponse({"ok": False, "error": ip_msg}, status=429))

    fullname = _sanitize_text(body.get("fullname", ""), max_len=80)
    email = str(body.get("email", "")).strip().lower()[:250]
    password = str(body.get("password", ""))
    device = _sanitize_text(body.get("device_name", "Celora App"), max_len=80, default="Celora App")

    raw_terms = body.get("accepted_terms", None)
    if not _is_truthy(raw_terms):
        return _cors(JsonResponse({"ok": False, "error": "Please agree to the Terms & Conditions and acknowledge the Privacy Policy to register."}, status=400))
    terms_accepted = True

    if not email or "@" not in email:
        return _cors(JsonResponse({"ok": False, "error": "Please enter a valid email address."}, status=400))
    pw_err = _validate_strong_password(password)
    if pw_err:
        return _cors(JsonResponse({"ok": False, "error": pw_err}, status=400))

    otp_code = str(body.get("otp_code", "")).strip()
    if os.getenv("REQUIRE_EMAIL_OTP", "True").lower() in ("true", "1", "yes"):
        otp_rec = EmailOTP.objects.filter(email=email, expires_at__gt=timezone.now()).order_by("-created_at").first()
        if not otp_rec:
            return _cors(JsonResponse({"ok": False, "error": "Please request a 6-digit email verification code first."}, status=400))
        if otp_rec.attempts >= 5:
            otp_rec.delete()
            return _cors(JsonResponse({"ok": False, "error": "Too many invalid codes. Request a new code."}, status=429))
        if not secrets.compare_digest(otp_rec.code_hash, _hash_token(f"{email}:{otp_code}")):
            otp_rec.attempts += 1
            otp_rec.save(update_fields=["attempts"])
            return _cors(JsonResponse({"ok": False, "error": "Incorrect 6-digit verification code."}, status=400))
        otp_rec.delete()

    try:
        user = MyUser.objects.create_user(email=email, password=password)
        user.fullname = fullname or email.split("@")[0]
        user.save()
        Profile.objects.get_or_create(user=user, defaults={"forget_token": str(uuid.uuid4())})
    except IntegrityError:
        return _cors(JsonResponse({"ok": False, "error": "An account with this email already exists."}, status=409))

    ref_code = str(body.get("referral_code") or "").strip()
    ref_msg = ""
    if ref_code:
        ref_ok, msg_txt = _apply_referral_reward(user, ref_code)
        if ref_ok:
            ref_msg = msg_txt

    token = _issue_token(user, device)
    if terms_accepted:
        _record_terms_acceptance(user, request, method="email_signup")
    _audit("register", request, user=user, device_name=device, detail="New account registered (Terms & Privacy accepted)" if terms_accepted else "New account registered")
    resp_data = {"ok": True, "token": token, "user": _user_auth_payload(user)}
    if ref_msg:
        resp_data["referral_message"] = ref_msg
    return _cors(JsonResponse(resp_data))


@csrf_exempt
def api_auth_login(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    try:
        body = json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST

    email = str(body.get("email", "")).strip().lower()[:250]
    password = str(body.get("password", ""))
    device = _sanitize_text(body.get("device_name", "Celora App"), max_len=80, default="Celora App")

    ok_ip, ip_msg = _check_sliding_rate_limit(f"login_ip:{_client_ip(request)}", 25, 900, "Too many login attempts from this network. Please wait 15 minutes.")
    if not ok_ip:
        return _cors(JsonResponse({"ok": False, "error": ip_msg}, status=429))

    rl_key = f"{_client_ip(request)}:{email}"
    allowed, err_msg = _check_rate_limit(rl_key)
    if not allowed:
        return _cors(JsonResponse({"ok": False, "error": err_msg}, status=429))

    user = authenticate(request, email=email, password=password)
    if user is None:
        _record_login_failure(rl_key)
        _audit("login_failed", request, email=email, device_name=device, detail="Invalid credentials")
        return _cors(JsonResponse({"ok": False, "error": "Invalid email or password."}, status=401))

    _clear_login_failures(rl_key)
    user.last_login = timezone.now()
    user.save(update_fields=["last_login"])
    if getattr(user, "is_admin", False):
        try:
            django_auth_login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        except Exception:
            pass
    token = _issue_token(user, device)
    _audit("login_success", request, user=user, device_name=device, detail="Signed in")
    return _cors(JsonResponse({"ok": True, "token": token, "user": _user_auth_payload(user)}))


def _verify_google_id_token(id_token_str: str, client_id: str):
    """P0 #15: Cryptographically verify Google ID token via google-auth (fallback to POST tokeninfo only if lib missing)."""
    try:
        from google.oauth2 import id_token as google_id_token
        from google.auth.transport import requests as google_requests

        info = google_id_token.verify_oauth2_token(
            id_token_str,
            google_requests.Request(),
            client_id,
        )
        return info, None
    except ImportError:
        pass
    except ValueError:
        return None, ("Google sign-in token is invalid or expired.", 401)
    except Exception:
        return None, ("Could not verify Google authentication token. Try again.", 502)

    # Fallback when google-auth is not installed: send token in POST body (never URL query string)
    try:
        verify_resp = requests.post(
            "https://oauth2.googleapis.com/tokeninfo",
            data={"id_token": id_token_str},
            timeout=8,
        )
    except Exception:
        return None, ("Could not reach Google authentication service. Try again.", 502)
    if verify_resp.status_code != 200:
        return None, ("Google sign-in token is invalid or expired.", 401)
    try:
        return verify_resp.json(), None
    except Exception:
        return None, ("Malformed Google token response.", 401)


@csrf_exempt
def api_auth_google(request):
    """POST /api/auth/google -> verify Google ID token and issue Celora Bearer token."""
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    client_id = getattr(settings, "GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        return _cors(
            JsonResponse(
                {"ok": False, "error": "Google Sign-In is not configured on this server yet. Please use Email & Password."},
                status=503,
            )
        )

    ip = _client_ip(request)
    rl_ok, rl_msg = _check_sliding_rate_limit(f"google_auth:{ip}", 20, 300, "Too many sign-in attempts. Please wait a few minutes.")
    if not rl_ok:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    try:
        body = json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        body = {}

    id_token = (body.get("credential") or body.get("id_token") or "").strip()
    device = (body.get("device_name") or "Celora Web (Google)").strip()[:120]
    if not id_token or len(id_token) < 20:
        return _cors(JsonResponse({"ok": False, "error": "Missing Google credential token."}, status=400))

    info, verify_err = _verify_google_id_token(id_token, client_id)
    if verify_err:
        err_msg, err_status = verify_err
        _audit("login_failed", request, device_name=device, detail=err_msg)
        return _cors(JsonResponse({"ok": False, "error": err_msg}, status=err_status))

    aud = (info.get("aud") or "").strip()
    iss = (info.get("iss") or "").strip()
    google_sub = (info.get("sub") or "").strip()[:128] or None
    email = (info.get("email") or "").strip().lower()
    email_verified = str(info.get("email_verified", "")).lower() == "true"
    fullname = (info.get("name") or "").strip()[:100]

    if aud != client_id or iss not in ("accounts.google.com", "https://accounts.google.com"):
        _audit("login_failed", request, email=email, device_name=device, detail="Google token audience mismatch")
        return _cors(JsonResponse({"ok": False, "error": "Google sign-in client verification failed."}, status=401))

    if not email or "@" not in email or not email_verified:
        return _cors(JsonResponse({"ok": False, "error": "Your Google account must have a verified email address."}, status=401))

    user = None
    if google_sub:
        user = MyUser.objects.filter(google_sub=google_sub).first()
    if user is None:
        user = MyUser.objects.filter(email__iexact=email).first()
    created = False
    if user is None:
        if not _is_truthy(body.get("accepted_terms")):
            return _cors(JsonResponse({
                "ok": False,
                "code": "terms_acceptance_required",
                "error": "Please accept the Terms & Conditions and acknowledge the Privacy Policy to create your account.",
            }, status=400))
        user = MyUser(email=email, fullname=fullname or email.split("@")[0], google_sub=google_sub)
        user.set_unusable_password()
        user.save()
        created = True
        _record_terms_acceptance(user, request, method="google_oauth")
    else:
        if not user.is_active:
            _audit("login_failed", request, user=user, email=email, device_name=device, detail="Suspended account attempted Google sign-in")
            return _cors(JsonResponse({"ok": False, "error": "This account has been suspended."}, status=403))
        if google_sub and not user.google_sub:
            user.google_sub = google_sub
            user.save(update_fields=["google_sub"])
        if not user.fullname and fullname:
            user.fullname = fullname
            user.save(update_fields=["fullname"])

    user.last_login = timezone.now()
    user.save(update_fields=["last_login"])
    if getattr(user, "is_admin", False):
        try:
            django_auth_login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        except Exception:
            pass
    token = _issue_token(user, device)
    _audit(
        "register" if created else "login_success",
        request,
        user=user,
        device_name=device,
        detail="Signed up with Google" if created else "Signed in with Google",
    )
    return _cors(JsonResponse({"ok": True, "token": token, "user": _user_auth_payload(user)}))


@csrf_exempt
def api_auth_me(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user, err = _require_auth(request)
    if err:
        return err
    return _cors(JsonResponse({"ok": True, "user": _user_auth_payload(user)}))


@csrf_exempt
def api_auth_logout(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    auth_hdr = request.headers.get("Authorization", "")
    if auth_hdr.startswith("Bearer "):
        raw = auth_hdr[7:].strip()
        if raw:
            MobileAuthToken.objects.filter(token_hash=_hash_token(raw)).delete()
    try:
        django_auth_logout(request)
    except Exception:
        pass
    return _cors(JsonResponse({"ok": True}))


def _is_job_cancelled(job_id: str) -> bool:
    if not job_id:
        return False
    return ConversionJob.objects.filter(job_id=job_id, status="cancelled").exists()


def _mirror_result_to_cloud(job_id: str, result_obj: dict) -> dict:
    """Upload completed local output to Supabase Storage (if configured) with 7-day expiry."""
    if not isinstance(result_obj, dict):
        return result_obj
    if "expires_at" not in result_obj:
        result_obj["expires_at"] = cloud_storage.retention_expiry().isoformat()
    if result_obj.get("cloud_url") or not cloud_storage.is_configured():
        return result_obj
    out_rel = result_obj.get("out_rel")
    if not out_rel:
        return result_obj
    output_root = Path(settings.OUTPUT_DIRS).resolve()
    target = (output_root / str(out_rel).lstrip("/")).resolve()
    if not _is_path_within(output_root, target) or not target.is_file():
        return result_obj
    job = ConversionJob.objects.filter(job_id=job_id).only("owner_id").first()
    owner_tag = f"u{job.owner_id}" if (job and job.owner_id) else "anon"
    fname = Path(result_obj.get("filename") or target.name).name
    storage_path = f"{owner_tag}/{job_id}_{fname}"
    cloud_url = cloud_storage.upload_file(target, storage_path)
    if cloud_url:
        result_obj["cloud_url"] = cloud_url
        result_obj["storage_path"] = storage_path
        result_obj["output_url"] = cloud_url
        result_obj["download_url"] = cloud_url
    return result_obj


def _update_job(job_id: str, **kwargs):
    """Update job progress without ever overwriting a cancelled job."""
    result_obj = kwargs.pop("result", None)
    if result_obj is not None:
        if kwargs.get("status") == "done" and isinstance(result_obj, dict):
            result_obj = _mirror_result_to_cloud(job_id, result_obj)
        kwargs["result_json"] = json.dumps(result_obj)
    ConversionJob.objects.filter(job_id=job_id).exclude(status="cancelled").update(**kwargs)
    final_status = kwargs.get("status")
    if final_status in ("done", "error", "failed", "cancelled"):
        # Fix-3 (C1): job completion is a write path that can safely kick
        # the throttled retention purge (no Render cron on the free tier).
        try:
            _maybe_trigger_background_purge()
        except Exception:
            pass
        AiUsageEvent.objects.filter(job_id=job_id, status="reserved").update(
            status="completed" if final_status == "done" else "failed",
            completed_at=timezone.now(),
        )


@csrf_exempt
def api_job_status(request, job_id):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user, err = _require_auth(request)
    if err:
        return err
    job = ConversionJob.objects.filter(job_id=job_id).first()
    if not job:
        return _cors(JsonResponse({"ok": False, "error": "Job not found."}, status=404))
    if not job.owner_id or job.owner_id != user.id:
        return _cors(JsonResponse({"ok": False, "error": "Access denied."}, status=403))

    payload = {
        "ok": True,
        "status": job.status,
        "percent": job.percent,
        "stage": job.stage,
        "error": job.error or None,
        "result": None,
    }
    if job.result_json:
        try:
            payload["result"] = json.loads(job.result_json)
        except (ValueError, TypeError):
            payload["result"] = None
    # Fix-3 (C1): polling a job also opportunistically triggers the
    # throttled background retention purge.
    _maybe_trigger_background_purge()
    return _cors(JsonResponse(payload))



@csrf_exempt
def api_styles(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    all_styles = get_available_styles(include_cloud=True)
    local_styles = get_available_styles(include_cloud=False)
    cloud_styles = [s for s in all_styles if s.get("type") == "cloud"]
    return _cors(
        JsonResponse(
            {
                "ok": True,
                "styles": all_styles,
                "cloud_styles": cloud_styles,
                "local_styles": local_styles,
            }
        )
    )



def _check_conversion_quota(user, bucket: str, max_hits: int, window_sec: int = 600):
    """Per-user rate limit and active-job cap for image/video/GIF conversions."""
    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"conv:{bucket}:{user.id}",
        max_hits=max_hits,
        window_sec=window_sec,
        msg="You're converting very fast—please wait a couple of minutes before starting another job.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))
    return None


@csrf_exempt
def api_image_convert(request):
    _cleanup_old_files()
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err
    quota_err = _check_conversion_quota(user, "image", max_hits=15, window_sec=600)
    if quota_err:
        return quota_err

    styles = get_available_styles(include_cloud=True)
    fil = _validate_style_id(request.POST.get("filter") or (styles[0]["id"] if styles else "opencv_comic"), include_cloud=True)
    if not fil:
        return _cors(JsonResponse({"ok": False, "error": "Invalid style selected."}, status=400))

    limit_err = _check_user_job_limits(user, is_cloud=str(fil).startswith("cloud_"), check_daily_ai=False, tz_name=_request_timezone(request))
    if limit_err:
        return limit_err
    auto_brightness = _is_truthy(request.POST.get("autobrightness", "0"))
    denoise = _is_truthy(request.POST.get("denoise", "0"))
    upscale = _is_truthy(request.POST.get("upscale", "0"))
    use_async = _is_truthy(request.POST.get("async", "0"))
    hf_override = _resolve_hf_token(request, user)
    job_id = uuid.uuid4().hex[:16] if use_async else ""
    usage_event, usage_err = _reserve_ai_usage(user, "image_convert", request=request, job_id=job_id)
    if usage_err:
        return usage_err

    image_id = request.POST.get("image_id", "").strip()
    uploaded = request.FILES.get("image")

    if uploaded:
        v_err = _validate_upload(uploaded, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
        if v_err:
            _finish_ai_usage(usage_event, success=False)
            return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
        record = Image_c.objects.create(owner=user, image=uploaded)
        saved_path = Path(settings.MEDIA_ROOT) / str(record.image)
        img_err = _sanitize_uploaded_image(saved_path)
        if img_err:
            saved_path.unlink(missing_ok=True)
            record.delete()
            _finish_ai_usage(usage_event, success=False)
            return _cors(JsonResponse({"ok": False, "error": img_err}, status=400))
    elif image_id.isdigit():
        record = get_object_or_404(Image_c, pk=int(image_id), owner=user)
    else:
        _finish_ai_usage(usage_event, success=False)
        return _cors(JsonResponse({"ok": False, "error": "Please upload an image first."}, status=400))

    input_path = Path(settings.MEDIA_ROOT) / str(record.image)
    out_rel = f"image/{Path(str(record.image)).stem}_{fil}.png"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel
    orig_signed = _signed_file_url(request, "media", str(record.image), owner_id=user.id)
    out_signed = _signed_file_url(request, "output", out_rel, owner_id=user.id)
    fname = f"{Path(str(record.image)).stem}_{fil}.png"

    def _run(job_id=None):
        cancel_fn = (lambda: _is_job_cancelled(job_id)) if job_id else None
        if cancel_fn and cancel_fn():
            raise JobCancelledError("Cancelled by user.")
        if job_id:
            _update_job(job_id, percent=32, stage="CIELAB Denoising & Pre-processing..." if denoise else "Preparing artwork...")
        if job_id and str(fil).startswith("cloud_"):
            _update_job(job_id, percent=52, stage="Rendering Studio HD artwork...")
        elif job_id:
            _update_job(job_id, percent=55, stage="Rendering Instant artwork...")

        stats = cartoonize_image(
            input_path=input_path,
            output_path=output_path,
            style_id=fil,
            auto_brightness=auto_brightness,
            denoise=denoise,
            upscale=upscale,
            hf_token_override=hf_override,
            cancel_check=cancel_fn,
        )
        if cancel_fn and cancel_fn():
            output_path.unlink(missing_ok=True)
            raise JobCancelledError("Cancelled by user.")

        payload = {
            "ok": True,
            "id": record.id,
            "media_type": "image",
            "out_rel": out_rel,
            "original_url": orig_signed,
            "output_url": out_signed,
            "download_url": out_signed,
            "filename": fname,
            "style_used": fil,
            "stats": stats,
        }
        _audit("convert_image", request, user=user, detail=f"Style: {fil}")
        if job_id:
            _update_job(job_id, status="done", percent=100, stage="Complete!", result=payload)
        return payload

    if use_async:
        ConversionJob.objects.create(job_id=job_id, owner=user, status="running", percent=20, stage="Upload received...")

        def _worker():
            try:
                _run(job_id)
                _finish_ai_usage(usage_event, success=True)
            except JobCancelledError:
                output_path.unlink(missing_ok=True)
                _finish_ai_usage(usage_event, success=False)
            except Exception as exc:
                _finish_ai_usage(usage_event, success=False)
                _update_job(job_id, status="error", percent=100, stage="Failed", error=str(exc))

        _JOB_EXECUTOR.submit(_worker)
        return _cors(JsonResponse({"ok": True, "job_id": job_id}))

    try:
        result = _run(None)
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse(result))
    except (RuntimeError, ValueError) as exc:
        _finish_ai_usage(usage_event, success=False)
        msg = str(exc).strip()
        if any(k in msg.lower() for k in ("busy", "capacity", "instant style", "quota", "unsupported", "invalid", "read image")):
            return _cors(JsonResponse({"ok": False, "error": msg[:260]}, status=503 if "busy" in msg.lower() or "capacity" in msg.lower() else 400))
        return _cors(JsonResponse({"ok": False, "error": _safe_error_message(exc)}, status=500))
    except Exception as exc:
        _finish_ai_usage(usage_event, success=False)
        return _cors(JsonResponse({"ok": False, "error": _safe_error_message(exc)}, status=500))


@csrf_exempt
def api_video_convert(request):
    _cleanup_old_files()
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err
    if not user.has_active_pro:
        return _cors(JsonResponse({
            "ok": False,
            "error": "pro_required",
            "message": "Video Studio is exclusively available for Celora Pro members.",
        }, status=403))
    quota_err = _check_conversion_quota(user, "video", max_hits=6, window_sec=600)
    if quota_err:
        return quota_err

    styles = get_available_styles(include_cloud=False)
    uploaded = request.FILES.get("video")
    if not uploaded:
        return _cors(JsonResponse({"ok": False, "error": "Please upload a video file first."}, status=400))

    raw_fil = (request.POST.get("filter") or "").strip()
    if raw_fil.startswith("cloud_"):
        raw_fil = "AnimeGANv3_Hayao_36"
    fil = _validate_style_id(raw_fil or (styles[0]["id"] if styles else "opencv_comic"), include_cloud=False)
    if not fil:
        return _cors(JsonResponse({"ok": False, "error": "Please choose an Instant style for video."}, status=400))
    limit_err = _check_user_job_limits(user, is_cloud=False, check_daily_ai=False, tz_name=_request_timezone(request))
    if limit_err:
        return limit_err
    v_err = _validate_upload(uploaded, ALLOWED_VIDEO_EXTS, MAX_VIDEO_BYTES, "Video")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
    denoise = _is_truthy(request.POST.get("denoise", "0"))
    preserve_audio = _is_truthy(request.POST.get("preserve_audio", "1"))
    export_gif = _is_truthy(request.POST.get("export_gif", "0"))
    use_async = _is_truthy(request.POST.get("async", "0"))

    record = Video_c.objects.create(owner=user, video=uploaded)
    input_path = Path(settings.MEDIA_ROOT) / str(record.video)
    try:
        check_video_duration(input_path, max_seconds=12.0)
    except ValueError as dur_exc:
        input_path.unlink(missing_ok=True)
        record.delete()
        return _cors(JsonResponse({"ok": False, "error": str(dur_exc)}, status=400))
    job_id = uuid.uuid4().hex[:16] if use_async else ""
    usage_event, usage_err = _reserve_ai_usage(user, "video_convert", request=request, job_id=job_id)
    if usage_err:
        return usage_err
    stem = Path(str(record.video)).stem
    out_rel = f"video/{stem}_{fil}.mp4"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel
    gif_rel = f"gif/{stem}_{fil}.gif" if export_gif else None
    gif_path = Path(settings.OUTPUT_DIRS) / gif_rel if gif_rel else None

    out_signed = _signed_file_url(request, "output", out_rel, owner_id=user.id)
    gif_signed = _signed_file_url(request, "output", gif_rel, owner_id=user.id) if gif_rel else None

    def _run(job_id=None):
        cancel_fn = (lambda: _is_job_cancelled(job_id)) if job_id else None
        if cancel_fn and cancel_fn():
            raise JobCancelledError("Cancelled by user.")
        if job_id:
            _update_job(job_id, percent=35, stage="Stylizing video frames...")
        stats = cartoonize_video(
            input_path=input_path,
            output_path=output_path,
            style_id=fil,
            denoise=denoise,
            preserve_audio=preserve_audio,
            also_gif_path=gif_path,
            cancel_check=cancel_fn,
        )
        if cancel_fn and cancel_fn():
            output_path.unlink(missing_ok=True)
            if gif_path:
                gif_path.unlink(missing_ok=True)
            raise JobCancelledError("Cancelled by user.")
        if job_id:
            _update_job(job_id, percent=92, stage="Finalizing FFmpeg audio mux...")
        payload = {
            "ok": True,
            "id": record.video_id,
            "media_type": "video",
            "out_rel": out_rel,
            "gif_rel": gif_rel if gif_rel and gif_path and gif_path.exists() else None,
            "output_url": out_signed,
            "download_url": out_signed,
            "filename": f"{stem}_{fil}.mp4",
            "gif_url": gif_signed if gif_signed and gif_path and gif_path.exists() else None,
            "style_used": fil,
            "stats": stats,
        }
        _audit("convert_video", request, user=user, detail=f"Style: {fil}")
        if job_id:
            _update_job(job_id, status="done", percent=100, stage="Video complete!", result=payload)
        return payload

    if use_async:
        ConversionJob.objects.create(job_id=job_id, owner=user, status="running", percent=22, stage="Video uploaded...")

        def _worker():
            try:
                _run(job_id)
                _finish_ai_usage(usage_event, success=True)
            except JobCancelledError:
                output_path.unlink(missing_ok=True)
                if gif_path:
                    gif_path.unlink(missing_ok=True)
                _finish_ai_usage(usage_event, success=False)
            except Exception as exc:
                _finish_ai_usage(usage_event, success=False)
                _update_job(job_id, status="error", percent=100, stage="Failed", error=str(exc))

        _JOB_EXECUTOR.submit(_worker)
        return _cors(JsonResponse({"ok": True, "job_id": job_id}))

    try:
        result = _run(None)
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse(result))
    except Exception as exc:
        _finish_ai_usage(usage_event, success=False)
        return _cors(JsonResponse({"ok": False, "error": _safe_error_message(exc)}, status=500))


@csrf_exempt
def api_gif_convert(request):
    _cleanup_old_files()
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err
    quota_err = _check_conversion_quota(user, "gif", max_hits=6, window_sec=600)
    if quota_err:
        return quota_err

    styles = get_available_styles(include_cloud=False)
    uploaded = request.FILES.get("media_file")
    if not uploaded:
        return _cors(JsonResponse({"ok": False, "error": "Please upload a GIF or short clip first."}, status=400))

    raw_fil = (request.POST.get("filter") or "").strip()
    if raw_fil.startswith("cloud_"):
        raw_fil = "AnimeGANv3_Hayao_36"
    fil = _validate_style_id(raw_fil or (styles[0]["id"] if styles else "opencv_comic"), include_cloud=False)
    if not fil:
        return _cors(JsonResponse({"ok": False, "error": "Please choose an Instant style for GIF."}, status=400))
    limit_err = _check_user_job_limits(user, is_cloud=False, check_daily_ai=False, tz_name=_request_timezone(request))
    if limit_err:
        return limit_err
    v_err = _validate_upload(uploaded, ALLOWED_GIF_EXTS, MAX_VIDEO_BYTES, "GIF/Clip")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
    denoise = _is_truthy(request.POST.get("denoise", "0"))
    use_async = _is_truthy(request.POST.get("async", "0"))
    try:
        target_fps = max(4, min(20, int(request.POST.get("fps", "10"))))
    except ValueError:
        target_fps = 10
    try:
        max_width = max(240, min(720, int(request.POST.get("max_width", "480"))))
    except ValueError:
        max_width = 480

    record = Gif_c.objects.create(owner=user, source_file=uploaded)
    job_id = uuid.uuid4().hex[:16] if use_async else ""
    usage_event, usage_err = _reserve_ai_usage(user, "gif_convert", request=request, job_id=job_id)
    if usage_err:
        return usage_err
    input_path = Path(settings.MEDIA_ROOT) / str(record.source_file)
    stem = Path(str(record.source_file)).stem
    out_rel = f"gif/{stem}_{fil}.gif"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel
    out_signed = _signed_file_url(request, "output", out_rel, owner_id=user.id)

    def _run(job_id=None):
        cancel_fn = (lambda: _is_job_cancelled(job_id)) if job_id else None
        if cancel_fn and cancel_fn():
            raise JobCancelledError("Cancelled by user.")
        if job_id:
            _update_job(job_id, percent=45, stage="Stylizing frames & encoding GIF loop...")
        stats = cartoonize_gif_or_video_to_gif(
            input_path=input_path,
            output_gif_path=output_path,
            style_id=fil,
            denoise=denoise,
            target_fps=target_fps,
            max_width=max_width,
            cancel_check=cancel_fn,
        )
        if cancel_fn and cancel_fn():
            output_path.unlink(missing_ok=True)
            raise JobCancelledError("Cancelled by user.")
        payload = {
            "ok": True,
            "id": record.gif_id,
            "media_type": "gif",
            "out_rel": out_rel,
            "output_url": out_signed,
            "download_url": out_signed,
            "filename": f"{stem}_{fil}.gif",
            "style_used": fil,
            "stats": stats,
        }
        _audit("convert_gif", request, user=user, detail=f"Style: {fil}")
        if job_id:
            _update_job(job_id, status="done", percent=100, stage="GIF complete!", result=payload)
        return payload

    if use_async:
        ConversionJob.objects.create(job_id=job_id, owner=user, status="running", percent=22, stage="Clip uploaded...")

        def _worker():
            try:
                _run(job_id)
                _finish_ai_usage(usage_event, success=True)
            except JobCancelledError:
                output_path.unlink(missing_ok=True)
                _finish_ai_usage(usage_event, success=False)
            except Exception as exc:
                _finish_ai_usage(usage_event, success=False)
                _update_job(job_id, status="error", percent=100, stage="Failed", error=str(exc))

        _JOB_EXECUTOR.submit(_worker)
        return _cors(JsonResponse({"ok": True, "job_id": job_id}))

    try:
        result = _run(None)
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse(result))
    except Exception as exc:
        _finish_ai_usage(usage_event, success=False)
        return _cors(JsonResponse({"ok": False, "error": _safe_error_message(exc)}, status=500))


@csrf_exempt
def api_auth_forgot_password(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    try:
        body = json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST
    email = str(body.get("email", "")).strip().lower()
    if not email or "@" not in email:
        return _cors(JsonResponse({"ok": False, "error": "Enter a valid email address."}, status=400))
    ok_rl, rl_msg = _check_otp_rate_limit(f"reset:{_client_ip(request)}:{email}")
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))
    user = MyUser.objects.filter(email=email).first()
    if user:
        code = f"{secrets.randbelow(900000) + 100000}"
        EmailOTP.objects.filter(email=f"reset:{email}").delete()
        EmailOTP.objects.create(
            email=f"reset:{email}",
            code_hash=_hash_token(f"reset:{email}:{code}"),
            expires_at=timezone.now() + timedelta(minutes=15),
        )
        try:
            _send_generic_email(
                email,
                "Celora Studio — Password Reset Code",
                f"<div style='font-family:sans-serif;background:#05070a;color:#f3f6f4;padding:24px;'><h2>Celora Password Reset</h2><p>Your 6-digit reset code (valid 15 min):</p><h1 style='letter-spacing:6px;color:#ff5a3c;'>{code}</h1></div>",
                f"Your Celora password reset code is: {code} (valid 15 minutes).",
            )
        except Exception as exc:
            return _cors(JsonResponse({"ok": False, "error": _safe_error_message(exc)}, status=500))
    return _cors(JsonResponse({"ok": True, "message": "If an account exists for that email, a 6-digit reset code was sent."}))


@csrf_exempt
def api_auth_reset_password(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    try:
        body = json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST
    email = str(body.get("email", "")).strip().lower()
    code = str(body.get("otp_code", "")).strip()
    new_pw = str(body.get("new_password", ""))
    pw_err = _validate_strong_password(new_pw)
    if pw_err:
        return _cors(JsonResponse({"ok": False, "error": pw_err}, status=400))
    ok_ip, ip_msg = _check_sliding_rate_limit(f"reset_pw_ip:{_client_ip(request)}", 10, 900, "Too many password reset attempts. Please try again later.")
    if not ok_ip:
        return _cors(JsonResponse({"ok": False, "error": ip_msg}, status=429))
    otp_rec = EmailOTP.objects.filter(email=f"reset:{email}", expires_at__gt=timezone.now()).order_by("-created_at").first()
    if not otp_rec or otp_rec.attempts >= 5 or not secrets.compare_digest(otp_rec.code_hash, _hash_token(f"reset:{email}:{code}")):
        if otp_rec:
            otp_rec.attempts += 1
            otp_rec.save(update_fields=["attempts"])
        return _cors(JsonResponse({"ok": False, "error": "Invalid or expired reset code."}, status=400))
    user = MyUser.objects.filter(email=email).first()
    if not user:
        return _cors(JsonResponse({"ok": False, "error": "Account not found."}, status=404))
    user.set_password(new_pw)
    user.save()
    otp_rec.delete()
    MobileAuthToken.objects.filter(user=user).delete()
    _audit("password_reset", request, user=user, detail="Password reset via email OTP")
    return _cors(JsonResponse({"ok": True, "message": "Password updated. Please sign in with your new password."}))


def _safe_unlink_under(base_dir: Path, rel_path: str) -> None:
    if not rel_path:
        return
    try:
        base_resolved = base_dir.resolve()
        target = (base_resolved / str(rel_path).lstrip("/")).resolve()
        if _is_path_within(base_resolved, target) and target.is_file():
            target.unlink(missing_ok=True)
    except OSError:
        pass


def _recorded_output_relpaths(res: dict) -> list:
    """Exact recorded output paths for a job result (never prefix scans).

    Fix-3 (C9): account/creation deletion must only ever unlink paths that
    are recorded on the owner's own job. The recorded ``filename`` fallback
    mirrors history/trash (``<media_type>/<filename>``) and is still an
    exact path, sanitised to a bare filename.
    """
    rels = []
    for key in ("out_rel", "gif_rel"):
        rel = str(res.get(key) or "").strip()
        if rel:
            rels.append(rel)
    if not rels:
        filename = Path(str(res.get("filename") or "")).name
        media_type = _infer_media_type(filename, str(res.get("media_type") or ""))
        if filename:
            rels.append(f"{media_type}/{filename}")
    return rels


def _delete_user_files(user: MyUser) -> dict:
    """Remove all uploaded media and generated output files belonging to a user.

    Fix-3 (C9/H2): only exact paths recorded on the user's own upload/job
    records are deleted (the old filename-stem prefix scan of the shared
    output dirs could delete another user's files on a stem collision).
    Cloud objects are attempted first; if any cloud delete fails, local
    files are left untouched so the whole deletion can be retried intact.
    """
    cloud_deleted = 0
    cloud_failed = []
    media_root = Path(settings.MEDIA_ROOT)
    output_root = Path(settings.OUTPUT_DIRS)

    media_rels = []
    if user.image:
        media_rels.append(str(user.image))
    for rec in Image_c.objects.filter(owner=user):
        if rec.image:
            media_rels.append(str(rec.image))
    for rec in Video_c.objects.filter(owner=user):
        if rec.video:
            media_rels.append(str(rec.video))
    for rec in Gif_c.objects.filter(owner=user):
        if rec.source_file:
            media_rels.append(str(rec.source_file))

    output_rels = []
    cloud_paths = []
    for job in ConversionJob.objects.filter(owner=user):
        if not job.result_json:
            continue
        try:
            res = json.loads(job.result_json)
        except Exception:
            continue
        if not isinstance(res, dict):
            continue
        output_rels.extend(_recorded_output_relpaths(res))
        cloud_path = res.get("cloud_storage_path") or res.get("storage_path") or ""
        if cloud_path and cloud_path not in cloud_paths:
            cloud_paths.append(cloud_path)

    for cloud_path in cloud_paths:
        deleted_ok = cloud_storage.delete_object(cloud_path)
        if not deleted_ok:
            # Retry once on transient cloud storage failure
            deleted_ok = cloud_storage.delete_object(cloud_path)
        if deleted_ok:
            cloud_deleted += 1
        else:
            cloud_failed.append(cloud_path)

    if cloud_failed:
        # H2: keep local files + DB records so a retry starts from the
        # same state instead of a half-deleted account.
        return {"cloud_deleted": cloud_deleted, "cloud_failed": cloud_failed, "local_deleted": 0}

    local_deleted = 0
    for rel in dict.fromkeys(media_rels):
        _safe_unlink_under(media_root, rel)
        local_deleted += 1
    for rel in dict.fromkeys(output_rels):
        _safe_unlink_under(output_root, rel)
        local_deleted += 1
    return {"cloud_deleted": cloud_deleted, "cloud_failed": cloud_failed, "local_deleted": local_deleted}


@csrf_exempt
def api_auth_delete_account(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err

    try:
        body = json.loads(request.body.decode("utf-8") or "{}") if request.body else {}
    except Exception:
        body = request.POST

    # P0 #11: Require typed DELETE confirmation + password re-authentication for password accounts
    confirm_text = str(body.get("confirm_text") or "").strip()
    if confirm_text != "DELETE":
        return _cors(
            JsonResponse(
                {"ok": False, "error": "Please type DELETE to confirm permanent account deletion."},
                status=400,
            )
        )
    pending_otp_rec = None
    if user.has_usable_password():
        pw = str(body.get("password") or "")
        if not pw or not user.check_password(pw):
            _audit("account_delete_failed", request, user=user, email=user.email, detail="Invalid password during account deletion")
            return _cors(
                JsonResponse(
                    {"ok": False, "error": "Please enter your current password to confirm account deletion.", "code": "password_required"},
                    status=403,
                )
            )
    else:
        otp_code = str(body.get("otp_code") or "").strip()
        otp_key = f"delete:{user.email.lower()}"
        otp_rec = EmailOTP.objects.filter(email=otp_key, expires_at__gt=timezone.now()).order_by("-created_at").first()
        if not otp_code or not otp_rec:
            return _cors(JsonResponse({
                "ok": False,
                "code": "otp_required",
                "error": "Please enter the 6-digit code sent to your email to confirm account deletion.",
            }, status=403))
        if otp_rec.attempts >= 5:
            otp_rec.delete()
            return _cors(JsonResponse({"ok": False, "error": "Too many invalid codes. Request a new code."}, status=429))
        if not secrets.compare_digest(otp_rec.code_hash, _hash_token(f"{otp_key}:{otp_code}")):
            otp_rec.attempts += 1
            otp_rec.save(update_fields=["attempts"])
            return _cors(JsonResponse({"ok": False, "error": "Incorrect 6-digit verification code."}, status=400))
        # Fix-3 (H2): do NOT consume the OTP yet. If the cloud deletion
        # below fails, the same code must still work for the retry the
        # error message invites. It is deleted only on success (below).
        pending_otp_rec = otp_rec

    user_email = user.email
    user_pk = user.pk
    creations_count = ConversionJob.objects.filter(owner=user).count()
    file_summary = _delete_user_files(user) or {"cloud_deleted": 0, "cloud_failed": []}
    failed_cloud = file_summary.get("cloud_failed") or []
    if failed_cloud:
        _audit(
            "account_delete_partial_failure",
            request,
            user=user,
            email=user_email,
            detail=f"Account kept because {len(failed_cloud)} cloud object(s) could not be deleted; user can retry.",
        )
        return _cors(JsonResponse({
            "ok": False,
            "code": "cloud_delete_incomplete",
            "error": "Some cloud files could not be deleted yet, so your account was kept. Please try again shortly.",
            "cloud_failed_count": len(failed_cloud),
        }, status=502))
    outcome = "success"
    if pending_otp_rec is not None:
        pending_otp_rec.delete()
    with transaction.atomic():
        MobileAuthToken.objects.filter(user=user).delete()
        user.delete()
    _audit(
        "account_deleted",
        request,
        email=user_email,
        detail=(
            f"User id={user_pk} deleted account (creations={creations_count}, "
            f"cloud_deleted={file_summary.get('cloud_deleted', 0)}, "
            f"cloud_failed={len(failed_cloud)}, outcome={outcome})"
        ),
    )
    return _cors(JsonResponse({"ok": True, "message": "Account and associated files deleted.", "outcome": outcome}))


@csrf_exempt
def api_account_export(request):
    """Self-service JSON export of user profile, creations metadata, policy acceptances, and activity (GDPR/CCPA #13)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "GET":
        return _cors(JsonResponse({"ok": False, "error": "GET required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err

    # P0 #12: Export ALL user creations, policy acceptances, and activity records (no truncation)
    jobs = (
        ConversionJob.objects.filter(owner=user)
        .only("job_id", "status", "created_at", "deleted_at", "result_json")
        .order_by("-created_at")
    )
    creations = []
    media_sources = []
    for j in jobs:
        try:
            res = json.loads(j.result_json or "{}")
        except Exception:
            res = {}
        fname = res.get("filename", "")
        creations.append({
            "job_id": j.job_id,
            "status": j.status,
            "style": res.get("style_used", "Celora"),
            "media_type": res.get("media_type", "image"),
            "filename": fname,
            "created_at": j.created_at.isoformat() if j.created_at else None,
            "in_trash": bool(j.deleted_at),
            "deleted_at": j.deleted_at.isoformat() if j.deleted_at else None,
        })
        media_sources.append((
            j.job_id,
            fname or f"{j.job_id}.bin",
            (res.get("out_rel") or "").strip(),
            (res.get("storage_path") or res.get("cloud_storage_path") or "").strip(),
        ))

    acceptances = [
        {
            "doc_type": a.doc_type,
            "version": a.version,
            "method": a.method,
            "accepted_at": a.accepted_at.isoformat() if a.accepted_at else None,
        }
        for a in TermsAcceptance.objects.filter(user=user).order_by("-accepted_at")
    ]

    activities = [
        {
            "event_type": log.event_type,
            "device_name": log.device_name,
            "detail": log.detail,
            "created_at": log.created_at.isoformat() if log.created_at else None,
        }
        for log in UserActivityLog.objects.filter(user=user).order_by("-created_at")
    ]

    workspace = getattr(user, "workspace_sync", None)
    try:
        workspace_presets = json.loads(workspace.custom_presets_json or "[]") if workspace else []
    except Exception:
        workspace_presets = []
    try:
        workspace_favorites = json.loads(workspace.favorite_styles_json or "[]") if workspace else []
    except Exception:
        workspace_favorites = []
    try:
        workspace_preferences = json.loads(workspace.preferences_json or "{}") if workspace else {}
    except Exception:
        workspace_preferences = {}
    share_links = [
        {
            "job_id": link.job_id,
            "allow_download": link.allow_download,
            "expires_at": link.expires_at.isoformat() if link.expires_at else None,
            "revoked_at": link.revoked_at.isoformat() if link.revoked_at else None,
            "views_count": link.views_count,
            "created_at": link.created_at.isoformat() if link.created_at else None,
        }
        for link in CreationShareLink.objects.filter(owner=user).order_by("-created_at")
    ]
    sessions = [
        {
            "device_name": token.device_name,
            "created_at": token.created_at.isoformat() if token.created_at else None,
            "expires_at": token.expires_at.isoformat() if token.expires_at else None,
        }
        for token in MobileAuthToken.objects.filter(user=user, expires_at__gt=timezone.now()).order_by("-created_at")
    ]
    ai_usage = [
        {
            "kind": event.kind,
            "status": event.status,
            "job_id": event.job_id,
            "timezone": event.timezone_name,
            "created_at": event.created_at.isoformat() if event.created_at else None,
            "completed_at": event.completed_at.isoformat() if event.completed_at else None,
        }
        for event in AiUsageEvent.objects.filter(user=user).order_by("-created_at")
    ]

    export_payload = {
        "exported_at_utc": timezone.now().isoformat(),
        "service": "Celora Studio",
        "account": {
            "email": user.email,
            "fullname": user.fullname,
            "city": user.city,
            "is_pro": bool(user.has_active_pro),
            "pro_expires_at": user.pro_expires_at.isoformat() if user.pro_expires_at else None,
            "referral_code": user.referral_code,
            "referral_count": user.referral_count,
            "last_login": user.last_login.isoformat() if user.last_login else None,
        },
        "policy_acceptances": acceptances,
        "creations": creations,
        "workspace": {
            "custom_presets": workspace_presets,
            "favorite_styles": workspace_favorites,
            "preferences": workspace_preferences,
        },
        "share_links": share_links,
        "active_sessions": sessions,
        "ai_usage": ai_usage,
        "recent_activity": activities,
    }

    req_fmt = (request.GET.get("format") or "json").strip().lower()
    if req_fmt == "zip":
        import tempfile
        import zipfile

        output_root = Path(settings.OUTPUT_DIRS).resolve()
        # Batch 6: no arbitrary 40 MB total cap. Spool to disk after 8 MB so
        # large exports do not exhaust Render free-tier memory.
        buf = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024, mode="w+b")
        written_bytes = 0
        included_files = 0
        skipped_media = []
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for jid, fname, out_rel, spath in media_sources:
                safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", Path(fname).name)[:80] or f"{jid}.bin"
                archive_name = f"creations/{jid}_{safe_name}"
                local_fp = None
                if out_rel:
                    candidate = (output_root / out_rel.lstrip("/")).resolve()
                    if _is_path_within(output_root, candidate) and candidate.is_file():
                        local_fp = candidate
                if local_fp is not None:
                    try:
                        zf.write(local_fp, archive_name)
                        written_bytes += local_fp.stat().st_size
                        included_files += 1
                        continue
                    except OSError:
                        pass
                raw_media = cloud_storage.download_bytes(spath, max_bytes=64 * 1024 * 1024) if spath else None
                if raw_media:
                    zf.writestr(archive_name, raw_media)
                    written_bytes += len(raw_media)
                    included_files += 1
                elif out_rel or spath:
                    skipped_media.append({"job_id": jid, "filename": fname, "reason": "file_unavailable_or_over_64mb"})
            export_payload["export_summary"] = {
                "included_media_files": included_files,
                "included_media_bytes": written_bytes,
                "skipped_media_files": len(skipped_media),
                "zip_truncated": len(skipped_media) > 0,
                "skipped_details": skipped_media,
            }
            zf.writestr("account_data.json", json.dumps(export_payload, indent=2, ensure_ascii=False))
        buf.seek(0)
        _audit("account_data_export", request, user=user, detail=f"Exported ZIP ({len(creations)} creations, {included_files} media files)")
        resp = FileResponse(buf, content_type="application/zip", as_attachment=True, filename="celora-account-export.zip")
        return _cors(resp)

    _audit("account_data_export", request, user=user, detail=f"Exported personal data JSON ({len(creations)} creations)")
    resp = HttpResponse(
        json.dumps(export_payload, indent=2, ensure_ascii=False),
        content_type="application/json; charset=utf-8",
    )
    resp["Content-Disposition"] = 'attachment; filename="celora-account-export.json"'
    return _cors(resp)


def _infer_media_type(filename: str, explicit_type: str = "") -> str:
    if explicit_type in ("image", "video", "gif"):
        return explicit_type
    ext = Path(filename or "").suffix.lower()
    if ext in ALLOWED_VIDEO_EXTS:
        return "video"
    if ext == ".gif":
        return "gif"
    return "image"


@csrf_exempt
def api_history(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user, err = _require_auth(request)
    if err:
        return err

    output_root = Path(settings.OUTPUT_DIRS).resolve()
    now = timezone.now()
    retention_days = cloud_storage.RETENTION_DAYS
    cutoff = now - timedelta(days=retention_days)
    try:
        req_limit = int(request.GET.get("limit", 36))
    except (TypeError, ValueError):
        req_limit = 36
    req_limit = max(1, min(req_limit, 60))
    try:
        req_offset = max(0, int(request.GET.get("offset", 0)))
    except (TypeError, ValueError):
        req_offset = 0

    # P1 #28: Pure read-only filter by retention window (actual deletion handled by `purge_expired_creations` command)
    base_qs = ConversionJob.objects.filter(owner=user, status="done", deleted_at__isnull=True, created_at__gte=cutoff)
    total_count = base_qs.count()
    trash_count = ConversionJob.objects.filter(owner=user, status="done", deleted_at__isnull=False).count()
    fetch_window = min(req_limit + 16, 80)
    jobs = (
        base_qs.only("job_id", "owner_id", "result_json", "created_at")
        .order_by("-created_at")[req_offset : req_offset + fetch_window]
    )
    items = []
    stale_job_ids = []

    for j in jobs:
        if not j.result_json:
            stale_job_ids.append(j.job_id)
            continue
        try:
            res = json.loads(j.result_json)
        except Exception:
            stale_job_ids.append(j.job_id)
            continue

        filename = res.get("filename", "celora_output")
        media_type = _infer_media_type(filename, res.get("media_type", ""))
        cloud_url = (res.get("cloud_url") or "").strip()
        storage_path = (res.get("storage_path") or "").strip()
        out_rel = res.get("out_rel") or f"{media_type}/{filename}"
        target = (output_root / str(out_rel).lstrip("/")).resolve()

        # P1 #28: Pure read-only GET — skip expired items without mutating storage/DB during GET
        if j.created_at < cutoff:
            continue

        # P0 #2: Prefer fresh private signed Supabase URL when private bucket mode is enabled
        if cloud_url or storage_path:
            fresh_url = cloud_storage.resolve_access_url(storage_path, fallback_url=cloud_url)
        else:
            if not _is_path_within(output_root, target) or not target.is_file():
                stale_job_ids.append(j.job_id)
                continue
            fresh_url = _signed_file_url(request, "output", out_rel, owner_id=user.id)

        remaining_sec = max(0, int((j.created_at + timedelta(days=retention_days) - now).total_seconds()))
        expires_in_days = max(1, (remaining_sec + 86399) // 86400)

        items.append({
            "job_id": j.job_id,
            "style": res.get("style_used", "Celora"),
            "media_type": media_type,
            "output_url": fresh_url,
            "download_url": fresh_url,
            "filename": filename,
            "created_at": j.created_at.strftime("%b %d, %H:%M"),
            "expires_in_days": expires_in_days,
            "is_cloud": bool(cloud_url),
            "is_pro_edit": bool(res.get("is_pro_edit")),
            "prompt": res.get("prompt", ""),
        })
        if len(items) >= req_limit:
            break

    # #2: Pure read-only GET — never delete DB rows synchronously during a
    # GET request. Fix-3 (C1): instead kick the throttled (6h) background
    # retention purge; deletion happens off-request in that thread.
    _maybe_trigger_background_purge()

    next_offset = req_offset + len(items)
    return _cors(JsonResponse({
        "ok": True,
        "items": items,
        "retention_days": retention_days,
        "cloud_enabled": cloud_storage.is_configured(),
        "trash_count": trash_count,
        "pagination": {
            "offset": req_offset,
            "limit": req_limit,
            "total": max(total_count - len(stale_job_ids), len(items)),
            "has_more": next_offset < max(total_count - len(stale_job_ids), 0),
        },
    }))


@csrf_exempt
def api_job_cancel(request, job_id):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user, err = _require_auth(request)
    if err:
        return err
    job = ConversionJob.objects.filter(job_id=job_id, owner=user).first()
    if not job:
        return _cors(JsonResponse({"ok": False, "error": "Job not found."}, status=404))
    if job.status not in ("queued", "running"):
        return _cors(
            JsonResponse(
                {
                    "ok": False,
                    "error": f"Cannot cancel job because it is already '{job.status}'.",
                    "status": job.status,
                },
                status=409,
            )
        )
    updated = ConversionJob.objects.filter(
        job_id=job_id, owner=user, status__in=("queued", "running")
    ).update(
        status="cancelled", stage="Cancelled by user", error="Cancelled by user."
    )
    if not updated:
        job.refresh_from_db()
        return _cors(
            JsonResponse(
                {
                    "ok": False,
                    "error": f"Cannot cancel job because it is already '{job.status}'.",
                    "status": job.status,
                },
                status=409,
            )
        )
    AiUsageEvent.objects.filter(user=user, job_id=job_id, status="reserved").update(
        status="failed", completed_at=timezone.now()
    )
    return _cors(JsonResponse({"ok": True, "status": "cancelled"}))


_LAST_CLEANUP_TS = 0.0


def _cleanup_old_files(max_age_hours: int = 168, force: bool = False) -> None:
    """Delete local media/output files and DB records older than max_age_hours."""
    global _LAST_CLEANUP_TS
    now = time.time()
    if not force and now - _LAST_CLEANUP_TS < 1800:
        return
    _LAST_CLEANUP_TS = now
    cutoff = now - (max_age_hours * 3600)
    media_root = Path(settings.MEDIA_ROOT)
    output_root = Path(settings.OUTPUT_DIRS)

    for root in (media_root, output_root):
        if not root.exists():
            continue
        for p in root.rglob("*"):
            if p.is_file():
                try:
                    if p.stat().st_mtime < cutoff:
                        p.unlink(missing_ok=True)
                except OSError:
                    pass

    # P0 #1: Never wipe 7-day Cloud Gallery ConversionJob rows at 24h!
    # Only prune legacy local-only media records; 7-day ConversionJob retention is handled by purge_expired_cloud_creations().
    for rec in Image_c.objects.all():
        if rec.image and not (media_root / str(rec.image)).is_file():
            rec.delete()
    for rec in Video_c.objects.all():
        if rec.video and not (media_root / str(rec.video)).is_file():
            rec.delete()
    for rec in Gif_c.objects.all():
        if rec.source_file and not (media_root / str(rec.source_file)).is_file():
            rec.delete()


def rate_limited_admin_login(request, *args, **kwargs):
    """Apply brute-force lockout protection to Django /admin/login/."""
    from django.contrib import admin as django_admin

    if request.method == "POST":
        key = f"admin:{_client_ip(request)}"
        ok_lock, lock_msg = _check_rate_limit(key)
        if not ok_lock:
            return HttpResponse(lock_msg, status=429, content_type="text/plain")
        resp = django_admin.site.login(request, *args, **kwargs)
        if request.user.is_authenticated:
            _clear_login_failures(key)
        else:
            _record_login_failure(key)
        return resp
    return django_admin.site.login(request, *args, **kwargs)


@csrf_exempt
def api_app_version(request):
    """Return latest Celora Android APK version and direct download URL from GitHub Releases."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "GET":
        return _cors(JsonResponse({"ok": False, "error": "GET required."}, status=405))

    env_ver = os.getenv("APP_LATEST_VERSION", "").strip()
    env_url = os.getenv("APP_APK_URL", "").strip()
    env_notes = os.getenv("APP_RELEASE_NOTES", "").strip()
    min_ver = os.getenv("APP_MIN_VERSION", "1.0.0").strip()

    if env_ver and env_url:
        return _cors(
            JsonResponse(
                {
                    "ok": True,
                    "latest_version": env_ver.lstrip("vV"),
                    "download_url": env_url,
                    "release_notes": env_notes or "New Celora update available with bug fixes and faster AI rendering.",
                    "min_version": min_ver,
                    "force_update": False,
                }
            )
        )

    now = time.time()
    force_fresh = _is_truthy(request.GET.get("fresh", "0"))
    cached = _APP_VERSION_CACHE.get("data")
    if cached and not force_fresh and (now - _APP_VERSION_CACHE.get("ts", 0.0) < 120):
        return _cors(JsonResponse(cached))

    repo_slug = os.getenv("GITHUB_REPO", "jeshwanth507/celora-studio").strip()
    default_notes = "New Celora release available with latest fixes and improvements."
    fallback_payload = {
        "ok": True,
        "fallback": True,
        "latest_version": "2.0.0",
        "version_name": "2.0.0",
        "download_url": f"https://github.com/{repo_slug}/releases/latest/download/Celora.apk",
        "release_notes": default_notes,
        "min_version": min_ver,
        "force_update": False,
    }

    try:
        import requests as _req

        ua = {"User-Agent": "Celora-Studio-Server"}
        tag = None
        apk_url = None
        notes = ""
        published_at = ""

        # 1. Try GitHub REST API first (gives release notes + exact asset URL)
        gh_headers = {**ua, "Accept": "application/vnd.github+json"}
        gh_tok = os.getenv("GITHUB_TOKEN", "").strip()
        if gh_tok:
            gh_headers["Authorization"] = f"Bearer {gh_tok}"
        try:
            resp = _req.get(
                f"https://api.github.com/repos/{repo_slug}/releases/latest",
                headers=gh_headers,
                timeout=6,
            )
            if resp.ok:
                rel = resp.json()
                tag = str(rel.get("tag_name") or "").strip()
                notes = (rel.get("body") or "").strip()[:600]
                published_at = rel.get("published_at") or ""
                for asset in rel.get("assets") or []:
                    name = str(asset.get("name") or "").lower()
                    if name.endswith(".apk") and asset.get("browser_download_url"):
                        apk_url = asset["browser_download_url"]
                        break
        except Exception:
            pass

        # 2. Rate-limit-free fallback: follow /releases/latest 302 Location header -> /releases/tag/vX.Y.Z
        if not tag:
            for method in (_req.head, _req.get):
                try:
                    redir = method(
                        f"https://github.com/{repo_slug}/releases/latest",
                        headers=ua,
                        allow_redirects=False,
                        timeout=6,
                    )
                    loc = redir.headers.get("Location", "")
                    if "/releases/tag/" in loc:
                        tag = loc.rsplit("/releases/tag/", 1)[-1].split("?")[0].strip()
                        break
                except Exception:
                    continue

        if tag:
            clean_ver = tag.lstrip("vV")
            payload = {
                "ok": True,
                "fallback": False,
                "latest_version": clean_ver,
                "version_name": clean_ver,
                "download_url": apk_url or f"https://github.com/{repo_slug}/releases/download/{tag}/Celora.apk",
                "release_notes": notes or f"Celora v{clean_ver} is ready to download and install.",
                "published_at": published_at,
                "min_version": min_ver,
                "force_update": False,
            }
            _APP_VERSION_CACHE["ts"] = now
            _APP_VERSION_CACHE["data"] = payload
            return _cors(JsonResponse(payload))
    except Exception:
        pass

    return _cors(JsonResponse(fallback_payload))


@csrf_exempt
def api_pro_waitlist(request):
    """POST /api/waitlist - Joins the Celora Pro Web Photo Edit waitlist."""
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "Method not allowed."}, status=405))

    ip = _client_ip(request)
    ok_rl, rl_msg = _check_sliding_rate_limit(f"waitlist:{ip}", 6, 900, "Too many waitlist requests. Please try again later.")
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    try:
        body = json.loads((request.body or b"{}").decode("utf-8"))
    except Exception:
        body = {}

    email = str(body.get("email") or "").strip().lower()
    plan = str(body.get("plan") or "monthly").strip().lower()
    if plan not in ("monthly", "yearly"):
        plan = "monthly"

    if not email or "@" not in email or "." not in email.split("@")[-1] or len(email) > 250:
        return _cors(JsonResponse({"ok": False, "error": "Please enter a valid email address."}, status=400))

    if not MyUser.objects.filter(email__iexact=email).exists():
        return _cors(JsonResponse({
            "ok": False,
            "code": "account_required",
            "error": "No Celora account found for this email. Please create a Celora account first, then request Pro.",
        }, status=404))

    obj, created = ProWaitlist.objects.get_or_create(
        email=email,
        defaults={"plan": plan, "source": "web_photo_edit"},
    )
    if not created and obj.plan != plan:
        obj.plan = plan
        obj.save(update_fields=["plan"])
    if created:
        _audit("waitlist_join", request, email=email, detail=f"Joined Pro waitlist ({plan})")

    return _cors(JsonResponse({
        "ok": True,
        "already_joined": not created,
        "plan": obj.plan,
        "message": (
            "You're already on the Celora Pro waitlist! Meanwhile, enjoy Photo Edit 100% free in the Android app."
            if not created
            else "You're on the Celora Pro waitlist! Meanwhile, unlock Photo Edit 100% free in the Android app."
        ),
    }))


@csrf_exempt
def api_creations_save(request):
    """Save a finished Pro Darkroom edit into My Creations (Supabase Storage + 7-day retention)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"creations_save:{user.id}",
        max_hits=20,
        window_sec=600,
        msg="Too many cloud saves in a short period. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    raw_bytes = None
    ext = ".jpg"
    title = "Pro Darkroom Edit"

    if request.FILES.get("image"):
        up = request.FILES["image"]
        v_err = _validate_upload(up, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
        if v_err:
            return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
        raw_bytes = up.read()
        ext = Path(up.name or "edit.jpg").suffix.lower() or ".jpg"
        title = (request.POST.get("title") or title).strip()[:80]
    else:
        try:
            body = json.loads(request.body.decode("utf-8") or "{}")
        except Exception:
            body = {}
        data_url = (body.get("image_data") or "").strip()
        title = (body.get("title") or title).strip()[:80]
        if not data_url:
            return _cors(JsonResponse({"ok": False, "error": "No image provided."}, status=400))
        if "," in data_url and data_url.startswith("data:image/"):
            header, b64_part = data_url.split(",", 1)
            if "png" in header.lower():
                ext = ".png"
            elif "webp" in header.lower():
                ext = ".webp"
            try:
                raw_bytes = base64.b64decode(b64_part)
            except Exception:
                return _cors(JsonResponse({"ok": False, "error": "Invalid image encoding."}, status=400))
        else:
            return _cors(JsonResponse({"ok": False, "error": "Unsupported image payload."}, status=400))

    if not raw_bytes or len(raw_bytes) > MAX_IMAGE_BYTES:
        return _cors(JsonResponse({"ok": False, "error": "Image size exceeds limit."}, status=400))

    # P0 #9: Sanitize title and decode/re-encode through Pillow to validate image & strip EXIF/GPS metadata
    title = _sanitize_text(title, max_len=80, default="Pro Darkroom Edit")
    try:
        import io
        from PIL import Image, ImageOps
        with Image.open(io.BytesIO(raw_bytes)) as probe:
            probe.verify()
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            if img.width * img.height > 25_000_000:
                return _cors(JsonResponse({"ok": False, "error": "Image dimensions exceed maximum allowed resolution."}, status=400))
            buf = io.BytesIO()
            if ext == ".png":
                if img.mode not in ("RGB", "RGBA", "L", "LA"):
                    img = img.convert("RGBA")
                img.save(buf, format="PNG", optimize=True)
                content_type = "image/png"
            elif ext == ".webp":
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGB")
                img.save(buf, format="WEBP", quality=92)
                content_type = "image/webp"
            else:
                ext = ".jpg"
                if img.mode != "RGB":
                    img = img.convert("RGB")
                img.save(buf, format="JPEG", quality=92, optimize=True)
                content_type = "image/jpeg"
            raw_bytes = buf.getvalue()
    except Exception:
        return _cors(JsonResponse({"ok": False, "error": "Uploaded file is not a valid image."}, status=400))

    job_id = uuid.uuid4().hex[:16]
    filename = f"celora_edit_{job_id}{ext}"
    out_rel = f"image/{filename}"

    storage_path = f"u{user.id}/{job_id}_{filename}"
    cloud_url = cloud_storage.upload_bytes(raw_bytes, storage_path, content_type=content_type)
    final_url = cloud_url

    if not cloud_url:
        local_path = Path(settings.OUTPUT_DIRS) / out_rel
        local_path.parent.mkdir(parents=True, exist_ok=True)
        local_path.write_bytes(raw_bytes)
        final_url = _signed_file_url(request, "output", out_rel, owner_id=user.id)

    payload = {
        "ok": True,
        "media_type": "image",
        "is_pro_edit": True,
        "style_used": title,
        "filename": filename,
        "out_rel": out_rel,
        "cloud_url": cloud_url or "",
        "storage_path": storage_path if cloud_url else "",
        "output_url": final_url,
        "download_url": final_url,
        "expires_at": cloud_storage.retention_expiry().isoformat(),
    }
    ConversionJob.objects.create(
        job_id=job_id,
        owner=user,
        status="done",
        percent=100,
        stage="Saved to My Creations",
        result_json=json.dumps(payload),
    )
    _audit("save_pro_edit", request, user=user, detail=title)
    return _cors(JsonResponse({
        "ok": True,
        "job_id": job_id,
        "output_url": final_url,
        "expires_in_days": cloud_storage.RETENTION_DAYS,
        "is_cloud": bool(cloud_url),
    }))


def _hard_delete_job_files(job, output_root: Path) -> dict:
    """Delete a job's cloud object + exact recorded local outputs.

    Fix-3 (H2): returns {"cloud_ok": bool, "cloud_failed": [path]}. On a
    cloud-delete failure the local files are kept and the caller must keep
    the DB row as the retry record instead of losing track of the object.
    """
    try:
        res = json.loads(job.result_json or "{}")
    except Exception:
        res = {}
    if not isinstance(res, dict):
        res = {}
    storage_path = (res.get("storage_path") or res.get("cloud_storage_path") or "").strip()
    if storage_path:
        try:
            deleted_ok = cloud_storage.delete_object(storage_path)
            if not deleted_ok:
                deleted_ok = cloud_storage.delete_object(storage_path)
        except Exception:
            deleted_ok = False
        if not deleted_ok:
            return {"cloud_ok": False, "cloud_failed": [storage_path]}
    for rel in _recorded_output_relpaths(res):
        target = (output_root / str(rel).lstrip("/")).resolve()
        if _is_path_within(output_root, target):
            try:
                target.unlink(missing_ok=True)
            except OSError:
                pass
    return {"cloud_ok": True, "cloud_failed": []}


@csrf_exempt
def api_creation_delete(request, job_id):
    """Soft-delete a creation to Trash (restorable within 7 days), or permanently delete if permanent=1 or already trashed."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method not in ("DELETE", "POST"):
        return _cors(JsonResponse({"ok": False, "error": "DELETE required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    job = ConversionJob.objects.filter(job_id=job_id, owner=user).first()
    if not job:
        return _cors(JsonResponse({"ok": False, "error": "Creation not found."}, status=404))

    try:
        body = json.loads(request.body.decode("utf-8")) if request.body else {}
    except Exception:
        body = {}
    permanent = _is_truthy(request.GET.get("permanent")) or _is_truthy(body.get("permanent")) or (job.deleted_at is not None)

    if permanent:
        result = _hard_delete_job_files(job, Path(settings.OUTPUT_DIRS).resolve())
        if not result.get("cloud_ok"):
            # H2: keep the row (in Trash) as the retry record.
            if job.deleted_at is None:
                job.deleted_at = timezone.now()
                job.save(update_fields=["deleted_at"])
            _audit("delete_creation_cloud_failed", request, user=user, detail=f"Cloud delete failed for creation {job_id}; kept in Trash for retry")
            return _cors(JsonResponse({
                "ok": False,
                "code": "cloud_delete_incomplete",
                "error": "The cloud file could not be deleted yet, so this item was kept in Trash. Please try again shortly.",
                "deleted": None,
                "permanent": False,
            }, status=502))
        with transaction.atomic():
            job.delete()
        _audit("delete_creation_permanent", request, user=user, detail=f"Permanently deleted creation {job_id} (outcome=success)")
        return _cors(JsonResponse({"ok": True, "deleted": job_id, "permanent": True}))

    with transaction.atomic():
        job.deleted_at = timezone.now()
        job.save(update_fields=["deleted_at"])
    _audit("trash_creation", request, user=user, detail=f"Moved creation {job_id} to Trash (outcome=success)")
    return _cors(JsonResponse({"ok": True, "deleted": job_id, "trashed": True, "restorable": True}))


@csrf_exempt
def api_creations_batch_delete(request):
    """Atomic batch soft-delete (or permanent delete) with strict server-side cap (Data-Loss Controls #05, #08, #11, #18)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method not in ("POST", "DELETE"):
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    try:
        body = json.loads(request.body.decode("utf-8")) if request.body else {}
    except Exception:
        body = {}

    raw_ids = body.get("job_ids") or body.get("ids") or []
    if not isinstance(raw_ids, list) or not raw_ids:
        return _cors(JsonResponse({"ok": False, "error": "No items selected for deletion."}, status=400))

    clean_ids = list(dict.fromkeys(str(x).strip()[:64] for x in raw_ids if str(x).strip()))
    if not clean_ids:
        return _cors(JsonResponse({"ok": False, "error": "No valid item IDs provided."}, status=400))

    # Strict atomic limit: reject oversized batch instead of silently truncating
    if len(clean_ids) > MAX_BATCH_DELETE:
        _audit(
            "batch_delete_rejected",
            request,
            user=user,
            detail=f"Rejected oversized batch delete: {len(clean_ids)} requested (max {MAX_BATCH_DELETE}); nothing deleted",
        )
        return _cors(JsonResponse({
            "ok": False,
            "error": f"Too many items selected ({len(clean_ids)} requested, max {MAX_BATCH_DELETE}). Nothing deleted.",
        }, status=400))

    permanent = _is_truthy(request.GET.get("permanent")) or _is_truthy(body.get("permanent"))
    jobs = list(ConversionJob.objects.filter(job_id__in=clean_ids, owner=user))
    deleted_ids = [j.job_id for j in jobs]
    sample_ids = ",".join(deleted_ids[:8]) + ("..." if len(deleted_ids) > 8 else "")

    failed_ids = []
    if permanent:
        output_root = Path(settings.OUTPUT_DIRS).resolve()
        ok_ids = []
        for job in jobs:
            result = _hard_delete_job_files(job, output_root)
            if result.get("cloud_ok"):
                ok_ids.append(job.job_id)
            else:
                failed_ids.append(job.job_id)
        with transaction.atomic():
            ConversionJob.objects.filter(job_id__in=ok_ids, owner=user).delete()
            if failed_ids:
                # H2: failed items stay as retry records, hidden in Trash.
                ConversionJob.objects.filter(
                    job_id__in=failed_ids, owner=user, deleted_at__isnull=True
                ).update(deleted_at=timezone.now())
        deleted_ids = ok_ids
        if deleted_ids:
            _audit(
                "batch_delete_permanent",
                request,
                user=user,
                detail=f"Permanently deleted {len(deleted_ids)} creation(s) [{sample_ids}] (outcome=success)",
            )
    else:
        now = timezone.now()
        with transaction.atomic():
            ConversionJob.objects.filter(job_id__in=deleted_ids, owner=user).update(deleted_at=now)
        if deleted_ids:
            _audit(
                "batch_trash_creations",
                request,
                user=user,
                detail=f"Moved {len(deleted_ids)} creation(s) to Trash [{sample_ids}] (outcome=success)",
            )

    if failed_ids:
        return _cors(JsonResponse({
            "ok": False,
            "code": "cloud_delete_incomplete",
            "error": "Some cloud files could not be deleted yet, so those items were kept in Trash. Please try again shortly.",
            "deleted_ids": deleted_ids,
            "deleted_count": len(deleted_ids),
            "failed_ids": failed_ids,
            "failed_count": len(failed_ids),
            "trashed": False,
            "restorable": False,
        }, status=502))
    return _cors(JsonResponse({
        "ok": True,
        "deleted_ids": deleted_ids,
        "deleted_count": len(deleted_ids),
        "failed_ids": [],
        "failed_count": 0,
        "trashed": not permanent,
        "restorable": not permanent,
    }))


@csrf_exempt
def api_creations_trash(request):
    """List soft-deleted creations currently in Trash (restorable before 7-day purge)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user, err = _require_auth(request)
    if err:
        return err

    output_root = Path(settings.OUTPUT_DIRS).resolve()
    retention_days = cloud_storage.RETENTION_DAYS
    now = timezone.now()
    jobs = (
        ConversionJob.objects.filter(owner=user, status="done", deleted_at__isnull=False)
        .only("job_id", "owner_id", "result_json", "created_at", "deleted_at")
        .order_by("-deleted_at")[:60]
    )
    items = []
    for j in jobs:
        try:
            res = json.loads(j.result_json or "{}")
        except Exception:
            continue
        filename = res.get("filename", "celora_output")
        media_type = _infer_media_type(filename, res.get("media_type", ""))
        cloud_url = (res.get("cloud_url") or "").strip()
        out_rel = res.get("out_rel") or f"{media_type}/{filename}"
        if cloud_url:
            fresh_url = cloud_url
        else:
            target = (output_root / str(out_rel).lstrip("/")).resolve()
            if not _is_path_within(output_root, target) or not target.is_file():
                continue
            fresh_url = _signed_file_url(request, "output", out_rel, owner_id=user.id)
        remaining_sec = max(0, int((j.created_at + timedelta(days=retention_days) - now).total_seconds()))
        items.append({
            "job_id": j.job_id,
            "style": res.get("style_used", "Celora"),
            "media_type": media_type,
            "output_url": fresh_url,
            "filename": filename,
            "deleted_at": j.deleted_at.strftime("%b %d, %H:%M") if j.deleted_at else "",
            "expires_in_days": max(1, (remaining_sec + 86399) // 86400),
        })
    return _cors(JsonResponse({"ok": True, "items": items, "count": len(items)}))


@csrf_exempt
def api_creation_restore(request, job_id):
    """Restore a soft-deleted creation from Trash back to the active Cloud Gallery."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err

    job = ConversionJob.objects.filter(job_id=job_id, owner=user, deleted_at__isnull=False).first()
    if not job:
        return _cors(JsonResponse({"ok": False, "error": "Item not found in Trash."}, status=404))
    with transaction.atomic():
        job.deleted_at = None
        job.save(update_fields=["deleted_at"])
    _audit("restore_creation", request, user=user, detail=f"Restored creation {job_id} from Trash (outcome=success)")
    return _cors(JsonResponse({"ok": True, "restored": job_id}))


@csrf_exempt
def api_creations_trash_empty(request):
    """Permanently purge all items currently in the user's Trash."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method not in ("POST", "DELETE"):
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err

    trashed = list(ConversionJob.objects.filter(owner=user, deleted_at__isnull=False))
    output_root = Path(settings.OUTPUT_DIRS).resolve()
    ok_ids = []
    failed_ids = []
    for job in trashed:
        result = _hard_delete_job_files(job, output_root)
        (ok_ids if result.get("cloud_ok") else failed_ids).append(job.job_id)
    with transaction.atomic():
        ConversionJob.objects.filter(job_id__in=ok_ids, owner=user).delete()
    if ok_ids:
        _audit("empty_trash", request, user=user, detail=f"Emptied Trash ({len(ok_ids)} creation(s) permanently deleted)")
    if failed_ids:
        # H2: rows for failed cloud deletes remain in Trash for retry.
        _audit("empty_trash_cloud_failed", request, user=user, detail=f"{len(failed_ids)} Trash item(s) kept because cloud deletion failed")
        return _cors(JsonResponse({
            "ok": False,
            "code": "cloud_delete_incomplete",
            "error": "Some cloud files could not be deleted yet, so those items were kept in Trash. Please try again shortly.",
            "purged_count": len(ok_ids),
            "failed_count": len(failed_ids),
            "failed_ids": failed_ids,
        }, status=502))
    return _cors(JsonResponse({"ok": True, "purged_count": len(ok_ids), "failed_count": 0}))

@csrf_exempt
def api_video_generate(request):
    """Strictly Pro-only AI Video Studio (Text-to-Video, Image-to-Video, Video-to-Video)."""
    _cleanup_old_files()
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    if not user.has_active_pro:
        return _cors(JsonResponse({
            "ok": False,
            "error": "pro_required",
            "message": "AI Video Generation is exclusively available for Celora Pro members.",
        }, status=403))

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"pro_video_gen:{user.id}",
        max_hits=5,
        window_sec=900,
        msg="Pro Video rate limit reached (5 per 15 min). Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    limit_err = _check_user_job_limits(user, is_cloud=True, check_daily_ai=False, tz_name=_request_timezone(request))
    if limit_err:
        return limit_err

    mode = (request.POST.get("mode") or "text_to_video").strip().lower()
    if mode not in ("text_to_video", "image_to_video", "video_to_video"):
        return _cors(JsonResponse({"ok": False, "error": "Invalid video mode."}, status=400))

    prompt = (request.POST.get("prompt") or "").strip()[:500]
    aspect_ratio = (request.POST.get("aspect_ratio") or "16:9").strip()
    if aspect_ratio not in ("16:9", "9:16", "1:1"):
        aspect_ratio = "16:9"
    try:
        duration_sec = max(3, min(5, int(request.POST.get("duration") or 4)))
    except ValueError:
        duration_sec = 4
    sync_audio = _is_truthy(request.POST.get("sync_audio", "1"))
    hf_token = _resolve_hf_token(request, user)

    prompt_err = _validate_safe_prompt(prompt)
    if prompt_err:
        _audit("prompt_blocked", request, user=user, detail=f"Blocked {mode} prompt")
        return _cors(JsonResponse({"ok": False, "error": prompt_err}, status=400))

    if mode == "text_to_video" and not prompt:
        return _cors(JsonResponse({"ok": False, "error": "Please enter a prompt to generate a video."}, status=400))

    source_path = None
    if mode == "image_to_video":
        up_img = request.FILES.get("image")
        if not up_img:
            return _cors(JsonResponse({"ok": False, "error": "Please upload a source image to animate."}, status=400))
        v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
        if v_err:
            return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
        rec = Image_c.objects.create(owner=user, image=up_img)
        source_path = Path(settings.MEDIA_ROOT) / str(rec.image)
        img_err = _sanitize_uploaded_image(source_path)
        if img_err:
            source_path.unlink(missing_ok=True)
            rec.delete()
            return _cors(JsonResponse({"ok": False, "error": img_err}, status=400))
    elif mode == "video_to_video":
        up_vid = request.FILES.get("video")
        if not up_vid:
            return _cors(JsonResponse({"ok": False, "error": "Please upload a source video clip."}, status=400))
        v_err = _validate_upload(up_vid, ALLOWED_VIDEO_EXTS, MAX_VIDEO_BYTES, "Video")
        if v_err:
            return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
        rec = Video_c.objects.create(owner=user, video=up_vid)
        source_path = Path(settings.MEDIA_ROOT) / str(rec.video)
        try:
            check_video_duration(source_path, max_seconds=12.0)
        except ValueError as dur_exc:
            source_path.unlink(missing_ok=True)
            rec.delete()
            return _cors(JsonResponse({"ok": False, "error": str(dur_exc)}, status=400))

    job_id = uuid.uuid4().hex[:16]
    usage_event, usage_err = _reserve_ai_usage(user, f"video_generate_{mode}", request=request, job_id=job_id)
    if usage_err:
        return usage_err
    filename = f"celora_{mode}_{job_id}.mp4"
    out_rel = f"video/{filename}"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel
    out_signed = _signed_file_url(request, "output", out_rel, owner_id=user.id)

    ConversionJob.objects.create(
        job_id=job_id,
        owner=user,
        status="running",
        percent=10,
        stage="Queued for Celora Pro Video Studio...",
    )

    mode_labels = {
        "text_to_video": "Text to Video",
        "image_to_video": "Image to Video",
        "video_to_video": "Video to Video",
    }

    def _worker():
        try:
            def _cb(pct, msg):
                if not _is_job_cancelled(job_id):
                    _update_job(job_id, percent=pct, stage=msg)

            ok, msg = video_ai_engine.generate_pro_video(
                mode=mode,
                prompt=prompt,
                output_path=output_path,
                aspect_ratio=aspect_ratio,
                duration_sec=duration_sec,
                sync_audio=sync_audio,
                source_path=source_path,
                hf_token=hf_token,
                progress_cb=_cb,
            )
            if _is_job_cancelled(job_id):
                output_path.unlink(missing_ok=True)
                _finish_ai_usage(usage_event, success=False)
                return
            if not ok or not output_path.is_file():
                _finish_ai_usage(usage_event, success=False)
                _update_job(job_id, status="error", error=msg)
                return

            payload = {
                "ok": True,
                "media_type": "video",
                "out_rel": out_rel,
                "output_url": out_signed,
                "download_url": out_signed,
                "filename": filename,
                "style_used": mode_labels.get(mode, "Pro Video"),
                "prompt": prompt,
                "aspect_ratio": aspect_ratio,
                "duration": duration_sec,
            }
            _audit("pro_video_generate", request, user=user, detail=f"{mode}: {prompt[:80]}")
            _finish_ai_usage(usage_event, success=True)
            _update_job(job_id, status="done", percent=100, stage="Video ready!", result=payload)
        except Exception as exc:
            _finish_ai_usage(usage_event, success=False)
            logger.exception("Pro video generation worker error (job=%s)", job_id)
            _update_job(job_id, status="error", error="Video generation could not complete right now. Please try again shortly.")

    threading.Thread(target=_worker, daemon=True).start()
    return _cors(JsonResponse({"ok": True, "job_id": job_id, "status": "running"}))


@csrf_exempt
def api_submit_feedback(request):
    """Collect user feedback / bug reports from Web & Mobile Popover into Owner Activity."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user = _get_bearer_user(request)
    rl_key = f"feedback:{user.id}" if user else f"feedback_ip:{_client_ip(request)}"
    ok_rl, rl_msg = _check_sliding_rate_limit(
        rl_key,
        max_hits=6,
        window_sec=600,
        msg="Too many feedback submissions. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    try:
        body = json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        body = {}

    message = _sanitize_text(body.get("message") or body.get("note") or "", max_len=1000)
    category = _sanitize_text(body.get("category") or "general", max_len=30).lower() or "general"
    source = _sanitize_text(body.get("source") or "web", max_len=30).lower() or "web"
    if len(message) < 3:
        return _cors(JsonResponse({"ok": False, "error": "Please enter a brief feedback message."}, status=400))

    _audit("user_feedback", request, user=user, detail=f"[{source}/{category}] {message}")
    return _cors(JsonResponse({"ok": True, "message": "Thanks! Your feedback was sent to the Celora team."}))


@csrf_exempt
def api_inpaint_remove(request):
    """Phase 1 Object Remove / Quick Heal via OpenCV Telea/NS Inpainting (Pro-gated)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    if not user.has_active_pro:
        return _cors(JsonResponse({
            "ok": False,
            "error": "pro_required",
            "message": "Object Remove is available for CeloraPRO members.",
        }, status=403))

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"inpaint:{user.id}",
        max_hits=20,
        window_sec=600,
        msg="Too many remove operations in a short period. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    up_img = request.FILES.get("image")
    up_mask = request.FILES.get("mask")
    if not up_img or not up_mask:
        return _cors(JsonResponse({"ok": False, "error": "Both image and mask are required."}, status=400))

    v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
    m_err = _validate_upload(up_mask, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Mask")
    if m_err:
        return _cors(JsonResponse({"ok": False, "error": m_err}, status=400))

    try:
        import base64 as _b64
        import cv2
        import numpy as np

        img_bytes = up_img.read()
        mask_bytes = up_mask.read()
        img_arr = np.frombuffer(img_bytes, dtype=np.uint8)
        mask_arr = np.frombuffer(mask_bytes, dtype=np.uint8)
        img_bgr = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
        mask_gray = cv2.imdecode(mask_arr, cv2.IMREAD_GRAYSCALE)
        if img_bgr is None or mask_gray is None:
            return _cors(JsonResponse({"ok": False, "error": "Invalid image or mask payload."}, status=400))

        h, w = img_bgr.shape[:2]
        if h * w > 25_000_000:
            return _cors(JsonResponse({"ok": False, "error": "Image resolution exceeds 25 MP limit."}, status=400))

        if mask_gray.shape[:2] != (h, w):
            mask_gray = cv2.resize(mask_gray, (w, h), interpolation=cv2.INTER_NEAREST)

        _, mask_bin = cv2.threshold(mask_gray, 25, 255, cv2.THRESH_BINARY)
        if not np.any(mask_bin):
            return _cors(JsonResponse({"ok": False, "error": "Paint over an area to remove first."}, status=400))

        # Slight dilation for cleaner edge blending
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        mask_bin = cv2.dilate(mask_bin, kernel, iterations=1)

        try:
            radius = max(3, min(15, int(request.POST.get("radius") or 7)))
        except ValueError:
            radius = 7
        method = (request.POST.get("method") or "telea").strip().lower()
        mode = (request.POST.get("mode") or "quick").strip().lower()
        prompt_hint = (request.POST.get("prompt") or "").strip()
        if prompt_hint:
            p_err = _validate_safe_prompt(prompt_hint)
            if p_err:
                return _cors(JsonResponse({"ok": False, "error": p_err}, status=400))

        usage_event, usage_err = _reserve_ai_usage(user, "inpaint_remove", request=request)
        if usage_err:
            return usage_err
        from .cartoon_engine import generative_remove_bgr, lama_remove_bgr, seamless_heal_bgr

        if mode == "lama":
            healed, engine_used = lama_remove_bgr(img_bgr, mask_bin)
        elif mode == "ai":
            hf_token = _resolve_hf_token(request, user)
            healed, engine_used = generative_remove_bgr(
                img_bgr, mask_bin, prompt_hint=prompt_hint, hf_token_override=hf_token
            )
        else:
            healed = seamless_heal_bgr(img_bgr, mask_bin, radius=radius, method=method)
            engine_used = "quick"

        ok_enc, enc = cv2.imencode(".jpg", healed, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
        if not ok_enc:
            _finish_ai_usage(usage_event, success=False)
            return _cors(JsonResponse({"ok": False, "error": "Failed to encode healed image."}, status=500))

        b64 = _b64.b64encode(enc.tobytes()).decode("ascii")
        _audit("inpaint_remove", request, user=user, detail=f"Object remove ({w}x{h}, mode={mode}, engine={engine_used})")
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse({
            "ok": True,
            "image_data": f"data:image/jpeg;base64,{b64}",
            "engine_used": engine_used,
        }))
    except Exception:
        if "usage_event" in locals():
            _finish_ai_usage(usage_event, success=False)
        return _cors(JsonResponse({"ok": False, "error": "Object remove failed. Please try a smaller brush area."}, status=500))


@csrf_exempt
def api_auto_mask(request):
    """Phase 2 Smart Auto-Masking (Subject, Sky, Background) returning feathered alpha PNG."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"automask:{user.id}",
        max_hits=30,
        window_sec=600,
        msg="Too many auto-mask requests in a short period. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    up_img = request.FILES.get("image")
    if not up_img:
        return _cors(JsonResponse({"ok": False, "error": "Image is required."}, status=400))

    v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))

    target = (request.POST.get("target") or "subject").strip().lower()
    if target not in ("subject", "sky", "background", "skin", "hair", "clothes"):
        return _cors(JsonResponse({"ok": False, "error": "Target must be subject, sky, background, skin, hair, or clothes."}, status=400))

    try:
        import base64 as _b64
        import cv2
        import numpy as np
        from .cartoon_engine import generate_auto_mask_png

        img_arr = np.frombuffer(up_img.read(), dtype=np.uint8)
        img_bgr = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
        if img_bgr is None:
            return _cors(JsonResponse({"ok": False, "error": "Invalid image payload."}, status=400))

        h, w = img_bgr.shape[:2]
        if h * w > 25_000_000:
            return _cors(JsonResponse({"ok": False, "error": "Image resolution exceeds 25 MP limit."}, status=400))

        usage_event, usage_err = _reserve_ai_usage(user, "auto_mask", request=request)
        if usage_err:
            return usage_err
        png_bytes = generate_auto_mask_png(img_bgr, target=target)
        b64 = _b64.b64encode(png_bytes).decode("ascii")
        _audit("auto_mask", request, user=user, detail=f"Auto-mask ({target}, {w}x{h})")
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse({
            "ok": True,
            "target": target,
            "mask_data": f"data:image/png;base64,{b64}",
        }))
    except Exception as exc:
        if "usage_event" in locals():
            _finish_ai_usage(usage_event, success=False)
        logger.exception("Auto-mask failed")
        return _cors(JsonResponse({"ok": False, "error": "Auto-mask failed. Please try again."}, status=500))


@csrf_exempt
def api_portrait_retouch(request):
    """Phase 3 AI Portrait Retouch (Skin Smooth, Blemish, Glow, Eyes, Smile)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"retouch:{user.id}",
        max_hits=30,
        window_sec=600,
        msg="Too many retouch requests in a short period. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))
    up_img = request.FILES.get("image")
    if not up_img:
        return _cors(JsonResponse({"ok": False, "error": "Image is required."}, status=400))

    v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))

    def _p_int(key, default):
        try:
            return max(0, min(100, int(float(request.POST.get(key, default)))))
        except (TypeError, ValueError):
            return default

    smooth = _p_int("smooth", 35)
    blemish = _p_int("blemish", 25)
    brighten = _p_int("brighten", 15)
    eyes = _p_int("eyes", 25)
    teeth = _p_int("teeth", 15)
    hair = _p_int("hair", 0)
    master = _p_int("master", 100)

    try:
        import base64 as _b64
        import cv2
        import numpy as np
        from .cartoon_engine import retouch_portrait_bgr

        img_arr = np.frombuffer(up_img.read(), dtype=np.uint8)
        img_bgr = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
        if img_bgr is None:
            return _cors(JsonResponse({"ok": False, "error": "Invalid image payload."}, status=400))

        h, w = img_bgr.shape[:2]
        if h * w > 25_000_000:
            return _cors(JsonResponse({"ok": False, "error": "Image resolution exceeds 25 MP limit."}, status=400))

        usage_event, usage_err = _reserve_ai_usage(user, "portrait_retouch", request=request)
        if usage_err:
            return usage_err
        out_bgr, faces_n = retouch_portrait_bgr(
            img_bgr, smooth=smooth, blemish=blemish, brighten=brighten, eyes=eyes, teeth=teeth, hair=hair, master=master
        )
        ok_enc, enc = cv2.imencode(".jpg", out_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
        if not ok_enc:
            _finish_ai_usage(usage_event, success=False)
            return _cors(JsonResponse({"ok": False, "error": "Failed to encode retouched image."}, status=500))

        b64 = _b64.b64encode(enc.tobytes()).decode("ascii")
        _audit("portrait_retouch", request, user=user, detail=f"Portrait retouch ({w}x{h}, faces={faces_n})")
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse({
            "ok": True,
            "image_data": f"data:image/jpeg;base64,{b64}",
            "faces_detected": faces_n,
        }))
    except Exception:
        if "usage_event" in locals():
            _finish_ai_usage(usage_event, success=False)
        logger.exception("Portrait retouch failed")
        return _cors(JsonResponse({"ok": False, "error": "Portrait retouch failed. Please try again."}, status=500))


@csrf_exempt
def api_generative_expand(request):
    """Phase 3 Generative Expand / Outpaint (Pro-gated)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    if not user.has_active_pro:
        return _cors(JsonResponse({
            "ok": False,
            "error": "pro_required",
            "message": "Generative Expand is available for CeloraPRO members.",
        }, status=403))

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"expand:{user.id}",
        max_hits=15,
        window_sec=600,
        msg="Too many expand requests in a short period. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    up_img = request.FILES.get("image")
    if not up_img:
        return _cors(JsonResponse({"ok": False, "error": "Image is required."}, status=400))

    v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))

    aspect = (request.POST.get("aspect") or "16:9").strip().lower()
    if aspect not in ("16:9", "9:16", "4:5", "1:1", "3:2", "custom"):
        aspect = "16:9"
    try:
        pad_pct = max(10, min(40, int(float(request.POST.get("pad_pct") or 22))))
    except (TypeError, ValueError):
        pad_pct = 22
    mode = (request.POST.get("mode") or "ai").strip().lower()
    prompt_hint = (request.POST.get("prompt") or "").strip()
    if prompt_hint:
        p_err = _validate_safe_prompt(prompt_hint)
        if p_err:
            return _cors(JsonResponse({"ok": False, "error": p_err}, status=400))

    try:
        import base64 as _b64
        import cv2
        import numpy as np
        from .cartoon_engine import generative_expand_bgr

        img_arr = np.frombuffer(up_img.read(), dtype=np.uint8)
        img_bgr = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
        if img_bgr is None:
            return _cors(JsonResponse({"ok": False, "error": "Invalid image payload."}, status=400))

        h, w = img_bgr.shape[:2]
        if h * w > 25_000_000:
            return _cors(JsonResponse({"ok": False, "error": "Image resolution exceeds 25 MP limit."}, status=400))

        hf_token = _resolve_hf_token(request, user) if mode == "ai" else None
        usage_event, usage_err = _reserve_ai_usage(user, "generative_expand", request=request)
        if usage_err:
            return usage_err
        out_bgr, engine_used = generative_expand_bgr(
            img_bgr, aspect=aspect, pad_pct=pad_pct, mode=mode, prompt_hint=prompt_hint, hf_token_override=hf_token
        )
        oh, ow = out_bgr.shape[:2]
        ok_enc, enc = cv2.imencode(".jpg", out_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
        if not ok_enc:
            _finish_ai_usage(usage_event, success=False)
            return _cors(JsonResponse({"ok": False, "error": "Failed to encode expanded image."}, status=500))

        b64 = _b64.b64encode(enc.tobytes()).decode("ascii")
        _audit("generative_expand", request, user=user, detail=f"Expand ({w}x{h}->{ow}x{oh}, aspect={aspect}, engine={engine_used})")
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse({
            "ok": True,
            "image_data": f"data:image/jpeg;base64,{b64}",
            "width": ow,
            "height": oh,
            "engine_used": engine_used,
        }))
    except Exception:
        if "usage_event" in locals():
            _finish_ai_usage(usage_event, success=False)
        logger.exception("Generative expand failed")
        return _cors(JsonResponse({"ok": False, "error": "Generative expand failed. Please try again."}, status=500))


@csrf_exempt
def api_upscale(request):
    """Pick #7: AI 2x / 4x Super-Resolution Upscale & Low-Light Denoise (Pro-gated)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    if not user.has_active_pro:
        return _cors(JsonResponse({
            "ok": False,
            "error": "pro_required",
            "message": "AI Upscale 2x/4x is available for CeloraPRO members.",
        }, status=403))

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"upscale:{user.id}",
        max_hits=20,
        window_sec=600,
        msg="Too many upscale requests in a short period. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    up_img = request.FILES.get("image")
    if not up_img:
        return _cors(JsonResponse({"ok": False, "error": "Image is required."}, status=400))

    v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))

    def _p_int(key, default, lo, hi):
        try:
            return max(lo, min(hi, int(float(request.POST.get(key, default)))))
        except (TypeError, ValueError):
            return default

    scale = 4 if _p_int("scale", 2, 2, 4) >= 4 else 2
    sharpen = _p_int("sharpen", 35, 0, 100)
    denoise = _p_int("denoise", 20, 0, 100)

    try:
        import base64 as _b64
        import cv2
        import numpy as np
        from .cartoon_engine import upscale_and_denoise_bgr

        img_arr = np.frombuffer(up_img.read(), dtype=np.uint8)
        img_bgr = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
        if img_bgr is None:
            return _cors(JsonResponse({"ok": False, "error": "Invalid image payload."}, status=400))

        h, w = img_bgr.shape[:2]
        if h * w > 25_000_000:
            return _cors(JsonResponse({"ok": False, "error": "Image resolution exceeds 25 MP limit."}, status=400))

        usage_event, usage_err = _reserve_ai_usage(user, "upscale", request=request)
        if usage_err:
            return usage_err
        out_bgr = upscale_and_denoise_bgr(img_bgr, scale=scale, sharpen=sharpen, denoise=denoise)
        del img_bgr, img_arr
        import gc as _gc; _gc.collect()
        oh, ow = out_bgr.shape[:2]
        ok_enc, enc = cv2.imencode(".jpg", out_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
        if not ok_enc:
            _finish_ai_usage(usage_event, success=False)
            return _cors(JsonResponse({"ok": False, "error": "Failed to encode upscaled image."}, status=500))

        b64 = _b64.b64encode(enc.tobytes()).decode("ascii")
        _audit("upscale", request, user=user, detail=f"Upscale {scale}x ({w}x{h}->{ow}x{oh})")
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse({
            "ok": True,
            "image_data": f"data:image/jpeg;base64,{b64}",
            "width": ow,
            "height": oh,
            "scale": scale,
        }))
    except Exception:
        if "usage_event" in locals():
            _finish_ai_usage(usage_event, success=False)
        logger.exception("Upscale failed")
        return _cors(JsonResponse({"ok": False, "error": "Upscale failed. Please try again."}, status=500))


@csrf_exempt
def api_bg_remove(request):
    """Pick #8: One-Tap Background Remove & DSLR Bokeh Studio."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    user, err = _require_auth(request)
    if err:
        return err

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"bgremove:{user.id}",
        max_hits=25,
        window_sec=600,
        msg="Too many background studio requests in a short period. Please wait a few minutes.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))
    up_img = request.FILES.get("image")
    if not up_img:
        return _cors(JsonResponse({"ok": False, "error": "Image is required."}, status=400))

    v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))

    bg_mode = (request.POST.get("bg_mode") or "bokeh").strip().lower()
    if bg_mode not in ("transparent", "bokeh", "white", "obsidian", "gradient"):
        bg_mode = "bokeh"
    try:
        blur_strength = max(5, min(65, int(float(request.POST.get("blur_strength") or 28))))
    except (TypeError, ValueError):
        blur_strength = 28

    try:
        import base64 as _b64
        import cv2
        import numpy as np
        from .cartoon_engine import background_studio_bgr

        img_arr = np.frombuffer(up_img.read(), dtype=np.uint8)
        img_bgr = cv2.imdecode(img_arr, cv2.IMREAD_COLOR)
        if img_bgr is None:
            return _cors(JsonResponse({"ok": False, "error": "Invalid image payload."}, status=400))

        h, w = img_bgr.shape[:2]
        if h * w > 25_000_000:
            return _cors(JsonResponse({"ok": False, "error": "Image resolution exceeds 25 MP limit."}, status=400))

        usage_event, usage_err = _reserve_ai_usage(user, "background_studio", request=request)
        if usage_err:
            return usage_err
        raw_bytes, mime = background_studio_bgr(img_bgr, bg_mode=bg_mode, blur_strength=blur_strength)
        b64 = _b64.b64encode(raw_bytes).decode("ascii")
        _audit("bg_studio", request, user=user, detail=f"Background studio ({bg_mode}, {w}x{h})")
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse({
            "ok": True,
            "bg_mode": bg_mode,
            "mime": mime,
            "image_data": f"data:{mime};base64,{b64}",
        }))
    except Exception:
        if "usage_event" in locals():
            _finish_ai_usage(usage_event, success=False)
        logger.exception("Background studio failed")
        return _cors(JsonResponse({"ok": False, "error": "Background studio failed. Please try again."}, status=500))


REFERRAL_REWARD_DAYS = 3


def _grant_pro_days(user: MyUser, days: int, granted_by: str = "referral") -> None:
    now = timezone.now()
    base = user.pro_expires_at if (user.pro_expires_at and user.pro_expires_at > now) else now
    user.is_pro = True
    user.pro_expires_at = base + timedelta(days=days)
    if not user.pro_granted_at:
        user.pro_granted_at = now
    user.pro_granted_by = granted_by[:255]
    user.save(update_fields=["is_pro", "pro_expires_at", "pro_granted_at", "pro_granted_by"])


def _apply_referral_reward(user: MyUser, raw_code: str):
    """P0 #10: Atomic referral redemption with row-level locking to prevent race/double-redeem."""
    from django.db.models import F

    code = re.sub(r"[^A-Z0-9]", "", str(raw_code or "").strip().upper())[:16]
    if not code:
        return False, "Please enter a valid referral code."
    if user.ensure_referral_code() == code:
        return False, "You cannot redeem your own referral code."

    with transaction.atomic():
        locked_user = MyUser.objects.select_for_update().filter(pk=user.pk, is_active=True).first()
        if not locked_user:
            return False, "Account not found."
        if locked_user.referred_by_id:
            return False, "You have already redeemed a referral code."
        referrer = MyUser.objects.select_for_update().filter(referral_code=code, is_active=True).first()
        if not referrer or referrer.pk == locked_user.pk:
            return False, "Referral code not found. Double-check and try again."

        _grant_pro_days(locked_user, REFERRAL_REWARD_DAYS, granted_by=f"referral:{referrer.referral_code}")
        _grant_pro_days(referrer, REFERRAL_REWARD_DAYS, granted_by=f"invite:{locked_user.email}")
        locked_user.referred_by = referrer
        locked_user.save(update_fields=["referred_by"])
        MyUser.objects.filter(pk=referrer.pk).update(referral_count=F("referral_count") + 1)

    user.refresh_from_db()
    return True, f"Unlocked +{REFERRAL_REWARD_DAYS} days of Celora PRO for you and your friend!"


@csrf_exempt
def api_referral_status(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user = _get_bearer_user(request)
    if not user:
        return _cors(JsonResponse({"ok": False, "error": "Sign in required."}, status=401))
    code = user.ensure_referral_code()
    return _cors(JsonResponse({
        "ok": True,
        "referral_code": code,
        "referral_count": int(user.referral_count or 0),
        "referred_by_used": bool(user.referred_by_id),
        "reward_days": REFERRAL_REWARD_DAYS,
        "invite_url": f"https://celorastudio.qd.je/?ref={code}",
    }))


@csrf_exempt
def api_referral_redeem(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user = _get_bearer_user(request)
    if not user:
        return _cors(JsonResponse({"ok": False, "error": "Sign in required."}, status=401))
    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"ref_redeem:{user.id}:{_client_ip(request)}",
        max_hits=5,
        window_sec=3600,
        msg="Too many referral attempts. Please try again later.",
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))
    try:
        body = json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST
    code = str(body.get("code") or body.get("referral_code") or "").strip()
    ok, msg = _apply_referral_reward(user, code)
    if not ok:
        return _cors(JsonResponse({"ok": False, "error": msg}, status=400))
    _audit("referral_redeem", request, user=user, detail=f"Redeemed referral code {code}")
    return _cors(JsonResponse({"ok": True, "message": msg, "user": _user_auth_payload(user)}))


_LAST_GLOBAL_PURGE_TS = 0.0
_GLOBAL_PURGE_INTERVAL_S = 6 * 3600
_PURGE_LOCK = threading.Lock()
_PURGE_RUNNING = False
_LAST_PURGE_ATTEMPT_TS = 0.0
_LAST_PURGE_SUCCESS_TS = 0.0
_LAST_PURGE_DELETED = 0
_LAST_PURGE_FAILED = 0


def get_retention_purge_status() -> dict:
    """Last-purge visibility for /health (Fix-3 C1). Per-process state:
    on Render's single free-tier web process this is the process that
    also runs the background purge thread."""
    def _iso(ts):
        if not ts:
            return None
        from datetime import datetime, timezone as _dt_tz
        return datetime.fromtimestamp(ts, tz=_dt_tz.utc).isoformat()
    now = time.time()
    return {
        "interval_hours": _GLOBAL_PURGE_INTERVAL_S // 3600,
        "running": _PURGE_RUNNING,
        "last_attempt_at": _iso(_LAST_PURGE_ATTEMPT_TS),
        "last_success_at": _iso(_LAST_PURGE_SUCCESS_TS),
        "last_deleted_count": _LAST_PURGE_DELETED,
        "last_failed_count": _LAST_PURGE_FAILED,
        # Stale = no successful purge within two intervals of process
        # life / last success, so an operator can spot a broken trigger.
        "stale": bool(_LAST_PURGE_SUCCESS_TS and (now - _LAST_PURGE_SUCCESS_TS) > 2 * _GLOBAL_PURGE_INTERVAL_S),
    }


def purge_expired_cloud_creations(days: int = None) -> int:
    """Purge all ConversionJobs older than retention_days, including Supabase Storage objects.

    Fix-3 (H2): a job whose cloud object cannot be deleted keeps its DB
    row (and local file) as the retry record for the next purge run,
    instead of being dropped while the cloud object is orphaned.
    """
    global _LAST_PURGE_ATTEMPT_TS, _LAST_PURGE_SUCCESS_TS
    global _LAST_PURGE_DELETED, _LAST_PURGE_FAILED
    _LAST_PURGE_ATTEMPT_TS = time.time()
    retention_days = int(days if days is not None else cloud_storage.RETENTION_DAYS)
    cutoff = timezone.now() - timedelta(days=retention_days)
    output_root = Path(settings.OUTPUT_DIRS)
    expired = ConversionJob.objects.filter(Q(created_at__lt=cutoff) | Q(deleted_at__lt=cutoff))
    ids_to_delete = []
    failed_count = 0
    for job in expired:
        res = {}
        if job.result_json:
            try:
                parsed = json.loads(job.result_json)
                res = parsed if isinstance(parsed, dict) else {}
            except Exception:
                res = {}
        cloud_path = res.get("cloud_storage_path") or res.get("storage_path") or ""
        if cloud_path:
            try:
                deleted_ok = cloud_storage.delete_object(cloud_path)
                if not deleted_ok:
                    deleted_ok = cloud_storage.delete_object(cloud_path)
            except Exception:
                deleted_ok = False
            if not deleted_ok:
                failed_count += 1
                continue
        for rel in _recorded_output_relpaths(res):
            _safe_unlink_under(output_root, rel)
        ids_to_delete.append(job.job_id)
    deleted_count = 0
    if ids_to_delete:
        deleted_count = ConversionJob.objects.filter(job_id__in=ids_to_delete).delete()[0]
    _LAST_PURGE_SUCCESS_TS = time.time()
    _LAST_PURGE_DELETED = deleted_count
    _LAST_PURGE_FAILED = failed_count
    if failed_count:
        logger.warning(
            "Retention purge kept %s job(s) for retry (cloud delete failed); deleted %s",
            failed_count, deleted_count,
        )
    return deleted_count


def _maybe_trigger_background_purge() -> bool:
    """Run a non-blocking global 7-day purge at most once every 6 hours.

    Fix-3 (C1): this was defined but never called, so the 7-day retention
    promise relied on a manual management command. It is now wired into
    history reads, job-status polls, job completion and /health — all
    through this single throttled, lock-guarded gate (no Render cron is
    assumed on the free tier). Returns True if a purge thread was started.
    """
    global _LAST_GLOBAL_PURGE_TS, _PURGE_RUNNING
    if os.getenv("CELORA_BACKGROUND_PURGE", "1").strip().lower() in ("0", "false", "no", "off"):
        return False
    if getattr(settings, "CELORA_DISABLE_BACKGROUND_PURGE", False):
        return False
    now = time.time()
    with _PURGE_LOCK:
        if _PURGE_RUNNING or now - _LAST_GLOBAL_PURGE_TS < _GLOBAL_PURGE_INTERVAL_S:
            return False
        _LAST_GLOBAL_PURGE_TS = now
        _PURGE_RUNNING = True

    def _safe_purge():
        global _PURGE_RUNNING
        from django.db import close_old_connections
        try:
            purge_expired_cloud_creations()
        except Exception as exc:
            logger.debug("Background 7-day purge skipped: %s", exc)
        finally:
            with _PURGE_LOCK:
                _PURGE_RUNNING = False
            close_old_connections()

    try:
        threading.Thread(target=_safe_purge, daemon=True, name="celora-retention-purge").start()
    except Exception:
        with _PURGE_LOCK:
            _PURGE_RUNNING = False
        return False
    return True

def download_android_apk(request):
    """Server-side 302 redirect to the latest Celora Android APK release."""
    from django.http import HttpResponseRedirect
    resp = api_app_version(request)
    repo_slug = os.getenv("GITHUB_REPO", "jeshwanth507/celora-studio").strip()
    target = f"https://github.com/{repo_slug}/releases/latest/download/Celora.apk"
    try:
        payload = json.loads(resp.content.decode("utf-8"))
        if payload.get("download_url"):
            target = payload["download_url"]
    except Exception:
        pass
    return HttpResponseRedirect(target)


# =============================================================================
# BATCH 4: Cloud-Synced Workspace (#41), Account Centre (#42), Expiring Share Links (#48)
# =============================================================================

@csrf_exempt
def api_workspace_sync(request):
    """#41: GET/PUT cloud-synced custom darkroom presets, favorite styles, and preferences."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user, err = _require_auth(request)
    if err:
        return err

    sync_obj, _ = UserWorkspaceSync.objects.get_or_create(user=user)
    if request.method == "GET":
        try:
            presets = json.loads(sync_obj.custom_presets_json or "[]")
        except Exception:
            presets = []
        try:
            favs = json.loads(sync_obj.favorite_styles_json or "[]")
        except Exception:
            favs = []
        try:
            prefs = json.loads(sync_obj.preferences_json or "{}")
        except Exception:
            prefs = {}
        return _cors(JsonResponse({
            "ok": True,
            "custom_presets": presets if isinstance(presets, list) else [],
            "favorite_styles": favs if isinstance(favs, list) else [],
            "preferences": prefs if isinstance(prefs, dict) else {},
            "updated_at": sync_obj.updated_at.isoformat() if sync_obj.updated_at else None,
        }))

    if request.method not in ("PUT", "POST"):
        return _cors(JsonResponse({"ok": False, "error": "GET or PUT required."}, status=405))

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"ws_sync:{user.id}", max_hits=60, window_sec=600, msg="Too many sync updates. Please slow down."
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    if len(request.body or b"") > 128 * 1024:
        return _cors(JsonResponse({"ok": False, "error": "Workspace sync payload exceeds 128 KB limit."}, status=400))

    try:
        body = json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        return _cors(JsonResponse({"ok": False, "error": "Invalid JSON body."}, status=400))

    update_fields = ["updated_at"]
    if "custom_presets" in body:
        presets = body["custom_presets"]
        if not isinstance(presets, list) or len(presets) > 50:
            return _cors(JsonResponse({"ok": False, "error": "custom_presets must be a list of at most 50 presets."}, status=400))
        sync_obj.custom_presets_json = json.dumps(presets, ensure_ascii=False)
        update_fields.append("custom_presets_json")
    if "favorite_styles" in body:
        favs = body["favorite_styles"]
        if not isinstance(favs, list) or len(favs) > 100:
            return _cors(JsonResponse({"ok": False, "error": "favorite_styles must be a list of at most 100 items."}, status=400))
        sync_obj.favorite_styles_json = json.dumps([str(x)[:64] for x in favs], ensure_ascii=False)
        update_fields.append("favorite_styles_json")
    if "preferences" in body:
        prefs = body["preferences"]
        if not isinstance(prefs, dict):
            return _cors(JsonResponse({"ok": False, "error": "preferences must be a JSON object."}, status=400))
        sync_obj.preferences_json = json.dumps(prefs, ensure_ascii=False)
        update_fields.append("preferences_json")

    sync_obj.save(update_fields=update_fields)
    return _cors(JsonResponse({
        "ok": True,
        "updated_at": sync_obj.updated_at.isoformat() if sync_obj.updated_at else None,
    }))


@csrf_exempt
def api_account_profile(request):
    """#42: Update user display name and city cleanly."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method not in ("POST", "PUT"):
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err
    try:
        body = json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        body = request.POST
    update_fields = []
    if "fullname" in body:
        user.fullname = _sanitize_text(body.get("fullname", ""), max_len=80, default=user.fullname)
        update_fields.append("fullname")
    if "city" in body:
        user.city = _sanitize_text(body.get("city", ""), max_len=80, default="")
        update_fields.append("city")
    if update_fields:
        user.save(update_fields=update_fields)
        _audit("profile_updated", request, user=user, detail=", ".join(update_fields))
    return _cors(JsonResponse({"ok": True, "user": _user_auth_payload(user)}))


@csrf_exempt
def api_account_sessions(request):
    """#42: List all active signed-in devices for the authenticated user."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "GET":
        return _cors(JsonResponse({"ok": False, "error": "GET required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err
    auth_hdr = request.META.get("HTTP_AUTHORIZATION", "")
    curr_hash = _hash_token(auth_hdr.split(" ", 1)[1].strip()) if auth_hdr.startswith("Bearer ") else ""
    now = timezone.now()
    tokens = MobileAuthToken.objects.filter(user=user, expires_at__gt=now).order_by("-created_at")
    devices = [
        {
            "id": t.id,
            "device_name": t.device_name or "Celora Device",
            "created_at": t.created_at.isoformat() if t.created_at else None,
            "expires_at": t.expires_at.isoformat() if t.expires_at else None,
            "is_current": bool(curr_hash and t.token_hash == curr_hash),
        }
        for t in tokens
    ]
    return _cors(JsonResponse({"ok": True, "sessions": devices, "count": len(devices)}))


@csrf_exempt
def api_account_sessions_revoke_all(request):
    """#42: Revoke all other signed-in devices (keeping current Bearer session active)."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err
    auth_hdr = request.META.get("HTTP_AUTHORIZATION", "")
    curr_hash = _hash_token(auth_hdr.split(" ", 1)[1].strip()) if auth_hdr.startswith("Bearer ") else ""
    qs = MobileAuthToken.objects.filter(user=user)
    if curr_hash:
        qs = qs.exclude(token_hash=curr_hash)
    revoked_count = qs.delete()[0]
    _audit("sessions_revoked_other", request, user=user, detail=f"Revoked {revoked_count} other device session(s)")
    return _cors(JsonResponse({"ok": True, "revoked_count": revoked_count}))


@csrf_exempt
def api_creation_share_create(request, job_id):
    """#48: Create an expiring share link for one of the user's creations."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err

    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"share_create:{user.id}", max_hits=30, window_sec=3600, msg="Too many share links created. Please wait."
    )
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))

    job = ConversionJob.objects.filter(job_id=job_id, owner=user, status="done", deleted_at__isnull=True).first()
    if not job:
        return _cors(JsonResponse({"ok": False, "error": "Creation not found."}, status=404))

    try:
        body = json.loads(request.body.decode("utf-8") or "{}") if request.body else {}
    except Exception:
        body = {}

    try:
        hours = int(body.get("expires_hours", 72))
    except (TypeError, ValueError):
        hours = 72
    hours = max(1, min(hours, 168))  # 1 hour to 7 days
    allow_download = _is_truthy(body.get("allow_download", True))

    token = secrets.token_urlsafe(16)
    expires_at = timezone.now() + timedelta(hours=hours)
    link = CreationShareLink.objects.create(
        token=token,
        owner=user,
        job=job,
        allow_download=allow_download,
        expires_at=expires_at,
    )
    canonical = (os.getenv("CANONICAL_BASE_URL") or "https://celorastudio.qd.je").rstrip("/")
    share_url = f"{canonical}/s/{link.token}"
    _audit("creation_shared", request, user=user, detail=f"job={job_id} expires_h={hours}")
    return _cors(JsonResponse({
        "ok": True,
        "token": link.token,
        "share_url": share_url,
        "allow_download": link.allow_download,
        "expires_at": link.expires_at.isoformat(),
    }))


@csrf_exempt
def api_creation_share_revoke(request, token):
    """#48: Instantly revoke a share link owned by the authenticated user."""
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method not in ("DELETE", "POST"):
        return _cors(JsonResponse({"ok": False, "error": "DELETE or POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err
    link = CreationShareLink.objects.filter(token=token, owner=user).first()
    if not link:
        return _cors(JsonResponse({"ok": False, "error": "Share link not found."}, status=404))
    link.revoked_at = timezone.now()
    link.save(update_fields=["revoked_at"])
    return _cors(JsonResponse({"ok": True, "revoked": True}))


def public_share_page(request, token):
    """#48: Public expiring creation share page with OG social preview tags & optional download."""
    from django.db.models import F
    from django.shortcuts import render

    link = CreationShareLink.objects.select_related("job", "owner").filter(token=token).first()
    if not link or not link.is_active or link.job.deleted_at is not None:
        return render(request, "main/share_creation.html", {"expired": True}, status=410)

    CreationShareLink.objects.filter(pk=link.pk).update(views_count=F("views_count") + 1)

    try:
        res = json.loads(link.job.result_json or "{}")
    except Exception:
        res = {}

    filename = res.get("filename", "celora_creation.jpg")
    media_type = _infer_media_type(filename, res.get("media_type", ""))
    storage_path = (res.get("storage_path") or res.get("cloud_storage_path") or "").strip()
    cloud_url = (res.get("cloud_url") or "").strip()
    out_rel = res.get("out_rel") or f"{media_type}/{filename}"

    if cloud_url or storage_path:
        media_url = cloud_storage.resolve_access_url(storage_path, fallback_url=cloud_url, expires_in=3600)
    else:
        media_url = _signed_file_url(request, "output", out_rel, owner_id=link.owner_id)

    ctx = {
        "expired": False,
        "style_used": res.get("style_used") or "Celora Studio Creation",
        "media_type": media_type,
        "media_url": media_url,
        "filename": filename,
        "allow_download": link.allow_download,
        "expires_at": link.expires_at,
        "views_count": link.views_count + 1,
    }
    return render(request, "main/share_creation.html", ctx)


# =============================================================================
# Batch N: enhance/restore + portrait depth/relight
# =============================================================================

def _api_batch_n(request, kind, rate_key, max_hits, param_defaults, runner_name):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    user, err = _require_auth(request)
    if err:
        return err
    ok_rl, rl_msg = _check_sliding_rate_limit(
        f"{rate_key}:{user.id}", max_hits=max_hits, window_sec=600,
        msg="Too many requests in a short period. Please wait a few minutes.")
    if not ok_rl:
        return _cors(JsonResponse({"ok": False, "error": rl_msg}, status=429))
    up_img = request.FILES.get("image")
    if not up_img:
        return _cors(JsonResponse({"ok": False, "error": "Image is required."}, status=400))
    v_err = _validate_upload(up_img, ALLOWED_IMAGE_EXTS, MAX_IMAGE_BYTES, "Image")
    if v_err:
        return _cors(JsonResponse({"ok": False, "error": v_err}, status=400))
    params = {}
    for key, default in param_defaults.items():
        try:
            params[key] = max(0, min(100, int(float(request.POST.get(key, default)))))
        except (TypeError, ValueError):
            params[key] = default
    usage_event = None
    try:
        import base64 as _b64
        import cv2
        import numpy as np
        from . import cartoon_engine as _ce
        img_bgr = cv2.imdecode(np.frombuffer(up_img.read(), dtype=np.uint8), cv2.IMREAD_COLOR)
        if img_bgr is None:
            return _cors(JsonResponse({"ok": False, "error": "Invalid image payload."}, status=400))
        h, w = img_bgr.shape[:2]
        if h * w > 25_000_000:
            return _cors(JsonResponse({"ok": False, "error": "Image resolution exceeds 25 MP limit."}, status=400))
        usage_event, usage_err = _reserve_ai_usage(user, kind, request=request)
        if usage_err:
            return usage_err
        out_bgr, engine_used = getattr(_ce, runner_name)(img_bgr, **params)
        ok_enc, enc = cv2.imencode(".jpg", out_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
        if not ok_enc:
            _finish_ai_usage(usage_event, success=False)
            return _cors(JsonResponse({"ok": False, "error": "Failed to encode image."}, status=500))
        _audit(kind, request, user=user, detail=f"{kind} ({w}x{h}, engine={engine_used})")
        _finish_ai_usage(usage_event, success=True)
        return _cors(JsonResponse({
            "ok": True,
            "image_data": f"data:image/jpeg;base64,{_b64.b64encode(enc.tobytes()).decode('ascii')}",
            "width": int(out_bgr.shape[1]), "height": int(out_bgr.shape[0]),
            "engine_used": engine_used,
        }))
    except Exception:
        if usage_event is not None:
            _finish_ai_usage(usage_event, success=False)
        logger.exception("%s failed", kind)
        return _cors(JsonResponse({"ok": False, "error": "Processing failed. Please try again."}, status=500))


@csrf_exempt
def api_enhance_photo(request):
    """Batch N enhance: denoise/dehaze/sharpen/detail, face/bg strength, restore/colourise."""
    return _api_batch_n(request, "enhance_photo", "enhance", 30,
        {"denoise": 20, "dehaze": 20, "sharpen": 30, "detail": 25,
         "face_strength": 60, "bg_strength": 60, "restore": 0, "colourise": 0},
        "enhance_photo_bgr")


@csrf_exempt
def api_portrait_depth(request):
    """Batch N portrait depth blur + relight + background grade."""
    return _api_batch_n(request, "portrait_depth", "depth", 30,
        {"blur": 45, "relight": 25, "bg_grade": 20, "focus_x": 50, "focus_y": 42},
        "portrait_depth_bgr")
