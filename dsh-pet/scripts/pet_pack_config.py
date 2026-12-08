"""将来源桌宠配置转换为可分发的 dshpet 配置。"""

import json
from pathlib import Path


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
PERSONAS = json.loads(
    (Path(__file__).resolve().parent / "pet-packs" / "personas.json").read_text(
        encoding="utf-8"
    )
)


def _configure_deepseek_walk(config):
    animations = dict(config["animations"])
    moves = dict(animations["moves"])
    walk = "走路"
    actions = [
        item
        for item in moves["actions"]
        if (item if isinstance(item, str) else item.get("name")) != walk
    ]
    actions.append({"name": walk, "params": {"leadSec": 1.25, "tailSec": 26 / 12}})
    moves["actions"] = actions
    animations["moves"] = moves
    animations["categories"] = [
        {**category, "actions": [item for item in category["actions"] if item != walk]}
        for category in animations["categories"]
        if any(item != walk for item in category["actions"])
    ]
    config["animations"] = animations


def prepare_pack_config(parsed, source_pack, pack, has_walk_asset):
    """归一化宠物包配置与发行名称。"""
    packaged_config = dict(parsed)
    animations = dict(packaged_config["animations"])
    moves = dict(animations["moves"])
    moves["actions"] = [
        {"name": action} if isinstance(action, str) else action
        for action in moves["actions"]
    ]
    animations["moves"] = moves
    packaged_config["animations"] = animations
    # 上游把「走路」留在未分类动作中，但其素材元数据提供了移动区间。
    if source_pack == NEW_ACTION_SOURCE and pack == NEW_ACTION_PACK and has_walk_asset:
        _configure_deepseek_walk(packaged_config)
    if pack in PERSONAS:
        packaged_config["whisperPrompt"] = PERSONAS[pack]
    if pack in DISPLAY_NAMES:
        packaged_config["displayName"] = DISPLAY_NAMES[pack]
    packaged_config["pets"] = [
        {
            **{
                key: value
                for key, value in pet.items()
                if key not in ("horizontalOnly", "fixedEnabled")
            },
            "webFixedEnabled": pet.get(
                "webFixedEnabled", pet.get("fixedEnabled", False)
            ),
            "desktopFixedEnabled": pet.get(
                "desktopFixedEnabled", pet.get("fixedEnabled", False)
            ),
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
    return packaged_config
