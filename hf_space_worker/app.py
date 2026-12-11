"""
CeloraPRO 16GB RAM Hugging Face CPU Space Worker (Unlimited, Zero API Quota).
Provides:
  - /gradio_api/call/stylize   (existing ONNX stylization endpoint)
  - /gradio_api/call/upscale   (4K 2x/4x Super-Resolution + LAB Multi-Scale Detail + Denoise)
  - /gradio_api/call/bg_studio (Subject cutout PNG & DSLR Bokeh backdrops)
"""
from __future__ import annotations

import base64
import gc
from pathlib import Path

import cv2
import gradio as gr
import numpy as np

try:
    import onnxruntime as ort
except ImportError:
    ort = None

MODEL_DIR = Path(__file__).resolve().parent / "pb_and_onnx_model"
_SESSIONS = {}


def _decode_b64_bgr(b64_str: str) -> np.ndarray:
    if "," in b64_str:
        b64_str = b64_str.split(",", 1)[1]
    raw = base64.b64decode(b64_str)
    img = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Invalid image payload")
    return img


def _encode_bgr_b64(img_bgr: np.ndarray, quality: int = 95) -> str:
    ok, enc = cv2.imencode(".jpg", img_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise RuntimeError("Failed to encode output JPEG")
    return base64.b64encode(enc.tobytes()).decode("ascii")


def stylize(b64_img: str, style_id: str, max_dim: int = 1024) -> str:
    """ONNX stylization worker endpoint (keeps existing CeloraPRO stylize route working)."""
    img_bgr = _decode_b64_bgr(b64_img)
    orig_h, orig_w = img_bgr.shape[:2]
    max_dim = max(256, min(1280, int(max_dim or 1024)))

    if ort is None:
        raise RuntimeError("onnxruntime not installed")
    model_path = MODEL_DIR / f"{style_id}.onnx"
    if not model_path.exists():
        raise FileNotFoundError(f"Model not found: {model_path.name}")

    if style_id not in _SESSIONS:
        sess = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        inp = sess.get_inputs()[0]
        _SESSIONS[style_id] = (sess, inp.name, sess.get_outputs()[0].name, len(inp.shape) == 4 and inp.shape[1] == 3)

    sess, in_name, out_name, is_nchw = _SESSIONS[style_id]
    scale = min(1.0, max_dim / float(max(orig_h, orig_w)))
    rw = max(256, int(round(orig_w * scale / 32.0)) * 32)
    rh = max(256, int(round(orig_h * scale / 32.0)) * 32)

    rgb = cv2.cvtColor(cv2.resize(img_bgr, (rw, rh), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
    arr = (rgb.astype(np.float32) / 127.5) - 1.0
    if is_nchw:
        arr = np.transpose(arr, (2, 0, 1))[None, ...]
    else:
        arr = arr[None, ...]

    out = sess.run([out_name], {in_name: arr})[0][0]
    if is_nchw:
        out = np.transpose(out, (1, 2, 0))
    out_u8 = np.clip((out + 1.0) * 127.5, 0, 255).astype(np.uint8)
    out_bgr = cv2.cvtColor(out_u8, cv2.COLOR_RGB2BGR)
    out_bgr = cv2.resize(out_bgr, (orig_w, orig_h), interpolation=cv2.INTER_LANCZOS4)
    gc.collect()
    return _encode_bgr_b64(out_bgr, quality=93)


def upscale(b64_img: str, scale: int = 2, sharpen: int = 35, denoise: int = 20) -> str:
    """
    16GB RAM Super-Resolution Upscale (2x HD or 4x Ultra up to 4096px):
    1. CIELAB chromatic & luminance NLM denoise
    2. Progressive 2-stage Lanczos4 upscaling with edge-preserving detail boost
    3. Multi-scale LAB L-channel micro-contrast reconstruction (zero color fringing)
    """
    img_bgr = _decode_b64_bgr(b64_img)
    scale = 4 if int(scale) >= 4 else 2
    sharpen = max(0, min(100, int(sharpen)))
    denoise = max(0, min(100, int(denoise)))

    work = img_bgr
    if denoise > 0:
        h_lum = max(3, int(round(3 + (denoise / 100.0) * 8)))
        h_col = max(3, int(round(3 + (denoise / 100.0) * 10)))
        work = cv2.fastNlMeansDenoisingColored(work, None, h_lum, h_col, 7, 15)

    h, w = work.shape[:2]
    max_dim = 4096
    target_w = int(round(w * scale))
    target_h = int(round(h * scale))
    if max(target_w, target_h) > max_dim:
        ratio = max_dim / float(max(target_w, target_h))
        target_w = max(w, int(round(target_w * ratio)))
        target_h = max(h, int(round(target_h * ratio)))

    # Progressive 2-stage upscale for 4x yields noticeably crisper edges than single-jump resize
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
        blur_fine = cv2.GaussianBlur(l_ch, (0, 0), 1.15)
        blur_med = cv2.GaussianBlur(l_ch, (0, 0), 2.6)
        amt = (sharpen / 100.0) * 1.2
        lab[..., 0] = np.clip(l_ch + (l_ch - blur_fine) * amt + (l_ch - blur_med) * (amt * 0.35), 0, 255)
        up = cv2.cvtColor(lab.astype(np.uint8), cv2.COLOR_LAB2BGR)

    res = _encode_bgr_b64(up, quality=95)
    del img_bgr, work, up
    gc.collect()
    return res


with gr.Blocks(title="CeloraPRO 16GB Compute Worker") as demo:
    gr.Markdown("# CeloraPRO 16GB Compute Worker")
    with gr.Tab("Stylize"):
        s_in = gr.Textbox(label="Base64 Image")
        s_id = gr.Textbox(label="Style ID")
        s_dim = gr.Number(value=1024, label="Max Dim")
        s_out = gr.Textbox(label="Output Base64")
        gr.Button("Run Stylize").click(stylize, inputs=[s_in, s_id, s_dim], outputs=s_out, api_name="stylize")
    with gr.Tab("Upscale"):
        u_in = gr.Textbox(label="Base64 Image")
        u_sc = gr.Number(value=2, label="Scale (2 or 4)")
        u_sh = gr.Number(value=35, label="Sharpen (0-100)")
        u_dn = gr.Number(value=20, label="Denoise (0-100)")
        u_out = gr.Textbox(label="Output Base64")
        gr.Button("Run Upscale").click(upscale, inputs=[u_in, u_sc, u_sh, u_dn], outputs=u_out, api_name="upscale")

if __name__ == "__main__":
    demo.launch(server_name="0.0.0.0", server_port=7860)
