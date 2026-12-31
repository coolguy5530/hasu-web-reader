#!/usr/bin/env python3
"""
ADV Script Compiler & Bilingual Translation Aligner for hasu-web-reader.

Compiles raw Link! Like! Love Live! story scripts (`story_main_<ScriptId>.txt`) into
seekable 3D scene snapshots + intra-turn choreography timelines + aligned multi-source
bilingual translations (`public/data/scenarios/<slug>.json`, e.g. 103-ep1-part1.json, and `public/data/catalog.json`).
"""

from __future__ import annotations

import copy
import difflib
import html
import json
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_CACHE_DIR = ROOT_DIR / "data_cache"
PUBLIC_DIR = ROOT_DIR / "public"
PUBLIC_ASSETS_DIR = PUBLIC_DIR / "assets"
PUBLIC_DATA_DIR = PUBLIC_DIR / "data"
HASU_DUB_DIR = ROOT_DIR.parent / "hasu-dub"
# the game's story scripts (story_main_txt.zip, backed up to the bucket's dump/; see CLAUDE.md)
STORY_DIR = ROOT_DIR / "data-inspect" / "story_main_txt"

sys.path.insert(0, str(Path(__file__).resolve().parent))
import idolst_en  # noqa: E402
import riimuda_en  # noqa: E402
import jp_lexer  # noqa: E402

JMDICT_RELEASE_URL = (
    "https://github.com/scriptin/jmdict-simplified/releases/download/"
    "3.6.2%2B20261123231529/jmdict-eng-3.6.2%2B20261123231529.json.zip"
)
SE_DURATIONS_CACHE = DATA_CACHE_DIR / "se_durations.json"
# the story_seenvironment asset ([SE環境設定]'s groups and cues; scripts/export_motion_se.py)
SE_ENVIRONMENT = DATA_CACHE_DIR / "story_seenvironment.json"
# Some exported "ambience" cues are a single sub-second fragment (e.g. one footstep);
# looping those turns into an endless tapping sound, so only real beds loop.
MIN_LOOP_SE_SEC = 3.0
# The timed moves that run on across messages, which a line resumes (resumed_moves), a later move on the field starts
# from (running_value) and a cut in a line's opening sets the start of (opening_cut)
CARRIED_MOVES = ("camera_move", "camera_rotate", "bg_move")


def load_lexer() -> jp_lexer.Lexer | None:
    jm_dir = DATA_CACHE_DIR / "jmdict"
    jm_json = jp_lexer.find_jmdict_json(jm_dir)
    if not jm_json:
        jm_dir.mkdir(parents=True, exist_ok=True)
        zip_path = jm_dir / "jmdict-eng.json.zip"
        try:
            print("Downloading JMdict (scriptin/jmdict-simplified)...")
            req = urllib.request.Request(JMDICT_RELEASE_URL, headers={"User-Agent": "hasu-web-reader/1.0"})
            with urllib.request.urlopen(req, timeout=120) as resp:
                zip_path.write_bytes(resp.read())
            shutil.unpack_archive(str(zip_path), str(jm_dir))
        except Exception as e:  # noqa: BLE001
            print(f"[WARN] JMdict unavailable ({e}); Japanese word lookup will be disabled.")
            return None
        jm_json = jp_lexer.find_jmdict_json(jm_dir)
        if not jm_json:
            return None
    dictionary = jp_lexer.Dictionary(jm_json, Path(__file__).resolve().parent / "hasu_terms.json")
    zipf = jp_lexer.load_zipf_table(DATA_CACHE_DIR / "wordfreq_ja.json")
    if not zipf:
        print("[WARN] data_cache/wordfreq_ja.json missing; segmentation falls back to dictionary-only scoring.")
    return jp_lexer.Lexer(dictionary, zipf)


_se_durations: dict[str, float] | None = None


def se_duration_sec(se_id: str) -> float | None:
    """Duration of a cached SE clip (ffprobe, memoised in data_cache/se_durations.json)."""
    global _se_durations
    if _se_durations is None:
        _se_durations = json.loads(SE_DURATIONS_CACHE.read_text(encoding="utf-8")) if SE_DURATIONS_CACHE.exists() else {}
    if se_id in _se_durations:
        return _se_durations[se_id]
    local = PUBLIC_ASSETS_DIR / "sound" / "effects" / f"{se_id}.webm"
    if not local.exists() or not shutil.which("ffprobe"):
        return None
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(local)],
            capture_output=True, text=True, timeout=20, check=True,
        ).stdout.strip()
        dur = round(float(out), 3)
    except Exception:  # noqa: BLE001
        return None
    _se_durations[se_id] = dur
    SE_DURATIONS_CACHE.write_text(json.dumps(_se_durations, indent=2, sort_keys=True), encoding="utf-8")
    return dur


def is_looping_se(se_id: str) -> bool:
    if "ambience" not in se_id:
        return False
    dur = se_duration_sec(se_id)
    return dur is None or dur >= MIN_LOOP_SE_SEC

CHAR_META: dict[str, dict[str, Any]] = {
    "花帆": {"id": 1031, "en": "Kaho", "enLower": "kaho", "color": "#f8b500", "lightColor": "#fff3d1"},
    "さやか": {"id": 1032, "en": "Sayaka", "enLower": "sayaka", "color": "#5383c3", "lightColor": "#dce8f7"},
    "瑠璃乃": {"id": 1033, "en": "Rurino", "enLower": "rurino", "color": "#e7609e", "lightColor": "#fce0ee"},
    "梢": {"id": 1021, "en": "Kozue", "enLower": "kozue", "color": "#68be8d", "lightColor": "#dff3e7"},
    "綴理": {"id": 1022, "en": "Tsuzuri", "enLower": "tsuzuri", "color": "#ba2636", "lightColor": "#f7d9dc"},
    "慈": {"id": 1023, "en": "Megumi", "enLower": "megumi", "color": "#c8c2c6", "lightColor": "#f2f0f1"},
    "吟子": {"id": 1041, "en": "Ginko", "enLower": "ginko", "color": "#a2d7dd", "lightColor": "#e9f6f8"},
    "小鈴": {"id": 1042, "en": "Kosuzu", "enLower": "kosuzu", "color": "#fad764", "lightColor": "#fef6dc"},
    "姫芽": {"id": 1043, "en": "Hime", "enLower": "hime", "color": "#9d8de2", "lightColor": "#ece8fa"},
    "セラス": {"id": 1052, "en": "Ceras", "enLower": "ceras", "color": "#f56565", "lightColor": "#fde2e2"},
    "泉": {"id": 1051, "en": "Izumi", "enLower": "izumi", "color": "#4fd1c5", "lightColor": "#ddf7f5"},
    "沙知": {"id": 1011, "en": "Sachi", "enLower": "sachi", "color": "#8c9eff", "lightColor": "#e8ecff"},
}

SPEAKER_EN_MAP: dict[str, str] = {
    **{k: v["en"] for k, v in CHAR_META.items()},
    "寮母": "Dorm Mother",
    "二人": "Both",
    "一同": "Everyone",
    "生徒A": "Student A",
    "生徒B": "Student B",
    "部員A": "Club Member A",
    "部員B": "Club Member B",
    "NARRATION": "Narration",
}

BGM_ALIASES = {
    "BgmAdvMorning0001": "bgm_adv_morning_0001",
    "Morning_0001": "bgm_adv_morning_0001",
    "BgmAdvComical0001": "bgm_adv_comical_0001",
    "Comical_0001": "bgm_adv_comical_0001",
    "BgmAdvSentimental0001": "bgm_adv_sentimental_0001",
    "Sentimental_0001": "bgm_adv_sentimental_0001",
    "BgmAdvEvening0001": "bgm_adv_evening_0001",
    "Evening_0001": "bgm_adv_evening_0001",
    "BgmAdvAfternoon0001": "bgm_adv_afternoon_0001",
    "Afternoon_0001": "bgm_adv_afternoon_0001",
    "BgmAdvSerious0001": "bgm_adv_serious_0001",
    "Serious_0001": "bgm_adv_serious_0001",
}


_se_environment: dict[str, dict] | None = None


def se_environment() -> dict[str, dict]:
    """[SE環境設定]'s groups: name -> {seName, cues: {name: cueName}}."""
    global _se_environment
    if _se_environment is None:
        _se_environment = json.loads(SE_ENVIRONMENT.read_text(encoding="utf-8"))
    return _se_environment


def normalize_bgm_id(raw_bgm: str) -> str:
    if raw_bgm in BGM_ALIASES:
        return BGM_ALIASES[raw_bgm]
    if raw_bgm.startswith("Bgm"):
        s = re.sub(r"([a-z])([A-Z])", r"\1_\2", raw_bgm)
        s = re.sub(r"([A-Za-z])(\d+)", r"\1_\2", s)
        return s.lower()
    return raw_bgm.lower()


def vector3_operand(s: str) -> list[float] | None:
    """An operand as the game's script parser files it as a Vector3, or None. StoryScriptConverter.AdvScriptLineToMnemonic
    (5.1.0 RVA 0x4162124) tries each operand as a Vector3 (TryVector3Parse, RVA 0x41627C4: split on `,`, 2 or 3 numbers,
    z 0 when 2), then a float array (TryFloatArrayParse: 4 or more), then a float (rValues), else a string (sValues).
    So 10400404's `[キャラ移動 吟子 -0.8,-1.25]` seats her at z 0."""
    parts = s.split(",")
    if len(parts) not in (2, 3) or not all(re.fullmatch(r"\s*[-+]?(\d+\.?\d*|\.\d+)\s*", p) for p in parts):
        return None
    return [float(p) for p in parts] + [0.0] * (3 - len(parts))


def parse_vec(s: str, default: list[float]) -> list[float]:
    if len(default) == 3:
        return vector3_operand(s) or default
    try:
        parts = [float(x) for x in s.split(",")]
        return parts if len(parts) == len(default) else default
    except Exception:
        return default


def tween_value(start: list[float], end: list[float], p: float, easing: Any) -> list[float]:
    """A camera / background tween's value `p` (0-1) of the way through: the commands' TweenEase (CameraMoveCommand /
    BackgroundMoveCommand, 5.1.0 RVAs 0x413004C / 0x412D618): 1 Linear, else OutQuad."""
    p = min(max(p, 0.0), 1.0)
    e = p if easing == 1 else 1 - (1 - p) * (1 - p)
    return [round(a + (b - a) * e, 4) for a, b in zip(start, end)]


# The fades the game draws with a cover of its own rather than BlackOut's flat colour (`wipe` in the scenario; the
# "Screen fades" handler below): BlackOutX from the left or right, DoubleDarkling's disc
FADE_COVERS = {"ブラックアウトフロムレフト": "left", "ブラックアウト": "right", "円": "circle"}


def split_mnemonic(args: list[str]) -> tuple[list[str], list[list[float]]]:
    """The game's StoryMnemonic keeps a command's vector arguments (`x,y,z`) in a list of their own,
    apart from the plain strings, and commands index each list separately: in
    `[キャラ小物直接表示 さやか RightHand ppadv441_sp_sayaka sayakasp  kahosp pos rot scale]`
    the stray `kahosp` is string 4 (unused) and pos/rot/scale are still vectors 0-2. (vector3_operand: a two-number
    vector has z 0; a float array of 4 or more goes to a third list no command here reads.)"""
    strings: list[str] = []
    vectors: list[list[float]] = []
    for a in args:
        vec = vector3_operand(a)
        if vec is not None:
            vectors.append(vec)
        elif not (len(a.split(",")) > 3 and all(re.fullmatch(r"\s*[-+]?(\d+\.?\d*|\.\d+)\s*", p) for p in a.split(","))):
            strings.append(a)
    return strings, vectors


def vec3_at(vectors: list[list[float]], i: int, default: list[float]) -> list[float]:
    """The mnemonic's vector `i` (split_mnemonic), or `default` when the command has none there or it isn't x,y,z."""
    return vectors[i] if len(vectors) > i and len(vectors[i]) == 3 else default


def sound_operands(args: list[str]) -> tuple[list[str], list[float]]:
    """A sound command's names and numbers, apart: the game reads them from the StoryMnemonic's separate sValues /
    rValues lists (GetSValue / GetRValue), so 10301301's `[BGMボリューム変更 0.3 bgm_… bgm_… 3]` is volume 0.3 over 3 s.
    (A vector or a malformed number is in neither list's numbers: vector3_operand. An all-digit name would be a number;
    no sound command in the scripts has one.)"""
    number = r"-?(\d+(\.\d*)?|\.\d+)"
    return [a for a in args if not re.fullmatch(number, a)], [float(a) for a in args if re.fullmatch(number, a)]


def rvalue(nums: list[float], i: int) -> float:
    """Operands.GetRValue (5.1.0 RVA 0x4146A88): the i-th number, 0 past the end."""
    return nums[i] if len(nums) > i else 0.0


def clean_text(raw_text: str) -> str:
    return (
        raw_text.replace("[r]", "\n")
        .replace("[Space]", " ")
        .replace("\\n", "\n")
        .replace("\\s", " ")
        .strip()
    )


def extract_hasuko_html_lines(html_text: str) -> list[dict[str, str]]:
    rows = re.findall(
        r'<div class="chara_[^"]+">(.*?)</div><div class="message_[^"]+">(.*?)</div>',
        html_text,
        re.S,
    )
    out = []
    for chara, msg in rows:
        c = html.unescape(re.sub(r"<[^>]+>", "", chara)).strip()
        m = html.unescape(re.sub(r"<br\s*/?>", "\n", msg)).strip()
        m = re.sub(r"<[^>]+>", "", m).strip()
        out.append({"speaker": c, "text": m})
    return out


def fetch_or_load_hasuko(script_id: str, lang: str = "en", quiet: bool = False) -> list[dict[str, str]]:
    cache_file = DATA_CACHE_DIR / f"hasuko_{lang}_{script_id}.html"
    if not cache_file.exists():
        if lang == "en" and script_id == "10300101" and (HASU_DUB_DIR / "hasu_ko_10300101.html").exists():
            cache_file.write_text((HASU_DUB_DIR / "hasu_ko_10300101.html").read_text(encoding="utf-8"), encoding="utf-8")
        else:
            url = (
                f"https://hasu-ko.vercel.app/en/story/{script_id}"
                if lang == "en"
                else f"https://hasu-ko.vercel.app/story/{script_id}"
            )
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "hasu-web-reader/1.0"})
                with urllib.request.urlopen(req, timeout=15) as resp:
                    cache_file.write_text(resp.read().decode("utf-8"), encoding="utf-8")
            except Exception as e:
                if not quiet:
                    print(f"[WARN] Could not fetch {url}: {e}")
                return []
    return extract_hasuko_html_lines(cache_file.read_text(encoding="utf-8"))


def hasuko_page_candidates(script_id: str) -> list[str]:
    """Hasu-KO pages that may hold a part, most likely first. Most series are numbered by the
    part's position in the game's order (104007 opens with the interlude 10400791, so Hasu-KO's
    10400701 is that interlude and our 10400701 is their 10400702), but some interludes keep their
    own script id (10300391, 10500191, 10501291) and 105001 numbers every part by script id."""
    out = []
    if STORY_INDEX_PATH.exists():
        for s in json.loads(STORY_INDEX_PATH.read_text(encoding="utf-8"))["series"]:
            ids = [p["scriptId"] for p in s["parts"]]
            if script_id in ids:
                out.append(f"{s['id']}{ids.index(script_id) + 1:02d}")
    return list(dict.fromkeys(out + [script_id]))


def pick_hasuko_page(speakers: list[str], candidates: list[str]) -> tuple[str, list[dict[str, str]]]:
    """The candidate page whose speaker sequence matches our lines best (the first on a tie), with
    its English rows; the first candidate and no rows when none has any."""
    best: tuple[float, str, list[dict[str, str]]] = (-1.0, candidates[0], [])
    for i, cid in enumerate(candidates):
        rows = fetch_or_load_hasuko(cid, "en", quiet=i > 0)
        if not rows:
            continue
        score = difflib.SequenceMatcher(None, speakers, [r["speaker"] for r in rows], autojunk=False).ratio()
        if score > best[0]:
            best = (score, cid, rows)
    return best[1], best[2]


def align_rows(ours: list[str], theirs: list[str]) -> dict[int, int]:
    """Pair our lines with a translation's rows by their speaker sequence: by position when the
    counts agree, else through difflib's matching runs (equal runs, and replaced runs of the same
    length); lines in the unmatched gaps get no translation rather than a neighbour's."""
    if len(ours) == len(theirs):
        return {i: i for i in range(len(ours))}
    pairs: dict[int, int] = {}
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, ours, theirs, autojunk=False).get_opcodes():
        if tag == "equal" or (tag == "replace" and i2 - i1 == j2 - j1):
            pairs.update({i1 + k: j1 + k for k in range(i2 - i1)})
    return pairs


def load_ep1_part1_dub_script() -> list[dict[str, str]]:
    p = HASU_DUB_DIR / "ep1-part1-script.txt"
    if not p.exists():
        return []
    out = []
    for line in p.read_text(encoding="utf-8").splitlines():
        parts = [x.strip() for x in line.split("|", 2)]
        if len(parts) == 3:
            out.append({"speaker": parts[1], "text": parts[2]})
    return out


