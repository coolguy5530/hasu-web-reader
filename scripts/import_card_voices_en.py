#!/usr/bin/env python3
"""Merge English card voice translations from LLLLVoices (ginkle.top, human fan translations for 187 cards)
with AI-translated fills (in Idol Story / Riimuda terminology & tone) for the remaining cards and live/skill
cues, writing data_cache/card_voices_en.json (#156, docs/card-viewer.md).

How LLLLVoices (ginkle.top) maps to our per-cue voice slots:
- Every card on ginkle.top has gacha_0001 + gacha_0002 combined under `tab-home` ("Acquisition Voice").
  We split `tab-home` cleanly at the sentence/line boundary that best matches the AI gacha_0001 translation
  and the Japanese character length ratio (keeping 100% of LLLLVoices' exact human wording).
- `tab-recipes` ("Idolization 1") -> `training_0001` (or `message_0001` on BR/LR cards without `training_0001`).
- `tab-idol2` ("Idolization 2") -> `message_0001`.
- `tab-contact` ("Cross Voice") -> split into `spappeal_0101` + `spduet_0101` matching JP line counts.

Output:
  data_cache/card_voices_en.json:
    {
      "_source": "...",
      "cards": {
        "<series>": {
          "t": { "<cue>": "<English translation>", ... },
          "h": ["gacha_0001", ...]   # cues sourced from LLLLVoices (human fan TL), omitted when empty
        }
      }
    }

Usage:
  uv run python -I scripts/import_card_voices_en.py \\
    --ginkle  .inspect-tmp/card-voices-cache/ginkle \\
    --ai-dir  .inspect-tmp/card-voices-cache/voice_en_batches      # the beta's: LLLLVoices' lines where they have one
  uv run python -I scripts/import_card_voices_en.py --ai-only \\
    --ai-dir  .inspect-tmp/card-voices-cache/voice_en_batches      # main's: the site's own (AI) English for every line

main's data_cache/card_voices_en.json is the --ai-only one (since 2026-12-30): LLLLVoices' translations stay on the beta
(beta-slice/gacha's copy) until its owner agrees.
"""

from __future__ import annotations

import argparse
import difflib
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CARDS_JSON = ROOT / "public" / "data" / "cards.json"
VOICES_JA = ROOT / "data_cache" / "card_voices_ja.json"
OUT = ROOT / "data_cache" / "card_voices_en.json"

HAS_JP = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")

