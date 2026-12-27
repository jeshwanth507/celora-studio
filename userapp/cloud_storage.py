"""Supabase Storage helper for persistent 7-day Celora Creations.

Uses Supabase's native Storage REST API via `requests` (zero extra dependencies,
Python 3.9 compatible). Supports both the new `sb_secret_...` Secret API keys
and legacy JWT `service_role` keys. Falls back cleanly to local ephemeral
storage when `SUPABASE_URL` or the secret key are not configured.
"""

from __future__ import annotations

import logging
import mimetypes
import os
import re
from datetime import timedelta
from pathlib import Path
from typing import Optional
from urllib.parse import quote

import requests
from django.utils import timezone

logger = logging.getLogger(__name__)

RETENTION_DAYS = int(os.environ.get("CELORA_CREATIONS_RETENTION_DAYS", "7") or "7")
DEFAULT_BUCKET = os.environ.get("SUPABASE_STORAGE_BUCKET", "celora-creations").strip() or "celora-creations"


def _get_config():
    url = (os.environ.get("SUPABASE_URL") or "").strip().rstrip("/")
    key = (
        os.environ.get("SUPABASE_SECRET_KEY")
        or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SUPABASE_SERVICE_KEY")
        or ""
    ).strip()
    bucket = (os.environ.get("SUPABASE_STORAGE_BUCKET") or DEFAULT_BUCKET).strip() or DEFAULT_BUCKET
    return url, key, bucket


def is_configured() -> bool:
    url, key, _ = _get_config()
    return bool(url and key)


def is_private_bucket() -> bool:
    """When True (SUPABASE_PRIVATE_BUCKET=True), mint short-lived signed URLs instead of public object URLs."""
    return os.environ.get("SUPABASE_PRIVATE_BUCKET", "False").strip().lower() in ("true", "1", "yes")


def retention_expiry():
    return timezone.now() + timedelta(days=RETENTION_DAYS)


def _headers(key: str, content_type: Optional[str] = None) -> dict:
    # New Supabase `sb_secret_...` keys are non-JWT API keys and should be sent
    # on `apikey` only; legacy JWT `service_role` keys use both headers.
    h = {"apikey": key}
    if not key.startswith("sb_secret_"):
        h["Authorization"] = f"Bearer {key}"
    if content_type:
        h["Content-Type"] = content_type
    return h


def _sanitize_object_path(object_path: str) -> str:
    parts = [p for p in str(object_path or "").strip("/").split("/") if p and p not in (".", "..")]
    safe_parts = [re.sub(r"[^a-zA-Z0-9._-]", "_", p)[:120] for p in parts]
    return "/".join(safe_parts)


def upload_bytes(
    data: bytes,
    object_path: str,
    content_type: str = "application/octet-stream",
    timeout: int = 45,
) -> Optional[str]:
    """Upload raw bytes and return a signed private URL (or public URL only in explicit public mode)."""
    url, key, bucket = _get_config()
    if not (url and key and data):
        return None

    clean_path = _sanitize_object_path(object_path)
    encoded_path = quote(clean_path, safe="/")
    endpoint = f"{url}/storage/v1/object/{bucket}/{encoded_path}"
    headers = _headers(key, content_type)
    headers["x-upsert"] = "true"
    headers["cache-control"] = "3600"

    try:
        resp = requests.post(endpoint, headers=headers, data=data, timeout=timeout)
        if resp.status_code in (200, 201):
            if is_private_bucket():
                signed = create_signed_url(clean_path, expires_in=3600)
                if signed:
                    return signed
                # Batch 6: never leak a public URL in private mode. Remove the
                # just-uploaded object so a signing failure cannot leave an
                # orphan that later becomes reachable if bucket settings change.
                logger.warning("Supabase private signed URL failed; deleting uploaded object %s", clean_path)
                delete_object(clean_path)
                return None
            return f"{url}/storage/v1/object/public/{bucket}/{encoded_path}"
        logger.warning(
            "Supabase Storage upload failed (%s): %s",
            resp.status_code,
            resp.text[:240],
        )
    except Exception as exc:
        logger.warning("Supabase Storage upload error: %s", exc)
    return None


