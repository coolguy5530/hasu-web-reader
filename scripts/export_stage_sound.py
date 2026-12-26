#!/usr/bin/env python3
"""School Idol Stage's sound for the browser (docs/school-idol-stage.md), as Opus WebM, from the game's CRI banks.

  uv run --group data scripts/export_stage_sound.py [--songs-only | --no-songs | --voices-only | --result-only]

Same banks, decoder and encoder as scripts/export_gacha_sound.py. Writes public/assets/live/idol-stage/sound/:
- <cue>.webm: the `se_quest_*` effects (one sheet; of its 1,044 special appeals only the ones the cards at their last stage
  and the recorded deck use), and every song, bgm_live_<SoundId>, which its timeline plays from 0. Songs already there stay;
- vo_chara_m<member>_<when>_000<1-3>.webm: what a singer says when a section's rule starts (sectionpositive, sectionnegative), after a skill
  (skillpositive), when mental runs out (mentaldown) and on the result by stars reached (clear3, clear2, clear1, failed:
  QuestLiveResultSceneController.GetResultPlayVoiceName). A card's own lines are the card pages' (gacha/card-voice/<series>/);
- bgm_quest_result_0001.webm: the result's music (SoundDefine.GetCueBGMQuestResultNameAddress(1)), its loop in sound.json "result";
- sound.json: {"voice": {cue: seconds}, "se": {cue: seconds}, "song": {SoundId: seconds}, "result": {"seconds", "loop": [start, end]},
  "vol": {"se": x, "voice": x, "result": x, SoundId: x}}, vol = the sheet's AcbVolume,
  which the game's CRI runtime applies and the decoder doesn't.
"""

from __future__ import annotations

import json
import re
import shutil
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cri_acb
import export_bgm as BGM
import export_voices as VO
from build_live_index import DATA
from build_stage_data import CAPTURE, rows
from build_stage_data import OUT as DATA_OUT
from card_details import ROOT

OUT = ROOT / "public" / "assets" / "live" / "idol-stage" / "sound"
RESULT_WHEN = ("clear3", "clear2", "clear1", "failed")
WHEN = ("skillpositive", "sectionpositive", "sectionnegative", "mentaldown", *RESULT_WHEN)
RESULT_BGM = "bgm_quest_result_0001"
PROBE = "se_quest_heartpop_0001"
APPEAL = re.compile(r"se_quest_spappeal_(\d{8})")


def song_cue(sid: str, acbs: list[Path]) -> str:
    """The song's cue, `bgm_live_<SoundId>` and a note after an @. The timeline's own cue isn't it: BindMusicTrack (0x4373A14)
    puts this one in its place, and some timelines were left with another song's, or none."""
    cues = {m.decode() for p in acbs for m in re.findall(rb"\0(bgm_live_%s(?:@[^\0]*)?)\0" % sid.encode(), p.read_bytes())}
    if len(cues) != 1:
        raise SystemExit(f"{sid}: {cues or 'no cue'}")
    return cues.pop()


banks: tuple = ()


def start(*b) -> None:
    global banks
    banks = b


def one_song(m: dict) -> tuple[str, tuple[float, float] | str]:
    sid = m["SoundId"]
    try:
        cue = song_cue(sid, banks[0])
        with tempfile.TemporaryDirectory() as tmp:
            BGM.OUT_DIR = Path(tmp)
            info = BGM.export(cue, *banks)
            if not info:
                return sid, f"{cue}: not exported"
            shutil.move(Path(tmp) / f"{cue}.webm", OUT / f"bgm_live_{sid}.webm")
        return sid, (round(info["samples"] / info["sampleRate"], 3), round(cri_acb.acb_volume(BGM.find_acb(banks[0], cue)[1]), 4))
    except (SystemExit, Exception) as e:
        return sid, f"{m['Title']}: {e!r}"


