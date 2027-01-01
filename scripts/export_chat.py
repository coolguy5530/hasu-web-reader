#!/usr/bin/env python3
"""Export the game's live chat for the choreo viewer's chat panel (#1042, docs/live-viewer.md, "The game's chat").

Sets (`--set`, all by default), into live/chat/ (the bucket's layout, docs/asset-server.md):
  data   the chat the game's archive kept (the archive details' `timelines`: the first page the server sent at play
         position 0) -> live/chat/<live id>.json for every live in the viewer with any: {"v": 1, "records": [...]},
         each record the details' own fields, with `submit_time` swapped for `t`, seconds on the archive video's clock
         (submit time - `unixtime_live_rec_started`), and `user_icon_parts_info` parsed
  ui     the chat panel's sprites from the client's built-in data (data.unity3d's sharedassets14.assets: the live UI)
         -> live/chat/ui/<sprite>.webp (lossless) and live/chat/ui/ui.json ({name: [w, h, left, bottom, right, top]})
  emoji  the 95 chat emoji (sc_emoji_atlas, 120 x 120 each) in one sheet of EMOJI_CELL px cells, EMOJI_COLS across, in
         emojis.tsv's order -> live/chat/emoji.webp and live/chat/emoji.json ({"cell", "cols", "names"})
  gift   the kept gifts' item icons (icon_item_<id:D7>, the newer item atlas as export_gacha_art.py reads it) and their
         rarity frames (icon_itemframe_item_<rarity:D2>, ItemsRecord.Rarity) -> live/chat/gift/<id>.webp,
         live/chat/gift/frame_<rarity>.webp and live/chat/gift/gift.json ({id: rarity})

Usage:
  uv run --group data python -I scripts/export_chat.py [--set data ...] [--out <assets dir>/live/chat]
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import unity_assets as UA  # noqa: E402
import UnityPy  # noqa: E402
from PIL import Image  # noqa: E402
from build_live_index import DATA, DETAILS_DIR  # noqa: E402
from export_gacha_art import GIFT_ITEM_ATLAS  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = DATA / "public" / "assets" / "live" / "chat"
DEFAULT_INDEX = DATA / ".inspect-tmp" / "ios_index.jsonl"
DEFAULT_APK = DATA / ".inspect-tmp" / "llll-alfa" / "dl" / "L4-5.1.0-localify-patched.apk"
MASTER = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded"
LIVE_INDEX = ROOT / "public" / "data" / "live_index.json"
SETS = ("data", "ui", "emoji", "gift")

# the live UI's sprites the panel draws (sharedassets14.assets' ChatView, MenuBackground, CategoryTab, ChatTab)
UI_SPRITES = {
    "ic_chat": "the chat category tab",
    "ic_close": "the menu's close button",
    "ic_stamp": "the emoji button, palette closed",
    "ar_down": "the emoji button, palette open",
    "ic_submit_on": "send",
    "ic_submit_off": "send, nothing to send",
    "ic_messageCard": "the message card button",
    "ic_gift80": "the gift button",
    "ic_history": "the emoji palette's recently used",
    "ic_back": "the emoji palette's backspace",
    "jump_02": "scroll to the newest",
    "ui_profile_icon_frame_x160": "a player's icon frame",
    "ui_profile_player_icon_default": "a player without an icon",
}
# the gift row's sparkle (ChatGiftNodeView's SparklingAnimation): every frame of both
UI_PREFIXES = ("purmoe_school_gift_log_",)

EMOJI_CELL = 64
EMOJI_COLS = 12


def tsv_rows(path: Path) -> list[list[str]]:
    """A decoded master data table's rows (its first line is the column hashes)."""
    return [line.split("\t") for line in path.read_text(encoding="utf-8").splitlines()[1:] if line]


def video_seconds(submit: str, rec_started: int) -> float:
    """An RFC 3339 time with nanoseconds ("2023-04-20T11:30:00.291188998Z") as seconds after the video's start."""
    whole, _, frac = submit.rstrip("Z").partition(".")
    t = datetime.fromisoformat(whole).replace(tzinfo=timezone.utc).timestamp() + float(f"0.{frac or 0}")
    return round(t - rec_started, 3)


def export_data(out: Path) -> int:
    lives = json.loads(LIVE_INDEX.read_text(encoding="utf-8"))["lives"]
    written = records = 0
    for entry in lives:
        live_id = (entry.get("viewer") or {}).get("id")
        details_path = DETAILS_DIR / f"{entry['archiveId']}.json"
        if not live_id or not details_path.exists():
            continue
        details = json.loads(details_path.read_text(encoding="utf-8"))
        kept = details.get("timelines") or []
        if not kept:
            continue
        rec_started = details["unixtime_live_rec_started"]
        rows = []
        for r in sorted(kept, key=lambda r: r["submit_time"]):
            row = {k: v for k, v in r.items() if k not in ("submit_time", "user_player_id", "user_icon_parts_info")}
            row["t"] = video_seconds(r["submit_time"], rec_started)
            if r.get("user_icon_parts_info"):
                row["user_icon_parts_info"] = json.loads(r["user_icon_parts_info"])
            rows.append(row)
        dest = out / f"{live_id}.json"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps({"v": 1, "records": rows}, ensure_ascii=False, separators=(",", ":")) + "\n",
                        encoding="utf-8")
        written += 1
        records += len(rows)
    print(f"data: {records} records in {written} lives -> {out}")
    return written