def upload_file(
    local_path: Path,
    object_path: str,
    content_type: Optional[str] = None,
    timeout: int = 60,
) -> Optional[str]:
    """Upload a local file to Supabase Storage and return its access URL."""
    path_obj = Path(local_path)
    if not path_obj.is_file():
        return None
    if not content_type:
        guessed, _ = mimetypes.guess_type(str(path_obj))
        content_type = guessed or "application/octet-stream"
    try:
        raw = path_obj.read_bytes()
    except OSError as exc:
        logger.warning("Could not read file for cloud upload: %s", exc)
        return None
    return upload_bytes(raw, object_path, content_type=content_type, timeout=timeout)


def delete_object(object_path: str, timeout: int = 15) -> bool:
    """Delete an object from Supabase Storage by its relative storage_path."""
    url, key, bucket = _get_config()
    if not (url and key and object_path):
        return False

    clean_path = _sanitize_object_path(object_path)
    encoded_path = quote(clean_path, safe="/")
    endpoint = f"{url}/storage/v1/object/{bucket}/{encoded_path}"
    try:
        resp = requests.delete(endpoint, headers=_headers(key), timeout=timeout)
        return resp.status_code in (200, 204, 404)
    except Exception as exc:
        logger.warning("Supabase Storage delete error: %s", exc)
        return False


def create_signed_url(object_path: str, expires_in: int = 3600, timeout: int = 12) -> Optional[str]:
    """P0 #2: Mint a short-lived Supabase Storage signed URL for a private bucket object."""
    url, key, bucket = _get_config()
    if not (url and key and object_path):
        return None
    clean_path = _sanitize_object_path(object_path)
    encoded_path = quote(clean_path, safe="/")
    endpoint = f"{url}/storage/v1/object/sign/{bucket}/{encoded_path}"
    try:
        resp = requests.post(
            endpoint,
            headers=_headers(key, "application/json"),
            json={"expiresIn": max(60, int(expires_in))},
            timeout=timeout,
        )
        if resp.status_code == 200:
            data = resp.json()
            signed_rel = (data.get("signedURL") or data.get("signedUrl") or "").strip()
            if signed_rel:
                if signed_rel.startswith("http://") or signed_rel.startswith("https://"):
                    return signed_rel
                if not signed_rel.startswith("/storage/v1"):
                    signed_rel = "/storage/v1" + (signed_rel if signed_rel.startswith("/") else "/" + signed_rel)
                return f"{url}{signed_rel}"
    except Exception as exc:
        logger.warning("Supabase signed URL error: %s", exc)
    return None


_SIGNED_URL_CACHE: dict[str, tuple[float, str]] = {}
_SIGNED_URL_CACHE_MAX = 512


def _normalize_signed_url(base_url: str, signed_rel: str) -> str:
    s = (signed_rel or "").strip()
    if not s:
        return ""
    if s.startswith("http://") or s.startswith("https://"):
        return s
    if not s.startswith("/storage/v1"):
        s = "/storage/v1" + (s if s.startswith("/") else "/" + s)
    return f"{base_url}{s}"


