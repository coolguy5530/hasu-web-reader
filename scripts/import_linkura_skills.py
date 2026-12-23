#!/usr/bin/env python3
"""Import English skill, ticket, and card-title translations from idol-bbq-utils/linkura-master-translation
(and idol.st / hasu_song_titles.json for card titles) into compact, template-based caches used by
scripts/card_details.py (#156, docs/card-viewer.md).

Why templates instead of raw per-level strings:
- linkura-master-translation stores one row per skill level (~19,000 rows, ~14 MB raw). Storing one
  `{0}`, `{1}`, ... template per unique skill formula keeps both data_cache and public/data/cards/*.json
  compact for mobile loading AND guarantees every displayed number comes straight from our 5.1.0 masterdata.
- Some LLM-translated entries in linkura-master-translation dropped or unbalanced the `$...$` number
  markers (e.g. `$+13` or `292.5%` instead of `$292.5%$`). Extracting templates by matching the game's
  exact `$...$` numbers fixes every highlight cleanly.

Outputs:
- data_cache/linkura_skills_en.json:
    {
      "names": {jp_name: en_name, ...},           # SIS, RG, Center, CenterAttr skill names
      "templates": {jp_norm_tpl: en_tpl, ...},    # normalized JP ($...$ -> {#}) -> EN ({0}, {1}, ...)
      "tickets": {jp_ticket: en_ticket, ...},     # SelectTicketSeries names
    }

Usage:
  uv run python -I scripts/import_linkura_skills.py [--dir .inspect-tmp/card-voices-cache/linkura-mt]
"""

from __future__ import annotations

import argparse
import json
import re
import ssl
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data_cache" / "linkura_skills_en.json"
RAW_BASE = "https://raw.githubusercontent.com/idol-bbq-utils/linkura-master-translation/main/data"
FILES = [
    "CardSkillSeries.json",
    "CardSkills.json",
    "CenterSkills.json",
    "CenterAttributes.json",
    "RhythmGameSkills.json",
    "SelectTicketSeries.json",
]

JP_NUM_RE = re.compile(r"\$([^$]*)\$")
NUM_VAL_RE = re.compile(r"\d+(?:\.\d+)?")
HAS_JP_RE = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")


def norm_jp(text: str) -> str:
    return JP_NUM_RE.sub("{#}", text)


def clean_en(text: str) -> str:
    """Normalize fullwidth punctuation / brackets left by LLM translations."""
    text = text.strip()
    text = text.replace("【", "[").replace("】", "]")
    text = text.replace("：", ": ").replace("％", "%").replace("／", " / ")
    text = re.sub(r"\](?=\S)", "] ", text)
    text = re.sub(r"\s{2,}", " ", text)
    text = re.sub(r":\s+", ": ", text)
    return text.strip()


def extract_template(jp: str, en: str) -> str | None:
    """Convert a translated string `en` into a `{0}`, `{1}`, ... template matching every `$...$`
    slot in `jp`.

    `englishAt()` in src/gacha/cardDetail.ts extracts the bare number (`\\d+(?:\\.\\d+)?`) from each
    JP `$...$` token (stripping `+`/`-`/`%`/`個`/`回分`/`pt`), so the English template keeps its own
    unit (`%`, `pt`, `+`, etc.) around `{i}`.
    """
    en = clean_en(en)
    if not en or HAS_JP_RE.search(en):
        return None
    jp_slots = JP_NUM_RE.findall(jp)
    if not jp_slots:
        # No $...$ slots: just remove stray $ and escape braces
        return en.replace("$", "").replace("{", "{{").replace("}", "}}")

    jp_bare = []
    for s in jp_slots:
        m = NUM_VAL_RE.search(s)
        if not m:
            return None
        jp_bare.append(m.group(0))

    # Strip all $ signs from EN first (handles both well-formed `$20%$` and malformed `$+13` or `292.5%`)
    plain = en.replace("$", "")
    esc = lambda t: t.replace("{", "{{").replace("}", "}}")  # noqa: E731

    # Strategy 1: If original EN had well-formed `$...$` matching slot count, replace each `$...$` directly!
    en_dollar_matches = list(JP_NUM_RE.finditer(en))
    if len(en_dollar_matches) == len(jp_slots):
        parts: list[str] = []
        last = 0
        ok = True
        for i, m in enumerate(en_dollar_matches):
            inner = m.group(1)
            nm = NUM_VAL_RE.search(inner)
            if not nm or float(nm.group(0)) != float(jp_bare[i]):
                ok = False
                break
            # Keep prefix/suffix inside $...$ (e.g. `+` before or `%` after) outside `{i}`
            # Wait: check if JP had `+`/`-` inside `$...$` and EN already has it
            parts.append(esc(en[last : m.start()]))
            pre = inner[: nm.start()]
            post = inner[nm.end() :]
            parts.append(esc(pre) + f"{{{i}}}" + esc(post))
            last = m.end()
        if ok:
            parts.append(esc(en[last:]))
            return "".join(parts)

    # Strategy 2: Scan bare numbers left-to-right in `plain` matching `jp_bare` in order.
    # Avoid matching numbers that are static constants in JP (not inside `$...$`) when possible.
    # Find all numeric occurrences in `plain`.
    en_nums = list(NUM_VAL_RE.finditer(plain))
    # Greedy monotonic match: for each jp_bare[i], find the earliest matching numeric token
    # that still leaves room for the remaining jp_bare[i+1:].
    def match_from(slot_i: int, num_i: int, picked: list[re.Match]) -> list[re.Match] | None:
        if slot_i == len(jp_bare):
            return picked
        target = float(jp_bare[slot_i])
        for j in range(num_i, len(en_nums) - (len(jp_bare) - 1 - slot_i)):
            if float(en_nums[j].group(0)) == target:
                res = match_from(slot_i + 1, j + 1, picked + [en_nums[j]])
                if res is not None:
                    return res
        return None

    matched = match_from(0, 0, [])
    if not matched:
        return None

    parts = []
    last = 0
    for i, m in enumerate(matched):
        parts.append(esc(plain[last : m.start()]))
        parts.append(f"{{{i}}}")
        last = m.end()
    parts.append(esc(plain[last:]))
    return "".join(parts)


