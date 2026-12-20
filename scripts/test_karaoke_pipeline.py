#!/usr/bin/env python3
"""Unit & integration tests for the Fes×LIVE karaoke timing pipeline."""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

import numpy as np

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))

import karaoke_align  # noqa: E402
import karaoke_ass  # noqa: E402
import karaoke_lyrics  # noqa: E402
import karaoke_zuramaru  # noqa: E402


class TestKaraokeLyrics(unittest.TestCase):
    def test_split_kana_morae_and_romaji(self) -> None:
        m = karaoke_lyrics.split_kana_morae("ドリーム")
        self.assertEqual(m, ["ド", "リー", "ム"])
        self.assertEqual([karaoke_lyrics.mora_to_romaji(x) for x in m], ["do", "rii", "mu"])

        m2 = karaoke_lyrics.split_kana_morae("いっしょ")
        self.assertEqual(m2, ["いっ", "しょ"])
        self.assertEqual(karaoke_lyrics.mora_to_romaji("いっ", "しょ"), "is")
        self.assertEqual(karaoke_lyrics.mora_to_romaji("しょ"), "sho")

    def test_explicit_ateji_and_punctuation(self) -> None:
        runs = karaoke_lyrics.line_to_runs("「消えない夢(ドリーム) I believe!」", ref_romaji="kienai doriimu I believe!")
        # First run should hold leading quote in `pre`, not inside timed `k`
        self.assertEqual(runs[0].get("pre"), "「")
        # Find 夢 run with explicit ateji ドリーム
        yume = next(r for r in runs if r["k"] == "夢")
        self.assertEqual([m["y"] for m in yume["m"]], ["ド", "リー", "ム"])
        self.assertEqual([m["r"] for m in yume["m"]], ["do", "rii", "mu"])
        # Last run should hold trailing exclamation mark + quote in `post`
        self.assertIn("!", runs[-1].get("post", ""))
        self.assertIn("」", runs[-1].get("post", ""))

    def test_strip_common_kana_affixes(self) -> None:
        parts = karaoke_lyrics.strip_common_kana_affixes("見たいんだ", "みたいんだ")
        self.assertEqual(parts, [("見", "み"), ("たいんだ", None)])

    def test_readings_from_ref_romaji(self) -> None:
        def readings(ja: str, ref: str) -> list[tuple[str, str]]:
            runs = karaoke_lyrics.line_to_runs(ja, ref_romaji=ref)
            return [(r["k"], "".join(m.get("y") or m["r"] for m in r.get("m") or [])) for r in runs]

        # UniDic's わたくし / あす, and digits with no reading, follow the wiki's romaji
        self.assertIn(("私", "わたし"), readings("私が好きな私", "watashi ga suki na watashi"))
        self.assertIn(("明日", "あした"), readings("明日晴れるや！", "Ashita hareru ya!"))
        identity = readings("360°私が好きな私でいたいから", 
                            "San byaku roku juu do watashi ga suki na watashi de itai kara")
        self.assertEqual(identity[:2], [("360°", "さんびゃくろくじゅうど"), ("私", "わたし")])
        self.assertIn(("1回", "いっかい"), readings("もう1回", "mou ikkai"))
        self.assertIn(("1000%", "せんぱあせんと"), readings("突破じゃい　1000%", "Toppa jai sen paasento"))
        self.assertEqual(readings("1000", "sen"), [("1000", "せん")])
        # two kanji runs read differently across their edge become one (一歩 ichi|ho -> ippo)
        self.assertIn(("一歩", "いっぽ"), readings("わたしらしく　一歩ずつ", "Watashi rashiku ippo zutsu"))
        # extra romaji before a kana run is the kanji's (何も nanmo -> nanimo); a space ends a run (術 sube)
        self.assertIn(("何", "なに"), readings("何もない", "nanimo nai"))
        self.assertIn(("術", "すべ"), readings("助かる術　探しに行こう", "Tasukaru sube sagashi ni ikou"))
        # a line whose romaji doesn't come out the same is left alone
        self.assertIn(("水", "みず"), readings("月・火・水", "Getsu ka sui"))
        # って keeps its doubled consonant; bracket ateji
        self.assertEqual(karaoke_lyrics.mora_to_romaji("っ", "て"), "t")
        self.assertEqual(readings("現世[うつつ]に", "utsutsu ni")[0], ("現世", "うつつ"))

    def test_parse_wiki_tabber(self) -> None:
        wt = """
== Lyrics ==
<tabber>
Kanji=
<span style="color:#f08a5d;">この地上に描く証</span><br>
{{Color|#1ebecd|延命した 生命(いのち) ならば}}
|-|
Romaji=
<span style="color:#f08a5d;">Kono chijou ni kaku akashi</span><br>
Enmei shita inochi naraba
|-|
English=
Proof drawn upon this earth
</tabber>
"""
        ja, rom = karaoke_lyrics.parse_love_live_wiki_lyrics(wt)
        self.assertEqual(ja, ["この地上に描く証", "延命した 生命(いのち) ならば"])
        self.assertEqual(rom, ["Kono chijou ni kaku akashi", "Enmei shita inochi naraba"])


