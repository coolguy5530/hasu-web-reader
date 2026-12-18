#!/usr/bin/env python3
"""The story's DSP bus snapshots ([スナップショット設定 <name>] / [スナップショット解除]) from the game's CRI ACF.

BusSnapshotCommand.DoExecute (5.1.0 RVA 0x412FD4C) -> StorySoundManager.SetSnapshot (0x416473C) ->
SoundManager.SetBusSnapshot(name, 0) (0x418E83C) -> CriAtomEx.ApplyDspBusSnapshot(name, 0 ms). The snapshots
live in the ACF the game registers at start (SoundNameMaster.AcfPath "/acf/School_Sound.acf", shipped in the
APK as assets/Sound/acf/School_Sound.acf). Each snapshot is a full copy of the "main" DSP bus setting (21
buses); what differs between them is only bus-link send levels: which reverb bus the voice and SE design
buses send to, and how loud each reverb bus returns. The effect parameters are the same in every snapshot.

Writes src/engine/busSnapshots.json for src/engine/busSnapshot.ts:
  effects:   reverb bus -> {dsp, params, config, returnTo}
  snapshots: name -> {sends: {design bus: {reverb bus: level}}, returns: {reverb bus: level}}
Only the buses the story's voice and SE cues play on are kept: voice cues (vo_adv_* sheets) send to
VO_Design_Common, story SE cues (the "adv" sheet) to SE_Design_Other or SE_Design_Ambient (bus-send command
0x6F in their ACBs' SeqCommandTable), which get the same sends in every snapshot (checked below).

Usage: uv run scripts/export_bus_snapshots.py [--apk PATH | --acf PATH]
"""
from __future__ import annotations

import argparse
import json
import struct
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAIN = Path.home() / "github" / "hasu-web-reader"
DEFAULT_APK = MAIN / ".inspect-tmp" / "llll-alfa" / "dl" / "L4-5.1.0-localify-patched.apk"
ACF_IN_APK = "assets/Sound/acf/School_Sound.acf"
OUT = ROOT / "src" / "engine" / "busSnapshots.json"

VOICE_BUS = "VO_Design_Common"
SE_BUSES = ("SE_Design_Other", "SE_Design_Ambient")

_FMT = {0: ">B", 1: ">b", 2: ">H", 3: ">h", 4: ">I", 5: ">i", 6: ">Q", 7: ">q", 8: ">f", 9: ">d"}


def parse_utf(buf: bytes) -> list[dict]:
    """Rows of a CRI @UTF table (nested tables parsed too)."""
    assert buf[:4] == b"@UTF", buf[:4]
    t = buf[8 : 8 + struct.unpack(">I", buf[4:8])[0]]
    _, rows_off, str_off, data_off, _, ncol, rowlen, nrows = struct.unpack(">HHIIIHHI", t[:24])

    def cstr(o: int) -> str:
        return t[str_off + o : t.index(b"\0", str_off + o)].decode("utf-8")

    def val(typ: int, p: int):
        if typ in _FMT:
            n = struct.calcsize(_FMT[typ])
            return struct.unpack(_FMT[typ], t[p : p + n])[0], n
        if typ == 0xA:
            return cstr(struct.unpack(">I", t[p : p + 4])[0]), 4
        if typ == 0xB:
            o, ln = struct.unpack(">II", t[p : p + 8])
            d = t[data_off + o : data_off + o + ln]
            return (parse_utf(d) if d[:4] == b"@UTF" else bytes(d)), 8
        raise ValueError(f"column type {typ}")

    cols, p = [], 24
    for _ in range(ncol):
        flag, name = t[p], cstr(struct.unpack(">I", t[p + 1 : p + 5])[0])
        p += 5
        const = None
        if flag & 0xF0 == 0x30:
            const, n = val(flag & 0x0F, p)
            p += n
        cols.append((name, flag & 0xF0, flag & 0x0F, const))
    rows = []
    for r in range(nrows):
        p, row = rows_off + r * rowlen, {}
        for name, storage, typ, const in cols:
            if storage == 0x50:
                row[name], n = val(typ, p)
                p += n
            else:
                row[name] = const
        rows.append(row)
    return rows


def floats(b: bytes) -> list[float]:
    return [round(v, 6) for v in struct.unpack(f">{len(b) // 4}f", b)] if b else []


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, default=DEFAULT_APK)
    ap.add_argument("--acf", type=Path, help="a School_Sound.acf already taken out of the APK")
    args = ap.parse_args()
    if args.acf:
        data = args.acf.read_bytes()
    else:
        with zipfile.ZipFile(args.apk) as z:
            data = z.read(ACF_IN_APK)

    h = parse_utf(data)[0]
    names = [r["StringValue"] for r in h["BusNameTable"]]
    buses, fxs, links = h["BusTable"], h["DspFxTable"], h["BusLinkTable"]

    def setting(start: int, count: int) -> dict[str, dict]:
        out = {}
        for b in buses[start : start + count]:
            fx = []
            if b["NumFxs"] and b["StartFxIndex"] != 0xFFFF:
                for f in fxs[b["StartFxIndex"] : b["StartFxIndex"] + b["NumFxs"]]:
                    fx.append({"dsp": f["DspName"], "bypass": bool(f["Bypass"]),
                               "params": floats(f["Parameters"]), "config": floats(f["ConfigParameters"])})
            sends = {}
            if b["NumBusLinks"] and b["StartBusLinkIndex"] != 0xFFFF:
                for lk in links[b["StartBusLinkIndex"] : b["StartBusLinkIndex"] + b["NumBusLinks"]]:
                    sends[names[lk["BusNameIndex"]]] = round(lk["SendLevel"], 6)
            out[names[b["BusNameIndex"]]] = {"volume": round(b["Volume"], 6), "fx": fx, "sends": sends}
        return out

    snaps = {r["Name"]: setting(r["StartIndex"], r["NumBuses"]) for r in h["DspSettingSnapshotTable"]}
    base = snaps[""]  # the "main" setting itself (no snapshot applied)
    reverbs = sorted(n for n, b in base.items() if b["fx"])
    effects = {}
    for n in reverbs:
        (fx,) = base[n]["fx"]
        (ret,) = base[n]["sends"]
        assert not fx["bypass"]
        effects[n] = {"dsp": fx["dsp"], "params": fx["params"], "config": fx["config"], "returnTo": ret}
    out_snaps = {}
    for name, s in snaps.items():
        for n, b in s.items():  # only sends differ between snapshots
            assert b["fx"] == base[n]["fx"] and b["volume"] == base[n]["volume"] == 1.0, (name, n)
        assert s[SE_BUSES[0]]["sends"] == s[SE_BUSES[1]]["sends"], name
        out_snaps[name or "none"] = {
            "sends": {
                bus: {k: v for k, v in s[bus]["sends"].items() if k in effects}
                for bus in (VOICE_BUS, SE_BUSES[0])
            },
            "returns": {n: s[n]["sends"][effects[n]["returnTo"]] for n in reverbs},
        }
    doc = {
        "source": "School_Sound.acf (client 5.1.0 APK, assets/Sound/acf), DspSettingSnapshotTable; "
                  "scripts/export_bus_snapshots.py",
        "voiceBus": VOICE_BUS,
        "seBus": SE_BUSES[0],
        "effects": effects,
        "snapshots": out_snaps,
    }
    OUT.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(effects)} reverb buses, snapshots {sorted(out_snaps)}")


if __name__ == "__main__":
    main()
