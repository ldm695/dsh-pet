"""透明 WebM 帧的外缘清理与跨帧残留筛选算法。"""

from __future__ import annotations

from collections import deque

import numpy as np
from scipy import ndimage

STRUCT8 = np.ones((3, 3), dtype=np.int32)
WM_ZONES_NORM = [
    ("TL", 0 / 640, 0 / 360, 152 / 640, 96 / 360),
    ("TR", 488 / 640, 0 / 360, 640 / 640, 96 / 360),
    ("BL", 0 / 640, 265 / 360, 152 / 640, 360 / 360),
    ("BR", 475 / 640, 265 / 360, 640 / 640, 360 / 360),
]


def peel_exterior_green(rgb: np.ndarray, alpha: np.ndarray) -> tuple[np.ndarray, int]:
    """剥离直接接触透明外缘的半透明绿幕雾团，严禁触碰高不透明内部与青蓝色系。"""
    r = rgb[:, :, 0].astype(np.int16)
    g = rgb[:, :, 1].astype(np.int16)
    b = rgb[:, :, 2].astype(np.int16)

    not_cyan = (b - r) <= 18
    g_soft = (
        (alpha >= 6)
        & (alpha < 225)
        & (g >= 55)
        & ((g - r) >= 12)
        & ((g - b) >= 12)
        & not_cyan
    )
    g_strong = (
        (alpha >= 6)
        & (alpha < 248)
        & (g >= 65)
        & ((g - r) >= 22)
        & ((g - b) >= 22)
        & not_cyan
    )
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
    peel_rim = (
        ndimage.maximum_filter(peel_mask, size=3)
        & (alpha < 140)
        & ((g - r) >= 6)
        & ((g - b) >= 6)
        & not_cyan
    )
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
            sat_vals = sub_rgb.max(axis=1).astype(np.int32) - sub_rgb.min(
                axis=1
            ).astype(np.int32)
            mean_sat = float(sat_vals.mean())
            eff_luma = sub_rgb.max(axis=1).astype(np.float32) * (
                sub_a.astype(np.float32) / 255.0
            )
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

            others.append(
                {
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
                }
            )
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
                    if (
                        x0 - pad < nx1
                        and x1 + pad > nx0
                        and y0 - pad < ny1
                        and y1 + pad > ny0
                    ):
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
        tracks.append(
            {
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
            }
        )

    wm_tracks = set()
    for tr in tracks:
        if tr["wm_ratio"] >= 0.70 and tr["mean_sat"] < 60.0:
            if tr["max_solid_ratio"] < 0.22 and (tr["len"] <= 36 or tr["drift"] < 30.0):
                wm_tracks.add(tr["tid"])
            elif (
                tr["max_solid_ratio"] < 0.15
                and tr["mean_luma"] < 75.0
                and tr["max_luma"] < 165.0
                and tr["drift"] < 40.0
            ):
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
            elif (
                c["wm_hit"] is not None
                and solid_ratio < 0.15
                and c["mean_sat"] < 55.0
                and (
                    tr["len"] <= 24 or (c["mean_luma"] < 70.0 and c["max_luma"] < 160.0)
                )
            ):
                reason = "wm"

            if reason is None:
                if tr["len"] <= 6 and tr["max_solid"] < 35 and tr["max_area"] <= 1200:
                    reason = "flash"
                elif (
                    tr["len"] <= 4
                    and tr["max_solid_ratio"] < 0.25
                    and tr["max_area"] <= 2000
                ):
                    reason = "flash"

            if reason is None:
                if (
                    solid_px == 0
                    and max_a < 160
                    and tr["max_solid"] < 8
                    and tr["max_a"] < 170
                    and c["mean_sat"] < 60.0
                    and area <= 1500
                ):
                    reason = "haze"
                elif (
                    solid_ratio < 0.05
                    and max_a < 140
                    and tr["max_solid_ratio"] < 0.12
                    and c["mean_sat"] < 55.0
                    and area <= 1500
                ):
                    reason = "haze"

            if reason is None:
                if area <= 18 and solid_px < 3:
                    reason = "speck"
                elif (
                    area <= 32
                    and (solid_px < 6 or tr["len"] <= 6)
                    and tr["max_a"] < 215
                ):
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
                sl = (
                    slice(c["bbox"][1], c["bbox"][3]),
                    slice(c["bbox"][0], c["bbox"][2]),
                )
                keep_mask[sl] |= labeled[sl] == c["cid"]

        keep_halo = ndimage.maximum_filter(keep_mask, size=3)
        new_alpha = np.where(keep_halo, alpha, 0).astype(np.uint8)
        new_alpha = alpha_lut[new_alpha]

        rim = (new_alpha > 0) & (
            (new_alpha < 235) | ndimage.maximum_filter(new_alpha == 0, size=5)
        )
        if rim.any():
            r16 = rgb[:, :, 0].astype(np.int16)
            g16 = rgb[:, :, 1].astype(np.int16)
            b16 = rgb[:, :, 2].astype(np.int16)
            max_rb = np.maximum(r16, b16)
            spill = rim & (g16 > max_rb + 6) & ((b16 - r16) <= 18)
            if spill.any():
                rgb[:, :, 1][spill] = np.clip(max_rb[spill] + 4, 0, 255).astype(
                    np.uint8
                )

        stats["removed_px_total"] += int(((orig_alpha >= 8) & (new_alpha == 0)).sum())
        cleaned[fi, :, :, :3] = rgb
        cleaned[fi, :, :, 3] = new_alpha
        cleaned[fi, new_alpha == 0, :3] = 0

    return cleaned, stats
