#!/usr/bin/env python3
"""Compare re-rendered costume thumbnails with the ones in the bucket, and draw a before/after contact sheet.

Re-render first (scripts/render_costume_thumbs.mjs, with costume_thumbs_receiver.py --out <new dir>, not the
store), then:

  uv run --with pillow --with numpy python -I scripts/diff_costume_thumbs.py --new <new dir> --out <report dir>

--old defaults to the local store (public/assets/live/costume-thumb/; the main checkout's from a worktree), which has to match
the bucket (check with `uv run scripts/check_store.py live/costume-thumb` first). Writes <out>/report.json (per costume: the
measures below, whether it changed, both MD5s) and <out>/sheet.png (the changed ones, worst first: bucket,
re-render, difference). scripts/check_costume_thumbs.mjs --record reads the report.

A pixel is redrawn when it differs by more than 48/255 in some channel from every pixel within 1 px of it in the
other picture, so the figure sitting half a pixel lower (as most of the 467 did on 2026-12-18) doesn't count. A
thumbnail has changed when more than --solid of the picture is redrawn in patches (redrawn pixels whose 3×3
neighbours are all redrawn: a skirt drawn see-through, a sleeve gone, a figure moved), or more than --changed is
redrawn at all (thin differences along a skirt's hem or the hair). Below that are WebP noise, texture filtering
and a frill a pixel to one side: 8 re-renders of unchanged costumes on 2026-12-15 came out at a mean difference of
2/255, and the thresholds were set by eye on the 2026-12-18 re-render (scripts/diff_costume_thumbs.py's sheet).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
BACKDROP = np.array([0x1C, 0x22, 0x30], dtype=np.int16)  # costume_thumbs_driver.js's scene background
PIXEL = 48  # a channel difference that counts as a redrawn pixel


def store() -> Path:
    """The local store's thumbnails: this checkout's, or in a worktree the main checkout's (CLAUDE.md, "Workflow")."""
    local = ROOT / "public/assets/live/costume-thumb"
    if local.is_dir():
        return local
    out = subprocess.run(["git", "-C", str(ROOT), "worktree", "list", "--porcelain"], capture_output=True, text=True, check=True).stdout
    return Path(out.splitlines()[0].removeprefix("worktree ")) / "public/assets/live/costume-thumb"


def md5(p: Path) -> str:
    return base64.b64encode(hashlib.md5(p.read_bytes()).digest()).decode()


def near_diff(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Per pixel of a, the largest channel difference to the closest of b's pixels within 1 px."""
    h, w = a.shape[:2]
    p = np.pad(b, ((1, 1), (1, 1), (0, 0)), mode="edge")
    return np.min([np.abs(a - p[1 + dy:1 + dy + h, 1 + dx:1 + dx + w]).max(axis=2)
                   for dy in (-1, 0, 1) for dx in (-1, 0, 1)], axis=0)


def eroded(mask: np.ndarray) -> np.ndarray:
    """The pixels of mask whose 3×3 neighbours are all in it."""
    h, w = mask.shape
    p = np.pad(mask, 1)
    return np.min([p[1 + dy:1 + dy + h, 1 + dx:1 + dx + w] for dy in (-1, 0, 1) for dx in (-1, 0, 1)], axis=0)


def measure(old: np.ndarray, new: np.ndarray) -> dict:
    redrawn = np.maximum(near_diff(old, new), near_diff(new, old)) > PIXEL
    return {
        "mean": round(float(np.abs(old - new).mean()), 2),
        "changed": round(float(redrawn.mean()), 4),
        "solid": round(float(eroded(redrawn).mean()), 4),
    }


def sheet(rows: list[tuple[str, np.ndarray, np.ndarray, dict]], out: Path, per_row: int = 4) -> None:
    """Groups of bucket | re-render | difference (×4), labelled with the costume and its measures."""
    if not rows:
        return
    h, w = rows[0][1].shape[:2]
    label = 30
    gw, gh = w * 3 + 8, h + label
    cols = min(per_row, len(rows))
    img = Image.new("RGB", (cols * gw + (cols - 1) * 16, ((len(rows) + cols - 1) // cols) * (gh + 12)), "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 13)
    except OSError:
        font = ImageFont.load_default()
    for i, (cid, old, new, m) in enumerate(rows):
        x, y = (i % cols) * (gw + 16), (i // cols) * (gh + 12)
        diff = np.clip(np.abs(old - new).max(axis=2) * 4, 0, 255).astype(np.uint8)
        for j, a in enumerate((old.astype(np.uint8), new.astype(np.uint8), np.stack([diff] * 3, axis=2))):
            img.paste(Image.fromarray(a), (x + j * (w + 4), y + label))
        draw.text((x, y), f"{cid.removeprefix('3d_costume_')}  before | after | diff", fill="black", font=font)
        draw.text((x, y + 15), f"redrawn {m['changed'] * 100:.1f}%, in patches {m['solid'] * 100:.2f}%", fill="#555", font=font)
    img.save(out)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--new", type=Path, required=True, help="the re-rendered thumbnails")
    ap.add_argument("--old", type=Path, help="the bucket's thumbnails (default: the local store)")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--solid", type=float, default=0.004, help="share of the picture redrawn in patches that counts as changed")
    ap.add_argument("--changed", type=float, default=0.02, help="share of redrawn pixels that counts as changed")
    args = ap.parse_args()
    args.old = args.old or store()
    if not any(args.old.glob("3d_costume_*.webp")):
        raise SystemExit(f"no thumbnails in {args.old}")
    args.out.mkdir(parents=True, exist_ok=True)
    report, rows = {}, []
    for p in sorted(args.new.glob("3d_costume_*.webp")):
        cid = p.stem
        q = args.old / p.name
        entry: dict = {"newMd5": md5(p)}
        if not q.exists():
            entry.update(oldMd5=None, differs=True)
        else:
            old = np.asarray(Image.open(q).convert("RGB"), dtype=np.int16)
            new = np.asarray(Image.open(p).convert("RGB"), dtype=np.int16)
            if old.shape != new.shape:
                report[cid] = {**entry, "oldMd5": md5(q), "differs": True, "size": [old.shape[1::-1], new.shape[1::-1]]}
                continue
            m = measure(old, new)
            entry.update(oldMd5=md5(q), **m, differs=bool(m["solid"] > args.solid or m["changed"] > args.changed))
            if entry["differs"]:
                rows.append((cid, old, new, m))
        report[cid] = entry
    rows.sort(key=lambda r: (-r[3]["solid"], -r[3]["changed"]))
    sheet(rows, args.out / "sheet.png")
    (args.out / "report.json").write_text(json.dumps(
        {"thresholds": {"solid": args.solid, "changed": args.changed, "pixel": PIXEL}, "thumbs": report}, indent=1) + "\n")
    changed = [c for c, e in report.items() if e["differs"]]
    size = sum((args.new / f"{c}.webp").stat().st_size for c in changed)
    print(f"{len(report)} compared, {len(changed)} changed ({size / 1024:.0f} KiB to upload): {args.out / 'report.json'}")
    for c in changed:
        print(" ", c)


if __name__ == "__main__":
    main()