# Translations for the 21 cues not in the 41 AI batches (1020501 & 1030501, the two graduation cards; 1044401 Edelied).
# Twelve of them had only LLLLVoices' English until 2026-12-30, when they got their own for --ai-only (main's file).
MANUAL_AI_FILL: dict[str, str] = {
    "1020501:gacha_0001": "(Megumi) Farewell, my beloved—\n(Tsuzuri) Hasunosora Girls' High School!\n(Kozue) What is that supposed to be?",
    "1020501:gacha_0002": "Heehee.\n(Megumi) Still, we really went and did it, huh.\n(Tsuzuri) We did it~.\n(Megumi) Who'd have thought we'd go as far as reworking \"Dream Believers\"?\n(Tsuzuri) We did something amazing.\n(Megumi) We're a bunch of problem children right to the very end.\n(Kozue) What's wrong with that? Problem children or not.\n(Tsuzuri) Ooh?\n(Kozue) No matter how others see us, we did what we wanted to do. Didn't we?\n(Tsuzuri) …! Heehee. Yeah!\n(Megumi) Look who's finally catching on.\n(Kozue) Honestly, what is that supposed to mean?\n(Tsuzuri) Heehee. Heeheehee.",
    "1020501:spappeal_0101": "(Tsuzuri) In our hearts.",
    "1020501:spduet_0101": "(Megumi) In our three years.\n(Kozue) Memories we'll treasure forever.",
    "1020501:training_0001": "(Kaho) Senpaaai!\n(Megumi) Oh, what's up, what's up?\n(Ginko) If there's still time, would you like to take some photos?\n(Kozue) Even after all the ones we took together…?\n(Hime) Today's photos are today's photos~.\n(Tsuzuri) Sure, let's take some.\n(Kosuzu) Then if I may be so bold, Kachimachi would like to take everyone's picture!\n(Rurino) Ruri wants the cherry blossoms in the background!\n(Sayaka) Tsuzuri-senpai, hold up a petal… oh, that's lovely!\n(Kaho) Kozue-senpai, Ginko-chan, line up, line up!\n(Ginko) W-what about you, Kaho-senpai…?\n(Kozue) Heehee…\n(Hime) Ah, I want to get everyone evenly, but the other me only wants RuriMegu~…\n(Megumi) Then I'm gonna take pictures of Ruri-chan!\n(Rurino) Wait, why~!?\n(Sayaka) Here, Kosuzu-san, between us.\n(Kosuzu) I-I'm honored! A smile, my very best smile! Cheese!\n(Tsuzuri) You too, Saya, so you don't lose. Big smile. Go ahead.\n(Sayaka) What!? Am I losing!? There's no winning or losing here anyway!\n(Everyone) Ahahaha!",
    "1020501:message_0001": "(Tsuzuri) I think everyone's out of sight now. So it's okay, Kozu.\n(Kozue) …What is?\n(Tsuzuri) Even if you cry, no one will see.\n(Kozue) Silly. You two are watching, aren't you?\n(Tsuzuri) …Should I turn around?\n(Kozue) …Honestly.\n(Megumi) Now, now, let's just say Kozue stayed Kozue right to the end…\n(Tsuzuri) Ah, Megu.\n(Megumi) …! Oh, this is, um, I think I got some sweat in my eyes?\n(Kozue) W-wait, stop it, of all people, you…\n(Megumi) Hey, I can't help it!\n(Kozue) If I see that, then even I'll…\n(Tsuzuri) Kozu, Megu, sorry for watching. But you both look really beautiful.\n(Kozue) Tsuzuri…\n(Megumi) Why you, Tsuzuri~! You cry too~!\n(Tsuzuri) Waah!\n(Kozue) What are you doing, honestly? The bus to pick us up will be here soon.\n(Megumi) …Can't it wait a little?\n(Kozue) Huh?\n(Megumi) Let's walk, just this last time. …And we'll make Tsuzuri cry too!\n(Kozue) Heehee. You're right.\n(Tsuzuri) In that case… I'm just not crying, but I am crying. Because right now, I'm happy.\n(Megumi) …I see.\n(Kozue) Our fourth cherry blossoms. They're beautiful.\n(Tsuzuri) Our cherry blossoms.\n(Megumi) Yeah… they're the best!",
    "1030501:gacha_0001": "(Kaho) Hey, hey, you two! Isn't this angle super good? Isn't it the best!?",
    "1030501:gacha_0002": "(Rurino) Ooh~! Kaho-chan, your sense is ten billion points! Even how the Dream Believers costume's ribbon is placed might be perfect!\n(Kaho) Right, right!? Maybe I'll just make this my lock screen!\n(Sayaka) It turned out to be a wonderful photo, packed full of our memories.\n(Kaho) The photo cutouts, and everyone's messages too.\n(Sayaka) Thank you… for these three years, both of you.\n(Rurino) H-hey, don't say it all heartfelt like that! I feel like I'm gonna cry!",
    "1030501:spappeal_0101": "(Kaho) The flowers of our smiles are in full bloom~!",
    "1030501:spduet_0101": "(Sayaka) Yes. It's a truly lovely view.\n(Rurino) \"Sanrenka\" bloomed together, side by side.",
    "1030501:training_0001": "(Ceras) Everyone~, please look up at the sky. What you see over there is the full bloom of cherry blossoms that \"Sanrenka\" made blossom.\n(Kosuzu) There's a bus tour guide!\n(Ginko) And \"Sanrenka\" didn't make them blossom…\n(Hime) Come on, it's fine~. \"Sanrenka\" has at least that much power.\n(Izumi) Heh, that's true. At the very least, our feelings are in full bloom too.\n(Kozue) When we graduated, I thought that was the fullest bloom of all.\n(Tsuzuri) But right now is the most beautiful in the world.\n(Megumi) But even more than those blossoms in full bloom~?\n(Hime) Yes! Megu-chan is more beautiful than anything!\n(Kozue) What are you making your junior say?\n(Ginko) Still, I'm glad. That our senpai set off in full bloom.\n(Kosuzu) \"Sanrenka\" graduating under cherry blossoms in full bloom is super great!\n(Tsuzuri) Then, shall we say it again?\n(Megumi) Yeah. Heeey! \"Sanrenka\"!\n(Kozue, Tsuzuri, Megumi, Ginko, Kosuzu, Hime, Izumi & Ceras) Congratulations on your graduation!",
    "1030501:message_0001": "(Kaho) Ahaha! Thank you so much!\n(Rurino) Ruri and the others graduated safely!\n(Sayaka) I'm so glad… that you actually managed to graduate.\n(Kaho) Huh!? At this point, you were worried we wouldn't graduate!?\n(Rurino) W-we studied hard, the three of us!\n(Sayaka) Ah, no, that's not what I meant! I'm sorry, I wasn't worrying about your grades…\n(Rurino) That's basically giving the answer away…\n(Kaho) …Heh heh heh. Hmhmhm…\n(Rurino) K-Kaho-chan?\n(Kaho) Rurino-chan, I've realized something. Sayaka-chan's made fun of us so much all this time, but—\n(Sayaka) I never meant to make fun of you, though?\n(Kaho) We'll never be troubled by studying again! Because we're graduating!\n(Rurino) Ooh… true, Ruri's going off traveling.\n(Sayaka) Well, I've never had any worries before and won't from now on either… but Kaho-san, won't you still have to study in university?\n(Kaho) O-oh, really…? Whaaat!? The studying continues!?\n(Rurino) Sorry, Kaho-chan. Ruri might not be able to help anymore…\n(Sayaka) Even after graduating, life goes on, I suppose. May happiness be in your future, Kaho-san.\n(Kaho) No way! Keep helping me even after we graduate, you two~!\n(Sayaka) Heh, heehee.\n(Rurino) Ahahaha! Some things never change, huh.\n(Kaho) D-don't laugh~!",
    "1020501:skill_0001": "(Kozue, Tsuzuri & Megumi) Let's meet again someday! / See you again! / See you~!",
    "1030501:skill_0001": "(Kaho & Rurino) We ran all the way to the finish!\n(Sayaka) Yes, we did!",
    "1044401:gacha_0001": "(Izumi) It all started on that day.\n(Ceras) Our Edel Note.",
    "1044401:gacha_0002": "(Izumi) Just as you promised that day, you gave me your everything.\n(Ceras) It felt so long, yet that year flew by in a blink.\n(Izumi) And yet, I couldn't deliver the championship to you.\n(Ceras) Even so… I had fun.\n(Izumi) …Yeah. Without a doubt.",
    "1044401:livestart_0001": "(Izumi & Ceras) Resound nobly, Edel Note!",
    "1044401:skill_0001": "(Izumi) This is—\n(Ceras) Our song!",
    "1044401:spappeal_0001": "(Izumi) Your hand, my princess.\n(Ceras) Yeah. Let's go, Izumi.",
    "1044401:training_0001": "(Izumi) So, how was it? The stage you'd always dreamed of.\n(Ceras) I was super nervous.\n(Izumi) Heh, honest as ever.\n(Ceras) But with you right beside me, Izumi, I was able to sing my own song. I think I gave it everything I had.\n(Izumi) Does it sting?\n(Ceras) …You already know the answer to that.\n(Izumi) I want to hear it from your own lips.\n(Ceras) …Of course it stings. Naturally, right? Because we went in intending to win. Not being able to bring the championship banner back to Mizukawa stings so, so much. …And yet.\n(Izumi) And yet?\n(Ceras) I wonder why. I'm glad Hasunosora was so strong. …I'm genuinely glad Kaho-chan and the others won.\n(Izumi) …It really was a wonderful stage.\n(Ceras) Yeah. …Yeah.",
    "1044401:message_0001": "(Ceras) Once Mizukawa is gone, what are you going to do next, Izumi?\n(Izumi) I haven't thought about it yet.\n(Ceras) Gonna go somewhere else and lead another innocent girl astray?\n(Izumi) That's a pretty barbed way to put it. What about you?\n(Ceras) Hmm… First, once we get back, I'm going to have my senpais praise me tons. I'll tell them we gave it our absolute all.\n(Izumi) Sounds nice.\n(Ceras) So you can praise me a little more honestly too, Izumi. Sure, it was mostly thanks to Kaho-chan at the end, but I worked pretty hard too, didn't I?\n(Izumi) Would you really be satisfied with a cliché like \"you worked hard\"?\n(Ceras) Well, that has its own charm.\n(Izumi) I see. Then… you worked hard, Ceras.\n(Ceras) …! Izumi, are you trying to make me cry?\n(Izumi) Heh. Come on, let's head home. To our Mizukawa.\n(Izumi & Ceras) Resound nobly, Edel Note.\n(Izumi) This is—\n(Ceras) Our song.\n(Izumi) Your hand, my princess.\n(Ceras) Yeah. Let's go, Izumi.",
}