def motion_start(
    script_id: str,
    line_num: int,
    n_turns: int,
    immediate: bool,
    play_type: int = 2,
    breathing: float | None = None,
    normalized_time: float | None = None,
) -> dict[str, Any]:
    """Which command started a character's current motion, and how, carried in every snapshot.

    The player plays a motion's opening only when the motion starts on screen. A snapshot alone
    can't say that (the same motion can be started again, and a jump lands mid-motion), so each
    start is identified by its script line and the turn it falls in (commands before the first
    message belong to turn 0; commands after a line's last wait belong to the next line, which
    compile_script patches in when that line's message arrives). How it starts comes from the command's arguments, as the game reads
    them (CLAUDE.md, "Story motions"):
      キャラモーション再生 <char> <mot> <playType> [breathing]
      キャラモーション即時再生 <char> <mot> <playType> <normalizedTime>
    playType picks the starting state (0 in, 1 loop, 2 action); breathing is the weight of the
    additive breathing layer (the game uses 0.2 when it's omitted).
    """
    return {
        "motionCmd": f"{script_id}:{line_num}",
        "motionStartTurn": max(n_turns - 1, 0),
        "motionImmediate": immediate,
        "motionPlayType": play_type,
        "motionBreathing": breathing,
        "motionNormalizedTime": normalized_time,
    }


def slug_for_script_id(script_id: str) -> str:
    """Human-readable story id: 10300101 (term 103, episode 001, part 01) -> "103-ep1-part1".

    Keep in sync with slugForScriptId() in src/storySlug.ts.
    """
    m = re.fullmatch(r"(\d{3})(\d{3})(\d{2})", script_id)
    if not m:
        return script_id
    return f"{m.group(1)}-ep{int(m.group(2))}-part{int(m.group(3))}"


# Asset paths referenced by the script but absent from public/assets (reported after the build).
MISSING_ASSETS: dict[str, str] = {}
# script commands no handler took, with the scripts using them (printed after the build)
UNHANDLED_COMMANDS: dict[str, set[str]] = {}

# What's in our asset store (bucket), from scripts/update_store_manifest.sh, so the compiled JSON
# is the same whether or not public/assets/ is populated locally. Without the manifest, fall back
# to the local cache.
STORE_MANIFEST_PATH = DATA_CACHE_DIR / "asset_store_manifest.txt"
STORE_MANIFEST: set[str] | None = (
    set(STORE_MANIFEST_PATH.read_text(encoding="utf-8").split()) if STORE_MANIFEST_PATH.exists() else None
)

# The game's ModelSocketData assets, where `[キャラ小物表示]` attaches a hand prop
# (scripts/export_item_sockets.py).
ITEM_SOCKETS_PATH = DATA_CACHE_DIR / "item_sockets.json"
ITEM_SOCKETS: dict[str, dict[str, Any]] = (
    json.loads(ITEM_SOCKETS_PATH.read_text(encoding="utf-8")) if ITEM_SOCKETS_PATH.exists() else {}
)


# Loop regions of the BGM re-exported from the game's CRI banks (scripts/export_bgm.py), in samples.
BGM_LOOPS_PATH = DATA_CACHE_DIR / "bgm_loops.json"
BGM_LOOPS: dict[str, dict[str, Any]] = (
    json.loads(BGM_LOOPS_PATH.read_text(encoding="utf-8")) if BGM_LOOPS_PATH.exists() else {}
)


def bgm_source(bgm_id: str, script_id: str) -> tuple[str, list[float] | None, str | None]:
    """URL, loop region [start, end] (seconds) and fallback URL for a BGM: the CRI re-export with
    the game's loop points when it's in the store (the old MP3 as the fallback for browsers that
    can't decode Opus), else the old MP3, looped whole by the player."""
    info = BGM_LOOPS.get(bgm_id)
    webm_rel, mp3_rel = f"bgm/{bgm_id}.webm", f"bgm/{bgm_id}.mp3"
    if info and asset_in_store(webm_rel):
        loop = None
        if info.get("loopStart") is not None and info.get("loopEnd"):
            rate = info["sampleRate"]
            loop = [round(info["loopStart"] / rate, 6), round(info["loopEnd"] / rate, 6)]
        fallback = asset_url(mp3_rel, script_id) if asset_in_store(mp3_rel) else None
        return asset_url(webm_rel, script_id), loop, fallback
    return asset_url(mp3_rel, script_id), None, None


# Novel mode (Tecotec.BeginNovelCommand ... AddNovelTextCommand; School.Story.NovelView, 5.1.0 RVAs in the handlers below).
# A novel text types out over its voice's length (StorySoundManager.GetVoiceLength), or 0.06 s a character without one
# (AddNovelTextCommand.SHOW_CHAR_SECOND; GetDisplayTime, RVA 0x413C2A4), then auto mode waits NovelView's Normal
# WaitInterval, 1 s (table at 0x1B0278C: Normal 1, HighSpeed 0.5, Immediate 0.1). The voice lengths are
# scripts/voice_durations.py's, from the store's clips.
NOVEL_SEC_PER_CHAR = 0.06
NOVEL_AUTO_WAIT_SEC = 1.0
# BeginNovelCommand / FinishNovelCommand.DEFAULT_FADE_TIME (float at 0x1AFF81C): the novel view's fade in and out
NOVEL_FADE_SEC = 0.2
# ModelHandler.OffScreenPosition (its .cctor, 5.1.0 RVA 0x497B5F4: the float pair at 0x1ABBD30, z 0): where Dismiss parks
# a character, and where [キャラ表示] works out her first gaze point from (below, pin_gaze)
OFF_SCREEN_POSITION = [100.0, 0.0, 0.0]
VOICE_DURATIONS_PATH = DATA_CACHE_DIR / "voice_durations.json"
VOICE_DURATIONS: dict[str, float] = (
    json.loads(VOICE_DURATIONS_PATH.read_text(encoding="utf-8")) if VOICE_DURATIONS_PATH.exists() else {}
)
# What the story camera draws, which novel mode freezes (NovelView.UpdateBackground renders it once, RVA 0x43F06F4)
NOVEL_FRAME_KEYS = ("background", "camera", "lighting", "characters", "props")

# The story camera (resources.assets StoryCamera prefab): vertical field of view 10.
STORY_CAMERA_FOV = 10.0
# A background is a SpriteRenderer (StoryModelSpace.SetBackgroundSprite): its size is the sprite's
# pixels / pixels-per-unit (scripts/export_backgrounds.py records both); most are 1940x1100 @ 100.
BACKGROUND_SIZES_PATH = DATA_CACHE_DIR / "background_sizes.json"
BACKGROUND_SIZES: dict[str, list[float]] = (
    json.loads(BACKGROUND_SIZES_PATH.read_text(encoding="utf-8")) if BACKGROUND_SIZES_PATH.exists() else {}
)
STANDARD_BG_SIZE = (19.4, 11.0)
# Still pictures ([一枚絵口パク開始 <name>]): each prefab's Image size in canvas units (a 1920 x 1080 rect over the
# 3D view), from scripts/export_stills.py.
STILL_LAYOUTS_PATH = DATA_CACHE_DIR / "still_layouts.json"
STILL_LAYOUTS: dict[str, dict[str, Any]] = (
    json.loads(STILL_LAYOUTS_PATH.read_text(encoding="utf-8")) if STILL_LAYOUTS_PATH.exists() else {}
)
# Movies ([動画表示 <name>]): file and play time of each, from scripts/export_story_movies.py.
STORY_MOVIES_PATH = DATA_CACHE_DIR / "story_movies.json"
STORY_MOVIES: dict[str, dict[str, Any]] = (
    json.loads(STORY_MOVIES_PATH.read_text(encoding="utf-8")) if STORY_MOVIES_PATH.exists() else {}
)


def background_size(bg_id: str, script_id: str) -> list[float]:
    """World size [w, h] in metres of a background sprite at scale 1."""
    if bg_id in BACKGROUND_SIZES:
        w, h, ppu = BACKGROUND_SIZES[bg_id]
        return [round(w / ppu, 4), round(h / ppu, 4)]
    if bg_id != "story_bg_image_000":
        print(f"[WARN] {script_id}: no size for {bg_id} in {BACKGROUND_SIZES_PATH.name} "
              "(export_backgrounds.py records it); using the standard 19.4 x 11.0 m")
    return list(STANDARD_BG_SIZE)


def asset_available(rel_path: str) -> bool:
    local_file = PUBLIC_ASSETS_DIR / rel_path
    return local_file.exists() and local_file.stat().st_size > 0


def asset_in_store(rel_path: str) -> bool:
    """Whether our asset store has the file (the bucket manifest, else the local cache)."""
    if STORE_MANIFEST is not None:
        return rel_path in STORE_MANIFEST
    return asset_available(rel_path)


def asset_url(rel_path: str, script_id: str = "") -> str:
    """App URL for an asset in our own store: public/assets/ locally, mirrored to the
    gs://hasu-archive-assets bucket (the app swaps the base URL, see src/remoteAssets.ts).
    Nothing points at third-party hosting; assets missing from the cache are still referenced
    by path but reported, so the gap is visible instead of silently loading from elsewhere."""
    if not asset_available(rel_path):
        MISSING_ASSETS.setdefault(rel_path, script_id)
    return f"/assets/{rel_path}"


TEARS_EMOTION_HISTORY = 8


def tears_prefabs(raw_lines: list[str], script_id: str) -> dict[tuple[str, str], str]:
    """(character, costume) -> 3d_tears_<id> for each costume a part's tears go on.

    The game loads a part's resources before it plays, in script order, and [涙生成 <char> 3d_tears_<id>] does its work
    then (TearsShowCommand.LoadedResource, 5.1.0 RVA 0x414375C: ModelHandler.InitTear, RVA 0x497C1A4, on every model
    the character has so far; DoExecute does nothing). So the tears hang on the costumes [キャラ表示] showed above the
    command in the file, from the part's first line, and not on a costume first shown below it (104 Episode 6 Part 7:
    Hime's 2008104305 after the command has none, her 1001104301 above it has them when she cries in it again). A
    second [涙生成] for a model that has tears changes nothing (InitTear returns when its TearsHandler exists). The
    tears prefab instantiates under the costume (OnTearLoaded, RVA 0x497C2E4); missing from the store: left out."""
    shown: dict[str, list[str]] = {}
    out: dict[tuple[str, str], str] = {}
    for raw in raw_lines:
        m = re.match(r"^\[(キャラ表示|涙生成)\s+([^\s\]]+)\s+([^\s\]]+)", raw.strip().lstrip("\ufeff"))
        if not m:
            continue
        cmd, char_name, arg = m.groups()
        if cmd == "キャラ表示":
            shown.setdefault(char_name, [])
            if arg not in shown[char_name]:
                shown[char_name].append(arg)
            continue
        tid = arg.lower()  # ModelUtility.CreateAssetBundlePathForTear: the name lower-cased
        rels = [f"3d/tears/{tid}/{tid}.json", f"3d/tears/{tid}/{tid}.glb"]
        if not all(asset_in_store(r) for r in rels):
            for r in rels:
                if not asset_in_store(r):
                    MISSING_ASSETS.setdefault(r, script_id)
            continue
        for costume in shown.get(char_name, []):
            out.setdefault((char_name, costume), tid)
    return out


