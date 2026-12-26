import base64
import gc
import hmac
import json
import logging
import os
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import cv2
import gradio as gr
import spaces
import numpy as np
import onnxruntime as ort

logger = logging.getLogger("celora.worker")

MODEL_DIR = Path(__file__).resolve().parent / "models"
NEURAL_CACHE_DIR = Path(os.getenv("CELORA_NEURAL_CACHE_DIR", str(MODEL_DIR / "neural_cache")))
_SESSION_CACHE: Dict[str, Tuple[ort.InferenceSession, str, str, bool, Optional[int], Optional[int]]] = {}

# Neural ONNX model registry (Batch I — $0 public HF models, lazy-cached on demand)
NEURAL_ENABLED = os.getenv("CELORA_NEURAL_ENABLED", "1").strip().lower() not in ("0", "false", "no", "off")
_NEURAL_MODEL_SPECS: Dict[str, Tuple[str, str]] = {
    "rmbg": (
        os.getenv("CELORA_RMBG_REPO", "briaai/RMBG-1.4").strip(),
        os.getenv("CELORA_RMBG_FILE", "onnx/model_quantized.onnx").strip(),
    ),
    "yunet": (
        os.getenv("CELORA_YUNET_REPO", "opencv/face_detection_yunet").strip(),
        os.getenv("CELORA_YUNET_FILE", "face_detection_yunet_2023mar.onnx").strip(),
    ),
    "sr": (
        os.getenv("CELORA_SR_REPO", "facefusion/models-3.0.0").strip(),
        os.getenv("CELORA_SR_FILE", "real_esrgan_x2.onnx").strip(),
    ),
    "face_restore": (
        os.getenv("CELORA_FACE_REPO", "facefusion/models-3.0.0").strip(),
        os.getenv("CELORA_FACE_FILE", "gfpgan_1.4.onnx").strip(),
    ),
    # Batch M: LaMa big-lama inpainting (Apache-2.0 weights + ONNX export).
    # Fixed 512x512, inputs image[1,3,512,512] 0..1 + mask[1,1,512,512] 1=erase,
    # output RGB 0..255. 208 MB, so lazy-loaded (pre-warm opt-in only).
    "lama": (
        os.getenv("CELORA_LAMA_REPO", "edgetools/lama").strip(),
        os.getenv("CELORA_LAMA_FILE", "lama_fp32.onnx").strip(),
    ),
}
# Pinned revisions: set env to a commit SHA to pin; empty = upstream HEAD.
# TODO(operator): fill real SHAs after first warm-up (do not invent hashes).
_NEURAL_REVISIONS: Dict[str, str] = {
    "rmbg": os.getenv("CELORA_RMBG_REVISION", "").strip(),
    "yunet": os.getenv("CELORA_YUNET_REVISION", "").strip(),
    "sr": os.getenv("CELORA_SR_REVISION", "").strip(),
    "face_restore": os.getenv("CELORA_FACE_REVISION", "").strip(),
    "lama": os.getenv("CELORA_LAMA_REVISION", "").strip(),
}
_NEURAL_LOCK = threading.Lock()
_NEURAL_PATHS: Dict[str, Path] = {}
_NEURAL_SESSIONS: Dict[str, Tuple[ort.InferenceSession, str, str, bool, Optional[int], Optional[int], str]] = {}
_NEURAL_FAIL_TS: Dict[str, float] = {}
_NEURAL_RETRY_COOLDOWN_SEC = max(30.0, float(os.getenv("CELORA_NEURAL_RETRY_SEC", "300")))


def _list_models():
    if not MODEL_DIR.exists():
        return []
    return sorted(p.stem for p in MODEL_DIR.glob("*.onnx"))


def _ensure_neural_model(key: str) -> Optional[Path]:
    """Download and cache a public ONNX model from Hugging Face Hub with graceful failure cooldown."""
    if not NEURAL_ENABLED or key not in _NEURAL_MODEL_SPECS:
        return None
    with _NEURAL_LOCK:
        cached = _NEURAL_PATHS.get(key)
        if cached is not None and cached.exists():
            return cached
        last_fail = _NEURAL_FAIL_TS.get(key, 0.0)
        if last_fail and (time.time() - last_fail) < _NEURAL_RETRY_COOLDOWN_SEC:
            return None

    repo_id, filename = _NEURAL_MODEL_SPECS[key]
    local_override = MODEL_DIR / Path(filename).name
    if local_override.exists():
        with _NEURAL_LOCK:
            _NEURAL_PATHS[key] = local_override
        return local_override

    try:
        from huggingface_hub import hf_hub_download

        NEURAL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        downloaded = Path(
            hf_hub_download(
                repo_id=repo_id,
                filename=filename,
                revision=_NEURAL_REVISIONS.get(key) or None,
                cache_dir=str(NEURAL_CACHE_DIR),
            )
        )
        if downloaded.exists():
            with _NEURAL_LOCK:
                _NEURAL_PATHS[key] = downloaded
                _NEURAL_FAIL_TS.pop(key, None)
            return downloaded
    except Exception as exc:
        logger.warning("Neural model '%s' (%s/%s) unavailable: %s", key, repo_id, filename, exc)
        with _NEURAL_LOCK:
            _NEURAL_FAIL_TS[key] = time.time()
    return None


def _get_neural_session(key: str):
    """Return cached (sess, inp_name, out_name, is_nchw, fh, fw, inp_type) or None."""
    if not NEURAL_ENABLED:
        return None
    with _NEURAL_LOCK:
        if key in _NEURAL_SESSIONS:
            return _NEURAL_SESSIONS[key]
    model_path = _ensure_neural_model(key)
    if model_path is None:
        return None
    try:
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        sess = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CPUExecutionProvider"])
        inp = sess.get_inputs()[0]
        out = sess.get_outputs()[0]
        shape = inp.shape
        is_nchw = len(shape) == 4 and (shape[1] == 3 or (shape[3] != 3))
        if is_nchw:
            fh = shape[2] if len(shape) == 4 and isinstance(shape[2], int) and shape[2] > 0 else None
            fw = shape[3] if len(shape) == 4 and isinstance(shape[3], int) and shape[3] > 0 else None
        else:
            fh = shape[1] if len(shape) == 4 and isinstance(shape[1], int) and shape[1] > 0 else None
            fw = shape[2] if len(shape) == 4 and isinstance(shape[2], int) and shape[2] > 0 else None
        entry = (sess, inp.name, out.name, is_nchw, fh, fw, str(inp.type or "tensor(float)"))
        with _NEURAL_LOCK:
            _NEURAL_SESSIONS[key] = entry
        return entry
    except Exception as exc:
        logger.warning("Failed to initialize ONNX session for '%s': %s", key, exc)
        with _NEURAL_LOCK:
            _NEURAL_FAIL_TS[key] = time.time()
        return None


def _prewarm_neural_models() -> None:
    """Background warm-up so first user request does not pay model download."""
    if not NEURAL_ENABLED:
        return
    keys = ["rmbg", "yunet", "sr", "face_restore"]
    if os.getenv("CELORA_LAMA_PREWARM", "0").strip().lower() in ("1", "true", "yes", "on"):
        keys.append("lama")
    for key in keys:
        try:
            if key == "yunet":
                _ensure_neural_model(key)
            else:
                _get_neural_session(key)
        except Exception as exc:  # never block startup
            logger.warning("Neural pre-warm '%s' failed: %s", key, exc)


def _start_neural_prewarm() -> None:
    if not NEURAL_ENABLED:
        return
    if os.getenv("CELORA_NEURAL_PREWARM", "1").strip().lower() in ("0", "false", "no", "off"):
        return
    threading.Thread(target=_prewarm_neural_models, name="celora-neural-prewarm", daemon=True).start()


def _validate_style_id(style_id: str) -> str:
    """Fix-3 (C8): style IDs are an allowlist, never a path.

    Only a bare model stem that actually exists under MODEL_DIR is
    accepted; separators / traversal / unknown styles are rejected even
    when the models directory is empty (fail closed, no fallback).
    """
    clean = str(style_id or "").strip()
    if not clean or clean in (".", "..") or "/" in clean or "\\" in clean or "\x00" in clean:
        raise ValueError(f"Unsupported style_id: {clean!r}")
    if Path(clean).name != clean or Path(clean).stem != clean:
        raise ValueError(f"Unsupported style_id: {clean!r}")
    allowed = set(_list_models())
    if clean not in allowed:
        raise ValueError(f"Unsupported style_id: {clean!r}. Available: {sorted(allowed)}")
    # Resolved-path containment under MODEL_DIR (symlink-safe).
    model_root = MODEL_DIR.resolve()
    model_path = (model_root / f"{clean}.onnx").resolve()
    if model_path.parent != model_root:
        raise ValueError(f"Unsupported style_id: {clean!r}")
    return clean


