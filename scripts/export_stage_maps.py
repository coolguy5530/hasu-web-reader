#!/usr/bin/env python3
"""School Idol Stage's Quest Live area maps for the browser (docs/school-idol-stage.md, "The page"): what the game's stage select drew
(QuestSelectPanel.Setup 0x3FCFE68 → AreaMapPanel.Setup / LoadMapData 0x49709C4).

  uv run --group data --with TypeTreeGeneratorAPI scripts/export_stage_maps.py [--work DIR] [area id ...]

--work keeps the in-between files (each map's export and drawing) in DIR, and a run given it again skips what's there: the 60 maps'
bundle loads take about half an hour on this Mac (2026-12-28).

For each StandardQuestAreas record (all 60 when none is named):
- the map, quest_live_area_bg_<BgImageId:D7>: a UI prefab of about 80 pictures (the ground's two halves, roads, houses, trees), exported as
  export_stage_ui.py exports the game's scenes (from its bundle and the bundles it needs) and drawn by our own renderer
  (src/stage/tools/screen-view/bake.mjs) at its 1080 × 3840; the path's dots (image_quest_live_stage_way_<ImageType:D4>, the positions
  with mapType 0) drawn on it as LoadMapData places them; written as maps/<Id>.webp, 810 wide (lossy, about 120 KB);
- where its stages sit, quest_live_stage_position_<Id:D9> (AreaMapScriptableobject: the positions with mapType 1, in order; the i-th is
  the i-th stage of the stage list, AreaMapPanel.Setup) → maps/maps.json {"<Id>": {"image": ImageType, "stages": [[x, y], …]}}, x and
  y in the map's units from its middle, y up.
The season's parts (ImageType 1–4: tickets, hearts, pin) are scripts/export_stage_menu.py's. STAGE_MAPS_OUT writes elsewhere.
"""

from __future__ import annotations

import json
import os
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

from card_details import ROOT, table

OUT = Path(os.environ["STAGE_MAPS_OUT"]) if "STAGE_MAPS_OUT" in os.environ else ROOT / "public" / "assets" / "live" / "idol-stage" / "map"
SIZE = (1080, 3840)
WIDTH = 810


class BundleScene:
    """What export_stage_ui.Exporter asks of a scene, over a bundle and the bundles it needs (bundles carry their own type trees)"""

    def __init__(self, container: str):
        from export_stage_cards import INDEX

        self.env, start = INDEX.load_closure(container)
        self.files = {}
        self.main = None
        for bf in self.env.files.values():
            for name, af in getattr(bf, "files", {}).items():
                if hasattr(af, "objects"):
                    self.files[name.lower()] = af
                    if os.path.basename(getattr(bf, "name", "")) == start and self.main is None:
                        self.main = af
        if self.main is None:
            raise SystemExit(f"{container}: its bundle has no assets")

    def tree(self, o):
        return o.read_typetree()

    def deref(self, p, af):
        if not p or not p["m_PathID"]:
            return None
        if p["m_FileID"]:
            f = self.files.get(os.path.basename(af.externals[p["m_FileID"] - 1].path).lower())
            return f.objects.get(p["m_PathID"]) if f else None
        return af.objects.get(p["m_PathID"])

    def cls(self, o) -> str:
        if o.type.name != "MonoBehaviour":
            return o.type.name
        m = self.deref(o.read_typetree()["m_Script"], o.assets_file)
        return m.read().m_ClassName if m else "?"

    @staticmethod
    def game_object(o) -> int:
        return o.path_id if o.type.name == "GameObject" else struct.unpack_from("<q", o.get_raw_data(), 4)[0]


def positions(area: str) -> list[dict]:
    from export_stage_cards import INDEX

    env = INDEX.load_env(f"quest_live_stage_position_{int(area):09d}")
    o = next(o for o in env.objects if o.type.name == "MonoBehaviour")
    return o.read_typetree()["areaMapScriptableDatas"]


def main() -> None:
    from export_stage_cards import sprite, whole

    args = sys.argv[1:]
    work = Path(args[args.index("--work") + 1]) if "--work" in args else None
    args = [a for i, a in enumerate(args) if a != "--work" and (i == 0 or args[i - 1] != "--work")]
    areas = {r["Id"]: r for r in table("StandardQuestAreas")}
    want = args or sorted(areas)
    tmp = work or Path(tempfile.mkdtemp(prefix="stage-maps-"))
    tmp.mkdir(parents=True, exist_ok=True)
    os.environ["STAGE_UI_OUT"] = str(tmp)
    import export_stage_ui as ui  # (reads STAGE_UI_OUT as it loads)

    ui.Scene = BundleScene
    for a in want:
        if not (tmp / f"area-{a}.json").exists():
            ui.Exporter(f"quest_live_area_bg_{int(areas[a]['BgImageId']):07d}").run(f"area-{a}")
    names = [f"area-{a}" for a in want if not (tmp / f"area-{a}.png").exists()]
    if names:
        subprocess.run(["node", "src/stage/tools/screen-view/bake.mjs", str(tmp), f"{SIZE[0]}x{SIZE[1]}", *names], cwd=ROOT, check=True)

    OUT.mkdir(parents=True, exist_ok=True)
    index_path = OUT / "maps.json"
    index = json.loads(index_path.read_text()) if index_path.exists() else {}
    dots: dict[str, Image.Image] = {}
    for a in want:
        kind = int(areas[a]["ImageType"])
        if kind not in dots:
            dots[kind] = whole(sprite(f"image_quest_live_stage_way_{kind:04d}").read()).convert("RGBA")
        img = Image.open(tmp / f"area-{a}.png").convert("RGBA")
        if img.size != SIZE:
            raise SystemExit(f"{a}: baked {img.size}, not {SIZE}")
        rows = positions(a)
        dot = dots[kind]
        for r in rows:
            if r["mapType"] == 0:
                x, y = r["mapPosition"]["x"], r["mapPosition"]["y"]
                img.alpha_composite(dot, (round(SIZE[0] / 2 + x - dot.width / 2), round(SIZE[1] / 2 - y - dot.height / 2)))
        stages = [[round(r["mapPosition"]["x"], 1), round(r["mapPosition"]["y"], 1)] for r in rows if r["mapType"] != 0]
        img.convert("RGB").resize((WIDTH, round(SIZE[1] * WIDTH / SIZE[0])), Image.LANCZOS).save(OUT / f"{a}.webp", "WEBP", quality=80, method=6)
        index[a] = {"image": kind, "stages": stages}
        print(f"{a}: {len(stages)} stages, {sum(r['mapType'] == 0 for r in rows)} dots, {(OUT / f'{a}.webp').stat().st_size // 1024} KB")
    index_path.write_text(json.dumps(dict(sorted(index.items())), separators=(",", ":")))


if __name__ == "__main__":
    sys.exit(main())
