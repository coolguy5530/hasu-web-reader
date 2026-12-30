#!/usr/bin/env python3
"""School Idol Stage's Dream Live series pages for the browser (docs/school-idol-stage.md, "The page's look"): what the game's Dream Live
stage select drew (SelectLiveSceneController.PrepareDreamLiveStageSelect → DreamLiveStageSelectPanel.Setup 0x4B87F70).

  uv run --group data --with TypeTreeGeneratorAPI scripts/export_stage_dream.py [--work DIR]

The panel is level32's DreamLiveStageSelectPanel, on BG_DreamLive (its picture top_background_<4:D9>, SelectLiveSceneController.SetBackGround
0x3FC069C), which the BGs' center_to_left clip brings to the screen (BGs x 4002: the panel's middle is 94 left of the screen's). On it the
title (top_dream_title_logo, GameDefine.GetTopDreamTitleLogoAddress) and, under its Card, a page for each DreamLiveSeriesList record
(dream_member_<ImageId:D4>, DreamLiveSeriesListMaster.GetDreamMemberAddress): a UI prefab with a child named for each member, whose Image
becomes that member's card (DreamLiveStageSelectMemberCell.Initialize 0x4B8640C: image_card_get_<series:D8>_<LimitBreakTimes:D1> once got,
else image_card_noget_<series:D8>). The screen is the canvas's 1080 × 1920 (CanvasScaler).

Writes public/assets/live/idol-stage/dream/ (STAGE_DREAM_OUT writes elsewhere):
- page_<ImageId>.webp: the screen with everything but the cards, drawn here from the prefabs' RectTransforms (simple and sliced Images
  only; anything else stops the export), 810 wide (lossy). A page that scrolls (1003's ScrollRect) is drawn its whole height, the parts
  outside the scroll view (its background gradient, the same all the way down) stretched over it.
- card_get_<series>_<0-4>.webp, card_noget_<series>.webp: the cards, as they are (lossy).
- banner_<ImageId>.webp: the series select's buttons (dream_series_banner_<ImageId:D4>, TPopupDreamLiveSeasonList's cells); and the
  series button's parts from level32's RightTitlePanels (ui_sukusute_obi_title_re, ui_sukusute_btn_01_on), lossless.
- dream.json {"w": 1080, "series": [{"id", "h", "members": {"<DreamQuestSeries Id>": [x, y, w, h]}}]}: each page's height and where each
  member's card sits on it, from its top left; the series in DreamLiveSeriesList order (DisplayPosition, then record order: the game
  opens the last, Setup's OrderBy(DisplayPosition).Last()).
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops

from card_details import ROOT, table
from glb_webp_textures import save_webp

OUT = Path(os.environ["STAGE_DREAM_OUT"]) if "STAGE_DREAM_OUT" in os.environ else ROOT / "public" / "assets" / "live" / "idol-stage" / "dream"
SCREEN = (1080, 1920)
WIDTH = 810
# the BGs' x at the end of center_to_left (Seamless_BG), which shows BG_DreamLive
BGS_X = 4002.0
# what level32 gives the series button
BUTTON = ["ui_sukusute_obi_title_re", "ui_sukusute_btn_01_on"]


def rect(nodes: list[dict], i: int, parent: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    """A RectTransform's rect (left, bottom, width, height; y up) in its parent's, as Unity places it"""
    amx, amy, axx, axy, px, py, w, h, pvx, pvy = nodes[i]["r"]
    l, b, pw, ph = parent
    lo = (l + pw * amx, b + ph * amy)
    hi = (l + pw * axx, b + ph * axy)
    size = (hi[0] - lo[0] + w, hi[1] - lo[1] + h)
    pivot = (lo[0] + (hi[0] - lo[0]) * pvx + px, lo[1] + (hi[1] - lo[1]) * pvy + py)
    return (pivot[0] - size[0] * pvx, pivot[1] - size[1] * pvy, size[0], size[1])


def plain(n: dict) -> None:
    """Stop on what this drawing doesn't do"""
    if n.get("q", [0, 0, 0, 1])[:3] != [0, 0, 0] or n.get("s", [1, 1, 1])[:2] != [1, 1]:
        raise SystemExit(f"{n['n']}: turned or scaled")
    if extra := set(n) - {"n", "p", "off", "t", "s", "q", "r", "l", "img", "sc", "clip"}:
        raise SystemExit(f"{n['n']}: has {sorted(extra)}")
    # (a RectMask2D clips its children: only a scroll view's, which this drawing unrolls, and only on a node that draws nothing)
    if n.get("clip") and n.get("img"):
        raise SystemExit(f"{n['n']}: clips and draws")


