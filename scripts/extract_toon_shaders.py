#!/usr/bin/env python3
"""Extract the character shaders' Metal programs and ShaderLab text from the iOS bundles, for msl_to_glsl.py.

Writes <out>/variants/<prefix>_pass<n>_<pass name>_prog<Vertex|Fragment>_<k>.metal (the source text from each
program blob, without the blob's binary header; k counts the pass's player subprograms over every tier) and
<out>/<Shader__Name>.shader.txt (UnityPy's decompiled ShaderLab text, which msl_to_glsl.py reads the property
defaults from). Then:

  uv run python -I scripts/extract_toon_shaders.py /tmp/toon-shaders
  uv run python -I scripts/msl_to_glsl.py /tmp/toon-shaders/variants

Each pass's printed state is the serialized m_State (blend, cull, depth and stencil with the material properties
they're bound to): read render state from it, not from the decompiled text. The bundles are untrusted input:
run with `python -I`.
"""
from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

import lz4.block

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import unity_assets as UA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
# file prefix -> (a costume whose dependency closure holds the shader, shader name)
SHADERS = {
    "uber": ("3d_costume_3001103101", "MELPOT/Toon/UberToonShader"),
    "eye": ("3d_costume_3001103101", "Character/ToonShader_CharacterEye"),
    "hl": ("3d_costume_3001103101", "Character/ToonShader_CharacterHighlight"),
    # Sachi (an NPC costume): the older versions
    "hlsl": ("3d_costume_1001900701", "MELPOT/Toon/UberToonShader(HLSLMacros)"),
    "ueye": ("3d_costume_1001900701", "MELPOT/Toon/UberToonShader_Eye"),
}


def state_summary(st: dict) -> str:
    def val(v):
        return (v["name"], v["val"]) if isinstance(v, dict) and "val" in v else v
    keep = ("zTest", "zWrite", "culling", "offsetFactor", "offsetUnits", "alphaToMask", "stencilRef")
    out = {k: val(st[k]) for k in keep if k in st}
    out["blend0"] = {k: val(v) for k, v in st["rtBlend0"].items() if isinstance(v, dict)}
    out["stencilOp"] = {k: val(v) for k, v in st.get("stencilOp", {}).items()}
    return json.dumps(out, default=str)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("out", type=Path)
    ap.add_argument("--index", type=Path, default=ROOT / ".inspect-tmp" / "ios_index.jsonl")
    args = ap.parse_args()
    variants = args.out / "variants"
    variants.mkdir(parents=True, exist_ok=True)
    idx = UA.BundleIndex(args.index)
    shaders: dict[str, dict[str, tuple]] = {}  # costume -> shader name -> (object, type tree)
    for prefix, (costume, name) in SHADERS.items():
        if costume not in shaders:
            env = idx.load_closure(costume)[0]
            # a Shader's name is in its parsed form (the object's own m_Name is empty): read each once
            shaders[costume] = {}
            for o in env.objects:
                if o.type.name == "Shader":
                    t = o.read_typetree()
                    shaders[costume][t["m_ParsedForm"]["m_Name"]] = (o, t)
        if name not in shaders[costume]:
            raise SystemExit(f"{name} isn't in {costume}'s dependency closure ({sorted(shaders[costume])})")
        obj, tt = shaders[costume][name]
        pf = tt["m_ParsedForm"]
        (args.out / f"{name.replace('/', '__')}.shader.txt").write_text(obj.read().export())
        names = pf.get("m_KeywordNames", [])
        blob = bytes(tt["compressedBlob"])
        # one platform in the iOS bundles (Metal)
        chunks = [lz4.block.decompress(blob[off:off + cl], uncompressed_size=dl)
                  for off, cl, dl in zip(tt["offsets"][0], tt["compressedLengths"][0], tt["decompressedLengths"][0])]
        print(f"{name} ({prefix})")
        for pi, ps in enumerate(pf["m_SubShaders"][0]["m_Passes"]):
            st = ps["m_State"]
            print(f"  pass {pi} {st.get('m_Name')}: {state_summary(st)}")
            for kind in ("progVertex", "progFragment"):
                prog = ps[kind]
                subs = [s for tier in prog.get("m_PlayerSubPrograms", []) for s in tier] or prog.get("m_SubPrograms", [])
                for k, s in enumerate(subs):
                    kw = sorted({names[i] for i in [*s.get("m_KeywordIndices", []), *s.get("m_LocalKeywordIndices", [])]
                                 if i < len(names)})
                    off, length, chunk = struct.unpack_from("<iii", chunks[0], 4 + 12 * s["m_BlobIndex"])
                    src = chunks[chunk][off:off + length]
                    a = src.find(b"#include <metal_stdlib>")
                    if a < 0:
                        raise SystemExit(f"{name} pass {pi} {kind} #{k}: no Metal source in its program blob")
                    b = src.find(b"\x00", a)
                    fn = variants / f"{prefix}_pass{pi}_{st.get('m_Name')}_{kind}_{k}.metal"
                    fn.write_bytes(src[a:b if b >= 0 else None])
                    print(f"    {fn.name}: {kw}")


if __name__ == "__main__":
    main()
