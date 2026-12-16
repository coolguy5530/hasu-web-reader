#!/usr/bin/env python3
"""Export the video a live's timelines play on the venue's screens, for the choreo viewer.

A segment's 3d_timeline plays a clip with an Inspix.Timeline.VideoPlayableTrack (in its "<song>Screen"
sub-timeline): the track's videoClip on the venue's VideoPlayer (videoPlayerReference.objectName, bound by
name), which renders into the venue's RenderTexture (3d_stage_37 `2503RenderTexture_Screen`, 38 `2512…`,
39 `2603…`; m_RenderMode 2, 1280 × 720). VideoPlayableMixerBehaviour keeps the clip at the track's time,
re-seeking past 0.2 s of drift. The screens are MeshRenderers in the timeline prefab itself (Root/UniqueRoot:
竜胆祭's `Movie/Sc_bg037_Screen` folding screens, The Buds' `2512_ScreenLong` school-building windows, BGP's
`Movie/Screen_Center`) whose material samples that RenderTexture: Shader Graphs/RS_LyricAdd (additive) or
RS_YaezakiDisplay (an LED dot grid). The prefab sits at the world origin (see export_live_effects.py).

Writes, under <live dir>:
  screens.json   {"format": "live-screens/1",
                  "clips": {name: {"file": "screen/<name>.mp4", "duration", "width", "height"}},
                  "textures": {name: {"file": "screens/<name>.png", "wrap": [u, v] (0 repeat, 1 clamp, 2 mirror)}},
                  "timelines": {timeline: {
                     "videos": [{"clip", "start", "end", "clipIn"}]      seconds from the segment start
                     "source": "broadcast" (BROADCAST: timed from the archive video, the timeline lost; SCENE_SCREENS:
                                the scene's own screens, shown as the broadcast shows them)
                     "screens": [{"path" (under the prefab, or the scene path), "windows": [[start, end]], "matrix"
                                  (world, column-major, Unity space), "mesh": {"position", "uv", "uv1" (where the
                                  mesh has a second UV set), "index": [[...] per submesh]},
                                  "materials": [{"name", "shader", "floats", "colors", "movie": [texture slots that
                                  sample the video], "tex": {slot: [texture name, [sx, sy, ox, oy]]}} per submesh]}]}}}
  screens/<texture>.png  the screen materials' other textures (as stored: the project renders in gamma space)
and the clips to <clips dir> (default: the live folder's sibling `screen/`, live/screen/ in the bucket, shared
between lives: BGP's EdelinieN plays 竜胆祭's RC2510_Retrofuture_lyric), remuxed with ffmpeg (stream copy,
+faststart) so a browser can start playing before the file is down. They're H.264 Main, 1280 × 720, 30 fps,
without audio. Segments without a video track, or whose prefab has no screen for it (BGP's EdelinieN plays a
clip on none), are left out.

Usage (main checkout's uv environment):
  uv run python -I scripts/export_live_screens.py public/assets/live/fes-20251031
The dump is untrusted input: always run with `python -I`.
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import unity_assets as UA  # noqa: E402
from export_live_effects import Prefab, activation_windows, mesh_ref, r6, windows_of  # noqa: E402
from export_live_lighting import TimelineReader  # noqa: E402

MOVIE_SHADERS = {"Shader Graphs/RS_LyricAdd", "Shader Graphs/RS_YaezakiDisplay", "Shader Graphs/RS_DomeDisplay"}


def video_tracks(rd: TimelineReader) -> list[tuple[dict, object, list]]:
    """(track typetree, VideoClip object, [[start, end, clipIn], ...] in segment seconds) per VideoPlayableTrack."""
    out = []
    # begin: root time the sub-timeline starts playing (later than its time 0, off, when its ControlTrack clip has a clipIn)
    for (tl_tt, off, end), begin in zip(rd.sub_timelines(), rd.begins):
        for o, tt in rd.tracks(tl_tt):
            if rd.script(o) != "VideoPlayableTrack":
                continue
            clip = rd.get(tt.get("videoClip") or {})
            if clip is None:
                print(f"    {tt.get('m_Name')}: its VideoClip isn't in the bundles, left out")
                continue
            spans = []
            for c in tt.get("m_Clips", []):
                s, e = off + c["m_Start"], min(off + c["m_Start"] + c["m_Duration"], end)
                clip_in = c.get("m_ClipIn", 0.0) + max(0.0, begin - s)  # the part before the sub-timeline plays is skipped
                s = max(s, begin)
                if e > s:
                    spans.append([r6(s), r6(e), r6(clip_in)])
            out.append((tt, clip, spans))
    return out


def screen_material(mat_ref: dict, by_pid: dict, render_textures: set[int], textures: dict,
                    need_movie: bool = True) -> dict | None:
    """A material that samples a RenderTexture: its values, which slots take the video, and its other textures.
    need_movie False takes a screen material sampling none (stage 30's off screens show their own black _MainTex)."""
    mo = by_pid.get(mat_ref.get("m_PathID"))
    if mo is None:
        return None
    mt, m = mo.read_typetree(), mo.read()
    props = mt["m_SavedProperties"]
    movie, tex, used, rts = [], {}, {}, set()
    for (slot, te_tt), (_, te) in zip(props["m_TexEnvs"], m.m_SavedProperties.m_TexEnvs):
        pid = te_tt["m_Texture"].get("m_PathID")
        if not pid:
            continue
        if pid in render_textures:
            movie.append(slot)
            rts.add(pid)
        elif pid in by_pid and by_pid[pid].type.name == "Texture2D":
            t = te.m_Texture.read()
            used[t.m_Name] = t
            s, o = te_tt["m_Scale"], te_tt["m_Offset"]
            tex[slot] = [t.m_Name, [r6(s["x"]), r6(s["y"]), r6(o["x"]), r6(o["y"])]]
    if not movie and need_movie:
        return None
    for name, t in used.items():
        textures.setdefault(name, t)
    shader = m.m_Shader.read().m_ParsedForm.m_Name if m.m_Shader.m_PathID else None
    return {
        "name": m.m_Name, "shader": shader,
        "floats": {k: r6(v) for k, v in props["m_Floats"]},
        "colors": {k: [r6(v[ch]) for ch in "rgba"] for k, v in props["m_Colors"]},
        "movie": movie, "tex": tex, "_rts": rts,  # popped before writing (export_timeline's check)
    }


def mesh_arrays(mesh_obj) -> dict:
    """Positions, the first UV set (and the second where the mesh has one: RS_DomeDisplay's reflection reads it) and
    per-submesh triangles (Unity space, Unity's winding)."""
    from UnityPy.helpers.MeshHelper import MeshHandler
    h = MeshHandler(mesh_obj.read())
    h.process()
    pos = [r6(v) for p in h.m_Vertices for v in p[:3]]
    uv = [r6(v) for p in (h.m_UV0 or []) for v in p[:2]]
    out = {"position": pos, "uv": uv, "index": [[i for tri in sub for i in tri] for sub in h.get_triangles()]}
    if h.m_UV1:
        out["uv1"] = [r6(v) for p in h.m_UV1 for v in p[:2]]
    return out


def export_timeline(env, textures: dict, clips: dict) -> dict | None:
    rd = TimelineReader(env)
    tracks = video_tracks(rd)
    if not tracks:
        return None
    videos, used = [], {}
    for tt, clip, spans in tracks:
        v = clip.read()
        used[v.m_Name] = clip
        videos += [{"clip": v.m_Name, "start": s, "end": e, "clipIn": ci} for s, e, ci in spans]
    videos.sort(key=lambda v: v["start"])
    pf = Prefab(env)
    acts = activation_windows(rd, env)
    render_textures = {o.path_id for o in env.objects if o.type.name == "RenderTexture"}
    screens = []
    for go_pid in pf.go:
        mr = pf.components(go_pid).get("MeshRenderer")
        if mr is None:
            continue
        rtt = mr.read_typetree()
        mats = [screen_material(m, pf.by_pid, render_textures, textures) for m in rtt.get("m_Materials", [])]
        if not any(mats):
            continue
        tp = pf.go_tr[go_pid]
        path = pf.path(tp)
        if not rtt.get("m_Enabled", 1):
            print(f"    {path}: renderer disabled, left out")
            continue
        if rtt.get("m_StaticBatchInfo", {}).get("subMeshCount", 0):
            print(f"    {path}: static-batched, left out")
            continue
        windows, _ = windows_of(pf, acts, tp)
        if not windows:
            print(f"    {path}: never active, left out")
            continue
        ref = mesh_ref(mr, pf.by_pid)
        if ref is None or ref["m_PathID"] not in pf.by_pid:
            print(f"    {path}: no mesh in the bundles, left out")
            continue
        unported = sorted({m["shader"] for m in mats if m and m["shader"] not in MOVIE_SHADERS})
        if unported:
            print(f"    {path}: unported screen shader {unported}")
        screens.append({
            "path": path, "windows": [[s, None if math.isinf(e) else e] for s, e in windows],
            "matrix": [r6(v) for v in pf.world(tp).T.flatten()],
            "mesh": mesh_arrays(pf.by_pid[ref["m_PathID"]]),
            "materials": mats,
        })
    sampled = {pid for pid in render_textures if any(pid in m.get("_rts", ()) for sc in screens for m in sc["materials"] if m)}
    if len(sampled) > 1:
        print(f"    screens sample {len(sampled)} RenderTextures: all get the one clip, check which VideoPlayer feeds each")
    for sc in screens:
        for m in sc["materials"]:
            if m:
                m.pop("_rts", None)
    if not screens:
        print(f"    {', '.join(used)} plays on no screen of this timeline, left out")
        return None
    for name, clip in used.items():
        clips.setdefault(name, clip)
    return {"videos": videos, "screens": screens}


def write_clip(clip_obj, dest: Path) -> dict:
    """The VideoClip's bytes (its bundle's .resource file), remuxed for streaming; its size and length."""
    from UnityPy.helpers.ResourceReader import get_resource_data
    v = clip_obj.read()
    er = v.m_ExternalResources
    data = get_resource_data(er.m_Source, clip_obj.assets_file, er.m_Offset, er.m_Size)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".mp4") as raw:
        raw.write(bytes(data))
        raw.flush()
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", raw.name, "-map", "0:v:0", "-c", "copy",
                        "-movflags", "+faststart", str(dest)], check=True)
    vt = clip_obj.read_typetree()
    fps = vt.get("m_FrameRate") or 30.0
    return {"duration": r6(vt.get("m_FrameCount", 0) / fps), "width": vt.get("Width"), "height": vt.get("Height")}


