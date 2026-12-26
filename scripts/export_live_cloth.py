#!/usr/bin/env python3
"""Export Link! Like! Love Live! costume secondary physics (UTJ SpringBone and MagicaCloth 2)
to compact browser JSON files under <out>/<costumeId>_cloth.json.

Every catalogued live costume uses one of two physics systems in its prefab bundle:
  - UTJ SpringBone (com.unity.animations.springbone, 203 costumes): extracted directly with UnityPy.
  - MagicaCloth 2 (MagicaClothV2, 264 costumes): extracted via Unity 2022.3.62f2 batchmode using
    scripts/unity_cloth_export/ClothExport.cs on BundleProbe (which has MagicaCloth 2 imported),
    then converted to glTF coordinates and compact JSON here. Each MagicaCloth cloth also gets the
    game's own proxy topology (`proxy`: vertices, parents, depths, distance links, bending pairs) from
    scripts/unity_cloth_export/ClothTopologyProbe.cs, a play-mode probe run once per costume (one Unity
    process each; MagicaCloth doesn't survive AssetBundle.UnloadAllAssetBundles), read from --topology-dir.

Coordinate convention (Unity left-handed -> glTF right-handed, matching export_costume.py):
  - Vectors (center, gravityDirection, springForce, gravity, selection positions): (-x, y, z)
  - MagicaCapsuleCollider with direction == 0 (local X axis): reverseDirection toggled to match
    the X mirror so tapered start/end radii and alignedOnCenter=false point the same way.
  - Node paths are relative to the prefab root (stripping the root GameObject name), with
    duplicate sibling names disambiguated by "#<occ>" (0-based occurrence among earlier same-named
    siblings), matching glTF node names in child order.

Both systems also get things read straight from the prefab with UnityPy (prefab_extras): each MagicaCloth's
custom skinning bones (`customSkinning`, the body bones its moving particles' base pose follows), a non-prebuilt cloth's
normal alignment (`normalAlignment`: mode, and for mode 2 the transform its proxy normals point away from) and the
prefab's Unity RotationConstraints (`rotationConstraints`, angles in Unity space). `--extras-only` refreshes just those
in the JSONs already in --out, without Unity.

Usage:
  uv run python -I scripts/export_live_cloth.py [--out public/assets/live/cloth] \
      [--ids 3d_costume_1001103101 ...] [--check] [--skip-unity] [--raw-dir /tmp/cloth/out/cloth-raw] \
      [--topology-dir /tmp/cloth/topology] [--extras-only]
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import struct
import subprocess
import sys
from pathlib import Path
from typing import Any

import UnityPy

HERE = Path(__file__).resolve().parent
WORKTREE = HERE.parent


def _find_main() -> Path:
    for p in [WORKTREE, *WORKTREE.parents]:
        if (p / ".inspect-tmp" / "ios_index.jsonl").exists():
            return p
    raise SystemExit("cannot find main checkout with .inspect-tmp/ios_index.jsonl")


MAIN = _find_main()
INDEX_PATH = MAIN / ".inspect-tmp" / "ios_index.jsonl"
UNITY_BIN = MAIN / ".inspect-tmp" / "unity-2022.3.62f2" / "2022.3.62f2" / "Unity.app" / "Contents" / "MacOS" / "Unity"
CS_SRC = HERE / "unity_cloth_export" / "ClothExport.cs"


def _r(v: float, ndigits: int = 5) -> float:
    x = round(float(v), ndigits)
    return 0.0 if x == 0.0 else x


def _vec_gltf(v: Any) -> list[float]:
    if isinstance(v, dict):
        return [_r(-v["x"]), _r(v["y"]), _r(v["z"])]
    return [_r(-v[0]), _r(v[1]), _r(v[2])]


def load_index() -> tuple[dict[str, dict], dict[str, str], dict[str, dict]]:
    by_file: dict[str, dict] = {}
    by_cab: dict[str, str] = {}
    by_container: dict[str, dict] = {}
    with INDEX_PATH.open("r", encoding="utf-8") as f:
        for line in f:
            rec = json.loads(line)
            by_file[rec["file"]] = rec
            for c in rec.get("cabs", []):
                by_cab[c.lower()] = rec["file"]
            for c in rec.get("containers", []):
                by_container[c] = rec
    return by_file, by_cab, by_container


def dep_closure(main_file: str, by_file: dict[str, dict], by_cab: dict[str, str]) -> list[str]:
    files: list[str] = []
    seen: set[str] = set()
    todo = [main_file]
    while todo:
        f = todo.pop()
        if f in seen:
            continue
        seen.add(f)
        files.append(f)
        for d in by_file[f].get("deps", []):
            t = by_cab.get(d.lower())
            if t and t not in seen:
                todo.append(t)
    return files


def prebuild_files(main_file: str, by_file: dict[str, dict], by_cab: dict[str, str]) -> list[str]:
    """The main bundle, then the bundles in its dependency closure holding MagicaCloth PreBuildScriptableObjects."""
    deps = dep_closure(main_file, by_file, by_cab)[1:]
    return [main_file] + [f for f in deps if any(c.startswith("__magicaprebuild") for c in by_file[f].get("containers", []))]


def detect_system(main_file: str) -> str:
    env = UnityPy.load(bundle_bytes(main_file))
    has_mc = False
    has_sb = False
    for o in env.objects:
        if o.type.name == "MonoScript":
            ms = o.read()
            asm = (ms.m_AssemblyName or "").lower()
            if "magica" in asm:
                has_mc = True
            if "springbone" in asm:
                has_sb = True
    if has_mc:
        return "magica2"
    if has_sb:
        return "utj"
    return "none"


# ---- Prefab reading (UnityPy) ----------------------------------------------------------------------

def bundle_bytes(path: str) -> bytes:
    """A bundle's bytes without the game's 2-byte prefix."""
    data = Path(path).read_bytes()
    return data[2:] if data[2:9] == b"UnityFS" else data


def load_prefab(main_file: str) -> Any:
    return UnityPy.load(bundle_bytes(main_file))


def prefab_hierarchy(env: Any, cid: str) -> tuple[dict[int, dict], dict[int, dict], dict[int, int], dict[int, str]]:
    """The prefab's Transforms and GameObjects (type trees by path id), GameObject -> Transform, and each Transform's
    path relative to the costume root (sibling-disambiguated with #<occ>, like the glTF node names)."""
    tr_tt: dict[int, dict] = {}
    go_tt: dict[int, dict] = {}
    go_to_tr: dict[int, int] = {}
    for o in env.objects:
        if o.type.name == "Transform":
            tt = o.read_typetree()
            tr_tt[o.path_id] = tt
            go_to_tr[tt["m_GameObject"]["m_PathID"]] = o.path_id
        elif o.type.name == "GameObject":
            go_tt[o.path_id] = o.read_typetree()

    # Find root Transform (m_Father == 0) matching the costume GameObject (or first root)
    roots = [pid for pid, tt in tr_tt.items() if tt["m_Father"]["m_PathID"] == 0]
    root_pid = next(
        (p for p in roots if go_tt.get(tr_tt[p]["m_GameObject"]["m_PathID"], {}).get("m_Name") == cid),
        roots[0],
    )

    # Compute sibling-disambiguated relative paths from root_pid
    rel_path: dict[int, str] = {root_pid: ""}

    def walk(tr_pid: int, prefix: str) -> None:
        children = [c["m_PathID"] for c in tr_tt[tr_pid]["m_Children"] if c["m_PathID"] in tr_tt]
        counts: dict[str, int] = {}
        for ch in children:
            name = go_tt[tr_tt[ch]["m_GameObject"]["m_PathID"]]["m_Name"]
            occ = counts.get(name, 0)
            counts[name] = occ + 1
            seg = f"{name}#{occ}" if occ > 0 else name
            p = f"{prefix}/{seg}" if prefix else seg
            rel_path[ch] = p
            walk(ch, p)

    walk(root_pid, "")
    return tr_tt, go_tt, go_to_tr, rel_path


def _prebuild_rotations(pm: dict[str, Any]) -> dict[str, Any]:
    """Per proxy vertex of a prebuilt bone cloth proxy (MagicaCloth's serialized VirtualMesh): the rotation from the
    vertex's frame to its transform's (vertexToTransformRotations), the normal adjustment rotation, the UV and the
    triangles at the vertex with their flip flags (vertexToTriangles, FixedList32Bytes<uint>: count, then
    flags << 20 | triangle). Unity space; the solver's post-simulation pose from triangles needs them."""
    def raw(key: str) -> bytes:
        v = pm[key]
        return bytes(v["arrayBytes"] if isinstance(v, dict) else v)
    nv = int(pm["localPositions"]["count"])
    v2t = struct.unpack(f"<{nv * 4}f", raw("vertexToTransformRotations")[: nv * 16])
    nadj = struct.unpack(f"<{nv * 4}f", raw("normalAdjustmentRotations")[: nv * 16])
    uv = struct.unpack(f"<{nv * 2}f", raw("uv")[: nv * 8])
    vt = raw("vertexToTriangles")
    index: list[int] = []
    data: list[int] = []
    for v in range(nv):
        rec = vt[v * 32:(v + 1) * 32]
        cnt = struct.unpack("<H", rec[:2])[0] if len(rec) >= 2 else 0
        index.append(cnt << 20 | len(data))
        data += struct.unpack(f"<{cnt}I", rec[4:4 + 4 * cnt])
    return {
        "v2t": [_r(x) for x in v2t],
        "nadj": [_r(x) for x in nadj],
        # UVs of a prebuilt bone proxy aren't zero (MagicaCloth's own bone import leaves them so); the triangle
        # tangents come from them, so keep full precision
        "uv": [float(f"{x:.7g}") for x in uv],
        "vtri": {"index": index, "data": data},
    }


def _prebuild_normals(pm: dict[str, Any]) -> dict[str, Any]:
    """Per proxy vertex of a prebuilt mesh cloth proxy: its normal in the cloth's space as MagicaCloth baked it
    (localNormals, after any normal alignment the cloth was built with), in glTF space (x negated) like `pos`. A
    prebuilt cloth keeps these at run time; only one built in the game aligns them (normalAlignment)."""
    src = pm["localNormals"]
    data = bytes(src["arrayBytes"] if isinstance(src, dict) else src)
    nv = int(pm["localPositions"]["count"])
    if len(data) < nv * 12:
        return {}  # not this layout: leave the cloth without baked normals rather than stop the run
    v = struct.unpack(f"<{nv * 3}f", data[: nv * 12])
    return {"nor": [_r(-x if k % 3 == 0 else x) for k, x in enumerate(v)]}


def prefab_extras(cid: str, main_file: str, files: list[str] | None = None) -> dict[str, Any]:
    """What the solver needs beyond the cloth components themselves, read from the prefab with UnityPy:
    each MagicaCloth's custom skinning bones (CustomSkinningSettings: the moving particles' base pose follows these
    body bones instead of their own transforms; by cloth path), the vertex rotations of each prebuilt bone cloth's
    proxy (from its PreBuildScriptableObject in `files`, prebuild_files; by cloth path) and the prefab's Unity
    RotationConstraints."""
    env = load_prefab(main_file)
    _, _, go_to_tr, rel_path = prefab_hierarchy(env, cid)
    prebuilt: dict[str, dict[str, Any]] = {}
    shared: dict[int, dict[str, dict]] | None = None

    def tr_path(pptr: dict) -> str | None:
        pid = pptr.get("m_PathID", 0)
        if pid in rel_path:
            return rel_path[pid]
        return rel_path.get(go_to_tr.get(pid, 0))

    skinning: dict[str, list[str]] = {}
    align: dict[str, dict[str, Any]] = {}
    constraints: list[dict[str, Any]] = []
    for o in env.objects:
        if o.type.name == "MonoBehaviour":
            try:
                tt = o.read_typetree()
            except Exception:
                continue  # a script without a readable type tree (not a MagicaCloth)
            sd = tt.get("serializeData")
            if not isinstance(sd, dict):
                continue
            host = rel_path.get(go_to_tr.get(tt["m_GameObject"]["m_PathID"], 0))
            if not host:
                continue
            # NormalAlignmentSettings (1 BoundingBoxCenter, 2 Transform): a cloth MagicaCloth builds at run time
            # points its proxy normals away from a centre (VirtualMesh.ProxyNormalAdjustment); a prebuilt one has its
            # normals baked in (`proxy.nor`, read below), whatever the setting says now
            na = sd.get("normalAlignmentSetting") or {}
            built = ((tt.get("serializeData2") or {}).get("preBuildData") or {}).get("enabled")
            if sd.get("clothType") in (0, 1) and not built and na.get("alignmentMode") in (1, 2):
                align[host] = {"mode": na["alignmentMode"]}
                if na["alignmentMode"] == 2:
                    # none set: the cloth's own transform (ClothProcess)
                    align[host]["transform"] = tr_path(na.get("adjustmentTransform") or {}) or host
            cs = sd.get("customSkinningSetting")
            # BoneSpring (clothType 2) ignores it (VirtualMesh.ConvertProxyMesh)
            if cs and cs.get("enable") and sd.get("clothType") != 2:
                bones = [p for p in (tr_path(b) for b in cs.get("skinningBones", [])) if p]
                if bones:
                    skinning[host] = bones
            pb = (tt.get("serializeData2") or {}).get("preBuildData") or {}
            if pb.get("enabled") and sd.get("clothType") in (0, 1) and files:
                if shared is None:
                    shared = {}
                    for f in files:
                        denv = UnityPy.load(bundle_bytes(f))
                        for d in denv.objects:
                            if d.type.name != "MonoBehaviour":
                                continue
                            try:
                                dt = d.read_typetree()
                            except Exception:
                                continue
                            if "sharePreBuildDataList" in dt:
                                shared[d.path_id] = {e["buildId"]: e["proxyMesh"] for e in dt["sharePreBuildDataList"]}
                pm = shared.get(pb["preBuildScriptableObject"]["m_PathID"], {}).get(pb.get("buildId"))
                if pm:
                    prebuilt[host] = _prebuild_rotations(pm) if sd.get("clothType") == 1 else _prebuild_normals(pm)
        elif o.type.name == "RotationConstraint":
            tt = o.read_typetree()
            host = rel_path.get(go_to_tr.get(tt["m_GameObject"]["m_PathID"], 0))
            sources = [{"path": p, "weight": _r(s["weight"])}
                       for s in tt.get("m_Sources", []) for p in [tr_path(s["sourceTransform"])] if p]
            if not host or not tt.get("m_Enabled") or not tt.get("m_Active") or not sources:
                continue
            rest, off = tt["m_RotationAtRest"], tt["m_RotationOffset"]
            constraints.append({
                "path": host,
                "sources": sources,
                "weight": _r(tt["m_Weight"]),
                # Unity space, degrees (Quaternion.Euler); the solver works in Unity space
                "rest": [_r(rest["x"]), _r(rest["y"]), _r(rest["z"])],
                "offset": [_r(off["x"]), _r(off["y"]), _r(off["z"])],
                "axes": [bool(tt["m_AffectRotationX"]), bool(tt["m_AffectRotationY"]), bool(tt["m_AffectRotationZ"])],
            })
    return {"customSkinning": skinning, "normalAlignment": align, "prebuilt": prebuilt, "rotationConstraints": constraints}


def merge_extras(doc: dict[str, Any], extras: dict[str, Any]) -> None:
    for cl in doc.get("cloths", []):
        cl.pop("customSkinning", None)
        bones = extras["customSkinning"].get(cl["path"])
        if bones:
            cl["customSkinning"] = bones
        cl.pop("normalAlignment", None)
        if cl["path"] in extras["normalAlignment"]:
            cl["normalAlignment"] = extras["normalAlignment"][cl["path"]]
        px = cl.get("proxy")
        if px is not None:
            for k in ("v2t", "nadj", "uv", "vtri", "nor"):
                px.pop(k, None)
            pre = extras["prebuilt"].get(cl["path"])
            # the topology probe read the same prebuilt proxy, so the vertex order is the same
            if pre and len(pre.get("uv", pre.get("nor", []))) == len(px["attr"]) * (2 if "uv" in pre else 3) > 0:
                px.update(pre)
    doc.pop("rotationConstraints", None)
    if extras["rotationConstraints"]:
        doc["rotationConstraints"] = extras["rotationConstraints"]


# ---- UTJ SpringBone extraction (UnityPy) ---------------------------------------------------------

def export_utj_costume(cid: str, main_file: str) -> dict[str, Any]:
    env = load_prefab(main_file)
    objs = {o.path_id: o for o in env.objects}
    tr_tt, go_tt, go_to_tr, rel_path = prefab_hierarchy(env, cid)

    # Collect all Spring* MonoBehaviours
    non_bone_tr: set[int] = set()  # transforms with SpringBonePivot or Spring*Collider
    colliders: list[dict[str, Any]] = []
    col_idx_by_pid: dict[int, int] = {}  # component path_id -> index in colliders
    bones_by_pid: dict[int, tuple[int, dict]] = {}  # component path_id -> (host_tr_pid, tt)
    managers_raw: list[tuple[int, dict]] = []

    for o in env.objects:
        if o.type.name != "MonoBehaviour":
            continue
        try:
            r = o.read()
            scr = r.m_Script.read()
            cls = scr.m_ClassName
        except Exception:
            continue
        if cls not in (
            "SpringManager", "SpringBone", "SpringBonePivot",
            "SpringSphereCollider", "SpringCapsuleCollider", "SpringPanelCollider",
        ):
            continue
        tt = o.read_typetree()
        host_tr = go_to_tr.get(tt["m_GameObject"]["m_PathID"])
        if host_tr is None or host_tr not in rel_path:
            continue
        if cls == "SpringBonePivot":
            non_bone_tr.add(host_tr)
        elif cls.endswith("Collider"):
            non_bone_tr.add(host_tr)
            kind = cls[len("Spring"):-len("Collider")].lower()
            entry: dict[str, Any] = {
                "path": rel_path[host_tr],
                "type": kind,
                "radius": _r(tt.get("radius", 0.0)),
            }
            if kind == "capsule":
                entry["height"] = _r(tt.get("height", 0.0))
            elif kind == "panel":
                entry["width"] = _r(tt.get("width", 0.0))
                entry["height"] = _r(tt.get("height", 0.0))
            col_idx_by_pid[o.path_id] = len(colliders)
            colliders.append(entry)
        elif cls == "SpringBone":
            bones_by_pid[o.path_id] = (host_tr, tt)
        elif cls == "SpringManager":
            managers_raw.append((host_tr, tt))

    def tr_path_from_pptr(pptr: dict | None) -> str | None:
        if not pptr:
            return None
        pid = pptr.get("m_PathID", 0)
        if pid == 0:
            return None
        if pid in rel_path:
            return rel_path[pid]
        # Could reference a component (e.g. SpringBonePivot) or GameObject
        if pid in go_to_tr:
            return rel_path.get(go_to_tr[pid])
        obj = objs.get(pid)
        if obj is not None and obj.type.name == "MonoBehaviour":
            t2 = obj.read_typetree()
            gtr = go_to_tr.get(t2.get("m_GameObject", {}).get("m_PathID", 0))
            if gtr is not None:
                return rel_path.get(gtr)
        return None

    managers: list[dict[str, Any]] = []
    for mgr_tr, mtt in managers_raw:
        if not mtt.get("m_Enabled", 1):
            continue
        sb_list: list[dict[str, Any]] = []
        for bp in mtt.get("springBones", []):
            bpid = bp.get("m_PathID", 0)
            if bpid not in bones_by_pid:
                continue
            b_tr, btt = bones_by_pid[bpid]
            if not btt.get("m_Enabled", 1):
                continue
            exp_child = tr_path_from_pptr(btt.get("explicitlyChild"))
            if exp_child:
                valid_children = [exp_child]
            else:
                valid_children = [
                    rel_path[ch["m_PathID"]]
                    for ch in tr_tt[b_tr]["m_Children"]
                    if ch["m_PathID"] in rel_path and ch["m_PathID"] not in non_bone_tr
                ]
            sph = [col_idx_by_pid[p["m_PathID"]] for p in btt.get("sphereColliders", []) if p["m_PathID"] in col_idx_by_pid]
            cap = [col_idx_by_pid[p["m_PathID"]] for p in btt.get("capsuleColliders", []) if p["m_PathID"] in col_idx_by_pid]
            pan = [col_idx_by_pid[p["m_PathID"]] for p in btt.get("panelColliders", []) if p["m_PathID"] in col_idx_by_pid]
            llt = [x for x in (tr_path_from_pptr(p) for p in btt.get("lengthLimitTargets", [])) if x]
            yl = btt.get("yAngleLimits", {})
            zl = btt.get("zAngleLimits", {})
            b_out: dict[str, Any] = {
                "path": rel_path[b_tr],
                "stiffnessForce": _r(btt["stiffnessForce"]),
                "dragForce": _r(btt["dragForce"]),
                "springForce": _vec_gltf(btt["springForce"]),
                "angularStiffness": _r(btt["angularStiffness"]),
                "yAngleLimits": {"active": bool(yl.get("active")), "min": _r(yl.get("min", 0)), "max": _r(yl.get("max", 0))},
                "zAngleLimits": {"active": bool(zl.get("active")), "min": _r(zl.get("min", 0)), "max": _r(zl.get("max", 0))},
                "radius": _r(btt["radius"]),
            }
            piv = tr_path_from_pptr(btt.get("pivotNode"))
            if piv:
                b_out["pivotPath"] = piv
            if valid_children:
                b_out["validChildren"] = valid_children
            if sph:
                b_out["sphereColliders"] = sph
            if cap:
                b_out["capsuleColliders"] = cap
            if pan:
                b_out["panelColliders"] = pan
            if llt:
                b_out["lengthLimitTargets"] = llt
            sb_list.append(b_out)

        managers.append({
            "path": rel_path[mgr_tr],
            "isPaused": bool(mtt.get("isPaused", 0)),
            "simulationFrameRate": int(mtt.get("simulationFrameRate", 30)),
            "dynamicRatio": _r(mtt.get("dynamicRatio", 1.0)),
            "gravity": _vec_gltf(mtt.get("gravity", {"x": 0, "y": -10, "z": 0})),
            "bounce": _r(mtt.get("bounce", 0.0)),
            "friction": _r(mtt.get("friction", 1.0)),
            "enableAngleLimits": bool(mtt.get("enableAngleLimits", 1)),
            "enableCollision": bool(mtt.get("enableCollision", 1)),
            "enableLengthLimits": bool(mtt.get("enableLengthLimits", 0)),
            "collideWithGround": bool(mtt.get("collideWithGround", 0)),
            "groundHeight": _r(mtt.get("groundHeight", 0.0)),
            "bones": sb_list,
        })

    return {
        "v": 1,
        "costume": cid,
        "system": "utj",
        "colliders": colliders,
        "managers": managers,
    }


# ---- MagicaCloth 2 conversion (from ClothExport.cs raw JSON) ------------------------------------

def convert_magica2_raw(raw: dict[str, Any]) -> dict[str, Any]:
    colliders: list[dict[str, Any]] = []
    for c in raw.get("colliders", []):
        out_c: dict[str, Any] = {
            "path": c["path"],
            "type": c["type"],
            "enabled": bool(c.get("enabled", True)),
            "center": _vec_gltf(c["center"]),
            "size": [_r(x) for x in c["size"]],
        }
        if c["type"] == "capsule":
            direction = int(c.get("direction", 1))
            rev = bool(c.get("reverseDirection", False))
            # Note: under export_costume's M_gltf = S M_unity S (S = diag(-1,1,1)),
            # local +X already maps along the limb axis (thick start at -x, thin end at +x),
            # so reverseDirection is preserved as-is for all three axes.
            out_c["direction"] = direction
            out_c["reverseDirection"] = rev
            out_c["radiusSeparation"] = bool(c.get("radiusSeparation", False))
            out_c["alignedOnCenter"] = bool(c.get("alignedOnCenter", True))
        colliders.append(out_c)

    cloths: list[dict[str, Any]] = []
    for cl in raw.get("cloths", []):
        if not cl.get("enabled", True):
            continue
        out_cl: dict[str, Any] = {
            "name": cl["name"],
            "path": cl["path"],
            "type": "mesh" if cl["clothType"] == 0 else "bone",
            "connectionMode": int(cl.get("connectionMode", 0)),
            "rotationalInterpolation": _r(cl.get("rotationalInterpolation", 0.5)),
            "rootRotation": _r(cl.get("rootRotation", 0.5)),
            "animationPoseRatio": _r(cl.get("animationPoseRatio", 0.0)),
            "blendWeight": _r(cl.get("blendWeight", 1.0)),
            "gravity": _r(cl.get("gravity", 5.0)),
            "gravityDirection": _vec_gltf(cl.get("gravityDirection", [0, -1, 0])),
            "gravityFalloff": _r(cl.get("gravityFalloff", 0.0)),
            # ClothNormalAxis (0 Right, 1 Up, 2 Forward, 3-5 inverse) and the velocity ramp after a reset
            "normalAxis": int(cl.get("normalAxis", 1)),
            "stabilizationTime": _r(cl.get("stabilizationTime", 0.1)),
            "damping": cl["damping"],
            "radius": cl["radius"],
            "inertia": cl["inertia"],
            "distance": cl["distance"],
            "tether": cl["tether"],
            "bending": cl["bending"],
            "angleRestoration": cl["angleRestoration"],
            "angleLimit": cl["angleLimit"],
            "motion": cl["motion"],
            "spring": cl["spring"],
            "collision": cl["collision"],
        }
        if cl["clothType"] == 1:
            out_cl["roots"] = cl.get("roots", [])
        else:
            out_cl["renderers"] = cl.get("renderers", [])
        sel = cl.get("selection")
        if sel:
            pos = sel.get("positions", [])
            # Flip X for Unity -> glTF local space
            pos_gltf = [
                _r(-pos[i] if i % 3 == 0 else pos[i], 4)
                for i in range(len(pos))
            ]
            out_cl["selection"] = {
                "maxConnectionDistance": _r(sel.get("maxConnectionDistance", 0.0), 4),
                "positions": pos_gltf,
                "attributes": sel.get("attributes", []),
            }
        cloths.append(out_cl)

    return {
        "v": 1,
        "costume": raw["costume"],
        "system": "magica2",
        "colliders": colliders,
        "cloths": cloths,
    }


# ---- MagicaCloth 2 topology (from ClothTopologyProbe.cs) -----------------------------------------

def _mat4(cols: list[float]) -> list[list[float]]:
    """Column-major 16 floats -> row-major 4x4."""
    return [[cols[c * 4 + r] for c in range(4)] for r in range(4)]


def _mat_mul(a: list[list[float]], b: list[list[float]]) -> list[list[float]]:
    return [[sum(a[r][k] * b[k][c] for k in range(4)) for c in range(4)] for r in range(4)]


def _mat_inv_affine(m: list[list[float]]) -> list[list[float]]:
    """Inverse of an affine 4x4 (rotation/scale + translation)."""
    a = [row[:3] for row in m[:3]]
    det = (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
           + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))
    inv = [[0.0] * 3 for _ in range(3)]
    for r in range(3):
        for c in range(3):
            minor = [[a[i][j] for j in range(3) if j != r] for i in range(3) if i != c]
            inv[r][c] = ((-1) ** (r + c)) * (minor[0][0] * minor[1][1] - minor[0][1] * minor[1][0]) / det
    t = [m[0][3], m[1][3], m[2][3]]
    out = [[inv[r][0], inv[r][1], inv[r][2], -sum(inv[r][k] * t[k] for k in range(3))] for r in range(3)]
    return out + [[0.0, 0.0, 0.0, 1.0]]


