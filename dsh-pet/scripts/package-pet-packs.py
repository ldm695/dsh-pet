#!/usr/bin/env python3
"""将已转换的 aboutme-pets 角色目录打包为可导入归档。"""

import argparse
import json
import re
import zipfile
from pathlib import Path


UPSTREAM_DSH_PACK = "dsh"
NEW_ACTION_SOURCE = "dsh1"
NEW_ACTION_PACK = "deepseek"
DISPLAY_NAMES = {
    "claude": "Claude",
    "deepseek": "DeepSeek",
    "gemini": "Gemini",
    "glm": "GLM",
    "gpt": "GPT",
    "grok": "Grok",
    "kimi": "Kimi",
    "qwen": "Qwen",
}
PERSONAS = json.loads((Path(__file__).resolve().parent / "pet-packs" / "personas.json").read_text(encoding="utf-8"))


def configure_deepseek_walk(config: dict) -> None:
    """按上游素材移动区间配置走路，同时从随机动作分类移除。"""
    animations = dict(config["animations"])
    moves = dict(animations["moves"])
    walk = "走路"
    actions = [item for item in moves["actions"] if (item if isinstance(item, str) else item.get("name")) != walk]
    actions.append({"name": walk, "params": {"leadSec": 1.25, "tailSec": 26 / 12}})
    moves["actions"] = actions
    animations["moves"] = moves
    animations["categories"] = [
        {**category, "actions": [item for item in category["actions"] if item != walk]}
        for category in animations["categories"]
        if any(item != walk for item in category["actions"])
    ]
    config["animations"] = animations


def package(
    source: Path,
    output: Path,
    source_pack: str,
    pack: str | None = None,
    avatar_dir: Path | None = None,
) -> Path:
    """打包 source_pack；pack 可指定归档内及输出文件使用的名称。"""
    pack = pack or source_pack
    for name in (source_pack, pack):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", name):
            raise ValueError(f"非法素材根：{name}")
    config = source / f"{source_pack}-config.json"
    animation = source / f"{source_pack}-animation"
    if not config.is_file() or not animation.is_dir() or not any(animation.iterdir()):
        raise ValueError(f"{pack} 缺少配置文件或动画素材")
    parsed = json.loads(config.read_text(encoding="utf-8"))
    if not isinstance(parsed, dict) or not isinstance(parsed.get("pets"), list) or not parsed["pets"]:
        raise ValueError(f"{pack} 配置必须包含至少一只宠物")
    packaged_config = dict(parsed)
    animations = dict(packaged_config["animations"])
    moves = dict(animations["moves"])
    moves["actions"] = [{"name": action} if isinstance(action, str) else action for action in moves["actions"]]
    animations["moves"] = moves
    packaged_config["animations"] = animations
    if source_pack == NEW_ACTION_SOURCE and pack == NEW_ACTION_PACK:
        # 上游将「走路」标为未分类，但其素材元数据明确标有移动区间。
        if (animation / "走路.webm").is_file():
            configure_deepseek_walk(packaged_config)
    if pack in PERSONAS:
        packaged_config["whisperPrompt"] = PERSONAS[pack]
    if pack in DISPLAY_NAMES:
        packaged_config["displayName"] = DISPLAY_NAMES[pack]
    packaged_config["pets"] = [
        {
            **{key: value for key, value in pet.items() if key not in ("horizontalOnly", "fixedEnabled")},
            "webFixedEnabled": pet.get("webFixedEnabled", pet.get("fixedEnabled", False)),
            "desktopFixedEnabled": pet.get("desktopFixedEnabled", pet.get("fixedEnabled", False)),
            "webHorizontalOnly": pet.get("webHorizontalOnly", True),
            "desktopHorizontalOnly": pet.get("desktopHorizontalOnly", False),
            **(
                {
                    "id": pack + ("-main" if index == 0 else "-" + str(index + 1)),
                    "name": DISPLAY_NAMES[pack],
                }
                if pack == NEW_ACTION_PACK
                else {}
            ),
            "desktopVisible": True,
            "webVisible": True,
            "display": "both",
        }
        for index, pet in enumerate(parsed["pets"])
    ]

    target = output / f"{pack}.dshpet"
    if target.exists():
        raise FileExistsError(f"输出文件已存在：{target}")
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_STORED) as archive:
        archive.writestr(f"{pack}-config.json", json.dumps(packaged_config, ensure_ascii=False, indent=2) + "\n")
        for file in animation.rglob("*"):
            if file.is_symlink():
                raise ValueError(f"不支持符号链接：{file}")
            if file.is_file():
                relative = file.relative_to(animation).as_posix()
                archive.write(file, f"{pack}-animation/{relative}")
        memes = source / f"{source_pack}-memes"
        if memes.is_dir():
            for file in memes.rglob("*"):
                if file.is_symlink():
                    raise ValueError(f"不支持符号链接：{file}")
                if file.is_file():
                    relative = file.relative_to(memes).as_posix()
                    archive.write(file, f"{pack}-memes/{relative}")
        avatar = (avatar_dir or source) / f"{pack}-avatar.webp"
        if avatar.is_file():
            archive.write(avatar, f"{pack}-avatar.webp")
        for notice in source.iterdir():
            if notice.is_file() and re.match(
                rf"^{re.escape(source_pack)}-(?:license|notice)(?:\.|$)", notice.name, re.I
            ):
                archive.write(notice, notice.name[len(source_pack) + 1 :])
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description="将 aboutme-pets 转换结果打包成单角色 .dshpet 文件")
    parser.add_argument("--source-dir", required=True, type=Path, help="make_petpack.py 输出的临时素材目录")
    parser.add_argument("--output-dir", required=True, type=Path, help="桌宠包输出目录")
    parser.add_argument(
        "--avatar-dir",
        type=Path,
        default=Path(__file__).resolve().parent / "pet-packs" / "avatars",
        help="桌宠包头像目录；按 <输出包名>-avatar.webp 命名",
    )
    parser.add_argument(
        "--pack",
        action="append",
        help="要打包的角色名；可重复传入。deepseek 指向 dsh1 新动作素材源；缺省打包所有受支持角色",
    )
    args = parser.parse_args()
    available = sorted(
        path.name[: -len("-animation")]
        for path in args.source_dir.glob("*-animation")
        if path.is_dir()
    )
    if args.pack:
        packs = []
        for requested in args.pack:
            if requested == UPSTREAM_DSH_PACK:
                parser.error("dsh 是上游原版素材分类，不再作为桌宠包打包；新动作包请使用 deepseek。")
            if requested in {NEW_ACTION_PACK, NEW_ACTION_SOURCE}:
                if NEW_ACTION_SOURCE not in available:
                    parser.error("dsh 新动作包需要源目录 dsh1-config.json 与 dsh1-animation/")
                packs.append((NEW_ACTION_SOURCE, NEW_ACTION_PACK))
            else:
                packs.append((requested, requested))
    else:
        packs = [
            (name, NEW_ACTION_PACK if name == NEW_ACTION_SOURCE else name)
            for name in available
            if name != UPSTREAM_DSH_PACK
        ]
    if not packs:
        parser.error("素材目录中没有找到 *-animation/ 角色目录")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    output_names = [pack for _, pack in packs]
    if len(output_names) != len(set(output_names)):
        parser.error("多个源目录映射到同一输出桌宠包名称")
    for source_pack, pack in packs:
        result = package(args.source_dir, args.output_dir, source_pack, pack, args.avatar_dir)
        print(f"已打包：{result}")


if __name__ == "__main__":
    main()
