#!/usr/bin/env python3
"""Export the gacha simulator's art (#156, docs/gacha.md) from the game's iOS bundles as WebP, into gacha/.

Sets (`--set`, all by default), each one sprite per bundle written at its own rect (Sprite.image):
  banner   image_gacha_banner_<gacha id>  -> gacha/banner/<id>.webp   the banner as the game's carousel shows it
  top      image_gacha_top_<gacha id>     -> gacha/top/<id>.webp      the top screen's still, for the banners whose
                                                                      BgType is 1 (the rest play a movie:
                                                                      export_gacha_movies.py)
  pack     image_gacha_pack_{full,01,turn_00..18}_<id> -> gacha/pack/<id>/   the pack the pull opens, and the 19 strips
           it tears into; their sizes and pivots go to gacha/pack/<id>/pack.json ({name: [w, h, pivotX, pivotY, ppu]})
  anim     image_gacha_card_back, image_gacha_effect_bg_<id>, image_gacha_unit_logo_<unit>, image_gacha_cardinfo_<chara>_<r>
           -> gacha/anim-art/   what the pull animation's code sets at run time; their sizes, pivots and pixels per
           unit in gacha/anim-art/anim-art.json
  pop      image_gacha_pop_<id> / image_limited_paid_gacha_button_<n> -> gacha/pop/   the select buttons' pops
  frame    image_card_frame_small_<rarity>_<style> -> gacha/frame/   the cards' rarity frames
  full     image_card_full_<card id> -> gacha/card-full/<card id>.webp (1280 wide)   every card series' first and last
           art (public/data/cards.json), for the card viewer and the hover preview
  face     image_card_full_<card id> cropped to the catalog's `fb` -> gacha/card-face/<card id>.webp   the part of a card's
           full art the pull's card shape shows (build_gacha_catalog.py face_box), at the game's 1728 × 1120
           resolution, for the cards whose face the pull shows (R, SR: no get movie)
  launcher launcher_<image id:D4> -> gacha/launcher/<image id>.webp   the home menu's gacha button pictures (942 × 278:
           the 882 × 218 button and its glow), one per row of the catalog's `launcher` (launcherbanners.tsv)
  shop     image_shop_banner_<n> -> gacha/shop/<n>.webp, image_shop_tab_<n> -> gacha/shop/tab_<n>.webp   the shops'
           banners and their shop-list pictures: 7001 セレクトチケット交換所, 3001 ペタルコイン交換所
  bg       top_background_000000001 -> gacha/bg/top_background_1.webp (2048 × 2048)   the collection's background, the
           one the Training scene's DeckEditBackground shows (live select's Top)
  ticket   image_selectticket_banner_<id:D7>, image_selectticket_top_<id:D7> -> gacha/ticket/banner/<id>.webp,
           gacha/ticket/top/<id>.webp   the select tickets' entries on the gacha screen (the top still where BgType is 1)
  gift     the gift bonus's, the pull-count prizes' and the select tickets' pictures, by sprite name from their atlases: icon_item_<id:D7>
           (the newer `item` atlas, GIFT_ITEM_ATLAS: the bundle index keeps the older copy; then the index's bundle for
           the rest), icon_itemframe_item_<rarity:D2> and
           ui_gacha_icon_giftbonus_<rank> (1等–6等) -> gacha/item/<id>.webp, frame_<rarity>.webp, grade_<rank>.webp
  cardview CardView's corner: icon_skill_<sk:D8> -> gacha/skill/<sk>.webp (128 px of the 320) for every gacha card, and
           the AP digits from the spriteasset_card_view_num_card_ap_<mood> TMP sprite sheets -> gacha/skill/ap_<mood>_<d>.webp
  apsheet  the same AP digits as the game keeps them, each mood's whole sheet (480 x 48, digit d at x = 48 d) ->
           gacha/skill/ap_<mood>.webp, what CardCorner draws from (one file per mood instead of ten)
  giftsheet the gift bonus's four rarity frames (256 x 256, top row) and six rank badges (140 x 104, under them) in one
           sheet, 4 px apart -> gacha/item/gift_sheet.webp (1036 x 364), what the result's gift cells draw from
  card     image_card_middle_vertical_<card id> -> gacha/card/<series>.webp   every card series (549), the
                                                                      series' first card (the catalog's `c`): the art the
                                                                      game's top, pickup and exchange lists show
                                                                      (CardDatasRecord.GetCardImageMiddleVerticalAddress)
  card-after  the same for the series' last card (after training) -> gacha/card/<series>_after.webp, for the card list

The banners are the ones in public/data/gacha_index.json (scripts/build_gacha_catalog.py).

Usage:
  uv run scripts/export_gacha_art.py [--set banner ...] [--only <id> ...] [--out <assets dir>/gacha]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import unity_assets as UA  # noqa: E402
import UnityPy  # noqa: E402
from PIL import Image  # noqa: E402
from build_live_index import DATA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INDEX = DATA / ".inspect-tmp" / "ios_index.jsonl"
# the shared local store (CLAUDE.md, "Workflow"): the main checkout's public/assets/, the bucket's layout
DEFAULT_OUT = DATA / "public" / "assets" / "gacha"
CATALOG = ROOT / "public" / "data" / "gacha_index.json"
CARDS = ROOT / "public" / "data" / "cards.json"
# the full card art is 1728 × 1120: the card viewer's big picture and the hover preview at this width
FULL_WIDTH = 1280


class _TextureAsSprite:
    """A Texture2D standing in for a Sprite over its whole rect."""

    def __init__(self, tex):
        self.image = tex.image
        w, h = self.image.size
        self.m_Rect = type("R", (), {"width": w, "height": h})()
        self.m_Pivot = type("P", (), {"x": 0.5, "y": 0.5})()
        self.m_PixelsToUnits = 100.0


def anim_art(index_path: Path) -> set[str]:
    """Every image_gacha_card_back / effect_bg / unit_logo / cardinfo sprite in the bundle index."""
    pat = re.compile(r"image_gacha_(card_back|effect_bg_\d+|unit_logo_\d+|cardinfo_\d+_\d+)")
    out = set()
    with index_path.open() as fh:
        for line in fh:
            out.update(c for c in json.loads(line)["containers"] if pat.fullmatch(c))
    return out


ANIM_ART: set[str] = set()


def sets(catalog: dict, cards: dict) -> dict[str, list[tuple[str, str]]]:
    """Each set's (bundle container, output path under gacha/)."""
    ids = [b["id"] for b in catalog["banners"]]
    frames = {card["f"] for index in (catalog, cards) for card in index["cards"].values()}
    return {
        "banner": [(f"image_gacha_banner_{g}", f"banner/{g}.webp") for g in ids],
        "top": [(f"image_gacha_top_{b['id']}", f"top/{b['id']}.webp") for b in catalog["banners"] if b["bg"] == 1],
        # the pack the pull opens (PackAnimationPlayer.SetPackSprites): the whole pack, its front, and the 19 strips it
        # tears into (_packSplitSpriteRenderers[i] = image_gacha_pack_turn_<i:D2>; GachaTurnSpriteFrameSize 19)
        "pack": [(f"image_gacha_pack_{k}_{g}", f"pack/{g}/{k}.webp") for g in ids for k in ["full", "01", *[f"turn_{i:02d}" for i in range(19)]]],
        # what the pull animation's code sets at run time (CardAnimationPlayer): the card's back, the UR cut-in's
        # background (CardGetMovieSettingsRecord.UrCardEffectBackgroundId → image_gacha_effect_bg_<id:D5>) and unit
        # logo (image_gacha_unit_logo_<unit:D3>), and GachaCardInfo's plate (image_gacha_cardinfo_<chara:D4>_<rarity:D2>)
        "anim": [(n, f"anim-art/{n}.webp") for n in sorted(ANIM_ART)],
        # the select buttons' pops (image_gacha_pop_<id:D3>) and the paid-only gachas' button pictures
        "pop": [(f"image_gacha_pop_{n}", f"pop/{n}.webp") for n in (101, 201, 301)]
        + [(f"image_limited_paid_gacha_button_{n:03d}", f"pop/paid_button_{n}.webp") for n in (1, 2)],
        # the select-ticket exchange's banner (ShopHeaderView.SetShopBannerImage(8) for TPopupShopSelectCardLayer: shop
        # 7001, セレクトチケット交換所, ShopType 8)
        # the shops the simulator has (shops.tsv): the select-ticket exchange (7001) and the petal coin exchange (3001);
        # each shop's banner (ShopHeader) and its picture in the shop list (ShopMenuScrollCell's shopTabImage)
        "shop": [(f"image_shop_banner_{n}", f"shop/{n}.webp") for n in (3001, 7001)]
        + [(f"image_shop_tab_{n}", f"shop/tab_{n}.webp") for n in (3001, 7001)],
        # the select tickets' entries on the gacha screen (InfoType 1): the carousel's banner
        # (SelectTicketSeriesRecord.GetSelectTicketBannerImageAddress, image_selectticket_banner_<id:D7>) and the top
        # screen's still where BgType is 1 (GetSelectticketTopImageAddress, image_selectticket_top_<id:D7>)
        "ticket": [(f"image_selectticket_banner_{t['id']:07d}", f"ticket/banner/{t['id']}.webp") for t in catalog.get("tickets", [])]
        + [(f"image_selectticket_top_{t['id']:07d}", f"ticket/top/{t['id']}.webp") for t in catalog.get("tickets", []) if t["bg"] == 1],
        # CardView._imageCardFrame also draws cards from the gallery that never appeared in a gacha pool.
        "frame": [(f"image_card_frame_small_{f}", f"frame/{f}.webp") for f in sorted(frames)],
        # the home menu's gacha button (HomeMenu GachaButton > GachaBanner: LauncherBannersRecord.GetLauncherBannerImageAddress)
        "launcher": [(f"launcher_{img:04d}", f"launcher/{img}.webp") for img in sorted({row[1] for row in catalog["launcher"]})],
        "card": [(f"image_card_middle_vertical_{c['art'][0]}", f"card/{s}.webp") for s, c in cards["cards"].items()],
        # the same after training (the series' last card), which the card list shows, as the game's list shows a card at
        # its training stage; only where the series has a second art
        "card-after": [(f"image_card_middle_vertical_{c['art'][-1]}", f"card/{s}_after.webp") for s, c in cards["cards"].items() if len(c["art"]) > 1],
        # every card series' first and last art (before and after training), for the card viewer and the hover preview
        "full": [(f"image_card_full_{a}", f"card-full/{a}.webp") for c in cards["cards"].values() for a in c["art"]],
        # the background behind the Training scene's カード一覧 (the collection): its DeckEditBackground loads the five
        # live-select backgrounds (Initialize 0x4B6CCAC: top_background_{eSelectLivePanelMove:D9} into
        # listBackgroundImages, in the enum's order) and the one on screen, BG_LiveTop at the centre, is Top (1)
        "bg": [("top_background_000000001", "bg/top_background_1.webp")],
    }


