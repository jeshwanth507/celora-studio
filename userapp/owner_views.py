"""
Celora Owner Command Center — Strictly Private Super-Admin Telemetry,
Audit Logging, Pro Permission Management, Creations Inspector & CSV Export.

Security contract:
- Every /api/owner/* endpoint requires an active `is_admin=True` user
  (and matches `OWNER_EMAIL` env var if configured).
- Any unauthenticated or non-admin request receives HTTP 404 (not 401/403)
  so the surface is completely invisible to regular users and scanners.
"""

import csv
from datetime import timedelta
import io
import json
import os
from pathlib import Path

from django.conf import settings
from django.db.models import Count, Q
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from userapp.models import (
    ConversionJob,
    MobileAuthToken,
    MyUser,
    ProWaitlist,
    UserActivityLog,
)
from userapp.views import (
    _client_ip,
    _cors,
    _get_bearer_user,
    _infer_media_type,
    _is_path_within,
    _signed_file_url,
)


def is_owner_user(user) -> bool:
    if not user or not getattr(user, "is_active", False) or not getattr(user, "is_admin", False):
        return False
    if getattr(user, "is_banned", False):
        return False
    email = (getattr(user, "email", "") or "").strip().lower()
    if not email:
        return False
    owner_email = os.getenv("OWNER_EMAIL", "").strip().lower()
    if owner_email and email != owner_email:
        return False
    return True


def _require_owner(request):
    user = _get_bearer_user(request)
    if not is_owner_user(user):
        return None, _cors(JsonResponse({"ok": False, "error": "Not found."}, status=404))
    return user, None


def log_activity(event_type: str, request=None, user=None, email: str = "", device_name: str = "", detail: str = "") -> None:
    """Safely record an audit log entry without ever crashing the caller."""
    try:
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


def _csv_safe(val) -> str:
    s = "" if val is None else str(val)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def owner_dashboard_page(request):
    """Render the private Owner Command Dashboard (strict 404 for anonymous & non-owner visitors)."""
    owner = _get_bearer_user(request)
    if not is_owner_user(owner):
        raise Http404("Not found.")
    owner_path = "/" + getattr(settings, "OWNER_DASHBOARD_PATH", "celora-command/").lstrip("/")
    resp = render(
        request,
        "owner/dashboard.html",
        {
            "owner_path": owner_path,
        },
    )
    resp["Cache-Control"] = "no-store, private"
    return resp


_OVERVIEW_CACHE = {"ts": 0.0, "payload": None}


