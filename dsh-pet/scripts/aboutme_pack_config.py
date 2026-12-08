"""为 aboutme-pets 素材生成 dsh-pet 动画配置。"""

IDLE_ALIAS = {"待机", "小动作", "日常起居", "娱乐休闲", "起居"}


def _category_for(category):
    return "idle类" if category in IDLE_ALIAS else category


def _groups(actions, category_by_action):
    groups = {}
    for action in actions:
        group = _category_for(category_by_action.get(action["id"], "?"))
        if group == "idle类":
            group = "日常"
        groups.setdefault(group, [])
        if action["id"] not in groups[group]:
            groups[group].append(action["id"])
    return groups


def _sleep(actions):
    def find(*keys):
        return next(
            (
                action["id"]
                for action in actions
                if any(key in action["id"] for key in keys)
            ),
            None,
        )

    start = find("打瞌睡")
    loop = find("沉眠", "小憩")
    end = find("哈欠")
    if start and loop and end:
        return [{"start": [start], "loop": [loop], "end": [end]}]
    return []


def build_pack_config(pack, actions):
    """将动作元数据映射为一个桌宠包的配置字典。"""
    category_by_action = {
        action["id"]: action.get("category", "?") for action in actions
    }

    def by_category(*names):
        return [
            action["id"]
            for action in actions
            if category_by_action.get(action["id"]) in names
        ]

    idle = by_category(*IDLE_ALIAS)
    config = {
        "whisperPrompt": "",
        "sleepStartTexts": ["我先睡一会儿。"],
        "sleepEndTexts": ["我醒啦。"],
        "sleepRefuseTexts": ["（装睡）……"],
        "pets": [
            {
                "id": pack + "1",
                "name": pack,
                "size": 462,
                "balanceEnabled": False,
                "whisperEnabled": True,
                "workStatusEnabled": True,
                "webFixedEnabled": False,
                "desktopFixedEnabled": False,
                "webHorizontalOnly": True,
                "desktopHorizontalOnly": False,
                "display": "web",
                "position": {"corner": "bottom-right", "marginX": 40, "marginY": 40},
            }
        ],
        "animations": {
            "idle": idle,
            "turn": (["东张西望"] if "东张西望" in category_by_action else idle[:1]),
            "drag": by_category("拖拽"),
            "clicks": by_category("点击回应"),
            "moves": {
                "default": {
                    "minDist": 60,
                    "maxDist": 240,
                    "margin": 20,
                    "leadSec": 1,
                    "tailSec": 1,
                },
                "actions": by_category("移动"),
            },
            "categories": [
                {"id": group, "weight": 0, "actions": ids}
                for group, ids in _groups(actions, category_by_action).items()
            ],
            "events": {
                "balance": sorted(by_category("余额")),
                "whisper": by_category("碎碎念", "特效"),
                "workStatus": sorted(by_category("工作状态")),
            },
            "sleep": _sleep(actions),
        },
        "animationWeights": {"idle": 10, "turn": 0, "move": 5},
    }

    categories = config["animations"]["categories"]
    total_actions = sum(len(category["actions"]) for category in categories) or 1
    accumulated_weight = 0
    for index, category in enumerate(categories):
        category["weight"] = (
            85 - accumulated_weight
            if index == len(categories) - 1
            else max(2, round(85 * len(category["actions"]) / total_actions))
        )
        accumulated_weight += category["weight"]
    return config