# the item icon atlas: two copies in the iOS dump; this one (Jun 21) has 963 sprites, a superset of the older one's 936
GIFT_ITEM_ATLAS = DATA / "data-inspect" / "ios-full" / "ios" / "6s" / "6sp6lrcjax5rbh3q4ipxpvp75e"


def sprite_rgba(sprite) -> Image.Image:
    """A sprite's pixels at its own rect: a tightly packed one padded back (textureRectOffset is from the rect's bottom
    left, the rest transparent), so a pivot normalized over the rect places it as Unity does."""
    img = sprite.image.convert("RGBA")
    w, h = round(sprite.m_Rect.width), round(sprite.m_Rect.height)
    if img.size != (w, h):
        off = sprite.m_RD.textureRectOffset
        full = Image.new("RGBA", (w, h))
        full.paste(img, (round(off.x), h - img.height - round(off.y)))
        img = full
    return img


def export_gift(index: "UA.BundleIndex", catalog_dir: Path, out: Path, quality: int) -> int:
    """The gift bonus items' icons, frames and rank badges (GachaGiftBonusIcon: GameDefine.GetGachaGradeImageAddress,
    ItemsRecord.GetItemIconAddress / GetFrameItemAddress), picked by name from their atlases."""
    items: dict[int, int] = {}
    for f in sorted((catalog_dir / "gacha").glob("*.json")):
        detail = json.loads(f.read_text())
        for t in detail["tiers"]:
            for it in t["items"]:
                items[it[4]] = it[5]
        # the pull-count prizes' items (GachaPrizeListItem / TPopupGachaPrizeReceivedDialog: [id, quantity, rarity, name])
        for _, _, prize in detail.get("prizes", []):
            for it in prize:
                items[it[0]] = it[2]
    # and the select tickets' own icons (the exchange's ticket list and confirm: ExchangeSelecTicketScrollCell's
    # CommonItemIcon, ItemsRecord.GetItemIconAddress)
    tickets = catalog_dir / "gacha_select_tickets.json"
    if tickets.exists():
        for t in json.loads(tickets.read_text())["tickets"]:
            items[t["item"]] = t["r"]
    wanted = {f"icon_item_{i:07d}": f"item/{i}.webp" for i in items}
    # the petal coin (3007001): the petal exchange's header, cost and confirm (PetalCoinContents, PetalIcomImage)
    wanted["icon_item_3007001"] = "item/3007001.webp"
    wanted |= {f"icon_itemframe_item_{r:02d}": f"item/frame_{r}.webp" for r in sorted(set(items.values()))}
    wanted |= {f"ui_gacha_icon_giftbonus_{g}": f"item/grade_{g}.webp" for g in range(1, 7)}
    # the newer item atlas first (the bundle index keeps the older copy of the gift icons), then the index's bundles for
    # whatever it didn't have (the prizes' growth items and tickets are in other atlases), found once it's been read
    bundles = [GIFT_ITEM_ATLAS]
    done: set[str] = set()
    found, total = 0, 0
    for path in bundles:
        env = UnityPy.Environment()
        env.load_file(index.read_bundle(path), name=path.name)
        for o in env.objects:
            if o.type.name != "Sprite":
                continue
            sp = o.read()
            rel = wanted.get(sp.m_Name)
            if not rel or sp.m_Name in done:
                continue
            done.add(sp.m_Name)
            img = sprite_rgba(sp)
            dest = out / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            img.save(dest, "WEBP", quality=quality, method=6)
            total += dest.stat().st_size
            found += 1
            print(f"{sp.m_Name}: {img.size[0]}x{img.size[1]} -> {rel}")
        if path == GIFT_ITEM_ATLAS:
            for name in wanted.keys() - done:
                more = index.bundle_path(name)
                if more and more not in bundles:
                    bundles.append(more)
    if found != len(wanted):
        print(f"[WARN] gift: {found} of {len(wanted)} found")
    return total


