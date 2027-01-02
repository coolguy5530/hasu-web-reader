#!/usr/bin/env python3
"""Export the game's live chat for the choreo viewer's chat panel (#1042, docs/live-viewer.md, "The game's chat").

Sets (`--set`, all by default), into live/chat/ (the bucket's layout, docs/asset-server.md):
  data   the chat the game's archive kept (the archive details' `timelines`: the first page the server sent at play
         position 0) -> live/chat/<live id>.json for every live in the viewer with any: {"v": 1, "records": [...]},
         each record the details' own fields, with `submit_time` swapped for `t`, seconds on the archive video's clock
         (submit time - `unixtime_live_rec_started`), and `user_icon_parts_info` swapped for `icon`, the key of its picture
         in icon/ (below), where the game draws one
  ui     the chat panel's sprites from the client's built-in data (data.unity3d's sharedassets14.assets: the live UI)
         -> live/chat/ui/<sprite>.webp (lossless) and live/chat/ui/ui.json ({name: [w, h, left, bottom, right, top]})
  emoji  the 95 chat emoji (sc_emoji_atlas, 120 x 120 each) in one sheet of EMOJI_CELL px cells, EMOJI_COLS across, in
         emojis.tsv's order -> live/chat/emoji.webp and live/chat/emoji.json ({"cell", "cols", "names"})
  gift   the kept gifts' item icons (icon_item_<id:D7>, the newer item atlas as export_gacha_art.py reads it) and their
         rarity frames (icon_itemframe_item_<rarity:D2>, ItemsRecord.Rarity) -> live/chat/gift/<id>.webp,
         live/chat/gift/frame_<rarity>.webp and live/chat/gift/gift.json ({id: rarity})
  icons  each player's icon in the kept chat drawn as the game's ProfileCustomPreset draws it (EditType Icon) ->
         live/chat/icon/<key>.webp, ICON_PX for the 580-unit canvas, the whole picture ICON_SPAN units square (the
         canvas and the 92 units an icon frame reaches past it on every side), centred on the icon (docs/live-viewer.md,
         "A player's icon")

Usage:
  uv run --group data python -I scripts/export_chat.py [--set data ...] [--out <assets dir>/live/chat]
"""

from __future__ import annotations

import argparse
import hashlib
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
# the icons' part pictures, decoded once (reading them from the bundles takes about half an hour)
ICON_PARTS_CACHE = DATA / ".inspect-tmp" / "chat-icon-parts"
LIVE_INDEX = ROOT / "public" / "data" / "live_index.json"
SETS = ("data", "ui", "emoji", "gift", "icons")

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

# A player's icon (docs/live-viewer.md, "A player's icon"): the parts' canvas (GameDefine.GetPresetScale(EditType.Icon),
# 5.1.0's table at 0x1b00430 / 0x1b001b0: 580 x 580), the round Content mask 12 in from its edge (the prefab's
# s[-24, -24]), and an icon frame's reach past the canvas (ProfileCustomPreset.IconFramePadding, 92)
ICON_CANVAS = 580
ICON_MASK = ICON_CANVAS - 24
ICON_FRAME_PAD = 92
ICON_SPAN = ICON_CANVAS + 2 * ICON_FRAME_PAD
ICON_PX = 128
# ProfileDecoration.GetImageSprite's icon branch (EditType Icon / CircleIcon), by GameDefine.DecorationType; type 2
# (Data) draws no picture (RefreshCustomPrefab turns the image off)
ICON_PART_ADDRESS = {
    0: "icon_prof_sticker_{:08d}",  # StickersRecord.GetProfPartsStickerImageAddress
    1: "icon_prof_card_{:08d}",  # CardDatasRecord.GetCardIconProfAddress
    3: "icon_prof_etc_{:08d}",  # CustomComplementMaterialsMaster.GetIconProfPartsEtcAddress
    4: "icon_prof_effect_{:03d}",  # EffectStickerMaster.GetProfPartsEffectImageAddress
    5: "icon_prof_shape_{:03d}",  # ShapeStickerMaster.GetProfPartsShapeImageAddress
    6: "icon_prof_icon_frame_{:07d}",  # IconFrameMaster.GetProfPartsIconFrameImageAddress
}
ICON_FRAME = 6


def tsv_rows(path: Path) -> list[list[str]]:
    """A decoded master data table's rows (its first line is the column hashes)."""
    return [line.split("\t") for line in path.read_text(encoding="utf-8").splitlines()[1:] if line]


def video_seconds(submit: str, rec_started: int) -> float:
    """An RFC 3339 time with nanoseconds ("2023-04-20T11:30:00.291188998Z") as seconds after the video's start."""
    whole, _, frac = submit.rstrip("Z").partition(".")
    t = datetime.fromisoformat(whole).replace(tzinfo=timezone.utc).timestamp() + float(f"0.{frac or 0}")
    return round(t - rec_started, 3)