def compile_script(
    script_id: str,
    episode_meta: dict[str, Any],
    assets_by_id: dict[str, Any],
    motions_meta_by_id: dict[str, Any],
    bgm_titles: dict[str, str],
    lexer: jp_lexer.Lexer | None = None,
) -> dict[str, Any]:
    txt_path = STORY_DIR / f"story_main_{script_id}.txt"
    raw_lines = txt_path.read_text(encoding="utf-8-sig").splitlines()  # 227 of 398 scripts start with a BOM
    tears_by_costume = tears_prefabs(raw_lines, script_id)
    # TearsHandler's nowLvStore / nowLvFlow and flow interval per character (the commands reach all its models)
    tears_levels: dict[str, tuple[int, int]] = {}
    tears_intervals: dict[str, tuple[float, float]] = {}
    # the expressions each character played, latest last: a jump puts the tears' Expression_* floats where the
    # emotions since the part's start left them (TearsAnimator.SetExpression from EmotionHandler.TransitionEmotions)
    emotion_history: dict[str, list[str]] = {}
    # the prop each alias was first loaded with, set props and hand props alike: the game keeps that instance for the
    # whole script (see 3Dオブジェクト表示 and the hand props)
    prop_by_alias: dict[str, str] = {}
    # Set props and hand props are one table, StoryModelSpace.itemList, keyed by alias: the member whose bone holds each
    # key's instance (none: on the stage, or let go), and the instances deactivated on a bone ([3Dオブジェクト非表示], or
    # [キャラ小物非表示] naming another member), which a [3Dオブジェクト表示] shows there again
    item_holder: dict[str, str] = {}
    hidden_held: dict[str, dict[str, Any]] = {}

    def take_item(key: str) -> None:
        """Take a key's instance off the member holding it, shown or hidden there."""
        holder = item_holder.pop(key, None)
        hidden_held.pop(key, None)
        c = state["characters"].get(holder) if holder else None
        if c is not None and c["items"].pop(key, None) is not None:
            attach_event({"type": "char_item", "character": holder, "key": key, "id": None})

    def hide_held(key: str) -> bool:
        """Deactivate a key's instance on the bone holding it (it stays there): whether it was shown on one."""
        holder = item_holder.get(key)
        c = state["characters"].get(holder) if holder else None
        if c is None or key not in c["items"]:
            return False
        hidden_held[key] = c["items"].pop(key)
        attach_event({"type": "char_item", "character": holder, "key": key, "id": None})
        return True

    def tears_level_fields(char_name: str) -> dict[str, Any]:
        store, flow = tears_levels.get(char_name, (0, 0))
        return {"store": store, "flow": flow, "flowInterval": list(tears_intervals.get(char_name, (1.0, 3.0))),
                "emotions": list(emotion_history.get(char_name, []))}

    def tears_state(char_name: str, costume_id: str) -> dict[str, Any] | bool:
        tid = tears_by_costume.get((char_name, costume_id))
        if tid is None:
            return False
        # the reader finds 3d/tears/<id>/<id>.glb and .json from the id (tears_prefabs checked they're in the store)
        return {"id": tid, **tears_level_fields(char_name)}

    # Load translations (Hasu-KO numbers a series' parts by their position, not by script id)
    hasuko_candidates = hasuko_page_candidates(script_id)
    en_dub = load_ep1_part1_dub_script() if script_id == "10300101" else []

    # Mutable running state of the 3D ADV stage
    state: dict[str, Any] = {
        "background": {
            "bgId": None,
            "url": None,
            "comment": None,
            "position": [0.0, 0.0, 50.0],
            "scale": [1.0, 1.0],
            "rotation": [0.0, 0.0, 0.0],
            "size": list(STANDARD_BG_SIZE),
        },
        "camera": {
            "position": [0.0, 0.0, -10.0],
            "rotation": [0.0, 0.0, 0.0],
            # the StoryCamera prefab's field of view; only [カメラズーム] changes it
            "fov": STORY_CAMERA_FOV,
            "duration": 0.0,
            "easing": 0,
        },
        "lighting": {
            "rotation": [0.0, 0.0, 0.0],
            "color": [1.0, 1.0, 1.0],
            "postEffect": None,
            "dof": {"enabled": False, "focusDistance": 3.1, "focalLength": 30.0, "aperture": 1.0},
            "sepia": False,
            "monochrome": False,
        },
        "fade": {
            "active": False,
            "color": "#000000",
            "duration": 0.0,
        },
        "audio": {
            "bgmId": None,
            "bgmUrl": None,
            "bgmLoop": None,
            "bgmFallbackUrl": None,
            "bgmTitle": None,
            "bgmVolume": 1.0,
            # Looping ambience beds active at this point: [{id, url, volume}]
            "ambience": [],
        },
        "novelMode": False,
        "characters": {},
        "props": {},
        # the still picture on screen ([一枚絵口パク開始]): name, url, size, position, scale; None when hidden
        "still": None,
        # the movie on screen ([動画表示]): name, url, durationSec; None when hidden
        "video": None,
    }

    turns: list[dict[str, Any]] = []
    pending_events: list[dict[str, Any]] = []
    clock_sec = 0.0
    turn_elapsed_sec = 0.0

    # Novel mode. The story camera stops drawing while it's on: NovelView.ShowAsync (5.1.0 RVA 0x43F02C4) renders it
    # once and disables it, and only [ノベル背景更新] renders it again, so what it shows is the stage as of then
    # (`novel_frame`); a novel line's snapshot carries that frame, not the stage changed behind it since.
    novel_frame: dict[str, Any] | None = None
    # A novel text waits for a tap (AddNovelTextCommand.IsWaitPlayEnd, RVA 0x413BFB4, is true; the novel tap area only
    # completes the text or releases the wait, StoryUIWindow.OnClickNovelTapArea, RVA 0x417354C), so the commands up
    # to the next text run after the tap: its lead-in, timed from the tap. With time in it (fades, waits) it's the next
    # line's preEvents, played when that line is reached in order (as a part's opening); without, they open the line.
    novel_stop = False
    lead_in: list[dict[str, Any]] = []
    lead_in_sec = 0.0
    # the first line on the novel page on screen ([ノベルテキスト削除] empties it); None when it's empty
    novel_page_start: int | None = None

    # A blended motion ([キャラモーション再生]) started with no time since then: the character's motion fields before it.
    # The capture renders on the next frame, 1/60 s into the motion's 0.5 s switch blend, so it shows the old motion
    # (105-ep5-part7 line 134: Ceras still facing front, as in the recording, not turned by 通常喋り＞体右向き).
    motion_blend_start: dict[str, tuple[float, dict[str, Any]]] = {}
    # characters shown with no motion played since: their first motion cuts in (MotionHandler.Blend, no blend)
    motionless: set[str] = set()

    def novel_capture() -> dict[str, Any]:
        frame = copy.deepcopy({k: state[k] for k in NOVEL_FRAME_KEYS})
        for name, (started, before) in motion_blend_start.items():
            if started == clock_sec and name in frame["characters"]:
                frame["characters"][name].update(copy.deepcopy(before))
        return frame

    def capture_poses(frame: dict[str, Any]) -> dict[str, dict[str, Any]]:
        """Each character's place, turn and gaze as a novel capture draws them (a lead-in's earlier captures: a
        novel_bg's `frame`). The gaze carries where it was set from (`from`, pin_gaze), as the reader's look-at reads it."""
        return {name: {"position": c["position"], "rotation": c["rotation"], **({"lookAt": c["lookAt"]} if c.get("lookAt") else {})}
                for name, c in frame["characters"].items() if c.get("visible", True)}

    def same_pose_field(key: str, a: Any, b: Any) -> bool:
        """Two captures' values of a pose field alike? A gaze differing only by `from` (pinned as she turned after the
        earlier capture) is the same point."""
        if key == "lookAt" and isinstance(a, dict) and isinstance(b, dict):
            return {**a, "from": None} == {**b, "from": None}
        return a == b

    def pin_gaze(c: dict[str, Any]) -> None:
        """Before a character moves or turns: a gaze set by an angle keeps the point it was given. The game fixes that
        point when the gaze is set (ModelHandler.SetLookAtAngle, 5.1.0 RVA 0x497DF88, stores
        CalculateLookAtPostionByAngle's world position: 1 m along her facing then, at her eye height then) and OnIKPass
        (0x497F184) aims her eyes at it; nothing recomputes it as she moves (its only other callers are SetLookAtTarget and
        Dismiss). So her lookAt keeps where she stood (`from`), which the reader works the point out from (#326)."""
        look = c.get("lookAt")
        if look and look.get("mode") in ("向き指定", "角度指定") and "from" not in look:
            look["from"] = {"position": copy.deepcopy(c["position"]), "rotation": copy.deepcopy(c["rotation"])}

    def event_state(ev: dict[str, Any]) -> dict[str, Any]:
        """The part of the stage an event leaves behind, so the player can apply a mid-line event
        with the same code it uses for a line's starting snapshot. (Every handler updates `state`
        before calling attach_event.)"""
        t = ev["type"]
        if t.startswith("camera_"):
            return {"camera": copy.deepcopy(state["camera"])}
        if t.startswith("bg_"):
            return {"background": copy.deepcopy(state["background"])}
        if t == "fade":
            return {"fade": copy.deepcopy(state["fade"])}
        if t.startswith("bgm_"):
            return {"audio": copy.deepcopy(state["audio"])}
        if t.startswith("prop_"):
            return {"props": copy.deepcopy(state["props"])}
        if t.startswith("light_") or t == "post_effect":
            return {"lighting": copy.deepcopy(state["lighting"])}
        if t in ("still_show", "still_hide"):
            return {"still": copy.deepcopy(state["still"])}
        if t == "video_show":
            return {"video": copy.deepcopy(state["video"]), "fade": copy.deepcopy(state["fade"]),
                    "audio": copy.deepcopy(state["audio"])}
        if t == "video_hide":
            return {"video": None}
        if t in ("char_spawn", "char_move", "char_lookat", "char_item") and ev.get("character") in state["characters"]:
            return {"characterState": copy.deepcopy(state["characters"][ev["character"]])}
        return {}

    # Where a command lands. The game's story is one timeline: a voiced message doesn't block
    # (MessageCommand.IsWaitPlayEnd, RVA 0x413A9C0, is false); only `待機` and `完了待ち` fades
    # advance it. Tapping "next" (StoryUIWindow.OnClickMessageArea, RVA 0x41724A8) skips to the
    # next message command's line. So the commands after a line's last wait run when the *next*
    # message appears: they're held in `tail` until we know whether time passes before the next
    # message (they stay in this line) or not (they open the next line).
    tail: list[dict[str, Any]] = []

    def anim_fields(s: dict[str, Any]) -> dict[str, Any]:
        """The stage values a timed command animates, keyed by the field it changes."""
        return copy.deepcopy({
            "camera.position": s["camera"]["position"],
            "camera.rotation": s["camera"]["rotation"],
            "camera.fov": s["camera"]["fov"],
            "background.position": s["background"]["position"],
            "fade": s["fade"],
            "lighting.dof": s["lighting"]["dof"],
            # sepia / monochrome (both keys: the field is the effect on screen)
            "lighting.effect": {"sepia": s["lighting"]["sepia"], "monochrome": s["lighting"]["monochrome"]},
            **{f"characters.{n}.position": c["position"] for n, c in s["characters"].items()},
            **({"still.position": s["still"]["position"], "still.scale": s["still"]["scale"]} if s["still"] else {}),
            # volume fades ([BGMボリューム変更], [SEボリューム変更] on an ambience bed)
            "audio.bgmVolume": s["audio"]["bgmVolume"],
            **{f"audio.ambience.{a['id']}": a["volume"] for a in s["audio"]["ambience"]},
        })

    def anim_field_of(ev: dict[str, Any]) -> str | None:
        t = ev["type"]
        if t == "camera_move":
            return "camera.position"
        if t == "camera_rotate":
            return "camera.rotation"
        if t == "camera_zoom":
            return "camera.fov"
        if t == "bg_move":
            return "background.position"
        if t == "fade":
            return "fade"
        if t == "light_dof":
            return "lighting.dof"
        if t == "light_effect":
            return "lighting.effect"
        if t == "char_move":
            return f"characters.{ev['character']}.position"
        if t == "still_move":
            return "still.position"
        if t == "still_zoom":
            return "still.scale"
        if t == "bgm_volume":
            return "audio.bgmVolume"
        if t == "se_volume":
            return f"audio.ambience.{ev['seId']}"
        return None

    def is_timed(ev: dict[str, Any]) -> bool:
        return anim_field_of(ev) is not None and float(ev.get("duration") or 0) > 0

    def fields_set_by(ev: dict[str, Any]) -> list[str]:
        """Animatable fields an instant command sets outright."""
        if ev["type"] == "bg_show":
            return ["background.position"]
        if ev["type"] == "char_spawn":
            return [f"characters.{ev['character']}.position"]
        if ev["type"] in ("still_show", "still_hide"):
            return ["still.position", "still.scale"]
        if ev["type"] == "bgm_play":
            return ["audio.bgmVolume"]
        if ev["type"] in ("se_play", "se_stop"):
            return [f"audio.ambience.{ev['seId']}"]
        if ev["type"] == "video_show":
            # every story sound stops (StopAll); the transition image is turned off over the movie
            return ["audio.bgmVolume", *(["fade"] if ev.get("video") else [])]
        field = anim_field_of(ev)
        return [field] if field else []

    def set_field(s: dict[str, Any], field: str, value: Any) -> None:
        if field == "lighting.effect":
            s["lighting"].update(copy.deepcopy(value))
            return
        if field.startswith("audio.ambience."):  # a bed's volume (the beds are a list)
            bed_id = field[len("audio.ambience."):]
            for bed in s["audio"]["ambience"]:
                if bed["id"] == bed_id:
                    bed["volume"] = value
            return
        *path, leaf = field.split(".")
        node = s
        for key in path:
            node = node.get(key)
            if node is None:
                return
        node[leaf] = copy.deepcopy(value)

    # The animatable values before the command being attached: where a timed command's
    # animation starts (kept on the event as `_animFrom`, stripped before output).
    prev_anim = anim_fields(state)
    # The current line's opening: per field, the value its first timed command starts from,
    # and the timed commands scheduled on it.
    line_start_overrides: dict[str, Any] = {}
    opening_timed: dict[str, list[dict[str, Any]]] = {}
    # the camera and background fields an instant command of the opening set (a cut): see `from` below
    opening_cut: set[str] = set()

    def add_line_start_event(turn: dict[str, Any], ev: dict[str, Any]) -> None:
        """A command of the line's opening moment (with its message, before its first wait).

        Instant changes fold into the line's starting snapshot. One-shot sounds and mouth flaps
        carry no state, so they're scheduled at offset 0 or they would never play; ambience
        starts/stops are too, for their fade times (the snapshot only lists the beds). Timed
        changes (pans, moves, fades) are scheduled at offset 0, and the snapshot keeps the
        value the first one starts from, so they play out instead of cutting to their end. An
        instant change to the same field afterwards supersedes them.
        """
        ev["turnOffsetSec"] = 0.0
        if is_timed(ev):
            field = anim_field_of(ev)
            line_start_overrides.setdefault(field, ev.get("_animFrom"))
            opening_timed.setdefault(field, []).append(ev)
            if field in opening_cut and "elapsedSec" not in ev:
                # A move the line opens with after a cut on its field starts from the cut (DOMove from the current
                # value): `from` tells the reader, which read in order otherwise starts such a move from where its own
                # camera or background is (StageCanvas carriedMove). 105-ep8-part3 line 61 cuts the camera from in
                # front of Kosuzu's face to 2.7 m back, then pans for 9 s; started from the line before's camera, the
                # pan began inside her face.
                ev["from"] = copy.deepcopy(ev.get("_animFrom"))
            turn["intraEvents"].append(ev)
            return
        for field in fields_set_by(ev):
            line_start_overrides.pop(field, None)
            for timed in opening_timed.pop(field, []):
                turn["intraEvents"].remove(timed)
            # a cut: an instant camera or background move, or a 背景表示 that gives the position (one without keeps the
            # background's position as it is, which read in order is where the reader's own background is)
            if ev["type"] in CARRIED_MOVES or ev.get("_setsPosition"):
                opening_cut.add(field)
        # (a novel frame captured as the line opens is drawn then: the reader holds the old one until it runs; a bus
        # snapshot switches with the line's message and its sounds, not before the stage is in)
        if ev["type"] == "bgm_play":
            # (a [BGM停止] before it in the moment is superseded: the snapshot has the new track)
            turn["intraEvents"][:] = [e for e in turn["intraEvents"] if e["type"] != "bgm_stop" or e["turnOffsetSec"]]
        if ev["type"] in ("se_play", "se_stop", "char_lip", "voice_play", "bus_snapshot",
                          "novel_begin", "novel_end", "novel_bg", "novel_clear"):
            turn["intraEvents"].append(ev)
        elif ev["type"] == "bgm_stop" and ev.get("fadeSec"):
            # a [BGM停止] with a fade-out time: the music fades out with the message (SoundManager.FadeOut; #325)
            turn["intraEvents"].append(ev)

    def refresh_opening(turn: dict[str, Any]) -> None:
        """Snapshot the line's opening state, with timed fields at their start values. The
        timed events carry their section of the stage as it ends up, apart from the value
        they animate, so they don't undo later instant changes to the rest of it."""
        snap = copy.deepcopy(state)
        for field, value in line_start_overrides.items():
            if value is not None:
                set_field(snap, field, value)
        if state["novelMode"] and novel_frame is not None:
            snap.update(copy.deepcopy(novel_frame))
        turn["stateBefore"] = snap
        turn["stateAfter"] = copy.deepcopy(state)
        for events in opening_timed.values():
            for ev in events:
                t = ev["type"]
                if t in ("camera_move", "camera_rotate"):
                    ev["camera"] = copy.deepcopy(state["camera"])
                    key = "position" if t == "camera_move" else "rotation"
                    ev["camera"][key] = copy.deepcopy(ev[key])
                elif t == "bg_move":
                    ev["background"] = copy.deepcopy(state["background"])
                    ev["background"]["position"] = copy.deepcopy(ev["position"])
                elif t == "char_move" and ev["character"] in state["characters"]:
                    ev["characterState"] = copy.deepcopy(state["characters"][ev["character"]])
                    ev["characterState"]["position"] = copy.deepcopy(ev["position"])

    def prop_model(prop_id: str) -> dict[str, Any] | None:
        """Where a prop's model is in our store (set props and hand props alike), or None if it
        isn't: then it's left off the stage rather than shipping a reference that can only 404."""
        # every prop is our export from the raw data (scripts/export_costume.py): one self-contained GLB,
        # ppadv/<id>/<id>.glb, with the Unity materials in extras.unity. The last 10 that used hamproductions'
        # files (main GLB + extra GLBs + texture map, no material data: Kaho's room drew double-sided over her)
        # were re-exported on 2026-12-15.
        glb_rel = f"3d/ppadv/{prop_id}/{prop_id}.glb"
        if not asset_in_store(glb_rel):
            MISSING_ASSETS.setdefault(glb_rel, script_id)
            return None
        return {
            "glbUrl": asset_url(glb_rel, script_id),
            "extraGlbUrls": [],
            "textureDir": f"/assets/3d/ppadv/{prop_id}/",
            "textureMap": {},
        }

    # The camera move, camera rotation and background move each field last got, while it may still be running (a later
    # command on the field replaces or clears it): a message doesn't stop them, so they run on into the next lines.
    running_moves: dict[str, dict[str, Any]] = {}

    def running_value(field: str) -> list[float] | None:
        """Where the move still running on `field` (running_moves) has got to on the clock, or None: what a new move
        on the field starts from (DOMove / DORotate from the current value) and where a `背景表示` kills one (DOKill)."""
        ev = running_moves.get(field)
        if ev is None:
            return None
        dur, elapsed = float(ev["duration"]), clock_sec - ev["timestampSec"]
        if elapsed >= dur - 1e-6:
            return None
        end = ev["position" if ev["type"] != "camera_rotate" else "rotation"]
        return tween_value(ev["_animFrom"], end, max(0.0, elapsed) / dur, ev.get("easing"))

    def resumed_moves() -> list[dict[str, Any]]:
        """A line's camera moves, camera rotations and background moves started before its message and still running
        there, as copies to open the line with. The game's tweens run on across messages, and a jump to the line seeks
        into them (CameraMoveCommand / CameraRotateCommand / BackgroundMoveCommand.ReStart, 5.1.0 RVAs 0x41300F4 /
        0x41307E8 / 0x412D6D8: the tween rebuilt from where the commands before left the camera or background, then
        DOTween.Goto(elapsed)): each copy carries `elapsedSec` and its start value `from`, and the line's snapshot holds
        the sought value (its `_animFrom`, add_line_start_event). 105-ep4-part3 line 1: a cut to x -0.65, then 6 s to
        0.24 from 3 s before the text; 105-ep5-part2 lines 66-67: a 9 s pan up Ceras from 3 s before line 66. Until
        2026-12-18 only line 1 had them, and every other line cut to the move's end (1,900 lines in 316 parts). Other
        timed commands (fades, character moves, zooms) aren't seeked here: the line opens at their end."""
        out = []
        for field, ev in running_moves.items():
            sought = running_value(field)
            if sought is None or any(ev is t for t in tail):  # (`tail` opens the line as it is)
                continue
            resumed = copy.deepcopy(ev)
            resumed["elapsedSec"] = round(clock_sec - ev["timestampSec"], 3)
            resumed["from"] = copy.deepcopy(ev["_animFrom"])
            resumed["_animFrom"] = sought
            out.append(resumed)
        return out

    def attach_event(ev: dict[str, Any]) -> None:
        nonlocal prev_anim
        ev["timestampSec"] = round(clock_sec, 3)
        ev["turnOffsetSec"] = round(turn_elapsed_sec, 3)
        ev.update(event_state(ev))
        if is_timed(ev):
            field = anim_field_of(ev)
            # a move started while another on its field runs starts where that one has got to, not at its target
            mid = running_value(field) if ev["type"] in CARRIED_MOVES else None
            ev["_animFrom"] = mid if mid is not None else prev_anim.get(field)
        prev_anim = anim_fields(state)
        for field in fields_set_by(ev):
            running_moves.pop(field, None)
        if is_timed(ev) and ev["type"] in CARRIED_MOVES:
            running_moves[anim_field_of(ev)] = ev
        if novel_stop:
            ev["turnOffsetSec"] = round(lead_in_sec, 3)
            lead_in.append(ev)
        elif not turns:
            pending_events.append(ev)
        elif turn_elapsed_sec == 0.0:
            add_line_start_event(turns[-1], ev)
            refresh_opening(turns[-1])
        else:
            tail.append(ev)

    def flush_tail() -> None:
        """Time passes before the next message: the held commands run mid-line."""
        if turns and tail:
            turns[-1]["intraEvents"].extend(tail)
            turns[-1]["stateAfter"] = copy.deepcopy(state)
        tail.clear()

    def advance_time(sec: float) -> None:
        """`待機` or a `完了待ち` fade: the timeline moves on by `sec`."""
        nonlocal clock_sec, turn_elapsed_sec, lead_in_sec
        if novel_stop:
            lead_in.append({"type": "wait", "seconds": sec, "timestampSec": round(clock_sec, 3),
                            "turnOffsetSec": round(lead_in_sec, 3)})
            clock_sec += sec
            lead_in_sec += sec
            return
        flush_tail()
        ev = {"type": "wait", "seconds": sec, "timestampSec": round(clock_sec, 3),
              "turnOffsetSec": round(turn_elapsed_sec, 3)}
        clock_sec += sec
        turn_elapsed_sec += sec
        if turns:
            turns[-1]["durationSec"] = round(turns[-1]["durationSec"] + sec, 3)
            turns[-1]["intraEvents"].append(ev)
        else:
            pending_events.append(ev)

    for line_num, raw_line in enumerate(raw_lines, start=1):
        line = raw_line.strip()
        if not line:
            continue
        # Capture location comments like `#背景　市内バス車内（朝）`
        if line.startswith("#"):
            if line.startswith("#背景") and not line.startswith("#["):
                loc = line.lstrip("#").replace("背景", "").strip(" 　\t:：")
                if loc:
                    state["background"]["comment"] = loc
            continue

        # the game runs a command whatever follows its `]` (27 lines have stray text there, e.g. 10400205's
        # `[カメラ移動 -1.57,0.02,-4.72 0]s`, whose camera the recording shows, and 10500208's `... 2 0] 0#コメント`),
        # and with an empty argument (`[セピア開始 ]`, 30 lines); not novel text's nested `[Space]`
        m = re.match(r"^\[([^\s\]]+)(?:\s+(.*?))?\s*\](?:\s*#(.*)|[^\[\]#]*(?:#(.*))?)$", line)
        if not m:
            continue
        cmd, arg_str, comment, late_comment = m.groups()
        comment = comment if comment is not None else late_comment
        arg_str = (arg_str or "").strip()
        comment = (comment or "").strip() or None
        # (on a space or a full-width space, as the game's StoryScriptConverter.MnemonicSplitCharacters, .cctor RVA
        # 0x41634FC: 10301702's `[カメラ回転 0.00,158　.00,0.00]` is (0, 158, 0). str.split() splits on tabs too)
        args = arg_str.split() if arg_str else []

        # 1. Character Spawn: [キャラ表示 花帆 3d_costume_1001103101 emotion_kaho 0.3,-1.15,-2 0,210,0]
        if cmd == "キャラ表示" and len(args) >= 3:
            char_name = args[0]
            motion_blend_start.pop(char_name, None)
            motionless.add(char_name)
            costume_id = args[1]
            emotion_ctrl = args[2]
            pos = parse_vec(args[3], [0.0, -1.0, -2.0]) if len(args) >= 4 else [0.0, -1.0, -2.0]
            rot = parse_vec(args[4], [0.0, 180.0, 0.0]) if len(args) >= 5 else [0.0, 180.0, 0.0]
            cmeta = CHAR_META.get(char_name, {"id": 0, "en": char_name, "enLower": "kaho", "color": "#ffffff", "lightColor": "#ffffff"})
            asset_info = assets_by_id.get(costume_id, {})
            glb_rel = f"3d/{asset_info.get('glbPath', f'costume/{costume_id}/{costume_id}.glb')}"
            tex_dir = asset_info.get("textureDir") or f"costume/{costume_id}/"
            if not tex_dir.endswith("/"):
                tex_dir += "/"
            char_prefix = cmeta["en"][:3].lower()
            prev = state["characters"].get(char_name) or {}
            prev_costume, prev_items = prev.get("costumeId"), prev.get("items") or {}
            eye_tex = None
            for t in asset_info.get("textures") or []:
                # only old hamproductions GLBs use it; costumes re-exported by export_costume.py
                # embed every texture, so a missing one isn't a gap
                if f"{char_prefix}_eye" in t.lower() and asset_in_store(f"3d/{tex_dir}{t}"):
                    eye_tex = asset_url(f"3d/{tex_dir}{t}", script_id)
                    break

            state["characters"][char_name] = {
                "name": char_name,
                "nameEn": cmeta["en"],
                "characterId": cmeta["id"],
                "color": cmeta["color"],
                "costumeId": costume_id,
                "glbUrl": asset_url(glb_rel, script_id),
                "eyeHighlightUrl": eye_tex,
                # the character's Tecotec.EmotionData, named by the command (scripts/export_emotions.py)
                "emotionDataUrl": asset_url(f"3d/emotions/{emotion_ctrl}.json", script_id),
                "emotionController": emotion_ctrl,
                "visible": True,
                "position": pos,
                "rotation": rot,
                "emotion": "NORMAL_TUUJO",
                " emotionComment": "通常",
                "motionId": "mot_00_00010",
                "motionUrl": asset_url("3d/motions/mot_00_00010.glb", script_id),
                "motionDescription": "通常立ち",
                **motion_start(script_id, line_num, len(turns), immediate=True, play_type=1),
                # CharaShowCommand.DoExecute (0x4136390) calls ModelHandler.Dismiss (0x497C5FC) before placing her: it moves
                # her to OffScreenPosition and sets her gaze point by angle 0 from there, which she keeps until a gaze
                # command (100 m along +x, at her eye height: her eyes look that way)
                "lookAt": {"mode": "angle", "value": 0.0, "line": line_num,
                           "from": {"position": list(OFF_SCREEN_POSITION), "rotation": copy.deepcopy(prev.get("rotation", [0.0, 0.0, 0.0]))}},
                "blush": 0.0,
                # the costume's tears prefab and the character's cry level ([涙生成] / [涙再生], see tears_prefabs)
                "tears": tears_state(char_name, costume_id),
                # hand props by key (キャラ小物表示 / 直接表示); they hang off the costume's model, so
                # they're kept while the costume stays the same
                "items": prev_items if prev_costume == costume_id else {},
            }
            if prev_costume and prev_costume != costume_id:
                # hers stay on the old model, hidden or not, and aren't drawn (item_holder keeps them there; a
                # [3Dオブジェクト表示] of one shows nothing). Not checked against CharaShowCommand: none of the 66 costume
                # changes while a member holds a key has a later command on that key but her own hide (2026-12-24).
                for k in [k for k, h in item_holder.items() if h == char_name]:
                    hidden_held.pop(k, None)
            attach_event({"type": "char_spawn", "character": char_name, "costumeId": costume_id, "position": pos, "rotation": rot,
                          "motionCmd": state["characters"][char_name]["motionCmd"]})
            continue

        if cmd == "キャラ非表示" and args:
            char_name = args[0]
            if char_name in state["characters"]:
                state["characters"][char_name]["visible"] = False
            attach_event({"type": "char_hide", "character": char_name})
            continue

        if cmd == "キャラ描画有効" and args:
            char_name = args[0]
            if char_name in state["characters"]:
                state["characters"][char_name]["visible"] = True
            attach_event({"type": "char_visibility", "character": char_name, "visible": True})
            continue

        if cmd == "キャラ描画無効" and args:
            char_name = args[0]
            if char_name in state["characters"]:
                state["characters"][char_name]["visible"] = False
            attach_event({"type": "char_visibility", "character": char_name, "visible": False})
            continue

        if cmd == "キャラ移動" and len(args) >= 2:
            char_name = args[0]
            pos = parse_vec(args[1], [0.0, -1.0, -2.0])
            dur = float(args[2]) if len(args) >= 3 and re.match(r"^[\d.]+$", args[2]) else 0.0
            if char_name in state["characters"]:
                c = state["characters"][char_name]
                if c["position"] != pos:
                    pin_gaze(c)
                c["position"] = pos
            attach_event({"type": "char_move", "character": char_name, "position": pos, "duration": dur})
            continue

        if cmd == "キャラ向き変更" and len(args) >= 3:
            char_name = args[0]
            rot = parse_vec(args[2], [0.0, 180.0, 0.0])
            if char_name in state["characters"]:
                c = state["characters"][char_name]
                if c["rotation"] != rot:
                    pin_gaze(c)
                c["rotation"] = rot
            attach_event({"type": "char_rotate", "character": char_name, "rotation": rot})
            continue

        if cmd == "キャラ視線変更" and len(args) >= 2:
            char_name = args[0]
            mode = args[1]
            val: float | list[float] | str = 0.0
            dur = 0.0
            number = r"^-?(\d+(\.\d*)?|\.\d+)$"
            if mode in ("向き指定", "角度指定"):
                # CharaLookCommand.DoExecute (RVA 0x4133344) reads the rValues' first number, which skips a vector or
                # a malformed number (vector3_operand): 10301703's `向き指定 -0,25 0.7` and 10301205's
                # `向き指定 0.3.5 0.7` are 0.7, with no duration. With no number it throws.
                _, nums = sound_operands(args[2:])
                if not nums:
                    print(f"[WARN] {script_id}:{line_num} {cmd} {mode}: no number in {args[2:]!r}, skipped")
                    continue
                val, dur = nums[0], rvalue(nums, 1)
            elif len(args) >= 3:
                if "," in args[2]:
                    val = parse_vec(args[2], [0.0, 0.0, 0.0])
                elif re.match(number, args[2]):
                    val = float(args[2])
                else:
                    val = args[2]
            if mode not in ("向き指定", "角度指定") and len(args) >= 4 and re.match(number, args[3]):
                dur = float(args[3])
            elif (
                len(args) == 3
                and mode not in ("向き指定", "角度指定", "座標指定", "キャラ指定")
                and isinstance(val, float)
            ):
                dur = val
                val = 0.0
            # (`line`: which command set it, so the reader works the point out again when the same gaze is given again,
            # as the game does, and not when a line's snapshot only carries it on)
            look_obj: dict[str, Any] = {"mode": mode, "value": val, "line": line_num}
            if dur > 0.0:
                look_obj["duration"] = dur
            if char_name in state["characters"]:
                state["characters"][char_name]["lookAt"] = look_obj
            attach_event(
                {
                    "type": "char_lookat",
                    "character": char_name,
                    "mode": mode,
                    "value": val,
                    **({"duration": dur} if dur > 0.0 else {}),
                }
            )
            continue

        if cmd == "キャラ表情変更" and len(args) >= 2:
            char_name, emo_id = args[0], args[1]
            if char_name in state["characters"]:
                state["characters"][char_name]["emotion"] = emo_id
                state["characters"][char_name]["emotionComment"] = comment
            # optional 3rd argument: transition seconds (CharaExpressionCommand rValues[0]; 0 = instant);
            # without it the character's EmotionData.TransitionTime applies
            transition = float(args[2]) if len(args) >= 3 and re.fullmatch(r"\d+(\.\d+)?", args[2]) else None
            if char_name in state["characters"]:
                state["characters"][char_name]["emotionTransitionSec"] = transition
            hist = emotion_history.setdefault(char_name, [])
            if emo_id in hist:
                hist.remove(emo_id)
            hist.append(emo_id)
            del hist[:-TEARS_EMOTION_HISTORY]
            if char_name in state["characters"] and state["characters"][char_name].get("tears"):
                state["characters"][char_name]["tears"]["emotions"] = list(hist)
            attach_event({"type": "char_emotion", "character": char_name, "emotion": emo_id, "comment": comment,
                          "transitionSec": transition})
            continue

        # [キャラ口パク開始 <char> <sec>]: mouth flap without a voice (CharaLipCommand -> PlayABLip)
        if cmd == "キャラ口パク開始" and len(args) >= 2:
            dur = float(args[1]) if re.fullmatch(r"\d+(\.\d+)?", args[1]) else 0.0
            interval = float(args[2]) if len(args) >= 3 and re.fullmatch(r"\d+(\.\d+)?", args[2]) else None
            attach_event({"type": "char_lip", "character": args[0], "durationSec": dur, "intervalSec": interval})
            continue

        if cmd in ("キャラモーション再生", "キャラモーション即時再生") and len(args) >= 2:
            char_name, mot_id = args[0], args[1]
            mot_rel = f"3d/motions/{mot_id}.glb"
            # A motion missing from the store leaves the character on its previous valid motion.
            mot_url = asset_url(mot_rel, script_id) if asset_in_store(mot_rel) else None
            if mot_url is None:
                MISSING_ASSETS.setdefault(mot_rel, script_id)
            mot_desc = comment or (motions_meta_by_id.get(mot_id) or {}).get("description") or mot_id
            immediate = cmd == "キャラモーション即時再生"
            play_type = int(args[2]) if len(args) >= 3 and re.fullmatch(r"[0-2]", args[2]) else 2
            extra = float(args[3]) if len(args) >= 4 and re.fullmatch(r"-?\d+(\.\d+)?", args[3]) else None
            start = motion_start(
                script_id, line_num, len(turns), immediate=immediate, play_type=play_type,
                breathing=None if immediate else extra, normalized_time=extra if immediate else None,
            )
            if char_name in state["characters"]:
                if immediate or char_name in motionless:
                    motion_blend_start.pop(char_name, None)
                    motionless.discard(char_name)
                elif motion_blend_start.get(char_name, (None,))[0] != clock_sec:
                    # (a second one in the same frame: the capture still shows the motion from before both)
                    motion_blend_start[char_name] = (clock_sec, {
                        k: state["characters"][char_name].get(k)
                        for k in ("motionId", "motionUrl", "motionDescription", *start)
                    })
                state["characters"][char_name]["motionId"] = mot_id
                state["characters"][char_name]["motionDescription"] = mot_desc
                state["characters"][char_name].update(start)
                if mot_url:
                    state["characters"][char_name]["motionUrl"] = mot_url
            attach_event({
                "type": "char_motion",
                "character": char_name,
                "motionId": mot_id,
                "motionUrl": mot_url,
                "description": mot_desc,
                "immediate": start["motionImmediate"],
                "motionCmd": start["motionCmd"],
                "motionPlayType": start["motionPlayType"],
                "motionBreathing": start["motionBreathing"],
                "motionNormalizedTime": start["motionNormalizedTime"],
            })
            continue

        # Tears (Tecotec.Tears*Command; docs/story-reader.md "Tears"). [涙生成 <char> 3d_tears_<id>] acts when the part
        # loads (TearsShowCommand.LoadedResource, 5.1.0 RVA 0x414375C; DoExecute does nothing): tears_prefabs().
        if cmd == "涙生成":
            continue
        # [涙再生 <char> <store> <flow> [min,max]] (TearsPlayCommand.DoExecute, RVA 0x4142D34: TearLvStore = rValue 0,
        # TearLvFlow = rValue 1, each through TearsHandler.ConvertCryLevel, RVA 0x3F0D268: truncated, 0 outside 0-5;
        # TearFlowIntervalWidth = vec3 0, (1, 3) when absent) -> ModelHandler.TearsSetCryLv on every model of the
        # character; TearsHandler.SetCryLv (RVA 0x3F0D13C) drops a flow level of 1 or 2, and a store level of 0 stops
        # the tears. [全涙停止 <char>] (TearsStopCommand -> TearsHandler.StopCry, RVA 0x3F0D1D4) stops them; [流涙停止
        # <char>] (TearsStopFlowOnlyCommand -> StopCryFlowOnly, RVA 0x3F0D20C) keeps the store level, stops the flow.
        if cmd in ("涙再生", "全涙停止", "流涙停止") and args:
            char_name = args[0]
            strings, vectors = split_mnemonic(args[1:])
            nums = [float(x) for x in strings if re.fullmatch(r"-?\d+(\.\d+)?", x)]
            cry_level = lambda v: int(v) if 0 <= v < 6 else 0  # ConvertCryLevel: (int)param, 0 when out of range
            prev_store, _ = tears_levels.get(char_name, (0, 0))
            if cmd == "涙再生":
                store = cry_level(nums[0]) if nums else 0
                flow = cry_level(nums[1]) if len(nums) > 1 else 0
                flow = 0 if flow in (1, 2) else flow
                iv = vectors[0] if vectors and len(vectors[0]) >= 2 else [0.0, 0.0]
                lo, hi = (1.0, 3.0) if iv[0] == 0 and iv[1] == 0 else (max(0.0, min(iv[0], iv[1])), max(iv[0], iv[1]))
            elif cmd == "流涙停止":
                store, flow, lo, hi = prev_store, 0, 1.0, 3.0
            else:
                store, flow, lo, hi = 0, 0, 1.0, 3.0
            if store == 0:
                flow = 0
            tears_levels[char_name] = (store, flow)
            tears_intervals[char_name] = (lo, hi)
            if char_name in state["characters"] and state["characters"][char_name].get("tears"):
                state["characters"][char_name]["tears"].update(tears_level_fields(char_name))
            attach_event({"type": "char_tears", "character": char_name, "store": store, "flow": flow,
                          "flowInterval": [lo, hi]})
            continue

        # [顔紅潮操作 <char> [level] [fadeSec]] (FaceFlushingCommand: missing numbers read as 0)
        if cmd == "顔紅潮操作" and len(args) >= 1:
            char_name = args[0]
            num = lambda i: float(args[i]) if len(args) > i and re.match(r"^-?[\d.]+$", args[i]) else 0.0
            blush, fade = num(1), num(2)
            if char_name in state["characters"]:
                state["characters"][char_name]["blush"] = blush
                state["characters"][char_name]["blushFadeSec"] = fade
            attach_event({"type": "char_blush", "character": char_name, "blush": blush, "fadeSec": fade})
            continue

        # 2. 3D Story Props: [3Dオブジェクト表示 ppadv028_buswindow buswindow -2,-1.3,30 20,10,1 0,0,0]
        # The alias is the instance's key: ItemShowCommand.LoadedResource (5.1.0 RVA 0x413A528, run for every command as the
        # script loads, in order) instantiates the prefab only if StoryModelSpace.itemList doesn't hold the alias yet
        # (ContainsKey), and nothing removes it (ItemHide only deactivates). So a later show naming another prefab under
        # the same alias shows the first one at its transform: 105-ep5-part2's sea (`ppadv112_beach beach`) is the forest
        # beach `ppadv145_beach` loaded under `beach` before it. 28 shows in 17 scripts name another prefab.
        # StoryModelSpace.ItemShow (RVA 0x4154B10) activates the instance and sets its local position / scale / angles,
        # with no SetParent: an instance a hand prop command attached (the same table, below) takes them in the bone's
        # space. 103-ep17-part4: Sayaka's hand cup `teacup02`, never let go (the hide names `teacup`), goes 2.5 m off her
        # hand at line 14 instead of onto the table, and Rurino's `teacup03` the same way as she's given it.
        # The vectors are the mnemonic's own list (DoExecute, RVA 0x413A338, reads vec3Values 0-2), so a third string
        # doesn't shift them: 103-ep17-part4's `[3Dオブジェクト表示 ppadv306_applepie applepie 01 0,-0.303,-2.777 …]` and
        # its two baskets. LoadedResource parents the instance under GameObject.Find(<model space's name> + "/" +
        # string 2) when there are 3 strings, and a Find that finds nothing throws (a NullReferenceException after the
        # call at RVA 0x413A730), so the prop would never load; the recording has all three on the table at these
        # model-space positions (lines 54 and 78), so `01` doesn't reach the strings or names nothing that moves them.
        # Read by position until 2026-12-26 (#510): scale (0, -0.303, -2.777) at the origin, a squashed basket in front
        # of line 57's camera.
        if cmd == "3Dオブジェクト表示" and len(args) >= 2:
            alias = args[1]
            prop_id = prop_by_alias.setdefault(alias, args[0])
            _, vectors = split_mnemonic(args[2:])
            pos = vec3_at(vectors, 0, [0.0, 0.0, 0.0])
            scale = vec3_at(vectors, 1, [1.0, 1.0, 1.0])
            rot = vec3_at(vectors, 2, [0.0, 0.0, 0.0])
            holder = item_holder.get(alias)
            if holder is not None:
                c = state["characters"].get(holder)
                item = hidden_held.pop(alias, None) or (c["items"].get(alias) if c else None)
                if c is not None and item is not None:
                    c["items"][alias] = {**item, "position": pos, "rotation": rot, "scale": scale}
                    attach_event({"type": "char_item", "character": holder, "key": alias, "id": item["id"]})
                continue  # (on a model off the stage: the costume changed since)
            model = prop_model(prop_id)
            if model is None:
                state["props"].pop(alias, None)  # the slot is emptied, not left with an older prop
                continue
            state["props"][alias] = {
                "id": prop_id,
                "alias": alias,
                **model,
                "visible": True,
                "position": pos,
                "scale": scale,
                "rotation": rot,
            }
            attach_event({"type": "prop_show", "id": prop_id, "alias": alias, "position": pos, "scale": scale, "rotation": rot})
            continue

        if cmd == "3Dオブジェクト非表示" and args:
            alias = args[0]
            # (StoryModelSpace.ItemHide, RVA 0x4154C90: SetActive(false) only, so a hand prop stays on its bone)
            if hide_held(alias):
                continue
            if alias in state["props"]:
                state["props"].pop(alias, None)
            attach_event({"type": "prop_hide", "alias": alias})
            continue

        # Hand props, parented to a bone of the character (Tecotec.CharaItem*Command), keyed by name:
        #   [キャラ小物直接表示 <char> <HumanBodyBones> <prop> <key> pos rot scale]
        #     (CharaItemBoneShowCommand.DoExecute, RVA 0x41316F8: ModelHandler.GetHumanBone(bone),
        #     then ModelAttachItemHandler.Attach(item, AttachParentData), RVA 0x497A7EC:
        #     SetParent(bone, false), localPosition = pos, localEulerAngles = rot, localScale = scale)
        #   [キャラ小物表示 <char> <socket> <prop> <key>]: the same with a ModelSocketData asset
        #     (bone path under the costume root + offsets, data_cache/item_sockets.json)
        #   [キャラ小物非表示 <char> <key>]
        # The key is the set props' alias too: CharaItemBoneShowCommand / CharaItemShowCommand.LoadedResource (RVAs
        # 0x4131B24 / 0x41327DC) instantiate the prop only if StoryModelSpace.itemList doesn't hold the key yet, like
        # ItemShowCommand's, so the first command in the script naming a key decides its prop, and attaching
        # (StoryModelSpace.CharaItemShow, RVA 0x4154708) takes that instance off the stage or another member's bone.
        # 10 keys in 8 scripts are shared: 103-ep17-part4 line 91's teacup04 is the cup Rurino left on the table,
        # 105-ep9-part9's kahosp goes from Kaho's hand to the stage and back.
        if cmd in ("キャラ小物直接表示", "キャラ小物表示") and len(args) >= 4:
            strings, vectors = split_mnemonic(args)
            if len(strings) < 4:
                continue
            char_name, where, prop_id, key = strings[:4]
            if cmd == "キャラ小物直接表示":
                item = {"bone": where, "socketPath": None, "position": vec3_at(vectors, 0, [0.0, 0.0, 0.0]),
                        "rotation": vec3_at(vectors, 1, [0.0, 0.0, 0.0]), "scale": vec3_at(vectors, 2, [1.0, 1.0, 1.0])}
            else:
                socket = ITEM_SOCKETS.get(where)
                if socket is None:
                    print(f"  [warn] {script_id}:{line_num}: socket {where} isn't in {ITEM_SOCKETS_PATH.name}")
                item = socket and {"bone": None, "socketPath": socket["targetBone"], "position": socket["position"],
                                   "rotation": socket["rotation"], "scale": socket["scale"]}
            # (loaded as the script loads, whoever is on stage then)
            prop_id = prop_by_alias.setdefault(key, prop_id)
            if char_name not in state["characters"]:
                continue
            held = state["characters"][char_name]["items"]
            # the instance moves to her: off the stage, off another member's bone
            if state["props"].pop(key, None) is not None:
                attach_event({"type": "prop_hide", "alias": key})
            if item_holder.get(key) != char_name:
                take_item(key)
            hidden_held.pop(key, None)
            item_holder[key] = char_name
            model = prop_model(prop_id) if item else None
            if model is None:
                # can't be drawn (not in the store, or an unknown socket): the key is emptied, not left with an older prop
                if held.pop(key, None) is not None:
                    attach_event({"type": "char_item", "character": char_name, "key": key, "id": None})
                continue
            held[key] = {"id": prop_id, "key": key, **model, **item}
            attach_event({"type": "char_item", "character": char_name, "key": key, "id": prop_id})
            continue

        # StoryModelSpace.CharaItemHide (RVA 0x415483C) looks the key up in itemList as it is: found, the instance is let
        # go from the member's bone (ModelAttachItemHandler.Detach, RVA 0x497B2A4: SetParent(null)) and deactivated,
        # so another member's stays on her bone, hidden, and a set prop under the key is hidden. A key the script never
        # loads does nothing: 10 of the scripts' 740 hides, among them 103-ep17-part4's `[キャラ小物非表示 さやか teacup]`
        # for the cup she holds as `teacup02`.
        if cmd == "キャラ小物非表示" and len(args) >= 2:
            char_name, key = args[0], args[1]
            if char_name in state["characters"]:  # (no model to detach from: ActiveModelHandler is null and it throws)
                if item_holder.get(key) == char_name:
                    take_item(key)
                elif not hide_held(key) and state["props"].pop(key, None) is not None:
                    attach_event({"type": "prop_hide", "alias": key})
            continue

        # 3. Background Display & Movement: [背景表示 story_bg_image_049 0.00,2.00,50.00 1.50,1.50]
        # BackgroundShowCommand.DoExecute (5.1.0 RVA 0x412E594) takes position, scale and rotation from the command's
        # vectors 0-2, each missing one from the background's transform as it is (localPosition / localScale /
        # localEulerAngles), DOKills a background move still running and passes them to
        # StoryModelSpace.SetBackgroundSprite (RVA 0x4153DBC). 2,736 of the 2,834 shows have no vector: the
        # background stays where the `背景移動` before it put it (until 2026-12-16 the build reset it to 0,0,50).
        if cmd == "背景表示" and args:
            bg_id = args[0]
            _, vecs = split_mnemonic(args[1:])
            # a move still running (on this line or from an earlier one) is killed where it is (DOKill): the show keeps
            # that position (the reader, read in order, where its own tween has got to: `killsMove`)
            killed = running_value("background.position")
            positioned = len(vecs) >= 1 and len(vecs[0]) == 3
            if positioned:
                pos = vecs[0]
            else:
                pos = killed or copy.deepcopy(state["background"]["position"])
            scale = vecs[1][:2] if len(vecs) >= 2 and len(vecs[1]) >= 2 else copy.deepcopy(state["background"]["scale"])
            if len(vecs) >= 3 and len(vecs[2]) == 3:
                state["background"]["rotation"] = vecs[2]
            bg_url = None if bg_id == "story_bg_image_000" else asset_url(f"story/backgrounds/{bg_id}.webp", script_id)
            state["background"]["bgId"] = bg_id
            state["background"]["url"] = bg_url
            size = background_size(bg_id, script_id)
            state["background"]["position"] = pos
            state["background"]["scale"] = scale
            state["background"]["size"] = size
            if comment:
                state["background"]["comment"] = comment
            attach_event({"type": "bg_show", "bgId": bg_id, "url": bg_url, "position": pos, "scale": scale, "size": size, "comment": comment,
                          **({"killsMove": True} if killed is not None and not positioned else {}),
                          # (stripped before output: a cut for a move the line opens with, add_line_start_event)
                          **({"_setsPosition": True} if positioned else {})})
            continue

        if cmd == "背景移動" and args:
            pos = parse_vec(args[0], state["background"]["position"])
            dur = float(args[1]) if len(args) >= 2 and re.match(r"^[\d.]+$", args[1]) else 0.0
            ease = int(float(args[2])) if len(args) >= 3 and re.match(r"^(\d+(\.\d*)?|\.\d+)$", args[2]) else 0
            # (it starts from where the background is, mid-way through a move still running: attach_event's _animFrom)
            state["background"]["position"] = pos
            attach_event({"type": "bg_move", "position": pos, "duration": dur, "easing": ease})
            continue

        if cmd == "背景回転" and args:
            rot = parse_vec(args[0], [0.0, 0.0, 0.0])
            state["background"]["rotation"] = rot
            attach_event({"type": "bg_rotate", "rotation": rot})
            continue

        # Camera zoom: [カメラズーム fov [sec [ease]]] tweens the story camera's field of view
        # (CameraZoomCommand.DoZoom, RVA 0x41308DC: Camera.DOFieldOfView). TweenEase
        # (RVA 0x413065C) maps argument 2: 1 -> Linear, 0 / missing -> OutQuad, else Unset
        # (DOTween's default, OutQuad).
        number = r"^(\d+(\.\d*)?|\.\d+)$"
        if cmd == "カメラズーム" and args:
            if not re.match(number, args[0]) or (len(args) >= 2 and not re.match(number, args[1])):
                print(f"[WARN] {script_id}:{line_num} {cmd}: not a number in {args!r}, skipped")
                continue
            fov = float(args[0])
            dur = float(args[1]) if len(args) >= 2 else 0.0
            ease = "linear" if len(args) >= 3 and re.match(number, args[2]) and int(float(args[2])) == 1 else "outQuad"
            state["camera"]["fov"] = fov
            attach_event({"type": "camera_zoom", "fov": fov, "duration": dur, "ease": ease})
            continue

        # 4. Camera Movement & Rotation: [カメラ移動 0.00,4.96,-10.00 12.35 1]
        if cmd == "カメラ移動" and args:
            pos = parse_vec(args[0], state["camera"]["position"])
            dur = float(args[1]) if len(args) >= 2 and re.match(r"^[\d.]+$", args[1]) else 0.0
            ease = int(float(args[2])) if len(args) >= 3 and re.match(r"^(\d+(\.\d*)?|\.\d+)$", args[2]) else 0
            state["camera"]["position"] = pos
            state["camera"]["duration"] = dur
            state["camera"]["easing"] = ease
            attach_event({"type": "camera_move", "position": pos, "duration": dur, "easing": ease})
            continue

        if cmd == "カメラ回転" and args:
            rot = parse_vec(args[0], state["camera"]["rotation"])
            dur = float(args[1]) if len(args) >= 2 and re.match(r"^[\d.]+$", args[1]) else 0.0
            ease = int(float(args[2])) if len(args) >= 3 and re.match(r"^(\d+(\.\d*)?|\.\d+)$", args[2]) else 0
            state["camera"]["rotation"] = rot
            attach_event({"type": "camera_rotate", "rotation": rot, "duration": dur, "easing": ease})
            continue

        # 5. Lighting & Post Effects
        # [ライト回転 x,y,z] (LightRotateCommand: sets StoryScene.directionalLight.localEulerAngles)
        if cmd == "ライト回転":
            rot = parse_vec(args[0], [0.0, 0.0, 0.0]) if args else [0.0, 0.0, 0.0]
            state["lighting"]["rotation"] = rot
            attach_event({"type": "light_rotate", "rotation": rot})
            continue

        # [ライト光源色変更 r,g,b] (LightColorCommand + StoryDefine.ConvertColor: sets directionalLight.color)
        if cmd == "ライト光源色変更":
            raw_col = parse_vec(args[0], [1.0, 1.0, 1.0]) if args else [1.0, 1.0, 1.0]
            col = [round(c / 255.0, 4) for c in raw_col] if any(c > 1.0 for c in raw_col) else raw_col
            state["lighting"]["color"] = col
            attach_event({"type": "light_color", "color": col})
            continue

        # Still pictures (OnePictureLipSync*Command -> StoryTransitionWindow / StoryUILipSync, 5.1.0): a UI prefab
        # centred on a 1920 x 1080 rect over the 3D view. 開始 <name> shows it (OnePictureStartLipSync, RVA 0x416B6E8;
        # StoryUILipSync.Reset: position 0, scale 1), 移動 x,y[,z] [sec] [ease] tweens its anchoredPosition
        # (LipSyncMove, RVA 0x497222C: DOAnchorPos; z unused) and ズーム x,y[,z] [sec] [ease] its localScale (LipSyncZoom,
        # RVA 0x49724B8: DOScale); sec and ease are the command's numbers (GetRValue 0 / 1; ease 1 Linear, else
        # OutQuad, OnePictureLipSyncMoveCommand.Move RVA 0x413D6A4). 終了 resets and hides it.
        if cmd == "一枚絵口パク開始" and args:
            name = args[0]
            rel = f"story/stills/{name}.webp"
            layout = STILL_LAYOUTS.get(name)
            if layout and asset_in_store(rel):
                state["still"] = {"name": name, "url": asset_url(rel, script_id), "size": layout["image"]["size"],
                                  "position": [0.0, 0.0], "scale": [1.0, 1.0]}
            else:
                MISSING_ASSETS.setdefault(rel, script_id)
                state["still"] = None
            attach_event({"type": "still_show"})
            continue

        if cmd in ("一枚絵口パク移動", "一枚絵口パクズーム") and args:
            number = r"^-?(\d+(\.\d*)?|\.\d+)$"
            try:
                vec = [float(x) for x in args[0].split(",")]
            except ValueError:
                print(f"[WARN] {script_id}:{line_num} {cmd}: not a vector in {args!r}, skipped")
                continue
            nums = [float(x) for x in args[1:] if re.match(number, x)]
            dur = nums[0] if nums else 0.0
            ease = int(nums[1]) if len(nums) > 1 else 0
            key = "position" if cmd == "一枚絵口パク移動" else "scale"
            value = [round(vec[0], 4), round(vec[1] if len(vec) > 1 else 0.0, 4)]
            if state["still"]:
                state["still"][key] = value
            attach_event({"type": "still_move" if key == "position" else "still_zoom", key: value,
                          "duration": dur, "easing": ease})
            continue

        if cmd == "一枚絵口パク終了":
            state["still"] = None
            attach_event({"type": "still_hide"})
            continue

        # Movies (VideoShowCommand / VideoHideCommand -> StoryTransitionWindow, 5.1.0). [動画表示 <name> [soundFadeSec]]
        # plays `<name>.usm` (GetAssetName, RVA 0x41478E4) full screen on the window's `Video Player` RawImage, over the
        # 3D view and under the transition layer: ShowVideo (RVA 0x416AFAC) stops every story sound
        # (StorySoundManager.StopAll(GetRValue 0)), plays from the start, and turns the transition image off
        # (TransitionAnimationManager.SetActiveImage(false)), so the movie shows through a blackout. It holds the timeline
        # for the movie's length (IsWaitPlayEnd true, DoGetPlayTime = its TotalSec; RVAs 0x4147990 / 0x41479A8), plays
        # once (OnVideoLoopReached, RVA 0x416B1F0, only clears IsVideoPlaying) and keeps its last frame up until
        # [動画非表示] (HideVideo, RVA 0x416AB98: Stop, hidden). One use: 10300105, the opening movie after the last line.
        if cmd == "動画表示" and args:
            name = args[0]
            nums = [float(x) for x in args[1:] if re.match(r"^\d+(\.\d+)?$", x)]
            movie = STORY_MOVIES.get(name)
            state["audio"].update(bgmId=None, bgmUrl=None, bgmLoop=None, bgmFallbackUrl=None, bgmTitle=None,
                                  ambience=[])
            if movie and asset_in_store(movie["file"]):
                state["video"] = {"name": name, "url": asset_url(movie["file"], script_id),
                                  "durationSec": movie["durationSec"]}
                state["fade"] = {**state["fade"], "active": False, "duration": 0.0}
            else:
                # not exported: nothing is shown (the sound still stops; the fade stays as it is, black here)
                MISSING_ASSETS.setdefault(movie["file"] if movie else f"story/movies/{name}.mp4", script_id)
                state["video"] = None
            attach_event({"type": "video_show", "name": name, "soundFadeSec": nums[0] if nums else 0.0})
            if movie:
                advance_time(movie["durationSec"])
            continue

        if cmd == "動画非表示":
            state["video"] = None
            attach_event({"type": "video_hide"})
            continue

        if cmd == "被写界深度開始" and len(args) >= 3:
            # DepthOfFieldStartCommand.Set (5.1.0 RVA 0x4138AAC) writes operand 0 to URP DepthOfField.focusDistance,
            # 1 to focalLength, 2 to aperture (DepthOfFieldChangeCommand's getters, 0x4137C38.., read them at 1-3
            # after its time): [被写界深度開始 3.6 30 1] is focus 3.6 m, a 30 mm lens, f/1. Until 2026-12-15 the first two
            # were swapped here.
            state["lighting"]["dof"] = {
                "enabled": True,
                "focusDistance": float(args[0]),
                "focalLength": float(args[1]),
                "aperture": float(args[2]),
            }
            attach_event({"type": "light_dof", "duration": 0.0})
            continue

        # [被写界深度変更 sec focusDistance focalLength aperture]: DepthOfFieldChangeCommand.TweenSet (0x4138234)
        # DOTween.To's each of the three over `sec` (no SetEase: DOTween's default, OutQuad); the volume stays on
        # the operands are the command's numbers (StoryMnemonic.GetRValue): 10301101 writes `秒数  2 2.60 49.50 1.00`
        dof_nums = [float(x) for x in args if re.match(r"^-?(\d+(\.\d*)?|\.\d+)$", x)] if cmd == "被写界深度変更" else []
        if cmd == "被写界深度変更" and len(dof_nums) >= 4:
            dof = state["lighting"]["dof"]
            dof.update(focusDistance=dof_nums[1], focalLength=dof_nums[2], aperture=dof_nums[3])
            attach_event({"type": "light_dof", "duration": dof_nums[0]})
            continue

        if cmd == "被写界深度終了":
            state["lighting"]["dof"]["enabled"] = False
            attach_event({"type": "light_dof", "duration": 0.0})
            continue

        # PresetPostProcessStartCommand / EndCommand (5.1.0 RVAs 0x413E6D8 Set, 0x413EC00 end): a weight-1 global volume
        # with the preset's profile, or none (src/engine/storyPost.ts). The end emitted no event until 2026-12-16, so a
        # preset ended mid-line stayed on until the next line's snapshot.
        if cmd == "プリセットポストエフェクト開始" and args:
            state["lighting"]["postEffect"] = args[0]
            attach_event({"type": "post_effect", "preset": args[0]})
            continue

        if cmd == "プリセットポストエフェクト終了":
            state["lighting"]["postEffect"] = None
            attach_event({"type": "post_effect", "preset": None})
            continue

        # [セピア開始 [fade]] / [モノクロ開始 [fade]] / [セピア終了|モノクロ終了 [fade]] (StoryCameraEffectCommand.DoExecute,
        # 5.1.0 RVA 0x41417E4): a start puts resources.assets' SepiaMonochromeMaterial (Custom/SepiaMonochromeShader) on
        # the story view and sets its _Dark (operand 1, default 0.05) and _Strength (operand 2, default 0.05; monochrome
        # 0); start and end then tween _LerpTime 0 -> 1 or 1 -> 0 over operand 0 (default 0) and hold the timeline for
        # it (IsWaitPlayEnd true, DoGetPlayTime = FadeTime); an end takes the material off when it's done (Reset). No
        # script passes _Dark or _Strength, so the booleans are the whole state: the last start's effect, or none.
        if cmd in ("セピア開始", "セピア終了", "モノクロ開始", "モノクロ終了"):
            fade = float(args[0]) if args and re.fullmatch(r"\d+(\.\d+)?", args[0]) else 0.0
            state["lighting"]["sepia"] = cmd == "セピア開始"
            state["lighting"]["monochrome"] = cmd == "モノクロ開始"
            attach_event({"type": "light_effect", "duration": fade})
            if fade > 0:
                advance_time(fade)
            continue

        # 6. Screen Fades
        # 暗転_* is the flat BlackOut; the others are the game's own covers (`wipe`, drawn by StageCanvas's transitionCover;
        # docs/story-reader.md, "Screen fades"), black fades until 2026-12-26: ブラックアウトフロムレフト_*
        # (TransitionBlackOutXFromLeftIn/OutCommand, 5.1.0 RVAs 0x41456F8 / 0x4145E00) BlackOutX from the left (#123),
        # ブラックアウト_* (TransitionBlackOutXIn/OutCommand, lambdas 0x41461A0 / 0x41463BC) BlackOutX from the right
        # (#603), 円_* (TransitionDoubleDarklingIn/OutCommand) DoubleDarkling's disc (#604). Unhandled until 2026-12-16,
        # ブラックアウトフロムレフト_アウト never lifted the black: 103-ep17-part8 stayed black from line 16 on (15 uses).
        if cmd in ("暗転_イン", "暗転_アウト", "ブラックアウト_イン", "ブラックアウト_アウト", "円_イン", "円_アウト",
                   "ブラックアウトフロムレフト_イン", "ブラックアウトフロムレフト_アウト"):
            is_in = cmd.endswith("_イン")
            dur = float(args[1]) if len(args) > 1 and re.match(r"^[\d.]+$", args[1]) else 0.0
            rgb = (
                [int(args[2]), int(args[3]), int(args[4])]
                if len(args) >= 5 and all(re.match(r"^\d+$", p) for p in args[2:5])
                else [0, 0, 0]
            )
            hex_color = "#ffffff" if rgb == [255, 255, 255] else "#000000"
            cover = FADE_COVERS.get(cmd.rsplit("_", 1)[0])
            wipe = {"wipe": cover} if cover else {}
            state["fade"] = {"active": is_in, "color": hex_color, "duration": dur, **wipe}
            attach_event({"type": "fade", "command": cmd, "active": is_in, "color": hex_color, "duration": dur, **wipe})
            # `完了待ち`: the timeline waits for the fade (TransitionCommand.IsWaitPlayEnd)
            if "完了待ち" in arg_str and dur > 0:
                advance_time(dur)
            continue

        # 7. Audio (BGM & SE)
        if cmd in ("BGM再生", "BGMクロスフェード再生") and args:
            # The game loads the BGM by its cue (BgmPlayCommand.CueName -> SoundPlayCommand.GetAssetName
            # -> CriAcbName.GetAcbNameDefault, 5.1.0 RVAs 0x412F05C / 0x4140BB4); the sheet argument
            # only keys the title lookup. They normally agree, but 10300103 has
            # `[BGM再生 bgm_adv_evening_0001_0001 bgm_adv_evening_0001 …]`, so use a full cue id when given.
            cue = args[1] if len(args) > 1 else ""
            bgm_id = normalize_bgm_id(cue if cue.startswith("bgm_") else args[0])
            vol = float(args[2]) if len(args) > 2 and re.match(r"^[\d.]+$", args[2]) else 1.0
            fade_sec = float(args[3]) if len(args) > 3 and re.match(r"^[\d.]+$", args[3]) else 0.0
            bgm_url, bgm_loop, bgm_fallback = bgm_source(bgm_id, script_id)
            state["audio"]["bgmId"] = bgm_id
            state["audio"]["bgmUrl"] = bgm_url
            state["audio"]["bgmLoop"] = bgm_loop
            state["audio"]["bgmFallbackUrl"] = bgm_fallback
            state["audio"]["bgmTitle"] = bgm_titles.get(bgm_id) or bgm_id
            state["audio"]["bgmVolume"] = vol
            attach_event({"type": "bgm_play", "bgmId": bgm_id, "bgmUrl": bgm_url, "volume": vol, "fadeSec": fade_sec})
            continue

        if cmd == "BGM停止":
            # the fade-out is GetRValue(0) (BgmStopCommand.DoExecute, 5.1.0 RVA 0x412F788): the short form
            # `[BGM停止 <cue> <sec>]` (12 uses, 10300402) has it too
            fade_sec = rvalue(sound_operands(args)[1], 0)
            state["audio"]["bgmId"] = None
            state["audio"]["bgmUrl"] = None
            state["audio"]["bgmLoop"] = None
            state["audio"]["bgmFallbackUrl"] = None
            state["audio"]["bgmTitle"] = None
            attach_event({"type": "bgm_stop", "fadeSec": fade_sec})
            continue

        # [SE再生 <id> <volume> <fadeInSec>] / [SE停止 <id> <fadeOutSec>]
        if cmd == "SE再生" and args:
            se_id = args[0]
            vol = float(args[1]) if len(args) > 1 and re.match(r"^[\d.]+$", args[1]) else 1.0
            fade_sec = float(args[2]) if len(args) > 2 and re.match(r"^[\d.]+$", args[2]) else 0.0
            se_url = asset_url(f"sound/effects/{se_id}.webm", script_id)
            is_loop = is_looping_se(se_id)
            if is_loop:
                state["audio"]["ambience"] = [a for a in state["audio"]["ambience"] if a["id"] != se_id]
                state["audio"]["ambience"].append({"id": se_id, "url": se_url, "volume": vol})
            attach_event({"type": "se_play", "seId": se_id, "seUrl": se_url, "volume": vol, "fadeSec": fade_sec, "loop": is_loop})
            continue

        if cmd == "SE停止" and args:
            se_id = args[0]
            fade_sec = float(args[1]) if len(args) > 1 and re.match(r"^[\d.]+$", args[1]) else 0.0
            state["audio"]["ambience"] = [a for a in state["audio"]["ambience"] if a["id"] != se_id]
            attach_event({"type": "se_stop", "seId": se_id, "fadeSec": fade_sec})
            continue

        sound_names, sound_nums = sound_operands(args) if cmd in ("ボイス再生", "BGMボリューム変更", "SEボリューム変更") else ([], [])

        # [ボイス再生 <cue> [volume] [fadeIn] [fadeOut]] (VoicePlayCommand.DoExecute, 5.1.0 RVA 0x41484A4): a voice
        # outside a message line, mostly with an unvoiced message (28 parts). StorySoundManager.PlayVoice(cue, volume
        # (rValues[0], 1 when there are none: SoundPlayCommand.Volume 0x412EEE4), fadeIn, fadeOut, playedTime), whose
        # overload (0x416640C) passes characterName "", messageVoice false and isLipSync false: no mouth moves (the
        # scripts add [キャラ口パク開始] where one should). It plays on the voice source like a message's voice
        # (PlayVoiceInternal stops whatever that source plays first), and doesn't hold the timeline (IsWaitPlayEnd
        # false, 0x4140D9C).
        if cmd == "ボイス再生" and sound_names:
            voice_id = sound_names[0]
            voice_rel = f"story/voice/{voice_id}.webm"
            voice_url = asset_url(voice_rel, script_id) if asset_in_store(voice_rel) else None
            if voice_url is None:
                MISSING_ASSETS.setdefault(voice_rel, script_id)
            attach_event({"type": "voice_play", "voiceId": voice_id, "voiceUrl": voice_url,
                          "volume": sound_nums[0] if sound_nums else 1.0, "fadeSec": rvalue(sound_nums, 1)})
            continue

        # [BGMボリューム変更 <acb> <cue> <volume> <sec>] (BgmVolumeChangeCommand.DoExecute, 0x412F8C8):
        # StorySoundManager.ChangeVolumeBgm (0x4164D40) -> SoundManager.SetVolume(BGM, cue, volume, sec), which fades
        # each playback of that cue linearly from its volume to `volume` over `sec` (SoundManager.DOFade's coroutine,
        # 0x41967DC: Time.deltaTime steps, held while the source is paused), or sets it at once for 0 s. Absolute, like
        # [BGM再生]'s volume; a cue that isn't playing is left alone. It doesn't hold the timeline (IsWaitPlayEnd false).
        if cmd == "BGMボリューム変更" and sound_names:
            cue = sound_names[1] if len(sound_names) > 1 else sound_names[0]
            bgm_id = normalize_bgm_id(cue if cue.startswith("bgm_") else sound_names[0])
            if state["audio"]["bgmId"] != bgm_id:
                print(f"[WARN] {script_id}:{line_num} {cmd} {bgm_id}: not the BGM playing ({state['audio']['bgmId']}), skipped")
                continue
            vol, dur = rvalue(sound_nums, 0), rvalue(sound_nums, 1)
            state["audio"]["bgmVolume"] = vol
            attach_event({"type": "bgm_volume", "bgmId": bgm_id, "volume": vol, "duration": dur})
            continue

        # [SEボリューム変更 <cue> <volume> <sec>] (SeVolumeChangeCommand.DoExecute, 0x4140AB8): ChangeVolume(SE, cue,
        # volume, sec) (0x4164EEC), the same linear fade on that SE's playbacks. All 4 uses fade an ambience bed.
        if cmd == "SEボリューム変更" and sound_names:
            se_id = sound_names[0]
            vol, dur = rvalue(sound_nums, 0), rvalue(sound_nums, 1)
            for bed in state["audio"]["ambience"]:
                if bed["id"] == se_id:
                    bed["volume"] = vol
            attach_event({"type": "se_volume", "seId": se_id, "volume": vol, "duration": dur})
            continue

        # Novel mode (School.Story.NovelView on StoryTransitionWindow, under its fades: TransitionLayer is drawn over it).
        # Each command's optional number is GetRValue(0); each waits for its fade (DoExecute returns AllowNext, false
        # while NovelView's ContinueBlock holds an async show/hide/clear).
        if cmd in ("ノベル開始", "ノベル終了"):
            # BeginNovelCommand (DoExecute RVA 0x413C9FC) -> NovelView.ShowAsync: the story camera renders once and
            # stops, the view (a black Image at alpha 0.502 and the text) fades in. FinishNovelCommand (RVA 0x413CDD4)
            # -> HideAsync (0x43F0204): the camera runs again, the text is emptied, the view fades out.
            fade = float(args[0]) if args and re.match(r"^[\d.]+$", args[0]) else NOVEL_FADE_SEC
            begin = cmd == "ノベル開始"
            state["novelMode"] = begin
            novel_frame = novel_capture() if begin else None
            if not begin:
                novel_page_start = None
            attach_event({"type": "novel_begin" if begin else "novel_end", "fadeSec": fade})
            if fade > 0:
                advance_time(fade)
            continue

        if cmd == "ノベル背景更新":
            # NovelBackgroundCommand (DoExecute RVA 0x413CF80): on the next frame NovelView.UpdateBackground renders the
            # story camera once (Camera.Render), so the stage changed behind the frozen picture shows from here
            novel_frame = novel_capture()
            attach_event({"type": "novel_bg", "_poses": capture_poses(novel_frame)})
            continue

        if cmd == "ノベルテキスト削除":
            # ClearNovelTextCommand (DoExecute RVA 0x413CBE8) -> NovelView.ClearTextAsync: the text fades out over the
            # argument (default 0, DEFAULT_CLEAR_TIME) and the page's ten slots are emptied (EmptyAllTexts)
            fade = float(args[0]) if args and re.match(r"^[\d.]+$", args[0]) else 0.0
            novel_page_start = None
            attach_event({"type": "novel_clear", "fadeSec": fade})
            if fade > 0:
                advance_time(fade)
            continue

        # [スナップショット設定 <name>] / [スナップショット解除]: a CRI DSP bus snapshot (BusSnapshotApplyCommand /
        # BusSnapshotResetCommand; DoExecute 5.1.0 RVA 0x412FD4C -> StorySoundManager.SetSnapshot 0x416473C ->
        # CriAtomEx.ApplyDspBusSnapshot(name, 0 ms)). The name is GetSValue(0); 解除 passes null. In the game's ACF
        # bathroom / smallhall / largehall put reverb on the voices and SEs (not BGM): src/engine/busSnapshot.ts.
        # It takes no time (DoGetPlayTime 0) and holds until the next one, so it's part of the line's state.
        # SetSnapshot returns early when the name doesn't change, so no event then.
        if cmd in ("スナップショット設定", "スナップショット解除"):
            name = args[0] if cmd == "スナップショット設定" and args else None
            if name != state["audio"].get("busSnapshot"):
                if name:
                    state["audio"]["busSnapshot"] = name
                else:
                    state["audio"].pop("busSnapshot", None)  # absent = none, so parts without one don't change
                attach_event({"type": "bus_snapshot", "snapshot": name})
            continue

        # [SE環境設定 <group> <cue>] (SeEnvCommand.DoExecute 0x413FB54, skip or not): StorySoundManager.SetSeEnvironment
        # (0x4166694) finds the story_seenvironment asset's group named <group> and its cue named <cue>, and maps the
        # group's SeName to the cue's CueName, which the motions' PlaySe events then play instead (which footsteps a walk
        # plays, src/engine/motionSe.ts). A name not in the asset changes nothing (`sand_step`, in 2 parts). It takes
        # no time and holds for the rest of the part, so it's part of the line's state.
        if cmd == "SE環境設定" and len(args) >= 2:
            group = se_environment().get(args[0])
            cue = group["cues"].get(args[1]) if group else None
            if cue is None:
                print(f"[WARN] {script_id}:{line_num} {cmd} {args[0]} {args[1]}: not in story_seenvironment, no change")
            elif state["audio"].get("seEnv", {}).get(group["seName"]) != cue:
                state["audio"]["seEnv"] = {**state["audio"].get("seEnv", {}), group["seName"]: cue}
                attach_event({"type": "se_env", "seEnv": state["audio"]["seEnv"]})
            continue

        # 8. Wait
        if cmd == "待機" and len(args) >= 2 and args[0] == "秒数指定":
            advance_time(float(args[1]))
            continue

        # 9. Dialogue / Narration Turns
        if cmd in ("メッセージ表示", "ボイス無しメッセージ表示", "ノベルテキスト追加"):
            turn_elapsed_sec = 0.0
            view_sec = 0.0
            # the commands since a novel text's tap: with time in them, this line's lead-in; else its opening
            line_lead_in: list[dict[str, Any]] = []
            if novel_stop:
                if lead_in_sec > 0:
                    line_lead_in = lead_in
                else:
                    tail.extend(lead_in)
                novel_stop, lead_in, lead_in_sec = False, [], 0.0
            if cmd == "メッセージ表示" and len(args) >= 3:
                speaker_jp = args[0]
                voice_ref = args[1]
                # Preserve internal spaces inside dialogue text
                m_dlg = re.match(r"^(\S+)\s+(\S+)\s+(.+)$", arg_str)
                raw_text = m_dlg.group(3) if m_dlg else " ".join(args[2:])
                turn_type = "dialogue"
            elif cmd == "ボイス無しメッセージ表示" and len(args) >= 2:
                # MessageOnlyCommand: <speaker> <text> <viewSec>, single-space separated (an empty speaker leaves two
                # spaces: 10300401). viewSec is ViewTime (GetRValue 0; 5.1.0 RVA 0x413BCEC, DoGetPlayTime), and unlike a
                # voiced message it holds the timeline that long (IsWaitPlayEnd true, RVA 0x413BCD4). Every one of the 71
                # (55 live) has one; until 2026-12-16 it was shown as text ("～♪ 5") and nothing waited.
                m_raw = re.match(r"^\[ボイス無しメッセージ表示 (.*?)\s*\](?:\s*#.*|[^\[\]#]*(?:#.*)?)$", line, re.S)
                raw_args = m_raw.group(1) if m_raw else arg_str
                speaker_jp, _, rest = raw_args.partition(" ")
                body, _, last = rest.rpartition(" ")
                if body and re.match(r"^\d+(?:\.\d+)?$", last):
                    raw_text, view_sec = body, float(last)
                else:
                    raw_text = rest
                speaker_jp = speaker_jp or "NARRATION"
                voice_ref = "なし"
                turn_type = "unvoiced_dialogue"
            else:
                speaker_jp = "NARRATION"
                raw_text = args[0] if args else ""
                voice_ref = args[1] if len(args) >= 2 else "なし"
                turn_type = "novel"

            text_jp = clean_text(raw_text)
            idx = len(turns)
            cmeta = CHAR_META.get(speaker_jp)
            speaker_en = SPEAKER_EN_MAP.get(speaker_jp, speaker_jp)
            char_id = cmeta["id"] if cmeta else None
            icon_rel = f"assets/charaicon/charamini_icon_face_sd_{char_id}_01.webp"
            if char_id and asset_in_store(icon_rel):
                icon_url = asset_url(icon_rel, script_id)
            else:
                if char_id:
                    MISSING_ASSETS.setdefault(icon_rel, script_id)
                icon_url = None
            voice_url = None
            if voice_ref and voice_ref != "なし":
                voice_rel = f"story/voice/{voice_ref}.webm"
                if asset_in_store(voice_rel):
                    voice_url = asset_url(voice_rel, script_id)
                else:
                    # Clip not in our store: play the line unvoiced (reading-time pacing)
                    MISSING_ASSETS.setdefault(voice_rel, script_id)

            translations: dict[str, dict[str, str]] = {}
            if idx < len(en_dub):
                translations["en_curated"] = {
                    "speaker": en_dub[idx]["speaker"],
                    "text": en_dub[idx]["text"],
                }
            # Hasu-KO's rows are attached after every turn exists (align_rows, below)

            turn_obj = {
                "index": idx,
                "lineNumber": idx + 1,
                "scriptLineNum": line_num,
                "timestampSec": round(clock_sec, 3),
                "durationSec": 0.0,
                "type": turn_type,
                "speakerJp": "" if speaker_jp == "NARRATION" else speaker_jp,
                "speakerEn": "" if speaker_jp == "NARRATION" else speaker_en,
                "characterId": char_id,
                "characterColor": cmeta["color"] if cmeta else "#94a3b8",
                "characterLightColor": cmeta["lightColor"] if cmeta else "#e2e8f0",
                "iconUrl": icon_url,
                "voiceId": None if voice_ref == "なし" else voice_ref,
                "voiceUrl": voice_url,
                "voiceStartSec": 0.0,
                "voiceEndSec": None,
                "voicePart": 1,
                "voiceTotalParts": 1,
                "textJp": text_jp,
                "tokensJp": lexer.parse(text_jp) if lexer else [{"t": text_jp}],
                "translations": translations,
                "preEvents": pending_events or line_lead_in,
                "intraEvents": [],
                "stateBefore": copy.deepcopy(state),
                "stateAfter": copy.deepcopy(state),
            }
            if turn_type == "novel":
                # NovelView.AddTextAsync (RVA 0x43F0384): the text goes in the page's next slot (the one before turns
                # oldTextColor), typed out over GetDisplayTime; the page holds what's been added since the last clear
                if novel_page_start is None:
                    novel_page_start = idx
                voice_sec = VOICE_DURATIONS.get(turn_obj["voiceId"] or "")
                display_sec = voice_sec if voice_sec else len(text_jp) * NOVEL_SEC_PER_CHAR
                turn_obj["novel"] = {"pageStart": novel_page_start, "revealSec": round(display_sec, 3)}
                turn_obj["durationSec"] = round(display_sec + NOVEL_AUTO_WAIT_SEC, 3)
            pending_events = []
            turns.append(turn_obj)
            # The commands since the previous line's last wait run as this message appears: they
            # open this line (a motion among them starts on this line, not the one before).
            line_start_overrides.clear()
            opening_timed.clear()
            opening_cut.clear()
            opening = [*resumed_moves(), *tail]
            tail.clear()
            if idx == 0:
                # a [ボイス再生] with the first message (103-ep12-part8, 103-ep13-part5) starts line 1, not the opening
                # before it, or a jump to line 1 (which skips the opening) would leave it out
                with_message = [ev for ev in turn_obj["preEvents"]
                                if ev["type"] == "voice_play" and ev["timestampSec"] == round(clock_sec, 3)]
                turn_obj["preEvents"] = [ev for ev in turn_obj["preEvents"] if all(ev is not w for w in with_message)]
                opening.extend(with_message)
            moved_cmds = {ev["motionCmd"] for ev in opening if ev.get("motionCmd")}
            for c in [*state["characters"].values(), *(ev["characterState"] for ev in opening if "characterState" in ev)]:
                if c.get("motionCmd") in moved_cmds:
                    c["motionStartTurn"] = idx
            for ev in opening:
                add_line_start_event(turn_obj, ev)
            refresh_opening(turn_obj)
            # A lead-in that captures more than once (10250102 line 143, 10250104 line 333: two each) shows each picture
            # in turn; the line's snapshot is its last. An earlier capture's novel_bg carries what it drew differently
            # (`frame`: the characters' place, turn and gaze), which the reader poses for that capture and puts back.
            captures = [ev for ev in line_lead_in if ev["type"] == "novel_bg"]
            for ev in captures[:-1]:
                last = captures[-1]["_poses"]
                if set(ev["_poses"]) != set(last):
                    # (none of the nine novel parts shows or hides anyone between two captures: not posed)
                    print(f"[WARN] {script_id}:{line_num} a lead-in's captures show different characters; "
                          "the earlier picture draws the later one's")
                diff = {name: {k: v for k, v in pose.items() if not same_pose_field(k, v, last[name].get(k))}
                        for name, pose in ev["_poses"].items() if name in last}
                if any(diff.values()):
                    ev["frame"] = {"characters": {name: d for name, d in diff.items() if d}}
            if view_sec > 0:
                advance_time(view_sec)
            if turn_type == "novel":
                # the game's clock moves on as auto mode would (the text, then the 1 s wait)
                clock_sec += turn_obj["durationSec"]
                novel_stop = True
            continue

        # no handler took it: reported after the build (a dropped _アウト leaves the black on, 103-ep17-part8 until 2026-12-16)
        UNHANDLED_COMMANDS.setdefault(cmd, set()).add(script_id)

    flush_tail()  # commands after the last line's final wait
    # After a part's last novel text, its closing commands (all nine novel parts: the page cleared, the BGM stopped, a
    # wait and a fade to black, [ノベル終了]) run after that text's tap, as any lead-in does: the last line's postEvents,
    # timed from the tap, which the reader plays when it's moved on from the last line (Next, auto mode).
    if novel_stop and lead_in and turns:
        turns[-1]["postEvents"] = lead_in
    for t in turns:
        for ev in t["preEvents"] + t["intraEvents"] + t.get("postEvents", []):
            ev.pop("_animFrom", None)
            ev.pop("_poses", None)
            ev.pop("_setsPosition", None)
            for key in ("still", "video"):
                if ev.get(key, 0) is None:
                    ev.pop(key)
        # no still or movie on screen: left out rather than null in every snapshot (the reader reads absent as none)
        for snap in (t["stateBefore"], t.get("stateAfter")):
            for key in ("still", "video"):
                if snap is not None and snap.get(key, 0) is None:
                    snap.pop(key)

    # Compute sub-clip start/end offsets for consecutive turns sharing the same voiceId
    i = 0
    while i < len(turns):
        vid = turns[i]["voiceId"]
        if not vid:
            i += 1
            continue
        j = i + 1
        while j < len(turns) and turns[j]["voiceId"] == vid:
            j += 1
        total_parts = j - i
        if total_parts > 1:
            offset_sec = 0.0
            for part_idx, k in enumerate(range(i, j), start=1):
                t_k = turns[k]
                t_k["voiceStartSec"] = round(offset_sec, 3)
                t_k["voicePart"] = part_idx
                t_k["voiceTotalParts"] = total_parts
                if part_idx < total_parts and t_k["durationSec"] > 0:
                    t_k["voiceEndSec"] = round(offset_sec + t_k["durationSec"], 3)
                else:
                    t_k["voiceEndSec"] = None
                offset_sec += t_k["durationSec"]
        i = j

    # Most translations come from the fan project "Hasunosora Activity Record Translation"
    # (hasu-ko.vercel.app). The site does not name individual translators, so the project
    # itself is credited. The hasu-dub script is that same English translation (132/138 lines
    # identical in 10300101) with line breaks merged and light edits for dubbing. The 103rd
    # term also has Idol Story's English translation (idol.st), credited per contributor.
    hasuko_id, en_hasuko = pick_hasuko_page([t["speakerEn"] for t in turns], hasuko_candidates)
    ko_hasuko = fetch_or_load_hasuko(hasuko_id, "ko")
    en_map = align_rows([t["speakerEn"] for t in turns], [r["speaker"] for r in en_hasuko])
    # the Korean page has Korean speaker names: reuse the English pairing when its rows match
    if len(ko_hasuko) == len(en_hasuko):
        ko_map = en_map
    else:
        ko_map = {i: i for i in range(len(turns))} if len(ko_hasuko) == len(turns) else {}
    for i, t in enumerate(turns):
        if (j := en_map.get(i)) is not None:
            t["translations"]["en_hasuko"] = {"speaker": en_hasuko[j]["speaker"] or t["speakerEn"], "text": en_hasuko[j]["text"]}
        if (j := ko_map.get(i)) is not None:
            t["translations"]["ko_hasuko"] = {"speaker": ko_hasuko[j]["speaker"], "text": ko_hasuko[j]["text"]}
    if en_hasuko and len(en_map) < len(turns):
        print(f"  [WARN] {script_id}: Hasu-KO {hasuko_id} has {len(en_hasuko)} rows for {len(turns)} lines; "
              f"{len(turns) - len(en_map)} line(s) left without its translation")
    # aligned after Hasu-KO: its English text guides how Idol Story's merged/split lines are cut
    idolst = idolst_en.fetch_or_load_idolst(script_id, DATA_CACHE_DIR, STORY_INDEX_PATH)
    if idolst:
        idolst_map = idolst_en.align_idolst_turns(turns, idolst["rows"])
        for i, row in idolst_map.items():
            turns[i]["translations"]["en_idolst"] = row
        if len(idolst_map) < len(turns):
            print(f"  [WARN] {script_id}: Idol Story has {len(idolst['rows'])} rows for {len(turns)} lines; "
                  f"{len(turns) - len(idolst_map)} line(s) left without its translation")
    # Riimuda's transcripts (103 Ep9 to the end of the 105th term), cut into parts by
    # scripts/riimuda_en.py and aligned the same way
    riimuda = riimuda_en.load_riimuda(script_id)
    if riimuda:
        riimuda_map = idolst_en.align_idolst_turns(turns, riimuda["rows"])
        for i, row in riimuda_map.items():
            turns[i]["translations"]["en_riimuda"] = row
        if len(riimuda_map) < len(turns):
            print(f"  [WARN] {script_id}: Riimuda has {len(riimuda['rows'])} rows for {len(turns)} lines; "
                  f"{len(turns) - len(riimuda_map)} line(s) left without its translation")

    # Machine translation (data_cache/mt_en/<slug>.json, #658): only for the parts no person's English covers (102期 Shades
    # of Stars on 2026-12-27), credited as such. Rows in line order, each with the Japanese it translates, matched to the
    # lines by that Japanese (a line the script added or changed since stays without one; a repeated line takes its rows
    # in order).
    mt_matched = 0
    if not (en_hasuko or idolst or riimuda):
        mt_path = DATA_CACHE_DIR / "mt_en" / f"{slug_for_script_id(script_id)}.json"
        if mt_path.exists():
            by_jp: dict[str, list[dict]] = {}
            for row in json.loads(mt_path.read_text(encoding="utf-8"))["rows"]:
                if row["text"]:
                    by_jp.setdefault(row["jp"], []).append(row)
            for t in turns:
                if by_jp.get(t["textJp"]):
                    row = by_jp[t["textJp"]].pop(0)
                    t["translations"]["en_mt"] = {"speaker": row["speaker"] or t["speakerEn"], "text": row["text"]}
                    mt_matched += 1
            if mt_matched < len(turns):
                print(f"  [WARN] {script_id}: the machine translation matches {mt_matched} of {len(turns)} lines")

    hasuko_en_url = f"https://hasu-ko.vercel.app/en/story/{hasuko_id}"
    hasuko_ko_url = f"https://hasu-ko.vercel.app/story/{hasuko_id}"
    translation_sources = []
    if en_dub:
        translation_sources.append({
            "id": "en_curated",
            "lang": "en",
            "label": "English (Hasu-KO, edited for dub)",
            "attribution": "Hasunosora Activity Record Translation (Hasu-KO)",
            "url": hasuko_en_url,
            "homepage": "https://hasu-ko.vercel.app/en/",
            "note": "Hasu-KO's unofficial English translation with line breaks merged and minor edits for the hasu-dub voice dub.",
        })
    if en_hasuko:
        translation_sources.append({
            "id": "en_hasuko",
            "lang": "en",
            "label": "English (Hasu-KO)",
            "attribution": "Hasunosora Activity Record Translation (Hasu-KO)",
            "url": hasuko_en_url,
            "homepage": "https://hasu-ko.vercel.app/en/",
            "note": "Unofficial English fan translation of the Link! Like! Love Live! activity records.",
        })
    if idolst:
        translation_sources.append({
            "id": "en_idolst",
            "lang": "en",
            "label": "English (Idol Story)",
            "attribution": idolst["attribution"],
            "url": idolst["url"],
            "homepage": idolst["homepage"],
            "note": idolst["note"],
            "credits": idolst["credits"],
        })
    if riimuda:
        translation_sources.append({
            "id": "en_riimuda",
            "lang": "en",
            "label": "English (Riimuda)",
            "attribution": riimuda["attribution"],
            "url": riimuda["url"],
            "homepage": riimuda["homepage"],
            "note": riimuda["note"],
            "credits": riimuda["credits"],
        })
    if mt_matched:
        translation_sources.append({
            "id": "en_mt",
            "lang": "en",
            "label": "English (machine translation)",
            "attribution": "Machine translation (Claude)",
            "note": "Machine-translated from the game's Japanese where no person's translation exists. Not checked by a person.",
        })
    if ko_hasuko:
        translation_sources.append({
            "id": "ko_hasuko",
            "lang": "ko",
            "label": "한국어 (Hasu-KO)",
            "attribution": "하스노소라 활동기록 번역 (Hasu-KO)",
            "url": hasuko_ko_url,
            "homepage": "https://hasu-ko.vercel.app/",
            "note": "Link! Like! 러브라이브! 활동기록 비공식 한국어 번역 (unofficial Korean fan translation).",
        })

    lexicon: dict[str, Any] = {}
    lex_tags: dict[str, str] = {}
    if lexer:
        lexicon, lex_tags = jp_lexer.collect_lexicon(lexer.d, (t["tokensJp"] for t in turns))

    if turns:
        opening_motions(turns[0])
    # each line's state at its end only feeds the manifest: the reader jumps to a line from its stateBefore
    after = [t.pop("stateAfter") for t in turns]
    asset_manifest = build_asset_manifest(turns, after)

    return {
        "scriptId": script_id,
        "episode": episode_meta,
        "totalTurns": len(turns),
        "totalDurationSec": round(clock_sec, 3),
        "translationSources": translation_sources,
        "assetManifest": asset_manifest,
        "turns": turns,
        # Dictionary entries referenced by turns[].tokensJp (JMdict, EDRDG, CC BY-SA 4.0)
        "lexicon": lexicon,
        "lexTags": lex_tags,
    }


