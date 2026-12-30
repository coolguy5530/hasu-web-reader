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
public/data/idol-stage/en.json: the English of the skills', sections', stage and grade skills' and challenges' texts, the
names, songs and places, and the screens' words (the Live Grand Prix's from grandprix.json too), each keyed by a hash of the game's Japanese (key()), so the page and the
live look up what they show.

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
from functools import lru_cache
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
RHYTHM = load("rhythm.json")  # the rhythm game's own patterns, tried before CLAUSES' for its skills
TITLES = {**json.loads((ROOT / "data_cache" / "hasu_song_titles.json").read_text())["titles"],
          **json.loads((ROOT / "data_cache" / "card_titles_en.json").read_text())["titles"]}


@dataclass
class Text:
    """A Japanese text with its holes: tokens like ⟨0⟩ (a number) or ⟦1⟧ (a name, title or list), and their English."""

    shaped: str
    values: dict[str, str] = field(default_factory=dict)
    kinds: dict[str, str] = field(default_factory=dict)
    # an owner hole's names one by one, each with what it is (who_as()): "one" a member or unit, "group" a unit's
    # members, "card" a kind of card ("Dress Card", said "Dress Cards" for them all), "named" one card
    who: dict[str, list[tuple[str, str]]] = field(default_factory=dict)
    # a card's own skill text (table(): its patterns' third column)
    card: bool = False
    # the rhythm game's skill text (rhythm.json's patterns first)
    rhythm: bool = False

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
    pairs = [(k, v) for d in (g["fullNames"], g["names"], g["cards"]) for k, v in d.items() if k != "_"]
    pairs += [(k, v) for k, v in g["terms"].items() if k.endswith("カード") and k != "カード"]
    return sorted(pairs, key=lambda p: -len(p[0]))


OWNERS = owners()
OWNER = "|".join(re.escape(k) for k, _ in OWNERS)
CARD_KINDS = {k for k in GLOSSARY["cards"] if k != "_"} | {k for k in GLOSSARY["terms"] if k.endswith("カード") and k != "カード"}


def who_as(people: list[tuple[str, str]], form: str) -> str:
    """An owner list as a pattern's {who|form} says it: "pl" kinds of card in the plural (used by Kaho and Dress Cards);
    "cards" / "skills" the members' cards or skills and the kinds of card (Kaho and Ginko's cards and Dress Cards);
    "either" each one's, with "or" (Kozue's or Ginko's skill, a DOLLCHESTRA member's skill: a skill of one of them, not
    one they share)."""
    def pl(n: str, k: str) -> str:
        return n + "s" if k == "card" else n

    if form == "pl":
        return join([pl(n, k) for n, k in people])
    if form in ("cards", "skills"):
        own = [n for n, k in people if k in ("one", "group")]
        rest = [pl(n, k) for n, k in people if k not in ("one", "group")]
        return join(([f"{join(own)}'s {form}"] if own else []) + rest)
    if form == "either":
        return join([f"a {n.removesuffix(' members')} member's" if k == "group" else f"a {n}'s" if k == "card" else f"{n}'s"
                     for n, k in people], "or")
    raise ValueError(form)


def plural(people: list[tuple[str, str]] | None) -> bool:
    return people is not None and (len(people) > 1 or people[0][1] in ("group", "card"))
MOODS = {k: GLOSSARY["terms"][k] for k in ("ハッピー", "ニュートラル", "メロウ")}


