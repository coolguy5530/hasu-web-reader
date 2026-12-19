#!/usr/bin/env python3
"""A live face JSON (export_live_face.py's format) for a character the game gives no live expression rig, from her
story EmotionData.

Sachi (NPC 9007) and Hiromi (9011) have 3D costumes but no ExpressionSettings on their prefabs and no
`__<name>_expression_controller` (5.1.0 bundles, checked 2026-12-19), so export_live_face.py can't export them. Their
story emotions (`3d/emotions/emotion_<name>.json`, what the story reader draws them with) hold the same blendshape
poses. Each story emotion that has a live counterpart becomes that live expression, keyed as the members' are so
wardrobe.expressionRemap finds it:
  - the face pose: the emotion's keys without its Face_.Mouth_* ones;
  - the mouth: lip_close is those Face_.Mouth_* keys, the vowels her LipSyncData's (the emotion's set, else Base);
  - the blink: the open pose with its Face_/EyeShadow_ eyelid keys swapped for her BlinkData keys; closed-eye
    and wink expressions don't blink.
Listed in docs/data-not-from-the-dump.md (the poses are the game's, their live keys are ours).

Usage:
  uv run python -I scripts/compose_live_face.py <emotion json> <character> <out dir> 3d_costume_1001900701 ...
writes <out dir>/<costume>_face.json for each costume (the face is the character's, the same for all of hers).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

# story emotion -> live key, label; closed eyes or a wink: no blink
ROWS: list[tuple[str, str, str, bool]] = [
    ("NORMAL_TUUJO", "expression_normal", "通常", True),
    ("NORMAL_TUUJO-Close", "expression_normal-close", "通常目閉じ", False),
    ("NORMAL_EGAO", "expression_laugh", "笑顔", True),
    ("NORMAL_EGAO-Close", "expression_laugh-close", "笑顔目閉じ", False),
    # no 微笑み in the story sets: the smile is the laugh (SIMILAR has laugh -> smile, not the other way)
    ("NORMAL_EGAO", "expression_smile", "微笑み", True),
    ("NORMAL_EGAO-Close", "expression_smile-close", "微笑み目閉じ", False),
    ("NORMAL_EGAO-Mihiraki", "expression_happy", "ニッコリ", True),
    ("NORMAL_KANASHII", "expression_sad", "悲しい", True),
    ("NORMAL_KANASHII-Close", "expression_sad-close", "悲しい目閉じ", False),
    ("NORMAL_IKARI", "expression_angry", "怒り", True),
    ("NORMAL_IKARI-Close", "expression_angry-close", "怒り目閉じ", False),
    ("NORMAL_IZIKERU", "expression_sulk", "いじける", True),
    ("NORMAL_IZIKERU-Close", "expression_sulk-close", "いじける目閉じ", False),
    ("ADV_KOMARIEGAO", "expression_trouble-smile", "困り笑顔", True),
    ("ADV_KOMARIEGAO-Close", "expression_trouble-smile-close", "困り笑顔目閉じ", False),
    ("ADV_SHINKEN", "expression_serious", "真剣", True),
    ("ADV_YARUKI", "expression_motivation", "やる気", True),
    ("ADV_ODOROKI_small", "expression_surprise", "驚き", True),
    ("ADV_NIYARI", "expression_scheme", "企む", True),
    ("ADV_SmileWink_Left", "expression_wink-laugh-l", "ウィンク笑顔L", False),
    ("ADV_SmileWink_Right", "expression_wink-laugh-r", "ウィンク笑顔R", False),
    ("ADV_Wink_Left", "expression_wink-l", "ウィンクL", False),
    ("ADV_Wink_Right", "expression_wink-r", "ウィンクR", False),
    ("ADV_Aseri", "expression_panic", "焦り", True),
]
LIP_PARAMS = ["lip_close", "lip_a", "lip_i", "lip_u", "lip_e", "lip_o"]


def keys(entries: list[dict]) -> dict[str, float]:
    return {k["Name"]: float(k["BlendShapeValue"]) for k in entries if k["BlendShapeValue"]}


def is_lid(name: str) -> bool:
    return name.startswith(("Face_.Eyelids_", "EyeShadow_.Eyelids_"))


def compose(em: dict, character: str, costume: str) -> dict:
    emotions = {e["Name"]: e for e in em["Emotions"]}
    lips = {s["Name"]: s for s in em["LipSyncData"]}
    blink = keys(em["BlinkData"]["Keys"])
    expressions, face, mouth = [], {}, {}
    for emotion, key, label, blinks in ROWS:
        e = emotions.get(emotion)
        if e is None:
            continue
        pose = keys(e["Keys"])
        open_ = {k: v for k, v in pose.items() if not k.startswith("Face_.Mouth_")}
        lip = lips.get(e.get("LipSyncDataName") or "Base") or lips.get("Base") or em["LipSyncData"][0]
        vowels = [{lip[f"LipVowel{v}"]["Name"]: float(lip[f"LipVowel{v}"]["BlendShapeValue"])} for v in "AIUEO"]
        expressions.append({"index": len(expressions), "key": key, "label": label, "ableBlink": blinks, "enable": True})
        face[key] = {"open": open_, "blink": {**{k: v for k, v in open_.items() if not is_lid(k)}, **blink} if blinks else None}
        mouth[key] = {"params": LIP_PARAMS, "clips": [{k: v for k, v in pose.items() if k.startswith("Face_.Mouth_")}, *vowels]}
    return {"character": character, "costume": costume, "expressions": expressions, "face": face, "mouth": mouth}


def main() -> None:
    if len(sys.argv) < 5:
        sys.exit(__doc__)
    em = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    character, out = sys.argv[2], Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    for costume in sys.argv[4:]:
        data = compose(em, character, costume)
        path = out / f"{costume}_face.json"
        path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{costume} ({character}): {len(data['expressions'])} expressions -> {path}")


if __name__ == "__main__":
    main()
