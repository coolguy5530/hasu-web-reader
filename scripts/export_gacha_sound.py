#!/usr/bin/env python3
"""Export the gacha's sound from the game's CRI banks as Opus WebM (#156, docs/gacha.md).

Same banks and decoder as scripts/export_voices.py / export_bgm.py (extracted by scripts/extract_cri_banks.py,
decoded by vgmstream's wasm build). What GetCardAnimationSceneController.InitializeGachaAnimation preloads and the
gacha scene plays:
  - se:    the `se_gacha_*` cues (one sheet: start_0001..0003, turn, rget, srget, rareeffect, urturn, urstart, urget)
           -> gacha/sound/<cue>.webm (64 kbps)
  - bgm:   bgm_gacha_home_0001 (the top screen), bgm_gacha_start_0001 (the animation), bgm_gacha_result_0001,
           the banners' own animation BGMs (GachaStartBgm: bgm_gacha_start_<id:D7>, whose cues carry an
           @suffix), the card gallery's movie BGM that no pull uses (bgm_collection_gacha_10000001, the DR
           cards'), and the home screen's (bgm_home_<id:D7>, the select-ticket exchange's, as the shop plays
           them), with their loop points -> gacha/sound/<id>.webm (export_bgm's encoder)
  - voice: each card series' `vo_card_<series>_gacha_0001` (Start) and `_0002` (Get), one sheet per series
           -> gacha/voice/<series>_<1|2>.webm (mono, 96 kbps)
and gacha/sound.json: the SEs' and voices' durations (the cut-in ends when the start voice does, so the player needs
them before the file arrives, and with the sound off), the BGM loops in seconds and their sheets' AcbVolume (`vol`), and
how far each card's voices duck the BGM (`duck`, from the cues' categories: scripts/cri_acb.py).

Usage:
  uv run scripts/export_gacha_sound.py                    # everything
  uv run scripts/export_gacha_sound.py --sets voice --series 1021501 1032501 [--force]
"""

from __future__ import annotations

import argparse
import json
import mmap
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_bgm as BGM  # noqa: E402  (bank lookup and the vgmstream driver)
import export_voices as VO  # noqa: E402  (sheet index, sheet decoding, the Opus encoder)
import cri_acb  # noqa: E402  (what the cue sheets set that vgmstream doesn't apply)

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "assets" / "gacha"
SOUND_JSON = OUT / "sound.json"
INDEX = ROOT / "public" / "data" / "gacha_index.json"
SE_PROBE = "se_gacha_start_0001"
VOICE_KBPS = "96k"
BGMS = ["bgm_gacha_home_0001", "bgm_gacha_start_0001", "bgm_gacha_result_0001"]


def banner_bgms() -> list[str]:
    """The pull BGMs banners set (GachaStartBgm -> bgm_gacha_start_<id:D7>, GachaSeriesRecord.GetCueBGMGachaStartNameAddress)."""
    banners = json.loads(INDEX.read_text(encoding="utf-8"))["banners"]
    return sorted({f"bgm_gacha_start_{b['startBgm']:07d}" for b in banners if b.get("startBgm")})


def collection_bgms() -> list[str]:
    """The card gallery's movie BGMs (StyleMovies.OverrideBgm -> bgm_collection_gacha_<id:D8>,
    StyleMoviesRecord.GetCueOverrideBGMNameAddress) that no pull BGM already covers: an id with a bgm_gacha_start file
    has the same audio in both banks (docs/card-viewer.md, "Get movie BGM"), so only the DR cards' 10000001 is left."""
    from card_details import table

    starts = {int(b.rsplit("_", 1)[1]) for b in banner_bgms()} | {1}
    ids = {int(r["OverrideBgm"]) for r in table("StyleMovies")} - {0}
    return sorted(f"bgm_collection_gacha_{i:08d}" for i in ids - starts)


