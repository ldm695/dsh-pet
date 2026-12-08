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
import sys
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
from pathlib import Path

from webm_codec import decode_rgba, probe_video
from webm_cleaning import clean_frames_v3
from webm_edge_aa import apply_edge_aa
from webm_esrgan import esrgan_depatina_rgb, load_esrgan_model
from webm_pipeline import finalize_and_encode, process_one_cpu


DEFAULT_ESRGAN_MODEL = Path(
    r"D:\Program Files\ComfyUI\ComfyUI_windows_portable\ComfyUI\models\upscale_models\RealESRGAN_x4plus_anime_6B.pth"
)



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
