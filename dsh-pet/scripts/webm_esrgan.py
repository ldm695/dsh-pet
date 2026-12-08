"""Optional RealESRGAN upscaling and depatination for transparent WebM frames."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage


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


def esrgan_depatina_rgb(
    model, device, cleaned_frames: np.ndarray, batch_size: int = 2
) -> tuple[np.ndarray, int]:
    """对已清洗帧的 RGB 执行 RealESRGAN 4x 超分去包浆并 Lanczos 缩回原分辨率（跳过相邻近似重复帧提速）。"""
    import torch

    n, h, w, _ = cleaned_frames.shape
    out_rgb = np.empty((n, h, w, 3), dtype=np.uint8)

    unique_indices = [0]
    map_to_unique = [0] * n
    for fi in range(1, n):
        diff = np.abs(
            cleaned_frames[fi].astype(np.int16)
            - cleaned_frames[unique_indices[-1]].astype(np.int16)
        ).mean()
        if diff < 0.7:
            map_to_unique[fi] = len(unique_indices) - 1
        else:
            map_to_unique[fi] = len(unique_indices)
            unique_indices.append(fi)

    uniq_out = np.empty((len(unique_indices), h, w, 3), dtype=np.uint8)

    with torch.no_grad():
        for start in range(0, len(unique_indices), batch_size):
            b_idx = unique_indices[start : start + batch_size]
            bled_list = [
                full_bleed_rgb(
                    cleaned_frames[fi, :, :, :3], cleaned_frames[fi, :, :, 3]
                )
                for fi in b_idx
            ]
            batch_np = np.stack(bled_list, axis=0)
            x = (
                torch.from_numpy(batch_np)
                .permute(0, 3, 1, 2)
                .to(device, non_blocking=True)
                .float()
                / 255.0
            )
            if device.type == "cuda":
                x = x.half()

            y = model(x).float().clamp_(0.0, 1.0)
            y_np = (y.permute(0, 2, 3, 1).cpu().numpy() * 255.0 + 0.5).astype(np.uint8)

            for bi in range(len(b_idx)):
                img_hr = Image.fromarray(y_np[bi], mode="RGB")
                uniq_out[start + bi] = np.array(
                    img_hr.resize((w, h), Image.LANCZOS), dtype=np.uint8
                )

            del x, y

    if device.type == "cuda":
        torch.cuda.empty_cache()

    for fi in range(n):
        out_rgb[fi] = uniq_out[map_to_unique[fi]]

    return out_rgb, len(unique_indices)