def shape(text: str) -> Text:
    """Holes for titles, songs, owner lists, moods and numbers, in that order (titles hold numbers and names)."""
    t = Text(text.translate(WIDE).replace("\n", "").replace(" ", " "))
    s = t.shaped
    if "$TargetValue$" in s:
        s = s.replace("$TargetValue$", "\x00").replace("$", "").replace("\x00", t.hole("target", "$TargetValue$"))
    s = s.replace("$", "")
    # a list of main effects is one hole's worth of words: メイン効果がA、Bのスキル
    while (m := re.search(r"(メイン効果が[^、。のを]*)、(?=[^。を]*?のスキル)", s)):
        s = s[:m.start()] + m.group(1) + "・" + s[m.end():]
    # and generations' members are one list: 102期生、103期生のスキル
    s = re.sub(r"(\d+期生)、(?=\d+期生)", r"\1と", s)

    def title(m: re.Match) -> str:
        name = m.group(1)
        en = GLOSSARY["terms"].get(name) or GLOSSARY["titles"].get(name) or TITLES.get(name) or TITLES.get(name.split("/")[0])
        return t.hole("title", f"《{en}》") if en else m.group(0)

    full = "|".join(re.escape(k) for k in GLOSSARY["fullNames"] if k != "_")

    def pair_card(m: re.Match) -> str:
        en = f"Pair Card [{TITLES.get(m.group(1), m.group(1))}] {GLOSSARY['fullNames'][m.group(2)]}"
        tok = t.hole("who", en)
        t.who[tok] = [(en, "named")]
        return tok

    s = re.sub(rf"ペアカード\[([^\]]*)\]({full})", pair_card, s)
    s = re.sub(r"《([^》]*)》", title, s)
    s = re.sub(r"\[([^\]]*)\]", lambda m: t.hole("title", f"[{TITLES.get(m.group(1), m.group(1))}]"), s)
    en = dict(OWNERS)

    def owner_list(m: re.Match) -> str:
        parts = re.findall(rf"(?:{OWNER})(?:のメンバー)?", m.group(0))
        people = [owner(p) for p in parts]
        if "/" in re.sub(rf"(?:{OWNER})(?:のメンバー)?", "", m.group(0)):  # all of A/B/C: said as the game writes it
            people = [("/".join(n for n, _ in people), "one")]
        tok = t.hole("who", join([n for n, _ in people]))
        t.who[tok] = people
        return tok

    def owner(p: str) -> tuple[str, str]:
        base = p.removesuffix("のメンバー")
        if p != base:
            return f"{en[base]} members", "group"
        if base in CARD_KINDS:
            return en[base], "card" if en[base].endswith(" Card") else "named"
        return en[base], "one"

    s = re.sub(rf"(?:{OWNER})(?:のメンバー)?(?:[、/](?:{OWNER})(?:のメンバー)?)*", owner_list, s)
    # a pair card in a list of other owners: one list
    while (m := re.search(r"(⟦\d+⟧)、(⟦\d+⟧)", s)) and t.kinds[m.group(1)] == t.kinds[m.group(2)] == "who":
        a, b = m.group(1), m.group(2)
        tok = t.hole("who", join([t.values[a], t.values[b]]))
        t.who[tok] = t.who[a] + t.who[b]
        s = s[:m.start()] + tok + s[m.end():]
    mood = "|".join(MOODS)
    s = re.sub(rf"((?:{mood})(?:、(?:{mood}))+)(?:いずれか)?",
               lambda m: t.hole("mood", join([MOODS[x] for x in m.group(1).split("、")], "or")), s)
    s = re.sub(mood, lambda m: t.hole("mood", MOODS[m.group(0)]), s)
    t.shaped = NUMBER.sub(lambda m: t.hole("v", m.group(0)), s)
    return t


# --- patterns ---------------------------------------------------------------------------------------------------------

SLOT = re.compile(r"\{(v|who|mood|title|target|term|effect)(\d?)\}|\[([^\]]*)\]")


def compile_pattern(ja: str) -> re.Pattern:
    """A pattern's Japanese as a regex: {v} {v2} … a number, {who} an owner list, {mood}, {title}, {term} a glossary term;
    [a|b] either; everything else literal."""
    if re.search(r"\[[^\]]*[\[{]", ja):
        raise ValueError(f"no slots or brackets inside [a|b]: {ja}")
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
# what can stand bare in a list that shares the next segment's verb (not the scopes the glossary also holds)
NOUN = "|".join(re.escape(k) for k in sorted([*TERMS, *EFFECTS], key=len, reverse=True) if not k.startswith("この"))


def table(kind: str, src: dict = CLAUSES) -> list[tuple[re.Pattern, str, str, str]]:
    """(regex, English, Japanese, English in a card's own text): a pattern's third column is how a card says it of itself
    ("when you use this card" for スキル使用時), where a section effect or a grade skill says it of every skill."""
    return [(compile_pattern(ja), en, ja, card[0] if card else en) for ja, en, *card in src.get(kind, [])]


PATTERNS = {k: table(k) for k in ("conditions", "scopes", "items", "notes")}
PATTERNS["items"] = table("missions") + PATTERNS["items"]
# the rhythm game's skills: its own patterns, then the ones the two games share
RHYTHM_PATTERNS = {k: table(k, RHYTHM) + v for k, v in PATTERNS.items()}


