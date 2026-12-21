#!/usr/bin/env python3
"""Export the story's font, Klee One SemiBold, cut down for the web: story/novel/KleeOne-SemiBold-<cut>.woff2.

The novel view (School.Story.NovelView on StoryTransitionWindow, in the client's built-in data: the APK's
assets/bin/Data/data.unity3d, resources.assets) sets its ten texts in TextMeshPro with `KleeOne-SemiBold SDF`, whose
source font, Klee One SemiBold (Fontworks, SIL Open Font License 1.1), ships in the same file as a Font asset (8 MB).
The story's message window (StoryUIWindow's `Message` and `Name`) uses the same font asset.

Cuts:
  novel    the characters the scripts' novel texts use (plus printable ASCII), about 0.8 MB: the reader's novel page.
  message  every character of the story's dialogue lines and speaker names, the novel texts, JIS X 0208's rows 1-47
           (its symbols, kana and the 2,965 level 1 kanji) and printable ASCII, about 1.4 MB (with level 2's 3,390
           rarer kanji too it was 2.4 MB): the character viewer's "Save PNG with a line", whose line is typed or
           picked from the story.

Usage (the APK is untrusted input, so `python -I`):
  uv run --with fonttools --with brotli python -I scripts/export_novel_font.py [--cut novel|message] [--apk <client>.apk] [--out public/assets/story]
"""
from __future__ import annotations

import argparse
import io
import json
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


def dialogue_chars(scenario_dir: Path) -> set[str]:
    """The compiled scenarios' dialogue lines and speaker names (scripts/build_scenarios.py)."""
    chars: set[str] = set()
    for path in scenario_dir.glob("*.json"):
        for turn in json.loads(path.read_text(encoding="utf-8"))["turns"]:
            chars.update(turn.get("textJp") or "")
            chars.update(turn.get("speakerJp") or "")
    chars.discard("\n")
    return chars


def jis_x_0208_level1() -> set[str]:
    """JIS X 0208's rows 1-47 (symbols, kana, level 1 kanji), through EUC-JP's two-byte codes."""
    out: set[str] = set()
    for hi in range(0xA1, 0xD0):
        for lo in range(0xA1, 0xFF):
            try:
                out.add(bytes([hi, lo]).decode("euc_jp"))
            except UnicodeDecodeError:
                pass
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cut", choices=["novel", "message"], default="novel")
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
    if a.cut == "message":
        chars |= dialogue_chars(Path(__file__).resolve().parent.parent / "public" / "data" / "scenarios") | jis_x_0208_level1()
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.hinting = False
    sub = subset.Subsetter(options)
    sub.populate(text="".join(sorted(chars)))
    sub.subset(font)
    out = (a.out or main_dir / "public" / "assets" / "story") / "novel" / f"{FONT}-{a.cut}.woff2"
    out.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(out)
    have = set(TTFont(out).getBestCmap())
    print(f"{out} ({len(chars)} characters asked for, {sum(ord(c) in have for c in chars)} in the font, "
          f"{out.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
