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
    """Upload raw bytes to Supabase Storage and return the public object URL."""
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
    """Upload a local file to Supabase Storage and return its public URL."""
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