def parse_ginkle_page(path: Path) -> dict[str, str]:
    s = path.read_text(encoding="utf-8")
    btns = dict(re.findall(r"openFolder\(event,\s*'([^']+)'\)\">(.*?)</button>", s))
    out: dict[str, str] = {}
    for m in re.finditer(r'<main\s+id="([^"]+)"\s+class="folder-content"[^>]*>(.*?)</main>', s, re.S):
        tid, body = m[1], m[2]
        if tid not in btns:
            continue
        divs = re.findall(r'<div class="featured-post__description"[^>]*>(.*?)</div>', body, re.S)
        parts: list[str] = []
        for d in divs:
            d = re.sub(r"<br\s*/?>", "\n", d)
            d = re.sub(r"</p>\s*<p[^>]*>", "\n\n", d)
            d = re.sub(r"<[^>]+>", "", d)
            d = html.unescape(d)
            # Clean speaker tags like "Kozue : ..." -> "(Kozue) ..." for consistency? Keep LLLLVoices phrasing, just tidy whitespace
            lines = [re.sub(r"[ \t]+", " ", l).strip() for l in d.splitlines()]
            lines = [l for l in lines if l]
            if lines:
                parts.append("\n".join(lines))
        txt = "\n".join(parts).strip()
        if txt:
            out[tid] = txt
    return out


