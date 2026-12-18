#!/usr/bin/env python3
"""Which hand props the story's motions are played with: public/data/motion_items.json, for the character viewer.

No game file links a motion to a prop: a script attaches a prop to a character ([キャラ小物直接表示] / [キャラ小物表示],
build_scenarios.py's char_item events) and plays motions on her, separately. This counts, over every story part
(public/data/scenarios/*.json), each play of a motion on a character (from its characterState: the motion command that
started it) and the props she held while it played. A prop held in at least SHARE of a motion's plays goes with it:
per character, and for the motion as a whole (for a character who never played it with one); both only from
MIN_PLAYS plays up, as a prop seen in a single play may just have been left in her hand by the motion before. Each prop keeps the attach the scripts used most (its bone or socket and its local transform).

Output, per motion id with a prop:
  {"plays": n, "props": [item...], "byCharacter": {"1031": {"plays": n, "props": [item...]}}}
where item is the scenario's CharacterItemState (id, glbUrl, extraGlbUrls, textureMap, bone, socketPath, position,
rotation, scale; empty ones and textureDir left out) plus "share" (the part of the plays it was held in).

Usage:
  uv run scripts/build_motion_items.py [--scenarios public/data/scenarios] [--out public/data/motion_items.json]
"""

from __future__ import annotations

import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHARE = 0.5
# a prop seen in one play may only have been left in her hand by the motion before
MIN_PLAYS = 2
ITEM_FIELDS = ["id", "glbUrl", "extraGlbUrls", "textureDir", "textureMap", "bone", "socketPath", "position", "rotation", "scale"]


def states(part: dict):
    """Every character state in a part, in order: each line's stateBefore, then its events' characterState."""
    for turn in part.get("turns", []):
        for name, cs in (turn.get("stateBefore") or {}).get("characters", {}).items():
            yield cs
        for key in ("preEvents", "intraEvents"):
            for ev in turn.get(key) or []:
                cs = ev.get("characterState")
                if cs:
                    yield cs


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scenarios", default=str(ROOT / "public" / "data" / "scenarios"))
    ap.add_argument("--out", default=str(ROOT / "public" / "data" / "motion_items.json"))
    args = ap.parse_args()

    # one play = (part, character, the motion command that started it); the props held at any point in it
    plays: dict[tuple, dict] = {}
    for path in sorted(Path(args.scenarios).glob("*.json")):
        part = json.loads(path.read_text(encoding="utf-8"))
        for cs in states(part):
            motion, cid = cs.get("motionId"), cs.get("characterId")
            if not motion or not cid:
                continue
            key = (path.stem, cs.get("name"), cs.get("motionCmd") or f"{motion}@{cs.get('motionStartTurn')}")
            play = plays.setdefault(key, {"motion": motion, "cid": cid, "items": {}})
            for item in (cs.get("items") or {}).values():
                if item.get("id") and item.get("glbUrl"):
                    play["items"].setdefault(item["id"], item)

    def tally(group: list[dict]):
        if len(group) < MIN_PLAYS:
            return []
        held = Counter()
        attach: dict[str, Counter] = defaultdict(Counter)
        sample: dict[tuple, dict] = {}
        for p in group:
            for pid, item in p["items"].items():
                held[pid] += 1
                place = json.dumps([item.get("bone"), item.get("socketPath"), item.get("position"), item.get("rotation"), item.get("scale")])
                attach[pid][place] += 1
                sample[(pid, place)] = item
        out = []
        for pid, n in held.most_common():
            share = n / len(group)
            if share < SHARE:
                continue
            item = sample[(pid, attach[pid].most_common(1)[0][0])]
            # empty fields left out (the viewer's defaults); a raw-data prop has no texture map
            kept = {k: item.get(k) for k in ITEM_FIELDS if item.get(k) not in (None, "", [], {})}
            kept.pop("textureDir", None)
            out.append({**kept, "share": round(share, 2)})
        return out

    by_motion: dict[str, list[dict]] = defaultdict(list)
    for p in plays.values():
        by_motion[p["motion"]].append(p)
    result = {}
    for motion, group in sorted(by_motion.items()):
        by_cid: dict[int, list[dict]] = defaultdict(list)
        for p in group:
            by_cid[p["cid"]].append(p)
        chars = {str(cid): {"plays": len(g), "props": props} for cid, g in sorted(by_cid.items()) if (props := tally(g))}
        overall = tally(group)
        if chars or overall:
            result[motion] = {"plays": len(group), "props": overall, "byCharacter": chars}
    Path(args.out).write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(plays)} plays of {len(by_motion)} motions; {len(result)} with props -> {args.out}")


if __name__ == "__main__":
    main()
