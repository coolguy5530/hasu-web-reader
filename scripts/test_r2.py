"""python3 -I scripts/test_r2.py (CI): scripts/r2.py's served prefixes are the signer's ALLOWED_PREFIXES, and its content
types; stdlib only (boto3 is imported only when a client is made)."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import r2  # noqa: E402

env = (ROOT / "services" / "asset-signer" / "env.yaml").read_text()
allowed = next(line for line in env.splitlines() if line.startswith("ALLOWED_PREFIXES:")).split('"')[1].split(",")
assert r2.PREFIXES == tuple(allowed), ("scripts/r2.py PREFIXES differs from the signer's ALLOWED_PREFIXES", r2.PREFIXES, allowed)

assert r2.content_type("a.webp") == "image/webp"
assert r2.content_type("x.json.gz") == "application/octet-stream"  # compressed files go as downloads
assert r2.content_type("clip.webm") == "audio/webm"
assert r2.Obj("k", 1, "00" * 16).md5_b64 == "AAAAAAAAAAAAAAAAAAAAAA=="
assert r2.Obj("k", 1, "abc-2").md5_b64 == ""  # a multipart ETag isn't an MD5

print("All r2 tests passed.")
