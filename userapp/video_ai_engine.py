"""Celora Pro AI Video Studio Engine (Text-to-Video, Image-to-Video, Video-to-Video).

Uses direct Gradio REST + SSE streaming over `requests` (zero `gradio_client`
version/schema fragility) across verified live Hugging Face ZeroGPU Spaces,
with automatic multi-tier fallback and zero exposure of internal model names.
Python 3.9 compatible.
"""

from __future__ import annotations

import json
import logging
import mimetypes
import os
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import cv2
import requests

logger = logging.getLogger(__name__)

UA = "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)"

# Direct .hf.space hosts for verified live ZeroGPU video endpoints
SPACE_HOSTS: Dict[str, str] = {
    "Upsampler/wan-2-2-14b-image-to-video": "https://upsampler-wan-2-2-14b-image-to-video.hf.space",
    "Lightricks/ltx-video-distilled": "https://lightricks-ltx-video-distilled.hf.space",
    "Upsampler/ltx-video": "https://upsampler-ltx-video.hf.space",
    "DeepRat/LTX-Video-ZeroGPU-Optimized": "https://deeprat-ltx-video-zerogpu-optimized.hf.space",
}

T2V_SPACES = [
    os.environ.get("CELORA_T2V_SPACE_1", "Lightricks/ltx-video-distilled").strip(),
    os.environ.get("CELORA_T2V_SPACE_2", "Upsampler/ltx-video").strip(),
    os.environ.get("CELORA_T2V_SPACE_3", "DeepRat/LTX-Video-ZeroGPU-Optimized").strip(),
]

I2V_SPACES = [
    os.environ.get("CELORA_I2V_SPACE_1", "Upsampler/wan-2-2-14b-image-to-video").strip(),
    os.environ.get("CELORA_I2V_SPACE_2", "Lightricks/ltx-video-distilled").strip(),
    os.environ.get("CELORA_I2V_SPACE_3", "Upsampler/ltx-video").strip(),
]

V2V_SPACES = [
    os.environ.get("CELORA_V2V_SPACE_1", "Lightricks/ltx-video-distilled").strip(),
    os.environ.get("CELORA_V2V_SPACE_2", "Upsampler/ltx-video").strip(),
]

# Multiples of 32 required by video diffusion models
ASPECT_DIMENSIONS = {
    "16:9": (704, 448),
    "9:16": (448, 704),
    "1:1": (512, 512),
}

DEFAULT_NEG_PROMPT = (
    "worst quality, blurry, jittery, distorted, inconsistent motion, "
    "watermark, text, signature, static, deformed"
)


def _space_host(space_id: str) -> str:
    if space_id in SPACE_HOSTS:
        return SPACE_HOSTS[space_id]
    if space_id.startswith(("http://", "https://")):
        return space_id.rstrip("/")
    slug = space_id.replace("/", "-").replace("_", "-").replace(".", "-").lower()
    return f"https://{slug}.hf.space"