@csrf_exempt
def api_owner_overview(request):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    # P1 #37: Serve cached overview for 12s unless ?fresh=1 is requested (prevents polling storms)
    import sys as _sys
    import time as _time
    if (
        not settings.DEBUG
        and "test" not in _sys.argv
        and not request.GET.get("fresh")
        and _OVERVIEW_CACHE["payload"] is not None
        and (_time.time() - _OVERVIEW_CACHE["ts"]) < 12.0
    ):
        return _cors(JsonResponse(_OVERVIEW_CACHE["payload"]))

    now = timezone.now()
    since_24h = now - timedelta(hours=24)
    since_7d = now - timedelta(days=7)

    # P1 #37: Aggregate user, activity, and job KPIs in 3 queries instead of 12 separate COUNT(*) calls
    user_agg = MyUser.objects.aggregate(
        total=Count("id"),
        active_pro=Count(
            "id",
            filter=Q(is_admin=True) | (Q(is_pro=True) & (Q(pro_expires_at__isnull=True) | Q(pro_expires_at__gt=now))),
        ),
        banned=Count("id", filter=Q(is_active=False)),
    )
    total_users = user_agg["total"] or 0
    active_pro_users = user_agg["active_pro"] or 0
    banned_users = user_agg["banned"] or 0
    active_sessions = MobileAuthToken.objects.filter(expires_at__gt=now).count()
    waitlist_count = ProWaitlist.objects.count()

    log_agg = UserActivityLog.objects.aggregate(
        logins_24h=Count("id", filter=Q(event_type="login_success", created_at__gte=since_24h)),
        logins_7d=Count("id", filter=Q(event_type="login_success", created_at__gte=since_7d)),
        failed_24h=Count("id", filter=Q(event_type="login_failed", created_at__gte=since_24h)),
    )
    logins_24h = log_agg["logins_24h"] or 0
    logins_7d = log_agg["logins_7d"] or 0
    failed_logins_24h = log_agg["failed_24h"] or 0

    job_agg = ConversionJob.objects.aggregate(
        total=Count("job_id"),
        last_24h=Count("job_id", filter=Q(created_at__gte=since_24h)),
        running=Count("job_id", filter=Q(status__in=("queued", "running"), created_at__gte=now - timedelta(minutes=15))),
        failed_24h=Count("job_id", filter=Q(status="error", created_at__gte=since_24h)),
    )
    total_conversions = job_agg["total"] or 0
    conversions_24h = job_agg["last_24h"] or 0
    running_jobs = job_agg["running"] or 0
    failed_jobs_24h = job_agg["failed_24h"] or 0

    # Style & mode breakdown from recent jobs + conversion logs
    style_counts = {}
    mode_counts = {"image": 0, "video": 0, "gif": 0}
    for j in ConversionJob.objects.filter(status="done").order_by("-created_at")[:300]:
        if not j.result_json:
            continue
        try:
            res = json.loads(j.result_json)
        except Exception:
            continue
        st = res.get("style_used") or "Other"
        mt = _infer_media_type(res.get("filename", ""), res.get("media_type", ""))
        style_counts[st] = style_counts.get(st, 0) + 1
        if mt in mode_counts:
            mode_counts[mt] += 1

    # Also fold in UserActivityLog conversion counts if jobs were pruned after 24h
    for row in (
        UserActivityLog.objects.filter(event_type__in=("convert_image", "convert_video", "convert_gif"))
        .values("event_type")
        .annotate(c=Count("id"))
    ):
        m = row["event_type"].replace("convert_", "")
        if m in mode_counts and row["c"] > mode_counts[m]:
            mode_counts[m] = row["c"]

    _STYLE_LABELS = {
        "cloud_ghibli": "Pastoral Watercolor",
        "cloud_pixar": "3D Cinema",
        "cloud_shinkai": "Celestial Anime",
        "cloud_comic": "Graphic Novel",
        "hayao": "Sunlit Meadow",
        "shinkai": "Twilight Sky",
        "paprika": "Vivid Dream",
        "portrait": "Portrait Sketch",
        "anime": "Anime Classic",
        "sketch": "Ink Linework",
        "cartoon": "Flat Cel",
    }
    clean_style_counts = {}
    for k, v in style_counts.items():
        label = _STYLE_LABELS.get(str(k).strip().lower(), str(k))
        clean_style_counts[label] = clean_style_counts.get(label, 0) + v

    top_styles = sorted(clean_style_counts.items(), key=lambda x: -x[1])[:8]
    max_style = top_styles[0][1] if top_styles else 1

    # 24-hour hourly pulse (logins + conversions)
    hourly_pulse = []
    hour_floor = now.replace(minute=0, second=0, microsecond=0)
    for h_off in range(23, -1, -1):
        hs = hour_floor - timedelta(hours=h_off)
        he = hs + timedelta(hours=1)
        h_logins = UserActivityLog.objects.filter(
            event_type="login_success", created_at__gte=hs, created_at__lt=he
        ).count()
        h_conv = UserActivityLog.objects.filter(
            event_type__in=("convert_image", "convert_video", "convert_gif"),
            created_at__gte=hs,
            created_at__lt=he,
        ).count()
        hourly_pulse.append({
            "hour": hs.strftime("%H:00"),
            "logins": h_logins,
            "conversions": h_conv,
        })

    jobs_done_24h = ConversionJob.objects.filter(status="done", created_at__gte=since_24h).count()
    total_finished_24h = jobs_done_24h + failed_jobs_24h
    job_success_rate_pct = round((jobs_done_24h / total_finished_24h) * 100) if total_finished_24h else 100
    pro_rate_pct = round((active_pro_users / total_users) * 100) if total_users else 0
    referral_signups = MyUser.objects.filter(referred_by__isnull=False).count() if hasattr(MyUser, "referred_by") else 0
    cloud_synced_creations = ConversionJob.objects.filter(status="done", result_json__icontains='"cloud_url": "http').count()

    # 7-day trend
    daily = []
    for offset in range(6, -1, -1):
        day_start = (now - timedelta(days=offset)).replace(hour=0, minute=0, second=0, microsecond=0)
        day_end = day_start + timedelta(days=1)
        daily.append({
            "day": day_start.strftime("%b %d"),
            "logins": UserActivityLog.objects.filter(event_type="login_success", created_at__gte=day_start, created_at__lt=day_end).count(),
            "conversions": UserActivityLog.objects.filter(
                event_type__in=("convert_image", "convert_video", "convert_gif"),
                created_at__gte=day_start,
                created_at__lt=day_end,
            ).count(),
            "signups": UserActivityLog.objects.filter(event_type="register", created_at__gte=day_start, created_at__lt=day_end).count(),
        })

    recent_alerts = [
        {
            "email": a.email,
            "event_type": a.event_type,
            "ip": a.ip_address,
            "detail": a.detail,
            "at": a.created_at.strftime("%b %d, %H:%M UTC"),
        }
        for a in UserActivityLog.objects.filter(event_type__in=("login_failed", "user_banned", "sessions_revoked"))[:10]
    ]

    resp_payload = {
        "ok": True,
        "owner": {"email": owner.email, "fullname": owner.fullname},
        "kpis": {
            "total_users": total_users,
            "active_pro_users": active_pro_users,
            "banned_users": banned_users,
            "logins_24h": logins_24h,
            "logins_7d": logins_7d,
            "failed_logins_24h": failed_logins_24h,
            "total_conversions": total_conversions,
            "conversions_24h": conversions_24h,
            "running_jobs": running_jobs,
            "failed_jobs_24h": failed_jobs_24h,
            "active_sessions": active_sessions,
            "waitlist_count": waitlist_count,
            "pro_rate_pct": pro_rate_pct,
            "referral_signups": referral_signups,
            "jobs_done_24h": jobs_done_24h,
            "job_success_rate_pct": job_success_rate_pct,
            "cloud_synced_creations": cloud_synced_creations,
        },
        "hourly_pulse": hourly_pulse,
        "mode_breakdown": mode_counts,
        "style_breakdown": [
            {"style": name, "count": cnt, "pct": round((cnt / max_style) * 100)}
            for name, cnt in top_styles
        ],
        "daily_trend": daily,
        "recent_alerts": recent_alerts,
        "system": {
            "debug": bool(settings.DEBUG),
            "db_engine": settings.DATABASES["default"]["ENGINE"].rsplit(".", 1)[-1],
            "otp_required": os.getenv("REQUIRE_EMAIL_OTP", "True").lower() in ("true", "1", "yes"),
            "owner_email_locked": bool(os.getenv("OWNER_EMAIL", "").strip()),
        },
    }
    _OVERVIEW_CACHE["ts"] = _time.time()
    _OVERVIEW_CACHE["payload"] = resp_payload
    return _cors(JsonResponse(resp_payload))