def icon_parts(raw) -> dict | None:
    """A record's user_icon_parts_info (BaseCustomDataToServer: A the EditType, B the parts), parsed; some are encoded
    twice. None where there are no parts to draw."""
    while isinstance(raw, str):
        raw = json.loads(raw) if raw else None
    return raw if raw and raw.get("B") else None


def icon_key(parts: dict) -> str:
    return hashlib.sha1(json.dumps(parts, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:12]


def viewer_lives() -> list[tuple[str, Path]]:
    """(live id, archive details) for every live in the viewer whose details the dump has."""
    out = []
    for entry in json.loads(LIVE_INDEX.read_text(encoding="utf-8"))["lives"]:
        live_id = (entry.get("viewer") or {}).get("id")
        details_path = DETAILS_DIR / f"{entry['archiveId']}.json"
        if live_id and details_path.exists():
            out.append((live_id, details_path))
    return out


def viewer_details() -> list[Path]:
    return [p for _, p in viewer_lives()]


def export_data(out: Path) -> int:
    written = records = 0
    for live_id, details_path in viewer_lives():
        details = json.loads(details_path.read_text(encoding="utf-8"))
        kept = details.get("timelines") or []
        if not kept:
            continue
        rec_started = details["unixtime_live_rec_started"]
        rows = []
        for r in sorted(kept, key=lambda r: r["submit_time"]):
            row = {k: v for k, v in r.items() if k not in ("submit_time", "user_player_id", "user_icon_parts_info")}
            row["t"] = video_seconds(r["submit_time"], rec_started)
            if parts := icon_parts(r.get("user_icon_parts_info")):
                row["icon"] = icon_key(parts)
            rows.append(row)
        dest = out / f"{live_id}.json"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps({"v": 1, "records": rows}, ensure_ascii=False, separators=(",", ":")) + "\n",
                        encoding="utf-8")
        written += 1
        records += len(rows)
    print(f"data: {records} records in {written} lives -> {out}")
    return written


def builtin_data(apk: Path) -> UnityPy.Environment:
    """The client's built-in data.unity3d, from the APK or extracted."""
    if apk.suffix == ".apk":
        with zipfile.ZipFile(apk) as z:
            return UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    return UnityPy.load(str(apk))


def export_ui(out: Path, apk: Path) -> int:
    env = builtin_data(apk)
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
    for f in viewer_details():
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


# A shape part (ProfileDecorationSetter.SetShapeOutline): its picture's SDF (RuntimeSDFGenerator with maxDistance 10 for
# icon_prof shapes, UiSdfCacheManager.BakeAllShapes) drawn by UI/SDFOutline with _EdgeSoftness 0.04 (icon_prof textures),
# _OutlineWidth its OutlineThickness (O / 1e6) and _OutlineColor N, the graphic's colour M
SHAPE_SDF_DISTANCE = 10
SHAPE_EDGE_SOFTNESS = 0.04


def jump_flood_sdf(alpha: "np.ndarray", max_distance: int) -> "np.ndarray":
    """CommonUI/SDFCompute (resources.assets, its GLES3 kernels): seeds are the pixels with alpha > 0.5 (inside) and the
    rest (outside); jump flooding keeps each pixel's nearest inside and outside seed over passes of halving steps (9
    neighbours at -1/0/+1 × step); then (distance to the nearest outside − to the nearest inside) / (2 max_distance) + 0.5,
    clamped, a missing seed counting max_distance."""
    import numpy as np
    h, w = alpha.shape
    ys, xs = np.mgrid[0:h, 0:w]
    inside = alpha > 0.5
    NONE = -1
    seeds = []
    for mask in (inside, ~inside):
        sy = np.where(mask, ys, NONE)
        sx = np.where(mask, xs, NONE)
        step = 1 << max(0, (max(h, w) - 1).bit_length() - 1)
        while step >= 1:
            best_d = np.where(sy >= 0, (sy - ys) ** 2 + (sx - xs) ** 2, np.iinfo(np.int64).max)
            by, bx = sy.copy(), sx.copy()
            for dy in (-step, 0, step):
                for dx in (-step, 0, step):
                    if dy == 0 and dx == 0:
                        continue
                    ny, nx = ys + dy, xs + dx
                    ok = (ny >= 0) & (ny < h) & (nx >= 0) & (nx < w)
                    cy = np.full_like(sy, NONE)
                    cx = np.full_like(sx, NONE)
                    cy[ok] = sy[ny[ok], nx[ok]]
                    cx[ok] = sx[ny[ok], nx[ok]]
                    d = np.where(cy >= 0, (cy - ys) ** 2 + (cx - xs) ** 2, np.iinfo(np.int64).max)
                    better = d < best_d
                    best_d = np.where(better, d, best_d)
                    by = np.where(better, cy, by)
                    bx = np.where(better, cx, bx)
            sy, sx = by, bx
            step //= 2
        dist = np.where(sy >= 0, np.sqrt(((sy - ys) ** 2 + (sx - xs) ** 2).astype(np.float64)), float(max_distance))
        seeds.append(dist)
    to_inside, to_outside = seeds
    return np.clip((to_outside - to_inside) / (2 * max_distance) + 0.5, 0.0, 1.0)


