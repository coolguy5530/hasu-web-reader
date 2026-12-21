#!/usr/bin/env python3
"""Export the story's tears (`3d_tears_<charId>`, [涙生成 <char> 3d_tears_<id>]) from the raw game data.

A tears prefab (SchoolTears, 5.1.0 dump; docs/story-reader.md, "Tears") is its own little rig: a Spine_03 / Neck /
Head chain that FaceBonesCopier puts on the character's body (UpperChest's world pose, Neck and Head local
rotations), under it the tear joints, and 26 SkinnedMeshRenderers (pooled tears, the streaks down the cheeks, drops,
the drop at the chin) in MELPOT/Toon/UberToonShader(_Eye) materials, all inactive in the prefab. An Animator plays the
tears_controller_<chr> AnimatorController: a Hold layer (Wait / 1stHold / 2ndHold, direct blend trees over the
Expression_* floats, the TUUJO one a 1D blend over Blink) and 15 Flow_* layers (Wait / Idle / Flow, the long ones
StartFlow / Loop / EndFlow) that Flow_* triggers start. Their clips switch the objects on and off, move the joints,
morph the drops (blend shapes) and scroll the streak textures (_MainTex_ST, _Transparency, _AlphaClipThreshold). 26
ParticleSystems (World space) drop and splash under the chin when a flow reaches it.

Writes, per id, to <out>/<id>/ (default public/assets/3d/tears):
  <id>.glb    the prefab (scripts/export_costume.py's exporter: nodes with Unity names and `extras.active`, the skinned
              meshes with blend shapes, the materials with `extras.unity`)
  <id>.json   {"format": "story-tears/1", "id", "settings": {"autoCry": {level: [Flow_* triggers]}},
               "params": [{"name", "type" (1 float, 4 bool, 9 trigger), "default"}],
               "layers": [{"name", "default", "states": [{"name", "speed", "speedParam", "motion", "transitions"}]}],
               "clips": [{"name", "length", "loop", "curves": [[node, prop, values]]}],
               "nodes": [paths under the prefab root], "defaults": {"node|prop": value},
               "particles": [particles.ts SystemJson, without placement], "meshes": {...}}
              A motion is {"clip": i} | {"blend": "1d", "param", "children": [[threshold, motion]]} |
              {"blend": "direct", "normalized", "children": [[param, motion]]}; a transition {"to", "conds": [[param, mode, threshold]]
              (mode 1 If, 2 IfNot, 3 Greater, 4 Less, 6 Equals, 7 NotEqual), "dur", "fixed", "exit" (or null), "offset"}.
              A curve's prop: "a" (GameObject active), "p" / "q" / "s" / "e" (local position, rotation x y z w, scale,
              euler degrees), "bs:<blend shape>" (0-100), "m:<material property>" ("m:_MainTex_ST.z"); values sampled
              at 60 Hz over the clip (one value when constant). Unity space.
  *.png       the particle textures (as stored: the project renders in gamma space)

Usage:
  uv run python -I scripts/export_tears.py 3d_tears_1031 [...]   (every id the story scripts use: --all)
The dump is untrusted input: run with `python -I`.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import numpy as np  # noqa: E402

import unity_assets as UA  # noqa: E402
from export_costume import CostumeExporter, Glb  # noqa: E402
from export_live_effects import Prefab, mesh_data, system  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INDEX = ROOT / ".inspect-tmp" / "ios_index.jsonl"
DEFAULT_OUT = ROOT / "public" / "assets" / "3d" / "tears"
SCRIPTS = ROOT / "data-inspect" / "story_main_txt"
RATE = 60.0
TRANSFORM, GAMEOBJECT, SMR = 4, 1, 137
CHANNELS = {1: ("p", 3), 2: ("q", 4), 3: ("s", 3), 4: ("e", 3)}
IS_ACTIVE = zlib.crc32(b"m_IsActive")


def r5(x: float) -> float:
    v = round(float(x), 5)
    return 0.0 if v == 0 else v


def ids_in_scripts() -> list[str]:
    found = set()
    for p in SCRIPTS.glob("story_main_*.txt"):
        found.update(re.findall(r"\[涙生成 \S+ (3d_tears_\w+)\]", p.read_text(encoding="utf-8")))
    return sorted(found)


class TearsReader:
    def __init__(self, env, bundle_file: str):
        self.env = env
        self.objs = [o for o in env.objects if o.assets_file.parent.name == bundle_file]
        self.tr = {o.path_id: o.read_typetree() for o in self.objs if o.type.name == "Transform"}
        self.go = {o.path_id: o.read_typetree() for o in self.objs if o.type.name == "GameObject"}
        self.go_tr = {t["m_GameObject"]["m_PathID"]: pid for pid, t in self.tr.items()}
        self.path_of = {pid: self._path(pid) for pid in self.tr}
        self.by_path = {p: pid for pid, p in self.path_of.items()}
        self.crc = {zlib.crc32(p.encode()): p for p in self.path_of.values()}

    def _path(self, pid: int) -> str:
        parts = []
        while pid:
            t = self.tr[pid]
            parts.append(self.go[t["m_GameObject"]["m_PathID"]]["m_Name"])
            pid = t["m_Father"]["m_PathID"]
        return "/".join(reversed(parts[:-1]))  # binding paths leave the root out

    def components(self, path: str) -> dict[str, object]:
        go = self.go[self.tr[self.by_path[path]]["m_GameObject"]["m_PathID"]]
        out = {}
        for c in go["m_Component"]:
            o = next((x for x in self.objs if x.path_id == c["component"]["m_PathID"]), None)
            if o is not None:
                out[o.type.name] = o
        return out

    def script(self, name: str):
        for o in self.objs:
            if o.type.name == "MonoBehaviour":
                tt = o.read_typetree()
                try:
                    if o.read().m_Script.read().m_ClassName == name:
                        return tt
                except Exception:
                    continue
        return None


def material_names(mat_tt: dict) -> dict[int, str]:
    """CRC32 (low 28 bits) of each property name -> name: a material curve's attribute (component in the top bits)."""
    props = mat_tt["m_SavedProperties"]
    names = [k for k, _ in props["m_Floats"]] + [k for k, _ in props["m_Colors"]] + [k + "_ST" for k, _ in props["m_TexEnvs"]]
    return {zlib.crc32(n.encode()) & 0x0FFFFFFF: n for n in names}


