import hashlib
import secrets
import threading
from datetime import timedelta
from django.utils import timezone
import os
import requests as _http
from userapp.models import EmailOTP, MobileAuthToken

import uuid
from pathlib import Path

from django.conf import settings
from django.contrib import messages
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.decorators import login_required
from django.contrib.auth.hashers import check_password
from django.core.mail import send_mail
from django.db import IntegrityError
import time
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from userapp.cartoon_engine import (
    cartoonize_gif_or_video_to_gif,
    cartoonize_image,
    cartoonize_video,
    get_available_styles,
)
from userapp.models import Gif_c, Image_c, MyUser, Profile, Video_c


def _is_truthy(val) -> bool:
    return str(val).strip().lower() in ("true", "1", "on", "yes")


def user_login(request):
    if request.user.is_authenticated:
        return redirect("base")
    if request.method == "POST":
        email = request.POST.get("email", "").strip()
        password = request.POST.get("password", "")
        user = authenticate(request, email=email, password=password)
        if user is not None:
            login(request, user)
            messages.success(request, "Welcome back to Cartoonify Studio.")
            return redirect("base")
        messages.error(request, "Invalid email or password.")
        return redirect("user_login")
    return render(request, "main/main-userlogin.html")


def user_register(request):
    if request.user.is_authenticated:
        return redirect("base")
    if request.method == "POST":
        try:
            fullname = request.POST.get("fullname", "").strip()
            email = request.POST.get("email", "").strip()
            contact = request.POST.get("contact", "").strip()
            city = request.POST.get("city", "").strip()
            password = request.POST.get("password", "")
            pic = request.FILES.get("pic")

            user = MyUser.objects.create_user(email=email, password=password)
            user.fullname = fullname
            user.contact = contact
            user.city = city
            if pic:
                user.image = pic
            user.save()
            Profile.objects.create(user=user, forget_token=str(uuid.uuid4()))
            messages.success(request, "Account created! You can now sign in.")
            return redirect("user_login")
        except IntegrityError:
            messages.warning(request, "An account with this email already exists.")
            return redirect("user_register")
    return render(request, "main/main-user-register.html")


def forget_password(request):
    if request.method == "POST":
        email = request.POST.get("email", "").strip()
        try:
            user = MyUser.objects.get(email=email)
            profile, _ = Profile.objects.get_or_create(
                user=user, defaults={"forget_token": str(uuid.uuid4())}
            )
            reset_url = request.build_absolute_uri(
                f"/reset-password/{profile.forget_token}/"
            )
            send_mail(
                "Cartoonify Studio — Password Reset",
                f"Reset your password using this link: {reset_url}",
                settings.EMAIL_HOST_USER or "noreply@cartoonify.local",
                [user.email],
                fail_silently=False,
            )
            messages.info(
                request,
                "Password reset link sent (check your inbox or server terminal in dev mode).",
            )
        except MyUser.DoesNotExist:
            messages.warning(request, "No account found with that email address.")
    return render(request, "main/main-forgot-password.html")


def reset_password(request, id):
    if request.method == "POST":
        password = request.POST.get("password", "")
        profile = get_object_or_404(Profile, forget_token=id)
        user = profile.user
        user.set_password(password)
        user.save()
        profile.forget_token = str(uuid.uuid4())
        profile.save()
        messages.success(request, "Password updated. Please sign in.")
        return redirect("user_login")
    return render(request, "main/main-reset-password.html")


def log_out(request):
    logout(request)
    messages.info(request, "You have been signed out.")
    return redirect("user_login")


@login_required(login_url="user_login")
def base(request):
    styles = get_available_styles(include_cloud=True)
    context = {
        "styles": styles,
        "onnx_count": sum(1 for s in styles if s["type"] == "onnx"),
        "image_count": Image_c.objects.count(),
        "video_count": Video_c.objects.count(),
        "gif_count": Gif_c.objects.count(),
    }
    return render(request, "user/user-base.html", context)