def opening_motions(first: dict[str, Any]) -> None:
    """A part's first line: how long each character's motion has been running at its message, when the opening
    (preEvents) started it (`motionElapsedSec` in the line's snapshot). A skip to the message doesn't play a motion
    command (CharaMotionCommand.DoExecute with skip, 5.1.0 RVA 0x4133A4C, never calls ModelHandler.Play); the game
    seeks each character's last motion to the message instead (OnSkipAnimationCorrector.GetMotionState, RVA 0x414B240:
    the message's startTimeSec minus the command's, through in -> action -> loop, AdvCharaMotionBaseLayer.CurrentState
    0x4149F94), so a jump to line 1 or a skipped opening shows the pose the opening had reached (105-ep4-part3: 2.5 s)."""
    started = {ev["motionCmd"]: ev["timestampSec"] for ev in first["preEvents"] if ev["type"] == "char_motion"}
    for c in first["stateBefore"]["characters"].values():
        elapsed = round(first["timestampSec"] - started.get(c.get("motionCmd"), first["timestampSec"]), 3)
        if elapsed > 0:
            c["motionElapsedSec"] = elapsed


def build_asset_manifest(turns: list[dict[str, Any]], after: list[dict[str, Any]]) -> dict[str, Any]:
    """Build a deduplicated, firstTurnIndex-ordered manifest of every 3D, 2D, and audio asset in the episode
    (after: each turn's stage state at its end)."""
    characters: dict[str, dict[str, Any]] = {}
    backgrounds: dict[str, dict[str, Any]] = {}
    props: dict[str, dict[str, Any]] = {}
    motions: dict[str, dict[str, Any]] = {}
    bgm: dict[str, dict[str, Any]] = {}
    se: dict[str, dict[str, Any]] = {}
    voices: dict[str, dict[str, Any]] = {}

    for turn, end in zip(turns, after):
        idx = turn["index"]
        for snap in (turn["stateBefore"], end):
            bg = snap.get("background") or {}
            bg_url = bg.get("url")
            if bg_url and bg_url not in backgrounds:
                backgrounds[bg_url] = {
                    "bgId": bg.get("bgId"),
                    "url": bg_url,
                    "firstTurnIndex": idx,
                }

            aud = snap.get("audio") or {}
            bgm_url = aud.get("bgmUrl")
            if bgm_url and bgm_url not in bgm:
                bgm[bgm_url] = {
                    "id": aud.get("bgmId"),
                    "url": bgm_url,
                    "firstTurnIndex": idx,
                }
            for amb in aud.get("ambience") or []:
                amb_url = amb.get("url")
                if amb_url and amb_url not in se:
                    se[amb_url] = {
                        "id": amb.get("id"),
                        "url": amb_url,
                        "firstTurnIndex": idx,
                    }

            for c in (snap.get("characters") or {}).values():
                cid = c.get("costumeId")
                glb_url = c.get("glbUrl")
                if cid and glb_url and cid not in characters:
                    characters[cid] = {
                        "name": c.get("name"),
                        "nameEn": c.get("nameEn"),
                        "costumeId": cid,
                        "glbUrl": glb_url,
                        "materialsUrl": re.sub(r"\.glb$", "_materials.json", glb_url),
                        "emotionDataUrl": c.get("emotionDataUrl"),
                        "eyeHighlightUrl": c.get("eyeHighlightUrl"),
                        "firstTurnIndex": idx,
                    }
                m_url = c.get("motionUrl")
                if m_url and m_url not in motions:
                    motions[m_url] = {
                        "id": c.get("motionId"),
                        "url": m_url,
                        "firstTurnIndex": idx,
                    }

            hand_props = [i for c in (snap.get("characters") or {}).values() for i in (c.get("items") or {}).values()]
            for p in [*(snap.get("props") or {}).values(), *hand_props]:
                pid = p.get("id")
                p_glb = p.get("glbUrl")
                if pid and p_glb and pid not in props:
                    glb_urls = [p_glb, *(p.get("extraGlbUrls") or [])]
                    tex_dir = p.get("textureDir") or ""
                    tex_urls = sorted({
                        f"{tex_dir}{tex_file}"
                        for entry in (p.get("textureMap") or {}).values()
                        for tex_file in (entry or {}).values()
                        if tex_file
                    })
                    props[pid] = {
                        "id": pid,
                        "glbUrls": glb_urls,
                        "textureUrls": tex_urls,
                        "firstTurnIndex": idx,
                    }

        for ev in (turn.get("preEvents") or []) + (turn.get("intraEvents") or []) + (turn.get("postEvents") or []):
            m_url = ev.get("motionUrl")
            if m_url and m_url not in motions:
                motions[m_url] = {
                    "id": ev.get("motionId"),
                    "url": m_url,
                    "firstTurnIndex": idx,
                }
            se_url = ev.get("seUrl")
            if se_url and se_url not in se:
                se[se_url] = {
                    "id": ev.get("seId"),
                    "url": se_url,
                    "firstTurnIndex": idx,
                }
            # [ボイス再生]'s voice, played outside a message line
            ev_voice = ev.get("voiceUrl") if ev.get("type") == "voice_play" else None
            if ev_voice and ev_voice not in voices:
                voices[ev_voice] = {"id": ev.get("voiceId"), "url": ev_voice, "firstTurnIndex": idx}

        v_url = turn.get("voiceUrl")
        if v_url and v_url not in voices:
            voices[v_url] = {
                "id": turn.get("voiceId"),
                "url": v_url,
                "firstTurnIndex": idx,
            }

    char_list = list(characters.values())
    bg_list = list(backgrounds.values())
    prop_list = list(props.values())
    motion_list = list(motions.values())
    bgm_list = list(bgm.values())
    se_list = list(se.values())
    voice_list = list(voices.values())

    return {
        "characters": char_list,
        "backgrounds": bg_list,
        "props": prop_list,
        "motions": motion_list,
        "audio": {
            "bgm": bgm_list,
            "se": se_list,
            "voices": voice_list,
        },
        "counts": {
            "characters": len(char_list),
            "backgrounds": len(bg_list),
            "props": len(prop_list),
            "motions": len(motion_list),
            "bgm": len(bgm_list),
            "se": len(se_list),
            "voices": len(voice_list),
            "total": (
                len(char_list)
                + len(bg_list)
                + len(prop_list)
                + len(motion_list)
                + len(bgm_list)
                + len(se_list)
                + len(voice_list)
            ),
        },
    }


