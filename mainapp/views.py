import os
from datetime import date
from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from userapp.cartoon_engine import get_available_styles


def _canonical_base():
    return (
        os.environ.get("CANONICAL_BASE_URL")
        or getattr(settings, "CANONICAL_BASE_URL", "https://celorastudio.qd.je")
    ).rstrip("/")


def home(request):
    all_styles = get_available_styles(include_cloud=True)
    local_styles = get_available_styles(include_cloud=False)
    cloud_styles = [s for s in all_styles if s.get("type") == "cloud"]
    return render(
        request,
        "main/main-home.html",
        {
            "styles": all_styles,
            "cloud_styles": cloud_styles,
            "local_styles": local_styles,
            "google_client_id": getattr(settings, "GOOGLE_CLIENT_ID", ""),
            "google_site_verification": os.environ.get("GOOGLE_SITE_VERIFICATION", "").strip(),
        },
    )


def studio(request):
    all_styles = get_available_styles(include_cloud=True)
    return render(
        request,
        "main/studio.html",
        {
            "styles": all_styles,
            "google_client_id": getattr(settings, "GOOGLE_CLIENT_ID", ""),
        },
    )


def terms(request):
    return render(request, "main/terms.html")


def privacy(request):
    return render(request, "main/privacy.html")


def refunds(request):
    return render(request, "main/refunds.html")


def contact(request):
    return render(request, "main/contact.html")


def notices(request):
    notices_path = settings.BASE_DIR / "THIRD_PARTY_NOTICES.md"
    try:
        notices_text = notices_path.read_text(encoding="utf-8")
    except Exception:
        notices_text = "Third-party notices unavailable."
    return render(request, "main/notices.html", {"notices_text": notices_text})


def service_worker(request):
    """P2 #53: Serve PWA Service Worker from root scope `/sw.js`."""
    from pathlib import Path
    from django.conf import settings
    sw_path = Path(settings.BASE_DIR) / "assets" / "static" / "sw.js"
    content = sw_path.read_text(encoding="utf-8") if sw_path.is_file() else ""
    resp = HttpResponse(content, content_type="application/javascript; charset=utf-8")
    resp["Service-Worker-Allowed"] = "/"
    resp["Cache-Control"] = "no-cache"
    return resp


def health(request):
    """P1 #27: Real readiness check verifying database connectivity & storage configuration."""
    from django.db import connection
    from userapp import cloud_storage

    db_ok = False
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
        db_ok = True
    except Exception:
        db_ok = False

    import os

    # Fix-3 (C1): /health doubles as the free-tier purge heartbeat
    # (throttled to once per 6h inside the trigger) and exposes the
    # last-purge state so a stale/broken purge is visible.
    retention_purge = None
    try:
        from userapp.views import _maybe_trigger_background_purge, get_retention_purge_status
        if db_ok:
            _maybe_trigger_background_purge()
        retention_purge = get_retention_purge_status()
    except Exception:
        retention_purge = None

    payload = {
        "ok": db_ok,
        "db": "ok" if db_ok else "error",
        "cloud_storage_configured": cloud_storage.is_configured(),
        "private_bucket": cloud_storage.is_private_bucket(),
        "worker_secret_configured": bool(os.getenv("CELORA_WORKER_SECRET", "").strip()),
        "retention_purge": retention_purge,
    }
    return JsonResponse(payload, status=200 if db_ok else 503)


def robots_txt(request):
    base = _canonical_base()
    lines = [
        "User-agent: *",
        "Allow: /",
        "Disallow: /api/",
        "Disallow: /admin/",
        "",
        f"Sitemap: {base}/sitemap.xml",
        "",
    ]
    resp = HttpResponse("\n".join(lines), content_type="text/plain; charset=utf-8")
    resp["Cache-Control"] = "public, max-age=3600"
    return resp


def sitemap_xml(request):
    base = _canonical_base()
    today = date.today().isoformat()
    entries = [
        ("/", "weekly", "1.0"),
        ("/studio/", "weekly", "0.9"),
        ("/privacy/", "monthly", "0.3"),
        ("/terms/", "monthly", "0.3"),
        ("/refunds/", "monthly", "0.3"),
        ("/contact/", "monthly", "0.4"),
        ("/notices/", "monthly", "0.3"),
    ]
    parts = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for path_str, freq, prio in entries:
        parts.append(
            f"  <url><loc>{base}{path_str}</loc>"
            f"<lastmod>{today}</lastmod>"
            f"<changefreq>{freq}</changefreq>"
            f"<priority>{prio}</priority></url>"
        )
    parts.append("</urlset>")
    resp = HttpResponse("\n".join(parts) + "\n", content_type="application/xml; charset=utf-8")
    resp["Cache-Control"] = "public, max-age=3600"
    return resp
