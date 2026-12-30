"""python3 -I services/r2-sync/test_sync.py (CI): sync.py's plan, without GCS or R2."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync import Obj, ordered, plan  # noqa: E402


def obj(key: str, size: int = 10, md5: str = "aa") -> Obj:
    return Obj(key=key, size=size, md5=md5, crc32c="c==", headers={})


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

keys = [o.key for o in ordered([obj("campus-web/current.json"), obj("campus-web/b1/a.bin"), obj("campus-web/b1/b.bin")])]
assert keys[-1] == "campus-web/current.json", keys  # the pointer after the files it names

print("All r2-sync tests passed.")
