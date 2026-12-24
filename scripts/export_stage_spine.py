#!/usr/bin/env python3
"""School Idol Stage's dancers for the browser (docs/school-idol-stage.md): the Spine models and what each song has them do.

  uv run --group data scripts/export_stage_spine.py            # every set in build_stage_data.py

Writes, for each set's center and singers:
- public/assets/idol-stage/spine/<chara>_<id>.{skel,atlas} and one <chara>_<id>[_<n>].webp per atlas page: the model as the bundle has it (Spine 4.2.43 binary, its
  atlas, its textures). They are premultiplied; the WebP is lossless and keeps the colour under clear pixels.
- public/data/idol-stage/dance/<music>.json: each position's place, draw order and animation clips, from the song's
  timeline prefab (music_timeline_<id>) and the playables it points to. A clip is [start, length, clip in, speed,
  animation, loops, mix], as SpineAnimationStateMixerBehaviour.ProcessFrame (0x82F6ED4) reads it; mix null = the
  skeleton's own 0.2 s (the clip's mixDuration only counts with customDuration set).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import UnityPy

from build_live_index import DATA
from build_stage_data import SETS, build
from card_details import ROOT
from unity_assets import BundleIndex, decode_clip

SPINE = ROOT / "public" / "assets" / "idol-stage" / "spine"
DANCE = ROOT / "public" / "data" / "idol-stage" / "dance"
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
    curves: dict[tuple[int, str], np.ndarray] = {}
    times = None
    for n, t in objects(by_cab(externals[main["m_FileID"] - 1])).values():
        if n != "AnimationClip":
            continue
        ts, values, _ = decode_clip(t)
        if times is not None and len(ts) != len(times):
            raise SystemExit(f"{music}: two animation clips of different lengths, not handled")
        times, i = ts, 0
        for b in t["m_ClipBindingConstant"]["genericBindings"]:
            if b["typeID"] == 4 and b["attribute"] == 1:
                for axis in "xyz":
                    curves[b["path"], axis] = values[i]
                    i += 1
            elif b["typeID"] == 114 and b["attribute"] == ORDER:
                curves[b["path"], "order"] = values[i]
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
        place = next(t for n, t in comps(go) if n == "Transform")["m_LocalPosition"]
        order = next(t for n, t in comps(go) if n == "SortingGroup")["m_SortingOrder"]
        still = {**place, "order": order}
        moves = {k: keys(times, curves[path, k]) if (path, k) in curves else [[0, round(still[k], 4)]] for k in ("x", "y", "z", "order")}

        asset = by_cab(externals[d["m_PlayableAsset"]["m_FileID"] - 1])
        play = objects(asset)
        refs = [Path(e.path).name for e in next(o for o in asset.objects).assets_file.externals]
        names: dict[tuple[str, int], str] = {}
        clips = []
        for n, t in play.values():
            for c in (t.get("m_Clips") or []) if n == "MonoBehaviour" else []:
                p = play[c["m_Asset"]["m_PathID"]][1]["template"]
                a = p["animationReference"]
                if p["customDuration"] and p["useBlendDuration"] or p["holdPrevious"] or p["dontEndWithClip"] or p["alpha"] != 1:
                    raise SystemExit(f"{music} {name}: a clip setting not handled yet: {p}")
                cab = refs[a["m_FileID"] - 1]
                if (cab, a["m_PathID"]) not in names:
                    for o in by_cab(cab).objects:
                        if o.type.name == "MonoBehaviour":
                            r = o.read_typetree()
                            if "animationName" in r:
                                names[cab, o.path_id] = r["animationName"]
                clips.append([round(c["m_Start"], 4), round(c["m_Duration"], 4), round(c["m_ClipIn"], 4), round(c["m_TimeScale"], 4),
                              names[cab, a["m_PathID"]], int(p["loop"]), round(p["mixDuration"], 4) if p["customDuration"] else None])
        # two that start together: the longer first, so the shorter is the one left playing (ProcessFrame's order)
        clips.sort(key=lambda c: (c[0], -c[1]))
        end = 0.0
        for c in clips:
            if c[0] > end + 1 / 60:
                raise SystemExit(f"{music} {name}: nothing plays from {end:.2f} to {c[0]:.2f} s (HandleClipEnd isn't handled yet)")
            end = max(end, c[0] + c[1])
        out[f["positionId"]] = {**moves, "clips": clips}
    return {"positions": [out[k] for k in sorted(out)]}


if __name__ == "__main__":
    SPINE.mkdir(parents=True, exist_ok=True)
    DANCE.mkdir(parents=True, exist_ok=True)
    for name, spec in SETS.items():
        s = build(name, spec)
        m = s["music"]
        for key in filter(None, s["dancers"]):
            model(*map(int, key.split("_")))
            print(name, key, {p.name: p.stat().st_size for p in sorted(SPINE.glob(f"{key}*"))})
        j = dance(m["id"])
        (DANCE / f"{m['id']}.json").write_text(json.dumps(j, separators=(",", ":")) + "\n")
        for i, p in enumerate(j["positions"]):
            print("  position", i, "clips", len(p["clips"]), "first", p["clips"][:2], "last ends", p["clips"][-1][0] + p["clips"][-1][1],
                  "x", p["x"][:6], "z", p["z"][:3], "order", p["order"][:6])
