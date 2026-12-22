#!/usr/bin/env python3
"""Export costumes from the raw game data (data-inspect/) as GLB files for the story reader and the
choreo viewer (both load `3d/costume/<id>/`).

A costume (`3d_costume_<id>`) is a prefab bundle: the body rig and, beside it, the face rig
(`3d_face_<id>`), skinned mesh renderers whose meshes live in the body and face `.fbx` bundles, and
materials (MELPOT/Toon/UberToonShader for body, hair and face; Character/ToonShader_CharacterEye,
..._CharacterHighlight and Highlight_Distortion for the eyes) whose textures sit in other bundles.
The whole dependency closure is loaded into one UnityPy environment so references resolve.

The GLB holds:
  - every transform under the prefab root, with Unity names (bones `<Chr>DeA_*`, the face rig), in
    the prefab's own hierarchy; inactive GameObjects carry `extras.active: false`
  - one skinned mesh per renderer (positions, normals, tangents, uv0/uv1, vertex colours,
    joints/weights), blendshapes as sparse morph targets named like Unity's channels (`Face_.Mouth_A`);
    renderer nodes carry `extras.rootBone` (Unity draws a skinned mesh in its root bone's space),
    `rendererEnabled: false` for disabled renderers and `meshCategory` (Inspix.CharacterMeshCategory
    from the prefab's CharacterMeshReference: 0 Face, 1 Hair, 2 Cloth, 3 Skin, 4 Eye; the live
    timelines' avatar renderer tracks pick materials by it)
  - the prefab's FaceBonesCopier pairs as node extras `faceBonesCopier` (face_bones_copier below)
  - materials named like Unity's, with the complete Unity material in `extras.unity`:
    shader, keywords, render queue, every float / colour, and every texture slot (texture index,
    tiling/offset). Colour textures are lossy WebP; control maps and masks lossless WebP. The glTF
    material itself has the main texture, the 1st-shadow texture as occlusionTexture (project
    convention), doubleSided from _CullMode/_Cull 0 and alphaMode BLEND / MASK from the blend state:
    the choreo viewer's plain look draws with those.
Costumes also get `<id>_materials.json` (UberToon values, export_toon_materials.py's format) and
`<id>_astc.glb` (export_astc.py).
Conversion matches the motion GLBs: position (-x, y, z), rotation (x, -y, -z, w), triangle winding
reversed, tangent w negated, inverse bind matrices mirrored.

Story props (`ppadv*`) are prefab bundles too, drawn by MeshRenderers (the mesh on the GameObject's
MeshFilter, no bones), and export the same way into the props folder, with `<id>_astc.glb` where the reader draws
their shaders with it (export_astc.py).

Usage:
  uv run scripts/export_costume.py 3d_costume_1001103101 [...] [--out public/assets/3d/costume] [--check]
  uv run scripts/export_costume.py ppadv006_pamphlet --out public/assets/3d/ppadv
--check compares each mesh's vertex and triangle counts in the GLB with the Unity Mesh.
"""

from __future__ import annotations

import argparse
import io
import json
import re
import sys
from pathlib import Path

import numpy as np
import pygltflib
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

sys.path.insert(0, str(Path(__file__).resolve().parent))
import unity_assets as UA  # noqa: E402
import export_astc  # noqa: E402
from export_toon_materials import COLORS, FLOATS, UBER  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INDEX = ROOT / ".inspect-tmp" / "ios_index.jsonl"
DEFAULT_OUT = ROOT / "public" / "assets" / "3d" / "costume"
MIRROR = np.diag([-1.0, 1.0, 1.0, 1.0])
BUILTIN_QUAD = 10210  # Unity's Quad in `Library/unity default resources`
LIGHTBAKE_SHADER = re.compile(r"(^|/)RS_LightBake_")
BLEND_SHADERS = ("Highlight", "Distortion")  # Character/ToonShader_CharacterHighlight, Character/Highlight_Distortion
DATA_TEXTURE_HINTS = ("controlmap", "mask", "normal", "gloss", "matcap", "_nml", "_ctrl")
# Material slots that hold data rather than colour: these textures stay lossless whatever their file is
# called (some control maps are misspelled, e.g. `SCSch016MegPwS_Cos_contolmap2`).
DATA_SLOT_HINTS = ("control", "mask", "matcap", "normal", "gloss", "spec")


def is_data_texture(name: str, slot: str | None) -> bool:
    return any(h in name.lower() for h in DATA_TEXTURE_HINTS) or any(h in (slot or "").lower() for h in DATA_SLOT_HINTS)


