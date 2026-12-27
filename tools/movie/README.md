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
# The song's frames at 960 x 540, for the tracks' colours and the contact sheets (from the song's first frame).
mkdir -p Local/hanasakeba-fit/frames && ffmpeg -v error -nostdin -ss 650.857 -i /path/to/movie.mkv -an -sn \
  -frames:v 4907 -fps_mode passthrough -vf scale=960:540:flags=area -q:v 3 -start_number 0 \
  Local/hanasakeba-fit/frames/%04d.jpg
U="uv run --no-project --with numpy --with scipy --with opencv-python-headless python -I"
$U tools/movie/tracks.py --song hanasakeba
$U tools/movie/names.py --song hanasakeba                # checks every anchor finds its detection
# A second, top-down pose pass at 1080p on each detection (a local ViTPose+ checkpoint), under the Mac's heavy lock.
node tools/heavy.mjs uv run --python 3.14 tools/movie/landmarks.py --song hanasakeba /path/to/movie.mkv --device mps
HANASAKEBA_SPANS=1 HANASAKEBA_CALIBRATE=1 node tools/run_unity.mjs -runTests -testPlatform PlayMode \
  -testFilter "CampusHanaSakebaTest.MemberSpans;CampusHanaSakebaTest.Calibration" \
  -testResults "$PWD/out/spans.xml" -logFile "$PWD/out/spans.log"
uv run --no-project --with torch --with numpy python -I tools/movie/calibrate.py --song hanasakeba
# The camera from where the film shows each take's members (regions.py): solve, write into the keys, repeat until
# nothing moves (twice was enough), then fit.
$U tools/movie/place.py --song hanasakeba && $U tools/movie/rekey.py --song hanasakeba --skip 0,90
python3 tools/movie/camera.py --song hanasakeba && $U tools/movie/place.py --song hanasakeba
uv run --no-project --with torch --with numpy --with scipy --with opencv-python-headless python -I \
  tools/movie/fit.py --song hanasakeba
HANASAKEBA_DANCE=1 HANASAKEBA_MEASURE=1 node tools/run_unity.mjs -runTests -testPlatform PlayMode \
  -testFilter CampusHanaSakebaTest.Dance -testResults "$PWD/out/dance.xml" -logFile "$PWD/out/dance.log"
