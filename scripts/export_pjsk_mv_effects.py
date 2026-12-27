#!/usr/bin/env python3
"""Export a Project Sekai MV's effects from the game's bundles (docs/pjsk-mv.md, "The effects") into the shape the
ported effect player reads (`pjsk-3d-effects/1`, src/mv/stage/MvEffects.ts):

  <out>/effects.json  entries (the effect timeline's LiveEffectClips: binding = the track's name, parentNodeName, the
                      clip's schedule, its prefab and animation), prefabs (root node, particle systems), nodes (active,
                      renderer enabled, renderer materials), materials, animations (the prefabs' clips sampled per
                      frame)
  <out>/effects.glb   every prefab's GameObjects (node extras.stageId = "<prefab>:<path>"), their MeshRenderers' meshes,
                      and the particle systems' render meshes (extras.effectsMesh = the mesh's name)
  <out>/tex/*.webp    the materials' textures (quality 92; lossless for data textures)

A particle system is its ParticleSystem typetree as Unity serializes it (InitialModule, ShapeModule, EmissionModule …),
plus its node, `simulation` (space, scaling mode, speed), `seedPolicy` liveEffectReset (LiveEffectBehaviour.
OnPlayableCreate, RVA 0x4C22460 in the 7.2.0 dump, sets every system's randomSeed to 0), `source.pathId` (what the
sub-emitter links name), `unsupportedModules` (ClampVelocityModule, SubModule) and its renderer (ParticleSystemRenderer:
render mode, alignment, sizes, pivot, flip, sorting, material names and slots, mesh, and the trail material: its second
slot, where the Trails module is on). Non-finite floats (a stepped
key's slopes) are written as the strings "Infinity" / "-Infinity" / "NaN", which the player reads as not finite.

  uv run --group pjsk --with pygltflib --with lz4 python -I scripts/export_pjsk_mv_effects.py --bundles <bundles> \\
      --mv 474 --out <public/assets/pjsk/mv/0474/effects>
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import sys
import warnings
import zlib
from pathlib import Path

import numpy as np
import UnityPy

sys.path.insert(0, str(Path(__file__).resolve().parent))
UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"  # PJSK strips the version from bundle headers
warnings.filterwarnings("ignore", module="UnityPy")

import pygltflib as G  # noqa: E402
import unity_assets as UA  # noqa: E402
from export_pjsk_mv_stage import MvStageExporter, closure, load_env, r6, texture_sampling, typetree_field_names  # noqa: E402
from unity_gltf import FLOAT, USHORT, ref_key, try_deref  # noqa: E402

FORMAT = "pjsk-3d-effects/1"
FPS = 30
TRANSFORM, GAMEOBJECT, RENDERER, PS_RENDERER, MONOBEHAVIOUR, SKINNED_RENDERER = 4, 1, 23, 199, 114, 137
# the components on effect prefabs the player plays, with their animated fields: LiveMonitor (the stage's monitors),
# ShaderProperty (its renderer's colour = color × intensity; autoDisableRenderer), LookAtAxis (turned to the camera about
# one axis), EffectDrawCameraSelectController (which camera draws it), ParticleShaderSettings (Sekai/Particles/
# Additive+AlphaBlend's per-system blend), BrightnessMaterial (its renderer's _Intensity and _MainTex_ST)
COMPONENT_CLASSES = ("LiveMonitor", "ShaderProperty", "LookAtAxis", "EffectDrawCameraSelectController",
                     "ParticleShaderSettings", "BrightnessMaterial")
ANY_RENDERER = 25  # a binding on the Renderer base class (export_pjsk_mv_stage.py)
M_ISACTIVE, M_ENABLED = zlib.crc32(b"m_IsActive"), zlib.crc32(b"m_Enabled")


ROTATION_ORDERS = ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX"]


def euler_q_unity(x: float, y: float, z: float, order: int = 4) -> np.ndarray:
    """Euler degrees as a Unity quaternion (x, y, z, w), applied in the curve's RotationOrder (an Euler binding's
    `customType`; checked against Unity sampling the clips, 2026-12-21): 4, ZXY, is Quaternion.Euler's (Z, then X, then
    Y); 0, XYZ, the FBX-authored clips' (X, then Y, then Z)."""
    def axis(deg, i):
        q = np.zeros(4)
        q[i], q[3] = math.sin(math.radians(deg) / 2), math.cos(math.radians(deg) / 2)
        return q
    q = np.array([0.0, 0.0, 0.0, 1.0])
    for a in ROTATION_ORDERS[order] if 0 <= order < 6 else "ZXY":
        i = "XYZ".index(a)
        q = UA.qmul(axis((x, y, z)[i], i), q)
    return q


