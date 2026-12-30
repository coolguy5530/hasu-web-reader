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

- **Dials: energy 2, rhythm 2, motion 2.** The clips are the motion (`src/home/clips.tsx`); nothing else moves while idle
  (the Story row that moved on by itself every 6 s went with it on 2026-12-20). The entrance (at most once a day, skippable; the user asked to keep it, 2026-12-17: the game's home wallpaper
  full screen, drifting in with the title rising over it, then settling into the montage's frame) is the one
  page-wide animation, and only under `motion-safe`.
- **The game is the identity.** Only the game's own pictures and colours: member colours
  (`src/live/memberColors.ts`; a member is marked by her badge, `src/components/MemberBadge.tsx`: a circle in her
  colour with her symbol inside, as the karaoke marks its singers, not a bare colour dot; the user, 2026-12-18), live and story art, the home wallpaper; Japanese names first, English beside them. No
  new illustration, no glow, no added gradients (the entrance's scrim, under its title, is the one exception; the
  game's own `action-gradient` on filled controls is the game's, not added).
- **Things sit on the page,** separated by space and `line` dividers, not boxed. A uniform grid only where the items
  are records of one kind (lives, series).
- **Selection** is an outline in `action`, or an underline or fill in the game's `action-gradient` (see Tokens), never
  glow or dimming. Blur only where text sits over moving
  video (the players' controls).
- **Copy** is short and concrete ("Open … at 1:07:10", "Continue reading"); no em dashes in UI text.
- **Touch targets** are at least 44 px; nothing runs off a 320 px screen.
- **A mouse can't swipe** (the user, 2026-12-23). A row that scrolls sideways and can run past its edge on a desktop
  gets paging arrows there (`EdgeArrows` in `src/components/EdgeArrows.tsx`, shown only for a mouse that hovers and
  only on a side with more; `useCarouselPaging` where the arrows sit in a header), or it wraps or opens out as a
  list on wide screens. A hidden scrollbar and a wheel that happens to scroll it don't count. The card page's "Kozue's
  cards" row was the case that set this.

## Tokens (`tailwind.config.js`)

| token | value | use | contrast on `ink` |
|---|---|---|---|
| `ink` | `#0b0e14` | the page (dark: video and 3D sit on it) | |
| `surface` | `#131a26` | menus, dialogs, image placeholders | |
| `line` | `#232c3b` | dividers (decorative only) | 1.4:1 |
| `fg` | `#edf0f5` | text | 16.9:1 |
| `muted` | `#98a2b3` | secondary text | 7.5:1 |
| `action` | `#9db8ff` | links, focus, selection, outlines, text in the accent | 9.9:1 (`ink` on it: 9.9:1; on `surface` 8.9:1) |
| `action-gradient` | `#65defc` → `#938aff`, left to right | filled controls: a chosen or pressed button, a primary button, a progress bar, white text on it | white on it: 1.6:1 at the cyan end, 2.9:1 at the violet end |

`action` is the reader's periwinkle from the start and the one flat accent across the whole site: the front page, the
lists, the reader and both players (the user, 2026-12-17; it was the cyan `#65defc` from 2026-12-16). It isn't the
game's: no UI object in the 5.1.0 APK's `data.unity3d` uses `#9db8ff` (nor the reader's old `#7c9ff5` or `#b8ccff`).
The game's own accent is a gradient: 230 of the 395 `GradientColor`s in its UI (dump.cs TypeDefIndex 24273; 4 colours,
top, bottom, left, right) run left `#65defc` to right `#938aff`, on its positive buttons (`PositiveButton`, `OKBtn`,
`SaveButton`, `ApplyButton`), the chosen toggle or radio (`ImageOn`), selection lines, bar and slider fills, checkmarks
and popup headers, with white text on them (82 of the text objects under those buttons; no outline or shadow
component). Where it uses one flat colour it's `#73a1ff` (titles, "on" labels, title pills). So since 2026-12-18 (the
user, after seeing #250's flat photo studio: "the app had more gradients") every filled control in the players, the
cast editor, the reader and the photo studio is `action-gradient` with white text, as the game draws them; text,
outlines, rings and glows stay `action`. The rest followed the same day (the user's go-ahead): the front page's setlist
ribbon (the current song), the archive list's tab underline, the beta form's Send, and every checkbox and range slider,
drawn by hand as the game's (`.game-check` and `.game-range` in `src/index.css`, `GameRange` in
`src/components/GameRange.tsx`: `accent-color` takes one colour; the game's `Checkmark` and slider `Fill Area/Fill`
carry the same gradient). That includes the reader's checkboxes and sliders, which had a third blue, `#58a6ff`, neither
the site's nor the game's. One exception in the game itself: its rhythm-game volume panel's sliders
(`RhythmGameOptionSlider`) fill `#b094cb`→`#60e4de`; ours all use the one gradient. Not gradient: marks too small to
show one (the speed slider's 2 px ticks, the reader's pulsing loading dot) and the story picker's readable-parts badge
(a status, not a control). White on the cyan end is
1.6:1: the game's choice, kept to match it. Read with UnityPy from `assets/bin/Data/data.unity3d` in the APK
(`docs/game-data.md`): each MonoBehaviour's class from its `m_Script`, a `GradientColor`'s 16 floats raw after the
MonoBehaviour header (no type trees), a text's colour as the Graphic `m_Color` after `m_Material`.
Warnings stay amber (the live viewer's data-note ⚠, performance hints, a failed copy, the reader's lit button while
its subtitles are off: in periwinkle it would read as "on"), the karaoke's unison wipe keeps
its amber (it marks the group singing, against the members' colours). Radii: 6 px controls (`rounded-md`), 8 px images (`rounded-lg`), 12 px dialogs
(`rounded-xl`).

Type: **Poppins** for Latin text everywhere (`font-sans`), the game's own Latin face: its UI's TextMeshPro fonts are
Poppins-Regular/Medium/Light SDF and its uGUI texts Poppins-Regular (the 5.1.0 APK's `ActivityRecord.unity`, read
2026-12-18). Kana and kanji fall through to Noto Sans JP, the game's Japanese face (NotoSansJP-Medium SDF), also
`font-jp`. The user asked for the game's English font across the site on 2026-12-18; it replaced Inter. Both load from
Google Fonts in `index.html` and `live.html` (Poppins 400 and 500; the live viewer's karaoke adds Inter 600, below). Until Poppins arrives, "Poppins Fallback" (Arial sized to Poppins' metrics, `src/index.css`) keeps the reflow small. Poppins is wider than
Inter: in the 2026-12-18 audit (320, 390 and 1280 px; front page, archive list, live viewer, reader and drawer, credits) nothing overflowed or clipped, but at 320 px the reader's Prev / Next / Auto / Voice row needed tighter padding below 375 px to stay on one line.
Weights: Regular (400) and Medium (500) only, as the game's UI (no SemiBold or Bold in its data; even its screen titles,
like the 活動記録 title bar, are Noto Sans JP Medium): emphasis is size and colour, not weight. Since 2026-12-18 every
`font-semibold`, `font-bold` and `font-black` is `font-medium` (107 classes in 22 files; the user chose it from a side-by-side
comparison), the theme offers only `font-normal` and `font-medium` (`tailwind.config.js`, so a heavier class can't come back
and render as a synthesized bold), and `b` / `strong`, furigana (`ruby > rt`) and the subtitles burned into an exported MP4
(`src/live/videoExport.ts`) are 500 too. Google Fonts loads Poppins 400 and 500 and Noto Sans JP 400 and 500 (and 600 in
`live.html`, for the karaoke). What's left above 500, on purpose: the karaoke canvas's 600 (lyrics drawn over the video,
below), the novel text's
600 (Klee One, its own face), and two labels in the system font, not Poppins (the Photo Studio screenshot's caption at 600,
`src/live/screenshot.ts`, and the live viewer's small SVG badge text at 700, `src/live/LiveViewer.tsx`). The novel mode keeps its
Klee One (`src/index.css`).

The live viewer's karaoke keeps **Inter**, at weight 600, for romaji (and draws kana and furigana at 600 in Noto Sans JP),
not the site's Poppins. #260 had moved it to Poppins Black (900), whose counters (a, e, o) close up under the karaoke's
thick outline; before #260 it drew Inter 700 (it asked for 900, but `live.html` loaded Inter only to 700). The user
picked Inter 600 from a comparison of Poppins 900 and Inter 700/600/500 in the viewer on 2026-12-19
([sheet](https://storage.googleapis.com/hasu-archive-docs/docs/media/karaoke-font-sheet-zoom.png)). `live.html`
loads Inter 600 only, and Noto Sans JP 600 for the kana (the site uses 400 and 500). Nothing in the DOM uses Inter 600 or Noto Sans JP 600, so the canvas asks for its mode's face on
its first draw, drops its cached line bitmaps when a web font finishes loading and repaints, paused too, so lines drawn
in the fallback are redrawn; the MP4 export waits for the face (and kana's glyph slices) before its first frame
(`src/live/karaokeCanvas.ts`, `loadKaraokeFonts`).

## Front page (`src/Home.tsx`)

Since 2026-12-22 the sections are tabs (Lives and Story, with links to the gacha and the cards; "Navigation" below): what follows is the one-scroll page they
came from, and what each tab still holds.

Ideas taken from K-STAGE (utau.link/karaoke), not its look: the stage turns into what the list points at (hover or
focus a Fes×LIVE row with a clip), and small true facts are drawn as instruments (the live's setlist as a ribbon with
the moment marked; the members on stage as their badges). Order on a phone: title, the Fes×LIVE montage, Continue
reading, Story (until 2026-12-20, when the tab became the reader's own chapter menu: "The Story tab" below; a carousel of the main story's 44 chapters as the game's monthly cards, each with its term, month and
title in Japanese and English, opening its first part; it starts at the chapter being read; 2026-12-17, replacing a fan of 5
untitled cards the user found gave no context; 2026-12-18, redone as the game's own 活動記録 screen at
the user's request ("more interesting", then "like the original game"). Its layout comes from the 5.1.0 APK's
`ActivityRecord.unity` (`level24` of `data.unity3d`, read with UnityPy and the game's IL2CPP type trees): a year band
with the school years in white Poppins on a line with a diamond under each, three across, the selected one full size and the
others at 85% (the game's ActivityRecordYearCellScroll), triangles a year back and on, and the two special chapters
as a last cell, "Specials"; centred cards, neighbours at 60% (ActivityRecordCellScroll), each under its month in #73a1ff
Poppins on a line with the game's state mark, the parts read out of all (`{0} / {1}`, the game's format) on the centred card,
and the title and synopsis in white Noto Sans JP Medium over a black gradient on the card (English synopsis by Hasu-KO where
there is one). A tap on a side card centres it and the centred one opens, as in the game; "→ NOW" centres the latest chapter
(105期 March) as the game's does (ScrollToLatestSeries; the user chose that over "your chapter", 2026-12-18) and the chapter
being read is marked "Reading" on its card; More adds the Japanese and the parts as the game's part thumbnails. The game's screen is light (#f7f8f8, band
#bccffc, text #73a1ff); a dark copy of its colours still looked out of place, so the row uses the front page's tokens
(`ink` behind it, the band `surface`, lines `line`, the periwinkle `action`, secondary text `muted`; the user, 2026-12-18).
The band's triangles step one year (the user: not to the end), the year follows the row while it scrolls, and a mouse can drag
the row (a drag never opens a card). Tried and dropped on the way:
plain underlined tabs ("boring"), the newcomers' face icons on each term (a term's cast is more than its newcomers), "Chapter"
as the specials' label (our build's segment label, unclear). The row moves on by itself every 6 s like the montage, wrapping
after the last chapter, with a pause button by More and the arrows over the row's edges (in the carousel, not the header: the
user, 2026-12-19); it waits off screen, in a hidden tab, under a mouse, a finger or keyboard focus
and with More open, and starts paused under reduced motion; `src/home/story.tsx`), Members (the character viewer's entry, 2026-12-18; beta-only from 2026-12-21 until the viewer's re-release on 2026-12-25, the
user's pick: the 13 members as the game's select-card sprites, `live/ui/chara/`, the ones the viewer's member picker shows,
grouped by unit in the game's order under each unit's logo (28 px tall, Edel Note's square emblem 44 px so it reads, the
cards' tops kept in line; the 106th term, in no unit, by name), each group in its own box (2026-12-18, the user found the
loose row plain): the game has no unit colour (`UnitsRecord` has none), so a box is drawn in its members' colours, a band
of each along its top and a wash of them left to right fading downwards, each colour over her card. The cards size to
the row (the section is a CSS container: 96 px, narrower where a box of three wouldn't fit), so a whole box shows on a
360 px phone and in the wide layout's 320 px sidebar, where a 336 px box was cut off. Titled "Member 3D viewer" so it
reads as a viewer (the user's ask, 2026-12-18); paged
with `useCarouselPaging` (the arrows a mouse needs; the Story row has its own, over its edges); a card opens `characters.html?who=<her letter>` in her own room from the story (`&room=`,
`HOME_ROOM` in `src/home/members.tsx`, 2026-12-22, the user's ask; Kosuzu has no room in the dump and Izumi's no floor,
so they open as the viewer starts), the heading the viewer as it starts. Her name under the card, with a small chevron, opens a menu of her outfits (2026-12-21, #161: a card that
opens her in a particular outfit; `src/home/memberOutfits.tsx`): a `surface` window under the name (over it where
there's no room below) with the outfits she wore in her 8 latest lives, a series once, as the costume picker's
pictures in two rows of four, without names (most are "Live costume NN", which truncated said nothing), each opening
the viewer on her in it (`?c=<costume code>`), and "All her outfits", which opens it with the Outfit window up
(`?who=<letter>&open=outfit`). A tap outside, Esc or a scroll closes it. Chosen as the least clutter: no extra button
per card (13 of them), the card's own tap unchanged, and the name, already there, reads as a menu with its chevron;
outfits rather than motions, as pictures say which at a glance and the catalog is 100 KB (fetched on the first open)
where the motion list is 450 KB. The name's tap area is 44 px tall on touch screens (`TAP_MIN_44`). DOLLCHESTRA's unit logo is black and vanished on the dark page, so it's the game's white one from its gacha
banners (`image_gacha_unit_logo_102`, the user's ask on 2026-12-18; the game has white ones for 101, 103 and 105 too,
unused: their colour logos read). The sprites'
transparent margin is cropped so the frame lines up with the name under it; `src/home/members.tsx`), the featured With×MEETS (the one whose anniversary is nearest,
with its archive thumbnail, or its clip and line when it's one of the hand-picked four), This week (lives and streams within 3 days of today's date in earlier years, each opening
past the waiting before the show, and the members' birthdays from the game's profiles with their birthday streams;
`src/home/calendar.tsx`, `public/data/home_calendar.json` from `scripts/build_home_calendar.py`), the concerts as a
dated list, the footer. On 2026-12-17, 304 of the year's 366 days have a live or stream within 3 days. On a wide screen the
middle five sit beside the montage and the list. The footer's "The cast in 3D" link went with the Members row (its
heading opens the same page).

**The whole width** (2026-12-22, on the beta, then the site the same day; the user: a desktop used "maybe two-thirds of the screen", letterboxed left and
right). The page and its header had been a 1024 px column (`max-w-5xl`), 53 % of a 1920 px screen. Now they run edge to
edge with 24 px gutters (40 px from 1280 px, `PAGE_X` in `src/Home.tsx`), and each tab takes more columns as the screen
widens instead of growing what it has:

- **Lives**: up to 1279 px the montage over the concerts with the rest beside them (320 px). From 1280 px (`xl`; the
  user picked this from the K-STAGE study, 2026-12-22: a 1440 × 900 laptop showed no setlist) the montage sits beside the
  concerts, 1.25 : 1, held in view (sticky) while the concerts it previews scroll by, with With×MEETS and This week in a
  band of two columns under both; from 1536 px (`2xl`) that band is a third column, 5 : 3 : 2.4 (at least 340 and 320 px
  for the last two). Not one montage across the page: the clips are 960 × 540, and at 1920 px a 1fr montage would be
  about 1 360 px wide; in three columns it's about 790.
  - **Any concert on stage.** Pointing at a concert puts it on the stage: its clip for the 6 that have one (the 8
    moments), its archive picture for the other 14 (the 2023 concerts have none: their name holds the frame; the
    montage stays mounted under it, holding its clip), each with its date, who's in it
    (`characters`), the ribbon and the setlist (`public/data/home_lives.json`, `scripts/build_home_lives.py`: every
    concert's titled song timelines, length and story place, 12 KB). The pointer has 400 ms to cross from the list to
    the stage, so the setlist can be reached.
  - **Under the montage**: a line with the venue and where the concert falls in the story, "After 103期 Episode 7, Part
    2" (story_lives.json's `after`, linking that part in the reader); then, from 1280 px, the montage's **moments**: their
    8 posters in one sideways row, five to a view (about 160 px each at 1920 px; at 8 to a row, 100 px, they were too
    small and unnamed: the user, 2026-12-22, "a bit larger and say what live + song"), each with its song (Japanese) and
    live (two lines: cut to one, the 105期 names read alike) under it, paged by arrows for a mouse; the one on stage
    outlined in `action` and scrolled into view when it is outside the view (the montage moving on, or a concert held
    from the list; not while the pointer or focus is in the row); a tap puts it on stage. While the pointer or focus is
    in them, the montage holds its clip. The setlist was a row of the game's song jackets under the montage for a day;
    with the moments under it, it repeated them (the user, 2026-12-22: "kind of redundant ... consolidate to just the
    thumbnails"), so the stage has the ribbon and the moments, and the jackets stay in the phone's setlist sheet (below).
    The jackets are each performance's `image_music_thumbnail_<JacketId>` (the 5.1.0 masterdata musics.tsv by title,
    and for a title that names no version where the game has several, by the live's own livemusic.tsv name: 105期 竜胆祭
    opens with Dream Believers（105期Ver.）, not the 103期 jacket its plain title matched; 97 of 97 Fes×LIVE songs, 78
    jackets, on 2026-12-22; bucket `live/jacket/`, `scripts/export_song_jackets.py`; a composed join, approved, in
    `docs/data-not-from-the-dump.md`), each with its place in the show, English title and start, opening the viewer at
    that song.
  - **The montage slides** from one moment to the next (2026-12-22, the user: "instead of just instantly switching to
    1/8, 2/8 ... animate sliding"): the frame on screen, drawn into a canvas the moment it's left (the video's own frame,
    or its poster before it has one), slides out while the next clip slides in from the side it comes from (the arrows,
    the moments row by its place, the montage moving on by itself), 500 ms, ease-out; the song and the live's line fade
    in over 350 ms. Under reduced motion it cuts, as before. The montage's own motion, so within the dials.
  - **The concert on stage is marked in the list** (from 1280 px, where the list sits beside the stage): its thumbnail
    outlined in `action` and "On stage" by its date. Not where the montage is above the list and scrolled away, as the
    mark would move down the list by itself.
  - **A phone's setlist sheet**: each concert's row has a setlist button (44 px, `ListMusic`) that opens a sheet from the
    foot of the screen (`src/home/setlistSheet.tsx`): the name, date, who's in it, venue and story place, the archive
    picture, the jackets 4 across, and Watch. Escape, the ✕ or a tap outside closes it; focus stays in it and goes back
    to the button.
  - **Sticking**: with the moments the column can be taller than the window (about 665 px at 1920 px wide, more on a
    short laptop window: a 1536 × 864 laptop's is about 730): it then sticks higher, so more of
    its foot shows, but never so high that the header covers the montage (`stageTop` in `src/Home.tsx`); in a short
    window the moments' row stays below the fold (the montage's arrows do the same).
- **Story**: the reader's chapter menu (`StorySelector` inline) drops its own 1024 px column on the front page (the
  reader's drawer keeps it), its synopsis held to `max-w-4xl` for the line length, the special chapters' cards 4 across
  from 1280 px and 5 from 1536 px; the count and Continue reading share a row from 1024 px (the card 576 px).
- **3D Viewer**: the demo's side column 320 px from 1280 px. From 1536 px the members sit beside the demo (a 688 px
  column, `MembersRow wrapWide`: two unit boxes a row, wrapping, no paging) and the demo's caption and steps go under
  its picture: across the page the demo (960 × 540 too) was 1 470 px wide at 1920 px and pushed the members below the
  fold; beside them it's about 1 100.
- **SEKAI** (the stamp's view; the beta's tab until 2026-12-27): from 1280 px the jackets fill the row at 208 px or more: 6 across at 1920 px (about 225 px each), 3 at
  1280 px, more columns rather than bigger jackets on wider screens (the jackets are 256 px). At 144 px, 9 across at
  1920 px, they were too small to tell apart (the user, 2026-12-22: "only like 6 per row"). The list view 3 columns from
  1536 px.

Kept from before: every link (`?resume=1`, `?menu=1`, `live.html`, `live.html?live=`, `?credits=1`, GitHub, the
Project SEKAI stamp), the entrance's rules (`shouldPlayIntro`), the counts from the data files, the tagline. New: a
note with a reload link when a data file fails to load (the old page stayed blank).

### Navigation (`src/home/HomeNav.tsx`; the beta 2026-12-20, the site 2026-12-22, site-wide 2026-12-25)

On the beta the page grew to eight sections in one scroll, the gacha near the bottom, so the user asked for tabs to find
your way around: **Lives**, **Story**, **3D Viewer** (first "Characters"; renamed 2026-12-20), **Gacha**, and (the user's
ask the same day) **SEKAI**, Project SEKAI's MVs, which no page linked to before. The site has had Lives and Story
since 2026-12-22, with the Gacha and Cards links, the menu and light mode, and 3D Viewer since 2026-12-25 (#464). SEKAI was a beta tab until 2026-12-27; since then it's on the site with no tab,
opened by the footer's stamp (`?tab=sekai`). This week's mini calendar is still beta only (its module is only on the beta
lane, so `src/Home.tsx` looks it up with `import.meta.glob` rather than importing it). On the front page they switch the page in place (the user's
pick over tabs that link straight to the viewers). Since 2026-12-25 (the user's ask: consistent and always accessible across the site like Cleista, with the mobile bar kept to the front page and subpages putting the tabs behind a hamburger drawer so they keep full vertical height) `useSiteNav` mounts the wide top header and `MENU` (`md` and up) on every subpage — `cards.html` / `card/<series>.html`, `gacha.html` / `gacha/<id>.html`, `live.html` (both the archive list and the choreo viewer), `characters.html`, the story reader (`/?story=`), `/?credits=1`, and the beta's `calendar.html` and `collection.html` — hiding only in full screen or Hide UI, with every tab linking straight to its section and the current section lit (`Lives` on `live.html`, `Story` on the reader, `Gacha` on `gacha.html`, `Cards` on `cards.html` / `collection.html`, `3D Viewer` on `characters.html`; `aria-current="page"`). On phones (below `md`) the bottom bar stays on the front page only; on every subpage a hamburger button (`homeOrMenu` / `mobileMenuButton`, replacing `HomeLink` in each page's existing header — and inside Gacha's left banner drawer) opens a slide-out navigation drawer (`MobileNavDrawer`, `z-[60]`) listing every section with the game's tab icons, the current section highlighted, and a Credits link. On wide subpages the header's title links home (`<a>`, keeping each page's own `<h1>`), each page's own sticky bar sits under the header (`HEADER_OUTER_PX`, 57 px) and full-viewport screens (`gacha.html`, `live.html`, `collection.html`, `characters.html`) size to the room left under the header, while `WideHeader` / `PhoneTabBar` sit at `z-[48]` above `GameMenu` (`z-[45]`) and page subheaders (`z-20`–`z-[35]`) and below modals and full-screen overlays (`z-50`+). What
each front-page tab holds: Lives the montage, the featured With×MEETS, This week and the Fes×LIVE list; Story Continue reading and the reader's own chapter
menu ("The Story tab" below); 3D Viewer the viewer's demo (below) and the Members row. SEKAI, a view with no tab since 2026-12-27
(the footer's 「セカイにようこそ～」 stamp opens it, `?tab=sekai`, in place; before that a beta tab): the 170 song MVs the MV player plays (`live.html?mv=<id>`), by id, with a box that finds a
title in English or Japanese (katakana and hiragana alike), from `public/data/pjsk_mv_index.json`
(`scripts/build_pjsk_mv_index.py` over each MV's `mv.json`; the 58 cut-ins play inside their parent MV and aren't listed).
No covers: the bucket has none of the songs' jackets. The game home menu's buttons, the lives' スクールアイドルコネクト
(`launcher_1_0`) and the story's 活動記録 (`launcher_2_0`), are in MENU only (the user, 2026-12-22: not in the page as
well); Lives has a "Full archive" link to the archive list (every live and stream, in 3D or not) beside its Fes×LIVE
heading, which shows even when the list doesn't load. On a phone that link comes after With×MEETS and This week; the
same button is in MENU, in the bar at the foot. (Until then the Lives tab led with the スクールアイドルコネクト picture; the Story tab had 活動記録 until
2026-12-20, when the reader's menu took the tab.) The character
viewer's way in is its demo (below), with a plain button in the game's gradient as the fallback when the demo's data
doesn't load.

**Gacha and Cards are links, not tabs** (the user, 2026-12-22: the Gacha tab, this day's gacha buttons and two links, was
"useless"; and a Cards entry on a wide screen too). Gacha opens the simulator at its This day section
(`gacha.html?today=1`: the gachas of this day in earlier years atop its banner list, with the game's red badge;
docs/gacha.md, "The screen"), Cards the card view (`cards.html`). On a wide screen they follow the tabs in the header in
the tabs' type, outside the tablist on the front page (and inside the shared nav with the other sections on subpages, lit with the same `#7cb5fd` foot and gradient icon on their own pages); an old `?tab=gacha` link goes to the gacha page (`location.replace` in
`src/main.tsx`, before the front page's code loads).

**Where the tabs are** (the user's design, 2026-12-20: "header tabs go in the top header of the page, not as a row on the
main body. On mobile the tabs should be on the bottom, sort of like Instagram, flush with the bottom. Don't use liquid
glass. The middle tab button should be the game's MENU button"). A first version put them in a row under the title, in the
page's body; it went. Which layout shows is Tailwind's `md` (768 px), read with `matchMedia` so only one set of tabs is in
the page (one set of ids for the panel's `aria-labelledby`):

- **Phone** (below `md`, front page only): a bar fixed flush with the screen's foot, 56 px plus the home indicator's safe area (the game's
  footer is 160 of its 1080 units: 58 px on a 390 px phone), `ink` with the page's `line` along its top, no blur or
  translucency. Seven slots (2026-12-28, the user: Downloads had pushed MENU off centre): Lives · Story · 3D Viewer · MENU ·
  Gacha · Cards · Downloads, MENU in the middle with three either side; Downloads is there in every browser (outside the
  installed app its tab says how to install it). The slots are 0.9 / 0.9 / 1.2 / 1 / 0.9 / 0.9 / 1.2 wide, mirrored, so
  DOWNLOADS (58 px) and 3D VIEWER (47 px) fit from a 340 px screen; on the beta, School Idol Stage takes the 3D Viewer's
  slot. Each tab is a 25 × 20 line icon over a 9 px Poppins label, the
  chosen one in the game's #65defc → #938aff gradient, the others the same icon as a CSS mask over `muted` (the game's
  `_gray` twins are #9cacb4). Gacha and Cards are links, outside the tablist as MENU is; Cards took SEKAI's slot (the user, 2026-12-21: "remove project sekai from the bottom tabs on mobile, and replace with
  the card collection"). SEKAI has no slot (nor a tab anywhere): `?tab=sekai` still opens it on a phone, with no tab lit; the
  menu's Collection tile opens the 3D Viewer too. The front page keeps 56 px + the safe area + 40 px clear at its foot so nothing ends under
  the bar, and `scroll-padding-bottom` keeps keyboard focus above it. Subpages replace `HomeLink` on phones with a hamburger button that opens `MobileNavDrawer` (2026-12-25) so they keep their full vertical height without losing access to any section. The beta's feedback tab sits on the left edge at
  62 % of the height and clears the bar; dragged to its lowest (92 %) on a short phone it can reach it. The montage's
  controls are inside its frame and scroll with it.
- **Wide** (`md` and up): the page's top header, 56 px, `ink` with a `line` foot, sticking to the top as the page scrolls:
  the title on the left (`<h1>` on the front page, link home on subpages), the sections as 14 px text tabs (three on the site, four on the beta) and then the Gacha and Cards links (the chosen one in `fg` over a 2 px foot in the game's tab
  blue, `ui_common_tab_base_on` #7cb5fd; the others `muted`), and MENU at its right. The tagline stays in the page under it on the front page's Lives tab only (the
  other tabs need the room, the user 2026-12-28; on a phone the title row stays on every tab).
  From 1024 px each tab and link has the phone bar's icon before its label (the user, 2026-12-22: "use an icon too like
  we do for the mobile version"), 22 × 18 px: the chosen tab's in the game's gradient, the others' shape in `muted`
  (`TabIcon`, `HEADER_ICON`). Not at 768 px, where the text alone only just fits.
  At 768 px they fit: the beta's four tabs and two links only with the header's gaps at 20 px below `lg` (32 px from
  there; measured 2026-12-22, MENU's right edge at 744 px). The header spans the screen with the page's gutters (the
  title at the left edge, MENU at the right; "The whole width" above).

The tab icons are the game's own line icons (the game has none for these sections, so they're its nearest in the style of
its ARCHIVES screen's `ui_idolmeet_tab_icon_*`): the With×STATION tab's video camera (lives), the home menu's collection
notebook (story), the collection screen's school-idol star (characters) and card list (Cards; Gacha's until
2026-12-21), the gacha screen's card ticket for Gacha (the game has no gacha line icon; the user's pick, 2026-12-21), and the MUSIC VIDEO tab's note (SEKAI), cut from their
labels by `scripts/export_home_tabs_ui.py`. The open tab is in the address
(`?tab=lives|story|characters|sekai`, replaced, not pushed, so Back leaves the page); without it, Lives, for everyone
(the user, 2026-12-20: not Story for someone part-way through a part). The arrow keys, Home and End move between tabs
(WAI-ARIA tabs, automatic activation); MENU is outside the tablist (it isn't a tab). A tab picked once the page has
scrolled past the panel's top goes back up to it (the stamp opening SEKAI too). The SEKAI panel's accessible name is "Project SEKAI MVs"; the 3D Viewer tab
keeps the id `characters` (`?tab=characters`, and its icon's file name), so links from before the rename work.

**MENU** is the game's footer button (HeadFootCanvas/SafeArea/Footer's `ui_footer_menubtn`, in the client's built-in
`data.unity3d`; prefab dump `.inspect-tmp/home-menu/prefabs.txt`): two `ui_footer_menubtn_line` sprites (100×6 units, the
game's blue gradient, which reads on the dark bar as it is) 12 units up and 15 down, drawn at 0.4 px a unit (40 px across,
beside the 28 px tab icons). Opening and closing play the game's FooterMenuBtn_In / _Out clips (1/3 s at 60 fps; the
lines meet and turn ±45° into a cross and back; the clips' cubic segments are in the component, decoded on the
`home-game-menu` branch, draft PR #95). It has `aria-expanded` and `aria-controls` (the menu); with reduced motion the
lines switch without moving.

**The menu** is the game's HomeMenu window, from the same prefab, the same on both layouts but for where it opens:

- **What's in it.** The game's window (HomeMenuPanel, 964 × 1590 units) holds, from the top: スクールアイドルコネクト
  (`launcher_1_0`, the button 882 × 218, its top 42 under the window's), 活動記録 (`launcher_2_0`, 60 under it), the gacha
  button (57 under that), the rhythm game's widget (stamina, School Idol Stage and Show; 63 under the gacha button) and,
  60 under the widget, the Icons grid (962 × 436 on the window's foot). The site keeps all but the widget (the rhythm game
  isn't archived), the grid 60 under the gacha button (1,309 units tall; without the gacha box, 60 under 活動記録). The
  beta keeps the widget's two halves (2026-12-27, #708): School Idol Stage (`launcher_4_0`, 441 × 218, the widget's left
  half) opens `stage.html`, and School Idol Show (`launcher_5_0`, the right half) is greyed with the grid's "Not archived"
  band, low beside its notch so its logo shows. They're the pictures `LauncherBannerImage.ImagePath` gives when no
  `launcherbanners.tsv` row runs; the one dated Stage picture (`launcher_4001`, 2024-01-24–29 and 2024-02-20–03-04) is
  left out. The stamina gauge and the widget's white 70 % plate are left out too. In English, Stage's caption sits under
  its picture (the user: not over it), and the grid moves down 46 units for it:
  スクールアイドルコネクト opens the archive list (`live.html`, both kinds); 活動記録 the reader's chapter menu (`?menu=1`);
  the gacha button shows the picture the game showed at this moment in the latest earlier year (`launchersOnThisDay` in
  `src/gacha/onThisDay.ts`, the gacha page's This day rule: the running launcher rows' highest Id) and opens that gacha in the simulator
  (`gacha/<id>.html`); its data and picture load when MENU is first pointed at, focused or opened (not on every page
  load), the box joining once the picture has decoded (a moment after the window opens on a slow link), and without them
  the slot goes and the window closes up; a failed data fetch is tried again next time. A box that leaves the page leaves the
  menu as it is while the next page loads (a closing tween there only started before the page changed, which looked broken:
  the user, 2026-12-20); a page restored from the back-forward cache (`pageshow`, `persisted`) has the menu shut at once,
  no tween, and the page's scroll freed, so Back never returns to a stuck menu. Crossing 768 px with the menu open only moves
  the window (no second opening tween or refocus); the grid's Collection tile switches the page to the 3D Viewer tab in place. The launcher pictures are 978 × 314 with 48 px of glow each side,
  the gacha's 942 × 278 with 30, centred on their 882 × 218 buttons. Pressed, a box dims to 78 % in 0.1 s and hovered to
  96 % (ButtonCommon's pressed #c8c8c8 and highlighted #f5f5f5).
- **スクールアイドルコネクト's badges**: `ui_homemenu_batch_feslive` (280 × 48) and `ui_homemenu_batch_withmeets` (330 × 48),
  "本日配信", at the button's top right, 29 units over its top edge (TodayBadge's position, pivot top right). The game shows
  one at a time (SchoolConnectBadgeChanger, on a day with a show); the archive list has both kinds, so both show, the
  With×MEETS one at the game's place and the Fes×LIVE one 16 units to its left (the gap is ours).
- **The gacha box's badge**, "On this day in <year>" (the year of the picture shown; the user's ask, 2026-12-20). The game
  has no such badge and its badges are pictures with their text drawn in, so it's HTML matched to
  `ui_homemenu_batch_feslive`: a 48-unit pill with round ends (the sprite's are a 24-unit radius), its left-to-right
  gradient #ff7433 → #fe5055 (sampled along the sprite's rows: (253,113,54) at x 24, (255,100,69) at 140, (254,83,82) at
  256, linear), white Poppins Medium (the game's Latin face) at 30 units, which gives the sprite's 21-unit Latin cap height
  ("Fes×LIVE", rows 14 to 34), 18 units each side as the sprite's text sits, and the same place on its box (29 over the top
  edge, at the right). `.inspect-tmp/home-nav/grid/badges-side-by-side.png` sets it beside the two.
- **The Icons grid** (the user, 2026-12-20: "the Collection button seems really out of place on its own. What normally
  goes next to it in game? Add those buttons but disable clicking on the ones whose features we don't have"). The prefab's
  HomeMenuCommonIcons, eight 168 × 168 tiles centred 84 and 312 units under the grid's top at x −357, −119, 119 and 357:
  Mission, PresentBox, Shop, Collection; Circle, Announce, Friend, SubMenu. A tile is a white ProceduralImage with corners
  of 40 (UniformModifier) over a 150 × 150 shadow, black at 11.76 % with its edge falling off over 50 (a CSS box-shadow
  here; it hardly shows on the dark window), and its icon at the sprite's own size, nudged as the prefab places it
  (Mission +1.5, Shop +4.5, Collection +2, Circle (+1, +5), Announce (+0.5, −2.5), Friend (+0.5, +0.5)). The icons have
  their names drawn in under them (ミッション, プレゼント, ショップ, コレクション, サークル, お知らせ, フレンド). SubMenu holds
  four 59 × 59 white mini tiles (corners 15, each over a 3.92 % black shadow) at ±34.5 with the 72 × 72 item, sound
  setting, setting and other icons; its own base is white at 60 % in the game (shadow 20 %), which over this window's
  `surface` would be grey (about #a1a3a8) and then greyer than its neighbours under the disabled overlay, so it's solid
  white like the others. Collection is the one the site has: a link to the card view, named "コレクション: every card" (on the
  beta, to the 3D Viewer tab, "コレクション: the 3D viewer"), pressed and hovered as the boxes. The other seven are drawn as the game drew a button it hadn't opened yet
  (ButtonStatusUnreleased): black at 40 % over the tile with a 168 × 70 band of #5e6c75 across its middle and a white
  Noto Sans JP Medium 26 label on two lines. The game's label says 近日オープン予定 ("opening soon"); the game has closed,
  so the band says "Not archived". They aren't links: `role="button"` with `aria-disabled`, out of the tab order, no hover
  or press change, the default cursor; each is named, e.g. "ミッション (missions): not archived". The grid is a list.
- **The window** is the page's own panel (`surface`, a `line` edge, a soft shadow) at the content sprite's 60-unit corners:
  the game's (`ui_homemenu_contentwindow_kado60`) is white at 30 % over its bright 3D home; white on the dark page didn't
  blend in (the user: "blend in with dark mode", 2026-12-20). Behind it HomeMenuBG, the game's black at 14.9 % made 60 %
  here so the window stands off the dark page; a tap on it closes the menu (OnClickHomemenuBg), as do Escape, MENU and
  picking a tab.
- **Units.** On a phone, the game's canvas across the screen (1080 units, 540 px at most); the game draws the whole menu at
  95 % about the screen's centre, which lifts the window off the bar by 48 units, its bottom on the bar as the game's sits
  on its footer (`_panelHeight` 160 = the footer). On a wide screen, a 390 px phone's units (0.36 px: the window 347 px
  across), its right edge on the header's content edge, 12 px under the header. Both shrink to fit a short screen (a
  phone on its side: 844 × 390 uses the wide layout and the window fits in 310 px).
- **Motion.** Opening (HomeMenu.PlayOpenAnimation, 0x4B2AAF4): the window starts out of sight by its own height at scale
  (0.2, 0.8) and 10 % opacity and moves into place in 0.3 s (OutQuart; its opacity in 0.2 s), the dimming fading in over
  0.3 s (OutCirc). Closing (PlayCloseAnimation, 0x4B2ADD4): 0.3 s InCubic, fading, narrowing to 40 % and going out of sight.
  A close started mid-opening starts where the window is (DOTween's tweens start from the current value). On a phone it
  rises from below the bar, which is drawn over it, growing from its bottom centre (the game's pivot); on a wide screen the
  same tween runs upside down, dropping from under the header and growing from its top right, under MENU. DOTween's eases
  are sampled into CSS `linear()`. Reduced motion: no tween.
- **Focus.** Opening moves focus to the first box; Escape, a tap outside or a box that switches the tab put it back on MENU.
  The menu is portalled to the end of the page, so Tab past its last box (or Shift+Tab before its first) goes back to MENU,
  and from there on into the page, which closes the menu. Not `aria-modal`: MENU stays outside it and reachable. The page
  doesn't scroll while it's open.

**The Story tab** is the reader's own chapter menu (on the beta from 2026-12-20, the user: "the story tab alone looks
really ugly; design it wider like the story reader's menu itself, with Continue at the top above it"; on the site from
2026-12-22, with the reader's story timeline, the Fes×LIVEs among the chapters, released with it; until then the site's
was the 440 px 活動記録 carousel with the 活動記録 button beside it): a count line ("398 parts, 102期–105期, voiced and in 3D, with the
Fes×LIVEs where they happened"), Continue reading (the part left mid-way: its thumbnail, the chapter, the part and line;
`?resume=1`), then the reader's chapter menu itself, `StorySelector`'s inline variant, the width of the page's column
(edge to edge on a phone): its 活動記録 header with the segments, the years, the monthly cards with the Fes×LIVEs among
them, the chosen chapter's synopsis and its parts on their line. One component, so the two stay one design. The synopsis
shows in one language (the user, 2026-12-28: both read as clutter): the UI language's here, the reader's subtitle
languages in its drawer (where "both" keeps both); English falls back to the Japanese where Hasu-KO has none. Each part is a
link to the reader (`?story=<slug>`, with `&resume=1` for a part left mid-way so the reader finds its saved line by its
text, as Continue reading's `?resume=1` does). The tab loads `story_index.json` once and hands it to the menu (one
request, and one note if it fails). The 440 px
活動記録 carousel (the game's phone screen, `src/home/story.tsx`, 2026-12-18) and the 活動記録 launcher button went, and so
did the game's title bar `ui_common_title_bg` above it: with the menu's own 活動記録 header under it, it said the same
thing twice. The menu keeps the reader's colours in the page's light mode too (it's wrapped in `data-theme="dark"`): the
user's rule that the picker keeps its look (below), and a light copy would have been a third look of the same screen.
Continue reading is the page's own (`surface`, `action` label, `light:` variants). Only the open
tab's panel is mounted, so the montage's videos and the members' cards load when their tab opens. The entrance plays onto
Lives only (its wallpaper settles into the montage).

### Light mode (`src/home/theme.ts`; the beta 2026-12-20, the site 2026-12-22)

The front page can be light, in the game's own light UI (its screens are white and pale grey; the dark page is ours).
A sun / moon button switches it (44 px, `aria-pressed`, named "Light mode"): in the wide header just before MENU, and on a
phone at the right of the title (the bar at the foot has no slot for it); the choice is kept in
`localStorage` (`home:theme`) and dark stays the default. It's the front page only: `data-theme="light"` goes on the
front page's `<html>`, set by an inline script in `index.html` before the first paint (so there's no dark flash; the
same reader-link test as `src/main.tsx`, and not on `?credits=1`; the reader parameters, the storage key and the bar
colours live once, in `src/frontPage.ts`, which `main.tsx` and `theme.ts` import and `vite.config.ts` writes into that
script), and the toggle sets it in place. The colour tokens
are CSS variables (`src/index.css`, rgb channels so `bg-ink/90` works) whose defaults are the dark values above, byte
for byte, and which `[data-theme="light"]` overrides; `live.html`, the reader, the character viewer, gacha, cards and the
calendar never get the attribute. A `light:` variant (`tailwind.config.js`) covers what the tokens can't; it's written
`:where([data-theme="light"]) &:not(:where([data-theme="dark"], [data-theme="dark"] *))`, so it adds no specificity (it
beats the plain utility it overrides but not `hover:` or `focus:`) and doesn't reach into a `data-theme="dark"` island.
Selected text is the game's accent at 30 % under `#323232` (the body's amber selection is about 1.1:1 on light).

| token | dark | light | the light value in the game (5.1.0 APK prefabs, `.inspect-tmp/game-buttons/notes.md`) | contrast on light `ink` |
|---|---|---|---|---|
| `ink` | `#0b0e14` | `#f7f8f8` | inset panels; the 活動記録 screen's `ImgBack` | |
| `surface` | `#131a26` | `#ffffff` | popup cards; the tab bar (`ui_common_tab_base_on/off` are white) | |
| `line` | `#232c3b` | `#e7e9ea` | lines; the tab bar's foot and separators (`ui_common_tab_base_off`, `ui_common_tab_line_gray`) | 1.2:1 (decorative) |
| `fg` | `#edf0f5` | `#323232` | the chip labels (`GiftSortFilterPopup`, member chips) | 12.1:1 |
| `muted` | `#98a2b3` | `#5e6c75` | body text and labels (2,500 text objects, the game's most used) | 5.1:1 |
| `action` | `#9db8ff` | `#73a1ff` | the flat accent (titles, "on" labels, the 活動記録 months) | 2.4:1, not for text |

Adjusted for contrast (WCAG AA, 4.5:1 for text): the game's slate `#9cacb4` (2.2:1) and inactive-tab `#d3d4d4` aren't
used for text, so secondary text is the game's body colour `#5e6c75`, and primary text one step darker, the game's
`#323232`, to keep two levels. No common blue among the game's text colours passes on white (`#73a1ff` 2.5:1 in 295 texts, `#0084ff` 3.7:1 in 2;
tallied over the 11,159 `Text` and TextMeshPro objects of its `data.unity3d`, `.inspect-tmp/home-light/tools/text_colours.py`), so in light mode text that's `action` in the dark look takes
`fg` (`light:text-fg`: Continue reading's label) or `muted` (the beta tab); `action` stays for
marks, outlines and fills. The navigation (`src/home/HomeNav.tsx`) is the game's white: the wide header and the phone's
bar are `surface` (#ffffff) on a `line` (#e7e9ea) edge, the header's chosen tab keeps its `#7cb5fd` foot, the bar's
unchosen icons are the `_gray` twins' `#9cacb4`, and its labels are `muted`, and `fg` on the chosen tab, not the game's
`#9cacb4` / gradient (2.3:1 and under); the chosen icon keeps the game's gradient and MENU its own gradient lines. The
bar has no foot under the chosen tab, in either mode: the game's footer doesn't draw one. The home menu is the game's
own again: the window white with its sprite `ui_homemenu_contentwindow_kado60` 9-sliced 80, 13 units past the panel
each way for its soft shadow, over the game's backdrop, black at 14.9 % (the dark page keeps its `surface` panel on
black at 60 %, the user's "blend in with dark mode"). On the white window the icon grid's white tiles stand off it by the
game's own ButtonShadow (black at 11.76 %, as in dark), and SubMenu's tile is the game's again: its base white at 60 %
over a 20 % shadow (`HomeMenuPanel/Icons/SubMenu` in `resources.assets`; dark keeps it solid). The "Not archived"
overlay and band and the gacha box's "On this day" pill read on white as they are. On the site the Story tab's carousel is the game's 活動記録 screen again: the page's #f7f8f8, the band #bccffc with its white
line and diamonds, the month lines #73a1fc, the cards' shadow black at 6 %, the years and months `fg` (the game's white and
#73a1ff are 1.5:1 and 2.4:1 there), "Reading" the game's slate #5d6c75 with white text (`src/home/story.tsx`). The beta's
chapter menu stays dark (the reader's own; "The Story tab" above). Image placeholders (a live without a thumbnail) are `line`, not `surface`: white vanished on the pale page. On the beta, the Members row's boxes are white with a `line` ring, fading to white rather than black,
and DOLLCHESTRA has its own unit logo again (the white gacha one vanished on white). Kept as the game has them, below 3:1:
the focus outline and the state marks in `#73a1ff` (2.4:1), the filled controls' white on the gradient. The pictures
(home-menu buttons, gacha launchers with their glow, unit logos, the SEKAI stamp) and the montage's video controls are
unchanged; the entrance stays dark, its curtain until the wallpaper arrives and its scrim under the white title
(`data-theme="dark"` on it brings the dark tokens back). The sun / moon and MENU are one group at the wide header's right,
so five tabs still fit at 768 px.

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
  the first place the game's gradient came back (its `GAME_GRADIENT` is the `action-gradient` token).
- No blur behind the panel (it's opaque) and no eyebrow line (the tabs already name Fes×LIVE and With×MEETS).

Kept: every filter (live type, AFTER only with With×MEETS, the three data rows, each member), the tabs' counts, the
saved filter, order and language, Esc closing the popup and then the list, focus kept inside and handed back to the
opener, the live on screen scrolled into view and closing the list when tapped, the lazy cells. New: Try again when
the list fails to load; Clear the filter when a filter leaves nothing. Dropped: the sort button's long tooltip about
the game's other sort (With Stars, each player's own).

## Story picker and the reader (`src/components/StorySelector.tsx`, `src/App.tsx`)

The story picker (the reader's 活動記録 drawer, and since 2026-12-20 the same panel inline on the front page's Story tab) and the reader's own chrome keep their look: the periwinkle accent
(now the one `action` shade; see below), the fonts, the pills. A redo in the site's tokens (#179's first version, 2026-12-16) was
rejected: the old styling is closer to the game's own assets, colour and font. So the reader got fixes only
(`src/components/readerFocus.ts`), shown to the user before anything visible changed; the one change of colour since
is the accent, made a single shade at the user's word (the end of this section):

- A keyboard focus ring (`action`) on the drawer's segments, years, cards and parts (inside the cards and parts, which
  sit in scrolling rows that would clip it), the header's buttons, the search pill, the drawer's two links and the
  Bookmarks and Credits dialogs' close buttons.
- 44 px tap areas on touch screens without changing what's drawn: an `::after` round the 36 px header buttons (the
  areas of neighbours meet in the 8 px gap between them; below 375 px the gap is 6 px and they overlap by 4), padding
  with a matching negative margin on the drawer's links, a bigger `::after` on the 24 px close buttons.
- The search pill (search and speaker filter) is only in a desktop's header (`lg`, 1024 px and up). On phones a
  magnifier opened it across the header row (2026-12-17) until Download joined the header (#694) and the row no
  longer fit: the user had the magnifier removed on 2026-12-28 as the least useful button; on a phone on its side
  the pill had been squeezed to its speaker picker.
- The header row fits a 320 px screen with Download and a bookmark count (below 375 px: 6 px gaps, 8 px padding, the
  language pill without its ▾), and the page clips sideways (`overflow-x: clip`). A row wider than the screen made
  iOS widen the page, and the reader's CSS full screen (`fixed`, `w-screen`, `mx-auto`) then sat centred in the wider
  page, shrunk, with the page showing down both sides (Chrome on an iPhone, 2026-12-28). It's now the fixed box itself
  (`inset-0`, no `w-screen` / `h-dvh`), so a wider page can't leave it short. The transcript's "Showing N of M lines"
  clears the filter, for a window narrowed below `lg` after a search.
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
- Since 2026-12-27 the buttons on the right (camera to full screen) fold behind a menu button at the top right, as
  Project SEKAI's story menu (the user's ask): a ‹ that unfurls them leftwards from under it, turning to ›, and furls
  them back on a second tap (`#stageMenuButtons`, `index.css` `.stage-furl`: the row slides its width while its clip
  shrinks by the same, so it shows only past the menu button's edge; 280 ms, none with reduced motion). It starts
  closed on every load. On a stage 720 px or wider the folded row keeps its place in the layout, so nothing moves when
  it opens and the loading pill stays clear of it; on a narrower one it opens over the picture, as with the menu button
  the row is seven and overran a 320 px phone's stage (it may cover the cast button there while open). Closed, the row
  is `inert` and its room takes no taps; B, C and M still work, and the sliders under the picture still open the
  settings. A tap on the menu button with the settings popover open closes both.
- The stage's cog opens the settings over the picture, in and out of full screen, as Cleista's does
  (`#stageSettingsPanel`, `setStageSettingsOpen` in its `reader/index.js`, fetched 2026-12-17): under the buttons on
  the right, a title and ✕ over a body that scrolls, closed by a tap outside or Esc (taken first, so the CSS full
  screen stays), the focus back on the cog. A tap on the stage only closes it, as YouTube's settings sheet; a drag (the
  free camera) leaves it open. Its languages and translation rows show only in full screen, as Cleista's
  `stage-settings-fs-only`; the cog and the sliders never have both panels open. Until #195 the cog opened the panel under the progress bar outside full screen,
  below the picture; that panel is now only the sliders button's. On phones the popover starts with Mute.

The front page, the archive list and the credits page use the tokens above. The reader keeps its own surfaces, pills
and fonts, but its accent is `action` throughout: it had two periwinkles, `#9db8ff` for text and outlines and a deeper
`#7c9ff5` for filled buttons (Next, a bookmarked line, Autoplay on, the open menu), plus a `#b8ccff` tint; the user had
them made one, `#9db8ff`, on 2026-12-17. Since 2026-12-18 its filled ones (Next, the lit buttons over the picture,
the picker's chosen segment and year, the part being read, the progress bars) are the game's `action-gradient` with
white text instead (see Tokens). Its glows take their colour from the token too
(`shadow-[0_0_16px_var(--tw-shadow-color)] shadow-action/45`), so a change to `action` reaches them.

## The players (`src/live/LiveViewer.tsx` and its dialogs, the reader's stage)

They keep their YouTube-style controls and look (the user, 2026-12-17: fixes only), with one change of colour: the
live viewer's accent was amber (the chosen speed, camera and member, the current song, progress, spinners,
checkboxes and sliders, the export, screenshot and share buttons) and its Mirror sky blue; both are `action` now
(filled buttons and bars the game's `action-gradient` with white text since 2026-12-18, see Tokens), and so are the
cast editor's and the story's cast strip's (the chosen card, the
"wearing" badge, a changed costume). The Project SEKAI chip and swatch keep their sky gradient (the game's identity,
as the member chips keep their member colours), and the "not her usual hairstyle" badge is neutral dark so it isn't
taken for the periwinkle "wearing" badge beside it. The photo studio's accent (its title, the pressed Before button,
the lens slider, the crop frame, Save PNG and Save sheet, a hovered expression) was amber too and is `action` since
2026-12-18, done on `main` rather than waiting for #172 (the character viewer, which reworks the studio and is parked
on the beta lane); it has no warnings, so no amber is left in it.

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

## Calendar (`calendar.html`, `src/calendar/`)

Built 2026-12-19 for #156 ("a calendar view with gachas and With×MEETS"), in the beta while the gacha simulator is
(front page link and week strip in This week behind `__BETA__`; the gacha page's banner panel links its opening day). A month at
a time: the gacha banners, Fes×LIVE and With×MEETS, the members' birthdays. The user's choices (2026-12-19): weeks
start on Sunday; standard banners and the ones that never closed (Welcome, the UR card-pack tickets, PARTY! for You,
the last three DREAM INTERLUDE) stay out of the grid, listed on one "Always on" line, unless the filter asks for them;
the school years are the game's own (`generations.tsv`: 104期 from 2024-04-13 21:00 JST, 105期 from 2025-04-10 21:00
JST; the table has no 106期, so April–June 2026 carry no 期); lives not in the viewer are greyed and aren't links, with
the archive list's status label; a month view first (a week view and a whole-期 overview later).

- **Japan's days in every browser.** `src/calendar/model.ts` works in Japan day numbers (`floor((time + 9 h) / day)`)
  and Date's UTC methods only. A banner covers the Japan day it opened to the day it closed (closes are 11:59:59 or
  20:59:59 JST, during that day); a never-closed one runs to the end of service, 2026-06-30 12:00 JST, as announced
  (the masterdata has 2035 placeholders). A live is on the day of the archive's room-open time (`liveStart`, about
  9 minutes before a With×MEETS aired), and shows that time. Checked with CDP time-zone overrides (Los Angeles, Tokyo,
  Kiritimati): the same labels; `scripts/smoke.mjs` checks December 2025 on Los Angeles time.
- **Birthdays** come from the game's member profiles (`home_calendar.json`) and show every year from the day the member
  was in the game: `characters.tsv`'s `ShowSeasonFanLvStartTime` (Rurino 2023-07-26, Megumi 2023-08-25, the 104th
  2024-04-13, the 105th 2025-04-10 JST; `gacha_calendar.json` `joined`), so December 2023 has no Izumi. They go on after
  a member graduated: Kozue's, Tsuzuri's and Megumi's birthday banners ran in 105期 too.
- **Rows for banners.** Lanes are packed for the month (by the day a banner shows from, longer first) and then laid
  out per week in that order, banners carried over from the week before first, each in the lowest free row. Packing
  for the month alone left rows empty: on 10 December 2025 three autumn banners had their last day as seven others
  opened, so the seven took lanes 3–9 and kept them for weeks with "+7" under empty rows. A bar's ends are rounded only
  where the banner really opens or closes. Phones draw three rows of 5 px bars (not tap targets: days are), from md up
  four rows of the banner's own art at 22 px and its name, each a link, with a popover (art, title, dates) and the
  banner outlined across weeks on hover; "+N" / "+N more" counts the rest. The selected day's banners turn `action`.
- **The day.** On a phone the month follows the grid as a list, day by day (birthdays, lives with 112 px thumbnails
  and "With×MEETS · 20:20", banners opening with their art up to 360 px and "10 Dec 12:00 – 20 Feb 11:59", "Last day"
  lines, the day a 期 began); tapping a day scrolls to it in the list with "Running that day (N)". From lg the grid
  sits beside a sticky 340 px panel, the selected day or the month's list.
- **The address.** `?d=2025-12` (a month) or `?d=2025-12-20` (a day), and the filters: `kind=` and `lt=` as the gacha
  list's, `m=` any of these members (in the live, featured on the banner, her birthday; the gacha list's `m=` wants
  each one featured), `show=` (g gacha, a always-on banners in the grid, f Fes×LIVE, w With×MEETS, b birthdays, l lives
  not in the viewer; absent = all but `a`). A month change replaces the history entry; opening a day adds one, so Back
  closes it. No `?d=`: "today" is this month and day in the latest year the calendar has it (19 December 2026 opens
  December 2025).
- **Moving around.** ‹ › (and ← → on a desktop), Today, and the month title, which opens the months by 期, April
  first (a month goes to the 期 holding most of it: April 2024 is 104期's); months with no banner or live are off.
  The grid is a `role="grid"` of day buttons (arrows, Home / End, Page Up / Down), each labelled like "20 December
  2025: 1 With×MEETS, 7 banners, Megumi’s birthday". A horizontal swipe changes month. Filters are the archive list's
  game popup. Cells are 45 px at 320 px (the grid runs edge to edge below `sm`), 123 px at 1280.
- **Downloads.** `public/data/gacha_calendar.json` (`scripts/build_gacha_catalog.py` `write_calendar`: dates, kinds,
  members, the 期 table; 64 KB, 5.5 KB gzipped), `live_index.json` and `home_calendar.json` as the front page has
  them, the calendar's code (~30 KB gzipped past the site's shared chunk). December 2025 on a 390 px phone at 9 Mbps /
  150 ms: 10 live thumbnails (290 KB) and 8 banner pictures (71 KB) on the first screen, the rest lazily.
- **On the front page** (2026-12-21, the user's ask: a mini calendar in This week rather than only a link; they picked
  a week strip over a mini month): `src/calendar/WeekStrip.tsx` under the This week heading, beta only as the page is.
  Seven days with today in the middle, in the latest year the game ran it (the same ±3 days the list under it
  gathers from every year, which says each one's year), with the default filter: the date and birthdays, each day's
  lives as a thumbnail two days wide (a day's column, 50 px on a 390 px phone, was too small to read a With×MEETS
  thumbnail, the user said), from its day on or up to it from the day before, whichever placement needs the fewest
  rows (`placeTiles`, every way tried), with its date (and a count past one) on its day's side; a tap on either half
  opens its day. Greyed when not in the viewer. Banners: the ones on all seven days share one
  bar of their pictures (up to 60 px each, in one row, a birthday banner with the member's badge); only those opening or closing in the week get a bar of their
  own (art and name, three rows then "+N"; a one-day bar the picture only). Before that (the same day) every banner had
  a 22 px bar with its name, four rows and "+N": December 2025 needed eight. ‹ › or a swipe step a week; each
  day is a link to `calendar.html?d=` that day, labelled as the grid's buttons are. Lanes are packed for the seven days
  (`packDays`, the month's `packLanes` over any run of days) and the days' contents come from the calendar page's own
  `collectDays` (`src/calendar/days.ts`). On the beta This week waits for the strip's data, so the strip doesn't push a
  list already drawn down. Days after the game closed (around 30 June 2026) are faded and not links. It adds `gacha_calendar.json` (5.5 KB gzipped) to the
  Lives tab's downloads, plus the week's banner pictures.