class TestKaraokeAssRoundTrip(unittest.TestCase):
    def test_export_and_import_roundtrip(self) -> None:
        song = {
            "songId": 502,
            "titleJa": "Dream Believers",
            "titleEn": "Dream Believers",
            "start": 100.0,
            "end": 120.0,
            "lines": [
                {
                    "s": 101.0,
                    "e": 103.5,
                    "c": [1031],
                    "runs": [
                        {
                            "k": "夢",
                            "m": [
                                {"t": 101.4, "d": 0.3, "y": "ゆ", "r": "yu"},
                                {"t": 101.7, "d": 0.4, "y": "め", "r": "me"},
                            ],
                        },
                        {
                            "k": "へ",
                            "post": "!",
                            "m": [{"t": 102.1, "d": 0.5, "r": "e"}],
                        },
                    ],
                }
            ],
        }
        ass = karaoke_ass.song_to_ass(song, offset_s=100.0)
        self.assertIn("Style: Kaho", ass)
        self.assertIn("{\\kf30}夢|ゆ{\\kf40}#|め", ass)

        # Nudge first syllable by +10cs and switch style to Sayaka in ASS, then re-import
        edited = ass.replace("{\\kf30}夢|ゆ", "{\\kf40}夢|ゆ").replace(",Kaho,1031,", ",Sayaka,,")
        reimported = karaoke_ass.import_ass_into_song(edited, song)
        kl = reimported["lines"][0]
        self.assertEqual(kl["c"], [1032])
        self.assertAlmostEqual(kl["runs"][0]["m"][0]["d"], 0.4, places=2)
        self.assertAlmostEqual(kl["runs"][0]["m"][1]["t"], 101.8, places=2)


