#!/usr/bin/env python3
"""The sound effects story motions play (claps, footsteps), and [SE環境設定]'s footstep swaps, from the raw game data.

A motion's clips carry Unity animation events calling `MotionEventDispatcher.Dispatch(string)` (5.1.0 RVA 0x4981294):
the string is split on `#`; a key with a callback (`100`, `200`: loop and out ends) runs it, and `PlaySe$<args>` /
`StopSe$<args>` go to the callbacks CharaShowCommand registers (SetupPlaySEEvent, 0x41366BC). The play one
(`<SetupPlaySEEvent>b__0`, 0x4136A3C) splits the args on `:`, swaps the cue through
StorySoundManager.SeEnvironmentDictionary ([SE環境設定]) and, if the cue sheet has it (SoundManager.IsExistCue), calls
MotionEventDispatcher.PlaySe (0x4980E14): `cue[:stop[:fade]]`, stop = the second value isn't "0" (default "0"), fade =
float of the third (default "0"). 515 events in 45 of the story's 2,539 motions, all PlaySe (no StopSe).

[SE環境設定 <group> <cue>] (SeEnvCommand.DoExecute 0x413FB54 -> StorySoundManager.SetSeEnvironment 0x4166694) looks
`<group>` up in the `story_seenvironment` asset (GameDefine.GetAdvSettingFileAddress), `<cue>` in that group, and maps
the group's SeName to the cue's CueName; a name that isn't there changes nothing.

PlaySe plays the cue with SoundManager.Play(SE, cue, 1), a CRI cue of the "adv" sheet, which isn't one wave: these are
sequences of 1-5 tracks, one wave each, with commands for level and pitch. What they do was measured by playing each
cue through the game's own CRI runtime (scripts/capture_cri_cues.py, 24 plays per cue, 2026-12-20):
  - sequence type 4 picks one track per play at random, never the one before ("random no repeat"; 0 repeats in 24
    plays of each 3-5 track cue, the 2-track stomp alternating); type 0 (polyphonic) plays its one track;
  - sequence command 0x57 is the cue's volume x 0.01 (70 -> -3.10 dB, 45 -> -6.94, 60 -> -4.45, 80 -> -1.94 measured);
  - 0x05 is a pitch offset in cents (boat +50, cloth +100), 0x08 a random pitch within +-that many cents (25: plays
    from -25 to +24 cents);
  - 0x5A (80, the footsteps) and the synths' 0x79 (50) changed neither level nor pitch.
So each wave is exported on its own and the cue's parameters go with the events. The scripts' [SE再生] plays the same
cues (StorySoundManager.PlaySe -> SoundManager.Play(SE, cue, volume)), so its cues are listed too where they aren't one
wave at its own level (18 of the 173 it uses, 2026-12-20; #331).

Writes:
  public/assets/3d/metadata/motion_se.json   {motions: motion id -> clip name -> {length, events: [[time, cue, stop,
                                             fadeSec]]}, cues: cue -> {waves, volume, pitchCents, pitchRandomCents}}
                                             (the motions' cues, and the [SE再生] ones that aren't plain)
                                             (event times in the Unity clip's seconds; `length` is the clip's, to map
                                             them onto the GLB's clip; src/engine/motionSe.ts)
  public/assets/sound/effects/<cue>.webm     a one-wave cue, or <cue>-<n>.webm per track of a longer one
  data_cache/story_seenvironment.json        group -> {seName, cues: {name: cueName}} (build_scenarios.py)

Usage: uv run scripts/export_motion_se.py [--force]
"""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_bgm as BGM  # noqa: E402
import export_motions as EM  # noqa: E402
import export_voices as EV  # noqa: E402
import unity_assets as UA  # noqa: E402
from export_bus_snapshots import MAIN, parse_utf  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "assets" / "3d" / "metadata" / "motion_se.json"
SE_ENV_OUT = ROOT / "data_cache" / "story_seenvironment.json"
SE_ENV_ASSET = "story_seenvironment"
SE_DIR = ROOT / "public" / "assets" / "sound" / "effects"
STORE_SE_DIR = MAIN / "public" / "assets" / "sound" / "effects"  # the shared local store (CLAUDE.md, "Workflow")

SEQ_POLYPHONIC, SEQ_RANDOM_NO_REPEAT = 0, 4
LOOP_MIN_SEC = 3.0  # build_scenarios.py's MIN_LOOP_SE_SEC: an ambience [SE再生] this long loops (a bed)
CMD_NOTE_ON, CMD_VOLUME, CMD_PITCH, CMD_PITCH_RANDOM = 2000, 0x57, 0x05, 0x08