# Hand-written catalog text for the first parts (kept over the story index's wording).
EPISODE_OVERRIDES: dict[str, dict[str, str]] = {
    e["scriptId"]: e
    for e in [
        {
            "scriptId": "10300101",
            "seriesId": "103001",
            "term": "103rd Term (2023)",
            "month": "April",
            "seriesTitleJp": "第1話『花咲きたい！』",
            "seriesTitleEn": "Episode 1: \"I Want to Bloom!\"",
            "partTitleJp": "PART 1",
            "partTitleEn": "PART 1 — Arrival in Kanazawa & Bus Ride",
            "descriptionJp": "花咲く高校生活を夢見る花帆。入学した蓮ノ空女学院は思い描いていた環境とはほど遠かったが、スクールアイドルクラブの梢と出会い……。",
            "descriptionEn": "Dreaming of a blooming high school life, Kaho boards the bus from Kanazawa Station alongside fellow first-year Sayaka Murano—only to discover Hasunosora is deep in the mountains.",
        },
        {
            "scriptId": "10300102",
            "seriesId": "103001",
            "term": "103rd Term (2023)",
            "month": "April",
            "seriesTitleJp": "第1話『花咲きたい！』",
            "seriesTitleEn": "Episode 1: \"I Want to Bloom!\"",
            "partTitleJp": "PART 2",
            "partTitleEn": "PART 2 — Fateful Encounter with Kozue",
            "descriptionJp": "厳格な寮の規則に絶望し脱獄を企てる花帆は、夜の学院で舞い踊る乙宗梢と出会う。",
            "descriptionEn": "Despairing over the strict dorm rules, Kaho attempts a 'jailbreak' and encounters Kozue Otomune practicing as a school idol.",
        },
    ]
}
STORY_INDEX_PATH = PUBLIC_DATA_DIR / "story_index.json"


def ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def episode_metadata(script_ids: list[str]) -> dict[str, dict[str, str]]:
    """Catalog metadata per script from the story index (the game's AdvSeries / AdvDatas tables,
    scripts/build_story_index.py), with EPISODE_OVERRIDES on top."""
    index = json.loads(STORY_INDEX_PATH.read_text(encoding="utf-8")) if STORY_INDEX_PATH.exists() else {"series": []}
    parts = {p["scriptId"]: (s, p) for s in index["series"] for p in s["parts"]}
    out = {}
    for sid in script_ids:
        meta = {"scriptId": sid, "seriesId": sid[:6], "term": "", "month": "", "seriesTitleJp": "",
                "seriesTitleEn": sid, "partTitleJp": "", "partTitleEn": "", "descriptionJp": "", "descriptionEn": ""}
        if sid in parts:
            s, p = parts[sid]
            term = re.match(r"(\d+)", s.get("yearText") or "")
            meta.update({
                "seriesId": str(s["id"]),
                "term": f"{ordinal(int(term.group(1)))} Term ({s['fiscalYear']})" if term else (s.get("yearText") or ""),
                "month": s.get("monthText") or "",
                "seriesTitleJp": s.get("title") or "",
                "seriesTitleEn": s.get("titleEn") or s.get("title") or "",
                "partTitleJp": p.get("label") or "",
                "partTitleEn": p.get("titleEn") or p.get("label") or "",
                "descriptionJp": s.get("description") or "",
                "descriptionEn": s.get("descriptionEn") or "",
            })
        else:
            print(f"[WARN] {sid} isn't in {STORY_INDEX_PATH.name}: catalog text left empty")
        meta.update(EPISODE_OVERRIDES.get(sid, {}))
        out[sid] = meta
    return out


