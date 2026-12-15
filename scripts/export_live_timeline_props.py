#!/usr/bin/env python3
"""Export the plain meshes a live's timeline prefabs carry (not screens or effects), for the choreo viewer.

Besides its effects (export_live_effects.py) and screens (export_live_screens.py), a segment's 3d_timeline prefab
can hold set pieces of its own under Root/UniqueRoot. As of the 5.1.0 dump the only ones the viewer can draw are
BGP's neon flowers, `Root/UniqueRoot/Densyoku_2603_merge` (mesh Sc_bg039_Props_Densyoku_Merge, 13,893 vertices,
URP Unlit Sc_bg039_props_Object_Unlit, opaque) in 3d_timeline_0031049391, _0031049392 and _0031098391, which keep
the venue's own flowers (Sc_bg039_props/Densyoku_Flower) off with a clipless ActivationTrack. Their colour comes
from a RendererTrack ("Wire_Densyoku (1)", renderers.json) and their height from an AnimationTrack on their
Animator (bound through the PlayableDirector's m_SceneBindings): a generic clip on the object's own Transform
(binding path 0, attribute 1 = m_LocalPosition). The two segments before the show hold them 3.5 m up; the Overture
(_0031098391) eases them from 5 m to 3.5 m over its first 104.8 s and lowers them to their place by 111 s, as the
screen above the stage goes away.

Timeline 1.7.7 plays the clip through an AnimationOffsetPlayable: localPosition = clip position + clip rotation ×
curve (AnimationPlayableAsset m_Position / m_Rotation; the track offsets are applied only with m_TrackOffset 0 and
are zero here). The clip's time is (segment time - clip start) × timeScale + clipIn, held at its ends (a clip that
doesn't loop; the TimelineClip's extrapolation Hold).

Objects with their renderer disabled (the camera rigs' LookAt markers) or never active are skipped; static-batched
ones and ones animated by anything but their localPosition are reported and left out (the mirror ball of
3d_timeline_0050092371, which also needs RS_LightBake_Ref and MirrorBallDecal).

It also exports the venue objects the scene stores inactive (so the venue export leaves them out) that a timeline's
ActivationTrack switches on, bound by name (the track name is the scene path): the hall's screen frame
`Sc_bg026_Hall_2/monita` (3 renderers, RS_LightBake_Add, which the screen renderer tracks colour). BGP's three
segments with the flowers show it, and an AnimationTrack bound by name puts its localPosition y at -14 m (under the
stage) until the Overture raises it to 0 between 104.8 s and 114.8 s, as the flowers come down. Such an object
shows inside its ActivationTrack clips; when the timeline stops its post-playback state applies (Revert in all of
them, back to inactive; Active or LeaveAsIs ending on would keep it on and is reported, the viewer only shows it
through its segment).

Writes, under <live dir>:
  timeline-props.glb   the meshes and their materials (export_live_stage.py's StageExporter: the venue's
                       material pipeline), a node per object named by its path, under a root "timeline-props"
  timeline-props.json  {"format": "live-timeline-props/1",
                        "timelines": {timeline: [{"node", "path" (under the prefab; renderers.json targets),
                          "windows": [[start, end | null]] (seconds from the segment start), "parent" (world matrix of
                          the parent), "rest" (local matrix; both glTF space, column-major),
                          "curve": {"times": segment seconds, "position": [[x, y, z]] localPosition, glTF space}?,
                          "venue": true (a venue object: "path" is its scene path, its node a group whose children
                          are its renderers, named by their scene paths)?}]}}
(both removed when no timeline has any). No stand-in timelines (export_live_lighting.py --stand-in-stages): a stand-in's
props are its own stage's (BGP's Overture standing in for 撫子祭's would draw stage 39's flowers over 撫子祭's banners,
which the broadcast doesn't show at 756-764 s).

Usage (main checkout's uv environment):
  uv run --with pygltflib python -I scripts/export_live_timeline_props.py public/assets/live/fes-20260330
The dump is untrusted input: always run with `python -I`.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
import pygltflib as G

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import unity_assets as UA  # noqa: E402
from export_live_effects import Prefab, activation_windows, q2m, r6, windows_of  # noqa: E402
from export_live_lighting import TimelineReader, export_activation, prefab_bound  # noqa: E402
from export_live_screens import MOVIE_SHADERS  # noqa: E402
from export_live_stage import StageExporter  # noqa: E402

FLIP = np.diag([-1.0, 1.0, 1.0, 1.0])  # Unity <-> glTF (x mirrored)


def gltf_matrix(m: np.ndarray) -> list[float]:
    return [r6(float(v)) for v in (FLIP @ m @ FLIP).T.reshape(-1)]


def position_tracks(rd: TimelineReader, env) -> tuple[dict, dict]:
    """Prefab GameObject pid, or a venue object's scene path (a track bound by name) -> [(root time of the clip's
    start, end, clip asset typetree, clip typetree, timeScale, clipIn)] for AnimationTracks whose clips drive only
    the object's localPosition; and the same keys -> why an object's animation isn't played."""
    bind = {}
    for d in (o for o in env.objects if o.type.name == "PlayableDirector"):
        for b in d.read_typetree().get("m_SceneBindings", []):
            k, v = (b["key"], b["value"]) if isinstance(b, dict) else (b[0], b[1])
            bind[k.get("m_PathID")] = v
    ok: dict[int, list] = {}
    bad: dict[int, str] = {}
    for tl_tt, off, end in rd.sub_timelines():
        for o, tt in rd.tracks(tl_tt):
            if rd.script(o) != "AnimationTrack":
                continue
            animator = rd.get(bind.get(o.path_id) or {})
            if animator is not None and animator.type.name != "Animator":
                continue
            # bound by name to a venue object when not to a prefab Animator (renderers.json plays the probes' tracks)
            go = animator.read_typetree()["m_GameObject"]["m_PathID"] if animator is not None else tt.get("m_Name", "")
            if tt.get("m_InfiniteClip", {}).get("m_PathID"):
                bad[go] = "infinite clip (recorded on the track)"
                continue
            for c in tt.get("m_Clips", []):
                at = rd.get(c["m_Asset"]).read_typetree()
                clip = rd.get(at["m_Clip"])
                ct = clip.read_typetree() if clip else None
                binds = [(b["path"], b["attribute"], b["typeID"]) for b in ct["m_ClipBindingConstant"]["genericBindings"]] if ct else []
                if binds != [(0, 1, 4)]:
                    bad[go] = f"clip bindings {binds} (only the object's own localPosition is played)"
                    continue
                s = off + c["m_Start"]
                ok.setdefault(go, []).append((s, min(s + c["m_Duration"], end), at, ct, c.get("m_TimeScale", 1.0),
                                              c.get("m_ClipIn", 0.0)))
    return ok, bad


