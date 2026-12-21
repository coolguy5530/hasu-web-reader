#!/usr/bin/env python3
"""Tests for scripts/karaoke_fixes.py (viewers' karaoke fixes, #113): uv run python -I scripts/test_karaoke_fixes.py"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))

import karaoke_fixes as kf  # noqa: E402

CASES = json.loads((SCRIPTS / "karaoke_fixes_cases.json").read_text(encoding="utf-8"))["cases"]


def run(text: str, t: float) -> dict:
    return {"k": text, "m": [{"t": t, "d": 0.3, "r": "x"}]}


def doc() -> dict:
    # "Just do it" three times, 2.5 s apart (as in fes-20240429's Identity), with another line between
    lines = [
        {"s": 10.0, "e": 11.5, "c": [1031], "runs": [run("Just do it", 10.4)]},
        {"s": 12.5, "e": 14.0, "c": [1032], "runs": [run("Just do it", 12.9)]},
        {"s": 13.0, "e": 14.0, "c": [1033], "role": 1, "runs": [run("Yeah", 13.2)]},
        {"s": 15.0, "e": 16.5, "c": [], "runs": [run("Just do it", 15.4)]},
    ]
    return {"version": 1, "source": {}, "songs": [{"songId": 7, "start": 9.6, "end": 20, "lines": lines}]}


def fix(**kw) -> dict:
    return {"id": "20261219T000000Z-00000001", "songId": 7, "songStart": 10, "n": 1, "text": "Just do it", **kw}


class ApplyToLine(unittest.TestCase):
    def test_shared_cases(self):
        # src/live/karaokeFix.ts gives the same lines (karaokeFix.test.mjs)
        for c in CASES:
            with self.subTest(c["name"]):
                self.assertEqual(kf.apply_to_line(c["line"], c["fix"]), c["expect"])


class ApplyFixes(unittest.TestCase):
    def test_finds_the_nth_line_with_that_text(self):
        d = doc()
        kf.apply_fixes(d, [fix(kind="singers", c=[1031, 1032])])
        lines = d["songs"][0]["lines"]
        self.assertEqual([l["c"] for l in lines], [[1031], [1031, 1032], [1033], []])
        self.assertEqual(lines[1]["fx"], ["20261219T000000Z-00000001"])

    def test_timing_fix_is_absolute_and_idempotent(self):
        d = doc()
        f = fix(kind="time", to=12.6)
        self.assertEqual(kf.apply_fixes(d, [f])[0]["status"], "applied")
        once = json.loads(json.dumps(d))
        self.assertEqual(kf.apply_fixes(d, [f])[0]["status"], "already")
        self.assertEqual(d, once)
        self.assertEqual(kf.first_mora(d["songs"][0]["lines"][1]), 12.6)

    def test_after_realignment_the_same_line_is_found(self):
        d = doc()
        for l in d["songs"][0]["lines"]:  # karaoke_align.py re-timed the song a little
            l["s"] += 0.2
            l["runs"][0]["m"][0]["t"] += 0.2
        kf.apply_fixes(d, [fix(kind="time", to=12.6)])
        self.assertEqual(kf.first_mora(d["songs"][0]["lines"][1]), 12.6)

    def test_refuses_to_pass_the_same_words(self):
        d = doc()
        before = json.loads(json.dumps(d))
        res = kf.apply_fixes(d, [fix(kind="time", to=15.5)])
        self.assertEqual(res[0]["status"], "skipped")
        self.assertIn("same words", res[0]["note"])
        self.assertEqual(d, before)

    def test_missing_line_is_skipped(self):
        d = doc()
        res = kf.apply_fixes(d, [fix(kind="singers", c=[], n=5)])
        self.assertIn("not found", res[0]["note"])


class LocalRun(unittest.TestCase):
    def test_pull_apply_mark(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            (tmp / "fixes" / "karaoke").mkdir(parents=True)
            report = {"id": "20261219T010203Z-abcdef01", "status": "accepted", "live": "fes-x", "songId": 7, "songStart": 10,
                      "line": {"s": 12.5, "e": 14.0, "t0": 12.9, "c": [1032], "text": "Just do it", "n": 1},
                      "kind": "time", "to": 12.7, "final": {"to": 12.65}, "note": "a note", "device": "phone",
                      "reviewedAt": "2026-12-19T01:05:00Z"}
            (tmp / "fixes" / "karaoke" / f"{report['id']}.json").write_text(json.dumps(report))
            # one the script refuses: past the third "Just do it"
            bad = {**report, "id": "20261219T010204Z-abcdef02", "final": {"to": 15.6}}
            (tmp / "fixes" / "karaoke" / f"{bad['id']}.json").write_text(json.dumps(bad))
            kf.save_json(tmp / "assets" / "live" / "fes-x" / "karaoke.json", doc())
            log_was = kf.LOG
            kf.LOG = tmp / "log.json"
            try:
                kf.main_args(["pull", "--from-dir", str(tmp / "fixes")])
                log = json.loads(kf.LOG.read_text())
                self.assertEqual(log["fes-x"][0]["to"], 12.65, "the reviewer's adjusted time")
                self.assertEqual(len(log["fes-x"]), 2)
                self.assertNotIn("note", log["fes-x"][0], "nothing from the sender goes in the public log")
                self.assertNotIn("device", log["fes-x"][0])
                kf.main_args(["apply", "--assets", str(tmp / "assets")])
                out = json.loads((tmp / "assets" / "live" / "fes-x" / "karaoke.json").read_text())
                self.assertEqual(kf.first_mora(out["songs"][0]["lines"][1]), 12.65)
                kf.main_args(["upload", "--assets", str(tmp / "assets"), "--from-dir", str(tmp / "fixes")])
                marked = json.loads((tmp / "fixes" / "karaoke" / f"{report['id']}.json").read_text())
                self.assertEqual(marked["status"], "applied")
                skipped = json.loads((tmp / "fixes" / "karaoke" / f"{bad['id']}.json").read_text())
                self.assertEqual(skipped["status"], "accepted", "a fix that wasn't applied isn't marked applied")
            finally:
                kf.LOG = log_was


class PullSync(unittest.TestCase):
    def test_rereviewed_and_reopened_reports(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            d = tmp / "fixes" / "karaoke"
            d.mkdir(parents=True)
            line = {"s": 12.5, "e": 14.0, "t0": 12.9, "c": [1032], "text": "Just do it", "n": 1}
            a = {"id": "20261219T000001Z-0000000a", "status": "accepted", "live": "fes-x", "songId": 7, "songStart": 10, "line": line,
                 "kind": "time", "to": 12.7, "reviewedAt": "2026-12-19T00:00:00Z"}
            b = {**a, "id": "20261219T000002Z-0000000b", "kind": "singers", "c": [1031], "names": {"1031": "Kaho"}}
            for r in (a, b):
                (d / f"{r['id']}.json").write_text(json.dumps(r))
            log_was = kf.LOG
            kf.LOG = tmp / "log.json"
            try:
                kf.main_args(["pull", "--from-dir", str(tmp / "fixes")])
                (d / f"{a['id']}.json").write_text(json.dumps({**a, "final": {"to": 12.8}}))  # reopened, accepted at 12.8
                (d / f"{b['id']}.json").write_text(json.dumps({**b, "status": "rejected"}))
                kf.main_args(["pull", "--from-dir", str(tmp / "fixes")])
                log = json.loads(kf.LOG.read_text())
                self.assertEqual([(f["id"], f.get("to")) for f in log["fes-x"]], [(a["id"], 12.8)])
            finally:
                kf.LOG = log_was


if __name__ == "__main__":
    unittest.main()