@csrf_exempt
def api_owner_users(request):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    now = timezone.now()
    q = (request.GET.get("q") or "").strip()
    flt = (request.GET.get("filter") or "all").strip().lower()

    qs = MyUser.objects.all().order_by("-id")
    if q:
        qs = qs.filter(Q(email__icontains=q) | Q(fullname__icontains=q))
    if flt == "pro":
        qs = qs.filter(Q(is_admin=True) | (Q(is_pro=True) & (Q(pro_expires_at__isnull=True) | Q(pro_expires_at__gt=now))))
    elif flt == "free":
        qs = qs.filter(is_admin=False).exclude(Q(is_pro=True) & (Q(pro_expires_at__isnull=True) | Q(pro_expires_at__gt=now)))
    elif flt == "banned":
        qs = qs.filter(is_active=False)
    elif flt == "admin":
        qs = qs.filter(is_admin=True)

    users = list(qs[:150])
    user_ids = [u.id for u in users]

    job_counts = dict(
        ConversionJob.objects.filter(owner_id__in=user_ids).values_list("owner_id").annotate(c=Count("job_id"))
    )
    sess_counts = dict(
        MobileAuthToken.objects.filter(user_id__in=user_ids, expires_at__gt=now).values_list("user_id").annotate(c=Count("id"))
    )
    login_counts = dict(
        UserActivityLog.objects.filter(user_id__in=user_ids, event_type="login_success").values_list("user_id").annotate(c=Count("id"))
    )
    last_ips = {}
    for log in UserActivityLog.objects.filter(user_id__in=user_ids, event_type="login_success").order_by("-created_at")[:400]:
        if log.user_id not in last_ips:
            last_ips[log.user_id] = (log.ip_address, log.device_name, log.created_at)

    items = []
    for u in users:
        ip_info = last_ips.get(u.id)
        pro_label = "Admin" if u.is_admin else (
            ("Lifetime Pro" if u.pro_expires_at is None else f"Pro until {u.pro_expires_at.strftime('%b %d, %Y')}")
            if u.has_active_pro
            else ("Pro Expired" if u.is_pro else "Free")
        )
        items.append({
            "id": u.id,
            "email": u.email,
            "fullname": u.fullname or u.email.split("@")[0],
            "is_admin": u.is_admin,
            "is_active": u.is_active,
            "is_pro": u.is_pro,
            "has_active_pro": u.has_active_pro,
            "pro_label": pro_label,
            "pro_expires_at": u.pro_expires_at.isoformat() if u.pro_expires_at else None,
            "pro_granted_by": u.pro_granted_by or "",
            "last_login": (ip_info[2].strftime("%b %d, %H:%M UTC") if ip_info else (u.last_login.strftime("%b %d, %H:%M UTC") if u.last_login else "Never")),
            "last_ip": ip_info[0] if ip_info else "—",
            "last_device": ip_info[1] if ip_info else "—",
            "total_jobs": job_counts.get(u.id, 0),
            "active_sessions": sess_counts.get(u.id, 0),
            "login_count": login_counts.get(u.id, 0),
            "is_self": u.id == owner.id,
        })

    return _cors(JsonResponse({"ok": True, "users": items, "total": qs.count()}))


