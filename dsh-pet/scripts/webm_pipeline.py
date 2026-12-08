"""Per-file WebM cleaning, validation, and atomic output workflow."""

from __future__ import annotations

import os
import time
from pathlib import Path

import numpy as np
from webm_codec import decode_rgba, encode_webm, probe_video
from webm_cleaning import clean_frames_v3
from webm_edge_aa import apply_edge_aa


def finalize_and_encode(
    src: Path,
    dst: Path,
    final_frames: np.ndarray,
    w: int,
    h: int,
    fps: str,
    orig_pix_fmt: str,
    crf: int,
    verify: bool,
    stats: dict,
    t0: float,
    extra: dict | None = None,
) -> dict:
    tmp = dst.with_suffix(".tmp.webm")
    try:
        encode_webm(final_frames, tmp, fps, crf=crf)
        out_pix_fmt = ""
        if verify:
            ow, oh, _, out_pix_fmt = probe_video(tmp)
            if ow != w or oh != h or out_pix_fmt != "yuva420p":
                raise RuntimeError(
                    f"Verify mismatch: got {ow}x{oh} {out_pix_fmt}, expected {w}x{h} yuva420p"
                )
        os.replace(tmp, dst)
        rec = {
            "file": src.name,
            "status": "ok",
            "frames": int(len(final_frames)),
            "width": w,
            "height": h,
            "fps": fps,
            "orig_pix_fmt": orig_pix_fmt,
            "out_pix_fmt": out_pix_fmt,
            "orig_bytes": src.stat().st_size,
            "new_bytes": dst.stat().st_size,
            "sec": round(time.time() - t0, 2),
            "verified": verify,
            **stats,
        }
        if extra:
            rec.update(extra)
        return rec
    except Exception as exc:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass
        return {
            "file": src.name,
            "status": "error",
            "error": str(exc),
            "sec": round(time.time() - t0, 2),
        }


def process_one_cpu(args_tuple: tuple[str, str, str, int, bool]) -> dict:
    src_str, dst_str, aa_mode, crf, verify = args_tuple
    src = Path(src_str)
    dst = Path(dst_str)
    t0 = time.time()
    try:
        w, h, fps, orig_pix_fmt = probe_video(src)
        frames = decode_rgba(src, w, h)
        if len(frames) == 0:
            raise RuntimeError("Decoded 0 frames")
        cleaned, stats = clean_frames_v3(frames)
        final_frames = apply_edge_aa(cleaned, aa_mode)
        return finalize_and_encode(
            src, dst, final_frames, w, h, fps, orig_pix_fmt, crf, verify, stats, t0
        )
    except Exception as exc:
        return {
            "file": src.name,
            "status": "error",
            "error": str(exc),
            "sec": round(time.time() - t0, 2),
        }