class TestKaraokeAlignAndLip(unittest.TestCase):
    def test_viterbi_ctc_align_synthetic(self) -> None:
        # 5 tokens over 30 frames: blank=0, tokens=[1, 2, 2, 3, 4] (includes repeated token!)
        T, V = 30, 6
        lp = np.full((T, V), -10.0)
        lp[:, 0] = -0.1  # default blank
        truth = [(3, 6, 1), (8, 11, 2), (14, 17, 2), (20, 23, 3), (25, 28, 4)]
        for a, b, tok in truth:
            lp[a:b, 0] = -8.0
            lp[a:b, tok] = -0.05
        spans = karaoke_align.viterbi_ctc_align(lp, [1, 2, 2, 3, 4], blank_id=0)
        for (a, b, _), (pa, pb) in zip(truth, spans):
            self.assertEqual((pa, pb), (a, b))

    def test_viterbi_windows_and_vocal_silence(self) -> None:
        # token 1 is emitted strongly at frames 3-5 and weakly at 20-22: a window [18, 26) forces the later place
        T, V = 30, 4
        lp = np.full((T, V), -10.0)
        lp[:, 0] = -0.1
        lp[3:6, 1], lp[3:6, 0] = -0.05, -8.0
        lp[20:23, 1], lp[20:23, 0] = -1.0, -3.0
        self.assertEqual(karaoke_align.viterbi_ctc_align(lp, [1], 0), [(3, 6)])
        self.assertEqual(karaoke_align.viterbi_ctc_align(lp, [1], 0, [(18, 26)]), [(20, 23)])
        # silent frames (in a run of VOCAL_SILENCE_MIN_S or more) get the blank boost, short dips don't
        vocal_db = np.zeros(T)
        vocal_db[3:15] = -60.0
        vocal_db[20:22] = -60.0
        out = karaoke_align.apply_vocal_silence_prior(lp, vocal_db, 0.02, 0)
        self.assertTrue(np.allclose(out[3:15, 0] - lp[3:15, 0], karaoke_align.VOCAL_SILENCE_BOOST))
        self.assertTrue(np.allclose(out[20:22], lp[20:22]))

    def test_pack_stray_morae(self) -> None:
        # one mora left 16 s early in the intro, the rest sung together, one stray in the applause
        flat = [(0, 0, 100.0, 100.3), (0, 1, 116.4, 116.7), (0, 2, 116.7, 117.0), (0, 3, 117.0, 117.4), (0, 4, 140.0, 140.2)]
        out = karaoke_align.pack_stray_morae(flat)
        self.assertEqual([m[:2] for m in out], [m[:2] for m in flat])
        self.assertAlmostEqual(out[0][3], 116.38)
        self.assertAlmostEqual(out[4][2], 117.42)
        self.assertEqual(out[1:4], flat[1:4])
        self.assertEqual(karaoke_align.pack_stray_morae(flat[1:4]), flat[1:4])

    def test_fes_20260330_lip_attribution(self) -> None:
        store = karaoke_align.default_store()
        live_dir = store / "fes-20260330"
        if not (live_dir / "lip").exists():
            self.skipTest("local fes-20260330 lip chunks not present")
        ix = json.loads((live_dir / "index.json").read_text(encoding="utf-8"))
        cs = float(ix.get("chunkSeconds", 60.0))

        # EdelinieN @ 723.07s: Ceras solo around 747-760s, Izumi solo around 763-770s, duet around 771-775s
        grid, openings, _ = karaoke_align.read_lip_window(live_dir, cs, 720.0, 920.0)
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid, openings, 747.0, 759.0), [1052])
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid, openings, 763.0, 770.0), [1051])
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid, openings, 771.0, 775.0), [1051, 1052])
        # Line 45 handoff: 騎士じゃなくて (Izumi solo 910.2-911.4) -> 姫でもなくて (Ceras solo 911.5-914.3)
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid, openings, 910.2, 911.4), [1051])
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid, openings, 911.5, 914.3), [1052])

        # Dream Believers @ 3958.49s: full chorus (0-16s) -> [], Cerise Bouquet (24-36s) -> [1021, 1031, 1041]
        grid2, openings2, _ = karaoke_align.read_lip_window(live_dir, cs, 3955.0, 4040.0)
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid2, openings2, 3960.0, 3972.0), [])
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid2, openings2, 3983.0, 3993.0), [1021, 1031, 1041])