@login_required(login_url="user_login")
def myprofile(request):
    user = request.user
    if request.method == "POST":
        user.fullname = request.POST.get("fullname", user.fullname).strip()
        user.contact = request.POST.get("contact", user.contact).strip()
        user.city = request.POST.get("city", user.city).strip()
        if "pic" in request.FILES:
            user.image = request.FILES["pic"]
        user.save()
        messages.success(request, "Profile updated successfully.")
        return redirect("myprofile")
    return render(request, "user/user-myprofile.html", {"user": user})


@login_required(login_url="user_login")
def change_password(request):
    user = request.user
    if request.method == "POST":
        old_password = request.POST.get("old_password", "")
        new_password1 = request.POST.get("new_password1", "")
        new_password2 = request.POST.get("new_password2", "")
        if not check_password(old_password, user.password):
            messages.warning(request, "Current password is incorrect.")
        elif new_password1 != new_password2:
            messages.warning(request, "New passwords do not match.")
        elif len(new_password1) < 6:
            messages.warning(request, "New password must be at least 6 characters.")
        else:
            user.set_password(new_password1)
            user.save()
            update_session_auth_hash(request, user)
            messages.success(request, "Password updated successfully.")
            return redirect("myprofile")
    return render(request, "user/user-change-password.html")


@login_required(login_url="user_login")
def image_convert(request):
    styles = get_available_styles(include_cloud=True)
    if request.method == "POST":
        uploaded = request.FILES.get("image")
        if not uploaded:
            messages.warning(request, "Please upload an image to cartoonize.")
            return redirect("image_convert")

        fil = request.POST.get("filter") or styles[0]["id"]
        auto = "1" if _is_truthy(request.POST.get("autobrightness")) else "0"
        denoise = "1" if _is_truthy(request.POST.get("denoise")) else "0"
        upscale = "1" if _is_truthy(request.POST.get("upscale")) else "0"

        record = Image_c.objects.create(image=uploaded)
        return redirect(
            f"/image-result/{record.id}/{fil}/{auto}?denoise={denoise}&upscale={upscale}"
        )
    return render(request, "user/user-image-convert.html", {"styles": styles})


@login_required(login_url="user_login")
def image_result(request, id, fil, auto):
    img = get_object_or_404(Image_c, pk=id)
    auto_brightness = _is_truthy(auto)
    denoise = _is_truthy(request.GET.get("denoise", "0"))
    upscale = _is_truthy(request.GET.get("upscale", "0"))

    input_path = Path(settings.MEDIA_ROOT) / str(img.image)
    out_rel = f"image/{Path(str(img.image)).stem}_{fil}.png"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel

    try:
        stats = cartoonize_image(
            input_path=input_path,
            output_path=output_path,
            style_id=fil,
            auto_brightness=auto_brightness,
            denoise=denoise,
            upscale=upscale,
        )
    except Exception as exc:
        messages.error(request, f"Image conversion failed: {exc}")
        return redirect("image_convert")

    context = {
        "img": img,
        "image_r": f"{settings.OUTPUT_URL}{out_rel}",
        "style_used": fil,
        "styles": get_available_styles(include_cloud=True),
        "auto_brightness": auto_brightness,
        "denoise": denoise,
        "upscale": upscale,
        "stats": stats,
    }
    return render(request, "user/user-image-result.html", context)


@login_required(login_url="user_login")
def video_convert(request):
    styles = get_available_styles(include_cloud=False)
    if request.method == "POST":
        uploaded = request.FILES.get("video")
        if not uploaded:
            messages.warning(request, "Please upload a video to cartoonize.")
            return redirect("video_convert")

        fil = request.POST.get("filter") or styles[0]["id"]
        denoise = "1" if _is_truthy(request.POST.get("denoise")) else "0"
        audio = "1" if _is_truthy(request.POST.get("preserve_audio", "1")) else "0"
        make_gif = "1" if _is_truthy(request.POST.get("export_gif", "0")) else "0"

        record = Video_c.objects.create(video=uploaded)
        return redirect(
            f"/video-result/{record.video_id}/{fil}?denoise={denoise}&audio={audio}&gif={make_gif}"
        )
    return render(request, "user/user-video-convert.html", {"styles": styles})


