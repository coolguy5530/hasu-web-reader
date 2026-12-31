#!/usr/bin/env python3
"""Build the live index behind the choreo viewer's Fes×LIVE browser, modelled on the game's archive list.

The game's archive tab (スクールアイドルコネクト → アーカイブ, `Tecotec.SchoolIdolMeetUI` screen
ArchiveList; `SchoolConnectArchiveListPresenter` / `View` / `ViewModel` in the 5.1.0 dump) lists the
API's `get_archive_list` entries (`LiveInfo`) two to a row (`LiveArchiveRowItem`). Each cell
(`LiveArchiveItem.UpdateVisual`) shows the server's thumbnail, the name and the playing time; the
list is filtered by live type and per-character casting and sorted by a server-given field. See
the "Fes×LIVE archive list" notes in CLAUDE.md.

Inputs (all git-ignored):
  .inspect-tmp/llll-alfa/chocoie/archive.json   the API's archive list (all 398 archives: live_type
                                                1 = Fes×LIVE, 2 = With×MEETS)
  data-inspect/mega-metadata/archives/archives_metadata/<archives_id>.json
                                                `get_fes_archive_data` per archive: characters,
                                                live_location_id
  .inspect-tmp/gam0454/dl/masterdata-decoded/livelocations.tsv
                                                venue names by live_location_id
  the feslive thumbnails: MEGA `Assets/llll-assets-feslive.7z` (the asset server's
  /feslive/thumbnail_image/, 29 JPEGs), as the .7z or an extracted folder (--thumbs), and the
  With×MEETS ones: `Assets/llll-assets-with_meets.7z` (/with_meets/thumbnail_image/, 368; --wm-thumbs)
  (the two neither archive has get a stand-in frame from the archive video: withmeets_frame_thumbnail.py)
  the exported lives: live/*/index.json in the R2 bucket (scripts/r2.py; or public/assets/live with
                                                --local); each is matched to its archive by
                                                `liveStart` = the archive's live_start_time

Writes public/data/live_index.json and public/assets/live/thumbnails/<uuid>.webp. Upload the
thumbnails with `uv run scripts/upload_assets.py live/thumbnails`. Re-run after exporting a live.

Usage:
  uv run --group data scripts/build_live_index.py
  uv run --group data scripts/build_live_index.py --local          # exported lives from public/assets/live
  uv run --group data scripts/build_live_index.py --force          # re-encode every thumbnail
"""

from __future__ import annotations

import argparse
import gzip
import io
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import r2  # noqa: E402