def norm_en(s: str) -> str:
    s = re.sub(r"^\([^)]+\)\s*|^[A-Za-z &]+:\s*", "", s, flags=re.M)
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def split_ginkle_acquisition(
    full_en: str,
    jp_g1: str,
    jp_g2: str,
    ai_g1: str | None,
    ai_g2: str | None,
) -> tuple[str, str]:
    """Split LLLLVoices' combined Acquisition Voice into (gacha_0001, gacha_0002) at the exact boundary."""
    text = full_en.strip()
    if not text:
        return ("", "")

    # Multi-speaker script (e.g., 1020501 / 1030501): split on line breaks matching JP line count
    jp1_lines = [l for l in jp_g1.splitlines() if l.strip()]
    jp2_lines = [l for l in jp_g2.splitlines() if l.strip()]
    en_lines = [l for l in text.splitlines() if l.strip()]
    if len(jp1_lines) >= 2 and len(en_lines) >= len(jp1_lines) + 1:
        # Check if lines have speaker prefixes (e.g., "Megumi :" or "(Megumi)")
        if all(re.match(r"^(?:\([^)]+\)|[A-Za-z][A-Za-z\s&,/.]+:)", l) for l in en_lines[: len(jp1_lines)]):
            k = len(jp1_lines)
            return ("\n".join(en_lines[:k]), "\n".join(en_lines[k:]))

    # Candidate split points: sentence boundaries and newlines
    cands: set[int] = set()
    for m in re.finditer(r'(?:[.!?…♪☆♡]+["”\'\’)\]]*|\.{3}["”\'\’)\]]*)(?:\s+|$)', text):
        pos = m.end()
        if 0 < pos < len(text):
            cands.add(pos)
    for m in re.finditer(r"\n+", text):
        pos = m.end()
        if 0 < pos < len(text):
            cands.add(pos)

    if not cands:
        return (text, "")

    target_ratio = len(jp_g1) / max(len(jp_g1) + len(jp_g2), 1)
    ref1 = norm_en(ai_g1 or "")
    ref2 = norm_en(ai_g2 or "")

    best_pos = None
    best_score = -1e9
    for pos in sorted(cands):
        p1 = text[:pos].strip()
        p2 = text[pos:].strip()
        if not p1 or not p2:
            continue
        ratio = len(p1) / max(len(text), 1)
        len_pen = abs(ratio - target_ratio)
        if ref1 and ref2:
            s1 = difflib.SequenceMatcher(None, norm_en(p1), ref1, autojunk=False).ratio()
            s2 = difflib.SequenceMatcher(None, norm_en(p2), ref2, autojunk=False).ratio()
            score = 0.65 * s1 + 0.35 * s2 - 0.5 * len_pen
        else:
            score = -len_pen
        if score > best_score:
            best_score = score
            best_pos = pos

    if best_pos is None:
        return (text, "")
    return (text[:best_pos].strip(), text[best_pos:].strip())


