#!/usr/bin/env python3
"""School Idol Stage's menu pictures for the browser (docs/school-idol-stage.md, "The page"): the game's own out-game parts, one file each.

  uv run --group data --with TypeTreeGeneratorAPI scripts/export_stage_menu.py [<sprite> ...]

Reads the client's built-in scenes the way export_stage_ui.py does (level32 holds the スクールアイドルステージ top's mode buttons,
StandardLiveQuestSelectSceneView; level49 the Grade Live top's Grade Quest / Grade Challenge cards, GradeLiveTopSceneView; level31 the stage
select's stars and lock), and the bundles' pictures the game names in code (BUNDLED: Quest Live's seasonal tickets, hearts and pins, the
Daily Live cells, the Grade Live areas), and writes public/assets/live/idol-stage/menu/<sprite>.webp: each sprite whole (a packed one
padded back to its rect), lossless. STAGE_MENU_OUT writes elsewhere. Sprites named on the command line: only those of BUNDLED (the
scenes take most of the time).
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

from PIL import Image

from card_details import ROOT
from glb_webp_textures import save_webp

OUT = Path(os.environ["STAGE_MENU_OUT"]) if "STAGE_MENU_OUT" in os.environ else ROOT / "public" / "assets" / "live" / "idol-stage" / "menu"
MODES = ["questlive", "dailylive", "gradelive", "learninglive", "dreamlive", "livegrandprix"]
# the level each sprite is read from, and the sprites
WANT = {
    "level32": [f"ui_sukusute_btn_top_{m}_{s}" for m in MODES for s in ("on", "off")] + [f"ui_sukusute_icon_top_{m}" for m in MODES],
    "level49": ["grade_quest", "grade_challenge"],
    "level31": ["ui_stageselect_star_on", "ui_stageselect_star_off", "ui_stageselect_star_special", "ui_sukusute_icon_lock_s",
                # the title tab (SelectLiveTitlePanel's TitleBase), sliced 10 / 90 at its sides
                "ui_sukusute_obi_title"],
}

# from the bundles (by the names the game's code builds: StandardQuestAreasRecord.GetQuestLiveStageSelect*Address, the area select's
# tickets by ImageType 1–4, the Daily Live cells, the Grade Live areas)
BUNDLED = ([f"image_quest_live_area_button_{k}_{i:04d}" for k in ("normal", "select", "lock") for i in range(1, 5)]
           + [f"image_quest_live_stage_{k}_{i:04d}" for k in ("icon_on", "icon_off", "select") for i in range(1, 5)]
           + [f"image_daily_quest_area_select_{d}_{k}" for d in range(3030101, 3030106) for k in (0, 1)]
           + [f"image_grade_live_area_{k}{i}" for k in ("", "lock_") for i in range(1, 6)]
           # Dream Live's member popup: TPopupDreamLiveDetail.Initialize renders its CardRarityLabel as rarity 8, never trained
           # (CardRaritiesMaster.GetSchoolIdolStageRarityImageAddress 0x4FA631C: ui_schoolidolstage_rarity_{rarity}_{trained, at most 2})
           + ["ui_schoolidolstage_rarity_8_0"])


def main() -> None:
    from export_stage_cards import sprite, whole

    OUT.mkdir(parents=True, exist_ok=True)
    only = sys.argv[1:]
    if unknown := [n for n in only if n not in BUNDLED]:
        raise SystemExit(f"not in BUNDLED: {unknown}")
    for name in only or BUNDLED:
        save_webp(whole(sprite(name).read()).convert("RGBA"), OUT / f"{name}.webp")
    print(f"{len(only or BUNDLED)} from the bundles")
    if only:
        return
    # the stage level's digits (AreaMapQuestIcon.CreateQuestLevelText: "<sprite=d>" for each digit, from the sprite asset
    # spriteasset_quest_live_num_stage_lv_{on,off}_<ImageType>): its sheet, ten 40 × 40 glyphs left to right, 0 to 9
    from export_stage_cards import INDEX

    for k in ("on", "off"):
        for i in range(1, 5):
            name = f"quest_live_num_stage_lv_{k}_{i:04d}"
            env, _ = INDEX.load_closure(f"spriteasset_{name}")
            tex = next(o.read() for o in env.objects if o.type.name == "Texture2D" and o.peek_name() == name)
            save_webp(tex.image.convert("RGBA"), OUT / f"{name}.webp")
    print("8 level digit sheets")

    tmp = Path(tempfile.mkdtemp(prefix="stage-menu-"))
    os.environ["STAGE_UI_OUT"] = str(tmp)
    import export_stage_ui as ui  # (reads STAGE_UI_OUT as it loads)

    for level, names in WANT.items():
        ui.Exporter(level).run(level)
        j = json.loads((tmp / f"{level}.json").read_text())
        pages = [Image.open(tmp / f"{level}-{i}.webp").convert("RGBA") for i in range(len(j["pages"]))]
        for name in names:
            s = j["sprites"][name]
            x, y, w, h = s["xy"]
            part = pages[s.get("pg", 0)].crop((x, y, x + w, y + h))
            fw, fh = (round(v) for v in s["full"])
            ox, oy = (round(v) for v in s.get("off", (0, 0)))
            whole = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
            whole.alpha_composite(part, (ox, fh - oy - h))
            save_webp(whole, OUT / f"{name}.webp")
            print(f"{name}: {fw}x{fh}")


if __name__ == "__main__":
    sys.exit(main())