def resolve_script_ids(ids: list[str], catalog_path: Path) -> list[str]:
    """8-digit script ids as given, 6-digit series ids expanded to the series' parts in the story
    index (script ids don't always start with their series id: 102001's parts are 10250101-08,
    and 103012 opens with 10301191); none = every part the catalog already has (rebuild what's
    compiled)."""
    if not ids:
        if catalog_path.exists():
            return [e["scriptId"] for e in json.loads(catalog_path.read_text(encoding="utf-8"))["episodes"]]
        return list(EPISODE_OVERRIDES)
    out: list[str] = []
    series: dict[str, list[str]] | None = None
    for i in ids:
        if re.fullmatch(r"\d{6}", i):
            if series is None:
                index = json.loads(STORY_INDEX_PATH.read_text(encoding="utf-8")) if STORY_INDEX_PATH.exists() else {"series": []}
                series = {str(s["id"]): [p["scriptId"] for p in s["parts"]] for s in index["series"]}
            if i not in series:
                raise SystemExit(f"series {i} isn't in {STORY_INDEX_PATH.name}")
            out += series[i]
        elif re.fullmatch(r"\d{8}", i):
            out.append(i)
        else:
            raise SystemExit(f"not a script id (8 digits) or series id (6 digits): {i}")
    return list(dict.fromkeys(out))


