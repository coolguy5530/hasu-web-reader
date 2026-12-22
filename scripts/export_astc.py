#!/usr/bin/env python3
"""Write an ASTC version of exported costumes: the game's own compressed textures, passed through.

The costume textures in the iOS bundles are ASTC 6x6 (Unity TextureFormat 50) with full mip chains:
about 2.5 MB of GPU memory for a 2048 px texture and ~22 MB for a whole costume, where the PNG/WebP
in <id>.glb decode to RGBA, ~22 MB per 2048 px texture and 100-200 MB per costume, which is what runs
iPhones out of memory in the choreo viewer. For each costume this writes <id>/<id>_astc.glb next to
<id>.glb: the same file with every image replaced by a KTX2 of the Texture2D's raw data (no decoding,
no re-encoding), which three's KTX2Loader uploads as is where the GPU has ASTC (iPhone, Android,
Apple Silicon Macs). Elsewhere the readers keep loading <id>.glb. Written for every costume
(3d/costume/, which both viewers load): export_costume.py calls convert() after writing a costume's GLB
(skip with --no-astc).

- Each glTF image is matched to the Texture2D of the same name and size in the costume's bundle
  closure (unity_gltf.load_closure). --check decodes the ASTC data and compares it with the
  image in <id>.glb (identical for PNG, within WebP's loss for colour maps).
- Rows stay bottom-up, as Unity stores them (ASTC blocks can't be flipped without re-encoding). The
  GLB is marked scenes[0].extras.textureRows = "unity", and the viewer then compiles the game shaders
  with UNITY_TEXTURE_ROWS (fetch at the Unity UV instead of flipping v back for a top-down image).
- Textures use KHR_texture_basisu, which three's GLTFLoader routes to KTX2Loader; strictly that
  extension is for Basis payloads, but KTX2Loader reads any KTX2 it has a format for (ASTC 6x6, RGBA8).
- A texture in a format KTX2Loader can't take raw (two story costumes, 3003102201 and 3003103202, have
  ASTC 10x10 colour maps) is decoded, flipped to the same bottom-up rows and stored as lossless WebP:
  RGBA on the GPU like <id>.glb, but a small download (raw RGBA8 in a KTX2 made those files ~67 MB).
- Single-level textures get a sampler without mipmap filtering (a mip filter on one level samples black).
- Story props (3d/ppadv/<id>/<id>.glb, the same layout; their textures are ASTC 6x6 too) get one where the story reader
  draws every material's shader with Unity's rows (gamePropMaterial.ts, roomBgMaterial.ts: why_not_astc); the four sets
  with the venues' lightbake shaders keep their plain GLB. 2026-12-21: ppadv139_courtyard's 22 textures, 425 MB as RGBA,
  are 47.5 MB as ASTC (the character viewer's 2026-12-21 out-of-memory crash on the beta, its rooms being story sets).

Usage (main checkout's uv environment):
  uv run --with pygltflib python -I scripts/export_astc.py <costume or prop ids ...> --src <dir> [--out <dir>] [--check]
  uv run --with pygltflib python -I scripts/export_astc.py --all --src <dir>

<dir> holds <id>/<id>.glb as in the bucket's 3d/costume/ or 3d/ppadv/ (the local store has them; downloaded with
`gcloud storage cp -r`, run `uv run scripts/glb_brotli.py decode` on them: the bucket stores GLBs Brotli-encoded).
The dump is untrusted input: always run with `python -I`.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pygltflib as G  # noqa: E402

import export_astc_split  # noqa: E402

ASTC_6x6 = 50  # Unity TextureFormat
LINEAR_MIPMAP_LINEAR, LINEAR = 9987, 9729
# the venues' lightbake shaders (gamePropMaterial.ts LIGHTBAKE_SHADER), which the story reader draws with the live
# viewer's port (stageLighting.ts), which has no bottom-up rows
LIGHTBAKE_SHADER = re.compile(r"(^|/)(RS_LightBake_|RS_LightMap_Unlit|RS_FlowerSeal)")


class NotForAstc(Exception):
    """A prop the readers can't draw with Unity's rows: it keeps its plain GLB."""


def why_not_astc(g: G.GLTF2) -> str | None:
    """Why the story reader can't draw this prop GLB with bottom-up rows (None: it can draw every material so)."""
    for m in g.materials:
        unity = (m.extras or {}).get("unity")
        if not unity:
            # (the reader's guessed materials for GLBs not exported from the raw data don't flip rows)
            return f"material {m.name} isn't a raw-data export"
        shader = unity.get("shader") or ""
        if LIGHTBAKE_SHADER.search(shader):
            return f"{shader} has no bottom-up rows in the reader"
    return None


