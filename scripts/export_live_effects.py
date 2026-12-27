#!/usr/bin/env python3
"""Export the particle effects a live's timelines switch on (confetti, ribbons, sparks, floor gobos) for the
choreo viewer.

Each segment's 3d_timeline prefab carries its effects under Root/UniqueRoot/Effect: GameObjects with Unity
ParticleSystems (Shuriken) that an ActivationTrack in the Effect or BG sub-timeline turns on while its clips
play (e.g. 今、過去、未来の三原色's FlowerTapeEffect2603: three cannons of sakura paper strips and a 14 s rain
of it, from 195.8 s to 229.7 s). An active ParticleSystem with playOnAwake starts when its GameObject is
enabled, and its particles vanish when it's disabled, so each system plays from the start of each window
in which it and every ancestor are active (an ancestor without a track keeps its prefab state). The prefab
sits at the world origin (Root's chain is identity; the timeline cameras assume the same).
src/live/particles.ts simulates the systems and src/live/timelineEffects.ts plays them; see
docs/live-viewer.md ("Timeline particle effects").

Writes, under <live dir> (or --out):
  effects.json             {"format": "live-effects/1",
                            "timelines": {name: "effects/<name>.json" | null (no effects)},
                            "standIns": {name: source timeline} (--stand-in-stages, when used)}
  effects/<timeline>.json  {"systems": [system, ...], "meshes": {name: {"position", "uv", "index"}}}
  effects/<texture>.webp   particle textures (as stored: the project renders in gamma space; lossless WebP, PNG before
                           2026-12-21)

A system: {"path" (under the timeline prefab), "windows": [[start, end], ...] (seconds from the segment
start), "pos" / "rot" / "scale" (the simulation space: world position, rotation as x, y, z, w, and the
scale its scalingMode applies; Unity space), the main module's values,
"emission", "shape", the enabled modules ("velocity", "limit", "force", "colorOverLife", "sizeOverLife",
"rotationOverLife", "uv"), "renderer" and "material"}. Curves (MinMaxCurve) are {"s": minMaxState, "k":
scalar, "kmin": minScalar, "max": keys, "min": keys} with keys [time, value, inSlope, outSlope] (an
infinite slope as null: a stepped key); gradients {"c": [[t, r, g, b]], "a": [[t, a]], "mode"};
MinMaxGradients {"s", "max", "min", "gmax", "gmin"}. Unity space; the viewer converts.

With --venue <stage> it exports the venue scene's own systems instead, the ones that run from the moment the
venue loads (active in the scene, renderer enabled, playOnAwake): the hall's drifting "pale light" motes, The
Buds' clouds and snow. They loop for as long as the venue is shown (window [0, null]). Systems under an object the
scene stores inactive (The Buds' per-song pt_Snow) come with "inactive": [paths of those objects], for the timelines'
ActivationTracks to switch on. Written to
<out>/<stage>.json + <out>/<stage>/<texture>.webp (live/stage-fx/ in the bucket: its own folder, so an upload doesn't
re-version the stage GLBs; textures in <out>/<stage>/); src/live/timelineEffects.ts VenueEffects plays them.

Usage (main checkout's uv environment):
  uv run python -I scripts/export_live_effects.py public/assets/live/fes-20260330
  uv run python -I scripts/export_live_effects.py public/assets/live/fes-20250629 --stand-in-stages 37,39,38
  uv run python -I scripts/export_live_effects.py --venue 3d_stage_39 --out public/assets/live/stage-fx
The dump is untrusted input: always run with `python -I`.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import numpy as np  # noqa: E402

import unity_assets as UA  # noqa: E402
from export_live_lighting import STAND_IN_HELP, TimelineReader, stand_in, stand_in_stages  # noqa: E402
from glb_webp_textures import save_webp  # noqa: E402  (the textures as lossless WebP: the same pixels as PNG, 36% smaller)

# ParticleSystem modules the viewer plays; any other enabled one is reported
PORTED = {"InitialModule", "EmissionModule", "ShapeModule", "VelocityModule", "ClampVelocityModule", "ForceModule",
          "ColorModule", "SizeModule", "RotationModule", "UVModule", "NoiseModule"}


def r6(x: float) -> float:
    return round(float(x), 6)


def slope(x: float):
    return None if not math.isfinite(x) else r6(x)


def curve(c: dict) -> list:
    return [[r6(k["time"]), r6(k["value"]), slope(k["inSlope"]), slope(k["outSlope"])] for k in c["m_Curve"]]


def mm(c) -> dict | float:
    """MinMaxCurve; a plain float field (some modules store constants directly) passes through."""
    if not isinstance(c, dict):
        return c
    k = c.get("scalar", c.get("m_Scalar", 1.0))
    return {"s": c["minMaxState"], "k": r6(k), "kmin": r6(c.get("minScalar", k)), "max": curve(c["maxCurve"]),
            "min": curve(c["minCurve"])}


def grad(g: dict) -> dict:
    return {"c": [[r6(g["ctime%d" % i] / 65535), *(r6(g["key%d" % i][ch]) for ch in "rgb")] for i in range(g["m_NumColorKeys"])],
            "a": [[r6(g["atime%d" % i] / 65535), r6(g["key%d" % i]["a"])] for i in range(g["m_NumAlphaKeys"])],
            "mode": g.get("m_Mode", 0)}


def mmc(c: dict) -> dict:
    def rgba(v):
        return [r6(v[ch]) for ch in "rgba"]
    return {"s": c["minMaxState"], "max": rgba(c["maxColor"]), "min": rgba(c["minColor"]),
            "gmax": grad(c["maxGradient"]), "gmin": grad(c["minGradient"])}


def qmul(a, b) -> np.ndarray:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return np.array([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz])


def q2m(q: dict) -> np.ndarray:
    x, y, z, w = q["x"], q["y"], q["z"], q["w"]
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


class Prefab:
    """The timeline prefab's GameObject tree: names, active flags, local transforms, components."""

    def __init__(self, env):
        self.go, self.tr, self.comp = {}, {}, {}
        for o in env.objects:
            if o.type.name == "GameObject":
                self.go[o.path_id] = o
            elif o.type.name == "Transform":
                self.tr[o.path_id] = o.read_typetree()
            elif o.type.name in ("ParticleSystem", "ParticleSystemRenderer", "MeshRenderer"):
                self.comp[o.path_id] = o
        self.go_tr = {t["m_GameObject"]["m_PathID"]: pid for pid, t in self.tr.items()}
        self.by_pid = {o.path_id: o for o in env.objects}
        self.tt = {pid: o.read_typetree() for pid, o in self.go.items()}

    def parent(self, tp: int) -> int:
        return self.tr[tp]["m_Father"]["m_PathID"]

    def chain(self, tp: int) -> list[int]:
        """Transform pids from tp up to the prefab root."""
        out = []
        while tp and tp in self.tr:
            out.append(tp)
            tp = self.parent(tp)
        return out

    def gid(self, tp: int) -> int:
        return self.tr[tp]["m_GameObject"]["m_PathID"]

    def path(self, tp: int) -> str:
        return "/".join(reversed([self.tt[self.gid(t)]["m_Name"] for t in self.chain(tp)][:-1]))

    def local(self, tp: int) -> np.ndarray:
        t = self.tr[tp]
        m = np.eye(4)
        s = t["m_LocalScale"]
        m[:3, :3] = q2m(t["m_LocalRotation"]) * [s["x"], s["y"], s["z"]]
        p = t["m_LocalPosition"]
        m[:3, 3] = [p["x"], p["y"], p["z"]]
        return m

    def world(self, tp: int) -> np.ndarray:
        m = np.eye(4)
        for t in self.chain(tp):
            m = self.local(t) @ m
        return m

    def lossy(self, tp: int) -> list[float]:
        s = np.ones(3)
        for t in self.chain(tp):
            ls = self.tr[t]["m_LocalScale"]
            s *= [ls["x"], ls["y"], ls["z"]]
        return [r6(v) for v in s]

    def rotation(self, tp: int) -> list[float]:
        """World rotation (x, y, z, w): parent.rotation × localRotation up the chain."""
        q = np.array([0.0, 0.0, 0.0, 1.0])
        for t in self.chain(tp):
            lq = self.tr[t]["m_LocalRotation"]
            q = qmul([lq["x"], lq["y"], lq["z"], lq["w"]], q)
        return [r6(v) for v in q]

    def components(self, go_pid: int) -> dict[str, object]:
        out = {}
        for c in self.tt[go_pid]["m_Component"]:
            o = self.comp.get(c["component"]["m_PathID"])
            if o is not None:
                out[o.type.name] = o
        return out


