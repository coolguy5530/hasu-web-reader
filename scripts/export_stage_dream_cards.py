#!/usr/bin/env python3
"""School Idol Stage's Dream Live member popup (TPopupDreamLiveDetail; docs/school-idol-stage.md): each member card's full art.
  uv run --group data scripts/export_stage_dream_cards.py [--out DIR]
The card is the Dream series' first CardDatas row (build_stage_data.py: dream.json's `card`), its art image_card_full_<card id>, written
as the card pages write theirs (export_gacha_art.py's `full`: 1280 wide, lossy) to public/assets/gacha/card-full/<card id>.webp, so
the popup and the card pages share one copy. None of the 26 was there: the card pages' catalog has gacha cards only.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from PIL import Image

from build_live_index import DATA
from build_stage_data import OUT as DATA_OUT
from card_details import ROOT
from export_gacha_art import FULL_WIDTH
from unity_assets import BundleIndex

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(ROOT / "public" / "assets" / "gacha" / "card-full"))
    out = Path(ap.parse_args().out)
    out.mkdir(parents=True, exist_ok=True)
    index = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl")
    for card in sorted({g["card"] for g in json.loads((DATA_OUT / "stages" / "dream.json").read_text())["groups"] if g.get("card")}):
        name = f"image_card_full_{card}"
        env = index.load_env(name)
        sprite = next((o.read() for o in env.objects if o.type.name == "Sprite" and o.peek_name() == name), None)
        if sprite is None:
            raise SystemExit(f"no sprite {name}")
        img = sprite.image
        if img.width > FULL_WIDTH:
            img = img.resize((FULL_WIDTH, round(img.height * FULL_WIDTH / img.width)), Image.LANCZOS)
        img.save(out / f"{card}.webp", "WEBP", quality=90, method=6)
        print(name, sprite.image.size)
