"""Celora Pro AI Video Studio Engine (Text-to-Video, Image-to-Video, Video-to-Video).

Routes Pro requests across free open-weight Hugging Face ZeroGPU Spaces
(LTX-2.5, Wan 2.2 TI2V-5B / Animate, HunyuanVideo 1.5) using `gradio_client`
with clean fallback and zero exposure of internal model/provider names to users.
Python 3.9 compatible.
"""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
from pathlib import Path
from typing import Callable, Optional, Tuple

logger = logging.getLogger(__name__)

# Ordered multi-tier free ZeroGPU Space routing (configurable via env vars)
T2V_SPACES = [
    os.environ.get("CELORA_T2V_SPACE_1", "Lightricks/ltx-video-distilled").strip(),
    os.environ.get("CELORA_T2V_SPACE_2", "Wan-AI/Wan2.2-TI2V-5B").strip(),
    os.environ.get("CELORA_T2V_SPACE_3", "tencent/HunyuanVideo").strip(),
]

I2V_SPACES = [
    os.environ.get("CELORA_I2V_SPACE_1", "Wan-AI/Wan2.2-TI2V-5B").strip(),
    os.environ.get("CELORA_I2V_SPACE_2", "Lightricks/ltx-video-distilled").strip(),
    os.environ.get("CELORA_I2V_SPACE_3", "Wan-AI/Wan2.1").strip(),
]

V2V_SPACES = [
    os.environ.get("CELORA_V2V_SPACE_1", "Wan-AI/Wan2.2-Animate-14B").strip(),
    os.environ.get("CELORA_V2V_SPACE_2", "Lightricks/ltx-video-distilled").strip(),
]

ASPECT_DIMENSIONS = {
    "16:9": (768, 448),
    "9:16": (448, 768),
    "1:1": (576, 576),
}


def _extract_video_path(result) -> Optional[Path]:
    """Recursively locate a generated video file path from Gradio predict output."""
    if isinstance(result, str):
        p = Path(result)
        if p.is_file() and p.suffix.lower() in (".mp4", ".webm", ".mov", ".gif"):
            return p
        return None
    if isinstance(result, dict):
        for k in ("video", "path", "url", "value"):
            if k in result:
                found = _extract_video_path(result[k])
                if found:
                    return found
        for v in result.values():
            found = _extract_video_path(v)
            if found:
                return found
    if isinstance(result, (list, tuple)):
        for item in result:
            found = _extract_video_path(item)
            if found:
                return found
    return None


def _call_space_video(
    space_id: str,
    mode: str,
    prompt: str,
    width: int,
    height: int,
    duration_sec: int,
    source_path: Optional[Path] = None,
    hf_token: Optional[str] = None,
) -> Optional[Path]:
    """Attempt generation against a single Gradio ZeroGPU Space."""
    if not space_id:
        return None
    try:
        from gradio_client import Client, handle_file  # type: ignore
    except Exception as exc:
        logger.warning("gradio_client unavailable for AI video: %s", exc)
        return None

    token = (hf_token or os.environ.get("HF_TOKEN") or "").strip() or None
    try:
        client = Client(space_id, token=token)
    except Exception as exc:
        logger.warning("Could not connect to video tier %s: %s", space_id, exc)
        return None

    # Inspect endpoints cleanly to adapt across LTX / Wan / Hunyuan schemas
    candidate_calls = []
    if mode == "text_to_video":
        candidate_calls = [
            ("/text_to_video", {"prompt": prompt, "height": height, "width": width, "duration": duration_sec}),
            ("/generate", {"prompt": prompt, "height": height, "width": width}),
            ("/predict", {"prompt": prompt}),
            (None, [prompt]),
        ]
    elif mode == "image_to_video" and source_path:
        hfile = handle_file(str(source_path))
        candidate_calls = [
            ("/image_to_video", {"image": hfile, "prompt": prompt, "duration": duration_sec}),
            ("/generate", {"image": hfile, "prompt": prompt}),
            ("/predict", {"image": hfile, "prompt": prompt}),
            (None, [hfile, prompt]),
        ]
    elif mode == "video_to_video" and source_path:
        hfile = handle_file(str(source_path))
        candidate_calls = [
            ("/video_to_video", {"video": hfile, "prompt": prompt}),
            ("/generate", {"video": hfile, "prompt": prompt}),
            ("/predict", {"video": hfile, "prompt": prompt}),
            (None, [hfile, prompt]),
        ]

    for api_name, payload in candidate_calls:
        try:
            if isinstance(payload, dict):
                if api_name:
                    res = client.predict(api_name=api_name, **payload)
                else:
                    res = client.predict(**payload)
            else:
                res = client.predict(*payload)
            vid_path = _extract_video_path(res)
            if vid_path and vid_path.is_file() and vid_path.stat().st_size > 1024:
                return vid_path
        except Exception:
            continue
    return None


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

    width, height = ASPECT_DIMENSIONS.get(aspect_ratio, (768, 448))
    duration_sec = max(3, min(5, int(duration_sec or 4)))

    if progress_cb:
        progress_cb(15, "Preparing Celora Pro Video Engine...")

    spaces = (
        T2V_SPACES if mode == "text_to_video"
        else I2V_SPACES if mode == "image_to_video"
        else V2V_SPACES
    )
    spaces = [s for s in spaces if s]

    for idx, space_id in enumerate(spaces):
        if progress_cb:
            pct = 28 + idx * 20
            label = (
                "Synthesizing video & audio frames..."
                if (mode == "text_to_video" and sync_audio)
                else "Animating visual frames in HD..."
            )
            progress_cb(min(78, pct), label)

        result_path = _call_space_video(
            space_id=space_id,
            mode=mode,
            prompt=clean_prompt,
            width=width,
            height=height,
            duration_sec=duration_sec,
            source_path=source_path,
            hf_token=hf_token,
        )
        if result_path:
            output_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(str(result_path), str(output_path))
            if progress_cb:
                progress_cb(90, "Finalizing HD video export...")
            return True, "Generated with Celora Pro Video Studio."

    return (
        False,
        "Celora Pro cloud video GPUs are currently at capacity. Please try again in a moment.",
    )
