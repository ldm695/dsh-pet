"""FFprobe/FFmpeg I/O for transparent WebM frame pipelines."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np


def probe_video(path: Path) -> tuple[int, int, str, str]:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-c:v",
        "libvpx-vp9",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,r_frame_rate,pix_fmt",
        "-of",
        "json",
        str(path),
    ]
    out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL).decode(
        "utf-8", errors="ignore"
    )
    stream = json.loads(out)["streams"][0]
    return (
        int(stream["width"]),
        int(stream["height"]),
        str(stream["r_frame_rate"]),
        str(stream.get("pix_fmt", "")),
    )


def decode_rgba(path: Path, w: int, h: int) -> np.ndarray:
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-v",
        "error",
        "-c:v",
        "libvpx-vp9",
        "-i",
        str(path),
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-",
    ]
    raw = subprocess.check_output(cmd, stderr=subprocess.DEVNULL)
    frame_bytes = w * h * 4
    n_frames = len(raw) // frame_bytes
    if n_frames == 0:
        return np.zeros((0, h, w, 4), dtype=np.uint8)
    return (
        np.frombuffer(raw[: n_frames * frame_bytes], dtype=np.uint8)
        .reshape((n_frames, h, w, 4))
        .copy()
    )


def encode_webm(frames: np.ndarray, out_path: Path, fps: str, crf: int = 24) -> None:
    _, h, w, _ = frames.shape
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        f"{w}x{h}",
        "-r",
        fps,
        "-i",
        "-",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-crf",
        str(crf),
        "-b:v",
        "0",
        "-deadline",
        "good",
        "-cpu-used",
        "2",
        "-auto-alt-ref",
        "0",
        str(out_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    _, err = proc.communicate(frames.tobytes())
    if proc.returncode != 0:
        raise RuntimeError(
            f"ffmpeg encode failed: {err.decode('utf-8', errors='ignore')}"
        )