def proxy_block(tc: dict[str, Any]) -> dict[str, Any]:
    """The game's proxy mesh and constraint data for one cloth, positions in the component's local glTF space."""
    to_comp = _mat_mul(_mat_inv_affine(_mat4(tc["componentLocalToWorld"])), _mat4(tc["initLocalToWorld"]))
    lp = tc["localPositions"]
    pos: list[float] = []
    for i in range(0, len(lp), 3):
        v = [lp[i], lp[i + 1], lp[i + 2], 1.0]
        w = [sum(to_comp[r][k] * v[k] for k in range(4)) for r in range(3)]
        pos += [_r(-w[0], 5), _r(w[1], 5), _r(w[2], 5)]  # Unity -> glTF: negate x
    pairs: list[int] = []
    for pk in tc["bending"]["pairs"]:
        pk = int(pk)
        pairs += [(pk >> 48) & 0xFFFF, (pk >> 32) & 0xFFFF, (pk >> 16) & 0xFFFF, pk & 0xFFFF]
    return {
        "pos": pos,
        "attr": [int(a) for a in tc["attributes"]],
        "parent": [int(x) for x in tc["vertexParentIndices"]],
        "depth": [_r(x, 4) for x in tc["vertexDepths"]],
        "root": [int(x) for x in tc["vertexRootIndices"]],
        "tri": [int(x) for x in tc["triangles"]],
        "edges": [int(x) for x in tc["edges"]],
        "baseLine": {
            "start": [int(x) for x in tc["baseLineStartDataIndices"]],
            "count": [int(x) for x in tc["baseLineDataCounts"]],
            "data": [int(x) for x in tc["baseLineData"]],
        },
        # Per vertex (count << 20 | start) into data/dist; dist < 0 = horizontal link, 0 = same point
        "distance": {
            "index": [int(x) for x in tc["distance"]["index"]],
            "data": [int(x) for x in tc["distance"]["data"]],
            "dist": [_r(x, 5) for x in tc["distance"]["dist"]],
        },
        # Four vertices per pair (triangles 0-2-3 and 1-3-2 hinged on 2-3); sign 100 = volume
        "bending": {
            "pairs": pairs,
            "rest": [_r(x, 5) for x in tc["bending"]["rest"]],
            "sign": [int(x) for x in tc["bending"]["sign"]],
        },
    }