def curve(clips: list) -> dict:
    """The object's localPosition at the clips' frames (glTF space), in segment seconds; points a straight line
    through their neighbours reproduces to 1 mm dropped."""
    times, pos = [], []
    for s, e, at, ct, scale, clip_in in sorted(clips, key=lambda c: c[0]):
        ft, vals, _ = UA.decode_clip(ct)
        length = ft[-1]
        off = np.array([at["m_Position"][k] for k in "xyz"])
        rot = q2m(at["m_Rotation"])
        # the clip's frames within [s, e], plus both ends (held)
        local = np.concatenate([[clip_in], ft[(ft > clip_in) & (ft < clip_in + (e - s) * scale)], [clip_in + (e - s) * scale]])
        local = np.clip(local, 0.0, length)
        p = np.stack([np.interp(local, ft, vals[i]) for i in range(3)], axis=1) @ rot.T + off
        times += list(s + (local - clip_in) / scale)
        pos += [[-x, y, z] for x, y, z in p]
    t, p = np.array(times), np.array(pos)
    # greedy: from each kept point, the farthest point the straight line to which passes within 1 mm of every
    # point in between
    keep, a = [0], 0
    while a < len(t) - 1:
        b = a + 1
        while b + 1 < len(t):
            f = (t[a + 1:b + 1] - t[a]) / max(t[b + 1] - t[a], 1e-9)
            if np.abs(p[a] + f[:, None] * (p[b + 1] - p[a]) - p[a + 1:b + 1]).max() > 1e-3:
                break
            b += 1
        keep.append(b)
        a = b
    return {"times": [r6(t[i]) for i in keep], "position": [[round(float(v), 4) for v in p[i]] for i in keep]}


def shader_of(mat_obj) -> str:
    m = mat_obj.read()
    return m.m_Shader.read().m_ParsedForm.m_Name if m.m_Shader.m_PathID else ""


class Venue:
    """The live's stage scene: its GameObject tree by full scene path, and its MeshFilters."""

    def __init__(self, index, stage: str):
        from export_live_costume import load_closure
        self.env, _, _, _ = load_closure(index, f"Assets/school-resources/AssetBundles/Live/3d/Scenes/{stage}.unity")
        self.pf = Prefab(self.env)
        self.filters = {o.read_typetree()["m_GameObject"]["m_PathID"]: o for o in self.env.objects if o.type.name == "MeshFilter"}
        self.by_path = {self.full(tp): tp for tp in self.pf.tr if self.pf.gid(tp) in self.pf.tt}

    def full(self, tp: int) -> str:
        return "/".join(reversed([self.pf.tt[self.pf.gid(t)]["m_Name"] for t in self.pf.chain(tp)]))

    def active(self, tp: int) -> bool:
        return bool(self.pf.tt[self.pf.gid(tp)]["m_IsActive"])

    def renderers(self, top: int) -> list[int]:
        """Transforms under `top` (itself included) with a MeshRenderer, every object between them active."""
        out, stack = [], [top]
        while stack:
            tp = stack.pop()
            if tp != top and not self.active(tp):
                continue
            if "MeshRenderer" in self.pf.components(self.pf.gid(tp)) and self.pf.gid(tp) in self.filters:
                out.append(tp)
            stack += [c["m_PathID"] for c in self.pf.tr[tp]["m_Children"] if c["m_PathID"] in self.pf.tr]
        return out