def _get_session(style_id: str):
    style_id = _validate_style_id(style_id)
    if style_id in _SESSION_CACHE:
        return _SESSION_CACHE[style_id]
    model_path = (MODEL_DIR.resolve() / f"{style_id}.onnx").resolve()
    if model_path.parent != MODEL_DIR.resolve() or not model_path.exists():
        available = _list_models()
        raise ValueError(f"Model '{style_id}.onnx' not found in models/. Available: {available}")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    sess = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CPUExecutionProvider"])
    inp = sess.get_inputs()[0]
    out = sess.get_outputs()[0]
    shape = inp.shape
    is_nchw = len(shape) == 4 and (shape[1] == 3)
    if is_nchw:
        fh = shape[2] if isinstance(shape[2], int) and shape[2] > 0 else None
        fw = shape[3] if isinstance(shape[3], int) and shape[3] > 0 else None
    else:
        fh = shape[1] if isinstance(shape[1], int) and shape[1] > 0 else None
        fw = shape[2] if isinstance(shape[2], int) and shape[2] > 0 else None
    entry = (sess, inp.name, out.name, is_nchw, fh, fw)
    _SESSION_CACHE[style_id] = entry
    return entry


def _to_mult32(val: int, min_val: int = 256, max_val: int = 1024) -> int:
    val = max(min_val, min(val, max_val))
    return max(min_val, val - (val % 32))


def run_onnx_bgr(img_bgr: np.ndarray, style_id: str, max_dim: int = 1024) -> np.ndarray:
    sess, inp_name, out_name, is_nchw, fixed_h, fixed_w = _get_session(style_id)
    orig_h, orig_w = img_bgr.shape[:2]
    pad_top = pad_bottom = pad_left = pad_right = 0

    if fixed_h is not None and fixed_w is not None:
        target_ratio = fixed_w / fixed_h
        orig_ratio = orig_w / orig_h
        if orig_ratio > target_ratio:
            new_h = int(round(orig_w / target_ratio))
            diff = new_h - orig_h
            pad_top, pad_bottom = diff // 2, diff - (diff // 2)
        elif orig_ratio < target_ratio:
            new_w = int(round(orig_h * target_ratio))
            diff = new_w - orig_w
            pad_left, pad_right = diff // 2, diff - (diff // 2)
        padded = cv2.copyMakeBorder(img_bgr, pad_top, pad_bottom, pad_left, pad_right, cv2.BORDER_REFLECT_101)
        padded_h, padded_w = padded.shape[:2]
        resized = cv2.resize(padded, (fixed_w, fixed_h), interpolation=cv2.INTER_AREA)
    else:
        scale = min(1.0, max_dim / max(orig_h, orig_w))
        tw = _to_mult32(int(orig_w * scale), max_val=max_dim)
        th = _to_mult32(int(orig_h * scale), max_val=max_dim)
        resized = cv2.resize(img_bgr, (tw, th), interpolation=cv2.INTER_AREA)
        padded_h, padded_w = orig_h, orig_w

    rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 127.5 - 1.0
    tensor = np.transpose(rgb, (2, 0, 1))[None, ...] if is_nchw else rgb[None, ...]
    out = sess.run([out_name], {inp_name: tensor})[0][0]
    if is_nchw:
        out = np.transpose(out, (1, 2, 0))
    out_rgb = np.clip((out + 1.0) * 127.5, 0, 255).astype(np.uint8)
    out_bgr = cv2.cvtColor(out_rgb, cv2.COLOR_RGB2BGR)

    if fixed_h is not None and fixed_w is not None:
        restored = cv2.resize(out_bgr, (padded_w, padded_h), interpolation=cv2.INTER_CUBIC)
        out_bgr = restored[pad_top:padded_h - pad_bottom if pad_bottom else padded_h,
                           pad_left:padded_w - pad_right if pad_right else padded_w]
    else:
        out_bgr = cv2.resize(out_bgr, (orig_w, orig_h), interpolation=cv2.INTER_CUBIC)
    return out_bgr


MAX_B64_CHARS = 16 * 1024 * 1024  # ~12 MB raw image limit
WORKER_SECRET = os.getenv('CELORA_WORKER_SECRET', '').strip()
# Fix-3 (C8/H19): fail closed by default when running as a public HF
# Space (SPACE_ID/SPACE_HOST are injected by the HF runtime). Local runs
# keep the old opt-in behaviour. An explicit CELORA_WORKER_REQUIRE_SECRET
# always wins, so operators can still force either mode.
_require_env = os.getenv("CELORA_WORKER_REQUIRE_SECRET", "").strip().lower()
if _require_env:
    WORKER_REQUIRE_SECRET = _require_env in ("true", "1", "yes")
else:
    WORKER_REQUIRE_SECRET = bool(os.getenv("SPACE_ID", "").strip() or os.getenv("SPACE_HOST", "").strip())
_RATE_LOCK = threading.Lock()
_RATE_HITS = defaultdict(deque)
_RATE_LIMIT = max(1, int(os.getenv("CELORA_WORKER_RATE_LIMIT", "60")))
_RATE_WINDOW_SEC = max(60, int(os.getenv("CELORA_WORKER_RATE_WINDOW_SEC", "600")))


def _worker_client_key(request: gr.Request = None) -> str:
    try:
        if request is not None and getattr(request, "client", None) and request.client.host:
            return str(request.client.host)
    except Exception:
        pass
    return "unknown"


def _check_worker_rate_limit(request: gr.Request = None) -> None:
    now = time.time()
    key = _worker_client_key(request)
    with _RATE_LOCK:
        hits = _RATE_HITS[key]
        while hits and now - hits[0] >= _RATE_WINDOW_SEC:
            hits.popleft()
        if len(hits) >= _RATE_LIMIT:
            raise gr.Error("Worker rate limit reached. Please try again later.")
        hits.append(now)
        if len(_RATE_HITS) > 1000:
            stale = [k for k, v in _RATE_HITS.items() if not v or now - v[-1] >= _RATE_WINDOW_SEC]
            for stale_key in stale[:500]:
                _RATE_HITS.pop(stale_key, None)


def _verify_worker_auth(request: gr.Request = None) -> None:
    """Reject unauthorized public API calls; fail closed when required."""
    if not WORKER_SECRET:
        if WORKER_REQUIRE_SECRET:
            raise gr.Error("Worker secret is not configured.")
        _check_worker_rate_limit(request)
        return
    provided = ""
    if request is not None and getattr(request, "headers", None):
        provided = (request.headers.get("x-celora-secret") or request.headers.get("X-Celora-Secret") or "").strip()
    if not provided or not hmac.compare_digest(provided, WORKER_SECRET):
        raise gr.Error("Unauthorized worker request.")
    _check_worker_rate_limit(request)


def _decode_validated_b64(image_b64: str) -> np.ndarray:
    if not image_b64 or len(image_b64) > MAX_B64_CHARS:
        raise ValueError("Image payload missing or exceeds 12 MB limit.")
    if "," in image_b64:
        image_b64 = image_b64.split(",", 1)[1]
    raw = base64.b64decode(image_b64)
    bgr = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Could not decode uploaded image.")
    h, w = bgr.shape[:2]
    if h * w > 25_000_000:
        raise ValueError("Image dimensions exceed 25 MP safety limit.")
    return bgr


# =============================================================================
# Batch I: Neural ONNX Helpers (RMBG-1.4, YuNet, Real-ESRGAN x2, GFPGAN v1.4)
# =============================================================================

def _neural_subject_alpha_u8(img_bgr: np.ndarray) -> Optional[np.ndarray]:
    """Hair-accurate subject matting via RMBG-1.4 INT8 ONNX (briaai/RMBG-1.4)."""
    bundle = _get_neural_session("rmbg")
    if bundle is None:
        return None
    sess, inp_name, out_name, is_nchw, fh, fw, inp_type = bundle
    try:
        orig_h, orig_w = img_bgr.shape[:2]
        tw = int(fw or 1024)
        th = int(fh or 1024)
        rgb = cv2.cvtColor(cv2.resize(img_bgr, (tw, th), interpolation=cv2.INTER_LINEAR), cv2.COLOR_BGR2RGB)
        arr = (rgb.astype(np.float32) / 255.0) - 0.5
        tensor = np.transpose(arr, (2, 0, 1))[None, ...] if is_nchw else arr[None, ...]
        if "float16" in inp_type:
            tensor = tensor.astype(np.float16)

        pred = sess.run([out_name], {inp_name: tensor})[0]
        mask = np.squeeze(pred).astype(np.float32)
        if mask.ndim == 3:
            mask = mask[0] if mask.shape[0] <= 4 else mask[..., 0]
        if mask.ndim != 2:
            return None

        mn, mx = float(np.min(mask)), float(np.max(mask))
        if mx - mn < 1e-5:
            return None
        norm = np.clip((mask - mn) / (mx - mn), 0.0, 1.0)
        alpha = (norm * 255.0).astype(np.uint8)
        if alpha.shape[:2] != (orig_h, orig_w):
            alpha = cv2.resize(alpha, (orig_w, orig_h), interpolation=cv2.INTER_LINEAR)
        if np.count_nonzero(alpha > 127) < int(orig_h * orig_w * 0.004):
            return None
        return cv2.GaussianBlur(alpha, (3, 3), 0)
    except Exception as exc:
        logger.warning("RMBG-1.4 inference failed, falling back to GrabCut: %s", exc)
        return None


