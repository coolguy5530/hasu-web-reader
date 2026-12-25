#!/usr/bin/env python3
"""School Idol Stage's dancers for the browser (docs/school-idol-stage.md): the Spine models and what each song has them do.

  uv run --group data scripts/export_stage_spine.py [song ids] [--no-dances | --no-models] [--force]

For every song and every costume a card can put on the stage (run build_stage_data.py first). A model that's there already
is left alone without --force. Writes:
- public/assets/live/idol-stage/spine/<chara>_<id>.{skel,atlas} and one <chara>_<id>[_<n>].webp per atlas page: the model as the bundle has it (Spine 4.2.43 binary, its
  atlas, its textures). They are premultiplied; the WebP is lossless and keeps the colour under clear pixels.
- public/assets/live/idol-stage/dance/<music>.json: each position's place, draw order and animation clips, from the song's
  timeline prefab (music_timeline_<id>) and the playables it points to. A clip is [start, length, clip in, speed,
  animation, loops, mix, holds the one before it, alpha], as SpineAnimationStateMixerBehaviour.ProcessFrame (0x82F6ED4)
  reads it; the last two are left out at 0 and 1. mix null = the skeleton's own 0.2 s (the clip's mixDuration only counts
  with customDuration set). No animation = nothing plays from there: fade out over the mix, or stop still when it's below 0.
"""

from __future__ import annotations

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import UnityPy

from build_live_index import DATA
from build_stage_data import CAPTURE, OUT, rows
from card_details import ROOT
from unity_assets import BundleIndex, decode_clip

SPINE = ROOT / "public" / "assets" / "live" / "idol-stage" / "spine"
DANCE = ROOT / "public" / "assets" / "live" / "idol-stage" / "dance"
INDEX = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl")
ORDER = 3216266323  # crc32("OrderInLayer"), SortingGroupControl's animated field


def objects(env: UnityPy.Environment) -> dict[int, tuple[str, dict]]:
    out = {}
    for o in env.objects:
        if o.type.name not in ("Texture2D", "Shader", "Mesh", "AssetBundle", "TextAsset"):
            out[o.path_id] = (o.type.name, o.read_typetree())
    return out


def by_cab(cab: str) -> UnityPy.Environment:
    rec = INDEX.by_cab[cab.lower()] if cab.lower() in INDEX.by_cab else INDEX.by_cab[cab]
    path = Path(rec["file"])
    path = path if path.is_absolute() else DATA / "data-inspect" / "ios-full" / path
    return UnityPy.load(INDEX.read_bundle(path))


def keys(times: np.ndarray, v: np.ndarray) -> list[list[float]]:
    """A sampled curve as the fewest [seconds, value] that straight lines draw it from, to within 0.001."""
    out = [[round(float(times[0]), 4), round(float(v[0]), 4)]]
    if np.ptp(v) < 1e-5:
        return out
    a = 0
    while a < len(v) - 1:
        b = a + 1
        while b + 1 < len(v):
            line = v[a] + (v[b + 1] - v[a]) * (np.arange(a, b + 2) - a) / (b + 1 - a)
            if np.abs(line - v[a : b + 2]).max() > 1e-3:
                break
            b += 1
        out.append([round(float(times[b]), 4), round(float(v[b]), 4)])
        a = b
    return out


def model(chara: int, spine: int) -> None:
    key = f"{chara:04d}_{spine:03d}"
    env = INDEX.load_env(f"ingame_chara_sd_spine_{key}")
    for o in env.objects:
        if o.type.name == "TextAsset":
            t = o.read()
            raw = t.m_Script.encode("utf-8", "surrogateescape") if isinstance(t.m_Script, str) else bytes(t.m_Script)
            (SPINE / f"{key}{'.skel' if t.m_Name.endswith('.skel') else '.atlas'}").write_bytes(raw)
        elif o.type.name == "Texture2D":
            t = o.read()  # one per atlas page, named as the atlas names it: stage_idol_model_<key>[_<n>]
            page = t.m_Name.removeprefix(f"stage_idol_model_{key}")
            t.image.save(SPINE / f"{key}{page}.webp", lossless=True, exact=True, method=6)


