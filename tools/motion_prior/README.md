# A motion prior from the members' own concert motion (M19, #120)

The film dances (`tools/movie/`, `tools/hikari/`) are fitted to the film's 2D joints. Nothing in that fit knows how a
person moves. The game does: its Fes×LIVE recordings are live motion capture of the members dancing, decoded by
hasu-web-reader into `public/assets/live/fes-*/motion/` (LLM1). They use the same 95 Unity humanoid muscles the fit's 22
channels come from. These tools learn from them and measure the film tracks against them.

Everything they write is derived from game data. It stays in `Local/motion-prior/` and `out/motion-prior/`, both
git-ignored. The concerts are read in place, read-only: `HASU_ASSET_STORE`, else `$HASU_WEB_READER/public/assets`,
else `~/github/hasu-web-reader/public/assets`, as `AssetStore` finds them.

```sh
U="uv run --no-project --with numpy --with scipy python -I"
$U tools/motion_prior/export.py      # the songs' spans on the film's clock (about 10 s)
$U tools/motion_prior/stats.py       # out/motion-prior/stats.json and stats.md
$U tools/motion_prior/score.py Local/hanasakeba-dance.bin ~/.cache/hasu-campus/hikari-dance.bin
uv run --no-project --with numpy --with matplotlib --with pillow python -I tools/motion_prior/chart.py \
  out/motion-prior/score-hanasakeba-dance.json out/motion-prior/score-hikari-dance.json
```

- **`export.py`** keeps each song timeline (Overtures left out) while index.json shows a member on stage, up to
  15 s after its last sung line (karaoke.json).
  - It cleans the frames as hasu-web-reader's viewer does:
    - tracking-restart frames are dropped;
    - repeated packets are dropped;
    - a span splits at gaps over 0.25 s and at teleports.
  - Each span is resampled to 24000/1001 fps.
  - Whole songs (by songId), about a tenth of the frames, are held out for validation.
- **`stats.py`** reports, per channel:
  - percentiles of value, speed and acceleration;
  - how the channels move together, and left against right;
  - the muscles MovieDance derives instead of fitting, against its fixed rules;
  - how much the 15 Hz recordings understate the 30 Hz ones' fast motion.
- **`score.py`** cuts a track (HSD1–3) into runs where a member is shown within a take. It reports how often each
  channel is out of the concerts' range, faster or more sudden than their 99.9th percentile, its typical speed against
  theirs, and how often an arm sits at the fit's resting pose. Its speed and acceleration thresholds are scaled up by how
  much the 30 Hz recordings exceed the 15 Hz ones. The film's spine is compared as the game spreads a bend (its chest
  twice its spine, against MovieDance's chest equal to it and half on the upper chest). The held-out songs are scored the same way, as the
  reference.

The prior itself (`model.py`, `train.py`) is a small masked temporal autoencoder of 2 s windows:
- **Inputs:** the free arm, both legs, spine, head and the root's three rates.
- **Training:** about 2 minutes on Metal, under the heavy lock. It writes `Local/motion-prior/prior.pt`, plus
  `out/motion-prior/prior.md` with its tests on the held-out songs.
- **What it does well:**
  - It fills a hidden leg, the spine or the root's motion far better than an average pose would.
  - Its energy flags jitter.
  - It flags about a third of the film tracks' windows, against 1% of the concerts'.
- **What it can't do:** it treats stillness as natural, and the body says little about what a hidden arm does. Hanging
  arms need another cue, like the beat or the members dancing in unison.

```sh
node tools/heavy.mjs uv run --no-project --with torch --with numpy python -I tools/motion_prior/train.py \
  --films Local/hanasakeba-dance.bin ~/.cache/hasu-campus/hikari-dance.bin
```

For hanging arms there's `unison.py`: a hidden arm does what the shown members' arms do, the same or mirrored, per
take. It's weighted by how far the shown members agree with each other, because the members aren't always in unison.
Where the shown members agree (a fifth of the concerts' frames), copying them misses by 0.56 of what the song's average
arm misses by. Where they disagree, copying is no better than the average.

```sh
uv run --no-project --with numpy python -I tools/motion_prior/unison.py Local/hanasakeba-dance.bin
```

`tools/movie/fit.py --prior` adds three terms (`hookup.py`), and the fit then writes the track as usual:
- **Natural:** the prior's energy over 2 s windows of every member, once per arm, weight `FIT_NATURAL` (25).
- **Unison:** hidden arms pulled toward the unison cue, weight `FIT_UNISON` (1).
- **Limits:** the concerts' muscle limits in place of the fit's hand-set ones. They're wider where the film needs it,
  and Unity measures those poses closer to the film, though the fit's skeleton networks extrapolate there (`hookup.py`).

`fitcheck.py` scores a fit on its held-back frames before Unity draws it.

For Hana Sakeba (2026-12-27), Unity's bones against the film:

| | before | with the prior |
|---|---|---|
| Held back | 1.61% | 1.53% |
| Against the smoothed film | 1.01% | 0.96% |
| All joints | 12.38 px | 11.74 px |

The motion against the concerts:

| | before | with the prior |
|---|---|---|
| Arms at the resting pose | 69% | 39% |
| Spine out of range | 11% | 0.3% |
| Spine speed | 3.9× | 1.6× |
| Head speed | 3.0× | 1.8× |

Weights 10–60 were tried. Heavier ones move more like the concerts but lose the film's joints.

What the concerts can't say:
- **The microphone.** The members hold a microphone in the concerts and the film's MVs have none. The left arm is the
  slower, more bent one, so an arm prior should learn from the free arm.
- **2023 twist.** The 2023 recordings' twist was converted from bone rotations (`twistDistribution: false`). Their
  arm twist sits 0.06–0.13 lower than the rest's, so the twist channels' ranges leave them out (stats.md).
- **The 15 Hz streams.** Most recordings are 15 Hz. Against the 30 Hz ones they understate the 99th-percentile
  acceleration by about 12%.
