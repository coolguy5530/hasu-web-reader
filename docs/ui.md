# The site's look (front page, lists, menus)

On 2026-12-16 the user rejected the old look as "vibe-coded" and asked for it to be redone, not polished (the `/trash`
workflow: a new direction, every existing function kept). This is the direction and the reasons. The players
(`live.html`'s viewer, the story reader) keep their YouTube-style behaviour (CLAUDE.md); only their colours and radii
follow this.

## What was wrong

The same `bg-slate-900/80 ring-1 ring-slate-800 rounded-xl` box around everything; two equal image-top cards as the
front page's navigation; a carousel of 20 identical teal archive title cards; one cyan→violet gradient on every
active control; pills everywhere; glowing selection and unselected items dimmed to 70%; eyebrow labels; backdrop blur
behind menus with nothing moving under them. No colour tokens: hex values copied from file to file.

## Direction

- **Dials: energy 2, rhythm 2, motion 2.** The clips are the motion (`src/home/clips.tsx`); nothing else moves while
  idle. The game's home menu opening and closing is the other motion (its own timing, below); with reduced motion it
  appears and goes without moving.
- **The game is the identity.** Only the game's own pictures and colours: member colours
  (`src/live/memberColors.ts`), live and story art, the home wallpaper; Japanese names first, English beside them. No
  new illustration, no glow, no added gradients (the home screen's scrim, under the site's name, is the one exception).
- **Things sit on the page,** separated by space and `line` dividers, not boxed. A uniform grid only where the items
  are records of one kind (lives, series).
- **Selection** is an outline or underline in `action`, never glow or dimming. Blur only where text sits over moving
  video (the players' controls).
- **Copy** is short and concrete ("Open … at 1:07:10", "Continue reading"); no em dashes in UI text.
- **Touch targets** are at least 44 px; nothing runs off a 320 px screen.

## Tokens (`tailwind.config.js`)

| token | value | use | contrast on `ink` |
|---|---|---|---|
| `ink` | `#0b0e14` | the page (dark: video and 3D sit on it) | |
| `surface` | `#131a26` | menus, dialogs, image placeholders | |
| `line` | `#232c3b` | dividers (decorative only) | 1.4:1 |
| `fg` | `#edf0f5` | text | 16.9:1 |
| `muted` | `#98a2b3` | secondary text | 7.5:1 |
| `action` | `#65defc` | links, focus, selection, the one accent | 12.3:1 (`ink` on it: 12.3:1) |

`action` is the first stop of the game's own accent: every `GradientColor` in its archive list and popups runs
`#65defc` to `#938aff` (`src/live/LiveBrowser.tsx`, `GAME_GRADIENT`). Radii: 6 px controls (`rounded-md`), 8 px
images (`rounded-lg`), 12 px dialogs (`rounded-xl`).

## Front page (`src/Home.tsx`)

The first screen is the game's home (below); the page follows under it. Ideas taken from K-STAGE (utau.link/karaoke), not its look: the stage turns into what the list points at (hover or
focus a Fes×LIVE row with a clip), and small true facts are drawn as instruments (the live's setlist as a ribbon with
the moment marked; the members on stage as their colours). Order on a phone, under the home screen: the Fes×LIVE montage, Continue
reading, Story (the main story's monthly cards, fanned), today's With×MEETS line (one a day, JST), On this day (a live
or stream on today's date in Japan, when there is one), the concerts as a dated list, the footer. On a wide screen the
middle four sit beside the montage and the list.

Kept from before: every link (`?resume=1`, `?menu=1`, `live.html`, `live.html?live=`, `?credits=1`, GitHub, the
Project SEKAI stamp), the counts from the data files, the tagline. New: a
note with a reload link when a data file fails to load (the old page stayed blank).

## The game's home (`src/home/GameHome.tsx`)

Asked for on 2026-12-16. An earlier try put the game's bottom tab over the site's own front page, and it was dropped:
the menu it opened looked right, the tab looked out of place on a page with the site's look. So the tab isn't added to
the page; the page's first screen becomes the game's home instead, where the footer belongs: the home wallpaper full
screen (100svh) with the site's name on a scrim at its top, and the game's footer at its bottom. It replaces the old
entrance (the wallpaper lifted off the page). The rest of the front page scrolls up under it, in the site's look.

Everything is the game's, from the client's built-in data (the APK's `data.unity3d`, prefab HeadFootCanvas, read with
UnityPy and type trees generated from the game's `libil2cpp.so`; `.inspect-tmp/home-menu/`):

- **Units.** The canvas is 1080×1920 matched on width (CanvasScaler), so one unit is the screen's width / 1080,
  stopping at a 540 px width on bigger screens.
- **Footer** (CommonFooter, FootPanel 160 tall): `ui_footer_bg` 9-sliced (left/right 60, top 80) from 22 units above
  the panel down past the screen's edge; two 2×125 dividers #E4E7E7 centred at −179 and +181, 37 under the bar's
  top; Back (84×61 icon at −358.5) and Home (78×73 at +361.5), each with a 278×112 touch area; MENU (300×112), two
  100×6 `ui_footer_menubtn_line` 12 up and 15 down. Pressed, Back and Home dim to 78% in 0.1 s (ButtonCommon's colour
  tint). Back shows only when the previous page is on the site; Home closes the menu and scrolls to the top.
- **MENU's lines** (FooterMenuBtn_In / _Out, 1/3 s at 60 fps): they meet and turn ±45° into a cross, and back; the
  clips' cubic segments are in the component.
- **The menu** (HomeMenu): drawn at 95% about the screen's centre; the backdrop black at 14.9%, a tap on it closes the
  menu (OnClickHomemenuBg); the window `ui_homemenu_contentwindow_kado60` (9-sliced 80, white at 30%, 13 units of
  shadow past its edges), 964 wide, its bottom 160 up (`_panelHeight`), on top of the footer, which stays drawn over
  the menu. Opening (PlayOpenAnimation, 0x4B2AAF4): the window starts below the screen at scale (0.2, 0.8) and 10%
  opacity and rises into place in 0.3 s (OutQuart, its opacity in 0.2 s), the backdrop fading in over 0.3 s
  (OutCirc). Closing (PlayCloseAnimation, 0x4B2ADD4): 0.3 s InCubic, fading, narrowing to 40% and dropping off the
  screen.
- **What's in the menu.** The game's window is 1590 tall: スクールアイドルコネクト (`launcher_1_0`, the lives), 活動記録
  (`launcher_2_0`, the story), the gacha banner, the stamina gauge, the School Idol Stage and Show banners, and eight
  icons (missions, presents, shop, collection, circle, notices, friends, settings). The site has the first two
  screens, so the window keeps those banners (882×218, pictures 978×314 with their glow) with the game's spacing (42
  above, 60 between, 42 below: 580 tall). The gacha slot waits for the gacha simulator (`docs/followups.md`).