@csrf_exempt
def api_owner_user_detail(request, user_id: int):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    target = MyUser.objects.filter(pk=user_id).first()
    if not target:
        return _cors(JsonResponse({"ok": False, "error": "User not found."}, status=404))

    now = timezone.now()
    sessions = [
        {
            "id": s.id,
            "device_name": s.device_name,
            "created_at": s.created_at.strftime("%b %d, %H:%M UTC"),
            "expires_at": s.expires_at.strftime("%b %d, %Y"),
        }
        for s in MobileAuthToken.objects.filter(user=target, expires_at__gt=now).order_by("-created_at")
    ]
    logs = [
        {
            "id": l.id,
            "event_type": l.event_type,
            "ip": l.ip_address,
            "device": l.device_name,
            "detail": l.detail,
            "at": l.created_at.strftime("%b %d, %H:%M:%S UTC"),
        }
        for l in UserActivityLog.objects.filter(Q(user=target) | Q(email=target.email)).order_by("-created_at")[:50]
    ]

    output_root = Path(settings.OUTPUT_DIRS).resolve()
    creations = []
    for j in ConversionJob.objects.filter(owner=target).order_by("-created_at")[:20]:
        res = {}
        if j.result_json:
            try:
                res = json.loads(j.result_json)
            except Exception:
                res = {}
        out_rel = res.get("out_rel") or ""
        preview_url = None
        if out_rel:
            p = (output_root / str(out_rel).lstrip("/")).resolve()
            if _is_path_within(output_root, p) and p.is_file():
                preview_url = _signed_file_url(request, "output", out_rel, owner_id=owner.id)
        creations.append({
            "job_id": j.job_id,
            "status": j.status,
            "style": res.get("style_used", "—"),
            "media_type": _infer_media_type(res.get("filename", ""), res.get("media_type", "")),
            "preview_url": preview_url,
            "error": j.error or "",
            "created_at": j.created_at.strftime("%b %d, %H:%M UTC"),
        })

    return _cors(JsonResponse({
        "ok": True,
        "user": {
            "id": target.id,
            "email": target.email,
            "fullname": target.fullname or target.email.split("@")[0],
            "is_admin": target.is_admin,
            "is_active": target.is_active,
            "is_pro": target.is_pro,
            "has_active_pro": target.has_active_pro,
            "pro_expires_at": target.pro_expires_at.strftime("%b %d, %Y") if target.pro_expires_at else None,
            "pro_granted_by": target.pro_granted_by or "",
        },
        "sessions": sessions,
        "logs": logs,
        "creations": creations,
    }))