class Glb:
    def __init__(self) -> None:
        self.gltf: dict = {
            "asset": {"version": "2.0", "generator": "hasu-web-reader export_costume.py"},
            "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [], "skins": [],
            "materials": [], "textures": [], "images": [], "samplers": [],
            "buffers": [], "bufferViews": [], "accessors": [],
            "extensionsUsed": ["EXT_texture_webp"],
        }
        self.bin = bytearray()

    def view(self, data: bytes, target: int | None = None) -> int:
        while len(self.bin) % 4:
            self.bin.append(0)
        bv = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target:
            bv["target"] = target
        self.bin += data
        self.gltf["bufferViews"].append(bv)
        return len(self.gltf["bufferViews"]) - 1

    def accessor(self, arr: np.ndarray, kind: str, ctype: int = 5126, minmax: bool = False,
                 target: int | None = None, normalized: bool = False) -> int:
        dtype = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[ctype]
        arr = np.ascontiguousarray(arr, dtype=dtype)
        acc = {"bufferView": self.view(arr.tobytes(), target), "componentType": ctype,
               "count": int(arr.shape[0]), "type": kind}
        if normalized:
            acc["normalized"] = True
        if minmax:
            flat = arr.reshape(arr.shape[0], -1).astype(np.float64)
            acc["min"] = [float(x) for x in flat.min(axis=0)]
            acc["max"] = [float(x) for x in flat.max(axis=0)]
        self.gltf["accessors"].append(acc)
        return len(self.gltf["accessors"]) - 1

    def sparse_vec3(self, count: int, idx: np.ndarray, vals: np.ndarray) -> int:
        """VEC3 float accessor of `count` zeros with `vals` at `idx` (morph target deltas)."""
        acc = {"componentType": 5126, "count": count, "type": "VEC3"}
        lo = hi = np.zeros(3)
        if len(idx):
            order = np.argsort(idx, kind="stable")
            idx, vals = idx[order].astype(np.uint32), vals[order].astype(np.float32)
            acc["sparse"] = {"count": int(len(idx)),
                             "indices": {"bufferView": self.view(idx.tobytes()), "componentType": 5125},
                             "values": {"bufferView": self.view(vals.tobytes())}}
            lo, hi = np.minimum(vals.min(axis=0), 0), np.maximum(vals.max(axis=0), 0)
        acc["min"], acc["max"] = [float(x) for x in lo], [float(x) for x in hi]
        self.gltf["accessors"].append(acc)
        return len(self.gltf["accessors"]) - 1

    def write(self, path: Path) -> None:
        """Serialize with pygltflib (it validates the structure and writes the GLB container)."""
        g = dict(self.gltf)
        for key in ("skins", "materials", "textures", "images", "samplers", "meshes"):
            if not g[key]:
                del g[key]
        g["buffers"] = [{"byteLength": len(self.bin)}]
        gltf = pygltflib.GLTF2.from_dict(g)
        gltf.set_binary_blob(bytes(self.bin))
        gltf.save_binary(str(path))


def vec(d: dict, keys="xyz") -> list[float]:
    return [float(d[k]) for k in keys]


def matrix(m) -> np.ndarray:
    """UnityPy Matrix4x4f (column-major eRC fields) -> 4x4 numpy, row-major."""
    if isinstance(m, dict):
        return np.array([[m[f"e{r}{c}"] for c in range(4)] for r in range(4)], dtype=np.float64)
    return np.array([[getattr(m, f"e{r}{c}") for c in range(4)] for r in range(4)], dtype=np.float64)