def astc_levels(data: bytes, width: int, height: int, mips: int) -> list[bytes]:
    """Split Unity's concatenated mip chain (level 0 first, 16-byte 6x6 blocks, no padding)."""
    out, o = [], 0
    for i in range(mips):
        w, h = max(1, width >> i), max(1, height >> i)
        n = math.ceil(w / 6) * math.ceil(h / 6) * 16
        out.append(data[o:o + n])
        o += n
    if o != len(data):
        raise ValueError(f"mip chain is {o} bytes, the texture has {len(data)}")
    return out


def bottom_up_webp(img: Image.Image) -> bytes:
    """Decoded texture -> lossless WebP with Unity's bottom-up rows (like the ASTC data), colour kept under alpha 0."""
    buf = io.BytesIO()
    img.convert("RGBA").transpose(Image.FLIP_TOP_BOTTOM).save(buf, "WEBP", lossless=True, exact=True, method=4)
    return buf.getvalue()


def image_bytes(g: G.GLTF2, blob: bytes, img: G.Image) -> bytes:
    bv = g.bufferViews[img.bufferView]
    start = bv.byteOffset or 0
    return blob[start:start + bv.byteLength]


def convert(cid: str, index, src: Path, out: Path, check: bool, env=None) -> dict:
    """<src>/<cid>/<cid>.glb -> <out>/<cid>/<cid>_astc.glb. env: the costume's bundle closure if the
    caller has it loaded already (the exporters), else it's loaded from index."""
    glb_path = src / cid / f"{cid}.glb"
    g = G.GLTF2().load_binary(str(glb_path))
    if cid.startswith("ppadv") and (why := why_not_astc(g)):
        raise NotForAstc(why)
    blob = g.binary_blob()
    missing: set = set()
    if env is None:
        import unity_gltf as E  # noqa: PLC0415  (only standalone)
        env, _prefab, _n, missing = E.load_closure(index, cid)
    by_name: dict[str, list] = {}
    for o in env.objects:
        if o.type.name == "Texture2D":
            t = o.read()
            by_name.setdefault(t.m_Name, []).append(t)

    with tempfile.TemporaryDirectory(prefix=f"astc-{cid}-") as tmpdir:
        return _convert(cid, g, blob, by_name, Path(tmpdir), out, check, glb_path, missing)


