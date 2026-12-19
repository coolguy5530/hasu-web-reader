#!/usr/bin/env python3
"""Export a Project Sekai MV's stage from the game's bundles (docs/pjsk-mv.md, phase 4) into the shape pjsk-hasu's
stage player reads (`pjsk-3d-stage/1`: stage.json + stage.glb, src/mv/stage/MvEnvironment.ts):

  <out>/stage.glb    the stage prefab (live_pv/model/stage/<stageId>) and the MV's stage decorations
                     (live_pv/model/stage_decoration/<id>) under one root, as glTF: one node per GameObject (inactive
                     ones too: the timelines switch them), node extras.stageId = "<binding>:<path>" (binding "Stage" or
                     "StageDecoration<n>", path the GameObject path under its prefab root), one mesh per MeshRenderer.
                     Materials are named "<binding>/<material>" and carry no images (stage.json has them).
  <out>/stage.json   format, materials (shader, floats, colors, textures {slot: {uri, scale, offset}}, the shader pass's
                     blend / depth / cull state, render queue), nodes (id, active, rendererEnabled), empty tracks and
                     lightTracks (the timelines come next), and a report.
  <out>/tex/*.png    every texture a material uses; the MV's override textures (stage_override_texture/<mv>, when
                     MusicVideoData.stageInfo.overrideTexture) replace the stage's by name.

Reuses export_live_stage.py's StageExporter for the meshes (primitive_set: Unity -> glTF axes, winding, UV v' = 1 - v)
and texture decoding. Not exported yet: SkinnedMeshRenderers, particle systems, the LiveMonitor screens' settings,
lens flares, height fog.

  uv run --group pjsk --with pygltflib python -I scripts/export_pjsk_mv_stage.py --bundles <data-inspect/pjsk/bundles> \\
      --mv 474 --out <public/assets/pjsk/mv/0474/stage>
"""
from __future__ import annotations

import argparse
import collections
import io
import json
import math
import sys
import warnings
from pathlib import Path

import numpy as np
import UnityPy

sys.path.insert(0, str(Path(__file__).resolve().parent))
UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"  # PJSK strips the version from bundle headers
warnings.filterwarnings("ignore", module="UnityPy")

import pygltflib as G  # noqa: E402
import unity_assets as UA  # noqa: E402
from export_live_stage import StageExporter, forward_state  # noqa: E402
from pjsk_fetch import bundle_dependencies  # noqa: E402
from unity_gltf import try_deref, ref_key  # noqa: E402

FORMAT = "pjsk-3d-stage/1"


def closure(bundles: Path, names: list[str]) -> list[Path]:
    """The bundles and every dependency they name (as pjsk_fetch.py fetched them), local files only."""
    todo, seen, out = list(names), set(), []
    while todo:
        n = todo.pop(0)
        if n in seen:
            continue
        seen.add(n)
        p = bundles / n
        if not p.exists():
            print(f"  missing bundle {n} (fetch it with pjsk_fetch.py get)")
            continue
        out.append(p)
        todo += bundle_dependencies(p.read_bytes())
    return out


def pass_value(state: dict, key: str, floats: dict) -> float | None:
    """A pass state value, or the material property it's bound to."""
    v = state.get(key)
    if v is None:
        return None
    return float(floats.get(v["name"], v["val"])) if v["name"] != "<noninit>" else float(v["val"])


