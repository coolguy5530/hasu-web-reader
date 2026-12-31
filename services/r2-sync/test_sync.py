"""python3 -I services/r2-sync/test_sync.py (CI): sync.py's plan, without GCS or R2."""

import ast
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync import PREFIXES, Obj, plan, split_pointers, stored_headers  # noqa: E402


def obj(key: str, size: int = 10, md5: str = "aa") -> Obj:
    return Obj(key=key, size=size, md5=md5, crc32c="c==", headers={"ContentType": "", "ContentEncoding": "br"})


gcs = {
    "3d/same.glb": obj("3d/same.glb"),
    "3d/new.glb": obj("3d/new.glb"),
    "3d/changed.glb": obj("3d/changed.glb", md5="bb"),
    "3d/resized.glb": obj("3d/resized.glb", size=11),
    "3d/composite.bin": obj("3d/composite.bin", md5=""),
}
r2 = {
    "3d/same.glb": (10, "aa"),
    "3d/changed.glb": (10, "aa"),
    "3d/resized.glb": (10, "aa"),
    "3d/composite.bin": (10, "whatever-1"),
    "3d/gone.glb": (10, "aa"),
}
copy, check, delete = plan(gcs, r2)
assert sorted(o.key for o in copy) == ["3d/changed.glb", "3d/new.glb", "3d/resized.glb"], copy
assert [o.key for o in check] == ["3d/composite.bin"], check  # no GCS MD5: compared by its stored crc32c
assert delete == ["3d/gone.glb"], delete

rest, pointers = split_pointers([obj("campus-web/current.json"), obj("campus-web/b1/a.bin"), obj("campus-web/b1/b.bin")])
assert [o.key for o in rest] == ["campus-web/b1/a.bin", "campus-web/b1/b.bin"] and [o.key for o in pointers] == ["campus-web/current.json"]

# an object without a type is stored, and compared, as S3's default
assert stored_headers(obj("3d/x.bin")) == {"ContentType": "application/octet-stream", "ContentEncoding": "br"}

# the mirror copies only served folders (services/asset-signer/env.yaml ALLOWED_PREFIXES): campus-web/ since #755; and
# scripts/r2.py's list of them is the signer's
env = (Path(__file__).resolve().parent.parent / "asset-signer" / "env.yaml").read_text()
allowed = next(line for line in env.splitlines() if line.startswith("ALLOWED_PREFIXES:")).split('"')[1].split(",")
assert PREFIXES == ("campus-web/",) and set(PREFIXES) <= set(allowed), (allowed, PREFIXES)
r2_py = ast.parse((Path(__file__).resolve().parent.parent.parent / "scripts" / "r2.py").read_text())
r2_prefixes = next(ast.literal_eval(n.value) for n in r2_py.body if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "PREFIXES")
assert r2_prefixes == tuple(allowed), ("scripts/r2.py PREFIXES differs from the signer's ALLOWED_PREFIXES", r2_prefixes, allowed)

print("All r2-sync tests passed.")
