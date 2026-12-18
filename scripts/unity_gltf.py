"""Helpers the live exporters share (stage, timed props, DMX, audience, screens, probes): loading a
prefab's bundle closure, Unity transform math and a pygltflib GLB writer.

Conversion (Unity left-handed -> glTF right-handed, the project convention): positions, normals and
morph deltas (-x, y, z); rotations (x, -y, -z, w); scale unchanged; triangle winding flipped; UV
v' = 1 - v; bind poses M' = S M S with S = diag(-1, 1, 1), stored column-major.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import pygltflib as G  # noqa: E402
import UnityPy  # noqa: E402

import unity_assets as UA  # noqa: E402

FLOAT, UBYTE, USHORT, UINT = 5126, 5121, 5123, 5125
S = np.diag([-1.0, 1.0, 1.0, 1.0])


# ---------------------------------------------------------------------------
# Loading
# ---------------------------------------------------------------------------
def load_closure(index: UA.BundleIndex, container: str):
    """Prefab bundle + every bundle reachable through deps, in one Environment.
    -> (env, the prefab bundle's objects, bundles loaded, missing dependency CABs)."""
    rec = index.by_container.get(container)
    if rec is None:
        raise KeyError(f"{container} not in {index.path}")
    seen, stack, missing = {}, [rec], set()
    while stack:
        r = stack.pop()
        if r["file"] in seen:
            continue
        seen[r["file"]] = r
        for d in r.get("deps", []):
            dr = index.by_cab.get(d.split(".")[0])
            if dr is None:
                missing.add(d)
            elif dr["file"] not in seen:
                stack.append(dr)
    env = UnityPy.Environment()
    for f in seen:
        p = (index.base / f).resolve()
        data = p.read_bytes()
        if data[2:9] == b"UnityFS":  # iOS bundles carry a 2-byte AB 00 prefix
            data = data[2:]
        env.load_file(data, name=p.name)
    cabs = {c.split(".")[0] for c in rec["cabs"]}
    prefab = [o for o in env.objects if o.assets_file.name.split(".")[0] in cabs]
    missing.discard("unity default resources")
    return env, prefab, len(seen), sorted(missing)


def ref_key(obj) -> tuple:
    return (obj.assets_file.name, obj.path_id)


def try_deref(pptr):
    try:
        if pptr is None or not pptr.m_PathID:
            return None
        return pptr.deref()
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Math
# ---------------------------------------------------------------------------
def quat_to_mat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def trs_mat(t, r, s):
    m = np.eye(4)
    m[:3, :3] = quat_to_mat(r) * s
    m[:3, 3] = t
    return m


def decompose(m):
    t = m[:3, 3].copy()
    s = np.linalg.norm(m[:3, :3], axis=0)
    r = UA.mat_to_quat(m[:3, :3] / s)
    return t, r, s


def unity_matrix(m4) -> np.ndarray:
    return np.array([[getattr(m4, f"e{r}{c}") for c in range(4)] for r in range(4)], dtype=np.float64)


# ---------------------------------------------------------------------------
# glTF assembly (pygltflib)
# ---------------------------------------------------------------------------
class Gltf:
    def __init__(self, generator: str = "hasu-web-reader (UnityPy)"):
        self.g = G.GLTF2(asset=G.Asset(version="2.0", generator=generator))
        self.blob = bytearray()

    def view(self, data: bytes, target: int | None = None) -> int:
        while len(self.blob) % 4:
            self.blob.append(0)
        self.g.bufferViews.append(G.BufferView(buffer=0, byteOffset=len(self.blob), byteLength=len(data), target=target))
        self.blob += data
        return len(self.g.bufferViews) - 1

    def accessor(self, arr: np.ndarray, ctype: int, kind: str, target: int | None = None, minmax=False,
                 normalized=None) -> int:
        dt = {FLOAT: np.float32, UBYTE: np.uint8, USHORT: np.uint16, UINT: np.uint32}[ctype]
        arr = np.ascontiguousarray(arr, dtype=dt)
        acc = G.Accessor(bufferView=self.view(arr.tobytes(), target), componentType=ctype, count=int(arr.shape[0]),
                         type=kind, normalized=normalized)
        if minmax:
            flat = arr.reshape(arr.shape[0], -1)
            acc.min = [float(x) for x in flat.min(axis=0)]
            acc.max = [float(x) for x in flat.max(axis=0)]
        self.g.accessors.append(acc)
        return len(self.g.accessors) - 1

    def save(self, path: Path):
        while len(self.blob) % 4:
            self.blob.append(0)
        self.g.buffers = [G.Buffer(byteLength=len(self.blob))]
        self.g.set_binary_blob(bytes(self.blob))
        self.g.save_binary(str(path))