# Lives whose timelines no dump has, but whose broadcast shows the venue scene's own clip on the hall's movie screen
# (an exception to "behaviour comes from the dump", approved by the user 2026-12-15). Stages 26 and 35 keep a default
# clip on their VideoPlayer (RC2503_Overture, RC2506_Gardenparty; playOnAwake off, as on 37-39, where the timelines
# play them), and the screen they're shown on is the hall's monita/Screen_Base/Screen, inactive in the scene and flown
# up at y 15-21 m; BGP's Overture timeline carries the same 10.9 x 6.1 m screen lowered (Root/UniqueRoot/Movie/
# Screen_Center, Sc_bg026_MovieScreen2603, RS_YaezakiDisplay), the only lowered one in the dump, so that's used.
# Timing from the archive video (2026-12-15), the clip starting with the segment both times (within the archive's
# ~0.3 s picture lead): 蓮華祭's Overture (604.69 s) shows RC2503_Overture until it has faded to black (118.2 s; the
# screen is gone at 730 s), 撫子祭's MC3 3d_timeline_0031036356 (3525.68 s) the Bloom Garden Party announcement,
# holding its last frame until the segment ends (3778.57 s).
BROADCAST = {
    "fes-20250330": {"stage": "3d_stage_26", "timeline": "3d_timeline_0041019261", "screen_until": 118.2},
    "fes-20250629": {"stage": "3d_stage_35", "timeline": "3d_timeline_0031036356", "screen_until": None},
}
BROADCAST_SCREEN = ("3d_timeline_0031098391", "Root/UniqueRoot/Movie/Screen_Center")