def get_value(values: list[str], i: int, default: str = "0") -> str:
    """MotionEventDispatcher.GetValue (0x4981084)."""
    return values[i] if i < len(values) else default


def parse_play_se(data: str) -> list[tuple[str, bool, float]]:
    """The PlaySe calls one event string makes: (cue, stop on a motion change, its fade-out seconds)."""
    calls = []
    for key in data.split("#"):
        name, _, args = key.partition("$")
        if name == "StopSe":
            raise ValueError(f"StopSe isn't handled (none in 5.1.0's story motions): {data}")
        if name != "PlaySe" or not args:  # GetEventParamArray: no `$` -> no args, nothing plays
            continue
        values = args.split(":")
        calls.append((get_value(values, 0, ""), get_value(values, 1) != "0", float(get_value(values, 2))))
    return calls


def se_acb() -> Path:
    """The "adv" SE cue sheet (every se_adv_* cue)."""
    acbs, _ = BGM.index_banks(BGM.DEFAULT_BANKS)
    return EV.sheet_index(acbs, {EV.SE_SHEET_PROBE})[EV.SE_SHEET_PROBE]


def commands(b: bytes):
    """An ACB command list: (code, operand bytes)."""
    i = 0
    while i + 3 <= len(b):
        code, size = struct.unpack(">HB", b[i : i + 3])
        yield code, b[i + 3 : i + 3 + size]
        i += 3 + size


def read_cue(h: dict, cue: str) -> dict | None:
    """A cue's waves (memory-AWB ids, track by track: cue -> sequence -> track -> note-on synth -> waveform) and the
    sequence's level and pitch commands; None if the sheet hasn't the cue (the game's IsExistCue: nothing plays)."""
    rows = [n for n in h["CueNameTable"] if n["CueName"] == cue]
    if not rows:
        return None
    (row,) = rows
    c = h["CueTable"][row["CueIndex"]]
    if c["ReferenceType"] != 3:
        raise ValueError(f"{cue}: not a sequence ({c['ReferenceType']})")
    seq = h["SequenceTable"][c["ReferenceIndex"]]
    if seq["Type"] not in (SEQ_POLYPHONIC, SEQ_RANDOM_NO_REPEAT):
        raise ValueError(f"{cue}: sequence type {seq['Type']}")
    waves = []
    for k in range(seq["NumTracks"]):
        (ti,) = struct.unpack(">H", seq["TrackIndex"][2 * k : 2 * k + 2])
        for code, data in commands(h["TrackEventTable"][h["TrackTable"][ti]["EventIndex"]]["Command"]):
            if code == CMD_NOTE_ON and struct.unpack(">H", data[:2])[0] == 2:
                items = h["SynthTable"][struct.unpack(">H", data[2:4])[0]]["ReferenceItems"]
                for i in range(0, len(items), 4):
                    t, j = struct.unpack(">HH", items[i : i + 4])
                    if t == 1:
                        waves.append(h["WaveformTable"][j]["MemoryAwbId"])
    if seq["Type"] == SEQ_POLYPHONIC and len(waves) != 1:
        raise ValueError(f"{cue}: polyphonic with {len(waves)} waves")
    cmds = dict(commands(h["SeqCommandTable"][seq["CommandIndex"]]["Command"])) if seq["CommandIndex"] != 0xFFFF else {}
    u16 = lambda code, default: struct.unpack(">H", cmds[code])[0] if code in cmds else default  # noqa: E731
    s16 = lambda code: struct.unpack(">h", cmds[code])[0] if code in cmds else 0  # noqa: E731
    return {
        "awb": waves,
        "volume": u16(CMD_VOLUME, 100) / 100,
        "pitchCents": s16(CMD_PITCH),
        "pitchRandomCents": u16(CMD_PITCH_RANDOM, 0),
    }


def decode_wave(acb: Path, awb_id: int, work: Path) -> Path:
    """One wave of the sheet as WAV (vgmstream's subsong = memory-AWB id + 1)."""
    sheet = work / "sheet.acb"
    if not sheet.exists():
        sheet.write_bytes(acb.read_bytes())
    BGM.vgmstream(BGM.DEFAULT_VGMSTREAM, work, [sheet], ["-s", str(awb_id + 1), "-o", f"w{awb_id}.wav", sheet.name])
    return work / f"w{awb_id}.wav"


