#!/usr/bin/env python3
"""The minigames' HUD art, from the game's own UI in the client APK into Local/hud/ (git-ignored: game data).

The game has no minigames, so their HUDs borrow its rhythm game's in-play HUD and result screen (the user's pick,
2026-12-25; out/game-ui/report.md): its score and combo digits, its judgement words, its ring gauges and clock, its
rank hexagon, its result-title letters, its speech bubble, and its glossy square button (as the key caps; the game has
no keyboard prompts, being a touch game). All are Sprites in the APK's built-in data (assets/bin/Data/data.unity3d),
not in the iOS bundles the walk loads. Each is written as a PNG; their nine-slice borders (left, bottom, right, top in
pixels) go to Local/hud/borders.json for the ones that stretch.

Usage (the APK is untrusted input, so `python -I`):
  uv run --with UnityPy==1.25.4 python -I tools/make_hud_assets.py [--apk <client>.apk]
The APK defaults to the first $HASU_WEB_READER/.inspect-tmp/llll-alfa/dl/*.apk, as make_game_fonts.py.
"""
from __future__ import annotations

import argparse
import json
import os
import zipfile
from pathlib import Path

import UnityPy

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "Local" / "hud"
WEB_READER = Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader"))

# the rhythm game's in-play HUD (sc2): score digits (10 the comma), combo digits and label, judgements, gauges, clock
SPRITES = [f"ui_sc2_ingame_num_score_{i}" for i in range(11)] + [f"ui_sc2_ingame_num_combo_{i}" for i in range(10)] + [
    "ui_sc2_ingame_combo",
    "ui_sc2_ingame_hantei_perfect", "ui_sc2_ingame_hantei_great", "ui_sc2_ingame_hantei_good",
    "ui_sc2_ingame_hantei_bad", "ui_sc2_ingame_hantei_miss",
    "ui_sc2_ingame_gage_ap", "ui_sc2_ingame_gage_voltage", "ui_sc2_ingame_gage_base_02",
    "ui_sc2_ingame_cooltime_icon",
    # its result screen: the rank hexagon and the RESULT letters
    "ui_sc2_button_rank",
    "Fx_ResultGradeLiveClear_R", "Fx_ResultGradeLiveClear_E", "Fx_ResultGradeLiveClear_S",
    "Fx_ResultGradeLiveClear_U", "Fx_ResultGradeLiveClear_L", "Fx_ResultGradeLiveClear_T",
    # the speech bubble (callouts), the glossy square button (key caps)
    "bubble", "ui_sukusute_btn_02_blue",
]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, help="client APK or its data.unity3d")
    a = ap.parse_args()
    apk = a.apk or next(iter(sorted((WEB_READER / ".inspect-tmp" / "llll-alfa" / "dl").glob("*.apk"))), None)
    if apk is None:
        raise SystemExit("no client APK: pass --apk")
    if apk.suffix == ".apk":
        with zipfile.ZipFile(apk) as z:
            env = UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    else:
        env = UnityPy.load(str(apk))
    wanted = set(SPRITES)
    found = {}
    for o in env.objects:
        if o.type.name == "Sprite" and o.peek_name() in wanted and o.peek_name() not in found:
            found[o.peek_name()] = o
    missing = sorted(wanted - found.keys())
    if missing:
        raise SystemExit(f"not in {apk.name}: " + ", ".join(missing))
    OUT.mkdir(parents=True, exist_ok=True)
    borders = {}
    for name, o in sorted(found.items()):
        s = o.read()
        s.image.save(OUT / f"{name}.png")
        b = s.m_Border
        if any((b.x, b.y, b.z, b.w)):
            borders[name] = [round(b.x), round(b.y), round(b.z), round(b.w)]
    (OUT / "borders.json").write_text(json.dumps(borders, indent=1), encoding="utf-8")
    print(f"wrote {len(found)} sprites to {OUT} ({len(borders)} with nine-slice borders)")


if __name__ == "__main__":
    main()
