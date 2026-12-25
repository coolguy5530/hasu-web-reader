#!/usr/bin/env python3
"""School Idol Stage's text in English, built from the game's own Japanese (#528, docs/school-idol-stage.md, "English").

One wording per term and clause. Each text is cut into sentences (。) and each sentence into segments at its commas; a
segment is a condition (〜とき, 〜たび, 〜場合: "when …"), a scope (このステージ中, このセクション中, N回の間) or an item (an effect,
its verb ending dropped), and the segments are put into English in the game's order from the tables in
data_cache/stage_text_en/: glossary.json (every term, one English each) and clauses.json (the condition, scope and item
patterns). An item "<term>を<value>" whose term is in the glossary needs no pattern of its own.

Names, numbers and titles are holes, so one pattern covers them all, and the numbers are never retyped: each English text
must use every number of its Japanese exactly once, or the run fails.

Reads the built public/data/idol-stage/ files (scripts/build_stage_data.py), not the dump; writes
public/data/idol-stage/en.json.

  uv run python -I scripts/translate_stage_text.py              # write en.json; fails listing what no pattern matches
  uv run python -I scripts/translate_stage_text.py --report     # coverage per category, and the unmatched segments by count
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data" / "idol-stage"
TABLES = ROOT / "data_cache" / "stage_text_en"
OUT = DATA / "en.json"

WIDE = str.maketrans("０１２３４５６７８９％＋－（）", "0123456789%+-()")
NUMBER = re.compile(r"(?<![\d⟦⟨])(?<!\d\.)[+-]?\d+(?:\.\d+)?%?")
# verb endings an item can carry before a comma or a full stop; patterns are written without them
ENDING = re.compile(r"(?:させる|させ|される|され|する|し)$")


def load(name: str) -> dict:
    return json.loads((TABLES / name).read_text())


GLOSSARY = load("glossary.json")
CLAUSES = load("clauses.json")
TITLES = {**json.loads((ROOT / "data_cache" / "hasu_song_titles.json").read_text())["titles"],
          **json.loads((ROOT / "data_cache" / "card_titles_en.json").read_text())["titles"]}


@dataclass
class Text:
    """A Japanese text with its holes: tokens like ⟨0⟩ (a number) or ⟦1⟧ (a name, title or list), and their English."""

    shaped: str
    values: dict[str, str] = field(default_factory=dict)
    kinds: dict[str, str] = field(default_factory=dict)

    def hole(self, kind: str, en: str) -> str:
        t = f"⟨{len(self.values)}⟩" if kind == "v" else f"⟦{len(self.values)}⟧"
        self.values[t] = en
        self.kinds[t] = kind
        return t


def join(names: list[str], word: str = "and") -> str:
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} {word} {names[-1]}"


def owners() -> list[tuple[str, str]]:
    """Everything a skill can name as whose cards or what kind of card: members, units, card kinds; longest first."""
    g = GLOSSARY
    pairs = [(k, v) for d in (g["names"], g["cards"]) for k, v in d.items() if k != "_"]
    pairs += [(k, v) for k, v in g["terms"].items() if k.endswith("カード") and k != "カード"]
    return sorted(pairs, key=lambda p: -len(p[0]))


OWNERS = owners()
OWNER = "|".join(re.escape(k) for k, _ in OWNERS)
MOODS = {k: GLOSSARY["terms"][k] for k in ("ハッピー", "ニュートラル", "メロウ")}


def shape(text: str) -> Text:
    """Holes for titles, songs, owner lists, moods and numbers, in that order (titles hold numbers and names)."""
    t = Text(text.translate(WIDE).replace("\n", "").replace(" ", " "))
    s = t.shaped.replace("$TargetValue$", "\x00")
    s = s.replace("$", "")
    s = s.replace("\x00", t.hole("target", "$TargetValue$"))

    def title(m: re.Match) -> str:
        name = m.group(1)
        en = GLOSSARY["terms"].get(name) or GLOSSARY["titles"].get(name) or TITLES.get(name) or TITLES.get(name.split("/")[0])
        return t.hole("title", f"《{en}》") if en else m.group(0)

    s = re.sub(r"《([^》]*)》", title, s)
    s = re.sub(r"\[([^\]]*)\]", lambda m: t.hole("title", f"[{TITLES.get(m.group(1), m.group(1))}]"), s)
    en = dict(OWNERS)

    def owner_list(m: re.Match) -> str:
        parts = re.findall(rf"(?:{OWNER})(?:のメンバー)?", m.group(0))
        names = [en[p.removesuffix("のメンバー")] + (" members" if p.endswith("のメンバー") else "") for p in parts]
        return t.hole("who", "/".join(names) if "/" in m.group(0) else join(names))

    s = re.sub(rf"(?:{OWNER})(?:のメンバー)?(?:[、/](?:{OWNER})(?:のメンバー)?)*", owner_list, s)
    mood = "|".join(MOODS)
    s = re.sub(rf"((?:{mood})(?:、(?:{mood}))+)いずれか",
               lambda m: t.hole("mood", join([MOODS[x] for x in m.group(1).split("、")], "or")), s)
    s = re.sub(mood, lambda m: t.hole("mood", MOODS[m.group(0)]), s)
    t.shaped = NUMBER.sub(lambda m: t.hole("v", m.group(0)), s)
    return t


# --- patterns ---------------------------------------------------------------------------------------------------------

SLOT = re.compile(r"\{(v|who|mood|title|target|term|effect)(\d?)\}|\[([^\]]*)\]")


def compile_pattern(ja: str) -> re.Pattern:
    """A pattern's Japanese as a regex: {v} {v2} … a number, {who} an owner list, {mood}, {title}, {term} a glossary term;
    [a|b] either; everything else literal."""
    out, at = [], 0
    for m in SLOT.finditer(ja):
        out.append(re.escape(ja[at:m.start()]))
        if m.group(3) is not None:
            out.append(f"(?:{'|'.join(re.escape(x) for x in m.group(3).split('|'))})")
        elif m.group(1) == "v":
            out.append(f"(?P<v{m.group(2)}>⟨\\d+⟩)")
        elif m.group(1) == "term":
            out.append(f"(?P<term{m.group(2)}>{TERM})")
        elif m.group(1) == "effect":
            out.append(f"(?P<effect{m.group(2)}>{EFFECT})")
        else:
            out.append(f"(?P<{m.group(1)}{m.group(2)}>⟦\\d+⟧)")
        at = m.end()
    out.append(re.escape(ja[at:]))
    return re.compile("".join(out))


TERMS = {k: v for k, v in GLOSSARY["terms"].items()}
TERM = "|".join(re.escape(k) for k in sorted(TERMS, key=len, reverse=True))
EFFECTS = {k: v for k, v in GLOSSARY["effects"].items() if k != "_"}
EFFECT = "|".join(re.escape(k) for k in sorted(EFFECTS, key=len, reverse=True))


def table(kind: str) -> list[tuple[re.Pattern, str, str]]:
    return [(compile_pattern(ja), en, ja) for ja, en in CLAUSES[kind]]


PATTERNS = {k: table(k) for k in ("conditions", "scopes", "items")}
PATTERNS["items"] = table("missions") + PATTERNS["items"]


def fill(en: str, m: re.Match, t: Text) -> str:
    """The English template with its slots filled: {v} as written, {v|abs} without its sign, {v|inc} increase/decrease by
    the sign, {term} from the glossary; names and titles stay holes until the end."""

    def one(x: re.Match) -> str:
        name, flt = x.group(1), x.group(2)
        val = m.group(name)
        if name.startswith("term"):
            return TERMS[val]
        if name.startswith("effect"):
            return EFFECTS[val]
        if flt == "abs":
            return val + "\x01abs"
        if flt == "s":
            return "" if t.values[val].lstrip("+-") == "1" else "s"
        if flt == "ord":
            n = int(t.values[val])
            return val + "\x01" + ("th" if n % 100 in (11, 12, 13) else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th"))
        if flt in SIGNED:
            return SIGNED[flt][t.values[val].startswith("-")]
        return val

    return re.sub(r"\{(\w+)(?:\|(\w+))?\}", one, en)


def match(kind: str, seg: str, t: Text) -> str | None:
    for p, en, _ in PATTERNS[kind]:
        m = p.fullmatch(seg)
        if m:
            used[kind, p.pattern] += 1
            return fill(en, m, t)
    return None


used: Counter = Counter()
# {v|inc}, {v|gain}, …: the word for a number by its sign
SIGNED = {"inc": ("increase", "decrease"), "gain": ("gain", "lose"), "more": ("more", "less")}


def segment(seg: str, t: Text) -> list[tuple[str, str]] | None:
    """One segment as (kind, English) parts: a condition, a scope or an item, or a condition or scope run into the rest
    without a comma."""
    for kind in ("conditions", "scopes"):
        en = match(kind, seg, t)
        if en is not None:
            return [(kind, en)]
    item = ENDING.sub("", seg)
    en = match("items", item, t) or match("items", seg, t)
    if en is not None:
        return [("items", en)]
    for kind in ("conditions", "scopes"):
        for p, en, _ in PATTERNS[kind]:
            m = re.match(p.pattern, seg)
            if m and m.end() < len(seg):
                rest = segment(seg[m.end():], t)
                if rest is not None:
                    used[kind, p.pattern] += 1
                    return [(kind, fill(en, m, t)), *rest]
    return None


# verbs a list of items says once: "increase A by 1 and B by 2"
SHARED = ("increase ", "decrease ", "gain ", "lose ", "recover ")


def items_list(items: list[str]) -> str:
    out = [items[0]]
    for prev, x in zip(items, items[1:]):
        verb = next((v for v in SHARED if x.startswith(v)), None)
        out.append(x.removeprefix(verb) if verb and prev.startswith(verb) else x)
    return join(out)


def sentence(parts: list[tuple[str, str]]) -> str:
    """The parts in the game's order: conditions and scopes lead what follows them, items are listed with "and". A
    condition after items starts a new sentence; a scope after items follows a semicolon."""
    s = ""
    items: list[str] = []
    glue = ""

    def flush() -> None:
        nonlocal s, items, glue
        if items:
            s += glue + items_list(items)
            items = []
            glue = "; "

    for kind, en in parts:
        if kind == "items":
            items.append(en)
            continue
        had = bool(items)
        flush()
        if not en:
            continue
        if had and kind == "conditions":
            s += ". "
            glue = ""
            en = en[:1].upper() + en[1:]
        s += glue + (en[:-1] + " " if en.endswith("~") else en + ", ")
        glue = ""
    flush()
    s = s.removesuffix(", ").strip()
    s = re.sub(r"\. (\w)", lambda m: ". " + m.group(1).upper(), s)
    return s[:1].upper() + s[1:] + ("" if s.endswith((".", "!", "?")) else ".")


def comma_split(s: str) -> list[str]:
    """At its commas, but not inside parentheses."""
    out, depth, cur = [], 0, ""
    for ch in s:
        depth += ch == "("
        depth -= ch == ")"
        if ch == "、" and depth == 0:
            out.append(cur)
            cur = ""
        else:
            cur += ch
    return [*out, cur]


@dataclass
class Result:
    en: str | None
    missing: list[str]


def translate(text: str) -> Result:
    t = shape(text)
    missing: list[str] = []
    sentences = []
    for raw in re.split(r"。", t.shaped):
        raw = re.sub(r"^(?:さらに|また)、?", "", raw.strip())
        if not raw:
            continue
        parts: list[tuple[str, str]] = []
        segs: list[str] = []
        for seg in comma_split(raw):
            if segs and seg.startswith(("または", "かつ")):
                segs[-1] += "、" + seg
            else:
                segs.append(seg)
        lead = ""
        for seg in segs:
            seg = seg.strip()
            if not seg:
                continue
            # a list shares its modifier: 次に使用するAを+1、Bを+2 is the next A and the next B
            if lead and re.match(EFFECT, seg):
                seg = lead + seg
            m = re.match(rf"(.*(?:使用する|使用による|使用の))(?:{EFFECT})", seg)
            lead = m.group(1) if m else ""
            got = segment(seg, t)
            if got is None:
                missing.append(seg)
            else:
                parts += got
        sentences.append(sentence(parts))
    if missing:
        return Result(None, [readable(m, t) for m in missing])
    en = " ".join(sentences)
    numbers = [k for k, kind in t.kinds.items() if kind == "v"]
    count = Counter(re.findall(r"⟨\d+⟩", en))
    wrong = [k for k in numbers if count[k] != 1]
    if wrong:
        raise ValueError(f"numbers used {[count[k] for k in wrong]} times in {en!r} for {text!r}")

    def value(m: re.Match) -> str:
        v = t.values[m.group(1)]
        return v.lstrip("+-") if m.group(2) == "abs" else v + (m.group(2) or "")

    en = re.sub(r"(⟨\d+⟩|⟦\d+⟧)(?:\x01(\w+))?", value, en)
    return Result(en, [])


def readable(seg: str, t: Text) -> str:
    """A segment as a pattern would be written: holes back as {v}, {who}, {mood}, {title}."""
    return re.sub(r"⟨\d+⟩|⟦\d+⟧", lambda m: "{" + t.kinds[m.group(0)] + "}", seg)


# --- the texts --------------------------------------------------------------------------------------------------------


def texts() -> dict[str, dict[str, str]]:
    """Every Japanese text by category, keyed as en.json keys them."""
    cards = json.loads((DATA / "cards.json").read_text())
    sections = json.loads((DATA / "sections.json").read_text())
    return {
        "skills": {k: s["text"] for k, s in cards["skills"].items()},
        "sections": {str(i): s["text"] for i, s in enumerate(sections["sections"])},
        "lives": {k: s["text"] for k, s in sections["lives"].items()},
        "gradeSkills": {k: s["text"] for k, s in sections["gradeSkills"].items()},
        "missions": {m["text"]: m["text"] for ms in cards["missions"].values() for m in ms},
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--report", action="store_true", help="coverage per category and the unmatched segments by count")
    ap.add_argument("--show", type=int, default=40, help="how many unmatched segments to list")
    args = ap.parse_args()
    out: dict[str, dict[str, str]] = {}
    unmatched: Counter = Counter()
    for cat, ts in texts().items():
        done = {}
        for key, ja in ts.items():
            r = translate(ja)
            if r.en is None:
                unmatched.update(r.missing)
            else:
                done[key] = r.en
        out[cat] = done
        print(f"{cat}: {len(done)}/{len(ts)}")
    if unmatched:
        print(f"\n{len(unmatched)} segments no pattern matches ({sum(unmatched.values())} uses):")
        for seg, n in unmatched.most_common(args.show):
            print(f"  {n:4}  {seg}")
    if args.report:
        dead = [ja for kind in PATTERNS for p, _, ja in PATTERNS[kind] if not used[kind, p.pattern]]
        print(f"\n{len(dead)} patterns nothing used:", *dead[:20], sep="\n  ")
    if unmatched:
        sys.exit(1)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    print("wrote", OUT.relative_to(ROOT))


if __name__ == "__main__":
    main()
