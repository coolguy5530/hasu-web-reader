#!/usr/bin/env python3
"""Export the campus walk's minigame HUD sprites (docs/campus.md, "Minigames") from the client's built-in data.

The game has no minigames, so their HUD borrows its rhythm game's in-play HUD and result screen (the user's pick for the
Unity walk, 2026-12-25; served on the site since D6 of hasu-campus's port plan, 2026-12-30): its score and combo digits,
its judgement words, its ring gauges and clock icon, its rank hexagon, its result-title letters, its speech bubble and
its glossy square button, as the key caps (the Unity walk's list, hasu-campus tools/make_hud_assets.py). They're Sprites
in the APK's built-in data (assets/bin/Data/data.unity3d), not in the asset bundles. Each is written at its full sprite
rect as lossless WebP, and hud.json lists them: {name: [width, height, left, bottom, right, top]}
(src/campus/minigames/hud/hudKit.tsx reads it, and draws a sprite it lacks in words and colours).

Writes <out>/<sprite>.webp and <out>/hud.json (the bucket's live/campus-hud/: under live/, which the signer already
serves; docs/asset-server.md).

Usage:
  uv run python -I scripts/make_campus_hud.py [--apk .inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk]
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import zipfile
from pathlib import Path

import UnityPy
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_live_index import DATA  # noqa: E402

DEFAULT_APK = DATA / ".inspect-tmp" / "llll-alfa" / "dl" / "L4-5.1.0-localify-patched.apk"
DEFAULT_OUT = DATA / "public" / "assets" / "live" / "campus-hud"

# the rhythm game's in-play HUD (sc2): score digits (10 the comma), combo digits and label, judgements, gauges, clock
SPRITES = [f"ui_sc2_ingame_num_score_{i}" for i in range(11)] + [f"ui_sc2_ingame_num_combo_{i}" for i in range(10)] + [
    "ui_sc2_ingame_combo",
    "ui_sc2_ingame_hantei_perfect", "ui_sc2_ingame_hantei_great", "ui_sc2_ingame_hantei_good",
    "ui_sc2_ingame_hantei_bad", "ui_sc2_ingame_hantei_miss",
    "ui_sc2_ingame_gage_ap", "ui_sc2_ingame_gage_voltage", "ui_sc2_ingame_gage_base_02",
    "ui_sc2_ingame_cooltime_icon",
    # its result screen: the rank hexagon and the RESULT letters
    "ui_sc2_button_rank",
    *(f"Fx_ResultGradeLiveClear_{c}" for c in "RESULT"),
    # the speech bubble (callouts), the glossy square button (key caps)
    "bubble", "ui_sukusute_btn_02_blue",
]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, default=DEFAULT_APK, help="the client APK, or its assets/bin/Data/data.unity3d")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args()
    if args.apk.suffix == ".apk":
        with zipfile.ZipFile(args.apk) as z:
            env = UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    else:
        env = UnityPy.load(str(args.apk))
    wanted = set(SPRITES)
    args.out.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, list[float]] = {}
    total = 0
    # (a name as plain as "bubble" could be another UI's too: one with two different pictures is refused, not guessed)
    found: dict[str, list] = {}
    for obj in env.objects:
        if obj.type.name == "Sprite" and obj.peek_name() in wanted:
            found.setdefault(obj.peek_name(), []).append(obj)
    for name, objs in found.items():
        images = {o.read().image.tobytes() for o in objs}
        if len(images) > 1:
            raise SystemExit(f"{name}: {len(images)} different sprites by that name in {args.apk.name}")
    for name in sorted(found):
        sprite = found[name][0].read()
        name = sprite.m_Name
        img = sprite.image
        # pad a tightly packed sprite back to its rect (textureRectOffset is from the rect's bottom left)
        w, h = round(sprite.m_Rect.width), round(sprite.m_Rect.height)
        if img.size != (w, h):
            off = sprite.m_RD.textureRectOffset
            full = Image.new("RGBA", (w, h))
            full.paste(img, (round(off.x), h - img.height - round(off.y)))
            img = full
        buf = io.BytesIO()
        img.save(buf, "WEBP", lossless=True, method=6)
        (args.out / f"{name}.webp").write_bytes(buf.getvalue())
        b = sprite.m_Border
        manifest[name] = [w, h, b.x, b.y, b.z, b.w]
        total += len(buf.getvalue())
        print(f"{name}.webp {w}x{h}, border L{b.x:g} B{b.y:g} R{b.z:g} T{b.w:g}, {len(buf.getvalue())} bytes")
    (args.out / "hud.json").write_text(json.dumps(dict(sorted(manifest.items())), indent=0) + "\n")
    print(f"{len(manifest)} sprites, {total / 1e3:.0f} KB -> {args.out}")
    missing = wanted - manifest.keys()
    if missing:
        raise SystemExit(f"not found: {', '.join(sorted(missing))}")


if __name__ == "__main__":
    main()