@csrf_exempt
def api_owner_user_action(request, user_id: int):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    owner, err = _require_owner(request)
    if err:
        return err

    target = MyUser.objects.filter(pk=user_id).first()
    if not target:
        return _cors(JsonResponse({"ok": False, "error": "User not found."}, status=404))

    try:
        body = json.loads((request.body or b"{}").decode("utf-8"))
    except Exception:
        body = {}
    action = str(body.get("action") or "").strip().lower()
    now = timezone.now()

    if action == "grant_pro_lifetime":
        target.is_pro = True
        target.pro_expires_at = None
        target.pro_granted_at = now
        target.pro_granted_by = owner.email
        target.save(update_fields=["is_pro", "pro_expires_at", "pro_granted_at", "pro_granted_by"])
        log_activity("pro_granted", request, user=target, email=target.email, detail=f"Lifetime Pro granted by {owner.email}")
        msg = f"Granted Lifetime Pro to {target.email}"
    elif action == "grant_pro_30d":
        target.is_pro = True
        target.pro_expires_at = now + timedelta(days=30)
        target.pro_granted_at = now
        target.pro_granted_by = owner.email
        target.save(update_fields=["is_pro", "pro_expires_at", "pro_granted_at", "pro_granted_by"])
        log_activity("pro_granted", request, user=target, email=target.email, detail=f"30-day Pro granted by {owner.email}")
        msg = f"Granted 30-Day Pro to {target.email}"
    elif action == "grant_pro_7d":
        target.is_pro = True
        target.pro_expires_at = now + timedelta(days=7)
        target.pro_granted_at = now
        target.pro_granted_by = owner.email
        target.save(update_fields=["is_pro", "pro_expires_at", "pro_granted_at", "pro_granted_by"])
        log_activity("pro_granted", request, user=target, email=target.email, detail=f"7-day Pro trial granted by {owner.email}")
        msg = f"Granted 7-Day Pro Trial to {target.email}"
    elif action == "revoke_pro":
        target.is_pro = False
        target.pro_expires_at = None
        target.save(update_fields=["is_pro", "pro_expires_at"])
        log_activity("pro_revoked", request, user=target, email=target.email, detail=f"Pro revoked by {owner.email}")
        msg = f"Revoked Pro from {target.email}"
    elif action == "ban":
        if target.id == owner.id or target.is_admin:
            return _cors(JsonResponse({"ok": False, "error": "Cannot ban an admin account."}, status=400))
        target.is_active = False
        target.save(update_fields=["is_active"])
        MobileAuthToken.objects.filter(user=target).delete()
        log_activity("user_banned", request, user=target, email=target.email, detail=f"Account banned & sessions revoked by {owner.email}")
        msg = f"Banned {target.email} and revoked all sessions"
    elif action == "unban":
        target.is_active = True
        target.save(update_fields=["is_active"])
        log_activity("user_unbanned", request, user=target, email=target.email, detail=f"Account reactivated by {owner.email}")
        msg = f"Reactivated {target.email}"
    elif action == "revoke_sessions":
        deleted, _ = MobileAuthToken.objects.filter(user=target).delete()
        log_activity("sessions_revoked", request, user=target, email=target.email, detail=f"{deleted} session(s) revoked by {owner.email}")
        msg = f"Revoked {deleted} active session(s) for {target.email}"
    else:
        return _cors(JsonResponse({"ok": False, "error": "Unknown action."}, status=400))

    return _cors(JsonResponse({"ok": True, "message": msg, "has_active_pro": target.has_active_pro, "is_active": target.is_active}))


