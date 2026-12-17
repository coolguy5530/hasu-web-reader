#!/usr/bin/env python3
"""Export the game's official character symbol icons (`icon_charasymbol_<id>`) to live/ui/symbol/.

Reads the `charasymbol` AssetBundle from the local iOS game dump (`data-inspect/ios-full/ios/`),
located via `.inspect-tmp/ios_index.jsonl` (or an explicit `--bundle` path), and writes lossless
80×80 WebP icons (`icon_charasymbol_<id>.webp`) into `public/assets/live/ui/symbol/`.

Usage:
  uv run scripts/export_live_charasymbols.py
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

import UnityPy

ROOT = Path(__file__).resolve().parent.parent
KNOWN_REL = Path("data-inspect/ios-full/ios/de/deliqlkti77bcyehmyg4szfrti")


def main_checkout() -> Path:
    if (ROOT / "data-inspect").exists():
        return ROOT
    # Inside .claude/worktrees/<name>/ -> repo root is 3 levels up
    if ROOT.parent.name == "worktrees" and (ROOT.parent.parent.parent / "data-inspect").exists():
        return ROOT.parent.parent.parent
    try:
        common = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        return Path(common).parent
    except Exception:
        return ROOT


def find_bundle(explicit: Path | None) -> Path:
    if explicit:
        return explicit
    base = main_checkout()
    direct = base / KNOWN_REL
    if direct.exists():
        return direct
    ix = base / ".inspect-tmp" / "ios_index.jsonl"
    if ix.exists():
        for line in ix.read_text(encoding="utf-8").splitlines():
            if '"icon_charasymbol_1021"' in line:
                rec = json.loads(line)
                return Path(rec["file"])
    sys.exit("Could not locate charasymbol AssetBundle; pass --bundle <path>")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bundle", type=Path, default=None, help="Explicit path to charasymbol UnityFS bundle")
    ap.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Output folder (default: main checkout's public/assets/live/ui/symbol)",
    )
    args = ap.parse_args()

    bundle = find_bundle(args.bundle)
    out_dir = args.out or (main_checkout() / "public" / "assets" / "live" / "ui" / "symbol")
    out_dir.mkdir(parents=True, exist_ok=True)

    raw = bundle.read_bytes()
    if raw[2:9] == b"UnityFS":
        raw = raw[2:]
    env = UnityPy.load(raw)

    exported = 0
    for obj in env.objects:
        if obj.type.name != "Texture2D":
            continue
        tex = obj.read()
        name = tex.m_Name
        if not name.startswith("icon_charasymbol_"):
            continue
        cid_part = name.removeprefix("icon_charasymbol_")
        if not cid_part.isdigit():
            continue
        out_path = out_dir / f"{name}.webp"
        tex.image.save(out_path, format="WEBP", lossless=True)
        print(f"  {out_path.name}  {tex.image.size}  ({out_path.stat().st_size} B)")
        exported += 1

    print(f"Exported {exported} character symbols -> {out_dir}")


if __name__ == "__main__":
    main()
