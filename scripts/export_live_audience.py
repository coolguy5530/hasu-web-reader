#!/usr/bin/env python3
"""Export a venue's audience (the game's crowd, Inspix AudienceRenderingAreaManager) and the live timelines' audience
tracks for the choreo viewer (src/live/audience.ts).

How the game draws it (5.1.0 code): each AudienceRenderingAreaManager (one per seating area) holds the venue's
VenueData area (seats: position, euler rotation, baseAudienceId), the base audience characters (AudienceReference:
an Animator and its LODRendererReferences), AudienceConfigData (two LOD materials with their screen-projected sizes,
the penlight materials) and an axisOffsetRange. Every frame AudienceRenderer bakes each base character's animated
skinned mesh (RenderLOD0, RVA 0x501CDA4: BakeMesh, LODMaterials[0]) and draws it once per seat that shows LOD0;
LOD1 seats get the base's static card (GetSharedMesh(MeshFilter), 0x501D05C, LODMaterials[1]: the cutout shader);
past LOD1 no body is drawn, only the penlights, which every visible seat holds, placed by the base character's
animated hand bones (CalculateRelativeMatrix, 0x501D34C: TRS(the hand's position relative to the character, its
rotation, 1); not the penlight objects under the hands, whose own offsets the game never reads). The compute shader AudienceCullingAndLODComputeShader (its
Metal source is in the bundle) culls a ±0.5 × ±1.8 × ±0.5 m box per seat against the camera frustum and picks LOD0
when 1.6 / (2 × _FoVScale × distance) >= lodData[0].screenProjectedSize, else LOD1 when >= lodData[1]'s, else none.
The body shader Custom/IndirectUnlit/AudienceBody is the baked position × the seat matrix, and _MainTex × _BaseColor,
which AudienceBodyColorTrack sets (its per-seat atlas cell divides the UVs by _GridSize, (1, 1) in every venue: no
effect). The dump's one body material has the Hasu01_Audience atlas, but the play-off arena's and the beach's meshes
were made for their own atlases (AK_Audience_Selection, TK_audience), which their fbx materials hold and the
broadcasts show: those bases are marked ownTexture and draw with their GLB material's map.

Writes, for a stage (positional argument):
  <out>/<stage>_audience.glb    the base characters (their hierarchies, the LOD0 skinned mesh, the LOD1 card), as
                                export_costume.py writes prefabs
  <out>/<stage>_audience.json   {"format": "live-audience-stage/1", "areas": [{"area", "seats": [[x, y, z, ry, base
                                (, rx, rz)], ...], "axisOffset": [[xmin, xmax], [ymin, ymax], [zmin, zmax]], "penlightColors":
                                [[r, g, b, a, weight], ...]}], "lod": [size0, size1], "bases": [{"root", "lod0",
                                "lod1", "handL", "handR"} node names, "penlightL", "penlightR" mesh indexes, "ownTexture"
                                where the base's own material has another atlas than the body's], "body":
                                {"texture", "grid", "color", "cutoff"}, "penlightL"/"penlightR": {material values},
                                "penlightMeshes": [{"position", "uv", "index"}] (Unity space, the hand bone's), "clips":
                                {name: clip},
                                "controller": {"default", "states": {name:
                                {"clip", "speed"}}, "triggers": {name: {"state", "duration", "offset", "fixed"}}}}
                                (Unity space: the viewer converts; clips as {"rate", "frames", "loop", "tracks":
                                {relative path: {"p"|"q"|"s": flat frames, or one frame when constant}}}, glTF axes)
  <out>/<stage>_audience_*.webp  the body atlas and the penlight textures (lossless; PNG before 2026-12-21)
And with --live <live dir> (the stage from its index.json):
  <live>/audience.json          {"format": "live-audience/1", "stage", "timelines": {name: "audience/<name>.json" |
                                null}, "standIns": {name: source}, "penlights": [[r, g, b, a, weight], ...] (every
                                area's list where no clip plays, when the venue's default is for another roster:
                                live_penlights), "penlightsFrom", "derivedPenlight": {timeline: [[start, end, clip]]} (the clip
                                of a timeline the dump lacks, and LIVE_EXTRA_CLIPS: derived_clips)}
  <live>/audience/<tl>.json     {"window": [start, end], "body": [[start, end, [r, g, b, a]]], "penlight": [[start,
                                end, {"colors", "noise", "areaMode", "areas"}]], "animation": [[start, end,
                                {"triggers": [[name, speed, weight]], "noise"}]]} (segment seconds)

Usage (main checkout's uv environment):
  uv run python -I scripts/export_live_audience.py 3d_stage_37 [--out public/assets/live/crowd]
  uv run python -I scripts/export_live_audience.py --live public/assets/live/fes-20251031 [--stand-in-stages 37,39,38]
The dump is untrusted input: always run with `python -I`.
"""
from __future__ import annotations

import argparse
import collections
import functools
import json
import math
import sys
import zlib
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import alst_decode as A  # noqa: E402
import unity_assets as UA  # noqa: E402
from export_costume import CostumeExporter, Glb, vec  # noqa: E402
from unity_gltf import load_closure, trs_mat  # noqa: E402
from export_live_dmx import find_main  # noqa: E402
from export_live_effects import mesh_data  # noqa: E402
from export_live_lighting import STAND_IN_HELP, TimelineReader, stand_in, stand_in_stages  # noqa: E402
from glb_webp_textures import save_webp  # noqa: E402  (the textures as lossless WebP: the same pixels as PNG, 36% smaller)

TRANSFORM = 4  # Unity ClassID
CURVES = {1: 3, 2: 4, 3: 3, 4: 3}  # Transform binding attribute -> curves: position, rotation, scale, euler


def r5(x: float) -> float:
    return round(float(x), 5) if math.isfinite(x) else 0.0


def color(c: dict) -> list[float]:
    return [r5(c[k]) for k in "rgba"]


def seat(s: dict) -> list:
    """[x, y, z, euler y, base] + [euler x, euler z] when either isn't 0 (the play-off arena's stands lean back)."""
    def deg(v):
        v = r5((v + 180) % 360 - 180)
        return 0 if abs(v) < 1e-4 else v
    rx, rz = deg(s["rotation"]["x"]), deg(s["rotation"]["z"])
    p = s["position"]
    return [r5(p["x"]), r5(p["y"]), r5(p["z"]), r5(s["rotation"]["y"]), s["baseAudienceId"], *((rx, rz) if rx or rz else ())]


class AudienceGlb(CostumeExporter):
    """export_costume.py's prefab exporter on scene objects: the base characters' hierarchies and the chosen renderers."""

    def __init__(self, env, glb: Glb, roots: list, renderers: list):
        super().__init__(env, "", glb)
        self._roots, self._renderers = roots, renderers

    def roots(self) -> list:
        return self._roots

    def renderers(self):
        return iter(self._renderers)