def main() -> None:
    import argparse

    ap = argparse.ArgumentParser(description="Compile story scripts into the reader's scenario JSON.")
    ap.add_argument("ids", nargs="*", help="script ids (10300101) or series ids (103001); "
                    "none = rebuild every part already in the catalog")
    args = ap.parse_args()
    PUBLIC_DATA_DIR.mkdir(parents=True, exist_ok=True)
    scenarios_dir = PUBLIC_DATA_DIR / "scenarios"
    scenarios_dir.mkdir(parents=True, exist_ok=True)

    model_ctx = json.loads((DATA_CACHE_DIR / "model_viewer_context.json").read_text(encoding="utf-8"))
    assets_by_id = {a["id"]: a for a in model_ctx["data"]["assets"]}

    motions_meta_path = PUBLIC_ASSETS_DIR / "3d/metadata/motions.json"
    if not motions_meta_path.exists():
        motions_meta_path = DATA_CACHE_DIR / "motions_meta.json"
    motions_list = json.loads(motions_meta_path.read_text(encoding="utf-8")) if motions_meta_path.exists() else []
    if isinstance(motions_list, dict):
        motions_list = (motions_list.get("data") or {}).get("motions") or motions_list.get("motions") or []
    motions_meta_by_id = {m["id"]: m for m in motions_list if isinstance(m, dict) and "id" in m}

    # official Japanese titles of the few tracks that have one on record (from hasu-dub's bgm_map.json)
    bgm_titles_path = DATA_CACHE_DIR / "bgm_titles.json"
    bgm_titles = json.loads(bgm_titles_path.read_text(encoding="utf-8")) if bgm_titles_path.exists() else {}

    lexer = load_lexer()

    catalog_path = PUBLIC_DATA_DIR / "catalog.json"
    script_ids = resolve_script_ids(args.ids, catalog_path)
    metadata = episode_metadata(script_ids)
    catalog_entries = []
    failed: list[str] = []
    for sid in script_ids:
        ep = metadata[sid]
        slug = slug_for_script_id(sid)
        ep = {"slug": slug, **ep}
        print(f"Compiling scenario {slug} ({sid}: {ep['seriesTitleEn']} - {ep['partTitleEn']})...")
        try:
            compiled = compile_script(sid, ep, assets_by_id, motions_meta_by_id, bgm_titles, lexer)
        except Exception as e:  # noqa: BLE001 - report it and build the other parts
            print(f"  [FAIL] {slug}: {e!r}")
            failed.append(sid)
            continue
        compiled = {"slug": slug, **compiled}
        out_path = scenarios_dir / f"{slug}.json"
        out_path.write_text(json.dumps(compiled, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        legacy_path = scenarios_dir / f"{sid}.json"  # files used to be named by script id
        if legacy_path != out_path and legacy_path.exists():
            legacy_path.unlink()
        print(
            f"  -> Wrote {out_path.relative_to(ROOT_DIR)} "
            f"({compiled['totalTurns']} turns, {len(compiled['translationSources'])} translation sources, "
            f"{compiled['assetManifest']['counts']['total']} unique assets, "
            f"{len(compiled['lexicon'])} dictionary entries)"
        )
        catalog_entries.append({
            **ep,
            "totalTurns": compiled["totalTurns"],
            "totalDurationSec": compiled["totalDurationSec"],
            "translationSources": compiled["translationSources"],
            "assetCounts": compiled["assetManifest"]["counts"],
            "castCharacters": compiled["assetManifest"]["characters"],
            "initialBackgroundUrl": (
                compiled["assetManifest"]["backgrounds"][0]["url"]
                if compiled["assetManifest"]["backgrounds"]
                else None
            ),
        })

    # merge with the parts compiled earlier, in story order (the index's series and part order)
    previous = json.loads(catalog_path.read_text(encoding="utf-8"))["episodes"] if catalog_path.exists() else []
    merged = {e["scriptId"]: e for e in previous}
    merged.update({e["scriptId"]: e for e in catalog_entries})
    index = json.loads(STORY_INDEX_PATH.read_text(encoding="utf-8")) if STORY_INDEX_PATH.exists() else {"series": []}
    order = {p["scriptId"]: i for i, p in enumerate(p for se in index["series"] for p in se["parts"])}
    episodes = sorted(merged.values(), key=lambda e: (order.get(e["scriptId"], len(order)), e["scriptId"]))
    catalog_path.write_text(json.dumps({"episodes": episodes}, ensure_ascii=False, indent=2), encoding="utf-8")
    if failed:
        print(f"[WARN] {len(failed)} part(s) failed to compile: {' '.join(failed)}")
    print(f"Wrote catalog to {catalog_path.relative_to(ROOT_DIR)}")

    if UNHANDLED_COMMANDS:
        print(f"\n[INFO] {len(UNHANDLED_COMMANDS)} script command(s) no handler took (dropped from the scenarios):")
        for name, sids in sorted(UNHANDLED_COMMANDS.items(), key=lambda kv: -len(kv[1])):
            print(f"  {name}: {len(sids)} script(s), e.g. {min(sids)}")
    if MISSING_ASSETS:
        print(
            f"\n[WARN] {len(MISSING_ASSETS)} referenced asset(s) are not in public/assets "
            "(missing voice clips play unvoiced, missing props are left off the stage):"
        )
        for rel, sid in sorted(MISSING_ASSETS.items()):
            print(f"  {sid}  {rel}")
    if failed:
        sys.exit(1)  # the catalog is written, but a part didn't compile


if __name__ == "__main__":
    main()
