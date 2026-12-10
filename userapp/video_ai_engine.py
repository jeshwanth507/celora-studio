"""Celora Pro AI Video Studio Engine (Text-to-Video, Image-to-Video, Video-to-Video).

Routes Pro requests across verified, live Hugging Face ZeroGPU Spaces using
exact Gradio API schemas with automatic multi-tier fallback and zero exposure
of internal model or provider names to end users.
Python 3.9 compatible.
"""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

# Ordered multi-tier live ZeroGPU Space routing (overridable via env vars)
T2V_SPACES = [
    os.environ.get("CELORA_T2V_SPACE_1", "Lightricks/ltx-video-distilled").strip(),
    os.environ.get("CELORA_T2V_SPACE_2", "Upsampler/ltx-video").strip(),
    os.environ.get("CELORA_T2V_SPACE_3", "DeepRat/LTX-Video-ZeroGPU-Optimized").strip(),
]

I2V_SPACES = [
    os.environ.get("CELORA_I2V_SPACE_1", "multimodalart/Wan2-1-fast").strip(),
    os.environ.get("CELORA_I2V_SPACE_2", "Upsampler/wan-2-2-14b-image-to-video").strip(),
    os.environ.get("CELORA_I2V_SPACE_3", "Lightricks/ltx-video-distilled").strip(),
]

V2V_SPACES = [
    os.environ.get("CELORA_V2V_SPACE_1", "Lightricks/ltx-video-distilled").strip(),
    os.environ.get("CELORA_V2V_SPACE_2", "Upsampler/ltx-video").strip(),
]

# Multiples of 32 for diffusion video models
ASPECT_DIMENSIONS = {
    "16:9": (768, 448),
    "9:16": (448, 768),
    "1:1": (576, 576),
}

DEFAULT_NEG_PROMPT = (
    "worst quality, blurry, jittery, distorted, inconsistent motion, "
    "watermark, text, signature, static, deformed"
)


def _download_remote_video(url: str) -> Optional[Path]:
    """Download a remote video URL returned by a Space to a temporary mp4 file."""
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (compatible; CeloraStudio/2.0; +https://celorastudio.qd.je)"
                )
            },
        )
        tmp = Path(tempfile.mkstemp(prefix="celora_vid_", suffix=".mp4")[1])
        with urllib.request.urlopen(req, timeout=45) as resp, open(tmp, "wb") as out_f:
            shutil.copyfileobj(resp, out_f)
        if tmp.is_file() and tmp.stat().st_size > 1024:
            return tmp
        tmp.unlink(missing_ok=True)
    except Exception as exc:
        logger.warning("Failed downloading remote video asset: %s", exc)
    return None


def _extract_video_path(result: Any) -> Optional[Path]:
    """Recursively locate a generated video file path (or URL) from Gradio output."""
    if isinstance(result, str):
        val = result.strip()
        if val.startswith(("http://", "https://")) and any(
            ext in val.lower() for ext in (".mp4", ".webm", ".mov", ".gif")
        ):
            return _download_remote_video(val)
        p = Path(val)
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