def _convert(cid, g, blob, by_name, tmp: Path, out: Path, check: bool, glb_path: Path, missing) -> dict:
    jobs, report = [], []
    webp: dict[int, bytes] = {}  # image index -> fallback WebP (formats KTX2Loader can't take raw)
    for i, img in enumerate(g.images):
        glb_img = Image.open(io.BytesIO(image_bytes(g, blob, img)))
        cands = [t for t in by_name.get(img.name, []) if (t.m_Width, t.m_Height) == glb_img.size]
        if not cands:
            raise RuntimeError(f"no Texture2D {img.name} {glb_img.size} in the bundles")
        # the same texture can sit in several bundles of the closure: pick by content if they differ
        tex = cands[0]
        if len({bytes(t.get_image_data()) for t in cands}) > 1:
            ref = np.asarray(glb_img.convert("RGBA"), dtype=np.int16)
            tex = min(cands, key=lambda t: np.abs(np.asarray(t.image.convert("RGBA"), dtype=np.int16) - ref).mean())
        w, h = tex.m_Width, tex.m_Height
        if int(tex.m_TextureFormat) == ASTC_6x6:
            levels = astc_levels(bytes(tex.get_image_data()), w, h, max(1, tex.m_MipCount))
            paths = []
            for k, data in enumerate(levels):
                p = tmp / f"{i}_{k}.bin"
                p.write_bytes(data)
                paths.append(str(p))
            jobs.append({"image": i, "out": str(tmp / f"{i}.ktx2"), "format": "astc6x6", "width": w, "height": h,
                         "levels": paths, "orientation": "ru"})
            row = {"format": "astc6x6", "levels": len(levels), "gpu": sum(len(d) for d in levels)}
        else:
            webp[i] = bottom_up_webp(tex.image)
            row = {"format": f"webp (Unity format {int(tex.m_TextureFormat)})", "levels": 1, "gpu": w * h * 4 * 4 // 3}
        row.update({"name": img.name, "size": f"{w}x{h}", "was": img.mimeType})
        if check:
            # UnityPy decodes and flips to top-down, as export_costume.py wrote the image
            a = np.asarray(tex.image.convert("RGBA"), dtype=np.int16)
            b = np.asarray(glb_img.convert("RGBA"), dtype=np.int16)
            row["diff"] = round(float(np.abs(a - b).mean()), 3)
        report.append(row)

    if jobs:
        jobs_file = tmp / "jobs.json"
        jobs_file.write_text(json.dumps(jobs))
        subprocess.run(["node", str(HERE / "ktx2_write.mjs"), str(jobs_file)], check=True)

    # the same GLB with each image swapped for its KTX2 (or fallback WebP), every index unchanged
    ktx2 = {j["image"]: j for j in jobs}
    new, views = bytearray(), []
    image_of_view = {img.bufferView: k for k, img in enumerate(g.images)}
    for v, bv in enumerate(g.bufferViews):
        start = bv.byteOffset or 0
        data = blob[start:start + bv.byteLength]
        if v in image_of_view:
            k = image_of_view[v]
            data = webp[k] if k in webp else Path(ktx2[k]["out"]).read_bytes()
        while len(new) % 8:
            new.append(0)
        views.append(G.BufferView(buffer=0, byteOffset=len(new), byteLength=len(data), byteStride=bv.byteStride,
                                  target=bv.target, name=bv.name, extras=bv.extras, extensions=bv.extensions))
        new += data
    g.bufferViews = views
    g.buffers[0].byteLength = len(new)
    for k, img in enumerate(g.images):
        img.mimeType = "image/webp" if k in webp else "image/ktx2"
    single = {k for k, j in ktx2.items() if len(j["levels"]) == 1}
    no_mip: dict[int, int] = {}
    for t in g.textures:
        source = t.source if t.source is not None else (t.extensions or {}).get("EXT_texture_webp", {}).get("source")
        t.source = None
        t.extensions = {"EXT_texture_webp" if source in webp else "KHR_texture_basisu": {"source": source}}
        if source in single:
            s = g.samplers[t.sampler] if t.sampler is not None else G.Sampler(magFilter=LINEAR, minFilter=LINEAR_MIPMAP_LINEAR)
            key = t.sampler if t.sampler is not None else -1
            if key not in no_mip:
                g.samplers.append(G.Sampler(magFilter=s.magFilter, minFilter=LINEAR, wrapS=s.wrapS, wrapT=s.wrapT))
                no_mip[key] = len(g.samplers) - 1
            t.sampler = no_mip[key]
    exts = ["KHR_texture_basisu"] + (["EXT_texture_webp"] if webp else [])
    keep = lambda names: [e for e in (names or []) if e not in ("KHR_texture_basisu", "EXT_texture_webp")]  # noqa: E731
    g.extensionsUsed = keep(g.extensionsUsed) + exts
    g.extensionsRequired = keep(g.extensionsRequired) + exts
    g.scenes[0].extras = {**(g.scenes[0].extras or {}), "textureRows": "unity"}
    g.set_binary_blob(bytes(new))
    dest = out / cid / f"{cid}_astc.glb"
    dest.parent.mkdir(parents=True, exist_ok=True)
    # the old split goes first: if splitting the new file fails, the viewers mustn't load the old model from it
    export_astc_split.remove_split(dest.parent, cid)
    g.save_binary(str(dest))
    # and its split: a first download without the textures' top mip level, and that level (#196). Without it the viewers
    # load the whole _astc.glb, so a failed split leaves that and no split files.
    try:
        split = export_astc_split.split(cid, out, out)
    except Exception as ex:  # noqa: BLE001
        export_astc_split.remove_split(dest.parent, cid)
        print(f"  {cid}_astc_lo.glb / _astc_mip0.glb / _astc_lo256.glb / _astc_top256.glb FAILED: {ex} (the viewers load {dest.name} instead)")
        split = None
    rgba = sum(int(r["size"].split("x")[0]) * int(r["size"].split("x")[1]) * 4 * 4 // 3 for r in report)
    return {"costume": cid, "out": str(dest), "bytes": dest.stat().st_size, "was_bytes": glb_path.stat().st_size,
            "gpu": sum(r["gpu"] for r in report), "rgba": rgba, "textures": report, "missing": sorted(missing),
            "split": split}


def after_export(cid: str, index, out: Path, env, skip: bool = False) -> None:
    """For the costume exporters, after they write <out>/<cid>/<cid>.glb: write its _astc.glb (and its splits,
    _astc_lo.glb + _astc_mip0.glb and the slow-link _astc_lo256.glb + _astc_top256.glb). If that's skipped (--no-astc) or fails, remove the older ones instead: the
    readers prefer them, so they would keep the previous model on ASTC devices."""
    stale = out / cid / f"{cid}_astc.glb"
    if not skip:
        try:
            r = convert(cid, index, out, out, False, env)
            print(f"  {stale.name}: {len(r['textures'])} textures, GPU {r['gpu'] / 1e6:.1f} MB (RGBA {r['rgba'] / 1e6:.0f} MB)")
            return
        except NotForAstc as ex:
            print(f"  no {stale.name}: {ex}")
        except Exception as ex:  # noqa: BLE001  (the .glb is written; report and go on)
            print(f"  {stale.name} FAILED: {ex} (it needs node and this checkout's node_modules: npm install)")
    old = [stale] if stale.exists() else []
    stale.unlink(missing_ok=True)
    old += export_astc_split.remove_split(out / cid, cid)
    if old:
        names = ", ".join(p.name for p in old)
        print(f"  removed the old {names}; delete them from the bucket too, or ASTC devices keep the old model")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("costumes", nargs="*")
    ap.add_argument("--all", action="store_true", help="every <id>/<id>.glb under --src")
    ap.add_argument("--src", required=True, type=Path, help="directory with <id>/<id>.glb")
    ap.add_argument("--out", type=Path, help="where <id>/<id>_astc.glb goes (default: --src)")
    ap.add_argument("--index", default=str(HERE.parent / ".inspect-tmp" / "ios_index.jsonl"))
    ap.add_argument("--check", action="store_true", help="compare each decoded texture with the image in <id>.glb")
    args = ap.parse_args()
    ids = args.costumes or sorted(p.name for p in args.src.iterdir() if (p / f"{p.name}.glb").exists()) if args.all else args.costumes
    if not ids:
        ap.error("give costume ids or --all")
    import unity_assets as UA  # noqa: PLC0415
    index = UA.BundleIndex(args.index)
    failed = 0
    for cid in ids:
        try:
            r = convert(cid, index, args.src, args.out or args.src, args.check)
        except NotForAstc as ex:
            # an older ASTC version would still be preferred by the readers
            out = (args.out or args.src) / cid
            old = [p for p in [out / f"{cid}_astc.glb"] if p.exists()] + export_astc_split.remove_split(out, cid)
            (out / f"{cid}_astc.glb").unlink(missing_ok=True)
            print(f"{cid}: left out, {ex}" + (f"; removed {', '.join(p.name for p in old)}" if old else ""))
            continue
        except Exception as ex:  # noqa: BLE001  (report and go on with the rest)
            print(f"{cid}: FAILED {ex}")
            failed += 1
            continue
        kinds = sorted({t["format"] for t in r["textures"]})
        line = (f"{cid}: {len(r['textures'])} textures ({', '.join(kinds)}), GPU {r['gpu'] / 1e6:.1f} MB "
                f"(RGBA {r['rgba'] / 1e6:.0f} MB), file {r['was_bytes'] / 1e6:.1f} -> {r['bytes'] / 1e6:.1f} MB")
        if args.check:
            worst = max(r["textures"], key=lambda t: t["diff"])
            line += f", worst diff vs <id>.glb {worst['diff']} ({worst['name']}, {worst['was']})"
        print(line)
        if r["missing"]:
            print(f"  missing dependency bundles: {r['missing']}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