if __name__ == "__main__":
    js = DATA / ".inspect-tmp" / "tools" / "vgmstream-wasm" / "vgmstream-cli.js"
    acbs, awbs = BGM.index_banks(DATA / "data-inspect" / "raw-cri")
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "sound.json"
    sound = json.loads(path.read_text()) if path.exists() else {"se": {}, "song": {}, "vol": {}}
    lib = json.loads((DATA_OUT / "cards.json").read_text())
    looks = {lib["skills"][c["sa"]]["look"] for c in lib["cards"] if c.get("sa")}
    looks |= {k["look"] for ts in lib["appealTokens"].values() for t in ts for key, k in lib["skills"].items() if key.startswith(f"{t['skill']}:")}
    cards = looks | {int(rows("CardDatas")[str(c)]["SpecialAppealSeriesId"]) for c in CAPTURE["deck"].values()}
    if "--songs-only" not in sys.argv:
        singers = sorted({c["chara"] for c in lib["cards"] if c["spine"]})
        kinds = RESULT_WHEN if "--result-only" in sys.argv else WHEN
        cues = {f"vo_chara_m{c:04d}_{w}_{n:04d}" for c in singers for w in kinds for n in (1, 2, 3)}
        sheets = VO.sheet_index(acbs, cues)
        sound.setdefault("voice", {})
        # only the lines sound.json doesn't list yet (it lists what's in the bucket; a worktree has none of the files): an
        # unchanged line re-encoded would be uploaded again for nothing
        wanted = cues - set(sound["voice"])
        for sheet in sorted({sheets[c] for c in wanted if c in sheets}):
            with tempfile.TemporaryDirectory() as tmp:
                for wav in VO.decode_sheet(sheet, awbs, js, Path(tmp)):
                    if wav.stem in wanted:
                        sound["voice"][wav.stem] = VO.encode(wav, OUT / f"{wav.stem}.webm", "64k")
            sound["vol"]["voice"] = round(cri_acb.acb_volume(sheet.read_bytes()), 4)
        path.write_text(json.dumps(sound, indent=1, sort_keys=True) + "\n")
        print(len(wanted), "lines exported;", len(cues & set(sound["voice"])), "of", len(cues), "listed, vol", sound["vol"].get("voice"),
              "missing", sorted(cues - set(sound["voice"]))[:20])
    if "--songs-only" not in sys.argv and "--voices-only" not in sys.argv and ("result" not in sound or "--result-only" in sys.argv):
        BGM.OUT_DIR = OUT
        info = BGM.export(RESULT_BGM, acbs, awbs, js)
        if not info:
            raise SystemExit(f"{RESULT_BGM}: not exported")
        rate = info["sampleRate"]
        sound["result"] = {"seconds": round(info["samples"] / rate, 3)}
        if info["loopStart"] is not None:
            sound["result"]["loop"] = [round(info["loopStart"] / rate, 4), round(info["loopEnd"] / rate, 4)]
        sound["vol"]["result"] = round(cri_acb.acb_volume(BGM.find_acb(acbs, RESULT_BGM)[1]), 4)
        path.write_text(json.dumps(sound, indent=1, sort_keys=True) + "\n")
        print(RESULT_BGM, sound["result"], "vol", sound["vol"]["result"])
    if "--voices-only" in sys.argv or "--result-only" in sys.argv:
        sys.exit()
    if "--songs-only" not in sys.argv:
        sound["se"] = {}
        sheet = VO.sheet_index(acbs, {PROBE})[PROBE]
        with tempfile.TemporaryDirectory() as tmp:
            for wav in VO.decode_sheet(sheet, awbs, js, Path(tmp)):
                appeal = APPEAL.match(wav.stem)
                if wav.stem.startswith("se_quest_") and not (appeal and int(appeal[1]) not in cards):
                    sound["se"][wav.stem] = VO.encode(wav, OUT / f"{wav.stem}.webm", "160k")
        sound["vol"]["se"] = round(cri_acb.acb_volume(sheet.read_bytes()), 4)
        path.write_text(json.dumps(sound, indent=1, sort_keys=True) + "\n")
        print(sound["se"], "vol", sound["vol"]["se"], sorted(cri_acb.categories(sheet.read_bytes())))
    if "--no-songs" not in sys.argv:
        songs = [m for m in rows("Musics").values() if not (OUT / f"bgm_live_{m['SoundId']}.webm").exists() or m["SoundId"] not in sound["song"]]
        with ProcessPoolExecutor(4, initializer=start, initargs=(acbs, awbs, js)) as pool:
            for n, (sid, out) in enumerate(pool.map(one_song, songs)):
                if isinstance(out, str):
                    print(sid, out)
                    continue
                sound["song"][sid], sound["vol"][sid] = out
                if n % 10 == 0:
                    path.write_text(json.dumps(sound, indent=1, sort_keys=True) + "\n")
                    print(n, "of", len(songs), flush=True)
    path.write_text(json.dumps(sound, indent=1, sort_keys=True) + "\n")