def load_json(name: str, local_dir: Path | None) -> list[dict]:
    if local_dir and (local_dir / name).exists():
        return json.loads((local_dir / name).read_text(encoding="utf-8"))
    url = f"{RAW_BASE}/{name}"
    req = urllib.request.Request(url, headers={"User-Agent": "hasu-web-reader/1.0"})
    try:
        import certifi
        ctx = ssl.create_default_context(cafile=certifi.where())
    except Exception:
        ctx = None
    with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
        return json.loads(r.read().decode("utf-8"))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dir", type=Path, help="local directory with downloaded linkura-master-translation JSONs")
    args = ap.parse_args()

    # Load all strings actually used by our 549 cards so we only store what's needed
    cards_dir = ROOT / "public" / "data" / "cards"
    used_names: set[str] = set()
    used_norm_texts: dict[str, list[str]] = {}  # norm_jp -> list of concrete JP texts
    used_tickets: set[str] = set()
    for p in sorted(cards_dir.glob("*.json")):
        d = json.loads(p.read_text(encoding="utf-8"))
        for sk in d["skills"].values():
            used_names.add(sk["n"])
            for t in sk["t"]:
                used_norm_texts.setdefault(norm_jp(t), []).append(t)
        for tk in d.get("tickets", []):
            used_tickets.add(tk["name"])

    raw_mt: dict[str, dict[str, str]] = {}
    for fn in FILES:
        rows = load_json(fn, args.dir)
        raw_mt[fn] = {
            r["raw"]: (r.get("translation", {}).get("en", {}).get("text") or "").strip()
            for r in rows
            if (r.get("translation", {}).get("en", {}).get("text") or "").strip()
        }

    # 1. Skill names (all tables)
    name_sources = [
        raw_mt["CardSkillSeries.json"],
        raw_mt["CenterSkills.json"],
        raw_mt["RhythmGameSkills.json"],
        raw_mt["CenterAttributes.json"],
    ]
    names: dict[str, str] = {}
    for jp in sorted(used_names):
        for src in name_sources:
            if jp in src:
                en = clean_en(src[jp])
                if en and not HAS_JP_RE.search(en):
                    names[jp] = en
                    break

    # 2. Skill text templates (prefer higher-level rows where numbers are distinct so matching is unambiguous!)
    text_sources = [
        raw_mt["CardSkills.json"],
        raw_mt["CenterSkills.json"],
        raw_mt["RhythmGameSkills.json"],
        raw_mt["CenterAttributes.json"],
    ]
    # Also index MT by norm_jp for template matching when a specific level's number isn't in MT
    mt_by_norm: dict[str, list[tuple[str, str]]] = {}
    for src in text_sources:
        for jp, en in src.items():
            mt_by_norm.setdefault(norm_jp(jp), []).append((jp, en))

    templates: dict[str, str] = {}
    for nj in sorted(used_norm_texts):
        cands = mt_by_norm.get(nj, [])
        if not cands:
            continue
        # Score candidates: prefer ones with well-formed `$...$` matching JP count, and distinct slot numbers
        def score_cand(pair: tuple[str, str]) -> tuple[int, int, int]:
            jp, en = pair
            jnums = JP_NUM_RE.findall(jp)
            enums = JP_NUM_RE.findall(en)
            exact_dollars = int(len(jnums) == len(enums))
            distinct_nums = len(set(jnums))
            has_turn_bug = int("for one turn" in en.lower() or "for 1 turn" in en.lower() or "for 3 turns" in en.lower())
            return (exact_dollars, -has_turn_bug, distinct_nums)

        for jp, en in sorted(cands, key=score_cand, reverse=True):
            tpl = extract_template(jp, en)
            if tpl:
                # Fix common LLM mistranslation: "for one turn" / "for 1 turn" / "for N turns" -> "for 1 time" / "for N times"
                # (Link! Like! Love Live! has no turns; `1回の間` means `for the next 1 activation` / `for 1 time`)
                if "回の間" in jp:
                    tpl = re.sub(r"\bfor one turn\b", "for 1 activation", tpl, flags=re.I)
                    tpl = re.sub(r"\bfor 1 turn\b", "for 1 activation", tpl, flags=re.I)
                    tpl = re.sub(r"\bfor (\d+) turns\b", r"for \1 activations", tpl, flags=re.I)
                templates[nj] = tpl
                break

    # 3. Select ticket names
    tickets: dict[str, str] = {}
    tk_src = raw_mt["SelectTicketSeries.json"]
    for jp in sorted(used_tickets):
        if jp in tk_src:
            en = clean_en(tk_src[jp])
            if en and not HAS_JP_RE.search(en):
                tickets[jp] = en

    out = {
        "_source": "idol-bbq-utils/linkura-master-translation (https://github.com/idol-bbq-utils/linkura-master-translation)",
        "names": names,
        "templates": templates,
        "tickets": tickets,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"names: {len(names)}/{len(used_names)}, templates: {len(templates)}/{len(used_norm_texts)}, tickets: {len(tickets)}/{len(used_tickets)} -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
