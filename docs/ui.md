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

- **Dials: energy 2, rhythm 2, motion 2.** The clips are the motion (`src/home/clips.tsx`), and the Story row moves on
  to the next chapter every 6 s like them (the user asked, 2026-12-18; a pause button, still under reduced motion);
  nothing else moves while idle. The entrance (at most once a day, skippable; the user asked to keep it, 2026-12-17: the game's home wallpaper
  full screen, drifting in with the title rising over it, then settling into the montage's frame) is the one
  page-wide animation, and only under `motion-safe`.
- **The game is the identity.** Only the game's own pictures and colours: member colours
  (`src/live/memberColors.ts`; a member is marked by her badge, `src/components/MemberBadge.tsx`: a circle in her
  colour with her symbol inside, as the karaoke marks its singers, not a bare colour dot; the user, 2026-12-18), live and story art, the home wallpaper; Japanese names first, English beside them. No
  new illustration, no glow, no added gradients (the entrance's scrim, under its title, is the one exception).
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
| `action` | `#9db8ff` | links, focus, selection, the one accent | 9.9:1 (`ink` on it: 9.9:1; on `surface` 8.9:1) |

`action` is the game's periwinkle, the reader's accent from the start, and the one accent across the whole site: the
front page, the lists, the reader and both players (the user, 2026-12-17; it was the cyan `#65defc` from 2026-12-16).
Warnings stay amber (the live viewer's data-note ⚠, performance hints, a failed copy, the reader's lit button while
its subtitles are off: in periwinkle it would read as "on"), the karaoke's unison wipe keeps
its amber (it marks the group singing, against the members' colours), and the archive's filter popup keeps the game's
`#65defc`→`#938aff` gradient. Radii: 6 px controls (`rounded-md`), 8 px images (`rounded-lg`), 12 px dialogs
(`rounded-xl`).

## Front page (`src/Home.tsx`)

Ideas taken from K-STAGE (utau.link/karaoke), not its look: the stage turns into what the list points at (hover or
focus a Fes×LIVE row with a clip), and small true facts are drawn as instruments (the live's setlist as a ribbon with
the moment marked; the members on stage as their badges). Order on a phone: title, the Fes×LIVE montage, Continue
reading, Story (a carousel of the main story's 44 chapters as the game's monthly cards, each with its term, month and
title in Japanese and English, opening its first part; it starts at the chapter being read; 2026-12-17, replacing a fan of 5
untitled cards the user found gave no context; 2026-12-18, redone as the game's own 活動記録 screen at
the user's request ("more interesting", then "like the original game"). Its layout comes from the 5.1.0 APK's
`ActivityRecord.unity` (`level24` of `data.unity3d`, read with UnityPy and the game's IL2CPP type trees): a year band
with the school years in white Poppins on a line with a diamond under each, three across, the selected one full size and the
others at 85% (the game's ActivityRecordYearCellScroll), triangles to the oldest and latest, and the two special chapters
as a last cell, "Specials"; centred cards, neighbours at 60% (ActivityRecordCellScroll), each under its month in #73a1ff
Poppins on a line with the game's state mark, the parts read out of all (`{0} / {1}`, the game's format) on the centred card,
and the title and synopsis in white Noto Sans JP Medium over a black gradient on the card (English synopsis by Hasu-KO where
there is one). A tap on a side card centres it and the centred one opens, as in the game; "→ NOW" centres the latest chapter
(105期 March) as the game's does (ScrollToLatestSeries; the user chose that over "your chapter", 2026-12-18) and the chapter
being read is marked "Reading" on its card; More adds the Japanese and the parts as the game's part thumbnails. The game's screen is light (#f7f8f8, band
#bccffc); here it's dark like the site (`surface`, band #263551; the user asked for dark). Tried and dropped on the way:
plain underlined tabs ("boring"), the newcomers' face icons on each term (a term's cast is more than its newcomers), "Chapter"
as the specials' label (our build's segment label, unclear). The row moves on by itself every 6 s like the montage, wrapping
after the last chapter, with a pause button; it waits off screen, in a hidden tab, under a mouse, a finger or keyboard focus
and with More open, and starts paused under reduced motion; `src/home/story.tsx`), the featured With×MEETS (the one whose anniversary is nearest,
with its archive thumbnail, or its clip and line when it's one of the hand-picked four), This week (lives and streams within 3 days of today's date in earlier years, each opening
past the waiting before the show, and the members' birthdays from the game's profiles with their birthday streams;
`src/home/calendar.tsx`, `public/data/home_calendar.json` from `scripts/build_home_calendar.py`), the concerts as a
dated list, the footer. On 2026-12-17, 304 of the year's 366 days have a live or stream within 3 days. On a wide screen the
middle four sit beside the montage and the list.

Kept from before: every link (`?resume=1`, `?menu=1`, `live.html`, `live.html?live=`, `?credits=1`, GitHub, the
Project SEKAI stamp), the entrance's rules (`shouldPlayIntro`), the counts from the data files, the tagline. New: a
note with a reload link when a data file fails to load (the old page stayed blank).

## Archive list (`src/live/LiveBrowser.tsx`)

The game's archive screen (`live.html` with no live, or over a live from the viewer's header), redone 2026-12-16
(#154). The thumbnails are the focal point: they're the game's own art with the date drawn in, so the cell adds only
the name, a flat status label, the playing time and AFTER under the picture. Dials stay at 2 / 2 / 1: the only motion
is the game's own scrolling of long names (`MarqueeText`, off under reduced motion).

- **Columns follow the width** (as many 184 px thumbnails as fit, never fewer than two): 2 on a phone, 3 at 768 px,
  4 in the panel over a live on a desktop, 5 for the whole page at 1280 px. It used to be 2 everywhere, 550 px wide
  on a desktop.
- **Status is a flat label under the name** (3D, motion, video only, not available, status unknown, with the
  data-notes warning), not a coloured pill on the picture: 165 of the 398 cells said "3D" in amber. Locked cells keep
  their greyed picture (a real state, not selection) and aren't links.
- **The live on screen** has an `action` line inside its picture and 視聴中 / Now viewing in `action` where the
  status goes, instead of an amber tag and glow. The line is inside because each cell's `content-visibility` paint
  containment clips anything drawn outside it.
- **The type tabs** are underlined in `action`; the sort field and its direction are one button (the field alone
  was a pill that looked like a button but wasn't).
- **The filter popup keeps the game's look** (`ArchiveFilterPopup`): the gradient header with its diamonds, the
  #73a1ff pill section labels, radio rings with a gradient dot, the gradient OK. A redo in the site's look (a bottom
  sheet of segmented rows) was tried and the user kept the game's instead, as closer to the game (2026-12-16). It's
  the one place the full `#65defc`→`#938aff` gradient stays.
- No blur behind the panel (it's opaque) and no eyebrow line (the tabs already name Fes×LIVE and With×MEETS).

Kept: every filter (live type, AFTER only with With×MEETS, the three data rows, each member), the tabs' counts, the
saved filter, order and language, Esc closing the popup and then the list, focus kept inside and handed back to the
opener, the live on screen scrolled into view and closing the list when tapped, the lazy cells. New: Try again when
the list fails to load; Clear the filter when a filter leaves nothing. Dropped: the sort button's long tooltip about
the game's other sort (With Stars, each player's own).

## Story picker and the reader (`src/components/StorySelector.tsx`, `src/App.tsx`)

The story picker (the reader's 活動記録 drawer) and the reader's own chrome keep their look: the periwinkle accent
(now the one `action` shade; see below), the fonts, the pills. A redo in the site's tokens (#179's first version, 2026-12-16) was
rejected: the old styling is closer to the game's own assets, colour and font. So the reader got fixes only
(`src/components/readerFocus.ts`), shown to the user before anything visible changed; the one change of colour since
is the accent, made a single shade at the user's word (the end of this section):

- A keyboard focus ring (`action`) on the drawer's segments, years, cards and parts (inside the cards and parts, which
  sit in scrolling rows that would clip it), the header's buttons, the search pill, the drawer's two links and the
  Bookmarks and Credits dialogs' close buttons.
- 44 px tap areas on touch screens without changing what's drawn: an `::after` round the 36 px header buttons (the
  areas of neighbours meet in the 8 px gap between them), padding with a matching negative margin on the drawer's
  links, a bigger `::after` on the 24 px close buttons.
- On phones (below `sm`) the search pill had 0 px for its field beside the header's buttons, so a magnifier takes its
  place and opens the field and the speaker picker across the header row (✕ or Esc closes it, keeping the search;
  the magnifier turns `action` while a search or speaker filter is on). The user picked this on 2026-12-17.
- The volume and language popovers no longer run off a 320 px screen (their width is capped to what's left beyond
  their button; the volume sliders may shrink below a range input's default width).
- The year row (« 102期 … 105期 ») stays on one line from 320 px: the pills are tighter below 375 px (the `xs`
  screen in `tailwind.config.js`; arbitrary `min-[…]` variants don't compile with this config's raw screens) and the
  lines between them give way.
- The buttons over the picture (#195, 2026-12-17): a phone's row was seven (back, cast, bookmark, play, sound,
  settings, full screen) and at 320–360 px the cast button shrank to a 16–30 px pill and full screen was cut off by
  the stage's edge. Below `sm` the row is six, Cleista's back, play, settings and full screen plus our cast and
  bookmark (sound is the header's and the settings'), 12 px in from the stage's sides so it fits at 320 px, none of
  them allowed to shrink, each with a 44 px `::after` on touch screens (`TAP_44_BARE`). From `sm` up it's the nine it
  was (with the camera, subtitles and mute). Checked at 320, 360, 390 and 430 px in headless Chrome with touch
  emulation.
- The stage's cog opens the settings over the picture, in and out of full screen, as Cleista's does
  (`#stageSettingsPanel`, `setStageSettingsOpen` in its `reader/index.js`, fetched 2026-12-17): under the buttons on
  the right, a title and ✕ over a body that scrolls, closed by a tap outside or Esc (taken first, so the CSS full
  screen stays), the focus back on the cog. A tap on the stage only closes it, as YouTube's settings sheet; a drag (the
  free camera) leaves it open. Its second language and translation rows show only in full screen, as Cleista's
  `stage-settings-fs-only`; the cog and the sliders never have both panels open. Until #195 the cog opened the panel under the progress bar outside full screen,
  below the picture; that panel is now only the sliders button's. On phones the popover starts with Mute.

The front page, the archive list and the credits page use the tokens above. The reader keeps its own surfaces, pills
and fonts, but its accent is `action` throughout: it had two periwinkles, `#9db8ff` for text and outlines and a deeper
`#7c9ff5` for filled buttons (Next, a bookmarked line, Autoplay on, the open menu), plus a `#b8ccff` tint; the user had
them made one, `#9db8ff`, on 2026-12-17. Its glows take their colour from the token too
(`shadow-[0_0_16px_var(--tw-shadow-color)] shadow-action/45`), so a change to `action` reaches them.

## The players (`src/live/LiveViewer.tsx` and its dialogs, the reader's stage)

They keep their YouTube-style controls and look (the user, 2026-12-17: fixes only), with one change of colour: the
live viewer's accent was amber (the chosen speed, camera and member, the current song, progress, spinners,
checkboxes and sliders, the export, screenshot and share buttons) and its Mirror sky blue; both are `action` now,
filled buttons with `ink` text on it, and so are the cast editor's and the story's cast strip's (the chosen card, the
"wearing" badge, a changed costume). The Project SEKAI chip and swatch keep their sky gradient (the game's identity,
as the member chips keep their member colours), and the "not her usual hairstyle" badge is neutral dark so it isn't
taken for the periwinkle "wearing" badge beside it. The photo studio still uses amber until #172, which reworks it,
is in.