def broadcast_timeline(index, spec: dict, live: dict, textures: dict, clips: dict) -> dict:
    """A segment for BROADCAST: the stage scene's default clip from the segment's start on the hall's movie screen."""
    from export_live_costume import load_closure
    segs = live["timelines"]
    i = next(k for k, t in enumerate(segs) if t["timeline"] == spec["timeline"])
    length = (segs[i + 1]["start"] if i + 1 < len(segs) else live["duration"]) - segs[i]["start"]
    env, scene, _, _ = load_closure(index, f"Assets/school-resources/AssetBundles/Live/3d/Scenes/{spec['stage']}.unity")
    by_pid = {o.path_id: o for o in env.objects}
    player = next(o for o in scene if o.type.name == "VideoPlayer")
    clip = by_pid[player.read_typetree()["m_VideoClip"]["m_PathID"]]
    name = clip.read().m_Name
    clips.setdefault(name, clip)
    tl_env, _ = index.load_closure(BROADCAST_SCREEN[0])
    data = export_timeline(tl_env, textures, {})
    screen = next(sc for sc in data["screens"] if sc["path"] == BROADCAST_SCREEN[1])
    screen = {**screen, "windows": [[0.0, spec["screen_until"]]]}
    return {"videos": [{"clip": name, "start": 0.0, "end": r6(length), "clipIn": 0.0}], "screens": [screen],
            "source": "broadcast"}


