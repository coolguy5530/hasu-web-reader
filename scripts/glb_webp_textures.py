# /// script
# requires-python = ">=3.11"
# dependencies = ["pygltflib", "pillow", "numpy", "brotli"]  # (brotli: glb_brotli.decode_glb)
# ///
"""A venue GLB's PNG textures as lossless WebP (EXT_texture_webp), the same pixels in a smaller file.

    uv run scripts/glb_webp_textures.py <in.glb> <out.glb> [...more pairs]

The venues (export_live_stage.py) embed their textures as PNG: 826 in 35 venues, all 8-bit RGBA without colour or gamma
chunks, about 60% of each GLB (stage 39: 19.4 of 32.9 MB), and PNG barely compresses further in transit. Lossless WebP
(Pillow, method 6, `exact`, so the colour under transparent pixels is kept too) stores the same pixels 36% smaller
(stage 39, 2026-12-21). The props and items already embed WebP this way (export_costume.py), and three's GLTFLoader reads it.

Each converted texture is decoded again and compared with the PNG, pixel for pixel (RGBA), before it's kept; a texture
WebP doesn't make smaller stays PNG, and so does one that isn't a plain 8-bit PNG (16-bit, or with gAMA/iCCP/sRGB/cHRM, which
a browser would colour-manage). Every other buffer view comes through byte for byte, and image indices don't move (the
reflection probes' faces load images by index: LiveStage.ts). A texture whose image became WebP names it under
`extensions.EXT_texture_webp.source`, as the props do, and the extension is required (no PNG fallback). Input may be stored Brotli- or gzip-encoded (the bucket's encodings);
the output is a plain GLB (upload_assets_gcs.sh Brotli-encodes it).
"""

from __future__ import annotations

import io
import json
import struct
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from pygltflib import GLTF2

sys.path.insert(0, str(Path(__file__).resolve().parent))
from glb_brotli import decode_glb as plain_glb  # noqa: E402  (the bucket's encodings, one definition)

EXT = "EXT_texture_webp"
# chunks that make a browser colour-manage a PNG (the iPhone path decodes it through an <img>): a WebP without them would
# be shown differently, so such a PNG stays PNG
COLOUR_CHUNKS = (b"gAMA", b"iCCP", b"sRGB", b"cHRM")


def plain_png(png: bytes) -> bool:
    """An 8-bit RGB or RGBA PNG without colour chunks: what WebP holds exactly and every browser shows the same."""
    if png[:8] != b"\x89PNG\r\n\x1a\n" or png[24] != 8 or png[25] not in (2, 6):  # IHDR bit depth, colour type
        return False
    p = 8
    while p + 8 <= len(png):
        n, kind = struct.unpack(">I", png[p:p + 4])[0], png[p + 4:p + 8]
        if kind in COLOUR_CHUNKS:
            return False
        if kind == b"IDAT":  # (colour chunks come before the image data)
            return True
        p += 12 + n
    return False


def to_webp(png: bytes) -> bytes | None:
    """Lossless WebP with exactly the PNG's RGBA pixels, or None when it isn't smaller or isn't a plain 8-bit PNG
    (16-bit ones Pillow would read as 8-bit, so a comparison couldn't catch the loss)."""
    if not plain_png(png):
        return None
    im = Image.open(io.BytesIO(png))
    out = io.BytesIO()
    im.save(out, format="WEBP", lossless=True, quality=100, method=6, exact=True)
    webp = out.getvalue()
    a = np.asarray(im.convert("RGBA"))
    b = np.asarray(Image.open(io.BytesIO(webp)).convert("RGBA"))
    if a.shape != b.shape or (a != b).any():
        raise RuntimeError("lossless WebP doesn't decode to the PNG's pixels")
    return webp if len(webp) < len(png) else None


def save_webp(img: Image.Image, path: Path | str) -> None:
    """A texture file as lossless WebP (the venues' dmx, renderers, screens, effects, stage-fx and crowd textures, which
    were PNG files before 2026-12-21: the same pixels 36% smaller), checked against the image it came from. 8-bit images
    only (RGB, RGBA, and grey or palette, which become RGBA exactly as a browser decodes them); a 16-bit one, or one with
    a colour profile or gamma a browser would apply, is refused rather than written with other pixels."""
    if img.mode not in ("RGB", "RGBA", "L", "LA", "P", "PA") or "icc_profile" in img.info or "gamma" in img.info:
        raise ValueError(f"not a plain 8-bit texture ({img.mode}, {sorted(img.info)}): {path}")
    rgba = img if img.mode in ("RGB", "RGBA") else img.convert("RGBA")
    out = io.BytesIO()
    rgba.save(out, format="WEBP", lossless=True, quality=100, method=6, exact=True)
    want = np.asarray(rgba.convert("RGBA"))
    back = np.asarray(Image.open(io.BytesIO(out.getvalue())).convert("RGBA"))
    if back.shape != want.shape or (back != want).any():
        raise RuntimeError(f"lossless WebP doesn't decode to the texture's pixels: {path}")
    Path(path).write_bytes(out.getvalue())


