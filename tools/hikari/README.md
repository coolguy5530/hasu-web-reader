# Fitting the Hikari dance

The archive has the members and their live costumes. The final game does not contain a recording of the
dance. This optional reconstruction follows the supplied 1080p cut of *Bloom Garden Party*. Keep the
movie, model weights, calibration, detections and fitted track private. None are needed to build the game.

## Playing it

Put `hikari-dance.bin` beside `hikari.ogg` in `Local/` or `~/.cache/hasu-campus/`. The project copy wins.
Run `uv run tools/make_manifest.py` for the series 3033 outfits and the eight LiveMic props. Start Hikari
at the open-air theater. The music waits for the cast. Esc or Leave returns to the walk.

The track covers the stage performance, about 1:55.6 from the start of the song. There are eight members in
the group shots. For a close-up the file can specify just the members in frame. The cut to the audience
has no performers in view. The separate 3D pictures and credits keep playing after the dancers leave frame.

## Rebuilding from the original movie

This is an offline tool. Use the Unity setup in the project README, Python with uv, ffmpeg, and a trusted
local copy of the Ultralytics YOLO11x pose checkpoint. The model and its dependencies have their own
licenses and are not distributed with this project. Run this from the project root.

```sh
mkdir -p out
HIKARI_CALIBRATE=1 node tools/run_unity.mjs -runTests -testPlatform PlayMode \
  -testFilter CampusDanceTest.Calibration \
  -testResults "$PWD/out/calibration.xml" -logFile "$PWD/out/calibration.log"
uv run --python 3.14 tools/hikari/reconstruct.py /path/to/movie.mkv \
  --weights /path/to/yolo11x-pose.pt --device mps
# The 1080p stills the tracks read their hair colors from.
mkdir -p Local/hd && ffmpeg -ss 4206.241 -i /path/to/movie.mkv -an -sn -frames:v 2772 \
  -fps_mode passthrough -q:v 3 -start_number 0 Local/hd/%04d.jpg
# A second, top-down pose pass on the 1080p frames (local ViTPose+ checkpoint). The name
# anchors in labels.py were checked against its head points, so the tracks need it.
uv run --with torch --with transformers python -B tools/hikari/landmarks.py /path/to/movie.mkv --device mps
(cd tools/hikari && uv run --with numpy --with scipy --with opencv-python python -B tracks.py \
  && uv run --with numpy --with scipy --with opencv-python python -B labels.py)
(cd tools/hikari && uv run --with torch --with numpy --with scipy --with opencv-python python -B fit.py)
HIKARI_MEASURE=1 node tools/run_unity.mjs -runTests -testPlatform PlayMode \
  -testFilter CampusDanceTest.StartAndStop \
  -testResults "$PWD/out/measured.xml" -logFile "$PWD/out/measured.log"
uv run --with numpy --with scipy python -B tools/hikari/refine.py
```

Use `--device cpu` without Apple Silicon. The fit writes `Local/hikari-dance.bin` and keeps its working
files in `Local/hikari-fit/`. The 43 shots, camera motion, formations and gesture cues depend on this
particular edit. The song starts at 1:10:06.241. Decoding preserves the movie's 24000/1001 fps cadence.

## What is measured

1. Unity samples the actual camera for every frame and a range of humanoid muscle values on the
   game’s Kaho avatar. `calibrate.py` fits small differentiable functions to the resulting joint positions.
   Unity still applies the final muscles to each member's own skeleton.
2. `reconstruct.py` detects COCO body landmarks on the movie frames. `blocking.py` projects the
   estimated stage positions into the camera. A one-to-one assignment uses projected head position,
   visible height and continuity within each shot to assign detections to members.
   Where a shot has names, they replace this assignment. `tracks.py` links each shot's
   detections into tracks, and `labels.py` names them from anchors checked by eye against the
   1080p frames (member, frame and head point). Where the detector misses the dancers (the
   opening huddle past the audience, the ring from straight above, the far line under the
   gallery), `MARKS` in `labels.py` gives hand-marked heads, feet where visible, and facing.
   `place.py` then sets each named member's mark
   from her apparent size through the fitted camera, corrected for foreshortening when the camera
   looks up or down. A close-up face seen from the front takes its depth from the spacing of its
   eyes against the member's own in Unity. Her facing comes from the shoulder line and a visible
   face, with a penalty on turning. A member never named in a shot is hidden only where her mark would show empty deck,
   not in the overhead rings, the distant shots or beside an unnamed dancer. A named member is hidden on frames where
   Unity would draw her and the film shows nobody (no name of hers within 6 frames, no detected person near her eyes).
   `UNNAMED` in `labels.py` lists detections a track names wrongly in single frames.
