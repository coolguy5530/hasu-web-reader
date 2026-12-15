# Project Sekai cast swap (`src/engine/castSwap/`)

A reader setting ("Project Sekai cast", `src/components/CastPanel.tsx`, stored in localStorage by
`src/castSwapStore.ts`) puts a PJSK 3D model in place of a Hasu character. A `?cast=<charId>:<model>,…` link
sets a cast for that visit only (not saved): the front page's Project SEKAI stamp opens 103 Episode 1 Part 1
that way (`PJSK_CAST` in `src/Home.tsx`). The models are in the bucket's public `pjsk/` folder
(`pjsk/models.json`, docs/asset-server.md).

Until 2026-12-13 this lived on the `pjsk-cast-swap` branch, built separately into `/hasu-web-reader/pjsk/` and
reading `pjsk/` with a dev key; `public/pjsk/index.html` now forwards old `/pjsk/` links to the reader.

- **Data**: `scripts/pjsk_fetch.py` (uv group `pjsk`) pulls raw bundles from PJSK's **EN official
  CDN** (handshake + app/asset version from Sekai-World's `sekai-master-db-en-diff/versions.json`;
  no account). The CDN's bundle index needs a logged-in session, so bundle names come from the
  storage.sekai.best mirror listing (`ls`, JP bucket) and dependencies from each bundle's
  `AssetBundle`. Bundles are stored de-obfuscated in `data-inspect/pjsk/bundles/` and need
  `UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"`. Layout: body
  `live_pv/model/characterv2/body/<cc>/<nnnn>/<figure>` (prefab `body`, figure =
  `gameCharacters.figure` + `breastSize`, e.g. `ladies_m`), head `…/face/<cc>/<nnnn>` (prefab
  `face`), expression presets `virtual_live/performer/facial/<cc>_<name>_NN` (one blendshape clip
  each; bindings are the Mesh channels' `nameHash`).
- **Export**: `scripts/export_pjsk_model.py` (reuses `export_costume.py`'s exporter) merges body and
  head into `pjsk/3d/model/<id>/<id>.glb` and lists it in `pjsk/models.json`. The head rig repeats
  the body's spine with zero offsets, so head meshes are bound to the body's bones by name and
  rebound with the gap between the two Head bones. Models keep PJSK's native size (~0.98 m).
- **PJSK Avatars are Generic** (no humanoid muscle data), so Hasu's muscle clips can't be solved on
  them. Instead, following Cleista's uma.cleista.cc (`js/mv/uma-retarget.js`), the Hasu character
  stays loaded with its meshes hidden and keeps running motion, look-at and expressions; each frame
  `pjskRetarget.ts` copies its bone rotations onto the PJSK rig through a per-bone rest correction,
  and `pjskFace.ts` maps its blendshape weights onto PJSK's `BS_*` shapes. **This hand-rolled
  transfer is allowed for this feature only**; don't reuse it elsewhere (CLAUDE.md's ground rules
  still apply).
- Size: the stand-in's own height (`gameCharacters.height`, models.json `heightM`). The replaced
  character's rest hip height (an option until 2026-12-13) made them far too short: PJSK torsos are
  shorter, so heads sat well below the Hasu cast's. Measured in 10300101: at hip height Minori's/Haruka's
  heads sit ~19 cm below Kaho's/Sayaka's (hips-to-neck 0.28 m vs 0.45 m), so the story cameras' close-ups
  crop the face; at PJSK height the heads land near the Hasu heads and every sampled shot frames like the
  original. The height scale is the game's: `CharacterModel.Setup` (JP 7.1.1 RVA 0x5443744) sets the
  model's `Position` node to `localScale = height * 0.01` (`ModelUtility.CreateCharacterModel` 0x508DCD8),
  i.e. the native ~0.98-unit model times 1.58, not scaled to 1.58 m tall (so ~1.55 m).
- **Body motion is Unity's humanoid retargeting** (user-approved after a hand-written arm IK pushed
  fingers into faces): `scripts/pjsk_bake_motions.py` runs `tools/unity-retarget/` (headless Unity
  2022.3.62f2, the Hasu bundles' version; needs a Personal license signed in through Unity Hub).
  `RetargetBake.cs` builds a humanoid Avatar per PJSK model with `AvatarBuilder` (Hasu -> PJSK bone
  map, skeleton from a skeleton-only copy of the GLB, since glTFast fails on its morph targets),
  loads the motion's clips from the game's own iOS bundle (through its AnimatorController; prefix
  stripped), plays them through a PlayableGraph with Unity's humanoid IK on the clip's recorded hand
  goals (`HandGoalsIK`: goal weights 1, `SolveIK`; `SetApplyPlayableIK` alone does nothing), and
  records the 52 humanoid bones + hip at 30 fps -> `pjsk/3d/motions/<model>/<motion>.glb`. Breathing
  is baked without IK; grip layers aren't baked. ~0.3 s per model x motion; 46 MB for part 1's 100
  motions x 2 stand-ins. Checked against the original at 10300101 0:37 (finger by the chin) and 7:50
  (fists on the collar): the plain rotation copy and Unity's retarget without IK both cross the
  hands or touch the face; with the clip IK goals both match the original.
- **Live recordings get the same treatment offline** (`tools/unity-retarget/Assets/Editor/LiveBake.cs`,
  2026-12-15). A live stream carries muscles but no IK goals, so the goals come from the performer's own game
  Avatar: the stream's pose on it gives each hand's goal (`AnimationHumanStream.GetGoalPositionFromPose` /
  `GetGoalRotationFromPose`), taken relative to the body (`bodyLocalPosition` is per unit of humanScale, the goals
  are in metres: multiply the body by humanScale) and scaled by the stand-in's humanScale. The stand-in then takes
  the same muscles and Unity's IK solves its arms to those goals. Checks: on Kaho's Avatar the goals from a story
  clip's pose equal the goals it recorded (0.00 cm, 0.00°, mot_00_01520), so a pose's goals are what clips record.
  Traps: the game prefabs' Animators cull (`CullUpdateTransforms`) and give a PlayableGraph no humanoid stream in
  batch mode (use a fresh Animator); `MuscleHandle.GetMuscleHandles` is in HumanTrait order but names the finger
  muscles `LeftHand.Thumb.1 Stretched` (HumanTrait: `Left Thumb 1 Stretched`). First use: Megumi's 「ド！ド！ド！」
  practice clip (live `wm-20240406-dododo`) on Airi. Narrower PJSK shoulders (Airi 17.6 cm vs Megumi 23.6) had
  closed her fists together; with IK her wrists are 9.4 cm apart at 561 s (copy: 6.5, Megumi: 9.2), and both
  wrists land on their goals in 95% of frames within 0.002 model units. Recipe (local, nothing uploaded): sample the
  member with `__liveStage.store.sample(cid, t)` at 60 Hz (muscles, body position, body rotation) into the stream
  JSON; strip the 2-byte prefix from her costume's body FBX bundle (the costume prefab's Avatar dependency); make
  the stand-in's skeleton-only GLB as `pjsk_bake_motions.py` does; run `LiveBake.Run`; in the page, set the
  stand-in's `CastSwap.bodyPose` to write the baked local rotations (Unity -> glTF `(x, -y, -z, w)`, the Hip left to
  the copy and `posedInWorld`) at the stage time. Not wired into the viewer: a live has no baked files yet.