def venue_windows(acts: list[dict], path: str) -> list | None:
    """Segment-time windows in which the venue object at `path` is active, from its ActivationTracks: inside their
    clips while the sub-timeline plays; after it, post-playback Active or LeaveAsIs keep it on (to the segment's end,
    null), Inactive and Revert (it was inactive) leave it off."""
    spans = []
    for a in acts:
        spans += [list(c) for c in a["clips"]]
        end = a["window"][1]
        ends_on = any(c[1] >= (end if end is not None else math.inf) - 1e-4 for c in a["clips"])
        if a["post"] == 0 or (a["post"] == 3 and ends_on):
            print(f"    {path}: stays active after its timeline (post-playback {a['post']}), shown to the segment's end")
            spans.append([end if end is not None else 0.0, math.inf])
    windows = []
    for s, e in sorted(spans):
        if windows and s <= windows[-1][1] + 1e-6:
            windows[-1][1] = max(windows[-1][1], e)
        else:
            windows.append([s, e])
    return [[r6(s), None if math.isinf(e) else r6(e)] for s, e in windows]


def export_venue_objects(env, rd: TimelineReader, venue: Venue, anims: dict, unplayed: dict, exporter: StageExporter,
                         nodes: list, seen: dict) -> list:
    """The venue objects stored inactive that this timeline's name-bound ActivationTracks switch on."""
    bound = prefab_bound(env, rd)
    acts: dict[str, list] = {}
    for (tl_tt, offset, end), begin in zip(rd.sub_timelines(), rd.begins):
        for o, tt in rd.tracks(tl_tt):
            name = tt.get("m_Name", "")
            if rd.script(o) == "ActivationTrack" and o.path_id not in bound and not name.startswith("Root/"):
                acts.setdefault(name, []).append(export_activation(tt, offset, begin, end))
    out = []
    pf = venue.pf
    for path, list_ in acts.items():
        top = venue.by_path.get(path)
        if top is None or venue.active(top):
            continue  # not in the scene, or the venue export has it (venueActivations.ts switches it)
        if not all(venue.active(t) for t in pf.chain(top)[1:]):
            print(f"    {path}: under an inactive object no track switches on, left out")
            continue
        windows = venue_windows(list_, path)
        if not windows:
            continue
        if path in unplayed:
            print(f"    {path}: {unplayed[path]}, left out")
            continue
        rends = venue.renderers(top)
        entry = {"path": path, "venue": True, "windows": windows,
                 "parent": gltf_matrix(pf.world(pf.parent(top)) if pf.parent(top) in pf.tr else np.eye(4)),
                 "rest": gltf_matrix(pf.local(top))}
        if path in anims:
            entry["curve"] = curve(anims[path])
        key = ("venue", path)
        if key not in seen:
            group = G.Node(name=path, children=[])
            inv = np.linalg.inv(pf.world(top))
            kids = []
            for tp in rends:
                rpath = venue.full(tp)
                mr = pf.components(pf.gid(tp))["MeshRenderer"]
                rtt = mr.read_typetree()
                if not rtt.get("m_Enabled", 1):
                    continue
                if rtt.get("m_StaticBatchInfo", {}).get("subMeshCount", 0):
                    print(f"    {rpath}: static-batched, left out")
                    continue
                child = G.Node(name=rpath, children=[], matrix=gltf_matrix(inv @ pf.world(tp)))
                exporter.renderer(mr, venue.filters[pf.gid(tp)], child, rpath, set(), [])
                if child.mesh is not None:
                    nodes.append(child)
                    kids.append(len(nodes) - 1)
            if not kids:
                print(f"    {path}: no renderer to draw, left out")
                continue
            group.children = kids
            nodes.append(group)
            nodes[0].children.append(len(nodes) - 1)
            seen[key] = path
            print(f"    {path}: {len(kids)} renderers (venue, stored inactive){', moved by its AnimationTrack' if 'curve' in entry else ''}")
        out.append({"node": seen[key], **entry})
    return out