def fill(en: str, m: re.Match, t: Text) -> str:
    """The English template with its slots filled: {v} as written, {v|abs} without its sign, {v|inc} increase/decrease by
    the sign, {term} from the glossary, {who|uses} the verb that agrees with the list; names and titles stay holes until
    the end ({who|pl}, {who|cards}, {who|skills}, {who|either}: who_as())."""

    def one(x: re.Match) -> str:
        name, flt = x.group(1), x.group(2)
        val = m.group(name)
        if name.startswith("term"):
            return TERMS[val]
        if name.startswith("effect"):
            return EFFECTS[val]
        if name.startswith("who") and flt:
            if flt == "uses":  # the verb after the list: Kaho uses, Kaho and Sayaka use
                return "use" if plural(t.who.get(val)) else "uses"
            return val + "\x01" + flt
        if flt in ("abs", "every", "next"):
            return val + "\x01" + flt
        if flt == "s":
            return "" if t.values[val].lstrip("+-") == "1" else "s"
        if flt == "ord":
            return val + "\x01" + ordinal(int(t.values[val])).removeprefix(t.values[val])
        if flt in SIGNED:
            return SIGNED[flt][t.values[val].startswith("-")]
        return val

    return re.sub(r"\{(\w+)(?:\|(\w+))?\}", one, en)


def match(kind: str, seg: str, t: Text) -> str | None:
    for p, en, _, own in (RHYTHM_PATTERNS if t.rhythm else PATTERNS)[kind]:
        m = p.fullmatch(seg)
        if m:
            used[kind, p.pattern] += 1
            return fill(own if t.card else en, m, t)
    return None


used: Counter = Counter()
# {v|inc}, {v|gain}, …: the word for a number by its sign
SIGNED = {"inc": ("increase", "decrease"), "gain": ("gain", "lose"), "more": ("more", "less")}


def segment(seg: str, t: Text) -> list[tuple[str, str]] | None:
    """One segment as (kind, English) parts: a condition, a scope or an item, or a condition or scope run into the rest
    without a comma; a note in brackets at its end, "(最大+5)", is put into English on its own and follows it."""
    got = plain_segment(seg, t)
    bare = ENDING.sub("", seg)
    note = re.search(r"\(([^()]*)\)$", bare)
    if got is not None or not note or note.start() == 0:
        return got
    en = match("notes", note.group(1), t)
    rest = segment(bare[:note.start()], t) if en is not None else None
    if rest is None:
        return None
    kind, last = rest[-1]
    return [*rest[:-1], (kind, f"{last} ({en})")]


def plain_segment(seg: str, t: Text) -> list[tuple[str, str]] | None:
    for kind in ("conditions", "scopes"):
        en = match(kind, seg, t)
        if en is not None:
            return [(kind, en)]
    item = ENDING.sub("", seg)
    en = match("items", item, t) or match("items", seg, t)
    if en is not None:
        return [("items", en)]
    for kind in ("conditions", "scopes"):
        for p, en, _, own in (RHYTHM_PATTERNS if t.rhythm else PATTERNS)[kind]:
            m = re.match(p.pattern, seg)
            if m and m.end() < len(seg):
                rest = segment(re.sub(r"^さらに", "", seg[m.end():]), t)
                if rest is not None:
                    used[kind, p.pattern] += 1
                    return [(kind, fill(own if t.card else en, m, t)), *rest]
    return None


# verbs a list of items says once: "increase A by 1 and B by 2"; not after "worth …" ("gain Skill Hearts worth 5 Beat
# Hearts and 10 Voltage Pt." reads as Skill Hearts worth both)
SHARED = ("increase ", "decrease ", "gain ", "lose ", "recover ")
# "the higher X, the more Y": a sentence of its own, as an "and" after it would read as part of the Y
COMPARATIVE = re.compile(r"the (?:more|less|higher|lower|further|stronger|weaker|shorter|longer)\b")
# A 1種類(合計2枚)、B 1種類(合計1枚)を山札に追加: the kinds before the last are said inside its "add … to the draw pile"
KINDS = re.compile(r"⟨\d+⟩ kinds? of .*\)")
TO_PILE = " to the draw pile"
# the card names itself "this card", as Yu-Gi-Oh!'s card text does, not a bare "it"; said once for items in a row
SELF = "this card "