def export_ui(out: Path, apk: Path) -> int:
    if apk.suffix == ".apk":
        with zipfile.ZipFile(apk) as z:
            env = UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    else:
        env = UnityPy.load(str(apk))
    dest = out / "ui"
    dest.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, list[float]] = {}
    for obj in env.objects:
        if obj.type.name != "Sprite":
            continue
        name = obj.peek_name()
        if name in manifest or not (name in UI_SPRITES or name.startswith(UI_PREFIXES)):
            continue
        sprite = obj.read()
        img = UA.sprite_rgba(sprite)
        buf = io.BytesIO()
        img.save(buf, "WEBP", lossless=True, method=6)
        (dest / f"{name}.webp").write_bytes(buf.getvalue())
        b = sprite.m_Border
        manifest[name] = [img.width, img.height, b.x, b.y, b.z, b.w]
        print(f"ui/{name}.webp {img.width}x{img.height} {len(buf.getvalue())} bytes")
    (dest / "ui.json").write_text(json.dumps(dict(sorted(manifest.items())), indent=0) + "\n")
    missing = set(UI_SPRITES) - manifest.keys()
    if missing:
        print(f"[WARN] ui: not found: {', '.join(sorted(missing))}")
    return len(manifest)


def export_emoji(out: Path, index: UA.BundleIndex) -> int:
    names = [row[2] for row in tsv_rows(MASTER / "emojis.tsv")]
    sprites = {}
    for obj in index.load_env("sc_emoji_atlas").objects:
        if obj.type.name == "Sprite":
            sp = obj.read()
            sprites[sp.m_Name] = UA.sprite_rgba(sp)
    missing = [n for n in names if n not in sprites]
    if missing:
        sys.exit(f"emoji: not in sc_emoji_atlas: {missing}")
    rows = -(-len(names) // EMOJI_COLS)
    sheet = Image.new("RGBA", (EMOJI_COLS * EMOJI_CELL, rows * EMOJI_CELL))
    for i, n in enumerate(names):
        cell = sprites[n].resize((EMOJI_CELL, EMOJI_CELL), Image.LANCZOS)
        sheet.paste(cell, ((i % EMOJI_COLS) * EMOJI_CELL, (i // EMOJI_COLS) * EMOJI_CELL))
    out.mkdir(parents=True, exist_ok=True)
    sheet.save(out / "emoji.webp", "WEBP", quality=80, method=6)
    (out / "emoji.json").write_text(json.dumps({"cell": EMOJI_CELL, "cols": EMOJI_COLS, "names": names}) + "\n")
    print(f"emoji: {len(names)} in {sheet.width}x{sheet.height}, {(out / 'emoji.webp').stat().st_size} bytes")
    return len(names)


def export_gift(out: Path, index: UA.BundleIndex) -> int:
    rarity = {int(r[0]): int(r[5]) for r in tsv_rows(MASTER / "items.tsv")}
    items: set[int] = set()
    for f in DETAILS_DIR.glob("*.json"):
        for r in json.loads(f.read_text(encoding="utf-8")).get("timelines") or []:
            if r["type"] == "gift":
                items.add(r["item_id"])
    wanted = {f"icon_item_{i:07d}": f"{i}.webp" for i in items}
    wanted |= {f"icon_itemframe_item_{rarity[i]:02d}": f"frame_{rarity[i]}.webp" for i in items}
    dest = out / "gift"
    dest.mkdir(parents=True, exist_ok=True)
    bundles = [GIFT_ITEM_ATLAS]
    done: set[str] = set()
    while bundles:
        path = bundles.pop(0)
        env = UnityPy.Environment()
        env.load_file(index.read_bundle(path), name=path.name)
        for obj in env.objects:
            if obj.type.name != "Sprite" or obj.peek_name() not in wanted or obj.peek_name() in done:
                continue
            sp = obj.read()
            done.add(sp.m_Name)
            UA.sprite_rgba(sp).save(dest / wanted[sp.m_Name], "WEBP", quality=90, method=6)
        # what the atlas didn't have (the frames) from the index's bundles
        for name in wanted.keys() - done:
            more = index.bundle_path(name)
            if more and more not in bundles and more != path:
                bundles.append(more)
        if wanted.keys() <= done:
            break
    (dest / "gift.json").write_text(json.dumps({str(i): rarity[i] for i in sorted(items)}) + "\n")
    print(f"gift: {len(done)} of {len(wanted)} sprites -> {dest}")
    if missing := wanted.keys() - done:
        print(f"[WARN] gift: not found: {', '.join(sorted(missing))}")
    return len(done)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--set", nargs="+", choices=SETS, default=list(SETS))
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--index", type=Path, default=DEFAULT_INDEX)
    ap.add_argument("--apk", type=Path, default=DEFAULT_APK, help="the client APK, or its assets/bin/Data/data.unity3d")
    args = ap.parse_args()
    index = UA.BundleIndex(args.index) if {"emoji", "gift"} & set(args.set) else None
    if "data" in args.set:
        export_data(args.out)
    if "ui" in args.set:
        export_ui(args.out, args.apk)
    if "emoji" in args.set:
        export_emoji(args.out, index)
    if "gift" in args.set:
        export_gift(args.out, index)


if __name__ == "__main__":
    main()