# The result screen's small sprites in as few files as the game keeps them (#156, 2026-12-20: fewer requests per pull).
# AP digits: each mood's TMP sprite sheet whole (spriteasset_card_view_num_card_ap_<mood>, 480 x 48: digit d's glyph at
# x = 48 d, checked against its glyph table) -> skill/ap_<mood>.webp. Gift bonus: the four item rarity frames
# (icon_itemframe_item_<r>, 256 x 256) along the top and the six rank badges (ui_gacha_icon_giftbonus_<g>, 140 x 104)
# under them, 4 px of clear between every cell so a scaled sprite can't pick up its neighbour's edge -> item/gift_sheet.webp,
# 1036 x 364 (src/gacha/sheets.ts draws from these positions).
AP_GLYPH = 48
GIFT_FRAME, GIFT_GRADE, GIFT_GAP = (256, 256), (140, 104), 4


def export_ap_sheets(index: "UA.BundleIndex", out: Path) -> int:
    total = 0
    (out / "skill").mkdir(parents=True, exist_ok=True)
    for mood in (1, 2, 3):
        env = index.load_env(f"spriteasset_card_view_num_card_ap_{mood}")
        mb = next(o for o in env.objects if o.type.name == "MonoBehaviour").read_typetree()
        sheet = next(o for o in env.objects if o.type.name == "Texture2D").read().image.convert("RGBA")
        assert sheet.size == (10 * AP_GLYPH, AP_GLYPH), (mood, sheet.size)
        for ch in mb["m_SpriteCharacterTable"]:
            d = ch["m_Name"].rsplit("_", 1)[-1]
            if not d.isdigit():
                continue
            r = mb["m_SpriteGlyphTable"][ch["m_GlyphIndex"]]["m_GlyphRect"]
            assert (r["m_X"], r["m_Y"], r["m_Width"], r["m_Height"]) == (int(d) * AP_GLYPH, 0, AP_GLYPH, AP_GLYPH), (mood, d, r)
        dest = out / "skill" / f"ap_{mood}.webp"
        sheet.save(dest, "WEBP", lossless=True)
        total += dest.stat().st_size
        print(f"{dest.relative_to(out)}: {sheet.size[0]}x{sheet.size[1]}")
    return total