def items_list(items: list[str]) -> str:
    kinds: list[str] = []
    merged: list[str] = []
    for x in items:
        if KINDS.fullmatch(x):
            kinds.append(x)
            continue
        if kinds and x.startswith("add ") and TO_PILE in x:
            at = x.index(TO_PILE)
            x = "add " + join(kinds + [x[4:at]]) + x[at:]
            kinds = []
        merged += kinds + [x]
        kinds = []
    merged += kinds
    groups: list[list[str]] = []
    for prev, x in zip([None, *merged], merged):
        if prev is None or COMPARATIVE.match(x) or COMPARATIVE.match(prev):
            groups.append([x])
            continue
        if prev.startswith(SELF) and x.startswith(SELF):  # "this card is set on the stage and absorbs …"
            x = x.removeprefix(SELF)
        elif "this card" in prev and x.startswith("this card's "):  # "decrease this card's AP cost and its effect grows"
            x = "its " + x.removeprefix("this card's ")
        verb = next((v for v in SHARED if x.startswith(v)), None)
        groups[-1].append(x.removeprefix(verb) if verb and prev.startswith(verb) and " worth " not in prev else x)
    out = [join(g) for g in groups]
    return ". ".join([out[0], *(g[:1].upper() + g[1:] for g in out[1:])])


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
            s += " " if s.endswith(".") else ". "
            glue = ""
            en = en[:1].upper() + en[1:]
        s += glue + (en[:-1] + " " if en.endswith("~") else en + ", ")
        glue = ""
    flush()
    s = s.removesuffix(", ").strip()
    return s[:1].upper() + s[1:] + ("" if s.endswith((".", "!", "?")) else ".")


# where a comma doesn't end a segment: before または, かつ and the EX of "special appeal, EX special appeal"; after a
# word that only makes sense with what follows (方向に, を持つ, 高い, 多い, the と of "drawn and …", このスキルを2回、8回)
JOINS_NEXT = ("または", "かつ", "EXスペシャルアピール")
JOINS_PREV = ("方向に", "を持つ", "高い", "多い", "時と", "メンタル自然減少", "獲得量が")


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


# the rhythm game's members by full name, said by given name as everywhere else (Kaho, not Kaho Hinoshita)
GIVEN = {full.replace(" ", ""): given for full in GLOSSARY["fullNames"] if full != "_"
         for given in GLOSSARY["names"] if given != "_" and full.endswith(given)}


FULL_NAMES = sorted(GIVEN, key=len, reverse=True)
GIVEN_RX = "|".join(re.escape(k) for k in sorted((k for k in GLOSSARY["names"] if k != "_"), key=len, reverse=True))
TRIGGER = re.compile(r"【([^】]*)】")


def rhythm_text(text: str) -> str:
    """The rhythm game's layout in the card game's: ／ a sentence break (or, between names, a list), 「Xに所属するメンバーと
    A、B」 one list, full names as given names. Its 【…に発動】 is left out: translate() puts it before the whole text."""
    s = TRIGGER.sub("", text)
    s = s.replace("に所属するメンバー", "のメンバー").replace("のメンバーと", "のメンバー、")
    for full in FULL_NAMES:
        s = s.replace(full, GIVEN[full])
    s = re.sub(rf"({GIVEN_RX})／(?=(?:{GIVEN_RX}))", r"\1、", s)
    return s.replace("／", "。")


