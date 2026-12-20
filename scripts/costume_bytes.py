#!/usr/bin/env python3
"""What a costume GLB's download is made of, and what lossless changes would save (#196).

    uv run scripts/costume_bytes.py <glb> [...] [--levers]
    uv run scripts/costume_bytes.py --sample 40 [--seed 196]   (random costumes from the local store)

For each GLB: its size raw, as gzip -9 (what `gcloud storage cp --gzip-local` stored and the browser downloaded until
#196) and as Brotli q11 with a 16 MB window (how GLBs are stored since: scripts/glb_brotli.py), then the same three per kind of bytes: textures (WebP or KTX2 ASTC), geometry
(positions, normals, tangents, UVs, indices), skin (joints, weights, inverse bind matrices), morph targets, the JSON
chunk. Each kind is compressed on its own, so the kinds don't add up to the whole file exactly.

--levers estimates, as gzip and as Brotli, what the file would lose without: the meshes the prefab has inactive or
disabled (every viewer hides them: StageCanvas, memberToon, gameToonMaterial), TEXCOORD_1 (the costume shaders feed
in_TEXCOORD1 zeros), and mip level 0 of every KTX2 texture (a first download without it, the top level fetched after).
Estimated by leaving those buffer views out of the compressed bytes, not by writing a new GLB.

--sample N compresses N random costumes' <id>.glb and <id>_astc.glb from the main checkout's public/assets (10
processes; about 2 minutes for 40 on an M-series Mac) and prints the averages.
"""

from __future__ import annotations

import argparse
import json
import random
import struct
import subprocess
import sys
import zlib
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import brotli

ROOT = Path(__file__).resolve().parent.parent


def gzip_len(b: bytes) -> int:
    return len(zlib.compress(b, 9))


def br_len(b: bytes) -> int:
    return len(brotli.compress(b, quality=11, lgwin=24))


def load(path: Path) -> tuple[bytes, dict, bytes]:
    d = path.read_bytes()
    n = struct.unpack_from("<I", d, 12)[0]
    j = json.loads(d[20 : 20 + n])
    off = 20 + n
    bl = struct.unpack_from("<I", d, off)[0]
    return d, j, d[off + 8 : off + 8 + bl]


def accessor_views(a: dict) -> set[int]:
    s = {a["bufferView"]} if "bufferView" in a else set()
    if "sparse" in a:
        s |= {a["sparse"]["indices"]["bufferView"], a["sparse"]["values"]["bufferView"]}
    return s


def view_kinds(j: dict) -> dict[int, str]:
    acc = j.get("accessors", [])
    kind: dict[int, str] = {}

    def tag(i: int, k: str) -> None:
        for v in accessor_views(acc[i]):
            kind.setdefault(v, k)

    for m in j.get("meshes", []):
        for p in m["primitives"]:
            if "indices" in p:
                tag(p["indices"], "geometry")
            for a, i in p["attributes"].items():
                tag(i, "skin" if a.startswith(("JOINTS", "WEIGHTS")) else "geometry")
            for t in p.get("targets", []):
                for i in t.values():
                    tag(i, "morph")
    for s in j.get("skins", []):
        if "inverseBindMatrices" in s:
            tag(s["inverseBindMatrices"], "skin")
    for im in j.get("images", []):
        if "bufferView" in im:
            kind.setdefault(im["bufferView"], "texture")
    return kind


def view_bytes(j: dict, b: bytes, vi: int) -> bytes:
    v = j["bufferViews"][vi]
    o = v.get("byteOffset", 0)
    return b[o : o + v["byteLength"]]


def mesh_views(j: dict, meshes: set[int]) -> set[int]:
    acc = j["accessors"]
    s: set[int] = set()
    for mi in meshes:
        for p in j["meshes"][mi]["primitives"]:
            ids = [*p["attributes"].values(), *([p["indices"]] if "indices" in p else [])]
            ids += [i for t in p.get("targets", []) for i in t.values()]
            for i in ids:
                s |= accessor_views(acc[i])
    return s


def hidden_meshes(j: dict) -> set[int]:
    """Meshes on nodes that are inactive or disabled, or under an inactive node (Unity's activeInHierarchy: the
    viewers set visible = false on the node, which hides its subtree)."""
    nodes = j.get("nodes", [])
    out: set[int] = set()

    def walk(i: int, parent_off: bool) -> None:
        ex = nodes[i].get("extras") or {}
        off = parent_off or ex.get("active") is False
        if "mesh" in nodes[i] and (off or ex.get("rendererEnabled") is False):
            out.add(nodes[i]["mesh"])
        for c in nodes[i].get("children", []):
            walk(c, off)

    children = {c for n in nodes for c in n.get("children", [])}
    for i in range(len(nodes)):
        if i not in children:
            walk(i, False)
    return out


