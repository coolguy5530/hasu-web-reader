# Data not taken straight from the dump

CLAUDE.md's first rule: everything comes from the dump and the game's code, and what isn't there is left out
and said so. This is the running list of where the site shows something the dump doesn't give directly for
that live. Add a row in the same change that adds one, with whether the user approved it. "Borrowed" means
real game data from another live or venue; "picked by the archive" means the video chose between versions
the dump has; "outside the game" and "composed" are the strongest departures.

| What | Where it shows | How it's made | Kind | Approved |
| --- | --- | --- | --- | --- |
| Which of stage 30's two stage dressings each segment shows | play-offs (`fes-20250126`, `-2`) | read off the archive video (`src/live/venueSets.ts`) | picked by the archive | yes (CLAUDE.md) |
| When the venue clips play on the hall's screen | 蓮華祭, 撫子祭 | read off the archive video (`export_live_screens.py` BROADCAST) | picked by the archive | yes (CLAUDE.md) |
| Stage 30's LED screens shown (off) | play-offs (`fes-20250126`, `-2`), with the show set | the scene's `OffScreen_2501` is inactive and no timeline that switched it survives; the broadcast's dark wall is its look, not the placeholder's; drawn with the show set (`export_live_screens.py` SCENE_SCREENS, `venueSets.ts`) | picked by the archive | yes (user, 2026-12-16) |
| The venue of lives whose details have `live_location_id` 0 | the 2023 Fes×LIVEs, 8 early With×MEETS | matched against the archive video (`mrs_export.py --stage`, `STAGE_BY_EYE`); since 2026-12-15 the Fes×LIVEs' timeline ids confirm all but 第2部 | picked by the archive | yes (CLAUDE.md) |
| Show lighting for lives whose timelines the dump lacks | 撫子祭 (10 of 17), AUTUMN 第2部 (3 MCs), 103期3月度 (2 talks) | the same program made for another hall stage (`--stand-in-stages`); 103期3月度's stage 38 chosen by the archive's warm house lights | borrowed (+ picked by the archive) | yes (CLAUDE.md, for 103期3月度's pick) |
| House lights where no stand-in exists | the hall lives' remaining segments | `--fallback 3d_timeline_0031049371` (the hall's pre-show) | borrowed | — |
| Crowd body colour and animation from stand-in timelines | 撫子祭, AUTUMN 第2部 | as the lighting stand-ins | borrowed | — |
| The crowd's `Wait` clip between operator reactions | MRS-era lives with reactions | `STAND_IN_CLIP` (the MC timelines' Wait over 90 frames) | borrowed | — |
| The crowd atlas of the play-off arena and the beach | `fes-20250126`, `-2`, `fes-20250829` | their mob meshes drawn with their own fbx materials' atlases, as the broadcast shows, not the one body material the final dump gives every venue (#45) | picked by the archive | yes (CLAUDE.md) |
| Crowd penlights of the 104th lives | AUTUMN 第1部/第2部, 蓮華祭, the play-offs | stage 30's (the 104th's) list order with the members' colours from the hall list and BGP's: the broadcasts measured (蓮華祭 1495/1510 s, the play-off 2000 s) fit those values, not stage 30's own dim ones (#46, `docs/live-viewer.md`, "A venue's default isn't what the crowd showed") | borrowed + picked by the archive | yes (user, 2026-12-15) |
| Crowd penlights of 103期3月度 | 103期3月度 | the black entry + the six in BGP's order, each at its hall-list colour (Kaho, Sayaka, Rurino) or BGP's (Kozue, Tsuzuri, Megumi), for every section; roster from masterdata `characters.tsv` (#46). No 103rd list and none of the live's per-section clips exist in any source (`docs/live-viewer.md`, "Whose colours") | composed | yes (user, 2026-12-15, #56) |
| Each song's and MC's penlight colours where the dump lacks the timeline | 103期3月度, AUTUMN 第1部/第2部, the play-offs, 蓮華祭, 105期OPENING, 撫子祭 (7 segments), A Day in Summer Light: 73 timelines | one clip at the segment's start: a unit song its singers' colours (masterdata `livemusic.tsv` by program id), else the whole list, the rule 40 of the 48 surviving first clips follow; transition lengths the surviving clips' typical 150/200 frames; for the 104th, stage 30's entries identified by hue and unit order (`docs/live-viewer.md`, "Songs' colours where no clip survives") | composed | yes (user, 2026-12-15) |
| Sachi's penlight colour | 103期3月度 | one entry after the six members at Izumi's value (0.15, 1.50, 1.23): the broadcast crowd shows a cyan in every lit section (about 16% of sticks) that no member's colour gives, and the live is Sachi's graduation show; the dump has no colour for her (`LIVE_EXTRA_PENLIGHTS`) | outside the game + picked by the archive | yes (user, 2026-12-15) |
| 抱きしめる花びら's green and pink finale | 103期3月度 (1620.5–1676 s) | two one-colour clips, Kozue's colour then Rurino's, timed from the broadcast (`LIVE_EXTRA_CLIPS`) | picked by the archive | yes (user, 2026-12-15) |
| Maika's and Aoi's colours and charasymbol icons | cast editor picks (`l`, `m`) | the official site's member icons (masterdata has a placeholder grey) | outside the game | — |