@lru_cache(maxsize=None)  # the card pages ask for each level text many times over
def translate(text: str, card: bool = False, rhythm: bool = False) -> Result:
    """A text in English; `card` for a card's own skill text, which says "this card" where a section effect or a grade
    skill speaks of every skill (table()); `rhythm` for the rhythm game's skills (rhythm.json, rhythm_text())."""
    t = shape(rhythm_text(text) if rhythm else text)
    t.card = card
    t.rhythm = rhythm
    # the rhythm game's 【…に発動】 times the whole skill, so it leads all of it: "When FEVER starts: Gain …. If …, …."
    trigger = (m := TRIGGER.match(text)) and rhythm and match("conditions", m.group(1), t)
    missing: list[str] = []
    sentences = []
    for raw in re.split(r"。", re.sub(r"。(\([^)]*\))", r"\1。", t.shaped)):
        raw = re.sub(r"^(?:さらに|また)、?", "", raw.strip())
        if not raw:
            continue
        parts: list[tuple[str, str]] = []
        segs: list[str] = []
        for seg in comma_split(raw):
            if segs and (seg.startswith(JOINS_NEXT) or segs[-1].endswith(JOINS_PREV) or re.fullmatch(r"このスキルを⟨\d+⟩回|デッキ枚数が⟨\d+⟩枚以上", segs[-1])):
                segs[-1] += "、" + seg
            else:
                segs.append(seg)
        lead = ""
        nouns: list[str] = []  # bare terms sharing the next segment's verb: AP、ボルテージ、メンタルを無限に
        for seg in segs:
            seg = re.sub(r"^(?:さらに|また)、?", "", seg.strip())
            if not seg:
                continue
            # a list shares its modifier: 次に使用するAを+1、Bを+2 is the next A and the next B
            if lead and re.match(EFFECT, seg):
                seg = lead + seg
            m = re.match(rf"(.*(?:使用する|使用による|使用の))(?:{EFFECT})", seg)
            lead = m.group(1) if m and "⟨" not in m.group(1) else ""  # a number is said once
            noun = re.fullmatch(rf"(?:(⟦\d+⟧)の?使用による)?({NOUN})", seg)
            if noun:
                nouns.append(({**TERMS, **EFFECTS}[noun.group(2)], noun.group(1)))
                continue
            got = segment(seg, t)
            if got is None:
                missing.append(seg)
                continue
            head = re.match(rf"(?:(⟦\d+⟧)の?使用による)?({NOUN})", seg)
            if nouns and head and got[0][0] == "items":
                last = {**TERMS, **EFFECTS}[head.group(2)]
                # all from the item's own owner: "A, B and C from Dress Cards", not "from Dress Cards" after each
                same = head.group(1) and all(w and t.values[w] == t.values[head.group(1)] for _, w in nouns)
                words = [n if same or not w else f"{n} from {w}\x01pl" for n, w in nouns]
                got[0] = ("items", got[0][1].replace(last, join(words + [last]), 1))
                nouns = []
            if nouns:
                missing.append("、".join(n for n, _ in nouns))
                nouns = []
            parts += got
        sentences.append(sentence(parts))
    if missing:
        return Result(None, [readable(m, t) for m in missing])
    en = " ".join(sentences)
    if trigger:
        en = f"{trigger[:1].upper()}{trigger[1:]}: {en}"
    numbers = [k for k, kind in t.kinds.items() if kind == "v"]
    count = Counter(re.findall(r"⟨\d+⟩", en))
    wrong = [k for k in numbers if count[k] != 1]
    if wrong:
        raise ValueError(f"numbers used {[count[k] for k in wrong]} times in {en!r} for {text!r}")

    def value(m: re.Match) -> str:
        tok, form = m.group(1), m.group(2)
        v = t.values[tok]
        if t.kinds[tok] == "who" and form:
            return who_as(t.who[tok], form)
        if t.kinds[tok] == "v":
            v = grouped(v)
        if form == "every":  # for each card, for every 3 cards
            return "each" if v.lstrip("+-") == "1" else f"every {v.lstrip('+')}"
        if form == "next":  # the next skill, the next 3 skills
            return "next" if v.lstrip("+-") == "1" else f"next {v.lstrip('+')}"
        return v.lstrip("+-") if form == "abs" else v + (form or "")

    en = re.sub(r"(⟨\d+⟩|⟦\d+⟧)(?:\x01(\w+))?", value, en)
    en = re.sub(r"(s)'s\b", r"\1'", en)  # Cerise Bouquet members' skill
    return Result(en, [])


def readable(seg: str, t: Text) -> str:
    """A segment as a pattern would be written: holes back as {v}, {who}, {mood}, {title}."""
    return re.sub(r"⟨\d+⟩|⟦\d+⟧", lambda m: "{" + t.kinds[m.group(0)] + "}", seg)


# --- the card pages: one template for every level -----------------------------------------------------------------

