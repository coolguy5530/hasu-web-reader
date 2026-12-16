"""Print the culling each game shader's passes use (m_State.culling): the material property it reads (`_Cull`,
`_CullMode`) or a constant (0 off, 1 front, 2 back). Source of PROP_SHADER_CULL in src/engine/gamePropMaterial.ts (the
built-in Unlit/Texture, which no bundle carries, is BUILTIN_UNLIT_TEXTURE there: keep it when refreshing the table).

    uv run --with UnityPy python -I scripts/shader_cull.py [name prefix ...]

Scans the iOS dump bundles listed in .inspect-tmp/ios_index.jsonl (make_manifest.py's index) that hold Shader objects:
with no prefix, the props' own shader bundles (`ppadv*_svc`); with prefixes, every bundle, keeping shaders whose name
starts with one (the shared ones, e.g. `Ip0013/`). The iOS bundles carry 2 bytes (AB 00) before UnityFS
(docs/game-data.md).
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

import UnityPy

UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.62f2"
INDEX = Path(__file__).resolve().parent.parent / ".inspect-tmp" / "ios_index.jsonl"


def main() -> None:
    prefixes = sys.argv[1:]
    cull: dict[str, set[str]] = defaultdict(set)
    for line in INDEX.open(encoding="utf-8"):
        rec = json.loads(line)
        if "Shader" not in (rec.get("types") or {}):
            continue
        props_svc = any(c.startswith("ppadv") and c.endswith("_svc") for c in rec.get("containers", []))
        if not prefixes and not props_svc:
            continue
        try:
            data = Path(rec["file"]).read_bytes()
            env = UnityPy.load(data[2:] if data[:2] == b"\xab\x00" else data)
        except Exception as e:  # noqa: BLE001 - report it and scan the rest
            print(f"skipped {rec['file']}: {e}", file=sys.stderr)
            continue
        for obj in env.objects:
            if obj.type.name != "Shader":
                continue
            form = obj.read_typetree().get("m_ParsedForm") or {}
            name = form.get("m_Name") or ""
            if prefixes and not any(name.startswith(p) for p in prefixes):
                continue
            for sub in form.get("m_SubShaders", []):
                for p in sub.get("m_Passes", []):
                    c = (p.get("m_State") or {}).get("culling") or {}
                    cull[name].add(c["name"] if c.get("name") not in (None, "<noninit>") else f"const {c.get('val')}")
    for name, values in sorted(cull.items()):
        print(f"{name}: {', '.join(sorted(values))}")


if __name__ == "__main__":
    main()
