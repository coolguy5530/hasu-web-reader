"""What the story reader's audio did in a scripts/story_audio_slow.mjs run (#193), from the page probe's log.

    uv run scripts/story_audio_report.py .inspect-tmp/slow-network/slow-page.jsonl [more runs...]

Per run: voice heard twice (a line's play() seeking back over what the same recording already played: auto mode reading
on into the next part of a shared recording while the line's stage loaded), when the BGM started against the first
voice, the SEs that played, media elements that stalled mid-play (waiting after playing), audio-thread underruns (the
probe's worklet), main-thread stalls, and the AudioContext's rate. And when, since the page opened, line 1's stage
was in, the first BGM's file was in, the first voice and the BGM started, and (from the run's requests.jsonl) the GLBs.
"""

import json
import os
import sys


def report(path: str) -> None:
    log = [json.loads(line) for line in open(path) if line.strip()]
    pos: dict[str, tuple[int, float, bool]] = {}  # src -> (t, currentTime, playing)
    repeats: list[float] = []
    stalls: list[tuple[str, int]] = []
    waiting_since: dict[str, int] = {}
    for e in log:
        src = e.get("src")
        if not src:
            continue
        ev = e["ev"]
        if ev == "playing":
            if src in waiting_since:
                stalls.append((src, e["t"] - waiting_since.pop(src)))
            pos[src] = (e["t"], e["ct"], True)
        elif ev == "waiting" and pos.get(src, (0, 0, False))[2]:
            waiting_since[src] = e["t"]
        elif ev in ("pause", "ended"):
            waiting_since.pop(src, None)
            pos[src] = (e["t"], e["ct"], False)
        elif ev == "play()" and e["ct"] > 0 and src in pos:
            t, ct, playing = pos[src]
            before = ct + ((e["t"] - t) / 1000 if playing else 0)
            if before - e["ct"] > 0.1:
                repeats.append(round(before - e["ct"], 2))
    first_voice = next((e["t"] for e in log if e["ev"] == "playing" and e.get("src", "").startswith("vo_")), None)
    bgm = next((e["t"] for e in log if e["ev"] == "buffer.start"), None)
    ses = sorted({e["src"] for e in log if e["ev"] == "playing" and e.get("src", "").startswith("se_")})
    underruns = [e["ms"] for e in log if e["ev"] == "underrun"]
    main_stalls = [e["ms"] for e in log if e["ev"] in ("stall", "longtask")]
    ctx = next((e for e in log if e["ev"] == "ctx"), {})
    lines = [e["line"] for e in log if e["ev"] == "line"]
    print(f"== {path}")
    print(f"  read to line {lines[-1] if lines else '?'}; AudioContext {ctx.get('rate')} Hz, last state "
          f"{next((e['state'] for e in reversed(log) if e['ev'] in ('ctx', 'ctx-state')), '?')}")
    print(f"  voice heard twice: {len(repeats)} times, {sum(repeats):.1f} s {repeats}")
    if bgm is not None and first_voice is not None:
        print(f"  BGM started {(bgm - first_voice) / 1000:+.1f} s from the first voice")
    else:
        print(f"  BGM started: {'never' if bgm is None else 'yes'}; first voice: {'never' if first_voice is None else 'yes'}")
    # since the page opened: line 1's stage in (the loading pill gone after "Loading line", 200 ms late: line 1 or the
    # part's opening, which plays once the stage is in, comes on screen), the first BGM's file in
    loading = next((e["t"] for e in log if e["ev"] == "status" and e["text"].startswith("Loading line")), None)
    shown = next((e["t"] for e in log if e["ev"] == "status" and not e["text"] and loading is not None and e["t"] > loading), None)
    bgm_in = next((e["t"] for e in log if e["ev"] == "fetched" and e.get("src", "").startswith("bgm_")), None)
    s = lambda t: "?" if t is None else f"{t / 1000:.1f} s"
    print(f"  line 1's stage in {s(shown)}, BGM file in {s(bgm_in)}, first voice {s(first_voice)}, BGM started {s(bgm)}")
    head, name = os.path.split(path)
    requests = os.path.join(head, name[: -len("page.jsonl")] + "requests.jsonl") if name.endswith("page.jsonl") else ""
    if requests and os.path.exists(requests):
        reqs = [json.loads(line) for line in open(requests) if line.strip()]
        t0 = min((r["t"] for r in reqs), default=0)
        glbs = [r for r in reqs if r["path"].endswith(".glb") and r.get("sent")]
        if glbs:
            print(f"  GLBs: {len(glbs)}, {sum(r['sent'] for r in glbs) / 1e6:.1f} MB sent, last in "
                  f"{max(r['t'] + r['ms'] for r in glbs) / 1000 - t0 / 1000:.1f} s after the page's first request")
    print(f"  SEs played: {len(ses)} {ses[:6]}")
    print(f"  mid-play stalls: {len(stalls)}, {sum(ms for _, ms in stalls)} ms {stalls[:6]}")
    print(f"  audio-thread underruns: {len(underruns)} {underruns[:10]}")
    print(f"  main-thread stalls / long tasks: {len(main_stalls)}, max {max(main_stalls, default=0)} ms, "
          f"total {sum(main_stalls)} ms")


for p in sys.argv[1:]:
    report(p)
