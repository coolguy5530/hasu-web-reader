# Trailers (side quest, never merged)

The character viewer's: an ~84 s 16:9 trailer for `characters.html`, made with Remotion. Nothing here is part of the site; renders, captures
and clips live in `~/.cache/hasu-web-reader/trailer161/` (never in git).

- `capture/takes.mjs`: the real UI recorded from the dev server (headless Chrome, CDP screencast), one take per feature.
  `capture/encode.mjs` turns the takes into 30 fps clips in `trailer161/public/clips/` (their marks in `marks.json`),
  `capture/sheet.mjs` makes frame sheets.
- `src/beats.ts`: the beat grid (120 BPM with no track) and the sections' lengths in beats.
- `src/sections/*.tsx`: one file per section; each starts with its telop text (`T`) and times everything in beats.
- `src/clips.ts`: which clip each section uses and the moments in it.

```sh
npm ci                      # in trailer/
npx remotion studio         # preview (public dir = ~/.cache/hasu-web-reader/trailer161/public)
node render.mjs             # trailer161/trailer.mp4 + trailer-preview-360p.mp4
node render.mjs --still 450 # one frame
```

## A music track

Put the file in `~/.cache/hasu-web-reader/trailer161/public/music/`, write a props file, render with it:

```json
{ "music": { "src": "music/track.mp3", "bpm": 124, "offset": 0.42, "volume": 0.9, "fadeOut": 2 } }
```

`offset` is where (s) the first downbeat is in the file; or give `"beats": [0.42, 0.90, ...]` (every beat's time, from
a beat tracker) instead of `bpm`/`offset`. Every cut and telop moves to the track's beats (the length follows: 168 beats).

```sh
node render.mjs --props ~/.cache/hasu-web-reader/trailer161/music.json
```

Remotion draws the frames only; the system ffmpeg encodes and muxes the track (this Mac kills Remotion's bundled
ffmpeg and compositor binaries).

## The gacha trailer (`GachaTrailer`)

A ~77 s sibling for `gacha.html` and the card view (#156), in `src/gacha/` (the same components, beat grid and music
hook). Its captures and renders live in `~/.cache/hasu-web-reader/trailer156/`.

- `capture/gacha-takes.mjs`: the takes, from a dev server of `agents/156-gacha` on port 5298 (see the file's header). It
  seeds the save (`gacha:v1`), pins the pull's draws (`window.__force`, read by a patched `crypto.getRandomValues`),
  hides the beta's feedback tab and records the page's own sound (`sound.webm`). Phone takes are 430 x 932 at 2x.
  Then `TRAILER_NAME=trailer156 node capture/encode.mjs`.
- `src/gacha/beats.ts`: the sections' lengths; `src/gacha/cuts.ts`: every stretch of a take each section shows (the
  sections draw them, `capture/gacha-sound.mjs` lays each one's recorded sound under it); `src/gacha/sections.tsx`: the
  sections and their telops.

```sh
node render.mjs --comp GachaTrailer           # trailer156/trailer.mp4 + -preview-360p (silent, for a music track)
node render.mjs --comp GachaTrailer --sound   # also trailer-sound.mp4 + its preview: the game's own sound under the cuts
node render.mjs --comp GachaTrailer --props ~/.cache/hasu-web-reader/trailer156/music.json   # with a track
```

The track goes in `trailer156/public/music/`; the props file is the same as above (154 beats).