def convert(src: str, dst: str) -> tuple[str, int, int, int]:
    raw = plain_glb(Path(src).read_bytes())
    g = GLTF2.load_from_bytes(raw)
    # (one embedded buffer, as the exporters write: a GLB with others or with images by URI is left as it is)
    if len(g.buffers) != 1 or g.buffers[0].uri or any(v.buffer != 0 for v in g.bufferViews):
        Path(dst).write_bytes(raw)
        return src, len(raw), len(raw), 0
    blob = g.binary_blob()
    views = g.bufferViews
    view_bytes = [blob[(v.byteOffset or 0):(v.byteOffset or 0) + v.byteLength] for v in views]
    converted: set[int] = set()
    for i, im in enumerate(g.images):
        if im.mimeType != "image/png" or im.bufferView is None:
            continue
        webp = to_webp(view_bytes[im.bufferView])
        if webp is None:
            continue
        view_bytes[im.bufferView] = webp
        im.mimeType = "image/webp"
        converted.add(i)
    if not converted:
        Path(dst).write_bytes(raw)
        return src, len(raw), len(raw), 0
    # the image views now hold WebP: lay every view out again, in order, 4-byte aligned
    out = bytearray()
    for v, data in zip(views, view_bytes):
        out += b"\0" * (-len(out) % 4)
        v.byteOffset = len(out)
        v.byteLength = len(data)
        out += data
    g.buffers[0].byteLength = len(out)
    g.set_binary_blob(bytes(out))
    for t in g.textures:
        if t.source in converted:
            t.extensions = {**(t.extensions or {}), EXT: {"source": t.source}}
            t.source = None
    # required too: these textures have no PNG fallback (a browser without WebP is told so rather than failing on them)
    for k in ("extensionsUsed", "extensionsRequired"):
        if EXT not in (getattr(g, k) or []):
            setattr(g, k, [*(getattr(g, k) or []), EXT])
    data = b"".join(g.save_to_bytes())
    check(raw, data, converted)
    Path(dst).write_bytes(data)
    return src, len(raw), len(data), len(converted)


def glb_json(data: bytes) -> dict:
    n = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20:20 + n])


def check(old: bytes, new: bytes, converted: set[int]) -> None:
    """Every buffer view but the converted images' the same bytes (to_webp compared their pixels), and the glTF JSON the
    same but for what the conversion changes (pygltflib would drop a key outside the schema silently)."""
    ja, jb = glb_json(old), glb_json(new)
    for j in (ja, jb):
        # (pygltflib writes accessors' default `normalized: false`; the same meaning, and its only addition in a round trip)
        for acc in j.get("accessors", []):
            if acc.get("normalized") is False:
                del acc["normalized"]
        for v in j.get("bufferViews", []):
            v.pop("byteOffset", None)
            v.pop("byteLength", None)
        for b in j.get("buffers", []):
            b.pop("byteLength", None)
        for im in j.get("images", []):
            im.pop("mimeType", None)
        for t in j.get("textures", []):
            src = t.pop("source", None)
            ext = t.get("extensions", {}).pop(EXT, None)
            if not t.get("extensions"):
                t.pop("extensions", None)
            t["_source"] = src if src is not None else (ext or {}).get("source")
        for k in ("extensionsUsed", "extensionsRequired"):
            j[k] = sorted(set(j.get(k, [])) - {EXT})
            if not j[k]:
                j.pop(k)
    if ja != jb:
        raise RuntimeError("the glTF JSON changed beyond the textures' images")
    a, b = GLTF2.load_from_bytes(old), GLTF2.load_from_bytes(new)
    ab, bb = a.binary_blob(), b.binary_blob()
    view = lambda g, blob, i: blob[(g.bufferViews[i].byteOffset or 0):(g.bufferViews[i].byteOffset or 0) + g.bufferViews[i].byteLength]
    if len(a.bufferViews) != len(b.bufferViews) or len(a.images) != len(b.images) or len(a.textures) != len(b.textures):
        raise RuntimeError("the GLB's structure changed")
    converted_views = {a.images[i].bufferView for i in converted}
    for i in range(len(a.bufferViews)):
        if i not in converted_views and view(a, ab, i) != view(b, bb, i):
            raise RuntimeError(f"buffer view {i} changed")
    for i, (ia, ib) in enumerate(zip(a.images, b.images)):
        if (ib.mimeType == "image/webp") != (i in converted):
            raise RuntimeError(f"image {i}: unexpected mime type {ib.mimeType}")
    for ta, tb in zip(a.textures, b.textures):
        src = tb.source if tb.source is not None else (tb.extensions or {}).get(EXT, {}).get("source")
        if src != ta.source:
            raise RuntimeError("a texture points at another image")


def main() -> None:
    args = sys.argv[1:]
    if not args or len(args) % 2:
        sys.exit(__doc__)
    pairs = list(zip(args[0::2], args[1::2]))
    raw = packed = 0
    with ProcessPoolExecutor(min(8, len(pairs))) as ex:
        for src, a, b, n in ex.map(convert, *zip(*pairs)):
            raw += a
            packed += b
            print(f"{Path(src).name}: {a / 1e6:.1f} -> {b / 1e6:.1f} MB ({n} textures as WebP)")
    print(f"{len(pairs)} GLBs: {raw / 1e6:.1f} -> {packed / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