def merge(spans: list) -> list:
    """Union of [start, end] spans: back-to-back or overlapping clips keep an object active without a restart
    (Timeline's ActivationMixer), so they're one window."""
    out: list = []
    for s0, e0 in sorted(spans):
        if out and s0 <= out[-1][1] + 1e-6:
            out[-1][1] = max(out[-1][1], e0)
        else:
            out.append([s0, e0])
    return out


def intersect(a: list, b: list) -> list:
    out = []
    for s0, e0 in a:
        for s1, e1 in b:
            s, e = max(s0, s1), min(e0, e1)
            if e > s:
                out.append([s, e])
    return merge(out)


def activation_windows(rd: TimelineReader, env) -> dict[int, list]:
    """GameObject pid -> [[start, end], ...] (segment seconds) for every ActivationTrack bound to a prefab object."""
    bind = {}
    for d in (o for o in env.objects if o.type.name == "PlayableDirector"):
        for b in d.read_typetree().get("m_SceneBindings", []):
            k, v = (b["key"], b["value"]) if isinstance(b, dict) else (b[0], b[1])
            bind[k.get("m_PathID")] = v
    out: dict[int, list] = {}
    for tl_tt, off, end in rd.sub_timelines():
        for o, tt in rd.tracks(tl_tt):
            if rd.script(o) != "ActivationTrack":
                continue
            target = rd.get(bind.get(o.path_id) or {})
            if target is None or target.type.name != "GameObject":
                continue  # bound to a venue object at run time (curtains, walls): not an effect
            spans = [[off + c["m_Start"], off + c["m_Start"] + c["m_Duration"]] for c in tt.get("m_Clips", [])]
            spans = [[r6(max(s, off)), r6(min(e, end))] for s, e in spans if min(e, end) > max(s, off)]
            out.setdefault(target.path_id, []).extend(spans)
    return {k: merge(v) for k, v in out.items()}