def export_gift_sheet(index: "UA.BundleIndex", out: Path, quality: int) -> int:
    fw, gw = GIFT_FRAME[0] + GIFT_GAP, GIFT_GRADE[0] + GIFT_GAP
    names = {f"icon_itemframe_item_{r:02d}": (fw * (r - 1), 0, GIFT_FRAME) for r in range(1, 5)}
    names |= {f"ui_gacha_icon_giftbonus_{g}": (gw * (g - 1), GIFT_FRAME[1] + GIFT_GAP, GIFT_GRADE) for g in range(1, 7)}
    sheet = Image.new("RGBA", (4 * fw - GIFT_GAP, GIFT_FRAME[1] + GIFT_GAP + GIFT_GRADE[1]))
    bundles = [GIFT_ITEM_ATLAS]
    done: set[str] = set()
    for path in bundles:
        env = UnityPy.Environment()
        env.load_file(index.read_bundle(path), name=path.name)
        for o in env.objects:
            if o.type.name != "Sprite":
                continue
            sp = o.read()
            if sp.m_Name not in names or sp.m_Name in done:
                continue
            x, y, size = names[sp.m_Name]
            img = sp.image.convert("RGBA")
            w, h = round(sp.m_Rect.width), round(sp.m_Rect.height)
            if img.size != (w, h):
                off = sp.m_RD.textureRectOffset
                full = Image.new("RGBA", (w, h))
                full.paste(img, (round(off.x), h - img.height - round(off.y)))
                img = full
            assert img.size == size, (sp.m_Name, img.size)
            sheet.paste(img, (x, y))
            done.add(sp.m_Name)
        if path == GIFT_ITEM_ATLAS:  # the rest from their own bundles, as export_gift does
            bundles += sorted({p for p in (index.bundle_path(n) for n in names.keys() - done) if p})
    assert done == set(names), sorted(set(names) - done)
    dest = out / "item" / "gift_sheet.webp"
    dest.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(dest, "WEBP", quality=quality, method=6)
    print(f"{dest.relative_to(out)}: {sheet.size[0]}x{sheet.size[1]} ({dest.stat().st_size // 1024} KB)")
    return dest.stat().st_size


