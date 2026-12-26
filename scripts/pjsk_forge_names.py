"""Printable GameObject names whose CRC32 equals a clip binding's path hash.

A compiled AnimationClip keeps only CRC32 hashes of its transform paths. A direct child named with a string whose
CRC32 is the hash sits at that path as far as Unity's binding is concerned, so the clip plays onto it even when the
real hierarchy isn't at hand (the MV camera rig is a prefab in the APK, not in the CDN bundles;
tools/unity-retarget/Assets/Editor/MvSample.cs plays clips onto such names). Four bytes appended to a prefix can be
solved for exactly (CRC32 is linear); prefixes are tried until those bytes are printable ASCII and not '/'.

  python3 -I scripts/pjsk_forge_names.py <hash> [<hash> ...]   -> one "hash name" line each
"""
import itertools
import string
import sys
import zlib

POLY = 0xEDB88320
TABLE = []
for i in range(256):
    c = i
    for _ in range(8):
        c = (c >> 1) ^ POLY if c & 1 else c >> 1
    TABLE.append(c)
# index of each table entry by its top byte (unique for CRC32's table)
TOP = {TABLE[i] >> 24: i for i in range(256)}


def solve4(prefix: bytes, target: int) -> bytes:
    """The 4 bytes X with crc32(prefix + X) == target."""
    reg = zlib.crc32(prefix) ^ 0xFFFFFFFF  # the register after the prefix
    want = target ^ 0xFFFFFFFF
    # walk the target register back 4 steps, recording which table entry each step used
    idx = []
    r = want
    for _ in range(4):
        i = TOP[r >> 24]
        idx.append(i)
        r = ((r ^ TABLE[i]) << 8) & 0xFFFFFFFF
    idx.reverse()
    out = bytearray()
    r = reg
    for i in idx:
        b = (r ^ i) & 0xFF
        out.append(b)
        r = (r >> 8) ^ TABLE[(r ^ b) & 0xFF]
    return bytes(out)


OK = set(string.ascii_letters.encode() + string.digits.encode() + b"_-.")


def forge(target: int) -> str:
    for n in itertools.count(1):
        for tail in itertools.product(string.ascii_lowercase, repeat=n):
            prefix = ("h" + "".join(tail)).encode()
            x = solve4(prefix, target)
            if all(c in OK for c in x):
                s = (prefix + x).decode()
                assert zlib.crc32(s.encode()) == target
                return s
    raise AssertionError


if __name__ == "__main__":
    for h in sys.argv[1:]:
        print(h, forge(int(h)))