def breakdown(path: Path, levers: bool) -> None:
    d, j, b = load(path)
    head = d[: len(d) - len(b)]
    whole_g, whole_b = gzip_len(d), br_len(d)
    print(f"{path.name}: raw {len(d) / 1e6:.2f} MB, gzip {whole_g / 1e6:.3f}, br {whole_b / 1e6:.3f}")
    kinds = view_kinds(j)
    chunks: dict[str, bytearray] = defaultdict(bytearray)
    for vi in range(len(j["bufferViews"])):
        chunks[kinds.get(vi, "other")] += view_bytes(j, b, vi)
    chunks["json"] = bytearray(head)
    for k, c in sorted(chunks.items(), key=lambda kv: -len(kv[1])):
        c = bytes(c)
        print(f"  {k:9s} raw {len(c) / 1e6:6.3f}  gzip {gzip_len(c) / 1e6:6.3f}  br {br_len(c) / 1e6:6.3f}")
    if not levers:
        return

    def without(skip: set[int] = frozenset(), cut: dict[int, bytes] | None = None) -> bytes:
        out = bytearray(head)
        for vi in range(len(j["bufferViews"])):
            if vi not in skip:
                out += (cut or {}).get(vi) or view_bytes(j, b, vi)
        return bytes(out)

    hidden = hidden_meshes(j)
    shown = {n["mesh"] for n in j["nodes"] if "mesh" in n} - hidden
    inactive = mesh_views(j, hidden) - mesh_views(j, shown)
    # TEXCOORD_1's views, unless something else reads them too (a shared accessor, interleaved vertices)
    uv1: set[int] = set()
    other: set[int] = set()
    for m in j["meshes"]:
        for p in m["primitives"]:
            for a, i in p["attributes"].items():
                (uv1 if a == "TEXCOORD_1" else other).update(accessor_views(j["accessors"][i]))
            for i in [*([p["indices"]] if "indices" in p else []), *(i for t in p.get("targets", []) for i in t.values())]:
                other |= accessor_views(j["accessors"][i])
    uv1 -= other
    mip0: dict[int, bytes] = {}
    for im in j.get("images", []):
        if "bufferView" not in im:
            continue
        seg = view_bytes(j, b, im["bufferView"])
        if seg[:12] == b"\xabKTX 20\xbb\r\n\x1a\n" and struct.unpack_from("<I", seg, 40)[0] > 1:
            lo, ln, _ = struct.unpack_from("<QQQ", seg, 80)  # level index entry 0
            mip0[im["bufferView"]] = seg[:lo] + seg[lo + ln :]
    # the baseline goes through without() too, so padding between views isn't counted as a saving
    base = without()
    base_g, base_b = gzip_len(base), br_len(base)
    names = sorted(j["meshes"][m].get("name", f"#{m}") for m in hidden)
    trials = [
        (f"inactive meshes {names}", dict(skip=inactive)),
        ("TEXCOORD_1", dict(skip=uv1)),
        ("both", dict(skip=inactive | uv1)),
    ]
    if mip0:
        trials.append(("KTX2 mip 0 (deferred)", dict(cut=mip0)))
    for name, kw in trials:
        x = without(**kw)
        g, r = base_g - gzip_len(x), base_b - br_len(x)
        print(f"  without {name}: gzip -{g / 1e6:.3f} ({100 * g / base_g:.1f}%), br -{r / 1e6:.3f} ({100 * r / base_b:.1f}%)")


def sizes(p: str) -> tuple[str, int, int, int]:
    d = Path(p).read_bytes()
    return p, len(d), gzip_len(d), br_len(d)


def main_checkout() -> Path:
    """The main checkout (a worktree has no public/assets/ of its own); as fetch_archive_video.py."""
    try:
        common = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, check=True).stdout.strip()
        return Path(common).parent
    except (OSError, subprocess.CalledProcessError):
        return ROOT


def sample(n: int, seed: int) -> None:
    store = main_checkout() / "public/assets/3d/costume"
    # only costumes with both files, so the two averages are over the same costumes
    ids = sorted(
        x.name for x in store.iterdir()
        if (x / f"{x.name}.glb").exists() and (x / f"{x.name}_astc.glb").exists()
    )
    if not ids:
        sys.exit(f"no costume with both <id>.glb and <id>_astc.glb in {store}")
    if n > len(ids):
        print(f"--sample {n}: only {len(ids)} costumes with both files, taking all", file=sys.stderr)
        n = len(ids)
    random.seed(seed)
    files = [str(store / i / f"{i}{suf}") for i in random.sample(ids, n) for suf in (".glb", "_astc.glb")]
    print(f"{n} costumes from {store}")
    with ProcessPoolExecutor(10) as ex:
        res = list(ex.map(sizes, files))
    for label, astc in (("<id>_astc.glb", True), ("<id>.glb", False)):
        r = [x for x in res if x[0].endswith("_astc.glb") == astc]
        g, br = sum(x[2] for x in r), sum(x[3] for x in r)
        ratios = sorted(x[3] / x[2] for x in r)
        print(
            f"{label}: {len(r)} files, gzip {g / 1e6 / len(r):.2f} MB, br {br / 1e6 / len(r):.2f} MB on average: "
            f"{100 * (1 - br / g):.1f}% less ({100 * (1 - ratios[-1]):.0f}–{100 * (1 - ratios[0]):.0f}% per file)"
        )


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("glb", nargs="*", type=Path)
    ap.add_argument("--levers", action="store_true")
    ap.add_argument("--sample", type=int)
    ap.add_argument("--seed", type=int, default=196)
    a = ap.parse_args()
    if a.sample:
        sample(a.sample, a.seed)
    for p in a.glb:
        breakdown(p, a.levers)
    if not a.sample and not a.glb:
        sys.exit("give GLBs or --sample N")


if __name__ == "__main__":
    main()