class CostumeExporter:
    data_texture_hints = DATA_TEXTURE_HINTS  # texture names saved as lossless WebP (subclasses add their own)
    uv_sets = 2  # UV channels exported (TEXCOORD_0..); export_pjsk_model.py's outline needs a third
    def __init__(self, env: UnityPy.Environment, costume_file: str, glb: Glb):
        self.env, self.glb = env, glb
        self.costume_file = costume_file
        self.node_of: dict[tuple[str, int], int] = {}   # (assets file name, transform path id) -> node
        self.textures: dict[tuple[str, int], int] = {}  # Texture2D -> glTF texture index
        self.materials: dict[tuple[str, int], int] = {}
        self.sampler_of: dict[tuple[int, int], int] = {}
        self.categories: dict[tuple[str, int], int] = {}  # renderer -> CharacterMeshCategory
        self.toon: dict[str, dict] = {}  # UberToon materials, for <id>_materials.json
        self.mesh_report: list[dict] = []  # per renderer: the Unity Mesh's counts (--check)

    # --- transforms ---------------------------------------------------------------------------
    def roots(self) -> list:
        """Root transforms of the costume prefab (in the costume bundle itself)."""
        out = []
        for obj in self.env.objects:
            if obj.type.name != "Transform" or obj.assets_file.parent.name != self.costume_file:
                continue
            tt = obj.read_typetree()
            if tt["m_Father"]["m_PathID"] == 0:
                out.append(obj)
        return out

    def add_node(self, tobj) -> int:
        tt = tobj.read_typetree()
        go = tobj.assets_file.objects[tt["m_GameObject"]["m_PathID"]].read_typetree()
        t = np.array(vec(tt["m_LocalPosition"]))
        q = np.array(vec(tt["m_LocalRotation"], "xyzw"))
        s = vec(tt["m_LocalScale"])
        node = {"name": go["m_Name"],
                "translation": [float(-t[0]), float(t[1]), float(t[2])],
                "rotation": [float(q[0]), float(-q[1]), float(-q[2]), float(q[3])]}
        if any(abs(x - 1.0) > 1e-6 for x in s):
            node["scale"] = [float(x) for x in s]
        if not go.get("m_IsActive", True):
            node["extras"] = {"active": False}
        idx = len(self.glb.gltf["nodes"])
        self.glb.gltf["nodes"].append(node)
        self.node_of[(tobj.assets_file.name, tobj.path_id)] = idx
        children = []
        for c in tt["m_Children"]:
            cobj = self.resolve(tobj.assets_file, c)
            if cobj is not None:
                children.append(self.add_node(cobj))
        if children:
            node["children"] = children
        return idx

    def resolve(self, assets_file, pptr: dict):
        fid, pid = pptr["m_FileID"], pptr["m_PathID"]
        if pid == 0:
            return None
        if fid == 0:
            target = assets_file
        else:
            ext = assets_file.externals[fid - 1].path.split("/")[-1].lower()
            target = next((sf for sf in self.all_assets() if sf.name.lower() == ext), None)
            if target is None:
                return None
        return target.objects.get(pid)

    def all_assets(self):
        if not hasattr(self, "_assets"):
            self._assets = []
            for f in self.env.files.values():
                for sf in getattr(f, "files", {}).values():
                    if hasattr(sf, "objects"):
                        self._assets.append(sf)
        return self._assets

    # --- textures and materials -----------------------------------------------------------------
    def texture(self, assets_file, pptr: dict, slot: str | None = None) -> int | None:
        obj = self.resolve(assets_file, pptr)
        if obj is None or obj.type.name != "Texture2D":
            return None
        key = (obj.assets_file.name, obj.path_id)
        if key in self.textures:
            return self.textures[key]
        tex = obj.read()
        img = tex.image
        name = tex.m_Name
        buf = io.BytesIO()
        if is_data_texture(name, slot) or any(h in name.lower() for h in self.data_texture_hints):
            img.save(buf, "WEBP", lossless=True, exact=True, method=4)  # exact: keep RGB under alpha 0 (control maps)
        else:
            img.save(buf, "WEBP", quality=92, method=4)
        g = self.glb.gltf
        g["images"].append({"name": name, "mimeType": "image/webp", "bufferView": self.glb.view(buf.getvalue())})
        ts = tex.m_TextureSettings
        wrap = {0: 10497, 1: 33071, 2: 33648, 3: 33071}  # Repeat, Clamp, Mirror, MirrorOnce
        skey = (int(ts.m_WrapU), int(ts.m_WrapV))
        if skey not in self.sampler_of:
            g["samplers"].append({"wrapS": wrap.get(skey[0], 10497), "wrapT": wrap.get(skey[1], 10497)})
            self.sampler_of[skey] = len(g["samplers"]) - 1
        g["textures"].append({"name": name, "sampler": self.sampler_of[skey],
                              "extensions": {"EXT_texture_webp": {"source": len(g["images"]) - 1}}})
        self.textures[key] = len(g["textures"]) - 1
        return self.textures[key]

    def material(self, assets_file, pptr: dict) -> int | None:
        obj = self.resolve(assets_file, pptr)
        if obj is None:
            return None
        key = (obj.assets_file.name, obj.path_id)
        if key in self.materials:
            return self.materials[key]
        tt = obj.read_typetree()
        shader_obj = self.resolve(obj.assets_file, tt["m_Shader"])
        shader = shader_obj.read_typetree()["m_ParsedForm"]["m_Name"] if shader_obj is not None else None
        if shader is None and tt["m_Shader"]["m_FileID"]:
            # a shader outside the bundles, e.g. Unity's built-in resources (some props' materials
            # use unity_builtin_extra 10752); keep the reference
            ext = obj.assets_file.externals[tt["m_Shader"]["m_FileID"] - 1].path.split("/")[-1]
            shader = f"{ext}:{tt['m_Shader']['m_PathID']}"
        props = tt["m_SavedProperties"]
        textures = {}
        for slot, env in props["m_TexEnvs"]:
            ti = self.texture(obj.assets_file, env["m_Texture"], slot)
            if ti is not None:
                textures[slot] = {"index": ti, "scale": vec(env["m_Scale"], "xy"), "offset": vec(env["m_Offset"], "xy")}
        # JSON has no inf/NaN, and the reader types floats/colors as numbers; the few properties
        # holding them (URP's _CameraFadeParams far = inf on some props) go to `nonFinite` as text
        def text(v: float) -> str:
            return "NaN" if np.isnan(v) else ("Infinity" if v > 0 else "-Infinity")

        floats, colors, non_finite = {}, {}, {}
        for k, v in props["m_Floats"]:
            v = float(v)
            if np.isfinite(v):
                floats[k] = v
            else:
                non_finite[k] = text(v)
        for k, v in props["m_Colors"]:
            c = [float(v["r"]), float(v["g"]), float(v["b"]), float(v["a"])]
            if all(np.isfinite(c)):
                colors[k] = c
            else:
                non_finite[k] = [x if np.isfinite(x) else text(x) for x in c]
        unity = {
            "shader": shader,
            "keywords": tt.get("m_ValidKeywords") or (tt.get("m_ShaderKeywords") or "").split(),
            "renderQueue": tt.get("m_CustomRenderQueue", -1),
            "floats": floats,
            "colors": colors,
            "textures": textures,
        }
        if non_finite:
            unity["nonFinite"] = non_finite
        mat = {"name": tt["m_Name"], "extras": {"unity": unity}}
        main = textures.get("_MainTex") or textures.get("_MainTexture")
        if main:
            mat["pbrMetallicRoughness"] = {"baseColorTexture": {"index": main["index"]}, "metallicFactor": 0, "roughnessFactor": 1}
        # the glTF material's own state, for viewers that don't run the game's shaders
        if "_1stShadowTex" in textures:
            mat["occlusionTexture"] = {"index": textures["_1stShadowTex"]["index"]}
        if floats.get("_CullMode", floats.get("_Cull", 2.0)) == 0:
            mat["doubleSided"] = True
        if (floats.get("_SurfaceMode", 0) == 1 or floats.get("_Surface", 0) == 1
                or (floats.get("_BlendRGBSrc") == 5 and floats.get("_BlendRGBDst") == 10)
                or (floats.get("_SrcBlend") == 5 and floats.get("_DstBlend") == 10)
                or any(w in (shader or "") for w in BLEND_SHADERS)):  # SrcAlpha / OneMinusSrcAlpha
            mat["alphaMode"] = "BLEND"
        elif floats.get("_AlphaClip", 0) == 1:
            mat["alphaMode"] = "MASK"
            mat["alphaCutoff"] = floats.get("_AlphaClipThreshold", 0.5)
        g = self.glb.gltf
        g["materials"].append(mat)
        self.materials[key] = len(g["materials"]) - 1
        if shader == UBER:
            names = {slot: self.glb.gltf["textures"][t["index"]]["name"] for slot, t in textures.items()}
            colours = dict(props["m_Colors"])
            uniforms = {u: floats[k] for k, u in FLOATS.items() if k in floats}
            uniforms.update({u: [round(float(colours[k][c]), 4) for c in "rgb"] for k, u in COLORS.items() if k in colours})
            self.toon[tt["m_Name"]] = {"uniforms": uniforms, "mainTex": names.get("_MainTex"),
                                       "shadow1Tex": names.get("_1stShadowTex"), "shadow2Tex": names.get("_2ndShadowTex"),
                                       "gameTextures": names}
        return self.materials[key]

    # --- skinned meshes -------------------------------------------------------------------------
    def renderers(self):
        for obj in self.env.objects:
            if obj.type.name in ("SkinnedMeshRenderer", "MeshRenderer") and obj.assets_file.parent.name == self.costume_file:
                yield obj

    def mesh_pptr(self, robj, tt):
        """A SkinnedMeshRenderer holds its mesh; a MeshRenderer draws its GameObject's MeshFilter's.
        Returns (assets file the PPtr is relative to, PPtr)."""
        if "m_Mesh" in tt:
            return robj.assets_file, tt["m_Mesh"]
        go = robj.assets_file.objects[tt["m_GameObject"]["m_PathID"]].read_typetree()
        for c in go["m_Component"]:
            comp = self.resolve(robj.assets_file, c["component"])
            if comp is not None and comp.type.name == "MeshFilter":
                return comp.assets_file, comp.read_typetree()["m_Mesh"]
        return None, None

    def is_builtin_quad(self, assets_file, pptr) -> bool:
        """Picture-board props draw Unity's built-in Quad (`unity default resources` 10210), which
        is in no bundle (checked: the boards' x/y scale matches their texture's aspect)."""
        if assets_file is None or not pptr or not pptr["m_FileID"]:
            return False
        ext = assets_file.externals[pptr["m_FileID"] - 1].path
        return ext.endswith("unity default resources") and pptr["m_PathID"] == BUILTIN_QUAD

    def add_builtin_quad(self, tt, robj, node_idx: int) -> None:
        """Unity's Quad: 1 x 1 in the XY plane, centred, facing -Z, uv 0..1, triangles 0 3 1 3 0 2;
        converted like every mesh (x mirrored, v flipped, winding reversed)."""
        pos = np.array([[-0.5, -0.5, 0], [0.5, -0.5, 0], [-0.5, 0.5, 0], [0.5, 0.5, 0]]) * [-1, 1, 1]
        uv = np.array([[0, 0], [1, 0], [0, 1], [1, 1]], dtype=np.float64)
        uv[:, 1] = 1.0 - uv[:, 1]
        attrs = {"POSITION": self.glb.accessor(pos, "VEC3", minmax=True),
                 "NORMAL": self.glb.accessor(np.tile([0.0, 0.0, -1.0], (4, 1)), "VEC3"),
                 "TEXCOORD_0": self.glb.accessor(uv, "VEC2")}
        tri = np.array([[0, 3, 1], [3, 0, 2]])[:, [0, 2, 1]]
        prim = {"attributes": attrs, "indices": self.glb.accessor(tri.reshape(-1), "SCALAR", ctype=5125)}
        if tt["m_Materials"]:
            mi = self.material(robj.assets_file, tt["m_Materials"][0])
            if mi is not None:
                prim["material"] = mi
        g = self.glb.gltf
        g["meshes"].append({"name": "Quad", "primitives": [prim]})
        node = g["nodes"][node_idx]
        node["mesh"] = len(g["meshes"]) - 1
        if not tt.get("m_Enabled", 1):
            node.setdefault("extras", {})["rendererEnabled"] = False

    def add_renderer(self, robj) -> None:
        tt = robj.read_typetree()
        go_obj = robj.assets_file.objects[tt["m_GameObject"]["m_PathID"]]
        go = go_obj.read_typetree()
        tr_pptr = next(c["component"] for c in go["m_Component"] if self.resolve(robj.assets_file, c["component"]).type.name == "Transform")
        node_idx = self.node_of.get((robj.assets_file.name, tr_pptr["m_PathID"]))
        mesh_file, mesh_pptr = self.mesh_pptr(robj, tt)
        mesh_obj = self.resolve(mesh_file, mesh_pptr) if mesh_pptr else None
        if node_idx is not None and mesh_obj is None and self.is_builtin_quad(mesh_file, mesh_pptr):
            self.add_builtin_quad(tt, robj, node_idx)
            return
        if node_idx is None or mesh_obj is None:
            print(f"  [skip] renderer on {go['m_Name']}: no node/mesh")
            return
        mesh = mesh_obj.read()
        # Bones and material slots, checked before anything is written. Tsuzuri's 3005102203 keeps a
        # template's face meshes under her head with every bone null (and no root bone), two of them with
        # every slot empty too: nothing places them, and exported unskinned they floated by her head, the
        # empty ones in three's default material (audit_costumes.py finds no other such renderer). What
        # the game shows for them is unchecked, so they're left out. Submeshes past the material list
        # aren't drawn by Unity and are dropped (from the end: no slot index moves). An empty slot among
        # filled ones, or a material in no bundle, stops the export of a renderer the reader would draw;
        # a hidden one (inactive or disabled) is just left out.
        bones_pptr = tt.get("m_Bones", [])
        root_pptr = tt.get("m_RootBone")
        if bones_pptr and not any(b["m_PathID"] for b in bones_pptr) and not (root_pptr and root_pptr["m_PathID"]):
            print(f"  [skip] renderer on {go['m_Name']}: no bones")
            return
        slots = tt["m_Materials"]
        drawn = min(len(mesh.m_SubMeshes), len(slots))
        empty = [k for k in range(drawn) if not slots[k]["m_PathID"]]
        missing = [k for k in range(drawn) if k not in empty and self.resolve(robj.assets_file, slots[k]) is None]
        if len(empty) == drawn:
            print(f"  [skip] renderer on {go['m_Name']}: no materials")
            return
        if empty or missing:
            problem = f"material slots {empty} empty among filled ones" if empty else f"material slots {missing} in no loaded bundle"
            if self.hidden(robj, tt, go_obj):
                print(f"  [skip] hidden renderer on {go['m_Name']}: {problem}")
                return
            raise ValueError(f"renderer on {go['m_Name']}: {problem}")
        h = MeshHandler(mesh)
        h.process()
        nv = h.m_VertexCount
        # the venues' lightbake shaders (RS_LightBake_*, on 4 story sets) read their light layers (_A_Lightmap) and
        # metallic map on uv2
        uv_sets = self.uv_sets
        if any(LIGHTBAKE_SHADER.search(self.glb.gltf["materials"][mi]["extras"]["unity"]["shader"] or "")
               for mi in (self.material(robj.assets_file, slots[k]) for k in range(drawn)) if mi is not None):
            uv_sets = max(uv_sets, 3)
        pos = np.array(h.m_Vertices, dtype=np.float64).reshape(nv, -1)[:, :3] * [-1, 1, 1]
        attrs = {"POSITION": self.glb.accessor(pos, "VEC3", minmax=True)}
        if h.m_Normals:
            nrm = np.array(h.m_Normals, dtype=np.float64).reshape(nv, -1)[:, :3] * [-1, 1, 1]
            nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12  # glTF wants unit normals
            attrs["NORMAL"] = self.glb.accessor(nrm, "VEC3")
        if h.m_Normals and h.m_Tangents:  # glTF wants tangents only beside normals
            tan = np.array(h.m_Tangents, dtype=np.float64).reshape(nv, 4) * [-1, 1, 1, -1]
            tan[:, :3] /= np.linalg.norm(tan[:, :3], axis=1, keepdims=True) + 1e-12
            tan[:, 3] = np.where(tan[:, 3] < 0, -1.0, 1.0)
            attrs["TANGENT"] = self.glb.accessor(tan, "VEC4")
        for i, uv in enumerate((h.m_UV0, h.m_UV1, h.m_UV2)[:uv_sets]):
            if uv:
                a = np.array(uv, dtype=np.float64).reshape(nv, -1)[:, :2].copy()
                a[:, 1] = 1.0 - a[:, 1]   # Unity uv origin bottom-left -> glTF top-left
                attrs[f"TEXCOORD_{i}"] = self.glb.accessor(a, "VEC2")
        if h.m_Colors:
            col = np.array(h.m_Colors, dtype=np.float64).reshape(nv, -1)
            if col.max() > 1.0:
                col = col / 255.0
            attrs["COLOR_0"] = self.glb.accessor(col[:, :4] if col.shape[1] >= 4 else col, "VEC4" if col.shape[1] >= 4 else "VEC3")
        bones = [self.node_of.get(self._tkey(robj.assets_file, b)) for b in tt.get("m_Bones", [])]
        skin_idx = None
        if bones and all(b is not None for b in bones):
            if h.m_BoneWeights:
                w = np.array(h.m_BoneWeights, dtype=np.float64).reshape(nv, -1)[:, :4]
                j = np.array(h.m_BoneIndices, dtype=np.int64).reshape(nv, -1)[:, :4]
                if w.shape[1] < 4:  # meshes skinned with 1-2 influences per vertex
                    w = np.pad(w, ((0, 0), (0, 4 - w.shape[1])))
                    j = np.pad(j, ((0, 0), (0, 4 - j.shape[1])))
                w = w / np.maximum(w.sum(axis=1, keepdims=True), 1e-9)
            elif h.m_BoneIndices:
                # One bone per vertex: Unity stores only a blend-index channel and no weights
                # (the Eye mesh: each iris follows its own <Chr>_LEye / _REye at weight 1).
                j = np.zeros((nv, 4), dtype=np.int64)
                j[:, 0] = np.array(h.m_BoneIndices, dtype=np.int64).reshape(nv, -1)[:, 0]
                w = np.tile([1.0, 0.0, 0.0, 0.0], (nv, 1))
            else:
                # No blend channels at all when a mesh is bound to a single bone (the face meshes
                # all hang off <Chr>_Head): every vertex follows bone 0.
                w = np.tile([1.0, 0.0, 0.0, 0.0], (nv, 1))
                j = np.zeros((nv, 4), dtype=np.int64)
            attrs["JOINTS_0"] = self.glb.accessor(j, "VEC4", ctype=5121 if len(bones) <= 256 else 5123)
            attrs["WEIGHTS_0"] = self.glb.accessor(w, "VEC4")
            ibm = np.array([MIRROR @ matrix(m) @ MIRROR for m in mesh.m_BindPose])
            # glTF stores matrices column-major
            ibm_cm = np.array([m.T.reshape(16) for m in ibm])
            g = self.glb.gltf
            g["skins"].append({"joints": bones, "inverseBindMatrices": self.glb.accessor(ibm_cm, "MAT4"),
                               "name": go["m_Name"]})
            skin_idx = len(g["skins"]) - 1
        elif tt.get("m_Bones"):
            print(f"  [warn] {go['m_Name']}: bones outside the costume hierarchy, exported unskinned")
        # morph targets from blendshape channels (last frame of each channel = full weight), sparse:
        # a channel moves a few hundred of the mesh's vertices
        targets, names = [], []
        shapes = mesh.m_Shapes
        if shapes and shapes.channels:
            sv = shapes.vertices
            s_idx = np.array([v.index for v in sv], np.int64)
            s_pos = np.array([[v.vertex.x, v.vertex.y, v.vertex.z] for v in sv], np.float64).reshape(-1, 3) * [-1, 1, 1]
            s_nrm = np.array([[v.normal.x, v.normal.y, v.normal.z] for v in sv], np.float64).reshape(-1, 3) * [-1, 1, 1]
            full = [shapes.shapes[ch.frameIndex + ch.frameCount - 1] for ch in shapes.channels]
            # normal deltas only if a shape has them (zero for the others); most face shapes don't
            with_normals = "NORMAL" in attrs and any(s.hasNormals for s in full)
            for ch, shape in zip(shapes.channels, full):
                sl = slice(shape.firstVertex, shape.firstVertex + shape.vertexCount)
                t = {"POSITION": self.glb.sparse_vec3(nv, s_idx[sl], s_pos[sl])}
                if with_normals:
                    t["NORMAL"] = self.glb.sparse_vec3(nv, s_idx[sl] if shape.hasNormals else s_idx[:0], s_nrm[sl])
                targets.append(t)
                names.append(ch.name)
        # one primitive per sub-mesh, with the renderer's material for that slot
        idx = np.array(h.m_IndexBuffer, dtype=np.int64)
        prims = []
        for si, sm in enumerate(mesh.m_SubMeshes[:drawn]):
            stride = 2 if h.m_Use16BitIndices else 4
            first = sm.firstByte // stride
            tri = idx[first:first + sm.indexCount].reshape(-1, 3)[:, [0, 2, 1]]  # reverse winding
            tri = tri + int(getattr(sm, "baseVertex", 0) or 0)
            prim = {"attributes": attrs,
                    "indices": self.glb.accessor(tri.reshape(-1), "SCALAR", ctype=5123 if nv <= 65535 else 5125),
                    "material": self.material(robj.assets_file, slots[si])}
            if targets:
                prim["targets"] = targets
            prims.append(prim)
        g = self.glb.gltf
        gmesh = {"name": mesh.m_Name, "primitives": prims}
        if names:
            gmesh["extras"] = {"targetNames": names}
            gmesh["weights"] = [0.0] * len(names)
        g["meshes"].append(gmesh)
        node = g["nodes"][node_idx]
        node["mesh"] = len(g["meshes"]) - 1
        if skin_idx is not None:
            node["skin"] = skin_idx
        if not tt.get("m_Enabled", 1):
            node.setdefault("extras", {})["rendererEnabled"] = False
        # Unity draws a skinned mesh in its root bone's space: that is the shaders' "object space"
        root_pptr = tt.get("m_RootBone")
        root_bone = self.node_of.get(self._tkey(robj.assets_file, root_pptr)) if root_pptr and root_pptr["m_PathID"] else None
        if root_bone is not None:
            node.setdefault("extras", {})["rootBone"] = g["nodes"][root_bone]["name"]
        category = self.categories.get((robj.assets_file.name, robj.path_id))
        if category is not None:
            node.setdefault("extras", {})["meshCategory"] = category
        self.mesh_report.append({
            "node": go["m_Name"], "mesh": mesh.m_Name, "unity_vertices": int(mesh.m_VertexData.m_VertexCount),
            "unity_triangles": int(sum(s.indexCount for s in mesh.m_SubMeshes[:drawn]) // 3),
        })

    def hidden(self, robj, tt, go_obj) -> bool:
        """A disabled renderer, or one under an inactive GameObject: neither reader draws it."""
        if not tt.get("m_Enabled", 1):
            return True
        go = go_obj.read_typetree()
        t = next(self.resolve(go_obj.assets_file, c["component"]) for c in go["m_Component"]
                 if self.resolve(go_obj.assets_file, c["component"]).type.name == "Transform")
        while t is not None:
            ttt = t.read_typetree()
            if not t.assets_file.objects[ttt["m_GameObject"]["m_PathID"]].read_typetree().get("m_IsActive", True):
                return True
            t = self.resolve(t.assets_file, ttt["m_Father"])
        return False

    def _tkey(self, assets_file, pptr):
        obj = self.resolve(assets_file, pptr)
        return (obj.assets_file.name, obj.path_id) if obj is not None else None

    # --- runtime components ---------------------------------------------------------------------
    def face_bones_copier(self) -> None:
        """Inspix.FaceBonesCopier on the face rig (`3d_face_<id>`, a sibling of the body, not its
        child). Its LateUpdate (RVA 0x4F4A440) copies the body's bones onto the face rig every
        frame: spine03 gets UpperChest's world position and rotation; neck, head and the eyes get
        the local rotations of Neck, Head, LeftEye, RightEye. Start (RVA 0x4F4A300) finds those
        through Animator.GetBoneTransform, i.e. the body Avatar's human bone mapping. Recorded as
        node extras `faceBonesCopier`: {field: [face bone, body bone]}."""
        body_avatar = None
        copiers = []
        for obj in self.env.objects:
            if obj.assets_file.parent.name != self.costume_file:
                continue
            if obj.type.name == "MonoBehaviour":
                tt = obj.read_typetree()
                script = self.resolve(obj.assets_file, tt["m_Script"])
                if script is not None and script.read_typetree()["m_ClassName"] == "FaceBonesCopier":
                    copiers.append((obj, tt))
            elif obj.type.name == "Animator":
                tt = obj.read_typetree()
                av = self.resolve(obj.assets_file, tt["m_Avatar"])
                # the body's Animator (the face rig has its own, with the face Avatar)
                if av is not None and "_Face" not in av.read_typetree()["m_Name"]:
                    body_avatar = UA.Avatar(av.read_typetree())
        if not copiers or body_avatar is None:
            return
        fields = {"spine03": "UpperChest", "neck": "Neck", "head": "Head", "leftEye": "LeftEye", "rightEye": "RightEye"}
        nodes = self.glb.gltf["nodes"]
        for obj, tt in copiers:
            pairs = {}
            for field, bone in fields.items():
                face = self.node_of.get(self._tkey(obj.assets_file, tt[field]))
                h = body_avatar.bone_node(bone)
                if h < 0:  # GetBoneTransform finds nothing for a bone the Avatar doesn't map
                    print(f"  [note] FaceBonesCopier.{field}: the body Avatar has no {bone}")
                elif face is not None:
                    pairs[field] = [nodes[face]["name"], body_avatar.node_names[body_avatar.h_to_node[h]]]
            go_tr = next(c["component"] for c in obj.assets_file.objects[tt["m_GameObject"]["m_PathID"]].read_typetree()["m_Component"]
                         if self.resolve(obj.assets_file, c["component"]).type.name == "Transform")
            host = self.node_of.get((obj.assets_file.name, go_tr["m_PathID"]))
            if host is not None:
                nodes[host].setdefault("extras", {})["faceBonesCopier"] = pairs

    def mesh_categories(self) -> None:
        """Inspix.CharacterMeshReference: renderer -> CharacterMeshCategory (self.categories)."""
        for obj in self.env.objects:
            if obj.type.name != "MonoBehaviour" or obj.assets_file.parent.name != self.costume_file:
                continue
            tt = obj.read_typetree()
            script = self.resolve(obj.assets_file, tt["m_Script"])
            if script is None or script.read_typetree()["m_ClassName"] != "CharacterMeshReference":
                continue
            for cat in tt.get("categorizedMeshRenderers", []):
                for r in cat.get("meshRenderers", []):
                    key = self._tkey(obj.assets_file, r)
                    if key is not None:
                        self.categories[key] = int(cat["category"])

    def run(self) -> None:
        roots = self.roots()
        self.glb.gltf["scenes"][0]["nodes"] = [self.add_node(r) for r in roots]
        self.mesh_categories()
        for r in self.renderers():
            self.add_renderer(r)
        self.face_bones_copier()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("costumes", nargs="+")
    ap.add_argument("--index", default=str(DEFAULT_INDEX))
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--no-astc", action="store_true",
                    help="don't write <id>_astc.glb (the game's ASTC textures, export_astc.py)")
    ap.add_argument("--check", action="store_true", help="compare the GLB's mesh counts with the Unity Meshes")
    args = ap.parse_args()
    index = UA.BundleIndex(args.index)
    failed = []
    for cid in args.costumes:
        try:
            export_one(cid, args, index)
        except ValueError as e:  # a renderer the exporter won't guess at: report it, export the rest
            print(f"[FAILED] {cid}: {e}")
            failed.append(cid)
    if failed:
        sys.exit(f"{len(failed)} failed: {', '.join(failed)}")