def split_ginkle_cross(full_en: str, jp_sp1: str, jp_dup: str) -> tuple[str, str]:
    """Split LLLLVoices' Cross Voice into (spappeal_0101, spduet_0101)."""
    lines = [l.strip() for l in full_en.splitlines() if l.strip()]
    if len(lines) <= 1:
        return (full_en.strip(), "")
    k = max(1, min(len(jp_sp1.splitlines()), len(lines) - 1))
    return ("\n".join(lines[:k]), "\n".join(lines[k:]))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ginkle", type=Path, help="directory of downloaded ginkle.top HTML files (not with --ai-only)")
    ap.add_argument("--ai-only", action="store_true", help="the site's own English for every line, no LLLLVoices (main's file)")
    ap.add_argument("--ai-dir", type=Path, required=True, help="directory of AI translation batch JSONs")
    args = ap.parse_args()
    if not args.ai_only and args.ginkle is None:
        ap.error("--ginkle is needed unless --ai-only")

    voices_ja = json.loads(VOICES_JA.read_text(encoding="utf-8"))["cards"]

    ai: dict[str, str] = {}
    for p in sorted(args.ai_dir.glob("*.json")):
        ai.update(json.loads(p.read_text(encoding="utf-8")))
    ai.update(MANUAL_AI_FILL)

    ginkle_pages = {} if args.ai_only else {p.stem: parse_ginkle_page(p) for p in sorted(args.ginkle.glob("*.html"))}

    out_cards: dict[str, dict] = {}
    human_cues = 0
    ai_cues = 0
    human_cards = 0
    missing: list[tuple[str, str]] = []
    jp_leaks: list[tuple[str, str, str]] = []

    for sid in sorted(voices_ja):
        ja_cues = voices_ja[sid]
        g = ginkle_pages.get(sid, {})
        has_tr = "training_0001" in ja_cues

        g_map: dict[str, str] = {}
        if g:
            if "tab-home" in g and "gacha_0001" in ja_cues and "gacha_0002" in ja_cues:
                g1, g2 = split_ginkle_acquisition(
                    g["tab-home"],
                    ja_cues["gacha_0001"],
                    ja_cues["gacha_0002"],
                    ai.get(f"{sid}:gacha_0001"),
                    ai.get(f"{sid}:gacha_0002"),
                )
                if g1 and g2:
                    g_map["gacha_0001"] = g1
                    g_map["gacha_0002"] = g2
            if "tab-recipes" in g:
                if has_tr:
                    g_map["training_0001"] = g["tab-recipes"]
                elif "message_0001" in ja_cues and "tab-idol2" not in g:
                    g_map["message_0001"] = g["tab-recipes"]
            if "tab-idol2" in g and "message_0001" in ja_cues:
                g_map["message_0001"] = g["tab-idol2"]
            if "tab-contact" in g and "spappeal_0101" in ja_cues and "spduet_0101" in ja_cues:
                sp1, dup = split_ginkle_cross(g["tab-contact"], ja_cues["spappeal_0101"], ja_cues["spduet_0101"])
                if sp1 and dup:
                    g_map["spappeal_0101"] = sp1
                    g_map["spduet_0101"] = dup

        t_map: dict[str, str] = {}
        h_list: list[str] = []
        for cue in ja_cues:
            g_txt = (g_map.get(cue) or "").strip()
            # Only accept LLLLVoices cue if non-empty and free of untranslated JP text
            if g_txt and not HAS_JP.search(g_txt):
                t_map[cue] = g_txt
                h_list.append(cue)
                human_cues += 1
            else:
                a_txt = (ai.get(f"{sid}:{cue}") or "").strip()
                if a_txt:
                    t_map[cue] = a_txt
                    ai_cues += 1
                else:
                    missing.append((sid, cue))
            if cue in t_map and HAS_JP.search(t_map[cue]):
                jp_leaks.append((sid, cue, t_map[cue][:80]))

        if h_list:
            human_cards += 1
        entry: dict = {"t": t_map}
        if h_list:
            entry["h"] = h_list
        out_cards[sid] = entry

    print(f"Total cards: {len(out_cards)}/538, human cards: {human_cards}")
    print(f"Cues: {human_cues} LLLLVoices (human) + {ai_cues} AI = {human_cues + ai_cues}/4216, missing={len(missing)}, jp_leaks={len(jp_leaks)}")
    if missing:
        print("Missing:", missing[:10])
    if jp_leaks:
        print("JP leaks:", jp_leaks[:10])

    doc = {
        "_source": "English card voice translations: the site's own, AI-translated in Idol Story / Riimuda style, for every line (main's; LLLLVoices' human translations are on the beta only)." if args.ai_only else "English card voice translations: LLLLVoices (https://ginkle.top/ — Afi, Penggu, Alex, Riimuda, Toad, Luna) human fan translations for 187 cards, plus AI-translated fills in Idol Story / Riimuda style for remaining cards and live/skill lines.",
        "cards": out_cards,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
