#!/usr/bin/env python3
"""The game's own fonts, whole, from the client APK into Local/fonts/ (git-ignored: game data, never committed).

The APK's built-in data (assets/bin/Data/data.unity3d, resources.assets) ships each TextMeshPro font's source Font with
its TTF data (m_FontData), and the game's SDF font assets there are dynamic (a few hundred bytes, no glyph table: they
draw from that Font at run time), so the Font is what the game itself renders from:

- KleeOne-SemiBold (8 MB): the story's message window and novel view (`KleeOne-SemiBold SDF`, StoryUIWindow's Message
  and Name). Whole, not hasu-web-reader's web cuts (scripts/export_novel_font.py, whose way of reading the APK this
  follows).
- Poppins-Medium: the game's Latin UI face for labels and buttons (`Poppins-Medium SDF`: OkLabel, TextOk, TitleText,
  CancelLabel, ResetLabel ...).
- NotoSansJP-Medium: the game's Japanese UI face (`NotoSansJP-Medium SDF`, the most used font asset in the built-in
  data, and TMP Settings' default font asset), whose fallback table in the game is [Poppins-Medium SDF].
- Poppins-Regular, Poppins-Light: the game's faces for dates and times (the activity record's year and month,
  `ActivityRecordYearCell/YearText`; the home header's clock, `HeaderClock`).
- FOT-RODINPRO-B, FOT-RODINPRO-EB: Fontworks' FOT-RODIN Pro, the face of the game's rhythm-game side (the live HUD,
  song select, decks, cards, training: README, "The fonts"), which nothing in the campus walk is like yet; exported so
  a part that is (a rhythm minigame) can have it, with --rodin. Whole CFF fonts ('OTTO'), not just SDF atlases.

StoryFont.cs opens them by these names (Local/fonts/<name>.ttf). Klee One, Poppins and Noto Sans JP are under the SIL
Open Font License 1.1; FOT-RODIN Pro is a commercial Fontworks font. All of them stay local like the rest of the game's
data: never committed, never uploaded (other than drawn into a picture or a video).

Rodin only with --rodin. Without one of Klee One, Poppins Medium or Noto Sans JP Medium nothing is written; a missing
Poppins Regular, Light or Rodin is skipped with a note (the HUD uses Poppins Medium in their place).

Usage (the APK is untrusted input, so `python -I`):
  uv run --with UnityPy==1.25.4 python -I tools/make_game_fonts.py [--apk <client>.apk] [--rodin]
The APK defaults to the first $HASU_WEB_READER/.inspect-tmp/llll-alfa/dl/*.apk (~/github/hasu-web-reader without it),
as export_novel_font.py picks it (docs/game-data.md there: the 5.1.0 client).
"""
from __future__ import annotations

import argparse
import os
import zipfile
from pathlib import Path

import UnityPy

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "Local" / "fonts"
WEB_READER = Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader"))
# the HUD can't do without these (a run that can't find one writes nothing); the rest are skipped with a warning
REQUIRED = ["KleeOne-SemiBold", "Poppins-Medium", "NotoSansJP-Medium"]
OPTIONAL = ["Poppins-Regular", "Poppins-Light"]
# commercial and unused here so far: only with --rodin
RODIN = ["FOT-RODINPRO-B", "FOT-RODINPRO-EB"]
# TrueType outlines, the Mac's 'true', or CFF ('OTTO'): FreeType opens any of them whatever the file is called
MAGIC = (b"\x00\x01\x00\x00", b"true", b"OTTO")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, help="client APK or its data.unity3d")
    ap.add_argument("--rodin", action="store_true", help="also FOT-RODIN Pro B and EB (commercial; nothing here uses them yet)")
    a = ap.parse_args()
    apk = a.apk or next(iter(sorted((WEB_READER / ".inspect-tmp" / "llll-alfa" / "dl").glob("*.apk"))), None)
    if apk is None:
        raise SystemExit("no client APK: pass --apk")
    if apk.suffix == ".apk":
        with zipfile.ZipFile(apk) as z:
            if "assets/bin/Data/data.unity3d" not in z.namelist():
                raise SystemExit(f"no assets/bin/Data/data.unity3d in {apk}: pass the client APK or its data.unity3d")
            env = UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    else:
        env = UnityPy.load(str(apk))
    wanted = REQUIRED + OPTIONAL + (RODIN if a.rodin else [])
    found: dict[str, list] = {name: [] for name in wanted}
    for o in env.objects:
        if o.type.name == "Font" and o.peek_name() in found:
            found[o.peek_name()].append(o)
    # (all checked before any is written, so a failed run leaves Local/fonts/ as it was)
    fonts, missing = {}, []
    for name, objs in found.items():
        datas = {bytes(o.read().m_FontData or b"") for o in objs}
        if len(datas) != 1:
            missing.append(f"{name} ({len(objs)} Font objects, {len(datas)} different)")
            continue
        data = datas.pop()
        if data[:4] not in MAGIC:
            missing.append(f"{name} (no TTF/OTF data: {data[:4]!r})")
            continue
        fonts[name] = (data, objs[0].assets_file.name)
    if any(m.split(" ")[0] in REQUIRED for m in missing):
        raise SystemExit(f"not in {apk}: " + ", ".join(missing))
    for m in missing:
        print(f"skipped {m}: not in {apk.name}")
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (data, where) in fonts.items():
        out = OUT / f"{name}.ttf"
        out.write_bytes(data)
        print(f"wrote {out} ({len(data) / 1e6:.2f} MB, from {where} in {apk.name})")


if __name__ == "__main__":
    main()
