#!/usr/bin/env python3
"""Bidirectional Aegisub (.ass) converter for Fes×LIVE karaoke.json.

Lets fansubbers export any song from `karaoke.json` into standard Aegisub `.ass` (with `\\kf` smooth
sweep centisecond tags, karaskel `#` furigana syntax, and official Hasunosora member color styles)
for manual k-timing polish in Aegisub, then import the edited `.ass` back into `karaoke.json`.

Usage:
  uv run scripts/karaoke_ass.py export public/assets/live/fes-20260330/karaoke.json --song 882 --out edelinien.ass
  uv run scripts/karaoke_ass.py import edelinien.ass --karaoke public/assets/live/fes-20260330/karaoke.json --song 882
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

# Mirror src/live/memberColors.ts
MEMBER_STYLES: dict[int, tuple[str, str]] = {
    1021: ("Kozue", "#68be8d"),
    1022: ("Tsuzuri", "#ba2636"),
    1023: ("Megumi", "#e5a1c3"),
    1031: ("Kaho", "#f8b500"),
    1032: ("Sayaka", "#5383c3"),
    1033: ("Rurino", "#e7609e"),
    1041: ("Ginko", "#a2d7dd"),
    1042: ("Kosuzu", "#fad764"),
    1043: ("Hime", "#9d8de2"),
    1051: ("Izumi", "#1ebecd"),
    1052: ("Ceras", "#f08a5d"),
}
STYLE_TO_CID = {name.lower(): cid for cid, (name, _) in MEMBER_STYLES.items()}


def hex_to_ass_bgr(hex_color: str) -> str:
    h = hex_color.lstrip("#")
    r, g, b = h[0:2], h[2:4], h[4:6]
    return f"&H00{b.upper()}{g.upper()}{r.upper()}"


def fmt_ass_time(sec: float) -> str:
    sec = max(0.0, sec)
    cs_total = int(round(sec * 100))
    h, rem = divmod(cs_total, 360000)
    m, rem = divmod(rem, 6000)
    s, cs = divmod(rem, 100)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def parse_ass_time(ts: str) -> float:
    m = re.fullmatch(r"\s*(\d+):(\d{2}):(\d{2})\.(\d{2})\s*", ts)
    if not m:
        raise ValueError(f"Invalid ASS timestamp: {ts!r}")
    h, mn, s, cs = map(int, m.groups())
    return h * 3600 + mn * 60 + s + cs / 100.0


def song_to_ass(song: dict[str, Any], audio_file: str | None = None, offset_s: float = 0.0) -> str:
    """Serialize one KaraokeSong into an Aegisub-compatible .ass string."""
    lines_out = [
        "[Script Info]",
        f"Title: {song.get('titleEn') or song.get('titleJa') or 'Karaoke'}",
        "ScriptType: v4.00+",
        "PlayResX: 1920",
        "PlayResY: 1080",
        "ScaledBorderAndShadow: yes",
        f"; karaoke-song-id: {song.get('songId')}",
        f"; karaoke-offset-s: {offset_s:.4f}",
        "",
    ]
    if audio_file:
        lines_out += [
            "[Aegisub Project Garbage]",
            f"Audio File: {audio_file}",
            "",
        ]

    lines_out += [
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,Noto Sans JP,64,&H00FFFFFF,&H48FFFFFF,&H000A0E16,&H80000000,-1,0,0,0,100,100,0,0,1,3,1.5,2,40,40,48,1",
    ]
    for cid, (name, color) in MEMBER_STYLES.items():
        bgr = hex_to_ass_bgr(color)
        lines_out.append(
            f"Style: {name},Noto Sans JP,64,{bgr},&H48FFFFFF,&H000A0E16,&H80000000,-1,0,0,0,100,100,0,0,1,3,1.5,2,40,40,48,1"
        )

    lines_out += [
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    for li, kl in enumerate(song.get("lines", [])):
        s_rel = kl["s"] - offset_s
        e_rel = kl["e"] - offset_s
        singers = kl.get("c") or []
        style = MEMBER_STYLES[singers[0]][0] if len(singers) == 1 and singers[0] in MEMBER_STYLES else "Default"
        actor = ",".join(str(c) for c in singers)

        # Build \kf tags with karaskel # furigana bindings
        parts: list[str] = []
        cursor = kl["s"]
        for run in kl.get("runs", []):
            pre = run.get("pre") or ""
            post = run.get("post") or ""
            k_txt = run["k"]
            ms = run.get("m") or []
            if not ms:
                parts.append(f"{pre}{k_txt}{post}")
                continue
            # leading punctuation goes before the gap's tag: after it, it would be that gap's syllable and
            # come back from --import-ass as a timed mora
            if pre:
                parts.append(pre)
            lead_gap = max(0, int(round((ms[0]["t"] - cursor) * 100)))
            if lead_gap > 0:
                parts.append(f"{{\\k{lead_gap}}}")
                cursor = ms[0]["t"]
            has_y = any("y" in m for m in ms)
            kana_morae = None
            if not has_y and len(ms) > 1:
                from karaoke_lyrics import split_kana_morae

                split_k = split_kana_morae(k_txt)
                if len(split_k) == len(ms):
                    kana_morae = split_k
            for mi, m in enumerate(ms):
                dur_cs = max(1, int(round(m["d"] * 100)))
                gap_cs = max(0, int(round((m["t"] - cursor) * 100)))
                if mi > 0 and gap_cs > 0:
                    parts.append(f"{{\\k{gap_cs}}}")
                if has_y:
                    base_tok = k_txt if mi == 0 else "#"
                    parts.append(f"{{\\kf{dur_cs}}}{base_tok}|{m.get('y', '')}")
                else:
                    # Pure kana/Latin run
                    if len(ms) == 1:
                        tok = k_txt
                    elif kana_morae is not None:
                        tok = kana_morae[mi]
                    else:
                        tok = m.get("y") or m.get("r") or ""
                    parts.append(f"{{\\kf{dur_cs}}}{tok}")
                cursor = m["t"] + m["d"]
            if post:
                parts.append(post)

        # Emit lossless metadata comment line immediately before each dialogue line
        meta = json.dumps({"i": li, "c": singers, "role": kl.get("role", 0)}, separators=(",", ":"))
        lines_out.append(f"Comment: 0,{fmt_ass_time(s_rel)},{fmt_ass_time(e_rel)},Default,,0,0,0,karaoke-meta,{meta}")
        lines_out.append(
            f"Dialogue: 0,{fmt_ass_time(s_rel)},{fmt_ass_time(e_rel)},{style},{actor},0,0,0,karaoke,{''.join(parts)}"
        )

    return "\n".join(lines_out) + "\n"


_K_TAG_RE = re.compile(r"\{[^}]*\\[kK][fo]?(\d+)[^}]*\}([^{]*)")


def import_ass_into_song(ass_text: str, song: dict[str, Any], offset_s: float | None = None) -> dict[str, Any]:
    """Update a KaraokeSong's line and mora timings (and singers) from an edited .ass file."""
    if offset_s is None:
        m_off = re.search(r"^;\s*karaoke-offset-s:\s*([+-]?\d+(?:\.\d+)?)", ass_text, re.M)
        offset_s = float(m_off.group(1)) if m_off else 0.0

    dialogues: list[dict[str, Any]] = []
    last_meta: dict[str, Any] | None = None
    for raw in ass_text.splitlines():
        if raw.startswith("Comment:"):
            parts = raw.split(",", 9)
            if len(parts) == 10 and parts[8].strip() == "karaoke-meta":
                try:
                    last_meta = json.loads(parts[9])
                except json.JSONDecodeError:
                    last_meta = None
        elif raw.startswith("Dialogue:"):
            parts = raw.split(",", 9)
            if len(parts) < 10:
                continue
            s = parse_ass_time(parts[1]) + offset_s
            e = parse_ass_time(parts[2]) + offset_s
            style = parts[3].strip()
            actor = parts[4].strip()
            text = parts[9]
            dialogues.append({"s": s, "e": e, "style": style, "actor": actor, "text": text, "meta": last_meta})
            last_meta = None

    updated = json.loads(json.dumps(song))
    lines = updated.get("lines", [])
    for idx, d in enumerate(dialogues):
        target_idx = d["meta"]["i"] if d["meta"] and isinstance(d["meta"].get("i"), int) else idx
        if target_idx < 0 or target_idx >= len(lines):
            continue
        kl = lines[target_idx]
        kl["s"] = round(d["s"], 2)
        kl["e"] = round(d["e"], 2)

        # Resolve singers from Actor field (comma-separated IDs) or Style name
        if d["actor"] and all(p.strip().isdigit() for p in d["actor"].split(",")):
            kl["c"] = [int(p.strip()) for p in d["actor"].split(",")]
        elif d["style"].lower() in STYLE_TO_CID:
            kl["c"] = [STYLE_TO_CID[d["style"].lower()]]
        elif d["style"].lower() == "default" and not d["actor"]:
            kl["c"] = []

        # Parse \k / \kf timings sequentially and map non-empty text syllables back onto the line's morae
        mora_refs = [m for r in kl.get("runs", []) for m in (r.get("m") or [])]
        cursor = d["s"]
        parsed_syls: list[tuple[float, float]] = []
        for m in _K_TAG_RE.finditer(d["text"]):
            dur = int(m.group(1)) / 100.0
            body = m.group(2)
            # Empty body (e.g. `{\k40}`) is a lead-in / gap pause, not a sung mora
            if body.strip():
                parsed_syls.append((cursor, dur))
            cursor += dur

        if len(parsed_syls) == len(mora_refs):
            for m_obj, (t_m, d_m) in zip(mora_refs, parsed_syls):
                m_obj["t"] = round(t_m, 2)
                m_obj["d"] = round(max(0.01, d_m), 2)
        elif parsed_syls and mora_refs:
            # Proportional fallback if user merged/split a syllable in Aegisub
            total_s = parsed_syls[0][0]
            total_e = parsed_syls[-1][0] + parsed_syls[-1][1]
            span = max(0.04 * len(mora_refs), total_e - total_s)
            step = span / len(mora_refs)
            for mi, m_obj in enumerate(mora_refs):
                m_obj["t"] = round(total_s + mi * step, 2)
                m_obj["d"] = round(step, 2)

    return updated