@login_required(login_url="user_login")
def video_result(request, id, fil):
    vid = get_object_or_404(Video_c, video_id=id)
    denoise = _is_truthy(request.GET.get("denoise", "0"))
    preserve_audio = _is_truthy(request.GET.get("audio", "1"))
    export_gif = _is_truthy(request.GET.get("gif", "0"))

    input_path = Path(settings.MEDIA_ROOT) / str(vid.video)
    stem = Path(str(vid.video)).stem
    out_rel = f"video/{stem}_{fil}.mp4"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel

    gif_rel = f"gif/{stem}_{fil}.gif" if export_gif else None
    gif_path = Path(settings.OUTPUT_DIRS) / gif_rel if gif_rel else None

    try:
        stats = cartoonize_video(
            input_path=input_path,
            output_path=output_path,
            style_id=fil,
            denoise=denoise,
            preserve_audio=preserve_audio,
            also_gif_path=gif_path,
        )
    except Exception as exc:
        messages.error(request, f"Video conversion failed: {exc}")
        return redirect("video_convert")

    context = {
        "vid": vid,
        "converted": f"{settings.OUTPUT_URL}{out_rel}",
        "gif_url": f"{settings.OUTPUT_URL}{gif_rel}" if gif_rel and gif_path.exists() else None,
        "style_used": fil,
        "denoise": denoise,
        "stats": stats,
    }
    return render(request, "user/user-video-result.html", context)


@login_required(login_url="user_login")
def gif_convert(request):
    styles = get_available_styles(include_cloud=False)
    if request.method == "POST":
        uploaded = request.FILES.get("media_file")
        if not uploaded:
            messages.warning(request, "Please upload a GIF or short video clip.")
            return redirect("gif_convert")

        fil = request.POST.get("filter") or styles[0]["id"]
        denoise = "1" if _is_truthy(request.POST.get("denoise")) else "0"
        fps = request.POST.get("fps", "10")
        width = request.POST.get("max_width", "480")

        record = Gif_c.objects.create(source_file=uploaded)
        return redirect(
            f"/gif-result/{record.gif_id}/{fil}?denoise={denoise}&fps={fps}&w={width}"
        )
    return render(request, "user/user-gif-convert.html", {"styles": styles})


@login_required(login_url="user_login")
def gif_result(request, id, fil):
    rec = get_object_or_404(Gif_c, gif_id=id)
    denoise = _is_truthy(request.GET.get("denoise", "0"))
    target_fps = max(4, min(20, int(request.GET.get("fps", "10"))))
    max_width = max(240, min(720, int(request.GET.get("w", "480"))))

    input_path = Path(settings.MEDIA_ROOT) / str(rec.source_file)
    out_rel = f"gif/{Path(str(rec.source_file)).stem}_{fil}.gif"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel

    try:
        stats = cartoonize_gif_or_video_to_gif(
            input_path=input_path,
            output_gif_path=output_path,
            style_id=fil,
            denoise=denoise,
            target_fps=target_fps,
            max_width=max_width,
        )
    except Exception as exc:
        messages.error(request, f"GIF conversion failed: {exc}")
        return redirect("gif_convert")

    context = {
        "rec": rec,
        "gif_url": f"{settings.OUTPUT_URL}{out_rel}",
        "style_used": fil,
        "denoise": denoise,
        "stats": stats,
    }
    return render(request, "user/user-gif-result.html", context)


# ===========================================================================
# Secure Mobile + Web JSON APIs (Hashed Bearer Auth, Rate Limiting, Live Progress)
# ===========================================================================

_LOGIN_ATTEMPTS = {}   # key -> (fail_count, lock_until_epoch)
_JOBS = {}             # job_id -> {status, percent, stage, result, error, created_at}
_JOBS_LOCK = threading.Lock()


def _cors(response: JsonResponse) -> JsonResponse:
    response["Access-Control-Allow-Origin"] = "*"
    response["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-CSRFToken, X-HF-Token, X-Mobile-App"
    return response


def _abs_url(request, rel_url: str) -> str:
    if rel_url.startswith("http://") or rel_url.startswith("https://"):
        return rel_url
    return request.build_absolute_uri(rel_url)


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
        .filter(token_hash=_hash_token(raw), expires_at__gt=timezone.now())
        .first()
    )
    return tok.user if tok else None