class TestZuraMaruSingers(unittest.TestCase):
    def test_attribute_singers_takes_the_video_unless_lip_disagrees(self) -> None:
        grid = np.arange(0.0, 10.0, 0.02)
        izumi, ceras = 1051, 1052
        # lip/ can't tell: Ceras mouths Izumi's line (0.32 against 0.45), so lip/ alone says both
        openings = {izumi: np.full(len(grid), 0.45), ceras: np.full(len(grid), 0.32)}
        self.assertEqual(karaoke_align.attribute_singers_for_span(grid, openings, 2.0, 5.0), [izumi, ceras])
        izumi_named = {izumi: np.ones(len(grid), bool), ceras: np.zeros(len(grid), bool)}
        self.assertEqual(karaoke_align.attribute_singers(grid, openings, izumi_named, 2.0, 5.0), [izumi])
        # a named singer's mouth stays shut: lip/'s
        shut = {izumi: np.full(len(grid), 0.05), ceras: np.full(len(grid), 0.6)}
        self.assertEqual(karaoke_align.attribute_singers(grid, shut, izumi_named, 2.0, 5.0), [ceras])
        # a member the video doesn't name sings wide open: lip/'s
        both = {izumi: np.full(len(grid), 0.6), ceras: np.full(len(grid), 0.7)}
        self.assertEqual(karaoke_align.attribute_singers(grid, both, izumi_named, 2.0, 5.0), [izumi, ceras])
        # the video names nobody there, or there's no video: lip/'s
        nobody = {izumi: np.zeros(len(grid), bool), ceras: np.zeros(len(grid), bool)}
        self.assertIsNone(karaoke_align.zuramaru_named(nobody, grid, 2.0, 5.0))
        self.assertEqual(karaoke_align.attribute_singers(grid, openings, nobody, 2.0, 5.0), [izumi, ceras])
        self.assertEqual(karaoke_align.attribute_singers(grid, openings, None, 2.0, 5.0), [izumi, ceras])
        # a hand-off inside the span: whoever is named for at least half of it
        handoff = {izumi: grid < 4.4, ceras: grid >= 4.4}
        self.assertEqual(karaoke_align.zuramaru_named(handoff, grid, 2.0, 5.0), [izumi])

    def test_name_threshold_splits_the_two_clusters(self) -> None:
        rng = np.random.default_rng(0)
        unnamed = rng.uniform(1.0, 1.35, 300)
        named = rng.uniform(2.2, 2.9, 200)
        ratio = np.concatenate([unnamed, named, [0.0, 0.0, 1.8]])  # black frames, one fade
        t = karaoke_zuramaru.name_threshold(ratio)
        self.assertTrue(1.35 < t < 2.2, t)
        ts = np.arange(6) * karaoke_zuramaru.STEP
        self.assertEqual(karaoke_zuramaru.spans_of(ts, np.array([0, 1, 1, 0, 1, 0], bool)), [[0.5, 1.5], [2.0, 2.5]])

    def test_zuramaru_data(self) -> None:
        doc = json.loads(karaoke_align.ZURAMARU_PATH.read_text(encoding="utf-8"))
        self.assertIn("ZuraMaru", doc["source"])
        for vid, v in doc["videos"].items():
            for c, spans in v["members"].items():
                self.assertIn(int(c), karaoke_align.MEMBER_NAMES, vid)
                self.assertTrue(all(a < b for a, b in spans), vid)
                self.assertTrue(all(b1 < a2 for (_, b1), (a2, _) in zip(spans, spans[1:])), vid)
        for key, perf in doc["performances"].items():
            _, song, _ = key.split("/")
            self.assertIn(perf["video"], doc["videos"], key)
            self.assertEqual(doc["videos"][perf["video"]]["songId"], int(song), key)
            self.assertGreaterEqual(perf["corr"], karaoke_zuramaru.MIN_CORR, key)
            self.assertGreaterEqual(perf["corr"] - perf["rival"], 0.1, key)  # clear of the next best offset

    def test_reading_fixes(self) -> None:
        # the sung reading goes in as an explicit reading: one run for 何百回, and the romaji spaced as the wiki's
        def romaji(doc):
            runs = doc["lines"][0]["runs"]
            return "".join("".join(m["r"] for m in r.get("m") or []) + (" " if r.get("rSpace") else "") for r in runs)

        doc = karaoke_lyrics.build_song_lyrics(619, "", "", ["今を何百回\u3000何千回越えたとしても"],
                                               ["Ima o nanbyakkai nanzenkai koeta to shite mo"])
        self.assertIn("何百回", [r["k"] for r in doc["lines"][0]["runs"]])
        self.assertTrue(romaji(doc).startswith("ima o nanbyakkai"))
        self.assertEqual(doc["lines"][0]["ja"], "今を何百回\u3000何千回越えたとしても")
        doc = karaoke_lyrics.build_song_lyrics(844, "", "", ["届ケ\u3000届ケ\u3000月へ"], ["Todoke todoke tsuki e"])
        self.assertEqual(romaji(doc).split(), ["todoke", "todoke", "tsuki", "e"])
        doc = karaoke_lyrics.build_song_lyrics(705, "", "", ["永遠まで（永遠まで）"], ["Towa made (towa made)"])
        self.assertEqual([r["m"][0]["y"] for r in doc["lines"][0]["runs"] if r["k"] == "永遠"], ["と", "と"])
        with self.assertRaises(ValueError):  # a fix that no longer matches its line says so
            karaoke_lyrics.READING_FIXES[(1, "x")] = {"y": "よ"}
            try:
                karaoke_lyrics.with_reading_fixes(1, "x")
            finally:
                del karaoke_lyrics.READING_FIXES[(1, "x")]

    def test_romaji_fixes(self) -> None:
        doc = karaoke_lyrics.build_song_lyrics(503, "", "", ["浮世を駆け抜けて 咲き誇れ"], ["Ikiyo o kakenukete sakihokore"])
        first = doc["lines"][0]["runs"][0]
        self.assertEqual(first["k"], "浮世")
        self.assertEqual([m["y"] for m in first["m"]], ["う", "き", "よ"])


if __name__ == "__main__":
    unittest.main()