def merge_topology(doc: dict[str, Any], topo: dict[str, Any]) -> int:
    """Attach each cloth's proxy block (matched by path); returns how many were attached."""
    by_path = {c["path"]: c for c in topo.get("cloths", [])}
    n = 0
    for cl in doc.get("cloths", []):
        tc = by_path.get(cl["path"])
        if tc and tc["localPositions"]:
            cl["proxy"] = proxy_block(tc)
            n += 1
    return n


# ---- GLB path verification (--check) -------------------------------------------------------------

def glb_path_set(glb_path: Path) -> set[str]:
    with glb_path.open("rb") as f:
        f.read(12)
        clen, _ = struct.unpack("<II", f.read(8))
        gltf = json.loads(f.read(clen))
    nodes = gltf["nodes"]
    roots = gltf["scenes"][0]["nodes"]
    paths: set[str] = set()

    def walk(ni: int, prefix: str) -> None:
        counts: dict[str, int] = {}
        for ch in nodes[ni].get("children", []):
            name = nodes[ch].get("name", "")
            occ = counts.get(name, 0)
            counts[name] = occ + 1
            seg = f"{name}#{occ}" if occ > 0 else name
            p = f"{prefix}/{seg}" if prefix else seg
            paths.add(p)
            walk(ch, p)

    for r in roots:
        walk(r, "")
    return paths