@csrf_exempt
def api_owner_activity(request):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    ev = (request.GET.get("event") or "all").strip().lower()
    q = (request.GET.get("q") or "").strip()

    qs = UserActivityLog.objects.all().order_by("-created_at")
    if ev == "login":
        qs = qs.filter(event_type__in=("login_success", "login_failed", "logout", "register"))
    elif ev == "failed":
        qs = qs.filter(event_type="login_failed")
    elif ev == "convert":
        qs = qs.filter(event_type__in=("convert_image", "convert_video", "convert_gif"))
    elif ev == "pro":
        qs = qs.filter(event_type__in=("pro_granted", "pro_revoked", "waitlist_join"))
    elif ev == "security":
        qs = qs.filter(event_type__in=("login_failed", "user_banned", "user_unbanned", "sessions_revoked", "password_reset", "account_deleted"))
    if q:
        qs = qs.filter(Q(email__icontains=q) | Q(ip_address__icontains=q) | Q(detail__icontains=q) | Q(device_name__icontains=q))

    rows = [
        {
            "id": r.id,
            "email": r.email or "—",
            "event_type": r.event_type,
            "ip": r.ip_address or "—",
            "device": r.device_name or "—",
            "detail": r.detail or "",
            "at": r.created_at.strftime("%b %d, %H:%M:%S UTC"),
        }
        for r in qs[:150]
    ]
    return _cors(JsonResponse({"ok": True, "logs": rows}))


@csrf_exempt
def api_owner_creations(request):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    output_root = Path(settings.OUTPUT_DIRS).resolve()
    items = []
    for j in ConversionJob.objects.select_related("owner").order_by("-created_at")[:60]:
        res = {}
        if j.result_json:
            try:
                res = json.loads(j.result_json)
            except Exception:
                res = {}
        out_rel = res.get("out_rel") or ""
        preview_url = None
        if out_rel:
            p = (output_root / str(out_rel).lstrip("/")).resolve()
            if _is_path_within(output_root, p) and p.is_file():
                preview_url = _signed_file_url(request, "output", out_rel, owner_id=owner.id)
        items.append({
            "job_id": j.job_id,
            "user_email": j.owner.email if j.owner else "—",
            "status": j.status,
            "style": res.get("style_used", "—"),
            "media_type": _infer_media_type(res.get("filename", ""), res.get("media_type", "")),
            "preview_url": preview_url,
            "error": j.error or "",
            "created_at": j.created_at.strftime("%b %d, %H:%M UTC"),
        })
    return _cors(JsonResponse({"ok": True, "creations": items}))


@csrf_exempt
def api_owner_sessions(request):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    now = timezone.now()
    sessions = [
        {
            "id": s.id,
            "user_id": s.user_id,
            "email": s.user.email,
            "fullname": s.user.fullname or s.user.email.split("@")[0],
            "device_name": s.device_name,
            "created_at": s.created_at.strftime("%b %d, %H:%M UTC"),
            "expires_at": s.expires_at.strftime("%b %d, %Y"),
        }
        for s in MobileAuthToken.objects.select_related("user").filter(expires_at__gt=now).order_by("-created_at")[:120]
    ]
    return _cors(JsonResponse({"ok": True, "sessions": sessions}))


@csrf_exempt
def api_owner_revoke_session(request, token_id: int):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    owner, err = _require_owner(request)
    if err:
        return err

    tok = MobileAuthToken.objects.select_related("user").filter(pk=token_id).first()
    if not tok:
        return _cors(JsonResponse({"ok": False, "error": "Session not found."}, status=404))
    email = tok.user.email
    dev = tok.device_name
    tok.delete()
    log_activity("sessions_revoked", request, user=tok.user, email=email, detail=f"Session '{dev}' revoked by {owner.email}")
    return _cors(JsonResponse({"ok": True, "message": f"Revoked session on {dev} for {email}"}))