DIGITS = re.compile(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?")
PLAIN = re.compile(r"\d+(?:\.\d+)?")  # a number in the Japanese, as englishAt reads it


def grouped(v: str) -> str:
    """Thousands separators in a number of five digits or more, 102,000 (src/gacha/cardDetail.ts englishAt does the same
    for the numbers it fills in); the game writes 102000."""
    return re.sub(r"(?<![.\d])\d{5,}", lambda m: f"{int(m.group(0)):,}", v)


def card_template(levels: list[str], rhythm: bool = False) -> str | None:
    """A skill's text at every level as one template for the card pages (src/gacha/cardDetail.ts englishAt): each level's
    English, with the numbers that change with the level as {k}, the k-th $…$ number of that level's Japanese (its digits
    only: signs and % stay in the words). Every level is checked: the template filled with its numbers has to give its own
    English, or there's no template (None). Numbers are compared without their thousands separators (grouped())."""
    ens = []
    for ja in levels:
        r = translate(ja, True, rhythm)
        if r.en is None:
            return None
        ens.append(r.en)
    values = [[(PLAIN.search(v) or [v])[0] for v in re.findall(r"\$([^$]*)\$", ja.translate(WIDE))] for ja in levels]
    numbers = [DIGITS.findall(en) for en in ens]
    if len({len(n) for n in numbers}) != 1 or len({len(v) for v in values}) != 1:
        return None
    def same(a: str, b: str) -> bool:
        try:
            return float(a.replace(",", "")) == float(b.replace(",", ""))
        except ValueError:  # a $…$ value with no number in it
            return a == b

    holes: dict[int, int] = {}
    for i in range(len(numbers[-1])):
        seq = [n[i] for n in numbers]
        if all(same(x, seq[0]) for x in seq):
            continue
        k = next((k for k in range(len(values[-1])) if all(same(v[k], x) for v, x in zip(values, seq))), None)
        if k is None:
            return None
        holes[i] = k
    out, at = [], 0
    for i, m in enumerate(DIGITS.finditer(ens[-1])):
        out.append(ens[-1][at:m.start()].replace("{", "{{").replace("}", "}}"))
        out.append(f"{{{holes[i]}}}" if i in holes else m.group(0))
        at = m.end()
    out.append(ens[-1][at:].replace("{", "{{").replace("}", "}}"))
    tpl = "".join(out)

    def fill(v: list[str]) -> str:
        return re.sub(r"\{(\d+)\}|\{\{|\}\}", lambda m: grouped(v[int(m.group(1))]) if m.group(1) else m.group(0)[0], tpl)

    return tpl if all(fill(v) == en for v, en in zip(values, ens)) else None


def card_templates(levels: list[str], rhythm: bool = False) -> str | list[list] | None:
    """card_template() for all the levels, or, where a level adds a clause, one per run of levels: [[from level, template],
    ...] (the page takes the last whose level it has reached). None if a level has no English. `rhythm` for the rhythm
    game's skills."""
    if not levels:
        return None
    whole = card_template(levels, rhythm)
    if whole is not None:
        return whole
    runs: list[list] = []
    start = 0
    while start < len(levels):
        end = start + 1
        tpl = card_template(levels[start:end], rhythm)
        if tpl is None:
            return None
        while end < len(levels) and (longer := card_template(levels[start:end + 1], rhythm)) is not None:
            tpl, end = longer, end + 1
        runs.append([start + 1, tpl])
        start = end
    return runs


# --- names -----------------------------------------------------------------------------------------------------------

NAMES = load("names.json")
WORDS = {k: v for k, v in NAMES["words"].items()}
KATAKANA = re.compile(r"[ァ-ヶー]+")


def split_katakana(run: str) -> list[str] | None:
    """A katakana run as words of the table, covering it exactly, in as few words as can be."""
    best: list[list[str] | None] = [[]] + [None] * len(run)
    for i in range(1, len(run) + 1):
        for j in range(i):
            w = run[j:i]
            if best[j] is not None and w in WORDS and (best[i] is None or len(best[j]) + 1 < len(best[i])):
                best[i] = [*best[j], w]
    return best[-1]


def ordinal(n: int) -> str:
    return f"{n}{'th' if n % 100 in (11, 12, 13) else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def song_title(ja: str) -> str:
    """The official English title (hasu_song_titles.json, card_titles_en.json, names.json's other Love Live! songs) with its
    version in English; a song with no English title in them keeps its Japanese one."""
    s = ja.replace("\xa0", " ")
    m = re.fullmatch(r"(.*?)[（(](.*)Ver\.[）)]", s)  # a name has had its brackets made ASCII
    base, ver = (m.group(1), m.group(2).strip()) if m else (s, None)
    en = TITLES.get(base) or TITLES.get(base.replace(" ", "\xa0")) or NAMES["songs"].get(base) or base
    if ver is not None:
        ver = re.sub(r"(\d+)人", r"\1-member ", ver)
        ver = re.sub(r"(\d+)期", lambda x: ordinal(int(x.group(1))) + " term ", ver)
        en += f" ({re.sub(' +', ' ', ver).strip()} ver.)"
    return en


def name(ja: str) -> Result:
    """A name in English: a pattern of names.json, or its parts one by one (titles, full names and given names, glossary
    terms, then katakana runs split into words). Anything Japanese left over is reported."""
    s = ja.translate(WIDE).replace("\xa0", " ")
    if ja in TITLES or s in TITLES:  # a skill named for its card
        return Result(TITLES.get(ja) or TITLES[s], [])
    for rx, en in NAMES["replace"]:
        s = re.sub(rx, lambda m: re.sub(r"\{(\d)\|ord\}", lambda x: ordinal(int(m.group(int(x.group(1))))),
                                      re.sub(r"\{(\d)\}", lambda x: m.group(int(x.group(1))) or "", en)), s)
    kept: list[str] = []  # titles, put back at the end: a song with no English title may stay Japanese

    def keep(en: str) -> str:
        kept.append(en)
        return f"\x02{len(kept) - 1}\x03"

    s = re.sub(r"《([^》]*)》", lambda m: " " + keep(f"《{GLOSSARY['titles'].get(m.group(1)) or GLOSSARY['terms'].get(m.group(1)) or song_title(m.group(1))}》") + " ", s)
    s = re.sub(r"\[([^\]]*)\]", lambda m: keep(f"[{song_title(m.group(1))}]") + " ", s)
    s = re.sub(r"『([^』]*)』", lambda m: keep(f"“{song_title(m.group(1))}”"), s)
    people = {**{k: v for k, v in GLOSSARY["fullNames"].items() if k != "_"},
              # the rhythm game writes full names without the space: アピールアップ（乙宗梢）
              **{k.replace(" ", ""): v for k, v in GLOSSARY["fullNames"].items() if k != "_"},
              **{k: v for k, v in GLOSSARY["names"].items() if k != "_" and not KATAKANA.fullmatch(k)}}
    for k in sorted(people, key=len, reverse=True):
        s = s.replace(k, f" {people[k]} ")
    words = {k: v for k, v in {**TERMS, **EFFECTS}.items() if not KATAKANA.fullmatch(k) and not k.startswith("この")}
    for k in sorted(words, key=len, reverse=True):
        s = s.replace(k, f" {words[k]} ")
    missing: list[str] = []

    def kata(m: re.Match) -> str:
        parts = split_katakana(m.group(0))
        if parts is None:
            missing.append(m.group(0))
            return m.group(0)
        return " " + " ".join(WORDS[w] for w in parts) + " "

    s = KATAKANA.sub(kata, s)
    s = s.replace("：", ": ").replace("＆", "&").replace("&", " & ").replace("＊", "*")
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r" ([:/)\],!?.])", r"\1", s)
    s = re.sub(r"([(\[/]) ", r"\1", s).strip()
    missing += re.findall(r"[぀-ゟ一-鿿]+", s)
    s = re.sub(r"\x02(\d+)\x03", lambda m: kept[int(m.group(1))], s)
    return Result(None if missing else s[:1].upper() + s[1:], missing)


