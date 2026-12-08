"""RGB edge bleeding and alpha anti-aliasing for cleaned transparent frames."""

from __future__ import annotations

import numpy as np
from PIL import Image
from scipy import ndimage


def bleed_rgb_edges(
    rgb: np.ndarray, alpha: np.ndarray, radius: float = 3.5
) -> np.ndarray:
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
