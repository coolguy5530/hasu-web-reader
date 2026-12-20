#!/usr/bin/env python3
"""Export every card's voice lines for the card page (#156, docs/card-viewer.md) from the CRI banks.

Each card series has one bank, `vo_card_<series>.acb` (538 in the 5.1.0 catalog), with up to nine cues:
gacha_0001 / 0002 (the gacha's cut-in and get lines), livestart_0001, skill_0001, spappeal_0001 (named in
stylevoices: ライブ開始, スキル発動, スペシャルアピール発動), spappeal_0101 and spduet_0101 on some cards,
training_0001 and message_0001 (TPopupTrainingVoicePlayer's two buttons). Decoded as export_gacha_sound.py does,
encoded as Opus at BITRATE: 48 kb/s since the evening of 2026-12-19 (the user's pick, after a measurement against the
HCA decode: at 24 kb/s, the first pick that day after samples at 48 / 32 / 24 / 16, the band above 5 kHz kept 1.1 dB SNR,
mostly re-synthesised, against 5.6 at 48; mono speech, about 475 MB for every card; the メッセージ and 特訓 lines, about a
minute and 35 s, are 91 % of it).

The gacha lines of a card that was in a gacha are already `gacha/voice/<series>_<1|2>.webm`
(export_gacha_sound.py), so those aren't written again; every other cue goes to `gacha/card-voice/<series>/<cue>.webm`.
`gacha/card-voice/voices.json` lists each series' cues with their durations ({series: {cue: seconds}}), for
scripts/card_details.py.

Usage:
  uv run python -I scripts/export_card_voices.py [--series 1032501 …] [--force]
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_bgm as BGM  # noqa: E402
import export_voices as VO  # noqa: E402
from build_live_index import DATA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CARDS = ROOT / "public" / "data" / "cards.json"
# this checkout's store (a worktree links the main checkout's folders into its own public/assets)
GACHA = ROOT / "public" / "assets" / "gacha"
OUT = GACHA / "card-voice"
VOICES_JSON = OUT / "voices.json"
BANKS = DATA / "data-inspect" / "raw-cri"
VGMSTREAM = DATA / ".inspect-tmp" / "tools" / "vgmstream-wasm" / "vgmstream-cli.js"
BITRATE = "48k"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--series", nargs="*", help="these card series only (default: every card in cards.json)")
    ap.add_argument("--force", action="store_true", help="re-encode files that already exist")
    args = ap.parse_args()

    cards = json.loads(CARDS.read_text(encoding="utf-8"))["cards"]
    series = args.series or sorted(cards)
    voices = json.loads(VOICES_JSON.read_text(encoding="utf-8")) if VOICES_JSON.exists() else {}
    acbs, awbs = BGM.index_banks(BANKS)
    print(f"{len(acbs)} ACB, {len(awbs)} AWB banks in {BANKS}")
    # a bank's string table holds its cue sheet's name, vo_card_<series>
    sheets = VO.sheet_index(acbs, {f"vo_card_{s}" for s in series})
    failed: list[str] = []
    OUT.mkdir(parents=True, exist_ok=True)
    for n, s in enumerate(series):
        if s in voices and not args.force:
            continue
        sheet = sheets.get(f"vo_card_{s}")
        if not sheet:
            print(f"[skip] {s}: no voice bank")
            continue
        in_gacha = bool(cards.get(s, {}).get("pool") or cards.get(s, {}).get("fb"))
        durs: dict[str, float] = {}
        with tempfile.TemporaryDirectory() as tmp:
            try:
                for wav in VO.decode_sheet(sheet, awbs, VGMSTREAM, Path(tmp)):
                    m = re.fullmatch(rf"vo_card_{s}_(\w+_\d{{4}})", wav.stem)
                    if not m:
                        continue
                    cue = m[1]
                    if in_gacha and (g := re.fullmatch(r"gacha_000([12])", cue)) and (GACHA / "voice" / f"{s}_{g[1]}.webm").exists():
                        durs[cue] = VO.encode(wav, Path(tmp) / "probe.webm", BITRATE)  # the duration only
                        continue
                    durs[cue] = VO.encode(wav, OUT / s / f"{cue}.webm", BITRATE)
            except subprocess.CalledProcessError as e:
                print(f"[fail] {s}: {e!r}")
                failed.append(s)
                continue
        voices[s] = dict(sorted(durs.items()))
        if n % 25 == 0:
            print(f"{n + 1}/{len(series)} {s}: {' '.join(voices[s])}")
            VOICES_JSON.write_text(json.dumps(voices, indent=1, sort_keys=True), encoding="utf-8")
    VOICES_JSON.write_text(json.dumps(voices, indent=1, sort_keys=True), encoding="utf-8")
    total = sum(f.stat().st_size for f in OUT.rglob("*.webm"))
    print(f"{len(voices)} series, {sum(len(v) for v in voices.values())} cues, {total / 1e6:.1f} MB in {OUT}")
    if failed:
        print(f"[WARN] failed: {' '.join(failed)}")
        sys.exit(1)


if __name__ == "__main__":
    main()