def home_bgms() -> list[str]:
    """The home screen's BGMs (homebgms: the daytime and nighttime cue of each period, bgm_home_<id:D7>), which the
    select-ticket exchange plays as the game's shop does (BgmPlayManager.PlayHome; the catalog's `homeBgm`)."""
    rows = json.loads(INDEX.read_text(encoding="utf-8")).get("homeBgm", [])
    return sorted({f"bgm_home_{i:07d}" for r in rows for i in r[2:4]})


def cue_names(acbs: list[Path], bgms: list[str]) -> dict[str, str]:
    """The cue each of `bgms` plays, in one pass over the banks: itself, or the one named `<bgm>@<suffix>` (the
    banners' sheets name theirs bgm_gacha_start_1040051@graduation_0001; SoundManager.SetCueNameDictionary maps the
    name before the @ to it). Exits if a name has more than one @ variant, which the game's dictionary couldn't tell
    apart either."""
    pattern = re.compile(rb"\0(" + b"|".join(re.escape(b.encode()) for b in bgms) + rb")(@[^\0]*)?\0")
    found: dict[str, set[str]] = {b: set() for b in bgms}
    for p in acbs:
        with open(p, "rb") as fh, mmap.mmap(fh.fileno(), 0, access=mmap.ACCESS_READ) as mm:
            for m in pattern.finditer(mm):
                found[m[1].decode()].add(m[0][1:-1].decode())
    names = {}
    for bgm, cues in found.items():
        variants = cues - {bgm}
        if len(variants) > 1 and bgm not in cues:
            sys.exit(f"{bgm}: several cues answer to it: {sorted(variants)}")
        names[bgm] = bgm if bgm in cues or not variants else variants.pop()
    return names


