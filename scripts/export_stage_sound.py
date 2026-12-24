#!/usr/bin/env python3
"""School Idol Stage's sound for the browser (docs/school-idol-stage.md), as Opus WebM, from the game's CRI banks.

  uv run --group data scripts/export_stage_sound.py [--songs-only]

Same banks, decoder and encoder as scripts/export_gacha_sound.py. Writes public/assets/idol-stage/sound/:
- <cue>.webm: the `se_quest_*` effects (one sheet; of its 1,044 special appeals, one a card, only the sets' cards'), and each set's song, bgm_live_<SoundId>, which its timeline plays from 0;
- sound.json: {"se": {cue: seconds}, "song": {SoundId: seconds}, "vol": {"se": x, SoundId: x}}, vol = the sheet's AcbVolume,
  which the game's CRI runtime applies and the decoder doesn't.
"""

from __future__ import annotations

import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

import cri_acb
import export_bgm as BGM
import export_voices as VO
from build_live_index import DATA
from build_stage_data import SETS, build
from card_details import ROOT
from unity_assets import BundleIndex

OUT = ROOT / "public" / "assets" / "idol-stage" / "sound"
PROBE = "se_quest_heartpop_0001"
APPEAL = re.compile(r"se_quest_spappeal_(\d{8})")


def song_cue(music: int) -> str:
    """The cue the song's timeline plays (its CriAtomClip): bgm_live_40511301@heartniq_bpm128. It has to start with the song."""
    env, _ = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl").load_closure(f"music_timeline_{music}")
    trees = {o.path_id: o.read_typetree() for o in env.objects if o.type.name == "MonoBehaviour"}
    clips = [(c, trees[c["m_Asset"]["m_PathID"]]) for t in trees.values() for c in t.get("m_Clips") or [] if "cueName" in trees.get(c["m_Asset"]["m_PathID"], {})]
    if len(clips) != 1 or clips[0][0]["m_Start"] or clips[0][0]["m_ClipIn"]:
        raise SystemExit(f"{music}: its song isn't one clip from 0")
    return clips[0][1]["cueName"]


if __name__ == "__main__":
    js = DATA / ".inspect-tmp" / "tools" / "vgmstream-wasm" / "vgmstream-cli.js"
    acbs, awbs = BGM.index_banks(DATA / "data-inspect" / "raw-cri")
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "sound.json"
    sound = json.loads(path.read_text()) if path.exists() else {"se": {}, "song": {}, "vol": {}}
    sets = {n: build(n, spec) for n, spec in SETS.items()}
    cards = {d["main"]["id"] for s in sets.values() for d in s["deck"] if d["main"]}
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
    for name, spec in SETS.items():
        sid = sets[name]["music"]["sound"]
        cue = song_cue(spec["music"])
        assert cue.split("@")[0] == f"bgm_live_{sid}", cue
        BGM.OUT_DIR = OUT
        info = BGM.export(cue, acbs, awbs, js)
        if not info:
            raise SystemExit(f"{cue}: not exported")
        shutil.move(OUT / f"{cue}.webm", OUT / f"bgm_live_{sid}.webm")
        sound["song"][str(sid)] = round(info["samples"] / info["sampleRate"], 3)
        acb = BGM.find_acb(acbs, cue)[1]
        sound["vol"][str(sid)] = round(cri_acb.acb_volume(acb), 4)
        print(cue, sound["song"][str(sid)], "s, vol", sound["vol"][str(sid)], sorted(cri_acb.categories(acb)))
    path.write_text(json.dumps(sound, indent=1, sort_keys=True) + "\n")