def create_signed_urls_batch(object_paths, expires_in: int = 3600, timeout: int = 12) -> dict[str, str]:
    """Mint short-lived Supabase Storage signed URLs in a single batch HTTP call (with TTL cache + single-item fallback)."""
    import time as _time

    url, key, bucket = _get_config()
    clean_map: dict[str, str] = {}
    for raw in object_paths or []:
        if raw:
            clean_map[raw] = _sanitize_object_path(raw)
    if not (url and key and clean_map):
        return {}

    now = _time.monotonic()
    ttl_keep = max(30, min(900, int(expires_in) // 3))
    out: dict[str, str] = {}
    missing_raw: list[str] = []
    for raw, clean in clean_map.items():
        cached = _SIGNED_URL_CACHE.get(clean)
        if cached and cached[0] > now:
            out[raw] = cached[1]
        else:
            missing_raw.append(raw)

    if not missing_raw:
        return out

    # Single path: use create_signed_url directly (keeps unit-test mocks compatible)
    if len(missing_raw) == 1:
        raw = missing_raw[0]
        signed = create_signed_url(raw, expires_in=expires_in, timeout=timeout)
        if signed:
            out[raw] = signed
            if len(_SIGNED_URL_CACHE) >= _SIGNED_URL_CACHE_MAX:
                _SIGNED_URL_CACHE.clear()
            _SIGNED_URL_CACHE[clean_map[raw]] = (now + ttl_keep, signed)
        return out

    # Batch endpoint: POST /storage/v1/object/sign/{bucket} with {"expiresIn": ..., "paths": [...]}
    unique_clean = list(dict.fromkeys(clean_map[r] for r in missing_raw))
    endpoint = f"{url}/storage/v1/object/sign/{bucket}"
    batch_resolved: dict[str, str] = {}
    try:
        resp = requests.post(
            endpoint,
            headers=_headers(key, "application/json"),
            json={"expiresIn": max(60, int(expires_in)), "paths": unique_clean},
            timeout=timeout,
        )
        if resp.status_code == 200:
            rows = resp.json()
            if isinstance(rows, list):
                for row in rows:
                    if not isinstance(row, dict):
                        continue
                    p = _sanitize_object_path(row.get("path") or "")
                    signed = _normalize_signed_url(url, row.get("signedURL") or row.get("signedUrl") or "")
                    if p and signed:
                        batch_resolved[p] = signed
    except Exception as exc:
        logger.warning("Supabase batch signed URL error: %s", exc)

    for raw in missing_raw:
        clean = clean_map[raw]
        signed = batch_resolved.get(clean)
        if not signed:
            signed = create_signed_url(raw, expires_in=expires_in, timeout=timeout) or ""
        if signed:
            out[raw] = signed
            if len(_SIGNED_URL_CACHE) >= _SIGNED_URL_CACHE_MAX:
                _SIGNED_URL_CACHE.clear()
            _SIGNED_URL_CACHE[clean] = (now + ttl_keep, signed)
    return out


def resolve_access_url(storage_path: str, fallback_url: str = "", expires_in: int = 3600) -> str:
    """Return a fresh signed URL when private bucket mode is enabled (never fall back to public URL)."""
    if is_private_bucket():
        if not storage_path:
            return ""
        return create_signed_url(storage_path, expires_in=expires_in) or ""
    return fallback_url


def resolve_access_urls_batch(entries, expires_in: int = 3600) -> dict[str, str]:
    """Batch-resolve signed URLs for [(storage_path, fallback_url), ...] keyed by storage_path."""
    if not is_private_bucket():
        return {sp: fb for sp, fb in entries if sp}
    paths = [sp for sp, _ in entries if sp]
    return create_signed_urls_batch(paths, expires_in=expires_in)


def download_bytes(object_path: str, timeout: int = 25, max_bytes: int = 15 * 1024 * 1024) -> Optional[bytes]:
    """P0 #12: Download an object directly from Supabase Storage (works for both public and private buckets)."""
    url, key, bucket = _get_config()
    if not (url and key and object_path):
        return None
    clean_path = _sanitize_object_path(object_path)
    encoded_path = quote(clean_path, safe="/")
    endpoint = f"{url}/storage/v1/object/authenticated/{bucket}/{encoded_path}"
    try:
        with requests.get(endpoint, headers=_headers(key), timeout=timeout, stream=True) as resp:
            if resp.status_code != 200:
                return None
            chunks = []
            total = 0
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                total += len(chunk)
                if total > max_bytes:
                    return None
                chunks.append(chunk)
            return b"".join(chunks)
    except Exception as exc:
        logger.warning("Supabase download error: %s", exc)
        return None