class Export:
    def __init__(self, env, bundle_file: str):
        self.rd = TearsReader(env, bundle_file)
        self.env = env
        self.nodes: list[str] = []
        self.node_idx: dict[str, int] = {}
        self.defaults: dict[str, object] = {}
        self.smr_info: dict[str, dict] = {}  # renderer path -> {"shapes": {crc: name}, "mats": {crc: name}, "mat_tt", "weights"}
        for o in self.rd.objs:
            if o.type.name != "SkinnedMeshRenderer":
                continue
            tt = o.read_typetree()
            path = self.rd.path_of[self.rd.go_tr[tt["m_GameObject"]["m_PathID"]]]
            mesh = o.read().m_Mesh.read()
            shapes = {}
            if mesh.m_Shapes and mesh.m_Shapes.channels:
                for ch in mesh.m_Shapes.channels:
                    shapes[ch.nameHash] = ch.name  # the curve's attribute: the channel's nameHash, CRC32 of its name
            mats, mat_tt = {}, None
            if tt["m_Materials"] and tt["m_Materials"][0]["m_PathID"]:
                mat_tt = o.read().m_Materials[0].read_typetree()
                mats = material_names(mat_tt)
            self.smr_info[path] = {"shapes": shapes, "mats": mats, "mat_tt": mat_tt,
                                   "weights": list(tt.get("m_BlendShapeWeights", []))}

    def node(self, path: str) -> int:
        if path not in self.node_idx:
            self.node_idx[path] = len(self.nodes)
            self.nodes.append(path)
        return self.node_idx[path]

    def default(self, path: str, prop: str):
        """The prefab's value of a bound property: what an Animator writes for it when Write Defaults applies."""
        if prop == "a":
            return 1 if self.rd.go[self.rd.tr[self.rd.by_path[path]]["m_GameObject"]["m_PathID"]]["m_IsActive"] else 0
        if prop in ("p", "q", "s", "e"):
            t = self.rd.tr[self.rd.by_path[path]]
            if prop == "p":
                v = t["m_LocalPosition"]
                return [r5(v[k]) for k in "xyz"]
            if prop == "q":
                v = t["m_LocalRotation"]
                return [r5(v[k]) for k in "xyzw"]
            if prop == "s":
                v = t["m_LocalScale"]
                return [r5(v[k]) for k in "xyz"]
            v = t.get("m_LocalEulerAnglesHint", {"x": 0, "y": 0, "z": 0})
            return [r5(v[k]) for k in "xyz"]
        info = self.smr_info[path]
        if prop.startswith("bs:"):
            names = list(info["shapes"].values())
            name = prop[3:]
            i = names.index(name) if name in names else -1
            return r5(info["weights"][i]) if 0 <= i < len(info["weights"]) else 0.0
        if prop.startswith("m:"):
            name, _, comp = prop[2:].partition(".")
            sp = info["mat_tt"]["m_SavedProperties"]
            if name.endswith("_ST"):
                te = dict(sp["m_TexEnvs"]).get(name[:-3])
                v = [te["m_Scale"]["x"], te["m_Scale"]["y"], te["m_Offset"]["x"], te["m_Offset"]["y"]] if te else [1, 1, 0, 0]
                return r5(v["xyzw".index(comp)])
            if name in dict(sp["m_Floats"]):
                return r5(dict(sp["m_Floats"])[name])
            c = dict(sp["m_Colors"]).get(name)
            return r5(c["rgba"["xyzw".index(comp)]]) if c and comp else 0.0
        raise ValueError(prop)

    def clip(self, ct: dict) -> dict:
        # sampled 10x finer: a curve's 60 Hz samples, and an active flag's 1/600 s after each (a stepped key at a frame
        # time then lands on its frame however the float times round), the last one 1/600 s before the end (Unity
        # shows a key at the clip's very end only once the state has left it: Flow_L_S04's drop, the 2022.3 oracle)
        times, fine, _ = UA.decode_clip(ct, fps=RATE * 10)
        frames = (len(times) - 1) // 10 + 1
        values = fine[:, ::10][:, :frames]
        idx = np.minimum(np.arange(frames) * 10 + 1, len(times) - 1)
        if frames > 1:
            idx[-1] = max(0, len(times) - 2)
        stepped = fine[:, idx]
        gb = ct["m_ClipBindingConstant"]["genericBindings"]
        curves, row = [], 0
        for b in gb:
            n = CHANNELS[b["attribute"]][1] if b["typeID"] == TRANSFORM else 1
            v = (stepped if b["typeID"] == GAMEOBJECT else values)[row:row + n]
            row += n
            path = self.rd.crc.get(b["path"])
            if path is None:
                print(f"    [skip] {ct['m_Name']}: a binding on an object not in the prefab ({b['path']:#x})")
                continue
            if b["typeID"] == TRANSFORM:
                prop = CHANNELS[b["attribute"]][0]
            elif b["typeID"] == GAMEOBJECT and b["attribute"] == IS_ACTIVE:
                prop = "a"
            elif b["typeID"] == SMR and b["customType"] == 20:
                name = self.smr_info.get(path, {}).get("shapes", {}).get(b["attribute"])
                if name is None:
                    print(f"    [skip] {ct['m_Name']}: unknown blend shape on {path}")
                    continue
                prop = "bs:" + name
            elif b["typeID"] == SMR and b["customType"] == 22:
                name = self.smr_info.get(path, {}).get("mats", {}).get(b["attribute"] & 0x0FFFFFFF)
                if name is None:
                    print(f"    [skip] {ct['m_Name']}: unknown material property on {path}")
                    continue
                comp = b["attribute"] >> 28
                prop = "m:" + name + ("." + "xyzw"[comp] if comp < 4 else "")
            else:
                print(f"    [skip] {ct['m_Name']}: binding type {b['typeID']}:{b['attribute']}:{b['customType']} on {path}")
                continue
            key = f"{self.node(path)}|{prop}"
            if key not in self.defaults:
                self.defaults[key] = self.default(path, prop)
            const = bool(np.all(np.abs(v - v[:, :1]) < 1e-6))
            if n == 1:
                vals = r5(v[0, 0]) if const else [r5(x) for x in v[0]]
            else:
                vals = [r5(x) for x in v[:, 0]] if const else [[r5(x) for x in v[c]] for c in range(n)]
            curves.append([self.node(path), prop, vals])
        mc = ct["m_MuscleClip"]
        return {"name": ct["m_Name"], "length": r5(mc["m_StopTime"] - mc["m_StartTime"]), "loop": bool(mc.get("m_LoopTime")),
                "curves": curves}

    def controller(self) -> tuple[dict, list[dict]]:
        ctrl_o = next(o for o in self.env.objects if o.type.name == "AnimatorController")
        cobj, d = ctrl_o.read(), ctrl_o.read_typetree()
        tos = {int(k): v for k, v in d["m_TOS"]}
        clips_tt = [p.read_typetree() for p in cobj.m_AnimationClips]
        c = d["m_Controller"]
        dv = c["m_DefaultValues"]["data"]
        params = []
        for v in c["m_Values"]["data"]["m_ValueArray"]:
            t, i = v["m_Type"], v["m_Index"]
            default = dv["m_FloatValues"][i] if t == 1 else bool(dv["m_BoolValues"][i]) if t in (4, 9) else 0
            params.append({"name": tos[v["m_ID"]], "type": t, "default": r5(default) if t == 1 else default})
        used: dict[int, int] = {}

        def clip_ref(i: int) -> int:
            if i not in used:
                used[i] = len(used)
            return used[i]

        def motion(bt: dict, i: int):
            n = bt["m_NodeArray"][i]["data"]
            if not n["m_ChildIndices"]:
                return {"clip": clip_ref(n["m_ClipID"])} if n["m_ClipID"] != 0xFFFFFFFF else None
            if n["m_BlendType"] == 0:
                th = n["m_Blend1dData"]["data"]["m_ChildThresholdArray"]
                return {"blend": "1d", "param": tos[n["m_BlendEventID"]],
                        "children": [[r5(th[k]), motion(bt, ch)] for k, ch in enumerate(n["m_ChildIndices"])]}
            if n["m_BlendType"] == 4:
                dd = n["m_BlendDirectData"]["data"]
                ps = dd["m_ChildBlendEventIDArray"]
                return {"blend": "direct", "normalized": bool(dd.get("m_NormalizedBlendValues")),
                        "children": [[tos[ps[k]], motion(bt, ch)] for k, ch in enumerate(n["m_ChildIndices"])]}
            raise ValueError(f"blend type {n['m_BlendType']}")

        def transition(t: dict) -> dict:
            return {"to": t["m_DestinationState"],
                    "conds": [[tos[x["data"]["m_EventID"]], x["data"]["m_ConditionMode"], r5(x["data"]["m_EventThreshold"])]
                              for x in t["m_ConditionConstantArray"]],
                    "dur": r5(t["m_TransitionDuration"]), "fixed": bool(t["m_HasFixedDuration"]),
                    "exit": r5(t["m_ExitTime"]) if t["m_HasExitTime"] else None, "offset": r5(t["m_TransitionOffset"])}

        layers = []
        for L in c["m_LayerArray"]:
            ld = L["data"]
            if ld["(int&)m_LayerBlendingMode"] != 0:
                raise ValueError("additive layer")
            sm = c["m_StateMachineArray"][ld["m_StateMachineIndex"]]["data"]
            if sm["m_AnyStateTransitionConstantArray"]:
                raise ValueError("AnyState transitions")
            states = []
            for s in sm["m_StateConstantArray"]:
                s = s["data"]
                bt = s["m_BlendTreeConstantArray"][0]["data"] if s["m_BlendTreeConstantArray"] else None
                states.append({"name": tos[s["m_NameID"]], "speed": r5(s["m_Speed"]),
                               "speedParam": tos.get(s["m_SpeedParamID"]) if s["m_SpeedParamID"] else None,
                               "motion": motion(bt, 0) if bt and bt["m_NodeArray"] else None,
                               "transitions": [transition(t["data"]) for t in s["m_TransitionConstantArray"]]})
            # Unity always weighs the base layer 1 (Kozue's controller stores 0 for it; the 2022.3 oracle reports 1)
            layers.append({"name": tos[ld["m_Binding"]], "weight": 1.0 if not layers else r5(ld["m_DefaultWeight"]),
                           "default": sm["m_DefaultState"], "states": states})
        clips = [None] * len(used)
        for i, k in used.items():
            clips[k] = self.clip(clips_tt[i])
        return {"params": params, "layers": layers}, clips

    def particles(self, textures: dict) -> tuple[list[dict], dict]:
        pf = Prefab(self.env)
        out, meshes = [], {}
        for go_pid, comps in ((g, pf.components(g)) for g in pf.go):
            ps, r = comps.get("ParticleSystem"), comps.get("ParticleSystemRenderer")
            if ps is None or r is None:
                continue
            tp = pf.go_tr[go_pid]
            sy = system(pf, tp, ps, r, [], textures, meshes, pf.by_pid)
            for k in ("windows", "pos", "rot"):
                sy.pop(k, None)  # placed at run time: World space, on the moving face
            sy["space"] = ps.read_typetree()["moveWithTransform"]
            if "inherit" in sy:  # storyTears runs them in World space on the moving face, Current mode ported
                sy["unported"] = [u for u in sy.get("unported", []) if u != "InheritVelocityModule"]
                if not sy["unported"]:
                    del sy["unported"]
            sy["material"] = particle_material(r, textures)
            out.append(sy)
        return out, meshes