def check_counts(path: Path, report: list[dict]) -> list[str]:
    """Each renderer's mesh as written (POSITION count, triangles over its primitives) vs the Unity Mesh."""
    g = pygltflib.GLTF2().load_binary(str(path))
    by_node: dict[str, list] = {}  # renderer names can repeat (a template's face meshes beside the costume's)
    for n in g.nodes:
        if n.mesh is not None:
            by_node.setdefault(n.name, []).append(g.meshes[n.mesh])
    problems = []
    for r in report:
        meshes = by_node.get(r["node"])
        if not meshes:
            problems.append(f"{r['node']}: not in the GLB")
            continue
        m = meshes.pop(0)
        v = g.accessors[m.primitives[0].attributes.POSITION].count
        t = sum(g.accessors[p.indices].count for p in m.primitives) // 3
        if (v, t) != (r["unity_vertices"], r["unity_triangles"]):
            problems.append(f"{r['node']}: GLB {v} v / {t} tris, Unity {r['unity_vertices']} / {r['unity_triangles']}")
    return problems


def export_one(cid: str, args, index) -> None:
    env, costume_file = index.load_closure(cid)
    glb = Glb()
    ex = CostumeExporter(env, costume_file, glb)
    ex.run()
    out = Path(args.out) / cid / f"{cid}.glb"
    out.parent.mkdir(parents=True, exist_ok=True)
    # written beside the old one and put in place once checked: a failed check leaves the old GLB with its
    # own _astc.glb and _materials.json
    tmp = out.with_name(f"{out.name}.tmp")
    glb.write(tmp)
    if args.check:
        problems = check_counts(tmp, ex.mesh_report)
        if problems:
            tmp.unlink()
            raise ValueError("; ".join(problems))
    tmp.replace(out)
    g = glb.gltf
    print(f"{cid}: {len(g['nodes'])} nodes, {len(g.get('meshes', []))} meshes, {len(g.get('materials', []))} materials, "
          f"{len(g.get('textures', []))} textures -> {out} ({out.stat().st_size / 1e6:.1f} MB)")
    if args.check:
        print(f"  check: {len(ex.mesh_report)} meshes in the GLB match their Unity vertex and triangle counts")
    # costumes get their UberToon values too (props aren't loaded that way), and both their ASTC version
    if cid.startswith("3d_costume_"):
        out.with_name(f"{cid}_materials.json").write_text(json.dumps(
            {"source": "Unity material export (UnityPy, export_costume.py)", "shader": UBER, "materials": ex.toon}, indent=2))
    export_astc.after_export(cid, index, Path(args.out), env, skip=args.no_astc)


if __name__ == "__main__":
    main()