def export_timeline(env, exporter: StageExporter, nodes: list, seen: dict, venue: Venue | None) -> list:
    rd = TimelineReader(env)
    pf = Prefab(env)
    filters = {o.read_typetree()["m_GameObject"]["m_PathID"]: o for o in env.objects if o.type.name == "MeshFilter"}
    acts = activation_windows(rd, env)
    anims, unplayed = position_tracks(rd, env)
    out = export_venue_objects(env, rd, venue, anims, unplayed, exporter, nodes, seen) if venue else []
    for go_pid in pf.go:
        mr = pf.components(go_pid).get("MeshRenderer")
        if mr is None or go_pid not in filters:
            continue
        tp = pf.go_tr[go_pid]
        path = pf.path(tp)
        if not path.startswith("Root/UniqueRoot/") or "/Effect/" in path:
            continue
        rtt = mr.read_typetree()
        mats = [pf.by_pid.get(m.get("m_PathID")) for m in rtt.get("m_Materials", [])]
        shaders = [shader_of(m) if m else "" for m in mats]
        if any(s in MOVIE_SHADERS for s in shaders):
            continue  # a screen (export_live_screens.py)
        if not rtt.get("m_Enabled", 1):
            continue  # the camera rigs' LookAt markers
        if rtt.get("m_StaticBatchInfo", {}).get("subMeshCount", 0):
            print(f"    {path}: static-batched, left out")
            continue
        windows, _ = windows_of(pf, acts, tp)
        if not windows:
            continue
        moved = [pf.gid(t) for t in pf.chain(tp) if pf.gid(t) in unplayed]
        if moved:
            print(f"    {path}: {unplayed[moved[0]]}, left out")
            continue
        if any(pf.gid(t) in anims for t in pf.chain(tp)[1:]):
            print(f"    {path}: an ancestor is animated, left out")
            continue
        parent = pf.world(pf.parent(tp)) if pf.parent(tp) in pf.tr else np.eye(4)
        entry = {"path": path, "windows": [[s, None if math.isinf(e) else e] for s, e in windows],
                 "parent": gltf_matrix(parent), "rest": gltf_matrix(pf.local(tp))}
        if go_pid in anims:
            entry["curve"] = curve(anims[go_pid])
        # one node per distinct object: the same flowers in three timelines are one mesh in the GLB
        key = (path, filters[go_pid].read().m_Mesh.read().m_Name, tuple(m.read().m_Name if m else "" for m in mats))
        if key not in seen:
            name = path if path not in {k[0] for k in seen} else f"{path} ({len(seen)})"
            node = G.Node(name=name, children=[])
            exporter.renderer(mr, filters[go_pid], node, path, set(), [])
            if node.mesh is None:
                print(f"    {path}: no mesh in the bundles, left out")
                continue
            nodes.append(node)
            nodes[0].children.append(len(nodes) - 1)
            seen[key] = name
            print(f"    {path}: {', '.join(sorted(set(shaders)))}{', moved by its AnimationTrack' if 'curve' in entry else ''}")
        out.append({"node": seen[key], **entry})
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live_dir", type=Path, help="live folder with index.json (timeline-props.* are written here)")
    a = ap.parse_args()
    here = Path(__file__).resolve().parent
    for p in [here.parent, *here.parents]:
        if (p / ".inspect-tmp" / "ios_index.jsonl").exists():
            index = UA.BundleIndex(p / ".inspect-tmp" / "ios_index.jsonl")
            break
    else:
        raise SystemExit("no .inspect-tmp/ios_index.jsonl in this checkout or its parents")
    live = json.loads((a.live_dir / "index.json").read_text())
    exporter = StageExporter("timeline-props", None, [])
    g = exporter.out.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)]
    nodes = [G.Node(name="timeline-props", children=[])]
    seen: dict = {}
    out: dict = {"format": "live-timeline-props/1", "timelines": {}}
    venue = Venue(index, live["stage"]) if live.get("stage") else None
    for tl in sorted({t["timeline"] for t in live["timelines"]}):
        if tl not in index.by_container:
            print(f"  {tl}: not in the bundle index, skipped")
            continue
        env, _ = index.load_closure(tl)
        exporter.env = env
        props = export_timeline(env, exporter, nodes, seen, venue)
        if props:
            out["timelines"][tl] = props
            print(f"  {tl}: {', '.join(p['path'] for p in props)}")
    glb, path = a.live_dir / "timeline-props.glb", a.live_dir / "timeline-props.json"
    if not out["timelines"]:
        print(f"{a.live_dir.name}: no timeline carries a mesh of its own")
        glb.unlink(missing_ok=True)
        path.unlink(missing_ok=True)
        return
    g.nodes = nodes
    g.scenes = [G.Scene(name="timeline-props", nodes=[0])]
    g.scene = 0
    exporter.out.save(glb)
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"wrote {path} and {glb.name} ({glb.stat().st_size / 1e6:.1f} MB): {len(seen)} objects in "
          f"{len(out['timelines'])} timelines")


if __name__ == "__main__":
    main()
