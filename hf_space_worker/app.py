import base64
import gc
import hmac
import json
import os
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Dict, Tuple

import cv2
import gradio as gr
import spaces
import numpy as np
import onnxruntime as ort

MODEL_DIR = Path(__file__).resolve().parent / "models"
_SESSION_CACHE: Dict[str, Tuple[ort.InferenceSession, str, str, bool, int, int]] = {}


def _list_models():
    if not MODEL_DIR.exists():
        return []
    return sorted(p.stem for p in MODEL_DIR.glob("*.onnx"))


def _get_session(style_id: str):
    if style_id in _SESSION_CACHE:
        return _SESSION_CACHE[style_id]
    model_path = MODEL_DIR / f"{style_id}.onnx"
    if not model_path.exists():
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
WORKER_REQUIRE_SECRET = os.getenv('CELORA_WORKER_REQUIRE_SECRET', 'False').strip().lower() in ('true', '1', 'yes')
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

def stylize_b64(image_b64: str, style_id: str, max_dim: int = 1024, request: gr.Request = None) -> str:
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)
    clean_style = str(style_id or "").strip()
    allowed_models = set(_list_models())
    if allowed_models and clean_style not in allowed_models:
        raise ValueError(f"Unsupported style_id: {clean_style}")
    safe_dim = max(256, min(1280, int(max_dim or 1024)))
    res = run_onnx_bgr(bgr, style_id=clean_style, max_dim=safe_dim)
    ok, enc = cv2.imencode(".jpg", res, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    if not ok:
        raise RuntimeError("Failed to encode stylized output.")
    return base64.b64encode(enc.tobytes()).decode("ascii")

def upscale_b64(image_b64: str, scale: int = 2, sharpen: int = 35, denoise: int = 20, request: gr.Request = None) -> str:
    """
    16GB RAM Super-Resolution Upscale (2x HD or 4x Ultra up to 4096px).
    Runs on Space CPU RAM (uses zero ZeroGPU or API daily quota).
    """
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)

    scale = 4 if int(scale) >= 4 else 2
    sharpen = max(0, min(100, int(sharpen)))
    denoise = max(0, min(100, int(denoise)))

    work = bgr
    if denoise > 0:
        h_lum = max(3, int(round(3 + (denoise / 100.0) * 8)))
        h_col = max(3, int(round(3 + (denoise / 100.0) * 10)))
        work = cv2.fastNlMeansDenoisingColored(work, None, h_lum, h_col, 7, 15)

    h, w = work.shape[:2]
    target_w = int(round(w * scale))
    target_h = int(round(h * scale))
    if max(target_w, target_h) > 4096:
        r = 4096.0 / float(max(target_w, target_h))
        target_w = max(w, int(round(target_w * r)))
        target_h = max(h, int(round(target_h * r)))

    if scale == 4 and target_w > w * 2:
        mid_w = int(round((w + target_w) * 0.5))
        mid_h = int(round((h + target_h) * 0.5))
        up = cv2.resize(work, (mid_w, mid_h), interpolation=cv2.INTER_LANCZOS4)
        up = cv2.detailEnhance(up, sigma_s=8, sigma_r=0.12)
        up = cv2.resize(up, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)
    else:
        up = cv2.resize(work, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)

    if sharpen > 0:
        lab = cv2.cvtColor(up, cv2.COLOR_BGR2LAB).astype(np.float32)
        l_ch = lab[..., 0]
        amt = (sharpen / 100.0) * 1.2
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