def material_props(renderer, textures: dict, slots: tuple, shader: str | None = None) -> dict | None:
    """A renderer's first material: shader name, floats, colours, keywords, and the named texture slots
    ({slot: (name, [scale x, scale y, offset x, offset y])}, the textures queued for export). With `shader`,
    None for any other shader (nothing queued: other renderers' slots can hold RenderTextures)."""
    ms = [m for m in renderer.read().m_Materials if m.m_PathID]
    if not ms:
        return None
    mo = ms[0].deref()
    mt, m = mo.read_typetree(), mo.read()
    name = m.m_Shader.read().m_ParsedForm.m_Name if m.m_Shader.m_PathID else None
    if shader is not None and name != shader:
        return None
    props = mt["m_SavedProperties"]
    out = {
        "name": m.m_Name, "shader": name,
        "floats": dict(props["m_Floats"]), "colors": {k: [r6(v[ch]) for ch in "rgba"] for k, v in props["m_Colors"]},
        "keywords": mt.get("m_ValidKeywords") or (mt.get("m_ShaderKeywords") or "").split(), "tex": {},
    }
    for name, te in m.m_SavedProperties.m_TexEnvs:
        if name in slots and te.m_Texture.path_id:
            t = te.m_Texture.read()
            textures.setdefault(t.m_Name, t)
            out["tex"][name] = (t.m_Name, [r6(te.m_Scale.x), r6(te.m_Scale.y), r6(te.m_Offset.x), r6(te.m_Offset.y)])
    return out


def material(rd_obj, textures: dict) -> dict | None:
    mp = material_props(rd_obj, textures, ("_BaseMap", "_EmissionMap"))
    if mp is None:
        return None
    floats, colors, keywords = mp["floats"], mp["colors"], mp["keywords"]
    tex, st = mp["tex"].get("_BaseMap", (None, [1, 1, 0, 0]))
    etex = mp["tex"].get("_EmissionMap", (None, None))[0]
    shader = mp["shader"]
    return {
        "name": mp["name"], "shader": shader, "tex": tex, "st": st,
        # URP Particles/Unlit samples the emission map with the base map's uv; none = black (no emission)
        "emissionTex": (etex or "white") if "_EMISSION" in keywords else None,
        "base": colors.get("_BaseColor", [1, 1, 1, 1]),
        "emission": colors.get("_EmissionColor", [0, 0, 0, 1])[:3] if "_EMISSION" in keywords else None,
        "src": floats.get("_SrcBlend", 1), "dst": floats.get("_DstBlend", 0),
        "cutoff": r6(floats.get("_Cutoff", 0.5)) if "_ALPHATEST_ON" in keywords else None,
        # what the viewer's URP Particles/Unlit doesn't do (system() reports it): premultiplied or multiplied
        # colour, colour modes other than Multiply, an opaque surface
        "unported": [k for k in ("_ALPHAPREMULTIPLY_ON", "_ALPHAMODULATE_ON") if k in keywords]
        + (["_ColorMode %g" % floats["_ColorMode"]] if floats.get("_ColorMode", 0) else [])
        + (["opaque surface"] if not floats.get("_Surface", 1) else []),
    }


# Unity's built-in meshes by their "unity default resources" path id, as emission surfaces (9 floats a triangle, mesh
# space; the winding gives the face normal, along which particles start): Plane 10 × 10 in xz facing +y, Quad 1 × 1 in
# xy facing -z
BUILTIN_MESHES = {
    10209: [-5, 0, -5, -5, 0, 5, 5, 0, 5, -5, 0, -5, 5, 0, 5, 5, 0, -5],
    10210: [-0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, -0.5, 0],
}


def mesh_ref(renderer, env_by_pid: dict) -> dict | None:
    """The MeshFilter mesh PPtr ({"m_FileID", "m_PathID"}) beside a MeshRenderer, or None."""
    go = renderer.read().m_GameObject.read()
    mf = next((o for c in go.m_Components if (o := env_by_pid.get(c.path_id)) is not None and o.type.name == "MeshFilter"), None)
    ref = mf.read_typetree()["m_Mesh"] if mf is not None else None
    return ref if ref and ref["m_PathID"] else None


