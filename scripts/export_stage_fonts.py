#!/usr/bin/env python3
"""School Idol Stage's Rodin for the browser (docs/school-idol-stage.md, "The picture"): the game's own FOT-RODINPRO-B and -EB.

  uv run --group data --with fonttools --with brotli scripts/export_stage_fonts.py

The client's built-in data (data.unity3d's resources) holds both as whole OpenType files (Font objects FOT-RODINPRO-B, 3.6 MB, and
FOT-RODINPRO-EB, 3.8 MB); its TMP font assets (FOT-RODINPRO-B SDF, -EB SDF) are dynamic, drawn from them at run time, with no glyph
pair adjustments: TMP sets Rodin by its advances alone, so the layout tables go (no kerning, no substitutions). Each weight is cut
to the characters the stage's text uses, in two files a browser fetches by unicode-range: <weight>-latin (ASCII and every character
of the English, public/data/idol-stage/en.json) and <weight>-jp (the rest: the Japanese of the stage's data, the English table's
sources, the exported screens' words and the page's code). Writes public/assets/live/idol-stage/fonts/ (STAGE_FONTS_OUT elsewhere):
rodin-{b,eb}-{latin,jp}.woff2 and fonts.json, [{file, weight, range}] for src/stage/fonts.ts. Run it again when the stage's text
gains characters; until then a missing one falls back to Noto Sans JP.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import UnityPy
from fontTools import subset
from fontTools.ttLib import TTFont

from card_details import ROOT
from export_stage_scene import APK

OUT = Path(os.environ["STAGE_FONTS_OUT"]) if "STAGE_FONTS_OUT" in os.environ else ROOT / "public" / "assets" / "live" / "idol-stage" / "fonts"
WEIGHTS = {"FOT-RODINPRO-B": ("rodin-b", 700), "FOT-RODINPRO-EB": ("rodin-eb", 800)}


def strings(v, out: set[str]) -> None:
    if isinstance(v, str):
        out.update(v)
    elif isinstance(v, dict):
        for k, x in v.items():
            strings(k, out)
            strings(x, out)
    elif isinstance(v, list):
        for x in v:
            strings(x, out)


def ranges(cps: list[int]) -> str:
    """unicode-range: runs of neighbours as U+a-b"""
    out, start, prev = [], None, None
    for c in sorted(cps) + [None]:
        if start is not None and c != prev + 1:
            out.append(f"U+{start:X}" if start == prev else f"U+{start:X}-{prev:X}")
            start = None
        if c is not None and start is None:
            start = c
        prev = c
    return ", ".join(out)


def screens() -> list[Path]:
    """the exported screens: this checkout's public/assets, else (a worktree has none) the main checkout's, the shared store"""
    for root in (ROOT, Path(subprocess.run(["git", "-C", str(ROOT), "worktree", "list", "--porcelain"], capture_output=True, text=True)
                             .stdout.splitlines()[0].removeprefix("worktree "))):
        if found := sorted((root / "public" / "assets" / "live" / "idol-stage" / "ui").glob("*.json")):
            return found
    raise SystemExit("no exported screens (live/idol-stage/ui/*.json) in this checkout or the main one")


def main() -> None:
    english: set[str] = set(chr(c) for c in range(0x20, 0x7F))
    strings(json.loads((ROOT / "public" / "data" / "idol-stage" / "en.json").read_text()), english)
    used = set(english)
    for f in (ROOT / "public" / "data" / "idol-stage").rglob("*.json"):
        strings(json.loads(f.read_text()), used)
    strings(json.loads((ROOT / "data_cache" / "stage_text_en" / "ui.json").read_text()), used)
    for f in screens():
        for n in json.loads(f.read_text())["nodes"]:
            used.update((n.get("txt") or {}).get("s") or "")
    for f in (ROOT / "src" / "stage").rglob("*.ts*"):
        used.update(f.read_text())
    english = {c for c in english if ord(c) >= 0x20}
    used = {c for c in used if ord(c) >= 0x20}

    env = UnityPy.load(str(APK / "apkdata" / "assets" / "bin" / "Data" / "data.unity3d"))
    fonts = {d.m_Name: bytes(d.m_FontData) for d in (o.read() for o in env.objects if o.type.name == "Font") if d.m_Name in WEIGHTS}
    OUT.mkdir(parents=True, exist_ok=True)
    faces = []
    for name, (stem, weight) in WEIGHTS.items():
        tmp = OUT / f".{stem}.otf"
        tmp.write_bytes(fonts[name])
        cmap = TTFont(tmp).getBestCmap()
        latin = sorted(ord(c) for c in english if ord(c) in cmap)
        jp = sorted(ord(c) for c in used - english if ord(c) in cmap)
        for part, cps in (("latin", latin), ("jp", jp)):
            opts = subset.Options()
            opts.flavor = "woff2"
            opts.layout_features = []
            font = TTFont(tmp)
            sub = subset.Subsetter(opts)
            sub.populate(unicodes=cps)
            sub.subset(font)
            file = f"{stem}-{part}.woff2"
            font.save(OUT / file)
            faces.append({"file": file, "weight": weight, "range": ranges(cps)})
            print(f"{file}: {len(cps)} characters, {(OUT / file).stat().st_size // 1024} KB")
        tmp.unlink()
        missing = sorted(c for c in used if ord(c) not in cmap and ord(c) > 0x7F)
        print(f"  {name} lacks {len(missing)}: {''.join(missing)[:60]}")
    (OUT / "fonts.json").write_text(json.dumps(faces, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    main()
