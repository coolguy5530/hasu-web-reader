# Fitting a movie song's dance

The game has no recording of the movie's songs. These tools fit the members' places and poses to the supplied movie,
one song at a time (`song.py`: Hana Sakeba so far), the way `tools/hikari/` did for Hikari. Keep the movie, its frames,
the model weights, the detections, the members' measured sizes and the fitted track private, in `Local/`; none are
needed to build the game. The track is `Local/<song>-dance.bin` (or `~/.cache/hasu-campus/`), played by
`MovieDance` (`HanaSakebaPerformance` for Hana Sakeba). Without it the song plays with the stage empty.

## Rebuilding

From the project root, with uv, ffmpeg, the Unity setup in the project README and a trusted local copy of the
Ultralytics YOLO11x pose checkpoint (its own license; not distributed here):

```sh
python3 tools/movie/camera.py --song hanasakeba          # the film's camera per frame, from HanaSakebaCamera.cs
uv run --python 3.14 tools/movie/detect.py --song hanasakeba /path/to/movie.mkv \
  --weights /path/to/yolo11x-pose.pt --device mps
U="uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I"
$U tools/movie/tracks.py --song hanasakeba
$U tools/movie/names.py --song hanasakeba                # checks every anchor finds its detection
HANASAKEBA_SPANS=1 node tools/run_unity.mjs -runTests -testPlatform PlayMode \
  -testFilter CampusHanaSakebaTest.MemberSpans -testResults "$PWD/out/spans.xml" -logFile "$PWD/out/spans.log"
$U tools/movie/place.py --song hanasakeba
uv run --no-project --with torch --with numpy --with scipy --with opencv-python-headless python -I \
  tools/movie/fit.py --song hanasakeba
HANASAKEBA_DANCE=1 HANASAKEBA_MEASURE=1 node tools/run_unity.mjs -runTests -testPlatform PlayMode \
  -testFilter CampusHanaSakebaTest.Dance -testResults "$PWD/out/dance.xml" -logFile "$PWD/out/dance.log"
$U tools/movie/refine.py --song hanasakeba
# Measure the refined track again, then:
$U tools/movie/check_alignment.py --song hanasakeba
```

Use `--device cpu` without Apple Silicon. Run Unity only through `tools/run_unity.mjs`, unsandboxed. The forward
kinematics the fit uses (`arm`, `leg` and `head.npz`, learned from the game's Kaho by `tools/hikari/calibrate.py`) don't
depend on the song; copy them into `Local/<song>-fit/`.

## What is measured

1. `detect.py` finds COCO body landmarks on the song's frames; `tracks.py` links each take's detections into tracks,
   with hair and outfit colours.
2. `names.py` names the tracks from anchors checked by eye on contact sheets (member, song frame and head point at
   768 × 432). Pinning a name to a head point rather than a track number keeps it through a retracking. 87 of Hana
   Sakeba's 110 takes are named. The rest are wide shots whose heads are too small to tell apart, close-ups nobody
   was tracked in, or backup dancers only. Izumi and Ceras were told apart by the game's own face icons.
3. `stage.py` reads the camera and each member's size. `CampusHanaSakebaTest.MemberSpans` measures the sizes from the
   game's avatars: humanScale, eye to ankle (rest pose), eye to hip, shoulder to hip and the eyes' spacing.
4. `place.py` sets each named member's mark from her apparent size through the camera, and her facing from the
   shoulder line and a visible face, with a penalty on turning (Hikari's place.py). Hikari began from a formation
   blocked by hand; here there is none.
   - Size: a face at least 12 px wide is measured by the spacing of the eyes, taking the widest within half a second,
     since a turned head only narrows it. In a close-up the hips the detector reports are often guesses at the frame's
     edge. Otherwise the body's length is used, corrected for foreshortening.
   - Facing: a close, frontal face (the nose between the eyes) pulls her body to face the lens. There the shoulders
     are often cut off, and Hikari's shoulder model read narrow drawn shoulders as a turn.
   - In 32 takes the film draws the members larger than the camera fitted to the set allows. There, the camera moves
     along its axis, and up or down, until every measured member stands on a floor at her own eye height (the user's
     choice, 2026-12-26). The floor can be the deck, a runway, the stairs or the gallery, but not the field. The
     dancers stay the film's size, and the set behind them is framed tighter than in the film. A mark less than 0.75 m
     past a deck's edge is put on the edge.
   - A member not named in a take keeps her nearest mark from up to ten seconds away. She is hidden where that mark
     would show empty deck.
5. `fit.py` fits each member's 22 muscles, one mark adjustment per take and a shared camera correction to the named
   landmarks, as Hikari's fit does. Every sixth frame is held back. Hidden limbs rest low (`gestures.py`), since
   Hana Sakeba has no beat-by-beat prior read from the film yet. Feet are planted on the floor under each mark.
6. `CampusHanaSakebaTest.Dance` with `HANASAKEBA_MEASURE=1` records the posed bones. `refine.py` corrects each take's
   framing from them without touching a body. `check_alignment.py` scores the held-back frames.

## The track

`HSD2`: per song frame, a row of 34 little-endian floats for each member, then four camera values. The 34 are stage
x/z, yaw, four muscles per arm and leg, three torso and three head channels, shown, and then the left and right foot's
x/z, lift and yaw. The camera values are the right, up and forward shifts in camera space (m) and a log focal length
multiplier, in the order right, up, log focal, forward. The members are in `song.py`'s cast order.

Depth, hidden limbs and who stands where in unnamed takes are estimates. A single view doesn't resolve every
occlusion, and positions can change on a cut.
