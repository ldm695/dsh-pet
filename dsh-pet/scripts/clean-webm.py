#!/usr/bin/env python3
"""
桌宠透明 WebM 素材批量清洗、去包浆与边缘抗锯齿工具。

处理流程（只读原文件，输出至独立目录）：
1. 外缘连通绿幕剥离（清除汗滴/轮廓外黏连的半透明绿幕雾团，保护不透明内部与青蓝色系）；
2. 跨帧多目标轨迹分析（适配 12fps->24fps 双帧节奏，保护持续悬浮特效）；
3. 4 角水印与低实心灰暗残团清理、短时闪点与极小雪花杂点清除；
4. 外缘 2px 轻度去绿溢（Despill）与纯黑底低 Alpha 软截断；
5. 可选 RealESRGAN_x4plus_anime_6B 4x 超分去电子包浆并 Lanczos 缩回（RGB 全画幅外扩防振铃，Alpha 独立平滑）；
6. RGB 边缘色外扩 + 2x 超采样抗锯齿（SSAA）；
7. 锁定 BT.709 色彩空间原子写入 VP9+Alpha (yuva420p)，并使用 ffprobe 校验输出完整性。
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import subprocess
import sys
import time
from collections import deque
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

STRUCT8 = np.ones((3, 3), dtype=np.int32)

DEFAULT_ESRGAN_MODEL = Path(
    r"D:\Program Files\ComfyUI\ComfyUI_windows_portable\ComfyUI\models\upscale_models\RealESRGAN_x4plus_anime_6B.pth"
)

# 4 个角落窄边检测区（按 640x360 归一化，运行时按实际分辨率缩放）
WM_ZONES_NORM = [
    ("TL", 0 / 640, 0 / 360, 152 / 640, 96 / 360),
    ("TR", 488 / 640, 0 / 360, 640 / 640, 96 / 360),
    ("BL", 0 / 640, 265 / 360, 152 / 640, 360 / 360),
    ("BR", 475 / 640, 265 / 360, 640 / 640, 360 / 360),
]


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
    out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL).decode("utf-8", errors="ignore")
    stream = json.loads(out)["streams"][0]
    return int(stream["width"]), int(stream["height"]), str(stream["r_frame_rate"]), str(stream.get("pix_fmt", ""))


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
    return np.frombuffer(raw[: n_frames * frame_bytes], dtype=np.uint8).reshape((n_frames, h, w, 4)).copy()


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
        raise RuntimeError(f"ffmpeg encode failed: {err.decode('utf-8', errors='ignore')}")


def peel_exterior_green(rgb: np.ndarray, alpha: np.ndarray) -> tuple[np.ndarray, int]:
    """剥离直接接触透明外缘的半透明绿幕雾团，严禁触碰高不透明内部与青蓝色系。"""
    r = rgb[:, :, 0].astype(np.int16)
    g = rgb[:, :, 1].astype(np.int16)
    b = rgb[:, :, 2].astype(np.int16)

    not_cyan = (b - r) <= 18
    g_soft = (alpha >= 6) & (alpha < 225) & (g >= 55) & ((g - r) >= 12) & ((g - b) >= 12) & not_cyan
    g_strong = (alpha >= 6) & (alpha < 248) & (g >= 65) & ((g - r) >= 22) & ((g - b) >= 22) & not_cyan
    g_cand = g_soft | g_strong

    if not g_cand.any():
        return alpha, 0

    ext = ndimage.maximum_filter(alpha < 20, size=3)
    glab, gnum = ndimage.label(g_cand, structure=STRUCT8)
    if gnum == 0:
        return alpha, 0

    touch_ids = np.unique(glab[g_cand & ext])
    touch_ids = touch_ids[touch_ids > 0]
    if len(touch_ids) == 0:
        return alpha, 0

    peel_mask = np.isin(glab, touch_ids)
    peel_rim = ndimage.maximum_filter(peel_mask, size=3) & (alpha < 140) & ((g - r) >= 6) & ((g - b) >= 6) & not_cyan
    total_peel = peel_mask | peel_rim
    out_a = np.where(total_peel, 0, alpha).astype(np.uint8)
    return out_a, int(total_peel.sum())


def clean_frames_v3(frames: np.ndarray) -> tuple[np.ndarray, dict]:
    n, h, w, _ = frames.shape
    wm_zones = [
        (name, int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h))
        for name, x0, y0, x1, y1 in WM_ZONES_NORM
    ]

    work_alphas = np.empty((n, h, w), dtype=np.uint8)
    green_peeled_px = 0
    for fi in range(n):
        wa, gp = peel_exterior_green(frames[fi, :, :, :3], frames[fi, :, :, 3])
        green_peeled_px += gp
        work_alphas[fi] = wa

    frame_labels = []
    frame_main = []
    frame_others = []

    for fi in range(n):
        rgb = frames[fi, :, :, :3]
        alpha = work_alphas[fi]
        mask = alpha >= 8
        labeled, num = ndimage.label(mask, structure=STRUCT8)
        frame_labels.append(labeled)

        if num == 0:
            frame_main.append(0)
            frame_others.append([])
            continue

        counts = np.bincount(labeled.ravel())
        counts[0] = 0
        main_id = int(np.argmax(counts))
        frame_main.append(main_id)

        slices = ndimage.find_objects(labeled)
        others = []
        for cid in range(1, num + 1):
            if cid == main_id:
                continue
            area = int(counts[cid])
            sl = slices[cid - 1]
            y0, y1 = sl[0].start, sl[0].stop
            x0, x1 = sl[1].start, sl[1].stop
            sub_m = labeled[sl] == cid
            sub_a = alpha[sl][sub_m]
            sub_rgb = rgb[sl][sub_m]

            max_a = int(sub_a.max())
            solid_px = int((sub_a >= 180).sum())
            solid_ratio = solid_px / area
            sat_vals = sub_rgb.max(axis=1).astype(np.int32) - sub_rgb.min(axis=1).astype(np.int32)
            mean_sat = float(sat_vals.mean())
            eff_luma = sub_rgb.max(axis=1).astype(np.float32) * (sub_a.astype(np.float32) / 255.0)
            mean_luma = float(eff_luma.mean())
            max_luma = float(eff_luma.max())

            wm_hit = None
            for zname, zx0, zy0, zx1, zy1 in wm_zones:
                ix0, iy0 = max(x0, zx0), max(y0, zy0)
                ix1, iy1 = min(x1, zx1), min(y1, zy1)
                if ix1 > ix0 and iy1 > iy0:
                    inter_m = sub_m[iy0 - y0 : iy1 - y0, ix0 - x0 : ix1 - x0]
                    if inter_m.sum() / area >= 0.65:
                        wm_hit = zname
                        break

            others.append({
                "fi": fi,
                "cid": cid,
                "area": area,
                "bbox": (x0, y0, x1, y1),
                "cx": (x0 + x1) * 0.5,
                "cy": (y0 + y1) * 0.5,
                "max_a": max_a,
                "solid_px": solid_px,
                "solid_ratio": solid_ratio,
                "mean_sat": mean_sat,
                "mean_luma": mean_luma,
                "max_luma": max_luma,
                "wm_hit": wm_hit,
                "track_id": -1,
            })
        frame_others.append(others)

    def is_tiny_faint(c: dict) -> bool:
        return c["area"] <= 40 and c["solid_px"] == 0 and c["max_a"] < 140

    def is_big_solid(c: dict) -> bool:
        return c["area"] >= 45 and c["solid_px"] >= 15

    adj: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for fi in range(n):
        for idx, c in enumerate(frame_others[fi]):
            node = (fi, idx)
            adj.setdefault(node, [])
            x0, y0, x1, y1 = c["bbox"]
            pad = 14
            c_tf = is_tiny_faint(c)
            c_bs = is_big_solid(c)
            for df in (1, 2):
                nf = fi + df
                if nf >= n:
                    continue
                for nidx, nc in enumerate(frame_others[nf]):
                    if (c_tf and is_big_solid(nc)) or (c_bs and is_tiny_faint(nc)):
                        continue
                    nx0, ny0, nx1, ny1 = nc["bbox"]
                    if x0 - pad < nx1 and x1 + pad > nx0 and y0 - pad < ny1 and y1 + pad > ny0:
                        nnode = (nf, nidx)
                        adj[node].append(nnode)
                        adj.setdefault(nnode, []).append(node)

    tracks = []
    visited = set()
    for node in adj:
        if node in visited:
            continue
        q = deque([node])
        visited.add(node)
        members = []
        while q:
            cur = q.popleft()
            members.append(cur)
            for nb in adj[cur]:
                if nb not in visited:
                    visited.add(nb)
                    q.append(nb)

        tid = len(tracks)
        fset = set()
        tmax_a, tmax_area, tmax_solid = 0, 0, 0
        tmax_solid_ratio = 0.0
        tmax_luma = 0.0
        sat_w, luma_w, area_sum, wm_cnt = 0.0, 0.0, 0, 0
        cxs, cys = [], []

        for fi, idx in members:
            c = frame_others[fi][idx]
            c["track_id"] = tid
            fset.add(fi)
            tmax_a = max(tmax_a, c["max_a"])
            tmax_area = max(tmax_area, c["area"])
            tmax_solid = max(tmax_solid, c["solid_px"])
            tmax_solid_ratio = max(tmax_solid_ratio, c["solid_ratio"])
            tmax_luma = max(tmax_luma, c["max_luma"])
            sat_w += c["mean_sat"] * c["area"]
            luma_w += c["mean_luma"] * c["area"]
            area_sum += c["area"]
            if c["wm_hit"] is not None:
                wm_cnt += 1
            cxs.append(c["cx"])
            cys.append(c["cy"])

        drift = float(np.hypot(max(cxs) - min(cxs), max(cys) - min(cys)))
        tracks.append({
            "tid": tid,
            "len": len(fset),
            "max_a": tmax_a,
            "max_area": tmax_area,
            "max_solid": tmax_solid,
            "max_solid_ratio": tmax_solid_ratio,
            "mean_sat": sat_w / max(area_sum, 1),
            "mean_luma": luma_w / max(area_sum, 1),
            "max_luma": tmax_luma,
            "wm_ratio": wm_cnt / len(members),
            "drift": drift,
        })

    wm_tracks = set()
    for tr in tracks:
        if tr["wm_ratio"] >= 0.70 and tr["mean_sat"] < 60.0:
            if tr["max_solid_ratio"] < 0.22 and (tr["len"] <= 36 or tr["drift"] < 30.0):
                wm_tracks.add(tr["tid"])
            elif tr["max_solid_ratio"] < 0.15 and tr["mean_luma"] < 75.0 and tr["max_luma"] < 165.0 and tr["drift"] < 40.0:
                wm_tracks.add(tr["tid"])

    alpha_lut = np.arange(256, dtype=np.uint8)
    alpha_lut[:9] = 0
    for a in range(9, 21):
        alpha_lut[a] = int(round((a - 8) * 20.0 / 12.0))

    cleaned = frames.copy()
    stats = {
        "green_peeled_px": green_peeled_px,
        "wm_removed_comps": 0,
        "flash_removed_comps": 0,
        "haze_removed_comps": 0,
        "speck_removed_comps": 0,
        "float_kept_comps": 0,
        "removed_px_total": 0,
    }

    for fi in range(n):
        rgb = frames[fi, :, :, :3].copy()
        orig_alpha = frames[fi, :, :, 3]
        alpha = work_alphas[fi]
        labeled = frame_labels[fi]
        main_id = frame_main[fi]
        keep_mask = np.zeros((h, w), dtype=bool)
        if main_id > 0:
            keep_mask |= labeled == main_id

        for c in frame_others[fi]:
            tr = tracks[c["track_id"]]
            area = c["area"]
            max_a = c["max_a"]
            solid_px = c["solid_px"]
            solid_ratio = c["solid_ratio"]
            reason = None

            if c["track_id"] in wm_tracks:
                reason = "wm"
            elif c["wm_hit"] is not None and solid_ratio < 0.15 and c["mean_sat"] < 55.0 and (
                tr["len"] <= 24 or (c["mean_luma"] < 70.0 and c["max_luma"] < 160.0)
            ):
                reason = "wm"

            if reason is None:
                if tr["len"] <= 6 and tr["max_solid"] < 35 and tr["max_area"] <= 1200:
                    reason = "flash"
                elif tr["len"] <= 4 and tr["max_solid_ratio"] < 0.25 and tr["max_area"] <= 2000:
                    reason = "flash"

            if reason is None:
                if solid_px == 0 and max_a < 160 and tr["max_solid"] < 8 and tr["max_a"] < 170 and c["mean_sat"] < 60.0 and area <= 1500:
                    reason = "haze"
                elif solid_ratio < 0.05 and max_a < 140 and tr["max_solid_ratio"] < 0.12 and c["mean_sat"] < 55.0 and area <= 1500:
                    reason = "haze"

            if reason is None:
                if area <= 18 and solid_px < 3:
                    reason = "speck"
                elif area <= 32 and (solid_px < 6 or tr["len"] <= 6) and tr["max_a"] < 215:
                    reason = "speck"
                elif area <= 45 and solid_px == 0 and c["mean_sat"] < 55.0:
                    reason = "speck"

            if reason == "wm":
                stats["wm_removed_comps"] += 1
            elif reason == "flash":
                stats["flash_removed_comps"] += 1
            elif reason == "haze":
                stats["haze_removed_comps"] += 1
            elif reason == "speck":
                stats["speck_removed_comps"] += 1
            else:
                stats["float_kept_comps"] += 1
                sl = (slice(c["bbox"][1], c["bbox"][3]), slice(c["bbox"][0], c["bbox"][2]))
                keep_mask[sl] |= labeled[sl] == c["cid"]

        keep_halo = ndimage.maximum_filter(keep_mask, size=3)
        new_alpha = np.where(keep_halo, alpha, 0).astype(np.uint8)
        new_alpha = alpha_lut[new_alpha]

        rim = (new_alpha > 0) & ((new_alpha < 235) | ndimage.maximum_filter(new_alpha == 0, size=5))
        if rim.any():
            r16 = rgb[:, :, 0].astype(np.int16)
            g16 = rgb[:, :, 1].astype(np.int16)
            b16 = rgb[:, :, 2].astype(np.int16)
            max_rb = np.maximum(r16, b16)
            spill = rim & (g16 > max_rb + 6) & ((b16 - r16) <= 18)
            if spill.any():
                rgb[:, :, 1][spill] = np.clip(max_rb[spill] + 4, 0, 255).astype(np.uint8)

        stats["removed_px_total"] += int(((orig_alpha >= 8) & (new_alpha == 0)).sum())
        cleaned[fi, :, :, :3] = rgb
        cleaned[fi, :, :, 3] = new_alpha
        cleaned[fi, new_alpha == 0, :3] = 0

    return cleaned, stats


def full_bleed_rgb(rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """全画幅外扩前景 RGB，消除 RealESRGAN 推理时轮廓外人为黑/白断层引起的振铃环。"""
    valid = alpha >= 160
    if not valid.any():
        valid = alpha >= 40
    if not valid.any():
        return rgb.copy()
    _, idx = ndimage.distance_transform_edt(~valid, return_indices=True)
    bled = rgb[idx[0], idx[1]]
    out = rgb.copy().astype(np.float32)
    w = np.clip((160.0 - alpha.astype(np.float32)) / 80.0, 0.0, 1.0)[:, :, None]
    out = out * (1.0 - w) + bled.astype(np.float32) * w
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


def load_esrgan_model(model_path: Path):
    import torch
    from spandrel import ModelLoader

    if not model_path.is_file():
        raise FileNotFoundError(f"RealESRGAN model not found: {model_path}")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = ModelLoader().load_from_file(str(model_path))
    model.eval().to(device)
    if device.type == "cuda":
        model = model.half()
    return model, device


def esrgan_depatina_rgb(model, device, cleaned_frames: np.ndarray, batch_size: int = 2) -> tuple[np.ndarray, int]:
    """对已清洗帧的 RGB 执行 RealESRGAN 4x 超分去包浆并 Lanczos 缩回原分辨率（跳过相邻近似重复帧提速）。"""
    import torch

    n, h, w, _ = cleaned_frames.shape
    out_rgb = np.empty((n, h, w, 3), dtype=np.uint8)

    unique_indices = [0]
    map_to_unique = [0] * n
    for fi in range(1, n):
        diff = np.abs(cleaned_frames[fi].astype(np.int16) - cleaned_frames[unique_indices[-1]].astype(np.int16)).mean()
        if diff < 0.7:
            map_to_unique[fi] = len(unique_indices) - 1
        else:
            map_to_unique[fi] = len(unique_indices)
            unique_indices.append(fi)

    uniq_out = np.empty((len(unique_indices), h, w, 3), dtype=np.uint8)

    with torch.no_grad():
        for start in range(0, len(unique_indices), batch_size):
            b_idx = unique_indices[start : start + batch_size]
            bled_list = [full_bleed_rgb(cleaned_frames[fi, :, :, :3], cleaned_frames[fi, :, :, 3]) for fi in b_idx]
            batch_np = np.stack(bled_list, axis=0)
            x = torch.from_numpy(batch_np).permute(0, 3, 1, 2).to(device, non_blocking=True).float() / 255.0
            if device.type == "cuda":
                x = x.half()

            y = model(x).float().clamp_(0.0, 1.0)
            y_np = (y.permute(0, 2, 3, 1).cpu().numpy() * 255.0 + 0.5).astype(np.uint8)

            for bi in range(len(b_idx)):
                img_hr = Image.fromarray(y_np[bi], mode="RGB")
                uniq_out[start + bi] = np.array(img_hr.resize((w, h), Image.LANCZOS), dtype=np.uint8)

            del x, y

    if device.type == "cuda":
        torch.cuda.empty_cache()

    for fi in range(n):
        out_rgb[fi] = uniq_out[map_to_unique[fi]]

    return out_rgb, len(unique_indices)


def bleed_rgb_edges(rgb: np.ndarray, alpha: np.ndarray, radius: float = 3.5) -> np.ndarray:
    """将不透明内侧的真实 RGB 向外延展，避免抗锯齿与 VP9 4:2:0 采样引入黑边/绿边。"""
    valid = alpha >= 180
    if not valid.any():
        return rgb.copy()
    dist, idx = ndimage.distance_transform_edt(~valid, return_indices=True)
    bled_rgb = rgb[idx[0], idx[1]]

    out = rgb.copy().astype(np.float32)
    in_rim = (~valid) & (dist <= radius)
    if in_rim.any():
        w = np.clip((180.0 - alpha.astype(np.float32)) / 90.0, 0.0, 1.0)
        w = np.where(in_rim, w, 0.0)[:, :, None]
        out = out * (1.0 - w) + bled_rgb.astype(np.float32) * w
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


def apply_edge_aa(frames: np.ndarray, mode: str) -> np.ndarray:
    if mode == "none":
        return frames

    n, h, w, _ = frames.shape
    out = frames.copy()

    for fi in range(n):
        rgb = frames[fi, :, :, :3]
        alpha = frames[fi, :, :, 3]
        if alpha.max() == 0:
            continue

        rgb_bled = bleed_rgb_edges(rgb, alpha, radius=3.5)

        fg = alpha >= 16
        dil1 = ndimage.maximum_filter(fg, size=3)
        deep_solid = ndimage.minimum_filter(alpha >= 220, size=5)
        edge_band = dil1 & (~deep_solid)
        af = alpha.astype(np.float32)

        if mode == "light":
            sm = ndimage.gaussian_filter(af, sigma=0.65)
            sm = np.clip((sm - 8.0) * (255.0 / 247.0), 0.0, 255.0)
            new_a = np.where(edge_band, sm, af)
        elif mode == "medium":
            up = np.array(
                Image.fromarray(alpha, mode="L").resize((w * 2, h * 2), Image.BILINEAR),
                dtype=np.float32,
            )
            up_sm = ndimage.gaussian_filter(up, sigma=1.65)
            lo, hi = 68.0, 188.0
            up_aa = np.clip((up_sm - lo) * (255.0 / (hi - lo)), 0.0, 255.0)
            down = up_aa.reshape(h, 2, w, 2).mean(axis=(1, 3))

            grad_x = np.abs(np.diff(af, axis=1, prepend=af[:, :1]))
            grad_y = np.abs(np.diff(af, axis=0, prepend=af[:1, :]))
            grad = ndimage.maximum_filter(np.maximum(grad_x, grad_y), size=3)
            hard_w = np.clip((grad - 40.0) / 100.0, 0.0, 1.0)
            sm_light = ndimage.gaussian_filter(af, sigma=0.65)
            combined = down * hard_w + sm_light * (1.0 - hard_w)
            new_a = np.where(edge_band, combined, af)
        else:
            raise ValueError(f"Unsupported aa mode: {mode}")

        new_a_u8 = np.clip(new_a + 0.5, 0, 255).astype(np.uint8)
        new_a_u8[new_a_u8 <= 4] = 0

        keep_rgb_zone = ndimage.maximum_filter(new_a_u8 > 0, size=5)
        rgb_final = np.where(keep_rgb_zone[:, :, None], rgb_bled, 0).astype(np.uint8)

        out[fi, :, :, :3] = rgb_final
        out[fi, :, :, 3] = new_a_u8

    return out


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
                raise RuntimeError(f"Verify mismatch: got {ow}x{oh} {out_pix_fmt}, expected {w}x{h} yuva420p")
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
        return finalize_and_encode(src, dst, final_frames, w, h, fps, orig_pix_fmt, crf, verify, stats, t0)
    except Exception as exc:
        return {"file": src.name, "status": "error", "error": str(exc), "sec": round(time.time() - t0, 2)}


def parse_args() -> argparse.Namespace:
    repo_root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(
        description="批量清洗桌宠透明 WebM 素材（去杂点/绿雾/四角水印、2x SSAA 边缘平滑与可选 RealESRGAN 去包浆）"
    )
    parser.add_argument("-i", "--input", type=Path, default=repo_root / "dsh-pet" / "assets" / "webm", help="输入 WebM 目录")
    parser.add_argument("-o", "--output", type=Path, default=repo_root / ".local" / "webm-cleaned", help="输出目录（独立目录，不覆盖原文件）")
    parser.add_argument("-w", "--workers", type=int, default=6, help="CPU 模式并行进程数（默认 6）")
    parser.add_argument("--crf", type=int, default=24, help="VP9 编码 CRF 值（默认 24；极致画质 18~20，偏小体积 30~32）")
    parser.add_argument("--aa", choices=["medium", "light", "none"], default="medium", help="边缘平滑档位（默认 medium: 2x SSAA）")
    parser.add_argument("--esrgan", action="store_true", help="启用 RealESRGAN_x4plus_anime_6B 去电子包浆（需含 torch+spandrel 的 Python 环境，如 ComfyUI python_embeded）")
    parser.add_argument("--esrgan-model", type=Path, default=DEFAULT_ESRGAN_MODEL, help="RealESRGAN 权重文件路径")
    parser.add_argument("--esrgan-batch", type=int, default=2, help="RealESRGAN GPU 批大小（默认 2）")
    parser.add_argument("--skip-existing", action="store_true", help="跳过输出目录中已存在的 .webm 文件")
    parser.add_argument("--only", type=str, default="", help="仅处理匹配通配符的文件名，例如 '侧身*.webm'")
    parser.add_argument("--report", type=Path, default=None, help="JSON 统计报告输出路径（默认输出目录下的 _clean_report.json）")
    parser.add_argument("--no-verify", action="store_true", help="跳过 ffprobe 输出校验")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    in_dir: Path = args.input.resolve()
    out_dir: Path = args.output.resolve()

    if not in_dir.is_dir():
        print(f"Input directory not found: {in_dir}", file=sys.stderr)
        return 1
    if in_dir == out_dir:
        print("Refusing to overwrite input directory in-place. Please specify a separate --output directory.", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    files = sorted(in_dir.glob("*.webm"))
    if args.only:
        files = [f for f in files if fnmatch.fnmatch(f.name, args.only)]

    to_run = []
    skipped = 0
    for f in files:
        dst = out_dir / f.name
        if args.skip_existing and dst.exists() and dst.stat().st_size > 0:
            skipped += 1
            continue
        to_run.append((f, dst))

    verify = not args.no_verify
    print(f"Input:  {in_dir} ({len(files)} matched, {skipped} skipped, {len(to_run)} to process)", flush=True)
    print(
        f"Output: {out_dir} | mode={'esrgan+cpu' if args.esrgan else 'cpu'} workers={args.workers} aa={args.aa} crf={args.crf}",
        flush=True,
    )

    t_all = time.time()
    results: list[dict] = []
    errors: list[dict] = []

    if to_run and not args.esrgan:
        cpu_tasks = [(str(f), str(dst), args.aa, args.crf, verify) for f, dst in to_run]
        with ProcessPoolExecutor(max_workers=max(1, args.workers)) as ex:
            futs = [ex.submit(process_one_cpu, t) for t in cpu_tasks]
            done = 0
            for fut in as_completed(futs):
                done += 1
                res = fut.result()
                results.append(res)
                if res["status"] == "ok":
                    okb = res["orig_bytes"] / 1024.0
                    nkb = res["new_bytes"] / 1024.0
                    print(
                        f"[{done:3d}/{len(to_run)}] {res['file']}: {okb:.1f}KB -> {nkb:.1f}KB ({res['sec']:.1f}s) | g_peel={res['green_peeled_px']} wm={res['wm_removed_comps']} rm_px={res['removed_px_total']}",
                        flush=True,
                    )
                else:
                    errors.append(res)
                    print(f"[{done:3d}/{len(to_run)}] ERROR {res['file']}: {res.get('error')}", file=sys.stderr, flush=True)

    elif to_run and args.esrgan:
        t_m = time.time()
        model, device = load_esrgan_model(args.esrgan_model)
        print(f"Loaded RealESRGAN on {device} in {time.time() - t_m:.2f}s", flush=True)

        # 流水线并行：主线程跑 GPU 超分，后台线程池并行执行 2x SSAA 与 FFmpeg 编码
        encode_pool = ThreadPoolExecutor(max_workers=2)
        pending_futs = []
        done = 0

        def drain_ready(block_all: bool = False) -> None:
            nonlocal done
            keep = []
            for fut in pending_futs:
                if block_all or fut.done():
                    res = fut.result()
                    done += 1
                    results.append(res)
                    if res["status"] == "ok":
                        okb = res["orig_bytes"] / 1024.0
                        nkb = res["new_bytes"] / 1024.0
                        print(
                            f"[{done:3d}/{len(to_run)}] {res['file']}: {okb:.1f}KB -> {nkb:.1f}KB ({res['sec']:.1f}s, gpu={res.get('gpu_sec', 0):.1f}s) | g_peel={res['green_peeled_px']} wm={res['wm_removed_comps']} rm_px={res['removed_px_total']}",
                            flush=True,
                        )
                    else:
                        errors.append(res)
                        print(f"[{done:3d}/{len(to_run)}] ERROR {res['file']}: {res.get('error')}", file=sys.stderr, flush=True)
                else:
                    keep.append(fut)
            pending_futs[:] = keep

        def post_and_encode(src, dst, merged, w, h, fps, orig_pix_fmt, stats, t0, extra):
            final_frames = apply_edge_aa(merged, args.aa)
            return finalize_and_encode(src, dst, final_frames, w, h, fps, orig_pix_fmt, args.crf, verify, stats, t0, extra=extra)

        try:
            for src, dst in to_run:
                # 限制内存占用：最多允许 2 个视频在后台排队编码
                while len(pending_futs) >= 2:
                    pending_futs[0].result()
                    drain_ready(block_all=False)

                t0 = time.time()
                try:
                    w, h, fps, orig_pix_fmt = probe_video(src)
                    frames = decode_rgba(src, w, h)
                    if len(frames) == 0:
                        raise RuntimeError("Decoded 0 frames")
                    cleaned, stats = clean_frames_v3(frames)
                    t_g = time.time()
                    depatina_rgb, uniq_cnt = esrgan_depatina_rgb(model, device, cleaned, batch_size=max(1, args.esrgan_batch))
                    gpu_sec = round(time.time() - t_g, 2)
                    merged = cleaned.copy()
                    merged[:, :, :, :3] = depatina_rgb
                    fut = encode_pool.submit(
                        post_and_encode,
                        src,
                        dst,
                        merged,
                        w,
                        h,
                        fps,
                        orig_pix_fmt,
                        stats,
                        t0,
                        {"gpu_sec": gpu_sec, "uniq_gpu_frames": uniq_cnt},
                    )
                    pending_futs.append(fut)
                except Exception as exc:
                    done += 1
                    err_rec = {"file": src.name, "status": "error", "error": str(exc), "sec": round(time.time() - t0, 2)}
                    results.append(err_rec)
                    errors.append(err_rec)
                    print(f"[{done:3d}/{len(to_run)}] ERROR {src.name}: {exc}", file=sys.stderr, flush=True)

                drain_ready(block_all=False)
            drain_ready(block_all=True)
        finally:
            encode_pool.shutdown(wait=True)

    results.sort(key=lambda r: r["file"])
    wall = time.time() - t_all
    ok_res = [r for r in results if r["status"] == "ok"]
    orig_mb = sum(r["orig_bytes"] for r in ok_res) / (1024 * 1024)
    new_mb = sum(r["new_bytes"] for r in ok_res) / (1024 * 1024)

    summary = {
        "input_dir": str(in_dir),
        "output_dir": str(out_dir),
        "esrgan": args.esrgan,
        "aa": args.aa,
        "crf": args.crf,
        "total_matched": len(files),
        "skipped": skipped,
        "succeeded": len(ok_res),
        "failed": len(errors),
        "orig_total_mb": round(orig_mb, 2),
        "new_total_mb": round(new_mb, 2),
        "wall_sec": round(wall, 1),
        "files": results,
    }
    report_path = args.report if args.report is not None else (out_dir / "_clean_report.json")
    report_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    print(
        f"\nDONE in {wall:.1f}s | ok={len(ok_res)}, failed={len(errors)}, skipped={skipped} | size: {orig_mb:.2f} MB -> {new_mb:.2f} MB | report: {report_path}",
        flush=True,
    )
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