def shape_picture(pic: Image.Image, b: dict, size: tuple[int, int]) -> Image.Image:
    """UI/SDFOutline's fragment program (resources.assets, GLES3) on a shape's picture, at the size it's drawn: fw is the
    SDF's change per drawn pixel plus the edge softness; with an outline (width > 0.001) the colour-M sprite shows past
    0.5 + width and the outline colour between 0.5 and it, else the sprite with its alpha cut at 0.5."""
    import numpy as np
    src = np.asarray(pic, dtype=np.float64) / 255
    sdf = jump_flood_sdf(src[:, :, 3], SHAPE_SDF_DISTANCE)
    per_px = max(src.shape[1] / size[0], src.shape[0] / size[1])  # source texels per drawn pixel
    gy, gx = np.gradient(sdf)
    fw = (np.abs(gx) + np.abs(gy)) * per_px + SHAPE_EDGE_SOFTNESS

    def smoothstep(e0, e1, x):
        t = np.clip((x - e0) / np.maximum(e1 - e0, 1e-6), 0.0, 1.0)
        return t * t * (3 - 2 * t)

    col = np.asarray(b["M"], dtype=np.float64) / 255
    outline = np.asarray(b["N"], dtype=np.float64) / 255
    width = b["O"] / 1e6
    inner = smoothstep(0.5 - fw, 0.5 + fw, sdf)
    rgb = src[:, :, :3] * col[:3]
    a = src[:, :, 3] * col[3]
    if width > 0.001:
        main = smoothstep(width + 0.5 - fw, width + 0.5 + fw, sdf)
        ring = np.clip(inner - main, 0.0, 1.0) * outline[3]
        rgb = main[..., None] * rgb + (1 - main[..., None]) * outline[:3]
        a = main * a + (1 - main) * ring
    else:
        a = a * inner
    out = np.dstack([rgb, a])
    img = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
    return img.resize(size, Image.LANCZOS)