def wave_files(cue: str, n: int) -> list[str]:
    """The store's files for a cue's waves (src/engine/motionSe.ts builds the same names)."""
    return [cue] if n == 1 else [f"{cue}-{k}" for k in range(n)]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--index", default=str(EM.DEFAULT_INDEX))
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--force", action="store_true", help="re-encode waves that already exist")
    args = ap.parse_args()

    index = UA.BundleIndex(args.index)
    scripts = sorted(p.stem.removeprefix("story_main_") for p in EM.STORY_DIR.glob("story_main_*.txt"))
    motion_ids = EM.motions_in_scripts(scripts)
    motions: dict[str, dict] = {}
    cue_names: set[str] = set()
    n_events = 0
    for mid in motion_ids:
        if index.bundle_path(mid) is None:
            continue
        for clip in UA.objects_of_type(index.load_env(mid), "AnimationClip"):
            muscle = clip["m_MuscleClip"]
            events = []
            for ev in clip.get("m_Events") or []:
                if ev["functionName"] != "Dispatch":
                    continue
                for cue, stop, fade in parse_play_se(ev["data"]):
                    events.append([round(ev["time"], 4), cue, int(stop), fade])
                    cue_names.add(cue)
            if events:
                events.sort(key=lambda e: e[0])
                length = muscle["m_StopTime"] - muscle["m_StartTime"]
                motions.setdefault(mid, {})[clip["m_Name"]] = {"length": round(length, 4), "events": events}
                n_events += len(events)

    se_env = UA.objects_of_type(index.load_env(SE_ENV_ASSET), "MonoBehaviour")[0]
    groups = {
        g["Name"]: {"seName": g["SeName"], "cues": {c["Name"]: c["CueName"] for c in g["Cues"]}}
        for g in se_env["SeGroups"]
    }
    SE_ENV_OUT.write_text(json.dumps(groups, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{SE_ENV_OUT}: {len(groups)} groups")
    cue_names |= {c for g in groups.values() for c in g["cues"].values()}
    # and the scripts' [SE再生] cues: StorySoundManager.PlaySe -> SoundManager.Play(SE, cue, volume), the same CRI cue
    # (#331); listed only where the cue isn't one wave at its level, as the reader plays the rest as they are
    script_cues = set().union(*(set(re.findall(r"^\[SE再生 (se_adv_[a-z0-9_]+)", EM.STORY_DIR.joinpath(f"story_main_{s}.txt")
                                                  .read_text(encoding="utf-8-sig"), re.M)) for s in scripts))
    durations = json.loads(EV.SE_DURATIONS.read_text(encoding="utf-8"))

    acb = se_acb()
    h = parse_utf(acb.read_bytes())[0]
    cues: dict[str, dict] = {}
    wrote = 0
    with tempfile.TemporaryDirectory() as tmp:
        for cue in sorted(cue_names | script_cues):
            spec = read_cue(h, cue)
            if spec is None:
                print(f"  [skip] {cue}: not in the adv cue sheet (the game plays nothing)")
                continue
            plain = len(spec["awb"]) == 1 and spec["volume"] == 1 and not spec["pitchCents"] and not spec["pitchRandomCents"]
            if cue not in cue_names and plain:
                continue
            dur = durations.get(cue)
            loops = "ambience" in cue and (dur is None or dur >= LOOP_MIN_SEC)  # build_scenarios.is_looping_se
            if loops and (len(spec["awb"]) > 1 or spec["pitchCents"] or spec["pitchRandomCents"]):
                # (an ambience bed: the reader loops one file and applies the cue's volume only)
                raise ValueError(f"{cue}: a bed with {len(spec['awb'])} waves / a pitch: not handled")
            for awb_id, name in zip(spec["awb"], wave_files(cue, len(spec["awb"]))):
                dest = SE_DIR / f"{name}.webm"
                if not args.force and (dest.exists() or (STORE_SE_DIR / dest.name).exists()):
                    continue
                EV.encode(decode_wave(acb, awb_id, Path(tmp)), dest, "64k")
                wrote += 1
            cues[cue] = {"waves": len(spec["awb"]), **{k: v for k, v in spec.items() if k != "awb"}}
            print(f"  {cue}: {cues[cue]}")
    print(f"{len(cues)} cues, {sum(c['waves'] for c in cues.values())} waves, {wrote} written to {SE_DIR}")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    data = {"motions": motions, "cues": cues}
    args.out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n",
                        encoding="utf-8")
    print(f"{args.out}: {n_events} events in {len(motions)} of {len(motion_ids)} motions")


if __name__ == "__main__":
    main()