class MvStageExporter(StageExporter):
    def __init__(self, env, out_dir: Path, overrides: dict[str, object]):
        super().__init__("stage", env, [])
        self.out_dir = out_dir
        self.overrides = overrides  # texture name -> override Texture2D reader
        self.tex_files: dict[tuple, str] = {}
        self.mat_defs: dict[str, dict] = {}
        self.binding = "Stage"
        self.out.g.asset.generator = "hasu-web-reader export_pjsk_mv_stage.py (UnityPy)"

    def texture_file(self, tex_reader) -> str | None:
        tex = tex_reader.read()
        over = self.overrides.get(tex.m_Name)
        if over is not None:
            tex_reader, tex = over, over.read()
        key = ref_key(tex_reader)
        if key not in self.tex_files:
            try:
                img = tex.image
            except Exception as ex:  # noqa: BLE001
                self.notes.append(f"texture {tex.m_Name}: decode failed ({ex})")
                return None
            name = f"{tex.m_Name}.png"
            n = 1
            while name in self.tex_files.values():
                n += 1
                name = f"{tex.m_Name}_{n}.png"
            (self.out_dir / "tex").mkdir(parents=True, exist_ok=True)
            img.save(self.out_dir / "tex" / name)
            self.tex_files[key] = name
        return f"tex/{self.tex_files[key]}"

    def material(self, mat_reader) -> int:
        key = (self.binding, ref_key(mat_reader))
        if key in self.materials:
            return self.materials[key]
        m = mat_reader.read()
        tt = mat_reader.read_typetree()
        props = tt.get("m_SavedProperties", {})
        floats = {k: float(v) for k, v in props.get("m_Floats", []) if math.isfinite(v)}
        colors = {k: [round(float(c[ch]), 6) for ch in "rgba"] for k, c in props.get("m_Colors", [])
                  if all(math.isfinite(c[ch]) for ch in "rgba")}
        sh = try_deref(m.m_Shader)
        shader, state = "", None
        if sh is not None:
            form = sh.read_typetree()["m_ParsedForm"]
            shader, state = form["m_Name"], forward_state(form)
        textures = {}
        for slot, env in m.m_SavedProperties.m_TexEnvs:
            tr = try_deref(env.m_Texture)
            if tr is None or tr.type.name != "Texture2D":
                continue
            uri = self.texture_file(tr)
            if uri:
                sc, of = env.m_Scale, env.m_Offset
                textures[slot] = {"uri": uri, "scale": [float(sc.x), float(sc.y)], "offset": [float(of.x), float(of.y)]}
        name = f"{self.binding}/{m.m_Name}"
        d: dict = {"name": name, "shader": shader, "floats": floats, "colors": colors, "textures": textures}
        queue = int(tt.get("m_CustomRenderQueue", -1))
        if state is not None:
            src, dst = pass_value(state["rtBlend0"], "srcBlend", floats), pass_value(state["rtBlend0"], "destBlend", floats)
            zw, zt, cull = pass_value(state, "zWrite", floats), pass_value(state, "zTest", floats), pass_value(state, "culling", floats)
            d["blend"] = {"src": int(src), "dst": int(dst)}
            d["transparent"] = not (src == 1 and dst == 0)
            d["additive"] = dst == 1
            d["depthWrite"] = bool(zw)
            d["depthTest"] = zt != 8  # CompareFunction.Always
            d["side"] = {0: "double", 1: "back"}.get(int(cull), "front")  # CullMode Off, Front (draws back faces), Back
            if queue < 0:
                tags = dict(state.get("m_Tags", {}).get("tags", []))
                queue = {"Background": 1000, "Geometry": 2000, "AlphaTest": 2450, "Transparent": 3000, "Overlay": 4000}.get(
                    tags.get("QUEUE", "Geometry").split("+")[0], 2000)
        if "Cutout" in shader:
            d["alphaTest"] = float(floats.get("_Cutoff", 0.5))
        d["renderQueue"] = queue
        self.mat_defs[name] = d
        gm = G.Material(name=name, doubleSided=d.get("side") == "double",
                        pbrMetallicRoughness=G.PbrMetallicRoughness(metallicFactor=0.0, roughnessFactor=1.0),
                        alphaMode="BLEND" if d.get("transparent") else "MASK" if "alphaTest" in d else "OPAQUE",
                        extras={"unityShader": shader})
        self.out.g.materials.append(gm)
        self.materials[key] = len(self.out.g.materials) - 1
        return self.materials[key]

    def prefab(self, root_t, binding: str, nodes: list, node_defs: list, go_comp: dict, trs: dict):
        """One prefab (stage or decoration) under the root node, as a node named after its binding."""
        self.binding = binding
        top = len(nodes)
        nodes.append(G.Node(name=binding, children=[], extras={"stageId": f"{binding}:"}))
        nodes[0].children.append(top)

        def visit(o, parent: int, path: str):
            t = o.read()
            go = t.m_GameObject.read()
            here = f"{path}/{go.m_Name}" if path else go.m_Name
            sid = f"{binding}:{here}"
            i = len(nodes)
            node = G.Node(name=go.m_Name, children=[], extras={"stageId": sid})
            lp, lr, ls = t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale
            tt = UA.unity_to_gltf_t(np.array([lp.x, lp.y, lp.z], float))
            rr = UA.unity_to_gltf_q(np.array([lr.x, lr.y, lr.z, lr.w], float))
            rr /= np.linalg.norm(rr)
            ss = np.array([ls.x, ls.y, ls.z], float)
            if np.any(np.abs(tt) > 1e-9):
                node.translation = [float(x) for x in tt]
            if np.any(np.abs(rr - [0, 0, 0, 1]) > 1e-9):
                node.rotation = [float(x) for x in rr]
            if np.any(np.abs(ss - 1) > 1e-9):
                node.scale = [float(x) for x in ss]
            nodes.append(node)
            nodes[parent].children.append(i)
            nd = {"id": sid}
            if not go.m_IsActive:
                nd["active"] = False
            comp = go_comp.get(t.m_GameObject.m_PathID, {})
            mr_o, mf_o = comp.get("MeshRenderer"), comp.get("MeshFilter")
            if mr_o is not None and mf_o is not None:
                self.renderer(mr_o, mf_o, node, here, set(), [])
                if node.extras.get("rendererEnabled") is False:
                    nd["rendererEnabled"] = False
            if "SkinnedMeshRenderer" in comp:
                self.stats["skinned meshes (not exported)"] += 1
            node_defs.append(nd)
            for c in t.m_Children:
                co = trs.get(c.m_PathID)
                if co is not None:
                    visit(co, i, here)

        visit(root_t, top, "")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bundles", type=Path, required=True)
    ap.add_argument("--mv", required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    mv = f"{int(a.mv):04d}"
    data = None
    env0 = UnityPy.load(str(a.bundles / f"live_pv/mv_data/{mv}"))
    for o in env0.objects:
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if "stageInfo" in tt:
                data = tt
    if data is None:
        raise SystemExit(f"no MusicVideoData in live_pv/mv_data/{mv}")
    info = data["stageInfo"]
    stage_name = f"live_pv/model/stage/{info['id']:04d}"
    decos = [f"live_pv/model/stage_decoration/{d['id']:04d}" for d in info.get("stageDecorationInfos", [])]
    override = f"live_pv/model/stage_override_texture/{mv}" if info.get("overrideTexture") else None
    names = [stage_name, *decos, *([override] if override else [])]
    files = closure(a.bundles, names)
    env = UnityPy.load(*map(str, files))
    print(f"MV {mv}: stage {info['id']}, decorations {[d['id'] for d in info.get('stageDecorationInfos', [])]}, "
          f"override textures {bool(override)}; {len(files)} bundles")

    def objects_of(bundle: str):
        """The objects of one bundle in the combined environment: those in its serialized files (CAB-…)."""
        f = env.files.get(str(a.bundles / bundle))
        cabs = set(getattr(f, "files", {}) or {})
        return [o for o in env.objects if o.assets_file.name in cabs]

    overrides = {}
    if override:
        for o in objects_of(override):
            if o.type.name == "Texture2D":
                overrides[o.read().m_Name] = o
    a.out.mkdir(parents=True, exist_ok=True)
    ex = MvStageExporter(env, a.out, overrides)
    g = ex.out.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)]
    nodes = [G.Node(name="stage", children=[])]
    node_defs: list[dict] = []
    for binding, bundle in [("Stage", stage_name), *[(f"StageDecoration{i}", d) for i, d in enumerate(decos)]]:
        objs = objects_of(bundle)
        if not objs:
            print(f"  {bundle}: no objects found (bundle missing?)")
            continue
        by_type = collections.defaultdict(list)
        for o in objs:
            by_type[o.type.name].append(o)
        go_comp = collections.defaultdict(dict)
        for t in ("MeshRenderer", "MeshFilter", "SkinnedMeshRenderer"):
            for o in by_type[t]:
                go_comp[o.read().m_GameObject.m_PathID][t] = o
        trs = {o.path_id: o for o in by_type["Transform"]}
        roots = [o for o in by_type["Transform"] if not o.read().m_Father.m_PathID]
        # the prefab's own root: `stage` / `decoration` (a stage bundle also holds stage_vr)
        want = "stage" if binding == "Stage" else "decoration"
        root = next((o for o in roots if o.read().m_GameObject.read().m_Name == want), roots[0] if roots else None)
        if root is None:
            continue
        ex.prefab(root, binding, nodes, node_defs, go_comp, trs)
    g.nodes = nodes
    g.scenes = [G.Scene(name="stage", nodes=[0])]
    g.scene = 0
    ex.out.save(a.out / "stage.glb")
    report = {"mv": mv, "stage": info["id"], "decorations": [d["id"] for d in info.get("stageDecorationInfos", [])],
              "nodes": len(nodes), "materials": len(ex.mat_defs), "textures": len(ex.tex_files),
              "overrideTextures": sorted(overrides), "stats": dict(ex.stats), "notes": ex.notes}
    stage = {"format": FORMAT, "materials": ex.mat_defs, "nodes": node_defs, "tracks": [], "lightTracks": [],
             "stageInfo": info, "report": report}
    (a.out / "stage.json").write_text(json.dumps(stage, ensure_ascii=False, indent=1))
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