@csrf_exempt
def api_owner_waitlist(request):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    entries = list(ProWaitlist.objects.all().order_by("-created_at")[:200])
    emails = [e.email.lower() for e in entries]
    users_by_email = {u.email.lower(): u for u in MyUser.objects.filter(email__in=emails)}

    items = []
    for e in entries:
        u = users_by_email.get(e.email.lower())
        items.append({
            "id": e.id,
            "email": e.email,
            "plan": e.plan,
            "source": e.source,
            "joined_at": e.created_at.strftime("%b %d, %H:%M UTC"),
            "user_id": u.id if u else None,
            "has_account": bool(u),
            "has_active_pro": u.has_active_pro if u else False,
        })
    return _cors(JsonResponse({"ok": True, "waitlist": items}))


@csrf_exempt
def api_owner_export_csv(request, kind: str):
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    buf = io.StringIO()
    writer = csv.writer(buf)
    kind = kind.strip().lower()

    if kind == "users":
        writer.writerow(["ID", "Email", "Full Name", "Admin", "Active", "Pro Active", "Pro Expires", "Granted By", "Last Login"])
        for u in MyUser.objects.all().order_by("-id"):
            writer.writerow([
                u.id,
                _csv_safe(u.email),
                _csv_safe(u.fullname),
                u.is_admin,
                u.is_active,
                u.has_active_pro,
                u.pro_expires_at.isoformat() if u.pro_expires_at else ("Lifetime" if u.is_pro else ""),
                _csv_safe(u.pro_granted_by),
                u.last_login.isoformat() if u.last_login else "",
            ])
        fname = "celora_users.csv"
    elif kind == "activity":
        writer.writerow(["ID", "Timestamp UTC", "Event", "Email", "IP Address", "Device", "Detail"])
        for r in UserActivityLog.objects.all().order_by("-created_at")[:2000]:
            writer.writerow([
                r.id,
                r.created_at.isoformat(),
                _csv_safe(r.event_type),
                _csv_safe(r.email),
                _csv_safe(r.ip_address),
                _csv_safe(r.device_name),
                _csv_safe(r.detail),
            ])
        fname = "celora_activity_log.csv"
    elif kind == "waitlist":
        writer.writerow(["ID", "Email", "Plan", "Source", "Joined UTC"])
        for w in ProWaitlist.objects.all().order_by("-created_at"):
            writer.writerow([w.id, _csv_safe(w.email), _csv_safe(w.plan), _csv_safe(w.source), w.created_at.isoformat()])
        fname = "celora_pro_waitlist.csv"
    else:
        return _cors(JsonResponse({"ok": False, "error": "Unknown export type."}, status=404))

    resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
    resp["Content-Disposition"] = f'attachment; filename="{fname}"'
    return _cors(resp)


@csrf_exempt
def api_owner_health_probe(request):
    """Live telemetry diagnostics for Primary DB, AI Compute Node, Cloud Storage, and Mailer."""
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    owner, err = _require_owner(request)
    if err:
        return err

    import time
    import requests as _req
    from django.db import connection
    from userapp import cloud_storage

    # 1. Primary DB latency
    db_ok = True
    t0 = time.monotonic()
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
            cur.fetchone()
    except Exception:
        db_ok = False
    db_ms = round((time.monotonic() - t0) * 1000)

    # 2. AI Compute Node probe (short timeout so dashboard stays snappy)
    ai_status = "offline"
    ai_ms = None
    ai_url = os.getenv("ONNX_WORKER_URL", "https://jashu507-celora-studio.hf.space").rstrip("/")
    t1 = time.monotonic()
    try:
        r = _req.get(
            f"{ai_url}/gradio_api/info",
            timeout=4,
            headers={"User-Agent": "Celora-Command-Probe/2.0"},
        )
        ai_ms = round((time.monotonic() - t1) * 1000)
        if r.status_code == 200:
            ai_status = "online"
        elif r.status_code in (502, 503, 504):
            ai_status = "waking"
        else:
            ai_status = f"http_{r.status_code}"
    except Exception:
        ai_ms = round((time.monotonic() - t1) * 1000)
        ai_status = "sleeping"

    # 3. Cloud Object Storage & Mailer readiness
    storage_configured = bool(cloud_storage.is_configured())
    mailer_configured = bool(
        os.getenv("BREVO_API_KEY", "").strip()
        or os.getenv("RESEND_API_KEY", "").strip()
        or os.getenv("EMAIL_HOST_USER", "").strip()
    )

    return _cors(JsonResponse({
        "ok": True,
        "checked_at": timezone.now().strftime("%H:%M:%S UTC"),
        "nodes": {
            "database": {
                "label": "Primary Database",
                "status": "online" if db_ok else "error",
                "latency_ms": db_ms,
                "engine": settings.DATABASES["default"]["ENGINE"].rsplit(".", 1)[-1],
            },
            "ai_compute": {
                "label": "AI Compute Cluster",
                "status": ai_status,
                "latency_ms": ai_ms,
            },
            "cloud_storage": {
                "label": "Cloud Object Storage",
                "status": "online" if storage_configured else "local_only",
            },
            "mailer": {
                "label": "OTP Mailer Service",
                "status": "online" if mailer_configured else "unconfigured",
            },
        },
    }))