3. `gestures.py` provides poses for obscured limbs and overhead shots. `fit.py` fits shared camera
   motion, one stage mark per member per shot, and individual muscle channels together. The marks
   follow formation changes in `blocking.py`. Each hip can shift up to 15 cm along each horizontal
   axis about its mark, and up to 0.5 m more, eased in and out, while the film doesn't show her, so
   keeping clear of the others doesn't move her whole shot. Camera curves stop at edits. Every sixth frame's detected landmarks are
   omitted from the fitting losses.
4. `registration.py` plans alternating contacts for travel or a turn. During a hold both feet
   keep their marks. In Unity the knees bend according to each avatar's actual thigh and shin
   lengths to keep the supporting ankle fixed on the deck. A jump in playback time samples the
   same marks as continuous playback.
5. At 1:23.878–1:26.047, the five front members turn and exchange the raised arm while the rear
   three face away. `windmill.py` fits the formation to marked head positions and gives the arms
   and feet their own cues. Each front member turns her back to the lens and comes back the way
   she went, read frame by frame from the movie. The flare obscures part of this shot. Those poses
   are interpolated.
6. `camera_lift.py SHOT ... [--write]` measures a shot's camera height error from the named feet
   and can move its keys' heights in `HikariCamera.cs`; `deck_camera.py` solves a camera from the
   deck rim as the film shows it. After either, rerun the `HIKARI_CALIBRATE` pass and `fit.py`.
7. Names are audited frame by frame: `audit_sheets.py SHOT` draws every sixth film frame of a shot
   with each detector track numbered, the tracks are named from those sheets (`ANCHORS`), and dancers
   the detector misses get hand marks (`AUDIT_MARKS`). A mark on a detection no track carried (a face
   rushing past the lens) names that detection in its frame, and a mark can carry the eye spacing of a
   face the detector missed. `check_positions.py` then scores a render's bones against every named
   detection and mark, shot by shot, for position and for size at the head, counts members drawn where the
   film shows nobody, and lists the worst stretches. The fit's camera floor (0.12 m) applies after its shift,
   as in HikariDance.
8. `HIKARI_MEASURE=1` records the projected bones, including the effect of planting feet.
   `refine.py` uses this recording to correct the camera without changing any body poses.
   It leaves the separately fitted windmill shot alone. To evaluate the result, run the
   measurement command again on the final track, then
   `uv run --with numpy --with scipy python -B tools/hikari/check_alignment.py`.
   Pass `--before /path/to/earlier/bones.bin` to compare the same frames across two runs.
   The windmill score uses the fitting marks. Other scores use confident detections on held-back
   frames at 768 × 432. They measure projected joints, not agreement of the whole silhouette.

## Local file

`HSD2` has 2,772 frames, each containing eight rows of 34 little-endian floats followed by four
camera values. Each row carries the previous 26 values (stage x/z, yaw, four muscles per arm and
leg, three torso and three head channels, visibility), then left and right foot x/z, lift and yaw.
The camera values are horizontal and vertical shifts in camera space, log focal length multiplier
and forward shift. The order is Kaho, Sayaka, Rurino, Ginko, Kosuzu, Hime, Izumi, Ceras.
The player still accepts `HSD1` files, which lack camera corrections and contact marks.

Depth, hidden limbs and member assignments are estimates. A single view does not resolve every
occlusion or distinguish the performers reliably at long range. Positions can change on a camera cut.
The 3033 costumes use the game's individual member colors. They differ from the film's white dresses.
