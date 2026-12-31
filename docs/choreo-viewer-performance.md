# Choreo viewer performance follow-ups

The choreo viewer (`live.html`) is a practice tool: people scrub, pause, loop A–B sections,
orbit and follow members constantly. With the 3D stage, the game's venue lighting, moving lights,
bloom and the members' toon shading all on, it is now game-accurate but heavy. This file collects
ways to make it lighter, in two groups:

1. **Quality options**: user-facing switches that drop detail (and fidelity) for speed.
2. **Optimizations outside the game's code**: our own techniques that keep the image (nearly)
   the same. The game's renderer is the reference for *what* we draw, not for *how* we draw it.

**Quality (2026-12-12).** #118 made quality automatic and removed the switches; the next PR put the View
panel's Quality menu (Auto, Game, Balanced, Light, Practice, and Custom when the Advanced values match no preset),
the Advanced switches and the 3D stage switch (T, per visit) back. Auto (Game, Light on touch screens, stepping
down when slow) runs until a quality is chosen; a chosen one is kept on the device (`live-viewer:detail`, With×MEETS
`live-viewer:detail-wm`), and a crash drops back to Auto on Light. Split view is still gone.

## What we measured (2026-12-07)

MacBook (Apple silicon), VS Code browser, 1209 × 814 canvas, t = 47:32 (11–12 members on stage),
3D stage on. The machine was under heavy load (load average 10–34), so absolute numbers are
pessimistic; compare them with each other.

