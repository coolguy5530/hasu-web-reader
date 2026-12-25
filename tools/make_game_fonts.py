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
- NotoSansJP-Medium: the game's Japanese UI face (`NotoSansJP-Medium SDF`, the most used font asset in
  resources.assets), whose fallback table in the game is [Poppins-Medium SDF].

StoryFont.cs opens them by these names (Local/fonts/<name>.ttf). Klee One, Poppins and Noto Sans JP are under the SIL
Open Font License 1.1; they stay local like the rest of the game's data.

Usage (the APK is untrusted input, so `python -I`):
  uv run --with UnityPy==1.25.4 python -I tools/make_game_fonts.py [--apk <client>.apk]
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
FONTS = ["KleeOne-SemiBold", "Poppins-Medium", "NotoSansJP-Medium"]
# TrueType outlines, the Mac's 'true', or CFF ('OTTO'): FreeType opens any of them whatever the file is called
MAGIC = (b"\x00\x01\x00\x00", b"true", b"OTTO")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, help="client APK or its data.unity3d")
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
    found: dict[str, list] = {name: [] for name in FONTS}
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
    if missing:
        raise SystemExit(f"not in {apk}: " + ", ".join(missing))
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (data, where) in fonts.items():
        out = OUT / f"{name}.ttf"
        out.write_bytes(data)
        print(f"wrote {out} ({len(data) / 1e6:.2f} MB, from {where} in {apk.name})")


if __name__ == "__main__":
    main()
