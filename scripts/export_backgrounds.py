#!/usr/bin/env python3
"""Export story backgrounds (`story_bg_image_NNN`) from the raw game data as WebP for the reader.

Each background is a self-contained bundle: one Texture2D and the Sprite drawn from it. The
image is the whole texture (the sprite rect covers it, pivot centred), so it is written as is;
the store's existing backgrounds are the same pixels (lossy WebP of the same texture).

Sizes differ: most are 1940x1100 at 100 pixels per unit (a 19.4 x 11.0 m quad), but e.g.
story_bg_image_002 is 1823x2048 at 93.94. The Sprite's size and pixels-per-unit go to
data_cache/background_sizes.json (id -> [width, height, pixelsPerUnit]), merged across runs.

Each also gets `astc/<id>.ktx2` (a folder of its own: its files don't change the WebPs' folder version): the texture's own ASTC 6x6 blocks (all 471 are, one mip level, 2026-12-21) passed through
as export_astc.py passes a costume's, in Unity's bottom-up rows, which the reader loads where WebGL has ASTC: 0.95 MB of
GPU memory for a 1940x1100 background against 8.5 MB decoded from the WebP (StageCanvas.loadTextureCached).
`--ktx2-only` writes just those (the WebP is lossy: re-encoding it changes every file's MD5).

Usage:
  uv run scripts/export_backgrounds.py story_bg_image_006 [...] [--out public/assets/story/backgrounds]
  uv run scripts/export_backgrounds.py --list ids.txt [--ktx2-only]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import unity_assets as UA  # noqa: E402
from export_astc import ASTC_6x6, astc_levels  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INDEX = ROOT / ".inspect-tmp" / "ios_index.jsonl"
DEFAULT_OUT = ROOT / "public" / "assets" / "story" / "backgrounds"
SIZES_PATH = ROOT / "data_cache" / "background_sizes.json"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("backgrounds", nargs="*")
    ap.add_argument("--list", help="file with one background id per line")
    ap.add_argument("--index", default=str(DEFAULT_INDEX))
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--quality", type=int, default=90, help="WebP quality (lossy)")
    ap.add_argument("--ktx2-only", action="store_true", help="write only <id>.ktx2 (the game's ASTC blocks)")
    args = ap.parse_args()
    ids = list(args.backgrounds)
    if args.list:
        ids += Path(args.list).read_text().split()
    if not ids:
        ap.error("give background ids or --list")

    index = UA.BundleIndex(args.index)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    sizes = json.loads(SIZES_PATH.read_text()) if SIZES_PATH.exists() else {}
    failed = []
    ktx2_jobs = []
    tmp = tempfile.TemporaryDirectory(prefix="bg-ktx2-")
    for bid in ids:
        try:
            env = index.load_env(bid)
            tex = next(o.read() for o in env.objects if o.type.name == "Texture2D")
            sprite = next(o.read_typetree() for o in env.objects if o.type.name == "Sprite")
            if not args.ktx2_only:
                img = tex.image
                img = img.convert("RGBA" if img.mode in ("RGBA", "LA") and img.getextrema()[-1][0] < 255 else "RGB")
                dest = out / f"{bid}.webp"
                img.save(dest, "WEBP", quality=args.quality, method=4)
                rect = sprite["m_Rect"]
                sizes[bid] = [int(rect["width"]), int(rect["height"]), round(float(sprite["m_PixelsToUnits"]), 4)]
                print(f"{bid}: {img.size[0]}x{img.size[1]} {img.mode}, {sizes[bid][2]} px/unit -> {dest} ({dest.stat().st_size // 1024} KB)")
            # its ASTC version, once the WebP is written
            if int(tex.m_TextureFormat) == ASTC_6x6:
                levels = astc_levels(bytes(tex.get_image_data()), tex.m_Width, tex.m_Height, max(1, tex.m_MipCount))
                paths = []
                for k, data in enumerate(levels):
                    lp = Path(tmp.name) / f"{bid}_{k}.bin"
                    lp.write_bytes(data)
                    paths.append(str(lp))
                ktx2_jobs.append({"out": str(out / "astc" / f"{bid}.ktx2"), "format": "astc6x6", "width": tex.m_Width,
                                  "height": tex.m_Height, "levels": paths, "orientation": "ru"})
            else:
                # (none on 2026-12-21; the reader takes the WebP where the .ktx2 404s. Remove a bucket copy by hand: the
                # upload script only adds files)
                (out / "astc" / f"{bid}.ktx2").unlink(missing_ok=True)
                print(f"{bid}: Unity format {int(tex.m_TextureFormat)}, not ASTC 6x6: no .ktx2")
        except Exception as e:  # noqa: BLE001 - report and carry on with the rest
            failed.append(bid)
            print(f"[FAIL] {bid}: {e!r}")
    if not args.ktx2_only:
        lines = [f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in sorted(sizes.items())]
        SIZES_PATH.write_text("{\n" + ",\n".join(lines) + "\n}\n")
    try:
        if ktx2_jobs:
            (out / "astc").mkdir(exist_ok=True)
            jobs_file = Path(tmp.name) / "jobs.json"
            jobs_file.write_text(json.dumps(ktx2_jobs))
            subprocess.run(["node", str(Path(__file__).resolve().parent / "ktx2_write.mjs"), str(jobs_file)], check=True)
            print(f"Wrote {len(ktx2_jobs)} .ktx2 (ASTC 6x6) in {out / 'astc'}")
    finally:
        tmp.cleanup()
    if args.ktx2_only:
        sys.exit(1 if failed else 0)
    print(f"Wrote {len(ids) - len(failed)} background(s); sizes in {SIZES_PATH.relative_to(ROOT)}")
    if failed:
        print(f"[WARN] failed: {' '.join(failed)}")
        sys.exit(1)


if __name__ == "__main__":
    main()