def _detect_faces_detailed(img_bgr: np.ndarray) -> List[Dict[str, object]]:
    """
    Detect faces with OpenCV YuNet ONNX (returns box + 5-point landmarks for eyes/nose/mouth),
    falling back seamlessly to Haar Cascade if YuNet is unavailable.
    """
    h, w = img_bgr.shape[:2]
    results: List[Dict[str, object]] = []

    yunet_path = _ensure_neural_model("yunet")
    if yunet_path is not None and hasattr(cv2, "FaceDetectorYN"):
        try:
            sc = min(1.0, 640.0 / float(max(h, w)))
            dw = max(64, int(round(w * sc)))
            dh = max(64, int(round(h * sc)))
            small = cv2.resize(img_bgr, (dw, dh), interpolation=cv2.INTER_AREA) if sc < 1.0 else img_bgr
            det = cv2.FaceDetectorYN.create(str(yunet_path), "", (dw, dh), 0.72, 0.3, 12)
            _, faces_arr = det.detect(small)
            if faces_arr is not None and len(faces_arr) > 0:
                inv = 1.0 / sc
                for row in faces_arr:
                    fx = max(0, int(round(float(row[0]) * inv)))
                    fy = max(0, int(round(float(row[1]) * inv)))
                    fw = max(16, int(round(float(row[2]) * inv)))
                    fh = max(16, int(round(float(row[3]) * inv)))
                    fw = min(fw, w - fx)
                    fh = min(fh, h - fy)
                    if fw < 16 or fh < 16:
                        continue
                    landmarks = {
                        "re": (float(row[4]) * inv, float(row[5]) * inv),
                        "le": (float(row[6]) * inv, float(row[7]) * inv),
                        "nose": (float(row[8]) * inv, float(row[9]) * inv),
                        "rm": (float(row[10]) * inv, float(row[11]) * inv),
                        "lm": (float(row[12]) * inv, float(row[13]) * inv),
                    }
                    results.append({"box": (fx, fy, fw, fh), "landmarks": landmarks})
                if results:
                    results.sort(key=lambda d: d["box"][2] * d["box"][3], reverse=True)
                    return results
        except Exception as exc:
            logger.warning("YuNet face detection failed, falling back to Haar: %s", exc)

    # Haar Cascade fallback
    try:
        clf = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
        if not clf.empty():
            gray_f = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
            sc = min(1.0, 640.0 / float(max(h, w)))
            sm = cv2.resize(gray_f, (max(32, int(w * sc)), max(32, int(h * sc)))) if sc < 1.0 else gray_f
            for (fx, fy, fw, fh) in clf.detectMultiScale(sm, scaleFactor=1.12, minNeighbors=4, minSize=(28, 28)):
                results.append({
                    "box": (int(round(fx / sc)), int(round(fy / sc)), int(round(fw / sc)), int(round(fh / sc))),
                    "landmarks": None,
                })
    except Exception:
        pass
    return results