def mesh_renderer_color(renderer, env_by_pid: dict) -> list[float] | str | None:
    """What Use Mesh Colors multiplies a MeshRenderer shape's particles by: "vertex" if the mesh has vertex colours
    (not exported), else the renderer material's _Color or _TintColor (None without either)."""
    from UnityPy.helpers.MeshHelper import MeshHandler
    ref = mesh_ref(renderer, env_by_pid)
    if ref and ref["m_PathID"] in env_by_pid:
        h = MeshHandler(env_by_pid[ref["m_PathID"]].read())
        h.process()
        if h.m_Colors:
            return "vertex"
    mats = renderer.read().m_Materials
    if not mats:
        return None
    colors = dict(mats[0].read_typetree()["m_SavedProperties"]["m_Colors"])
    c = colors.get("_Color") or colors.get("_TintColor")
    return [r6(c[ch]) for ch in "rgba"] if c else None


def mesh_renderer_triangles(renderer, env_by_pid: dict) -> list[float] | None:
    """A MeshRenderer emission shape's surface, as 9 floats per triangle (Unity space): the MeshFilter mesh's own
    vertices, taken as positions in the particle system's space. Unity doesn't place them by the renderer's
    transform (measured with the 2022.3 oracle, 2026-12-13: 3d_stage_38's motes sit at the mesh's own height, not
    the renderer's 0.13 m higher, and 39's span the mesh's bounds round the system). A static-batched renderer's
    MeshFilter holds the scene's combined mesh instead: left out (no emitter in the dump is batched)."""
    from UnityPy.helpers.MeshHelper import MeshHandler
    if renderer is None or renderer.read_typetree().get("m_StaticBatchInfo", {}).get("subMeshCount", 0):
        return None
    ref = mesh_ref(renderer, env_by_pid)
    if ref is None:
        return None
    mesh_o = env_by_pid.get(ref["m_PathID"])  # this bundle's or a dependency's (path ids are unique across them)
    if mesh_o is None:
        builtin = BUILTIN_MESHES.get(ref["m_PathID"]) if ref["m_FileID"] != 0 else None
        return list(builtin) if builtin else None  # unity default resources: in no bundle
    h = MeshHandler(mesh_o.read())
    h.process()
    v = h.m_Vertices
    return [r6(v[i][k]) for sub in h.get_triangles() for tri in sub for i in tri for k in range(3)]


def mesh_data(mesh_obj) -> dict:
    """Vertices, first UV set and triangles of a particle render mesh (Unity space)."""
    m = mesh_obj.read()
    obj = m.export().splitlines()  # UnityPy's OBJ writer: v (x flipped), vt, f (1-based, wound for the flip)
    pos, uv, idx = [], [], []
    for line in obj:
        p = line.split()
        if not p:
            continue
        if p[0] == "v":
            pos += [-float(p[1]), float(p[2]), float(p[3])]  # back to Unity's x
        elif p[0] == "vt":
            uv += [float(p[1]), float(p[2])]
        elif p[0] == "f":
            tri = [int(x.split("/")[0]) - 1 for x in p[1:4]]
            idx += [tri[0], tri[2], tri[1]]  # undo the writer's winding swap
    return {"position": [r6(v) for v in pos], "uv": [r6(v) for v in uv], "index": idx}