def particle_material(r, textures: dict) -> dict:
    """The particle renderer's material as timelineEffects' Particles/Unlit draw takes it: the splashes'
    Particles/Standard Unlit (_MainTex × _Color, alpha blended) and the falling drop's UberToon (its _MainTex)."""
    m = r.read().m_Materials[0].read()
    mt = r.read().m_Materials[0].read_typetree()
    sp = mt["m_SavedProperties"]
    floats, colors = dict(sp["m_Floats"]), dict(sp["m_Colors"])
    te = next((t for name, t in m.m_SavedProperties.m_TexEnvs if name == "_MainTex"), None)
    tex = None
    st = [1, 1, 0, 0]
    if te is not None and te.m_Texture.path_id:
        t = te.m_Texture.read()
        textures.setdefault(t.m_Name, t)
        tex = t.m_Name
        st = [r5(te.m_Scale.x), r5(te.m_Scale.y), r5(te.m_Offset.x), r5(te.m_Offset.y)]
    c = colors.get("_Color") or colors.get("_BaseColor") or {"r": 1, "g": 1, "b": 1, "a": 1}
    shader = m.m_Shader.read().m_ParsedForm.m_Name if m.m_Shader.m_PathID else None
    return {"name": m.m_Name, "shader": shader, "tex": tex, "st": st, "emissionTex": None,
            "base": [r5(c[k]) for k in "rgba"], "emission": None,
            "src": floats.get("_SrcBlend", 5), "dst": floats.get("_DstBlend", 10), "cutoff": None,
            "cull": floats.get("_Cull", floats.get("_CullMode", 2))}