def data_root() -> Path:
    """Where the git-ignored inputs live: this checkout, or the main one when run from a worktree."""
    if (ROOT / ".inspect-tmp").exists():
        return ROOT
    common = subprocess.run(
        ["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
        capture_output=True, text=True,
    ).stdout.strip()
    return Path(common).parent if common else ROOT


DATA = data_root()
ARCHIVE_LIST = DATA / ".inspect-tmp" / "llll-alfa" / "chocoie" / "archive.json"
DETAILS_DIR = DATA / "data-inspect" / "mega-metadata" / "archives" / "archives_metadata"
LOCATIONS = DATA / ".inspect-tmp" / "gam0454" / "dl" / "masterdata-decoded" / "livelocations.tsv"
THUMBS_DEFAULT = DATA / ".inspect-tmp" / "feslive-thumbs" / "dl" / "llll-assets-feslive.7z"
WM_THUMBS_DEFAULT = DATA / ".inspect-tmp" / "withmeets-thumbs" / "dl" / "llll-assets-with_meets.7z"
LOCAL_LIVE = ROOT / "public" / "assets" / "live"
# the archive videos (archive/hls/), private in GCS; the rest is in R2 (scripts/r2.py)
ARCHIVE_BUCKET = "gs://hasu-archive-assets"
# the game's lives, Fes×LIVE and With×MEETS. Other folders under live/ with an index.json aren't (#554): `charts` (the
# rhythm-game chart index), the beta lane's SIFAS dance `sifas-so1060` (docs/beta.md), side-quest exports kept local
LIVE_PREFIXES = ("fes-", "wm-")
OUT_JSON = ROOT / "public" / "data" / "live_index.json"
THUMB_REL = "live/thumbnails"
THUMB_DIR = ROOT / "public" / "assets" / THUMB_REL

FES_LIVE = 1  # LiveType / FilterLiveType.FesLive
WITH_MEETS = 2  # FilterLiveType.WithMeets
JST = timezone(timedelta(hours=9))

# get_archive_list's `filterable_characters` and `sortable_fields`, as the server sent them in the
# 2026-06-22 HAR captures (MEGA Captures/, data-inspect/mega-metadata/captures/). The filter popup
# lists the characters in this order; the sort popup the fields.
FILTERABLE_CHARACTERS = [
    (1052, "セラス"), (1051, "泉"), (1041, "吟子"), (1042, "小鈴"), (1043, "姫芽"),
    (1031, "花帆"), (1032, "さやか"), (1033, "瑠璃乃"), (1021, "梢"), (1022, "綴理"), (1023, "慈"),
]
SORTABLE_FIELDS = [("live_start_time", "日付順"), ("star_count", "With Starの数")]


def parse_time(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def read_json_bytes(raw: bytes):
    if raw[:2] == b"\x1f\x8b":  # a gzip-encoded copy (the bucket stores JSON that way)
        raw = gzip.decompress(raw)
    return json.loads(raw)


def live_files(name: str, local: bool, with_local: bool = False, only: set[str] | None = None,
               skipped: set[str] | None = None) -> dict[str, dict]:
    """Live id -> its live/<id>/<name> (only: just these lives), from the bucket, or public/assets/live
    (local), or both with the local file over the bucket's (with_local: a preview of exports that aren't
    uploaded yet; the bucket's copy isn't downloaded then). With `skipped`, only the game's lives (LIVE_PREFIXES),
    the other folders' ids added to it, unread."""
    out: dict[str, dict] = {}

    def wanted(live_id: str) -> bool:
        if skipped is not None and not live_id.startswith(LIVE_PREFIXES):
            skipped.add(live_id)
            return False
        return only is None or live_id in only

    if local or with_local:
        for p in sorted(LOCAL_LIVE.glob(f"*/{name}")):
            if wanted(p.parent.name):
                out[p.parent.name] = read_json_bytes(p.read_bytes())
    if local:
        return out
    for folder in r2.list_dirs("live/"):  # (a folder listing, not all of live/'s 100k+ objects)
        live_id = folder.split("/")[1]
        if live_id in out or not wanted(live_id):
            continue
        try:
            out[live_id] = read_json_bytes(r2.get_decoded(f"{folder}{name}"))
        except r2.client().exceptions.NoSuchKey:
            pass
    return out


def exported_lives(local: bool, with_local: bool = False) -> dict[str, dict]:
    """Live id -> its index.json, for every exported live (LIVE_PREFIXES)."""
    skipped: set[str] = set()
    lives = live_files("index.json", local, with_local, skipped=skipped)
    if skipped:
        print(f"note: not lives, skipped: {', '.join(sorted(skipped))}", file=sys.stderr)
    return lives

def venue_names() -> dict[int, str]:
    if not LOCATIONS.exists():
        print(f"warning: {LOCATIONS} not found; no venue names", file=sys.stderr)
        return {}
    names = {}
    for line in LOCATIONS.read_text(encoding="utf-8").splitlines()[1:]:
        cols = line.split("\t")
        if len(cols) >= 2 and cols[0].isdigit():
            names[int(cols[0])] = cols[1]
    return names


def thumbnail_reader(src: Path):
    """Return name -> JPEG bytes for the feslive thumbnails (a .7z or an extracted folder)."""
    if src.is_dir():
        files = {p.name: p for p in src.rglob("*.jpg")}
        return lambda name: files[name].read_bytes() if name in files else None
    import tempfile

    import py7zr

    with tempfile.TemporaryDirectory() as tmp, py7zr.SevenZipFile(src) as z:
        z.extractall(path=tmp)
        data = {p.name: p.read_bytes() for p in Path(tmp).rglob("*.jpg")}
    return data.get


def recording_kind(external_link: str | None) -> str | None:
    """ALST (2025-05 on) or Monobit MRS (earlier) live-motion recording, from the list's link."""
    m = re.search(r"/archive/(alst|mrs)/", external_link or "")
    return m[1] if m else None


def gcloud_ls(url: str) -> list[str] | None:
    """`gcloud storage ls <url>`; None when gcloud is missing or the listing fails (gcloud also exits
    non-zero when a wildcard matches nothing, so callers check the parent folder first)."""
    try:
        r = subprocess.run(["gcloud", "storage", "ls", url], capture_output=True, text=True)
    except OSError:
        return None
    return r.stdout.split() if r.returncode == 0 else None


def bucket_videos() -> set[str] | None:
    """archive/hls/<key>/ folders in the bucket that hold a video rendition (a mux-v-*.m3u8 variant
    playlist, so a half-uploaded folder with only the audio or index doesn't count). Every Fes×LIVE
    folder is flat like this (the nested <uuid>/<timestamp>/ layout is only used by other streams).
    None when the bucket can't be listed."""
    if gcloud_ls(f"{ARCHIVE_BUCKET}/archive/hls/") is None:
        return None
    # the folder lists, so a failed wildcard means no video renditions at all, not "unknown"
    urls = gcloud_ls(f"{ARCHIVE_BUCKET}/archive/hls/*/mux-v-*.m3u8") or []
    return {m[1] for u in urls if (m := re.search(r"/archive/hls/([^/]+)/", u))}


def previous_videos() -> dict[str, bool]:
    """archiveId -> `video` from the live_index.json being replaced, kept when the bucket isn't listed."""
    try:
        old = json.loads(OUT_JSON.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {e["archiveId"]: e["video"] for e in old.get("lives", []) if e.get("archiveId") and "video" in e}


def video_key(video_url: str | None) -> str | None:
    """`/archive/hls/<key>/index.m3u8` -> `<key>`."""
    m = re.search(r"/archive/hls/([^/]+)/", video_url or "")
    return m[1] if m else None


def bucket_thumbnails() -> set[str]:
    """File names already uploaded to live/thumbnails/ (the local folder is git-ignored, so a fresh
    worktree has none; without this a re-run would write every thumbnail as null)."""
    return {o.key.rsplit("/", 1)[-1] for o in r2.list_objects(f"{THUMB_REL}/")}


def data_notes(ix: dict, lighting: dict | None, lighting_known: bool) -> list[str]:
    """What a live in the viewer is missing from the game data, as the viewer's note on opening it says
    (LiveViewer.tsx `dataNotes`): no song lighting; some segments on stand-in or fallback lighting
    (LiveStage.lightingPartial); stretches without motion (`gaps`); nobody in 3D (an audio-only With×MEETS).
    lighting_known: a missing renderers.json means the live has none (the bucket was listed), not just
    that the local store lacks it."""
    notes = []
    timelines = [t["timeline"] for t in ix.get("timelines", [])]
    if timelines and lighting is None and lighting_known:
        notes.append("unlit")
    elif lighting is not None and any(
        t not in lighting["timelines"] or lighting["timelines"][t].get("standIn") for t in timelines
    ):
        notes.append("partlyLit")
    if not ix.get("members"):
        notes.append("noAvatars")
    elif ix.get("gaps"):
        notes.append("motionGaps")
    return notes


def viewer_summary(live_id: str, ix: dict, lighting: dict | None, lighting_known: bool) -> dict:
    out = {
        "id": live_id,
        "songs": sum(1 for t in ix.get("timelines", []) if t.get("kind") == "song"),
        "members": len(ix.get("members", [])),
    }
    if notes := data_notes(ix, lighting, lighting_known):
        out["notes"] = notes
    return out


def jst_day(a: dict) -> str:
    """The archive's day in Japan, YYYYMMDD (the live ids' date)."""
    return parse_time(a["live_start_time"]).astimezone(JST).strftime("%Y%m%d")


# One Fes×LIVE held as several lives (枠) the same evening: the 2024-10-28 and 2025-01-26 archives' descriptions
# open with this line (each live has its own archive, recording and video; no id links them), and 103期10月度's
# two are named 第1部 / 第2部.
SLOTS_NOTE = "今回のFes×LIVEは2枠あります"
PART_NAME = re.compile(r"第\d部$")


def slot_groups(archives: list[dict]) -> dict[str, list[str]]:
    """archives_id -> the archives_ids of its Fes×LIVE's slots in start order, for Fes×LIVEs held as several."""
    by_day: dict[str, list[dict]] = {}
    for a in archives:
        if a["live_type"] == FES_LIVE and (SLOTS_NOTE in (a.get("description") or "") or PART_NAME.search(a["name"])):
            by_day.setdefault(jst_day(a), []).append(a)
    groups = {}
    for slots in by_day.values():
        if len(slots) > 1:
            ids = [a["archives_id"] for a in sorted(slots, key=lambda a: a["live_start_time"])]
            groups.update((i, ids) for i in ids)
    return groups


def match_archive(live_id: str, ix: dict, archives: list[dict]) -> dict | None:
    if ix.get("liveStart"):
        t = parse_time(ix["liveStart"])
        best = min(archives, key=lambda a: abs(parse_time(a["live_start_time"]) - t))
        if abs(parse_time(best["live_start_time"]) - t) < timedelta(minutes=20):
            return best
    by_name = [a for a in archives if a["name"] == ix.get("title")]
    if len(by_name) == 1:
        return by_name[0]
    m = re.search(r"(\d{8})", live_id)
    if m:
        same_day = [a for a in archives if jst_day(a) == m[1]]
        if len(same_day) == 1:
            return same_day[0]
    return None


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--local", action="store_true", help="read exported lives from public/assets/live, not the bucket")
    ap.add_argument("--with-local", action="store_true",
                    help="the bucket's lives plus public/assets/live's (a preview before uploading; don't commit it)")
    ap.add_argument("--thumbs", type=Path, default=THUMBS_DEFAULT, help="llll-assets-feslive.7z or its extracted folder")
    ap.add_argument("--wm-thumbs", type=Path, default=WM_THUMBS_DEFAULT,
                    help="llll-assets-with_meets.7z (MEGA Assets/; the asset server's /with_meets/) or its extracted folder")
    ap.add_argument("--force", action="store_true", help="re-encode thumbnails that already exist")
    args = ap.parse_args()

    archives = [a for a in json.loads(ARCHIVE_LIST.read_text(encoding="utf-8")) if a["live_type"] in (FES_LIVE, WITH_MEETS)]
    venues = venue_names()
    lives = exported_lives(args.local, args.with_local)
    # the venue lighting, for the viewer notes (data_notes)
    lighting = live_files("renderers.json", args.local, args.with_local, {k for k, ix in lives.items() if ix.get("timelines")})
    if args.local:
        print("warning: --local: a live without a local renderers.json isn't marked unlit (the store may lack it)",
              file=sys.stderr)
    n_fes = sum(a["live_type"] == FES_LIVE for a in archives)
    print(f"{n_fes} Fes×LIVE and {len(archives) - n_fes} With×MEETS archives, {len(lives)} exported lives")

    viewer_for: dict[str, tuple[str, dict]] = {}
    unmatched = []
    for live_id, ix in lives.items():
        a = match_archive(live_id, ix, archives)
        if a is None:
            unmatched.append(live_id)
        elif a["archives_id"] in viewer_for:
            # two exports for one archive: keep the first on the archive's cell, list the other on its own
            print(f"warning: {live_id} and {viewer_for[a['archives_id']][0]} both match {a['name']}; "
                  f"{live_id} gets its own cell", file=sys.stderr)
            unmatched.append(live_id)
        else:
            viewer_for[a["archives_id"]] = (live_id, ix)

    readers = [thumbnail_reader(p) for p in (args.thumbs, args.wm_thumbs) if p.exists()]
    read_thumb = (lambda name: next((j for r in readers if (j := r(name))), None)) if readers else None
    uploaded = set() if args.local else bucket_thumbnails()
    # --local doesn't touch the bucket; then (or when listing fails) keep the previous index's values
    videos = None if args.local else bucket_videos()
    kept_videos = previous_videos() if videos is None else {}
    if videos is None and not args.local:
        print(f"warning: can't list {ARCHIVE_BUCKET}/archive/hls/; keeping the previous `video` values "
              f"({len(kept_videos)} archives)", file=sys.stderr)
    if read_thumb is None:
        print(f"warning: {args.thumbs} / {args.wm_thumbs} not found; only thumbnails already exported or uploaded are listed", file=sys.stderr)
    from PIL import Image

    slots = slot_groups(archives)
    entries = []
    for a in sorted(archives, key=lambda a: a["live_start_time"]):
        details_path = DETAILS_DIR / f"{a['archives_id']}.json"
        details = json.loads(details_path.read_text(encoding="utf-8")) if details_path.exists() else {}
        thumb_name = (a.get("thumbnail_image_url") or "").rsplit("/", 1)[-1]
        thumb = None
        if thumb_name:
            dest = THUMB_DIR / (Path(thumb_name).stem + ".webp")
            if (dest.exists() or dest.name in uploaded) and not args.force:
                thumb = f"{THUMB_REL}/{dest.name}"
            elif read_thumb and (jpg := read_thumb(thumb_name)):
                dest.parent.mkdir(parents=True, exist_ok=True)
                with Image.open(io.BytesIO(jpg)) as im:
                    im.convert("RGB").save(dest, "WEBP", quality=85, method=6)
                thumb = f"{THUMB_REL}/{dest.name}"
            elif dest.exists() or dest.name in uploaded:
                # --force with nothing to re-encode: a stand-in (withmeets_frame_thumbnail.py) stays
                thumb = f"{THUMB_REL}/{dest.name}"
            else:
                print(f"warning: no thumbnail {thumb_name} for {a['name']}", file=sys.stderr)
        loc = details.get("live_location_id") or 0
        if not loc and a["archives_id"] in viewer_for:
            # the 2023 to 2024-04 concerts have no location id; their export sets the venue (mrs_export --stage)
            m = re.fullmatch(r"3d_stage_(\d+)", viewer_for[a["archives_id"]][1].get("stage") or "")
            loc = int(m.group(1)) if m else 0
        entry = {
            "archiveId": a["archives_id"],
            "name": a["name"],
            "liveStart": a["live_start_time"],
            # LiveArchiveItemModel's ArchiveTime: SchoolText.ToTimeSpanString(TotalPlayingTimeSecond)
            "playingTime": a["total_playing_time_second"],
            "thumbnail": thumb,
            "characters": [c["character_id"] for c in details.get("characters", [])],
            "recording": recording_kind(a.get("external_link")),
            "liveType": a["live_type"],
        }
        if a["live_type"] == WITH_MEETS:
            # the AFTER (LiveArchiveItemModel.GetAfterType: Fes×LIVE never has one); whether the player
            # was admitted to it is per account, so only its existence (has_extra) is kept
            entry["hasAfter"] = bool(a.get("has_extra"))
        # the stream video is in our bucket's archive/hls/ (the browser's "Video only" status);
        # left out when unknown, which the browser shows as "Not in the viewer" without a video claim
        if videos is not None:
            entry["video"] = video_key(a.get("video_url")) in videos
        elif a["archives_id"] in kept_videos:
            entry["video"] = kept_videos[a["archives_id"]]
        if loc:
            entry["stage"] = loc
            if loc in venues:
                entry["venue"] = venues[loc]
        if a["archives_id"] in viewer_for:
            live_id, ix = viewer_for[a["archives_id"]]
            entry["viewer"] = viewer_summary(live_id, ix, lighting.get(live_id), not args.local)
        if a["archives_id"] in slots:
            entry["slots"] = slots[a["archives_id"]]
        entries.append(entry)

    # an exported live that isn't in the archive list still gets a cell (no thumbnail)
    for live_id in unmatched:
        ix = lives[live_id]
        print(f"warning: {live_id} matches no archive; listed from its index.json", file=sys.stderr)
        entries.append({
            "archiveId": None,
            "name": ix.get("title") or live_id,
            "liveStart": ix.get("liveStart"),
            "playingTime": round(ix.get("duration") or 0),
            "thumbnail": None,
            "characters": [m["characterId"] for m in ix.get("members", [])],
            "recording": None,
            "viewer": viewer_summary(live_id, ix, lighting.get(live_id), not args.local),
        })

    out = {
        "source": "get_archive_list (live_type 1 = Fes×LIVE, 2 = With×MEETS) + get_fes_archive_data; see scripts/build_live_index.py",
        "filterableCharacters": [{"characterId": c, "label": label} for c, label in FILTERABLE_CHARACTERS],
        "sortableFields": [{"key": k, "label": label} for k, label in SORTABLE_FIELDS],
        "lives": entries,
    }
    OUT_JSON.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    n_viewer = sum(1 for e in entries if e.get("viewer"))
    print(f"wrote {OUT_JSON.relative_to(ROOT)}: {len(entries)} lives, {n_viewer} in the viewer")
    print(f"thumbnails in {THUMB_DIR.relative_to(ROOT)}; upload with uv run scripts/upload_assets.py {THUMB_REL}")


if __name__ == "__main__":
    main()