def check_costume(cloth_json: dict[str, Any], costume_dir: Path) -> list[str]:
    cid = cloth_json["costume"]
    glb = costume_dir / cid / f"{cid}_astc.glb"
    if not glb.exists():
        glb = costume_dir / cid / f"{cid}.glb"
    if not glb.exists():
        return []
    paths = glb_path_set(glb)
    missing: list[str] = []
    for rc in cloth_json.get("rotationConstraints", []):
        for q in [rc["path"], *(s["path"] for s in rc["sources"])]:
            if q not in paths:
                missing.append(f"constraint:{q}")
    for c in cloth_json.get("colliders", []):
        if c["path"] not in paths:
            missing.append(f"collider:{c['path']}")
    if cloth_json["system"] == "utj":
        for m in cloth_json.get("managers", []):
            if m["path"] and m["path"] not in paths:
                missing.append(f"manager:{m['path']}")
            for b in m.get("bones", []):
                if b["path"] not in paths:
                    missing.append(f"bone:{b['path']}")
                if b.get("pivotPath") and b["pivotPath"] not in paths:
                    missing.append(f"pivot:{b['pivotPath']}")
                for vc in b.get("validChildren", []):
                    if vc not in paths:
                        missing.append(f"child:{vc}")
    elif cloth_json["system"] == "magica2":
        for cl in cloth_json.get("cloths", []):
            if cl["path"] and cl["path"] not in paths:
                missing.append(f"cloth:{cl['path']}")
            for r in cl.get("roots", []):
                if r not in paths:
                    missing.append(f"root:{r}")
            for r in cl.get("renderers", []):
                if r not in paths:
                    missing.append(f"renderer:{r}")
            for r in cl.get("customSkinning", []):
                if r not in paths:
                    missing.append(f"skinning:{r}")
            na = cl.get("normalAlignment", {}).get("transform")
            if na and na not in paths:
                missing.append(f"normalAlignment:{na}")
    return missing


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=MAIN / "public" / "assets" / "live" / "cloth")
    ap.add_argument("--costumes-dir", type=Path, default=MAIN / "public" / "assets" / "3d" / "costume")
    ap.add_argument("--catalog", type=Path, default=WORKTREE / "public" / "data" / "live_costumes.json")
    ap.add_argument("--bundle-probe", type=Path, default=Path("/tmp/cloth/BundleProbe"))
    ap.add_argument("--raw-dir", type=Path, default=Path("/tmp/cloth/out/cloth-raw"))
    ap.add_argument("--ids", nargs="*", help="Explicit costume IDs (default: all exported in catalog)")
    ap.add_argument("--topology-dir", type=Path, default=Path("/tmp/cloth/topology"),
                    help="ClothTopologyProbe dumps (<costume>_topology.json) merged in as each cloth's proxy block")
    ap.add_argument("--skip-unity", action="store_true", help="Reuse existing --raw-dir instead of invoking Unity")
    ap.add_argument("--force-unity", action="store_true", help="Re-dump MagicaCloth raw JSONs even if cached")
    ap.add_argument("--check", action="store_true", help="Verify every path against local costume GLBs")
    ap.add_argument("--extras-only", action="store_true",
                    help="Only refresh the prefab extras (custom skinning, RotationConstraints) in the existing JSONs in --out")
    args = ap.parse_args()

    by_file, by_cab, by_container = load_index()
    if args.ids:
        ids = args.ids
    else:
        cat = json.loads(args.catalog.read_text(encoding="utf-8"))
        ids = [c["id"] for c in cat["costumes"] if c.get("exported")]

    utj_ids: list[str] = []
    mc_ids: list[str] = []
    none_ids: list[str] = []
    for cid in ids:
        rec = by_container.get(cid)
        if not rec:
            print(f"[warn] {cid}: not in ios_index.jsonl")
            continue
        sys_kind = detect_system(rec["file"])
        if sys_kind == "utj":
            utj_ids.append(cid)
        elif sys_kind == "magica2":
            mc_ids.append(cid)
        else:
            none_ids.append(cid)

    print(f"Classified {len(ids)} costumes: {len(utj_ids)} utj, {len(mc_ids)} magica2, {len(none_ids)} none")
    args.out.mkdir(parents=True, exist_ok=True)

    if args.extras_only:
        changed = 0
        for cid in utj_ids + mc_ids:
            p = args.out / f"{cid}_cloth.json"
            if not p.exists():
                continue
            text = p.read_text(encoding="utf-8")
            doc = json.loads(text)
            merge_extras(doc, prefab_extras(cid, by_container[cid]["file"], prebuild_files(by_container[cid]["file"], by_file, by_cab)))
            new = json.dumps(doc, separators=(",", ":"))
            if new != text:
                p.write_text(new, encoding="utf-8")
                changed += 1
        print(f"  extras: {changed} files changed")
        return

    # 1. UTJ SpringBone (UnityPy)
    for i, cid in enumerate(utj_ids, 1):
        rec = by_container[cid]
        doc = export_utj_costume(cid, rec["file"])
        merge_extras(doc, prefab_extras(cid, rec["file"], prebuild_files(rec["file"], by_file, by_cab)))
        (args.out / f"{cid}_cloth.json").write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
        if i % 50 == 0 or i == len(utj_ids):
            print(f"  utj: {i}/{len(utj_ids)}", flush=True)

    # 2. MagicaCloth 2 (Unity batchmode + convert)
    if mc_ids and not args.skip_unity:
        if not args.bundle_probe.exists():
            raise SystemExit(f"BundleProbe not found at {args.bundle_probe}")
        shutil.copy2(CS_SRC, args.bundle_probe / "Assets" / "Editor" / "ClothExport.cs")
        groups = []
        for cid in mc_ids:
            rec = by_container[cid]
            groups.append({
                "name": cid,
                "main": rec["file"],
                "files": dep_closure(rec["file"], by_file, by_cab),
            })
        work_dir = args.raw_dir.parent
        work_dir.mkdir(parents=True, exist_ok=True)
        manifest_path = work_dir / "manifest_magica2.json"
        manifest_path.write_text(json.dumps({"outDir": str(work_dir), "groups": groups}), encoding="utf-8")
        env = os.environ.copy()
        env["HASU_PROBE_MANIFEST"] = str(manifest_path)
        if args.force_unity:
            env["HASU_CLOTH_FORCE"] = "1"
        log_path = work_dir / "cloth_export.log"
        cmd = [
            str(UNITY_BIN), "-batchmode", "-quit",
            "-projectPath", str(args.bundle_probe),
            "-executeMethod", "ClothExport.Run",
            "-logFile", str(log_path),
        ]
        print(f"Running Unity batchmode on {len(mc_ids)} MagicaCloth2 costumes...", flush=True)
        res = subprocess.run(cmd, env=env)
        if res.returncode != 0:
            raise SystemExit(f"Unity failed (exit {res.returncode}); see {log_path}")

    mc_written = 0
    for cid in mc_ids:
        raw_p = args.raw_dir / f"{cid}.json"
        if not raw_p.exists():
            print(f"[warn] missing raw MagicaCloth export: {raw_p}")
            continue
        doc = convert_magica2_raw(json.loads(raw_p.read_text(encoding="utf-8")))
        topo_p = args.topology_dir / f"{cid}_topology.json"
        if topo_p.exists():
            merge_topology(doc, json.loads(topo_p.read_text(encoding="utf-8")))
        else:
            print(f"  [warn] {cid}: no topology dump in {args.topology_dir}")
        merge_extras(doc, prefab_extras(cid, by_container[cid]["file"], prebuild_files(by_container[cid]["file"], by_file, by_cab)))
        (args.out / f"{cid}_cloth.json").write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
        mc_written += 1
    print(f"  magica2: {mc_written}/{len(mc_ids)} written")

    if args.check:
        checked = 0
        bad = 0
        for cid in utj_ids + mc_ids:
            p = args.out / f"{cid}_cloth.json"
            if not p.exists():
                continue
            doc = json.loads(p.read_text(encoding="utf-8"))
            if not (args.costumes_dir / cid).exists():
                continue
            checked += 1
            miss = check_costume(doc, args.costumes_dir)
            if miss:
                bad += 1
                print(f"  [MISSING PATHS] {cid}: {len(miss)} missing, e.g. {miss[:4]}")
        print(f"Path check: {checked} local GLBs verified, {bad} with missing paths")


if __name__ == "__main__":
    main()
