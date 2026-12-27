#!/usr/bin/env python3
"""Export a Project Sekai MV's penlights (the crowd's glow sticks) from the game's bundles (docs/pjsk-mv.md,
"Penlights") for src/mv/stage/penlights.ts:

  <out>/penlight.json  format, the prefab's PenlightParameter fields, its 8 PenlightColor and 8 PenlightAnimationKey
                       children (node name, fields), the material (textures, floats), which nodes have an Animator, the
                       stick template (its vertices' offsets from the stick's pivot, uvs, triangles) and the penlight
                       timeline's tracks (live_pv/timeline/<mv>/penlight, as stage.json's tracks: timeline_tracks).
  <out>/penlight.bin   per stick: its pivot (3 float32, Unity object space), then per stick its vertex colour (4 uint8).
  <out>/tex/*.webp     the material's textures (lossless).

From the game (7.2.0 JP dump):
- stageInfo.penlightInfo.id names the bundle, live_pv/model/penlight/<id> (AssetBundleNames.GetLivePenlightModelName;
  StageFactory.CreatePenlight 0x56148E0 instantiates its `penlight` prefab under the MV's root). 21 MVs have their own,
  the rest 1000, an empty prefab (2026-12-25).
- PenlightNode.OnLoad (0x529FE2C) binds the penlight timeline's tracks by GameObject name (every Transform under the
  prefab); an AnimationTrack plays only on a GameObject with an Animator: the 16 key children have one in every MV, the
  root (PenlightParameter.viewThreshold, bloomIntensity …) only in some (0010 yes, 0001 no), so 0001's `penlight`
  track (view-0.3 for the first 11 s) does nothing in the game. Tracks named after nothing (`Bloom`, `Anim_02 (1)`) are
  unbound.
- The prefab: one MeshRenderer on `Sekai/Live/Brightness/FixedPenlight` whose mesh is every stick of the crowd (2,000 to
  20,000 sticks of 11, 24 or 25 vertices; one random vertex colour per stick: x its swing jitter, y its rank against the
  view threshold, z its colour slot, w its animation slot), each vertex's normal its offset from the stick's pivot
  (position − normal). Every stick of a mesh has the same offsets, uvs and triangles (checked on all 21, 2026-12-25), so
  the template is written once and the pivots and colours per stick: the positions rebuild to within 2 µm (float32
  rounding at 48 m), 0.3 MB instead of 10 for 0001.
- PenlightParameter.Update (0x52A4DD4, every frame) is played by the player from these fields (penlights.ts).

  uv run --group pjsk --with pillow python -I scripts/export_pjsk_mv_penlight.py --bundles <data-inspect/pjsk/bundles> \\
      --mv 1 --out <public/assets/pjsk/mv/0001/penlight>

Exits 0 writing nothing for an MV without penlights (penlightInfo.id 1000).
"""
from __future__ import annotations

import argparse
import json
import sys
import warnings
from pathlib import Path

import numpy as np
import UnityPy

warnings.filterwarnings("ignore", module="UnityPy")
UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_pjsk_mv_stage import (  # noqa: E402
    BEHAVIOUR, GAMEOBJECT, M_ENABLED, M_ISACTIVE, RENDERER, TRANSFORM, TRANSFORM_PROPS, closure, crc, load_env, r6, texture_sampling,
    timeline_tracks, typetree_field_names,
)
from unity_gltf import try_deref  # noqa: E402

FORMAT = "pjsk-mv-penlight/1"
NO_PENLIGHT = 1000  # stageInfo.penlightInfo.id of the MVs without (an empty prefab)
CLASSES = ("PenlightParameter", "PenlightColor", "PenlightAnimationKey")


