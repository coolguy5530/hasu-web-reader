#!/usr/bin/env python3
"""Which beta slice owns a file (docs/beta.md, "How the beta is built").

The beta is `main` plus the slice branches `beta-slice/<name>` (services/beta/slices.txt). Each file that differs from
`main` in the beta belongs to exactly one slice, so merging all the slices into `main` can't conflict: a feature's own
files go to its slice, and a file more than one beta feature changes (the live viewer, exports, the docs, the build
config) goes to `shared`. The asset version tables are rebuilt by rebuild.sh, so no slice owns them (`generated`), and
the docs are `main`'s (`main`: a beta PR's doc changes go to main as their own PR).

  python3 services/beta/owners.py <path>...   prints each path's slice
"""

from __future__ import annotations

import re
import sys

# first match wins; anything else is `shared`
RULES: list[tuple[str, str]] = [
    ("pjsk-mv", r"^(src/mv/|src/home/sekai\.tsx|src/home/SekaiCostumePicker\.tsx"
                r"|scripts/(pjsk_|export_pjsk_|build_pjsk_|check_mv_|compare_mv|mv_frames|render_mv|upload_assets_gcs\.sh)"
                r"|scripts/launchd/|public/data/pjsk|docs/pjsk-mv|src/live/(CastEditor|ScreenshotPopover)\.tsx"
                r"|src/live/(captureStage|costumeCatalog|humanoidPose|main)\.tsx?$|tools/unity-retarget/Assets/Editor/Mv)"),
    ("campus-walk", r"^(src/campus/|campus\.html|public/data/campus/|scripts/make_campus|docs/campus)"),
    ("otaku-mode", r"^(src/live/player/|src/live/playerChrome|scripts/check_live_player|src/credits\.ts$)"),
    ("sifas-motion", r"^(scripts/(sifas_|export_live_avatar\.py|mrs_smd\.py)|src/live/sifas|public/data/sifas"
                     r"|tools/unity-retarget/Assets/Editor/RetargetBake)"),
    ("calls-mix", r"^(src/live/mix|scripts/check_mix)"),
    ("my-camera", r"^(src/live/myCamera|src/live/MyCameraPanel)"),
    ("gacha", r"^(src/gacha/|public/data/cards/|public/data/gacha/|scripts/(card_|align_card|import_card|build_gacha)"
              r"|data_cache/card|src/assetVersionsGacha|src/components/MemberBadge\.tsx$)"),
    ("calendar", r"^(src/calendar/|calendar\.html)"),
    ("character-viewer", r"^(src/characters/|characters\.html|src/home/(members|viewerDemo)\.tsx"
                         r"|src/engine/(seatedDrape|sceneGraph|headGraft|cloth|castSwap/utjSpringBone)\.ts$"
                         r"|scripts/(render_viewer_demo|render_room_thumbs|render_motion_thumbs|make_story_sets|make_story_lines"
                         r"|unity_cloth_export|cloth_check)|public/data/story_lines/|public/data/(room|story_sets|home_viewer_demo)"
                         r"|src/live/costumeKit\.ts$)"),
    ("read-on", r"^(src/App\.tsx|src/components/UpNext\.tsx|src/storyTimeline\.ts|scripts/build_story_lives\.py)$"),
    ("generated", r"^src/assetVersions(Beta)?\.ts$"),
    # the docs are main's (beta features described as beta-only), but for a side quest's own (matched above)
    ("main", r"^(docs/|CLAUDE\.md$|AGENTS\.md$)"),
]


def owner(path: str) -> str:
    for name, rx in RULES:
        if re.search(rx, path):
            return name
    return "shared"


if __name__ == "__main__":
    for p in sys.argv[1:]:
        print(f"{owner(p)}\t{p}")