# --- the texts --------------------------------------------------------------------------------------------------------


def texts() -> dict[str, dict[str, str]]:
    """Every Japanese text by category, by its id."""
    if not (DATA / "cards.json").exists():
        sys.exit(f"no {DATA.relative_to(ROOT)}/cards.json: the card game's data is the beta's (beta-slice/idol-stage); "
                 "on main this script is card_templates() for scripts/card_details.py")
    cards = json.loads((DATA / "cards.json").read_text())
    sections = json.loads((DATA / "sections.json").read_text())
    gp = grand_prix()
    return {
        "skills": {k: s["text"] for k, s in cards["skills"].items()},
        # the Live Grand Prix's own sections and live stages (grandprix.json) with the other modes'
        "sections": {s["text"]: s["text"] for s in sections["sections"] + gp.get("sections", [])},
        "lives": {s["text"]: s["text"] for s in [*sections["lives"].values(), *gp.get("lives", {}).values()]},
        "gradeSkills": {k: s["text"] for k, s in sections["gradeSkills"].items()},
        "missions": {m["text"]: m["text"] for ms in cards["missions"].values() for m in ms},
    }


def key(ja: str) -> str:
    """A text's key in en.json: FNV-1a (32 bits) over its UTF-16 code units, in base 36 (src/stage/english.ts does the same)."""
    h = 0x811C9DC5
    b = ja.encode("utf-16-le")
    for i in range(0, len(b), 2):
        h = ((h ^ (b[i] | b[i + 1] << 8)) * 0x01000193) & 0xFFFFFFFF
    out = ""
    while True:
        h, r = divmod(h, 36)
        out = "0123456789abcdefghijklmnopqrstuvwxyz"[r] + out
        if not h:
            return out


@lru_cache(maxsize=None)
def grand_prix() -> dict:
    """grandprix.json (the Live Grand Prix, docs/grand-prix.md), or nothing where it isn't built"""
    f = DATA / "grandprix.json"
    return json.loads(f.read_text()) if f.exists() else {}


