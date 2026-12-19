#!/usr/bin/env python3
"""Split a costume's ASTC GLB into a first download without its textures' top mip level, and that level (#196).

    uv run scripts/export_astc_split.py <costume ids ...> --src <dir> [--out <dir>]

<src>/<id>/<id>_astc.glb (export_astc.py) -> <out>/<id>/<id>_astc_lo.glb and <id>_astc_mip0.glb. The lo GLB is the
same file with every multi-level KTX2 starting at level 1 (half the width and height), marked
scenes[0].extras.deferredMip0 = { uri: "<id>_astc_mip0.glb" }. The mip0 GLB is only a container (no scene): one buffer
view per split texture holding its level-0 blocks as stored in the game's data (nothing decoded or re-encoded), listed
in extras.mip0 = [{ image, bufferView, width, height }], image being the lo GLB's image index. A GLB rather than a bare
file so it has the glTF magic, which the bucket's encoding tools key on (glb_brotli.py, vite.config.ts). A viewer
draws the lo GLB first and puts level 0 back when the mip0 GLB arrives (src/engine/deferredMip0.ts), which ends with
the same textures as <id>_astc.glb. export_astc.py writes both after each <id>_astc.glb.

Level 0 is about half of an ASTC costume's download (46–50% under gzip or Brotli, six costumes, 2026-12-18;
docs/choreo-viewer-performance.md, "Smaller, faster assets"). Single-level textures stay as they are. The KTX2 files are
split with the ktx-parse that three.js ships (scripts/ktx2_split.mjs), the GLB written with pygltflib.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import pygltflib as G

HERE = Path(__file__).resolve().parent


def split(cid: str, src: Path, out: Path) -> dict:
    g = G.GLTF2().load_binary(str(src / cid / f"{cid}_astc.glb"))
    blob = g.binary_blob()
    with tempfile.TemporaryDirectory(prefix=f"astc-split-{cid}-") as tmpdir:
        tmp = Path(tmpdir)
        jobs = []
        for i, img in enumerate(g.images):
            if img.mimeType != "image/ktx2":
                continue
            bv = g.bufferViews[img.bufferView]
            start = bv.byteOffset or 0
            (tmp / f"{i}.ktx2").write_bytes(blob[start:start + bv.byteLength])
            jobs.append({"image": i, "in": str(tmp / f"{i}.ktx2"), "lo": str(tmp / f"{i}.lo.ktx2"), "top": str(tmp / f"{i}.top")})
        (tmp / "jobs.json").write_text(json.dumps(jobs))
        subprocess.run(["node", str(HERE / "ktx2_split.mjs"), str(tmp / "jobs.json")], check=True)

        lo = {j["image"]: Path(j["lo"]).read_bytes() for j in jobs}
        mip0, entries, top_views = bytearray(), [], []
        for j in jobs:
            top = Path(j["top"])
            if not top.exists():
                continue  # a single level: kept whole in the lo GLB
            data = top.read_bytes()
            ktx = Path(j["in"]).read_bytes()
            width, height = int.from_bytes(ktx[20:24], "little"), int.from_bytes(ktx[24:28], "little")
            while len(mip0) % 16:
                mip0.append(0)
            entries.append({"image": j["image"], "bufferView": len(top_views), "width": width, "height": height})
            top_views.append(G.BufferView(buffer=0, byteOffset=len(mip0), byteLength=len(data)))
            mip0 += data

    # the same GLB with each split image swapped for its lower levels, every index unchanged (as export_astc.py)
    image_of_view = {img.bufferView: k for k, img in enumerate(g.images)}
    new, views = bytearray(), []
    for v, bv in enumerate(g.bufferViews):
        start = bv.byteOffset or 0
        data = blob[start:start + bv.byteLength]
        if image_of_view.get(v) in lo:
            data = lo[image_of_view[v]]
        while len(new) % 8:
            new.append(0)
        views.append(G.BufferView(buffer=0, byteOffset=len(new), byteLength=len(data), byteStride=bv.byteStride,
                                  target=bv.target, name=bv.name, extras=bv.extras, extensions=bv.extensions))
        new += data
    g.bufferViews = views
    g.buffers[0].byteLength = len(new)
    dest = out / cid
    dest.mkdir(parents=True, exist_ok=True)
    if not entries:  # nothing to defer: no split files (a stale pair would be preferred to the new _astc.glb)
        remove_split(dest, cid)
        return {"costume": cid, "lo": 0, "mip0": 0, "textures": 0}
    g.scenes[0].extras = {**(g.scenes[0].extras or {}), "deferredMip0": {"uri": f"{cid}_astc_mip0.glb"}}
    g.set_binary_blob(bytes(new))
    g.save_binary(str(dest / f"{cid}_astc_lo.glb"))
    top = G.GLTF2(asset=G.Asset(version="2.0", generator="hasu-web-reader export_astc_split.py"),
                  buffers=[G.Buffer(byteLength=len(mip0))], bufferViews=top_views, extras={"mip0": entries})
    top.set_binary_blob(bytes(mip0))
    top.save_binary(str(dest / f"{cid}_astc_mip0.glb"))
    return {"costume": cid, "lo": (dest / f"{cid}_astc_lo.glb").stat().st_size, "mip0": len(mip0), "textures": len(entries)}


def remove_split(dest: Path, cid: str) -> None:
    """Remove a costume's split files (the viewers prefer them to <id>_astc.glb)."""
    for name in (f"{cid}_astc_lo.glb", f"{cid}_astc_mip0.glb"):
        (dest / name).unlink(missing_ok=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="+")
    ap.add_argument("--src", type=Path, required=True)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    for cid in a.ids:
        r = split(cid, a.src, a.out or a.src)
        print(f"{cid}: lo {r['lo'] / 1e6:.2f} MB, mip 0 {r['mip0'] / 1e6:.2f} MB ({r['textures']} textures)")


if __name__ == "__main__":
    main()
