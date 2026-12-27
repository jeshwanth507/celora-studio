"""
Celora Security & CORS Middleware.
- Enforces strict origin-allowlisted CORS on /api/ routes (no wildcard '*').
- Attaches defense-in-depth HTTP security headers (CSP, Permissions-Policy,
  COOP, Referrer-Policy, X-Content-Type-Options, X-Frame-Options).
- Provides same-origin verification for cookie-authenticated mutating API calls.
"""

import secrets
from urllib.parse import urlparse

from django.conf import settings
from django.http import HttpResponse


def is_origin_allowed(origin: str) -> bool:
    if not origin:
        return False
    allowed = getattr(settings, "CORS_ALLOWED_ORIGINS", [])
    return origin in allowed


def is_same_origin_request(request) -> bool:
    """Verify Origin/Referer matches the request host or CORS allowlist for cookie-auth CSRF defense."""
    origin = (request.headers.get("Origin") or request.META.get("HTTP_ORIGIN") or "").strip()
    if origin:
        if is_origin_allowed(origin):
            return True
        parsed = urlparse(origin)
        host = (request.get_host() or "").split(":")[0].lower()
        return bool(parsed.hostname and parsed.hostname.lower() == host)
    referer = (request.headers.get("Referer") or request.META.get("HTTP_REFERER") or "").strip()
    if referer:
        parsed = urlparse(referer)
        ref_origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""
        if ref_origin and is_origin_allowed(ref_origin):
            return True
        host = (request.get_host() or "").split(":")[0].lower()
        return bool(parsed.hostname and parsed.hostname.lower() == host)
    # Requests with neither Origin nor Referer (e.g. Django TestClient or server-side calls)
    return True


def apply_cors_headers(response, request=None):
    origin = ""
    if request is not None:
        origin = (request.headers.get("Origin") or request.META.get("HTTP_ORIGIN") or "").strip()
    if origin and is_origin_allowed(origin):
        response["Access-Control-Allow-Origin"] = origin
        response["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
        response["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-CSRFToken, X-Mobile-App, X-Pro-Engine, X-User-Timezone"
        response["Access-Control-Max-Age"] = "600"
        existing_vary = response.get("Vary", "")
        if "Origin" not in existing_vary:
            response["Vary"] = f"{existing_vary}, Origin".strip(", ")
    return response


def csp_nonce(request):
    return {"csp_nonce": getattr(request, "csp_nonce", "")}

class CeloraSecurityMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request.csp_nonce = secrets.token_urlsafe(18)
        # Fast-path preflight OPTIONS for API routes with strict origin checking
        if request.method == "OPTIONS" and request.path.startswith("/api/"):
            resp = HttpResponse(status=204)
            apply_cors_headers(resp, request)
            return self._add_security_headers(resp, request)

        response = self.get_response(request)

        if request.path.startswith("/api/"):
            apply_cors_headers(response, request)
            response.setdefault("Cache-Control", "private, no-store")
        elif request.method == "GET" and request.path in ("/terms/", "/privacy/", "/refunds/", "/notices/", "/contact/"):
            response.setdefault("Cache-Control", "public, max-age=300")

        return self._add_security_headers(response, request)

    def _add_security_headers(self, response, request):
        response.setdefault("X-Content-Type-Options", "nosniff")
        response.setdefault("X-Frame-Options", "DENY")
        response.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.setdefault(
            "Permissions-Policy",
            "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
        )
        response.setdefault("Cross-Origin-Opener-Policy", "same-origin-allow-popups")

        # Content-Security-Policy (skip Django admin which uses its own inline assets)
        admin_prefix = "/" + getattr(settings, "ADMIN_URL_PATH", "admin/").lstrip("/")
        if not request.path.startswith(admin_prefix):
            csp = (
                "default-src 'self'; "
                f"script-src 'self' 'nonce-{getattr(request, 'csp_nonce', '')}' https://accounts.google.com; "
                f"style-src-elem 'self' 'nonce-{getattr(request, 'csp_nonce', '')}' https://accounts.google.com https://fonts.googleapis.com; style-src-attr 'unsafe-inline'; "
                "font-src 'self' data: https://fonts.gstatic.com; "
                "img-src 'self' data: blob: https://celora-studio.onrender.com https://celorastudio.qd.je https://www.celorastudio.qd.je https://*.supabase.co; "
                "media-src 'self' data: blob: https://celora-studio.onrender.com https://celorastudio.qd.je https://www.celorastudio.qd.je https://*.supabase.co; "
                "connect-src 'self' data: blob: https://celora-studio.onrender.com https://celorastudio.qd.je https://www.celorastudio.qd.je https://*.supabase.co https://accounts.google.com https://oauth2.googleapis.com; "
                "frame-src 'self' https://accounts.google.com; "
                "object-src 'none'; "
                "base-uri 'self'; "
                "form-action 'self'; "
                "frame-ancestors 'none'"
            )
            response.setdefault("Content-Security-Policy", csp)

        # Avoid leaking server stack headers if set upstream
        if "X-Powered-By" in response:
            del response["X-Powered-By"]
        return response