def sliced(im: Image.Image, border: list[float], unit: float, size: tuple[int, int]) -> Image.Image:
    """A sliced Image: its corners kept, its edges and middle stretched (Unity's 9-slice; border [l, b, r, t] in the picture's pixels,
    drawn `unit` canvas units a pixel: the canvas's 100 / the sprite's pixels per unit / the Image's multiplier)"""
    l, b, r, t = (round(v) for v in border)
    L, B, R, T = (round(v * unit) for v in border)
    W, H = size
    out = Image.new("RGBA", size)
    xs = [(0, l, 0, L), (l, im.width - r, L, W - R), (im.width - r, im.width, W - R, W)]
    ys = [(0, t, 0, T), (t, im.height - b, T, H - B), (im.height - b, im.height, H - B, H)]
    for sx0, sx1, dx0, dx1 in xs:
        for sy0, sy1, dy0, dy1 in ys:
            if sx1 > sx0 and sy1 > sy0 and dx1 > dx0 and dy1 > dy0:
                out.alpha_composite(im.crop((sx0, sy0, sx1, sy1)).resize((dx1 - dx0, dy1 - dy0), Image.LANCZOS), (dx0, dy0))
    return out


def sprites_of(j: dict, folder: Path, name: str) -> dict[str, Image.Image]:
    """An export's sprites, each whole (a packed one padded back to its rect)"""
    pages = [Image.open(folder / f"{name}-{i}.webp").convert("RGBA") for i in range(len(j["pages"]))]
    out = {}
    for k, s in j["sprites"].items():
        x, y, w, h = s["xy"]
        fw, fh = (round(v) for v in s["full"])
        ox, oy = (round(v) for v in s.get("off", (0, 0)))
        im = Image.new("RGBA", (fw, fh))
        im.alpha_composite(pages[s.get("pg", 0)].crop((x, y, x + w, y + h)), (ox, fh - oy - h))
        out[k] = im
    return out


class Canvas:
    """The screen, drawn into: x and y (up) from its middle, as the panel's rects come; grown down for a page that scrolls"""

    def __init__(self):
        # each picture, where it goes, and the page's node it's from (None: the panel's)
        self.layers: list[tuple[Image.Image, tuple[float, float, float, float], int | None]] = []

    def draw(self, im: Image.Image, r: tuple[float, float, float, float], node: int | None = None, colour=(1, 1, 1, 1)) -> None:
        if list(colour) != [1, 1, 1, 1]:
            raise SystemExit(f"tinted picture {colour}")
        self.layers.append((im, r, node))

    def render(self, height: int) -> Image.Image:
        out = Image.new("RGBA", (SCREEN[0], height), (0, 0, 0, 255))
        for im, (l, b, w, h), _ in self.layers:
            x, y = round(SCREEN[0] / 2 + l), round(SCREEN[1] / 2 - (b + h))
            W, H = round(w), round(h)
            layer = Image.new("RGBA", out.size)
            layer.paste(im if im.size == (W, H) else im.resize((W, H), Image.LANCZOS), (x, y))
            out.alpha_composite(layer)
        return out