def system(pf: Prefab, tp: int, ps, r, windows: list, textures: dict, meshes: dict, env_by_pid: dict) -> dict:
    d = ps.read_typetree()
    i, e, sh = d["InitialModule"], d["EmissionModule"], d["ShapeModule"]
    rt = r.read_typetree()
    # the simulation space's placement: world position and rotation, and the scale the scaling mode applies
    # (0 Hierarchy: lossy, 1 Local: the system's own localScale, 2 Shape: none)
    scale = pf.lossy(tp) if d["scalingMode"] == 0 else [r6(pf.tr[tp]["m_LocalScale"][k]) for k in "xyz"] \
        if d["scalingMode"] == 1 else [1.0, 1.0, 1.0]
    out = {
        "path": pf.path(tp), "windows": windows,
        "pos": [r6(v) for v in pf.world(tp)[:3, 3]], "rot": pf.rotation(tp), "scale": scale,
        "duration": r6(d["lengthInSec"]), "looping": bool(d["looping"]), "prewarm": bool(d.get("prewarm")),
        "delay": mm(d["startDelay"]), "sim": d["moveWithTransform"], "scaling": d["scalingMode"],
        "life": mm(i["startLifetime"]), "speed": mm(i["startSpeed"]),
        "size": mm(i["startSize"]), "size3D": bool(i.get("size3D")),
        "sizeY": mm(i.get("startSizeY", 1.0)), "sizeZ": mm(i.get("startSizeZ", 1.0)),
        "rotation": mm(i["startRotation"]), "rotation3D": bool(i.get("rotation3D")),
        "flip": r6(i.get("randomizeRotationDirection", 0)),
        "color": mmc(i["startColor"]), "gravity": mm(i["gravityModifier"]), "max": i["maxNumParticles"],
        "emission": {"on": bool(e["enabled"]), "rate": mm(e["rateOverTime"]),
                     "bursts": [[r6(b["time"]), mm(b["countCurve"]), b["cycleCount"], r6(b["repeatInterval"]),
                                 r6(b.get("probability", 1.0))] for b in e["m_Bursts"]]},
        "shape": None,
        "renderer": {"mode": rt.get("m_RenderMode"), "align": rt.get("m_RenderAlignment"),
                     "lenScale": r6(rt.get("m_LengthScale", 2)), "velScale": r6(rt.get("m_VelocityScale", 0)),
                     "maxSize": r6(rt.get("m_MaxParticleSize", 0.5)), "mesh": None},
        "material": material(r, textures),
    }
    if out["rotation3D"]:  # the x and y angles (startRotation is z), radians like it
        out["rotationX"], out["rotationY"] = mm(i["startRotationX"]), mm(i["startRotationY"])
    if rt.get("m_MinParticleSize", 0) > 0:
        out["renderer"]["minSize"] = r6(rt["m_MinParticleSize"])
    if sh["enabled"]:
        out["shape"] = {
            "type": sh["type"], "angle": r6(sh["angle"]), "radius": r6(sh["radius"]["value"]),
            "radiusMode": sh["radius"]["mode"], "thickness": r6(sh.get("radiusThickness", 1.0)),
            "arc": r6(sh["arc"]["value"]), "arcMode": sh["arc"]["mode"], "length": r6(sh.get("length", 0)),
            "boxThickness": [r6(sh.get("boxThickness", {}).get(k, 0)) for k in "xyz"],
            "donut": r6(sh.get("donutRadius", 0)),
            "pos": [r6(sh["m_Position"][k]) for k in "xyz"], "rot": [r6(sh["m_Rotation"][k]) for k in "xyz"],
            "scale": [r6(sh["m_Scale"][k]) for k in "xyz"],
            "align": bool(sh.get("alignToDirection")), "randomDir": r6(sh.get("randomDirectionAmount", 0)),
            "spherize": r6(sh.get("sphericalDirectionAmount", 0)), "randomPos": r6(sh.get("randomPositionAmount", 0)),
        }
        if sh["type"] == 13:  # MeshRenderer: the renderer's mesh in its place, as triangles in the simulation's space
            mr = env_by_pid.get(sh["m_MeshRenderer"]["m_PathID"])
            tris = mesh_renderer_triangles(mr, env_by_pid)
            if tris is None or sh.get("placementMode", 0) != 2:
                out["unported_shape"] = f"mesh renderer shape (placement {sh.get('placementMode')}, or a static-batched / missing mesh)"
            else:
                out["shape"]["meshTris"] = tris
                if sh.get("m_UseMeshMaterialIndex") or sh.get("m_MeshNormalOffset", 0):
                    out["unported_shape"] = "mesh renderer shape: material index / normal offset"
                if sh.get("m_UseMeshColors"):
                    # the mesh's vertex colours, or without any its material's "Color" / "TintColor" (Unity's docs;
                    # the oracle's start colours are the gradient's × the floor material's _Color 0.5)
                    col = mesh_renderer_color(mr, env_by_pid)
                    if col == "vertex":
                        out["unported_shape"] = "mesh renderer shape: mesh vertex colours"
                    elif col:
                        out["shape"]["meshColor"] = col
    v = d["VelocityModule"]
    if v["enabled"]:
        out["velocity"] = {"x": mm(v["x"]), "y": mm(v["y"]), "z": mm(v["z"]),
                           "orbital": [mm(v.get("orbitalX", 0.0)), mm(v.get("orbitalY", 0.0)), mm(v.get("orbitalZ", 0.0))],
                           "offset": [mm(v.get("orbitalOffsetX", 0.0)), mm(v.get("orbitalOffsetY", 0.0)), mm(v.get("orbitalOffsetZ", 0.0))],
                           "radial": mm(v.get("radial", 0.0)), "speedMod": mm(v.get("speedModifier", 1.0)),
                           "world": bool(v["inWorldSpace"])}
    lv = d["ClampVelocityModule"]
    if lv["enabled"]:
        out["limit"] = {"mag": mm(lv["magnitude"]), "x": mm(lv["x"]), "y": mm(lv["y"]), "z": mm(lv["z"]),
                        "sep": bool(lv["separateAxis"]), "world": bool(lv.get("inWorldSpace")),
                        "dampen": r6(lv["dampen"]), "drag": mm(lv.get("drag", 0.0)),
                        "mulSize": bool(lv.get("multiplyDragByParticleSize")),
                        "mulVel": bool(lv.get("multiplyDragByParticleVelocity"))}
    iv = d.get("InheritVelocityModule", {})
    # Unity's docs: it acts only in World space. particles.ts ports Current mode for the World sims that move (the
    # story's tears, #125: export_tears.py takes it off their unported list); it stays listed for everyone else
    if iv.get("enabled") and d["moveWithTransform"] == 1 and iv["m_Mode"] == 1:
        out["inherit"] = {"mode": 1, "curve": mm(iv["m_Curve"])}
    f = d["ForceModule"]
    if f["enabled"]:
        out["force"] = {"x": mm(f["x"]), "y": mm(f["y"]), "z": mm(f["z"]), "world": bool(f["inWorldSpace"]),
                        "perFrame": bool(f.get("randomizePerFrame"))}
    if d["ColorModule"]["enabled"]:
        out["colorOverLife"] = mmc(d["ColorModule"]["gradient"])
    s = d["SizeModule"]
    if s["enabled"]:
        out["sizeOverLife"] = {"x": mm(s["curve"]), "y": mm(s["y"]), "z": mm(s["z"]), "sep": bool(s["separateAxes"])}
    ro = d["RotationModule"]
    if ro["enabled"]:
        out["rotationOverLife"] = {"x": mm(ro["x"]), "y": mm(ro["y"]), "z": mm(ro["curve"]), "sep": bool(ro["separateAxes"])}
    nz = d.get("NoiseModule", {})
    if nz.get("enabled"):
        remap = nz.get("remap", {})
        out["unported_noise"] = "noise (approximated: no damping, quality, per-axis remap)"
        out["noise"] = {"x": mm(nz["strength"]), "y": mm(nz["strengthY"]), "z": mm(nz["strengthZ"]),
                        "sep": bool(nz["separateAxes"]), "freq": r6(nz["frequency"]), "damping": bool(nz["damping"]),
                        "octaves": nz["octaves"], "octaveMul": r6(nz["octaveMultiplier"]), "octaveScale": r6(nz["octaveScale"]),
                        "scroll": mm(nz["scrollSpeed"]), "remap": mm(remap) if nz.get("remapEnabled") else None,
                        "pos": mm(nz.get("positionAmount", 1.0))}
    uv = d["UVModule"]
    if uv["enabled"]:
        out["uv"] = {"mode": uv["mode"], "tilesX": uv["tilesX"], "tilesY": uv["tilesY"], "anim": uv["animationType"],
                     "rowMode": uv.get("rowMode", 1 if uv.get("randomRow") else 0), "row": uv.get("rowIndex", 0),
                     "frame": mm(uv["frameOverTime"]), "start": mm(uv["startFrame"]), "cycles": r6(uv["cycles"]),
                     "timeMode": uv.get("timeMode", 0), "fps": r6(uv.get("fps", 30)),
                     "flipU": r6(uv.get("flipU", 0)), "flipV": r6(uv.get("flipV", 0))}
    if rt.get("m_RenderMode") == 4:
        mp = rt.get("m_Mesh", {})
        mo = env_by_pid.get(mp.get("m_PathID")) if mp.get("m_PathID") else None
        if mo is not None:
            name = mo.read().m_Name
            meshes.setdefault(name, mesh_data(mo))
            out["renderer"]["mesh"] = name
    unported = [k for k, m in d.items() if isinstance(m, dict) and m.get("enabled") in (1, True) and k not in PORTED]
    unported += out["material"].pop("unported", []) if out["material"] else []
    for k in ("unported_shape", "unported_noise"):
        if k in out:
            unported.append(out.pop(k))
    # renderer settings the viewer doesn't apply
    if any(rt.get("m_Pivot", {}).get(k, 0) for k in "xyz") or any(rt.get("m_Flip", {}).get(k, 0) for k in "xyz"):
        unported.append("renderer pivot / flip")
    # particles.ts turns view-aligned billboards and meshes by a 3D rotation, other billboards about z only (stretched
    # ones ignore rotation, as in Unity)
    spins_xy = ro["enabled"] and ro["separateAxes"] and any(
        (c if isinstance(c, (int, float)) else (c["k"] or c["kmin"])) for c in (out["rotationOverLife"]["x"], out["rotationOverLife"]["y"]))
    if (out["rotation3D"] or spins_xy) and rt.get("m_RenderMode") in (0, 2, 3) \
            and not (rt.get("m_RenderMode") == 0 and rt.get("m_RenderAlignment") == 0):
        unported.append("3D rotation on this billboard (only view-aligned ones and meshes)")
    if rt.get("m_CameraVelocityScale", 0):
        unported.append("renderer camera velocity scale")
    if unported:
        out["unported"] = unported
    return out


