#!/usr/bin/env python3
"""Record the length of the novel-mode voice clips in data_cache/voice_durations.json.

A novel text (`[ノベルテキスト追加 <text> <voice>]`, AddNovelTextCommand) types out over its voice's length
(GetDisplayTime, 5.1.0 RVA 0x413C2A4: StorySoundManager.GetVoiceLength), and auto mode moves on a second after that,
so build_scenarios.py needs each clip's length. It reads them from this file (committed) rather than the local store,
so a build gives the same JSON whether or not public/assets/ is populated. The lengths come from the local store's
clips (the main checkout's public/assets/story/voice/; a missing one is fetched once from the signer, as
compare_story_youtube.py does) with ffprobe.

Usage: uv run scripts/voice_durations.py [scriptId ...]   (default: every script with novel text)
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare_story_youtube import fetch_voice  # noqa: E402
from fetch_archive_video import ROOT, store  # noqa: E402

STORY_DIR = ROOT / "data-inspect" / "story_main_txt"
OUT = ROOT / "data_cache" / "voice_durations.json"


def novel_voices(script_id: str) -> list[str]:
    text = (STORY_DIR / f"story_main_{script_id}.txt").read_text(encoding="utf-8-sig")
    return re.findall(r"^\[ノベルテキスト追加 .* (vo_adv_\S+?)\]", text, re.M)


def duration(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return round(float(out.strip()), 3)


def main() -> None:
    ids = sys.argv[1:] or sorted(
        p.stem.removeprefix("story_main_") for p in STORY_DIR.glob("story_main_*.txt")
        if "[ノベルテキスト追加 " in p.read_text(encoding="utf-8-sig")
    )
    durations = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    voice_dir = store() / "story" / "voice"
    for script_id in ids:
        for voice in novel_voices(script_id):
            path = voice_dir / f"{voice}.webm"
            if path.exists() or fetch_voice(path.name, path):
                durations[voice] = duration(path)
            else:
                print(f"[WARN] {voice}: not in the store")
    OUT.write_text(json.dumps(durations, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print(f"{len(durations)} clips in {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