def main() -> None:
    from export_stage_cards import sprite, whole
    from export_stage_maps import BundleScene

    args = sys.argv[1:]
    work = Path(args[args.index("--work") + 1]) if "--work" in args else Path(tempfile.mkdtemp(prefix="stage-dream-"))
    work.mkdir(parents=True, exist_ok=True)
    os.environ["STAGE_UI_OUT"] = str(work)
    import export_stage_scene

    export_stage_scene.PAGE = 4096  # (1003's page is one 882 × 2048 picture)
    import export_stage_ui as ui  # (reads STAGE_UI_OUT as it loads)

    if not (work / "level32.json").exists():
        ui.Exporter("level32").run("level32")
    lv = json.loads((work / "level32.json").read_text())
    N = lv["nodes"]
    at = {n["n"]: i for i, n in enumerate(N)}
    level_sprites = sprites_of(lv, work, "level32")
    OUT.mkdir(parents=True, exist_ok=True)
    for k in BUTTON:
        save_webp(level_sprites[k], OUT / f"{k}.webp")

    # the panel on its background, the screen's middle at (0, 0)
    bg_i = at["BG_DreamLive"]
    bg = (BGS_X + N[bg_i]["r"][4] - N[bg_i]["r"][6] / 2, N[bg_i]["r"][5] - N[bg_i]["r"][7] / 2, N[bg_i]["r"][6], N[bg_i]["r"][7])
    panel_i = at["DreamLiveStageSelectPanel"]
    panel = rect(N, panel_i, bg)
    # (the panel's own Title and Card: other panels have theirs)
    title_i, card_i = (next(i for i, n in enumerate(N) if n.get("p") == panel_i and n["n"] == k) for k in ("Title", "Card"))
    title = rect(N, title_i, panel)
    card = rect(N, card_i, panel)
    for i in (bg_i, panel_i, title_i, card_i):
        plain(N[i])
    background = whole(sprite("top_background_000000004").read()).convert("RGBA")
    logo = whole(sprite("top_dream_title_logo").read()).convert("RGBA")

    series = sorted(table("DreamLiveSeriesList"), key=lambda r: int(r["DisplayPosition"]))
    quests = table("DreamQuestSeries")
    index = {"w": SCREEN[0], "series": []}
    for s in series:
        image = int(s["ImageId"])
        name = f"dream_member_{image:04d}"
        if not (work / f"{name}.json").exists():
            ui.Scene = BundleScene
            ui.Exporter(name).run(name)
        j = json.loads((work / f"{name}.json").read_text())
        pics = sprites_of(j, work, name)
        nodes = j["nodes"]
        canvas = Canvas()
        canvas.draw(background, bg)
        canvas.draw(logo, title)
        rects: dict[int, tuple] = {}
        members: dict[str, tuple] = {}
        active = set()
        for i, n in enumerate(nodes):
            plain(n)
            rects[i] = rect(nodes, i, card if n["p"] < 0 else rects[n["p"]])
            if n.get("off") or any(nodes[k].get("off") for k in ancestors(nodes, i)):
                continue
            active.add(i)
            if n["n"].isdigit():
                members[n["n"]] = rects[i]
                continue
            img = n.get("img")
            # (a disabled Image isn't drawn; an enabled one without a picture is drawn white, which this doesn't do)
            if not img or img.get("off"):
                continue
            if not img.get("sp"):
                raise SystemExit(f"{name} {n['n']}: an Image without a picture")
            pic = pics[img["sp"]]
            l, b, w, h = rects[i]
            if img["ty"] == 1 and not img.get("nc"):
                sp = j["sprites"][img["sp"]]
                pic = sliced(pic, sp["b"], 100 / sp.get("ppu", 100) / img.get("ppu", 1), (round(w), round(h)))
            elif img["ty"] != 0 or img.get("pa"):
                raise SystemExit(f"{name} {n['n']}: Image type {img['ty']}{' without its middle' if img.get('nc') else ''}{' keeping its aspect' if img.get('pa') else ''}")
            canvas.draw(pic, rects[i], i, img.get("c", (1, 1, 1, 1)))
        height = SCREEN[1]
        # a page that scrolls (a ScrollRect) is drawn its whole height: what's outside its content stays put in the game, so it's
        # stretched down the page, which only a backdrop (over the whole screen) the same all the way down allows (1003's gradient)
        for sc in j["scripts"]:
            if sc["cls"] == "ScrollRect" and sc["n"] in active:
                content = sc["f"]["m_Content"]["n"]
                inside = {k for k in active if k == content or content in ancestors(nodes, k)}
                height = max(height, round(SCREEN[1] / 2 - min(rects[k][1] for k in inside)))
                for k, (im, r, node) in enumerate(canvas.layers):
                    if node is not None and node not in inside:
                        if not (r[0] <= -SCREEN[0] / 2 and r[0] + r[2] >= SCREEN[0] / 2 and r[1] <= -SCREEN[1] / 2 and r[1] + r[3] >= SCREEN[1] / 2):
                            raise SystemExit(f"{name} {nodes[node]['n']}: stays put while the page scrolls, and isn't a backdrop")
                        src = pics[nodes[node]["img"]["sp"]]
                        rows = [src.crop((0, y, src.width, y + 1)) for y in range(src.height)]
                        if any(max(hi for _, hi in ImageChops.difference(r, rows[0]).getextrema()) > 8 for r in rows):  # (within its compression's noise)
                            raise SystemExit(f"{name} {nodes[node]['n']}: stays put while the page scrolls, and isn't the same all the way down")
                        canvas.layers[k] = (im, (r[0], SCREEN[1] / 2 - height, r[2], height), node)
        page = canvas.render(height)
        page.convert("RGB").resize((WIDTH, round(height * WIDTH / SCREEN[0])), Image.LANCZOS).save(OUT / f"page_{image}.webp", "WEBP", quality=82, method=6)
        mine = {q["CharactersId"]: q["Id"] for q in quests if q["DreamLiveSeriesListId"] == s["Id"]}
        if set(mine) != set(members):
            raise SystemExit(f"{name}: members {sorted(members)}, series {sorted(mine)}")
        index["series"].append({"id": image, "h": height, "members": {
            mine[c]: [round(SCREEN[0] / 2 + l, 1), round(SCREEN[1] / 2 - (b + h), 1), round(w, 1), round(h, 1)] for c, (l, b, w, h) in members.items()}})
        save_webp(whole(sprite(f"dream_series_banner_{image:04d}").read()).convert("RGBA"), OUT / f"banner_{image}.webp")
        for q in mine.values():
            cards = [(f"image_card_noget_{int(q):08d}", f"card_noget_{q}")] + [(f"image_card_get_{int(q):08d}_{k}", f"card_get_{q}_{k}") for k in range(5)]
            for src, dst in cards:
                whole(sprite(src).read()).convert("RGBA").save(OUT / f"{dst}.webp", "WEBP", quality=85, method=6)
        print(f"{name}: {len(members)} members, {SCREEN[0]} x {height}, {(OUT / f'page_{image}.webp').stat().st_size // 1024} KB")
    (OUT / "dream.json").write_text(json.dumps(index, separators=(",", ":")))


def ancestors(nodes: list[dict], i: int) -> list[int]:
    out = []
    while nodes[i]["p"] >= 0:
        i = nodes[i]["p"]
        out.append(i)
    return out


if __name__ == "__main__":
    sys.exit(main())