def _run_sr_tile(bundle, tile_bgr: np.ndarray) -> np.ndarray:
    sess, inp_name, out_name, is_nchw, _, _, inp_type = bundle
    rgb = cv2.cvtColor(tile_bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    tensor = np.transpose(rgb, (2, 0, 1))[None, ...] if is_nchw else rgb[None, ...]
    if "float16" in inp_type:
        tensor = tensor.astype(np.float16)
    out = sess.run([out_name], {inp_name: tensor})[0][0].astype(np.float32)
    if is_nchw:
        out = np.transpose(out, (1, 2, 0))
    out_rgb = np.clip(out * 255.0, 0.0, 255.0).astype(np.uint8)
    return cv2.cvtColor(out_rgb, cv2.COLOR_RGB2BGR)


def _run_neural_sr_pass_2x(bundle, img_bgr: np.ndarray, tile_size: int = 256, overlap: int = 16, deadline: Optional[float] = None) -> np.ndarray:
    """Memory-safe tiled 2x Real-ESRGAN ONNX pass with overlap cropping (zero seams)."""
    h, w = img_bgr.shape[:2]
    scale = 2
    out = np.zeros((h * scale, w * scale, 3), dtype=np.uint8)
    for y in range(0, h, tile_size):
        for x in range(0, w, tile_size):
            if deadline is not None and time.monotonic() > deadline:
                raise TimeoutError("neural SR budget exceeded")
            x_end = min(x + tile_size, w)
            y_end = min(y + tile_size, h)
            x_pad1 = max(0, x - overlap)
            y_pad1 = max(0, y - overlap)
            x_pad2 = min(w, x_end + overlap)
            y_pad2 = min(h, y_end + overlap)

            tile = img_bgr[y_pad1:y_pad2, x_pad1:x_pad2]
            sr_tile = _run_sr_tile(bundle, tile)

            # Determine exact actual scale factor from model output
            th, tw = tile.shape[:2]
            sh, sw = sr_tile.shape[:2]
            if sh != th * scale or sw != tw * scale:
                sr_tile = cv2.resize(sr_tile, (tw * scale, th * scale), interpolation=cv2.INTER_CUBIC)

            crop_x1 = (x - x_pad1) * scale
            crop_y1 = (y - y_pad1) * scale
            crop_x2 = crop_x1 + (x_end - x) * scale
            crop_y2 = crop_y1 + (y_end - y) * scale
            out[y * scale:y_end * scale, x * scale:x_end * scale] = sr_tile[crop_y1:crop_y2, crop_x1:crop_x2]
    return out


def _run_neural_sr_bgr(img_bgr: np.ndarray, scale: int, target_w: int, target_h: int) -> Optional[np.ndarray]:
    """Run Real-ESRGAN x2 ONNX (1 pass for 2x, up to 2 passes for 4x within CPU latency budget)."""
    bundle = _get_neural_session("sr")
    if bundle is None:
        return None
    try:
        max_in_dim = max(384, int(os.getenv("CELORA_SR_MAX_IN_DIM", "768")))
        h, w = img_bgr.shape[:2]
        work = img_bgr
        if max(h, w) > max_in_dim:
            r = max_in_dim / float(max(h, w))
            work = cv2.resize(img_bgr, (max(32, int(round(w * r))), max(32, int(round(h * r)))), interpolation=cv2.INTER_AREA)

        budget = max(5.0, float(os.getenv("CELORA_SR_BUDGET_SEC", "40")))
        deadline = time.monotonic() + budget
        up = _run_neural_sr_pass_2x(bundle, work, deadline=deadline)
        if scale >= 4 and max(up.shape[:2]) <= 1024 and time.monotonic() < deadline:
            up = _run_neural_sr_pass_2x(bundle, up, deadline=deadline)

        if (up.shape[1], up.shape[0]) != (target_w, target_h):
            interp = cv2.INTER_LANCZOS4 if target_w >= up.shape[1] else cv2.INTER_AREA
            up = cv2.resize(up, (target_w, target_h), interpolation=interp)
        return up
    except Exception as exc:
        logger.warning("Real-ESRGAN ONNX failed, falling back to Lanczos4: %s", exc)
        return None


def _restore_faces_neural_bgr(img_bgr: np.ndarray, fidelity: float = 0.65) -> np.ndarray:
    """
    Restore facial detail with GFPGAN v1.4 ONNX (512x512 crops) blended with feathered elliptical masks
    so faces stay crisp and natural without plastic artifacts or square seams.
    """
    bundle = _get_neural_session("face_restore")
    if bundle is None:
        return img_bgr
    faces = _detect_faces_detailed(img_bgr)
    if not faces:
        return img_bgr

    sess, inp_name, out_name, is_nchw, fh_m, fw_m, inp_type = bundle
    model_size = int(fw_m or 512)
    fidelity = max(0.2, min(0.95, float(os.getenv("CELORA_FACE_FIDELITY", str(fidelity)))))
    h, w = img_bgr.shape[:2]
    out = img_bgr.copy()  # uint8; float math only per face crop (no full-frame float32)

    for face in faces[:6]:
        fx, fy, fw, fh = face["box"]
        if min(fw, fh) < 32:
            continue
        cx = fx + fw * 0.5
        cy = fy + fh * 0.48
        side = int(round(max(fw, fh) * 1.48))
        x1 = max(0, int(round(cx - side * 0.5)))
        y1 = max(0, int(round(cy - side * 0.5)))
        x2 = min(w, int(round(cx + side * 0.5)))
        y2 = min(h, int(round(cy + side * 0.5)))
        cw, ch = x2 - x1, y2 - y1
        if cw < 32 or ch < 32:
            continue
        try:
            crop = img_bgr[y1:y2, x1:x2]
            resized = cv2.resize(crop, (model_size, model_size), interpolation=cv2.INTER_LINEAR)
            rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 127.5 - 1.0
            tensor = np.transpose(rgb, (2, 0, 1))[None, ...] if is_nchw else rgb[None, ...]
            if "float16" in inp_type:
                tensor = tensor.astype(np.float16)

            pred = sess.run([out_name], {inp_name: tensor})[0][0].astype(np.float32)
            if is_nchw:
                pred = np.transpose(pred, (1, 2, 0))
            restored_rgb = np.clip((pred + 1.0) * 127.5, 0.0, 255.0).astype(np.uint8)
            restored_bgr = cv2.resize(cv2.cvtColor(restored_rgb, cv2.COLOR_RGB2BGR), (cw, ch), interpolation=cv2.INTER_CUBIC).astype(np.float32)

            mask = np.zeros((ch, cw), dtype=np.float32)
            cv2.ellipse(mask, (cw // 2, ch // 2), (int(cw * 0.44), int(ch * 0.46)), 0, 0, 360, 1.0, -1)
            k = max(11, int(round(min(cw, ch) * 0.16)) | 1)
            mask = cv2.GaussianBlur(mask, (k, k), 0)[..., None] * fidelity
            region = out[y1:y2, x1:x2].astype(np.float32)
            out[y1:y2, x1:x2] = np.clip(region * (1.0 - mask) + restored_bgr * mask, 0, 255).astype(np.uint8)
        except Exception as exc:
            logger.warning("GFPGAN face crop restore skipped: %s", exc)
            continue

    return out


def stylize_b64(image_b64: str, style_id: str, max_dim: int = 1024, request: gr.Request = None) -> str:
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)
    clean_style = _validate_style_id(style_id)
    safe_dim = max(256, min(1280, int(max_dim or 1024)))
    res = run_onnx_bgr(bgr, style_id=clean_style, max_dim=safe_dim)
    ok, enc = cv2.imencode(".jpg", res, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    if not ok:
        raise RuntimeError("Failed to encode stylized output.")
    return base64.b64encode(enc.tobytes()).decode("ascii")


def upscale_b64(image_b64: str, scale: int = 2, sharpen: int = 35, denoise: int = 20, request: gr.Request = None) -> str:
    """
    16GB RAM Neural Super-Resolution Upscale (Real-ESRGAN x2 + GFPGAN v1.4 face restore, up to 4096px).
    Automatically falls back to Lanczos4 + detailEnhance if ONNX models are unavailable.
    """
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)

    scale = 4 if int(scale) >= 4 else 2
    sharpen = max(0, min(100, int(sharpen)))
    denoise = max(0, min(100, int(denoise)))

    work = bgr
    if denoise > 0:
        h_lum = max(3, int(round(3 + (denoise / 100.0) * 6)))
        h_col = max(3, int(round(3 + (denoise / 100.0) * 8)))
        work = cv2.fastNlMeansDenoisingColored(work, None, h_lum, h_col, 7, 15)

    h, w = work.shape[:2]
    target_w = int(round(w * scale))
    target_h = int(round(h * scale))
    if max(target_w, target_h) > 4096:
        r = 4096.0 / float(max(target_w, target_h))
        target_w = max(w, int(round(target_w * r)))
        target_h = max(h, int(round(target_h * r)))

    neural_up = _run_neural_sr_bgr(work, scale=scale, target_w=target_w, target_h=target_h)
    used_neural_sr = neural_up is not None
    if used_neural_sr:
        up = neural_up
    elif scale == 4 and target_w > w * 2:
        mid_w = int(round((w + target_w) * 0.5))
        mid_h = int(round((h + target_h) * 0.5))
        up = cv2.resize(work, (mid_w, mid_h), interpolation=cv2.INTER_LANCZOS4)
        up = cv2.detailEnhance(up, sigma_s=8, sigma_r=0.12)
        up = cv2.resize(up, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)
    else:
        up = cv2.resize(work, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)

    # Face restore only after successful neural SR and within size cap;
    # otherwise user already waited for fallback — do not add GFPGAN latency/memory.
    face_max = max(1024, int(os.getenv("CELORA_FACE_MAX_DIM", "3072")))
    if used_neural_sr and max(up.shape[:2]) <= face_max:
        up = _restore_faces_neural_bgr(up, fidelity=0.65)

    if sharpen > 0:
        lab = cv2.cvtColor(up, cv2.COLOR_BGR2LAB).astype(np.float32)
        l_ch = lab[..., 0]
        amt = (sharpen / 100.0) * (0.75 if used_neural_sr else 1.2)
        lab[..., 0] = np.clip(
            l_ch + (l_ch - cv2.GaussianBlur(l_ch, (0, 0), 1.15)) * amt
                 + (l_ch - cv2.GaussianBlur(l_ch, (0, 0), 2.6)) * (amt * 0.35),
            0, 255,
        )
        up = cv2.cvtColor(lab.astype(np.uint8), cv2.COLOR_LAB2BGR)

    ok, enc = cv2.imencode(".jpg", up, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    if not ok:
        raise RuntimeError("Failed to encode upscaled output.")
    out_b64 = base64.b64encode(enc.tobytes()).decode("ascii")
    del bgr, work, up
    gc.collect()
    return out_b64


def _subject_alpha_u8(img_bgr: np.ndarray) -> np.ndarray:
    """Subject alpha mask: tries RMBG-1.4 INT8 ONNX first, falls back cleanly to GrabCut."""
    neural_alpha = _neural_subject_alpha_u8(img_bgr)
    if neural_alpha is not None:
        return neural_alpha

    orig_h, orig_w = img_bgr.shape[:2]
    scale = min(1.0, 480.0 / float(max(orig_h, orig_w)))
    work_w, work_h = max(32, int(round(orig_w * scale))), max(32, int(round(orig_h * scale)))
    work = cv2.resize(img_bgr, (work_w, work_h), interpolation=cv2.INTER_AREA) if scale < 1.0 else img_bgr.copy()

    gc_mask = np.full((work_h, work_w), cv2.GC_PR_BGD, dtype=np.uint8)
    bx, by = max(4, int(work_w * 0.07)), max(4, int(work_h * 0.07))
    gc_mask[:by, :] = cv2.GC_BGD
    gc_mask[-by:, :] = cv2.GC_BGD
    gc_mask[:, :bx] = cv2.GC_BGD
    gc_mask[:, -bx:] = cv2.GC_BGD
    gc_mask[int(work_h * 0.15):int(work_h * 0.88), int(work_w * 0.20):int(work_w * 0.80)] = cv2.GC_PR_FGD

    bgd_m = np.zeros((1, 65), np.float64)
    fgd_m = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(work, gc_mask, None, bgd_m, fgd_m, 3, cv2.GC_INIT_WITH_MASK)
        fg = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    except Exception:
        fg = np.zeros((work_h, work_w), dtype=np.uint8)
        cv2.ellipse(fg, (work_w // 2, work_h // 2), (int(work_w * 0.32), int(work_h * 0.38)), 0, 0, 360, 255, -1)

    if np.count_nonzero(fg) < int(work_h * work_w * 0.02):
        fg = np.zeros((work_h, work_w), dtype=np.uint8)
        cv2.ellipse(fg, (work_w // 2, work_h // 2), (int(work_w * 0.32), int(work_h * 0.38)), 0, 0, 360, 255, -1)

    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    alpha = cv2.GaussianBlur(fg, (9, 9), 0)
    if (work_w, work_h) != (orig_w, orig_h):
        alpha = cv2.resize(alpha, (orig_w, orig_h), interpolation=cv2.INTER_LINEAR)
    return alpha


# =============================================================================
# Batch M: LaMa Magic Eraser + skin/hair/clothes smart masks
# =============================================================================

_LAMA_SESSION = None


def _get_lama_session():
    global _LAMA_SESSION
    if _LAMA_SESSION is not None:
        return _LAMA_SESSION
    path = _ensure_neural_model("lama")
    if path is None:
        return None
    try:
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        _LAMA_SESSION = ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])
        return _LAMA_SESSION
    except Exception as exc:
        logger.warning("LaMa session unavailable: %s", exc)
        with _NEURAL_LOCK:
            _NEURAL_FAIL_TS["lama"] = time.time()
        return None


def _lama_crop_box(mask_bin: np.ndarray, w: int, h: int):
    """Square-ish crop around the mask with context (pure, stub-testable)."""
    ys, xs = np.where(mask_bin > 0)
    if len(xs) == 0:
        return 0, 0, w, h
    x1, x2 = int(xs.min()), int(xs.max()) + 1
    y1, y2 = int(ys.min()), int(ys.max()) + 1
    bw, bh = x2 - x1, y2 - y1
    # Context: at least 45% of bbox per side, crop at least 256px when possible.
    side = int(max(bw, bh) * 1.9)
    side = max(side, min(512, max(w, h)))
    side = min(side, max(w, h))
    cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
    cw = min(w, side)
    ch = min(h, side)
    cx1 = max(0, min(w - cw, cx - cw // 2))
    cy1 = max(0, min(h - ch, cy - ch // 2))
    return cx1, cy1, cx1 + cw, cy1 + ch


def _lama_inpaint_bgr(img_bgr: np.ndarray, mask_bin: np.ndarray):
    """LaMa fill composited only inside the feathered mask; None if unavailable."""
    sess = _get_lama_session()
    if sess is None:
        return None
    try:
        h, w = img_bgr.shape[:2]
        x1, y1, x2, y2 = _lama_crop_box(mask_bin, w, h)
        crop = img_bgr[y1:y2, x1:x2]
        cmask = mask_bin[y1:y2, x1:x2]
        rgb = cv2.cvtColor(cv2.resize(crop, (512, 512), interpolation=cv2.INTER_LINEAR), cv2.COLOR_BGR2RGB)
        img_t = np.transpose(rgb.astype(np.float32) / 255.0, (2, 0, 1))[None, ...]
        m512 = cv2.resize(cmask, (512, 512), interpolation=cv2.INTER_NEAREST)
        mask_t = ((m512 > 0).astype(np.float32))[None, None, ...]
        names = [i.name for i in sess.get_inputs()]
        feeds = {}
        feeds[names[0]] = img_t
        if len(names) > 1:
            feeds[names[1]] = mask_t
        out = sess.run(None, feeds)[0][0]
        out = np.transpose(out, (1, 2, 0))
        if float(np.max(out)) <= 1.5:
            out = out * 255.0
        fill = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
        fill = cv2.resize(fill, (x2 - x1, y2 - y1), interpolation=cv2.INTER_LINEAR)
        result = img_bgr.copy()
        feather = cv2.GaussianBlur(cmask.astype(np.float32) / 255.0, (9, 9), 0)
        feather = np.clip(feather * 1.15, 0.0, 1.0)[..., None]
        roi = result[y1:y2, x1:x2].astype(np.float32)
        result[y1:y2, x1:x2] = np.clip(fill.astype(np.float32) * feather + roi * (1.0 - feather), 0, 255).astype(np.uint8)
        return result
    except Exception as exc:
        logger.warning("LaMa inpaint failed, Telea fallback: %s", exc)
        return None


def inpaint_b64(image_b64: str, mask_b64: str, request: gr.Request = None) -> str:
    """Batch M Magic Eraser: LaMa (Apache-2.0) with Telea fallback.

    Returns JSON {image_b64, engine_used: lama|telea}.
    """
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)
    if not mask_b64 or len(mask_b64) > MAX_B64_CHARS:
        raise gr.Error("Mask payload missing or too large.")
    raw_mask = base64.b64decode(mask_b64.split(",", 1)[1] if "," in mask_b64 else mask_b64)
    mask_gray = cv2.imdecode(np.frombuffer(raw_mask, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    if mask_gray is None:
        raise gr.Error("Could not decode mask.")
    h, w = bgr.shape[:2]
    if mask_gray.shape[:2] != (h, w):
        mask_gray = cv2.resize(mask_gray, (w, h), interpolation=cv2.INTER_NEAREST)
    _, mask_bin = cv2.threshold(mask_gray, 25, 255, cv2.THRESH_BINARY)
    if not np.any(mask_bin):
        raise gr.Error("Paint over an area to remove first.")
    if float(np.count_nonzero(mask_bin)) > 0.85 * h * w:
        raise gr.Error("Painted area is too large to erase.")
    mask_bin = cv2.dilate(mask_bin, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)), iterations=1)
    out = _lama_inpaint_bgr(bgr, mask_bin)
    engine = "lama"
    if out is None:
        healed = cv2.inpaint(bgr, mask_bin, 9, cv2.INPAINT_TELEA)
        feather = np.clip(cv2.GaussianBlur(mask_bin.astype(np.float32) / 255.0, (9, 9), 0) * 1.15, 0.0, 1.0)[..., None]
        out = np.clip(healed.astype(np.float32) * feather + bgr.astype(np.float32) * (1.0 - feather), 0, 255).astype(np.uint8)
        engine = "telea"
    ok, enc = cv2.imencode(".jpg", out, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
    if not ok:
        raise gr.Error("Failed to encode erased image.")
    return json.dumps({"image_b64": base64.b64encode(enc.tobytes()).decode("ascii"), "engine_used": engine})


def _semantic_alpha_u8(bgr: np.ndarray, target: str, subj_alpha: np.ndarray) -> np.ndarray:
    """Skin/hair/clothes heuristics intersected with the subject matte.

    Honest scope: colour/position heuristics + subject alpha, NOT a
    MediaPipe multiclass model. Good enough for selective adjustments;
    brush refinement in the editor fixes edges.
    """
    h, w = bgr.shape[:2]
    ycrcb = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb)
    skin = cv2.inRange(ycrcb, np.array([35, 132, 76], dtype=np.uint8), np.array([250, 178, 130], dtype=np.uint8))
    k5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    skin = cv2.morphologyEx(cv2.morphologyEx(skin, cv2.MORPH_OPEN, k5), cv2.MORPH_CLOSE, k5)
    subj = (subj_alpha > 110).astype(np.uint8) * 255
    if target == "skin":
        alpha = cv2.bitwise_and(skin, subj)
    elif target == "hair":
        hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
        dark = cv2.inRange(hsv, np.array([0, 0, 0], dtype=np.uint8), np.array([180, 255, 105], dtype=np.uint8))
        cand = cv2.bitwise_and(cv2.bitwise_and(dark, subj), cv2.bitwise_not(skin))
        # Hair lives in the upper 65% / around the head, not shoes/shadow.
        cand[int(h * 0.72):, :] = 0
        cand = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
        # Keep components touching the top 45% (head region).
        num, labels, stats, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
        keep = np.zeros((h, w), dtype=np.uint8)
        top_labels = set(np.unique(labels[:max(4, int(h * 0.45)), :])) - {0}
        min_area = int(h * w * 0.002)
        for lbl in top_labels:
            if stats[lbl, cv2.CC_STAT_AREA] >= min_area:
                keep[labels == lbl] = 255
        alpha = keep if np.any(keep) else cand
    else:  # clothes: subject minus skin minus hair, lower-body emphasis
        hair = _semantic_alpha_u8(bgr, "hair", subj_alpha)
        alpha = cv2.bitwise_and(subj, cv2.bitwise_not(cv2.bitwise_or(skin, (hair > 110).astype(np.uint8) * 255)))
        alpha[:int(h * 0.18), :] = 0  # above shoulders is rarely clothes
        alpha = cv2.morphologyEx(alpha, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
        if np.count_nonzero(alpha > 110) < int(h * w * 0.002):
            alpha = cv2.bitwise_not(cv2.bitwise_or(skin, (hair > 110).astype(np.uint8) * 255))
            alpha[:int(h * 0.45), :] = 0
    return cv2.GaussianBlur(alpha, (7, 7), 0)



def auto_mask_b64(image_b64: str, target: str = "subject", request: gr.Request = None) -> str:
    """
    16GB RAM Neural Smart Auto-Mask (subject | background | sky).
    Returns base64 grayscale PNG (255 = masked region, 0 = excluded).
    """
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)
    target = (target or "subject").strip().lower()
    if target not in ("subject", "background", "sky", "skin", "hair", "clothes"):
        target = "subject"

    orig_h, orig_w = bgr.shape[:2]
    subj_alpha = _subject_alpha_u8(bgr)

    if target in ("skin", "hair", "clothes"):
        alpha = _semantic_alpha_u8(bgr, target, subj_alpha)
    elif target == "subject":
        alpha = subj_alpha
    elif target == "background":
        alpha = 255 - subj_alpha
    else:
        # Sky mask refined by subtracting neural foreground subject
        scale = min(1.0, 480.0 / float(max(orig_h, orig_w)))
        work_w = max(32, int(round(orig_w * scale)))
        work_h = max(32, int(round(orig_h * scale)))
        work = cv2.resize(bgr, (work_w, work_h), interpolation=cv2.INTER_AREA) if scale < 1.0 else bgr

        hsv = cv2.cvtColor(work, cv2.COLOR_BGR2HSV)
        gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
        grad = cv2.magnitude(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
        low_grad = grad < 38.0
        h_ch, s_ch, v_ch = cv2.split(hsv)
        blue_sky = (h_ch >= 85) & (h_ch <= 135) & (s_ch >= 22) & (v_ch >= 75)
        overcast_sky = (s_ch <= 55) & (v_ch >= 145)
        sunset_sky = ((h_ch <= 30) | (h_ch >= 155)) & (v_ch >= 120) & (s_ch >= 25)
        cand = ((blue_sky | overcast_sky | sunset_sky) & low_grad).astype(np.uint8) * 255
        cand[int(work_h * 0.78):, :] = 0
        cand = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))

        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
        sky_mask = np.zeros((work_h, work_w), dtype=np.uint8)
        top_band = max(4, int(work_h * 0.10))
        top_labels = set(np.unique(labels[:top_band, :])) - {0}
        min_area = int(work_h * work_w * 0.015)
        for lbl in top_labels:
            if stats[lbl, cv2.CC_STAT_AREA] >= min_area:
                sky_mask[labels == lbl] = 255

        if not np.any(sky_mask):
            yy = np.linspace(1.0, 0.0, work_h, dtype=np.float32)[:, None]
            sky_alpha = np.repeat((np.clip((yy - 0.55) / 0.45, 0.0, 1.0) * 255.0).astype(np.uint8), work_w, axis=1)
        else:
            sky_alpha = cv2.GaussianBlur(sky_mask, (11, 11), 0)

        if (work_w, work_h) != (orig_w, orig_h):
            sky_alpha = cv2.resize(sky_alpha, (orig_w, orig_h), interpolation=cv2.INTER_LINEAR)
        alpha = np.clip(sky_alpha.astype(np.float32) * (1.0 - subj_alpha.astype(np.float32) / 255.0), 0, 255).astype(np.uint8)

    out_scale = min(1.0, 768.0 / float(max(orig_h, orig_w)))
    out_w = max(32, int(round(orig_w * out_scale)))
    out_h = max(32, int(round(orig_h * out_scale)))
    if (out_w, out_h) != (orig_w, orig_h):
        alpha = cv2.resize(alpha, (out_w, out_h), interpolation=cv2.INTER_LINEAR)

    ok, enc = cv2.imencode(".png", alpha)
    if not ok:
        raise RuntimeError("Failed to encode auto-mask PNG.")
    out_b64 = base64.b64encode(enc.tobytes()).decode("ascii")
    del bgr, subj_alpha, alpha
    gc.collect()
    return out_b64


def bg_studio_b64(image_b64: str, bg_mode: str = "bokeh", blur_strength: int = 28, request: gr.Request = None) -> str:
    _verify_worker_auth(request)
    """16GB RAM Background Remove & DSLR Bokeh Studio (zero API quota)."""
    bgr = _decode_validated_b64(image_b64)

    bg_mode = (bg_mode or "bokeh").strip().lower()
    blur_strength = max(5, min(65, int(blur_strength or 28)))
    h, w = bgr.shape[:2]
    alpha_u8 = _subject_alpha_u8(bgr)

    if bg_mode == "transparent":
        bgra = cv2.cvtColor(bgr, cv2.COLOR_BGR2BGRA)
        bgra[..., 3] = alpha_u8
        _, enc = cv2.imencode(".png", bgra)
        out_b64 = base64.b64encode(enc.tobytes()).decode("ascii")
        del bgr, bgra, alpha_u8
        gc.collect()
        return out_b64

    a_f = (alpha_u8.astype(np.float32) / 255.0)[..., None]
    if bg_mode == "bokeh":
        k = max(5, int(round(blur_strength * (max(h, w) / 900.0))))
        if k % 2 == 0:
            k += 1
        bg = cv2.GaussianBlur(bgr, (k, k), 0)
    elif bg_mode == "white":
        bg = np.full((h, w, 3), 255, dtype=np.uint8)
    elif bg_mode == "obsidian":
        bg = np.full((h, w, 3), (18, 15, 13), dtype=np.uint8)
    else:
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        dx = (xx / max(1.0, float(w)) - 0.5) * 2.0
        dy = (yy / max(1.0, float(h)) - 0.45) * 2.0
        dist = np.clip(np.sqrt(dx * dx + dy * dy), 0.0, 1.0)[..., None]
        bg = np.clip(np.array([68.0, 48.0, 34.0], dtype=np.float32) * (1.0 - dist) + np.array([18.0, 14.0, 12.0], dtype=np.float32) * dist, 0, 255).astype(np.uint8)

    comp = np.clip(bgr.astype(np.float32) * a_f + bg.astype(np.float32) * (1.0 - a_f), 0, 255).astype(np.uint8)
    _, enc = cv2.imencode(".jpg", comp, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
    out_b64 = base64.b64encode(enc.tobytes()).decode("ascii")
    del bgr, bg, comp, alpha_u8
    gc.collect()
    return out_b64


def retouch_b64(image_b64: str, smooth: int = 35, blemish: int = 25, brighten: int = 15, eyes: int = 25, teeth: int = 15, hair: int = 0, master: int = 100, request: gr.Request = None) -> str:
    """16GB RAM Skin & YuNet Landmark-Aware Portrait Retouch (zero API quota)."""
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)

    smooth = max(0, min(100, int(smooth or 0)))
    blemish = max(0, min(100, int(blemish or 0)))
    brighten = max(0, min(100, int(brighten or 0)))
    eyes = max(0, min(100, int(eyes or 0)))
    teeth = max(0, min(100, int(teeth or 0)))
    hair = max(0, min(100, int(hair or 0)))
    master = max(0, min(100, int(master if master is not None else 100)))
    smooth = min(smooth, 85)  # identity guard

    h, w = bgr.shape[:2]
    out = bgr.astype(np.float32)

    face_dets = _detect_faces_detailed(bgr)

    ycrcb = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb)
    skin_bin = cv2.inRange(ycrcb, np.array([35, 132, 76], dtype=np.uint8), np.array([250, 178, 130], dtype=np.uint8))
    k_m = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    skin_bin = cv2.morphologyEx(cv2.morphologyEx(skin_bin, cv2.MORPH_OPEN, k_m), cv2.MORPH_CLOSE, k_m)
    edges = cv2.dilate(cv2.Canny(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), 55, 140), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)), iterations=1)
    skin_alpha = cv2.GaussianBlur(cv2.bitwise_and(skin_bin, cv2.bitwise_not(edges)).astype(np.float32) / 255.0, (11, 11), 0)[..., None]

    if blemish > 0:
        med = cv2.medianBlur(bgr, 7 if max(h, w) < 1000 else 11).astype(np.float32)
        spot = np.clip((np.mean(np.abs(out - med), axis=2, keepdims=True) - 8.0) / 28.0, 0.0, 1.0)
        b_a = skin_alpha * spot * (blemish / 100.0) * 0.75
        out = out * (1.0 - b_a) + med * b_a

    if smooth > 0:
        sigma = 25 + int(smooth * 0.65)
        bilat = cv2.bilateralFilter(np.clip(out, 0, 255).astype(np.uint8), 9 if max(h, w) < 1200 else 11, sigma, sigma).astype(np.float32)
        s_a = skin_alpha * (smooth / 100.0) * 0.72
        out = out * (1.0 - s_a) + bilat * s_a

    if brighten > 0:
        fm = np.zeros((h, w), dtype=np.float32)
        if face_dets:
            for fd in face_dets:
                fx, fy, fw, fh = fd["box"]
                cv2.ellipse(fm, (fx + fw // 2, fy + fh // 2), (int(fw * 0.62), int(fh * 0.72)), 0, 0, 360, 1.0, -1)
            fm = cv2.GaussianBlur(fm, (0, 0), max(9, int(min(h, w) * 0.03)))[..., None]
        else:
            fm = skin_alpha
        lifted = out * (1.0 + (brighten / 100.0) * 0.18)
        lifted[..., 2] += (brighten / 100.0) * 3.0
        out = out * (1.0 - fm) + lifted * fm

    if face_dets and (eyes > 0 or teeth > 0):
        cur_u8 = np.clip(out, 0, 255).astype(np.uint8)
        for fd in face_dets:
            fx, fy, fw, fh = fd["box"]
            lm = fd.get("landmarks")
            if eyes > 0:
                if lm and "re" in lm and "le" in lm:
                    rx, ry = lm["re"]
                    lx, ly = lm["le"]
                    iod = max(12.0, float(np.hypot(lx - rx, ly - ry)))
                    erx = max(6, int(round(iod * 0.34)))
                    ery = max(4, int(round(iod * 0.22)))
                    for (ecx, ecy) in ((rx, ry), (lx, ly)):
                        ex1, ex2 = max(0, int(round(ecx - erx))), min(w, int(round(ecx + erx)))
                        ey1, ey2 = max(0, int(round(ecy - ery))), min(h, int(round(ecy + ery)))
                        if ex2 > ex1 + 6 and ey2 > ey1 + 6:
                            roi = cur_u8[ey1:ey2, ex1:ex2].astype(np.float32)
                            sharp = np.clip(roi + (roi - cv2.GaussianBlur(roi, (0, 0), 1.4)) * ((eyes / 100.0) * 0.90) + (eyes / 100.0) * 5.0, 0, 255)
                            em = np.zeros((ey2 - ey1, ex2 - ex1), dtype=np.float32)
                            cv2.ellipse(em, ((ex2 - ex1) // 2, (ey2 - ey1) // 2), (max(2, (ex2 - ex1) // 2), max(2, (ey2 - ey1) // 2)), 0, 0, 360, 1.0, -1)
                            em = cv2.GaussianBlur(em, (7, 7), 0)[..., None]
                            out[ey1:ey2, ex1:ex2] = out[ey1:ey2, ex1:ex2] * (1.0 - em) + sharp * em
                else:
                    ex1, ex2 = max(0, fx + int(fw * 0.14)), min(w, fx + int(fw * 0.86))
                    ey1, ey2 = max(0, fy + int(fh * 0.22)), min(h, fy + int(fh * 0.50))
                    if ex2 > ex1 + 8 and ey2 > ey1 + 8:
                        roi = cur_u8[ey1:ey2, ex1:ex2].astype(np.float32)
                        sharp = np.clip(roi + (roi - cv2.GaussianBlur(roi, (0, 0), 1.6)) * ((eyes / 100.0) * 0.85) + (eyes / 100.0) * 5.0, 0, 255)
                        em = np.zeros((ey2 - ey1, ex2 - ex1), dtype=np.float32)
                        cv2.ellipse(em, ((ex2 - ex1) // 2, (ey2 - ey1) // 2), ((ex2 - ex1) // 2, (ey2 - ey1) // 2), 0, 0, 360, 1.0, -1)
                        em = cv2.GaussianBlur(em, (9, 9), 0)[..., None]
                        out[ey1:ey2, ex1:ex2] = out[ey1:ey2, ex1:ex2] * (1.0 - em) + sharp * em
            if teeth > 0:
                if lm and "rm" in lm and "lm" in lm:
                    rmx, rmy = lm["rm"]
                    lmx, lmy = lm["lm"]
                    mcx, mcy = (rmx + lmx) * 0.5, (rmy + lmy) * 0.5
                    mw = max(14.0, float(np.hypot(lmx - rmx, lmy - rmy)) * 1.15)
                    mh = max(10.0, mw * 0.52)
                    mx1, mx2 = max(0, int(round(mcx - mw * 0.5))), min(w, int(round(mcx + mw * 0.5)))
                    my1, my2 = max(0, int(round(mcy - mh * 0.5))), min(h, int(round(mcy + mh * 0.5)))
                else:
                    mx1, mx2 = max(0, fx + int(fw * 0.25)), min(w, fx + int(fw * 0.75))
                    my1, my2 = max(0, fy + int(fh * 0.65)), min(h, fy + int(fh * 0.90))
                if mx2 > mx1 + 8 and my2 > my1 + 8:
                    hsv_m = cv2.cvtColor(np.clip(out[my1:my2, mx1:mx2], 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
                    tc = cv2.GaussianBlur(((hsv_m[..., 2] > 145) & (hsv_m[..., 1] < 95)).astype(np.float32), (5, 5), 0)
                    st = teeth / 100.0
                    hsv_m[..., 1] = np.clip(hsv_m[..., 1] * (1.0 - 0.55 * st * tc), 0, 255)
                    hsv_m[..., 2] = np.clip(hsv_m[..., 2] + 22.0 * st * tc, 0, 255)
                    out[my1:my2, mx1:mx2] = cv2.cvtColor(hsv_m.astype(np.uint8), cv2.COLOR_HSV2BGR).astype(np.float32)

    if hair > 0:
        hsv_h = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
        hair_bin = cv2.bitwise_and(cv2.inRange(hsv_h, np.array([0,0,0],np.uint8), np.array([180,255,95],np.uint8)), cv2.bitwise_not(skin_bin))
        if face_dets:
            zone = np.zeros((h,w), np.uint8)
            for fd in face_dets:
                fx,fy,fw,fh = fd["box"]
                cv2.ellipse(zone,(fx+fw//2,max(0,fy+fh//3)),(int(fw*0.85),int(fh*0.85)),0,0,360,255,-1)
            hair_bin = cv2.bitwise_and(hair_bin, zone)
        ha = cv2.GaussianBlur(hair_bin.astype(np.float32)/255.0,(7,7),0)[...,None] * (hair/100.0) * 0.8
        sharp_h = cv2.detailEnhance(np.clip(out,0,255).astype(np.uint8),sigma_s=6,sigma_r=0.18).astype(np.float32)
        lifted_h = np.clip(sharp_h*(1.0+(hair/100.0)*0.10)+(hair/100.0)*4.0,0,255)
        out = out*(1-ha)+lifted_h*ha
    result = np.clip(out,0,255).astype(np.uint8)
    if master < 100:
        result = cv2.addWeighted(bgr, 1.0-master/100.0, result, master/100.0, 0)
    _, enc = cv2.imencode(".jpg", result, [int(cv2.IMWRITE_JPEG_QUALITY), 94])
    out_b64 = base64.b64encode(enc.tobytes()).decode("ascii")
    del bgr, out
    gc.collect()
    return json.dumps({"image_b64": out_b64, "faces": len(face_dets)})


def _c100(v, d=0):
    try: return max(0, min(100, int(float(v))))
    except Exception: return d


def portrait_depth_b64(image_b64, blur=45, relight=25, bg_grade=20, focus_x=50, focus_y=42, request: gr.Request = None) -> str:
    """Batch N depth-style blur (subject matte + focus falloff) + relight."""
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)
    blur, relight, bg_grade = _c100(blur,45), _c100(relight,25), _c100(bg_grade,20)
    focus_x, focus_y = _c100(focus_x,50), _c100(focus_y,42)
    h, w = bgr.shape[:2]
    subject = _subject_alpha_u8(bgr).astype(np.float32)/255.0
    yy, xx = np.mgrid[0:h,0:w].astype(np.float32)
    dist = np.sqrt(((xx/max(1,w))-focus_x/100.0)**2 + ((yy/max(1,h))-focus_y/100.0)**2)
    depth_bg = np.clip((1.0-subject)*(0.55+np.clip(dist*1.4,0,0.65)),0,1)
    out = bgr.astype(np.float32)
    if blur > 0:
        for frac, ksig in ((0.4,0.35),(0.7,0.7),(1.0,1.0)):
            sigma = max(1.0,(blur/100.0)*18.0*ksig*(max(h,w)/900.0))
            blurred = cv2.GaussianBlur(bgr,(0,0),sigma).astype(np.float32)
            weight = np.clip((depth_bg-(frac-0.35))/0.35,0,1)[...,None]*(blur/100.0)
            out = out*(1-weight)+blurred*weight
    if bg_grade > 0:
        bgw = ((1.0-subject)*(bg_grade/100.0))[...,None]
        graded = out.copy(); graded[...,0]*=1.04; graded[...,2]*=0.94; graded*=0.94
        out = out*(1-bgw)+graded*bgw
    if relight > 0:
        fm = np.zeros((h,w),np.float32)
        dets = _detect_faces_detailed(bgr)
        if dets:
            for fd in dets:
                fx,fy,fw,fh = fd["box"]
                cv2.ellipse(fm,(fx+fw//2,fy+fh//2),(int(fw*0.75),int(fh*0.85)),0,0,360,1.0,-1)
            fm = cv2.GaussianBlur(fm,(0,0),max(9,int(min(h,w)*0.04)))
        else:
            fm = subject
        direction = np.clip(1.0-(xx/max(1,w)+yy/max(1,h))*0.5,0,1)
        lit = out*(1.0+(relight/100.0)*0.22*direction)[...,None]
        lit[...,2] += (relight/100.0)*4.0*direction
        wgt = (fm*0.9)[...,None]
        out = out*(1-wgt)+lit*wgt
    _, enc = cv2.imencode(".jpg", np.clip(out,0,255).astype(np.uint8), [int(cv2.IMWRITE_JPEG_QUALITY),94])
    return base64.b64encode(enc.tobytes()).decode("ascii")


def enhance_b64(image_b64, denoise=20, dehaze=20, sharpen=30, detail=25, face_strength=60, bg_strength=60, restore=0, colourise=0, request: gr.Request = None) -> str:
    """Batch N enhance/restore/colourise (heuristic colourise, face/bg strength)."""
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)
    denoise,dehaze,sharpen,detail = _c100(denoise,20),_c100(dehaze,20),_c100(sharpen,30),_c100(detail,25)
    face_strength,bg_strength,restore,colourise = _c100(face_strength,60),_c100(bg_strength,60),_c100(restore),_c100(colourise)
    h,w = bgr.shape[:2]
    work = bgr.copy()
    if restore > 0:
        stretched = work.astype(np.float32)
        for c in range(3):
            lo,hi = np.percentile(stretched[...,c],[1,99])
            if hi > lo+8: stretched[...,c] = np.clip((stretched[...,c]-lo)*255.0/(hi-lo),0,255)
        med = cv2.medianBlur(work,5).astype(np.float32)
        spot = np.clip((np.mean(np.abs(work.astype(np.float32)-med),axis=2,keepdims=True)-18)/40.0,0,1)
        restored = stretched*(1-spot*0.7)+med*(spot*0.7)
        a = restore/100.0
        work = np.clip(work.astype(np.float32)*(1-a)+restored*a,0,255).astype(np.uint8)
    if denoise > 0:
        hl = max(3,int(round(3+denoise/100.0*7)))
        work = cv2.fastNlMeansDenoisingColored(work,None,hl,hl+2,7,15)
    enh = work.astype(np.float32)
    if dehaze > 0:
        lab = cv2.cvtColor(work,cv2.COLOR_BGR2LAB)
        lab[...,0] = cv2.createCLAHE(clipLimit=2.0+dehaze/100.0*2.0,tileGridSize=(8,8)).apply(lab[...,0])
        dehazed = cv2.cvtColor(lab,cv2.COLOR_LAB2BGR).astype(np.float32)
        haze_w = np.clip(np.min(work,axis=2).astype(np.float32)/255.0,0,1)[...,None]
        a = (dehaze/100.0)*(0.35+0.65*haze_w)
        enh = enh*(1-a)+dehazed*a
    if detail > 0:
        det = cv2.detailEnhance(np.clip(enh,0,255).astype(np.uint8),sigma_s=8,sigma_r=0.12+detail/100.0*0.25).astype(np.float32)
        a = detail/100.0*0.8; enh = enh*(1-a)+det*a
    if sharpen > 0:
        enh = enh + (enh-cv2.GaussianBlur(enh,(0,0),1.3))*(sharpen/100.0*1.1)
    if colourise > 0:
        hsv = cv2.cvtColor(np.clip(enh,0,255).astype(np.uint8),cv2.COLOR_BGR2HSV).astype(np.float32)
        boost = (colourise/100.0)*(1.6 if float(np.mean(hsv[...,1]))<45 else 0.55)
        hsv[...,1] = np.clip(hsv[...,1]*(1+boost)+(colourise/100.0)*14,0,255)
        col = cv2.cvtColor(hsv.astype(np.uint8),cv2.COLOR_HSV2BGR).astype(np.float32)
        lum = np.mean(col,axis=2,keepdims=True)/255.0
        col[...,2] += (colourise/100.0)*9.0*lum[...,0]
        col[...,0] += (colourise/100.0)*7.0*(1-lum[...,0])
        enh = col
    enh = np.clip(enh,0,255)
    fm = np.zeros((h,w),np.float32)
    dets = _detect_faces_detailed(bgr)
    for fd in dets:
        fx,fy,fw,fh = fd["box"]
        cv2.ellipse(fm,(fx+fw//2,fy+fh//2),(int(fw*0.72),int(fh*0.82)),0,0,360,1.0,-1)
    if dets: fm = cv2.GaussianBlur(fm,(0,0),max(7,int(min(h,w)*0.025)))
    weight = (fm*(face_strength/100.0)+(1-fm)*(bg_strength/100.0))[...,None]
    out = bgr.astype(np.float32)*(1-weight)+enh*weight
    _, enc = cv2.imencode(".jpg", np.clip(out,0,255).astype(np.uint8), [int(cv2.IMWRITE_JPEG_QUALITY),94])
    return base64.b64encode(enc.tobytes()).decode("ascii")


@spaces.GPU(duration=15)
def stylize_ui(img_rgb, style_id: str, request: gr.Request = None):
    # Fix-3 (C8): the public Gradio UI must not bypass worker auth or the
    # rate limit. Browser UI calls carry no x-celora-secret header, so
    # when a secret is configured/required they are rejected here exactly
    # like an unauthenticated API call; the Render backend (which sends
    # the header) is unaffected. Style IDs are allowlisted in
    # _get_session via run_onnx_bgr.
    _verify_worker_auth(request)
    if img_rgb is None:
        return None
    clean_style = _validate_style_id(style_id)
    bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR)
    out_bgr = run_onnx_bgr(bgr, style_id=clean_style, max_dim=1024)
    return cv2.cvtColor(out_bgr, cv2.COLOR_BGR2RGB)


models_found = _list_models() or ["AnimeGANv3_Hayao_36", "face_paint_512_v2_0", "Shinkai_53"]

with gr.Blocks(title="Celora ONNX 16GB Engine") as demo:
    gr.Markdown("## Celora ONNX 16GB Worker — Dedicated 16 GB RAM ONNX backend for Celora Studio.")
    with gr.Row():
        inp_img = gr.Image(type="numpy", label="Input Photo")
        out_img = gr.Image(type="numpy", label="Stylized Output")
    style_dd = gr.Dropdown(choices=models_found, value=models_found[0], label="ONNX Model")
    run_btn = gr.Button("Stylize", variant="primary")
    run_btn.click(stylize_ui, inputs=[inp_img, style_dd], outputs=out_img)

    # Hidden fast Base64 API endpoint called by Render (/gradio_api/call/stylize)
    api_in_b64 = gr.Textbox(visible=False)
    api_in_style = gr.Textbox(visible=False)
    api_in_dim = gr.Number(value=1024, visible=False)
    api_out_b64 = gr.Textbox(visible=False)
    api_trigger = gr.Button(visible=False)
    api_trigger.click(
        stylize_b64,
        inputs=[api_in_b64, api_in_style, api_in_dim],
        outputs=api_out_b64,
        api_name="stylize",
    )

    # Hidden fast Base64 Upscale API endpoint called by Render (/gradio_api/call/upscale)
    up_in_b64 = gr.Textbox(visible=False)
    up_in_scale = gr.Number(value=2, visible=False)
    up_in_sharpen = gr.Number(value=35, visible=False)
    up_in_denoise = gr.Number(value=20, visible=False)
    up_out_b64 = gr.Textbox(visible=False)
    up_trigger = gr.Button(visible=False)
    up_trigger.click(
        upscale_b64,
        inputs=[up_in_b64, up_in_scale, up_in_sharpen, up_in_denoise],
        outputs=up_out_b64,
        api_name="upscale",
    )

    # Hidden fast Base64 Background Studio endpoint (/gradio_api/call/bg_studio)
    bg_in_b64 = gr.Textbox(visible=False)
    bg_in_mode = gr.Textbox(value="bokeh", visible=False)
    bg_in_blur = gr.Number(value=28, visible=False)
    bg_out_b64 = gr.Textbox(visible=False)
    bg_trigger = gr.Button(visible=False)
    bg_trigger.click(
        bg_studio_b64,
        inputs=[bg_in_b64, bg_in_mode, bg_in_blur],
        outputs=bg_out_b64,
        api_name="bg_studio",
    )

    # Hidden fast Base64 Smart Auto-Mask endpoint (/gradio_api/call/auto_mask)
    am_in_b64 = gr.Textbox(visible=False)
    am_in_target = gr.Textbox(value="subject", visible=False)
    am_out_b64 = gr.Textbox(visible=False)
    am_trigger = gr.Button(visible=False)
    am_trigger.click(
        auto_mask_b64,
        inputs=[am_in_b64, am_in_target],
        outputs=am_out_b64,
        api_name="auto_mask",
    )

    # Hidden Batch M Magic Eraser endpoint (/gradio_api/call/inpaint)
    ip_in_b64 = gr.Textbox(visible=False)
    ip_mask_b64 = gr.Textbox(visible=False)
    ip_out_json = gr.Textbox(visible=False)
    ip_trigger = gr.Button(visible=False)
    ip_trigger.click(
        inpaint_b64,
        inputs=[ip_in_b64, ip_mask_b64],
        outputs=ip_out_json,
        api_name="inpaint",
    )

    # Hidden fast Base64 Portrait Retouch endpoint (/gradio_api/call/retouch)
    rt_in_b64 = gr.Textbox(visible=False)
    rt_in_sm = gr.Number(value=35, visible=False)
    rt_in_bl = gr.Number(value=25, visible=False)
    rt_in_br = gr.Number(value=15, visible=False)
    rt_in_ey = gr.Number(value=25, visible=False)
    rt_in_te = gr.Number(value=15, visible=False)
    rt_in_ha = gr.Number(value=0, visible=False)
    rt_in_ma = gr.Number(value=100, visible=False)
    rt_out_json = gr.Textbox(visible=False)
    rt_trigger = gr.Button(visible=False)
    rt_trigger.click(
        retouch_b64,
        inputs=[rt_in_b64, rt_in_sm, rt_in_bl, rt_in_br, rt_in_ey, rt_in_te, rt_in_ha, rt_in_ma],
        outputs=rt_out_json,
        api_name="retouch",
    )

    # Batch N hidden endpoints: enhance + portrait_depth
    en_ins = [gr.Textbox(visible=False)] + [gr.Number(value=v, visible=False) for v in (20,20,30,25,60,60,0,0)]
    en_out = gr.Textbox(visible=False); en_trigger = gr.Button(visible=False)
    en_trigger.click(enhance_b64, inputs=en_ins, outputs=en_out, api_name="enhance")
    pd_ins = [gr.Textbox(visible=False)] + [gr.Number(value=v, visible=False) for v in (45,25,20,50,42)]
    pd_out = gr.Textbox(visible=False); pd_trigger = gr.Button(visible=False)
    pd_trigger.click(portrait_depth_b64, inputs=pd_ins, outputs=pd_out, api_name="portrait_depth")

if __name__ == "__main__":
    _start_neural_prewarm()
    demo.launch()