class StageAudience:
    def __init__(self, env, scene: list):
        self.env = env
        self.ex = AudienceGlb(env, Glb(), [], [])
        self.scene = scene
        self.textures: dict[str, object] = {}

    def resolve(self, obj, pptr):
        return self.ex.resolve(obj.assets_file, pptr) if pptr else None

    def script(self, obj) -> str | None:
        try:
            return obj.read().m_Script.read().m_ClassName
        except Exception:  # noqa: BLE001
            return None

    def transform_of(self, comp) -> object:
        go_obj = self.resolve(comp, comp.read_typetree()["m_GameObject"])
        for c in go_obj.read_typetree()["m_Component"]:
            co = self.resolve(go_obj, c["component"])
            if co is not None and co.type.name == "Transform":
                return co
        raise ValueError("no Transform")

    def renderer_of(self, comp) -> object | None:
        """The renderer on a MeshFilter's (or SkinnedMeshRenderer's own) GameObject."""
        if comp.type.name == "SkinnedMeshRenderer":
            return comp
        go_obj = self.resolve(comp, comp.read_typetree()["m_GameObject"])
        for c in go_obj.read_typetree()["m_Component"]:
            co = self.resolve(go_obj, c["component"])
            if co is not None and co.type.name == "MeshRenderer":
                return co
        return None

    def name_of(self, comp) -> str:
        return self.resolve(comp, comp.read_typetree()["m_GameObject"]).read_typetree()["m_Name"]

    def rel_paths(self, root) -> dict[int, str]:
        """CRC32 of each transform path under root (relative, '' for root): the generic bindings' paths."""
        out = {}

        def visit(tr, rel):
            out[zlib.crc32(rel.encode())] = rel
            for c in tr.read_typetree()["m_Children"]:
                co = self.resolve(tr, c)
                if co is not None:
                    name = self.name_of(co)
                    visit(co, f"{rel}/{name}" if rel else name)

        visit(root, "")
        return out

    def material_values(self, owner, pptr, tex_prefix: str) -> dict:
        m_obj = self.resolve(owner, pptr)
        m = m_obj.read_typetree()
        sh = self.resolve(m_obj, m["m_Shader"])
        props = m["m_SavedProperties"]
        out = {"name": m["m_Name"], "shader": sh.read_typetree()["m_ParsedForm"]["m_Name"] if sh else None,
               "floats": {k: r5(v) for k, v in props["m_Floats"]},
               "colors": {k: color(v) for k, v in props["m_Colors"]}, "textures": {}}
        for slot, t in props["m_TexEnvs"]:
            tex = self.resolve(m_obj, t["m_Texture"])
            if tex is None or tex.type.name != "Texture2D":
                continue
            name = f"{tex_prefix}_{tex.read().m_Name}"
            self.textures[name] = tex
            out["textures"][slot] = name
        return out

    def main_texture(self, owner, pptr) -> object | None:
        """A material's _MainTex / _BaseMap Texture2D (None for a material without one, like the hall's Lit)."""
        m_obj = self.resolve(owner, pptr)
        if m_obj is None:
            return None
        for slot, t in m_obj.read_typetree()["m_SavedProperties"]["m_TexEnvs"]:
            if slot in ("_MainTex", "_BaseMap"):
                tex = self.resolve(m_obj, t["m_Texture"])
                if tex is not None and tex.type.name == "Texture2D":
                    return tex
        return None

    def clip(self, clip_obj, paths: dict[int, str]) -> dict:
        ct = clip_obj.read_typetree()
        times, values, _ = UA.decode_clip(ct)
        tracks: dict[str, dict] = {}
        k = 0
        for b in ct["m_ClipBindingConstant"]["genericBindings"]:
            n = CURVES.get(b["attribute"], 1) if b["typeID"] == TRANSFORM else 1
            rel = paths.get(b["path"])
            if b["typeID"] == TRANSFORM and rel is not None and b["attribute"] in CURVES:
                rows = values[k:k + n].T  # frames × n
                if b["attribute"] == 1:
                    key, frames = "p", [[-v[0], v[1], v[2]] for v in rows]
                elif b["attribute"] in (2, 4):
                    q = rows if b["attribute"] == 2 else np.array([A.euler_to_quat(v) for v in rows])
                    key, frames = "q", [[v[0], -v[1], -v[2], v[3]] for v in q]
                else:
                    key, frames = "s", [list(v) for v in rows]
                flat = [r5(x) for f in frames for x in f]
                if all(abs(flat[i] - flat[i % len(frames[0])]) < 1e-6 for i in range(len(flat))):
                    flat = flat[: len(frames[0])]  # constant: one frame
                tracks.setdefault(rel, {})[key] = flat
            k += n
        return {"rate": r5(ct.get("m_SampleRate") or 30.0), "frames": len(times),
                "loop": bool(ct["m_MuscleClip"].get("m_LoopTime")), "tracks": tracks}

    def controller(self, controller_obj, clip_names: list[str]) -> dict:
        """The base characters' AnimatorController, flattened: {"default": state, "states": {name: {"clip", "speed"}},
        "triggers": {trigger: {"state", "duration", "offset", "fixed"}}}. Every state loops one clip and is reached
        from AnyState by the trigger of its name (the crowd's AudienceAnimationTrack sets them)."""
        tt = controller_obj.read_typetree()
        tos = {int(k): v for k, v in tt["m_TOS"]}
        sm = tt["m_Controller"]["m_StateMachineArray"][0]["data"]
        states, names = {}, []
        for st in sm["m_StateConstantArray"]:
            d = st["data"]
            name = tos.get(d["m_NameID"], str(len(names)))
            names.append(name)
            bt = d["m_BlendTreeConstantArray"][0]["data"] if d["m_BlendTreeConstantArray"] else None
            clip = clip_names[bt["m_NodeArray"][0]["data"]["m_ClipID"]] if bt else None
            states[name] = {"clip": clip, "speed": r5(d["m_Speed"])}
        triggers = {}
        for t in sm["m_AnyStateTransitionConstantArray"]:
            d = t["data"]
            for c in d["m_ConditionConstantArray"]:
                trig = tos.get(c["data"]["m_EventID"])
                if trig:
                    triggers[trig] = {"state": names[d["m_DestinationState"]], "duration": r5(d["m_TransitionDuration"]),
                                      "offset": r5(d["m_TransitionOffset"]), "fixed": bool(d.get("m_HasFixedDuration", True))}
        return {"default": names[sm["m_DefaultState"]], "states": states, "triggers": triggers}

    def run(self, out_dir: Path, stage: str) -> dict:
        managers = [o for o in self.scene if o.type.name == "MonoBehaviour" and self.script(o) == "AudienceRenderingAreaManager"]
        if not managers:
            raise SystemExit(f"{stage}: no AudienceRenderingAreaManager (a venue without a crowd)")
        mtts = [(m, m.read_typetree()) for m in managers]
        m0, t0 = mtts[0]
        venue_obj = self.resolve(m0, t0["venueData"])
        venue = venue_obj.read_typetree()
        bases_tt = t0["baseAudienceData"]
        for m, tt in mtts[1:]:
            if [b["animator"]["m_PathID"] for b in tt["baseAudienceData"]] != [b["animator"]["m_PathID"] for b in bases_tt]:
                print(f"  note: area {tt['areaIndex']} has other base characters; area {t0['areaIndex']}'s are used")
        roots, renderers, bases, base_tex = [], [], [], []  # base_tex: each base's own texture (or None)
        penlight_meshes: list[dict] = []  # unique meshes; bases name theirs by index
        for b in bases_tt:
            animator = self.resolve(m0, b["animator"])
            root = self.transform_of(animator)
            roots.append(root)
            lods = b["audienceLods"]
            skinned = next((self.resolve(m0, l["skinnedMeshRenderer"]) for l in lods if l["type"] == 1 and l["skinnedMeshRenderer"]["m_PathID"]), None)
            card = next((self.resolve(m0, l["meshFilter"]) for l in lods if l["type"] == 0 and l["meshFilter"]["m_PathID"]), None)
            entry = {"root": self.name_of(animator)}
            own = None  # the texture of the LOD0 renderer's own (fbx) material, which the GLB carries
            for key, comp in (("lod0", skinned), ("lod1", card)):
                if comp is None:
                    continue
                entry[key] = self.name_of(comp)
                r = self.renderer_of(comp)
                if r is not None:
                    renderers.append(r)
                    if key == "lod0":
                        own = next((t for t in (self.main_texture(r, m) for m in r.read_typetree()["m_Materials"]) if t is not None), None)
            base_tex.append(own)
            if skinned is not None:
                # FindHandBoneReference (0x5020A50): the hands are bones of the LOD0 skinned mesh, found by name
                bone_names = [self.name_of(t) for t in (self.resolve(skinned, p) for p in skinned.read_typetree()["m_Bones"]) if t is not None]
                for key, side in (("handL", "LeftHand"), ("handR", "RightHand")):
                    hand = next((n for n in bone_names if n.endswith(side)), None)
                    if hand:
                        entry[key] = hand
            # RenderPenlightMeshIndirect (0x501D784): audienceLods[0]'s left / right penlight mesh. Their renderers have
            # no material (the config's are drawn instead), so the meshes go into the JSON
            for key, field in (("penlightL", "leftPenlightMesh"), ("penlightR", "rightPenlightMesh")):
                comp = self.resolve(m0, lods[0].get(field))
                if comp is not None:
                    md = mesh_data(self.resolve(comp, comp.read_typetree()["m_Mesh"]))
                    if md not in penlight_meshes:
                        penlight_meshes.append(md)
                    entry[key] = penlight_meshes.index(md)
            bases.append(entry)
        # the GLB: the base characters as prefabs
        self.ex._roots, self.ex._renderers = roots, renderers
        self.ex.run()
        glb_path = out_dir / f"{stage}_audience.glb"
        self.ex.glb.write(glb_path)
        cfg = t0["audienceConfigData"]
        body = self.material_values(m0, cfg["lodData"][0]["material"], f"{stage}_audience")
        card = self.material_values(m0, cfg["lodData"][1]["material"], f"{stage}_audience")
        pen_l = self.material_values(m0, cfg["penlightLeftMaterial"], f"{stage}_audience")
        pen_r = self.material_values(m0, cfg["penlightRightMaterial"], f"{stage}_audience")
        # a base whose meshes were made for another atlas than the config's (the play-off arena's AK_audience_*, the
        # beach's TM_audience_*) draws with its own material's, in the GLB (docs/live-viewer.md, the crowd)
        body_tex = self.main_texture(m0, cfg["lodData"][0]["material"])
        key = (lambda t: (t.assets_file.name, t.path_id) if t is not None else None)
        own_names = set()
        for entry, tex in zip(bases, base_tex):
            if tex is not None and key(tex) != key(body_tex):
                entry["ownTexture"] = True
                own_names.add(tex.read_typetree()["m_Name"])
        if own_names:
            n_own = sum(1 for e in bases if e.get("ownTexture"))
            print(f"  note: {n_own} bases draw with their own atlas ({', '.join(sorted(own_names))}), not the body material's")
        # the clips: the base characters' shared controller
        animator0 = self.resolve(m0, bases_tt[0]["animator"])
        ctrl_obj = self.resolve(animator0, animator0.read_typetree()["m_Controller"])
        clip_objs = [self.resolve(ctrl_obj, p) for p in ctrl_obj.read_typetree()["m_AnimationClips"]]
        names = [c.read().m_Name if c is not None else None for c in clip_objs]
        paths = self.rel_paths(roots[0])
        clips = {}
        for n, c in zip(names, clip_objs):
            if c is not None and n not in clips:
                clips[n] = self.clip(c, paths)
        areas = []
        for m, tt in mtts:
            area = venue["Areas"][tt["areaIndex"]]
            ax = tt["axisOffsetRange"]
            areas.append({
                "area": tt["areaIndex"], "name": area.get("areaName", ""),
                "seats": [seat(s) for s in area["seats"]],
                "axisOffset": [[r5(ax[k]["x"]), r5(ax[k]["y"])] for k in ("XRange", "YRange", "ZRange")],
                "penlightColors": penlight_list(tt["defaultPenlightColorWithWeights"]),
                "lookAt": bool(tt["lookAt"].get("enableLookAt"))})
        for name, tex in self.textures.items():
            save_webp(tex.read().image, out_dir / f"{name}.webp")
        data = {"format": "live-audience-stage/1", "stage": stage, "areas": areas,
                "lod": [r5(l["screenProjectedSize"]) for l in cfg["lodData"]], "bases": bases,
                "body": body, "card": card, "penlightL": pen_l, "penlightR": pen_r,
                "penlightMeshes": penlight_meshes,
                "clips": clips, "controller": self.controller(ctrl_obj, names)}
        (out_dir / f"{stage}_audience.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
        n_seats = sum(len(a["seats"]) for a in areas)
        print(f"{stage}: {len(areas)} areas, {n_seats} seats, {len(bases)} base characters, {len(clips)} clips "
              f"(default state {data['controller']['default']}) -> {glb_path} ({glb_path.stat().st_size / 1e3:.0f} kB), {len(self.textures)} textures")
        return data

    # -- the scene's own figures ---------------------------------------------------------------
    def world(self, tr) -> np.ndarray:
        """A transform's world matrix (Unity space)."""
        m = np.eye(4)
        while tr is not None:
            tt = tr.read_typetree()
            m = trs_mat(*(vec(tt[k], "xyzw" if k == "m_LocalRotation" else "xyz")
                          for k in ("m_LocalPosition", "m_LocalRotation", "m_LocalScale"))) @ m
            tr = self.resolve(tr, tt["m_Father"])
        return m

    def active(self, tr) -> bool:
        while tr is not None:
            tt = tr.read_typetree()
            if not self.resolve(tr, tt["m_GameObject"]).read_typetree().get("m_IsActive", True):
                return False
            tr = self.resolve(tr, tt["m_Father"])
        return True

    def under(self, root) -> list:
        """The transforms under root (root included), depth first."""
        out, stack = [], [root]
        while stack:
            t = stack.pop()
            out.append(t)
            stack += [c for c in (self.resolve(t, p) for p in reversed(t.read_typetree()["m_Children"])) if c is not None]
        return out

    def run_figures(self, out_dir: Path, stage: str) -> dict:
        """The scene's own audience figures (the 1st music hall's 436 under audience_All, the off-campus venues' Mob001):
        plain scene objects, not the AudienceRenderingAreaManager crowd. Each is an Animator on Mob001_AnimationController
        (or its _15FPS copy) over a skinned body (URP Unlit: _BaseMap × _BaseColor) and two penlight MeshRenderers
        (Effect/rs_penlight) under its hands. No timeline in the dump drives them (no AudienceAnimationTrack, body colour
        or penlight track for these venues), so every Animator plays the controller's default state (Wait) from the
        scene's start, all in step, and the materials keep their own values. Written as a crowd (audience.ts) with
        "figures": true: a base per kind of figure (the first one's hierarchy, its root at the origin), a seat per figure
        (its root's world position, euler and uniform scale: 14 at 04 and 02 aren't 1), LOD0 only (as export_live_stage.py, which skips
        renderers in LOD 1+), and handL / handR naming the penlight objects themselves, which the scene draws where they
        hang under the hands. "hide" names the stage GLB's nodes the figures replace (the penlights, exported there under
        the scene's unposed hands)."""
        figures = []  # (root transform, skinned renderer, penlight renderers, controller)
        others = collections.Counter()
        for o in self.scene:
            if o.type.name != "Animator":
                continue
            tt = o.read_typetree()
            ctrl = self.resolve(o, tt["m_Controller"])
            root = self.transform_of(o)
            if not self.active(root):
                continue
            if not tt.get("m_Enabled", 1):
                raise SystemExit(f"{stage}: {self.name_of(o)}'s Animator is disabled (it would stand unposed: not handled)")
            name = ctrl.read_typetree()["m_Name"] if ctrl is not None else ""
            trs = self.under(root)
            comps = [self.resolve(t, c["component"]) for t in trs
                     for c in self.resolve(t, t.read_typetree()["m_GameObject"]).read_typetree()["m_Component"]]
            skinned = [c for c in comps if c is not None and c.type.name == "SkinnedMeshRenderer"]
            if not name.startswith("Mob001_AnimationController"):
                if skinned:
                    others[name or "(no controller)"] += 1
                continue
            lod0 = None
            for c in comps:
                if c is not None and c.type.name == "LODGroup":
                    lods = c.read_typetree()["m_LODs"]
                    ids = {r["renderer"]["m_PathID"] for r in lods[0]["renderers"]} if lods else set()
                    lod0 = next((s for s in skinned if s.path_id in ids), None)
            body = lod0 or (skinned[0] if len(skinned) == 1 else None)
            if body is None:
                raise SystemExit(f"{stage}: figure {self.name_of(o)} has {len(skinned)} skinned meshes and no LOD 0 to pick")
            pens = [c for c in comps if c is not None and c.type.name == "MeshRenderer" and "Penlight" in self.name_of(c)]
            if any(not r.read_typetree().get("m_Enabled", 1) for r in (body, *pens)):
                raise SystemExit(f"{stage}: figure {self.name_of(o)} has a disabled renderer (not handled)")
            figures.append((root, body, pens, ctrl))
        if not figures:
            raise SystemExit(f"{stage}: no audience figures (no Animator on Mob001_AnimationController)")
        if len({f[3].path_id for f in figures}) > 1:
            raise SystemExit(f"{stage}: figures on more than one controller")
        for name, n in others.items():
            print(f"  note: {n} other animated figures left out ({name})")
        # a base per kind of figure: body mesh and material, penlight meshes
        def kind(f):
            root, body, pens, _ = f
            bt = body.read_typetree()
            return (self.resolve(body, bt["m_Mesh"]).path_id, tuple(m["m_PathID"] for m in bt["m_Materials"]),
                    tuple(sorted((self.name_of(p), self.resolve(p, self.mesh_filter(p)["m_Mesh"]).path_id) for p in pens)))
        kinds: dict[tuple, int] = {}
        templates, bases, seats, penlight_meshes = [], [], [], []
        pen_mat = None
        for f in figures:
            k = kind(f)
            if k not in kinds:
                kinds[k] = len(templates)
                templates.append(f)
            m = self.world(f[0])
            scale = np.linalg.norm(m[:3, :3], axis=0)
            if np.ptp(scale) > 1e-4:
                raise SystemExit(f"{stage}: figure {self.name_of(f[0])} has scale {scale} (only a uniform one is written)")
            r = m[:3, :3] / scale
            # Unity's euler (Quaternion.Euler: z, then x, then y: R = Ry Rx Rz)
            rx = math.degrees(math.asin(max(-1.0, min(1.0, -r[1, 2]))))
            ry = math.degrees(math.atan2(r[0, 2], r[2, 2]))
            rz = math.degrees(math.atan2(r[1, 0], r[1, 1]))
            s = {"position": dict(zip("xyz", m[:3, 3])), "rotation": {"x": rx, "y": ry, "z": rz}, "baseAudienceId": kinds[k]}
            row = seat(s)
            if abs(scale[0] - 1) > 1e-4:  # 104期OPENING!'s and the station plaza's figures are 0.96 and 0.947
                row += [0, 0][len(row) - 5:] + [r5(scale[0])]
            seats.append(row)
        # one body and one penlight material go into the JSON: every kind must share them
        mats = {k[1] for k in kinds}
        pen_mats = {tuple(p.read_typetree()["m_Materials"][0]["m_PathID"] for p in f[2]) for f in templates}
        if len(mats) > 1 or len({m for t in pen_mats for m in t}) > 1:
            raise SystemExit(f"{stage}: the figures' bodies or penlights have more than one material (one of each is written)")
        roots, renderers = [], []
        for root, body, pens, _ in templates:
            roots.append(root)
            renderers.append(body)
            entry = {"root": self.name_of(root), "lod0": self.name_of(body)}
            for p in pens:
                side = "L" if self.name_of(p).endswith("_L") else "R" if self.name_of(p).endswith("_R") else None
                if side is None:
                    continue
                md = mesh_data(self.resolve(p, self.mesh_filter(p)["m_Mesh"]))
                if md not in penlight_meshes:
                    penlight_meshes.append(md)
                entry[f"hand{side}"] = self.name_of(p)
                entry[f"penlight{side}"] = penlight_meshes.index(md)
                mats = p.read_typetree()["m_Materials"]
                if pen_mat is None and mats:
                    pen_mat = (p, mats[0])
            bases.append(entry)
        self.ex._roots, self.ex._renderers = roots, renderers
        self.ex.run()
        # the bases at the origin: the seats place them
        for n in self.ex.glb.gltf["scenes"][0]["nodes"]:
            node = self.ex.glb.gltf["nodes"][n]
            node.pop("translation", None)
            node.pop("rotation", None)
        glb_path = out_dir / f"{stage}_figures.glb"
        self.ex.glb.write(glb_path)
        prefix = f"{stage}_figures"
        body_mat = self.material_values(templates[0][1], templates[0][1].read_typetree()["m_Materials"][0], prefix)
        pen = self.material_values(pen_mat[0], pen_mat[1], prefix) if pen_mat else None
        pen_tex = None
        if pen_mat:
            # a Shader Graph's texture set on a node (not a property) is the shader's own (m_NonModifiableTextures),
            # bound whatever the material holds: rs_penlight's AudiencePenlight_Emit, which 21's and 23's materials lack
            m_obj = self.resolve(pen_mat[0], pen_mat[1])
            sh = self.resolve(m_obj, m_obj.read_typetree()["m_Shader"])
            for slot, t in (sh.read_typetree().get("m_NonModifiableTextures", []) if sh is not None else []):
                tex = self.resolve(sh, t)
                if tex is not None and tex.type.name == "Texture2D":
                    name = f"{prefix}_{tex.read().m_Name}"
                    self.textures[name] = tex
                    pen["textures"][slot] = name
                    pen_tex = slot
        ctrl_obj = templates[0][3]
        clip_objs = [self.resolve(ctrl_obj, p) for p in ctrl_obj.read_typetree()["m_AnimationClips"]]
        names = [c.read().m_Name if c is not None else None for c in clip_objs]
        paths = self.rel_paths(roots[0])
        ctrl = self.controller(ctrl_obj, names)
        # only the default state's clip: nothing fires the controller's triggers here
        default = ctrl["states"][ctrl["default"]]["clip"]
        clips = {n: self.clip(c, paths) for n, c in zip(names, clip_objs) if c is not None and n == default}
        for name, tex in self.textures.items():
            save_webp(tex.read().image, out_dir / f"{name}.webp")
        hide = sorted({b[k] for b in bases for k in ("handL", "handR") if k in b})
        data = {"format": "live-audience-stage/1", "stage": stage, "figures": True,
                "areas": [{"area": 0, "name": "figures", "seats": seats, "axisOffset": [[0, 0], [0, 0], [0, 0]],
                           "penlightColors": [], "lookAt": False}],
                "lod": [0, 0], "bases": bases, "body": body_mat, "card": body_mat,
                "penlightL": pen, "penlightR": pen, "penlightMeshes": penlight_meshes,
                "clips": clips, "controller": ctrl, "hide": hide,
                **({"penlightTexture": pen_tex} if pen_tex else {})}
        (out_dir / f"{stage}_figures.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
        print(f"{stage}: {len(seats)} figures, {len(bases)} kinds, {len(clips)} clips (default state "
              f"{data['controller']['default']}, {ctrl_obj.read_typetree()['m_Name']}) -> {glb_path} "
              f"({glb_path.stat().st_size / 1e3:.0f} kB), {len(self.textures)} textures; hides {hide}")
        return data

    def mesh_filter(self, renderer) -> dict:
        go_obj = self.resolve(renderer, renderer.read_typetree()["m_GameObject"])
        for c in go_obj.read_typetree()["m_Component"]:
            co = self.resolve(go_obj, c["component"])
            if co is not None and co.type.name == "MeshFilter":
                return co.read_typetree()
        raise ValueError(f"{self.name_of(renderer)}: no MeshFilter")


# ---------------------------------------------------------------------------------------------
# Timelines
# ---------------------------------------------------------------------------------------------

def timeline_audience(rd: TimelineReader) -> dict:
    out = {"body": [], "penlight": [], "animation": []}
    for i, (tl_tt, offset, end) in enumerate(rd.sub_timelines()):
        for o, tt in rd.tracks(tl_tt):
            kind = rd.script(o)
            if kind not in ("AudienceBodyColorTrack", "AudiencePenlightTrack", "AudienceAnimationTrack"):
                continue
            # the window: every sub-timeline with audience tracks plays within it
            w0, w1 = out.setdefault("window", [r5(rd.begins[i]), r5(end) if math.isfinite(end) else None])
            out["window"] = [min(w0, r5(rd.begins[i])), max(w1, r5(end)) if w1 is not None and math.isfinite(end) else None]
            for c in tt.get("m_Clips", []):
                a = rd.get(c["m_Asset"])
                if a is None:
                    continue
                d = a.read_typetree()
                s0 = offset + c["m_Start"]
                s1 = min(s0 + c["m_Duration"], end)
                if s1 <= s0:
                    continue
                span = [r5(s0), r5(s1)]
                if kind == "AudienceBodyColorTrack":
                    out["body"].append([*span, color(d["baseColor"])])
                elif kind == "AudiencePenlightTrack":
                    out["penlight"].append([*span, {
                        "colors": penlight_list(d.get("colors", [])),
                        "noise": d.get("transitionFrameNoiseScale", 0), "areaMode": bool(d.get("isAreaSelectMode")),
                        "areas": [{"area": x.get("areaIndex", j), "colors": penlight_list(x.get("colors", []))}
                                  for j, x in enumerate(d.get("areaPenlightColorsArray", []))]}])
                else:
                    out["animation"].append([*span, {
                        "triggers": [[x["animationTriggerName"], r5(x["speed"]), r5(x["weight"])] for x in d.get("triggers", [])],
                        "noise": d.get("transitionFrameNoiseScale", 0)}])
    for k in ("body", "penlight", "animation"):
        out[k].sort(key=lambda x: (x[0], x[1]))
    return out


# ---------------------------------------------------------------------------------------------
# The live's penlight colours where no clip plays
# ---------------------------------------------------------------------------------------------

# The member each entry of a venue's default penlight list (AudienceRenderingAreaManager.defaultPenlightColorWithWeights)
# is for, after its black entry. Every crowd venue has one of these two lists, the same in every version of its scene in
# the dump (2026-12-15).
DEFAULT_LIST_MEMBERS = {
    # the 104th's nine (the play-off arena's): blue, red, orange, green, magenta, white, light blue, yellow, violet:
    # DOLLCHESTRA's, スリーズブーケ's and みらくらぱーく！'s 103rd and 102nd members, then the 104th (identified by hue and
    # unit order; no surviving clip picks from it, but 蓮華祭's broadcast agrees: ユメワズライ's crowd shows exactly
    # the orange, green and light blue of Kaho, Kozue and Ginko)
    "3d_stage_30": (1032, 1022, 1031, 1021, 1033, 1023, 1041, 1042, 1043),  # its colours unseen: UNSHOWN_DEFAULTS
    # the 105th's eight (the halls 26, 33, 35, 37-39 and the beach 36); 竜胆祭's and The Buds' unit songs pick exactly
    # these entries (ダンスバトル: Sayaka and Kosuzu; Retrofuture: Ceras and Izumi; 37.5℃: Kaho and Ginko; BLAST!!: Rurino
    # and Hime)
    "3d_stage_37": (1032, 1031, 1033, 1041, 1042, 1043, 1052, 1051),
}
# Default lists whose colours the broadcasts don't show, so only their member order is used: the play-off arena's. Its
# blue and green entries are dim (Sayaka (0, 0.05, 0.55), Kozue (0, 0.30, 0.05), Ginko (0, 0.18, 0.47)); the 104th
# broadcasts measured on 2026-12-15 (median RGB of the stick pixels: 蓮華祭 1510 s green (0.14, 1.0, 0.49), light blue
# (0.38, 0.98, 0.91), violet (0.44, 0.25, 0.88), blue (0.06, 0.29, 0.90); the play-off's own 2000 s green (0.09, 1.0,
# 0.43), violet (0.47, 0.29, 0.87)) fit the hall list's and BGP's values for those members at a mid-stick emission
# (texture about 0.4, × 2: Kozue (0, 1, 0.40), Ginko (0.27, 0.94, 1), Hime (0.41, 0.28, 1), Sayaka (0, 0.30, 1)),
# and stage 30's don't at any (Kozue (0, 0.24, 0.04), Ginko (0, 0.14, 0.38), Hime (0.07, 0, 1)). As in the three
# concerts whose timelines survive, the segments played their own clips. Composed lists take the members' colours
# from member_colours_map.
UNSHOWN_DEFAULTS = {"3d_stage_30"}
HALL = "3d_stage_37"
# A colour a live's crowd shows for someone outside the club's roster, by the live's folder: character, and the member
# whose dump colour stands in for it. 103期3月度 (2024-03-28) is Sachi's graduation show (the story's
# 103期 episode 18: she builds the hall, stage 26, for 蓮華祭), and its broadcast crowd holds a cyan no colour of the six
# members gives (median RGB 0.13, 1.0, 0.96 in every section where the crowd is lit, about 16% of the sticks: one
# entry among seven). The dump has no colour for Sachi (characters.tsv's #77805e is a grey olive; no penlight stamp);
# Izumi's (0.15, 1.50, 1.23) is the one that reproduces it (mid-stick (0.12, 1.0, 0.98)). Approved by the user
# (2026-12-15, docs/data-not-from-the-dump.md). Sayaka keeps her dump blue here (the user, 2026-12-18, #145), though
# the 103rd-era broadcasts show her sticks cyan and the crowd's blue at about 2% (docs/live-viewer.md).
LIVE_EXTRA_PENLIGHTS = {"fes-20240328": ((1011, 1051),)}
# One-colour clips a live's broadcast shows inside a segment whose timeline the dump lacks, by the live's folder:
# (timeline, video seconds the change starts, member whose colour the whole crowd takes, transitionFrameNoiseScale).
# A clip lasts until the next one or the segment's end; its timeline must be used by one segment only. 103期3月度's
# 抱きしめる花びら (3d_timeline_0031716261) ends with the crowd all green, then all pink (looked at 2026-12-15:
# multicoloured at 1621 s, about a quarter green at 1622.5 s, mostly green at 1623.5 s, all green by 1625 s, median
# (0.22, 0.88, 0.44), Kozue's colour; no crowd in shot 1639.5-1642.5 s; about half pink at 1643 s, mostly pink at
# 1644 s, median (0.93, 0.22, 0.95), Rurino's; no crowd in shot 1661-1667 s, all pink again at 1669-1671 s; the pixel
# shares run higher where green beams are in shot). 200-frame changes from 1620.5 and 1640.5 s give, by penlightAt's
# rate³, 22% / 73% / 100% green at 1622.5 / 1623.5 / 1625 s and 42% / 100% pink at 1643 / 1644 s. The timing is the broadcast's, the colours the members' (approved by the
# user, 2026-12-15, docs/data-not-from-the-dump.md).
# The green is read as a nod to Sachi and the pink as sakura (the user, 2026-12-18): the song is the one the
# second-years made for her graduation. Which colours the clips meant is in no data; the pink measures as Rurino's own
# sticks do in the broadcasts (docs/live-viewer.md).
LIVE_EXTRA_CLIPS = {"fes-20240328": (("3d_timeline_0031716261", 1620.5, 1021, 200),
                                     ("3d_timeline_0031716261", 1640.5, 1033, 200))}
# Every member's penlight colour, the 102nd's included: Bloom Garden Party's list (its MCs' first clip), in this order.
# Its unit MCs pick from it (mcmirapa_2603: Rurino, Hime, Megumi; mcdollche_2603: Sayaka, Kosuzu, Tsuzuri;
# mcceribou_2603: Kaho, Ginko, Kozue) and its Overture lights Ceras and Izumi together.
MEMBER_LIST = ("3d_timeline_0031016391", (1032, 1031, 1033, 1041, 1042, 1043, 1052, 1051, 1023, 1021, 1022))
SCENE = "Assets/school-resources/AssetBundles/Live/3d/Scenes/{}.unity"
# A segment whose timeline the dump lacks gets one clip at its start (derived_clips): a song its singers' colours
# (masterdata livemusic.tsv, keyed by the timeline's program id: 3d_timeline_<7-digit program><stage><variant>) when
# they're all in the live's roster but not all of it, any other segment (and a song the whole roster sings) the live's
# whole list (LIVE_EXTRA_PENLIGHTS included), as every song and MC of the three concerts whose timelines survive does: 40 of
# their 48 first clips are exactly that (colours and order); the 8 others are BGP's own (its Overture lighting its
# guest graduates, its unit MCs and opening declaration, whose programs list all 11). Their changes take the surviving
# clips' typical transitionFrameNoiseScale: songs' median 150 frames, talk segments' 200 (24 of 28).
SONG_NOISE, TALK_NOISE = 150, 200


def roster(masterdata: Path, when: datetime) -> frozenset[int]:
    """The club's members at a time (UTC): masterdata characters.tsv rows marked as members (column 13) whose window
    (columns 11-12, UTC) holds it. 2024-03-28: the 102nd and 103rd (Rurino from 2023-07-26, Megumi from 2023-08-25)."""
    out = set()
    for row in (masterdata / "characters.tsv").read_text(encoding="utf-8").splitlines()[1:]:
        f = row.split("\t")
        if len(f) > 13 and f[13] == "1":
            start, end = (datetime.fromisoformat(x).replace(tzinfo=timezone.utc) for x in (f[11], f[12]))
            if start <= when <= end:
                out.add(int(f[0]))
    return frozenset(out)


def penlight_list(colors: list) -> list:
    """ColorWithWeight[] -> [[r, g, b, a, weight], ...]"""
    return [[*color(c["color"]), r5(c["weight"])] for c in colors]


_venue_lists: dict[str, list | None] = {}


def venue_list(index: UA.BundleIndex, stage: str | None) -> list | None:
    """A venue's default penlight list (its first area manager's; every area of every venue has the same), None
    without a crowd."""
    if not stage or SCENE.format(stage) not in index.by_container:
        return None
    if stage not in _venue_lists:
        _venue_lists[stage] = None
        for o in index.load_env(SCENE.format(stage)).objects:
            if o.type.name != "MonoBehaviour":
                continue
            try:
                tt = o.read_typetree()
            except Exception:  # scripts the bundle carries no type tree for
                continue
            if "defaultPenlightColorWithWeights" in tt:
                _venue_lists[stage] = penlight_list(tt["defaultPenlightColorWithWeights"])
                break
    return _venue_lists[stage]


@functools.cache
def member_colours(index: UA.BundleIndex) -> list:
    """MEMBER_LIST's colours, in its order."""
    tl, order = MEMBER_LIST
    if tl not in index.by_container:
        raise SystemExit(f"{tl} (MEMBER_LIST) isn't in the bundle index")
    env, _ = index.load_closure(tl)
    for _s0, _s1, c in timeline_audience(TimelineReader(env))["penlight"]:
        if len(c["colors"]) == len(order):
            return c["colors"]
    raise SystemExit(f"{tl} has no penlight clip with {len(order)} colours (MEMBER_LIST)")


HALL_STAGES = ("3d_stage_37", "3d_stage_39", "3d_stage_38", "3d_stage_35", "3d_stage_33", "3d_stage_26")


@functools.cache
def member_colours_map(index: UA.BundleIndex) -> dict[int, list]:
    """Each member's colour where a list is put together: the hall list's (any hall stage's; they're the same),
    else MEMBER_LIST's (the 102nd)."""
    hall = next((l for st in HALL_STAGES if (l := venue_list(index, st))), None)
    if hall is None:
        raise SystemExit(f"no hall stage ({', '.join(HALL_STAGES)}) in the bundle index")
    tl, order = MEMBER_LIST
    return {**dict(zip(order, member_colours(index), strict=True)),
            **dict(paired(DEFAULT_LIST_MEMBERS[HALL], hall, HALL))}


def composed_list(index: UA.BundleIndex, own: list, stage: str, order, extras=()) -> tuple[list, list] | None:
    """-> (black entry + the members' colours in `order`, then each extra (character, member whose colour it takes),
    [(member, colour)]), None if a member has no colour or the venue's list doesn't start with its black entry."""
    colours = member_colours_map(index)
    if own[0][:3] != [0.0, 0.0, 0.0] or any(m not in colours for m in order):
        return None
    for who, like in extras:
        if like not in colours:
            raise SystemExit(f"LIVE_EXTRA_PENLIGHTS: no colour for {like}, which {who} takes")
    palette = [(m, colours[m]) for m in order] + [(who, colours[like]) for who, like in extras]
    return [own[0], *(c for _m, c in palette)], palette


def list_members(index: UA.BundleIndex, stage: str) -> tuple[int, ...] | None:
    """The members a venue's default list is for, in its order after the black entry (DEFAULT_LIST_MEMBERS, matched by
    the list), None if unknown."""
    own = venue_list(index, stage)
    return next((m for s, m in DEFAULT_LIST_MEMBERS.items() if own is not None and venue_list(index, s) == own), None)


def list_roster(index: UA.BundleIndex, stage: str) -> frozenset[int] | None:
    m = list_members(index, stage)
    return frozenset(m) if m else None


def paired(members: tuple[int, ...], venue: list, stage: str) -> list:
    """A venue's list after its black entry, entry by entry with DEFAULT_LIST_MEMBERS (they must line up)."""
    if len(venue) != len(members) + 1:
        raise SystemExit(f"{stage}'s list has {len(venue)} entries, DEFAULT_LIST_MEMBERS {len(members)} + black")
    return list(zip(members, venue[1:], strict=True))


def live_penlights(index: UA.BundleIndex, live: dict, masterdata: Path, live_id: str = ""
                   ) -> tuple[list | None, bool, frozenset[int], list | None, str]:
    """base_penlights, then the live's LIVE_EXTRA_PENLIGHTS entries after its members (whichever list it gets)."""
    penlights, other, members, palette, why = base_penlights(index, live, masterdata)
    extras = LIVE_EXTRA_PENLIGHTS.get(live_id, ())
    if not extras or palette is None:
        if extras:
            print(f"  note: {live_id}'s LIVE_EXTRA_PENLIGHTS not applied: no list for its members")
        return penlights, other, members, palette, why
    own = venue_list(index, live.get("stage"))
    built = composed_list(index, own, live.get("stage"), [m for m, _c in palette], extras)
    if built is None:
        raise SystemExit(f"{live_id}: can't put LIVE_EXTRA_PENLIGHTS into its list")
    names = character_names(masterdata)
    why += " + " + ", ".join(f"{names.get(who, who)} at {names.get(like, like)}'s colour" for who, like in extras)
    return built[0], other, members, built[1], why


def character_names(masterdata: Path) -> dict[int, str]:
    """masterdata characters.tsv: id (column 0) -> romanized given name (column 4)."""
    out = {}
    for row in (masterdata / "characters.tsv").read_text(encoding="utf-8").splitlines()[1:]:
        f = row.split("\t")
        if len(f) > 4 and f[0].isdigit() and f[4]:
            out[int(f[0])] = f[4]
    return out


def base_penlights(index: UA.BundleIndex, live: dict, masterdata: Path
                   ) -> tuple[list | None, bool, frozenset[int], list | None, str]:
    """-> (the list replacing the venue's default, or None to keep it; whether the venue's default is another roster's;
    the club's members at the live; the live's whole list as [(member, colour)] without the black entry, None if
    unknown; why).

    The game's lists are a colour per member: the venue's default holds the club as it was when the venue was made, and
    a song's clips pick its singers' colours from the same set. So a live on a venue made for a later roster (the hall,
    26, first used for 103期3月度, has the 105th's list) gets the list for its own roster: another venue's default where
    one is for it, else (the 103rd's has none in the dump) the black entry and the members in MEMBER_LIST's order.
    A default the broadcasts don't show (UNSHOWN_DEFAULTS: the 104th's) gives only its order. Composed lists take each
    member's colour from member_colours_map (the hall list, else MEMBER_LIST), which the 104th broadcasts measure as. Approved by the user (2026-12-15,
    docs/data-not-from-the-dump.md)."""
    stage = live.get("stage")
    own = venue_list(index, stage)
    if own is None:
        return None, False, frozenset(), None, "no crowd"
    own_members = list_members(index, stage)
    if own_members is None:
        return None, False, frozenset(), None, "the venue's own (a list DEFAULT_LIST_MEMBERS doesn't know)"
    if not (masterdata / "characters.tsv").exists():
        raise SystemExit(f"{masterdata / 'characters.tsv'} is missing: the decoded masterdata gives the live's roster")
    members = roster(masterdata, datetime.fromisoformat(live["liveStart"].replace("Z", "+00:00")))
    other = frozenset(own_members) != members
    for s, m in DEFAULT_LIST_MEMBERS.items():
        if frozenset(m) != members:
            continue
        if s in UNSHOWN_DEFAULTS:
            built = composed_list(index, own, stage, m)
            if built is None:
                return None, other, members, None, f"the venue's own: no colours for {s}'s members"
            return (*built[:1], other, members, built[1],
                    f"{s}'s order, the hall's and {MEMBER_LIST[0]}'s colours ({len(members)} members)")
        if not other:
            return None, False, members, paired(own_members, own, stage), f"the venue's own ({len(members)} members)"
        l = venue_list(index, s)
        if l is None:
            raise SystemExit(f"{s} (the {len(members)} members' default list) isn't in the bundle index")
        return l, True, members, paired(m, l, s), f"{s}'s default ({len(members)} members)"
    tl, order = MEMBER_LIST
    built = composed_list(index, own, stage, [m for m in order if m in members]) if members <= set(order) else None
    if built is None:
        return None, True, members, None, f"the venue's own: no list for these {len(members)} members"
    return built[0], True, members, built[1], f"black + the {len(members)} members in {tl}'s order, the hall's and its colours"


def program_members(masterdata: Path) -> dict[int, frozenset[int]]:
    """masterdata livemusic.tsv: a timeline program's performers (column 6) by program id (column 0)."""
    out = {}
    for row in (masterdata / "livemusic.tsv").read_text(encoding="utf-8").splitlines()[1:]:
        f = row.split("\t")
        if len(f) > 6 and f[0].isdigit() and f[6]:
            out[int(f[0])] = frozenset(int(x) for x in f[6].split(","))
    return out


def derived_clips(live: dict, palette: list, members: frozenset[int], programs: dict[int, frozenset[int]],
                  live_id: str) -> dict[str, list]:
    """Timeline -> [[start, end, clip], ...]: the clip a segment gets at its start when its timeline isn't in the dump
    (see SONG_NOISE), then the live's LIVE_EXTRA_CLIPS; export_live keeps those of the timelines with no clips of their
    own (audience.json derivedPenlight). A segment is a
    song by its index.json kind, or by a 7-digit program (every one in livemusic.tsv is a song: 103期3月度's
    DreamBelievers(103期), 1031016, is indexed as a talk)."""
    segs = live["timelines"]
    if any(b["start"] < a["start"] for a, b in zip(segs, segs[1:])):
        raise SystemExit("index.json timelines aren't in start order")
    out: dict[str, list] = {}
    for k, t in enumerate(segs):
        tl, prog = t["timeline"], t["timeline"][12:19]
        song = t.get("kind") == "song" or (prog.isdigit() and int(prog) >= 1_000_000)
        singers = programs.get(int(prog)) if song and prog.isdigit() else None
        # a program made for another roster (105期OPENING's "Overture(104期)", cast the 104th's nine) is a reuse: like
        # the MC programs, the whole list
        # a song the whole roster sings takes the whole list (LIVE_EXTRA_PENLIGHTS included)
        picked = [c for m, c in palette if m in singers] if singers and singers <= members and singers != members else []
        colours = picked or [c for _m, c in palette]
        nxt = segs[k + 1]["start"] if k + 1 < len(segs) else max(live.get("duration") or 0, t["start"] + 1)
        end = r5(nxt - t["start"])
        clip = {"colors": colours, "noise": SONG_NOISE if song else TALK_NOISE, "areaMode": False, "areas": [],
                "derived": "singers" if picked else "whole list"}
        if tl in out:  # a timeline reused (the MCs): its longest use; the same clip expected
            if out[tl][0][2] != clip:
                print(f"  note: {tl} reused as {t.get('label')!r} would derive another clip; its first use's is kept")
            out[tl][0][1] = max(out[tl][0][1], end)
            continue
        out[tl] = [[0.0, end, clip]]
    # the live's one-colour clips (LIVE_EXTRA_CLIPS), each until the next clip or the segment's end
    colour = dict(palette)
    touched = set()
    for tl, at, member, noise in LIVE_EXTRA_CLIPS.get(live_id, ()):
        uses = [k for k, t in enumerate(segs) if t["timeline"] == tl]
        if len(uses) != 1 or tl not in out or member not in colour:
            raise SystemExit(f"LIVE_EXTRA_CLIPS: {live_id}'s {tl} isn't one derived segment, or {member} has no colour")
        local = r5(at - segs[uses[0]]["start"])
        if not 0 < local < out[tl][0][1]:
            raise SystemExit(f"LIVE_EXTRA_CLIPS: {at} s is outside {tl}'s segment")
        out[tl].append([local, out[tl][0][1], {"colors": [colour[member]], "noise": noise, "areaMode": False,
                                               "areas": [], "derived": "broadcast"}])
        touched.add(tl)
    for tl in touched:
        out[tl].sort(key=lambda c: c[0])
        for a, b in zip(out[tl], out[tl][1:]):
            a[1] = b[0]
    return out


def export_live(index: UA.BundleIndex, live_dir: Path, stand_ins_stages: list, masterdata: Path) -> None:
    live = json.loads((live_dir / "index.json").read_text())
    out_dir = live_dir / "audience"
    out_dir.mkdir(parents=True, exist_ok=True)
    penlights, other_roster, members, palette, why = live_penlights(index, live, masterdata, live_dir.resolve().name)
    print(f"  penlights: {why}")
    derived = derived_clips(live, palette, members, program_members(masterdata), live_dir.resolve().name) if palette else {}
    timelines, stand_ins = {}, {}
    for tl in sorted({t["timeline"] for t in live["timelines"]}):
        src = stand_in(index, tl, stand_ins_stages)
        if src is None:
            print(f"  {tl}: not in the bundle index, skipped")
            continue
        env, _ = index.load_closure(src)
        data = timeline_audience(TimelineReader(env))
        # a stand-in's penlight clips pick from its own live's members: left out where its stage's list is another
        # roster's than this live's (the hall stand-ins are 105th lives)
        if src != tl and data["penlight"] and other_roster and list_roster(index, f"3d_stage_{src[19:21]}") != members:
            print(f"  {tl}: {len(data['penlight'])} penlight clips of {src} left out (another roster's colours)")
            data["penlight"] = []
            if not any(data[k] for k in ("body", "animation")):
                print(f"  {tl}: nothing left from {src}, left out like a missing timeline")
                continue
        if src == tl or data["penlight"]:
            # the dump's own clips, or a same-roster stand-in's
            if any(x[0] == tl for x in LIVE_EXTRA_CLIPS.get(live_dir.resolve().name, ())):
                print(f"  note: {tl} has clips of its own now; its LIVE_EXTRA_CLIPS are left out")
            derived.pop(tl, None)
        if not any(data[k] for k in ("body", "penlight", "animation")):
            timelines[tl] = None
            continue
        if src != tl:
            stand_ins[tl] = src
        (out_dir / f"{tl}.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
        timelines[tl] = f"audience/{tl}.json"
        print(f"  {tl}{f' from {src}' if src != tl else ''}: {len(data['body'])} body colour, "
              f"{len(data['penlight'])} penlight, {len(data['animation'])} animation clips")
    out = {"format": "live-audience/1", "stage": live.get("stage"), "timelines": timelines}
    if stand_ins:
        out["standIns"] = stand_ins
    if penlights is not None:
        out["penlights"] = penlights
        out["penlightsFrom"] = why
    if derived:
        out["derivedPenlight"] = derived
        print(f"  derived penlight clips for {len(derived)} timelines the dump lacks: "
              f"{sum(1 for v in derived.values() if v[0][2]['derived'] == 'singers')} by their singers")
    (live_dir / "audience.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"wrote {live_dir / 'audience.json'}: {sum(1 for v in timelines.values() if v)} timelines with audience tracks")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("stage", nargs="?", help="venue, e.g. 3d_stage_37")
    ap.add_argument("--out", type=Path, default=Path("public/assets/live/crowd"))
    ap.add_argument("--live", type=Path, help="live folder: export its timelines' audience tracks instead")
    ap.add_argument("--figures", action="store_true", help="export the scene's own audience figures (<stage>_figures.*: "
                    "the 1st music hall's, the off-campus venues'), not the crowd")
    ap.add_argument("--stand-in-stages", type=stand_in_stages, default=[], metavar="NN,NN", help=STAND_IN_HELP)
    a = ap.parse_args()
    main_dir = find_main(Path(__file__).resolve().parent)
    index = UA.BundleIndex(main_dir / ".inspect-tmp" / "ios_index.jsonl")
    if a.live:
        export_live(index, a.live, a.stand_in_stages, main_dir / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded")
        return
    if not a.stage:
        ap.error("give a stage or --live")
    container = SCENE.format(a.stage)
    env, scene, _n, missing = load_closure(index, container)
    if missing:
        print(f"  missing deps: {missing}")
    a.out.mkdir(parents=True, exist_ok=True)
    sa = StageAudience(env, scene)
    sa.run_figures(a.out, a.stage) if a.figures else sa.run(a.out, a.stage)


if __name__ == "__main__":
    main()