# Venue screens in the stage scene that the broadcast shows though the scene keeps them inactive, the timelines that
# switched them being in no dump (shown as the broadcast does; the user's go-ahead 2026-12-16, docs/live-viewer.md "Venue
# screens"). 3d_stage_30's OffScreen_2501 (inactive; its 12 children active) is the dome's LED screens: the back wall's
# circle, side walls, stairs, the two front cubes, the overhead ring, the stand ribbons and the gondolas, each 0.15-0.9 m
# in front of Sc_bg030_AkibaDome's Display meshes (whose URP Unlit Main_display_test_02_2 is a placeholder), all with
# Sc_bg030_OFFscreen (RS_DomeDisplay; _MainTex its own black Sc_bg030_OffScreen, not the VideoPlayer's
# __2501rendertexture_screen, which no material samples). Dark stretches of both stage-30 broadcasts (2025-01-26
# 1352 s, 300 s) show the wall navy with a lighter band down the circle's top, which is this material's reflection
# (LTF2410_Display02 on uv1 × _RefColor) and not the near-black placeholder; no stage-30 movie survives, so the screens
# stay off. They go with the show set (venueSets.ts): left out of the timelines that show another.
SCENE_SCREENS = {
    "3d_stage_30": {"root": "OffScreen_2501", "except": {"3d_timeline_0031039304"}},
}


