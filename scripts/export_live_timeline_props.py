#!/usr/bin/env python3
"""Export the meshes a live's timeline prefabs carry (not screens or effects), for the choreo viewer.

Besides its effects (export_live_effects.py) and screens (export_live_screens.py), a segment's 3d_timeline prefab
can hold set pieces of its own under Root/UniqueRoot. As of the 5.1.0 dump there are two. 竜胆祭's mirror ball
(3d_timeline_0050092371, BLAST!!): MirrorBall_anm (Sphere, Discosphere, Ball_Wirer; RS_LightBake_Ref with a
custom reflection probe of its own, Sc_bg0023_Reflection Probe-reflectionHDR_MirrorBall, whose intensity a track
animates from 0.001 through 1.5 to 8 while the dots show) lowered from 7.2 m to 4.2 m over the segment's first 5 s,
its wire's scale stretching from 10 to -1150 to reach the ceiling, spun once (-360° about y) from 157.4 s to 194.5 s
and raised again; GameObject_Wall_A (five Inspix/InGame/Light/MirrorBallDecal boxes, 15 × 6.5 × 15, around the
ball, switched on for those 37 s and spun with it) throws its dots on the hall, their _Color fading in and out
(0.688, 0.819, 1, alpha 0 → 1 → 0). And BGP's neon flowers, `Root/UniqueRoot/Densyoku_2603_merge` (mesh Sc_bg039_Props_Densyoku_Merge, 13,893 vertices,
URP Unlit Sc_bg039_props_Object_Unlit, opaque) in 3d_timeline_0031049391, _0031049392 and _0031098391, which keep
the venue's own flowers (Sc_bg039_props/Densyoku_Flower) off with a clipless ActivationTrack. Their colour comes
from a RendererTrack ("Wire_Densyoku (1)", renderers.json) and their height from an AnimationTrack on their
Animator (bound through the PlayableDirector's m_SceneBindings): a generic clip on the object's own Transform
(binding path 0, attribute 1 = m_LocalPosition). The two segments before the show hold them 3.5 m up; the Overture
(_0031098391) eases them from 5 m to 3.5 m over its first 104.8 s and lowers them to their place by 111 s, as the
screen above the stage goes away.

Timeline 1.7.7 plays a clip that moves the root transform through an AnimationOffsetPlayable: position = clip position
+ clip rotation × curve, rotation = clip rotation × curve (AnimationPlayableAsset.CreatePlayable / ShouldApplyOffset,
TrackOffset ApplyTransformOffsets; the track offsets are zero here). The clip's time is (segment time - clip start)
× timeScale + clipIn, held at its ends (a clip that doesn't loop; the TimelineClip's extrapolation Hold) and over
the gap to the next clip. Overlapping clips (the mirror ball's 0.67 s at 187.7 s, its probe's) take the later one;
Timeline blends them over the overlap. Played: an object's own Transform (localPosition, localRotation or its
euler angles, localScale), its renderer's material colours (attribute = CRC32(name) & 0x0FFFFFFF | component << 28),
a reflection probe's m_IntensityMultiplier.

Objects with their renderer disabled (the camera rigs' LookAt markers) or never active are skipped; static-batched
ones and ones animated by anything else are reported and left out.

It also exports the venue objects the scene stores inactive (so the venue export leaves them out) that a timeline's
ActivationTrack switches on, bound by name (the track name is the scene path): the hall's screen frame
`Sc_bg026_Hall_2/monita` (2 renderers drawn, Screen_Base and Screen, RS_LightBake_Add, which the screen renderer
tracks colour; Screen_Movie is stored inactive too and no track turns it on). BGP's three segments with the flowers
show it, and an AnimationTrack bound by name puts its localPosition y at -14 m (under the stage) until the Overture
raises it to 0 between 104.8 s and 114.8 s, as the flowers come down. When such an object is active, the viewer
works out from renderers.json's activations (venueActivations.ts, from an inactive start), so the state carries
across segments as in the game; the entries here give its place per timeline.

Writes, under <live dir>:
  timeline-props.glb   the meshes and their materials (export_live_stage.py's StageExporter: the venue's
                       material pipeline): per object under Root/UniqueRoot a node tree named "<path>" (at its rest
                       place in the world) with "<path>|<child path>" below, under a root "timeline-props"; the
                       prefabs' reflection probes in scenes[0].extras.reflectionProbes (as the stage GLBs')
  timeline-props.json  {"format": "live-timeline-props/2" (2026-12-15: node trees and "curves"; /1 had "curve"),
                        "timelines": {timeline: [{"node", "path" (under the prefab; renderers.json targets),
                          "windows": [[start, end | null]] (seconds from the segment start), "nodeWindows": {renderer
                          path: windows}? (its own, when narrower), "parent" (world matrix of the parent), "rest"
                          (local matrix; both glTF space, column-major),
                          "curves": {path: {"times": segment seconds, "position"?, "rotation" (x, y, z, w)?,
                            "scale"?}}? (glTF space; the object's and the objects under it),
                          "materialCurves": {renderer path: {property: {"times", "values": [[r, g, b, a]]}}}?,
                          "probeCurves": {probe path: {"times", "intensity"}}?,
                          "venue": true (a venue object: "path" is its scene path, its node a group whose children
                          are its renderers, named by their scene paths; no "windows": renderers.json's activations
                          say when it's on)?}]}}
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
import zlib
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


TRANSFORM = 4  # typeID of Transform bindings: attribute 1 m_LocalPosition, 2 m_LocalRotation, 3 m_LocalScale, 4 euler
RENDERER = 23  # Renderer: a material property, attribute (CRC32(name) & 0x0FFFFFFF) | component << 28 (4..7 = r..a)
PROBE = 215  # ReflectionProbe
PROBE_INTENSITY = zlib.crc32(b"m_IntensityMultiplier")
CHANNELS = {1: 3, 2: 4, 3: 3, 4: 3}  # curves per Transform attribute


def channels(ct: dict) -> list[tuple[int, int, int]]:
    """(typeID, attribute, component) of each of a clip's curves, in curve order (UA.decode_clip's rows)."""
    out = []
    for b in ct["m_ClipBindingConstant"]["genericBindings"]:
        n = CHANNELS.get(b["attribute"], 1) if b["typeID"] == TRANSFORM else 1
        out += [(b["typeID"], b["attribute"], k) for k in range(n)]
    return out


def anim_tracks(rd: TimelineReader, env) -> tuple[dict, dict]:
    """Prefab GameObject pid, or a venue object's scene path (a track bound by name) -> its AnimationTracks, each a
    list of clips [(root time of the clip's start, end, clip asset typetree, clip typetree, timeScale, clipIn)], when
    they drive only what the viewer plays: the object's own Transform (localPosition, rotation, scale), its renderer's
    material colours, or a reflection probe's intensity; and the same keys -> why an object's animation isn't played."""
    bind = {}
    for d in (o for o in env.objects if o.type.name == "PlayableDirector"):
        for b in d.read_typetree().get("m_SceneBindings", []):
            k, v = (b["key"], b["value"]) if isinstance(b, dict) else (b[0], b[1])
            bind[k.get("m_PathID")] = v
    ok: dict = {}
    bad: dict = {}
    for tl_tt, off, end in rd.sub_timelines():
        for o, tt in rd.tracks(tl_tt):
            if rd.script(o) != "AnimationTrack":
                continue
            animator = rd.get(bind.get(o.path_id) or {})
            if animator is not None and animator.type.name != "Animator":
                continue
            # bound by name to a venue object when not to a prefab Animator (renderers.json plays the venue probes')
            go = animator.read_typetree()["m_GameObject"]["m_PathID"] if animator is not None else tt.get("m_Name", "")
            if tt.get("m_InfiniteClip", {}).get("m_PathID"):
                bad[go] = "infinite clip (recorded on the track)"
                continue
            track = []
            for c in tt.get("m_Clips", []):
                at = rd.get(c["m_Asset"]).read_typetree()
                clip = rd.get(at["m_Clip"])
                ct = clip.read_typetree() if clip else None
                binds = [(b["path"], b["attribute"], b["typeID"]) for b in ct["m_ClipBindingConstant"]["genericBindings"]] if ct else []
                if not binds or any(p != 0 or not (t == TRANSFORM and a in CHANNELS or t == RENDERER and a >> 28 in (4, 5, 6, 7)
                                                   or t == PROBE and a == PROBE_INTENSITY) for p, a, t in binds):
                    bad[go] = f"clip bindings {binds} (the viewer plays the object's own Transform, material colours, probe intensity)"
                    continue
                s = off + c["m_Start"]
                track.append((s, min(s + c["m_Duration"], end), at, ct, c.get("m_TimeScale", 1.0), c.get("m_ClipIn", 0.0)))
            if track:
                ok.setdefault(go, []).append(track)
    return ok, bad


def one_track(tracks: list, kind: int, what: str) -> list:
    """The clips of the track that animates bindings of typeID `kind` (the last such track when several do: a later
    track overrides an earlier one where both play)."""
    found = [t for t in tracks if any(ch[0] == kind for c in t for ch in channels(c[3]))]
    if len(found) > 1:
        print(f"    {what}: {len(found)} tracks animate it, the last one played")
    return found[-1] if found else []


def sample(clips: list) -> list[tuple[float, dict, dict, bool]]:
    """(segment time, {(typeID, attribute, component): value}, the clip asset, whether the clip moves the root
    transform) at each of one track's clips' frames within its span and both its ends, held (extrapolation Hold) until
    the next clip starts. Where clips overlap the later one is taken (Timeline would blend them over the overlap)."""
    clips = sorted(clips, key=lambda c: c[0])
    out = []
    for i, (s, e, at, ct, scale, clip_in) in enumerate(clips):
        nxt = clips[i + 1][0] if i + 1 < len(clips) else math.inf
        e = min(e, nxt)
        if e <= s:
            continue
        ft, vals, _ = UA.decode_clip(ct)
        ch = channels(ct)
        root = any(t == TRANSFORM and a in (1, 2, 4) for t, a, _k in ch)
        local = np.concatenate([[clip_in], ft[(ft > clip_in) & (ft < clip_in + (e - s) * scale)], [clip_in + (e - s) * scale]])
        local = np.clip(local, 0.0, ft[-1])
        for lt in local:
            out.append((s + (lt - clip_in) / scale, {c: float(np.interp(lt, ft, vals[k])) for k, c in enumerate(ch)}, at, root))
        if math.isfinite(nxt) and nxt - e > 1e-3:
            out.append((nxt - 1e-4, *out[-1][1:]))
    out.sort(key=lambda x: x[0])
    return out


def simplify(t: np.ndarray, v: np.ndarray, tol: float) -> list[int]:
    """Indices to keep: from each kept point, the farthest point the straight line to which passes within `tol` of
    every point in between (per component)."""
    keep, a = [0], 0
    while a < len(t) - 1:
        b = a + 1
        while b + 1 < len(t):
            f = (t[a + 1:b + 1] - t[a]) / max(t[b + 1] - t[a], 1e-9)
            if np.abs(v[a] + f[:, None] * (v[b + 1] - v[a]) - v[a + 1:b + 1]).max() > tol:
                break
            b += 1
        keep.append(b)
        a = b
    return keep


def euler_q(x: float, y: float, z: float) -> np.ndarray:
    """Unity's Quaternion.Euler (degrees; Z, then X, then Y), x, y, z, w."""
    def axis(deg, i):
        q = np.zeros(4)
        q[i], q[3] = math.sin(math.radians(deg) / 2), math.cos(math.radians(deg) / 2)
        return q
    return UA.qmul(UA.qmul(axis(y, 1), axis(x, 0)), axis(z, 2))


def transform_curve(clips: list, rest: dict) -> dict | None:
    """The object's local position / rotation / scale (glTF space) at the clips' samples, in segment seconds. Timeline
    1.7.7 with m_TrackOffset 0 (ApplyTransformOffsets; the track offsets are zero here) puts a clip that moves the root
    transform through an AnimationOffsetPlayable: position = clip position + clip rotation × curve, rotation = clip
    rotation × curve (AnimationPlayableAsset.CreatePlayable, ShouldApplyOffset). What a clip doesn't animate keeps the
    object's own value."""
    smp = [x for x in sample(clips) if any(k[0] == TRANSFORM for k in x[1])]
    if not smp:
        return None
    attrs = {k[1] for _t, v, _a, _r in smp for k in v if k[0] == TRANSFORM}
    rp = np.array([rest["m_LocalPosition"][k] for k in "xyz"])
    rq = np.array([rest["m_LocalRotation"][k] for k in "xyzw"])
    rs = np.array([rest["m_LocalScale"][k] for k in "xyz"])
    times, pos, rot, scl = [], [], [], []
    for t, v, at, root in smp:
        p = np.array([v[(TRANSFORM, 1, k)] for k in range(3)]) if (TRANSFORM, 1, 0) in v else rp
        if (TRANSFORM, 2, 0) in v:
            q = np.array([v[(TRANSFORM, 2, k)] for k in range(4)])
        elif (TRANSFORM, 4, 0) in v:
            q = euler_q(*(v[(TRANSFORM, 4, k)] for k in range(3)))
        else:
            q = rq
        sc = np.array([v[(TRANSFORM, 3, k)] for k in range(3)]) if (TRANSFORM, 3, 0) in v else rs
        if root:
            oq = np.array([at["m_Rotation"][k] for k in "xyzw"])
            p = np.array([at["m_Position"][k] for k in "xyz"]) + q2m(at["m_Rotation"]) @ p
            q = UA.qmul(oq, q)
        q = q / np.linalg.norm(q)
        if rot and np.dot(rot[-1], [q[0], -q[1], -q[2], q[3]]) < 0:
            q = -q  # keep the samples on one side, for interpolation
        times.append(t)
        pos.append([-p[0], p[1], p[2]])
        rot.append([q[0], -q[1], -q[2], q[3]])
        scl.append(list(sc))
    t = np.array(times)
    cols, out = [], {}
    if 1 in attrs:
        cols.append(("position", np.array(pos)))
    if attrs & {2, 4}:
        cols.append(("rotation", np.array(rot)))
    if 3 in attrs:
        cols.append(("scale", np.array(scl)))
    keep = simplify(t, np.concatenate([c for _n, c in cols], axis=1), 1e-3)
    out["times"] = [r6(t[i]) for i in keep]
    for name, c in cols:
        out[name] = [[round(float(x), 5) for x in c[i]] for i in keep]
    return out


def material_curves(clips: list, mats: list) -> dict | None:
    """{property: {"times", "values": [[r, g, b, a]]}} for the material colours the clips animate (Unity's own
    values for the components they don't), resolved against the renderer's materials' colour names."""
    smp = [x for x in sample(clips) if any(k[0] == RENDERER for k in x[1])]
    if not smp:
        return None
    names = {}
    for m in mats:
        for name, c in (m.read_typetree()["m_SavedProperties"]["m_Colors"] if m else []):
            names[zlib.crc32(name.encode()) & 0x0FFFFFFF] = (name, [c[k] for k in "rgba"])
    out = {}
    for h in {k[1] & 0x0FFFFFFF for _t, v, _a, _r in smp for k in v if k[0] == RENDERER}:
        if h not in names:
            print(f"    material property hash {h:#x}: not a colour of the renderer's materials, left out")
            continue
        name, own = names[h]
        t = np.array([x[0] for x in smp])
        vals = np.array([[x[1].get((RENDERER, h | ch << 28, 0), own[ch - 4]) for ch in (4, 5, 6, 7)] for x in smp])
        keep = simplify(t, vals, 1e-3)
        out[name] = {"times": [r6(t[i]) for i in keep], "values": [[round(float(x), 4) for x in vals[i]] for i in keep]}
    return out or None


def probe_curve(clips: list) -> dict | None:
    """{"times", "intensity"}: a reflection probe's m_IntensityMultiplier at the clips' samples."""
    smp = [x for x in sample(clips) if (PROBE, PROBE_INTENSITY, 0) in x[1]]
    if not smp:
        return None
    t = np.array([x[0] for x in smp])
    v = np.array([[x[1][(PROBE, PROBE_INTENSITY, 0)]] for x in smp])
    keep = simplify(t, v, 1e-3)
    return {"times": [r6(t[i]) for i in keep], "intensity": [round(float(v[i, 0]), 4) for i in keep]}


def curve(clips: list) -> dict:
    """A venue object's localPosition curve (transform_curve without its own rest values: position only)."""
    return transform_curve(clips, {"m_LocalPosition": {"x": 0, "y": 0, "z": 0}, "m_LocalRotation": {"x": 0, "y": 0, "z": 0, "w": 1},
                                   "m_LocalScale": {"x": 1, "y": 1, "z": 1}})


def shader_of(mat_obj) -> str:
    m = mat_obj.read()
    return m.m_Shader.read().m_ParsedForm.m_Name if m.m_Shader.m_PathID else ""


class Venue:
    """The live's stage scene: its GameObject tree by full scene path, and its MeshFilters."""

    @staticmethod
    def load(index, stage: str | None) -> Venue | None:
        container = f"Assets/school-resources/AssetBundles/Live/3d/Scenes/{stage}.unity"
        if not stage or container not in index.by_container:
            print(f"  venue {stage}: not in the bundle index, its inactive objects left out")
            return None
        return Venue(index, container)

    def __init__(self, index, container: str):
        from export_live_costume import load_closure
        self.env, _, _, _ = load_closure(index, container)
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
        if top is None:
            continue
        above = [venue.full(t) for t in pf.chain(top)[1:] if not venue.active(t)]
        if above:
            print(f"    {path}: under {above[-1]}, stored inactive, which the viewer doesn't switch on; left out")
            continue
        if venue.active(top):
            continue  # the venue export has it (venueActivations.ts switches it)
        if not any(a["clips"] or a["post"] == 0 for a in list_):
            continue  # this timeline keeps it off
        if path in unplayed:
            print(f"    {path}: {unplayed[path]}, left out")
            continue
        if any(ch[0] != TRANSFORM for t in anims.get(path, []) for c in t for ch in channels(c[3])):
            print(f"    {path}: its tracks animate more than its Transform (not played on venue objects), left out")
            continue
        rends = venue.renderers(top)
        entry = {"path": path, "venue": True,
                 "parent": gltf_matrix(pf.world(pf.parent(top)) if pf.parent(top) in pf.tr else np.eye(4)),
                 "rest": gltf_matrix(pf.local(top))}
        if path in anims and (c := curve(one_track(anims[path], TRANSFORM, path))):
            entry["curves"] = {path: c}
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
            print(f"    {path}: {len(kids)} renderers (venue, stored inactive){', moved by its AnimationTrack' if 'curves' in entry else ''}")
        out.append({"node": seen[key], **entry})
    return out


def export_timeline(env, exporter: StageExporter, nodes: list, seen: dict, venue) -> list:
    """`venue`: () -> the live's Venue (loaded on first use) or None."""
    rd = TimelineReader(env)
    pf = Prefab(env)
    filters = {o.read_typetree()["m_GameObject"]["m_PathID"]: o for o in env.objects if o.type.name == "MeshFilter"}
    probes = {o.read_typetree()["m_GameObject"]["m_PathID"]: o for o in env.objects if o.type.name == "ReflectionProbe"}
    acts = activation_windows(rd, env)
    anims, unplayed = anim_tracks(rd, env)
    v = venue()
    out = export_venue_objects(env, rd, v, anims, unplayed, exporter, nodes, seen) if v else []
    # the renderers to draw, by the object under Root/UniqueRoot they belong to (each such object is one entry)
    tops: dict[int, list] = {}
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
        if any((shader_of(m) if m else "") in MOVIE_SHADERS for m in mats):
            continue  # a screen (export_live_screens.py)
        if not rtt.get("m_Enabled", 1):
            continue  # the camera rigs' LookAt markers
        if rtt.get("m_StaticBatchInfo", {}).get("subMeshCount", 0):
            print(f"    {path}: static-batched, left out")
            continue
        if not windows_of(pf, acts, tp)[0]:
            continue
        chain = pf.chain(tp)  # tp up to the prefab root
        why = next((unplayed[pf.gid(t)] for t in chain if pf.gid(t) in unplayed), None)
        if why:
            print(f"    {path}: {why}, left out")
            continue
        top = next(t for t in chain if pf.path(t).count("/") == 2)  # the object right under Root/UniqueRoot
        if any(pf.gid(t) in anims for t in chain[chain.index(top) + 1:]):
            print(f"    {path}: Root or UniqueRoot is animated (not played), left out")
            continue
        tops.setdefault(top, []).append(tp)
    for top, rends in tops.items():
        tpath = pf.path(top)
        windows, _ = windows_of(pf, acts, top)
        # the objects from the top object down to each renderer, and the probes under it
        keep = {t for r in rends for t in pf.chain(r)[:pf.chain(r).index(top) + 1]}
        prb = [pid for pid, o in probes.items() if pid in pf.go_tr and top in pf.chain(pf.go_tr[pid])]
        for pid in prb:
            keep |= set(pf.chain(pf.go_tr[pid])[:pf.chain(pf.go_tr[pid]).index(top) + 1])
        entry = {"path": tpath, "windows": [[s, None if math.isinf(e) else e] for s, e in windows],
                 "parent": gltf_matrix(pf.world(pf.parent(top))), "rest": gltf_matrix(pf.local(top))}
        curves, mcurves, pcurves, nwin = {}, {}, {}, {}
        for t in keep:
            g = pf.gid(t)
            if g in anims:
                c = transform_curve(one_track(anims[g], TRANSFORM, pf.path(t)), pf.tr[t])
                if c:
                    curves[pf.path(t)] = c
                if t in rends:
                    m = material_curves(one_track(anims[g], RENDERER, pf.path(t)), [pf.by_pid.get(x.get("m_PathID")) for x in
                                        pf.components(g)["MeshRenderer"].read_typetree().get("m_Materials", [])])
                    if m:
                        mcurves[pf.path(t)] = m
                if g in probes:
                    c = probe_curve(one_track(anims[g], PROBE, pf.path(t)))
                    if c:
                        pcurves[pf.path(t)] = c
            w, _ = windows_of(pf, acts, t)
            if t in rends and w != windows:
                nwin[pf.path(t)] = [[s, None if math.isinf(e) else e] for s, e in w]
        if curves:
            entry["curves"] = curves
        if mcurves:
            entry["materialCurves"] = mcurves
        if pcurves:
            entry["probeCurves"] = pcurves
        if nwin:
            entry["nodeWindows"] = nwin
        # one node tree per distinct object: the same flowers in three timelines are one mesh in the GLB
        key = (tpath, tuple(sorted((pf.path(r), filters[pf.gid(r)].read().m_Mesh.read().m_Name,
                                    tuple((m.read().m_Name if (m := pf.by_pid.get(x.get("m_PathID"))) else "")
                                          for x in pf.components(pf.gid(r))["MeshRenderer"].read_typetree().get("m_Materials", [])))
                                   for r in rends)))
        if key not in seen:
            name = tpath if tpath not in {k[0] for k in seen} else f"{tpath} ({len(seen)})"
            built: dict[int, int] = {}

            def build(t: int) -> int | None:
                """The glTF node of the object at t (its local matrix; its mesh; its kept children)."""
                g = pf.gid(t)
                # the top object at its rest place in the world (the viewer moves it; its probe is picked by bounds there)
                node = G.Node(name=name if t == top else f"{name}|{pf.path(t)}", children=[],
                              matrix=gltf_matrix(pf.world(t) if t == top else pf.local(t)))
                if t in rends:
                    exporter.renderer(pf.components(g)["MeshRenderer"], filters[g], node, pf.path(t), set(), [])
                kids = [k for c in pf.tr[t]["m_Children"] if c["m_PathID"] in keep and (k := build(c["m_PathID"])) is not None]
                node.children = kids
                if node.mesh is None and not kids and t not in [pf.go_tr[p] for p in prb]:
                    return None
                nodes.append(node)
                built[t] = len(nodes) - 1
                return len(nodes) - 1

            root_ix = build(top)
            if root_ix is None:
                print(f"    {tpath}: no mesh in the bundles, left out")
                continue
            nodes[0].children.append(root_ix)
            for pid in prb:
                exporter.extra_probes.extend({**p, "node": f"{name}|{pf.path(pf.go_tr[pid])}"}
                                             for p in exporter.probes({"ReflectionProbe": [probes[pid]]}))
            seen[key] = name
            shaders = sorted({shader_of(m) for r in rends for x in pf.components(pf.gid(r))["MeshRenderer"].read_typetree().get("m_Materials", [])
                              if (m := pf.by_pid.get(x.get("m_PathID")))})
            moved = [k for k in ("curves", "materialCurves", "probeCurves") if k in entry]
            print(f"    {tpath}: {len(rends)} renderers ({', '.join(shaders)}){', ' + ', '.join(moved) if moved else ''}")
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
    exporter.extra_probes = []  # the timeline prefabs' reflection probes (the mirror ball's), scene extras
    g = exporter.out.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)]
    nodes = [G.Node(name="timeline-props", children=[])]
    seen: dict = {}
    out: dict = {"format": "live-timeline-props/2", "timelines": {}}
    loaded: list = []

    def venue():
        if not loaded:
            loaded.append(Venue.load(index, live.get("stage")))
        return loaded[0]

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
    g.scenes = [G.Scene(name="timeline-props", nodes=[0], extras={"reflectionProbes": exporter.extra_probes} if exporter.extra_probes else {})]
    g.scene = 0
    exporter.out.save(glb)
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"wrote {path} and {glb.name} ({glb.stat().st_size / 1e6:.1f} MB): {len(seen)} objects in "
          f"{len(out['timelines'])} timelines")


if __name__ == "__main__":
    main()