PROJECTOR_SHADER = "Inspix/InGame/Light/AvatarMaskedRender"


def projector(pf: Prefab, tp: int, r, windows: list, textures: dict) -> dict | None:
    """An AvatarMaskedRender projector: a decal box (y -1..0) that the AvatarOnlyDecal render feature draws only
    where the members are (stencil 1, written by AvatarStencil). Placement and the material's values."""
    mp = material_props(r, textures, ("_MainTex",), PROJECTOR_SHADER)
    if mp is None or "_MainTex" not in mp["tex"]:
        return None
    floats = {k: r6(v) for k, v in mp["floats"].items()}
    colors, keywords = mp["colors"], mp["keywords"]
    tex, st = mp["tex"]["_MainTex"]
    keep = ("_SourceDiameter", "_GoboMin", "_GoboMax", "_LightRange", "_NearAtten", "_BaseMapFactor", "_BaseScroll",
            "_StrobeSwitch", "_StrobeSpeed", "_MulAlphaToRGB", "_AlphaCoefficient", "_SrcBlend", "_DstBlend")
    return {
        "path": pf.path(tp), "windows": windows,
        "matrix": [r6(v) for v in pf.world(tp).T.flatten()],  # exact: parents' non-uniform scales under rotations
        "tex": tex, "st": st, "color": colors.get("_Color", [1, 1, 1, 1]),
        "alphaRemap": colors.get("_AlphaRemap", [1, 0, 0, 0])[:2], "fracUV": "_FracUVEnable" in keywords,
        **{k[1].lower() + k[2:]: floats.get(k, 0.0) for k in keep},
    }