def export_icons(out: Path, index: UA.BundleIndex, apk: Path) -> int:
    """ProfileCustomPreset.UpdateDisp for EditType Icon, in canvas units (y up, from the centre): the Content circle
    (ICON_MASK across, white: its Mask shows its graphic) holds the parts in LayerId order (StickerCustomData sorts
    by it), each (StickerCustomData.RefreshCustomPrefab, ProfileDecorationSetter) its picture at SizeDelta centred on
    AnchorPosition and turned Rotation.z (StickerCustomItemData.ConvertVector: the stored numbers / 10), an effect
    tinted by its Color (SetCustomColor), a shape through its SDF (shape_picture); parts marked deleted (IsDelete) aren't
    drawn (UpdateIsDisp).
    Over them the frame (ImageFlame): ui_profile_icon_frame_x160 over the canvas, or the icon's IconFrame part's
    picture reaching ICON_FRAME_PAD past it on every side (SetIconFrameImage). Not drawn: movie parts (none)."""
    icons: dict[str, dict] = {}
    for f in viewer_details():
        for r in json.loads(f.read_text(encoding="utf-8")).get("timelines") or []:
            if parts := icon_parts(r.get("user_icon_parts_info")):
                icons.setdefault(icon_key(parts), parts)
    ui = builtin_data(apk)
    ring = next(UA.sprite_rgba(o.read()) for o in ui.objects
                if o.type.name == "Sprite" and o.peek_name() == "ui_profile_icon_frame_x160")
    # every picture the icons need, read with one pass over each bundle that holds some (the card icons share atlases)
    wanted = {ICON_PART_ADDRESS[b["A"]].format(b["I"]) for parts in icons.values() for b in parts["B"]
              if b["A"] in ICON_PART_ADDRESS}
    cache: dict[str, Image.Image] = {}
    ICON_PARTS_CACHE.mkdir(parents=True, exist_ok=True)
    for name in wanted:
        if (ICON_PARTS_CACHE / f"{name}.png").exists():
            cache[name] = Image.open(ICON_PARTS_CACHE / f"{name}.png").convert("RGBA")
    by_bundle: dict[Path, set[str]] = {}
    for name in wanted - cache.keys():
        path = index.bundle_path(name)
        if path is None:
            print(f"[WARN] icons: no bundle for {name}")
        else:
            by_bundle.setdefault(path, set()).add(name)
    for path, names in by_bundle.items():
        env = UnityPy.Environment()
        env.load_file(index.read_bundle(path), name=path.name)
        for o in env.objects:
            if o.type.name == "Sprite" and o.peek_name() in names and o.peek_name() not in cache:
                cache[o.peek_name()] = UA.sprite_rgba(o.read())
        for name in names - cache.keys():
            # a bundle of one picture may hold only its texture, or a sprite of another name: the address loads it all
            # the same (icon_prof_icon_frame_5000061, Chapter SS Rank, is a placeholder "@dummy" in 5.1.0)
            sprites = [o for o in env.objects if o.type.name == "Sprite"]
            tex = next((o.read() for o in env.objects if o.type.name == "Texture2D" and o.peek_name() == name), None)
            if len(sprites) == 1 and len(names) == 1:
                cache[name] = UA.sprite_rgba(sprites[0].read())
                print(f"icons: {name} is {sprites[0].peek_name()}")
            elif tex is not None:
                cache[name] = tex.image.convert("RGBA")
        for name in names & cache.keys():
            cache[name].save(ICON_PARTS_CACHE / f"{name}.png")
    if missing := wanted - cache.keys():
        print(f"[WARN] icons: {len(missing)} pictures not read: {sorted(missing)[:5]}")
    picture = cache.get

    px = ICON_PX / ICON_CANVAS  # pixels per canvas unit
    size = round(ICON_SPAN * px)
    c = size / 2
    dest = out / "icon"
    dest.mkdir(parents=True, exist_ok=True)
    from PIL import ImageChops, ImageDraw
    for key, parts in icons.items():
        items = sorted((b for b in parts["B"] if not b.get("K")), key=lambda b: b.get("D", 0))
        content = Image.new("RGBA", (size, size))
        r = ICON_MASK / 2 * px
        ImageDraw.Draw(content).ellipse((c - r, c - r, c + r, c + r), fill=(255, 255, 255, 255))
        frame = None
        for b in items:
            kind = b["A"]
            if kind not in ICON_PART_ADDRESS:
                continue
            pic = picture(ICON_PART_ADDRESS[kind].format(b["I"]))
            if pic is None:
                continue
            if kind == ICON_FRAME:
                frame = pic
                continue
            w, h = abs(b["F"][0]) / 10 * px, abs(b["F"][1]) / 10 * px
            if w < 0.5 or h < 0.5:
                continue
            img = pic.resize((max(1, round(w)), max(1, round(h))), Image.LANCZOS)
            if kind == 5:
                img = shape_picture(pic, b, img.size)
            elif kind == 4 and tuple(b["M"]) != (255, 255, 255, 255):
                tint = Image.new("RGBA", img.size, tuple(b["M"]))
                img = ImageChops.multiply(img, tint)
            rot = b["G"][2] / 10
            if rot:
                img = img.rotate(rot, resample=Image.BICUBIC, expand=True)
            x, y = c + b["E"][0] / 10 * px, c - b["E"][1] / 10 * px
            layer = Image.new("RGBA", (size, size))
            layer.paste(img, (round(x - img.width / 2), round(y - img.height / 2)), img)
            content = Image.alpha_composite(content, layer)
        mask = Image.new("L", (size, size))
        ImageDraw.Draw(mask).ellipse((c - r, c - r, c + r, c + r), fill=255)
        icon = Image.new("RGBA", (size, size))
        icon.paste(content, (0, 0), mask)
        span = (ICON_SPAN if frame is not None else ICON_CANVAS) * px
        top = (frame if frame is not None else ring).resize((round(span), round(span)), Image.LANCZOS)
        layer = Image.new("RGBA", (size, size))
        layer.paste(top, (round(c - span / 2), round(c - span / 2)), top)
        icon = Image.alpha_composite(icon, layer)
        icon.save(dest / f"{key}.webp", "WEBP", quality=85, method=6)
    total = sum(p.stat().st_size for p in dest.glob("*.webp"))
    print(f"icons: {len(icons)} icons from {len(cache)} pictures in {len(by_bundle)} bundles, {total / 1e6:.1f} MB -> {dest}")
    return len(icons)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--set", nargs="+", choices=SETS, default=list(SETS))
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--index", type=Path, default=DEFAULT_INDEX)
    ap.add_argument("--apk", type=Path, default=DEFAULT_APK, help="the client APK, or its assets/bin/Data/data.unity3d")
    args = ap.parse_args()
    index = UA.BundleIndex(args.index) if {"emoji", "gift", "icons"} & set(args.set) else None
    if "data" in args.set:
        export_data(args.out)
    if "ui" in args.set:
        export_ui(args.out, args.apk)
    if "emoji" in args.set:
        export_emoji(args.out, index)
    if "gift" in args.set:
        export_gift(args.out, index)
    if "icons" in args.set:
        export_icons(args.out, index, args.apk)


if __name__ == "__main__":
    main()
