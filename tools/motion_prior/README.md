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

What the concerts can't say:
- **The microphone.** The members hold a microphone in the concerts and the film's MVs have none. The left arm is the
  slower, more bent one, so an arm prior should learn from the free arm.
- **2023 twist.** The 2023 recordings' twist was converted from bone rotations (`twistDistribution: false`). Their
  arm twist sits 0.06–0.13 lower than the rest's, so the twist channels' ranges leave them out (stats.md).
- **The 15 Hz streams.** Most recordings are 15 Hz. Against the 30 Hz ones they understate the 99th-percentile
  acceleration by about 12%.