def script_class(o) -> str:
    try:
        return o.read().m_Script.read().m_ClassName
    except Exception:
        return ""


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bundles", type=Path, required=True)
    ap.add_argument("--mv", required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    mv = f"{int(a.mv):04d}"
    data = next((tt for o in UnityPy.load(str(a.bundles / f"live_pv/mv_data/{mv}")).objects
                 if o.type.name == "MonoBehaviour" for tt in [o.read_typetree()] if "stageInfo" in tt), None)
    if data is None:
        raise SystemExit(f"no MusicVideoData in live_pv/mv_data/{mv}")
    pid = int(data["stageInfo"].get("penlightInfo", {}).get("id", NO_PENLIGHT))
    if pid == NO_PENLIGHT:
        print(f"MV {mv}: no penlights (penlightInfo.id {pid})")
        return
    name = f"live_pv/model/penlight/{pid:04d}"
    if not (a.bundles / name).exists():
        raise SystemExit(f"MV {mv}: fetch {name} first (pjsk_fetch.py get)")
    # (with its dependencies: 0498's mesh and material are in another bundle)
    env = load_env(closure(a.bundles, [name]))
    own = env.files.get(str(a.bundles / name))
    cabs = set(getattr(own, "files", {}) or {})
    prefab = None
    for o in env.objects:
        if o.type.name == "AssetBundle" and o.assets_file.name in cabs:
            for path, v in o.read_typetree()["m_Container"]:
                if path.endswith("/penlight.prefab"):
                    prefab = o.assets_file.objects[v["asset"]["m_PathID"]]
    if prefab is None:
        raise SystemExit(f"{name}: no penlight.prefab")

    # the prefab's GameObjects (root first) with their paths under the root, and their components
    def components(go) -> dict[str, object]:
        out: dict[str, object] = {}
        for c in go.read().m_Component:
            o = try_deref(c.component)
            if o is not None:
                out[script_class(o) if o.type.name == "MonoBehaviour" else o.type.name] = o
        return out

    gos: list[tuple[str, str, dict]] = []  # (name, path under the root, components)

    def walk(go, path: str):
        comps = components(go)
        nm = go.read().m_Name
        gos.append((nm, path, comps))
        for ch in comps["Transform"].read().m_Children:
            child = ch.read().m_GameObject
            cn = child.read().m_Name
            walk(child, f"{path}/{cn}" if path else cn)

    walk(prefab, "")
    root_name, _, root = gos[0]
    if "PenlightParameter" not in root or "MeshFilter" not in root:
        raise SystemExit(f"{name}: the prefab's root has no PenlightParameter / mesh")
    param = root["PenlightParameter"].read_typetree()
    by_pid = {(comps[cls].assets_file.name, comps[cls].path_id): nm for nm, _, comps in gos for cls in CLASSES if cls in comps}
    tf = root["Transform"].read_typetree()
    lp, lr, ls = tf["m_LocalPosition"], tf["m_LocalRotation"], tf["m_LocalScale"]

    def fields(tt: dict) -> dict:
        return {k: v for k, v in tt.items() if not k.startswith("m_") and not isinstance(v, list)}

    def keys(refs) -> list[dict | None]:
        out: list[dict | None] = []
        for r in refs:
            o = try_deref(r)
            out.append(None if o is None else {"node": by_pid.get((o.assets_file.name, o.path_id)), **fields(o.read_typetree())})
        return out

    pobj = root["PenlightParameter"].read()
    colors, anims = keys(pobj.penlightColors), keys(pobj.animationKeys)

    # the material (one, on Sekai/Live/Brightness/FixedPenlight in all 21)
    mat_o = try_deref(root["MeshRenderer"].read().m_Materials[0])
    mat = mat_o.read_typetree()
    sp = mat["m_SavedProperties"]
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "tex").mkdir(exist_ok=True)
    textures = {}
    for slot, v in mat_o.read().m_SavedProperties.m_TexEnvs:
        t = try_deref(v.m_Texture)
        if t is None:
            continue
        tex = t.read()
        stem = f"{slot.lstrip('_')}_{tex.m_Name}".replace(" ", "_")
        tex.image.save(a.out / "tex" / f"{stem}.webp", "WEBP", lossless=True, exact=True, method=4)
        textures[slot] = {"uri": f"tex/{stem}.webp", "scale": [v.m_Scale.x, v.m_Scale.y], "offset": [v.m_Offset.x, v.m_Offset.y],
                          **texture_sampling(t.read_typetree(), True)}
    sh = try_deref(mat_o.read().m_Shader)
    material = {"name": mat["m_Name"], "shader": sh.read_typetree()["m_ParsedForm"]["m_Name"] if sh is not None else "",
                "keywords": mat.get("m_ValidKeywords", []),
                "floats": {k: r6(v) for k, v in sp["m_Floats"]}, "textures": textures,
                "colors": {k: [r6(c[x]) for x in "rgba"] for k, c in sp["m_Colors"]}}

    # the sticks: one template, a pivot and a colour each
    from UnityPy.helpers.MeshHelper import MeshHandler

    mesh = try_deref(root["MeshFilter"].read().m_Mesh).read()
    # (the layout every penlight mesh has, 2026-12-25: float32 position and normal, UNorm8 colour, float32 uv; another
    # would need decoding first)
    fmts = {i: (c.format, c.dimension) for i, c in enumerate(mesh.m_VertexData.m_Channels) if c.dimension}
    if fmts.get(0, (0, 3))[0] != 0 or fmts.get(1, (0, 3))[0] != 0 or fmts.get(3, (2, 4))[0] != 2 or fmts.get(4, (0, 2))[0] != 0:
        raise SystemExit(f"{name}: unexpected vertex formats {fmts}")
    h = MeshHandler(mesh)
    h.process()
    V = h.m_VertexCount
    P = np.asarray(h.m_Vertices, np.float32).reshape(V, -1)[:, :3]
    N = np.asarray(h.m_Normals, np.float32).reshape(V, -1)[:, :3]
    C = np.rint(np.asarray(h.m_Colors, np.float64).reshape(V, -1)).astype(np.uint8)  # (UnityPy: 0–255)
    U = np.asarray(h.m_UV0, np.float32).reshape(V, -1)[:, :2]
    I = np.asarray(h.get_triangles()[0], np.int64).reshape(-1)
    starts = np.flatnonzero(np.r_[True, (C[1:] != C[:-1]).any(1)])
    k = int(starts[1]) if len(starts) > 1 else V
    G = V // k
    if G * k != V or len(I) % G:
        raise SystemExit(f"{name}: {V} vertices aren't sticks of {k}")
    Nn, Uu, Cc = N.reshape(G, k, 3), U.reshape(G, k, 2), C.reshape(G, k, 4)
    Ii = I.reshape(G, -1) - (np.arange(G) * k)[:, None]
    if not ((Nn == Nn[0]).all() and (Uu == Uu[0]).all() and (Ii == Ii[0]).all() and (Cc == Cc[:, :1]).all()):
        raise SystemExit(f"{name}: the sticks don't share one template")
    pivots = P.reshape(G, k, 3)[:, 0] - Nn[0, 0]
    err = float(np.abs((pivots[:, None] + Nn[0][None]).astype(np.float32) - P.reshape(G, k, 3)).max())
    with open(a.out / "penlight.bin", "wb") as f:
        f.write(pivots.astype("<f4").tobytes())
        f.write(Cc[:, 0].tobytes())

    # the penlight timeline's tracks, on the nodes with an Animator (the rest don't play): a binding's path is under the
    # track's GameObject (CRC32 of the GameObject path relative to it)
    animated = {nm for nm, _, comps in gos if "Animator" in comps}
    by_name = {nm: (path, comps) for nm, path, comps in gos}
    by_path = {path: (nm, comps) for nm, path, comps in gos}
    field_names = {cls: {M_ENABLED: "enabled"} for cls in CLASSES}
    for _, _, comps in gos:
        for cls in CLASSES:
            if cls in comps:
                field_names[cls].update(typetree_field_names(comps[cls].read_typetree()))
    notes: list[str] = []

    def resolve(track: str, b: dict, cls: str):
        if track not in by_name:
            return f"track {track!r}: no GameObject of that name (unbound)"
        if track not in animated:
            return f"track {track!r}: its GameObject has no Animator"
        base = by_name[track][0]
        under = {crc(p[len(base) + 1:] if base else p): v for p, v in by_path.items() if not base or p.startswith(base + "/")}
        under[0] = (track, by_name[track][1])
        if b["path"] not in under:
            return f"track {track!r}: path hash {b['path']} not in the prefab"
        target, comps = under[b["path"]]
        t = b["typeID"]
        if t == TRANSFORM and b["attribute"] in TRANSFORM_PROPS:
            return target, TRANSFORM_PROPS[b["attribute"]]
        if t == GAMEOBJECT and b["attribute"] == M_ISACTIVE:
            return target, "active"
        if t == RENDERER and b["attribute"] == M_ENABLED and "MeshRenderer" in comps:
            return target, "rendererEnabled"
        if t != BEHAVIOUR or cls not in CLASSES or cls not in comps:
            return f"typeID {t} {cls or ''} attribute {b['attribute']}"
        field = field_names[cls].get(b["attribute"])
        if field is None:
            return f"{cls}: field hash {b['attribute']}"
        return target, field

    tl = a.bundles / f"live_pv/timeline/{mv}/penlight"
    tracks = timeline_tracks(tl, resolve, notes, "penlight") if tl.exists() else []
    if not tl.exists():
        notes.append(f"no penlight timeline (live_pv/timeline/{mv}/penlight not fetched)")
    out = {
        "format": FORMAT, "mv": mv, "penlightId": pid, "node": root_name,
        # (the prefab's own switches where they're off: all on in the 21 penlights of 2026-12-25)
        **({"active": False} if not prefab.read().m_IsActive else {}),
        **({"rendererEnabled": False} if not root["MeshRenderer"].read_typetree().get("m_Enabled", 1) else {}),
        # the root's own transform under the MV's root, glTF axes (0368's sits 0.19 m down)
        "transform": {"position": [r6(-lp["x"]), r6(lp["y"]), r6(lp["z"])], "rotation": [r6(lr["x"]), r6(-lr["y"]), r6(-lr["z"]), r6(lr["w"])],
                      "scale": [r6(ls["x"]), r6(ls["y"]), r6(ls["z"])]},
        "parameter": fields(param), "colors": colors, "animationKeys": anims, "animated": sorted(animated),
        "material": material, "renderQueue": mat.get("m_CustomRenderQueue", -1),
        "sticks": G, "template": {"offsets": [r6(x) for x in Nn[0].reshape(-1)], "uvs": [r6(x) for x in Uu[0].reshape(-1)],
                                  "indices": [int(i) for i in Ii[0]]},
        "bounds": {"min": [r6(x) for x in P.min(0)], "max": [r6(x) for x in P.max(0)]},
        "tracks": tracks,
        "report": {"sticks": G, "verticesPerStick": k, "rebuildError": err, "tracks": len(tracks), "notes": notes},
    }
    (a.out / "penlight.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(json.dumps({"mv": mv, **out["report"]}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
