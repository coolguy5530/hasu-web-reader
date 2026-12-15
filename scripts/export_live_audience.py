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
  <out>/<stage>_audience_*.png  the body atlas and the penlight textures
And with --live <live dir> (the stage from its index.json):
  <live>/audience.json          {"format": "live-audience/1", "stage", "timelines": {name: "audience/<name>.json" |
                                null}, "standIns": {name: source}}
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
import json
import math
import sys
import zlib
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import alst_decode as A  # noqa: E402
import unity_assets as UA  # noqa: E402
from export_costume import CostumeExporter, Glb  # noqa: E402
from export_live_costume import load_closure  # noqa: E402
from export_live_dmx import find_main  # noqa: E402
from export_live_effects import mesh_data  # noqa: E402
from export_live_lighting import STAND_IN_HELP, TimelineReader, stand_in, stand_in_stages  # noqa: E402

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
                "penlightColors": [[*color(c["color"]), r5(c["weight"])] for c in tt["defaultPenlightColorWithWeights"]],
                "lookAt": bool(tt["lookAt"].get("enableLookAt"))})
        for name, tex in self.textures.items():
            tex.read().image.save(out_dir / f"{name}.png")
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
                        "colors": [[*color(x["color"]), r5(x["weight"])] for x in d.get("colors", [])],
                        "noise": d.get("transitionFrameNoiseScale", 0), "areaMode": bool(d.get("isAreaSelectMode")),
                        "areas": [{"area": x.get("areaIndex", j), "colors": [[*color(y["color"]), r5(y["weight"])]
                                                                            for y in x.get("colors", [])]}
                                  for j, x in enumerate(d.get("areaPenlightColorsArray", []))]}])
                else:
                    out["animation"].append([*span, {
                        "triggers": [[x["animationTriggerName"], r5(x["speed"]), r5(x["weight"])] for x in d.get("triggers", [])],
                        "noise": d.get("transitionFrameNoiseScale", 0)}])
    for k in ("body", "penlight", "animation"):
        out[k].sort(key=lambda x: (x[0], x[1]))
    return out


def export_live(index: UA.BundleIndex, live_dir: Path, stand_ins_stages: list) -> None:
    live = json.loads((live_dir / "index.json").read_text())
    out_dir = live_dir / "audience"
    out_dir.mkdir(parents=True, exist_ok=True)
    timelines, stand_ins = {}, {}
    for tl in sorted({t["timeline"] for t in live["timelines"]}):
        src = stand_in(index, tl, stand_ins_stages)
        if src is None:
            print(f"  {tl}: not in the bundle index, skipped")
            continue
        env, _ = index.load_closure(src)
        data = timeline_audience(TimelineReader(env))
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
    (live_dir / "audience.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"wrote {live_dir / 'audience.json'}: {sum(1 for v in timelines.values() if v)} timelines with audience tracks")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("stage", nargs="?", help="venue, e.g. 3d_stage_37")
    ap.add_argument("--out", type=Path, default=Path("public/assets/live/crowd"))
    ap.add_argument("--live", type=Path, help="live folder: export its timelines' audience tracks instead")
    ap.add_argument("--stand-in-stages", type=stand_in_stages, default=[], metavar="NN,NN", help=STAND_IN_HELP)
    a = ap.parse_args()
    main_dir = find_main(Path(__file__).resolve().parent)
    index = UA.BundleIndex(main_dir / ".inspect-tmp" / "ios_index.jsonl")
    if a.live:
        export_live(index, a.live, a.stand_in_stages)
        return
    if not a.stage:
        ap.error("give a stage or --live")
    container = f"Assets/school-resources/AssetBundles/Live/3d/Scenes/{a.stage}.unity"
    env, scene, _n, missing = load_closure(index, container)
    if missing:
        print(f"  missing deps: {missing}")
    a.out.mkdir(parents=True, exist_ok=True)
    StageAudience(env, scene).run(a.out, a.stage)


if __name__ == "__main__":
    main()