def voice_sheet(series: str) -> str:
    # one ACB per series holds both cues; its string table names them, which is what sheet_index finds
    return f"vo_card_{series}_gacha_0001"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sets", nargs="*", default=["se", "bgm", "voice"], choices=["se", "bgm", "voice"])
    ap.add_argument("--series", nargs="*", help="voices of these card series only (default: every gacha card)")
    ap.add_argument("--force", action="store_true", help="re-encode files that already exist")
    ap.add_argument("--banks", type=Path, default=BGM.DEFAULT_BANKS)
    ap.add_argument("--vgmstream", type=Path, default=BGM.DEFAULT_VGMSTREAM)
    args = ap.parse_args()

    sound = json.loads(SOUND_JSON.read_text(encoding="utf-8")) if SOUND_JSON.exists() else {}
    sound.setdefault("se", {})
    sound.setdefault("bgm", {})
    sound.setdefault("voice", {})
    save = lambda: SOUND_JSON.write_text(json.dumps(sound, indent=1, sort_keys=True), encoding="utf-8")  # noqa: E731
    OUT.mkdir(parents=True, exist_ok=True)
    acbs, awbs = BGM.index_banks(args.banks)
    print(f"{len(acbs)} ACB, {len(awbs)} AWB banks in {args.banks}")
    series = args.series or sorted(json.loads(INDEX.read_text(encoding="utf-8"))["cards"])
    wanted = ({SE_PROBE} if "se" in args.sets else set()) | ({voice_sheet(s) for s in series} if "voice" in args.sets else set())
    sheets = VO.sheet_index(acbs, wanted) if wanted else {}
    failed: list[str] = []

    if "se" in args.sets:
        if SE_PROBE not in sheets:
            print(f"[fail] no ACB holds {SE_PROBE}")
            failed.append("se")
        else:
            with tempfile.TemporaryDirectory() as tmp:
                for wav in VO.decode_sheet(sheets[SE_PROBE], awbs, args.vgmstream, Path(tmp)):
                    if not wav.stem.startswith("se_gacha_"):
                        continue
                    dest = OUT / "sound" / f"{wav.stem}.webm"
                    if dest.exists() and wav.stem in sound["se"] and not args.force:
                        continue
                    # 160 kbps: at 64 the Opus encode chopped the stereo side channel above 5 kHz into on/off blocks
                    # (a stuttering "missing samples" sound, 2026-12-19); at 160 the image is within 1 dB of the HCA's
                    sound["se"][wav.stem] = VO.encode(wav, dest, "160k")
                    print(f"{wav.stem}: {sound['se'][wav.stem]} s")
            save()

    if "bgm" in args.sets:
        bgms = BGMS + banner_bgms() + collection_bgms() + home_bgms()
        cues = cue_names(acbs, bgms)
        for bgm in bgms:
            dest = OUT / "sound" / f"{bgm}.webm"
            if dest.exists() and bgm in sound["bgm"] and not args.force:
                continue
            # export_bgm writes public/assets/bgm/<id>.webm; the gacha keeps its own copy beside its SEs
            info = BGM.export(bgm, acbs, awbs, args.vgmstream, cues[bgm])
            if not info:
                failed.append(bgm)
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(BGM.OUT_DIR / f"{bgm}.webm", dest)
            rate = info["sampleRate"]
            sound["bgm"][bgm] = {
                "duration": round(info["samples"] / rate, 3),
                "loop": [round(info["loopStart"] / rate, 4), round(info["loopEnd"] / rate, 4)] if info["loopStart"] is not None else None,
            }
            save()
        # the sheet's AcbVolume, which the game's CRI runtime applies and vgmstream doesn't (0.25 on the gacha's three,
        # 0.28 on bgm_gacha_start_10500501)
        for bgm in bgms:
            hit = BGM.find_acb(acbs, cues[bgm])
            if hit and bgm in sound["bgm"]:
                sound["bgm"][bgm]["vol"] = round(cri_acb.acb_volume(hit[1]), 4)
        save()

    if "voice" in args.sets:
        sound.setdefault("duck", {})
        for s in series:
            dests = [OUT / "voice" / f"{s}_{k}.webm" for k in (1, 2)]
            sheet = voice_sheet(s)
            # how far the BGM ducks under this card's voices: the ACF's ReactTable ducks BGM_common to ×0.7 under a
            # VO_system voice (BGM_system_ducking_01) and ×0.6 under VO_adv; VO_other and none don't duck
            if sheet in sheets:
                cats = cri_acb.categories(sheets[sheet].read_bytes())
                duck = 0.7 if "VO_system" in cats else 0.6 if "VO_adv" in cats else 1.0
                if duck < 1:
                    sound["duck"][s] = duck
                else:
                    sound["duck"].pop(s, None)
            if all(d.exists() for d in dests) and s in sound["voice"] and not args.force:
                continue
            if sheet not in sheets:
                print(f"[skip] {s}: no voice bank among the banks")
                continue
            with tempfile.TemporaryDirectory() as tmp:
                try:
                    wavs = {w.stem: w for w in VO.decode_sheet(sheets[sheet], awbs, args.vgmstream, Path(tmp))}
                    # 96 kb/s mono (2026-12-19, the user's pick: 22.6 dB SNR against the HCA decode, 12.6 above 5 kHz; 48
                    # kept 16.1 / 7.5)
                    durs = [VO.encode(wavs[f"vo_card_{s}_gacha_000{k}"], dests[k - 1], VOICE_KBPS) for k in (1, 2)]
                except (KeyError, subprocess.CalledProcessError) as e:
                    print(f"[fail] {s}: {e!r}")
                    failed.append(s)
                    continue
            sound["voice"][s] = durs
            print(f"{s}: {durs}")
            save()
        save()  # the duck levels of cards whose files were already there

    print(f"wrote {SOUND_JSON.relative_to(ROOT)}: {len(sound['se'])} SE, {len(sound['bgm'])} BGM, {len(sound['voice'])} voices")
    if failed:
        print(f"[WARN] not exported: {' '.join(failed)}")
        sys.exit(1)


if __name__ == "__main__":
    main()