def _require_mobile_auth(request):
    """Returns (user, error_response). Allows web session OR Bearer token."""
    user = _get_bearer_user(request)
    if user is None:
        return None, _cors(
            JsonResponse({"ok": False, "error": "Authentication required. Please sign in."}, status=401)
        )
    return user, None


def _client_ip(request) -> str:
    fwd = request.META.get("HTTP_X_FORWARDED_FOR", "")
    return fwd.split(",")[0].strip() if fwd else request.META.get("REMOTE_ADDR", "unknown")


def _check_rate_limit(key: str):
    now = time.time()
    count, lock_until = _LOGIN_ATTEMPTS.get(key, (0, 0.0))
    if lock_until > now:
        wait_min = max(1, int((lock_until - now) // 60) + 1)
        return False, f"Too many failed attempts. Try again in {wait_min} min."
    return True, None


def _record_login_failure(key: str):
    now = time.time()
    count, lock_until = _LOGIN_ATTEMPTS.get(key, (0, 0.0))
    if lock_until <= now and count >= 5:
        count = 0
    count += 1
    new_lock = now + 900 if count >= 5 else 0.0
    _LOGIN_ATTEMPTS[key] = (count, new_lock)


def _clear_login_failures(key: str):
    _LOGIN_ATTEMPTS.pop(key, None)


def _validate_strong_password(pw: str):
    if len(pw) < 8:
        return "Password must be at least 8 characters."
    if not any(c.isupper() for c in pw) or not any(c.islower() for c in pw) or not any(c.isdigit() for c in pw):
        return "Password must include uppercase, lowercase, and a number."
    return None


def _issue_token(user: MyUser, device_name: str = "Mobile Device") -> str:
    raw = secrets.token_urlsafe(48)
    MobileAuthToken.objects.create(
        user=user,
        token_hash=_hash_token(raw),
        device_name=device_name[:120],
        expires_at=timezone.now() + timedelta(days=30),
    )
    return raw




def _send_otp_email(to_email: str, code: str) -> bool:
    """Send 6-digit OTP via Resend API, Brevo API, or Django SMTP/Console fallback."""
    subject = "Your Celora Verification Code"
    html_body = (
        f"<div style='font-family:sans-serif;background:#05070a;color:#f3f6f4;padding:28px;border-radius:12px;'>"
        f"<h2 style='margin:0 0 10px;color:#ff5a3c;'>Celora Studio</h2>"
        f"<p style='color:#9aa6a0;'>Enter this 6-digit code to verify your email (valid for 10 minutes):</p>"
        f"<div style='font-size:32px;font-weight:700;letter-spacing:8px;margin:18px 0;color:#ffffff;'>{code}</div>"
        f"<p style='font-size:12px;color:#687575;'>If you didn't request this code, you can safely ignore this email.</p>"
        f"</div>"
    )
    resend_key = os.getenv("RESEND_API_KEY", "").strip()
    if resend_key:
        from_addr = os.getenv("EMAIL_FROM", "Celora Studio <onboarding@resend.dev>")
        r = _http.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
            json={"from": from_addr, "to": [to_email], "subject": subject, "html": html_body},
            timeout=15,
        )
        return r.status_code in (200, 201)

    brevo_key = os.getenv("BREVO_API_KEY", "").strip()
    if brevo_key:
        from_email = os.getenv("EMAIL_FROM", "noreply@celora.studio")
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
        return r.status_code in (200, 201, 202)

    send_mail(
        subject,
        f"Your Celora verification code is: {code} (valid for 10 minutes).",
        settings.EMAIL_HOST_USER or "noreply@celora.local",
        [to_email],
        fail_silently=False,
    )
    return True


@csrf_exempt
def api_auth_send_otp(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    import json as _json
    try:
        body = _json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST

    email = str(body.get("email", "")).strip().lower()
    if not email or "@" not in email:
        return _cors(JsonResponse({"ok": False, "error": "Please enter a valid email address."}, status=400))
    if MyUser.objects.filter(email=email).exists():
        return _cors(JsonResponse({"ok": False, "error": "An account with this email already exists."}, status=409))

    code = f"{secrets.randbelow(900000) + 100000}"
    EmailOTP.objects.filter(email=email).delete()
    EmailOTP.objects.create(
        email=email,
        code_hash=_hash_token(f"{email}:{code}"),
        expires_at=timezone.now() + timedelta(minutes=10),
    )
    try:
        _send_otp_email(email, code)
    except Exception as exc:
        return _cors(JsonResponse({"ok": False, "error": f"Could not send OTP email: {exc}"}, status=500))

    return _cors(JsonResponse({"ok": True, "message": "6-digit verification code sent to your email."}))


@csrf_exempt
def api_auth_register(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    import json as _json
    try:
        body = _json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST

    fullname = str(body.get("fullname", "")).strip()
    email = str(body.get("email", "")).strip().lower()
    password = str(body.get("password", ""))
    device = str(body.get("device_name", "Mobile App")).strip()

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
        if otp_rec.code_hash != _hash_token(f"{email}:{otp_code}"):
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

    token = _issue_token(user, device)
    return _cors(
        JsonResponse(
            {
                "ok": True,
                "token": token,
                "user": {"email": user.email, "fullname": user.fullname},
            }
        )
    )


@csrf_exempt
def api_auth_login(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    import json as _json
    try:
        body = _json.loads(request.body.decode("utf-8")) if request.content_type == "application/json" else request.POST
    except Exception:
        body = request.POST

    email = str(body.get("email", "")).strip().lower()
    password = str(body.get("password", ""))
    device = str(body.get("device_name", "Mobile App")).strip()

    rl_key = f"{_client_ip(request)}:{email}"
    allowed, err_msg = _check_rate_limit(rl_key)
    if not allowed:
        return _cors(JsonResponse({"ok": False, "error": err_msg}, status=429))

    user = authenticate(request, email=email, password=password)
    if user is None:
        _record_login_failure(rl_key)
        return _cors(JsonResponse({"ok": False, "error": "Invalid email or password."}, status=401))

    _clear_login_failures(rl_key)
    token = _issue_token(user, device)
    return _cors(
        JsonResponse(
            {
                "ok": True,
                "token": token,
                "user": {"email": user.email, "fullname": user.fullname},
            }
        )
    )


@csrf_exempt
def api_auth_me(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    user, err = _require_mobile_auth(request)
    if err:
        return err
    return _cors(
        JsonResponse(
            {
                "ok": True,
                "user": {"email": user.email, "fullname": user.fullname},
            }
        )
    )


@csrf_exempt
def api_auth_logout(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    auth_hdr = request.headers.get("Authorization", "")
    if auth_hdr.startswith("Bearer "):
        raw = auth_hdr[7:].strip()
        if raw:
            MobileAuthToken.objects.filter(token_hash=_hash_token(raw)).delete()
    return _cors(JsonResponse({"ok": True}))


def _set_job(job_id: str, **kwargs):
    with _JOBS_LOCK:
        cur = _JOBS.get(job_id, {"status": "running", "percent": 0, "stage": "Starting...", "created_at": time.time()})
        cur.update(kwargs)
        _JOBS[job_id] = cur
        # Cleanup old jobs (> 20 min)
        cutoff = time.time() - 1200
        for k in [k for k, v in _JOBS.items() if v.get("created_at", 0) < cutoff]:
            _JOBS.pop(k, None)


@csrf_exempt
def api_job_status(request, job_id):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
    if not job:
        return _cors(JsonResponse({"ok": False, "error": "Job not found."}, status=404))
    return _cors(JsonResponse({"ok": True, **job}))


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


@csrf_exempt
def api_image_convert(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))

    # Require auth when called from mobile (Authorization header present or strict mode)
    if request.headers.get("X-Mobile-App") == "1":
        _, err = _require_mobile_auth(request)
        if err:
            return err

    styles = get_available_styles(include_cloud=True)
    fil = request.POST.get("filter") or (styles[0]["id"] if styles else "opencv_comic")
    auto_brightness = _is_truthy(request.POST.get("autobrightness", "0"))
    denoise = _is_truthy(request.POST.get("denoise", "0"))
    upscale = _is_truthy(request.POST.get("upscale", "0"))
    use_async = _is_truthy(request.POST.get("async", "0"))
    hf_override = (request.headers.get("X-HF-Token, X-Mobile-App") or request.POST.get("hf_token") or "").strip() or None

    image_id = request.POST.get("image_id", "").strip()
    uploaded = request.FILES.get("image")

    if uploaded:
        record = Image_c.objects.create(image=uploaded)
    elif image_id.isdigit():
        record = get_object_or_404(Image_c, pk=int(image_id))
    else:
        return _cors(JsonResponse({"ok": False, "error": "Please upload an image first."}, status=400))

    input_path = Path(settings.MEDIA_ROOT) / str(record.image)
    out_rel = f"image/{Path(str(record.image)).stem}_{fil}.png"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel
    orig_abs = _abs_url(request, f"{settings.MEDIA_URL}{record.image}")
    out_base = _abs_url(request, f"{settings.OUTPUT_URL}{out_rel}")
    fname = f"{Path(str(record.image)).stem}_{fil}.png"

    def _run(job_id=None):
        if job_id:
            _set_job(job_id, status="running", percent=32, stage="CIELAB Denoising & Pre-processing..." if denoise else "Preparing artwork...")
        if job_id and str(fil).startswith("cloud_"):
            _set_job(job_id, percent=52, stage="Running FLUX.1-Kontext-Dev on Cloud ZeroGPU...")
        elif job_id:
            _set_job(job_id, percent=55, stage="Running local ONNX / OpenCV engine...")

        stats = cartoonize_image(
            input_path=input_path,
            output_path=output_path,
            style_id=fil,
            auto_brightness=auto_brightness,
            denoise=denoise,
            upscale=upscale,
            hf_token_override=hf_override,
        )
        ts = int(time.time() * 1000)
        payload = {
            "ok": True,
            "id": record.id,
            "original_url": orig_abs,
            "output_url": f"{out_base}?t={ts}",
            "download_url": out_base,
            "filename": fname,
            "style_used": fil,
            "stats": stats,
        }
        if job_id:
            _set_job(job_id, status="done", percent=100, stage="Complete!", result=payload)
        return payload

    if use_async:
        job_id = uuid.uuid4().hex[:12]
        _set_job(job_id, status="running", percent=20, stage="Upload received...")

        def _worker():
            try:
                _run(job_id)
            except Exception as exc:
                _set_job(job_id, status="error", percent=100, stage="Failed", error=str(exc))

        threading.Thread(target=_worker, daemon=True).start()
        return _cors(JsonResponse({"ok": True, "job_id": job_id}))

    try:
        return _cors(JsonResponse(_run(None)))
    except Exception as exc:
        return _cors(JsonResponse({"ok": False, "error": str(exc)}, status=500))


@csrf_exempt
def api_video_convert(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    if request.headers.get("X-Mobile-App") == "1":
        _, err = _require_mobile_auth(request)
        if err:
            return err

    styles = get_available_styles(include_cloud=False)
    uploaded = request.FILES.get("video")
    if not uploaded:
        return _cors(JsonResponse({"ok": False, "error": "Please upload a video file first."}, status=400))

    fil = request.POST.get("filter") or (styles[0]["id"] if styles else "opencv_comic")
    denoise = _is_truthy(request.POST.get("denoise", "0"))
    preserve_audio = _is_truthy(request.POST.get("preserve_audio", "1"))
    export_gif = _is_truthy(request.POST.get("export_gif", "0"))
    use_async = _is_truthy(request.POST.get("async", "0"))

    record = Video_c.objects.create(video=uploaded)
    input_path = Path(settings.MEDIA_ROOT) / str(record.video)
    stem = Path(str(record.video)).stem
    out_rel = f"video/{stem}_{fil}.mp4"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel
    gif_rel = f"gif/{stem}_{fil}.gif" if export_gif else None
    gif_path = Path(settings.OUTPUT_DIRS) / gif_rel if gif_rel else None

    out_base = _abs_url(request, f"{settings.OUTPUT_URL}{out_rel}")
    gif_base = _abs_url(request, f"{settings.OUTPUT_URL}{gif_rel}") if gif_rel else None

    def _run(job_id=None):
        if job_id:
            _set_job(job_id, status="running", percent=35, stage="Stylizing video frames (ONNX / OpenCV)...")
        stats = cartoonize_video(
            input_path=input_path,
            output_path=output_path,
            style_id=fil,
            denoise=denoise,
            preserve_audio=preserve_audio,
            also_gif_path=gif_path,
        )
        if job_id:
            _set_job(job_id, percent=92, stage="Finalizing FFmpeg audio mux...")
        ts = int(time.time() * 1000)
        payload = {
            "ok": True,
            "id": record.video_id,
            "output_url": f"{out_base}?t={ts}",
            "download_url": out_base,
            "filename": f"{stem}_{fil}.mp4",
            "gif_url": f"{gif_base}?t={ts}" if gif_base and gif_path and gif_path.exists() else None,
            "style_used": fil,
            "stats": stats,
        }
        if job_id:
            _set_job(job_id, status="done", percent=100, stage="Video complete!", result=payload)
        return payload

    if use_async:
        job_id = uuid.uuid4().hex[:12]
        _set_job(job_id, status="running", percent=22, stage="Video uploaded...")

        def _worker():
            try:
                _run(job_id)
            except Exception as exc:
                _set_job(job_id, status="error", percent=100, stage="Failed", error=str(exc))

        threading.Thread(target=_worker, daemon=True).start()
        return _cors(JsonResponse({"ok": True, "job_id": job_id}))

    try:
        return _cors(JsonResponse(_run(None)))
    except Exception as exc:
        return _cors(JsonResponse({"ok": False, "error": str(exc)}, status=500))


@csrf_exempt
def api_gif_convert(request):
    if request.method == "OPTIONS":
        return _cors(JsonResponse({"ok": True}))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    if request.headers.get("X-Mobile-App") == "1":
        _, err = _require_mobile_auth(request)
        if err:
            return err

    styles = get_available_styles(include_cloud=False)
    uploaded = request.FILES.get("media_file")
    if not uploaded:
        return _cors(JsonResponse({"ok": False, "error": "Please upload a GIF or short clip first."}, status=400))

    fil = request.POST.get("filter") or (styles[0]["id"] if styles else "opencv_comic")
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

    record = Gif_c.objects.create(source_file=uploaded)
    input_path = Path(settings.MEDIA_ROOT) / str(record.source_file)
    stem = Path(str(record.source_file)).stem
    out_rel = f"gif/{stem}_{fil}.gif"
    output_path = Path(settings.OUTPUT_DIRS) / out_rel
    out_base = _abs_url(request, f"{settings.OUTPUT_URL}{out_rel}")

    def _run(job_id=None):
        if job_id:
            _set_job(job_id, status="running", percent=45, stage="Stylizing frames & encoding GIF loop...")
        stats = cartoonize_gif_or_video_to_gif(
            input_path=input_path,
            output_gif_path=output_path,
            style_id=fil,
            denoise=denoise,
            target_fps=target_fps,
            max_width=max_width,
        )
        ts = int(time.time() * 1000)
        payload = {
            "ok": True,
            "id": record.gif_id,
            "output_url": f"{out_base}?t={ts}",
            "download_url": out_base,
            "filename": f"{stem}_{fil}.gif",
            "style_used": fil,
            "stats": stats,
        }
        if job_id:
            _set_job(job_id, status="done", percent=100, stage="GIF complete!", result=payload)
        return payload

    if use_async:
        job_id = uuid.uuid4().hex[:12]
        _set_job(job_id, status="running", percent=22, stage="Clip uploaded...")

        def _worker():
            try:
                _run(job_id)
            except Exception as exc:
                _set_job(job_id, status="error", percent=100, stage="Failed", error=str(exc))

        threading.Thread(target=_worker, daemon=True).start()
        return _cors(JsonResponse({"ok": True, "job_id": job_id}))

    try:
        return _cors(JsonResponse(_run(None)))
    except Exception as exc:
        return _cors(JsonResponse({"ok": False, "error": str(exc)}, status=500))
