# Character viewer trailer (side quest, never merged)

An ~84 s 16:9 trailer for `characters.html`, made with Remotion. Nothing here is part of the site; renders, captures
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