def scene_screens(index, stage: str, root_name: str, textures: dict) -> list[dict]:
    """The renderers under a root object of the stage scene, as screens shown for a whole segment."""
    from export_live_costume import load_closure
    env, scene, _, _ = load_closure(index, f"Assets/school-resources/AssetBundles/Live/3d/Scenes/{stage}.unity")
    pf = Prefab(env)
    in_scene = {o.path_id for o in scene}  # the dependency bundles' prefabs have objects of the same names
    root = next(tp for tp, t in pf.tr.items()
                if tp in in_scene and not t["m_Father"]["m_PathID"] and pf.tt[pf.gid(tp)]["m_Name"] == root_name)
    screens, stack = [], [(root, root_name)]
    while stack:
        tp, path = stack.pop()
        go_pid = pf.gid(tp)
        mr = pf.components(go_pid).get("MeshRenderer")
        if mr is not None:
            rtt = mr.read_typetree()
            ref = mesh_ref(mr, pf.by_pid)
            mats = [screen_material(m, pf.by_pid, set(), textures, need_movie=False) for m in rtt.get("m_Materials", [])]
            if not pf.tt[go_pid]["m_IsActive"] or not rtt.get("m_Enabled", 1):
                print(f"    {path}: inactive or renderer disabled, left out")
            elif ref is None or ref["m_PathID"] not in pf.by_pid:
                print(f"    {path}: no mesh in the bundles, left out")
            else:
                unported = sorted({m["shader"] for m in mats if m and m["shader"] not in MOVIE_SHADERS})
                if unported:
                    print(f"    {path}: unported screen shader {unported}")
                for m in mats:
                    if m:
                        m.pop("_rts", None)
                screens.append({"path": path, "windows": [[0.0, None]], "matrix": [r6(v) for v in pf.world(tp).T.flatten()],
                                "mesh": mesh_arrays(pf.by_pid[ref["m_PathID"]]), "materials": mats})
        for c in reversed(pf.tr[tp]["m_Children"]):
            ctp = c["m_PathID"]
            if ctp in pf.tr and pf.tt[pf.gid(ctp)]["m_IsActive"]:
                stack.append((ctp, f"{path}/{pf.tt[pf.gid(ctp)]['m_Name']}"))
    return screens


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live_dir", type=Path, help="live folder with index.json (screens.json is written here)")
    ap.add_argument("--clips", type=Path, help="where to write the clips (default: <live dir>/../screen)")
    a = ap.parse_args()
    here = Path(__file__).resolve().parent
    for p in [here.parent, *here.parents]:
        if (p / ".inspect-tmp" / "ios_index.jsonl").exists():
            index = UA.BundleIndex(p / ".inspect-tmp" / "ios_index.jsonl")
            break
    else:
        raise SystemExit("no .inspect-tmp/ios_index.jsonl in this checkout or its parents")
    live = json.loads((a.live_dir / "index.json").read_text())
    clips_dir = a.clips or a.live_dir.parent / "screen"
    textures: dict[str, object] = {}
    clip_objs: dict[str, object] = {}
    out = {"format": "live-screens/1", "clips": {}, "textures": {}, "timelines": {}}
    for tl in sorted({t["timeline"] for t in live["timelines"]}):
        if tl not in index.by_container:
            print(f"  {tl}: not in the bundle index, skipped")
            continue
        env, _ = index.load_closure(tl)
        data = export_timeline(env, textures, clip_objs)
        if data is None:
            continue
        out["timelines"][tl] = data
        print(f"  {tl}: {', '.join(v['clip'] for v in data['videos'])} on "
              f"{', '.join(s['path'] for s in data['screens']) or 'no screen'}")
    if a.live_dir.name in BROADCAST:
        spec = BROADCAST[a.live_dir.name]
        out["timelines"][spec["timeline"]] = broadcast_timeline(index, spec, live, textures, clip_objs)
        print(f"  {spec['timeline']}: {spec['stage']}'s own clip, timed from the broadcast (BROADCAST)")
    if live.get("stage") in SCENE_SCREENS:
        spec = SCENE_SCREENS[live["stage"]]
        screens = scene_screens(index, live["stage"], spec["root"], textures)
        shown = sorted({t["timeline"] for t in live["timelines"]} - spec["except"])
        for tl in shown:
            data = out["timelines"].setdefault(tl, {"videos": [], "screens": []})
            data["screens"] += screens
            data["source"] = "broadcast"
        print(f"  {spec['root']} ({len(screens)} screens) in {len(shown)} segments' timelines (SCENE_SCREENS)")
    for name, clip in sorted(clip_objs.items()):
        out["clips"][name] = {"file": f"screen/{name}.mp4", **write_clip(clip, clips_dir / f"{name}.mp4")}
    tex_dir = a.live_dir / "screens"
    if textures:
        tex_dir.mkdir(parents=True, exist_ok=True)
    for name, t in sorted(textures.items()):
        t.image.save(tex_dir / f"{name}.png")
        ts = t.m_TextureSettings
        out["textures"][name] = {"file": f"screens/{name}.png", "wrap": [ts.m_WrapU, ts.m_WrapV]}
    path = a.live_dir / "screens.json"
    if not out["timelines"]:
        print(f"{a.live_dir.name}: no segment plays a video")
        path.unlink(missing_ok=True)
        return
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"wrote {path} ({path.stat().st_size / 1e3:.0f} kB): {len(out['timelines'])} segments, "
          f"{len(out['clips'])} clips in {clips_dir}, {len(textures)} textures")


if __name__ == "__main__":
    main()