def retouch_b64(image_b64: str, smooth: int = 35, blemish: int = 25, brighten: int = 15, eyes: int = 25, teeth: int = 15, request: gr.Request = None) -> str:
    """16GB RAM Skin & Face-Aware Portrait Retouch (zero API quota)."""
    _verify_worker_auth(request)
    bgr = _decode_validated_b64(image_b64)

    smooth = max(0, min(100, int(smooth or 0)))
    blemish = max(0, min(100, int(blemish or 0)))
    brighten = max(0, min(100, int(brighten or 0)))
    eyes = max(0, min(100, int(eyes or 0)))
    teeth = max(0, min(100, int(teeth or 0)))

    h, w = bgr.shape[:2]
    out = bgr.astype(np.float32)

    faces = []
    try:
        clf = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
        if not clf.empty():
            gray_f = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
            sc = min(1.0, 640.0 / float(max(h, w)))
            sm = cv2.resize(gray_f, (max(32, int(w * sc)), max(32, int(h * sc)))) if sc < 1.0 else gray_f
            for (fx, fy, fw, fh) in clf.detectMultiScale(sm, scaleFactor=1.12, minNeighbors=4, minSize=(28, 28)):
                faces.append((int(round(fx / sc)), int(round(fy / sc)), int(round(fw / sc)), int(round(fh / sc))))
    except Exception:
        pass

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
        if faces:
            for (fx, fy, fw, fh) in faces:
                cv2.ellipse(fm, (fx + fw // 2, fy + fh // 2), (int(fw * 0.62), int(fh * 0.72)), 0, 0, 360, 1.0, -1)
            fm = cv2.GaussianBlur(fm, (0, 0), max(9, int(min(h, w) * 0.03)))[..., None]
        else:
            fm = skin_alpha
        lifted = out * (1.0 + (brighten / 100.0) * 0.18)
        lifted[..., 2] += (brighten / 100.0) * 3.0
        out = out * (1.0 - fm) + lifted * fm

    if faces and (eyes > 0 or teeth > 0):
        cur_u8 = np.clip(out, 0, 255).astype(np.uint8)
        for (fx, fy, fw, fh) in faces:
            if eyes > 0:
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
                mx1, mx2 = max(0, fx + int(fw * 0.25)), min(w, fx + int(fw * 0.75))
                my1, my2 = max(0, fy + int(fh * 0.65)), min(h, fy + int(fh * 0.90))
                if mx2 > mx1 + 8 and my2 > my1 + 8:
                    hsv_m = cv2.cvtColor(np.clip(out[my1:my2, mx1:mx2], 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
                    tc = cv2.GaussianBlur(((hsv_m[..., 2] > 145) & (hsv_m[..., 1] < 95)).astype(np.float32), (5, 5), 0)
                    st = teeth / 100.0
                    hsv_m[..., 1] = np.clip(hsv_m[..., 1] * (1.0 - 0.55 * st * tc), 0, 255)
                    hsv_m[..., 2] = np.clip(hsv_m[..., 2] + 22.0 * st * tc, 0, 255)
                    out[my1:my2, mx1:mx2] = cv2.cvtColor(hsv_m.astype(np.uint8), cv2.COLOR_HSV2BGR).astype(np.float32)

    _, enc = cv2.imencode(".jpg", np.clip(out, 0, 255).astype(np.uint8), [int(cv2.IMWRITE_JPEG_QUALITY), 94])
    out_b64 = base64.b64encode(enc.tobytes()).decode("ascii")
    del bgr, out
    gc.collect()
    return json.dumps({"image_b64": out_b64, "faces": len(faces)})


@spaces.GPU(duration=15)
def stylize_ui(img_rgb, style_id: str):
    if img_rgb is None:
        return None
    bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR)
    out_bgr = run_onnx_bgr(bgr, style_id=style_id, max_dim=1024)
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

    # Hidden fast Base64 Portrait Retouch endpoint (/gradio_api/call/retouch)
    rt_in_b64 = gr.Textbox(visible=False)
    rt_in_sm = gr.Number(value=35, visible=False)
    rt_in_bl = gr.Number(value=25, visible=False)
    rt_in_br = gr.Number(value=15, visible=False)
    rt_in_ey = gr.Number(value=25, visible=False)
    rt_in_te = gr.Number(value=15, visible=False)
    rt_out_json = gr.Textbox(visible=False)
    rt_trigger = gr.Button(visible=False)
    rt_trigger.click(
        retouch_b64,
        inputs=[rt_in_b64, rt_in_sm, rt_in_bl, rt_in_br, rt_in_ey, rt_in_te],
        outputs=rt_out_json,
        api_name="retouch",
    )

if __name__ == "__main__":
    demo.launch()
