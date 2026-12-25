#!/usr/bin/env python3
"""The collision meshes for Unity, one per place: Local/collision_NN.bin (git-ignored: game geometry).

The places' meshes come out of the game's bundles unreadable to scripts (91 of stage 38's, 2026-12-22: Unity keeps them
on the GPU only, and the scenes have no colliders), so each collision mesh comes from our own export of the same scene,
public/assets/live/stage/3d_stage_NN.glb (export_live_stage.py): stage 38, the campus, and the members' With×MEETS rooms
(make_manifest.py ROOMS), the music halls' versions and the With×MEETS club rooms (EXTRA_STAGES). The two halls
(school, dorm) use the story's prop exports in 3d/ppadv, and so do the story's sets (STORY_SETS,
public/assets/3d/ppadv/<id>/<id>.glb, without the objects their prefab has inactive). Each is cut down as the browser's
floor is (src/campus/ground.ts):
every mesh but the moving lights, beams, effects, the sky's effect set, the crowd, the far base plane under everything
(Ground_outfield_base), additive materials and those Unity draws see-through (_Surface 1 or _ZWrite 0). Inactive
objects aren't in the export.

Format (little-endian): uint32 vertex count, uint32 index count, float32 xyz per vertex (glTF space: Unity mirrors x
and turns the triangles round), uint32 per index.

Usage: uv run --with numpy --with brotli python -I tools/make_collision.py [NN ...]
(no ids: every place)
"""
from __future__ import annotations

import gzip
import json
import os
import re
import struct
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
LOCAL = HERE.parent / "Local"
# our stage exports in the asset store: HASU_ASSET_STORE, else the hasu-web-reader checkout's (HASU_WEB_READER)
STORE = Path(os.environ.get("HASU_ASSET_STORE", Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader")) / "public" / "assets"))
STAGES = STORE / "live" / "stage"
PPADV = STORE / "3d" / "ppadv"
HALLS = {"school": "ppadv148_schoolhouse_hallway2f", "dorm": "ppadv190_corridor_dorm"}
# the places, as make_manifest.py lists them: the campus, the members' rooms, the two halls, the music halls' versions
# and the With×MEETS club rooms, the story sets (CampusPlaces.cs)
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
from make_manifest import EXTRA_STAGES, ROOMS, STORY_SETS  # noqa: E402

PLACES = ["38", *ROOMS, *HALLS, *EXTRA_STAGES, *STORY_SETS]
SKIP = re.compile(r"fixture|movingspot|beam|effect|skyeffect|flare|laser|outfield_base|audience|mob_", re.I)
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def write(stage: str):
    is_story = stage.startswith("ppadv")
    prop = HALLS.get(stage, stage if is_story else None)
    src = PPADV / prop / f"{prop}.glb" if prop else STAGES / f"3d_stage_{stage}.glb"
    if not src.exists():
        print(f"WARNING: {stage}: {src} not found in local store, skipping", file=sys.stderr)
        return
    out = LOCAL / f"collision_{stage}.bin"
    b = src.read_bytes()
    if b[:2] == b"\x1f\x8b":
        b = gzip.decompress(b)
    if b[:4] != b"glTF":
        import brotli  # noqa: PLC0415 (the store keeps GLBs Brotli-encoded since #196)
        b = brotli.decompress(b)
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + n])
    off = 20 + n
    blen = struct.unpack("<I", b[off:off + 4])[0]
    binc = b[off + 8: off + 8 + blen]

    def acc(i):
        a = j["accessors"][i]
        bv = j["bufferViews"][a["bufferView"]]
        k, dt = NC[a["type"]], np.dtype(CT[a["componentType"]])
        o = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        st = bv.get("byteStride") or dt.itemsize * k
        raw = np.frombuffer(binc, np.uint8, st * (a["count"] - 1) + dt.itemsize * k, o)
        rows = np.lib.stride_tricks.as_strided(raw, (a["count"], dt.itemsize * k), (st, 1))
        return np.ascontiguousarray(rows).view(dt).reshape(a["count"], k)

    def local(nd):
        if "matrix" in nd:
            return np.array(nd["matrix"], dtype=np.float64).reshape(4, 4).T
        t = nd.get("translation", [0, 0, 0])
        x, y, z, w = nd.get("rotation", [0, 0, 0, 1])
        s = nd.get("scale", [1, 1, 1])
        r = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                      [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                      [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        m = np.eye(4)
        m[:3, :3] = r * np.array(s)
        m[:3, 3] = t
        return m

    def solid(mat_index):
        if mat_index is None:
            return True
        m = j["materials"][mat_index]
        ex = m.get("extras") or {}
        f = (ex.get("unity") or {}).get("floats") or {}
        return not ex.get("additive") and f.get("_Surface", 0) != 1 and f.get("_ZWrite", 1) != 0

    verts, idx, used, left = [], [], 0, 0
    base = 0

    def walk(i, parent, path, is_root=False):
        nonlocal base, used, left
        nd = j["nodes"][i]
        extras = nd.get("extras") or {}
        if is_story and not is_root and extras.get("active") is False:
            return
        # a story set's root goes at the origin in Unity, scaled there as the story scales it (CampusPlaces.SpawnStorySet)
        m = parent if (is_story and is_root) else (parent @ local(nd))
        p = f"{path}/{nd.get('name', '')}"
        if "mesh" in nd and not nd.get("skin") and not SKIP.search(p):
            for pr in j["meshes"][nd["mesh"]]["primitives"]:
                if pr.get("mode", 4) != 4 or not solid(pr.get("material")):
                    left += 1
                    continue
                pos = acc(pr["attributes"]["POSITION"]).astype(np.float64)
                w = (np.c_[pos, np.ones(len(pos))] @ m.T)[:, :3]
                ind = acc(pr["indices"]).reshape(-1).astype(np.uint32) if "indices" in pr else np.arange(len(pos), dtype=np.uint32)
                verts.append(w.astype(np.float32))
                idx.append(ind + base)
                base += len(pos)
                used += 1
        for c in nd.get("children", []):
            walk(c, m, p, is_root=False)

    for root in j["scenes"][j.get("scene", 0)]["nodes"]:
        walk(root, np.eye(4), "", is_root=True)
    if not verts:
        print(f"WARNING: {stage}: no solid primitives found, skipping", file=sys.stderr)
        return
    v = np.concatenate(verts)
    ix = np.concatenate(idx)
    LOCAL.mkdir(exist_ok=True)
    with out.open("wb") as f:
        f.write(struct.pack("<II", len(v), len(ix)))
        f.write(v.astype("<f4").tobytes())
        f.write(ix.astype("<u4").tobytes())
    print(f"{out}: {used} primitives ({left} left out), {len(v)} vertices, {len(ix) // 3} triangles, {out.stat().st_size / 1e6:.1f} MB")


def main():
    for stage in sys.argv[1:] or [*PLACES, *HALLS]:
        write(stage)


if __name__ == "__main__":
    main()