def dance(music: int) -> dict:
    env = INDEX.load_env(f"music_timeline_{music}")
    prefab = objects(env)
    externals = [Path(e.path).name for e in next(o for o in env.objects).assets_file.externals]
    comps = lambda go: [prefab[c["component"]["m_PathID"]] for c in prefab[go][1]["m_Component"] if c["component"]["m_PathID"] in prefab]
    timeline = next(t for n, t in prefab.values() if n == "MonoBehaviour" and "formationTimelineSets" in t)

    # the song's own timeline moves the dancers and changes who is in front; its bindings are by name (crc32 of the path)
    main = prefab[timeline["liveTimeline"]["m_PathID"]][1]["m_PlayableAsset"]
    curves: dict[tuple[int, str], tuple[np.ndarray, np.ndarray]] = {}
    for n, t in objects(by_cab(externals[main["m_FileID"] - 1])).values():
        if n != "AnimationClip":
            continue
        times, values, _ = decode_clip(t)
        i = 0
        for b in t["m_ClipBindingConstant"]["genericBindings"]:
            if b["typeID"] == 4 and b["attribute"] in (1, 3):  # position, scale
                for axis in "xyz" if b["attribute"] == 1 else ("sx", "sy", "sz"):
                    curves[b["path"], axis] = times, values[i]
                    i += 1
            elif b["typeID"] == 114 and b["attribute"] == ORDER:
                curves[b["path"], "order"] = times, values[i]
                i += 1
            else:
                raise SystemExit(f"{music}: the timeline animates something not handled yet: {b}")

    import zlib

    out = {}
    for f in timeline["formationTimelineSets"]:
        d = prefab[f["director"]["m_PathID"]][1]
        go = d["m_GameObject"]["m_PathID"]
        name = prefab[go][1]["m_Name"]
        path = zlib.crc32(name.encode())
        body = next(t for n, t in comps(go) if n == "Transform")
        order = next(t for n, t in comps(go) if n == "SortingGroup")["m_SortingOrder"]
        still = {**body["m_LocalPosition"], "order": order, "sx": body["m_LocalScale"]["x"], "sy": body["m_LocalScale"]["y"]}
        moves = {k: keys(*curves[path, k]) if (path, k) in curves else [[0, round(still[k], 4)]] for k in ("x", "y", "z", "order", "sx", "sy")}
        for k in ("sx", "sy"):
            if moves[k] == [[0, 1.0]] or moves[k][0][1] == 1 and len(moves[k]) == 1:
                del moves[k]

        asset = by_cab(externals[d["m_PlayableAsset"]["m_FileID"] - 1])
        play = objects(asset)
        refs = [Path(e.path).name for e in next(o for o in asset.objects).assets_file.externals]
        names: dict[tuple[str, int], str] = {}
        clips, fades = [], {}
        for n, t in play.values():
            for c in (t.get("m_Clips") or []) if n == "MonoBehaviour" else []:
                p = play[c["m_Asset"]["m_PathID"]][1]["template"]
                a = p["animationReference"]
                cab = refs[a["m_FileID"] - 1]
                if (cab, a["m_PathID"]) not in names:
                    for o in by_cab(cab).objects:
                        if o.type.name == "MonoBehaviour":
                            r = o.read_typetree()
                            if "animationName" in r:
                                names[cab, o.path_id] = r["animationName"]
                # GetCustomMixDuration (0x82F7AB4): the clip's own overlap when it says so; a blend of -1 is none
                mix = max(c["m_BlendInDuration"], c["m_EaseInDuration"], 0) if p["useBlendDuration"] else p["mixDuration"]
                clips.append([round(c["m_Start"], 4), round(c["m_Duration"], 4), round(c["m_ClipIn"], 4), round(c["m_TimeScale"], 4),
                              names[cab, a["m_PathID"]], int(p["loop"]), round(mix, 4) if p["customDuration"] else None,
                              *([int(p["holdPrevious"]), round(p["alpha"], 4)] if p["holdPrevious"] or p["alpha"] != 1 else [])])
                fades[clips[-1][0], clips[-1][1]] = None if p["dontEndWithClip"] else round(p["endMixOutDuration"], 4)
        # two that start together: the shorter first, so the longer is the one left playing (ProcessFrame)
        clips.sort(key=lambda c: (c[0], c[1]))
        # a frame with none of them playing fades the last one out, or stops it where it is (HandleClipEnd 0x82F6B04), unless
        # that one doesn't end with its clip
        end, last, gaps = 0.0, None, []
        for c in clips:
            if last is not None and c[0] >= end + 1 / 60:
                gaps.append([round(end, 4), 0, 0, 1, None, 0, last])
            if c[0] + c[1] >= end:
                end, last = c[0] + c[1], fades[c[0], c[1]]
        clips = sorted([*clips, *gaps], key=lambda c: c[0])
        out[f["positionId"]] = {**moves, "clips": clips}
    return {"positions": [out[k] for k in sorted(out)]}


def wanted() -> list[tuple[int, int]]:
    """Every member and costume a main card can put on the stage: the library's cards' and the recorded deck's (SpineId 0: none)"""
    cards = json.loads((OUT / "cards.json").read_text())["cards"]
    recorded = [rows("CardDatas")[str(c)] for c in CAPTURE["deck"].values()]
    return sorted({(c["chara"], c["spine"]) for c in cards if c["spine"] and c.get("fits") != 2}
                  | {(int(r["CharactersId"]), int(r["SpineId"])) for r in recorded if int(r["SpineId"])})


def one_dance(music: int) -> str | None:
    try:
        (DANCE / f"{music}.json").write_text(json.dumps(dance(music), separators=(",", ":")) + "\n")
    except (SystemExit, Exception) as e:
        return f"{music}: {e if isinstance(e, SystemExit) else repr(e)}"


def one_model(key: tuple[int, int]) -> str | None:
    if (SPINE / f"{key[0]:04d}_{key[1]:03d}.skel").exists() and "--force" not in sys.argv:
        return None
    try:
        model(*key)
    except (SystemExit, Exception) as e:
        return f"{key}: {e!r}"


if __name__ == "__main__":
    SPINE.mkdir(parents=True, exist_ok=True)
    DANCE.mkdir(parents=True, exist_ok=True)
    only = [int(a) for a in sys.argv[1:] if a.isdigit()]
    with ProcessPoolExecutor(4) as pool:
        for what, fn, todo in (("dances", one_dance, only or [int(m) for m in rows("Musics")]), ("models", one_model, wanted())):
            if f"--no-{what}" in sys.argv:
                continue
            bad = [e for e in pool.map(fn, todo, chunksize=4) if e]
            print(f"{len(todo) - len(bad)} of {len(todo)} {what}")
            print("\n".join(bad))
