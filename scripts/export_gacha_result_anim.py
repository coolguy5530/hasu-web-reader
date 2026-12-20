#!/usr/bin/env python3
"""Export the gacha result screen's Animator clips (#156) from the client's built-in data, for the web port.

GachaResultNewUI (the APK's scene level4, in assets/bin/Data/data.unity3d) has an Animator whose controller,
GachaResultAnime (sharedassets4.assets), holds the screen's entrances and exits. GachaResultNewUI.SetPhase (5.1.0 RVA
0x4BC32A0) plays them by state name (its static constructor, 0x4BC3CBC: Branch, Result_In / _Out, BonusItem_In / _Out
and the OneShot… states for a single pull); the states play these clips:

  Result_In          GachaResult_In          the ten cards slide in from the top left; the prize strips, the points and
                                             次へ fade in after them
  Result_Out         GachaResult_Out         the cards slide off to the right, 次へ fades (次へ: SetPhase 4)
  BonusItem_In       GachaBonus_In           the gift bonus icons grow in, OK / もう1回引く rise from below
  BonusItem_Out      GachaBonus_Out          the icons, the points and the buttons go (OK: WaitEnd, then the top 800 ms on)
  OneShot…           OneShotGacha…           the same for a single pull's group

The clips are read with export_gacha_anim.py's AnimationClip decoder (Unity keys [t, value, inSlope, outSlope], checked
against the stored curves), each binding resolved under GachaResultNewUI. Positions, scales and alphas are kept,
constant ones too (a constant curve still holds its property for the whole state); a curve of anything else that moves
(another colour channel, an object's active flag) is reported, as the web port doesn't play it.

Writes <out>/result_anim.json (default: the main checkout's public/assets/gacha/ui/, git-ignored; not uploaded):
  {"source": ..., "clips": {"<clip>": {"length": s, "curves": [{"path": relative to GachaResultNewUI, "prop", "keys"}]}}}

Usage:
  uv run --with TypeTreeGeneratorAPI python -I scripts/export_gacha_result_anim.py [--apk PATH] [--out DIR]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_gacha_anim as E  # noqa: E402

CLIPS = ["GachaResult_In", "GachaResult_Out", "GachaBonus_In", "GachaBonus_Out",
         "OneShotGachaResult_In", "OneShotGachaResult_Out", "OneShotGachaBonus_In", "OneShotGachaBonus_Out"]
KEEP = ("m_AnchoredPosition.x", "m_AnchoredPosition.y", "localScale.x", "localScale.y", "m_Alpha", "m_Color.a",
        "m_fontColor.a")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, default=E.DEFAULT_APK, help="the 5.1.0 client APK")
    ap.add_argument("--out", type=Path, default=E.DEFAULT_OUT.parent / "ui")
    a = ap.parse_args()
    E.SCENE = "level4"
    E.CLIP_FILES = ("sharedassets4.assets",)
    d = E.Data(a.apk)
    scene = E.Scene(d, E.Materials(d), E.clip_names(d))
    clips = E.Clips(d, scene)
    out = {}
    for k in sorted(clips.objs, key=lambda k: clips.names[k]):
        name = clips.names[k]
        if name not in CLIPS:
            continue
        c = clips.export(k)
        root = scene.nodes[c["root"]]["path"]
        if not root.endswith("/GachaResultNewUI"):
            sys.exit(f"{name}: bound under {root}, not GachaResultNewUI")
        curves, skipped = [], []
        for cv in c["curves"]:
            if cv.get("missing"):
                skipped.append(f"{cv['path']} {cv['prop']} (no such object)")
            elif cv["prop"] in KEEP:
                curves.append({"path": cv["path"], "prop": cv["prop"], "keys": cv["keys"]})
            elif cv["prop"] != "localScale.z" and len({key[1] for key in cv["keys"]}) > 1:  # (z: flat UI)
                skipped.append(f"{cv['path']} {cv['prop']} (moves, not played)")
        for x in skipped:
            print(f"  [skip] {name}: {x}")
        out[name] = {"length": c["length"], "curves": curves}
        print(f"{name}: {c['length']} s, {len(curves)} of {len(c['curves'])} curves")
    missing = [n for n in CLIPS if n not in out]
    if missing:
        sys.exit(f"not found: {missing}")
    print("largest key error against the stored curves:", clips.max_err)
    a.out.mkdir(parents=True, exist_ok=True)
    dest = a.out / "result_anim.json"
    dest.write_text(json.dumps({"source": "GachaResultAnime (sharedassets4.assets), the 5.1.0 APK's data.unity3d; "
                                          "scripts/export_gacha_result_anim.py", "clips": out},
                               ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{dest} ({dest.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
