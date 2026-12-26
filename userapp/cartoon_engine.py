"""
Celora Studio ML & Computer Vision Engine.
- Cloud HD Mode (Free ZeroGPU): Calls black-forest-labs/FLUX.1-Kontext-Dev via Gradio 5 HTTP API
  for Painted Anime HD, Stylized 3D HD, Anime Cinema HD, and Graphic Novel Comic stylization.
- ONNX Mode: Offloads still-image ONNX inference to the dedicated 16GB Hugging Face Space worker
  when available, with automatic fallback to local onnxruntime inference (and local processing for
  multi-frame video/GIF jobs to avoid per-frame network overhead).
- Full OpenCV pipeline: CIELAB denoising, 2x upscaling, brightness matching, FFmpeg audio
  preservation, GIF export, and cooperative job cancellation.
"""

from __future__ import annotations

import base64
import gc
import io
import json
import logging
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np
from django.conf import settings
from PIL import Image, ImageOps

logger = logging.getLogger(__name__)

try:
    import onnxruntime as ort
except ImportError:
    ort = None

try:
    import imageio_ffmpeg
except ImportError:
    imageio_ffmpeg = None

try:
    import requests
except ImportError:
    requests = None


class JobCancelledError(Exception):
    """Raised when a running conversion job is cancelled by the user."""


def _check_cancelled(cancel_check: Optional[Callable[[], bool]]) -> None:
    if cancel_check is not None and cancel_check():
        raise JobCancelledError("Cancelled by user.")


MODEL_DIR = Path(settings.BASE_DIR) / "pb_and_onnx_model"
HF_QWEN_FAST_SPACE = os.getenv("HF_QWEN_FAST_SPACE", "prithivMLmods/Qwen-Image-Edit-2511-LoRAs-Fast")
HF_QWEN_OFFICIAL_SPACE = os.getenv("HF_QWEN_OFFICIAL_SPACE", "Qwen/Qwen-Image-Edit")
HF_KONTEXT_SPACE = os.getenv("HF_CARTOON_SPACE", "black-forest-labs/FLUX.1-Kontext-Dev")

_SESSION_CACHE: Dict[
    str, Tuple["ort.InferenceSession", str, str, bool, Optional[int], Optional[int]]
] = {}
_SPACE_HOST_CACHE: Dict[str, str] = {}

CLOUD_STYLES = [
    {
        "id": "cloud_ghibli",
        "title": "Pastoral Watercolor",
        "subtitle": "Soft hand-painted watercolor anime",
        "badge": "Studio",
        "accent": "#10b981",
        "type": "cloud",
        "filename": HF_QWEN_FAST_SPACE,
        "qwen_lora": "Photo-to-Anime",
        "prompt": (
            "Transform into anime: lush hand-painted pastoral watercolor anime film still "
            "with warm natural lighting, soft cel shading, expressive anime features, and "
            "painterly background details while preserving the exact person, pose, clothing, and composition."
        ),
    },
    {
        "id": "cloud_pixar",
        "title": "3D Cinema",
        "subtitle": "Expressive 3D animated film look",
        "badge": "Studio",
        "accent": "#6366f1",
        "type": "cloud",
        "filename": HF_QWEN_FAST_SPACE,
        "qwen_lora": "Pixar-Inspired-3D",
        "prompt": (
            "Transform it into a high-budget stylized 3D animated movie render "
            "with expressive stylized eyes, smooth 3D character shading, cinematic rim lighting, "
            "and rich depth while preserving the exact person, expression, clothing, and background."
        ),
    },
    {
        "id": "cloud_anime_hd",
        "title": "Celestial Anime",
        "subtitle": "Crisp theatrical anime frames",
        "badge": "Studio",
        "accent": "#a855f7",
        "type": "cloud",
        "filename": HF_QWEN_FAST_SPACE,
        "qwen_lora": "Anime-V2",
        "prompt": (
            "Transform into a crisp modern Japanese anime movie frame in the style "
            "of luminous contemporary anime cinema with clean ink line art, vibrant cinematic lighting, glowing highlights, "
            "and detailed cel shading while preserving the exact face, pose, and composition."
        ),
    },
    {
        "id": "cloud_comic",
        "title": "Graphic Novel",
        "subtitle": "Bold ink linework & cel shading",
        "badge": "Studio",
        "accent": "#ec4899",
        "type": "cloud",
        "filename": HF_QWEN_FAST_SPACE,
        "qwen_lora": "Noir-Comic-Book",
        "prompt": (
            "Transform into a vibrant modern graphic novel comic book illustration "
            "with bold ink linework, crisp cel shading, and rich color contrast while preserving "
            "the exact person, pose, and scene."
        ),
    },
]
CLOUD_STYLE_MAP = {s["id"]: s for s in CLOUD_STYLES}

STYLE_METADATA = {
    "face_paint": {
        "title": "Portrait Sketch",
        "subtitle": "Clean illustrated portraits",
        "badge": "Instant",
        "accent": "#f59e0b",
    },
    "hayao": {
        "title": "Sunlit Meadow",
        "subtitle": "Warm painterly frames for photos & video",
        "badge": "Instant",
        "accent": "#10b981",
    },
    "shinkai": {
        "title": "Twilight Sky",
        "subtitle": "Vibrant sky & contrast tones",
        "badge": "Instant",
        "accent": "#6366f1",
    },
    "paprika": {
        "title": "Vivid Dream",
        "subtitle": "Bold high-contrast illustration",
        "badge": "Instant",
        "accent": "#ec4899",
    },
}


def get_available_styles(include_cloud: bool = True) -> List[Dict[str, str]]:
    """Return Cloud HD presets (FLUX.1 Kontext ZeroGPU), ONNX models, and OpenCV styles."""
    styles: List[Dict[str, str]] = []

    if include_cloud:
        for s in CLOUD_STYLES:
            styles.append({k: v for k, v in s.items() if k not in ("prompt", "qwen_lora")})

    if MODEL_DIR.exists():
        for onnx_file in sorted(MODEL_DIR.glob("*.onnx")):
            stem = onnx_file.stem
            lower = stem.lower()
            meta = None
            for key, info in STYLE_METADATA.items():
                if key in lower:
                    meta = info
                    break
            if meta is None:
                meta = {
                    "title": stem.replace("_", " ").title(),
                    "subtitle": f"AnimeGAN ONNX model ({onnx_file.name})",
                    "badge": "Instant",
                    "accent": "#8b5cf6",
                }
            styles.append(
                {
                    "id": stem,
                    "title": meta["title"],
                    "subtitle": meta["subtitle"],
                    "badge": meta["badge"],
                    "accent": meta["accent"],
                    "type": "onnx",
                    "filename": onnx_file.name,
                }
            )

    styles.append(
        {
            "id": "opencv_comic",
            "title": "Ink Linework",
            "subtitle": "Crisp comic ink outlines",
            "badge": "Instant",
            "accent": "#06b6d4",
            "type": "opencv",
            "filename": "built-in",
        }
    )
    styles.append(
        {
            "id": "opencv_cel",
            "title": "Flat Cel",
            "subtitle": "Smooth cel-shaded illustration",
            "badge": "Instant",
            "accent": "#a855f7",
            "type": "opencv",
            "filename": "built-in",
        }
    )
    return styles