On touch screens the overlays' buttons get tap areas 44 px tall without changing what's drawn (`TAP_MIN_44` in
`src/components/tapArea.ts`): taller, not wider, since the play bar's icons sit side by side with no gap and a wider
area would hand one button's taps to the next. Where the play bar's buttons meet the seek bar under them, the seek bar
takes the taps. The camera row's full-screen chip has none: it can wrap under the other chips, and its area would
reach over them. The buttons over the story's picture are 8 px apart, so theirs are 44 px wide too
(`TAP_44_BARE`, #195).

## Credits page (`src/CreditsPage.tsx`)

Redone 2026-12-17 (#154) in the tokens above: it's the site's own page, not a copy of a game screen. It was a 4 px
gradient strip, then every entry in the same tinted card with a decorative icon tile, each group in its own colour.
Now each group is a heading, its line, and a divided list like the front page's concerts: from `sm` up the name and
who made it on the left (13 rem) and what it gave this site beside it; on a phone one under the other. The whole row
is the link out (the name's `::after`, which also draws the focus ring round the row); the license links sit above it
as plain text links. No icons (they were decoration), and the `icon` field is gone from `src/credits.ts`. Kept: every
entry, its link (26 open in a new tab), the licenses, the tagline, the Home link (44 px tall) and the disclaimer. The
page is shorter: 3,515 px at 390 px wide, from 4,190.
