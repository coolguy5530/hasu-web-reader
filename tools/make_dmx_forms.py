#!/usr/bin/env python3
"""The game's light-cue waveforms (Inspix.XmlExportedForms) from the client APK into Local/dmx_forms.json (git-ignored:
game data, never committed).

The moving lights' effects (Inspix.Dmx.EffectLayerData: a form and subform index, speed, phase, width ...) run on these
curves: the console's waveforms (Sin, Pwm, Chase, the colour chases ...). They aren't in the song timelines' bundles: the
game loads them with Resources.Load("scriptableobjects/xmlexporteddata/xmlexportedformdata") from the APK's built-in data
(assets/bin/Data/data.unity3d, resources.assets), where script MonoBehaviours have no type trees, so the fields are read
in 5.1.0 dump.cs order (TypeDefIndex 12599, 12908, 12909):

    XmlExportedForms { Form[] forms }            (a ScriptableObject: after m_GameObject, m_Enabled, m_Script, m_Name)
    Form    { List<SubForm> subForms; int index; string name }
    SubForm { AnimationCurve curve; int index }
    AnimationCurve { Keyframe[] m_Curve; int m_PreInfinity; int m_PostInfinity; int m_RotationOrder }
    Keyframe { float time, value, inSlope, outSlope; int weightedMode; float inWeight, outWeight }

DmxConsole.cs (M17b) reads the output and evaluates each curve as a UnityEngine.AnimationCurve built from the same keys.
hasu-web-reader's scripts/export_live_dmx.py reads the same resource the same way (its dmx.json "forms"); this is our own
copy of the data, from the game's own file.

Usage (the APK is untrusted input, so `python -I`):
  uv run --with UnityPy==1.25.4 python -I tools/make_dmx_forms.py [--apk <client>.apk]
The APK defaults to the first $HASU_WEB_READER/.inspect-tmp/llll-alfa/dl/*.apk (~/github/hasu-web-reader without it),
as tools/make_game_fonts.py picks it.
"""
from __future__ import annotations

import argparse
import json
import os
import struct
import zipfile
from pathlib import Path

import UnityPy

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "Local" / "dmx_forms.json"
WEB_READER = Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader"))
RESOURCE = "scriptableobjects/xmlexporteddata/xmlexportedformdata"


class Reader:
    """Little-endian fields of a MonoBehaviour without a type tree, 4-byte aligned as Unity writes them."""

    def __init__(self, raw: bytes):
        self.raw, self.p = raw, 0

    def take(self, fmt: str):
        v = struct.unpack_from(fmt, self.raw, self.p)
        self.p += struct.calcsize(fmt)
        return v[0] if len(v) == 1 else v

    def align(self):
        self.p = (self.p + 3) & ~3

    def string(self) -> str:
        n = self.take("<i")
        if n < 0 or self.p + n > len(self.raw):
            raise SystemExit(f"XmlExportedFormData: bad string length {n} at {self.p}")
        s = self.raw[self.p:self.p + n].decode("utf8")
        self.p += n
        self.align()
        return s

    def count(self) -> int:
        n = self.take("<i")
        if n < 0 or n > 100000:
            raise SystemExit(f"XmlExportedFormData: bad array length {n} at {self.p}")
        return n


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, help="client APK or its data.unity3d")
    a = ap.parse_args()
    apk = a.apk or next(iter(sorted((WEB_READER / ".inspect-tmp" / "llll-alfa" / "dl").glob("*.apk"))), None)
    if apk is None or not apk.exists():
        raise SystemExit("no client APK: pass --apk (hasu-web-reader's .inspect-tmp/llll-alfa/dl/*.apk)")
    if apk.suffix == ".apk":
        with zipfile.ZipFile(apk) as z:
            env = UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    else:
        env = UnityPy.load(str(apk))
    rm = next(o for o in env.objects if o.type.name == "ResourceManager").read_typetree()
    pptr = dict(rm["m_Container"]).get(RESOURCE)
    if pptr is None:
        raise SystemExit(f"no {RESOURCE} in {apk.name}")
    obj = next(o for o in env.objects if o.path_id == pptr["m_PathID"] and o.type.name == "MonoBehaviour")
    rd = Reader(obj.get_raw_data())
    rd.take("<iq")         # m_GameObject
    rd.take("<B")          # m_Enabled
    rd.align()
    rd.take("<iq")         # m_Script
    rd.string()            # m_Name
    forms = {}
    keys_total = 0
    for _ in range(rd.count()):
        subs = {}
        for _ in range(rd.count()):
            keys = []
            for _ in range(rd.count()):
                t, v, ins, outs, mode, inw, outw = rd.take("<ffffiff")
                keys.append([t, v, ins, outs, mode, inw, outw])
            pre, post, _order = rd.take("<iii")
            subs[str(rd.take("<i"))] = {"keys": keys, "pre": pre, "post": post}
            keys_total += len(keys)
        index = rd.take("<i")
        forms[str(index)] = {"name": rd.string(), "subforms": subs}
    if rd.p != len(rd.raw):
        raise SystemExit(f"XmlExportedFormData: read {rd.p} of {len(rd.raw)} bytes")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"format": "dmx-forms/1", "source": apk.name, "forms": forms}), encoding="utf-8")
    print(f"{OUT}: {len(forms)} forms, {sum(len(f['subforms']) for f in forms.values())} subforms, {keys_total} keys")


if __name__ == "__main__":
    main()