SKILL_PX = 128


def export_face(index: "UA.BundleIndex", catalog: dict, out: Path, quality: int, only: list[str] | None, failed: list[str]) -> int:
    """The pull's card faces: each card's full art (image_card_full of its first card) cropped to the box the catalog
    gives (`fb`, build_gacha_catalog.py face_box), unscaled: the pull draws it at the game's resolution. The few whose art
    isn't 1728 × 1120 go to build_gacha_catalog.FACE_RECTS, which the catalog's box and the pull's fit read; when that
    table changes, rebuild the catalog and run this again. A card that fails goes to `failed`; a catalog whose boxes no
    longer match the art writes nothing and says so (the other sets still run). One card in memory at a time."""
    from build_gacha_catalog import CARD_BACK_UNITS, FACE_RECTS, FACE_TILT_DEG, face_box

    # the scene face_box assumes (its tilt and mask), as exported: a re-export that changed them would move the crop
    scene = json.loads((out / "anim" / "scene.json").read_text())
    tilt = next(n["euler"][2] for n in scene["nodes"] if n["path"].endswith("/card_open_front"))
    bw, bh, px, py, ppu = json.loads((out / "anim-art" / "anim-art.json").read_text())["image_gacha_card_back"]
    if abs(tilt - FACE_TILT_DEG) > 1e-4 or (bw / ppu, bh / ppu) != CARD_BACK_UNITS or (px, py) != (0.5, 0.5):
        print(f"[fail] face: the scene's card_open_front tilt {tilt} / card back {bw}×{bh}@{ppu} pivot ({px}, {py}) isn't what "
              "build_gacha_catalog.face_box uses: update FACE_TILT_DEG / CARD_BACK_UNITS, rebuild the catalog, then export")
        failed.append("card-face")
        return 0

    faces = [c for c in sorted((c for c in catalog["cards"].values() if c.get("fb")), key=lambda c: c["c"])
             if not only or any(o in f"card-face/{c['c']}.webp" for o in only)]
    old = json.loads(FACE_RECTS.read_text()) if FACE_RECTS.exists() else {}
    rects = dict(old) if only else {}  # a partial run keeps the rest of the table; a full one rebuilds it
    total, n, stale = 0, 0, []
    (out / "card-face").mkdir(parents=True, exist_ok=True)
    for c in faces:
        name = f"image_card_full_{c['c']}"
        try:
            sp = next((o.read() for o in index.load_env(name).objects if o.type.name == "Sprite"), None)
            if sp is None:
                raise ValueError("no Sprite in the bundle")
            if sp.m_PixelsToUnits != 100 or (round(sp.m_Pivot.x, 3), round(sp.m_Pivot.y, 3)) != (0.5, 0.5):
                raise ValueError(f"{sp.m_PixelsToUnits} px a unit, pivot {sp.m_Pivot}: not what the crop assumes")
            w, h = round(sp.m_Rect.width), round(sp.m_Rect.height)
            if (w, h) != (1728, 1120):
                rects[str(c["c"])] = [w, h]
            else:
                rects.pop(str(c["c"]), None)
            if c["fb"] != face_box(c.get("fc"), w, h):
                stale.append(c["c"])
                continue
            crop = sprite_rgba(sp).crop(tuple(c["fb"]))
            # opaque art stays RGB (no alpha plane); a padded one keeps its transparent edge
            if crop.getchannel("A").getextrema() == (255, 255):
                crop = crop.convert("RGB")
            dest = out / "card-face" / f"{c['c']}.webp"
            crop.save(dest, "WEBP", quality=quality, method=6)
            total += dest.stat().st_size
            n += 1
        except Exception as e:  # noqa: BLE001 — reported, the rest carry on (as the main loop)
            print(f"[fail] {name}: {e}")
            failed.append(name)
    if rects != old:
        FACE_RECTS.write_text(json.dumps(rects, indent=1, sort_keys=True) + "\n")
        print(f"{FACE_RECTS.name} updated: {len(rects)} face arts not 1728 × 1120")
    if stale:
        print(f"[stale] {len(stale)} faces' boxes don't match their art's size: rebuild the catalog (build_gacha_catalog.py), "
              f"then run --set face again ({' '.join(map(str, stale[:10]))})")
        failed.extend(f"card-face/{s}" for s in stale)
    print(f"{n} card faces -> card-face/ ({total / 1e6:.1f} MB)")
    return total