@csrf_exempt
def api_owner_revoke_expired_sessions(request):
    """Purge all expired auth tokens in one click."""
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    owner, err = _require_owner(request)
    if err:
        return err

    deleted_count, _ = MobileAuthToken.objects.filter(expires_at__lte=timezone.now()).delete()
    log_activity(
        "sessions_revoked",
        request=request,
        user=owner,
        detail=f"Flushed {deleted_count} expired session(s)",
    )
    return _cors(JsonResponse({"ok": True, "deleted": deleted_count}))


@csrf_exempt
def api_owner_purge_stale_jobs(request):
    """Remove failed or stuck (>15m) ConversionJob records."""
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    if request.method != "POST":
        return _cors(JsonResponse({"ok": False, "error": "POST required."}, status=405))
    owner, err = _require_owner(request)
    if err:
        return err

    cutoff = timezone.now() - timedelta(minutes=15)
    qs = ConversionJob.objects.filter(
        Q(status="error") | Q(status__in=("queued", "running"), created_at__lt=cutoff)
    )
    deleted_count, _ = qs.delete()
    log_activity(
        "jobs_purged",
        request=request,
        user=owner,
        detail=f"Purged {deleted_count} stale/failed job(s)",
    )
    return _cors(JsonResponse({"ok": True, "deleted": deleted_count}))


@csrf_exempt
def api_owner_delete_creation(request, job_id: str):
    """Owner force-delete a creation from Cloud Storage, local disk, and Postgres."""
    if request.method == "OPTIONS":
        return _cors(HttpResponse(status=204))
    if request.method not in ("POST", "DELETE"):
        return _cors(JsonResponse({"ok": False, "error": "POST or DELETE required."}, status=405))
    owner, err = _require_owner(request)
    if err:
        return err

    from userapp import cloud_storage

    job = ConversionJob.objects.filter(job_id=job_id).first()
    if not job:
        return _cors(JsonResponse({"ok": False, "error": "Creation not found."}, status=404))

    if job.result_json:
        try:
            res = json.loads(job.result_json)
            # P0 #13: Check both storage_path & cloud_storage_path, and delete via out_rel/gif_rel with correct path-containment order
            storage_path = (res.get("storage_path") or res.get("cloud_storage_path") or "").strip()
            if storage_path:
                try:
                    cloud_storage.delete_object(storage_path)
                except Exception:
                    pass
            out_dir = Path(getattr(settings, "OUTPUT_DIRS", Path(settings.MEDIA_ROOT) / "output")).resolve()
            for rel_key in ("out_rel", "gif_rel"):
                rel_val = (res.get(rel_key) or "").strip()
                if rel_val:
                    fp = (out_dir / rel_val).resolve()
                    if _is_path_within(out_dir, fp) and fp.is_file():
                        fp.unlink(missing_ok=True)
            fname = (res.get("filename") or "").strip()
            if fname:
                fp_flat = (out_dir / Path(fname).name).resolve()
                if _is_path_within(out_dir, fp_flat) and fp_flat.is_file():
                    fp_flat.unlink(missing_ok=True)
        except Exception:
            pass

    target_email = job.owner.email if job.owner else "anonymous"
    job.delete()
    log_activity(
        "creation_deleted",
        request=request,
        user=owner,
        detail=f"Owner deleted creation {job_id} ({target_email})",
    )
    return _cors(JsonResponse({"ok": True, "job_id": job_id}))