def export_one(tid: str, index: UA.BundleIndex, out_root: Path) -> None:
    env, bundle_file = index.load_closure(tid)
    out = out_root / tid
    out.mkdir(parents=True, exist_ok=True)
    glb = Glb()
    CostumeExporter(env, bundle_file, glb).run()
    glb.write(out / f"{tid}.glb")
    ex = Export(env, bundle_file)
    ctrl, clips = ex.controller()
    textures: dict[str, object] = {}
    parts, meshes = ex.particles(textures)
    settings = ex.rd.script("TearsSettings") or {}
    data = {
        "format": "story-tears/1", "id": tid,
        "settings": {"autoCry": {str(s["cryLevel"]): s["controlParameters"] for s in settings.get("autoCrySettings", [])}},
        **ctrl, "clips": clips, "nodes": ex.nodes, "defaults": ex.defaults,
        "particles": parts, "meshes": meshes,
    }
    (out / f"{tid}.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    for name, t in textures.items():
        t.image.save(out / f"{name}.png")
    size = (out / f"{tid}.json").stat().st_size
    print(f"{tid}: {len(ctrl['layers'])} layers, {len(clips)} clips, {len(ex.nodes)} animated objects, "
          f"{len(parts)} particle systems, {len(textures)} textures -> {out} (json {size / 1e3:.0f} kB)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*", help="3d_tears_<id> (default with --all: every id the story scripts use)")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--index", default=str(DEFAULT_INDEX))
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    a = ap.parse_args()
    ids = a.ids or (ids_in_scripts() if a.all else [])
    if not ids:
        ap.error("no ids (give some, or --all)")
    index = UA.BundleIndex(a.index)
    for tid in ids:
        export_one(tid, index, Path(a.out))


if __name__ == "__main__":
    main()
