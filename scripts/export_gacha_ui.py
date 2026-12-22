#!/usr/bin/env python3
"""Export the gacha screens' sprites (#156, docs/gacha.md) from the client's built-in data, for src/gacha.

They aren't in the asset bundles: the APK's data.unity3d holds the gacha scene (level4: GachaTopUI, GachaResultNewUI),
its popups (resources.assets) and their sprites (the UiGacha atlas and loose sprites). Which sprite goes where comes
from the prefab trees (.inspect-tmp/gacha156/phase0/prefab_trees, GachaTopUI_layout_full.md). Each is written at its
full sprite rect as lossless WebP, so a 9-sliced one keeps the borders the game slices it by; the borders go to
gacha/ui/ui.json ({name: [width, height, left, bottom, right, top]}) for CSS border-image.

Writes <out>/<sprite>.webp and <out>/ui.json (the bucket's gacha/ui/, docs/asset-server.md).

Usage:
  uv run python -I scripts/export_gacha_ui.py [--apk .inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk]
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
DEFAULT_OUT = DATA / "public" / "assets" / "gacha" / "ui"

GRAY = "_gray"  # a button's ButtonOff state (GachaSelectButton): the same sprite greyed
SPRITES = {
    # GachaTopUI
    "ui_gacha_main_button_base": "ガチャ詳細 / ガチャ履歴 / カード詳細 buttons (sliced)",
    "ui_gacha_main_change_base": "the time pill, price pills, points row (sliced)",
    "ui_gacha_main_change_point_base": "ポイントで引き換える button",
    "ui_gacha_main_button_gatya_base": "the header's SIsCa / ticket pills",
    "ui_gacha_main_swipe_left": "previous banner",
    "ui_gacha_main_swipe_right": "next banner",
    "ui_gacha_popup_ticket": "ticket icon",
    # GachaSelectButton: One / Ten (sphere), Limited (money card), ticket-only
    "ui_gacha_main_card_sphere_base": "One / Ten base",
    "ui_gacha_main_money_card_base": "Limited (paid only) base",
    "ui_gacha_main_money_card_icon": "One / Limited picture (ImageSd)",
    "ui_gacha_main_card_10_image": "Ten picture",
    "ui_gacha_main_money_text01": "One title",
    "ui_gacha_main_money_text02": "Ten title",
    "ui_gacha_main_money_text04": "shop title",
    "ui_gacha_main_money_text05": "",
    "ui_gacha_main_money_text06": "ticket One title",
    "ui_gacha_main_money_text07": "ticket Ten title",
    "ui_gacha_money_btn_1": "Limited title",
    "ui_gacha_main_base_white": "select-ticket info box",
    "ui_gacha_obi_gradation_h40": "select-ticket info band",
    # GachaResultNewUI
    "ui_gacha_result_bg_image": "result background",
    "ui_gacha_result_card_base": "result card frame",
    "ui_gacha_result10_continue_change_box": "result 10 continue box",
    "ui_gacha_result_10_continue_arrow": "result 10 continue arrow",
    "ui_gacha_cardinfo_kaihoupt": "解放Pt. icon",
    "ui_gacha_limitbreak_icon": "limit break icon",
    "ui_gacha_card_image_ur": "UR card frame",
    # the pull animation
    "ui_gacha_btn_skip": "Skip",
    # the banner carousel (GachaBannerCarouselView, CommonCarouselIndicator)
    "ui_common_carousel_base": "the carousel's strip (sliced)",
    "ui_common_carousel_off": "indicator dot",
    "ui_common_carousel_on": "indicator dot, the banner on screen",
    # shared
    "ui_common_btn_negative": "OK / cancel buttons (sliced)",
    "ui_common_btn_390x120_positive": "もう1回引く / confirm",
    "ui_common_new_batch": "NEW",
    "ui_common_obi_white_h40": "the result cell's 解放Pt. strip (sliced)",
    "ui_common_icon_jewel": "SIsCa",
    "ui_common_title_bg": "the scene title bar (sliced)",
    "ui_itemlist_base_blue": "an item icon's count pill (CommonItemIcon's Default label, sliced): the gift bonus",
    # the exchange popups (TPopupGachaExchangeList / Confirm / Reach, GachaExchangeListItem)
    "ui_common_popup_l": "the list popup's frame, its blue title band drawn in (sliced)",
    "ui_common_popup_m": "the confirm and reached popups' frame (sliced)",
    "ui_common_base_gray": "a popup's Body (sliced)",
    "ui_common_base_white": "a list cell's background (sliced)",
    "ui_common_obi_pink_h40": "必要引き換えPt. / 引き換え可能回数 bands (sliced)",
    "ui_common_btn_140x80_positive": "詳細 / 引き換え",
    "ui_common_btn_140x80_gray": "引き換え, not enough points (sliced)",
    "ui_common_mishoji_batch": "未所持",
    "ui_common_scroll": "the list's scroll bar handle (sliced)",
    # the pull-count prizes (GachaPrizePoints, TPopupGachaPrizeList / GachaPrizeListItem, TPopupGachaPrizeReceivedDialog)
    "ui_common_badgeicone": "プライズ's badge when a prize can be received",
    "ui_common_popup_gray_obi": "the received dialog's list band (sliced)",
    # the select-ticket exchange (the shop's セレクトチケット交換所: ExchangeSelecTicketScrollCell, CardExchangeScrollCell)
    "ui_common_btn_160x70_positive": "選択 / 詳細 / 引き換え (186 × 96)",
    # the card collection (collection.html): the Training scene's カード一覧 (TrainingCardListPanel, level37)
    "ui_sukusute_obi_title": "the title band (カード一覧)",
    "ui_sukusute_window_03_re": "the card grid's window (sliced)",
    "ui_sukusute_window_03": "the side menu's window (sliced)",
    "ui_sukusute_btn_filter": "絞り込み, a filter on",
    "ui_sukusute_btn_filter_off": "絞り込み, no filter",
    "ui_sukusute_btn_07_on": "the sort button (sliced)",
    "ui_sukusute_icon_sort_01": "ascending",
    "ui_sukusute_icon_sort_02": "descending",
    "ui_sukusute_obi_card_num": "所持数",
    "ui_sukusute_icon_frame_01_on": "the picked member's frame",
    "ui_sukusute_base_07": "全員's check box",
    "ui_sukusute_icon_check": "全員's tick",
    "ui_sukusute_line_01": "the side menu's line under 全員",
    # the close button the site's full-screen panels share (the select-ticket exchange): the profile's white disc with
    # the gradient X, 100 × 100
    "ui_profile_btn_close": "close (white disc, gradient X)",
    # the game's MENU (HeadFootCanvas: HomeMenu, CommonFooter), for the gacha page's menu
    "ui_homemenu_contentwindow_kado60": "the menu's window (sliced 80)",
    "ui_homemenu_collection": "コレクション icon (its label drawn in)",
    "ui_homemenu_shopicon": "ショップ icon (its label drawn in)",
    "ui_homemenu_soundsettingicon_mini": "SubMenu: sound settings",
    "ui_homemenu_settingicon_mini": "SubMenu: settings",
    "ui_homemenu_etcicon_mini": "SubMenu: other (a list)",
    "ui_footer_bg": "the footer bar (sliced: left/right 60, top 80)",
    "ui_footer_menubtn_line": "the MENU button's lines (an X while the menu is open)",
    "ui_footer_returnbtn": "the footer's back button",
    "ui_footer_homebtn": "the footer's home button",
    # the petal coin exchange (the shop's ペタルコイン交換所: PetalCoinExchangeItemScrollCell, PetalCoinExchangeLeftSectionCell,
    # TPopupPetalExchangeItemConfirm, TPopupPetalExchangeCostHelp)
    "ui_shop_list_obi_blue_h38": "a card's 解放Pt. band (×n, sliced)",
    "ui_common_obi_pink_h50": "単価 band (sliced)",
    "ui_shop_frame_choice": "the chosen member's frame",
    "ui_common_obi_gray_h48": "解放Pt.所持数 band (sliced)",
    "ui_common_btn_170x100_positive": "MIN / MAX",
    "ui_common_btn_100x100_white": "− / + base",
    "ui_common_btn_plus": "+",
    "ui_common_btn_minus": "−",
    "ui_profile_btn_detail": "the cost help button (?)",
    "ui_common_icon_attention": "the limit message's icon",
    "ui_sukusute_icon_onpu_white": "the cost help's 解放Pt.購入数 band icon (a white note)",
    # limit breaks (the Training scene's TrainingCardDetailPanel and TPopupTrainingLimitBreak, TrainingCardListCell's
    # LimitBreakCount sort view)
    "ui_sukusute_icon_onpu": "a limit break done (a coloured note)",
    "ui_sukusute_icon_onpu_gray": "a limit break to come (a grey note)",
    "ui_sukusute_icon_limitbreak": "the list cell's limit-break mark (sort by 解放Lv.)",
    "ui_sukusute_batch": "解放's accent mark when a break can be paid for",
    "ui_sukusute_btn_01_off": "MAX, a card at its last limit break",
    "ui_sukusute_window_01": "the limit-break popup's window (sliced)",
    "ui_sukusute_obi_02": "スキルLv上限 / スペシャルアピールLv上限 band (sliced)",
    "ui_sukusute_obi_02_ctr": "必要素材 band (sliced)",
    "ui_sukusute_arrow_04": "before → after arrow",
    "ui_sukusute_line_02": "the need-material line",
    "ui_sukusute_btn_minus_arrow": "back to the first step",
    "ui_sukusute_btn_minus": "one step less",
    "ui_sukusute_btn_plus": "one step more",
    "ui_sukusute_btn_plus_arrow": "to the last step",
    "ui_sukusute_btn_02_yellow": "キャンセル (sliced)",
    "ui_sukusute_btn_02_blue": "解放 (sliced)",
    "ui_sukusute_btn_02_off": "解放 when the Pt. don't cover it (sliced)",
    "ui_sukusute_hukidashi_red_02": "素材が不足しています balloon",
    "ui_sukusute_icon_attention": "the balloon's icon",
}
WITH_GRAY = {
    "ui_gacha_main_card_sphere_base", "ui_gacha_main_money_card_base", "ui_gacha_main_money_card_icon",
    "ui_gacha_main_card_10_image", "ui_gacha_main_money_text01", "ui_gacha_main_money_text02",
    "ui_gacha_main_money_text05", "ui_gacha_main_money_text06", "ui_gacha_main_money_text07", "ui_gacha_money_btn_1",
}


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
    wanted = set(SPRITES) | {n + GRAY for n in WITH_GRAY}
    args.out.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, list[float]] = {}
    total = 0
    for obj in env.objects:
        if obj.type.name != "Sprite" or obj.peek_name() not in wanted or obj.peek_name() in manifest:
            continue
        sprite = obj.read()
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
    # merged into the ui.json already there: other branches export their own sprites into the same folder (2026-12-21: a
    # rewrite from one SPRITES list dropped another's entries from the shared store)
    path = args.out / "ui.json"
    old = json.loads(path.read_text()) if path.exists() else {}
    path.write_text(json.dumps(dict(sorted({**old, **manifest}.items())), indent=0) + "\n")
    print(f"{len(manifest)} sprites, {total / 1e3:.0f} KB -> {args.out}")
    missing = wanted - manifest.keys()
    if missing:
        print(f"[WARN] not found: {', '.join(sorted(missing))}")


if __name__ == "__main__":
    main()