def _find_song(doc: dict[str, Any], song_arg: str) -> tuple[int, dict[str, Any]]:
    songs = doc.get("songs", [])
    if song_arg.isdigit():
        sid = int(song_arg)
        for i, s in enumerate(songs):
            if s.get("songId") == sid:
                return i, s
        if 0 <= sid < len(songs):
            return sid, songs[sid]
    raise SystemExit(f"Song {song_arg!r} not found in karaoke.json")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_exp = sub.add_parser("export", help="Export one song from karaoke.json to Aegisub .ass")
    p_exp.add_argument("karaoke", type=Path)
    p_exp.add_argument("--song", required=True, help="songId or 0-based song index")
    p_exp.add_argument("--out", type=Path, required=True)
    p_exp.add_argument("--audio", help="Audio file path to embed in [Aegisub Project Garbage]")
    p_exp.add_argument("--relative", action="store_true", help="Shift times relative to song.start")

    p_imp = sub.add_parser("import", help="Import edited .ass back into karaoke.json")
    p_imp.add_argument("ass", type=Path)
    p_imp.add_argument("--karaoke", type=Path, required=True)
    p_imp.add_argument("--song", required=True, help="songId or 0-based song index")

    args = ap.parse_args()
    if args.cmd == "export":
        doc = json.loads(args.karaoke.read_text(encoding="utf-8"))
        _, song = _find_song(doc, args.song)
        offset = float(song["start"]) if args.relative else 0.0
        ass_text = song_to_ass(song, audio_file=args.audio, offset_s=offset)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(ass_text, encoding="utf-8")
        print(f"Exported {song.get('titleEn')} ({len(song.get('lines', []))} lines) -> {args.out}")
    else:
        doc = json.loads(args.karaoke.read_text(encoding="utf-8"))
        idx, song = _find_song(doc, args.song)
        doc["songs"][idx] = import_ass_into_song(args.ass.read_text(encoding="utf-8"), song)
        doc.setdefault("source", {})["verified"] = True
        args.karaoke.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Imported {args.ass} into {args.karaoke} ({song.get('titleEn')})")


if __name__ == "__main__":
    main()