$U tools/movie/refine.py --song hanasakeba
# Measure the refined track again, then:
$U tools/movie/check_alignment.py --song hanasakeba
```

Use `--device cpu` without Apple Silicon. Run Unity only through `tools/run_unity.mjs`, unsandboxed. Without each
member's own forward kinematics (`calibrate.py`), the fit scales Kaho's (`arm`, `leg` and `head.npz` from
`tools/hikari/calibrate.py`, copied into `Local/<song>-fit/`).

## What is measured

1. `detect.py` finds COCO body landmarks on the song's frames; `tracks.py` links each take's detections into tracks,
   with hair and outfit colours.
2. `names.py` names the tracks from anchors checked by eye on contact sheets (member, song frame and head point at
   768 × 432). Pinning a name to a head point rather than a track number keeps it through a retracking. 87 of Hana
   Sakeba's 110 takes are named. The rest are wide shots whose heads are too small to tell apart, close-ups nobody
   was tracked in, or backup dancers only. Izumi and Ceras were told apart by the game's own face icons. A name
   crosses a break in tracking only to a track whose hair and outfit look like hers, and a named frame is dropped
   where its box swells into two girls or its head jumps from where it was a few frames around.
3. `stage.py` reads the camera and each member's size. `CampusHanaSakebaTest.MemberSpans` measures the sizes from the
   game's avatars: humanScale, eye to ankle (rest pose), eye to hip, shoulder to hip and the eyes' spacing.
4. `place.py` sets each named member's mark from her apparent size through the camera, and her facing from the
   shoulder line and a visible face, with a penalty on turning (Hikari's place.py). Hikari began from a formation
   blocked by hand; here there is none.
   - Size: a face at least 12 px wide is measured by the spacing of the eyes, taking the widest within half a second,
     since a turned head only narrows it. In a close-up the hips the detector reports are often guesses at the frame's
     edge. Otherwise the body's length is used, corrected for foreshortening. A sample nearer than 0.4 m is a
     detection cut off at the edge and is dropped.
   - Facing: a close, frontal face (the nose between the eyes) pulls her body to face the lens. There the shoulders
     are often cut off, and Hikari's shoulder model read narrow drawn shoulders as a turn.
5. The camera. PR 1 keyed the takes against an outline of the stage, and its close-ups looked at the runways' round
   ends from the field; the film shows most of them on the main deck in front of the panel.
   - `regions.py` says where on the set each take's members stand, read from each take's middle frame by subagents.
     `place.py` moves the camera, along its axis, across it and up or down, until every measured member stands on a
     floor at her own eye height inside that region.
   - A member doesn't step metres toward the lens and back within a shot, but the film's camera pushes in and pulls
     out. Seen through the keyed camera, the members drift together along its axis by the travel the keys lack;
     `place.py` measures that drift (40 takes travel more than half a metre, take 106 seven metres).
   - `rekey.py` writes both into `HanaSakebaCamera.cs`, densely where the camera travels. Takes 0, 4 and 90 come from
     set landmarks marked on the film (`solve.py`). After two rounds only take 52 still needs a move (0.35 m), so the
     set and the members share one camera that agrees with the film.
   - Where the film cheats the members' size against the set, they're drawn by their own camera over it
     (`CameraStack`), with the track's corrections, and the set keeps its camera.
   - A member not named in a take keeps her nearest mark from up to ten seconds away, unless that would put her at
     or behind the lens. She is hidden where that mark would show empty deck. A mark is kept 15 cm inside a floor's
     edge.
6. `fit.py` fits each member's 22 muscles on her own skeleton (`calibrate.py`, learned from `CampusHanaSakebaTest.
   Calibration`'s samples of her avatar), one mark per take with up to 25 cm of stray a frame, and a camera
   correction every three frames, to the named landmarks: the 1080p ViTPose+ keypoints where there are any. Every
   sixth frame is held back. Hidden limbs rest low (`gestures.py`).
   - Proportions: the film draws most members with shorter legs against their torsos than their avatars (about
     10%), so the fit also finds each member's torso, upper arm, forearm, thigh and shin length (0.74 to 1.35 of
     her avatar's, one set for the song; the user, 2026-12-26). `MovieDance` lengthens her bones to match, during the
     song only, after every pose.
   - Keypoint offsets: only where the detector marks a surface, not a joint's centre (the pupils over the eyeballs'
     pivots, the shoulders' outer edges, a skirt's sides at the hips): one offset per pair, mirrored left to right,
     shared by all eleven, a centimetre or two. Free per member and joint at 12 cm, they stood in for the pose and
     the drawn body missed the film by four times what the markers showed. The face rides on the head as the torso
     is lengthened, as `MovieDance` draws it.
   - Height: each member's ankle stands at her avatar's own height over the floor (`MemberSpans`), as `MovieDance`
     plants it, so Unity's bones land within a pixel or two of the fit's.
   - Feet: a low foot holds still in the fit, and the contacts plant it, only where the film's own ankle holds
     still (against her hips, so the camera's moves cancel; under 8% of her torso a frame). Elsewhere the fit follows
     the film's pivots and slide-steps. A step follows the fitted ankle's path, smoothed, lifted off the floor at
     once. Unity's leg IK bends toward the posed knee. Planted feet slide in 0.3% of foot-frames.
7. `CampusHanaSakebaTest.Dance` with `HANASAKEBA_MEASURE=1` records the posed bones and the members' camera.
   `refine.py` corrects each take's framing from them without touching a body. `check_alignment.py` reports the
   overlay of Unity's bones as drawn against the film's joints, raw and averaged over five frames (the detector's own
   frame-to-frame jitter is about 0.5% of the picture's width), also through the surface offsets, and how often a
   planted foot slides.

## The track

`HSD2`: per song frame, a row of 34 little-endian floats for each member, then four camera values. The 34 are stage
x/z, yaw, four muscles per arm and leg, three torso and three head channels, shown, and then the left and right foot's
x/z, lift and yaw. The camera values are the right, up and forward shifts in camera space (m) and a log focal length
multiplier, in the order right, up, log focal, forward. The members are in `song.py`'s cast order.

Depth, hidden limbs and who stands where in unnamed takes are estimates. A single view doesn't resolve every
occlusion, and positions can change on a cut.