def _validate_safe_provider_url(url: str, allowed_hosts=None) -> str:
    """P0 #8: Validate provider download URLs against SSRF (scheme, allowlist, private IP block)."""
    import ipaddress
    import socket
    from urllib.parse import urlparse

    parsed = urlparse(str(url or "").strip())
    if parsed.scheme != "https":
        raise RuntimeError(f"Blocked non-HTTPS provider URL scheme: {parsed.scheme!r}")
    host = (parsed.hostname or "").lower().strip(".")
    if not host:
        raise RuntimeError("Blocked provider URL with missing hostname.")

    allowed_suffixes = (".hf.space", ".huggingface.co", ".hf.co", ".gradio.live")
    allowed_exact = {"huggingface.co", "hf.co"}
    if allowed_hosts:
        for h in allowed_hosts:
            if h:
                allowed_exact.add(str(h).lower().strip("."))

    if not (host in allowed_exact or any(host.endswith(suf) for suf in allowed_suffixes)):
        raise RuntimeError(f"Blocked untrusted provider host: {host}")

    # Resolve DNS and reject private, loopback, link-local, or reserved IPs
    try:
        infos = socket.getaddrinfo(host, parsed.port or 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise RuntimeError(f"Could not resolve provider host '{host}': {exc}")
    for _, _, _, _, sockaddr in infos:
        ip = ipaddress.ip_address(sockaddr[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise RuntimeError(f"Blocked private/reserved provider IP: {ip}")
    return parsed.geturl()


def _safe_provider_download(url: str, headers=None, timeout: int = 60, max_bytes: int = 35 * 1024 * 1024, allowed_hosts=None) -> bytes:
    """Download bytes from a verified AI provider URL with redirect validation, header stripping, and size cap."""
    from urllib.parse import urljoin, urlparse

    current_url = _validate_safe_provider_url(url, allowed_hosts=allowed_hosts)
    req_headers = dict(headers or {})
    orig_host = (urlparse(current_url).hostname or "").lower()

    for _ in range(4):
        with requests.get(current_url, headers=req_headers, timeout=timeout, stream=True, allow_redirects=False) as resp:
            if resp.status_code in (301, 302, 303, 307, 308):
                loc = resp.headers.get("Location")
                if not loc:
                    raise RuntimeError("Provider redirect missing Location header.")
                next_url = urljoin(current_url, loc)
                current_url = _validate_safe_provider_url(next_url, allowed_hosts=allowed_hosts)
                # Strip Authorization header if redirecting to a different host
                if (urlparse(current_url).hostname or "").lower() != orig_host:
                    req_headers.pop("Authorization", None)
                continue
            if not resp.ok:
                raise RuntimeError(f"Failed to download output ({resp.status_code})")
            chunks = []
            total = 0
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                total += len(chunk)
                if total > max_bytes:
                    raise RuntimeError("Provider output exceeded maximum allowed download size.")
                chunks.append(chunk)
            return b"".join(chunks)
    raise RuntimeError("Too many redirects while downloading provider output.")

def _resolve_space_host(space_id: str, hf_token_override: Optional[str] = None) -> str:
    """Resolve the live *.hf.space host URL for a Hugging Face Space."""
    if space_id.startswith("http://") or space_id.startswith("https://"):
        return space_id.rstrip("/")
    if space_id in _SPACE_HOST_CACHE:
        return _SPACE_HOST_CACHE[space_id]

    headers = {}
    hf_token = (hf_token_override or os.getenv("HF_TOKEN", "")).strip()
    if hf_token:
        headers["Authorization"] = f"Bearer {hf_token}"

    resp = requests.get(
        f"https://huggingface.co/api/spaces/{space_id}",
        headers=headers,
        timeout=20,
    )
    if resp.ok:
        host = resp.json().get("host")
        if host:
            _SPACE_HOST_CACHE[space_id] = host.rstrip("/")
            return _SPACE_HOST_CACHE[space_id]

    slug = space_id.replace("/", "-").replace(".", "-").lower()
    host = f"https://{slug}.hf.space"
    _SPACE_HOST_CACHE[space_id] = host
    return host


def _prepare_cloud_input_image(input_path: Path, max_dim: int = 1024) -> Tuple[bytes, Path]:
    """
    Auto-rotate via EXIF, strip all EXIF/GPS metadata, and downscale to <= max_dim
    on the longest edge so Cloud HD uploads are fast and conserve ZeroGPU quota.
    Returns (jpeg_bytes, temp_jpeg_path). Caller should unlink temp_jpeg_path.
    """
    with Image.open(input_path) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode != "RGB":
            im = im.convert("RGB")
        w, h = im.size
        if max(w, h) > max_dim:
            scale = max_dim / float(max(w, h))
            im = im.resize((max(8, int(w * scale)), max(8, int(h * scale))), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=92, optimize=True)
        jpeg_bytes = buf.getvalue()

    tmp_file = tempfile.NamedTemporaryFile(prefix="celora_cloud_", suffix=".jpg", delete=False)
    try:
        tmp_file.write(jpeg_bytes)
        tmp_file.flush()
    finally:
        tmp_file.close()
    return jpeg_bytes, Path(tmp_file.name)


def _decode_gradio_image_output(out_item, host: str, headers: Dict[str, str]) -> np.ndarray:
    """Decode a Gradio image result (data URI, dict with url/path, or URL string) into BGR."""
    if isinstance(out_item, dict):
        if out_item.get("status") == "blocked":
            raise RuntimeError(out_item.get("message") or "Image blocked by safety filter.")
        if out_item.get("image"):
            out_item = out_item["image"]
        else:
            img_url = out_item.get("url")
            if not img_url and out_item.get("path"):
                img_url = f"{host}/gradio_api/file={out_item['path']}"
            out_item = img_url

    if not out_item:
        raise RuntimeError("Cloud Space returned an empty image payload.")

    if isinstance(out_item, str) and out_item.startswith("data:image/"):
        _, b64_part = out_item.split(",", 1)
        raw_bytes = base64.b64decode(b64_part)
    else:
        from urllib.parse import urlparse as _urlparse
        raw_bytes = _safe_provider_download(
            str(out_item),
            headers=headers,
            timeout=60,
            max_bytes=35 * 1024 * 1024,
            allowed_hosts=[_urlparse(host).hostname],
        )

    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    out_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if out_bgr is None:
        raise RuntimeError("Downloaded cloud output could not be decoded as an image.")
    return out_bgr


def _gradio_sse_call(
    host: str,
    endpoint: str,
    payload: Dict[str, object],
    headers: Dict[str, str],
    cancel_check: Optional[Callable[[], bool]] = None,
    timeout: int = 180,
):
    """Submit a Gradio 5 /gradio_api/call/<endpoint> job and stream SSE until complete."""
    call_resp = requests.post(
        f"{host}/gradio_api/call/{endpoint}",
        headers={**headers, "Content-Type": "application/json"},
        json=payload,
        timeout=30,
    )
    if not call_resp.ok:
        raise RuntimeError(
            f"Cloud Space call failed ({call_resp.status_code}): {call_resp.text[:250]}"
        )
    event_id = call_resp.json().get("event_id")
    if not event_id:
        raise RuntimeError(f"Cloud Space did not return an event_id: {call_resp.text[:250]}")

    result_data = None
    last_event = None
    with requests.get(
        f"{host}/gradio_api/call/{endpoint}/{event_id}",
        headers=headers,
        stream=True,
        timeout=timeout,
    ) as stream_resp:
        if not stream_resp.ok:
            raise RuntimeError(
                f"Cloud Space stream failed ({stream_resp.status_code}): {stream_resp.text[:250]}"
            )
        for raw_line in stream_resp.iter_lines(decode_unicode=True):
            _check_cancelled(cancel_check)
            if not raw_line:
                continue
            if raw_line.startswith("event:"):
                last_event = raw_line.split(":", 1)[1].strip()
            elif raw_line.startswith("data:"):
                data_str = raw_line.split(":", 1)[1].strip()
                if last_event == "error":
                    raise RuntimeError(
                        "High-detail studio capacity is busy right now — please try an Instant style."
                        if data_str in ("null", "None", "")
                        else f"ZeroGPU Space error: {data_str}"
                    )
                if last_event == "complete":
                    result_data = json.loads(data_str)
                    break

    _check_cancelled(cancel_check)
    if not result_data:
        raise RuntimeError(
            "Cloud Space finished without returning an image (ZeroGPU quota may be exhausted)."
        )
    return result_data[0] if isinstance(result_data, list) else result_data


def _run_qwen_fast_bgr(
    jpeg_bytes: bytes,
    style: Dict[str, str],
    hf_token_override: Optional[str] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> np.ndarray:
    """Tier 1: 4-step Qwen-Image-Edit-2511 with style-specific LoRA adapter."""
    _check_cancelled(cancel_check)
    host = _resolve_space_host(HF_QWEN_FAST_SPACE, hf_token_override=hf_token_override)
    headers: Dict[str, str] = {}
    hf_token = (hf_token_override or os.getenv("HF_TOKEN", "")).strip()
    if hf_token:
        headers["Authorization"] = f"Bearer {hf_token}"

    b64_uri = "data:image/jpeg;base64," + base64.b64encode(jpeg_bytes).decode("ascii")
    payload = {
        "data": [
            json.dumps([b64_uri]),
            style["prompt"],
            style.get("qwen_lora", "Photo-to-Anime"),
            42,
            True,
            1.0,
            4,
        ]
    }
    out_item = _gradio_sse_call(host, "edit_image", payload, headers, cancel_check=cancel_check)
    return _decode_gradio_image_output(out_item, host, headers)


def _upload_to_gradio_space(host: str, file_path: Path, headers: Dict[str, str]) -> str:
    with open(file_path, "rb") as f:
        up_resp = requests.post(
            f"{host}/gradio_api/upload",
            headers=headers,
            files={"files": (file_path.name, f, "image/jpeg")},
            timeout=60,
        )
    if not up_resp.ok:
        raise RuntimeError(
            f"Cloud Space upload failed ({up_resp.status_code}): {up_resp.text[:250]}"
        )
    return up_resp.json()[0]


def _run_qwen_official_bgr(
    clean_path: Path,
    style: Dict[str, str],
    hf_token_override: Optional[str] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> np.ndarray:
    """Tier 2: Official Qwen/Qwen-Image-Edit Space."""
    _check_cancelled(cancel_check)
    host = _resolve_space_host(HF_QWEN_OFFICIAL_SPACE, hf_token_override=hf_token_override)
    headers: Dict[str, str] = {}
    hf_token = (hf_token_override or os.getenv("HF_TOKEN", "")).strip()
    if hf_token:
        headers["Authorization"] = f"Bearer {hf_token}"

    remote_path = _upload_to_gradio_space(host, clean_path, headers)
    _check_cancelled(cancel_check)
    payload = {
        "data": [
            {"path": remote_path, "orig_name": clean_path.name, "meta": {"_type": "gradio.FileData"}},
            style["prompt"],
            42,
            True,
            4.0,
            28,
            False,
        ]
    }
    out_item = _gradio_sse_call(host, "infer", payload, headers, cancel_check=cancel_check)
    return _decode_gradio_image_output(out_item, host, headers)


def _run_flux_kontext_bgr(
    clean_path: Path,
    style: Dict[str, str],
    hf_token_override: Optional[str] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> np.ndarray:
    """Tier 3: FLUX.1-Kontext-Dev ZeroGPU Space fallback."""
    _check_cancelled(cancel_check)
    host = _resolve_space_host(HF_KONTEXT_SPACE, hf_token_override=hf_token_override)
    headers: Dict[str, str] = {}
    hf_token = (hf_token_override or os.getenv("HF_TOKEN", "")).strip()
    if hf_token:
        headers["Authorization"] = f"Bearer {hf_token}"

    remote_path = _upload_to_gradio_space(host, clean_path, headers)
    _check_cancelled(cancel_check)
    payload = {
        "data": [
            {"path": remote_path, "orig_name": clean_path.name, "meta": {"_type": "gradio.FileData"}},
            style["prompt"],
            42,
            True,
            2.5,
            24,
        ]
    }
    out_item = _gradio_sse_call(host, "infer", payload, headers, cancel_check=cancel_check)
    return _decode_gradio_image_output(out_item, host, headers)


def _run_cloud_hd_bgr(
    input_path: Path,
    style_id: str,
    hf_token_override: Optional[str] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> Tuple[np.ndarray, str]:
    """
    3-tier Cloud HD pipeline with EXIF-stripped <=1024px prep:
      Tier 1: Qwen-Image-Edit-2511 Fast (4-step LoRA)
      Tier 2: Official Qwen/Qwen-Image-Edit
      Tier 3: FLUX.1-Kontext-Dev
    Returns (out_bgr, engine_used_label).
    """
    if requests is None:
        raise RuntimeError("requests is not installed. Run: pip install requests")

    _check_cancelled(cancel_check)
    style = CLOUD_STYLE_MAP[style_id]
    jpeg_bytes, clean_path = _prepare_cloud_input_image(input_path, max_dim=1024)
    errors: List[str] = []

    try:
        tiers = [
            ("Qwen-2511 Fast (4-step)", lambda: _run_qwen_fast_bgr(jpeg_bytes, style, hf_token_override, cancel_check)),
            ("Qwen-Image-Edit", lambda: _run_qwen_official_bgr(clean_path, style, hf_token_override, cancel_check)),
            ("FLUX.1 Kontext", lambda: _run_flux_kontext_bgr(clean_path, style, hf_token_override, cancel_check)),
        ]
        for label, runner in tiers:
            _check_cancelled(cancel_check)
            try:
                out_bgr = runner()
                return out_bgr, label
            except JobCancelledError:
                raise
            except Exception as exc:
                logger.warning("Cloud HD tier '%s' failed: %s", label, exc)
                errors.append(f"{label}: {exc}")
        raise RuntimeError(
            "Celora Studio cloud capacity is busy right now — please try again in a moment."
        )
    finally:
        clean_path.unlink(missing_ok=True)


def _run_cloud_kontext_bgr(
    input_path: Path,
    style_id: str,
    hf_token_override: Optional[str] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> np.ndarray:
    """Backward-compatible wrapper around the 3-tier Cloud HD runner."""
    out_bgr, _ = _run_cloud_hd_bgr(
        input_path, style_id, hf_token_override=hf_token_override, cancel_check=cancel_check
    )
    return out_bgr


def _get_onnx_session(style_id: str):
    """Load and cache an ONNX Runtime InferenceSession with auto-detected layout and fixed shape."""
    if ort is None:
        raise RuntimeError("onnxruntime is not installed. Run: pip install onnxruntime")
    if style_id in _SESSION_CACHE:
        return _SESSION_CACHE[style_id]

    model_path = MODEL_DIR / f"{style_id}.onnx"
    if not model_path.exists():
        matches = [
            p for p in MODEL_DIR.glob("*.onnx") if p.stem.lower() == style_id.lower()
        ]
        if not matches:
            raise FileNotFoundError(f"ONNX model not found: {model_path}")
        model_path = matches[0]

    providers = ["CUDAExecutionProvider", "CPUExecutionProvider"]
    available = ort.get_available_providers()
    active_providers = [p for p in providers if p in available] or ["CPUExecutionProvider"]

    if _SESSION_CACHE:
        _SESSION_CACHE.clear()
        gc.collect()

    sess_opts = ort.SessionOptions()
    sess_opts.enable_mem_pattern = False
    sess_opts.enable_cpu_mem_arena = False
    sess_opts.intra_op_num_threads = 2
    sess_opts.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model_path), sess_options=sess_opts, providers=active_providers)
    inp = session.get_inputs()[0]
    out = session.get_outputs()[0]

    is_nchw = len(inp.shape) == 4 and inp.shape[1] == 3
    if is_nchw:
        h_dim, w_dim = inp.shape[2], inp.shape[3]
    else:
        h_dim, w_dim = inp.shape[1], inp.shape[2]

    fixed_h = h_dim if isinstance(h_dim, int) and h_dim > 0 else None
    fixed_w = w_dim if isinstance(w_dim, int) and w_dim > 0 else None

    _SESSION_CACHE[style_id] = (session, inp.name, out.name, is_nchw, fixed_h, fixed_w)
    return _SESSION_CACHE[style_id]


def _to_multiple_of_32(val: int, min_val: int = 256, max_val: int = int(os.getenv("ONNX_MAX_DIM", "640"))) -> int:
    val = max(min_val, min(val, max_val))
    return max(min_val, val - (val % 32))


def denoise_bgr(img_bgr: np.ndarray, strength: int = 7) -> np.ndarray:
    """OpenCV CIELAB-based colored image denoising."""
    return cv2.fastNlMeansDenoisingColored(img_bgr, None, strength, strength, 7, 21)


def upscale_bgr(img_bgr: np.ndarray, scale: int = 2) -> np.ndarray:
    """2x Image Upscaling via OpenCV DNN SuperRes (if weights exist) or Lanczos4 + unsharp mask."""
    superres_dir = MODEL_DIR / "superres"
    if hasattr(cv2, "dnn_superres") and superres_dir.exists():
        for algo, pattern in (("fsrcnn", "FSRCNN*.pb"), ("edsr", "EDSR*.pb")):
            found = list(superres_dir.glob(pattern))
            if found:
                try:
                    sr = cv2.dnn_superres.DnnSuperResImpl_create()
                    sr.readModel(str(found[0]))
                    sr.setModel(algo, scale)
                    return sr.upsample(img_bgr)
                except Exception:
                    break

    h, w = img_bgr.shape[:2]
    upscaled = cv2.resize(img_bgr, (w * scale, h * scale), interpolation=cv2.INTER_LANCZOS4)
    gaussian = cv2.GaussianBlur(upscaled, (0, 0), 1.5)
    sharpened = cv2.addWeighted(upscaled, 1.35, gaussian, -0.35, 0)
    return np.clip(sharpened, 0, 255).astype(np.uint8)


def match_brightness_bgr(src_bgr: np.ndarray, dst_bgr: np.ndarray) -> np.ndarray:
    """Match average luminance of cartoonized output to the original source image."""
    src_yuv = cv2.cvtColor(src_bgr, cv2.COLOR_BGR2YUV).astype(np.float32)
    dst_yuv = cv2.cvtColor(dst_bgr, cv2.COLOR_BGR2YUV).astype(np.float32)
    diff = np.mean(src_yuv[:, :, 0]) - np.mean(dst_yuv[:, :, 0])
    dst_yuv[:, :, 0] = np.clip(dst_yuv[:, :, 0] + diff * 0.65, 0, 255)
    return cv2.cvtColor(dst_yuv.astype(np.uint8), cv2.COLOR_YUV2BGR)


def _opencv_comic(img_bgr: np.ndarray) -> np.ndarray:
    smooth = img_bgr.copy()
    for _ in range(3):
        smooth = cv2.bilateralFilter(smooth, d=9, sigmaColor=75, sigmaSpace=75)
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    blur = cv2.medianBlur(gray, 5)
    edges = cv2.adaptiveThreshold(
        blur, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, blockSize=9, C=7
    )
    return cv2.bitwise_and(smooth, cv2.cvtColor(edges, cv2.COLOR_GRAY2BGR))


def _opencv_cel(img_bgr: np.ndarray) -> np.ndarray:
    small = cv2.bilateralFilter(img_bgr, d=9, sigmaColor=100, sigmaSpace=100)
    data = np.float32(small).reshape((-1, 3))
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 12, 1.0)
    _, labels, centers = cv2.kmeans(data, 12, None, criteria, 3, cv2.KMEANS_PP_CENTERS)
    quantized = np.uint8(centers)[labels.flatten()].reshape(img_bgr.shape)
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    edges = cv2.adaptiveThreshold(
        cv2.medianBlur(gray, 5), 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, 9, 9
    )
    return cv2.bitwise_and(quantized, cv2.cvtColor(edges, cv2.COLOR_GRAY2BGR))


def _pick_local_fallback_style() -> str:
    """Select the fastest local ONNX model (or OpenCV comic) for video/GIF frame processing."""
    local_styles = get_available_styles(include_cloud=False)
    for s in local_styles:
        if s["type"] == "onnx" and "hayao" in s["id"].lower():
            return s["id"]
    return local_styles[0]["id"]


def _call_hf_onnx_worker(img_bgr: np.ndarray, style_id: str, max_dim: int = 1024) -> Optional[np.ndarray]:
    """Offload still-image ONNX inference to dedicated 16GB RAM Hugging Face Gradio Space."""
    import base64

    if requests is None:
        return None

    worker_url = os.getenv("ONNX_WORKER_URL", "https://jashu507-celora-studio.hf.space").strip().rstrip("/")
    if not worker_url or worker_url.lower() == "local":
        return None

    h, w = img_bgr.shape[:2]
    if max(h, w) > max_dim:
        s = max_dim / max(h, w)
        send_bgr = cv2.resize(img_bgr, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
    else:
        send_bgr = img_bgr

    ok, enc = cv2.imencode(".jpg", send_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
    if not ok:
        raise RuntimeError("Failed to encode image for ONNX worker.")
    b64_in = base64.b64encode(enc.tobytes()).decode("ascii")

    headers = {"Content-Type": "application/json"}
    hf_tok = os.getenv("HF_TOKEN", "").strip()
    if hf_tok:
        headers["Authorization"] = f"Bearer {hf_tok}"
    worker_secret = os.getenv("CELORA_WORKER_SECRET", "").strip()
    if worker_secret:
        headers["X-Celora-Secret"] = worker_secret

    call_resp = requests.post(
        f"{worker_url}/gradio_api/call/stylize",
        headers=headers,
        json={"data": [b64_in, style_id, int(max_dim)]},
        timeout=(10, 45),
    )
    if call_resp.status_code != 200:
        raise RuntimeError(f"ONNX worker rejected request ({call_resp.status_code}): {call_resp.text[:160]}")
    event_id = call_resp.json().get("event_id")
    if not event_id:
        raise RuntimeError("ONNX worker did not return an event_id.")

    sse_resp = requests.get(
        f"{worker_url}/gradio_api/call/stylize/{event_id}",
        headers=headers,
        timeout=(10, 60),
    )
    if sse_resp.status_code != 200:
        raise RuntimeError(f"ONNX worker stream error ({sse_resp.status_code}).")

    result_b64 = None
    event_type = None
    for line in sse_resp.text.splitlines():
        if line.startswith("event:"):
            event_type = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            payload = line.split(":", 1)[1].strip()
            if event_type == "error":
                raise RuntimeError(f"ONNX worker error: {payload[:180]}")
            if event_type == "complete":
                parsed = json.loads(payload)
                if isinstance(parsed, list) and parsed:
                    result_b64 = parsed[0]
                    break
    if not result_b64:
        raise RuntimeError("ONNX worker returned empty output (Space may be sleeping or building).")

    raw_out = base64.b64decode(result_b64)
    arr = np.frombuffer(raw_out, dtype=np.uint8)
    out_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if out_bgr is None:
        raise RuntimeError("Could not decode ONNX worker output image.")
    if out_bgr.shape[:2] != (h, w):
        out_bgr = cv2.resize(out_bgr, (w, h), interpolation=cv2.INTER_CUBIC)
    return out_bgr


def _run_local_onnx_bgr(working: np.ndarray, style_id: str, orig_h: int, orig_w: int, max_dim: int) -> np.ndarray:
    """Run ONNX inference locally on CPU/GPU via onnxruntime."""
    session, inp_name, out_name, is_nchw, fixed_h, fixed_w = _get_onnx_session(style_id)

    pad_top = pad_bottom = pad_left = pad_right = 0
    if fixed_h is not None and fixed_w is not None:
        target_ratio = fixed_w / fixed_h
        orig_ratio = orig_w / orig_h
        if orig_ratio > target_ratio:
            new_h = int(round(orig_w / target_ratio))
            diff = new_h - orig_h
            pad_top = diff // 2
            pad_bottom = diff - pad_top
        elif orig_ratio < target_ratio:
            new_w = int(round(orig_h * target_ratio))
            diff = new_w - orig_w
            pad_left = diff // 2
            pad_right = diff - pad_left

        padded = cv2.copyMakeBorder(
            working, pad_top, pad_bottom, pad_left, pad_right, cv2.BORDER_REFLECT_101
        )
        padded_h, padded_w = padded.shape[:2]
        resized = cv2.resize(padded, (fixed_w, fixed_h), interpolation=cv2.INTER_AREA)
    else:
        local_cap = min(max_dim, int(os.getenv("ONNX_MAX_DIM", "640")))
        scale = min(1.0, local_cap / max(orig_h, orig_w))
        target_w = _to_multiple_of_32(int(orig_w * scale), max_val=local_cap)
        target_h = _to_multiple_of_32(int(orig_h * scale), max_val=local_cap)
        resized = cv2.resize(working, (target_w, target_h), interpolation=cv2.INTER_AREA)

    rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 127.5 - 1.0
    tensor = (
        np.transpose(rgb, (2, 0, 1))[np.newaxis, ...]
        if is_nchw
        else rgb[np.newaxis, ...]
    )

    pred = session.run([out_name], {inp_name: tensor})[0]
    pred = np.squeeze(pred, axis=0)
    if is_nchw:
        pred = np.transpose(pred, (1, 2, 0))
    out_rgb = np.clip((pred + 1.0) * 127.5, 0, 255).astype(np.uint8)
    result = cv2.cvtColor(out_rgb, cv2.COLOR_RGB2BGR)

    if fixed_h is not None and fixed_w is not None:
        result = cv2.resize(result, (padded_w, padded_h), interpolation=cv2.INTER_LANCZOS4)
        y2 = padded_h - pad_bottom if pad_bottom > 0 else padded_h
        x2 = padded_w - pad_right if pad_right > 0 else padded_w
        result = result[pad_top:y2, pad_left:x2]
        if result.shape[:2] != (orig_h, orig_w):
            result = cv2.resize(result, (orig_w, orig_h), interpolation=cv2.INTER_LANCZOS4)
    elif result.shape[:2] != (orig_h, orig_w):
        result = cv2.resize(result, (orig_w, orig_h), interpolation=cv2.INTER_LANCZOS4)

    return result


def stylize_frame_bgr(
    img_bgr: np.ndarray,
    style_id: str,
    denoise: bool = False,
    auto_brightness: bool = False,
    max_dim: int = 1024,
    use_remote: bool = True,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> np.ndarray:
    """Cartoonize a single BGR frame using remote HF ONNX worker (with local fallback) or OpenCV."""
    _check_cancelled(cancel_check)
    if style_id in CLOUD_STYLE_MAP:
        style_id = _pick_local_fallback_style()

    orig_h, orig_w = img_bgr.shape[:2]
    engine_used = "OpenCV" if style_id.startswith("opencv_") else "Local ONNX"
    working = denoise_bgr(img_bgr) if denoise else img_bgr
    _check_cancelled(cancel_check)

    if style_id == "opencv_comic":
        result = _opencv_comic(working)
    elif style_id == "opencv_cel":
        result = _opencv_cel(working)
    else:
        remote_res = None
        if use_remote:
            try:
                remote_res = _call_hf_onnx_worker(working, style_id=style_id, max_dim=max_dim)
            except Exception as exc:
                logger.warning("Remote ONNX worker failed (%s); falling back to local processing.", exc)
                remote_res = None

        _check_cancelled(cancel_check)
        if remote_res is not None:
            result = remote_res
        else:
            try:
                result = _run_local_onnx_bgr(working, style_id=style_id, orig_h=orig_h, orig_w=orig_w, max_dim=max_dim)
            except Exception as local_exc:
                logger.warning("Local ONNX fallback failed (%s); falling back to OpenCV Comic.", local_exc)
                result = _opencv_comic(working)

    if auto_brightness:
        result = match_brightness_bgr(img_bgr, result)
    return result


def _save_ai_tagged_image(output_path: Path, bgr_img, style_id: str = "") -> None:
    """Save AI-styled image with machine-readable EXIF/PNG metadata (EU AI Act Art. 50)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    ext = output_path.suffix.lower()
    note = f"AI-Generated / Edited with Celora Studio ({style_id or 'AI Style'})"
    try:
        from PIL import Image as _PilImage, PngImagePlugin as _PngPlugin
        rgb = cv2.cvtColor(bgr_img, cv2.COLOR_BGR2RGB)
        pil_im = _PilImage.fromarray(rgb)
        if ext == ".png":
            meta = _PngPlugin.PngInfo()
            meta.add_text("Software", "Celora AI Studio")
            meta.add_text("Comment", note)
            meta.add_text("AI-Generated", "true")
            pil_im.save(str(output_path), format="PNG", pnginfo=meta, optimize=True)
            return
        elif ext in (".jpg", ".jpeg", ".webp"):
            exif = pil_im.getexif()
            exif[0x0131] = "Celora AI Studio"   # Software
            exif[0x010E] = note                 # ImageDescription
            fmt = "WEBP" if ext == ".webp" else "JPEG"
            pil_im.save(str(output_path), format=fmt, quality=92, exif=exif.tobytes())
            return
    except Exception:
        pass
    cv2.imwrite(str(output_path), bgr_img)


def cartoonize_image(
    input_path: Path,
    output_path: Path,
    style_id: str,
    auto_brightness: bool = False,
    denoise: bool = False,
    upscale: bool = False,
    hf_token_override: Optional[str] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> Dict[str, object]:
    """Process a single image file (Cloud HD ZeroGPU or ONNX/OpenCV with fallback)."""
    t0 = time.perf_counter()
    _check_cancelled(cancel_check)
    img_bgr = cv2.imread(str(input_path))
    if img_bgr is None:
        raise ValueError(f"Could not read image: {input_path}")

    orig_h, orig_w = img_bgr.shape[:2]
    engine_used = "Celora Fast" if style_id.startswith("opencv_") else "Celora Studio"

    if style_id in CLOUD_STYLE_MAP:
        working_path = input_path
        tmp_clean = None
        try:
            if denoise:
                cleaned = denoise_bgr(img_bgr)
                _check_cancelled(cancel_check)
                tmp_clean = Path(tempfile.gettempdir()) / f"denoise_{input_path.name}.png"
                cv2.imwrite(str(tmp_clean), cleaned)
                working_path = tmp_clean
            try:
                result, engine_used = _run_cloud_hd_bgr(
                    working_path,
                    style_id,
                    hf_token_override=hf_token_override,
                    cancel_check=cancel_check,
                )
            except JobCancelledError:
                raise
            except Exception as cloud_exc:
                _fallback_map = {
                    "cloud_ghibli": "AnimeGANv3_Hayao_36",
                    "cloud_pixar": "face_paint_512_v2_0",
                    "cloud_anime_hd": "Shinkai_53",
                    "cloud_comic": "opencv_comic",
                }
                fb_style = _fallback_map.get(style_id, "AnimeGANv3_Hayao_36")
                logger.warning("Cloud HD busy for %s (%s); falling back to Celora Studio '%s'", style_id, cloud_exc, fb_style)
                result = stylize_frame_bgr(
                    img_bgr,
                    style_id=fb_style,
                    denoise=denoise,
                    auto_brightness=False,
                    use_remote=True,
                    cancel_check=cancel_check,
                )
                engine_used = "Celora Studio"
            if auto_brightness:
                result = match_brightness_bgr(img_bgr, result)
        finally:
            if tmp_clean and tmp_clean.exists():
                tmp_clean.unlink(missing_ok=True)
    else:
        result = stylize_frame_bgr(
            img_bgr,
            style_id=style_id,
            denoise=denoise,
            auto_brightness=auto_brightness,
            use_remote=True,
            cancel_check=cancel_check,
        )

    _check_cancelled(cancel_check)
    if upscale:
        if max(result.shape[:2]) > 1400:
            scale_down = 1400 / max(result.shape[:2])
            result = cv2.resize(
                result,
                (int(result.shape[1] * scale_down), int(result.shape[0] * scale_down)),
                interpolation=cv2.INTER_AREA,
            )
        result = upscale_bgr(result, scale=2)

    _check_cancelled(cancel_check)
    _save_ai_tagged_image(output_path, result, style_id=style_id)
    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "elapsed_s": elapsed,
        "input_size": f"{orig_w}×{orig_h}",
        "output_size": f"{result.shape[1]}×{result.shape[0]}",
        "engine_used": engine_used,
    }


def _get_ffmpeg_exe() -> Optional[str]:
    if imageio_ffmpeg is not None:
        try:
            return imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            pass
    return shutil.which("ffmpeg")


def cartoonize_video(
    input_path: Path,
    output_path: Path,
    style_id: str,
    denoise: bool = False,
    preserve_audio: bool = True,
    also_gif_path: Optional[Path] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> Dict[str, object]:
    """Cartoonize video frames locally (no per-frame remote HTTP calls) with H.264 + FFmpeg audio."""
    t0 = time.perf_counter()
    _check_cancelled(cancel_check)
    if style_id in CLOUD_STYLE_MAP:
        style_id = _pick_local_fallback_style()

    use_remote_frames = os.getenv("ONNX_WORKER_FOR_VIDEO", "false").strip().lower() in ("true", "1", "yes")

    cap = cv2.VideoCapture(str(input_path))
    if not cap.isOpened():
        raise ValueError(f"Could not open video: {input_path}")

    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    out_w = width - (width % 2)
    out_h = height - (height % 2)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_exe = _get_ffmpeg_exe()

    with tempfile.TemporaryDirectory() as tmpdir:
        raw_video = Path(tmpdir) / "silent.mp4"
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(str(raw_video), fourcc, fps, (out_w, out_h))

        gif_frames: List[np.ndarray] = []
        gif_stride = max(1, int(round(fps / 10)))
        frame_idx = 0

        try:
            while True:
                _check_cancelled(cancel_check)
                ret, frame = cap.read()
                if not ret:
                    break
                styled = stylize_frame_bgr(
                    frame,
                    style_id=style_id,
                    denoise=denoise,
                    max_dim=512,
                    use_remote=use_remote_frames,
                    cancel_check=cancel_check,
                )
                if styled.shape[1] != out_w or styled.shape[0] != out_h:
                    styled = cv2.resize(styled, (out_w, out_h))
                writer.write(styled)

                if also_gif_path is not None and frame_idx % gif_stride == 0 and len(gif_frames) < 120:
                    gw = min(480, out_w)
                    gh = int(out_h * (gw / out_w))
                    small_rgb = cv2.cvtColor(
                        cv2.resize(styled, (gw, gh), interpolation=cv2.INTER_AREA),
                        cv2.COLOR_BGR2RGB,
                    )
                    gif_frames.append(small_rgb)
                frame_idx += 1
        finally:
            cap.release()
            writer.release()

        _check_cancelled(cancel_check)
        audio_preserved = False
        if ffmpeg_exe:
            cmd = [ffmpeg_exe, "-y", "-i", str(raw_video)]
            if preserve_audio:
                cmd += [
                    "-i", str(input_path),
                    "-map", "0:v:0",
                    "-map", "1:a:0?",
                    "-c:v", "libx264",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-shortest",
                    str(output_path),
                ]
            else:
                cmd += ["-c:v", "libx264", "-pix_fmt", "yuv420p", str(output_path)]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            if proc.returncode == 0 and output_path.exists():
                audio_preserved = preserve_audio
            else:
                shutil.copy2(raw_video, output_path)
        else:
            shutil.copy2(raw_video, output_path)

        _check_cancelled(cancel_check)
        if also_gif_path is not None and gif_frames:
            also_gif_path.parent.mkdir(parents=True, exist_ok=True)
            _gif_imgs = [Image.fromarray(f) for f in gif_frames]
            _gif_imgs[0].save(
                str(also_gif_path),
                save_all=True,
                append_images=_gif_imgs[1:],
                duration=100,
                loop=0,
                optimize=True,
            )

    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "elapsed_s": elapsed,
        "frames": frame_idx,
        "fps": round(fps, 1),
        "resolution": f"{out_w}×{out_h}",
        "audio_preserved": audio_preserved,
    }


def cartoonize_gif_or_video_to_gif(
    input_path: Path,
    output_gif_path: Path,
    style_id: str,
    denoise: bool = False,
    target_fps: int = 10,
    max_width: int = 480,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> Dict[str, object]:
    """Convert an input GIF or short video clip into a cartoonized looping GIF locally."""
    t0 = time.perf_counter()
    _check_cancelled(cancel_check)
    if style_id in CLOUD_STYLE_MAP:
        style_id = _pick_local_fallback_style()

    use_remote_frames = os.getenv("ONNX_WORKER_FOR_VIDEO", "false").strip().lower() in ("true", "1", "yes")

    ext = input_path.suffix.lower()
    out_frames: List[np.ndarray] = []

    if ext in {".gif", ".jpg", ".jpeg", ".png", ".webp"}:  # Fix-1: still photo -> 1-frame GIF
        pil_img = Image.open(input_path)
        frame_durations_ms: List[int] = []
        default_ms = max(40, int(1000 / max(target_fps, 1)))
        frame_count = getattr(pil_img, "n_frames", 1)
        for idx in range(min(frame_count, 150)):
            _check_cancelled(cancel_check)
            pil_img.seek(idx)
            frame_durations_ms.append(max(40, int(pil_img.info.get("duration", default_ms) or default_ms)))
            rgb = np.array(pil_img.convert("RGB"))
            bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
            h, w = bgr.shape[:2]
            if w > max_width:
                nh = int(h * (max_width / w))
                bgr = cv2.resize(bgr, (max_width, nh), interpolation=cv2.INTER_AREA)
            styled = stylize_frame_bgr(
                bgr,
                style_id=style_id,
                denoise=denoise,
                max_dim=max_width,
                use_remote=use_remote_frames,
                cancel_check=cancel_check,
            )
            out_frames.append(cv2.cvtColor(styled, cv2.COLOR_BGR2RGB))
        gif_duration_param = frame_durations_ms if len(frame_durations_ms) == len(out_frames) else default_ms
    else:
        cap = cv2.VideoCapture(str(input_path))
        if not cap.isOpened():
            raise ValueError(f"Could not open media file: {input_path}")
        src_fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
        stride = max(1, int(round(src_fps / max(target_fps, 1))))
        idx = 0
        try:
            while len(out_frames) < 120:
                _check_cancelled(cancel_check)
                ret, frame = cap.read()
                if not ret:
                    break
                if idx % stride == 0:
                    h, w = frame.shape[:2]
                    if w > max_width:
                        nh = int(h * (max_width / w))
                        frame = cv2.resize(frame, (max_width, nh), interpolation=cv2.INTER_AREA)
                    styled = stylize_frame_bgr(
                        frame,
                        style_id=style_id,
                        denoise=denoise,
                        max_dim=max_width,
                        use_remote=use_remote_frames,
                        cancel_check=cancel_check,
                    )
                    out_frames.append(cv2.cvtColor(styled, cv2.COLOR_BGR2RGB))
                idx += 1
        finally:
            cap.release()
        gif_duration_param = max(40, int(1000 / max(target_fps, 1)))

    _check_cancelled(cancel_check)
    if not out_frames:
        raise ValueError("No frames could be extracted from the uploaded file.")

    output_gif_path.parent.mkdir(parents=True, exist_ok=True)
    _pil_out = [Image.fromarray(f) for f in out_frames]
    _pil_out[0].save(
        str(output_gif_path),
        save_all=True,
        append_images=_pil_out[1:],
        duration=gif_duration_param,
        loop=0,
        optimize=True,
    )
    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "elapsed_s": elapsed,
        "frames": len(out_frames),
        "fps": target_fps,
    }


def check_video_duration(input_path: Path, max_seconds: float = 12.0) -> Tuple[float, int]:
    """Return (duration_sec, frame_count); raise ValueError if video exceeds max_seconds."""
    cap = cv2.VideoCapture(str(input_path))
    if not cap.isOpened():
        raise ValueError("Could not read uploaded video file.")
    fps = cap.get(cv2.CAP_PROP_FPS) or 24.0
    frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    cap.release()
    dur = frames / fps if fps > 0 else 0.0
    if dur > max_seconds:
        raise ValueError(
            f"Video is {dur:.1f}s long. Max allowed length on free hosting is {int(max_seconds)}s."
        )
    return dur, frames


# =============================================================================
# Phase 2: Smart Auto-Masks (Subject / Sky / Background) & Generative Remove
# =============================================================================

def generate_auto_mask_png(img_bgr: np.ndarray, target: str = "subject", use_worker: bool = True) -> bytes:
    """
    Smart Auto-Masking (Subject, Sky, Background) with 16GB HF Space neural RMBG-1.4 offload
    and fast local OpenCV fallback when the worker is unavailable.
    Returns grayscale PNG bytes (255 = masked region, 0 = excluded) with feathered edges.
    """
    import base64

    target = (target or "subject").strip().lower()
    if target not in ("subject", "sky", "background", "skin", "hair", "clothes"):
        target = "subject"

    orig_h, orig_w = img_bgr.shape[:2]

    # 1. Try 16GB Hugging Face Space neural RMBG-1.4 auto-mask first (zero Render RAM)
    if use_worker:
        try:
            send_bgr = img_bgr
            if max(orig_h, orig_w) > 1024:
                s0 = 1024.0 / float(max(orig_h, orig_w))
                send_bgr = cv2.resize(
                    img_bgr,
                    (max(32, int(round(orig_w * s0))), max(32, int(round(orig_h * s0)))),
                    interpolation=cv2.INTER_AREA,
                )
            ok_e, enc_in = cv2.imencode(".jpg", send_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
            if ok_e:
                b64_in = base64.b64encode(enc_in.tobytes()).decode("ascii")
                res_b64 = _call_hf_space_fn("auto_mask", [b64_in, target], timeout_sec=45)
                if res_b64:
                    if "," in res_b64:
                        res_b64 = res_b64.split(",", 1)[1]
                    raw_out = base64.b64decode(res_b64)
                    dec = cv2.imdecode(np.frombuffer(raw_out, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
                    if dec is not None and dec.size > 0:
                        return raw_out
        except Exception as exc:
            logger.warning("16GB Space auto-mask offload unavailable (%s); using local OpenCV fallback.", exc)
    max_work = 480
    scale = min(1.0, max_work / float(max(orig_h, orig_w)))
    work_w = max(32, int(round(orig_w * scale)))
    work_h = max(32, int(round(orig_h * scale)))
    work = cv2.resize(img_bgr, (work_w, work_h), interpolation=cv2.INTER_AREA) if scale < 1.0 else img_bgr.copy()

    if target == "sky":
        hsv = cv2.cvtColor(work, cv2.COLOR_BGR2HSV)
        gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
        gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
        grad = cv2.magnitude(gx, gy)
        low_grad = grad < 38.0

        h_ch, s_ch, v_ch = cv2.split(hsv)
        # Blue/cyan sky, bright overcast sky, or warm sunset sky in upper region
        blue_sky = (h_ch >= 85) & (h_ch <= 135) & (s_ch >= 22) & (v_ch >= 75)
        overcast_sky = (s_ch <= 55) & (v_ch >= 145)
        sunset_sky = ((h_ch <= 30) | (h_ch >= 155)) & (v_ch >= 120) & (s_ch >= 25)
        cand = ((blue_sky | overcast_sky | sunset_sky) & low_grad).astype(np.uint8) * 255

        # Restrict primarily to upper 78% of frame
        cand[int(work_h * 0.78):, :] = 0
        k_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
        cand = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, k_close)

        # Keep connected components that touch the top 10% of the image
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
        sky_mask = np.zeros((work_h, work_w), dtype=np.uint8)
        top_band = max(4, int(work_h * 0.10))
        top_labels = set(np.unique(labels[:top_band, :])) - {0}
        min_area = int(work_h * work_w * 0.015)
        for lbl in top_labels:
            if stats[lbl, cv2.CC_STAT_AREA] >= min_area:
                sky_mask[labels == lbl] = 255

        if not np.any(sky_mask):
            # Graceful fallback: soft upper-third sky gradient
            yy = np.linspace(1.0, 0.0, work_h, dtype=np.float32)[:, None]
            grad_mask = np.clip((yy - 0.55) / 0.45, 0.0, 1.0)
            alpha = (grad_mask * 255.0).astype(np.uint8)
            alpha = np.repeat(alpha, work_w, axis=1)
        else:
            alpha = cv2.GaussianBlur(sky_mask, (11, 11), 0)
    else:
        # Subject / Background via GrabCut initialized with center + border prior
        gc_mask = np.full((work_h, work_w), cv2.GC_PR_BGD, dtype=np.uint8)
        bx = max(4, int(work_w * 0.07))
        by = max(4, int(work_h * 0.07))
        gc_mask[:by, :] = cv2.GC_BGD
        gc_mask[-by:, :] = cv2.GC_BGD
        gc_mask[:, :bx] = cv2.GC_BGD
        gc_mask[:, -bx:] = cv2.GC_BGD

        fx1, fx2 = int(work_w * 0.20), int(work_w * 0.80)
        fy1, fy2 = int(work_h * 0.15), int(work_h * 0.88)
        gc_mask[fy1:fy2, fx1:fx2] = cv2.GC_PR_FGD

        bgd_model = np.zeros((1, 65), np.float64)
        fgd_model = np.zeros((1, 65), np.float64)
        try:
            cv2.grabCut(work, gc_mask, None, bgd_model, fgd_model, 3, cv2.GC_INIT_WITH_MASK)
            fg = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
        except Exception:
            fg = np.zeros((work_h, work_w), dtype=np.uint8)
            cv2.ellipse(fg, (work_w // 2, work_h // 2), (int(work_w * 0.32), int(work_h * 0.38)), 0, 0, 360, 255, -1)

        if np.count_nonzero(fg) < int(work_h * work_w * 0.02):
            fg = np.zeros((work_h, work_w), dtype=np.uint8)
            cv2.ellipse(fg, (work_w // 2, work_h // 2), (int(work_w * 0.32), int(work_h * 0.38)), 0, 0, 360, 255, -1)

        k_clean = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
        fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, k_clean)
        fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
        alpha = cv2.GaussianBlur(fg, (9, 9), 0)
        if target == "background":
            alpha = 255 - alpha

    if target in ("skin", "hair", "clothes"):
        # Batch M local heuristic fallback (worker path is primary):
        # skin colour range / dark-hair region / subject-minus-skin-hair,
        # intersected with the subject alpha computed above. When the sky
        # branch ran alpha is sky, so recompute a plain skin mask instead.
        ycrcb = cv2.cvtColor(work, cv2.COLOR_BGR2YCrCb)
        skin = cv2.inRange(ycrcb, np.array([35, 132, 76], dtype=np.uint8), np.array([250, 178, 130], dtype=np.uint8))
        k5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        skin = cv2.morphologyEx(cv2.morphologyEx(skin, cv2.MORPH_OPEN, k5), cv2.MORPH_CLOSE, k5)
        subj = (alpha > 110).astype(np.uint8) * 255 if target != "background" else np.full_like(alpha, 255)
        if target == "skin":
            alpha = cv2.bitwise_and(skin, subj)
        elif target == "hair":
            hsv = cv2.cvtColor(work, cv2.COLOR_BGR2HSV)
            dark = cv2.inRange(hsv, np.array([0, 0, 0], dtype=np.uint8), np.array([180, 255, 105], dtype=np.uint8))
            cand = cv2.bitwise_and(cv2.bitwise_and(dark, subj), cv2.bitwise_not(skin))
            cand[int(work_h * 0.72):, :] = 0
            alpha = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
        else:
            hsv = cv2.cvtColor(work, cv2.COLOR_BGR2HSV)
            dark = cv2.inRange(hsv, np.array([0, 0, 0], dtype=np.uint8), np.array([180, 255, 105], dtype=np.uint8))
            hair = cv2.bitwise_and(cv2.bitwise_and(dark, subj), cv2.bitwise_not(skin))
            hair[int(work_h * 0.72):, :] = 0
            alpha = cv2.bitwise_and(subj, cv2.bitwise_not(cv2.bitwise_or(skin, hair)))
            alpha[:int(work_h * 0.18), :] = 0
            alpha = cv2.morphologyEx(alpha, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
            if np.count_nonzero(alpha > 110) < int(work_h * work_w * 0.002):
                # GrabCut subject can collapse on flat scenes; clothes are
                # still the non-skin/non-hair lower frame.
                alpha = cv2.bitwise_not(cv2.bitwise_or(skin, hair))
                alpha[:int(work_h * 0.45), :] = 0
                alpha = cv2.morphologyEx(alpha, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
        alpha = cv2.GaussianBlur(alpha, (7, 7), 0)

    # Output mask sized cleanly up to 768px for fast client compositing
    out_scale = min(1.0, 768.0 / float(max(orig_h, orig_w)))
    out_w = max(32, int(round(orig_w * out_scale)))
    out_h = max(32, int(round(orig_h * out_scale)))
    if (out_w, out_h) != (work_w, work_h):
        alpha = cv2.resize(alpha, (out_w, out_h), interpolation=cv2.INTER_LINEAR)

    ok_enc, enc = cv2.imencode(".png", alpha)
    if not ok_enc:
        raise RuntimeError("Failed to encode auto-mask PNG.")
    return enc.tobytes()


def seamless_heal_bgr(
    img_bgr: np.ndarray,
    mask_bin: np.ndarray,
    radius: int = 7,
    method: str = "telea",
) -> np.ndarray:
    """Enhanced OpenCV inpainting with feathered mask boundary blending."""
    flag = cv2.INPAINT_NS if (method or "").strip().lower() == "ns" else cv2.INPAINT_TELEA
    healed = cv2.inpaint(img_bgr, mask_bin, max(3, min(15, int(radius))), flag)
    # Feathered edge blend so unmasked pixels stay 100% untouched
    feather = cv2.GaussianBlur(mask_bin.astype(np.float32) / 255.0, (9, 9), 0)
    feather = np.clip(feather * 1.15, 0.0, 1.0)[..., None]
    blended = (healed.astype(np.float32) * feather + img_bgr.astype(np.float32) * (1.0 - feather))
    return np.clip(blended, 0, 255).astype(np.uint8)


def lama_remove_bgr(img_bgr: np.ndarray, mask_bin: np.ndarray, use_worker: bool = True) -> Tuple[np.ndarray, str]:
    """Batch M Magic Eraser: HF LaMa inpaint, Telea fallback.

    Returns (result, engine_used) engine_used in {'lama', 'telea_fallback'}.
    Only feathered masked pixels change; unmasked pixels stay original.
    """
    h, w = img_bgr.shape[:2]
    if use_worker:
        try:
            import base64 as _b64
            send = img_bgr
            send_mask = mask_bin
            if max(h, w) > 1600:
                s0 = 1600.0 / float(max(h, w))
                send = cv2.resize(img_bgr, (max(32, int(round(w * s0))), max(32, int(round(h * s0)))), interpolation=cv2.INTER_AREA)
                send_mask = cv2.resize(mask_bin, (send.shape[1], send.shape[0]), interpolation=cv2.INTER_NEAREST)
            ok_i, enc_i = cv2.imencode(".jpg", send, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            ok_m, enc_m = cv2.imencode(".png", send_mask)
            if ok_i and ok_m:
                raw = _call_hf_space_fn(
                    "inpaint",
                    [_b64.b64encode(enc_i.tobytes()).decode("ascii"), _b64.b64encode(enc_m.tobytes()).decode("ascii")],
                    timeout_sec=90,
                )
                if raw:
                    parsed = json.loads(raw) if raw.strip().startswith("{") else {"image_b64": raw, "engine_used": "lama"}
                    img_b64 = parsed.get("image_b64", "")
                    if "," in img_b64:
                        img_b64 = img_b64.split(",", 1)[1]
                    dec = cv2.imdecode(np.frombuffer(_b64.b64decode(img_b64), dtype=np.uint8), cv2.IMREAD_COLOR)
                    if dec is not None and dec.size > 0:
                        if dec.shape[:2] != (h, w):
                            dec = cv2.resize(dec, (w, h), interpolation=cv2.INTER_LINEAR)
                        feather = np.clip(cv2.GaussianBlur(mask_bin.astype(np.float32) / 255.0, (9, 9), 0) * 1.15, 0.0, 1.0)[..., None]
                        out = np.clip(dec.astype(np.float32) * feather + img_bgr.astype(np.float32) * (1.0 - feather), 0, 255).astype(np.uint8)
                        return out, ("lama" if parsed.get("engine_used") == "lama" else "telea_fallback")
        except Exception as exc:
            logger.warning("LaMa worker unavailable (%s); Telea fallback.", exc)
    return seamless_heal_bgr(img_bgr, mask_bin, radius=9, method="telea"), "telea_fallback"



def generative_remove_bgr(
    img_bgr: np.ndarray,
    mask_bin: np.ndarray,
    prompt_hint: str = "",
    hf_token_override: Optional[str] = None,
) -> Tuple[np.ndarray, str]:
    """
    Phase 2 Generative AI Object Remove:
    1. Marks the masked area on a temp guide image and calls the Cloud HD edit pipeline
       (respecting hf_token_override from the user's Pro Render Engine Switch).
    2. Composites ONLY the feathered masked pixels back onto the original full-res image.
    3. Gracefully falls back to seamless_heal_bgr if cloud capacity is temporarily busy.
    Returns (result_bgr, engine_used) where engine_used is 'ai' or 'heal_fallback'.
    """
    h, w = img_bgr.shape[:2]
    hint_clean = (prompt_hint or "").strip()
    prompt = (
        "Seamlessly remove the bright magenta highlighted region and reconstruct the natural "
        "background texture, lighting, shadows, and perspective to match the surrounding photo. "
        "Keep every other part of the image completely identical and unchanged."
    )
    if hint_clean:
        prompt += f" Fill context: {hint_clean}."

    guide = img_bgr.copy()
    guide[mask_bin > 0] = (255, 0, 255)  # Bright magenta BGR guide

    tmp_in = None
    clean_path = None
    try:
        if requests is None:
            raise RuntimeError("requests unavailable")
        fd_tmp, tmp_name = tempfile.mkstemp(prefix="celora_rem_", suffix=".jpg")
        os.close(fd_tmp)
        tmp_in = Path(tmp_name)
        cv2.imwrite(str(tmp_in), guide, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
        _, clean_path = _prepare_cloud_input_image(tmp_in, max_dim=1024)
        style_dict = {"prompt": prompt}

        gen_bgr = None
        for runner in (
            lambda: _run_qwen_official_bgr(clean_path, style_dict, hf_token_override, None),
            lambda: _run_flux_kontext_bgr(clean_path, style_dict, hf_token_override, None),
        ):
            try:
                gen_bgr = runner()
                if gen_bgr is not None and gen_bgr.size > 0:
                    break
            except Exception as exc:
                logger.warning("Generative remove tier failed: %s", exc)

        if gen_bgr is None:
            raise RuntimeError("Cloud generative remove unavailable")

        if gen_bgr.shape[:2] != (h, w):
            gen_bgr = cv2.resize(gen_bgr, (w, h), interpolation=cv2.INTER_LANCZOS4)

        feather = cv2.GaussianBlur(mask_bin.astype(np.float32) / 255.0, (13, 13), 0)
        feather = np.clip(feather * 1.2, 0.0, 1.0)[..., None]
        blended = (gen_bgr.astype(np.float32) * feather + img_bgr.astype(np.float32) * (1.0 - feather))
        return np.clip(blended, 0, 255).astype(np.uint8), "ai"
    except Exception as exc:
        logger.warning("Generative remove falling back to seamless heal: %s", exc)
        return seamless_heal_bgr(img_bgr, mask_bin, radius=9, method="telea"), "heal_fallback"
    finally:
        if tmp_in is not None:
            tmp_in.unlink(missing_ok=True)
        if clean_path is not None:
            clean_path.unlink(missing_ok=True)


# =============================================================================
# Phase 3: AI Portrait Retouch & Generative Expand (Outpaint)
# =============================================================================

def _detect_faces_bgr(img_bgr: np.ndarray) -> List[Tuple[int, int, int, int]]:
    """Fast Haar cascade face detection returning list of (x, y, w, h)."""
    try:
        cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        clf = cv2.CascadeClassifier(cascade_path)
        if clf.empty():
            return []
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        h, w = gray.shape[:2]
        scale = min(1.0, 640.0 / float(max(h, w)))
        small = cv2.resize(gray, (max(32, int(w * scale)), max(32, int(h * scale)))) if scale < 1.0 else gray
        faces = clf.detectMultiScale(small, scaleFactor=1.12, minNeighbors=4, minSize=(28, 28))
        out = []
        for (fx, fy, fw, fh) in faces:
            out.append((
                int(round(fx / scale)),
                int(round(fy / scale)),
                int(round(fw / scale)),
                int(round(fh / scale)),
            ))
        return out
    except Exception:
        return []


def retouch_portrait_bgr(
    img_bgr: np.ndarray,
    smooth: int = 35,
    blemish: int = 25,
    brighten: int = 15,
    eyes: int = 25,
    teeth: int = 15,
    hair: int = 0,
    master: int = 100,
    use_worker: bool = True,
) -> Tuple[np.ndarray, int]:
    """
    Phase 3 Skin & Face-Aware Portrait Retouch:
    - Edge-preserving skin smoothing strictly within skin-tone YCrCb mask (keeps hair/eyes sharp)
    - Local blemish spot lifting
    - Subtle face relight/glow
    - Eye clarity pop + smile brightening inside detected face regions
    Returns (retouched_bgr, faces_detected).
    """
    smooth = max(0, min(100, int(smooth)))
    blemish = max(0, min(100, int(blemish)))
    brighten = max(0, min(100, int(brighten)))
    eyes = max(0, min(100, int(eyes)))
    teeth = max(0, min(100, int(teeth)))
    hair = max(0, min(100, int(hair)))
    master = max(0, min(100, int(master)))
    # Identity guard: never allow full-strength skin erase; cap effective smooth.
    smooth = min(smooth, 85)

    # Try 16GB Hugging Face Space offload first (zero Render RAM, zero API quota)
    if use_worker:
        try:
            import base64 as _b64
            ok_e, enc_in = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 93])
            if ok_e:
                b64_in = _b64.b64encode(enc_in.tobytes()).decode("ascii")
                raw_res = _call_hf_space_fn("retouch", [b64_in, smooth, blemish, brighten, eyes, teeth, hair, master], timeout_sec=60)
                if raw_res:
                    parsed = json.loads(raw_res) if raw_res.strip().startswith("{") else {"image_b64": raw_res, "faces": 0}
                    img_b64 = parsed.get("image_b64", "")
                    if "," in img_b64:
                        img_b64 = img_b64.split(",", 1)[1]
                    dec = cv2.imdecode(np.frombuffer(_b64.b64decode(img_b64), dtype=np.uint8), cv2.IMREAD_COLOR)
                    if dec is not None and dec.size > 0:
                        return dec, int(parsed.get("faces", 0))
        except Exception as exc:
            logger.warning("16GB Space retouch offload unavailable (%s); using local fallback.", exc)

    h, w = img_bgr.shape[:2]
    out = img_bgr.astype(np.float32)
    faces = _detect_faces_bgr(img_bgr)

    # 1. Build skin-tone mask in YCrCb space (works across diverse skin tones)
    ycrcb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2YCrCb)
    skin_bin = cv2.inRange(ycrcb, np.array([35, 132, 76], dtype=np.uint8), np.array([250, 178, 130], dtype=np.uint8))
    k_morph = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    skin_bin = cv2.morphologyEx(skin_bin, cv2.MORPH_OPEN, k_morph)
    skin_bin = cv2.morphologyEx(skin_bin, cv2.MORPH_CLOSE, k_morph)

    # Exclude eye/eyebrow/lip high-edge regions from skin smoothing so features stay sharp
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 55, 140)
    edges = cv2.dilate(edges, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)
    skin_clean = cv2.bitwise_and(skin_bin, cv2.bitwise_not(edges))
    skin_alpha = cv2.GaussianBlur(skin_clean.astype(np.float32) / 255.0, (11, 11), 0)[..., None]

    # 2. Blemish Clear (median-filtered local spot lift inside skin)
    if blemish > 0:
        med_k = 7 if max(h, w) < 1000 else 11
        med = cv2.medianBlur(img_bgr, med_k).astype(np.float32)
        # Only lift small localized high-frequency spots
        diff = np.abs(out - med)
        spot_mask = np.clip((np.mean(diff, axis=2, keepdims=True) - 8.0) / 28.0, 0.0, 1.0)
        b_alpha = skin_alpha * spot_mask * (blemish / 100.0) * 0.75
        out = out * (1.0 - b_alpha) + med * b_alpha

    # 3. Skin Smooth (edge-preserving bilateral filter blended into clean skin)
    if smooth > 0:
        base_u8 = np.clip(out, 0, 255).astype(np.uint8)
        d_val = 9 if max(h, w) < 1200 else 11
        sigma = 25 + int(smooth * 0.65)
        bilat = cv2.bilateralFilter(base_u8, d_val, sigma, sigma).astype(np.float32)
        s_alpha = skin_alpha * (smooth / 100.0) * 0.72
        out = out * (1.0 - s_alpha) + bilat * s_alpha

    # 4. Face Relight / Glow
    if brighten > 0:
        face_mask = np.zeros((h, w), dtype=np.float32)
        if faces:
            for (fx, fy, fw, fh) in faces:
                cx, cy = fx + fw // 2, fy + fh // 2
                cv2.ellipse(face_mask, (cx, cy), (int(fw * 0.62), int(fh * 0.72)), 0, 0, 360, 1.0, -1)
            face_mask = cv2.GaussianBlur(face_mask, (0, 0), max(9, int(min(h, w) * 0.03)))[..., None]
        else:
            face_mask = skin_alpha
        gain = 1.0 + (brighten / 100.0) * 0.18
        warm_b = (brighten / 100.0) * 3.0
        lifted = out * gain
        lifted[..., 2] += warm_b
        out = out * (1.0 - face_mask) + lifted * face_mask

    # 5. Eye & Detail Pop + Smile/Teeth Brighten inside detected faces
    if faces and (eyes > 0 or teeth > 0):
        cur_u8 = np.clip(out, 0, 255).astype(np.uint8)
        for (fx, fy, fw, fh) in faces:
            if eyes > 0:
                ex1 = max(0, fx + int(fw * 0.14))
                ex2 = min(w, fx + int(fw * 0.86))
                ey1 = max(0, fy + int(fh * 0.22))
                ey2 = min(h, fy + int(fh * 0.50))
                if ex2 > ex1 + 8 and ey2 > ey1 + 8:
                    roi = cur_u8[ey1:ey2, ex1:ex2].astype(np.float32)
                    blur = cv2.GaussianBlur(roi, (0, 0), 1.6)
                    amt = (eyes / 100.0) * 0.85
                    sharp = np.clip(roi + (roi - blur) * amt + (eyes / 100.0) * 5.0, 0, 255)
                    # Feathered mask for eye band
                    em = np.zeros((ey2 - ey1, ex2 - ex1), dtype=np.float32)
                    cv2.ellipse(em, ((ex2 - ex1) // 2, (ey2 - ey1) // 2), ((ex2 - ex1) // 2, (ey2 - ey1) // 2), 0, 0, 360, 1.0, -1)
                    em = cv2.GaussianBlur(em, (9, 9), 0)[..., None]
                    out[ey1:ey2, ex1:ex2] = out[ey1:ey2, ex1:ex2] * (1.0 - em) + sharp * em

            if teeth > 0:
                mx1 = max(0, fx + int(fw * 0.25))
                mx2 = min(w, fx + int(fw * 0.75))
                my1 = max(0, fy + int(fh * 0.65))
                my2 = min(h, fy + int(fh * 0.90))
                if mx2 > mx1 + 8 and my2 > my1 + 8:
                    m_roi = np.clip(out[my1:my2, mx1:mx2], 0, 255).astype(np.uint8)
                    hsv_m = cv2.cvtColor(m_roi, cv2.COLOR_BGR2HSV).astype(np.float32)
                    # Bright, low-to-medium saturation tooth candidates
                    t_cand = ((hsv_m[..., 2] > 145) & (hsv_m[..., 1] < 95)).astype(np.float32)
                    t_cand = cv2.GaussianBlur(t_cand, (5, 5), 0)
                    strength = (teeth / 100.0)
                    hsv_m[..., 1] = np.clip(hsv_m[..., 1] * (1.0 - 0.55 * strength * t_cand), 0, 255)
                    hsv_m[..., 2] = np.clip(hsv_m[..., 2] + 22.0 * strength * t_cand, 0, 255)
                    bright_m = cv2.cvtColor(hsv_m.astype(np.uint8), cv2.COLOR_HSV2BGR).astype(np.float32)
                    out[my1:my2, mx1:mx2] = bright_m

    # 6. Hair shine/detail: dark, non-skin region above/around faces (heuristic).
    if hair > 0:
        hsv_h = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
        hair_bin = cv2.inRange(hsv_h, np.array([0, 0, 0], np.uint8), np.array([180, 255, 95], np.uint8))
        hair_bin = cv2.bitwise_and(hair_bin, cv2.bitwise_not(skin_bin))
        if faces:
            zone = np.zeros((h, w), np.uint8)
            for (fx, fy, fw, fh) in faces:
                cv2.ellipse(zone, (fx + fw // 2, max(0, fy + fh // 3)), (int(fw * 0.85), int(fh * 0.85)), 0, 0, 360, 255, -1)
            hair_bin = cv2.bitwise_and(hair_bin, zone)
        hair_alpha = cv2.GaussianBlur(hair_bin.astype(np.float32) / 255.0, (7, 7), 0)[..., None]
        cur = np.clip(out, 0, 255).astype(np.uint8)
        sharp_h = cv2.detailEnhance(cur, sigma_s=6, sigma_r=0.18).astype(np.float32)
        lifted_h = np.clip(sharp_h * (1.0 + (hair / 100.0) * 0.10) + (hair / 100.0) * 4.0, 0, 255)
        h_a = hair_alpha * (hair / 100.0) * 0.8
        out = out * (1.0 - h_a) + lifted_h * h_a
    result = np.clip(out, 0, 255).astype(np.uint8)
    if master < 100:
        result = cv2.addWeighted(img_bgr, 1.0 - master / 100.0, result, master / 100.0, 0)
    return result, len(faces)


def generative_expand_bgr(
    img_bgr: np.ndarray,
    aspect: str = "16:9",
    pad_pct: int = 22,
    mode: str = "ai",
    prompt_hint: str = "",
    hf_token_override: Optional[str] = None,
) -> Tuple[np.ndarray, str]:
    """
    Phase 3 Generative Expand (Outpaint):
    Expands canvas outward (never crops original image) to target aspect ratio or custom padding.
    - mode='ai': Uses Cloud HD edit pipeline (respecting Pro Render Engine switch) + feathered center preservation.
    - mode='seamless' (or fallback): Multi-scale feathered seamless outpaint over mirrored edge context.
    Returns (expanded_bgr, engine_used).
    """
    h, w = img_bgr.shape[:2]
    aspect_map = {
        "16:9": 16.0 / 9.0,
        "9:16": 9.0 / 16.0,
        "4:5": 4.0 / 5.0,
        "1:1": 1.0,
        "3:2": 3.0 / 2.0,
    }
    aspect_clean = (aspect or "16:9").strip().lower()
    if aspect_clean in aspect_map:
        target_r = aspect_map[aspect_clean]
        cur_r = float(w) / float(max(1, h))
        if cur_r < target_r:
            new_h = h
            new_w = int(round(h * target_r))
        else:
            new_w = w
            new_h = int(round(w / target_r))
        # Ensure meaningful expansion even if aspect already matches closely
        if abs(new_w - w) < max(16, int(w * 0.05)) and abs(new_h - h) < max(16, int(h * 0.05)):
            frac = max(0.10, min(0.40, pad_pct / 100.0))
            new_w = int(round(w * (1.0 + frac * 2.0)))
            new_h = int(round(h * (1.0 + frac * 2.0)))
    else:
        frac = max(0.10, min(0.40, pad_pct / 100.0))
        new_w = int(round(w * (1.0 + frac * 2.0)))
        new_h = int(round(h * (1.0 + frac * 2.0)))

    # Cap max expanded dimension to 2048px to stay fast and memory-safe
    max_exp = 2048
    if max(new_w, new_h) > max_exp:
        s = max_exp / float(max(new_w, new_h))
        new_w = max(64, int(round(new_w * s)))
        new_h = max(64, int(round(new_h * s)))
        w = max(32, int(round(w * s)))
        h = max(32, int(round(h * s)))
        img_bgr = cv2.resize(img_bgr, (w, h), interpolation=cv2.INTER_AREA)

    pad_left = max(0, (new_w - w) // 2)
    pad_right = max(0, new_w - w - pad_left)
    pad_top = max(0, (new_h - h) // 2)
    pad_bottom = max(0, new_h - h - pad_top)

    # Mirrored edge seed for seamless outpaint & soft context
    reflected = cv2.copyMakeBorder(img_bgr, pad_top, pad_bottom, pad_left, pad_right, cv2.BORDER_REFLECT_101)
    border_mask = np.full((new_h, new_w), 255, dtype=np.uint8)
    border_mask[pad_top:pad_top + h, pad_left:pad_left + w] = 0

    def _seamless_outpaint() -> np.ndarray:
        # Soft blurred reflected background + Telea inpaint along seam band
        soft_bg = cv2.GaussianBlur(reflected, (0, 0), max(7, int(min(new_w, new_h) * 0.015)))
        seam = cv2.dilate(border_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)), iterations=1)
        seam = cv2.bitwise_and(seam, cv2.bitwise_not(cv2.erode(border_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21)), iterations=1)))
        healed_bg = cv2.inpaint(soft_bg, seam, 9, cv2.INPAINT_TELEA)
        # Preserve original center with crisp feathered transition
        center_mask = np.zeros((new_h, new_w), dtype=np.float32)
        center_mask[pad_top:pad_top + h, pad_left:pad_left + w] = 1.0
        feather = cv2.GaussianBlur(center_mask, (13, 13), 0)[..., None]
        out_f = reflected.astype(np.float32) * feather + healed_bg.astype(np.float32) * (1.0 - feather)
        return np.clip(out_f, 0, 255).astype(np.uint8)

    if (mode or "ai").strip().lower() != "ai":
        return _seamless_outpaint(), "seamless"

    hint_clean = (prompt_hint or "").strip()
    prompt = (
        "Seamlessly expand and outpaint the outer borders of this photograph to naturally "
        "continue the surrounding scenery, background texture, lighting, and perspective. "
        "Keep the central original photograph completely unchanged and sharp."
    )
    if hint_clean:
        prompt += f" Scene continuation: {hint_clean}."

    # Seed AI canvas with softly blurred reflected margins so cloud model continues edges naturally
    ai_seed = cv2.GaussianBlur(reflected, (0, 0), 9)
    ai_seed[pad_top:pad_top + h, pad_left:pad_left + w] = img_bgr

    tmp_in = None
    clean_path = None
    try:
        if requests is None:
            raise RuntimeError("requests unavailable")
        fd_tmp, tmp_name = tempfile.mkstemp(prefix="celora_exp_", suffix=".jpg")
        os.close(fd_tmp)
        tmp_in = Path(tmp_name)
        cv2.imwrite(str(tmp_in), ai_seed, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
        _, clean_path = _prepare_cloud_input_image(tmp_in, max_dim=1024)
        style_dict = {"prompt": prompt}

        gen_bgr = None
        for runner in (
            lambda: _run_qwen_official_bgr(clean_path, style_dict, hf_token_override, None),
            lambda: _run_flux_kontext_bgr(clean_path, style_dict, hf_token_override, None),
        ):
            try:
                gen_bgr = runner()
                if gen_bgr is not None and gen_bgr.size > 0:
                    break
            except Exception as exc:
                logger.warning("Generative expand tier failed: %s", exc)

        if gen_bgr is None:
            raise RuntimeError("Cloud generative expand unavailable")

        if gen_bgr.shape[:2] != (new_h, new_w):
            gen_bgr = cv2.resize(gen_bgr, (new_w, new_h), interpolation=cv2.INTER_LANCZOS4)

        # Composite original full-res photo into the center with feathered edge blend
        center_mask = np.zeros((new_h, new_w), dtype=np.float32)
        center_mask[pad_top:pad_top + h, pad_left:pad_left + w] = 1.0
        feather = cv2.GaussianBlur(center_mask, (15, 15), 0)[..., None]
        out_f = reflected.astype(np.float32) * feather + gen_bgr.astype(np.float32) * (1.0 - feather)
        return np.clip(out_f, 0, 255).astype(np.uint8), "ai"
    except Exception as exc:
        logger.warning("Generative expand falling back to seamless outpaint: %s", exc)
        return _seamless_outpaint(), "seamless_fallback"
    finally:
        if tmp_in is not None:
            tmp_in.unlink(missing_ok=True)
        if clean_path is not None:
            clean_path.unlink(missing_ok=True)


# =============================================================================
# Pick #7 & Pick #8: AI 2x/4x Upscale & Denoise + Background & DSLR Bokeh Studio
# =============================================================================

def _call_hf_space_fn(fn_name: str, data_list: list, timeout_sec: int = 75) -> Optional[str]:
    """
    Generic client for our dedicated 16GB RAM Hugging Face CPU Space (zero API quota used).
    Returns base64 string result or None if worker is disabled/unreachable.
    """
    if requests is None:
        return None
    worker_url = os.getenv("ONNX_WORKER_URL", "https://jashu507-celora-studio.hf.space").strip().rstrip("/")
    if not worker_url or worker_url.lower() == "local":
        return None

    headers = {"Content-Type": "application/json"}
    hf_tok = os.getenv("HF_TOKEN", "").strip()
    if hf_tok:
        headers["Authorization"] = f"Bearer {hf_tok}"
    worker_secret = os.getenv("CELORA_WORKER_SECRET", "").strip()
    if worker_secret:
        headers["X-Celora-Secret"] = worker_secret

    call_resp = requests.post(
        f"{worker_url}/gradio_api/call/{fn_name}",
        headers=headers,
        json={"data": data_list},
        timeout=(8, 25),
    )
    if call_resp.status_code != 200:
        return None
    event_id = call_resp.json().get("event_id")
    if not event_id:
        return None

    sse_resp = requests.get(
        f"{worker_url}/gradio_api/call/{fn_name}/{event_id}",
        headers=headers,
        timeout=(8, timeout_sec),
    )
    if sse_resp.status_code != 200:
        return None

    event_type = None
    for line in sse_resp.text.splitlines():
        if line.startswith("event:"):
            event_type = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            payload = line.split(":", 1)[1].strip()
            if event_type == "error":
                return None
            if event_type == "complete":
                parsed = json.loads(payload)
                if isinstance(parsed, list) and parsed and isinstance(parsed[0], str):
                    return parsed[0]
    return None


def _tiled_uint8_sharpen_bgr(img_bgr: np.ndarray, sharpen: int) -> np.ndarray:
    """
    Memory-safe 512x512 tiled uint8 unsharp mask (peak extra RAM < 8 MB on Render 512 MB tier).
    """
    if sharpen <= 0:
        return img_bgr
    h, w = img_bgr.shape[:2]
    amt = (sharpen / 100.0) * 1.15
    tile = 512
    pad = 12
    out = np.empty_like(img_bgr)
    for y0 in range(0, h, tile):
        y1 = min(h, y0 + tile)
        py0, py1 = max(0, y0 - pad), min(h, y1 + pad)
        for x0 in range(0, w, tile):
            x1 = min(w, x0 + tile)
            px0, px1 = max(0, x0 - pad), min(w, x1 + pad)
            patch = img_bgr[py0:py1, px0:px1]
            blur = cv2.GaussianBlur(patch, (0, 0), 1.4)
            sharp_patch = cv2.addWeighted(patch, 1.0 + amt, blur, -amt, 0)
            out[y0:y1, x0:x1] = sharp_patch[y0 - py0:y1 - py0, x0 - px0:x1 - px0]
    return out


def upscale_and_denoise_bgr(
    img_bgr: np.ndarray,
    scale: int = 2,
    sharpen: int = 35,
    denoise: int = 20,
    use_worker: bool = True,
) -> np.ndarray:
    """
    Pick #7: Super-Resolution Upscale (2x or 4x) with 16GB HF Space offload (unlimited, ₹0)
    and ultra-low-RAM tiled uint8 fallback on Render 512MB tier so OOM restarts never happen.
    """
    import base64

    scale = 4 if int(scale) >= 4 else 2
    sharpen = max(0, min(100, int(sharpen)))
    denoise = max(0, min(100, int(denoise)))

    # 1. Try 16GB Hugging Face CPU Space offload first (handles full 4096px 4x effortlessly)
    if use_worker:
        try:
            h0, w0 = img_bgr.shape[:2]
            send_bgr = img_bgr
            if max(h0, w0) > 1600:
                s0 = 1600.0 / float(max(h0, w0))
                send_bgr = cv2.resize(img_bgr, (int(w0 * s0), int(h0 * s0)), interpolation=cv2.INTER_AREA)
            ok_e, enc_in = cv2.imencode(".jpg", send_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 93])
            if ok_e:
                b64_in = base64.b64encode(enc_in.tobytes()).decode("ascii")
                res_b64 = _call_hf_space_fn("upscale", [b64_in, int(scale), int(sharpen), int(denoise)], timeout_sec=75)
                if res_b64:
                    if "," in res_b64:
                        res_b64 = res_b64.split(",", 1)[1]
                    raw_out = base64.b64decode(res_b64)
                    dec = cv2.imdecode(np.frombuffer(raw_out, dtype=np.uint8), cv2.IMREAD_COLOR)
                    if dec is not None and dec.size > 0:
                        return dec
        except Exception as exc:
            logger.warning("16GB Space upscale offload unavailable (%s); using low-RAM local fallback.", exc)

    # 2. Memory-safe local Render fallback (capped at 2048px + uint8 tiled sharpening < 25 MB peak RAM)
    work = img_bgr
    if denoise > 0:
        sigma = max(12, int(12 + (denoise / 100.0) * 38))
        work = cv2.bilateralFilter(work, 5, sigma, sigma)

    h, w = work.shape[:2]
    local_max_dim = int(os.getenv("LOCAL_UPSCALE_MAX_DIM", "2048"))
    target_w = int(round(w * scale))
    target_h = int(round(h * scale))
    if max(target_w, target_h) > local_max_dim:
        ratio = local_max_dim / float(max(target_w, target_h))
        target_w = max(w, int(round(target_w * ratio)))
        target_h = max(h, int(round(target_h * ratio)))

    # Tiled Lanczos (512px tiles, 32px overlap) bounds peak RAM on x4.
    up = _tiled_lanczos_bgr(work, target_w, target_h)
    if work is not img_bgr:
        del work

    if sharpen > 0:
        up = _tiled_uint8_sharpen_bgr(up, sharpen)

    gc.collect()
    return up


def background_studio_bgr(
    img_bgr: np.ndarray,
    bg_mode: str = "bokeh",
    blur_strength: int = 28,
    use_worker: bool = True,
) -> Tuple[bytes, str]:
    """
    Pick #8: One-Tap Background Remove & Studio Backdrop Studio.
    Uses generate_auto_mask_png(..., target='subject') for clean feathered subject alpha.
    bg_mode: 'transparent' | 'bokeh' | 'white' | 'obsidian' | 'gradient'
    Returns (encoded_bytes, mime_type).
    """
    bg_mode = (bg_mode or "bokeh").strip().lower()
    if bg_mode not in ("transparent", "bokeh", "white", "obsidian", "gradient"):
        bg_mode = "bokeh"
    blur_strength = max(5, min(65, int(blur_strength)))

    # Try 16GB Hugging Face Space offload first (zero Render RAM, zero API quota)
    if use_worker:
        try:
            import base64 as _b64
            ok_e, enc_in = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 93])
            if ok_e:
                b64_in = _b64.b64encode(enc_in.tobytes()).decode("ascii")
                res_b64 = _call_hf_space_fn("bg_studio", [b64_in, bg_mode, int(blur_strength)], timeout_sec=60)
                if res_b64:
                    mime = "image/png" if bg_mode == "transparent" else "image/jpeg"
                    if "," in res_b64:
                        res_b64 = res_b64.split(",", 1)[1]
                    raw_bytes = _b64.b64decode(res_b64)
                    if len(raw_bytes) > 64:
                        return raw_bytes, mime
        except Exception as exc:
            logger.warning("16GB Space bg_studio offload unavailable (%s); using local fallback.", exc)

    h, w = img_bgr.shape[:2]
    mask_png = generate_auto_mask_png(img_bgr, target="subject")
    alpha_u8 = cv2.imdecode(np.frombuffer(mask_png, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    if alpha_u8 is None:
        raise RuntimeError("Could not build subject mask.")
    if alpha_u8.shape[:2] != (h, w):
        alpha_u8 = cv2.resize(alpha_u8, (w, h), interpolation=cv2.INTER_LINEAR)

    if bg_mode == "transparent":
        bgra = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2BGRA)
        bgra[..., 3] = alpha_u8
        ok_enc, enc = cv2.imencode(".png", bgra)
        if not ok_enc:
            raise RuntimeError("Failed to encode transparent PNG.")
        return enc.tobytes(), "image/png"

    a_f = (alpha_u8.astype(np.float32) / 255.0)[..., None]

    if bg_mode == "bokeh":
        # Creamy DSLR f/1.4 bokeh on the original background
        k = max(5, int(round(blur_strength * (max(h, w) / 900.0))))
        if k % 2 == 0:
            k += 1
        bg = cv2.GaussianBlur(img_bgr, (k, k), 0)
    elif bg_mode == "white":
        bg = np.full((h, w, 3), 255, dtype=np.uint8)
    elif bg_mode == "obsidian":
        bg = np.full((h, w, 3), (18, 15, 13), dtype=np.uint8)
    else:
        # Soft radial studio gradient (deep slate center to obsidian corners)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        dx = (xx / max(1.0, float(w)) - 0.5) * 2.0
        dy = (yy / max(1.0, float(h)) - 0.45) * 2.0
        dist = np.clip(np.sqrt(dx * dx + dy * dy), 0.0, 1.0)[..., None]
        center_col = np.array([68.0, 48.0, 34.0], dtype=np.float32)  # BGR warm indigo-slate
        edge_col = np.array([18.0, 14.0, 12.0], dtype=np.float32)
        bg = np.clip(center_col * (1.0 - dist) + edge_col * dist, 0, 255).astype(np.uint8)

    comp = np.clip(img_bgr.astype(np.float32) * a_f + bg.astype(np.float32) * (1.0 - a_f), 0, 255).astype(np.uint8)
    ok_enc, enc = cv2.imencode(".jpg", comp, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
    if not ok_enc:
        raise RuntimeError("Failed to encode studio backdrop image.")
    return enc.tobytes(), "image/jpeg"


# =============================================================================
# Batch N: portrait depth/relight, enhance/restore/colourise
# =============================================================================

def _clamp100(v, default=0):
    try:
        return max(0, min(100, int(float(v))))
    except Exception:
        return default


def _tiled_lanczos_bgr(img_bgr, target_w, target_h, tile=512, overlap=32):
    h, w = img_bgr.shape[:2]
    if (target_w, target_h) == (w, h):
        return img_bgr.copy()
    sx, sy = target_w / float(w), target_h / float(h)
    out = np.empty((target_h, target_w, 3), dtype=np.uint8)
    for y0 in range(0, target_h, tile):
        y1 = min(target_h, y0 + tile)
        sy0 = max(0, int((y0 - overlap) / sy)); sy1 = min(h, int(np.ceil((y1 + overlap) / sy)))
        for x0 in range(0, target_w, tile):
            x1 = min(target_w, x0 + tile)
            sx0 = max(0, int((x0 - overlap) / sx)); sx1 = min(w, int(np.ceil((x1 + overlap) / sx)))
            patch = cv2.resize(img_bgr[sy0:sy1, sx0:sx1],
                               (max(1, int(round((sx1 - sx0) * sx))), max(1, int(round((sy1 - sy0) * sy)))),
                               interpolation=cv2.INTER_LANCZOS4)
            oy = int(round(y0 - sy0 * sy)); ox = int(round(x0 - sx0 * sx))
            out[y0:y1, x0:x1] = patch[oy:oy + (y1 - y0), ox:ox + (x1 - x0)]
    return out


def portrait_depth_bgr(img_bgr, blur=45, relight=25, bg_grade=20, focus_x=50, focus_y=42, use_worker=True):
    """Depth-style portrait blur + relight. Subject matte + focus-distance
    falloff (not a true depth model); subject stays sharp, background blurs
    progressively. Returns (out_bgr, engine_used)."""
    blur, relight, bg_grade = _clamp100(blur, 45), _clamp100(relight, 25), _clamp100(bg_grade, 20)
    focus_x, focus_y = _clamp100(focus_x, 50), _clamp100(focus_y, 42)
    if use_worker:
        try:
            import base64 as _b64
            ok_e, enc = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 93])
            if ok_e:
                res = _call_hf_space_fn("portrait_depth", [_b64.b64encode(enc.tobytes()).decode("ascii"), blur, relight, bg_grade, focus_x, focus_y], timeout_sec=60)
                if res:
                    if "," in res: res = res.split(",", 1)[1]
                    dec = cv2.imdecode(np.frombuffer(_b64.b64decode(res), np.uint8), cv2.IMREAD_COLOR)
                    if dec is not None and dec.size:
                        return dec, "hf_depth"
        except Exception as exc:
            logger.warning("HF portrait_depth unavailable (%s); local fallback.", exc)
    h, w = img_bgr.shape[:2]
    try:
        alpha = cv2.imdecode(np.frombuffer(generate_auto_mask_png(img_bgr, target="subject"), np.uint8), cv2.IMREAD_GRAYSCALE)
    except Exception:
        alpha = None
    if alpha is None or alpha.shape[:2] != (h, w):
        alpha = np.zeros((h, w), np.uint8)
        cv2.ellipse(alpha, (w // 2, int(h * 0.52)), (int(w * 0.32), int(h * 0.42)), 0, 0, 360, 255, -1)
        alpha = cv2.GaussianBlur(alpha, (21, 21), 0)
    subject = alpha.astype(np.float32) / 255.0
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist = np.sqrt(((xx / max(1, w)) - focus_x / 100.0) ** 2 + ((yy / max(1, h)) - focus_y / 100.0) ** 2)
    depth_bg = np.clip((1.0 - subject) * (0.55 + np.clip(dist * 1.4, 0, 0.65)), 0, 1)
    out = img_bgr.astype(np.float32)
    if blur > 0:
        # 3 blur levels composited by depth weight = progressive bokeh.
        for frac, ksig in ((0.4, 0.35), (0.7, 0.7), (1.0, 1.0)):
            sigma = max(1.0, (blur / 100.0) * 18.0 * ksig * (max(h, w) / 900.0))
            blurred = cv2.GaussianBlur(img_bgr, (0, 0), sigma).astype(np.float32)
            weight = np.clip((depth_bg - (frac - 0.35)) / 0.35, 0, 1)[..., None] * (blur / 100.0)
            out = out * (1 - weight) + blurred * weight
    if bg_grade > 0:
        bgw = ((1.0 - subject) * (bg_grade / 100.0))[..., None]
        graded = out.copy(); graded[..., 0] *= 1.04; graded[..., 2] *= 0.94; graded *= 0.94
        out = out * (1 - bgw) + graded * bgw
    if relight > 0:
        faces = _detect_faces_bgr(img_bgr)
        fm = np.zeros((h, w), np.float32)
        if faces:
            for (fx, fy, fw, fh) in faces:
                cv2.ellipse(fm, (fx + fw // 2, fy + fh // 2), (int(fw * 0.75), int(fh * 0.85)), 0, 0, 360, 1.0, -1)
            fm = cv2.GaussianBlur(fm, (0, 0), max(9, int(min(h, w) * 0.04)))
        else:
            fm = subject
        # Directional relight: brighter toward upper-left, soft shadow lower-right.
        direction = np.clip(1.0 - (xx / max(1, w) + yy / max(1, h)) * 0.5, 0, 1)
        gain = 1.0 + (relight / 100.0) * 0.22 * direction
        lit = out * gain[..., None]; lit[..., 2] += (relight / 100.0) * 4.0 * direction
        wgt = (fm * 0.9)[..., None]
        out = out * (1 - wgt) + lit * wgt
    return np.clip(out, 0, 255).astype(np.uint8), "local_depth"


def enhance_photo_bgr(img_bgr, denoise=20, dehaze=20, sharpen=30, detail=25,
                      face_strength=60, bg_strength=60, restore=0, colourise=0, use_worker=True):
    """Enhance/restore with separate face vs background strength.
    Colourise is a heuristic warm/cool split-tone (not AI colourisation).
    Returns (out_bgr, engine_used)."""
    denoise, dehaze, sharpen, detail = _clamp100(denoise,20), _clamp100(dehaze,20), _clamp100(sharpen,30), _clamp100(detail,25)
    face_strength, bg_strength = _clamp100(face_strength,60), _clamp100(bg_strength,60)
    restore, colourise = _clamp100(restore), _clamp100(colourise)
    if use_worker:
        try:
            import base64 as _b64
            ok_e, enc = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
            if ok_e:
                res = _call_hf_space_fn("enhance", [_b64.b64encode(enc.tobytes()).decode("ascii"), denoise, dehaze, sharpen, detail, face_strength, bg_strength, restore, colourise], timeout_sec=75)
                if res:
                    if "," in res: res = res.split(",", 1)[1]
                    dec = cv2.imdecode(np.frombuffer(_b64.b64decode(res), np.uint8), cv2.IMREAD_COLOR)
                    if dec is not None and dec.size:
                        return dec, "hf_enhance"
        except Exception as exc:
            logger.warning("HF enhance unavailable (%s); local fallback.", exc)
    h, w = img_bgr.shape[:2]
    work = img_bgr.copy()
    if restore > 0:
        # Fade correction: per-channel percentile stretch, blended.
        stretched = work.astype(np.float32)
        for c in range(3):
            lo, hi = np.percentile(stretched[..., c], [1, 99])
            if hi > lo + 8:
                stretched[..., c] = np.clip((stretched[..., c] - lo) * 255.0 / (hi - lo), 0, 255)
        # Dust/scratch spot lift via median difference.
        med = cv2.medianBlur(work, 5).astype(np.float32)
        spot = np.clip((np.mean(np.abs(work.astype(np.float32) - med), axis=2, keepdims=True) - 18) / 40.0, 0, 1)
        restored = stretched * (1 - spot * 0.7) + med * (spot * 0.7)
        a = restore / 100.0
        work = np.clip(work.astype(np.float32) * (1 - a) + restored * a, 0, 255).astype(np.uint8)
    if denoise > 0:
        hl = max(3, int(round(3 + denoise / 100.0 * 7)))
        work = cv2.fastNlMeansDenoisingColored(work, None, hl, hl + 2, 7, 15)
    enh = work.astype(np.float32)
    if dehaze > 0:
        # Dark-channel style haze lift + CLAHE on L, blended.
        lab = cv2.cvtColor(work, cv2.COLOR_BGR2LAB)
        clahe = cv2.createCLAHE(clipLimit=2.0 + dehaze / 100.0 * 2.0, tileGridSize=(8, 8))
        lab[..., 0] = clahe.apply(lab[..., 0])
        dehazed = cv2.cvtColor(lab, cv2.COLOR_LAB2BGR).astype(np.float32)
        dark = np.min(work, axis=2).astype(np.float32)
        haze_w = np.clip(dark / 255.0, 0, 1)[..., None]
        a = (dehaze / 100.0) * (0.35 + 0.65 * haze_w)
        enh = enh * (1 - a) + dehazed * a
    if detail > 0:
        det = cv2.detailEnhance(np.clip(enh, 0, 255).astype(np.uint8), sigma_s=8, sigma_r=0.12 + detail / 100.0 * 0.25).astype(np.float32)
        a = detail / 100.0 * 0.8
        enh = enh * (1 - a) + det * a
    if sharpen > 0:
        blur = cv2.GaussianBlur(enh, (0, 0), 1.3)
        enh = enh + (enh - blur) * (sharpen / 100.0 * 1.1)
    if colourise > 0:
        hsv = cv2.cvtColor(np.clip(enh, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
        sat_mean = float(np.mean(hsv[..., 1]))
        # Stronger on faded/B&W photos; gentle saturation + warm skin/cool shadow split.
        boost = (colourise / 100.0) * (1.6 if sat_mean < 45 else 0.55)
        hsv[..., 1] = np.clip(hsv[..., 1] * (1 + boost) + (colourise / 100.0) * 14, 0, 255)
        col = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR).astype(np.float32)
        lum = np.mean(col, axis=2, keepdims=True) / 255.0
        col[..., 2] += (colourise / 100.0) * 9.0 * lum[..., 0]      # warm highlights (R)
        col[..., 0] += (colourise / 100.0) * 7.0 * (1 - lum[..., 0])  # cool shadows (B)
        enh = col
    enh = np.clip(enh, 0, 255)
    # Face vs background strength blend (identity guard on faces).
    faces = _detect_faces_bgr(img_bgr)
    fm = np.zeros((h, w), np.float32)
    for (fx, fy, fw, fh) in faces:
        cv2.ellipse(fm, (fx + fw // 2, fy + fh // 2), (int(fw * 0.72), int(fh * 0.82)), 0, 0, 360, 1.0, -1)
    if faces:
        fm = cv2.GaussianBlur(fm, (0, 0), max(7, int(min(h, w) * 0.025)))
    weight = (fm * (face_strength / 100.0) + (1 - fm) * (bg_strength / 100.0))[..., None]
    out = img_bgr.astype(np.float32) * (1 - weight) + enh * weight
    return np.clip(out, 0, 255).astype(np.uint8), "local_enhance"