- The PJSK Avatars use the game's own Avatars' limb settings (`upperArmTwist 1, lowerArmTwist 0,
  upperLegTwist 1, lowerLegTwist 0`, read from every Hasu body Avatar checked), not Unity's defaults
  (0.5), so roll is split like the humanoid the motions were made on (`BAKE_VERSION` 2;
  `<model>/bake.json` records each motion's version and older ones are baked again).
- Hand props (`キャラ小物`, `ModelAttachItemHandler.Attach` on a humanoid hand) go in the stand-in's
  hand: `castSwap.itemParent` puts them in a holder under the PJSK wrist, scaled back to the Hasu
  bone's size and turned by Q = postQ_pjsk · postQ_hasu⁻¹ (Unity's normalized humanoid hand frames;
  `RetargetBake.HandFrames` measures it per Hasu rig and stand-in with `HumanPoseHandler` in the
  zero human pose, using the rig's game Avatar from its body FBX bundle, found through the costume
  prefab's deps -> `<model>/hands.json`, glTF axes). Comparing the two *hands* in body space over
  random muscle poses differs by up to ~9°: `RetargetBake.HandDrift` (one muscle at a time) shows
  every muscle turns its bone by the same angle on both Avatars (limits match), and the difference
  comes from the torso (Chest bend/side/twist 4.7–6°, Spine/UpperChest 1–2.5°, shoulders ≤2.3°, arm
  and hand muscles <1°): Unity derives each muscle's axes from the Avatar's own rest bone
  directions, so the same chest bend turns about slightly different axes on the two torsos. That's
  the bodies posing slightly differently, not the prop frame, which is the pose-independent postQ
  relation measured at zero. Falls back to the retarget's
  rest correction C⁻¹ for an unmeasured rig. Checked on 103-ep2-part2's phones, 103-ep2-part1's mic
  and 103-ep1-part5's document.
- In the reader, the stand-in is its own `MotionHost`: StageCanvas's `applyCharacterMotion` waits for
  the Hasu clips and the baked ones, then starts both on the same frame, so storyMotion.ts runs the
  same switches, blends and breathing on both. Look-at carries over as the model-space turn it adds
  to each spine/neck/head bone on the Hasu rig (`StoryLookAt.lookBones`), undone before each mixer
  update like `StoryLookAt.restore`. The bone-by-bone rotation copy (`pjskRetarget.ts`) only covers
  motions that aren't baked, and the live viewer, which plays no baked motions.
- Outline: checked against the JP 7.1.1 client (`SekaiCharacterOutlinePass.UpdateOutline`
  0xABD49F8, `SekaiCharacterAmbientLight` .ctor 0x543749C and its one `Core/Common/Light/` prefab):
  width min/max, distance range, FOV curve, black outline colour and blending 0.5 all match; the
  distance is world metres and the width object space (scaled with the model), as the reader does.
- `CAST_PRESETS` (`src/castPresets.ts`, plain data shared with the batch below) pins the one-to-one
  cast, "Hasu × Project Sekai": all 12 members and Sachi (Kaho → Minori, Sayaka → Haruka, Megumi → Airi, …).
- Eyes: PJSK has no eye bones; `pjskFace.ts` reads the Hasu eye bones' angle as Unity eye muscle
  values (the Hasu Avatar's limits, In-Out ±20°, Down-Up −10°…+15°) onto `BS_look.*`.
- **Shaders**: the Android `shader/live` bundle keeps every variant as GLSL ES 3.0 (HLSLcc), so
  `scripts/pjsk_shader_to_glsl.py` only adapts inputs (uniform blocks off, three's skinning/morph
  for `in_*`, Unity matrices from three's) and writes `src/engine/shaders/pjskToonGame.ts`.
  The shader blob is LZ4 per platform (index 0 = GLES3, `platforms` 9) and starts with a count and
  12-byte (offset, length, segment) entries; each pass's `m_PlayerSubPrograms` maps keyword sets to
  blob indices. `pjskMaterial.ts` feeds material values from `extras.unity` and neutral `_Sekai*`
  stage globals (the story light is shared with the Hasu toon shader).
- Each pass's `m_PlayerSubPrograms` mixes GLES3 (`m_GpuProgramType` 4) and SPIR-V (25)
  subprograms; a SPIR-V one's blob index points into the Vulkan blob (platform 18). Toon-v3's
  **Outline pass is Vulkan-only**: `scripts/pjsk_spirv.py` decodes Unity's SMOL-V streams (a port
  of aras-p/smol-v's decoder; locally built binaries can't run on this machine) and disassembles
  them with Khronos's grammar JSON; uniform names come from the pass's parameter blob
  (`m_ParameterBlobIndices`, name + byte offset). The outline is ported onto the GLES3 Base program
  by the converter (normal or `_OUTLINE_SECOND_NORMAL` tangent-space direction from uv1/uv2,
  camera-distance width from `_SekaiOutlineWidth/_SekaiOutlineFactor`, colour
  `mix(outlineColor, lit, blending)`).
- CPU-side values, all from the game's code (JP RVAs in `pjskMaterial.ts`): face SDF
  (`CharacterModel.SetupFaceShadowAction`; PJSK's light transform points *at* the light, see
  `SekaiDirectionalLight.Update`), `_FaceFront`, hair `_HeadPosition` (`SekaiCharacterHair`), outline
  globals (`SekaiCharacterOutlinePass.UpdateOutline` + the renderer's `SekaiCharacterOutlineFeature`
  settings in the APK's `globalgamemanagers.assets`), ambient/outline colour defaults
  (`SekaiCharacterAmbientLight` .ctor/Reset).
- **Spring bones**: PJSK's hair/skirt physics is UTJ SpringBone (UnityChanSpringBone release 1.1,
  MIT): a `SpringManager` on Neck (hair, head prefab) and on Hip (skirt, bust, accessories, body
  prefab), `SpringBone` / `Sekai.SekaiSpringBone` on each `EX_*` bone (pivot = its `*_offset`
  parent), `SpringSphereCollider` / `SpringCapsuleCollider` on `CL_*` nodes. PJSK's build is
  upstream's code (checked: UpdateDynamics, UpdateSpring, ApplyAngleLimits); the extra
  `isSumOfForcesOnBone` gate defaults to true. `ModelUtility.SpringBoneSetup` (0x4EC5CFC) appends
  body colliders to head bones by `colliderFlag` bits 0–5 = names starting `CL_Hip`, `CL_Chest`,
  `CL_Left_Arm`, `CL_Right_Arm`, `CL_Left_Elbow`, `CL_Right_Elbow` (the order of its 12 lambdas;
  e.g. flag 6 = Chest + Left_Arm, even on right-side strands). The exporter writes them as node
  extras (`utjSpringManager` / `utjSpringBone` / `utjSpringCollider`, references by `utjNode`
  index, flags already resolved); `utjSpringBone.ts` is a port of upstream, **the second
  hand-rolled exception the user approved, again for this feature only**. It simulates in world
  space with lengths and forces times the model's scale (exact similarity: a 1.64× model moves like
  the native one), uses fixed 1/60 s steps from real frame time, and resets when a character
  jumps (a manager node moving > 0.15 model units or turning > 30° in one frame). Every model has
  one manager on Neck (hair, plus ribbons on airi/emu/mizuki/rin) and one on Hip; all have length
  limits and ground collision off and no panel colliders. `dynamicRatio` (0.5) never applies:
  `SetupSpringBone` marks no bone as animated, so UpdateDynamics passes 1.
  **Reader-only hair collision** (`readerCollision`, on in the cast swap, user-approved; off =
  exactly the game): the game's colliders suit PJSK's standing dances, but Hasu's tilted/seated
  poses pushed strands into the chest and arms (UTJ only tests tips, and e.g. Ichika's right
  strands only get the *left* arm). So every bone of the Neck manager also gets the torso
  (`CL_Chest`, `Spine`, `Waist`, `Hip`) and arm/forearm capsules, and the bone's whole length is
  kept out (closest point of the bone to each collider axis, turned about its head; run again
  after the angle limits so the body wins). Torso colliders a strand already overlaps in its
  modelled rest shape are skipped (otherwise Shiho's back hair flares 28°).
  Headless check, `scripts/pjsk_spring_check.ts` (bundle with esbuild, usage at the top):
  `all <model dir> [scale] [fix]` (every model: rest + hip sway, NaN, scale invariance) and
  `pose <glb> rest|seated|tilt25|tilt-40 [fix]` (tips / bones inside colliders).
- **Helper bones and constraints** (`sekaiRigDriver` in `castSwap.ts`, run each frame after the
  retarget and before the face and springs): the body and face prefabs carry `Sekai.ExtraBone`
  components and Unity Aim/Position/Rotation/ParentConstraints, which the game runs after the
  animation. `export_pjsk_model.py` (`sekai_rig`) writes them as node extras with Unity-native
  values: `pjskExtraBone` (`reference`, `coefficient`, `axis`, `rotationOrder`,
  `defaultEulerAngles`; every body has ArmRoll −0.6 × Arm and ForeArmRoll +0.5 × Wrist about X in
  order ZYX, EllbowSupport −0.5 × Elbow about Y in order XZY, defaults 0) and `pjskConstraints`
  (type, weight, sources as `utjNode` indices, rest and per-source offsets, aim/up vectors, world-up
  type and object). Disabled components and ones outside the exported prefabs are left out. The
  helper's angle is the reference bone's local Euler angle about the axis in `rotationOrder`, minus
  the default: inferred from the fields (Cleista's loader uses a swing-twist angle), not checked
  against PJSK's client code, which wasn't at hand. In the 26 models: 167 AimConstraints (all
  ObjectRotationUp), 57 Rotation, 19 Parent (single source), 13 Position. Without them the arms look stiff (no forearm roll) and skirts don't follow the legs: Airi's
  costume has 8 AimConstraints turning the `*_skirt_01_offset` roots toward the knees (weights
  0.25–0.7), plus 3 hair RotationConstraints. Models exported before 2026-12-14 have no rig extras
  and play without them.
- **Live viewer**: `live.html?…&pjsk=<charId>:<model>[,…]` (e.g. `1023:07airi`) runs the same swap
  in `LiveStage` (`setPjskCast` / `syncPjsk`): the stand-in is added to the scene, follows the
  hidden rig's visibility and per-view culling, hides lens flares (`markOccluder`), and updates
  after the pose and face with the stream's time step. The hidden rig's outline shells stay off
  (`prepareView`), and so does its cloth. The member's model stays at the origin, with her stage
  position in the hips, so the swap runs with `posedInWorld`. The stand-in's hips follow hers 1:1
  across the floor, at its own rest hip height. Scaling the whole hips offset, as the story reader
  does, moved a member off her mark by the bodies' ratio (5% at x = 4 m is 20 cm). The GLBs are loaded once per stage, and
  a stand-in's GPU memory is freed when it leaves. Live costumes use other bone prefixes
  (`MegTwA_`), so the retarget and eye look find the body by `hasuBodyPrefix` (the `<prefix>Hips`
  with a `<prefix>Spine_01` child). The face SDF reads the head's Unity yaw through
  `unityWorldMirror()`: the live world is x-mirrored, the story's z-mirrored, and assuming the
  story's mirror lit the face from the wrong side.
- **Live: the stream on the stand-in's own Avatar, with Unity's hand IK** (2026-12-15, `src/live/pjskHumanoid.ts`,
  `handIk.ts`; the hand IK is a CLAUDE.md exception the user approved, checked against Unity). The bone-by-bone copy
  gave a narrower PJSK body the performer's arm angles, so clasped hands merged (Airi's shoulders 17.6 cm apart,
  Megumi's 23.6; at the end of the 「ド！ド！ド！」 practice clip her wrists were 6.5 cm apart against Megumi's 9.2).
  Now, when `pjsk/3d/model/<id>/<id>_avatar.json` exists, `CastSwap.bodyPose` solves the stream's muscles on the
  stand-in's Unity-built humanoid Avatar with the viewer's HumanoidSolver (Unity's HumanPoseHandler: every bone
  within 0.045°, hips 0.32°), then moves the arms so the hands reach the goals the performer's own pose gives
  (Unity's `GetGoalPositionFromPose` / `GetGoalRotationFromPose`, which equal what a story clip records): the hand
  relative to the body position in the body frame per unit of humanScale, and its normalized rotation. The IK
  (measured on Unity's output: only the upper arm, lower arm and hand move) bends the elbow in the arm's plane, swings
  the upper arm onto the goal and sets the hand's rotation; near full extension the hand stops short as Unity's
  `armStretch` soft reach does (bones never lengthen). Against Unity on the clip's 733 frames
  (`scripts/check_hand_ik.mjs`, from LiveBake's output): every arm bone within 0.31°, median 0.00°; the wrists now
  9.4 cm apart. The avatars come from `scripts/export_pjsk_avatars.py`, which writes skeleton-only GLBs into
  `tools/unity-retarget/`, runs `LiveBake.ExportAvatars` (AvatarBuilder with the game Avatars' twist settings and
  armStretch 0.05) and reads the asset bundle with `export_live_avatar.py`'s code. Getting the solver to agree on PJSK
  bodies took two fixes that also apply to the game's Avatars (docs/story-reader.md, `MASS_POINT` and the body
  frame). A model without the file keeps the copy. Placement is unchanged (`posedInWorld`).
- Not done yet: the stage `SekaiDirectionalLight` shadow colour/threshold (still Cleista's
  0.40625), the Eyelash pass, the heel offset (`Position/OffsetValue`).
- Export gotcha (fixed in `export_costume.py`): lossless WebP drops RGB under alpha 0 unless saved
  with `exact=True`; PJSK's `_ValueTex` (and possibly Hasu control maps) store data there.

## Project Sekai series batch (`scripts/pjsk_series.ts`)

Every part with the fixed cast (`src/castPresets.ts`, all 12 members + Sachi; NPCs share character
id 0 and stay as they are), in story order from 103-ep1-part1: fetch the part's assets from the
bucket, bake its motions (above), render (`render_story.ts`, docs/story-reader.md), upload to YouTube as
unlisted with an external uploader (`$YOUTUBE_UPLOADER_DIR/scripts/youtube_upload.py`), add to the series
playlist (`scripts/youtube_playlist.py`, its own token with the `youtube` scope: run `auth` once), copy
new baked motions to the bucket, delete the MP4. State in `.inspect-tmp/pjsk-series/manifest.json`
(failed parts retried 3 times; the 8 parts without English are skipped). `--max` uploads per run:
YouTube's default API quota is ~6 uploads a day. Run it by hand per batch (the user's choice);
`scripts/launchd/install.sh` would install a daily 03:00 LaunchAgent for the checkout it's in
(`run_pjsk_series.sh` sets PATH; logs in `.inspect-tmp/pjsk-series/logs/`).
`youtube_playlist.py privacy --privacy unlisted --video …` switches existing uploads (the API accepted
unlisted for this project's uploads on 2026-12-10).

## Known gaps

- The same model cast for two characters shares one face-shadow / hair state (`PjskShaderState` is per loaded GLB),
  so one of them gets the other's face lighting.
- In the live viewer: hand props stay on the hidden rig's hands; the concert's avatar lighting tracks and DMX don't
  reach PJSK materials; there is no cast picker (URL only); only the default `0001` outfits are exported.
- The story reader's swap copies root-space rotations for motions not baked yet (the live viewer solves muscles on the
  stand-in's Avatar with hand IK); PJSK skeletons have shorter torsos, so those poses that touch the body (hands on hips,
  arms crossed) can clip or float. Hand IK in the live viewer covers the hands only: hands on the body (hips, chest)
  aren't goals Unity's IK keeps relative to the body surface either. The Hasu → PJSK expression table (`pjskFace.ts`) is
  hand-made.