def windows_of(pf: Prefab, acts: dict, tp: int) -> tuple[list, bool]:
    """The windows in which the object and every ancestor are active, and whether any track decides it."""
    windows, tracked = [[0.0, math.inf]], False
    for t in pf.chain(tp):
        g = pf.gid(t)
        if g in acts:
            windows, tracked = intersect(windows, acts[g]), True
        elif not pf.tt[g]["m_IsActive"]:
            windows = []
    return windows, tracked


def export_timeline(env, textures: dict) -> dict | None:
    rd = TimelineReader(env)
    pf = Prefab(env)
    acts = activation_windows(rd, env)
    if not acts:
        return None
    systems, meshes, projectors = [], {}, []
    for go_pid, comps in ((g, pf.components(g)) for g in pf.go):
        mr = comps.get("MeshRenderer")
        if mr is not None and mr.read_typetree().get("m_Enabled", 1):
            windows, tracked = windows_of(pf, acts, pf.go_tr[go_pid])
            if tracked and windows and (pj := projector(pf, pf.go_tr[go_pid], mr, windows, textures)):
                projectors.append(pj)
        ps, r = comps.get("ParticleSystem"), comps.get("ParticleSystemRenderer")
        if ps is None:
            continue
        tp = pf.go_tr[go_pid]
        windows, tracked = windows_of(pf, acts, tp)
        if not tracked:
            if windows:
                print(f"    {pf.path(tp)}: active with no ActivationTrack, left out")
            continue
        if not windows or r is None or not r.read_typetree().get("m_Enabled", 1):
            continue
        # enabling the GameObject plays it only with playOnAwake, its own or a parent system's (Play with children)
        if not any((c := pf.components(pf.gid(t)).get("ParticleSystem")) and c.read_typetree().get("playOnAwake", 1)
                   for t in pf.chain(tp)):
            print(f"    {pf.path(tp)}: no playOnAwake, left out")
            continue
        s = system(pf, tp, ps, r, windows, textures, meshes, pf.by_pid)
        if s["material"] is None or s["material"]["tex"] is None:
            continue  # draws nothing (FlowerTapeEffect2603's own single particle)
        systems.append(s)
    if not systems and not projectors:
        return None
    return {"systems": systems, "meshes": meshes, "projectors": projectors}


# venue objects another exporter draws: export_live_timed.py's clocks (their digits and colons are particles)
TIMED_SCRIPTS = {"DigitalClock", "PlayableDirectorTimedTrigger"}


def script_names(pf: Prefab, go_pid: int) -> set[str]:
    out = set()
    for c in pf.tt[go_pid]["m_Component"]:
        o = pf.by_pid.get(c["component"]["m_PathID"])
        if o is not None and o.type.name == "MonoBehaviour":
            try:
                out.add(o.read().m_Script.read().m_ClassName)
            except Exception:  # noqa: BLE001
                pass
    return out