def jsonable(v):
    """A typetree as JSON: non-finite floats as strings, bytes dropped."""
    if isinstance(v, dict):
        return {k: jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [jsonable(x) for x in v]
    if isinstance(v, float) and not math.isfinite(v):
        return "NaN" if math.isnan(v) else ("Infinity" if v > 0 else "-Infinity")
    if isinstance(v, (bytes, bytearray)):
        return None
    return v


# the ParticleSystem modules MvEffects plays (the rest are listed in the report when a system enables them)
PLAYED_MODULES = ("InitialModule", "ShapeModule", "EmissionModule", "SizeModule", "RotationModule", "VelocityModule",
                  "ForceModule", "ColorModule", "UVModule", "TrailModule")
RENDERER_FIELDS = ("m_RenderAlignment", "m_MinParticleSize", "m_MaxParticleSize", "m_Pivot", "m_Flip", "m_SortingFudge",
                   "m_SortingOrder", "m_LengthScale", "m_VelocityScale", "m_CameraVelocityScale")
KEY_FIELDS = ("time", "value", "inSlope", "outSlope", "weightedMode", "inWeight", "outWeight")
# an AnimationCurve's m_PreInfinity / m_PostInfinity for Clamp, the default (left out of the export)
WRAP_CLAMP = 2


def pruned(v):
    """A module's typetree without what its mode doesn't use: a MinMaxCurve keeps its scalar, and its curves or minimum
    only in the modes that read them; a MinMaxGradient its colours or gradients by mode; keys their Hermite fields;
    floats to 6 significant digits."""
    if isinstance(v, dict):
        if "minMaxState" in v and "maxCurve" in v:
            st = v["minMaxState"]
            out = {"minMaxState": st, "scalar": v.get("scalar")}
            if st == 3:
                out["minScalar"] = v.get("minScalar")
            if st in (1, 2):
                out["maxCurve"] = pruned(v["maxCurve"])
            if st == 2:
                out["minCurve"] = pruned(v["minCurve"])
            return jsonable(out)
        if "minMaxState" in v and "maxColor" in v:
            st = v["minMaxState"]
            keep = {0: ("maxColor",), 1: ("maxGradient",), 2: ("minColor", "maxColor"), 3: ("minGradient", "maxGradient"),
                    4: ("maxGradient",)}.get(st, ("maxColor",))
            return {"minMaxState": st, **{k: pruned(v[k]) for k in keep if k in v}}
        if "m_Curve" in v:
            out = {"m_Curve": [{k: pruned(key[k]) for k in KEY_FIELDS if k in key} for key in v["m_Curve"]]}
            # the wrap modes outside the keys where they aren't Clamp (Unity 2022.3's serialized WrapMode: 0 PingPong,
            # 1 Repeat, which its particle curves honour, MvEffects' isWrap; any other value is written too, for
            # check_mv_coverage.py to flag; docs/pjsk-mv.md, "Curve wrap modes")
            for k in ("m_PreInfinity", "m_PostInfinity"):
                if k in v and v[k] != WRAP_CLAMP:
                    out[k] = v[k]
            return out
        return {k: pruned(x) for k, x in v.items()}
    if isinstance(v, list):
        return [pruned(x) for x in v]
    if isinstance(v, float):
        return r6(v) if math.isfinite(v) else jsonable(v)
    return v


def collapsed(values: list) -> list:
    """A channel's frames, or its one value when it never changes."""
    return values[:1] if all(x == values[0] for x in values) else values


def script_name(objs: dict, tt: dict) -> str:
    o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
    return o.read_typetree().get("m_ClassName", "") if o is not None else ""


class EffectsExporter(MvStageExporter):
    def __init__(self, env, out_dir: Path):
        super().__init__(env, out_dir, {})
        self.ktx2 = False  # MvEffects samples top-down WebP only
        self.binding = "Effect"
        self.out.g.asset.generator = "hasu-web-reader export_pjsk_mv_effects.py (UnityPy)"
        self.nodes: list[G.Node] = [G.Node(name="effects", children=[])]
        self.node_defs: list[dict] = []
        self.prefabs: dict[str, dict] = {}
        self.mesh_nodes: dict[str, int] = {}  # particle render mesh name -> its glTF node
        self.by_go: dict[int, dict] = collections.defaultdict(dict)
        # the played components' animatable fields by CRC32 (an AnimationClip's MonoBehaviour bindings name them so)
        self.component_fields: dict[str, dict[int, str]] = {}
        # a boneless skinned mesh's node -> CRC32("blendShape.<name>") -> its morph target, and the weight that's its
        # full shape (Unity's per-frame full weight, 100 by default)
        self.shape_names: dict[str, dict[int, int]] = {}
        self.shape_full: dict[str, list[float]] = {}
        self.script_classes: dict[tuple, str | None] = {}
        self.trs: dict[int, object] = {}
        # prefab key -> CRC32(path under its Animator's GameObject, or its root without one) -> stageId: what the
        # LiveEffectBehaviour's clip binds (KILLER's eff_0474_gr has its Animator on the child `root`)
        self.paths: dict[str, dict[int, str]] = {}
        for o in env.objects:
            t = o.type.name
            if t == "Transform":
                self.trs[o.path_id] = o
            elif t in ("MeshRenderer", "MeshFilter", "ParticleSystem", "ParticleSystemRenderer", "SkinnedMeshRenderer", "Animator",
                       "SpriteRenderer"):
                self.by_go[o.read_typetree()["m_GameObject"]["m_PathID"]][t] = o
            elif t == "MonoBehaviour" and "default resources" not in o.assets_file.name:
                # LiveMonitor screens inside effect prefabs (supernova's fireworks show on two, through the sub camera;
                # 12 MVs): the player feeds them as the stage's monitors
                try:
                    mb = o.read()
                    cls = mb.m_Script.read().m_ClassName
                    if cls in COMPONENT_CLASSES:
                        self.by_go[mb.m_GameObject.m_PathID][cls] = o
                        self.component_fields.setdefault(cls, {}).update(typetree_field_names(o.read_typetree()))
                except Exception:
                    self.stats["MonoBehaviours not readable (a LiveMonitor among them would be missed)"] += 1

    def material(self, mat_reader) -> int:
        i = super().material(mat_reader)
        name = self.out.g.materials[i].name
        d = self.mat_defs[name]
        if "color" not in d:
            d["color"] = d["colors"].get("_Color", [1, 1, 1, 1])
            m = mat_reader.read()
            for slot, env in m.m_SavedProperties.m_TexEnvs:
                tr = try_deref(env.m_Texture)
                if tr is not None and slot in d["textures"] and tr.type.name == "Texture2D":
                    d["textures"][slot].update(texture_sampling(tr.read_typetree(), every=True))
        return i

    def render_state(self, name: str) -> dict:
        d = self.mat_defs[name]
        return {k: d[k] for k in ("side", "depthWrite", "depthTest", "transparent", "blend") if k in d}

    def slots(self, mats: list) -> list[dict]:
        out = []
        for i, p in enumerate(mats):
            m = try_deref(p)
            if m is None:
                continue
            name = self.out.g.materials[self.material(m)].name
            out.append({"index": i, "material": name, "renderQueue": self.mat_defs[name]["renderQueue"],
                        "renderState": self.render_state(name)})
        return out

    def boneless(self, smr_o, node: G.Node, nd: dict) -> bool:
        """A SkinnedMeshRenderer without bones (Unity draws its mesh at its own node) as a plain mesh, its blend shapes as
        glTF morph targets (each channel's full-weight frame; positions only), the renderer's weights as the node's
        `morphWeights` (0–1) and their names for the clips' blendShape.<name> bindings (0610's gold lines, 征け's
        pillars)."""
        r = smr_o.read()
        mesh_r = try_deref(r.m_Mesh)
        if mesh_r is None:
            return False
        mesh, h, tris = self.handler(mesh_r)
        subs = list(range(len(mesh.m_SubMeshes)))
        gm, n = self.primitive_set(mesh_r, subs, list(r.m_Materials))
        if gm is None:
            return False
        shapes = getattr(mesh, "m_Shapes", None)
        channels = list(getattr(shapes, "channels", None) or [])
        if channels:
            V = h.m_VertexCount
            used = np.unique(np.concatenate([
                (np.asarray(tris[k], np.int64).reshape(-1, 3) + int(getattr(mesh.m_SubMeshes[k], "baseVertex", 0) or 0)).reshape(-1)
                for k in subs if k < len(tris) and len(tris[k])]))
            targets, names, full = [], [], []
            fulls = list(getattr(shapes, "fullWeights", None) or [])
            for ch in channels:
                delta = np.zeros((V, 3), np.float64)
                last = ch.frameIndex + ch.frameCount - 1
                if ch.frameCount > 0:
                    # (the last frame, at its full weight: a channel with several frames blends between them in Unity,
                    # straight to the last here; none in the MVs, 2026-12-23)
                    frame = shapes.shapes[last]
                    for bv in shapes.vertices[frame.firstVertex:frame.firstVertex + frame.vertexCount]:
                        delta[bv.index] = (-bv.vertex.x, bv.vertex.y, bv.vertex.z)
                    if ch.frameCount > 1:
                        self.stats["blend shape channels with several frames (as their last)"] += 1
                targets.append(G.Attributes(POSITION=self.out.accessor(delta[used], FLOAT, "VEC3", 34962, minmax=True)))
                names.append(ch.name)
                full.append(float(fulls[last]) if ch.frameCount > 0 and last < len(fulls) and fulls[last] else 100.0)
            for prim in gm.primitives:
                prim.targets = targets
            gm.weights = [0.0] * len(targets)
            gm.extras = {"targetNames": names}
            sid = node.extras["stageId"]
            self.shape_names[sid] = {zlib.crc32(f"blendShape.{nm}".encode()): i for i, nm in enumerate(names)}
            self.shape_full[sid] = full
            weights = smr_o.read_typetree().get("m_BlendShapeWeights") or []
            nd["morphWeights"] = [r6((weights[i] if i < len(weights) else 0) / full[i]) for i in range(len(names))]
            self.stats["blend shapes"] += len(names)
        self.out.g.meshes.append(gm)
        node.mesh = len(self.out.g.meshes) - 1
        self.stats["skinned meshes without bones (as meshes)"] += 1
        self.stats["triangles"] += n
        return True

    def renderer_entry(self, r_o, comp: dict, nd: dict) -> None:
        """A MeshRenderer's or SkinnedMeshRenderer's materials, slots and sorting on its node def (enabled while playing,
        as the particles' renderers), and the node's LiveMonitor."""
        rt = r_o.read_typetree()
        slots = self.slots(list(r_o.read().m_Materials))
        nd["rendererMaterials"] = [{"rendererType": RENDERER, "materials": [s["material"] for s in slots],
                                    "materialSlots": slots, "sorting": {"m_SortingOrder": rt.get("m_SortingOrder", 0)}}]
        if "LiveMonitor" in comp:
            tt = comp["LiveMonitor"].read_typetree()
            if tt.get("m_Enabled", 1):
                controls = {k: v for k, v in tt.items() if not k.startswith("m_")}
                nd["monitor"] = {"imageType": controls.get("imageType", 0), "controls": controls}
                self.stats["monitors"] += 1

    def sprite(self, sr_o, node: G.Node, go_name: str) -> dict | None:
        """A SpriteRenderer (simple draw mode) as a quad of its sprite's rect / pixels per unit round its pivot, with a
        material of its own: Unity's Sprites/Default (texture × the renderer's colour, rgb × alpha under One /
        OneMinusSrcAlpha, no culling, no depth write) and the renderer's sorting order. Only supernova [0457] has any
        (2026-12-22): the dark sky card 0.1 m before its sub camera, sorting order −1, under the fireworks. Drawn when
        off in the prefab too (LiveEffectBehaviour.PlayParticle turns every Renderer on, as the particles'); a sprite on
        another material is left out and counted."""
        tt = sr_o.read_typetree()
        sr = sr_o.read()
        sp_r = try_deref(sr.m_Sprite)
        if sp_r is None:
            return None
        mats = [m.read() for m in (try_deref(x) for x in sr.m_Materials) if m is not None]
        if not mats or mats[0].m_Name != "Sprites-Default":
            self.stats["sprites on a material other than Sprites-Default (not exported)"] += 1
            return None
        sp = sp_r.read()
        tex_r = try_deref(sp.m_RD.texture)
        if tex_r is None:
            return None
        rect, tr = sp.m_Rect, sp.m_RD.textureRect
        tex = tex_r.read()
        w, h = rect.width / sp.m_PixelsToUnits, rect.height / sp.m_PixelsToUnits
        px, py = sp.m_Pivot.x, sp.m_Pivot.y
        if tt.get("m_DrawMode", 0) != 0:
            self.stats["sprites in a sliced or tiled draw mode (as simple)"] += 1
        xs = np.array([-px, 1 - px, 1 - px, -px]) * w * (-1 if tt.get("m_FlipX") else 1)
        ys = np.array([-py, -py, 1 - py, 1 - py]) * h * (-1 if tt.get("m_FlipY") else 1)
        pos = np.stack([-xs, ys, np.zeros(4)], axis=1)  # (x mirrored into glTF, as the meshes)
        u0, v0 = tr.x / tex.m_Width, tr.y / tex.m_Height
        u1, v1 = (tr.x + tr.width) / tex.m_Width, (tr.y + tr.height) / tex.m_Height
        uv = np.array([[u0, 1 - v0], [u1, 1 - v0], [u1, 1 - v1], [u0, 1 - v1]])
        tri = np.array([[0, 2, 1], [0, 3, 2]])
        c = tt.get("m_Color", {})
        name = f"Effect/sprite {go_name} #{len(self.mat_defs)}"
        self.out.g.materials.append(G.Material(name=name, doubleSided=True))
        uri = self.texture_file(tex_r)
        color = [c.get("r", 1), c.get("g", 1), c.get("b", 1), c.get("a", 1)]
        self.mat_defs[name] = {"name": name, "shader": "Sprites/Default", "renderQueue": 3000,
                               "color": color, "colors": {"_Color": color}, "floats": {},
                               "textures": {"_MainTex": {"uri": uri, "scale": [1, 1], "offset": [0, 0]}} if uri else {},
                               "side": "double", "depthWrite": False, "depthTest": True, "transparent": True,
                               "blend": {"src": 1, "dst": 10}}
        prim = G.Primitive(attributes=G.Attributes(POSITION=self.out.accessor(pos, FLOAT, "VEC3", 34962, minmax=True),
                                                   TEXCOORD_0=self.out.accessor(uv, FLOAT, "VEC2", 34962)),
                           indices=self.out.accessor(tri.reshape(-1, 1), USHORT, "SCALAR", 34963),
                           material=len(self.out.g.materials) - 1, mode=4)
        self.out.g.meshes.append(G.Mesh(name=sp.m_Name, primitives=[prim]))
        node.mesh = len(self.out.g.meshes) - 1
        self.stats["sprites"] += 1
        return {"rendererType": 212, "materials": [name], "sorting": {"m_SortingOrder": tt.get("m_SortingOrder", 0)},
                "materialSlots": [{"index": 0, "material": name, "renderQueue": 3000, "renderState": self.render_state(name)}]}

    def particle_mesh(self, mesh_r) -> str | None:
        """A particle renderer's mesh as its own node (extras.effectsMesh), once per mesh."""
        if mesh_r is None:
            return None
        mesh = mesh_r.read()
        if mesh.m_Name not in self.mesh_nodes:
            gm, n = self.primitive_set(mesh_r, list(range(len(mesh.m_SubMeshes))), [])
            if gm is None:
                return None
            self.out.g.meshes.append(gm)
            self.nodes.append(G.Node(name=mesh.m_Name, mesh=len(self.out.g.meshes) - 1, extras={"effectsMesh": mesh.m_Name}))
            self.nodes[0].children.append(len(self.nodes) - 1)
            self.mesh_nodes[mesh.m_Name] = len(self.nodes) - 1
            self.stats["particle meshes"] += 1
        return mesh.m_Name

    def system(self, ps_o, psr_o, sid: str) -> dict:
        tt = ps_o.read_typetree()
        d = {k: pruned(v) for k, v in tt.items() if not k.startswith("m_") and not k.endswith("Module")}
        for k in PLAYED_MODULES:
            mod = tt.get(k, {})
            d[k] = pruned(mod) if mod.get("enabled", k == "InitialModule") or k == "InitialModule" else {"enabled": False}
        for k, mod in tt.items():
            if k.endswith("Module") and k not in PLAYED_MODULES and k not in ("ClampVelocityModule", "SubModule") \
                    and isinstance(mod, dict) and mod.get("enabled"):
                self.stats[f"{k} on (not played)"] += 1
        d.update({"id": str(ps_o.path_id), "node": sid, "name": sid.split("/")[-1],
                  "simulation": {"space": tt.get("moveWithTransform", 0), "scalingMode": tt.get("scalingMode", 0),
                                 "speed": tt.get("simulationSpeed", 1)},
                  "seedPolicy": {"kind": "liveEffectReset"}, "source": {"pathId": str(ps_o.path_id)}})
        sub = pruned(tt.get("SubModule", {}))
        for s in sub.get("subEmitters", []):
            s["emitter"] = {"m_PathID": str(s.get("emitter", {}).get("m_PathID", 0))}
        d["unsupportedModules"] = {"ClampVelocityModule": pruned(tt.get("ClampVelocityModule", {})), "SubModule": sub}
        if psr_o is not None:
            rt = psr_o.read_typetree()
            mats = list(psr_o.read().m_Materials)
            slots = self.slots(mats)
            rd = pruned({k: v for k, v in rt.items() if k in RENDERER_FIELDS})
            # LiveEffectBehaviour.PlayParticle (RVA 0x4C21DDC) turns on every renderer OnPlayableCreate collected
            # (GetComponentsInChildren<Renderer>): a renderer off in the prefab draws while the clip plays
            rd.update({"enabled": True, "renderMode": rt.get("m_RenderMode", 0),
                       "sortMode": rt.get("m_SortMode", 0), "materials": [s["material"] for s in slots],
                       "materialSlots": slots})
            # the Trails module draws with the renderer's second material (ParticleSystemRenderer.trailMaterial)
            trail = next((s["material"] for s in slots if s["index"] == 1), None)
            if trail and tt.get("TrailModule", {}).get("enabled"):
                rd["trailMaterial"] = trail
                self.stats["particle trails"] += 1
            if rt.get("m_RenderMode") == 4:
                rd["mesh"] = self.particle_mesh(try_deref(psr_o.read().m_Mesh))
            d["renderer"] = rd
        else:
            d["renderer"] = {"enabled": False}
        self.stats["particle systems"] += 1
        return d

    def prefab(self, go_r) -> str:
        """A prefab (its root GameObject) as nodes under the effects root, once; returns its key."""
        key = str(go_r.path_id)
        if key in self.prefabs:
            return key
        go = go_r.read()
        root_t = next(try_deref(c) for c in go.m_Components if try_deref(c) is not None and try_deref(c).type.name == "Transform")
        systems: list[dict] = []
        anim_paths: dict[int, str] = {}
        root_paths: dict[int, str] = {}

        def visit(t_o, parent: int, path: str, rel: str | None, arel: str | None):
            t = t_o.read()
            g = t.m_GameObject.read()
            here = f"{path}/{g.m_Name}" if path else g.m_Name
            # a sibling of the same name gets an id of its own ("#2" on): 458 particle systems in 36 MVs shared their
            # sibling's node until 2026-12-26 (Stella's six shooting stars flew from one, the last)
            if here in seen:
                k = 2
                while f"{here}#{k}" in seen:
                    k += 1
                here = f"{here}#{k}"
            seen.add(here)
            sid = f"{key}:{here}"
            rel = "" if rel is None else f"{rel}/{g.m_Name}" if rel else g.m_Name
            # (a clip's path binds the first of same-named siblings, as Unity's lookup by path does)
            root_paths.setdefault(zlib.crc32(rel.encode()), sid)
            if arel is None and "Animator" in self.by_go.get(t.m_GameObject.m_PathID, {}) and not anim_paths:
                arel = ""
            elif arel is not None:
                arel = f"{arel}/{g.m_Name}" if arel else g.m_Name
            if arel is not None:
                anim_paths.setdefault(zlib.crc32(arel.encode()), sid)
            i = len(self.nodes)
            node = G.Node(name=g.m_Name, children=[], extras={"stageId": sid})
            lp, lr, ls = t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale
            tt = UA.unity_to_gltf_t(np.array([lp.x, lp.y, lp.z], float))
            rr = UA.unity_to_gltf_q(np.array([lr.x, lr.y, lr.z, lr.w], float))
            rr /= np.linalg.norm(rr) or 1
            node.translation, node.rotation, node.scale = [float(x) for x in tt], [float(x) for x in rr], [ls.x, ls.y, ls.z]
            self.nodes.append(node)
            self.nodes[parent].children.append(i)
            nd: dict = {"id": sid}
            if not g.m_IsActive:
                nd["active"] = False
            comp = self.by_go.get(t.m_GameObject.m_PathID, {})
            node_of[t_o.path_id] = i
            mr_o, mf_o = comp.get("MeshRenderer"), comp.get("MeshFilter")
            if mr_o is not None and mf_o is not None:
                self.renderer(mr_o, mf_o, node, here, set(), [])
                self.renderer_entry(mr_o, comp, nd)
            if "ShaderProperty" in comp:
                # ShaderProperty.OnUpdate (7.2.0, 0x56194AC): every material of its node's Renderer gets
                # SetColor(COLOR_ID, color × intensity, alpha too) and SetVector(Y_AXIS_ID, transform.up); with
                # autoDisableRenderer the renderer is on only while alpha × intensity is above a threshold
                tt = comp["ShaderProperty"].read_typetree()
                c = tt.get("color", {})
                nd["shaderProperty"] = {"enabled": bool(tt.get("m_Enabled", 1)), "color": [c.get(k, 1) for k in "rgba"],
                                        "intensity": tt.get("intensity", 1), "autoDisableRenderer": bool(tt.get("autoDisableRenderer", 0))}
                self.stats["shader properties"] += 1
            if "LookAtAxis" in comp:
                tt = comp["LookAtAxis"].read_typetree()
                nd["lookAt"] = {"axis": tt.get("axis", 0), "enabled": bool(tt.get("m_Enabled", 1))}
                self.stats["look-at-axis"] += 1
            if "EffectDrawCameraSelectController" in comp:
                # Update (0x56A9A18): the layer changes only once _displayCameraLayerKind differs from its value at Start
                # (ObjectDisplayCameraLayerUtility.SetLayer: 0 LayerID.MainCamera, 1 SubCamera, 2 LiveMV, children too)
                tt = comp["EffectDrawCameraSelectController"].read_typetree()
                nd["cameraSelect"] = {"kind": tt.get("_displayCameraLayerKind", 2)}
                self.stats["camera selects"] += 1
            if "BrightnessMaterial" in comp:
                # Update (0x56BCF78): its renderer's property block _Intensity = intensity, _MainTex_ST = mainTexST
                tt = comp["BrightnessMaterial"].read_typetree()
                st = tt.get("mainTexST", {})
                nd["brightnessMaterial"] = {"intensity": tt.get("intensity", 1), "mainTexST": [st.get(k, d) for k, d in zip("xyzw", (1, 1, 0, 0))]}
                self.stats["brightness materials"] += 1
            if "SpriteRenderer" in comp and mr_o is None:
                rm = self.sprite(comp["SpriteRenderer"], node, g.m_Name)
                if rm:
                    nd["rendererMaterials"] = [rm]
            if "SkinnedMeshRenderer" in comp and mr_o is None:
                skins.append((comp, node, nd))
            if "ParticleSystem" in comp:
                systems.append(self.system(comp["ParticleSystem"], comp.get("ParticleSystemRenderer"), sid))
                if "ParticleShaderSettings" in comp:
                    # UpdateMode (0x564A834): custom data stream 1 = 1 (Additive) or 0 (AlphaBlend), which Sekai/Particles/
                    # Additive+AlphaBlend reads as uv0.z: alpha kept only where it's ≤ .5, so Additive adds
                    mode = comp["ParticleShaderSettings"].read_typetree().get("mode", 0)
                    systems[-1].setdefault("renderer", {})["shaderMode"] = mode
                    self.stats["particle shader settings"] += 1
            self.node_defs.append(nd)
            for c in t.m_Children:
                co = self.trs.get(c.m_PathID)
                if co is not None:
                    visit(co, i, here, rel, arel)

        node_of: dict[int, int] = {}
        skins: list = []
        seen: set[str] = set()
        visit(root_t, 0, "", None, None)
        # SkinnedMeshRenderers once every node is made (their bones are the prefab's nodes, which its clip moves):
        # 104 in 9 MVs (0610's 55, 征け's 24, お気に召すまま's two monitors) were left out until 2026-12-23
        for comp, node, nd in skins:
            smr_o = comp["SkinnedMeshRenderer"]
            ok = self.boneless(smr_o, node, nd) if not smr_o.read_typetree().get("m_Bones") else \
                self.skinned(smr_o, node, node_of, self.nodes)
            if ok:
                self.renderer_entry(smr_o, comp, nd)
        self.paths[key] = anim_paths or root_paths
        self.prefabs[key] = {"name": go.m_Name, "root": f"{key}:{go.m_Name}", "systems": systems}
        return key

    def binding_class(self, clip_r, b: dict) -> str | None:
        """A MonoBehaviour binding's script class (its MonoScript, in the clip's file or one it names)."""
        s = b.get("script") or {}
        if not s.get("m_PathID"):
            return None
        key = (clip_r.assets_file.name, s.get("m_FileID", 0), s["m_PathID"])
        if key not in self.script_classes:
            self.script_classes[key] = self.script_class(clip_r, s)
        return self.script_classes[key]

    def script_class(self, clip_r, s: dict) -> str | None:
        try:
            f = clip_r.assets_file
            if s.get("m_FileID"):
                name = f.externals[s["m_FileID"] - 1].path.split("/")[-1].lower()
                return next((o.read().m_ClassName for o in self.env.objects if o.path_id == s["m_PathID"]
                             and o.assets_file.name.lower() == name and o.type.name == "MonoScript"), None)
            return f.objects[s["m_PathID"]].read().m_ClassName
        except Exception:  # noqa: BLE001
            return None

    def animation(self, clip_r, key: str) -> dict:
        """A prefab's AnimationClip sampled at FPS: per animated node its position / quaternion / scale (glTF axes),
        m_IsActive, m_Enabled, and material channels: a colour's, vector's or texture _ST's component, or a float
        (`_Intensity`, …), on a MeshRenderer's material or (`renderer` 199) a ParticleSystemRenderer's. (Until 2026-12-22
        only colour and _ST components, and none on the particle renderers: 6,392 _Color bindings in 73 MVs.)"""
        ct = clip_r.read_typetree()
        times, vals, _ = UA.decode_clip(ct, FPS)
        paths = self.paths[key]
        rows: dict[tuple, int] = {}
        orders: dict[tuple, int] = {}
        b_of: dict[tuple, dict] = {}
        i = 0
        for b in ct["m_ClipBindingConstant"]["genericBindings"]:
            n = {1: 3, 2: 4, 3: 3, 4: 3}.get(b["attribute"], 1) if b["typeID"] == TRANSFORM else 1
            rows[(b["path"], b["typeID"], b["attribute"])] = i
            b_of[(b["path"], b["typeID"], b["attribute"])] = b
            orders[(b["path"], b["typeID"], b["attribute"])] = b.get("customType", 4)
            i += n
        channels, unknown = [], collections.Counter()
        names, floats = {}, set()
        for m in self.mat_defs.values():
            for prop in [*m["colors"], *[f"{s}_ST" for s in m["textures"]], "_MainTex_ST", "_BaseMap_ST"]:
                names[zlib.crc32(prop.encode()) & 0x0FFFFFFF] = prop
            for prop in m["floats"]:
                if prop not in m["colors"]:
                    names[zlib.crc32(prop.encode()) & 0x0FFFFFFF] = prop
                    floats.add(prop)
        for (path, ty, at), r in rows.items():
            node = paths.get(path)
            if node is None:
                unknown["a node this prefab doesn't have (Unity skips it)"] += 1
                continue
            if ty == TRANSFORM and at == 1:
                channels.append({"node": node, "property": "position",
                                 "values": collapsed([[r6(-vals[r, f]), r6(vals[r + 1, f]), r6(vals[r + 2, f])] for f in range(len(times))])})
            elif ty == TRANSFORM and at in (2, 4):
                qs = []
                for f in range(len(times)):
                    q = (vals[r:r + 4, f] if at == 2 else euler_q_unity(*vals[r:r + 3, f], orders[(path, ty, at)]))
                    q = q / (np.linalg.norm(q) or 1)
                    g = [q[0], -q[1], -q[2], q[3]]
                    if qs and np.dot(qs[-1], g) < 0:
                        g = [-x for x in g]
                    qs.append([r6(x) for x in g])
                channels.append({"node": node, "property": "quaternion", "values": collapsed(qs)})
            elif ty == TRANSFORM and at == 3:
                channels.append({"node": node, "property": "scale",
                                 "values": collapsed([[r6(vals[r + k, f]) for k in range(3)] for f in range(len(times))])})
            elif ty == GAMEOBJECT and at == M_ISACTIVE:
                channels.append({"node": node, "property": "m_IsActive", "values": collapsed([int(v > 0.5) for v in vals[r]])})
            elif ty in (RENDERER, ANY_RENDERER, PS_RENDERER, SKINNED_RENDERER) and at == M_ENABLED:
                channels.append({"node": node, "property": "m_Enabled", "values": collapsed([int(v > 0.5) for v in vals[r]]),
                                 **({"renderer": PS_RENDERER} if ty == PS_RENDERER else {})})
            elif ty == SKINNED_RENDERER and at in self.shape_names.get(node, {}):
                k = self.shape_names[node][at]
                channels.append({"node": node, "property": "morph", "target": {"index": k},
                                 "values": collapsed([r6(v / self.shape_full[node][k]) for v in vals[r]])})
            elif ty == MONOBEHAVIOUR:
                cls = self.binding_class(clip_r, b_of[(path, ty, at)])
                # (a component switched on and off: its m_Enabled, which the field list leaves out)
                field = "m_Enabled" if at == M_ENABLED and cls in COMPONENT_CLASSES else self.component_fields.get(cls, {}).get(at)
                if field is None:
                    unknown[f"typeID 114 ({cls or 'unknown class'})"] += 1
                    continue
                channels.append({"node": node, "property": "component", "target": {"class": cls, "field": field},
                                 "values": collapsed([r6(v) for v in vals[r]])})
            elif ty in (RENDERER, ANY_RENDERER, PS_RENDERER, SKINNED_RENDERER):
                prop = names.get(at & 0x0FFFFFFF)
                comp = at >> 28
                if prop is None or comp > 7:
                    unknown["a material property not on the effect materials"] += 1
                    continue
                target = {"property": prop} if prop in floats else \
                    {"property": prop, "component": ("rgba" if prop.endswith("Color") else "xyzw")[comp % 4]}
                channels.append({"node": node, "property": "material", "values": collapsed([r6(v) for v in vals[r]]),
                                 "target": target, **({"renderer": PS_RENDERER} if ty == PS_RENDERER else {})})
            else:
                unknown[f"typeID {ty}"] += 1
        for why, n in unknown.items():
            self.notes.append(f"animation {ct['m_Name']}: {n} × {why}")
        mc = ct["m_MuscleClip"]
        return {"duration": r6(mc["m_StopTime"] - mc["m_StartTime"]), "fps": FPS,
                "loop": bool(ct.get("m_AnimationClipSettings", {}).get("m_LoopTime")), "channels": channels}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bundles", type=Path, required=True)
    ap.add_argument("--mv", required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    mv = f"{int(a.mv):04d}"
    timeline = f"live_pv/timeline/{mv}/effect"
    if not (a.bundles / timeline).exists():
        raise SystemExit(f"MV {mv}: fetch {timeline} first (pjsk_fetch.py get)")
    files = closure(a.bundles, [timeline])
    env = load_env(files)
    objs = {(o.assets_file.name, o.path_id): o for o in env.objects}
    tl_file = env.files[str(a.bundles / timeline)]
    cabs = set(getattr(tl_file, "files", {}) or {})
    local = {o.path_id: o for o in env.objects if o.assets_file.name in cabs}
    a.out.mkdir(parents=True, exist_ok=True)
    ex = EffectsExporter(env, a.out)

    def deref(owner, pptr: dict):
        """A PPtr from one of the timeline's objects (file 0: its own file; others through its externals)."""
        if not pptr or not pptr.get("m_PathID"):
            return None
        if pptr["m_FileID"] == 0:
            return objs.get((owner.assets_file.name, pptr["m_PathID"]))
        try:
            ext = owner.assets_file.externals[pptr["m_FileID"] - 1].path.split("/")[-1].lower()
        except IndexError:
            return None
        return next((o for (f, p), o in objs.items() if f.lower() == ext and p == pptr["m_PathID"]), None)

    entries, animations = [], {}
    skipped = collections.Counter()

    def walk(o, index: str, muted: bool):
        tt = o.read_typetree()
        kind, name = script_name(local, tt), tt["m_Name"]
        muted = muted or bool(tt.get("m_Muted"))
        for k, child in enumerate(tt.get("m_Children", [])):
            c = local.get(child["m_PathID"])
            if c is not None:
                walk(c, f"{index}.{k}", muted)
        if kind != "LiveEffectTrack":
            if kind not in ("GroupTrack",):
                skipped[f"{kind} {name!r}"] += 1
            return
        for n, c in enumerate(tt.get("m_Clips", [])):
            asset = local.get(c["m_Asset"]["m_PathID"])
            if asset is None:
                continue
            tpl = asset.read_typetree().get("template", {})
            prefab_r = None if muted else deref(asset, tpl.get("prefab"))
            if prefab_r is None and not muted:
                skipped[f"{name}: a prefab outside the fetched bundles"] += 1
                continue
            e = {"id": f"{index}:{n}", "binding": name, "parentNodeName": tpl.get("parentNodeName", ""), "muted": muted,
                 "start": r6(c["m_Start"]), "duration": r6(c["m_Duration"]), "clipIn": r6(c["m_ClipIn"]),
                 "timeScale": r6(c["m_TimeScale"]), "preExtrapolation": c["m_PreExtrapolationMode"],
                 "postExtrapolation": c["m_PostExtrapolationMode"],
                 "preExtrapolationTime": c.get("m_PreExtrapolationTime"), "postExtrapolationTime": c.get("m_PostExtrapolationTime")}
            for k in ("preExtrapolationTime", "postExtrapolationTime"):
                v = e[k]
                e[k] = r6(v) if isinstance(v, (int, float)) and math.isfinite(v) and abs(v) < 1e6 else None
            if muted:
                entries.append(e)
                continue
            e["prefabKey"] = ex.prefab(prefab_r)
            clip_r = deref(asset, tpl.get("clip"))
            if clip_r is not None:
                ak = f"{e['prefabKey']}:{clip_r.read().m_Name}"
                if ak not in animations:
                    animations[ak] = ex.animation(clip_r, e["prefabKey"])
                e["animation"] = ak
            entries.append(e)

    for o in local.values():
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if script_name(local, tt) == "TimelineAsset":
                for k, t in enumerate(tt["m_Tracks"]):
                    to = local.get(t["m_PathID"])
                    if to is not None:
                        walk(to, str(k), False)
    for why, n in sorted(skipped.items()):
        ex.notes.append(f"{n} × {why}")

    g = ex.out.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)]
    g.nodes = ex.nodes
    g.scenes = [G.Scene(name="effects", nodes=[0])]
    g.scene = 0
    ex.out.save(a.out / "effects.glb")
    report = {"mv": mv, "entries": len(entries), "muted": sum(e["muted"] for e in entries), "prefabs": len(ex.prefabs),
              "animations": len(animations), "materials": len(ex.mat_defs), "textures": len(ex.tex_files),
              "stats": dict(ex.stats), "notes": ex.notes}
    data = {"format": FORMAT, "geometry": "effects.glb", "entries": entries, "prefabs": ex.prefabs, "nodes": ex.node_defs,
            "materials": ex.mat_defs, "animations": animations, "report": report}
    (a.out / "effects.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