| | |
| --- | --- |
| Paused, camera still | 120 fps (the display's cap) |
| Paused, camera orbiting | 87 fps, p95 frame 17 ms |
| `LiveStage.update(t)` on the CPU (motion solve, faces, sub-bones, lighting tracks, DMX) | ~10 ms |
| `renderer.render` of the scene | ~7 ms, 492 draw calls, 725k triangles |
| Pools' depth pass (redrawn only when the camera moves) | ~7 ms, 172 draw calls, 113k triangles |
| Same depth pass at half resolution (the game's size) | ~7.6 ms vs 7.8 ms: **no gain** |
| Seek 0.5 s / far seek (synchronous part) | ~6 ms / ~3 ms, then motion chunks load from the network |

Takeaways:

- **We're CPU- and draw-call-bound, not pixel-bound.** Halving the depth pass's resolution changed
  nothing; its cost is 172 draw calls of venue meshes. The same goes for the main pass (492 calls).
- **The per-frame update costs more than rendering**, and it runs every frame even when paused:
  `LiveViewer`'s `tick` calls `stage.update(t)` on every `requestAnimationFrame`.
- Moving the camera is what costs the most now (the depth pass is redrawn per moved frame).

### Re-measured (2026-12-09), after #38, #64, #67

MacBook (Apple silicon), VS Code browser, unloaded machine. BGP 47:32, 11 members, Game quality,
3D stage on, 120 frames of playback stepped at 60 fps, each part of `update(t)` timed:

| per frame | |
| --- | --- |
| render (incl. the passes) | 4.9 ms: members ~2.7, venue ~1.1, base passes and bloom ~1 |
| `applyPose` (writing the solved pose into the bones) | 0.84 ms |
| lighting tracks | 0.40 ms |
| DMX engine + renderer | 0.34 ms |
| humanoid solve (all members) | 0.23 ms |
| faces, items, sampling, the rest | ~0.16 ms |

The ~10 ms update above was a loaded machine: the solve is cheap. What cost most was work done
more than once: every `renderer.render()` recomputed all ~7,400 world matrices (~0.8 ms each, three
times in the pools' depth pass), and `applyPose` forced each member's whole model through it again.
Fixed by #71 and #72 (K and L below).

### Re-measured (2026-12-16), with the cloth, crowd and effects

`scripts/live_perf.mjs` (headless Chrome, ANGLE/Metal on an M5 Max) drives `update(t)` itself and times each
frame: `cpu` until update returns, `frame` until a 1-pixel readback returns (the GPU done too). It runs variants
in turn within each run (`--variants`), because other sessions kept the machine at load average ~40 that day:
compare the numbers within one table, not with the ones above. "Phone class" is the Light preset at a 390 × 844
DPR 3 portrait page (a 573 × 322 canvas) with CDP's CPU throttle at 4×; nothing here throttles the GPU. The dev
server reads the local store (`VITE_ASSET_BASE_URL=`; vite.config.ts serves its gzip- or Brotli-stored GLBs with
their `Content-Encoding`). BGP 47:32, 11 members, 3D stage, front view:

| per frame, median | desktop, Game (992 × 606) | phone class, Light |
| --- | --- | --- |
| playback | cpu 11.2 ms, frame 16.7 ms, 638 draws | cpu 39.7 ms, frame 42.8 ms, 226 draws |
| playback without the cloth | cpu 9.0 ms, frame 14.1 ms | cpu 23.8 ms, frame 26.8 ms |
| bloom off / pools off / half resolution | frame 16.6 / 16.3 / 16.8 ms (no change) | — |

The members' MagicaCloth (`src/engine/cloth.ts`, added after the measurements above) is now the largest single
cost: 2.2 ms of a desktop frame and 16 ms (40%) of a phone-class one. The rest of the CPU is still three.js's
scene walk and draw calls (the pools' depth pass and the members' occluder pass each walk the whole scene) and the
world matrices. Dropping GPU work changes nothing measurable at these sizes on this GPU.

### The cloth on WASM (2026-12-29)

The MagicaCloth solver runs as WebAssembly since 2026-12-29 (`rust/cloth-wasm`, kekeer717's Rust port of `cloth.ts`'s
solver; `docs/live-viewer.md`, "Costume cloth"). `scripts/cloth_ab.mjs perf`: BGP 47:32 (11 members, 22 MagicaCloth
cloths), each solver in a fresh page in turn, the order swapped each round, three rounds of 240 playback frames, medians
(p95); `cloth` is the members' `cloth.update` calls alone:

| per frame | TS solver | WASM solver |
| --- | --- | --- |
| phone class (Light, 4× CPU): cloth | 13.1 (15.4) ms | 5.2 (6.6) ms |
| phone class: cpu | 28.5 (33.5) ms | 18.4 (21.9) ms |
| phone class: frame | 31.5 (36.6) ms, 32 fps | 21.5 (25.0) ms, 47 fps |
| desktop (Game, 1280 × 720, 1×): cloth | 3.3 (3.9) ms | 1.3 (1.7) ms |
| desktop: cpu | 9.5 (10.8) ms | 7.5 (9.2) ms |
| desktop: frame | 12.3 (14.4) ms | 10.5 (12.5) ms |

The solver is 2.5× faster; on a phone-class page the cloth goes from 46% of the CPU to 28%, still the largest single
cost (H below: workers could take what's left off the main thread). The rest of the gain in their port (Hasu-Web-Reader-
Rust: the humanoid solve, IK, DMX, motion sampling) was each under 1 ms of a frame here and wasn't taken; their UTJ
SpringBone port (1.5×, the 209 UTJ costumes) wasn't either: on a live in UTJ costumes (fes-20241028-2 at 700 s, nine
members, phone class) the springs take 2.7 ms of 18.3 ms of CPU, so it would save ~0.9 ms (#748). The picture: 30 s of playback from each solver, frame by
frame (`cloth_ab.mjs frames` + `cloth_ab_compare.py`), differs in a few dozen pixels a frame at hair and hem edges
(Light, 竜胆祭 69:45: median 1 pixel, at most 0.5% of a frame), less than two page loads of the same solver do where a
light or lyric effect fires a frame apart, and doesn't grow over 2 minutes.

## 1. Quality options (drop detail for speed)

Proposed UI: a **Quality** select in the View section (`Game` / `Balanced` / `Light` / `Minimal`,
plus `Auto`), with the individual switches below it under "Advanced". Persist with the other
settings. Rough expected savings are guesses until measured.

| Option | What goes | What you lose | Saves |
| --- | --- | --- | --- |
| **Moving lights: full / beams only / off** | the 146 cones, 134 pools and their depth pass; or just the pools | the light show; "beams only" keeps the look without the depth pass | depth pass on camera moves, ~280 additive draws, DMX update |
| **Bloom off** | the HDR target and bloom passes (`__liveStage.bloom` exists, not in the UI) | glow around lights | a full-screen half-float MSAA target + 6 passes per view |
| **Venue lighting: animated / static** | per-segment `renderers.json` tracks (keep the venue at one look) | the hall dimming/colour washes per song | per-frame track mixing and uniform uploads on ~300 materials |
| **Venue: full / stage only / off** | the hall shell, seats, organ, flowers (stage only) or everything (exists: 3D stage toggle) | context | most of the 882 venue meshes |
| **Member shading: game / simple / plain** | the game's UberToon (outline pass, stencil, many uniforms) → MeshToon without outlines (simple) or flat colours (plain, exists) | the game look | roughly half the member draw calls (outlines) and cheaper shaders |
| **Others: full / plain / ghost / hidden** while following someone | detail on everyone but the followed member | detail on the people you aren't studying | ~10 × member cost in group songs |
| **Faces: all / near only / off** | expressions, blinks, lip-sync and eye highlights for members far from the camera | facial detail at a distance you can't see anyway | per-member morph and face-rig updates |
| **Secondary motion off** | sub-bone (skirt/hair/accessory) poses from the stream | swing of skirts and hair | sub-bone decode and writes per member |
| **Resolution: 100 / 75 / 50 %**, **MSAA on/off** | pixel ratio below the screen's | sharpness | fill rate (matters on laptops with 4K panels) |
| **Frame cap: max / 60 / 30** | frames above the cap | smoothness | everything, proportionally; good on battery |
| **Auto** | steps down the list above when p95 frame time stays over budget for a few seconds, steps back up when there's headroom | — | keeps scrubbing responsive on weak machines |

Suggested presets:

- **Game**: everything on (today's default with the stage).
- **Balanced**: moving lights "beams only", bloom on, faces "near only".
- **Light**: moving lights off, bloom off, venue lighting static, member shading simple,
  resolution 75 %.
- **Minimal (practice)**: venue "stage only" or off, plain members, others ghosted, faces off,
  60 fps cap. This is the "I just want to see the formation and the moves" mode.

## 2. Optimizations outside the game's code (keep the image)

### A. Don't redo work while paused (render on demand)

**Done (#38).** `LiveStage.needsUpdate(t)` gates the update: the time, OrbitControls' `change`, a fingerprint of the settings the viewer assigns, `invalidate()` from loads, and the chunk stores' load counters. Measured at 47:32 (Game, 3D stage): paused and idle went from an update every frame to 0; an orbit redraws during the drag and its damping glide (~3 s), a seek or a setting change once, a far seek twice (the DMX catch-up). Follow-up: the settings fingerprint is a hand-kept list; accessors that call `invalidate()` would catch new fields automatically.

When paused and nothing changed (time, camera, settings, a model finishing loading), skip
`stage.update` and the render entirely. Track a `dirty` flag set by seeks, OrbitControls `change`,
settings, resize and asset loads; while playing, render every frame as now. Practice is mostly
paused-and-looking, so this removes most of the cost in that state (and the laptop fan).
The DMX engine and lighting tracks are already deterministic in t, so re-evaluating at the same t
is pure waste. **Big win, low risk.**

### B. Light mode while scrubbing ("scrub LOD")

While the user drags the timeline or holds the arrow keys, temporarily drop to a cheap look
(no bloom, no pools/depth pass, simple member shading, 50 % resolution), then restore the full look
~200 ms after the last seek and render one full-quality frame. Same idea as video editors' proxy
playback. Scrubbing feels instant; what you stop on looks like the game.

**Done for the cloth (2026-12-16, #167); the rest measured and left out.** Measured on a drag over BGP 47:32 ± 4 s
(`live_perf.mjs` `scrub`), the cheap look listed above saves nothing a frame shows: bloom off, pools off, half
resolution, effects and crowd off together took a desktop scrub frame from 16.8 to 15.4 ms (each alone within the
noise), and Light, what phones run, has bloom and the moving lights off already. What a drag does cost is the
cloth: a drag seeks forward in steps under 0.25 s, and each such step runs up to five 50 Hz cloth steps (the game's rate since #180; three at 90 Hz before) (a jump
over 0.25 s, or back, starts the cloth over from the pose instead). So while the scrub bar is dragged
(`LiveStage.scrubbed()`, and 200 ms after its last seek), every frame starts the cloth over from the pose, and a
PJSK stand-in's springs aren't stepped; nothing else changes. The arrow keys seek 1 or 5 s, jumps already; the frame
steps (`,` `.`) still step the cloth, one frame being what playback steps. Scrub frames, median (p95), four runs of 90 frames:

| | without | with |
| --- | --- | --- |
| desktop, Game | 16.8 ms (21.2) | 15.8 ms (17.9) |
| phone class, Light | 40.3 ms (70.7) | 36.0 ms (46.2) |

Where the drag stops, the frame is now the one a click there gives (0 px different at 47:32 and 45:00, dragged
forward and back). Before, a forward drag left the skirts where the drag's steps had swung them, 3.5–4% of the
frame's pixels away from a click or a backward drag to the same time.

### C. Batch the static venue

The venue has 882 meshes and drives most of the 492 draw calls, but nothing in it moves.

- **Depth pass:** merge all receivers into one geometry per cull side (plus one for the
  alpha-tested ones) at load (`BufferGeometryUtils.mergeGeometries`). 172 calls → ~4, no visual
  change. The pass's 7 ms on camera moves should mostly go away.
- **Main pass:** merge meshes that share a material *and* the same lighting-track bindings (the
  tracks address renderers by scene path, so group by "set of tracks that touch this renderer").
  Or keep one merged mesh per material with a per-vertex renderer id and a small data texture of
  per-renderer track values, written once per frame. Same image, far fewer calls.

**Done for the untracked renderers (#64).** Not everything is static: 178 of 竜胆祭's 438 fixture
housings pan and tilt. So renderers that draw alike (same source material, render order, layers,
vertex layout, winding) become one `THREE.BatchedMesh` each (`src/live/venueBatch.ts`), which copies
its originals' world matrices before every draw. Batches keep the receiver layers, so the depth pass
batches too. Track-driven materials, DMX meshes, transparent and glass materials stay separate.
竜胆祭: 455 renderers in 4 batches, draws 499 → 291 with the depth pass (28–41% fewer across the
camera presets); 撫子祭: 540 → 325. Frames match to < 0.02% of pixels. Frame time on Apple silicon
barely moves (it isn't draw-call-bound there). Left: the ~80 track-driven hall renderers (the data
texture above).

**Track-driven renderers: measured, left out (2026-12-18).** The cheap version of the data texture needs no shader
change: renderers copied from one material that the same renderer tracks write (same timelines, same tracks, in order)
get the same writes in the same order, so they can share a batch drawn with the first one's material (tried as a
~20-line change: `StageLighting.drivenMaterials` returning each material's list of tracks, added to `batchVenue`'s key;
not kept). The visible opaque driven renderers (110 in BGP, 76 in 竜胆祭; #64's "~80" was an estimate) go into 39 and 36
batches. A frame saves fewer draws than that, as renderers outside the view weren't drawn anyway. Measured with those
batches switched back to their renderers in the same page, in turn (`live_perf.mjs --variants`): BGP 47:32 phone class
(Light), 183 vs 226 draws, frame 40.4 vs 40.2 ms; 竜胆祭 69:45 Game, orbit cpu 5.5 ms batched vs 5.1 unbatched on the
desktop and 27.4 vs 26.2 at phone class. A draw costs about 0.006 ms of CPU at 4× (un-batching all of #64's batches as
well, 204 draws more than batched, was +1.3 ms), less than the extra batches' per-frame matrix sync and per-instance
culling. Not merged. The full data texture would merge only ~20 more draws (one batch per source material) for shader
changes on every driven property, so it isn't worth building either.

### D. Instance the moving lights

The 146 beam cones share one shader, and so do the 134 pools. Draw each kind as one
`InstancedMesh` with per-instance attributes (colour/dim, zoom, source diameter, scroll, gobo index
into a texture array, transform), updated from the DMX state each frame. ~280 draws → 2–4. Skip
instances with dim 0 on the CPU (most fixtures are dark most of the time) and cull off-screen ones.

**Measured, set aside (2026-12-09).** In 竜胆祭 at 69:45 (92 beams, 73 pools) all their draws cost
~0.6 ms (front view: lights off 2.05 ms, beams only 2.30, full 2.64), so instancing would save ~0.4 ms.
The pools' depth pass was the real cost (+3.1 ms per camera move for 37 draws), and that was the
repeated matrix updates: fixed by #71 (K).

**Stale housings in the pools' depth: measured, left as is (2026-12-09).** The depth is redrawn only
when a view's camera moves, so the 89 moving heads (of 156 fixtures in 竜胆祭) whose housings are
receivers keep the pose they had then (a #64 follow-up). Redrawing it whenever one of them pans or
tilts (tried on a branch, not merged) redraws it every frame during a song, +0.26–0.40 ms per frame,
and changed nothing on screen: a second of playback with a still camera, stale depth vs a fresh
redraw, was 0 px different in all 17 samples (BLAST!! front/back/top, then 14 moments across eight
songs in four views). The housings hang at each light's source, where no floor pool lands.

### E. Bake the members' bone rotations offline

Every frame the viewer decodes muscle values and runs `HumanoidSolver` for each member (Unity's
humanoid maths, on the CPU). That is deterministic, so `scripts/alst_export.py` could solve it once
per live and ship per-bone local rotations per frame (quantized, e.g. smallest-three 3 × 10 bits,
per chunk) next to or instead of the muscles. The viewer then just copies quaternions into bones.
That removes most of the ~10 ms update, makes scrubbing to any frame O(1), and moves work to the
exporter, where it is free. Keep the muscle path for live streams/debug.

Cheaper interim version: cache solved poses per member per frame in a ring buffer, so an A–B loop
only solves each frame once.

**Measured, not worth it (2026-12-09).** The solve is 0.23 ms per frame for 11 members (~3% of the
frame; see the re-measurement above). Baking it would need an exporter step, a new chunk format and a
re-export of every live for ~0.2 ms, and scrubbing is bound by chunk downloads, not the solve.

### F. Skip what's off screen or too small

- Member meshes have `frustumCulled = false` (skinned bounds don't follow the animation). Give
  each member a bounding sphere around the hips (updated per frame from the solved pose) and skip
  members outside the frustum: in fan cam or close-ups most of the group is off screen.
- Skip face updates (morphs, blinks, lip-sync) and outlines for members whose head covers only a
  few pixels; skip sub-bones the same way.

**Done in Light and Minimal (#67).** A quality detail (`cull`, Advanced "Skip unseen members"): each
member's bounding sphere is her solved joints plus 0.4 m and the props she holds, and `prepareView`
hides her in views whose frustum misses it (per view, so split and mirror keep their own); members
under 60 px tall in a view lose their outline pass there. A rig is culled only once it has been
drawn, so a costume that loaded out of view doesn't upload all at once on the frame she comes into
view. BGP 47:36, fan cam on the end member: 240 → 96 draws, render 4.2 → 2.1 ms; culling never
changed a pixel over ~480 test frames, the outline cutoff is the one visible change. Faces of far
members are already skipped by the `faces` "near" option.

**GPU warm-up (2026-12-13).** A costume, the venue (again once batched: BatchedMesh programs are another
variant), room props and hand props are put on the GPU before they're first drawn (`engine/gpuWarmup.ts`, as
pjsk.cleista.cc's MV player does): `renderer.compile` and a poll until the programs are ready (parallel where the
browser has KHR_parallel_shader_compile; stoppable, unlike `compileAsync`, which polls forever on a lost context),
then `initTexture` for their textures through one queue for the page, 8 ms and ~16 MB (estimated) per frame. A
member is drawn as her skeleton meanwhile. While LiveViewer's first-load cover is up the uploads aren't spread
(`uploadBudgetMs` Infinity: nothing plays, spreading would only lengthen the load), nor in a hidden tab. Geometry
buffers still upload on the first draw, and only the look shown (costume or plain) is warmed. Measured on BGP at
28:20 with headless Chrome (ANGLE/Metal, this Mac), three members' costumes swapped at once through the cast
(series 3013, not in the live): with the plain PNG/WebP textures (`?astc=0`, what browsers without ASTC load)
every one of five runs stalled three frames for 45–62 ms without warm-up; with it, four of five had no frame over
33 ms and one had a single 72 ms frame. With ASTC no frame went over 32 ms either way (compressed uploads are
quick, and the toon programs were already compiled for the members on stage). Weaker GPUs should gain more; not
measured there. `window.__liveStage.gpuWarmup = false` turns it off to compare.

### G. Skip bloom when nothing is bright

With threshold 1, bloom only changes pixels brighter than 1. The DMX state and the lighting tracks
tell us on the CPU whether anything can exceed 1 this frame (no lit fixture, no lightbake
intensity over 1, no member highlight over 1). If not, render straight to the canvas like
today's `bloom = false` path. Same image, no HDR target that frame.

**Measured, skipped (2026-12-09).** 竜胆祭, 13 moments across the live, front view, Game: bloom's
thresholded downsample was empty at 7 (nothing over 1, so bloom added nothing) and nearly empty at 5
more; only the lit BLAST!! frame was really bright (1.6% of it). Bloom's own cost measured −0.12 to
+0.56 ms, mostly 0.1–0.25 ms (noise level), so G saves ~0.15 ms on about half the frames. Not worth it:
detecting "nothing bright" on the CPU has to cover every source (DMX, lighting tracks, member
highlights) or glow silently disappears, and a GPU readback lags a frame; and the no-bloom path isn't
pixel-identical to the bloom path even where bloom adds nothing (34k–988k px differ, often a fixed
~238k, probably the half-float 2× MSAA target vs drawing straight to the canvas; not looked into), so
skipped frames would look slightly different. Phones and weak devices default to Light (bloom off).

### H. Move CPU work off the main thread

The DMX engine (`dmx.ts`), motion chunk decoding and, if E isn't done, the humanoid solve are pure
functions of t. Run them in a Web Worker and post compact typed arrays (bone quaternions, fixture
states) back each frame, double-buffered, so input and rendering never wait on them. Seeks become
"ask the worker for t" without frame hitches.

**Measured, not worth it (2026-12-18).** BGP 47:32, Game, headless Chrome on the M5 Max, desktop / 4× CPU:
- the DMX engine (`DmxEngine.update`): 0.2 / 0.7 ms per playback frame. Its renderer half (uniforms, meshes), 0.3 / 1.3 ms,
  has to stay with the scene. Light, what phones run by default, has the moving lights off: neither runs (only
  `DmxRenderer.setTime`, for the mirror ball's dots).
- a seek's catch-up (600 s back, 300 s on, 30 s back): 1.7–2.8 / 7–11 ms in one frame, already capped at `budgetMs`
  (12 ms) a frame.
- parsing a 60 s chunk once it's downloaded: motion 0.1 / ≤ 0.6 ms (typed-array views onto the download), lip ~0,
  sub-bones 0.3 / 1.4 ms. The gzip is undone by the browser's network stack, off the main thread already.
- the humanoid solve: E's 0.23 ms.

A worker would take at most ~0.7 ms off a phone-class Game frame in playback, and the one ≤ 12 ms frame after a seek
in Game, and nothing off Light, for a second copy of the engine's state posted across every frame. What H didn't list is
the main thread's largest cost on phones today: the members' cloth (`src/engine/cloth.ts`; BGP 47:32 on 2026-12-18,
phone class: 12 ms of a frame's 37 ms of CPU, frame 40 ms; desktop: 2.2 ms of 11 in the 2026-12-16 table). It is per
member and deterministic, so workers could step members in parallel, but its inputs are the posed bones and its outputs
go back into them before the draw: the frame would have to wait for the workers between posing and drawing, splitting
`update(t)` in two around an asynchronous hand-off. The bones can go across as transferred buffers (no copy); sharing
memory instead needs cross-origin isolation, which GitHub Pages can't send as headers (a service worker such as
coi-serviceworker can add them, and every cross-origin asset would then need CORP). Not attempted; it needs the user's
go-ahead (a worker architecture). Since 2026-12-29 the solver is WASM, 2.5× faster ("The cloth on WASM" above): 5.2 ms
of a phone-class frame's 18.4 ms of CPU, which workers could still run in parallel.

### I. Smaller, faster assets

- **meshopt / Draco geometry and KTX2 (Basis) textures** for the venue (~24 MB gzip today) and
  costumes (~10–11.6 MB each): smaller downloads, much faster GPU upload (no PNG/WebP decode on the
  main thread) and less GPU memory, so fewer hitches when members first appear. three.js loads both
  (`MeshoptDecoder`, `KTX2Loader`); gltf-transform can convert in the export scripts.
  Lossless versions don't gain much (2026-12-17, 3d_costume_1001102301; #196). Its ASTC 6x6 textures are 19.4 MB raw and
  3.58 MB as gzip (large empty areas). zstd supercompression of the same KTX2 levels, which three's `KTX2Loader` reads,
  takes the `_astc.glb` from 4.65 to 4.35 MB over the wire (−6%). Lossless meshopt (float attributes, no vertex reorder,
  since the cloth indexes vertices) makes the gzip bigger: 2.29 → 2.87 MB for the plain GLB. Its gains need quantized
  attributes, which three then reads as normalized integers. Real savings on the texture side need a lossy re-encode
  (Basis UASTC with RDO, ETC1S, or coarser ASTC blocks), which changes the game's data and the GPU memory.
  The story reader's costume bytes before line 1 are in story-reader.md, "What a part downloads before its first line".
  **What a costume is made of, and the lossless levers ranked** (2026-12-18, `scripts/costume_bytes.py`, local store
  checked against `gs://hasu-archive-assets` by MD5). Over the wire an `_astc.glb` is about 75% textures, 19% geometry
  (tangents, UVs, normals, positions, indices, in that order), 5% morph targets, 1% skin; for 3d_costume_1002102101,
  4.59 MB as gzip: textures 3.28, geometry 1.03, morphs 0.19, skin 0.06. Per ASTC costume, as share of its gzip download:
  1. **Brotli instead of gzip** (q11, 16 MB window; the same bytes once decoded, so no loader change): −21.5% on average
     over 40 random costumes (5.09 → 3.99 MB; 16–43% per file), −7.9% for the plain `<id>.glb` (3.00 → 2.76 MB; its WebP
     barely compresses). The window is what helps: gzip's 32 KB can't reach repeats across textures and meshes. zstd -19
     with a long window gets less (4.05 MB where Brotli gets 3.71 for 3d_costume_1001102101). Brotli output has no
     timestamp, so a re-upload of an unchanged file keeps its MD5 and directory version. **Adopted 2026-12-18:** GLBs are
     stored `Content-Encoding: br` (`upload_assets_gcs.sh` then, `upload_assets.py` since #755; `scripts/glb_brotli.py`; asset-server.md, "Downloading"),
     checked first on GCS, the CDN, Chrome and iPhone Safari with a test object. The 950 costume GLBs (11.13 GB raw)
     are 2.92 GB as Brotli, uploaded that way on 2026-12-19 (with the 950 split files below, 1.77 GB). With Brotli costumes, 104-ep3-part3 had 19.99 MB before line 1's stage instead of
     23.25 and was ready at 17.6 s instead of 19.9 (its gate still timed out); 103-ep17-part1 10.61 MB instead of 11.56,
     11.8 s instead of 12.2.
  2. **Mip level 0 of every texture deferred** (fetched after the first frame): −46 to −50% of the first download (six
     costumes, under gzip or Brotli). Not lossless while it lasts: the members show their half-size mips until the top
     level arrives. Split in two and both Brotli, the first part is 58–62% smaller than today's gzip `_astc.glb` (seven
     costumes, e.g. 4.92 → 1.85 MB, level 0 1.90 MB after it), 1.1–1.3% more in all than one file. Served that way,
     104-ep3-part3's costumes were in at 14.2 s instead of 27.2, its gate no longer timed out (ready at 16.3 s, 15.41 MB)
     and its 12 s opening played; 103-ep17-part1 was ready at 10.5 s (9.05 MB). In the reader at desktop size (2×)
     dropping level 0 changes 1.6–4.5% of a close-up's pixels, at phone size (390×844, 3×) 0.1–2.1%, almost all slightly.
     **Built 2026-12-18 (the user approved the look):** `scripts/export_astc_split.py` (run by `export_astc.py`) writes
     `<id>_astc_lo.glb` and `<id>_astc_mip0.glb`; `src/engine/deferredMip0.ts` puts level 0 back in place (each texture
     sharing the data disposed, given the full chain in a new Source, uploaded again where it's next drawn, one texture a
     frame). Checked: the split rebuilds every KTX2 of `_astc.glb` byte for byte (seven costumes, glTF JSON identical).
     Same frame, three ways (whole `_astc.glb`; lo with level 0 refused; lo + level 0): in the reader, 104-ep3-part3 line 4
     opened directly with the page clock frozen (desktop, 2×), the half-size frame differs from the whole one in 469,180
     of 2.17 M pixels and lo + level 0 in 0; in the choreo viewer, fes-20251031 paused at 900 s with the camera on a
     member's face, 628,019 and 0 of 4.65 M (two whole runs 0 apart). A frame where the half-size one doesn't differ
     (members off screen, under a cover, or too small for level 0) checks nothing: the first tries were such frames. On the throttled phone (a local build, costumes
     served as Brotli lo + level 0) 104-ep3-part3 was ready at 16.6 s with its opening played, and its three members'
     level 0 came 9–10 s after the stage, by the opening's end; 103-ep17-part1 was ready at 11.0 s.
     **On a slow connection, 256 px first (2026-12-19, the user's choice: "only on a slow connection").** Lower cuts of
     the first download, five costumes under Brotli (3.69 MB a costume whole): half size (`_astc_lo.glb`) 1.88 MB (51%),
     512 px 1.62 MB (44%), 256 px 1.15 MB (31%), 128 px 0.98 MB (27%); the costume without any texture data is 0.85 MB
     (23%), the floor. The same close-up with only the first download: half size and 512 px look like the full textures,
     at 256 px the costume's flower print and lace go blurry, at 128 px they smear (the face holds up: the eyes have their
     own small textures and the outlines are geometry). So `export_astc_split.py` writes a second pair,
     `<id>_astc_lo256.glb` (levels of 256 px and less) and `<id>_astc_top256.glb` (the rest, several levels a texture,
     `bufferViews` in its entries), and the viewers take it when `slowConnection()` (`src/engine/slowLink.ts`: under
     2 MB/s by the page's own downloads, the reader's existing `slowLink`, or data saver / 2g / 3g) says so, unless the
     site kept a copy of the other pair (`assetCache.ts storedCopy`, so a revisit doesn't download the costume again).
     Either pair is the whole costume's bytes; the bucket holds both (uploaded 2026-12-19: 475 costumes, both pairs; one
     `_astc_top256.glb` didn't arrive in the first transfer and was uploaded again). A lo GLB whose top-levels file 404s
     stays at its cut-down levels, so that costume's next loads take the half-size pair instead. A top-level download in flight is aborted when its
     costume is freed (a part change, a costume unloaded while seeking: checked with "Next part" mid-download, which
     plain #257 left downloading). BGP 47:32 on the throttled phone (`scripts/live_load.mjs`, production builds, two
     runs each, identical to 0.03 s): all 11 members drawn at 45.0 s with the half-size files, 31.1 s with 256 px (81 s
     with the whole `_astc.glb`), everything sharp at 85.3 s either way, 87.3 MB in all either way. Unthrottled, the
     viewer takes the half-size pair. The 256 px path's last frame (on-air close-up, after its top levels) is 0 px off the
     half-size path's. The reader, same phone (`story_load.mjs`), stage ready with the half-size files → 256 px:
     103-ep17-part1 12.3 → 11.6 s, 105-ep6-part5 9.3 → 8.9 s; 104-ep3-part3 timed out (15 s gate, opening skipped) in all
     three half-size runs and was in at 16.4 and 17.6 s with its opening played in two of three 256 px runs. In the third
     the music hold (`holdGlbs`) let the GLBs go only at its 10 s limit, though the music was in by 8.6 s (seen once in
     six runs, not explained). The reader gains less than the choreo viewer: a line shows one to three members, and
     104-ep3-part3 waits on its set (`ppadv106_clubroom.glb`, 3.2 MB) too.
  3. **The prefab's inactive meshes** (hidden by every viewer; `Hair_Ponytail_FesOnly`, `Loafer`, `EyeLens`): −0.1 to −7%
     under gzip, but only −0.1 to −1.7% under Brotli, whose window already finds the FesOnly ponytail in the normal one.
  4. **TEXCOORD_1** (the costume shaders feed `in_TEXCOORD1` zeros): −1.3 to −2.4% (gzip), −1.5 to −2% (Brotli).
  5. zstd-supercompressed KTX2 (−6% under gzip, above) and lossless meshopt (bigger) lose to Brotli on the same bytes.
- **Prefetch around the playhead and the loop region**: not done; the chunk loader keeps the chunks within 3 minutes
  of the playhead (`chunkCache.ts`).
- **Kept between visits** (#165, built 2026-12-19): the choreo viewer keeps what it fetches under `live/` (chunks,
  venues and their textures, props, items, the live's JSON) and the costumes in the Cache API, as the reader has since
  #216 (`src/assetCache.ts`; asset-server.md, "Asset versions and caching", for the budgets and what isn't kept). The
  issue's premise was half right: a versioned signer link is the same for a whole 6-day window (asset-server.md),
  so a desktop Chrome whose disk cache holds the files already didn't download them again; what re-downloaded was every
  browser whose HTTP cache doesn't keep them (iPhone Safari keeps little, and phones' caches are small) and everyone
  after the window rolls over. Measured with `scripts/live_cache.mjs` (production builds of main and of the change,
  served from the local store by `scripts/slow_network_serve.mjs --kbps 9000 --rtt 170`, the signer's redirects and the
  bucket's headers; iPhone viewport, CPU 4×, 3D stage on; fes-20260330 at 1100 s, B = fes-20251031; playback at 2×).
  "HTTP cache off" is `Network.setCacheDisabled`, the stand-in for a phone or a new link window; "on" is a profile on
  disk, a desktop Chrome. MB over the network, and when every member on stage had her model:

  | | HTTP cache off: main | with the copies | HTTP cache on: main | with the copies |
  | --- | --- | --- | --- | --- |
  | (a) 友達になれる場所 (1100–1358 s) as an A–B loop, passes 2 and 3 | 40.7, 43.9 MB | **3.1, 2.4 MB** | 3.1, 2.4 MB | 3.1, 2.4 MB |
  | (b) seek back 30 s after a minute, play 30 s | 0 MB | 0 MB | 0 MB | 0 MB |
  | (c) the same link again | 65.7 MB, 21.6 s | **2.0 MB, 4.7 s** | 16.1 MB, 8.2 s | **0.6 MB, 3.1 s** |
  | (d) A, B, then A again (the second A) | 65.7 MB, 22.3 s | **2.0 MB, 4.3 s** | 16.0 MB, 8.0 s | **0.4 MB, 3.1 s** |
  | first visit (4 runs each, a fresh profile) | 65.7 MB, 21.8–22.4 s (sharp 43.5–44.2 s) | 65.7 MB, 21.8–22.4 s (sharp 42.7–44.2 s) | 65.7 MB, 21.9–22.7 s (sharp 43.9–44.8 s) | 65.7 MB, 22.0–22.3 s (sharp 43.8–44.6 s) |

  - (a): main downloads each pass's chunks (22 MB) again and the costumes a phone freed 30 s after they left the stage
    (`RIG_IDLE_MS`); with the copies passes 2 and 3 are the audio alone. (When pass 1 hasn't finished its downloads by the
    wrap, at 2× on 9 Mbps, pass 2 finishes them: 23.4 MB in one earlier run, nothing downloaded twice.)
  - (b): nothing either way; the chunks within 3 minutes are still in memory and the costumes on stage stay loaded.
  - (c), (d): what's left is `audio.m4a` (`<audio>`, not kept) and the page's code; with the HTTP cache on, main
    downloads the costumes again because the revisit is fast enough that `slowConnection()` picks the half-size pair
    over the 256 px one it has (the copies' `storedCopy` keeps the first pick; it never matched the choreo viewer's
    unversioned costume URLs until this change).
  - What a visit stores: fes-20260330's first load 57.7 MB in 90 copies, the loop's song 86.9 MB, A and B 118.8 MB.
  - **Venue textures as lossless WebP** (2026-12-21; live-viewer.md, "Live venue"): the 35 venues' 826 embedded PNGs as
    lossless WebP and the GLBs Brotli-encoded, 543 → 352 MB over the wire; fes-20260330's venue 24.4 → 15.3 MB, fes-20251031's
    18.8 → 12.0. Every texture decodes to the PNG's pixels; frames from both builds' paths (iPhone: TextureLoader's <img>,
    desktop: ImageBitmapLoader) at 1100 and 2852 s differ by 1–12 px of 0.9–3 M, as two runs of the same files do, and iPhone
    Safari's WebKit decodes all 94 textures of stages 39 and 23 to the same pixels (WebGL readback, iOS 27 simulator).
  - **The venues' texture files as lossless WebP too** (2026-12-21): the 480 PNGs that JSON or code names (dmx, renderers,
    screens, effects, crowd, stage-fx), 41.0 → 26.1 MB; fes-20260330's first visit loads about 4 MB of them, so about 1.5 MB
    less. The exporters write WebP (`glb_webp_textures.save_webp`), `scripts/webp_live_textures.py` converted what the bucket
    had; the PNGs stay for older pages.
  - **Chunks gzip-encoded in the bucket** (#302, 2026-12-20; asset-server.md, "Downloading"): the same first visit
    downloads 6.9 MB of chunks instead of 16.5 (55.9 MB in all instead of 65.7), the song's first pass 9.2 MB of chunks
    instead of 21.9; what's stored doesn't change (the copies were gzipped already).
  - The frame after a load (paused at 1100 s, members, venue and crowd in view), same Chrome set-up: main's and the
    change's first loads, and the change's load from the copies, differ by 4–11 px of 2.96 M, 4 of them in the 3D view, as
    two runs of main do.
  - Two things on the test server that look like a slower first load and aren't (both noted in `live_cache.mjs`): a server that hasn't served the files yet compresses each on its first request (Brotli 11) and holds
    every request meanwhile; and the shaper's first burst can make `slowConnection()` pick the half-size costumes (members
    ~48 s instead of ~22 s), which main did in 5 of 29 loads too.

### J. Smaller things

- Upload uniforms only when values change (lighting tracks and DMX write ~300 materials per frame;
  most values are constant between cues). **Measured (2026-12-09):** the venue's renderer tracks are
  only ~0.07 ms (reset + apply, 竜胆祭 and BGP), and three already skips GL uploads of unchanged values.
  The cost was the members' avatar tracks (CharacterLighting): `AvatarTrackWriter` looked each
  property up by name per track, member slot and material every frame and cloned every saved
  original. **Done (#76):** a track's uniforms on a rig are bound once (`bindAvatarTrack`) and the
  originals reuse one copy per uniform: BGP 47:32, 11 members, `lighting.update` 0.42 → 0.34 ms per
  frame (median of three alternating runs), pixel-identical. A small win; most of the rest is the
  per-frame clip mixing and the save/restore of every written uniform.
- Share programs: give equal material configurations the same `customProgramCacheKey` so three
  doesn't compile duplicates (55 programs live at 47:32, 2026-12-07). **Measured (2026-12-18): nothing to share.** BGP
  47:32, Game: 87 programs live (the crowd, effects, flares and VLBs came since), from 87 distinct GLSL sources. The toon programs differ by real features (skinning, each face mesh's
  morph target count, double-sided), and three already reuses one program for equal configurations.
- Split view renders the scene twice. In Light/Minimal, render the back view at half resolution. Split view went with
  #118 (see Quality above), so there's no back view left to shrink.
- Longer term: WebGPU renderer with render bundles for the static venue. Not attempted: every custom `ShaderMaterial`
  (toon, lightbake, DMX, effects) would have to be ported to TSL.

### K. Work out the world matrices once per frame

**Done (#71).** Every `renderer.render()` recomputed all ~7,400 world matrices (~0.8 ms; drawing an
empty layer is 0.04 ms), and a frame has several renders: the pools' depth pass (one per cull side)
and split view's back view. `LiveStage.render()` now updates them once after posing and turns the
renderer's own update off for its passes; the mirrored view updates around its scale flip through
`updateWorld()` (the flag also stops the scene's own matrix, which holds the mirror). 竜胆祭 69:45,
Game: a camera-moving frame 6.07 → 2.94 ms, split view 13.67 → 5.13 ms, mirror 7.06 → 4.08 ms,
pixel-identical frames.

### L. Pose without forcing each member's whole model

**Done (#72, #73).** `applyPose` forced a world-matrix update of the member's whole model (~250
nodes) and each face bone's subtree to copy the body's spine/neck/head onto the face rig; the chain
walks `getWorldQuaternion` does are enough, and K covers the rest. BGP 47:36: 0.83 → 0.24 ms per frame
for 11 members, pixel-identical. #73 then replaced the viewer's own face follow with the story
reader's port of the game's `FaceBonesCopier` (`src/engine/faceBonesCopier.ts`): faces unchanged, and
the eyes now follow the stream's eye muscles like the game (they stayed straight ahead before).

### M. Skin the cast once per frame (story reader)

**Done (#162).** three updates each skeleton (bone matrices, bone texture upload) and geometry once
per `renderer.info.render.frame`, and every `render()` call is a new frame, so the story reader's
night-tint character mask (`storyPost.ts`) skinned the cast a second time. It now draws right after
the scene with the frame number stepped back by one. 105-ep5-part4 line 34, headless Chrome on the
M5 Max (2026-12-16): 0.50 → 0.28 ms GPU per frame at 786×442, 0.65–0.69 → 0.46 ms at 1704×786 (as
cheap as no mask), byte-identical frames.

### N. Leave hidden subtrees out of the world matrices

**Done (2026-12-18).** K's one update a frame still walked every node, and ~40% of them are hidden: the costumes a
member isn't wearing (each member's rigs stay loaded), members off stage, members `cull` hides out of view, the venue
while it's off. BGP 47:32 has 9,092 nodes, 3,601 of them under a hidden object. `LiveStage.updateWorld()` now updates
only the scene's visible top-level children; what poses a hidden rig brings the matrices it reads up to date itself
(the cloth updates its model, items and `getWorldQuaternion` walk their chains), and a rig shown again is updated in
the same frame's pass. `updateWorld` per playback frame, timed inside `update(t)` with the two versions alternating every
20 frames over 480 (a wrapper on `updateWorld` in the page; load average 20–40 that day):

| | before | after |
| --- | --- | --- |
| phone class, Light | 7.0 ms (p95 8.6), frame cpu 48.6 ms | 5.0 ms (p95 6.3), frame cpu 46.0 ms |
| desktop, Game | 1.6 ms (p95 2.2), frame cpu 16.7 ms | 1.2 ms (p95 1.7), frame cpu 16.4 ms |

Whole frames through `live_perf.mjs` moved within the day's noise (±3 ms between runs). Pixel-identical: playback
sequences rendered both ways in one page, compared every 10–20 frames: BGP 47:32 front, mirrored, fan cam (6 members
culled), the stream's camera for 10 s (Light, cuts and culling), members leaving (60:55) and coming back (64:26), on
Light and Game; 竜胆祭 69:45 playing and orbiting. 0 px everywhere (竜胆祭's first run of a page differs from its later
ones by the same pixels with or without the change). The deployed site and the branch through `compare_archive.py`
(BGP 2852, 2900, 3872, 4100 s): 0 px.

The rest of `updateWorld` is the visible members (~300 nodes each), which the cloth's own `model.updateMatrixWorld(true)`
has already worked out once that frame, and the static venue (2,422 nodes, none moving in Light; the moving heads in Game).

## 3. Minimal as the data saver on mobile data (decided 2026-12-08, built 2026-12-16 as Practice, #137)

Data, not GPU, is the cost on cellular. Stored sizes for fes-20260330: costumes 153 MB (22 ×
~7 MB), venue 25 MB, motion ~2.2 MB/min, sub-bones ~3 MB/min, audio ~1.2 MB/min. Today
`LiveStage.preload()` downloads **every** costume in the background after the ones on stage, so a
single 4-minute, 3-member song costs ~200 MB; with data saving it's ~35–40 MB.

Decisions:

- **Data saver is part of the Minimal preset**, not a separate setting. Minimal gains a
  `dataSaver` detail (also an Advanced checkbox, so "Custom" still works):
  - load costumes only for members on stage or entering within ~15 s (the existing lookahead in
    `update()`); skip the background preload of the rest;
  - no sub-bone downloads (Minimal already turns secondary motion off; make sure nothing prefetches
    them), smaller motion/lip prefetch window;
  - never auto-load the venue; if the user turns the 3D stage on themselves, respect it.
  Accepted trade-off: there's no "game visuals but save data" combination short of Custom.
- **Auto-default to Minimal on metered connections** (only while the user hasn't picked a
  quality themselves; store a `qualityChosen` flag):
  - Android Chrome/Edge: `navigator.connection.type === "cellular"`, `saveData`, or
    `effectiveType` 2g/3g. Listen for `connection` `change` (Wi-Fi ⇄ mobile data) and switch
    while the user hasn't chosen.
  - **iPhones / browsers without `connection.type`** (Safari, Firefox, desktop Chrome): on a
    phone (`(pointer: coarse)` + `userAgentData.mobile` / UA), show a one-time prompt: "On mobile
    data? Use Data saver (Minimal)" with Yes / No; remember the answer.
  - Whenever the viewer switches by itself, show a dismissible notice ("Data saver on (mobile
    data) · Turn off") so nothing changes silently.
- **Separately, for everyone:** a path-keyed Cache API layer for motion, sub-bones, lip-sync and
  GLBs (signed URLs change on every request, so the HTTP cache never hits and loops re-download). Built 2026-12-19
  (#165; section 2.I, "Kept between visits", where the premise is corrected: versioned links are stable for 6 days).

What was built (2026-12-16, #137; `src/live/dataSaver.ts`, `LiveViewer.tsx`). The preset called Minimal above is
Practice in the Quality menu:

- A concert on a touch screen shows Practice while `navigator.connection` says mobile data (`type` cellular or
  `saveData`; `effectiveType` 2g/3g only for links other than Wi-Fi / Ethernet, as it moves with a busy Wi-Fi's speed),
  switching both ways on `change` (none / unknown, a moment without signal, keeps the last value), with a notice each
  time ("Data saver on (mobile data) · Turn off", "On Wi-Fi: data saver off"). Computers aren't switched (the decision is
  for phones; they'd still preload every costume).
- A phone whose browser doesn't say (iPhone Safari, Firefox; `(pointer: coarse)` + `userAgentData.mobile` or a
  Mobi/iPhone UA, so not iPads) is asked once over the first load: "On mobile data?" with Save data / No thanks. The
  stage loads as Practice until the answer, so the venue isn't fetched before a No. A remembered yes shows the notice ("Data
  saver on · Turn off") on each visit.
- `live-viewer:data-saver` holds the answer; "0" also when a quality is picked by hand (the Quality menu, Advanced,
  Practice mode or P, Turn off; on concerts, as With×MEETS keeps its own quality): from then on the data saver doesn't decide on that device. Plays the role of the
  plan's `qualityChosen` flag: `live-viewer:practice` couldn't, as it's saved on every visit.
- No `dataSaver` detail or Advanced checkbox: on a phone Practice already is the data saver. Phones load only the
  costumes around the playhead (`LiveStage.lowMemory`, the 15 s lookahead), Practice's lights off keep the venue
  unloaded (a 3D stage turned on by hand is respected), secondary motion off stops sub-bone prefetching, and the motion
  and lip windows are already the chunk under the playhead and its neighbours (`chunkCache.ts`).
- Measured on fes-20231030 (Android layout, 60 s playing from 600 s, local assets): 14.9 MB on Light (phones' Auto
  default) vs 8.3 MB with the data saver; the difference is the sub-bones (6.6 MB/min there). The plan's 200 MB vs
  35–40 MB compared a computer's background preload, which phones haven't done since lowMemory.
- Not done: With×MEETS (no Practice there; phones open it on Light). The Cache API layer (the last decision above) was built
  on 2026-12-19 (#165).

Effort: detection + defaults + prompt + notice ~half a day; lazy costumes / no sub-bones / no venue
autoload small; Cache API layer medium. Depends on the Quality presets (PR #30).

## Suggested order

| # | Item | Impact | Effort | Fidelity risk |
| --- | --- | --- | --- | --- |
| 1 | ~~A. Render on demand while paused~~ **done (#38)** | high (most practice time is paused) | low | none |
| 2 | ~~B. Scrub LOD~~ **done for the cloth (#167)**: phone-class scrub p95 70.7 → 46.2 ms; bloom, pools and resolution measured, no gain | high for scrubbing | low–medium | none at rest (a click's frame) |
| 3 | ~~Quality presets + Auto (section 1)~~ **done (#30, Auto #43)** | high on weak machines | medium | opt-in |
| 4 | C. Batch the venue: ~~untracked renderers, depth pass~~ **done (#64)**; ~~track-driven ones~~ measured: 43 fewer draws, no faster (slower on 竜胆祭), left out | medium (camera moves) | low | none |
| 5 | ~~K. World matrices once per frame~~ **done (#71)** | high (camera moves, split view) | low | none |
| 6 | ~~L. Posing without whole-model matrix updates~~ **done (#72, #73)** | medium (every frame, scales with members) | low | none |
| 7 | ~~F. Skip unseen members, tiny members' outlines~~ **done in Light/Minimal (#67)** | high in close-ups | low–medium | outlines only |
| 8 | ~~Redraw the pools' depth when the moving lights move~~ measured: invisible (0 px in 17 samples) for +0.3 ms per frame, left as is (D) | | | |
| 9 | ~~G. Skip bloom when nothing is bright~~ measured: ~0.15 ms on half the frames, not pixel-identical, skipped (G) | | | |
| 10 | ~~Lighting tracks (J)~~ **done for the avatar tracks (#76)**: 0.42 → 0.34 ms; the venue's renderer tracks are ~0.07 ms | low | low | none |
| — | ~~E. Baked bone rotations~~ measured, not worth it; ~~D. Instanced beams/pools~~ measured, ~0.4 ms, set aside | | | |
| 11 | ~~H~~ measured: ≤ 0.7 ms a phone-class Game frame, nothing in Light, left out; I (#196); ~~rest of J~~ measured: no duplicate programs, split view gone | varies | varies | none |
| 12 | ~~N. Hidden subtrees out of the world matrices~~ **done (2026-12-18)**: phone-class `updateWorld` 7.0 → 5.0 ms per frame | low–medium (every frame) | low | none |

Ruled out: **half-resolution pool depth** (the game's `_LowResolutionDepthTex`). Measured no gain
here (7.6 vs 7.8 ms per pass) because the pass is draw-call-bound, and it would add slight halos at
pool edges. Revisit only together with C.
