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
        "title": "Painted Anime HD",
        "subtitle": "Hand-painted watercolor anime look via Qwen 2511 Fast (Cloud HD)",
        "badge": "Cloud HD",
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
        "title": "Stylized 3D HD",
        "subtitle": "3D animated movie character render via Qwen 2511 Fast (Cloud HD)",
        "badge": "Cloud HD",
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
        "title": "Anime Cinema HD",
        "subtitle": "Crisp Makoto Shinkai anime movie frame via Qwen 2511 Fast (Cloud HD)",
        "badge": "Cloud HD",
        "accent": "#a855f7",
        "type": "cloud",
        "filename": HF_QWEN_FAST_SPACE,
        "qwen_lora": "Anime-V2",
        "prompt": (
            "Transform into a crisp modern Japanese anime movie frame in the style "
            "of Makoto Shinkai with clean ink line art, vibrant cinematic lighting, glowing highlights, "
            "and detailed cel shading while preserving the exact face, pose, and composition."
        ),
    },
    {
        "id": "cloud_comic",
        "title": "Graphic Novel Comic",
        "subtitle": "Bold ink linework & comic cel shading via Qwen 2511 Fast (Cloud HD)",
        "badge": "Cloud HD",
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
        "title": "Portrait Anime v2",
        "subtitle": "ONNX model tuned for human faces & portraits",
        "badge": "Local ONNX",
        "accent": "#f59e0b",
    },
    "hayao": {
        "title": "Pastoral Anime (Local)",
        "subtitle": "Fast AnimeGANv3 painterly style (great for video/GIF)",
        "badge": "Local ONNX",
        "accent": "#10b981",
    },
    "shinkai": {
        "title": "Shinkai Anime (Local)",
        "subtitle": "Fast AnimeGAN style (great for landscapes/video)",
        "badge": "Local ONNX",
        "accent": "#6366f1",
    },
    "paprika": {
        "title": "Paprika Bold (Local)",
        "subtitle": "High-contrast AnimeGAN style",
        "badge": "Local ONNX",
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
                    "badge": "Local ONNX",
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
            "title": "OpenCV Comic Ink",
            "subtitle": "Bilateral smoothing + crisp adaptive ink outlines (Offline)",
            "badge": "OpenCV",
            "accent": "#06b6d4",
            "type": "opencv",
            "filename": "built-in",
        }
    )
    styles.append(
        {
            "id": "opencv_cel",
            "title": "OpenCV Cel Shader",
            "subtitle": "Color-quantized cel shading with clean edge contours (Offline)",
            "badge": "OpenCV",
            "accent": "#a855f7",
            "type": "opencv",
            "filename": "built-in",
        }
    )
    return styles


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
        img_resp = requests.get(str(out_item), headers=headers, timeout=60)
        if not img_resp.ok:
            raise RuntimeError(f"Failed to download output image ({img_resp.status_code})")
        raw_bytes = img_resp.content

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
                        "Cloud HD daily free quota reached or Space busy — try Local ONNX styles."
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
            "Cloud HD daily free quota reached or all cloud Spaces are busy — try Local ONNX styles. "
            f"({errors[-1] if errors else 'unavailable'})"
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
            result, engine_used = _run_cloud_hd_bgr(
                working_path,
                style_id,
                hf_token_override=hf_token_override,
                cancel_check=cancel_check,
            )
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
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(output_path), result)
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

    if ext == ".gif":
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