def name_lists() -> tuple[set[str], set[str]]:
    """The names the page and the live show: (names, song titles). Learning mode's groups are its songs."""
    cards = json.loads((DATA / "cards.json").read_text())
    sections = json.loads((DATA / "sections.json").read_text())
    names = {s["name"] for s in cards["skills"].values()} | {s["name"] for s in sections["gradeSkills"].values()}
    names |= {c["name"] for c in cards["cards"]}
    names |= {d["name"] for d in json.loads((DATA / "rental.json").read_text())}
    songs = {s["title"] for s in json.loads((DATA / "songs.json").read_text())}
    for f in sorted((DATA / "stages").glob("*.json")):
        for g in json.loads(f.read_text())["groups"]:
            (songs if f.stem == "learning" else names).add(g["name"])
            names |= {s["name"] for s in g["stages"]}
    for g in grand_prix().get("grandPrix", []):
        names.add(g["name"])
        for s in g["series"]:
            names.add(s["name"])
            names |= {st["name"] for st in s["stages"]}
    return names, songs


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--report", action="store_true", help="coverage per category and the unmatched segments by count")
    ap.add_argument("--show", type=int, default=40, help="how many unmatched segments to list")
    args = ap.parse_args()
    out: dict[str, dict[str, str]] = {"text": {}}
    unmatched: Counter = Counter()
    for cat, ts in texts().items():
        done = 0
        for ja in ts.values():
            r = translate(ja, cat == "skills")
            if r.en is None:
                unmatched.update(r.missing)
            else:
                out["text"][ja] = r.en
                done += 1
        print(f"{cat}: {done}/{len(ts)}")
    names, songs = name_lists()
    out["names"] = {}
    for ja in sorted(names):
        r = name(ja)
        if r.en is None:
            unmatched.update(f"name {ja}: {m}" for m in r.missing)
        else:
            out["names"][ja] = r.en
    print(f"names: {len(out['names'])}/{len(names)}")
    # a song with no English title stays out, so the page keeps the Japanese font for it
    out["songs"] = {ja: en for ja in sorted(songs) if not re.search(r"[぀-ヺー一-鿿]", en := song_title(ja))}  # ・ is in English titles too
    print(f"songs: {len(out['songs'])}/{len(songs)} have an English title")
    out["places"] = {k: v for k, v in NAMES["places"].items()}
    ui = load("ui.json")
    out["ui"] = ui["words"]
    store = ROOT.parent.parent.parent / "public" / "assets" if ".claude" in ROOT.parts else ROOT / "public" / "assets"
    screens = sorted((store / "live" / "idol-stage" / "ui").glob("*.json"))
    if not screens:
        print(f"no exported screens in {store}: their words aren't checked")
    for f in screens:
        for n in json.loads(f.read_text()).get("nodes", []):
            t = (n.get("txt") or {}).get("s")
            if isinstance(t, str) and re.search(r"[぀-ヿ一-鿿]", t) and t not in ui["words"] and t not in ui["_placeholders"]:
                unmatched[f"screen {f.stem}: {t!r}"] += 1
    if unmatched:
        print(f"\n{len(unmatched)} segments no pattern matches ({sum(unmatched.values())} uses):")
        for seg, n in unmatched.most_common(args.show):
            print(f"  {n:4}  {seg}")
    if args.report:
        dead = [ja for kind in PATTERNS for p, _, ja, _ in PATTERNS[kind] if not used[kind, p.pattern]]
        print(f"\n{len(dead)} patterns nothing used:", *dead[:20], sep="\n  ")
    if unmatched:
        sys.exit(1)
    hashed: dict[str, str] = {}
    # what the page shows that has no English mustn't share a key with what has some (it'd show the other's English)
    left_out = {ja for ja in songs if ja not in out["songs"]} | set(ui["_placeholders"])
    for ja in left_out:
        hashed[key(ja)] = "\x00" + ja
    for cat in out.values():
        for ja, en in cat.items():
            k = key(ja)
            if hashed.get(k, en) != en:
                sys.exit(f"two texts share the key {k}: {ja!r}")
            hashed[k] = en
    hashed = {k: v for k, v in hashed.items() if not v.startswith("\x00")}
    OUT.write_text(json.dumps(hashed, ensure_ascii=False, separators=(",", ":")) + "\n")
    print("wrote", OUT.relative_to(ROOT))


if __name__ == "__main__":
    main()
