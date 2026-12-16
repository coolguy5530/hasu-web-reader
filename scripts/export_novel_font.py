#!/usr/bin/env python3
"""Export the novel page's font: story/novel/KleeOne-SemiBold-novel.woff2.

The novel view (School.Story.NovelView on StoryTransitionWindow, in the client's built-in data: the APK's
assets/bin/Data/data.unity3d, resources.assets) sets its ten texts in TextMeshPro with `KleeOne-SemiBold SDF`, whose
source font, Klee One SemiBold (Fontworks, SIL Open Font License 1.1), ships in the same file as a Font asset (8 MB).
This writes it as WOFF2 cut down to the characters the scripts' novel texts use (plus printable ASCII), about 0.8 MB.

Usage (the APK is untrusted input, so `python -I`):
  uv run --with fonttools --with brotli python -I scripts/export_novel_font.py [--apk <client>.apk] [--out public/assets/story]
"""
from __future__ import annotations

import argparse
import io
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
from export_live_dmx import apk_env, find_main  # noqa: E402

FONT = "KleeOne-SemiBold"


def novel_text_chars(story_dir: Path) -> set[str]:
    chars: set[str] = set()
    for path in story_dir.glob("story_main_*.txt"):
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            m = re.match(r"^\[ノベルテキスト追加 (.*)\]", line.strip())
            if m:
                chars.update(re.sub(r" vo_adv_\S+$", "", m.group(1)).replace("[Space]", " "))
    return chars


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, help="client APK or its data.unity3d (default: the first "
                    ".inspect-tmp/llll-alfa/dl/*.apk)")
    ap.add_argument("--out", type=Path, help="the story/ folder (default: the main checkout's public/assets/story)")
    a = ap.parse_args()
    main_dir = find_main(Path(__file__).resolve().parent)
    apk = a.apk or next(iter(sorted((main_dir / ".inspect-tmp" / "llll-alfa" / "dl").glob("*.apk"))), None)
    if apk is None:
        raise SystemExit("no client APK: pass --apk")
    fonts = [o.read() for o in apk_env(apk).objects if o.type.name == "Font" and o.peek_name() == FONT]
    if len(fonts) != 1:
        raise SystemExit(f"expected one {FONT} in {apk}, found {len(fonts)}")
    font = TTFont(io.BytesIO(bytes(fonts[0].m_FontData)))
    chars = novel_text_chars(main_dir / "data-inspect" / "story_main_txt") | {chr(c) for c in range(0x20, 0x7F)}
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.hinting = False
    sub = subset.Subsetter(options)
    sub.populate(text="".join(sorted(chars)))
    sub.subset(font)
    out = (a.out or main_dir / "public" / "assets" / "story") / "novel" / f"{FONT}-novel.woff2"
    out.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(out)
    print(f"{out} ({len(chars)} characters, {out.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