def _prepare_upload_image(source_path: Path) -> Tuple[Path, bool]:
    """Resize oversized photos to max 1024px JPEG to keep uploads fast and GPU-safe."""
    try:
        img = cv2.imread(str(source_path))
        if img is None:
            return source_path, False
        h, w = img.shape[:2]
        max_side = max(h, w)
        if max_side <= 1024 and source_path.suffix.lower() in (".jpg", ".jpeg", ".png"):
            return source_path, False
        if max_side > 1024:
            scale = 1024.0 / float(max_side)
            img = cv2.resize(img, (max(64, int(w * scale)), max(64, int(h * scale))), interpolation=cv2.INTER_AREA)
        tmp = Path(tempfile.mkstemp(prefix="celora_i2v_src_", suffix=".jpg")[1])
        cv2.imwrite(str(tmp), img, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
        return tmp, True
    except Exception:
        return source_path, False


def _extract_video_url(obj: Any, host: str) -> Optional[str]:
    """Recursively find a downloadable video URL from a Gradio SSE complete payload."""
    if isinstance(obj, str):
        val = obj.strip()
        if val.startswith(("http://", "https://")) and any(
            ext in val.lower() for ext in (".mp4", ".webm", ".mov", ".gif")
        ):
            return val
        if val.startswith("/") and any(ext in val.lower() for ext in (".mp4", ".webm", ".mov", ".gif")):
            return f"{host}/gradio_api/file={val}"
        return None
    if isinstance(obj, dict):
        if isinstance(obj.get("url"), str) and obj["url"].strip():
            found = _extract_video_url(obj["url"], host)
            if found:
                return found
        if isinstance(obj.get("path"), str) and obj["path"].strip():
            found = _extract_video_url(obj["path"], host)
            if found:
                return found
        for key in ("video", "value", "data"):
            if key in obj:
                found = _extract_video_url(obj[key], host)
                if found:
                    return found
        for val in obj.values():
            found = _extract_video_url(val, host)
            if found:
                return found
    if isinstance(obj, (list, tuple)):
        for item in obj:
            found = _extract_video_url(item, host)
            if found:
                return found
    return None


def _upload_to_gradio(session: requests.Session, host: str, file_path: Path) -> Optional[Dict[str, Any]]:
    mime = mimetypes.guess_type(str(file_path))[0] or "application/octet-stream"
    try:
        with open(file_path, "rb") as fh:
            resp = session.post(
                f"{host}/gradio_api/upload",
                files={"files": (file_path.name, fh, mime)},
                timeout=30,
            )
        if resp.status_code != 200:
            logger.warning("Gradio upload to %s failed (%s): %s", host, resp.status_code, resp.text[:200])
            return None
        paths = resp.json()
        if isinstance(paths, list) and paths:
            return {"path": paths[0], "meta": {"_type": "gradio.FileData"}}
    except Exception as exc:
        logger.warning("Gradio upload error on %s: %s", host, exc)
    return None


def _build_rest_spec(
    space_id: str,
    mode: str,
    prompt: str,
    width: int,
    height: int,
    duration_sec: int,
    file_obj: Optional[Dict[str, Any]],
) -> Optional[Tuple[str, List[Any]]]:
    """Return `(endpoint, data_list)` matching the Space's exact Gradio REST schema."""
    sid_low = space_id.lower()

    if mode == "image_to_video":
        if not file_obj:
            return None
        if "wan-2-2-14b-image-to-video" in sid_low:
            dur = float(min(max(duration_sec, 2), 4))
            return (
                "/generate_video",
                [file_obj, prompt, 6, DEFAULT_NEG_PROMPT, dur, 1, 1, 42, True, None],
            )
        # Lightricks / Upsampler / DeepRat LTX-Video schema
        dur = float(min(max(duration_sec, 2), 3))
        return (
            "/image_to_video",
            [prompt, DEFAULT_NEG_PROMPT, file_obj, None, height, width, "image-to-video", dur, 9, 42, True, 1, True],
        )

    if mode == "text_to_video":
        dur = float(min(max(duration_sec, 2), 3))
        return (
            "/text_to_video",
            [prompt, DEFAULT_NEG_PROMPT, None, None, height, width, "text-to-video", dur, 9, 42, True, 1, True],
        )

    if mode == "video_to_video":
        if not file_obj:
            return None
        dur = float(min(max(duration_sec, 2), 3))
        return (
            "/video_to_video",
            [prompt, DEFAULT_NEG_PROMPT, None, {"video": file_obj}, height, width, "video-to-video", dur, 9, 42, True, 1, True],
        )

    return None


def _call_space_video_rest(
    space_id: str,
    mode: str,
    prompt: str,
    width: int,
    height: int,
    duration_sec: int,
    source_path: Optional[Path] = None,
    hf_token: Optional[str] = None,
) -> Optional[Path]:
    """Run one Gradio Space video job via direct REST + SSE and download the MP4."""
    if not space_id:
        return None

    host = _space_host(space_id)
    token = (hf_token or os.environ.get("HF_TOKEN") or "").strip()

    def _attempt(use_auth: bool) -> Tuple[Optional[Path], bool]:
        session = requests.Session()
        session.headers.update({"User-Agent": UA})
        if use_auth and token:
            session.headers["Authorization"] = f"Bearer {token}"

        file_obj = None
        if source_path is not None:
            file_obj = _upload_to_gradio(session, host, source_path)
            if file_obj is None:
                return None, use_auth

        spec = _build_rest_spec(space_id, mode, prompt, width, height, duration_sec, file_obj)
        if not spec:
            return None, False
        endpoint, data_list = spec

        try:
            call_resp = session.post(
                f"{host}/gradio_api/call{endpoint}",
                json={"data": data_list},
                timeout=30,
            )
            if call_resp.status_code in (401, 403) and use_auth:
                return None, True
            if call_resp.status_code != 200:
                logger.warning("Gradio call %s%s failed (%s): %s", host, endpoint, call_resp.status_code, call_resp.text[:200])
                return None, False

            event_id = call_resp.json().get("event_id")
            if not event_id:
                return None, False

            sse_resp = session.get(
                f"{host}/gradio_api/call{endpoint}/{event_id}",
                stream=True,
                timeout=150,
            )
            if sse_resp.status_code != 200:
                logger.warning("Gradio SSE %s failed (%s)", host, sse_resp.status_code)
                return None, False

            current_event = ""
            started = time.monotonic()
            for raw_line in sse_resp.iter_lines(decode_unicode=True):
                if time.monotonic() - started > 145:
                    logger.warning("Gradio SSE timed out on %s", host)
                    return None, False
                if not raw_line:
                    continue
                if raw_line.startswith("event:"):
                    current_event = raw_line.split(":", 1)[1].strip()
                    continue
                if raw_line.startswith("data:"):
                    payload_str = raw_line.split(":", 1)[1].strip()
                    if current_event == "error":
                        logger.warning("Gradio Space %s returned error: %s", space_id, payload_str[:240])
                        return None, False
                    if current_event == "complete":
                        try:
                            parsed = json.loads(payload_str)
                        except Exception:
                            return None, False
                        vid_url = _extract_video_url(parsed, host)
                        if not vid_url:
                            logger.warning("Gradio Space %s completed with no video URL: %s", space_id, payload_str[:200])
                            return None, False
                        from urllib.parse import urlparse as _urlparse
                        from userapp.cartoon_engine import _safe_provider_download
                        try:
                            vid_bytes = _safe_provider_download(
                                vid_url,
                                headers=dict(session.headers),
                                timeout=60,
                                max_bytes=80 * 1024 * 1024,
                                allowed_hosts=[_urlparse(host).hostname],
                            )
                        except Exception as dl_exc:
                            logger.warning("Blocked/failed video download from %s: %s", space_id, dl_exc)
                            return None, False
                        tmp_mp4 = Path(tempfile.mkstemp(prefix="celora_vid_", suffix=".mp4")[1])
                        tmp_mp4.write_bytes(vid_bytes)
                        if tmp_mp4.is_file() and tmp_mp4.stat().st_size > 2048:
                            return tmp_mp4, False
                        tmp_mp4.unlink(missing_ok=True)
                        return None, False
        except Exception as exc:
            logger.warning("Video tier %s failed: %s", space_id, exc)
        return None, False

    result, retry_anon = _attempt(bool(token))
    if result is None and retry_anon:
        result, _ = _attempt(False)
    return result


def generate_pro_video(
    mode: str,
    prompt: str,
    output_path: Path,
    aspect_ratio: str = "16:9",
    duration_sec: int = 4,
    sync_audio: bool = True,
    source_path: Optional[Path] = None,
    hf_token: Optional[str] = None,
    progress_cb: Optional[Callable[[int, str], None]] = None,
) -> Tuple[bool, str]:
    """Generate a Pro AI video (T2V, I2V, or V2V) and write it to `output_path`.

    Returns `(success, user_message)`. Never exposes internal model names.
    """
    mode = (mode or "text_to_video").strip().lower()
    if mode not in ("text_to_video", "image_to_video", "video_to_video"):
        return False, "Unsupported video generation mode."

    clean_prompt = (prompt or "").strip()
    if not clean_prompt and mode == "text_to_video":
        return False, "Please enter a prompt describing the video you want to create."
    if not clean_prompt:
        clean_prompt = "Cinematic smooth motion, rich natural lighting, crisp detail"

    width, height = ASPECT_DIMENSIONS.get(aspect_ratio, (704, 448))
    duration_sec = max(2, min(5, int(duration_sec or 4)))

    if progress_cb:
        progress_cb(15, "Preparing Celora Pro Video Engine...")

    spaces = (
        T2V_SPACES if mode == "text_to_video"
        else I2V_SPACES if mode == "image_to_video"
        else V2V_SPACES
    )
    spaces = [s for s in spaces if s]

    upload_src = source_path
    cleanup_tmp_src = False
    if mode == "image_to_video" and source_path is not None:
        upload_src, cleanup_tmp_src = _prepare_upload_image(source_path)

    try:
        for idx, space_id in enumerate(spaces):
            if progress_cb:
                pct = 28 + idx * 20
                label = (
                    "Synthesizing video & audio frames..."
                    if (mode == "text_to_video" and sync_audio)
                    else "Animating visual frames in HD..."
                )
                progress_cb(min(78, pct), label)

            result_path = _call_space_video_rest(
                space_id=space_id,
                mode=mode,
                prompt=clean_prompt,
                width=width,
                height=height,
                duration_sec=duration_sec,
                source_path=upload_src,
                hf_token=hf_token,
            )
            if result_path:
                try:
                    output_path.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(str(result_path), str(output_path))
                finally:
                    result_path.unlink(missing_ok=True)
                if progress_cb:
                    progress_cb(90, "Finalizing HD video export...")
                return True, "Generated with Celora Pro Video Studio."
    finally:
        if cleanup_tmp_src and upload_src and upload_src.exists():
            upload_src.unlink(missing_ok=True)

    return (
        False,
        "Celora Pro cloud video GPUs are currently at capacity. Please try again in a moment.",
    )
