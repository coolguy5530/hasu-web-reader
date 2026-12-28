#!/usr/bin/env python3
"""School Idol Stage's menu pictures for the browser (docs/school-idol-stage.md, "The page"): the game's own out-game parts, one file each.

  uv run --group data --with TypeTreeGeneratorAPI scripts/export_stage_menu.py

Reads the client's built-in scenes the way export_stage_ui.py does (level32 holds the スクールアイドルステージ top's mode buttons,
StandardLiveQuestSelectSceneView; level49 the Grade Live top's Grade Quest / Grade Challenge cards, GradeLiveTopSceneView; level31 the stage
select's stars and lock) and writes public/assets/live/idol-stage/menu/<sprite>.webp: each sprite whole (a packed one padded back to its
rect), lossless. STAGE_MENU_OUT writes elsewhere.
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
    "level31": ["ui_stageselect_star_on", "ui_stageselect_star_off", "ui_stageselect_star_special", "ui_sukusute_icon_lock_s"],
}


def main() -> None:
    tmp = Path(tempfile.mkdtemp(prefix="stage-menu-"))
    os.environ["STAGE_UI_OUT"] = str(tmp)
    import export_stage_ui as ui  # (reads STAGE_UI_OUT as it loads)

    OUT.mkdir(parents=True, exist_ok=True)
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
