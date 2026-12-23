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

A ~2 min (113 s) sibling for `gacha.html` and the card view (#156), in `src/gacha/` (the same components, beat grid and music
hook). Its captures and renders live in `~/.cache/hasu-web-reader/trailer156/`.

- `capture/gacha-takes.mjs`: the takes, from a dev server of `agents/156-gacha` on port 5298 (see the file's header). It
  seeds the save (`gacha:v1`), pins the pull's card draws (`window.__force`, read by a patched `crypto.getRandomValues`
  for drawCard's calls only), hides the beta's feedback tab, logs what the page plays when (`events.json`: voices,
  BGMs, the get movies) and every pointer event it gets (`input.json`), and seeks each banner's top movie to its last
  shot. Phone takes are 430 x 932 at 2x, no cursor drawn in the page. Desk takes are a 1920 x 1080 layout drawn into
  3840 x 2160 (`launch`'s `zoom`: a CDP screencast sends CSS-size frames whatever the device scale factor), so the
  trailer's zooms stay sharp. The pull's results are stepped: from the LR's last tap the screencast stops and the
  page's clock (performance.now, requestAnimationFrame) moves 1/30 s a screenshot, so the rAF-driven fly-in has every
  frame (the screencast had caught it at 17 fps). encode.mjs reads the frames at a 1000 fps time base (plain concat
  reads images at 25 fps and rounded every frame's time to 40 ms). Then `TRAILER_NAME=trailer156 node
  capture/encode.mjs` and `node capture/gacha-inputs.mjs` (the pointer events as `src/gacha/inputs.json`, which
  `src/gacha/Touch.tsx` draws as the touch indicator on every tap and swipe).
- `src/gacha/beats.ts`: the sections' lengths; `src/gacha/cuts.ts`: every stretch of a take each section shows, the get
  movie's files laid over the pull where the page played them (the screencast caught it at ~14 distinct frames a
  second), and the soundtrack's plan; `src/gacha/sections.tsx`: the sections and their telops.
- `capture/gacha-sound.mjs`: the soundtrack from the game's own files in the local store (`public/assets/gacha/`): the
  gacha BGMs looped and crossfaded, the LR's voices where the page played them with the BGM ducked, the card page's
  voice where it's clicked. `SOUND_STEMS=1` also writes the ducked BGM alone, for checking.
- Checks: `capture/refix.mjs` (run by render.mjs) redraws frames `flicker_scan.py` flags; `node render.mjs --comp
  GachaTrailer --captions-only` then `uv run capture/caption_check.py <frames> <frames-captions>` holds every caption of
  the render against the captions drawn alone; `uv run capture/caption_sheet.py <frames-captions> <out.png>` stacks
  every telop at full size, for looking at the letters (telops draw every glyph's outline, then every fill over them).

```sh
node render.mjs --comp GachaTrailer           # trailer156/trailer.mp4 + -preview-360p (silent, for a music track)
node render.mjs --comp GachaTrailer --sound   # also trailer-sound.mp4 + its preview: the game's BGM and voices
node render.mjs --comp GachaTrailer --props ~/.cache/hasu-web-reader/trailer156/music.json   # with a track
```

The movie files go in `trailer156/public/movies/` (copies of the store's `gacha/ur-get/`); the track in
`trailer156/public/music/`, the props file as above (226 beats).