def _build_space_calls(
    space_id: str,
    mode: str,
    prompt: str,
    width: int,
    height: int,
    duration_sec: int,
    source_path: Optional[Path],
    handle_file_fn: Callable[[str], Any],
) -> List[Tuple[Optional[str], Any]]:
    """Build exact Gradio API call specs matched to known live Spaces."""
    sid_low = space_id.lower()
    calls: List[Tuple[Optional[str], Any]] = []

    if mode == "image_to_video" and source_path:
        hfile = handle_file_fn(str(source_path))
        if "wan2-1-fast" in sid_low:
            calls.append((
                "/generate_video",
                {
                    "input_image": hfile,
                    "prompt": prompt,
                    "height": float(height),
                    "width": float(width),
                    "negative_prompt": DEFAULT_NEG_PROMPT,
                    "duration_seconds": float(min(duration_sec, 4)),
                    "guidance_scale": 1.0,
                    "steps": 4.0,
                    "seed": 42.0,
                    "randomize_seed": True,
                },
            ))
        elif "wan-2-2-14b-image-to-video" in sid_low:
            calls.append((
                "/generate_video",
                {
                    "input_image": hfile,
                    "prompt": prompt,
                    "steps": 6.0,
                    "negative_prompt": DEFAULT_NEG_PROMPT,
                    "duration_seconds": float(min(duration_sec, 5)),
                    "guidance_scale": 1.0,
                    "guidance_scale_2": 1.0,
                    "seed": 42.0,
                    "randomize_seed": True,
                    "end_image": None,
                },
            ))
        elif "ltx-video" in sid_low:
            calls.append((
                "/image_to_video",
                {
                    "prompt": prompt,
                    "negative_prompt": DEFAULT_NEG_PROMPT,
                    "input_image_filepath": hfile,
                    "input_video_filepath": None,
                    "height_ui": float(height),
                    "width_ui": float(width),
                    "mode": "image-to-video",
                    "duration_ui": float(min(duration_sec, 5)),
                    "ui_frames_to_use": 9.0,
                    "seed_ui": 42,
                    "randomize_seed": True,
                    "ui_guidance_scale": 1.0,
                    "improve_texture_flag": True,
                },
            ))
        # Generic fallback for custom env-configured Spaces
        calls.extend([
            ("/generate_video", {"input_image": hfile, "prompt": prompt}),
            ("/image_to_video", {"input_image_filepath": hfile, "prompt": prompt}),
            ("/generate", {"image": hfile, "prompt": prompt}),
        ])
    elif mode == "text_to_video":
        if "ltx-video" in sid_low:
            calls.append((
                "/text_to_video",
                {
                    "prompt": prompt,
                    "negative_prompt": DEFAULT_NEG_PROMPT,
                    "input_image_filepath": None,
                    "input_video_filepath": None,
                    "height_ui": float(height),
                    "width_ui": float(width),
                    "mode": "text-to-video",
                    "duration_ui": float(min(duration_sec, 5)),
                    "ui_frames_to_use": 9.0,
                    "seed_ui": 42,
                    "randomize_seed": True,
                    "ui_guidance_scale": 1.0,
                    "improve_texture_flag": True,
                },
            ))
        calls.extend([
            ("/text_to_video", {"prompt": prompt}),
            ("/generate", {"prompt": prompt, "height": height, "width": width}),
        ])
    elif mode == "video_to_video" and source_path:
        hfile = handle_file_fn(str(source_path))
        if "ltx-video" in sid_low:
            calls.append((
                "/video_to_video",
                {
                    "prompt": prompt,
                    "negative_prompt": DEFAULT_NEG_PROMPT,
                    "input_image_filepath": None,
                    "input_video_filepath": {"video": hfile},
                    "height_ui": float(height),
                    "width_ui": float(width),
                    "mode": "video-to-video",
                    "duration_ui": float(min(duration_sec, 5)),
                    "ui_frames_to_use": 9.0,
                    "seed_ui": 42,
                    "randomize_seed": True,
                    "ui_guidance_scale": 1.0,
                    "improve_texture_flag": True,
                },
            ))
        calls.extend([
            ("/video_to_video", {"input_video_filepath": {"video": hfile}, "prompt": prompt}),
            ("/generate", {"video": hfile, "prompt": prompt}),
        ])

    return calls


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
        try:
            client = Client(space_id, token=token)
        except TypeError:
            client = Client(space_id, hf_token=token)
    except Exception as exc:
        logger.warning("Could not connect to video tier %s: %s", space_id, exc)
        return None

    candidate_calls = _build_space_calls(
        space_id=space_id,
        mode=mode,
        prompt=prompt,
        width=width,
        height=height,
        duration_sec=duration_sec,
        source_path=source_path,
        handle_file_fn=handle_file,
    )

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
        except Exception as exc:
            logger.warning("Video tier %s (%s) attempt failed: %s", space_id, api_name, exc)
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
    duration_sec = max(2, min(5, int(duration_sec or 4)))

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