def export_cardview(index: "UA.BundleIndex", catalog: dict, out: Path, quality: int) -> int:
    """CardView's corner (GachaCardResultCell -> CardView.Initialize): each gacha card's skill icon (one sprite per
    bundle) and the three moods' AP digit glyphs (each sheet's m_SpriteCharacterTable names them num_card_ap_<mood>_<d>;
    glyph rects are bottom-up in the texture)."""
    total, n = 0, 0
    (out / "skill").mkdir(parents=True, exist_ok=True)
    for sk in sorted({c["sk"] for c in catalog["cards"].values() if c.get("sk")}):
        env = index.load_env(f"icon_skill_{sk:08d}")
        sp = next(o.read() for o in env.objects if o.type.name == "Sprite")
        img = sp.image.convert("RGBA").resize((SKILL_PX, SKILL_PX), Image.LANCZOS)
        dest = out / "skill" / f"{sk}.webp"
        img.save(dest, "WEBP", quality=quality, method=6)
        total += dest.stat().st_size
        n += 1
    for mood in (1, 2, 3):
        env = index.load_env(f"spriteasset_card_view_num_card_ap_{mood}")
        mb = next(o for o in env.objects if o.type.name == "MonoBehaviour").read_typetree()
        sheet = next(o for o in env.objects if o.type.name == "Texture2D").read().image.convert("RGBA")
        for ch in mb["m_SpriteCharacterTable"]:
            g = mb["m_SpriteGlyphTable"][ch["m_GlyphIndex"]]
            digit = ch["m_Name"].rsplit("_", 1)[-1]
            if not digit.isdigit():
                continue
            r = g["m_GlyphRect"]
            crop = sheet.crop((r["m_X"], sheet.height - r["m_Y"] - r["m_Height"], r["m_X"] + r["m_Width"], sheet.height - r["m_Y"]))
            dest = out / "skill" / f"ap_{mood}_{digit}.webp"
            crop.save(dest, "WEBP", lossless=True)
            total += dest.stat().st_size
            n += 1
    print(f"cardview: {n} files")
    return total


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--index", default=str(DEFAULT_INDEX))
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--set", nargs="*", dest="sets", help="just these sets")
    ap.add_argument("--only", nargs="*", help="just the outputs whose path contains one of these (e.g. a gacha id)")
    ap.add_argument("--quality", type=int, default=90, help="WebP quality (lossy)")
    args = ap.parse_args()

    catalog = json.loads(CATALOG.read_text())
    ANIM_ART.update(anim_art(Path(args.index)))
    index = UA.BundleIndex(args.index)
    out = Path(args.out)
    failed, total = [], 0
    geometry: dict[str, dict[str, list]] = {}
    # the run-time sprites' sizes, pivots and pixels per unit (anim-art/anim-art.json: {name: [w, h, px, py, ppu]})
    anim_geo: dict[str, list] = {}
    cards = json.loads(CARDS.read_text())
    if not args.sets or "cardview" in args.sets:
        total += export_cardview(index, catalog, out, args.quality)
    if not args.sets or "gift" in args.sets:
        total += export_gift(index, CATALOG.parent, out, args.quality)
    if not args.sets or "face" in args.sets:
        total += export_face(index, catalog, out, args.quality, args.only, failed)
    if not args.sets or "apsheet" in args.sets:
        total += export_ap_sheets(index, out)
    if not args.sets or "giftsheet" in args.sets:
        total += export_gift_sheet(index, out, args.quality)
    for name, items in sets(catalog, cards).items():
        if args.sets and name not in args.sets:
            continue
        for container, rel in items:
            if args.only and not any(o in rel for o in args.only):
                continue
            try:
                env = index.load_env(container)
                sprite = next((o.read() for o in env.objects if o.type.name == "Sprite"), None)
                if sprite is None:
                    # a bundle with only its Texture2D (image_gacha_pack_turn_00_1050401, the one in 215 × 19): the
                    # texture whole, at a centred pivot and 100 px per unit like its siblings
                    tex = next(o.read() for o in env.objects if o.type.name == "Texture2D")
                    sprite = _TextureAsSprite(tex)
                img = sprite_rgba(sprite)
                w, h = round(sprite.m_Rect.width), round(sprite.m_Rect.height)
                if name == "full" and img.width > FULL_WIDTH:
                    img = img.resize((FULL_WIDTH, round(img.height * FULL_WIDTH / img.width)), Image.LANCZOS)
                if name == "anim":
                    anim_geo[container] = [w, h, round(sprite.m_Pivot.x, 4), round(sprite.m_Pivot.y, 4), sprite.m_PixelsToUnits]
                if name == "pack":
                    g, k = rel.split("/")[1], rel.split("/")[2][:-5]
                    geometry.setdefault(g, {})[k] = [w, h, round(sprite.m_Pivot.x, 4), round(sprite.m_Pivot.y, 4), sprite.m_PixelsToUnits]
                dest = out / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                img.save(dest, "WEBP", quality=args.quality, method=6)
                total += dest.stat().st_size
                print(f"{container}: {img.size[0]}x{img.size[1]} -> {rel} ({dest.stat().st_size // 1024} KB)")
            except Exception as e:  # noqa: BLE001 - report and carry on with the rest
                failed.append(container)
                print(f"[FAIL] {container}: {e!r}")
    if anim_geo:
        path = out / "anim-art" / "anim-art.json"
        old = json.loads(path.read_text()) if path.exists() else {}
        old.update(anim_geo)
        path.write_text(json.dumps(dict(sorted(old.items())), separators=(",", ":")) + "\n")
    # each banner's pack geometry beside its sprites (one file each, so several exports can run at once)
    for g, geo in geometry.items():
        (out / "pack" / g / "pack.json").write_text(json.dumps(geo, separators=(",", ":")) + "\n")
    print(f"{total / 1e6:.1f} MB written to {out}")
    if failed:
        print(f"[WARN] {len(failed)} failed: {' '.join(failed[:20])}")
        sys.exit(1)


if __name__ == "__main__":
    main()