def export_venue(env, textures: dict) -> dict | None:
    """The venue scene's systems: renderer enabled, playOnAwake (its own or a parent system's), window [0, None].
    Those active in the hierarchy play from the moment the venue loads. Those under an inactive object carry
    "inactive": the paths of the inactive objects above them (and their own, under the scene root), which a
    timeline's ActivationTrack has to switch on before they play (The Buds' per-song pt_Snow systems; the viewer's
    venueActivations.ts). Left out: systems under a TimedAsset (export_live_timed.py draws those), and a
    MeshRenderer shape whose mesh isn't there (it would emit from one point)."""
    pf = Prefab(env)
    systems, meshes = [], {}
    for go_pid, comps in ((g, pf.components(g)) for g in pf.go):
        ps, r = comps.get("ParticleSystem"), comps.get("ParticleSystemRenderer")
        if ps is None or r is None or not r.read_typetree().get("m_Enabled", 1):
            continue
        tp = pf.go_tr[go_pid]
        inactive = [pf.path(t) for t in pf.chain(tp) if not pf.tt[pf.gid(t)]["m_IsActive"]]
        if "" in inactive:
            continue  # under an inactive root object: a track on it couldn't be told from the other roots' (paths leave the root out)
        if not any((c := pf.components(pf.gid(t)).get("ParticleSystem")) and c.read_typetree().get("playOnAwake", 1)
                   for t in pf.chain(tp)):
            print(f"    {pf.path(tp)}: no playOnAwake, left out")
            continue
        if any(script_names(pf, pf.gid(t)) & TIMED_SCRIPTS for t in pf.chain(tp)):
            print(f"    {pf.path(tp)}: a timed asset's (export_live_timed.py), left out")
            continue
        sy = system(pf, tp, ps, r, [[0.0, None]], textures, meshes, pf.by_pid)
        if sy["material"] is None or sy["material"]["tex"] is None:
            continue
        if inactive:
            sy["inactive"] = sorted(inactive)
        if sy["shape"] and sy["shape"]["type"] == 13 and "meshTris" not in sy["shape"]:
            print(f"    {pf.path(tp)}: mesh renderer shape without its mesh, left out")
            continue
        systems.append(sy)
    return {"systems": systems, "meshes": meshes} if systems else None


def main_venue(index, stage: str, out_dir: Path):
    env, _ = index.load_closure(f"Assets/school-resources/AssetBundles/Live/3d/Scenes/{stage}.unity")
    textures: dict[str, object] = {}
    data = export_venue(env, textures)
    tex_dir = out_dir / stage  # per venue: textures of the same name differ between venues
    tex_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{stage}.json"
    if data is None:
        print(f"{stage}: no systems that run from the start")
        path.unlink(missing_ok=True)
        return
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    for name, t in textures.items():
        save_webp(t.image, tex_dir / f"{name}.webp")
    un = sorted({u for sy in data["systems"] for u in sy.get("unported", [])})
    print(f"wrote {path}: {len(data['systems'])} systems ({', '.join(sy['path'] for sy in data['systems'])}), "
          f"{len(textures)} textures" + (f", unported modules {un}" if un else ""))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live_dir", type=Path, nargs="?", help="live folder with index.json")
    ap.add_argument("--venue", metavar="STAGE", help="export the venue scene's own systems (3d_stage_NN) instead")
    ap.add_argument("--out", type=Path, help="where to write effects.json and effects/ (default: the live folder)")
    ap.add_argument("--stand-in-stages", type=stand_in_stages, default=[], metavar="NN,NN", help=STAND_IN_HELP)
    a = ap.parse_args()
    here = Path(__file__).resolve().parent
    for p in [here.parent, *here.parents]:
        if (p / ".inspect-tmp" / "ios_index.jsonl").exists():
            index = UA.BundleIndex(p / ".inspect-tmp" / "ios_index.jsonl")
            break
    else:
        raise SystemExit("no .inspect-tmp/ios_index.jsonl in this checkout or its parents")
    if a.venue:
        if not a.out:
            raise SystemExit("--venue needs --out (live/stage-fx)")
        return main_venue(index, a.venue, a.out)
    if a.live_dir is None:
        raise SystemExit("a live folder, or --venue")
    live = json.loads((a.live_dir / "index.json").read_text())
    out_dir = a.out or a.live_dir
    (out_dir / "effects").mkdir(parents=True, exist_ok=True)
    textures: dict[str, object] = {}
    out = {"format": "live-effects/1", "timelines": {}}
    stand_ins = {}
    for tl in sorted({t["timeline"] for t in live["timelines"]}):
        src = stand_in(index, tl, a.stand_in_stages)
        if src is None:
            print(f"  {tl}: not in the bundle index, skipped")
            continue
        if src != tl:
            stand_ins[tl] = src
        env, _ = index.load_closure(src)
        data = export_timeline(env, textures)
        if data is None:
            out["timelines"][tl] = None
            continue
        rel = f"effects/{tl}.json"
        (out_dir / rel).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        out["timelines"][tl] = rel
        n = len(data["systems"])
        spans = sorted({tuple(w) for s in data["systems"] + data["projectors"] for w in s["windows"]})
        un = sorted({u for s in data["systems"] for u in s.get("unported", [])})
        print(f"  {tl}{' (from ' + src + ')' if src != tl else ''}: {n} systems, {len(data['projectors'])} projectors, windows {spans}"
              + (f", unported modules {un}" if un else ""))
    if stand_ins:
        out["standIns"] = stand_ins
    for name, t in textures.items():
        save_webp(t.image, out_dir / "effects" / f"{name}.webp")
    (out_dir / "effects.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    print(f"wrote {out_dir / 'effects.json'}: {sum(1 for v in out['timelines'].values() if v)} timelines with effects, "
          f"{len(textures)} textures")


if __name__ == "__main__":
    main()
