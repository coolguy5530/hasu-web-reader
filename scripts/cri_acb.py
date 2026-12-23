"""What a CRI ACB cue sheet sets for its cues that vgmstream doesn't apply (#156, docs/gacha.md "Sound"): the sheet's
`AcbVolume` (the game's BGM sheets carry 0.13–0.5; the gacha's 0.25) and the categories its cues play in (command 0x41;
the ACF's ducking rules key on them: a VO_system voice ducks BGM_common to ×0.7, VO_adv to ×0.6). A minimal reader of
CRI's @UTF tables (big-endian), checked against the game's own CRI runtime playing these cues (2026-12-19).
"""

from __future__ import annotations

import struct

CATEGORIES = {0: "BGM", 1: "SE", 2: "VOICE", 3: "VO_system", 4: "BGM_other", 5: "SE_adv_amb", 6: "BGM_common", 7: "BGM_Jingle",
              8: "SE_system", 9: "SE_adv", 10: "BGM_quest", 11: "VO_other", 12: "SE_other", 13: "VO_adv"}
_FMT = {0: ">B", 1: ">b", 2: ">H", 3: ">h", 4: ">I", 5: ">i", 6: ">Q", 7: ">q", 8: ">f", 9: ">d"}


def _value(buf: bytes, p: int, typ: int, string, data_base: int):
    if typ in _FMT:
        (v,) = struct.unpack_from(_FMT[typ], buf, p)
        return v, p + struct.calcsize(_FMT[typ])
    if typ == 0xA:
        (o,) = struct.unpack_from(">I", buf, p)
        return string(o), p + 4
    if typ == 0xB:
        o, n = struct.unpack_from(">II", buf, p)
        return bytes(buf[data_base + o : data_base + o + n]), p + 8
    raise ValueError(f"@UTF column type {typ:#x}")


def read_utf(buf: bytes) -> list[dict]:
    """An @UTF table's rows."""
    if buf[:4] != b"@UTF":
        raise ValueError("not an @UTF table")
    b = 8
    _ver, rows_off, str_off, data_off, _name, ncols, row_w, nrows = struct.unpack_from(">HHIIIHHI", buf, b)

    def string(o: int) -> str:
        st = b + str_off + o
        return buf[st : buf.index(b"\0", st)].decode("utf-8", "replace")

    cols, p = [], b + 24
    for _ in range(ncols):
        flags = buf[p]
        p += 1
        name = None
        if flags & 0x10:
            name = string(struct.unpack_from(">I", buf, p)[0])
            p += 4
        storage, typ, const = flags & 0xF0, flags & 0x0F, None
        if storage in (0x30, 0x70):
            const, p = _value(buf, p, typ, string, b + data_off)
        cols.append((name, storage, typ, const))
    rows = []
    for r in range(nrows):
        rp, row = b + rows_off + r * row_w, {}
        for name, storage, typ, const in cols:
            if storage == 0x50:
                row[name], rp = _value(buf, rp, typ, string, b + data_off)
            else:
                row[name] = const if storage in (0x30, 0x70) else None
        rows.append(row)
    return rows


def _table(header: dict, key: str) -> list[dict]:
    blob = header.get(key) or b""
    return read_utf(blob) if blob[:4] == b"@UTF" else []


def acb_volume(acb: bytes) -> float:
    """The sheet's AcbVolume (1.0 when absent)."""
    v = read_utf(acb)[0].get("AcbVolume")
    return float(v) if v is not None else 1.0


def categories(acb: bytes) -> set[str]:
    """Every category the sheet's commands put cues in (command 0x41 in its sequence, track and synth commands)."""
    header = read_utf(acb)[0]
    found: set[str] = set()
    for key in ("SeqCommandTable", "TrackCommandTable", "SynthCommandTable", "CommandTable"):
        for row in _table(header, key):
            blob, p = row.get("Command") or b"", 0
            while p + 3 <= len(blob):
                code, n = struct.unpack_from(">HB", blob, p)
                if code == 0x41:
                    found.update(CATEGORIES.get(x, str(x)) for x in struct.unpack(f">{n // 4}I", blob[p + 3 : p + 3 + n]))
                p += 3 + n
    return found
