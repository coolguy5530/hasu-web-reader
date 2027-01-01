# The story reader

How the bilingual 3D story player (`index.html`, `src/App.tsx`, `src/components/StageCanvas.tsx`,
`src/engine/`) turns the game's story data into what's on screen: costumes, motions, expressions,
materials, audio, the story scripts and their commands, the compiled scenario JSON, translations,
bookmarks. Method RVAs here are the 5.0.1 client's unless marked 5.1.0 (`docs/game-data.md`, "The
game's code").

## Costumes, motions, materials, audio

**Costume GLBs** (`scripts/export_costume.py`, from the prefab bundle and its dependency closure; the
choreo viewer loads the same files since #121).
Body skeleton bones are `<Chr>DeA_*` (e.g. `KahDeA_Hips`). The face is a separate rig
(`<Chr>_Spine_03/Neck/Head`, eye bones) under `3d_face_<id>`, a **sibling** of the body, not its
child: `Inspix.FaceBonesCopier.LateUpdate` (RVA 0x4F4A440) copies the body's UpperChest world
position/rotation onto `<Chr>_Spine_03` and the local rotations of Neck, Head and the eyes onto
the face bones every frame (`src/engine/faceBonesCopier.ts`; the exporter records the pairs as
node extras `faceBonesCopier`). The choreo viewer runs the same copier with the same recorded pairs (the
eyes follow the stream's eye muscles). Its old exports (`export_live_costume.py`, until #121) hung the
face root under the body's Head and didn't record the pairs. Face/Brow/EyeShadow are skinned to `<Chr>_Head`; the Eye mesh is
one-bone-per-vertex (a blend-index channel and no weights: each iris follows its eye bone).
The GLB keeps the complete Unity material in `material.extras.unity` (shader, keywords, floats,
colours, texture slots), each renderer's root bone (`extras.rootBone`) and the prefab's inactive
objects / disabled renderers (`extras.active` / `rendererEnabled` = false, hidden by the reader),
plus what the choreo viewer reads: each renderer's `meshCategory` (CharacterMeshReference), glTF
`alphaMode` / `doubleSided` / `occlusionTexture` for its plain look, and `<id>_materials.json`.
Blendshapes are sparse morph targets (normals only where a shape has them): with the textures as WebP, a
costume is about 3.6 MB raw (2.3 MB gzipped) where the dense story export was 9.5 MB (2.35 MB) and the
live one with PNG textures 6.6 MB (5.3 MB), for 3d_costume_1001103101.
Every costume in the store is an `export_costume.py` export (generator "hasu-web-reader
export_costume.py" 2.0, all dated 2026-11-26 or later), so the old material path for
hamproductions-derived GLBs (meshes named `*_outline`, `createUberToonMaterial`) no longer runs for
costumes.

**Costume prefabs and MonoBehaviours (`3d_costume_<id>`).** While `__scsch0NN<chr>dea.fbx` holds
only the bare body FBX (`GameObject`, `Transform`, `SkinnedMeshRenderer`, `Mesh`, `Avatar`), the
assembled costume bundle `3d_costume_<id>` (e.g. `3d_costume_1001103101` for Kaho's uniform: 248
Transforms, 58 `MonoBehaviour`s, 13 `MonoScript`s, 19 dependency bundles) combines the body FBX,
face FBX (`__scsch011kah_face_normal.fbx`), materials, and runtime Unity components:
- **Secondary physics (`MagicaCloth2` assembly `MagicaClothV2`):**
  - **Hair, necktie, and collar (`clothType: 1` = `BoneCloth`):** 6 `MagicaCloth2.MagicaCloth`
    components on `Extension_MagicaCloth_{FrontHair,BackHair,SideHair01,SideHair02,Necktie,Collar}`
    drive the `SP_*` spring-bone chains (`rootBones` lists the root `SP_*` transforms, e.g.
    `KahDeA_SP_HairFront01_01`, `KahDeA_SP_Necktie_01`, `KahDeA_SP_Collar_01`), complete with
    serialized `gravity`, `damping`, `angleRestorationConstraint.stiffness` curves, inertia, and
    `colliderCollisionConstraint.colliderList`.
  - **Skirt (`clothType: 0` = `MeshCloth`):** `Extension_MagicaCloth_Skirt` has `rootBones: []`
    because the skirt is simulated as **vertex cloth** (`MeshCloth`), prebuilt in the dependency
    bundle `__magicaprebuild_<model>.asset` (`MagicaCloth2.PreBuildScriptableObject`), colliding
    against 9 of the 15 `MagicaCapsuleCollider` / `MagicaSphereCollider` nodes attached to
    `Hips` (1 & 2), `LUpLeg`, `RUpLeg`, `LLeg`, `RLeg`, `LFoot`, `RFoot`, `Spine_01`, `Spine_03`,
    `LShoulder`, `RShoulder`, `LArm`, `RArm`, `Neck`, and `Head`.
  - **In the reader:** the live viewer's solver (`src/engine/cloth.ts`, MagicaCloth 2 and UTJ SpringBone;
    "Costume cloth" in `docs/live-viewer.md`) with the same `live/cloth/<costume>_cloth.json` files, since the
    story costumes are the same prefabs (348 of the 356 the scripts use have one). `StageCanvas` fetches the
    file alongside the GLB and builds the cloth once on each cached costume scene, at rest and after
    `prepareGameCostume` (the outline twins then share the skirt's deformed geometry). A character waits at
    most 3 s for it (`CLOTH_WAIT_MS`), goes on stage without cloth after that, and gets it when the file arrives;
    a failed fetch is retried on the costume's next load. A late build still starts from the rest pose (every node's
    local transform, snapshotted when the costume is first processed; the pose on screen is put back exactly). The cloth steps each frame after the motion, look-at, helper bones and FaceBonesCopier,
    the live viewer's order. Story motions animate only the humanoid bones, never `SP_*`, so the solver's reset of its
    bones to rest each frame doesn't fight the mixer. It restarts from the pose on screen (hanging still) when
    a character loads, when her first motion snaps her out of the rest pose, on a line jump, and when she
    comes back after being hidden or replaced by a cast-swap stand-in; it doesn't run meanwhile. Moves past the
    cloth's own `teleportDistance` / `teleportRotation` reset it too, as in MagicaCloth. It steps at the game's 50 Hz
    (`StoryModelSpaceManager.Init` sets it; "Costume cloth" in `docs/live-viewer.md`), about 0.8 ms per character per
    frame on an M-series Mac at 60 fps (#116). Seated motions (着座) are checked against the game's MagicaCloth running the
    same motion in Unity (`ClothMotionOracleProbe`, "Costume cloth" in `docs/live-viewer.md`): the held seated skirt
    lands within about 1 cm of Unity's and holds still, where it used to flutter and stay pinned to its skinned pose.
    Live costumes worn in the story whose skirt is a bone cloth (Ceras's, Kaho's ライブ衣装23) follow the thighs as in
    the game: custom skinning, the prefab's RotationConstraints and the triangle-based bone rotations, within about 1 cm
    of Unity seated.
- **Twist / bend / slide helper bones (`Inspix.SubBoneController` & `SubBoneReference`):**
  The non-humanoid helper bones (`*BendHalf`, `*Roll`, `*RollHalf`, `*Slide`, `*ElbowSub*`,
  `*UpLegSub*`, `*KneeSub*`) are driven procedurally at runtime from the primary limb bones using
  the 42 constraint definitions in dependency bundle `__subbone_gate4_scs_base.asset` (e.g. `LArm`
  drives `LArmBendHalf` at `0.5×`, `LArmRoll` at `-1.0×`, `LArmRollHalf` at `-0.5×`; `LLeg` drives
  `LLegBendHalf` at `0.5×` and `LLegSlide` at `0.02×`). One master serves every costume (the dump has no
  other); `scripts/sub_bone_table.py` writes it to `src/engine/subBoneDefinitions.ts`. The story reader and
  the costume preview run it (`src/engine/subBoneController.ts`, a port of `TwistSubBone` / `SwingSubBone` /
  `MoveSubBone.UpdateTransform`, RVAs in the file); the live viewer applies the stream's own values. The
  prefab's `SubBoneMetaData` is the rest pose (the bones' rest locals; `initialMainRight` is the input's
  rest *world* right), so it's derived from the GLB. The live viewer runs it too where the stream has no
  helper values (the Sub-bones setting off, a gap), set up when each rig is built. Checked against the helper values the game computed in
  the Bloom Garden Party stream: rotations median 0.03° (hand rolls within 0.1°), positions within the packet's 1 mm
  truncation. Without them, the twist the hand now takes (see "Twist distribution") pinches the wrist.
  - **Unity's `Quaternion.Slerp` isn't always a slerp** (#428, 2026-12-26). `SlerpUnclamped` (5.1.0 RVA 0x8A889F4)
    and `Slerp` are icalls into the engine's `Slerp(Quaternionf const&, Quaternionf const&, float)`; libunity.so
    isn't in the dump, so it was read from the 2022.3.62f2 editor binary (the game's build; it keeps its symbols:
    0x1008d8ed8, called by `Quaternion_CUSTOM_SlerpUnclamped_Injected` without clamping t). It flips b to a's side,
    then takes a true slerp (`acosf`, `sinf`) while |a·b| < 0.95 and a normalized lerp `normalize(a + (b − a)·t)` from
    there, i.e. for a and b within 36.4°. The lerp extrapolates differently: for the `*Roll` (t = −1) and
    `*RollHalf` (−0.5) helpers a 34.24° arm twist gives −31.48° and −16.38° (Unity 2022.3.62f2 measured the same,
    2026-12-22), not −34.24° and −17.12°; around a 36° twist the old true slerp was 2.7° off. This was the
    "upper-arm/thigh rolls up to 3°" once put down to the muscle round trip. The game's own values agree: in the
    Bloom Garden Party stream (744,841 member frames), predicting `*RollHalf` from `*Roll` (and `*HandRollHalf`
    from `*HandRoll`) by Unity's rule is off 0.001° median, 0.003° p99 (the packet's rounding) on both branches;
    a true slerp is off 0.12–0.14° median, 0.74° p99 on the lerp side.
- **Face rig coupling & expressions (`Inspix.FaceBonesCopier`, `ExpressionSettings`, `BlinkController`, `CryEyeController`):**
  - `FaceBonesCopier` on `3d_face_<id>` links the body's `spine03`, `neck`, `head`, `leftEye`, and
    `rightEye` transforms to the face rig.
  - `ExpressionSettings` points to `__<char>_expression_controller.controller` (a 2-layer
    `AnimatorController` referencing ~56 `__<char>_face_*.anim` and `__<char>_mouth_*.anim`
    blendshape clips) and lists `expressionData` (`label`, `key`, `ableBlink`, `enable`).
  - `CryEyeController` toggles `_UseCryParameters` on the eye highlight/distortion materials, for the live stream
    only (`ExpressionReceiver`; "Tears" below: the story never calls it).

**Blendshapes and expressions.** Names are `<Mesh>_.<Shape>` (`Face_.Mouth_Smile`,
`Brow_.Eyebrow_Angry`, `EyeShadow_.Eyelids_Close_L`, `Eye_.Eyelids_pupil`). Expressions come from
the game's `Tecotec.EmotionData`, exported by `scripts/export_emotions.py` to
`3d/emotions/emotion_<name>.json` (the name is the 3rd argument of `[キャラ表示]`). Each emotion
sets every key (0–100) of the Face/Brow/EyeShadow/Eye meshes; `src/engine/storyEmotion.ts` ports
`Tecotec.EmotionHandler` (see "Expressions, blinking, lip-sync" below). The old hand-made
`<char>_expressions.json` presets are no longer used.

**Materials.** The game uses `MELPOT/Toon/UberToonShader`. `scripts/msl_to_glsl.py` converts its
compiled programs (Metal source in `__ubertoonshader.shader`: ForwardLit 6/14 and Outline 1/4;
every other variant in the bundle is byte-identical) to GLSL in `src/engine/shaders/uberToonGame.ts`,
and `src/engine/gameToonMaterial.ts` runs them as three.js materials with each material's stored
values and render state (cull, depth, blend, stencil: brows and eyes write 201 and the hair skips
201, so they show through the fringe; the renderer needs `stencil: true`). Unity's object space
for a skinned mesh is its root bone. **The project renders in Gamma space**
(`PlayerSettings.m_ActiveColorSpace = 0` in the APK's data): textures are sampled raw and colours
used as stored, with no output encoding. The story light is the APK scene's directional light
(level9, `StoryScene.directionalLight`): colour (1, 1, 1), intensity 1, rotation (0, 0, 0), i.e.
from the camera side; `[ライト回転]` (`LightRotateCommand`, RVA 0x413A884) and `[ライト光源色変更]`
(`LightColorCommand`, RVA 0x413A5F8, `StoryDefine.ConvertColor`, RVA 0x41506E8) update it per line
(`scripts/build_scenarios.py`, `src/components/StageCanvas.tsx`). Characters
are layer 21, drawn by the story renderer's `CustomRenderObjects` feature after opaques with
`[UniversalForward, Outline, SRPDefaultUnlit]`, so each outline follows its own lit pass; MSAA is
2× (`_AlphaToMaskAvailable` = 1). The eye shader (`Character/ToonShader_CharacterEye`,
`__toonshader_charactereye.shader`) is converted by `scripts/msl_to_glsl.py` into `EYE_VERT` /
`EYE_FRAG` in `src/engine/shaders/uberToonGame.ts` and wired via `createGameEyeMaterial` in
`src/engine/gameToonMaterial.ts`; the eye highlight (`Character/ToonShader_CharacterHighlight`, one
Forward variant) likewise into `HIGHLIGHT_VERT` / `HIGHLIGHT_FRAG` and `createGameHighlightMaterial`:
texture × `_HighlightMainColor` × the light (the main light's colour normalized to its brightest
channel, or `_KeyLightColor` × `_MainLightIntensity`), clipped at `_AlphaClipThreshold` by luminance and
drawn opaque (the pass has no AlphaToMask), its UV shimmering with `_TimeParameters`. The hand-written
`createEyeHighlightMaterial` (`UberToonMaterial.ts`) remains only for costumes without `extras.unity`. A few NPC costumes (Sachi 9007, Tsukasa 9008, 9011) use older
versions of both: `MELPOT/Toon/UberToonShader(HLSLMacros)` (Sachi's face; same passes and variant
layout, its own property set with a tertiary colour layer, and an inline `sampler_Linear_Repeat`
whose state the converter emits as `*_SAMPLERS`) and `MELPOT/Toon/UberToonShader_Eye` (one Forward
variant, a highlight animated with URP's `_TimeParameters`, set per frame by `setToonTime`). They
bind render state to the same material properties as the current shaders, so `TOON_PROGRAMS` /
`EYE_PROGRAMS` in `gameToonMaterial.ts` only swap programs and defaults by shader name.
`msl_to_glsl.py` takes a directory of the programs extracted from the shader bundles, plus each
shader's decompiled ShaderLab text: `scripts/extract_toon_shaders.py <dir>` writes both (and prints each
pass's serialized state), then `msl_to_glsl.py <dir>/variants` regenerates `uberToonGame.ts` (checked
2026-12-13 to reproduce the committed programs byte for byte). Read
render state from the shader's serialized `m_State` (it names the bound properties), not from
UnityPy's decompiled text, which prints `Cull [_CullMode]` as `Cull Off`.

**Motions.** A motion GLB has the skeleton plus clips `m_00_NNNNN@i/@a/@l/@o` (in, action,
loop, out; one motion, `mot_00_00040`, names them `@r@i` etc.), `m_breathing@l` and hand grip
clips. In the raw data each motion is an asset bundle with container `mot_00_NNNNN`
(11 `AnimationClip`s + an `AnimatorController`); the index has 2,534 `mot_*` containers.
Rotation keys (float32) are 97–99% of a motion GLB. Storing them as 16-bit normalized shorts was tried on 2026-12-17
(#196): 0.95 → 0.39 GB in the bucket, at most 0.0035° off per bone. The user judged the small differences in motion not
worth it, and the float motions were put back the same day: the 2,533 files the bucket lists, copied from the local store
into a worktree's `public/assets/3d/motions` and uploaded from there (the store's folder also holds a dozen leftover
`*.tmp` files that a direct upload of it would push), then `3d/motions` re-versioned.
Motions stay float. Since 2026-12-21 they're stored Brotli-encoded instead of gzip, which gets them smaller than the
rejected 16-bit version did without changing a byte: 0.95 → 0.38 GB in the bucket (Brotli's 16 MB window finds the
repeats across a clip's float keys that gzip's 32 KB can't; gzip kept 0.48 of a motion, Brotli 0.18). 103-ep17-part1's
motions were 3.2 of the 17.5 MB it downloads before line 1's voice (2026-12-21).

What the controllers say (all 144 that episode 1 uses, dumped with UnityPy):
- Base layer `in → action → loop`: every transition is 0 s, fires when its clip ends (exit
  time 1), no interruption, speed 1, no mirror, Foot IK off. `loop → out` only on an `out`
  trigger. No AnyState transitions. A second layer plays `m_breathing@l` **additively at weight
  0.5**; two more hold the hand-grip poses at weight 0; one layer has an IK pass at weight 0.
- Every motion is a round trip from a shared neutral pose: `@o` ends exactly where `@i` starts
  (median 0.0°), and `@i` starts from one of a few neutral poses (standing; seated for every
  `着座` motion, hips 32.7 cm lower; running). Held `@l` poses are 22° (median) to 58° away.
- Many `@l` clips are just the held end pose, so **playing only `@l` skips the gesture**.
- The controller states don't mirror, but **the clips themselves can**: `m_MuscleClip.m_Mirror` (the import's Mirror
  box) is set on the main clips of 488 of the 2,539 motions the scripts use (the `（左）`/`（右）` twins and more), and
  Unity plays them mirrored. `export_motions.py` bakes them through `unity_assets.mirror_humanoid` since 2026-12-16:
  left and right swap (limb and finger muscles, IK goals), the midline Left-Right and Twist muscles change sign, the
  root reflects across x (t.x negated, q → (x, −y, −z, w)). Checked against Unity 2022.3.62f2 (`scripts/unity_mirror/MirrorPoseProbe.cs`,
  run in a BundleProbe copy like the look-at probe: the game's clips played on Kaho's Avatar, read back with
  `HumanPoseHandler.GetHumanPose`; `compare_mirror.py` beside it): muscles within 0.001, body rotation exact, unmirrored clips unchanged (the IK goals aren't in a HumanPose: they follow the root's rule, and `--check` stays at 0.1–1.6 cm). Before, they
  played the wrong way round: in 103 Episode 15 Part 2 (`mot_00_03971` / `03981`) Rurino turned away from Kaho instead
  of towards her, and line 14 showed the back of her head. All 488 were re-exported and uploaded that day (also baked
  with the centre-of-mass rule below).
- How the game switches between motions, fires `out`, and reads the extra command arguments
  isn't in the bundles. It's in the game's code, decoded under "Story motions" below.

`src/engine/storyMotion.ts` reproduces exactly that subset instead of a general blender: one clip
plays per character, the next starts when it ends with the leftover time carried over, and a new
motion blends in from the pose on screen, frozen at the switch (what a Unity transition does
when it starts mid-animation). It follows the game's code (see "Story motions" below): the
playType picks the start state (scripts almost always pass 2, so motions start at `@a`), the
switch blend is 0.5 s, playType 0 plays the old `@o` first, the 4th argument is the additive
breathing weight (default 0.2), and `即時再生` jumps to a normalized time with no blend. A skip never plays a motion
command (`CharaMotionCommand.DoExecute` / `CharaMotionImmediatelyCommand.DoExecute` with `skip`, 5.1.0 RVAs 0x4133A4C /
0x43EE1F0, call neither `ModelHandler.Play` nor `SetMotionImmediately`): `OnSkipAnimationCorrector.GetMotionState`
(0x414B240) seeks each character's last motion command at or before the line to the line's message, `elapsed` =
the message's `startTimeSec` − the command's, from the start of its start state (its normalized time aside) through
the clips that play once and then round `@l` (`AdvCharaMotionBaseLayer.CurrentState`, 0x4149F94); one less than 0.5 s
before the message is caught mid-transition from the motion before (`CreateTransitionMotionState`). The reader
does that seek for a part's first line (`StoryMotionStart.elapsedSec`, the snapshot's `motionElapsedSec`; see
"Story script commands", the opening); a jump to a later line still starts a motion from an earlier line at `@l`.
**Returning to a line restores its pose immediately** (2026-12-21): Prev, a script-list jump or the progress slider
reapplies every snapshot motion, even the same command already playing. `StoryMotionStart.jump` discards the old
blend, pending `@o` and outgoing sound timeline; the mixer evaluates the destination pose before the stage gate
releases, and the cloth resets from that pose. In 103 Episode 15 Part 2, returning from line 9 to line 8 after Kaho
and Kozue run away now places both in their restored poses on the first ready frame. Each motion request has a
sequence and the line's navigation generation, so an older load (including A → B → A) cannot overwrite a newer
restore. The stage reads App's navigation type too: a slider/list jump to the very next line still restores,
while Next keeps the current motion running or blends into a new one for 0.5 s. The existing start-state and time
selection are unchanged.
**A tap is that skip too** (2026-12-18, #182): `StoryUIWindow.OnClickMessageArea` → `SkipLine` →
`StorySystem.SetSkipLine` (5.1.0 RVA 0x4169098) runs the commands up to the next message in skip mode
(`StoryCore.Execute`), then always calls `StorySystem.SetMotionImmediately(ProgramCount, isBackward)` (0x4169410), which
takes `GetMotionState` for that line and calls `ModelHandler.SetMotionImmediately` on every character (no blend; it
ends with `MagicaClothController.ResetClothes`, so her cloth restarts there too). The game's story runs as one timeline,
so only a tap reaches a message early; the reader waits at each line's end. So a tap on Next before the line before has
played out (the stage clock on it under its `durationSec` by more than 0.25 s, or one of its timed events still waiting;
never in auto mode, which plays it out: App's `autoAdvanceRef`) first sets each character to where that line, played through, leaves her at the new
message (`skipSeeks` in `StageCanvas.tsx`: the last motion command the line before started, at its message or in its
timeline, sought by the message time minus the command's, even one still running), and the new line's own motion then
blends from that pose. Before, a motion command the tap cut off never ran and the next one blended from wherever the
cut-short line had got to: in 105 Episode 4 Part 3, Next 0.7 s into line 42 (Kosuzu still running in, `mot_00_40360`,
her `mot_00_00010` stand due at 1 s) opened line 43's close-up on an empty frame, then slid her in from the left over
0.5 s; the recording shows her in place at the cut. And a motion started mid-line that the next line keeps (9,466 such
lines across the 103rd–105th terms) started over on the next line: 103 Episode 1 Part 1, Next 0.7 s into line 20, and
Sayaka and Kaho sat down on the bus seat during line 21 instead of being seated. A motion older than the line before
(in its loop) and a 即時再生 or a newly shown character's default pose at its message (held poses) aren't re-sought.
`updateStoryMotion` replaces `mixer.update` in the render loop. Two three.js traps it handles:
the mixer only writes a property when its animated value changes (a held pose stops being written
after one frame), so anything that edits bones after `mixer.update` must put the mixer's values
back before the next update; and starting/stopping actions inside a mixer `finished` event
makes the mixer skip an action that frame. Earlier attempts that juggled several weighted
actions popped or sagged toward the rest pose whenever a switch interrupted another.
Breathing (`setBreathing`) plays the motion's `m_breathing@l` as a separate additive action
(`THREE.AnimationUtils.makeClipAdditive`) at the command's weight, keeping its phase across
motion switches.

Tracks target a reference character's bones (`KahDeA_*` and `Kah_*`). `retargetMotionClips`
renames them to the costume's prefix, skips spring (`SP_*`) and hair bones when the characters
differ, and scales the hips translation by the ratio of rest hip heights. The game solves each
motion on the character's own Avatar, and root motion scales with body size; without the scaling,
Kozue stood 10.5 cm too low. With it, every character's hands, feet and head land within about
1 cm of a per-character solve (bone rotations carry over by name almost exactly).
Every node of the costume's skeleton takes its track, not only the skin's joints: glTF leaves a bone no vertex is
weighted to out of the joints, and GLTFLoader makes it a plain node. On 39 of the 475 costumes (2027-01-01) that's the
knees (`<Chr>DeA_LLeg`, `RLeg`) and on most of those the eyes; until then their tracks were dropped, so those costumes'
knees never bent in any motion (Ceras's `3d_costume_1006105201` walking: feet floating up to 7.5 cm, where the clip
keeps the lower toe at 2.3–3.0 cm).

All motion GLBs in the store are exported from the raw data by `scripts/export_motions.py`
(see "Converting motions" below). Don't use hamproductions' older motion files as a reference.

**Audio.** Voice and SE are Opus `.webm`; BGM is Opus `.webm` re-exported from the game (see BGM loops), else the older `.mp3`.
Voices and SEs come from the same CRI banks as BGM, via `scripts/export_voices.py --scripts …`
(reuses `export_bgm.py`'s bank lookup and vgmstream driver): each story part has a voice cue
sheet `vo_adv_<scriptId>` whose waves are named exactly like our files
(`vo_adv_10300101_0001_m1031_01@kaho`), decoded in one vgmstream call (`-S 0 -o ?n.wav`); every
`se_adv_*` cue is in one 50 MB sheet (248 waves), decoded 50 at a time. The episode-1 voices and
SEs originally came from hamproductions; their ambience SEs were truncated (the store had
`se_adv_ambience_classroom_0001` as a 0.48 s tap; the game's is 31.8 s), which is why the build
only loops SEs ≥ 3 s (durations in `data_cache/se_durations.json`, which the exporter updates).
Episode 1's SEs are re-exported from the banks; that rule may no longer be needed.

**Voices and SEs on WebKit (#210).** WebKit (Safari, and every iPhone browser) hands a `MediaElementAudioSourceNode`
silence for a WebM element, while the element plays out loud by itself. Measured 2026-12-17 in iOS 27 Simulator
Safari, peak RMS of the same clip through `createMediaElementSource` → analyser over 2 s of playback: 0.0000 as
`.webm` (same-origin, cross-origin and signer → Cloud CDN alike), 0.040 as `.m4a` or `.mp3`. Android Chrome 133 and
desktop Chrome read 0.04 for the WebM. So it isn't CORS or the redirect: the bucket's, the signer's 302 and the CDN's
responses all carry `Access-Control-Allow-Origin: *`. Every voice and SE is Opus `.webm`, so on iPhones, since the
first commit:
- no mouth moved: the analyser heard nothing;
- mute, the voice and SE volumes, the script's SE fades and volume changes and the bus-snapshot reverb didn't apply:
  the user confirmed it on an iPhone.

The BGM was fine, since it was already decoded and played in Web Audio.

On WebKit (`navigator.vendor` Apple: `webmSourceIsSilent`), voices and SEs now play on `BufferedAudio`
(`src/engine/bufferedAudio.ts`). It's the part of `<audio>` AudioMixer uses (`src`, `play`/`pause`, `currentTime`,
`paused`/`ended`, `loop`, `volume`, the `loadedmetadata`/`ended`/`error` events) on a decoded `AudioBuffer`. Its
output goes where the element's source node went, so the voice's cuts, auto mode and holds run unchanged.

- **Decoding:** clips are fetched with `force-cache` (the preloader's copy) and decoded at the context's rate. They're
  kept within 32 MB of PCM (`CLIP_CACHE_BYTES`; Safari reloads a page that holds too much, #211).
- **Preloading:** the preloader's lookahead decodes the next lines' voices and SEs (`AudioMixer.prefetchClip`), nearest
  first, while the cache has room (beyond that it only downloads them). A clip starts once it's all in, unlike the
  element, which streams.
- **A context that won't run** (no tap yet, or interrupted by a call or the screen locking): `play()` resumes it and waits
  up to 1.5 s, then refuses, as an element does before the first tap. WebKit lets a page that has had a tap resume
  without another. A refused voice's line reads on without it, like the BGM, which has needed a running context
  all along.
- **Fallback:** a built-in 517-byte WebM checks that `decodeAudioData` takes WebM (`webmDecodes`). Where it doesn't,
  the voice, the beds already started and everything after go back to elements (heard, around the mixer), and the
  mouths get the procedural flap.
- **Checked 2026-12-17 in iOS 27 Simulator Safari** with a temporary probe on the mixer: the voice, ambience beds and
  one-shots play on `BufferedAudio` with the voice element paused. The signal after the voice gain and the SE bus drops
  to 0 when muted, and the analyser moves the mouth (muted too, as the analyser comes before the voice gain). In auto
  mode, a recording shared by lines 1–5 of 103 Episode 1 Part 1 played through without a jump back.

Before this, #215 and #220 read the lip-sync loudness from a decoded copy of each voice while the element played; that
code is gone.

**Formats and rates.** Every audio file is 48 kHz (2026-12-17, the local store: 400 voices Opus mono ~55 kbps, 172 SEs
Opus, 51 BGM Opus stereo at 96 kbps (192–231 kbps until 2026-12-17, below) plus 7 older MP3s, 4 reverb FLACs), and so is the AudioContext in Chrome and
in iOS Safari (the iPhone 18 Pro simulator, iOS 27; `baseLatency` 2.7 ms there): nothing is resampled on the way out.
(Headless Chrome's fake output with `--mute-audio` runs at 24 kHz; that's the test setup, not the site.)

**Slow networks** (#193, 2026-12-17). On an iPhone over slow cellular (Chrome, which is WebKit there like every iOS
browser) the audio was "crackly, choppy throughout" while a part loaded, music included, and fine once it had loaded.
The format has nothing to do with it (above). Measured with `scripts/story_audio_slow.mjs` (desktop Chrome at an
iPhone's size, CPU slowed 4×, one shared 1.6 Mbps link with 150 ms to the first byte) and Safari in the iPhone
simulator on the same link (`docs/dev-environment.md`, "A slow phone network"), 103 Episode 3 Part 1 in auto mode, after
#196 (the gate waits only for the members a line shows):
- **A voice heard twice** (fixed): in auto mode a recording shared by two lines plays on past the split into the next
  line. The segment timer fires 30 ms before the split and the advance is immediate, so when the turn change lands
  inside those 30 ms, `setAutoContinue(false)` (the new line doesn't share its recording onward) sees the voice short
  of the split and doesn't pause it, and nothing else does; when it lands later, it pauses the voice 0.1–0.5 s past the
  split (a slowed phone's render). Either way the next line's `playVoice` sought back to its start once its stage was
  in: on `main` 3.1 s and 5.7 s heard twice at 1.6 Mbps and 0.1–0.5 s snags at 5 Mbps in every run, 6.9 s in Safari.
  Now the voice holds where it is (`AudioMixer.holdVoice`) if the line's stage isn't ready 150 ms after the turn change
  (`VOICE_HOLD_MS`), `setAutoContinue`'s pause is a hold too, and the line goes on from wherever the held recording is
  inside its own part: 0 in 5 runs (1.6 and 5 Mbps, and a fast link, where the gate settles within the 150 ms). 45% of
  the splits fall in speech (the split times are rounded, 3.5 s, 4.0 s), so a hold can stop mid-word, as manual reading
  always has at the split. Not covered: a voice that runs past the line's own part before the hold (a main-thread stall
  longer than the part) is still sought back.
- **The BGM arriving late** (fixed, #213): it plays from a whole decoded file (BGM loops, below), 1.8 MB for this
  part's first track then, sharing the link with the stage. The gate holds the line for its BGM's decode too
  (`StageCanvas`, like the reverb): at 5 Mbps from +2.3 / +3.1 s after the first voice to −0.5 / −0.2 s (in before it);
  at 1.6 Mbps from +51.3 s to +43.8 s, since the first line's gate times out (15 s) first. The part's opening is skipped
  then (its stage isn't in), so its ambience never plays (no SE in any run at 1.6 or 5 Mbps).
  - 2026-12-18, after #221 (BGM at 96 kbps: this track 948 KB) and #216: +18.2 / +18.1 s at 1.6 Mbps. Line 1's GLBs
    (13 MB: two ASTC costumes of 5.0 and 4.6 MB, the clubroom's 3.5 MB, motions) download 7 at a time beside it, so it
    came in 32 s after its request, 19 s after line 1 (shown at 20.5 s, the gate timing out).
  - So on a slow link the line's BGM now downloads before the stage's GLBs (`holdGlbs`: new GLB loads wait until its
    file is in, at most 10 s; the gate waits for both, so on a link they share it ends at about the same time). 1.6 Mbps:
    the BGM in at 12.9 / 12.6 s, playing 1.3 / 1.4 s before the first voice; line 1 at 21.1 / 20.8 s (20.5 / 20.4 s
    on `main`: its gate times out either way); 103-ep1-part1's gate 9.1 s against 10.8 s (its music last before). 5 Mbps: 103-ep1-part1's gate 3.3 s
    against 3.9 s; 103-ep3-part1 unchanged (15 s, the BGM in before the voice either way).
  - Only on a slow link: holding the GLBs on a fast one cost line 1 its music's time to the first byte and then theirs,
    0.7 s at 150 ms a round trip (103-ep3-part1's gate, median 5.1 s against 4.4 s), with line 1 waiting on the GLBs'
    parsing, not their download. "Slow" is under 16 Mbps (`SLOW_LINK_BYTES_PER_SEC`), from the fastest same-origin file
    of 64 KB or more the page has downloaded (the build's JS, the part's JSON), its bytes over its first-to-last-byte
    time in Resource Timing (the bucket's files have no sizes there); with only HTTP cache hits to go on it counts as
    slow. Unthrottled (with and without 150 ms round trips) the GLBs start with the BGM, as before, in every run. The
    estimate isn't checked on a real phone: TCP's slow start may make a fast link with long round trips read as slow
    (the local link has none), which costs that line 1 about two round trips.
- **The crackle isn't reproduced** (open, #193). Safari's AudioContext plays in the simulator once a tap lands while the
  page is idle (`ctx-state running` in the probe's log; a tap during a long task leaves it `interrupted`). The probe
  records what the graph renders (every node connected to the destination also feeds a recording worklet;
  `scripts/story_audio_dropouts.py` finds digital silence inside a sound, which is how a starved graph sounds): 158 s on
  the slow link, 0 dropouts and no late render quanta; with 12 busy loops on the Mac's 18 cores (main-thread stalls up
  to 9 s) still 0. Desktop Chrome: 2 late renders (0.1 s on `main`, 1.1 s with this change) in 25 runs, none on a fast
  link. Voices don't stall either: each is 8–85 KB, prefetched; Safari's media element plays the prefetched file (one
  request per voice in the server log), and no element went `waiting` mid-play in any run. Since the music, a decoded
  buffer, crackles too, it is the AudioContext's output not keeping up on the phone (its CPU / GPU process, thermal
  throttling), which the Mac's simulator doesn't recreate. WebKit renders in 128-frame quanta (`baseLatency` 2.7 ms in
  the simulator, iOS 18.7) and ignores `latencyHint`: `interactive`, `balanced`, `playback`, 0.05 and 0.1 all give
  2.7 ms, so a bigger buffer can't be asked for.
- **Memory pressure: not reproduced either** (2026-12-19). The question was whether the tab's memory, before Safari kills
  it (#211, below), makes the audio crackle.
  - *Where WebKit plays audio* (WebKit `main` at ef747438). The Web Audio graph renders in the tab's WebContent process,
    on one real-time thread (`RemoteAudioDestinationProxy`, `RealtimeAudioThread.cpp`). The GPU process's output unit
    pulls from a shared ring buffer, and the render thread renders only what was just pulled, so the slack is about one
    128-frame period (2.7 ms). Until WebKit commit c315a716 (2026-07, bug 320149) an underrun replayed the last buffer,
    which is heard as crackle, not silence. JavaScriptCore's GC never stops that thread. But iOS has no swap: a page the
    memory compressor squeezed is decompressed by the thread that touches it, and with no free pages that thread waits
    (`vm_fault.c`). A decoded AudioBuffer's pages ahead of the playhead go untouched from the decode until they play.
    Since #225 voices and SEs play in the graph too (BufferedAudio). At the report (2026-12-17, before #225) the voices
    were `<audio>` elements playing in the GPU process outside the graph. So voices and music crackling together then
    points at something they share: the whole phone's memory or CPU, or the GPU process. A WebContent-only cause would
    have spared the voices.
  - *Measured*, in iPhone-simulator Safari on the slow link (1.6 Mbps, 150 ms; `scripts/story_audio_sim.py`, the
    processes' physical footprint every 250 ms). 103-ep3-part1 peaks at 596 MB in WebContent and 288 MB in the GPU
    process on `main`, 644 / 272 MB on #219's parent. 105-ep6-part6 (eleven members) peaks at 683 / 191 MB.
    `story_memory.mjs` over 105-ep6-part5 to part8 in Chrome: 2637 MB before #219 against 1215 MB on `main` (forced GC),
    2708 against 1381 MB sampled every 500 ms without one (`--timeline`).
  - *The load's spike is a set's textures, not costumes.* The clubroom (`ppadv101_clubroom.glb`, 3.2 MB downloaded) has
    17 WebP textures, eight of them 2048², which decode to 147 MB of RGBA at once. WebContent goes 364 → 547 → 397 MB within
    2 s (a 4.8 s main-thread stall), then the GPU process 106 → 261 MB as they upload. Costumes are ASTC and upload as they
    are. It lasts 2 s, and the report has the crackle all through the load.
  - *Pressure didn't disturb the audio.* WebKit's simulated memory pressure, a synchronous critical release in every
    WebKit process (`org.WebKit.lowMemory` posted every 2 s, 85–134 times a run), lowered WebContent's peak (596 → 359
    MB, 683 → 558 MB) and tripled the main-thread stalls (up to 9–10 s). Over 170–200 s of audio a run, on both parts,
    there were 0 late renders and the audio clock's cumulative lag stayed within −10…+7 ms. Without pressure it was the
    same. The probe's own AudioWorklet gave 4 late renders (62–108 ms) in one of two runs, and none without it: in
    WebKit a worklet moves the rendering onto its thread, so measure with it left out (`--lite`, opt-in). What the simulator
    can't do is the phone's part: the Mac neither compresses the tab's memory nor jetsams it. So memory pressure remains
    a plausible mechanism (the slack is 2.7 ms), unproven, and the only way left to test it is the phone itself.

**BGM loops.** The game plays BGM through CRI ADX2 (`CriAcb BgmAdvMorning0001`, cue
`Morning_0001`, path `/BGM/adv/bgm_adv_morning_0001.acb`): an ACB cue sheet whose HCA wave
streams from an AWB bank, with the loop region in the HCA header. The player plays from the
start and jumps from loop end back to loop start. The old MP3s carry no loop data, start with
24–62 ms of encoder silence, and some have an intro, so `<audio loop>` paused at every wrap and
replayed the intro. `scripts/extract_cri_banks.py` streams `llll-assets-raw.7z` (bucket `dump/`)
and keeps only the CRI banks (`@UTF` / `AFS2` headers; the raw names are hashes, the real names
are in an encrypted on-device catalog). `scripts/export_bgm.py` finds each BGM's ACB by cue name,
pairs its AWB (the ACB embeds the AWB's `AFS2` header), decodes it with vgmstream's wasm build
under node (`scripts/vgmstream_wasm.cjs`; native binaries are blocked on this Mac), and writes
`bgm/<id>.webm` (Opus, 48 kHz like the HCA, stereo 96 kbps since 2026-12-17) plus the loop in samples to
`data_cache/bgm_loops.json`. The build sets `audio.bgmLoop` (seconds) and `src/engine/bgmLoop.ts`
loops an `AudioBufferSourceNode` with `loopStart`/`loopEnd`, which is also what Cleista does
(`audio/native-loop.js`). Tracks without a re-export still use the MP3, looped whole.
The game's own BGM is HCA stereo at ~255 kbps (`bgm_adv_afternoon_0001`: 2.9 MB for 91 s; voices are HCA mono ~128
kbps, one bank per part, e.g. `vo_adv_10301701` 10.1 MB for 79 lines; SEs HCA stereo ~256 kbps), downloaded to the
phone ahead of time. The reader's BGM was Opus at 192 kbps until 2026-12-17 and is 96 kbps since (#196), encoded from
the decoded HCA: 2.43 → 1.26 MB for that track, 7.13 → 3.59 MB for `link_to_the_future`, all 51 from 182 to 98 MB, the
loop points unchanged. BGM is a median 5.75 MB of a part's ~70 MB and up to 2.3 MB before line 1, so this is ~4% of a
part and ~1.1 MB before line 1 where music plays on it. A listening check of 192/128/96 kbps against the HCA's decode
(2026-12-17) heard no difference at 96.

**Bus snapshots (reverb).** `[スナップショット設定 bathroom|smallhall|largehall]` and `[スナップショット解除]` (35 and 39
scripts; 21 bathroom, 34 smallhall, 9 largehall uses) put reverb on the voices and SEs: bathroom for the baths (103
Episode 1 Part 3's dorm bath), smallhall for big rooms (the school's 大倉庫 and 第二音楽堂, the cinema), largehall for
the movie on the cinema screen in 103 Episode 18 Part 6 (and once each in 104 Episode 10 Part 7, 105 Episode 10 Part 7).
`BusSnapshotApplyCommand` / `BusSnapshotResetCommand` share `BusSnapshotCommand.DoExecute` (5.1.0 RVA 0x412FD4C): the name
is `GetSValue(0)` (`SnapShotName`, 0x412F9FC; the reset's, 0x412FFF0, returns null), then
`StorySoundManager.SetSnapshot` (0x416473C; returns early if the name is the one applied) calls
`SoundManager.SetBusSnapshot(name, 0)` (0x418E83C) = `CriAtomEx.ApplyDspBusSnapshot(name, 0 ms)`, and 5 frames later
re-applies the player's bus volumes (`SetBusVolumeByContents`). It takes no time (`DoGetPlayTime` 0); when skipping
(`skip`), only the latest snapshot command at or before the program counter applies (`LatestSnapshotCommand`,
0x412FB10), which is what the line's `stateBefore` does here. The snapshots are in the ACF the game registers at start
(`SoundNameMaster.AcfPath` `/acf/School_Sound.acf`; in the APK as `assets/Sound/acf/School_Sound.acf`, not in the
catalog). `scripts/export_bus_snapshots.py` reads its `DspSettingSnapshotTable` into `src/engine/busSnapshots.json`.
Each snapshot is a copy of the `main` DSP bus setting (21 buses) that only changes bus-link levels; the effect
parameters are the same in all of them:

| snapshot | voice (`VO_Design_Common`) | story SE (`SE_Design_Other` / `_Ambient`) | reverb |
| --- | --- | --- | --- |
| bathroom | → `Effect_Common_VO_Rev2` 1.0, returns 0.26 | → `Effect_Common_SE_Rev2` 1.0, returns 0.22 | `CRIWARE/Reverb` [2000 ms, 10 m, pre-delay 20 ms, low cut 0, high cut 8000 Hz] |
| smallhall | → `Effect_Common_VO_Rev1` 1.0, returns 0.10 | → `Effect_Common_SE_Rev1` 1.0, returns 0.36 | `CRIWARE/I3DL2Reverb` (I3DL2 "Generic": Room −1000, RoomHF −100, 1.49 s, HF ratio 0.83, Reflections −2602 at 7 ms, Reverb 200 at 11 ms, 100 / 100 %, 5000 Hz) |
| largehall | → `Effect_Common_VO_Rev1` 1.0, returns 0.26 | → `Effect_Common_SE_Rev1` 1.0, returns 0.32 | as smallhall |

With no snapshot the sends are 0 and the returns 1.0 (so a tail still in a reverb at `解除` comes back at 1.0, as in
the game). BGM (`BGM_Design_*`) has no reverb send. Which bus a cue plays on is in its ACB (`SeqCommandTable` command
0x6F: string index + level × 10000): every `vo_adv_*` cue on `VO_Design_Common`, every `adv` SE on `SE_Design_Other`
or `SE_Design_Ambient`, which have the same sends in every snapshot.
`src/engine/busSnapshot.ts` builds the buses in Web Audio (send gain → `ConvolverNode` → return gain, into the
voice gain or the SE bus, so the player's volumes scale it with the dry sound); SEs go through Web Audio for it
(`createMediaElementSource`, each with its own gain, so iOS's fixed element volume doesn't matter), and `[ボイス再生]`'s
voices take the voice reverb too (the voice cue sheet's bus). A jump to another line drops the tail still ringing
(only the script's own `解除` lets it come back at the 1.0 return); a part's reverbs load with it (fetched with the part, decoded once there's an AudioContext), and the stage gate holds a line whose snapshot's reverb isn't built yet, so its first words don't play dry.

**The reverbs are CRI's own** (2026-12-16): their impulse responses were recorded from CRI's DSP code, the game's
`libcri_ware_unity.so` (5.1.0 APK, arm64; CRI Atom Unity/Android 1.04.15), run on the `LLLL_alfa` emulator (arm64
system image on the Apple Silicon Mac: the game's native code runs as is) by `scripts/capture_cri_reverb.py`. It builds
a small app (`scripts/cri_reverb/`: `harness.c`, an activity, a `com.unity3d.player.UnityPlayer` stand-in whose
`currentActivity` CRI's Android sound renderer reads) holding the game's `.so` and `School_Sound.acf`, initializes CRI
with the game's own settings (its `CriWareInitializer` in `level0`: output rate 0 = CRI's 48 kHz, sound renderer
Native, 64 buses; renderer 0 fails with "CRIATOM_SOUND_RENDERER_ANY is not available", and without the JVM / activity no
output starts), registers the ACF, attaches `main`, applies a snapshot, and with `criAtomExAsr_SetBusFilterCallback`
writes an impulse into a bus before its effects and records a bus after them (buses are 2-channel float, 256-sample
blocks). What it showed:
- The DSPs are linear and time-invariant (two impulses 12345 samples apart and 0.5 s of noise match the impulse
  response to −63…−144 dB) and repeatable (−84 dB), and the game's whole path is exactly dry + send × return × response
  (voice and SE, every snapshot, −79…−164 dB), so a `ConvolverNode` with the recorded response is the game's reverb.
  The settings that don't reach the DSPs (renderer channels, the game's exact config vs CRI's defaults) change nothing
  (≤ 3·10⁻⁶).
- `CRIWARE/Reverb` sums its two inputs (left and right input give the same response, −67 dB) and the voice and SE
  instances are identical; `CRIWARE/I3DL2Reverb` is true stereo; `I3DL2Reverb2` (the SE hall reverb) is a different
  algorithm, not a second instance: strong early energy from 7.6 ms where I3DL2Reverb starts at 18 ms and builds up
  over ~100 ms, and its two inputs differ by −22 dB.
- Response to the same impulse in both inputs, per output channel: Reverb −2.6 / −2.2 dB (EDC −60 dB at 1.77 s),
  I3DL2Reverb −5.2 / −5.7 dB (1.28 s), I3DL2Reverb2 −5.1 / −5.2 dB (1.41 s).

`public/assets/story/reverb/` holds them as 16-bit FLAC, peak-normalized (`src/engine/reverbImpulses.json` has the
gains), cut where 70 dB of the energy has decayed, 48 kHz: `reverb.flac` (2.15 s, 114 KB) and `i3dl2reverb.flac`
(1.52 s, 122 KB) as the 2-channel response to the same signal in both inputs, fed the bus input downmixed to mono (exact
for the mono voices and for Reverb, which sums its inputs), and `i3dl2reverb2_L.flac` / `_R.flac` (1.67 s, 109 KB each)
as a true-stereo pair (a 4-channel buffer) for the mostly stereo SEs. A bathroom part loads 114 KB, a hall part 340 KB.
Against the recordings the files are within −60…−73 dB. `decodeAudioData` resamples to the context's rate keeping the
waveform; as filter taps the response then needs × 48000 / rate (else −0.7 dB at 44.1 kHz), which `busSnapshot.ts`
applies. Rendered through the module (`OfflineAudioContext`, an impulse per snapshot, source and input) it matches the
recordings to −59…−69 dB at 48 kHz in Chrome and iOS Safari (iPhone simulator, same energies), and at 44.1 kHz its
spectrum is within 0.01 dB below 16 kHz (Chrome's resampler rolls off above).

Checked against the official recordings with `.inspect-tmp/story-snapshot/tools/` (2026-12-16): deconvolving the
video's audio with each line's dry voice clip, placed where it plays, gives the game's wet path (a no-snapshot stretch
of the same part gives the noise floor to subtract). Wet energy 50–800 ms after the voice, mono, re the dry voice:
- bathroom: −12.9 dB in the video (103 Episode 1 Part 3; 103 Episode 7 Part 2 −12.6); **−13.4 dB** from CRI's response,
  −12.7 and −11.8 dB in two recordings of the reader in headless Chrome (same lines and estimator). It was −15.4 dB (recorded −14.6 to
  −15.1) with the earlier synthesized response. The decay matches the video's from 50 to 700 ms within ~1 dB.
- smallhall: six parts give −22.0 to −27.4 dB (103 Episode 3 Parts 4 and 5, Episode 7 Parts 4 and 5, 105 Episode 3
  Parts 9 and 10); **−26.8 dB** from CRI's response, with the video's shape (rising over the first ~100 ms, then the same
  decay). It was −33.4 dB synthesized: the I3DL2 parameters' levels were 7 dB under what CRI's DSP does with them.
  largehall isn't measured (103 Episode 18 Part 6's movie scene is under loud BGM).
The SE reverb plays (103 Episode 1 Part 3 line 94's `se_adv_bath_onomatopoeia_0003` keeps a tail with the snapshot,
none without).
![reverb decay, reader vs the official recordings](https://assets.hasu-archive.com/docs/media/snapshot-reverb-cri.png)

## Story scripts (`data-inspect/story_main_txt/story_main_<scriptId>.txt`)

One `[command args…]` per line, with `#` comments; scene names come from `#背景` comments.
Coordinates are Unity's: the player flips z (`x, y, -z`) and character yaw becomes `180 - ry`.
A background is a SpriteRenderer (`StoryModelSpace.SetBackgroundSprite`): its size is the sprite's
pixels ÷ pixels-per-unit times the command's scale. Most are 1940×1100 at 100 (19.4 × 11.0 m), but
not all (`data_cache/background_sizes.json`; the build puts `background.size` in every state). `[背景表示 <id>
[pos] [scale] [rot]]` (`BackgroundShowCommand.DoExecute`, 5.1.0 RVA 0x412E594) takes each missing vector from the
background's transform as it is, so a show without a position (2,736 of the 2,834) leaves the background where the
`背景移動` before it put it; it also kills a background move still running (DOKill) and keeps where that had got to.
Until 2026-12-16 the build reset it to (0, 0, 50) and scale 1: 1,959 line snapshots in 310 parts showed another part of
the backdrop, larger or smaller than the game's (103 Episode 5 Part 4 line 33: the fish stalls for the 大松水産 shop). The
story camera is the `StoryCamera` prefab: vertical FOV 10°, clip planes 0.3 / 1000; only
`[カメラズーム fov]` changes the FOV (`CameraZoomCommand.DoZoom` → `Camera.DOFieldOfView`).
Camera position and rotation are separate tweens (as `DOMove` / `DORotate`), and camera and background tweens ease as the game's (`CameraMoveCommand` / `CameraRotateCommand` /
`BackgroundMoveCommand.TweenEase`, 5.1.0 RVAs 0x413004C / 0x4130740 / 0x412D618): the command's easing argument 1 is
Linear, 0 (and anything else: DOTween's default) OutQuad; the reader used smoothstep for all of them until 2026-12-15.
A part's first line starts after its opening commands (fades, cuts, waits: 11 s in 105 Episode 4 Part 3). A message
doesn't stop the camera's or background's tweens, and the game seeks into a move still running at the message
(`CameraMoveCommand.ReStart`, RVA 0x41300F4: the tween from where the commands before left the camera, then
`Goto(elapsed)`), so the build (`resumed_moves`) opens **every line** with each camera move, camera rotation or
background move started before its message and still running there that no later command on the same field supersedes
(`CameraRotateCommand` and `BackgroundMoveCommand.ReStart`, RVAs 0x41307E8 / 0x412D6D8, seek the same way):
`elapsedSec` into it, its start value as `from`, and the line's snapshot at the sought value, so the first frame
matches the game's; in 105 Episode 4 Part 3 a cut to x −0.65, then 6 s to 0.24 from 3 s before the text. Across the
398 parts, 77 openers have one running (67 camera moves, 9 rotations, 10 background moves; 1 fade, which opens at its
end) and 87 timed moves are superseded by a later command. Until 2026-12-18 only line 1 had them: every other line
cut the camera or background to the move's end, read in order or jumped to (1,900 lines in 316 parts; 105 Episode 5
Part 2 lines 66–67, a 9 s pan up Ceras from 3 s before line 66, showed her face where the recording still shows her
waist, #132). A move started while another on the same field runs starts where that one has got to, as DOMove does
(it started from the other's target until then, and a `背景表示` only killed a background move mid-way on the line it
started). Read in order, the stage's own camera and background go on where the reader's time on the line before took
them, which isn't the build's clock (`carriedMove` in `StageCanvas.tsx`): a move the line resumes that the stage played
(still running or finished) carries on rather than being re-sought (which would wind a pan back after a long read or
jump it ahead after a quick tap), a move the line opens with starts from where the stage is, and a `背景表示` that kills a
running move (`killsMove`) keeps the background where the stage's tween has got to. Except after a cut: a move the line
opens with after an instant command on its field in the same opening (`[カメラ移動 … 0]`, `[カメラ回転]` with no time,
`背景移動 … 0`, a `背景表示` with a position) starts from that cut, so the build gives it `from` (`opening_cut` in
`add_line_start_event`) and `carriedMove` leaves it alone. In the game's code (5.1.0, read 2026-12-24):
`CameraMoveCommand.DoExecute` (0x41300A0) runs `ReStart` (0x41300F4), which with no time sets the camera's
`localPosition` at once and with a time starts `DoMove` (0x4130360: `transform.DOLocalMove`) and `Goto`es the elapsed
time; `CameraRotateCommand.ReStart` (0x41307E8, `localEulerAngles`) and `BackgroundMoveCommand.ReStart` (0x412D6D8,
`localPosition`; `DoMove` 0x412DA14 is `DOLocalMove` too) do the same. A `DOLocal*` tween starts from where the
transform is when it starts (DOTween's rule, not the game's code; the `Goto` right after creating it starts it), which
after a cut is the cut. `BackgroundShowCommand.DoExecute` (0x412E594) reads the background's `localPosition`,
`localScale` and `localEulerAngles` and takes the command's vectors 0–2 only where it has them, then `DOKill`s and calls
`SetBackgroundSprite`, so a show with no position keeps the background where its tween had got to: not a cut. Until
2026-12-24 (#504) it
started from the line before's camera or background: 1,061 opening moves in 283 parts have a cut before them (842 camera
moves, 110 camera turns, 109 background moves), and on about 1,030 the line before had left the camera or background
elsewhere. 105 Episode 8 Part 3 line 61 (`#カメラ移動（姫芽～小鈴）`: a cut 2.7 m back onto Hime and Ginko, then 9 s
left to Kosuzu) began 0.2 m in front of Kosuzu's face, where line 60's over-the-shoulder shot was, and pulled back. A
jump or a link always cut to the snapshot first, so only reading in order showed it. The renderer used to guess an opening pan from `preEvents` instead:
the last timed move over at most 2.5 s, from wherever the camera was (on a first load the default, outside the set),
even after later cuts.
That seek is what a jump to line 1 does (Prev from line 2, the slider). The motions the opening started seek the
same way (2026-12-18, #126): the game's skip to the message doesn't play them but seeks each to the message
("Story motions" above), so the build gives line 1's snapshot each one's `motionElapsedSec` (1,626 characters in 369
of the 398 parts, 0.1–22.5 s, median 4 s; 105 Episode 4 Part 3: Sayaka's and Kosuzu's paired motion, 2.5 s) and a
jump to line 1, or a tap that cuts the opening short, starts it that far in. Until then it started at line 1's
text: 103 Episode 11 Part 1's Megumi walked in again off screen, 103 Episode 15 Part 4's Kaho hadn't run in 1.5 s
after the text. Checked in the reader (headless Chrome, frames 0.2 s and 1.5 s after line 1's voice): skipped or
jumped to, line 1 now matches the opening played to within capture noise on those three parts, and the played
opening is unchanged. **A part started from its beginning plays its
opening** (2026-12-15; `playOpening`, App + StageCanvas): its first line (a part picked, the next part, a link with no
`line` or `line=1`) loads its snapshot under a black cover, then the stage goes back to where the part starts (the
build's initial stage: nothing shown, the camera at (0, 0, −10), black, as the game comes in from its loading screen)
and turn 0's `preEvents` run on the stage clock (median 6 s, up to 48 s), before line 1's voice and text. The
backgrounds and props the opening shows on the way load with the line. Next or a tap skips to line 1's state (the
game's tap skips to the message too); App holds the loading pill and the text and silences the BGM until the opening's
own commands bring the sound in. The opening's events end at line 1's message; what runs with the message (the commands
after it before the first wait, which the build folds into the line's snapshot) is applied when it ends, in order:
expression blends, look-at turns, the motions started there (2026-12-16; in 111 of the 398 parts a motion, in 75 an
expression change). Before, they never ran: 103 Episode 4 Part 2's and 103 Episode 7 Part 2's Kaho didn't wave on line
1. If the stage gate times out (15 s on a first load), the opening is skipped: over a
stage still loading it showed nothing. Checked against the recordings (`compare_story_youtube.py`'s videos): 104
Episode 2 Part 5 (black, the platform fades in, Kaho runs on), 105 Episode 4 Part 3 (the sky pan, the fade, the lesson
room), 103 Episode 1 Part 1 (the pan up the station gate) play in step with the game. The start is covered (in that fade's colour, black
or white) only when the opening's first fade is a reveal (most open with `暗転_アウト`); 12 openings that play have no fade
and open on their first shot, and until 2026-12-16 stayed black under line 1 (104 Episode 1 Part 15, 103 Episode 11
Part 5); 104-ep1-part13's first fade is a `暗転_イン` at 13 s, so it starts clear too. When the opening ends with its fades
in another state than line 1's (a transition the build skips), line 1's is applied. The build lists script commands no
handler took (`[INFO] … no handler took`).
A command line runs whatever follows its `]` and with an empty argument: 27 lines in the scripts have stray text after
it (10400205's `[カメラ移動 -1.57,0.02,-4.72 0]s`, whose camera the recording shows; 10500208's `... 2 0] 0#…`, Hime's
handshake) and 30 are `[セピア開始 ]` / `[セピア終了 ]`. The build dropped them until 2026-12-15, among them a 5 s wait
and a message, so 105 Episode 5 Part 5 gained line 96 and its later lines moved down by one (34 parts rebuilt).
Commands `scripts/build_scenarios.py` handles:

- **Characters**: `キャラ表示` (name, costume, expression controller, pos, rot), `キャラ非表示`,
  `キャラ描画有効/無効`, `キャラ移動`, `キャラ向き変更`, `キャラ視線変更`, `キャラ表情変更`,
  `キャラモーション再生 / 即時再生` (motion id), `顔紅潮操作`, hand props
  `キャラ小物直接表示 / 表示 / 非表示` (see "Props and hand props" below), tears `涙生成 / 涙再生 / 全涙停止 /
  流涙停止` (see "Tears" below; unhandled until 2026-12-16)
- **Stage**: `3Dオブジェクト表示/非表示` (props), `背景表示/移動/回転`, `カメラ移動/回転`,
  `被写界深度開始/変更/終了` (see "Depth of field" below), `プリセットポストエフェクト開始/終了` (see "Post-processing" below), `セピア開始/終了`, `モノクロ開始/終了` (see "Sepia and monochrome" below),
  fades `暗転_イン/アウト`, `ブラックアウト_…`, `円_…`, `ブラックアウトフロムレフト_…` (see "Screen fades" below; the last
  unhandled until 2026-12-16, its `_アウト` never lifted the black: 103 Episode 17 Part 8 stayed black from line 16)
- **Audio**: `BGM再生`, `BGMクロスフェード再生`, `BGM停止`, `SE再生 <id> <volume> <fadeInSec>`,
  `SE停止 <id> <fadeOutSec>`, `ボイス再生`, `BGMボリューム変更`, `SEボリューム変更` (see "Audio commands" below),
  `スナップショット設定 <name>` / `スナップショット解除` (reverb, "Bus snapshots" above)
- **Timing**: `待機 秒数指定 <sec>`
- **Movies**: `動画表示 <name>`, `動画非表示` (see "Movies" below)
- **Novel mode**: `ノベル開始`, `ノベル終了`, `ノベル背景更新`, `ノベルテキスト削除`, `ノベルテキスト追加 <text> [voiceId]`
  (see "Novel mode" below)
- **Text**: `メッセージ表示 <speaker> <voiceId> <text>`, `ボイス無しメッセージ表示 <speaker> <text> [viewSec]`. An
  unvoiced message (`MessageOnlyCommand`) holds the timeline for its `viewSec` (ViewTime =
  `GetRValue(0)`, 5.1.0 RVA 0x413BCEC; `IsWaitPlayEnd` true, RVA 0x413BCD4), unlike a voiced one: the build waits that
  long after it, so the line's `durationSec` (which auto mode waits out) and the commands after it follow the game. The
  arguments are single-space separated (an empty speaker leaves two spaces, 10300401). All 71 (55 live) have a
  `viewSec`; until 2026-12-16 it was shown as text (`～♪ 5`) and nothing waited, so the montage shots after it ran at once
  (103 Episode 15 Part 6 lines 10–13).
- **Operands** (`StoryScriptConverter.AdvScriptLineToMnemonic`, 5.1.0 RVA 0x4162124): each is tried as a Vector3
  (`TryVector3Parse`, RVA 0x41627C4: split on `,`, two or three numbers, z 0 when two), then a float array (four or
  more), then a float (`rValues`), else a string (`sValues`). The build follows it in `vector3_operand`. Operands are
  split on a space or a full-width space (`MnemonicSplitCharacters = {' ', '　'}`, set in the class's .cctor, RVA
  0x41634FC). The build's `str.split()` splits on both, and on tabs too, which the game keeps in the operand (one
  script has a tab, 10400117 line 1558, at the end of a vector, where it makes no difference). What it changed on
  2026-12-30:
  - 104 Episode 4 Part 4 seats five members with `[キャラ移動 吟子 -0.8,-1.25]`. The build had put them at
    (0, −1, −2), behind the camera, so Kaho's line 14 and Ginko's line 41 showed only the sliding doors.
  - 10300303's `[カメラ回転 0,0.0]` is (0, 0, 0); the build kept the shot before's (1, 355, 0). 10301702's
    `[カメラ回転 0.00,158　.00,0.00]` (a full-width space) is (0, 158, 0): 103 Episode 17 Part 2 line 37 frames Megumi, as
    its `#カメラ移動（慈）` says, where the build had kept 180 and shown Sayaka. The light rotations `0.180,0`
    (10301701) are (0.18°, 0, 0).
  - A gaze `向き指定` reads the first float (`CharaLookCommand.DoExecute`, RVA 0x4133344; its `角度指定` too, which no
    script uses), so 10301703's `-0,25 0.7` (a vector) and 10301205's and 10400109's `0.3.5 0.7` (a string) are gaze 0.7
    with no duration. The build had used `[-0, 25, 0]` over 0.7 s, and had skipped the other two.

  The gaze commands were audited on 2026-12-30: all 13,465 (`向き指定` or `座標指定`) read as the game reads them except
  those three.

The game's story is one timeline. Voiced messages don't block (`MessageCommand.IsWaitPlayEnd`,
RVA 0x413A9C0, returns false); only `待機` (`WaitCommand`) and fades with `完了待ち`
(`TransitionCommand.IsWaitPlayEnd`) advance it, and the waits after a line add up to roughly its
on-screen time. Tapping "next" (`StoryUIWindow.OnClickMessageArea`, RVA 0x41724A8) scans forward
from `StoryCore.ProgramCount` to the next `メッセージ表示` / `ボイス無しメッセージ表示` and
`SkipLine`s to its line and `startTimeSec`. So **a line starts at its message**, and the commands
after a line's last wait (camera cut, expression, motion for the next speaker) run *with the next
message*. The build holds them (`tail` in `compile_script`) and assigns them to the next line's
opening. Instant ones fold into its `stateBefore`; timed ones (pans, moves, fades) are scheduled
at offset 0 from their start value. They used to fire at the end of the previous line while its
text was still up. One voice file can span several consecutive lines; the build splits it into
sub-clips by those cumulative waits (`voiceStartSec`/`voiceEndSec`).

`StoryCore.Execute` (5.1.0 RVA 0x4150918) runs commands in a loop within one call, returning only when one is still
busy, so everything from the last wait to the message (motions, camera moves, the message's voice) starts in the same
frame. The reader matches it: from applying a line's snapshot until the line's voice plays (`AudioMixer.playVoice`'s
`onStarted`; at once for a line without one), `StageCanvas` holds its stage clock (motions, blends, pans, cloth) and the
line's timed events and line-start fade (#117). Before 2026-12-16 they ran from the snapshot: on 103-ep15-part3 line 28
they were 0.09 s ahead of the voice read in order on a laptop, 0.8 s with the CPU slowed 6× (the voice file opening),
and 3.9 s on a cold load (the stage gate's wait). A voice that hasn't started after 2 s lets the stage go on without it.

**Audio commands** (5.1.0 RVAs). A sound command's numbers and names are separate operand lists (`rValues`, `sValues`;
`Operands.GetRValue` 0x4146A88 reads 0 past the end), so 10301301's `[BGMボリューム変更 0.3 bgm_… bgm_… 3]` is volume
0.3 over 3 s. None of these holds the timeline (`IsWaitPlayEnd` false).
- `[ボイス再生 <cue> [volume] [fadeIn] [fadeOut]]` (`VoicePlayCommand.DoExecute` 0x41484A4; 39 uses in 28 parts,
  all with the cue only): `StorySoundManager.PlayVoice(cue, volume, fadeIn, fadeOut, playedTime)` (0x416640C), volume
  `rValues[0]` or 1 when there are none (`SoundPlayCommand.Volume` 0x412EEE4). That overload passes characterName `""`,
  messageVoice false and **isLipSync false**: no mouth moves (the scripts add `[キャラ口パク開始]` where one should,
  10301703). It plays on the voice source a message's voice uses, and `PlayVoiceInternal` (0x4166E10) stops that
  source first: a new voice of either kind cuts the one playing. 34 come right before an unvoiced message with the
  same text (often a `#[メッセージ表示 …]` commented out under it), whose `viewSec` paces the line; 5 play mid-line after
  a wait (103 Episode 9 Part 3 line 94, 104 Episode 1 Part 11 line 2, three in a row in 104 Episode 3 Part 9.1 line 138). The clips are the part's own
  `vo_adv_<scriptId>_*` waves, already in the store. The build emits `voice_play` events (a line's opening ones at
  offset 0; one with line 1's message goes on line 1, not the opening, or a jump to line 1 would lose it); the reader
  plays them on their own element (`AudioMixer.playScriptVoice`, into the voice gain after the lip-sync analyser),
  cutting and cut by the line voice; a line voice it cuts counts as finished when it ends. Replay on an unvoiced line
  plays its `ボイス再生` again. Measured against the YouTube recordings on 2026-12-16 (each clip's envelope cross-correlated with the
  video's audio near its line, `compare_story_youtube.py --sync-only` for the line times): 11 clips in 7 parts start
  within 0.12 s of where the reader plays them (103 Ep6 Pt4 22, 103 Ep12 Pt8 1, 103 Ep14 Pt3 15, 103 Ep18 Pt6 24 / 62,
  104 Ep3 Pt9.1 138 ×3, 104 Ep10 Pt1 2, 105 Ep4 Pt7 74 / 75; correlation 0.60–0.88).
- `[BGMボリューム変更 <acb> <cue> <volume> <sec>]` (`BgmVolumeChangeCommand.DoExecute` 0x412F8C8; 34 uses):
  `ChangeVolumeBgm` (0x4164D40) → `SoundManager.SetVolume(BGM, cue, volume, sec)` (0x418F454), which fades each
  playback of that cue **linearly** from its volume to `volume` over `sec` (`SoundManager.DOFade`'s coroutine,
  0x41967DC: `Time.deltaTime` steps, held while the source is paused), or sets it at once for 0 s. The volume is
  absolute, like `BGM再生`'s. A cue that isn't playing is left alone (the build warns and skips it).
- `[BGM停止 <acb> <cue> <sec>]` (`BgmStopCommand.DoExecute` 0x412F788; 1,069 uses, 1,055 with a time, mostly 2–6 s):
  `StorySoundManager.StopBgm` (0x4164B7C) → `SoundManager.FadeOut` (0x4191974), which runs the same `DOFade` as
  `BGMボリューム変更` (linear, from where the volume is) to 0 over `sec`, and stops the playback when it's done
  (`CriAtomExPlayback.Stop`, its onFinish 0x4196738); at once for 0 s. `AudioMixer.stopBgm` does that (since 2026-12-21,
  #325; the reader stopped the music at once before). A stop with a line's message is scheduled at offset 0 (the build
  adds it to the line's events when it has a time and no `BGM再生` follows in the moment), so reading on the music fades
  out with the line, and a fade still running into the next line runs on; a jump lands on the line's silence.
- `[SEボリューム変更 <cue> <volume> <sec>]` (`SeVolumeChangeCommand.DoExecute` 0x4140AB8; 4 uses, all ambience beds):
  `ChangeVolume(SE, cue, volume, sec, playedTime)` (0x4164EEC), the same fade.
  The build keeps both as timed fields (`audio.bgmVolume`, a bed's volume): a line opening with a fade starts from the
  old volume and fades at offset 0. `AudioMixer.fadeBgmVolume` / `fadeSeVolume` step them linearly on the fade timer;
  reading on, a fade still running into the next line runs on (a jump lands on the line's level), and the BGM's holds
  while the reader pauses the BGM.
- `[SE環境設定 <group> <cue>]` (`SeEnvCommand.DoExecute` 0x413FB54, skip or not; 17 uses in 15 parts, e.g. `dirt_step
  wood_step`): `StorySoundManager.SetSeEnvironment` (0x4166694) finds the `story_seenvironment` asset's group named
  `<group>` and its cue named `<cue>`, and maps the group's `SeName` to that cue's `CueName` in `SeEnvironmentDictionary`.
  Only motion animation events read it (`CharaShowCommand.<SetupPlaySEEvent>b__0`, 0x4136A3C: a `PlaySe$<cue>` event plays
  the mapped cue instead), i.e. which footsteps a walk plays ("Motion sound effects" below). The build keeps the map as
  the line's `audio.seEnv` (and an `se_env` event mid-line); the two `sand_step` uses in 105 Episode 5 Part 2 name a cue
  the asset doesn't have, so they change nothing. `SE再生` doesn't read it (`PlaySe` 0x4165B3C only turns a numeric cue
  into a name, `ConvertSeCueName` 0x4165CAC).

The compiled `public/data/scenarios/<slug>.json` has, per line, a full `stateBefore` stage
snapshot (so any line can be jumped to), timed `intraEvents`, aligned translations, `tokensJp`
(Japanese word segmentation, see `scripts/jp_lexer.py`), and a per-episode `lexicon`.

Building: `npm run build-scenarios -- 103003 10400701` compiles those parts (8-digit script ids)
or every part of a series (6-digit `AdvSeries` id); with no ids it rebuilds every part already in
`public/data/catalog.json`. Catalog text comes from `public/data/story_index.json` (the game's
AdvSeries/AdvDatas, `scripts/build_story_index.py`) with `EPISODE_OVERRIDES` for episode 1's
hand-written English; new parts are merged into the catalog in story order. Translations are
Hasu-KO's per-part pages (cached as `data_cache/hasuko_<lang>_<id>.html`; some bonus parts have
none) plus, for the 103rd term only, Idol Story's English (`en_idolst`, `scripts/idolst_en.py`):
idol.st's wiki is the public GitHub wiki `MagiCircles/IdolStoryWiki.wiki`, cached as
`data_cache/idolst_en_<id>.md`. Its rows are aligned by speaker sequence, and same-speaker runs
that idol.st merges or splits are re-cut using Hasu-KO's English as the reference. Every
contributor on the page's credit line goes into the source's `credits` (shown in the Credits panel). From 103 Episode 9 to the end of the 105th term, and for the bonus chapters 200001/200002, there is also Riimuda's English (`en_riimuda`, `scripts/riimuda_en.py`): one Pastebin transcript per episode (`pastebin.com/u/kahokozusaikou`). **Pastebin is blocked on this Mac**, so the pastes are cached verbatim in `data_cache/riimuda/` (fetched elsewhere; `NOTES.md` there) and that cache is the source of truth. `uv run scripts/riimuda_en.py index` cuts each episode into our parts against the compiled scenarios (speaker alignment over the whole episode, cuts snapped to its part markers: `PART n`, or a stand-alone all-caps title such as `ABYSS`, `ED 1`, `S.R.K 2`, `CODA 3`, which until 2026-12-15 was read as a line of the last speaker and put 195 lines of 34 parts one row off, all of 105 Ep5 ABYSS included; a speaker doesn't carry over a marker, so ABYSS's unnamed narration has no name, like the game's) into `data_cache/riimuda_index.json`; the build aligns each part's rows like Idol Story's. Both share `idolst_en._norm_speaker`, which maps the scripts' Japanese-only NPC names and variants (`(慈)`, `慈・配信`, `広実` → Hiromi) to the translations' English ones. Afterwards set the index's `available` flags to the compiled files (rerunning
`build_story_index.py` also refreshes its Hasu-KO titles, a separate change). Assets must be in
the store manifest first (export, upload, `scripts/update_store_manifest.sh`); every prop is our
self-contained export, `ppadv/<id>/<id>.glb`. The files
are ~1.3 MB each (median gzip ~135 KB); over half is the per-line `stateBefore` snapshot.

**Converting motions** (`uv run scripts/export_motions.py --scripts 10300101 10300102 --check`,
or explicit `mot_…` ids). The clips are Mecanim *humanoid* clips: curves hold muscle values,
root motion and IK goals, not bone transforms. `scripts/unity_assets.py` does it:
- `decode_clip`: `m_MuscleClip.m_Clip` = streamed (cubic segments), streamed discrete (stepped; Unity 2022's
  `discreteCurveCount`: an int property's value as an int; a sprite swap stores its index as a float, so its row needs
  reading back as one), dense and constant curves, in that order; bindings with typeID 95 (Animator). Only 3 of the
  iOS dump's clips outside School Idol Stage have discrete curves (two event-button controllers and
  `__quest_skill_trick_star01`; scanned 2026-12-25), none of them exported; before then the dense and constant curves
  of such a clip took the wrong bindings. No clip in the dump has both int and dense curves, so their order against
  each other is unchecked; `export_gacha_anim.py`, which lays the curves out itself, stops on a clip with int curves. Attributes 7–9 RootT, 10–13 RootQ, 14–41
  IK goals (LeftFoot, RightFoot, LeftHand, RightHand: T+Q each), 42–96 the 55 body muscles,
  97–136 the 40 finger muscles.
- `Avatar` + `HumanoidBaker`: Unity's humanoid math on a reference Avatar (Kaho's body rig,
  container `__scsch011kahdea.fbx`). Per bone: `preQ · ZYRoll(tan(½·angle)) · conj(postQ)`, with
  the muscle → angle from its limits. The hips come from RootT/RootQ, which describe the
  centre of mass and a body frame built from the legs and arms. The centre of mass is a mass-weighted mix of
  joints (`MASS_POINT`), read off Unity's own solve by least squares (bodyPosition is linear in the posed
  joints): the hips a third of the way from the upper legs' midpoint to the spine (the hips joint on most game
  Avatars, whose upper legs sit level with it; 2026-12-15, the midpoint fixed Tsuzuri's `3d_costume_1001102201`, 3 mm
  off before, and the PJSK Avatars, 4.3 mm), the upper chest at the mean of itself, the neck and both
  shoulders, head, hands, feet and toes at their joint, other bones halfway to their child, and the **left**
  forearm halfway between the left upper arm and the wrist (Unity's quirk; the right one is elbow to wrist).
  Exact to 0.0004 mm on three Avatars; the midpoint rule it replaced put the hips up to 3 mm off. The body
  frame (up = upper arms' midpoint − upper legs' midpoint, right = both left-to-right vectors summed) matches
  bodyRotation to 0.014° rms but up to 0.11° of yaw (correlated with spine twist). The browser solver
  (`src/live/humanoid.ts`) measures it against the frame at zero muscles taken back to the hips' rest rotation
  (`bodyRef`): identity within 0.001° on most game Avatars, 0.1° on a few (`3d_costume_3002102301`: residuals
  0.10° -> 0.05°), 3.17° on the PJSK Avatars (-> 0.32° worst); `unity_assets.py` doesn't apply it yet. That leaves
  joints within 0.003 mm median, 0.8 mm worst over 200 frames. The story motions in the store were baked with
  the midpoint rule (hips up to 3 mm off; not re-baked for that alone), except the 488 mirrored ones re-exported on
  2026-12-16; `mrs_smd.py`'s five 2023 lives too.
- **Twist distribution** (`distribute_twist`): each limb bone keeps its Avatar's share of its own roll
  (the twist muscle's angle, ZYRoll's x term, about `postQ · x`) and turns its child by the rest about the
  same axis, so the child's world rotation stays put. The shares are the Avatar's Upper Arm / Lower Arm /
  Upper Leg / Lower Leg Twist (`m_ArmTwist`, `m_ForeArmTwist`, `m_UpperLegTwist`, `m_LegTwist`): (1, 0, 1,
  0) on 398 of the 415 body Avatars, so the forearm and shin twist muscles turn the hand and foot, not the
  forearm and shin (0.5 everywhere on 13, (1, 0, 0, 1) on 4; `src/live/avatarTwist.ts`). A bone passes
  on only its own roll, not what it received. The foot's "Twist In-Out" is Unity's FootInOut, on **y**:
  the Avatars give its x no range, and mapping it to x (as before 2026-12-11) dropped every foot twist.
  Checked with Unity 2022.3's `HumanPoseHandler.SetHumanPose` on three Avatars (one of each setting): every
  human bone within 0.04°, joints within 0.08 mm on those frames (`.inspect-tmp/unity-bundles`). Before the fix the
  forearms of 22,896 of the store's 25,330 clips were off by over 20° (worst 235°, `m_00_02350@a`), and
  260 clips lost over 20° of foot twist (worst 73°, `m_00_50322@o`). The live viewer's `humanoid.ts` does
  the same; its older avatar files have no `twist` and the foot twist on x, so it looks the shares up by
  Avatar name and moves muscles 27 and 35 to y itself. Except the 2023 SyncMotionData lives (103期10月度 to
  1月度): their packets are Transform rotations with the twist already placed (the forearm keeps its roll,
  the hands show none), which the game showed as they were, so their index.json has `twistDistribution:
  false` (`mrs_export.py` writes it) and the viewer skips the distribution there.
- The output uses the same Unity → glTF convention as the costume GLBs (`t: (-x, y, z)`,
  `q: (x, -y, -z, w)`).

**Validate against the raw data itself, never against third-party exports.** Each clip stores
IK-goal curves for the hands and feet, so `--check` measures how far the baked wrists land from
the clip's own hand goals. Across episode 1's 580 main clips the median is 0.3 cm, 90% are under
1.9 cm, and the worst is 2.8 cm. That gap isn't a decoding error or drift: the baked hand
*rotations* match the goals' rotations exactly (median 0.00°), and the error doesn't grow over a
clip. It's body proportions: the goals record where the hands were on the body the motion was
made on, and the same clips baked on the 14 character rigs give 0.26 cm (Sachi) to 2.5 cm (Kozue,
Hime). The game shows the same gap, since nothing applies IK (Foot IK off, IK layer at weight 0).
Foot goals sit at the sole, 8.1 cm below the ankle. Check motions in the real reader
(`<StageCanvas />` in a browser, see `docs/dev-environment.md`), not with `scripts/render_motion_preview.py`:
that CPU renderer predates the ground rule above and doesn't exercise the shaders, mixer or
retargeting; it's kept only for the old proof videos. `3d/metadata/motions.json` has the Japanese
description of each motion, which is useful for checking what you see.

## Story motions (`Tecotec.CharaMotionCommand`, `Tecotec.MotionHandler`)

`[キャラモーション再生 <char> <mot> <playType> [breathing]]` (`CharaMotionCommand.DoExecute`,
RVA 0x4133244):
- `playType` is `MotionHandler.MotionPlayType`, and picks the state the new motion **starts in**
  (`PlayTypeToStateHash`): `0 Normal` → `in`, `1 LoopToLoop` → `loop`, `2 LoopToAction` →
  `action`. The story scripts almost always pass `2`, so **story motions start at `@a`, not
  `@i`**; the `@i` clip is skipped and the crossfade covers the gap from the current pose.
- It then calls `ModelHandler.Play(controller, stateHash, transitionDuration: 0.5, 0, 0)`. The
  **switch blend is 0.5 s**.
- The optional 4th argument is the weight of the additive breathing layer:
  `ModelHandler.ApplyLayerWeight(PostureLayer.Breathing (= 2), arg)`. **If it's omitted the game
  sets it to 0.2** (float at 0x1aff17c), not the controller's 0.5. Values in the scripts are
  0–0.09, so story breathing is subtle.

`MotionHandler` runs its own `PlayableGraph`: an `AnimationMixerPlayable` with two
`AnimatorControllerPlayable` inputs (current, next) whose weights it crossfades (`DoBlend`,
`TransitionState` `None / PlayingOut / PlayingMix`). `Blend` (RVA 0x497D9E0):
- No motion playing yet: plays the new controller straight away, no blend.
- New state is `in` (playType 0) and the current controller has an `@o` clip: fires `out` on the
  current motion (state `PlayingOut`), plays `@o` until `transitionDuration` before its end
  (`outClip.length − 0.5`), and only then crossfades into the new motion over 0.5 s. **This is
  the only path that ever plays `@o`.**
- Otherwise (playType 1 or 2, i.e. nearly every story line): crossfades from the current
  motion into the new one over 0.5 s right away. `@o` never plays.

`[キャラモーション即時再生 <char> <mot> <playType> <t>]` (`School.CharaMotionImmediatelyCommand`,
RVA 0x43ED9E8): the same `playType` → state mapping, then
`AdvCharaMotionState.CreateNovelState(controller, stateHash, normalizedTime: t)` and
`ModelHandler.SetMotionImmediately`. **The 4th argument (0.3–1) is the normalized time within
that state to jump to**, with no blend. E.g. `2 1` = the end of `@a`.

`ModelConstants` (static ctor RVA 0x497ADEC): `SecondsToEndLipSync = 0.2`,
`LookRatioSpeedMultiplier = 4.0`, `MagicaBoneClothBlendWeight = 0.2`, `LookAtMaxAngle = 90°`.
Animation-event keys use `#` between events, `$` before params and `:` between a param and
its value (keys `PlaySe`, `StopSe`, `OnLoopEnd`, `OnOutEnd`; "Motion sound effects" below).


## Motion sound effects (claps, footsteps; `src/engine/motionSe.ts`, #122)

45 of the story's 2,539 motions carry sound on their clips: 515 Unity animation events `PlaySe$<cue>[:stop[:fade]]` (170
claps, 280 footsteps, a boat, cloth shakes, stomps, door knocks, brushing off). `scripts/export_motion_se.py` reads them
from the motion bundles into `3d/metadata/motion_se.json` (26 KB; the GLBs don't carry events), with the cues' waves and
parameters, and `story_seenvironment` into `data_cache/story_seenvironment.json` for the build.

What the game does (5.1.0 RVAs):
- The events call `MotionEventDispatcher.Dispatch(string)` (0x4981294) as the clip's time passes them, on every clip the
  motion's controller plays and every time round a loop. Dispatch splits the string on `#`; `100` and `200` are the loop
  and out ends' callbacks; `PlaySe` / `StopSe` go to the callbacks `CharaShowCommand.SetupPlaySEEvent` (0x41366BC)
  registers. No story motion has a `StopSe`.
- `<SetupPlaySEEvent>b__0` (0x4136A3C) splits the arguments on `:`, swaps the cue through `[SE環境設定]`'s map, and if the
  cue sheet has it (`SoundManager.IsExistCue`) calls `MotionEventDispatcher.PlaySe` (0x4980E14): `stop` is the second
  value not being `"0"`, `fade` the third (both default `"0"`). During a blend a cue played since the last motion change
  isn't played again; otherwise the cue is noted (`playingSeInfoList`) and played with `SoundManager.Play(SE, cue, 1)`
  once, on the cue's own bus (`SE_Design_Other`), so it takes the bus snapshot's reverb.
- A motion change (`MotionHandler.Blend` 0x497E1E8, from `[キャラモーション再生]`) calls `MotionChangeStart` (0x49809F0)
  first: every cue played since the last change goes on the ban list for the coming blend, and one whose event said
  `stop` gets `SoundManager.SetVolume(SE, cue, 0, fade)` (`PlaySeInfo.Stop`, 0x4980CC0): every playback of that cue
  fades out, whoever played it (claps say `stop` with fade 0, so a clapping motion cut short goes quiet at once).
  `DoBlend` (0x49818DC) keeps the old motion playing in its own `AnimatorControllerPlayable` for the 0.5 s crossfade,
  firing its events too; `EndBlend` (0x4981ED8, `MotionBlendEnd`) lifts the ban. A playType 0 motion's `@o` plays
  between the change and the blend.
- `SetMotionImmediately` (0x497E060: `[キャラモーション即時再生]`, a skip, a tap) jumps the Animator (`Animator.Play` +
  `Update(0)`) with no motion change and fires none of the events it jumps over. Its `ResetTransition` stops a blend
  without `MotionBlendEnd`, so that blend's ban stays until the next change.
- A hidden character keeps animating (`CharaHideCommand` -> `ModelHandler.Dismiss` 0x497C5FC moves the model away; the
  costumes' Animators are `AlwaysAnimate`), so her motion's sounds go on.

**The cues play the way CRI plays them.** These cues aren't one wave: each is a sequence of 1-5 tracks with level and
pitch commands no public ACB tool names. `scripts/capture_cri_cues.py` played every one 24 times through the game's own
`libcri_ware_unity.so` (the reverb harness, `scripts/cri_reverb/harness.c`, in its "cue" mode, on the `LLLL_alfa`
emulator, 2026-12-20), recorded the input of `SE_Design_Other` and matched each play against the cue's waves (residual
−12 to −70 dB):
- sequence type 4 picks one track per play, never the one before (0 repeats in 24 plays of each 3-5 track cue; the
  2-track stomp alternates); type 0 plays its one track;
- sequence command 0x57 is the cue's volume × 0.01: claps 70 → −3.10 dB, footsteps 45 → −6.94 dB, cloth 60 → −4.45 dB,
  the concrete stomp 80 → −1.94 dB (each measured within 0.02 dB);
- 0x05 is a pitch offset in cents (the boat +50, cloth +100) and 0x08 a random pitch within ± that many cents (25: plays
  from −25 to +24 cents), applied by resampling (the clip gets shorter as it gets higher);
- 0x5A (80, on the footsteps) and the synths' 0x79 (50) changed neither level nor pitch.

So `sound/effects/` has each track of a cue of several as its own file (`<cue>-<n>.webm`; a one-track cue stays
`<cue>.webm`), and `motion_se.json`'s `cues` the cue's waves, volume, pitch and random pitch: the 12 cues motions play,
and since #331 (2026-12-20) the scripts' `[SE再生]` cues that aren't one wave at their own level. `SE再生` plays the same
CRI cue (`StorySoundManager.PlaySe` -> `SoundManager.Play(SE, cue, volume)`): 18 of the 173 cues it uses (428 of its
2,222 uses) have more to them, e.g. `se_adv_clap_0001` (220 uses: 5 waves, 0.7, ±25 cents), the doors at 0.5, ambience
beds at 0.5-1.2 (each one wave, no pitch: the exporter stops on a bed with more). `se_adv_pencilroll_0001` isn't in the
sheet at all (the game plays nothing; nor does the reader, which has no file). The reader multiplies every SE track by
its cue's volume (`AudioMixer.setCueVolume`, one-shots and beds alike, so `[SE再生]`'s volume and `[SEボリューム変更]` scale
it as the player's volume does in CRI), and an `SE再生` one-shot of a listed cue picks its wave and pitch with the motions'
`pickCuePlay`. Before #331 a scripted clap was always one wave at full level, 3.1 dB over the game's.

**In the reader.** `storyMotion.ts` follows each motion's clip time (in, action, loop as often as it wraps, an `@o`) and
fires the events in (time, time + dt] each frame, the old motion's as well for the 0.5 s after a switch; a seek (a part's
opening, a tap's `skipSeeks`), 即時再生 or a jump fires nothing it passes over, and a jump starts the dispatcher clean
(`StoryMotionStart.jump`). Each character's `MotionSeDispatcher` (motionSe.ts) does the map, the ban and the stop as
above; `pickCuePlay` the random-no-repeat wave (per cue, across characters, like CRI's) and pitch. They play as one-shots
on the SE bus (`AudioMixer.playOneShotSe` with a `rate`, `stopOneShotSe`), from decoded buffers on every browser
(`buffered`, BufferedAudio): played on `<audio>` elements in desktop Chrome they started up to 0.15 s late, two footsteps
0.4 s apart sounding together. A motion's waves are decoded as it starts (its first event comes 0.07 s in at the
earliest) and downloaded with it by the preloader (with the line's `[SE環境設定]` swap); a jump's `stopOneShotSes` stops them with
the other one-shots, and a jump or a part's opening drops the old motion's blend (`resetMotionSe`; under the opening the
members aren't on stage yet, so their snapshot motions are silent until the opening starts theirs).

**Checked against the official recordings** (2026-12-20): the reader's SE times, logged in headless Chrome on the
dev server (the line before, then Next), against the video's audio around the same line (`compare_story_youtube.py`'s
line alignment; each cue's waves at its pitch matched over the line, as z-scores; the best common shift of the line's SEs
against the score at other shifts):
- the boat (104 Episode 1 Part 8, lines 56 and 61): z 106, 69 and 13 at +0.085 / +0.075 s (other shifts: 95th
  percentile 6.1);
- door knocks (103 Episode 15 Part 3, line 3): all three at +0.015 s, z 21-34 (95th percentile 6.8);
- claps (104 Episode 8 Part 7, line 90, 25 claps): best shift +0.020 s, mean z 5.0, single claps up to z 10.6 (95th
  percentile 3.5); 104 Episode 7 Part 8 line 76 +0.020 s (mean z 4.2 against 2.9); 105 Episode 2 Part 5 line 29's
  are lost under the music (17-21 ms waves);
- footsteps are faint (−6.9 dB, under music): 103 Episode 1 Part 5 line 99, Kaho running after `[SE環境設定 dirt_step
  concrete_step]`, best shift +0.045 s with the concrete waves, mean z 4.4 against a 95th percentile of 3.8. The dirt
  waves score higher at −0.75 s (a few steps at z 23-39, the rest under 6), so which footstep set the recording has isn't
  settled by the audio; the game's code maps it to concrete.
In the reader, `[SE環境設定 concrete_step wood_step]` in 105 Episode 7 Part 4 line 96 turns the concrete steps of
`mot_00_01284` into wood ones; a jump into 105 Episode 8 Part 5 line 11 (three members clapping since line 10) and a tap
through line 10 both start the claps at the loop's own times, with no burst at the line's start.

## Expressions, blinking, lip-sync in story mode (`Tecotec.EmotionHandler`)

Story mode turns the live `Inspix.CharacterExpression` AnimatorController system off
(`ModelHandler.DisableLiveExpressionSystem`) and drives blendshapes from `Tecotec.EmotionHandler`
with the per-character `emotion_<char>` bundle (`Tecotec.EmotionData`). For Kaho:
`TransitionTime = 0.2` s linear between expressions; blink every `5.0` s
(`CloseTime 0.1`, `CloseStayTime 0.1`, `OpenFadeTime 0.1`, `Eyelids_Close_L/R` at 100);
lip-sync on `Mouth_A…O`, plus an A/B mode (`Mouth_A`, `LipWeights [0, 40, 70]`,
`LipInterval 0.125` s); 46 named emotions, each with `OverrideBlink` (1 = no blinking),
`OverrideLipSync`, `UnuseTransition` and its blendshape keys. Decoded and ported in
`src/engine/storyEmotion.ts` (method names and RVAs in its comments):
- `PlayEmotion` lerps every key linearly from the weights on screen (read back as ints) over
  `TransitionTime`, or the command's 3rd argument (`[キャラ表情変更 c NAME 0.7]`, 0 = instant).
- Blink only for emotions without `OverrideBlink` (for Kaho 3 of 46): the timer runs only while
  no blink or expression transition is active; close linearly over `CloseTime`, hold
  `CloseStayTime`, then the eyelids **snap** back on the first open frame (verified in
  `TransitionBlink`, 0x4979A38). No randomness. The interval's timer also waits out `OpenFadeTime`, so blinks start
  every `BlinkInterval + CloseTime + CloseStayTime + OpenFadeTime`. That's 5.3 s for Kaho. The intervals by character:
  5 s for most, 6 s Sayaka, Tsukasa and Hiromi, 7 s Kozue, 8 s Tsuzuri. Open fade 0.15 s for Aoi, Ceras, Ginko, Hime,
  Izumi, Kosuzu and Maika, 0.1 s for the rest (2026-12-22). The character viewer and the live costume picker's preview (and the beta's campus walk once it moves over) use
  this blink on the live face rig (`src/live/faceTiming.ts` `storyBlinkAt`, a function of the
  clock since she appeared; unlike the game's, its phase doesn't stand still while an expression forbids blinking). The game blinks a live costume only on a stream's switch packets (docs/live-viewer.md,
  "Switch packets"), and these pages have no stream.
- **Story lip-sync is an A/B flap, not vowels**: while a voice is audible the CRI lip-sync callback
  calls `PlayABLip`, which every `LipInterval` sets `Face_.Mouth_A` to a random entry of
  `LipWeights` (never the same index twice) **on top of** the expression's mouth; 0.2 s after the
  last pulse the vowel keys snap back. `PlayLipSync` (per-vowel) is never called.
  `[キャラ口パク開始 c sec]` runs the same flap for `sec` seconds without a voice.
- **What "audible" means in the reader** (`AudioMixer.getLipSync`): the game analyses the voice as it plays
  (`StorySoundManager.SetLipSync` puts a `CriLipsAtomAnalyzer` on the voice's `CriAtomSource`); there's no
  precomputed lip track for story voices. The reader routes the voice into an `AnalyserNode` and gates the flap on its
  RMS (`VOICE_AUDIBLE_LEVEL`, ours). On iPhones that analyser heard nothing until #210 ("Voices and SEs on WebKit",
  under Audio).
- `[顔紅潮操作 c lv fade]` (`SchoolTears.FlushingController`, `src/engine/faceFlush.ts`) fades
  `_SecondaryColor.a` on the face material (secondary texture `face_cheek_cry`) over 0.1–10 s.
  The shipped iOS UberToon programs never sample `_SecondaryTex`, so nothing is drawn (Android's
  shader is unchecked).

## Tears (`涙生成 / 涙再生 / 全涙停止 / 流涙停止`, `src/engine/storyTears.ts`)

47 parts make a character cry (2026-12-16); the reader dropped all four commands until then. From the 5.1.0 code
(`Tecotec.Tears*Command`, `TearsHandler`, `SchoolTears.TearsController / TearsAnimator / TearsSettings`):

- **The prefab.** `[涙生成 <char> 3d_tears_<charId>]` names a per-character prefab (11 in the scripts: 1021-1023,
  1031-1033, 1041-1043, 1052, 9007; the `_svc` variants aren't used by the story). The command works when the part
  *loads*: `TearsShowCommand.LoadedResource` (RVA 0x414375C) calls `ModelHandler.InitTear` (0x497C1A4) on every model
  the character has by then in script order, and its `DoExecute` does nothing. So the tears hang on the costumes shown
  above the command in the file, from the part's first line (104 Episode 6 Part 7: Hime's costume first shown below it
  has none; the one above it has them when she cries in it again). A second `涙生成` changes nothing (InitTear returns
  when the model has a TearsHandler). `OnTearLoaded` (0x497C2E4) instantiates it under the costume. Its own Spine_03 /
  Neck / Head follow the body through a `FaceBonesCopier` like the face rig's (UpperChest's world pose, Neck and Head
  local rotations); the Animator's clips set the Neck and Head offsets that fit the character's face.
- **What's in it.** 26 SkinnedMeshRenderers, all inactive in the prefab, in the toon shaders the costumes use: pooled
  tears on the lower lids (`eff_tearBottom/Stop/Hi_*`), streaks down the cheeks (`eff_*_Cheek`: a strip that scrolls a
  4-column streak texture through `_MainTex_ST`, faded by `_Transparency`), drops that run down (`eff_*_TDM*`, blend
  shapes) and gather at the chin (`eff_*_Chin`); 26 World-space ParticleSystems (a drop falling from the chin, small
  splashes) that start when a clip switches their object on.
- **The Animator** (`tears_controller_<chr>`): a Hold layer (Wait / 1stHold / 2ndHold, 0.5 s fades; the holds are
  normalized direct blend trees over `Expression_*` floats, the TUUJO entry a 1D blend over `Blink`) and 15 Flow layers
  (Wait / Idle / Flow, the long streaks StartFlow / Loop / EndFlow) started by `Flow_*` triggers, `FlowSpeed` their
  speed. Kozue's controller stores weight 0 for the base layer; Unity weighs it 1.
- **`[涙再生 <char> <store> <flow>]`** (`TearsPlayCommand.DoExecute`, 0x4142D34): rValue 0 and 1 through
  `TearsHandler.ConvertCryLevel` (0x3F0D268: truncated, 0 outside 0-5), vec3 0 the flow interval ((1, 3) s when absent;
  no script gives one), then `ModelHandler.TearsSetCryLv` on every model of the character. `TearsHandler.SetCryLv`
  (0x3F0D13C) drops a flow level of 1 or 2 and stops everything at store level 0; otherwise
  `TearsController.SetCryLevel` (0x451DE90, jump table at 0x1B02A3A) with the store level, then the flow level:
  0 IsCry off; 1 IsCry (the first hold); 2 IsCry + 2ndCry (the second, a fuller one); 3 random flows from
  `TearsSettings`' level-3 list, CanLoop off; 4 / 5 their own lists with CanLoop on (long streaks keep looping). Each
  level resets the random flow and the Flow triggers. The random flow (`StartRandomFlow`, 0x451D384) counts each
  trigger down from a time drawn in [min, max] and fires it when it runs out; the countdowns start when the prefab loads
  (`SetupFlowDictionary`, constructor interval (1, 3) at 0x1ABBBB8) and keep their place across levels. Commands with
  no numbers (`[涙再生 セラス]`) stop the tears.
- **`[全涙停止 <char>]`** (`TearsStopCommand` → `StopCry`, 0x3F0D1D4): levels 0, FlowSpeed 1. **`[流涙停止 <char>]`**
  (`TearsStopFlowOnlyCommand` → `StopCryFlowOnly`, 0x3F0D20C): `SetCryLv(store, 0, 1, 3)`. None of the commands waits
  or plays in the middle; a skip applies the same levels (`DoSkip`).
- **Expressions.** `EmotionHandler.TransitionEmotions` (0x49798CC) calls `TearsHandler.SetExpression` every frame of
  an expression change with the ratio; `TearsAnimator.SetExpression` (0x451CE68) sets `Expression_<name>` to it and
  every other `Expression_*` above 0 to 1 - ratio, for the names the controller lists. Kaho's `Expression_NORMAL_TUUJO `
  has a trailing space, so it never matches: she shows the TUUJO hold (its default weight is 1) until another listed
  expression comes. `TransitionBlink` (0x497A240) passes the closing eyelid's weight / 100 to `Blink`.
- **In the reader.** `scripts/export_tears.py --all` writes `3d/tears/<id>/<id>.glb` (export_costume.py's exporter),
  `<id>.json` (the controller, the clips sampled at 60 Hz, the prefab's default values, the particle systems) and the
  particle textures. `src/engine/tearsAnimator.ts` runs the controller; `storyTears.ts` ports TearsController /
  TearsHandler / the random flow and draws the particles with the choreo viewer's Shuriken port. The build
  (`tears_prefabs`) puts a `tears` object on a character whose costume has them: the prefab id, the TearsHandler levels
  and her latest 8 expressions; `char_tears` events carry mid-line commands. A jump to other levels restarts the
  Animator at the line's levels and runs it 2 s; it doesn't run while the character is hidden. The controller's
  joint curves are applied by `tearsAnimator.ts`, not `THREE.AnimationMixer` (CLAUDE.md's rule for bone animation):
  the mixer sums weighted actions per property, while Mecanim's override layers replace only what each state's own
  clips animate and leave the rest to the layers under them, and the same evaluator sets the active flags and material
  values the clips also carry (see below).
- **Checked against Unity.** `TearsAnimatorProbe` (in `.inspect-tmp/unity-bundles/BundleProbe-tears`) runs the game's
  prefab in Unity 2022.3.62f2 through a fixed script of the controller's calls; `scripts/check_story_tears.ts` replays it
  on the export: over 1,201 frames, Kaho 0 wrong active flags of 52,844, Kozue 3 of 50,442 (one stepped key a frame
  apart), positions within 0.01 mm, rotations 0.46° at most, blend shapes and material values exact. What it showed
  about Unity: a state with no motion writes nothing (the layers under it show through); a state with a motion
  overrides only what its own clips animate; an active flag blends like a number and is on above 0; a clip of no length
  lasts 1 s; an exit-time transition leaves the frame after the source passes it, carrying the overshoot only when it
  passed in that frame; the base layer weighs 1.
- **The particles** simulate in World space (`moveWithTransform` 1) on the moving face: `SystemSim(sys, seed, true)`
  places each burst at the emitter's pose at its time (the `particle_splash` bursts come 0.1 s after the start) and
  leaves the particles where they were born. The lower-lid splashes (`particle_splashL/R`, 2 per prefab) have an
  Inherit Velocity module (5.1.0 data, all 11 prefabs: Current mode, constant multiplier -0.04, `emitterVelocityMode`
  Rigidbody with no Rigidbody, so the transform's motion). Measured in Unity 2022.3.62f2 (2026-12-20,
  `TearsInheritProbe`: the game's `particle_splashL` with the prefab moved on a path, stepped by `Simulate(dt)`;
  `scripts/check_particle_inherit.ts` replays it): Current mode puts the emitter's velocity over the step × the curve
  into each particle's *animated* velocity, every step (it doesn't build up: the step after the emitter stops it's 0),
  and Limit Velocity limits the total with it in, writing the excess back into the particle's own velocity (the rule
  particles.ts already had for animated velocity). The port matches within 5e-5 m/s, and its shift against the module
  off within 3 µm over 1 s (straight, sine, 30 fps paths). At -0.04 the effect is small: a face moving 0.3 m/s moves a
  splash 1.2 cm/s the other way.
- **Cry eyes aren't the story's.** `CryEyeController.SetCryEyeActive` (5.1.0 RVA 0x453F3D4) has one caller,
  `CryEyeManager.UpdateCryEye` (0x453CAC0), which only `Inspix.CharacterExpression.ExpressionReceiver` calls: the live
  stream's receiver of `cryEyeDataProp` (ALST RPC 2; `docs/alst-live-stream.md`), which also builds the CryEyeManager
  (0x453C7E8, from `SetupReceiveActions`). Nothing in `Tecotec.*`, `EmotionHandler` or `TearsHandler` reaches it (a
  scan of every `bl`/`b` in libil2cpp.so, 2026-12-20). In the highlight shader `_UseCryParameters` doesn't tint: it
  swaps `_MainTexture` for `_CryTexture` and the `_Normal_*` jitter for `_Cry_*` (Ceras: tiling frequency 5 for 1). The
  105 Episode 12 Part 8 recording (lines 44, 55) shows Ceras's usual highlight and iris, the same as the reader's.
- **Project SEKAI stand-ins** don't get tears: the prefab is fitted to each Hasu face (the clips place its joints on her
  lids and cheeks, and its Neck / Head offsets are hers), and nothing in the dump fits it to another face, so on a
  stand-in it would float. Another Hasu member's head (Head & hair) takes that member's own prefab.
- Which model the game keeps per costume between appearances isn't modelled: the levels are per character (#323).

## Still pictures (`一枚絵口パク開始/移動/ズーム/終了`, `OnePictureLipSync*Command`)

124 starts in 63 scripts (2026-12-15), all handled since then. From the 5.1.0 code and data:

- **What a still is.** A UI prefab bundle `<name>` (`104-2-1`, `1-3`, `kawauso`, `cinemascope`...): a root
  RectTransform with `Tecotec.StoryUILipSync`, and one child `Image` of a fixed size (canvas units, centred, white)
  drawing a Sprite from a dependency bundle (usually `__<name>.png`). `StoryTransitionWindow.OnePicturePrepareLipSync`
  (RVA 0x416B568) parents it under the window's `OnePictureLipSync` node, the centre of the window's 1920 x 1080 rect
  over the 3D view (resources.assets), so it's UI drawn over the scene. `StoryUILipSync` has `lipSyncs` / `eyePatchs`
  lists (sprite-sheet UV cycles for mouths and blinks), but all 66 stills the scripts use ship them empty: despite the
  name nothing animates inside the picture. `1-1` isn't in the dump. Exported by `scripts/export_stills.py` to
  `story/stills/<name>.webp` with the Image sizes in `data_cache/still_layouts.json`.
- **開始 <name>**: `OnePictureLipSyncStartCommand.DoExecute` (RVA 0x413DA98) → `OnePictureStartLipSync` (RVA
  0x416B6E8): hides the still on screen (`SetActive(false)`), then shows the new one at `StoryUILipSync.Reset`'s
  position 0, scale 1 (RVA 0x4971E64). One slot: a second 開始 without 終了 replaces the first (`cinemascope`'s bars,
  then `105-7-2`, in 105 Episode 7).
- **移動 x,y[,z] [sec] [ease]**: `OnePictureLipSyncMoveCommand.Move` (RVA 0x413D6A4) passes the vector's x, y (z
  unused), the command's first number as the duration and the second as the ease (1 Linear, else OutQuad, as the
  camera's `TweenEase`) to `StoryUILipSync.LipSyncMove` (RVA 0x497222C): `DOAnchorPos` on the root, in canvas units.
  `[一枚絵口パク移動 10000,-10000 0]` parks it off-screen (103 Episode 1 Part 5).
- **ズーム x,y[,z] [sec] [ease]**: the same through `LipSyncZoom` (RVA 0x49724B8): `DOScale` about the centre.
- **終了**: `OnePictureEndLipSync` (RVA 0x416B804): `Reset`, then hidden.
- None of them plays in the middle on a jump (`CanPlayInTheMiddle` false; the move/zoom `DoSkip` completes the
  tween), so a line jumped to shows the still at its end state, and timed moves among a line's opening commands play
  from the line's start like the reader's other opening tweens.
- The reader (`src/engine/storyStill.ts`) draws it after the 3D view and its depth of field, in canvas units matched
  to the view's height (like the story camera's vertical field of view); the fade layer stays over it. A line reached
  in order keeps a move or zoom that's still on its way (a line's snapshot holds its end value; 10301204 pans 30 s
  across lines). `export_stills.py` checks what the reader assumes: each Sprite is its whole texture (`10-2`'s rect
  is 2047.9999 wide) and every Image is Simple without preserveAspect.

## Movies (`動画表示 / 動画非表示`, `Tecotec.VideoShowCommand / VideoHideCommand`)

One use in the 398 parts (2026-12-16): 103 Episode 1 Part 5 (10300105) plays the game's opening movie
(`story_movie_001`, 2 min 18 s) after its last line, between two blackouts. Until then the build dropped both commands
and the part ended on the black. From the 5.1.0 code (RVAs) and data:

- **What it plays.** `GetAssetName` (0x41478E4) is the command's string + `.usm`: a CRI Sofdec movie, a raw file in
  `llll-assets-raw.7z` (`resource_type` 128, stored plain; `docs/game-data.md`). `story_movie_001.usm` (49 MB) is
  H.264 High 1920 x 1088 shown at its `disp_height` 1080, 4,128 frames at 29.97 fps, with CRI ADX stereo 48 kHz sound,
  unencrypted. `scripts/export_story_movies.py` finds it by its catalog name, splits the USM's @SFV / @SFA chunks into
  elementary streams and encodes `story/movies/<name>.mp4` (H.264 720p CRF 27 capped at 2 Mb/s, AAC 128 kb/s,
  faststart: 26 MB) and its length to `data_cache/story_movies.json`.
- **Where it's shown.** `StoryTransitionWindow.ShowVideo` (0x416AFAC) plays it on an instance of the window's
  `Video Player` (a `CriManaMovieControllerForUI` RawImage stretched over the window's 1920 x 1080 rect), which sits
  after `StoryCameraImage` (the 3D view) and before `TransitionLayer/TransitionImage` (the fades) in the window's
  hierarchy (APK `data.unity3d`). So it covers the stage, and fades draw over it.
- **ShowVideo:** stores the line, `StorySoundManager.StopAll(soundFadeTime)` (every story sound: BGM, SEs, voice;
  the fade is the command's first number, `GetRValue(0)`, 0 here), seeks to the start time (0 unless seeking into it),
  `Play`, `SetEnabled(true)`, `PauseVideo(StorySystem paused)`, and `TransitionAnimationManager.SetActiveImage(false)`
  (0x417A0D0: disables `transitionImage`), so the movie shows through the blackout before it. No `Loop` call;
  `OnVideoLoopReached` (0x416B1F0) only clears `IsVideoPlaying`, so it plays once and its last frame (white) stays up.
- **The timeline waits for it**: `IsWaitPlayEnd` true (0x4147990), `DoGetPlayTime` (0x41479A8) = the movie's
  `TotalSec`, and `DoExecute` (0x4147B3C) returns Blank (keep running) while `IsVideoPlaying`. `CanPlayInTheMiddle` is
  true (a seek lands inside it at the right time, `SetVideoTime`). The next `ブラックアウト_イン 1.0` turns the
  transition image back on and fades to black over the last frame; `動画非表示` (`HideVideo`, 0x416AB98: `Stop`,
  `SetEnabled(false)`; `CanPlayInTheMiddle` false) then hides it, and `ブラックアウト_アウト 0` shows the stage again.
- **Sound bus**: `CriManaMovieHelper`'s default `MOV_Design_Common_A`. The sound settings make one slider per
  `BusType` (`SoundSettingView.Initialize`, 0x40BE640, over `Enum.GetValues`) and `SoundManager.SetBusVolume`
  (0x418E8F4) sets the CRI bus named by the enum (`CriAtomExAsr.SetBusVolume(type.ToString())`), whose movie bus is
  `MOV_Design_Common_B`, so nothing sets `_A`: it plays at the master level, and the reader uses its master volume.
- **In the build:** `video_show` (with `video`: name, url, durationSec; the fade off; the audio cleared) then a wait
  of the movie's length, `video_hide` after. The line's `durationSec` includes it (auto mode waits it out; it's the
  part's last line, so auto stops there anyway). A message can't appear while it plays (the wait), so no line
  starts inside it: `?line=178` opens the last line, and the movie starts 8 s in as in the game. A line whose
  snapshot holds a movie (none in the data) shows its last frame.
- **In the reader** (`src/engine/storyMovie.ts`): an HTML `<video>` between the canvas and the fade overlay
  (`object-contain` over the 16:9 picture), downloaded from the line's start (not in the part's preload: it's 26 MB
  for one line). While it buffers the line's timers hold, so the commands after it keep to the picture; a movie
  that fails to load, or gets no data for 20 s, lets them go on. iOS plays media with sound only once the element
  has played inside a gesture, and the movie starts from a timer, so the element is played and stopped on the
  reader's first tap. It pauses with the stage and hides the subtitles: the recording shows no text over the movie,
  though the game's message window is over it (it's on the `UI` canvas, "Message text" below); no message can start
  while it plays, and line 178's was emptied when its voice ended, 8 s before. Where sound still isn't allowed, the picture plays
  muted rather than not at all. Jumping to another line drops it.
- **Checked** in headless Chrome (1280 x 800 and a 390 x 844 phone, the Project SEKAI cast, Prev during the movie) and
  against the YouTube recording (`Gg1dDzcMSkU`): its audio matches the movie at 4046.34 s (correlation 0.91), 7.7 s
  after line 178 starts there (the reader: 8.0 s, the script's 1.5 + 1.5 + 1 + 4 s of waits). The recording cuts to
  an end card when the movie ends, so the fade after it isn't in there.

## Message text: what draws over what, and the voice's end (#124)

From the 5.1.0 code and the APK's `resources.assets` (2026-12-17):

- **Two canvases.** `StoryTransitionWindow` (the 3D view `StoryCameraImage`, the movie, stills, effects, the novel view,
  `TransitionLayer/TransitionImage` for the fades, in that order) and `StoryUIWindow` (`Main`: the scene-change card,
  `Message` and `Name`, both TextMeshPro with no window behind them, the tap areas; `Menu`, `BlackRim`) are separate
  prefabs with no Canvas of their own. `StoryScreenBase.SetUI` (RVA 0x4161A5C) parents them under the `StoryLandscape`
  / `StoryPortrait` prefab's `Transition` and `UI` objects, each a Screen Space - Camera canvas that
  `OnInitialize` (0x41619B4) gives `Camera.main`. `Transition`'s sorting order is 0, `UI`'s 1, same sorting layer, so
  **the message text draws over the fades, the movie and the stills**, never under them.
- **The text goes when its voice ends.** `MessageCommand.DoExecute` (0x413B78C) plays a message's voice through
  `StorySoundManager.PlayVoice(…, messageVoice: true, …, onFinish)` (0x4165F1C) with `onFinish` = a lambda
  (`<DoExecute>b__17_0`, 0x413BC5C) calling `StoryUIManager.DoHideMessage` (0x416EAE0: `SetMessage` with empty name and
  text). PlayVoice keeps one `PlaybackCallBack` for the message voice, due at the clip's length minus its fade-out
  (none in the scripts); `OnUpdate` (0x41638B8) adds `Time.deltaTime` while the story isn't paused and, once it's due,
  `StopVoice(cue, fade, onFinish)` empties the message. A later message's PlayVoice replaces the callback, so a text only
  goes when nothing follows before its voice ends. Only the first message of a split recording plays the voice
  (`IsPlayVoice` = `MessageCommandData.IsFirstMnemonic`), so the last part's text goes at the clip's end. Unvoiced
  messages stay up. No fade or transition command touches the message (`TransitionCommand.OnExecute`, 0x4145804).
- **In the recordings:** 103 Episode 1 Part 5 (`Gg1dDzcMSkU`), line 178's voice (2.70 s) starts at 4038.66 s; its text
  is at full brightness over the darkening picture at 4041.2 s and gone at 4041.3 s, with the screen still half lit.
  Line 177's (the last third of a 12.41 s recording split at 0, 4 and 9 s) goes at 4038.0 s, half a second before line
  178. Line 25's (1.87 s) goes about a second before the blackout that follows it, on a bright picture. So #124's
  "text gone under the blackout" was the voice ending as the fade started.
- **How often:** over the 398 parts, 33,944 of 37,887 voiced lines (90%) lose their text before the next line starts
  in the game: a median 0.93 s early (10% under 0.44 s, 10% over 1.99 s; 3,367 over 2 s, most before a fade or a scene
  change; the clip lengths from the local store's `.webm`s).
- **In the reader:** the subtitles stay up until the next line, in auto mode too. From 2026-12-18 (PR #228) auto mode hid
  them when the line's voice reached the end of its recording, as the game does; the user dropped that the same day
  (subtitles blinking out and back on every line looked bad, and they carry the translation someone may still be
  reading). Don't bring it back without asking. The fade layer stays under the subtitles, as the game's `Transition`
  canvas is under `UI`; so a text whose voice ends as a fade to black starts stays over the black, where the game's is
  gone (103 Episode 1 Part 5 line 178, #124's report).

## Novel mode (`ノベル開始` ... `ノベル終了`, `School.Story.NovelView`)

Nine parts tell their story as pages of prose over a still picture instead of dialogue: all eight of 102期 *Shades of
Stars* (`10250101`–`10250108`, Megumi's past; 3,073 texts) and 105 Episode 5 Part 7 (`10500507`, Izumi's ABYSS; 159).
From the 5.1.0 code (2026-12-16):

- **The view.** `NovelView` (on `StoryTransitionWindow`, built-in data: the APK's `data.unity3d`, resources.assets;
  GameObject `Novel`) sits over the 3D view and the stills and under `TransitionLayer`, so the fades cover it. Its root
  is an Image of colour (0, 0, 0, 0.502); `TextCanvas` is inset 30 units left and right and 100 from the top (of the
  1920 x 1080 canvas) and stacks ten TextMeshPro texts (`novelTexts`, 1860 wide, a VerticalLayoutGroup with no spacing),
  62 units, left and top aligned, in `KleeOne-SemiBold SDF` (Klee One's line height: 1.448 em). `latestTextColor` is
  white, `oldTextColor` (0.5, 0.5, 0.5) on the same white material (the `NovelGray` material it also holds isn't used:
  the old text in the recording is about 0.55, not 0.22).
- **`ノベル開始 [fade]`** (`BeginNovelCommand`, DoExecute RVA 0x413C9FC) → `NovelView.ShowAsync` (0x43F02C4): renders the
  story camera once (`Camera.Render`), **disables it**, and fades the view in over the argument (default 0.2 s, float at
  0x1AFF81C). **`ノベル終了 [fade]`** (`FinishNovelCommand`, 0x413CDD4) → `HideAsync` (0x43F0204): the camera runs again,
  the texts are emptied, the view fades out. Both hold the timeline for their fade (`DoExecute` returns `AllowNext`, false
  while `ContinueBlock` counts an async step).
- **`ノベル背景更新`** (`NovelBackgroundCommand`, 0x413CF80): on the next frame `UpdateBackground` (0x43F06F4) renders the
  camera once more. So under the novel view **the picture is frozen**: nothing blinks or moves, and the stage changed
  behind it (cuts, costumes, expressions, under a fade or not) shows only at the next `ノベル背景更新`.
- **`ノベルテキスト追加 <text> [voice]`** (`AddNovelTextCommand`, 0x413C428): `AddTextAsync` (0x43F0384) turns the text in
  the last slot to `oldTextColor` and puts this one in the next slot, revealed over `GetDisplayTime` (0x413C2A4: the
  command's number if any, else the voice's length, else 0.06 s a character, `SHOW_CHAR_SECOND`; a voice whose cue the
  bank doesn't have has length 0, so it falls back to the characters too: `SoundManager.DoGetAudioLength` 0x4191C50 returns
  0 when `CriAtomExAcb.GetCueInfo` fails). The characters **fade in one after another** (2026-12-20): `NovelText.SetColorTween`
  (0x43EF3B8) is `DOTween.To(() => 0, UpdateAlpha, 1, displaySec).SetEase(Linear)`, and `AnimatableText.UpdateAlpha(rate)`
  (0x43EE634) takes the n visible characters (`TMP_CharacterInfo.isVisible`: not white space) sorted by text index and sets
  the k-th one's vertex alpha to `(int)(clamp(rate · n − k, 0, 1) · 255)`: each fades in linearly over its own 1/n of the
  time, the next starting as it finishes (the whole text is laid out from the start). **It waits for a tap**
  (`IsWaitPlayEnd` true; `StoryUIWindow.OnClickNovelTapArea`, 0x417354C, completes the text, then releases the wait, so the
  commands after it, fades included, play out after the tap). Auto mode moves on after the text plus `NovelView`'s
  `WaitInterval` (table at 0x1B0278C: Normal 1 s, HighSpeed 0.5, Immediate 0.1; `GetDisplayTime` 0x43F07C0).
- **`ノベルテキスト削除 [fade]`** (`ClearNovelTextCommand`, 0x413CBE8) → `ClearTextAsync`: the text fades out over the argument
  (default 0) and all ten slots are emptied. A page holds at most 8 texts in the scripts (10 rows of 30 characters).
- None of them has arguments in the scripts, and none plays in the middle (`CanPlayInTheMiddle` false). A text added on
  a skip goes in at once (`AddTextAsync(…, 0, shouldTapWait: false)`).

**In the build** (`build_scenarios.py`): each text is a line (`type: "novel"`) with `novel.pageStart` (the first line on
its page) and `novel.revealSec`; its `durationSec` is the auto wait (`revealSec` + 1 s), and the clock moves on by it. The
voice lengths come from `data_cache/voice_durations.json` (`scripts/voice_durations.py`, ffprobe on the store's clips).
One voice the script names, `vo_adv_10250105_0916_m1022_01@megumi` (10250105 line 198, 『めぐ』), isn't in the game's bank:
`vo_adv_10250105.acb` (the raw dump's only copy, the final R2606002 catalog's; the raw folder is shared by iOS and Android)
has `vo_adv_10250105_0916_m1022_01@tsuzuri` for that number and no `@megumi`. The game looks the cue up by that exact name
(`SoundManager.GetCueNameOffset`, 0x4190634, passes a name with an `@` through unchanged), finds nothing, plays no voice and
times the text by its 4 characters (0.24 s; above). The reader does the same: the line has no voice and the build's
missing-asset warning for it is expected (checked 2026-12-20; `@tsuzuri`'s clip isn't used in its place). The commands between a text and
the next are that line's **lead-in** (they run after the tap): with time in it (a fade, a wait) it becomes the next
line's `preEvents`, timed from the tap; without, the commands open the line as usual. A novel line's snapshot carries the
frozen picture: background, camera, lighting, cast and props as of the last capture (`ノベル開始` / `ノベル背景更新`), not
the stage changed behind it since, except a character whose motion was started with a blend (`キャラモーション再生`) with
no time before the capture: the capture renders the next frame, 1/60 s into the 0.5 s switch blend, so the picture keeps
her previous motion (105-ep5-part7 lines 134–146: Ceras facing front, as in the recording, not turned by `通常喋り＞体右向き`;
the build had her turned until 2026-12-16). A lead-in that captures twice (10250102 line 143, 10250104 line 333) shows each
picture in turn; the line's snapshot is the last, and the earlier capture's `novel_bg` carries what it drew differently as
`frame` (each character's place, turn and gaze). A gaze set by an angle stays on the point it was given ("Look-at"
below): in 10250102 line 143's lead-in Kozue's gaze is set before she turns from 150° to 210°, so the first capture has her
eyes on that old point (its `from`), and the script sets it again before the second. A part's commands after its last text (all nine novel parts: the page cleared, the BGM stopped, a wait and
the fade to black, `ノベル終了`) run after that text's tap, as a lead-in does; they're the last line's `postEvents`, timed from
the tap (left out until 2026-12-20, having no line to hold them). Until 2026-12-16 the build kept the texts as
narration lines with no time between them (every line of a part at one timestamp, so `compare_story_youtube.py` couldn't
place 105-ep5-part7) and ran each line's lead-in at its start (a white flash and a scene change while the text was up).

**In the reader**: `StageCanvas` draws the novel view (`.novel-view` in `index.css`, between the canvas and the fade
layer) and stops drawing the 3D view while novel mode is on (the scripted camera only; a free orbit view keeps drawing),
drawing it once on `ノベル開始`, on `ノベル背景更新` and when a line is jumped to (a capture asked for while the stage is
covered or scrolled away is drawn when it shows again); a resize draws it again, except during a lead-in before its
capture, when the stage behind is already the next picture. Cloth isn't stepped while the picture is frozen. A
lead-in's characters whose motion, expression or gaze its commands change stand still from the snapshot's load until
those commands' time in it (`charHoldUntilRef`), so a capture shows them as far in as the game's does (until 2026-12-16
they ran from the snapshot's load, through the lead-in's fade, so 105-ep5-part7's `キャラモーション即時再生` poses were
captured a second past their normalized time). A gaze set by an angle doesn't count (since 2026-12-20): it turns at once
(`OnIKPass` aims straight at its point), so there's nothing to catch part way, and in 10250102 line 143 Kozue's gaze given
again 1.5 s in held her idle motion, started 1.5 s before, until then. A lead-in's earlier capture poses the characters its
`frame` names (place, turn, gaze) for that drawing and puts them back to the snapshot.
`src/components/NovelPage.tsx` draws the page: the lines `pageStart`..current, the newest white and fading in over
`revealSec` as the game's does (character k of n at opacity `clamp(rate · n − k, 0, 1)`, the rate App's typewriter's share
of the line, so linear in time; white space doesn't count; the reader typed the characters out until 2026-12-20; "instant"
text speed shows it at once), the rest grey, in the game's font (`story/novel/KleeOne-SemiBold-novel.woff2`, `scripts/export_novel_font.py`),
in units of the picture's height; on a small picture the page starts below the stage's top buttons (54 px) and is drawn
small enough for a 10-row page to stay on the picture (a portrait phone's: 11 px instead of 12.6). The page is the game's
picture, not a subtitle: the subtitle toggle leaves it, and a tap completes its fade either way. A lead-in
plays like a part's opening when the line is reached in order (Next, auto mode): its fades, sounds, page clear and
capture on the stage clock, the stage commands left to the line's snapshot (loaded behind the frozen picture and shown by
the capture; an earlier capture of the two lead-ins that capture twice is posed by its `frame`: in 10250102 line 143 the
fade up from black shows Kozue's eyes on the old point for 0.5 s, then the second capture turns them; 10250104 line 333's
first is under black), then the text and voice; Next skips it to the text. On a part's last line, Next (enabled while its
closing is to come) and auto mode (after the line's auto wait) play its `postEvents` the same way: the page cleared, the
subtitles gone with it, the BGM faded out and the fade to black; then the part has ended (Next is off again; Prev and the
slider still work) and Up next comes up over the black picture (below). The stage plays the closing with the 3D characters
off too, once the line's stage is in (since 2026-12-29 Next and auto mode do as well; until then only a tap did). The subtitles under a novel line carry
only its translation (the Japanese is on the page). 102-ep501 has no person's translation (Hasu-KO has no page for it,
404 on 2026-12-16, and Idol Story and Riimuda don't cover 102期); since 2026-12-27 it carries credited machine translation
(source `en_mt`, from `data_cache/mt_en/<slug>.json`, the user's call, #658; the build checks each row against its line's
Japanese and uses it only where no person's English exists). 105-ep5-part7 has Riimuda's English. An
unvoiced novel line's reading time is the game's 0.06 s a character.
Checked against the recording (`compare_story_youtube.py 105-ep5-part7 --lines 7,9,31,63,95,140`): all of the part's 40 s
chunks agree on one offset, lines drift 1.6 s over its 10 minutes (the build's auto timing matches the game's), and
the pages, colours, layout and pictures match. On 2026-12-16 (`--lines 84,95,113,114,134,140,145,147,148,151,156`) the
monochrome stretch (lines 84–113) and the colour coming back (114) match ("Sepia and monochrome" below), and so do
Ceras's poses at 134–148. The preset post effects are drawn since 2026-12-16 ("Post-processing" below).
`story_capture.mjs` keeps the novel view in its frames and waits out a lead-in like an opening.

## Sepia and monochrome (`Tecotec.StoryCameraEffectCommand`)

`[セピア開始 [fade]]`, `[モノクロ開始 [fade]]`, `[セピア終了 [fade]]`, `[モノクロ終了 [fade]]` (45 parts use sepia, 105-ep5-part7
and 105-ep8-part8 monochrome; 2026-12-16, 5.1.0 code):
- **`DoExecute`** (RVA 0x41417E4): a start puts `SepiaMonochromeMaterial` (`Resources.Load`; the APK's resources.assets, path
  id 175, shader `Custom/SepiaMonochromeShader`, 951) on the story view and sets `_Dark` (operand 1, else 0.05, float at
  0x1AFF618) and `_Strength` (operand 2, else 0.05; the monochrome commands set 0). Start and end then set `_LerpTime` to
  `time / fade` (start) or 1 minus it (end) every frame, on `Time.deltaTime`; an end takes the material off when it's done
  (`Reset`, 0x4141AE0). The fade is operand 0, default 0. **The command holds the timeline for it** (`IsWaitPlayEnd` true,
  `DoGetPlayTime` = `FadeTime`). No script passes `_Dark` or `_Strength`.
- **The shader** (GLES3 program): `y = max(dot(c, (0.29891, 0.58661, 0.11448)) − _Dark, 0)`, then
  `mix(c, (min(y + _Strength, 1), y, max(y − _Strength, 0)), _LerpTime)` on the gamma values, alpha kept.
- **In the build**: `lighting.sepia` / `lighting.monochrome` (the last start's, at most one on), a `light_effect` event with
  the fade as its `duration`, and the clock moved on by the fade. A fade at a line's start is a timed field
  (`lighting.effect`): the snapshot keeps the effect before it and the event plays the fade (104-ep4-part8 line 35 opens in
  sepia and fades it out over 2 s). Until 2026-12-16 the build kept the booleans with no event and no time: the fades took
  no time, so 104-ep4-part8's later lines ran 4 s early against the recording (55% of its 40 s chunks agreed on one
  offset; 92% since), and 35 parts ran up to 19.5 s short.
- **In the reader**: `src/engine/storyCameraEffect.ts` takes StoryPost's output (the post-processing and depth of field
  below: the view's material comes after the camera's) into a target and draws it through a port of the shader, under the
  stills and the novel page (none without StoryPost's half-float targets); a start fades in from none, as the game's does even
  over an effect already on. Under a frozen novel picture a change shows at the next capture (the game's view would change
  at once; in both monochrome parts the changes are under a black fade before a capture). Checked against the recordings:
  105-ep5-part7 lines 84–114, 104-ep4-part8 lines 50 and 56 (sepia full and mid-fade), 104-ep1-part12 line 24.

## Screen fades (`Tecotec.Transition*Command`, `TransitionAnimationManager`)

`[<fade>_イン|_アウト <picture> <sec> <r> <g> <b> [完了待ち]]`: `TransitionCommand.OnExecute` (5.1.0 RVA 0x4145804) reads the
time from rValue 0 and the colour from rValues 1–3 ÷ 255 (white when there are fewer than 3; all 4,801 fades in the
scripts give the three, 2026-12-26), and a picture other than
`画像指定なし` replaces the colour with white × the picture. `TransitionAnimationManager` (0x4179C44 `Init`:
`Resources.Load("Materials/<name>")`, the APK's resources.assets) plays each kind with its own material on one UI
`transitionImage` (alpha blended); `TransitionAnimBase.UpdateAnim` (0x417A520) tweens the material's amount from
`From` to `To` linearly over the time on `Time.deltaTime`: 0 → 1 for `_イン`, 1 → 0 for `_アウト`; an `_アウト` turns the
image off at its end. The reader draws every fade on App's `.story-fade` layer (`applyFade` in `StageCanvas.tsx`):

- **`暗転_…`** (4,003 uses; `TransitionBlackOutIn/OutCommand` → `BlackOut`, `Unlit/BlackOut`): the colour at alpha = the
  amount (`_ColorAmount`), a flat fade.
- **`ブラックアウト_…`** (#603, 2026-12-26; 781 uses in 162 parts; `TransitionBlackOutXIn/OutCommand`, lambdas at
  0x41461A0 / 0x41463BC, calling `BlackOutX(Normal|Reverse, Right, params)`): the `BlackOutX` below from the right
  (`_ColorPosX` 0, `FROM_RIGHT_COLOR_POS_X`, unset in the constructor): alpha A·(1 + u), the right edge covered at
  A = 0.5, and an `_アウト` clears the left first. The build marks it `wipe: "right"`. Checked against the recording:
  103-ep1-part2 line 52 half-way through its 2 s `_イン` lets through 0.45 / 0.30 / 0.20 / 0.12 / 0.00 of the picture at
  5 / 30 / 50 / 70 / 95% across, the reader 0.47 / 0.32 / 0.24 / 0.14 / 0.01 (1 − 0.5·(1 + u): 0.48 / 0.35 / 0.25 / 0.15
  / 0.03). Until then drawn as the flat fade.
- **`円_…`** (#604, 2026-12-26; 2 uses, a camera shutter in 104-ep13-part12's opening; `TransitionDoubleDarklingIn/
  OutCommand` → `DoubleDarkling`, 0x417A32C, `Unlit/DoubleDarkling`, shader 972, alpha blended): `_Color` the command's
  colour (`TransitionAnimBase.SetColor`, 0x417A6F4), `_CenterSize` 0.5, `_CenterAlpha` 1 and `_ParimeterAlpha` 0.3
  (`PlayAnim`, 0x417966C), and `_Value` (V) tweened 0 → 3 / 3 → 0 (its own `DEFAULT_TO`, 3). The program measures
  d = |((u − 0.5)·16/9, v − 0.5)|, discards beyond V and draws the colour at alpha 1 within V·0.5 and 0.3 between: a
  black disc with a faint rim growing from the centre, covering the corners (d 1.02) from V 2.04, then shrinking back.
  The build marks it `wipe: "circle"`; the reader draws an elliptical `radial-gradient` V·56.25% of the width by V of
  the height (the program's uv formula on any aspect) with hard stops at 50% and 100%. The recording (every 0.1 s around
  12.0 s and 13.3 s of the opening) shows the disc, its rim and the shrinking; the opening can't be captured per line,
  so the cover was checked as CSS over the recording's frames. Until then drawn as the flat fade.
- **`ブラックアウトフロムレフト_…`** (#123, 2026-12-26; 15 uses in 7 parts; `TransitionBlackOutXFromLeftIn/OutCommand`,
  RVAs 0x41456F8 / 0x4145E00, calling `BlackOutX(Normal|Reverse, Left, params)`, 0x417A214): the `BlackOutX` material
  (`Unlit/BlackOutX`, path id 168, shader 953) with `_ColorPosX` 1 (`FromDirectionType.Left`; `Center` would be 0.5,
  `Right` 0, from the constructor at 0x4178C50), `_XStartColor` the colour at alpha 0 and `_XEndColor` at alpha 1
  (`SetColor` / `PlayAnim`, 0x4178CF0 / 0x4178E60), and `_ColorAmountX` (A) tweened. Its fragment program (GLES3):
  `mix(_XStartColor, _XEndColor, clamp(A + A·|_ColorPosX − u|, 0, 1)) × _MainTex` (white: no picture), so from the left
  the alpha at u (0 at the left edge, 1 at the right) is A·(2 − u). It darkens from the left: the left edge is covered at
  A = 0.5 and the right at 1, and an `_アウト` clears the right first. Not a hard-edged wipe. The build marks the fade
  `wipe: "left"`. Until then it was drawn as the flat black fade.

The reader draws these three covers with `transitionCover` (`StageCanvas.tsx`): the BlackOutX ones as a gradient whose
21 stops are A·(1 + |P − u|) (each clamped to 1 on its own, within 0.025 of the program's per-pixel clamp), the circle
as above, over the registered custom property `--story-wipe` (`index.css`; A, or V for the circle) transitioned
linearly, so they pause with the stage like the flat fade's opacity. As in the game (`PlayAnim` sets the amount to
`From` with the timer at 0) a fade command starts its cover from 0 (`_イン`) or its end (`_アウト`) whatever the overlay
shows; every kind is clear at 0 and covers at its end, so after another kind has finished (a `暗転_イン` lifted by a
`ブラックアウトフロムレフト_アウト`) nothing jumps. A line's snapshot doesn't restart one: `stateBefore` keeps the last
fade, with its kind and seconds, on every later line, and a line reached in order applies it with those seconds (a flat
fade then transitions to the opacity it already has). Until #624 (2026-12-26) that replayed the last
ブラックアウトフロムレフト cover from its start on every later line read in order, and a tap during one restarted it;
now a snapshot leaves a cover alone that is at its state or on its way there (the game's tween runs on across a
message). A browser without `@property` (Safari before 16.4, Firefox before 128), whose transition would jump to the
end, gets the flat fade (`COVERS_RUN`). A custom property's transition repaints the gradient on the main thread each
frame where the flat fade's opacity runs on the compositor; each lasts 0.3–3 s.

## Props and hand props (`ItemShowCommand`, `Tecotec.CharaItem*Command`)

- **The command's transform replaces the prefab root's own.** `[3Dオブジェクト表示 <prop> <alias>
  pos scale rot]` → `StoryModelSpace.ItemShow` (RVA 0x4154308) sets the instance's
  `localPosition` / `localScale` / `localEulerAngles`. 58 of our raw-data prop exports have a
  non-identity root (`ppadv252_rurinoroom` stores (0.35, 0.88, −1.31) and its children undo it), so
  the reader resets the root before placing a raw-data prop; composing them put Rurino's floor
  0.88 m above the cast.
- **The alias keeps the first prop loaded under it.** `ItemShowCommand.LoadedResource` (5.1.0 RVA 0x413A528, for each
  command as the script loads) instantiates the prefab under `StoryModelSpace` (or an object `GameObject.Find` names from its
  third string, when it has one) only if `itemList` doesn't hold the alias yet (`ContainsKey`), and nothing takes it out (`ItemHide`
  only deactivates). A later `3Dオブジェクト表示` naming another prefab under the same alias shows the first one at its own
  transform. 28 shows in 17 scripts do it (2026-12-18); `build_scenarios.py` keeps the first id per alias. Until then
  105 Episode 5 Part 2's sea (`ppadv112_beach beach`, a sand, sea and sky dome mapped with `story_bg_image_125`) drew
  where the game shows the forest beach `ppadv145_beach`, loaded under `beach` for line 1 (its deep blue sea, horizon
  at 59% of the frame where ppadv112's was at 79%, and the trees behind Izumi and Ceras at lines 104–105; #132), 104
  Episode 10 Part 1's train window had green trees where the recording has snow (`ppadv681_shinkansenwindow_snow`), and
  105 Episode 2 Part 3's PC was `ppadv601_himehouse_pc` where the recording has `ppadv758_schoolpc_fps`.
- **Culling as the shader does** (`PROP_SHADER_CULL` in `gamePropMaterial.ts`, from `scripts/shader_cull.py`,
  2026-12-15). A shader's passes store their culling (`m_State.culling`) as a material property or a constant, and
  materials keep properties of shaders they no longer use, so `_Cull` counts only where the shader reads it: URP
  Lit/Unlit/Particles, `Ip0013/BG/unlit_lightmap_uv2_cull`, `RS_Ocean` (`_Cull`), MELPOT's toon (`_CullMode`). The
  rest are constant: e.g. `RS_LightBake_Add_Both` is Cull Off with `_Cull` 2 stored, `RS_LightBake_Add` and the
  built-in Unlit copies cull back faces. The one built-in the props reference by id, `unity_builtin_extra:10752`,
  is `Unlit/Texture` (asked of Unity 2022.3.62f2's editor, 2026-12-16; 530 materials in 199 props): its texture
  alone, opaque, back faces culled, whatever colour, surface or cull values its materials kept (`BUILTIN_UNLIT_TEXTURE`,
  shared with the live viewer's props, items and room venues). Until then it was drawn double-sided (room walls hid the
  cast: Ginko's and Hime's rooms, 104 Episodes 1, 6, 7), a stale black `_Color` left `ppadv767_noise` black and a stale
  `_Surface` made the drinks (`ppadv645/651/753`) transparent. Drawn from both sides, a set's walls hide the cast from a camera outside them: 105
  Episode 4 Part 3 line 1 looks into `ppadv131_lessonroom` from 6 m out and showed only its wall.
- **Hand props** are parented to a bone of the character, by key:
  - `[キャラ小物直接表示 <char> <HumanBodyBones> <prop> <key> pos rot scale]`
    (`CharaItemBoneShowCommand.DoExecute`, RVA 0x41316F8): `ModelHandler.GetHumanBone(name)`, then
    `ModelAttachItemHandler.Attach(item, AttachParentData)` (RVA 0x497A7EC): `SetParent(bone, false)`
    and the local position / euler angles / scale. Every story body Avatar maps HumanBodyBones the
    same way (`LeftHand` → `<Chr><Var>_LHand`, `HUMAN_BONE_SUFFIX` in `src/engine/storyItems.ts`, shared with the character viewer).
  - `[キャラ小物表示 <char> <socket> <prop> <key>]` (`CharaItemShowCommand`): a `Tecotec.ModelSocketData`
    asset gives `TargetBone` (a transform path under the costume root, found with `Transform.Find`,
    so another costume's path finds nothing and the item isn't shown) and the offsets.
    `scripts/export_item_sockets.py` exports the ones the scripts use to `data_cache/item_sockets.json`.
    Its `OverrideSettings` would set an Animator hand layer (`OverrideAnimation`, RVA 0x497A728),
    but only with a `LayerName`, and that is empty in all 69.
  - `[キャラ小物非表示 <char> <key>]` lets it go (below).
- **Hand props and set props share their keys** (5.1.0, #503, 2026-12-24). `StoryModelSpace.itemList` is one
  `Dictionary<string, ItemData>` for both. `CharaItemBoneShowCommand` / `CharaItemShowCommand.LoadedResource` (RVAs
  0x4131B24 / 0x41327DC) key a hand prop by its 4th string and instantiate it only if the key isn't there yet, like
  `ItemShowCommand`'s, so the first command in the script naming a key decides its prop (200-ep3-part2's `kahosp` is
  the `ppadv416_sp_kaho_2604` phone it loaded first, though a later show names `ppadv411_sp_kaho`). Then:
  - `StoryModelSpace.CharaItemShow` (RVA 0x4154708) attaches whatever instance holds the key, so a set prop under it
    moves into the hand (103 Episode 17 Part 4 line 91: Kozue picks up the cup Rurino left on the table, `teacup04`).
  - `CharaItemHide` (RVA 0x415483C) is an exact lookup. Found, it `DetachItem`s (`ModelAttachItemHandler.Detach`, RVA
    0x497B2A4: `SetParent(null, false)`) and deactivates the instance; a key on another member's bone stays there,
    hidden, and a set prop's key hides it. Not found, nothing happens: 10 of the scripts' 740 hides name a key the
    script never loads (`teacup` for the cups held as `teacup02/03`, `pape02` for `paper02`…), and a prop held under
    the real key stays in the hand, as in the game.
  - `ItemShow` (`3Dオブジェクト表示`, RVA 0x4154B10) activates the instance and sets its local position / scale /
    angles with no `SetParent`: a key still on a hand takes the set prop's transform in the bone's space. 103 Episode 17
    Part 4: Sayaka's cup `teacup02`, never let go, goes about 2.5 m off her hand at line 14 instead of onto the table,
    and Rurino's `teacup03` the same way as she's given it, so neither holds a cup afterwards. The recording agrees:
    line 43's Sayaka and line 57's Rurino have empty hands (the reader kept both cups on until then).
  - `ItemHide` (`3Dオブジェクト非表示`, RVA 0x4154C90) only deactivates, so it hides a hand prop on its bone: 105
    Episode 2 Part 5's `[3Dオブジェクト非表示 pen01]` takes the pen out of Ceras's hand for the rest of the part
    (the recording's lines 41 and 71).
  `build_scenarios.py` keeps the one table (`item_holder`, `hidden_held`). 10 keys in 8 scripts are used by both kinds;
  with the hides, 45 parts changed when it came in.
- `StoryMnemonic` keeps vector arguments (`x,y,z`) in a separate list from the strings, so stray
  tokens (`… sayakasp  kahosp pos rot scale`) shift the strings but not pos/rot/scale
  (`split_mnemonic` in `build_scenarios.py`). `3Dオブジェクト表示` too (`ItemShowCommand.DoExecute`, RVA 0x413A338, reads
  `vec3Values` 0–2): 103 Episode 17 Part 4's `[3Dオブジェクト表示 ppadv306_applepie applepie 01 0,-0.303,-2.777 1,1,1
  0,0,0]` and its donut and nut baskets have a third string. `LoadedResource` (RVA 0x413A528) parents the instance under
  `GameObject.Find(<model space's name> + "/" + string 2)` when there are 3 strings (`sValues.Length >= 3`), and a Find
  that finds nothing throws (a NullReferenceException after the call at 0x413A730), so the prop would never load. The
  recording has all three on the table at the vectors' model-space positions (lines 54 and 78), so `01` doesn't reach
  `sValues` (the scripts' compiler, not in the client, may file it as a number) or names nothing that moves them. The
  build read these by position until 2026-12-26 (#510): scale (0, −0.303, −2.777) at the origin, a squashed basket in
  front of line 57's camera that the recording doesn't have. The only 3 such shows in the scripts.
- Hand props are ordinary `ppadv` prop bundles, exported with `scripts/export_costume.py <id> --out
  public/assets/3d/ppadv` (most use `Universal Render Pipeline/Unlit`: texture × `_BaseColor`).
- **Sets with the room background shader.** 101 props (2,441 renderers, the local exports on 2026-12-16), the beach,
  the park, the forest and most rooms the story stages its scenes in, use `Ip0013/BG/unlit_lightmap_uv2_cull`, the
  With×MEETS rooms' shader: base × `_TintBaseColor` × the material's own `_LightMap` on the second UV set × `_EmissiveIntensity`,
  discarding below `_AlphaClipThreshold` (`src/engine/roomBgMaterial.ts`, shared with the live viewer). The reader drew
  them with the unlit port (texture × colour) until then: no lightmap, so 105 Episode 5 Part 2's forest
  (`ppadv145_beach`, its trees at `_EmissiveIntensity` 4.34 over a dark teal lightmap) was a flat bright green, and no
  alpha clip, so the leaf cards showed the white round their strokes (lines 1 and 135).
- **Sets with the venues' lightbake shaders** (2026-12-16, #119). 4 sets use `RS_LightBake_*`: `ppadv142_hall2` (105
  Episode 4 Part 9's concert hall, 16 parts), `ppadv143_hall3` (104 Episode 7 Part 9), `ppadv167_schoolgate_event_10512`
  (105 Episode 9 Part 12) and `ppadv168_ishikawalibrary` (105 Episode 11 Part 4). They're drawn with the live viewer's
  port (`createLightbakeMaterial`, through `propLightbakeMaterial` in `src/live/stageLighting.ts`): base (`_Base_color`)
  × the material's own `_Default_LightMap` on uv1 + the light layers (`_A_Lightmap` on uv2). Until then the unlit
  port read neither slot and they drew white. Render state from the shaders' forward passes: `Add_Both.Alpha` blends,
  `Add_BothCutout` and `Add_Movie` clip at `_Threshold`, and so do the plain-named `RS_LightBake_Add` and
  `RS_LightBake_Add_Both` with AlphaToMask Off (2026-12-25, #422: 167's gate hedge drew as black cards; live-viewer.md),
  the rest are opaque. `export_costume.py` writes uv2 for
  renderers with these shaders (re-exported 2026-12-16; before, the 3 sets with `_A_Lightmap` had no uv2).
  The URP Lit variants (`RS_LightBake_Ref`: the floors, 167's windows and walls, 168's mirror ball) take that as their
  albedo and are lit by the story scene (level9, the APK's `data.unity3d`; no reflection probes there): the story light
  (`toonGlobals`), the vertex ambient probe (`m_AmbientProbe`, Skybox ambient at intensity 1; URP's SH, then
  LinearToSRGB, from the Metal program's vertex stage) × the diffuse, and the generated skybox reflection
  (`m_GeneratedSkyboxReflection`, 128² ETC2 double-LDR so × 2, `story/scene/skybox_reflection_<0-5>.png` from
  `scripts/export_story_reflection.py`; mips filtered from mip 0 as the venues' probes, not Unity's GGX mips). Left out:
  `_NormalMap`. Checked against the YouTube recordings (`scripts/compare_story_youtube.py`): the hall's organ and
  walls match 105 Episode 4 Part 9 lines 1 and 5.

## Look-at (`Tecotec.CharaLookCommand`, `ModelHandler.OnIKPass`)

Unity's own humanoid look-at, ported in `src/engine/storyLookAt.ts`:
- `SightWeightSettings` lives on the shared `ModelHolder` prefab in the APK's `data.unity3d`
  (`resources.assets`, `GameObject` `"ModelHolder"` `path_id=35845`, `MonoBehaviour` `path_id=125774`;
  those path ids are from the older APK copy, `data-inspect/apk/`, which isn't on this machine any more;
  in the 5.1.0 APK (`docs/game-data.md`) find `ModelHolder` by name, the ids may differ):
  `weight = 0.5`, `bodyWeight = 0.1`, `headWeight = 0.25`, `eyesWeight = 0.25`, `clampWeight = 0.5`.
- `ModelHandler.OnCostumeLoaded` (RVA 0x497B62C) caches `eye = bodyAnimator.GetBoneTransform(HumanBodyBones.LeftEye)`
  (`<Chr>DeA_LEye`); `DistanceToEye` (RVA 0x497B1F0) is `eye.position.y - transform.position.y`.
- `CalculateLookAtPostionByAngle(degree)` (RVA 0x497BF48) returns
  `transform.position + Quaternion.AngleAxis(degree, Vector3.up) * transform.forward + (0, DistanceToEye, 0)`.
- `CharaLookCommand.DoExecute` (RVA 0x4132B3C):
  - `"キャラ指定"`: targets the named character's `EyeBoneTransform` (`<Chr>DeA_LEye`) over optional `duration`.
  - `"座標指定"`: targets the given world `Vector3` over optional `duration`.
  - `"角度指定"`: calls `SetLookAtAngle(degree, !skip)`.
  - `"向き指定"`: calls `SetLookAtAngle(ratio * LookAtMaxAngle, !skip)` (`LookAtMaxAngle = 90°`).
  - Anything else: resets `SetLookAtTarget(null, !skip, duration)`.
- `ModelHandler.OnIKPass` (RVA 0x497E97C):
  - When `LookAtTarget == null` (angle/direction mode): calls
    `Animator.SetLookAtWeight(0.5, 0, 0, 0.25, 0.5)` (**only the eyes move**) toward `LookAtPositionByAngle`.
  - When `LookAtTarget != null` (character or position mode): calls
    `Animator.SetLookAtWeight(0.5, 0.1, 0.25, 0.25, 0.5)` (**spine, neck/head, and eyes move**) and
    `SetLookAtPosition(Lerp(lastLookAtPosition, setLookAtPosition, lookAtRatioForTarget))`.
- **A gaze set by an angle stays on one point** (since 2026-12-21, #326). `SetLookAtAngle` (0x497DF88) stores
  `CalculateLookAtPostionByAngle`'s world position (1 m along her facing at that moment, at `DistanceToEye` as her pose
  has it then) and `OnIKPass` (0x497F184) aims at it every frame; nothing recomputes it as she moves or turns (its other
  callers are `SetLookAtTarget` and `Dismiss`). Until 2026-12-21 the reader recomputed it every frame from where she stood,
  so her eyes kept their angle to her body. In the scripts a character turns or moves after an angle gaze, without it being
  given again, 7,279 times in 389 parts, and the gaze is often set while the previous pose still stands: 103 Episode 14
  Part 8 line 33 sets Tsuzuri's while she's hidden and still seated (eye height 1.17 m, standing 1.53), so through lines
  35–37 she looks down at Kozue, as in the recording (the reader had her looking level).
  - The build gives each gaze its command's script `line`, and, before she moves or turns, keeps where she stood as `from`
    (`pin_gaze`). `StoryLookAt.applyCommand` works the point out when the command changes (mode, value, time and `line`:
    the same gaze given again is worked out again, as the game's is), from `from` if there is one, at the eye height her
    pose has then. Reading in order that's the pose the game had (the line's own motion starts after its snapshot's gaze);
    after a jump (or a line opened directly) the height comes from her first posed frame, the line's own pose (a model
    just loaded is in its standing rest pose until then), so a gaze set over an older pose (Tsuzuri seated) comes out at
    the line's pose's height there. The place a gaze is pinned from is the end of a move still running when it was set,
    and a tilted character's point uses her yaw only, as the port always has (neither comes up in the cases checked). Parts built before 2026-12-21 have no `line`: their gaze is worked out when its value changes.
  - `キャラ表示` (`CharaShowCommand.DoExecute` 0x4136390) calls `Dismiss` (0x497C5FC) before it places her: `Dismiss` moves
    her to `OffScreenPosition` (100, 0, 0) (its class's `.cctor`, 0x497B5F4) and sets her point by angle 0 from there. Until
    a gaze command she looks toward that point, 100 m along +x (the build's lookAt at a show has that `from`; 854 of
    114,674 on-stage appearances, in 20 parts, have no gaze command since the show).
- In `StageCanvas.tsx`, `char.lookAt.restore()` runs before `updateStoryMotion(char, dt)`, and
  `char.lookAt.apply(dt)` runs after `updateStoryMotion(char, dt)` and before `char.copyFaceBones?.()`.
- **Unity's solver itself, measured** (2026-12-15): `SetLookAtWeight` / `SetLookAtPosition` are native, so
  `scripts/unity_lookat/LookAtOracleProbe.cs` (copy it into the BundleProbe project's `Assets/Tests`; play mode, Unity 2022.3.62f2) drives
  them from `OnAnimatorIK` on Kaho's `3d_costume_1001103101` with its own Avatar and records the bones for targets all
  round the head (0.5–4 m, a neutral and a leaning pose, weights varied one at a time; about 1,200 samples):
  - a chain, Spine, Chest, UpperChest, Neck, Head, then each eye; each bone pivots on its joint and turns the Head's
    current forward (an eye: its own) toward the target about the shortest-arc axis by the tan law
    `tan(turn/2) = stepWeight · tan(angle/2)` (exact, e.g. weight 0.1 at 169.6° → 95.1°, Unity 95.09°);
  - step weights `w·body/2`, `w·body/2`, `w·body`, `w·head/2`, then the Head's own, a nonlinear function of `w·head`
    (1 → 1, 0.5 → 0.432, 0.25 → 0.058, **0.125 → −0.019**: at the game's weights the head turns back a little against
    the neck), and `w·eyes` for each eye;
  - `clampWeight` acts once: the target moves onto a clamped direction seen from the head (0.5: full up to ~100°, ~103°
    at 110°, 55° at 150°, 0 straight behind), so a target behind the character gets almost no turn.
  The reader clamped each bone's own angle at 90° instead, which turned the eyes ~11° up or down for targets behind:
  103 Episode 1 Part 1 line 55 (`座標指定 (0, 0.5, 0)`, 2 m behind Kaho) looked up where the game's eyes rest on the
  lower lid. `storyLookAt.ts` now runs Unity's chain (`clampedLookAngle`, `headStepWeight` hold the measured curves).
  `scripts/check_story_lookat.ts` replays it on the probe's data: left-eye gaze within 0.83° of Unity on average
  (max 2.1°) on the leaning pose, 0.84° (max 2.2°) neutral, 1.64° over 0.5–4 m (max 7.8°, at 0.5 m), against
  4.3° / 4.1° / 3.8° (max 26–28°) for the old solver; line 55's case 0.21° (was 13.1°). What's left is the axis: Unity
  turns the spine about its own muscle axes, which tilt with the posture.

## Depth of field (`被写界深度開始 / 変更 / 終了`, `src/engine/storyDof.ts`)

The game's story blurs the background with URP's Bokeh DepthOfField (2026-12-15, 5.1.0 RVAs):

- `DepthOfFieldStartCommand` (0x4138A64) instantiates the Resources prefab `Story/PostProcessDepthOfFieldVolume`
  (`PrefabPath`, 0x4138A6C; in the APK's `data.unity3d`): a global Volume, weight 1, profile `DepthOfField Volume
  Profile` with mode **Bokeh**, 5 blades, curvature 1, rotation 0 (defaults focus 11.75 m, 33 mm, f/1, all overridden).
  `Set` (0x4138AAC) writes operand 0 to `focusDistance` (m), 1 to `focalLength` (mm), 2 to `aperture` (f-stop):
  `[被写界深度開始 3.6 30 1]` = focus 3.6 m, a 30 mm lens, f/1. **Until 2026-12-15 `build_scenarios.py` swapped the first
  two** (the scenario JSONs called 3.6 the focal length); the committed JSONs were migrated, DOF fields only.
- `[被写界深度変更 sec focus focal aperture]` (431 uses; `DepthOfFieldChangeCommand`, getters 0x4137C38/C70/CA8 read
  operands 1–3, `TweenSet` 0x4138234) `DOTween.To`s each over `sec` with no `SetEase` (DOTween's default, OutQuad).
  The build ignored it before; it now updates the state and emits a `light_dof` event (with the duration) like start
  and end (`被写界深度終了`, 606 uses, removes the volume). 19,907 starts across the scripts.
- The reader ports URP 14.0.12 (Unity 2022.3.62) `PostProcessPass.DoBokehDepthOfField` / `PrepareBokehKernel` and
  `BokehDepthOfField.shader` pass for pass: maxCoC = (A F) / (P − F) with F = focal / 1000, A = focal / aperture;
  CoC = (1 − P / eye depth) × maxCoC clamped to ±1, × maxRadius = min(0.05, 14 px / height) (so at most 14 px at any
  resolution); CoC (full size), prefilter (half size), 42-tap bokeh, tent, composite. The game renders in gamma space,
  so the shader's `UNITY_COLORSPACE_GAMMA` branches apply (blur in linear, composite back to gamma). For focus 2.6 m /
  30 mm / f/1 the background sprite (≈50 m) gets ≈ 3.5 px, characters at 2–4 m stay sharp.
- Only in the story camera view (the free orbit view isn't the shot it was set for), and only where half-float
  targets can be rendered to (`EXT_color_buffer_float` / `_half_float`); its programs compile when a story first turns
  it on (in the line's loading gate). Not done: a timed `被写界深度変更` among a line's opening commands (9 in the data)
  jumps to its end value, like the other opening tweens except camera pans. Cost, measured headless on this
  Mac (readPixels-synced): 1.15 → 1.85 ms a frame at a phone-sized 734×412 canvas, 1.46 → 2.06 ms at 982×552.
- The scene target is half-float with MSAA (4× until 2026-12-16, 2× since, the game's `UniversalRP-HighQuality` setting), so unlike the 8-bit canvas it keeps NaN and Inf, and the resolve
  turns a pixel with one NaN sample into NaN. One such texel reached every bokeh tap that covers it, and the composite
  drew a black disc up to maxRadius (14 px) across. The Project SEKAI stand-ins' shaders wrote them at edge pixels
  (100–350 a frame in 105-ep4-part3's opening, 2026-12-16; fixed at the source, pjsk-cast-swap.md, "Edge pixels under
  MSAA"). As a guard, the prefilter and composite read the scene through `finiteColor`, which works like URP's Stop NaN
  pass (`StopNaN.shader`: a texel with a NaN or ±Inf channel turns black, tested on the bits like `Common.hlsl`'s
  `IsNaN` / `IsInf`, which fast maths can't drop). Negative channels become 0 (srgbToLinear's `pow` would make them
  NaN), and finite values over 1 pass through unchanged.
- Checked against the YouTube recordings (`scripts/compare_story_youtube.py`): 105-ep4-part3 lines 45/90 (the market
  behind Kosuzu), 103-ep1-part3 15/40/70 (the classroom), 104-ep2-part6 10 (both girls sharp, the tent soft).
- **The blur is in drawing-buffer pixels**, so how much of the frame it covers depends on the resolution, in the game
  as in the reader. A 982×552 canvas at device pixel ratio 1 blurs twice the share of the frame a 1080p recording does:
  105-ep5-part2 lines 1 and 135 and 105-ep4-part3 line 45 look blurrier than the game at `--scale 1` and match it at
  `--scale 2` (a phone's or Retina canvas; 2026-12-16). The comparison captures at 2 by default since 2026-12-20.
- Since 2026-12-16 the scene target belongs to `StoryPost` (post-processing below), which hands the DOF the image after
  soft focus and bloom and grades its result, as URP's post pass sits between the two in the game.

## Post-processing (`プリセットポストエフェクト開始 / 終了`, `src/engine/storyPost.ts`)

The story camera draws through the game's own post-processing as well as URP's (2026-12-16, 5.1.0): the renderer it
uses (`UniversalRP-HighQuality` → `ForwardRenderer` in the APK's `data.unity3d`: HDR on, LDR colour grading, MSAA 2×)
carries `Guru2.SRP.PostProcess.ScPostProcessRenderFeature`. `storyPost.ts` ports its passes from the GLES3 programs
in the same file (`Guru2/SRP/PostProcess/Sc*`, `Guru2/SRP/Mask/CharacterMask`) and the passes' code:

- **Soft focus, always** (`ScGaussFilterPass`, Execute 0x7D6B9F8; the Resources `ScPostProcessData`: UsedSoftFocus,
  intensity 0.321, scatter 1.4): a half-size copy blurred by two diagonal 9-tap Gauss passes, then
  lerp(image, blur, 0.321) before the depth of field. Without a preset the code runs its GaussY pass twice (no X); kept.
- **The presets** (`PresetPostProcessStartCommand`, Set 0x413E6D8: `Story/PresetPostProcess/PostProcessPresetMap` maps
  屋外/屋内 × 朝/昼/夕方/夜 and 屋内部室カーテン締め切り to a weight-1 global volume; 終了 removes it). Each profile has
  `ScBloomVolume` (URP's soft-knee threshold on the gamma values, 1.15 → 1.375, scatter 5.1, intensity 0.8), URP
  `ColorAdjustments` with only saturation overridden (+20; 0 in the evening ones), `ScColorFilterVolume` (screen-space
  gradations: a blue additive over the top of the frame by day, orange in the evening, warm indoors, and an overlay that
  darkens toward the bottom) and, in 屋外夕方 / 屋外夜 / 屋内夕方, `ScParaffinVolume`, the same filter on the characters
  only, times lerp(1, the soft-focus image, 0.5) (night: a lavender tint). `ScGTToneMappingVolume` is inactive in
  every profile. Only 87 parts use the command (78 of them in the 105th term, 3 in 102, 6 bonus).
- **The character mask** for the paraffin (`ScCharacterMaskPass`, 0x7D6A600): every renderer under a character draws
  0.4 into a quarter-size target cleared to 1, with its own depth (props in front don't hide them). The bearer
  (`ScCharacterBearer.Start`, 0x7D73D48) filters renderers by `CharacterMaskTargetShaderNames`, but that list is empty,
  it passes null, and `ScMaterialProxy.Factory` (0x7D699E0) then takes every renderer. The reader gives the cast's
  meshes (not its outline or depth twins) a layer and draws them with one material. Its programs compile in the line's
  gate with the member's own (`prepareMask`, from `prepareGpu`); a mesh new since (a hand prop) compiles when a frame
  first needs it, asynchronously (it joins the mask once ready; the rest of the cast is drawn meanwhile), or at once on
  a frame that stays on screen (`still`: a frozen novel picture). Project SEKAI stand-ins warm theirs the same way. Until 2026-12-18 they all compiled the first time a
  paraffin preset met them, and the frozen picture could be that one frame: 105 Episode 5 Part 7's school gate (lines 134–146, the part's first 屋外夕方) kept Ceras under the background's filter, a greyish pink
  where the recording's paraffin makes her golden (#131); her forehead in the recording, halved by the novel view's
  overlay, (115, 102, 91), the reader's (112, 106, 100), now (116, 105, 94). The game's hair stays a shade more golden
  ((92, 82, 78) against (95, 86, 83)); the background matched already (the wall's top (52, 38, 32) against (54, 38, 31)).
- Order: scene, mask, soft focus and bloom composite, URP's depth of field, URP's grading, the Sc uber pass (colour filter
  and paraffin; their 1/8-size gradation targets are evaluated per pixel here). Without half-float targets nothing runs.
  The game draws the mask first; the reader draws it right after the scene with `renderer.info.render.frame` stepped back
  by one (#162), so three reuses the scene's skinning instead of updating every skeleton and uploading its bone texture
  again (three does that once per frame number, and each `render()` call counts as a frame). 105-ep5-part4 line 34,
  headless Chrome on the M5 Max, WebGL timer queries (2026-12-16): 0.50 → 0.28 ms GPU per frame at 786×442 and
  0.65–0.69 → 0.46 ms at 1704×786, the same as drawing no mask, with byte-identical frames. It depends on three's
  internals (`WebGLObjects.update`; three 0.170, checked again on 0.187, whose `render()` steps the frame number before
  culling instead of after, so the step-back still lands on the scene pass's): check it on three upgrades. The rest of the post-processing (soft
  focus, bloom and grading, MSAA 2×, the sets' lightmap shader) measured within noise (#105).
  The last pass writes alpha 1, like the game's B10G11R11 camera target, so the toon outlines' edge alpha no longer
  shows the page through the canvas (the see-through specks the live viewer fixed in #30).
- `build_scenarios.py` emits a `post_effect` event for 終了 as well (it set only the snapshot until 2026-12-16; 18 parts
  end a preset mid-line).
- Checked against the recordings: 105-ep5-part2 lines 1, 33, 135 (forest and room; the top-left of line 1 is (16, 60, 93)
  against the video's (19, 58, 89), was (7, 46, 31); line 33's yellow scarf (235, 211, 66) against (237, 213, 64), was
  (232, 214, 113)), 105-ep6-part2 12/24 (evening), 105-ep5-part4 34/67 (night, the lavender cast), 105-ep5-part6 18/35,
  105-ep6-part7 40/76, and without a preset 104-ep2-part6 10/30, 105-ep4-part3 45/90.
- 105-ep5-part2 lines 67 and 101 (the sea) showed a paler, cloudier sky than the game's deep blue sea and sky until
  2026-12-18: the reader drew the wrong set (`ppadv112_beach`; the game keeps `ppadv145_beach`, loaded under the same
  alias first: "Props and hand props") and cut line 67's pan to its end ("Story scripts", `resumed_moves`). Both match
  the recording since (#132).

## Orbit view (`3D Orbit` / Free camera, `StageCanvas.tsx` `seatOrbit`, #183)

The camera button (on phones, Free camera in the settings) swaps the story camera for three's `OrbitControls`. Not
in the game, so its behaviour is the reader's own choice:
- **The story camera keeps running underneath.** Its cuts, `カメラ移動 / 回転` tweens and `[カメラズーム]` go into a pose
  and field of view of its own (`storyCamPosRef` / `storyCamQuatRef` / `storyCamFovRef`), copied onto the drawn camera
  only in ADV view, so leaving orbit view puts you on the shot the script has reached, mid-pan if one is running. Until
  2026-12-18 a line's snapshot cut wrote straight onto the drawn camera, and `OrbitControls.update` carried on from
  there: every line, back, script-list jump or part change dropped the user's view for the script's shot. A tween
  started in orbit view began from the orbit camera's pose, and a zoom changed the orbit view's field of view.
- **The view stays yours within a part.** Advancing, going back and jumps keep the orbit camera and its pivot as you
  left them (it doesn't follow the new line's speaker, which would throw away your angle every line). A part change
  starts it again at the shot of the line it opens on once its stage is in, before an opening plays (the old set's angle
  often faced nothing); so does an orbit view entered while the first part was still loading.
- **Entering it starts at the shot**, turning about a point on the camera's line of sight as far away as the member in
  the frame nearest its centre (1.2 m above her feet), 5 m ahead with no one in it. Level: `OrbitControls` keeps the
  camera's up, so a tilted shot's roll goes. Until 2026-12-18 the pivot was the story camera's x and y at z = 2, beside
  the camera, so the first drag swung the view off the cast.
- **A tap advances, a drag turns the camera** (8 px apart; a second finger is a pinch). Until 2026-12-18 the picture
  didn't advance at all in orbit view, and the subtitles over it (most of a phone's picture) took every touch, so a
  phone could only orbit from the strip above them. The subtitles now let presses through to the picture; their
  Japanese words still open lookups (a drag that starts on one doesn't turn the camera).
- Depth of field and novel mode's frozen picture apply to the story camera only (see those sections).

## Cast editor (`src/components/CastStrip.tsx`, `src/storyWardrobe.ts`, #185)

Since 2026-12-17 the reader has the choreo viewer's cast editor (docs/live-viewer.md "Cast editor"): each character of a
part can wear any member's costume (another member's costume draws her as that member) or be played by a Project SEKAI
model (docs/pjsk-cast-swap.md). One cast per character, either kind, in `castSwapStore.ts` (`wardrobe` beside the PJSK
`cast`, localStorage `hasu-reader.cast`).
- **Ways in:** the cast strip, after Prime Video's X-Ray: the round button beside the back pill, or X, opens a column down
  the left of the picture (in full screen too; on a portrait phone only over the 16:9 picture) on a shade, no panel:
  the characters shown in this line (`stateBefore`, `visible`), with a headshot cropped from their costume thumbnail
  (`live/costume-thumb/`), then "Also in this part". A tap opens the costume picker (`CostumePickerDialog`, shared with
  the choreo viewer). The settings have a Cast row of the part's characters that opens the same picker. The picker is
  portalled to the page (the stage is its own stacking context, so the reader's sticky header covered its top on phones)
  or into the full-screen element.
- **Links:** the address bar carries the cast in `?cast=`: `1031:101a1` (a costume code, as the choreo viewer's,
  wardrobe.ts), `1031:101a1+101g1` (with another costume's head and hair; `1031:+101g1` keeps the script's outfit) or
  `1031:07airi` (a PJSK model). Links from before keep working (a model id never parses as a code). A link's cast, and
  changes made to it in that visit, aren't saved, unless it names the saved cast (the reader's own address bar,
  reloaded).
- **Loading:** `wornState` swaps the script's costume model for the chosen one (the costumes are the choreo viewer's,
  #176, and story motions retarget onto any of them). With another member's face, her `emotion_<name>.json` and tears
  prefab (`3d_tears_<id>`, where one exists) replace the script's: every member's EmotionData has the same emotion keys
  (`NORMAL_TUUJO`, …), so the script's expressions apply. Her own face keeps the script's controller (`emotion_kozue_n`).
  A re-cast reloads her where she stands now, in the line's motion from its start state (one still loading is
  re-synced too). A costume the cast put on her loads as her own copy (`costumeInstance`): a loaded scene is one object,
  so Kozue's costume on Kaho while Kozue is on stage would otherwise take Kozue's model away.
- **3D preview** (2026-12-17): the picker poses her in 3D as the choreo viewer's does (`costumePreview.ts`, her signature
  pose, drag to turn, her silhouette). Its source is the story's stage (`storyPreview.ts`, a `PreviewSource` like
  `LiveStage`): it lends its renderer (the stage stops drawing, under the default story light, and gets its own size and
  the line's light back) and builds each costume as a copy of its own with `prepareCostumeScene`, the stage's own
  preparation; `free` disposes the copy. Her face is the story's EmotionHandler (`StoryEmotion`): 微笑み
  (`NORMAL_HOHOEMI`) and its blinks. A Project SEKAI pick shows a card (its models have no preview yet).
- **Head & hair** (#198, 2026-12-18): the picker's second tab, as in the choreo viewer: another costume's face rig and
  hair on her outfit (the rig key `outfit+head`), by the choreo viewer's own graft (`src/engine/headGraft.ts`, which
  `LiveStage.graftHead` uses too; docs/live-viewer.md "Cast editor"). `graftHeadOnce` (StageCanvas) loads the donor as a
  copy of its own, prepares it as the stage prepares a costume, grafts it onto her copy of the outfit (keyed by the head
  too: `Kaho+3d_costume_…`, costumeInstance) and frees the rest of the donor; the donor's textures go when the outfit is
  freed (disposeGltf). Hidden hair (a `_FesOnly` mesh the prefab has inactive) stays behind. The rest pose is taken
  again after the graft, for the cloth. Her face is the head's: its EmotionData and tears prefab (wornState, as for
  another member's costume), and the grafted face rig's FaceBonesCopier pairs, recorded on it as the export records
  them, so the face copier and the tears (`recordedPairs`) put it on the outfit's UpperChest, neck and head. StoryEmotion,
  FaceFlush and StoryLookAt find the donor's face (the outfit's is gone) and the outfit's body bones. The cloth is the
  outfit's without the parts on its own hair, plus the donor's hair parts on the grafted bones (the outfit's and the
  head's `live/cloth/` JSONs). The picker's preview (`buildPreviewModel`) grafts its copy the same way. Checked
  2026-12-18 on 103-ep1-part4 (Kaho with Kozue's head, Kozue with Kaho's UTJ-sprung hair, Sayaka in Ceras's uniform with
  Ginko's head) and 103-ep15-part6 (Kaho crying under Kozue's head): blinks (2 in 16 s at ADV_Cool's 7 s interval), lip
  sync, expressions and the 向き指定 head turn on the grafted face (its head within 0.02° of the body's), the tears on it
  (0 mm from its head), the donor's hair bones swinging 5–17° with their cloth and the outfit's own hair bones still.
- **She stands at the head's height** (2026-12-20, user's ask; the choreo viewer has since #280): `graftHeadOnce` runs
  the choreo viewer's own `scaleGraftedBody` (`headGraft.ts`; docs/live-viewer.md "She stands at the head's height")
  with s = head ÷ outfit humanScale (`graftBodyScale`), before the rest pose is taken again: the outfit's hips bone
  scaled by s, the body's Head and the grafted hair runs back by 1/s, the face rig's neck and head offsets by s, each
  tagged `userData.bodyScale` for the cloth. The story poses the body with its motion clips, not a solver: rotations
  carry over unchanged, and the hips translation retargets by the costume's rest hips height (`retargetMotionClips`).
  `scaleGraftedBody` scales the hips' rest position by s too and measures that height again, so the shorter or longer
  legs reach the floor, at rest and in every motion (the picker's preview retargets the same way). Hand props (`syncCharacterItems`) hang from the scaled bones at their own size and grip offset
  (`bodyScaleAt`), as in the game, where the bones carry no scale. A costume without a graft is untouched. Checked
  2026-12-20 on 103-ep6-part3 line 1 (`?cast=1022:+101k1,1032:+207o1`), body Head bone above the floor: Ceras's head on
  Tsuzuri's outfit 1.296 m (Ceras in her own uniform 1.308 m, before 1.457 m, Tsuzuri's own height), Hiromi's head on
  Sayaka's 1.468 m (Hiromi's own costume 1.455 m, before 1.355 m); the ankles at the scaled body's ankle height (0.063 m
  = 0.071 m × 0.89); face rig head on the body's 0 mm and 0.01° apart, as on an ungrafted costume; cloth finite, the
  hair deviating 7 and 4 cm from its animated pose (8 and 4 cm unscaled). On 104-ep11-part4 line 55 the two mics keep
  their world scale (0.9, 0.8, 0.9) and their 79 / 59 mm from the hand, as on the plain costumes. The 向き指定 head turn
  and the stand-ins' contact IK work on the bones' world transforms, which are the scaled body's.
- **Not yet:** the motion source (the story plays script motions, not a recording).

## What a part downloads before its first line (#196)

`scripts/story_load.mjs` opens a link the way a phone does: headless Chrome at an iPhone's 390×844 CSS px (DPR 3,
touch, iPhone UA), Chrome's Fast 4G throttle (9 Mbit/s, 170 ms RTT), the CPU slowed 4×, and an empty cache. It logs every
request's bytes over the wire up to line 1's voice, and `--table` groups runs by kind. On 2026-12-17, the deployed site,
in MB before line 1's stage was ready (the requests in brackets):

| | 103-ep17-part1 (2 cast, 1 shown) | 104-ep3-part3 (4, 3 shown) | 105-ep6-part5 (9, 1 shown) |
| --- | --- | --- | --- |
| costumes, ASTC (`astc=0`) | 8.83 (4.79) | 17.52 (9.64) | 47.21 (29.81) |
| props and sets | 3.34 | 3.53 | 0 |
| motions | 1.49 (4) | 0 (gate timed out) | 0 (timed out) |
| fonts (Noto Sans JP slices) | 1.08 (42) | 1.11 (43) | 1.29 (48) |
| background, stills | 0.63 | 0.30 | 0.25 |
| JS, CSS, HTML / scenario / catalog | 0.48 / 0.16 / 0.12 | same | 0.48 / 0.18 / 0.12 |
| total, ASTC (`astc=0`) | 16.5 (11.5) | 23.5 (20.5) | 49.9 (32.5) |
| stage ready, ASTC | 19.1 s | 18.0 s, timed out | 17.8 s, timed out |

The BGM (2.1–2.3 MB, one file) comes as line 1 starts. Voices are 20–40 kB each. The fonts are paid once per browser:
about 2,200 Japanese characters of the transcript are laid out under the stage on a phone, against ~60 on screen.

- **The gate waited for members the line doesn't show.** The game spawns a part's cast at its start and hides most of it
  in the same moment (105-ep6-part5's opening spawns nine at 8 s and hides eight). 252 of the 398 parts had hidden costumes
  in line 1's gate. Across all parts the median gate was 19.6 MB of ASTC costumes, of which 9.0 MB are shown on line 1 (p90
  41 → 34 MB, the most 87 MB; bucket sizes, gzip as stored). Since #196 the gate waits only for the members a line shows
  (`charactersShown`: visible in its state, or at the end of a moment of its opening or timeline). The others load one at a
  time once the gate settles (a hidden spawn in the opening joins the same queue), and their commands wait for their
  models, as a spawn's do. A spawn hidden again in the same moment is applied hidden (`settleSpawns`), so a model that
  arrives late never flashes on: frames every second through 105-ep6-part5's opening and line 1 on throttled 4G, while
  its eight hidden members came in, showed only Ceras.
- **On 4G the first gate timed out** (15 s): 104-ep3-part3's and 105-ep6-part5's openings were skipped and line 1 opened
  with members missing.
- **The preloader shared the connection with the gate**: line 2–6's costumes, voices and motions started 120 ms after
  the gate's own downloads. Now new preloads wait until the line's stage is in (its opening playing, or the line
  started), with only the line's own sound (voice, BGM, SEs) and the motions its commands start coming along; downloads
  already running go on. Within its window, members a line doesn't show come after
  the lookahead's voices, motions and sounds. A member's motion used to start downloading only once her costume had
  loaded; now both start together.

After those changes (same phone, same throttle, a local production build): 105-ep6-part5 had **8.0 MB** before line 1
and was ready at **9.2 s** with its opening played (was 49.9 MB, 17.8 s and timed out), and 29.5 MB by line 1's voice
(was 50.0); 103-ep17-part1 had 12.5 MB at 13.1 s (16.5 MB, 19.1 s), its BGM (2.1 MB) among them. 104-ep3-part3 shows three
members on line 1 (12.9 MB of ASTC costumes) and still timed out.
For parts like that, only smaller costume files help ("Smaller, faster assets" in choreo-viewer-performance.md).

Re-measured on 2026-12-18 (the deployed site, same phone and throttle), costumes before line 1's stage was ready and by
its voice, and their share of all bytes:

| | 103-ep17-part1 | 104-ep3-part3 | 105-ep6-part5 |
| --- | --- | --- | --- |
| costumes before ready, ASTC (`astc=0`) | 4.18 MB, 36% (2.50) | 12.89 MB, 57% (6.99) | 4.42 MB, 55% (3.09) |
| … textures / geometry / morphs / skin | 3.17 / 0.73 / 0.20 / 0.03 | 9.58 / 2.43 / 0.58 / 0.10 | 3.15 / 0.95 / 0.20 / 0.06 |
| costumes by line 1's voice, ASTC | 8.83 MB, 46% | 12.89 MB, 57% | 23.64 MB, 80% |
| total before ready, ASTC (`astc=0`) | 11.51 MB, 12.7 s (9.83, 11.7 s) | 22.81 MB, 19.1 s, timed out (17.18) | 8.05 MB, 9.3 s (6.72) |

The same costumes served Brotli-encoded instead of gzip (`story_load.mjs --override … --override-encoding br`): 104-ep3-part3
had 19.99 MB before ready instead of 23.25 and its three costumes were in at 20.1 s instead of 24.7, but the gate
still timed out at 17.2 s (it would need about 14 MB at Fast 4G); 103-ep17-part1 had 10.61 MB instead of 11.56, and its
costume was in at 11.2 s instead of 12.2, but the stage was ready at 12.6 s either way, after its set
(`ppadv251_rurinoroom.glb`, 3.1 MB, in at 11.0 s) and a second of CPU work.

**Costumes' top mip level after the stage** (#196, built 2026-12-18): the reader loads a costume's `_astc_lo.glb` (its
textures from mip level 1) and, once a line's gate settles, fetches `_astc_mip0.glb` for the members in the line's
snapshot and puts level 0 back (`src/engine/deferredMip0.ts`; members the line doesn't have get theirs at a line that
does; the costume picker's preview at once). Until then the members show their half-size mips: in close-ups at desktop
size, lashes, irises and seams a little softer; at phone size no difference seen. With Brotli lo files and their level 0
(a local build, the throttled phone), 104-ep3-part3 was ready at 16.6 s with its opening played (19.9 s and timed out
with today's gzip `_astc.glb`), its members' level 0 in 9–10 s later; 103-ep17-part1 at 11.0 s (12.2 s).
On a slow connection (`src/engine/slowLink.ts`) the reader takes `_astc_lo256.glb` (textures cut to 256 px) and its
`_astc_top256.glb` instead; a part change aborts a top-level download still running. Measured in
docs/choreo-viewer-performance.md, "Smaller, faster assets": 103-ep17-part1 12.3 → 11.6 s, 105-ep6-part5 9.3 → 8.9 s,
104-ep3-part3 in time with its opening (16.4, 17.6 s) where the half-size files timed out. `scripts/story_capture.mjs`
waits for the top levels before it captures (`window.__topMips`).

With the uploaded files (2026-12-19: every costume Brotli-encoded with its split; a local production build of #257 on the
bucket, no overrides; same phone and throttle), against the deployed site on 2026-12-18:

| | costumes before line 1's stage | everything before it | stage ready |
| --- | --- | --- | --- |
| 104-ep3-part3 | 12.89 → 5.22 MB | 22.81 → 15.39 MB | 19.1 s, timed out → 16.9 s, opening played |
| 103-ep17-part1 | 4.18 → 1.72 MB | 11.51 → 9.04 MB | 12.7 → 12.0 s |
| 105-ep6-part5 | 4.42 → 1.92 MB | 8.05 → 5.52 MB | 9.3 → 8.1 s |

Level 0 was in by 32.1 s in 104-ep3-part3 (four members, the one hidden on line 1 included; line 1's voice at 29.3 s),
18.0 s in 103-ep17-part1 (voice 16.4 s), 19.1 s in 105-ep6-part5 (voice 19.5 s).

**Kept between visits** (#165, 2026-12-17): the game read a part from files already on the phone (its asset bundles,
downloaded ahead; `StorySystem.Analysis` loads every command's resources before the part plays). The reader now keeps
the costumes, motions, props, their JSON and BGM it downloads in the Cache API (`src/assetCache.ts`; docs/asset-server.md,
"Asset versions and caching"; iPhone Safari stores and reads back a streamed copy, checked in the iOS 27 simulator).
Measured with `story_load.mjs --warm <a part> [--drop-http-cache 1]` on the throttled
phone, 103-ep17-part1 (MB before line 1's stage, and when it was in):

| | main | with the cache |
| --- | --- | --- |
| first visit | 12.5 MB, 13.4–13.7 s (3 runs) | 12.5 MB, 13.0–13.1 s (2 runs) |
| again, the browser's HTTP cache emptied (what iPhone Safari's eviction or a new 6-day link window does) | 12.5 MB, 12.8 s | **2.3 MB, 4.2 s** (2 runs) |
| again, HTTP cache kept (desktop Chrome) | 0 MB, 2.3 s | 0 MB, 2.8 s |
| the next part (103-ep17-part2), HTTP cache emptied | 15.0 MB, 16.4 s | 14.6 MB, 14.8–15.1 s |

What a revisit still downloads (2.3 MB) is what the cache doesn't keep: fonts (1.1 MB), JS (0.5 MB), backgrounds and
stills (TextureLoader images), icons, the scenario and catalog. 103-ep17-part2 shows five costumes part 1 never loaded,
so only the motions the two parts share came from the cache (0.3–0.7 MB); the next part gains as much as it shares.
The copies are stored gzipped again (the browser hands fetch() the decoded body: stored as is, 103-ep17-part1 then
105-ep6-part5 took 53 then 230 MB for 18 then 65 MB downloaded); compressed they took 17.6 then 69 MB for 18.6 then
69 MB downloaded, so the 200 MB budget holds about three to six parts. Decompressing on a revisit cost nothing measurable
(4.2 s either way, the CPU slowed 4×). (The first two rows above are the compressed version; the others were measured
before it, with copies stored as is.)

## Memory on phones, and Safari's reloads (#211)

On phones the reader sometimes started over at "Loading Link! Like! Love Live! Bilingual 3D Scenario Player…" when a lot
was loading (new members, a new set, the next part), and afterwards the BGM didn't play. That screen is App's while
`scenario` or `currentTurn` is empty, and App never sets them back to null (the part's load only ever sets a new one; a
failed load keeps the old part on screen), so it was a fresh page load: **Safari killing the tab's web process and
reloading the page by itself.** `refreshAssets()` reloads only from the "Reload latest files" button, and a lost WebGL
context doesn't reload the page.

- **What Safari does** (iOS 27 simulator, 2026-12-17): `kill -9` of the tab's `com.apple.WebKit.WebContent` (what jetsam
  does to a tab over its memory limit) reloads the page at once, in a new process. The reloaded page's navigation entry is
  **`back_forward`**, not `reload` (a probe page beaconing `performance.getEntriesByType("navigation")[0].type`). The
  reader's URL carries `?story=…&line=…` (replaceState on every line), so it comes back on the same line.
- **Why it ran out:** nothing the stage loaded was ever freed. The module caches in `StageCanvas.tsx` (`gltfCache`,
  `textureCache`) kept every costume, set, motion, background and still of every part read, members who left were only
  hidden, and each GLB was held as its binary chunk plus GLTFParser's copy of each buffer view, besides the geometry and
  decoded textures made from them. `scripts/story_memory.mjs` measures it: headless Chrome at an iPhone's 390×844 (DPR 3)
  reads parts to their end in one page, and after a forced GC every 25 lines sums V8's heap and ArrayBuffer backing
  stores, the WebGL textures, buffers and renderbuffers allocated and not deleted (by wrapping the WebGL calls; ASTC at 16
  bytes a block), and the decoded AudioBuffers still alive. Reading 105-ep6-part5 to part8 (445 lines, 2026-12-17, dev
  servers on the local store):

  | MB (JS heap + buffers / GPU / decoded audio) | before | after |
  | --- | --- | --- |
  | part 5, last line | 1185 (834 / 351 / 0) | 804 (453 / 351 / 0) |
  | part 6, last line | 2138 (1481 / 579 / 79) | 1267 (679 / 509 / 79) |
  | part 7, line 1 | 2253 (1549 / 625 / 79) | 366 (148 / 139 / 79) |
  | part 8, last line | **2895** (1888 / 938 / 69) | 1099 (477 / 553 / 69) |
  | peak | 2895 (part 8's end) | **1267** (part 6's end) |

  Before, it only grew; part 6 alone added ~800 MB (11 members in ASTC costumes, 322 MB of GLBs decompressed). No browser
  tells a page its real footprint, and these are Chrome's numbers, but on an iPhone jetsam counts the web process's memory,
  so 1.9 GB of JS memory alone, and climbing, ends with a kill. The stage looks the same as before after a part change and
  when the same line is opened cold (105-ep6-part7 lines 1 and 4, part8 line 70 with its LessonRoom set).
- **Fixes:** a new part frees what the last one loaded and it doesn't use (`partAssetUrls`, `evictUnusedAssets`, the
  `part` effect before the turn effect in StageCanvas): members whose costume the new part doesn't dress them in leave the
  stage with their hand props, set props are disposed (the new part's line places its own; one still loading for the last
  part is dropped), members who stay let go of the motions they played, and cached models and textures that no string in
  the new part's turns or manifest names (nor a costume its cast wears now; a member's own copy of a costume goes with
  her) are disposed, except geometry, materials and textures the stage still draws. A model is disposed only after its
  GPU warm-up (three's `compileAsync` throws from its timer if a material it polls is disposed). And a prepared GLB lets
  go of its binary chunk and buffer views (`releaseGlbBinary`): motions as they load, costumes, props and tears once their
  materials have every texture. That took part 5's JS from 834 to 453 MB with the same GPU memory. ASTC stays on: it
  keeps the GPU textures at their game size.
- **Sets and props in ASTC** (2026-12-21, after an out-of-memory crash on the beta): the story props' and sets'
  textures in the game's bundles are ASTC 6x6 like the costumes', and decoded to RGBA they were most of the GPU memory
  (`story_memory.mjs` at 103-ep15-part1 line 37: 702 MB of textures). `export_astc.py` writes each prop's `_astc.glb`
  and its lo/mip0 split as for a costume (565 of 571 props: 2.4 GB of GPU memory as ASTC against 21.7 GB as RGBA; the
  4 sets with the venues' lightbake shaders and 2 props missing from the iOS bundle index keep their plain GLB).
  `loadPropModel` loads them where WebGL has ASTC (`loadAstcGltfCached`), the room background shader and the unlit prop
  material fetch Unity's bottom-up rows (`UNITY_TEXTURE_ROWS`; v flipped after the map transform), and the top mip level
  comes after the line's gate, into the textures of every clone of the prop. Same part, iPhone profile:

  | MB | plain props | ASTC props |
  | --- | --- | --- |
  | peak (part 1, line 37) | 1073 (GPU textures 702) | 556 (135) |
  | end of part 2 | 781 (503) | 449 (144) |

  The set itself renders the same (set-only regions of lines 15 and 37 within 0.5 levels on average, 4 at most: WebP's
  loss against the game's blocks). The download grows: 20 sampled props were 119.8 MB as Brotli WebP GLBs, 75.8 MB for
  the ASTC lo GLBs the reader loads first and 209.8 MB once their top levels are in.
- **Backgrounds in ASTC** (2026-12-21): the 471 2D backgrounds' textures are ASTC 6x6 with one level, like the sets'.
  `export_backgrounds.py` writes each one's blocks as `astc/<id>.ktx2` (a folder of its own: in the WebPs' folder they
  would change its version, and every browser would download the 471 unchanged WebPs again), and where WebGL has ASTC
  `loadTextureCached` loads that (an empty stand-in until it's in; the WebP if it fails or on a slow connection): 0.95 MB of GPU memory for a
  1940x1100 background against 11.4 MB for the WebP with mipmaps. 103-ep15-part1's first 12 lines (3 backgrounds): GPU
  151 → 112 MB. The rows are Unity's bottom-up ones, what flipY does for the WebP; frames of lines 1 and 8 match it but for
  the WebP's loss. Downloads grow: 698 KB a background gzip-encoded against 265 KB as WebP.
- **What ASTC costs the CPU** (2026-12-21, `story_load.mjs` with its main-thread and process CPU figures: headless
  Chrome on this Mac, iPhone viewport, CPU slowed 4×, no network limit, a local stand-in signer warmed for both modes,
  median of 3; `?astc=0` for the plain files):

  | | 103-ep15-part1 ASTC | plain | 105-ep6-part5 ASTC | plain |
  | --- | --- | --- | --- | --- |
  | stage ready | 3.4 s | 4.0 s | 2.5 s | 2.8 s |
  | line 1's voice | 6.6 s | 5.6 s | 13.6 s | 13.9 s |
  | main thread busy by ready / by voice | 3.7 / 7.3 s | 4.1 / 6.2 s | 2.4 / 12.6 s | 2.8 / 11.0 s |
  | long tasks by voice (blocking) | 24 (1.03 s) | 16 (0.93 s) | 42 (1.64 s) | 27 (1.46 s) |
  | Chrome's CPU, all processes, by ready / by voice | 6.0 / 11.5 s | 6.7 / 11.4 s | 3.9 / 18.8 s | 4.4 / 19.8 s |
  | downloaded by voice | 33.3 MB | 24.2 MB | 42.9 MB | 31.4 MB |

  "By ready" is sampled at the first poll that sees the stage ready, up to a few hundred ms later. Up to then ASTC does
  less work (no image decoding, a smaller upload): about 10% less CPU and a stage 0.3–0.6 s sooner. By the voice
  Chrome's total CPU evens out, but the main thread is 15–18% busier with ASTC and has about 50% more long tasks:
  the textures' top mip levels (the `_mip0` / `_top256` files) download and upload in that time, a second upload of
  each texture, one per frame. In 103-ep15 (sets, costumes and backgrounds all upgrading) the voice came 1 s later. Profiles:
  the page's own JS takes less time with ASTC (2.1 against 3.6 s in 103-ep15), the browser's native work on the main
  thread (WebGL calls, uploads) more. Brotli and gzip decoding run in the network process: 0.3–0.7 s of CPU in all.
- **The BGM after a reload.** WebKit opens a page it reloaded by itself with its AudioContext `"interrupted"`, not
  `"suspended"`, and `AudioMixer.autoplayBlocked` only took `"suspended"` as blocked. So the reloaded reader showed no
  "Click to start with sound", played the line into a silent context, and `isBgmPlaying` said the loop played (it has a
  source), so the BGM button offered "Pause". A tap there set `bgmUserPaused`, which only a new track clears: the BGM
  paused for good. Now an interrupted context holds line 1 behind the start button like a suspended one, a loop on a
  context that isn't running counts as paused, and every tap (`pointerup` too: iOS takes a touch's end as the gesture
  that may start audio) starts the BGM if it should be playing, an `<audio>` fallback refused before any tap included.
  Checked in the simulator: after a kill, the reader came back on line 20 behind the start button; one tap and the
  context ran and the BGM played, on line 20.
- **Diagnostics** (`?debug=1`): the panel and its report show the AudioContext's state, what the BGM is doing (and the
  last decode failure), and how the page was opened (`back_forward` without a back button pressed: a Safari reload).
- **Left:** within a part the peak is the part's whole cast (105-ep6-part6's 11 members: 679 MB of JS, 509 MB of GPU
  textures). three keeps each texture's decoded data on the JS side after uploading it, about as big as the GPU texture,
  so a lost WebGL context can be restored. Freeing it would need the stage rebuilt on `webglcontextrestored` (followups).
  How often it happens to real readers, in every browser, is counted since 2026-12-18 (docs/monitoring.md, "Tab
  ends"). Five BGMs 105-ep6-part5 names (`bgm_adv_title_eff_0001.mp3`, `…quest_home_eff_0001`, `…learning_eff_0001`,
  `…dreamlive_eff_0001`, `bgm_adv_raid_0003.mp3`) aren't in the bucket, so those lines play without BGM.

## Subtitle languages (`src/components/LanguagePicker.tsx`)

One picker, the same in the header's language menu (the EN / KO / JA pill), the settings panel under the progress
bar and the full-screen settings (2026-12-29; until then two dropdowns in each, whose "English" stayed English with the
Korean picked):

- **On screen**: the translation and the Japanese, the translation alone, or 日本語 alone (`subtitleLanguages`
  `both` / `en` / `jp`; `en` means the translation, whichever language it is). The buttons name the picked
  translation's language: 한국어 + 日本語 with Hasu-KO's Korean.
- **Look**, with 日本語 alone: the site's subtitles (`jp`) or **Like the game** (`jp-game`, #739): the game's
  `StoryUIWindow` message and `[name]` centred at the picture's foot at its 1920 × 1080 sizes (the numbers in
  `src/characters/storyLine.ts`), Klee One loaded with `loadStoryFont()`, no furigana, word lookup kept, and unrevealed
  characters held invisible so the centred line doesn't shift as it types out. Upright on a 390 px phone that's 9.8 px
  text: a 12.5 px floor was tried and dropped, as about 11% of lines would then wrap where the game doesn't.
- **Translation**: the part's `translationSources` as a list (language, then translator from the label's brackets),
  greyed while 日本語 is alone so the pick is still there to come back to.

A novel line has no subtitles with 日本語 alone in either look: its Japanese is on the novel page. The settings reset
on reload, like the reader's others.

## Furigana and word lookup (`scripts/jp_lexer.py`, `scripts/hasu_terms.json`)

The build splits each line into words (`tokensJp`) with a Yomitan-style parser over JMdict plus `hasu_terms.json`,
the series' names and terms, which rank ahead of JMdict; each part carries the entries its words use (`lexicon`). The
reader's furigana is the first entry's reading over the word's kanji (`splitFurigana` in
`src/components/JapaneseLookupText.tsx`). A name missing from the list comes out split into dictionary words with
their readings: 徒町 as 徒 むだ + 町 まち in 643 places, 広実 as 広 + 実 じつ (#184).

- **New terms go at the end of the list**: a term's id is its position (`x0`, `x1`, …), so inserting one renumbers
  every later term in every part.
- **Readings**: the scripts carry no ruby and the master data has no kana for the side characters, places and
  events. For #184 (2026-12-18, 37 terms) each reading was checked against the voice clips with
  `scripts/check_term_readings.py` (the karaoke aligner's CTC model scores each candidate reading on the shortest
  voiced lines), next to the romanized names in the aligned translations. The voices settled what those disagree on:
  大道広実 おおみち ひろみ (Korean: 다이도), 雪佳 せっか (one English translation: Yukika), and the festivals'
  祭 さい (竜胆祭, 撫子祭, 蓮華祭, 瑞蓮祭). The model hears g and k alike (it scores 夕霧 as ゆうきり), so
  襟川 えりかわ rests on the Korean translation's 에리카와. 近江町's losses are close (おうみちょう 5 of 8 clips), but six of
  the eight transcriptions say "omichou"/"omicho" and the English has Omicho on all 24 lines.
- **Names written in kana** (2026-12-18): a term with kanji is indexed by its kanji only unless it has `indexKana`,
  since kana spellings are often everyday words (めぐみ "blessing", かほ "flower garden"). The story writes a name in
  kana often enough that 13 names have it (かほ 147, ひめ 98 as ひめっち, さち 58, いずみ in いずみん, めぐみ 18,
  ふじしま 11, つづり, おとむね, こずえ, …). Not 雪佳: its せっか is せっかく 118 times. Nicknames and the side characters'
  kana names are kana-only terms (indexed by their kana): めぐ (1,011 uses; めぐちゃん was め + ぐちゃ "messy"),
  るり / ルリ (Rurino calls herself ルリ, 764), Tsuzuri's こず / すず / ぎん, Hime's いずみん / せらりん, つぐみ, つかさ,
  れいか, the Choir Club's えな / しいな / びわこ, Kaho's siblings ふたば / みのり, せっちゃん. A name ranks first, but a
  word's other dictionary entries stay in its lookup (つぐみ still pages to "thrush"). Left out: フラワー (Kaho's
  "Flower!" is the word), マイカ (one part).
- **Checking a new kana name**: a short kana name beats a split into single kana wherever its letters appear (a name
  costs like a common word, Zipf 5), so read every place it matched, not one example per kind: on 2026-12-18 the
  first rebuild had えな in みてえな ("like") and ばえばえな, and しいな in 緊張しいな ("the nervous type"), 5 of their 11
  matches. Context can't be a general rule: of the 241 name matches that neither start a phrase nor come before a
  suffix, 236 are real (ボクとこずは, めぐ党, 便利屋るりちゃん, るりめぐ). So such a name gets `"standalone": true`: it
  matches only after punctuation or the start of a line, or before a name suffix (`NAME_SUFFIXES`: ちゃん, さん, …).
  えな and しいな have it; all 6 of their real uses fit.
- **Two rules in `jp_lexer.py` for names**: a name doesn't match through a small vowel inside it (気にしぃな is
  気にしい + な, not しいな; a trailing one, かほぉ, is emphasis on the name), and a name's ちゃん before a lone か
  is ちゃん + とか (めぐちゃんとか, 乙宗ちゃんとか: the costs preferred ちゃんと "properly"; ちゃんとかっこいい keeps it).
- **Overrides** (`overrides` in `hasu_terms.json`): punctuation ends a word, so no term matches a stammered name, and
  a name the dictionary reads as one longer word stays wrong (Tsuzuri's ぎん + が as 銀河, めぐ + みたい as めぐみ +
  たい). An override replaces the parser's words where its text is whole words of the parse (ぎんが on its own, not
  inside ぎんがみ 銀紙; セラ、ス but not セラ、スクール); a piece with a term looks up as that term, and a kanji piece
  carries its own part of the reading (`rt` on the word, which the reader puts over its kanji). The reader puts ruby
  on characters only, as JIS X 4051 / W3C JLREQ do, so 105-ep4-part3 line 118's 「大道広、実」 shows ひろ over 広 and
  み over 実, the comma bare. On
  2026-12-18 a scan of every part for a name broken by punctuation, a line break or a stretch mark found only that
  line and 105-ep6-part5 line 110's 「セラ、ス」 (full names written with a space, 藤島 慈, already read: each half is a
  term).
- **Rebuilding all parts** (`npm run build-scenarios`): 103-ep1-part1's curated English (`en_curated`) comes from
  `hasu-dub/ep1-part1-script.txt` next to the checkout (`HASU_DUB_DIR`, the repo root's parent: from a worktree
  that's `hasu-web-reader.worktrees/`, where it never is), so unless it's there leave 10300101 out (pass the other
  ids), or its curated English is dropped. With that, a rebuild on 2026-12-18 reproduced the other 396 parts byte for byte.

## The Fes×LIVEs in the timeline, and Up next (`src/storyTimeline.ts`)

The user's ask (2026-12-20): the Fes×LIVEs happened in real time and often carried the story, so fit them into the
story where they happened, and near the end of a part offer what comes next, a live included, with a thumbnail. Up
next and the script's foot have been on `main` since 2026-12-21 (the user: "Can we merge the Up next thing straight
into main"), the lives in the chapter menu and the front page's Story tab (the same menu inline) since 2026-12-22 (with
the front page's release, the user's go); Read on (auto-continue) and the live viewer's way back to the story are in
the beta lane (`docs/beta.md`).

- **Where a live goes comes from the dump.** The 5.1.0 masterdata has an open time for every chapter and every part:
  `AdvSeriesRecord.StartTime` (dump.cs 404270) and `AdvDatasRecord.StartTime` (403963), UTC like the gacha tables
  (`.inspect-tmp/gam0454/dl/masterdata-decoded/advseries.tsv`, `advdatas.tsv`; columns from the record classes, as
  `card_details.table` reads them). The game released each chapter a few parts at a time, and in the 103rd to 105th
  terms the parts open in the menu's order (checked by the script). Each Fes×LIVE in the archive list (`liveType` 1,
  `liveStart`, UTC) goes after the last part that had opened by the time it began: `scripts/build_story_lives.py` →
  `public/data/story_lives.json` (29 lives, 20 in the 3D viewer; 2.8 KB). It holds only the placement (`archiveId`,
  `after`): `src/storyTimeline.ts` joins each live's name, date, thumbnail and viewer id from `live_index.json` when it
  loads, so a rebuilt live index (a live newly in the viewer) needs no rerun; a placed live the index no longer lists is
  dropped. Rerun it when the story's parts or a live's start time change.
- **What that shows.** Most months' last part opened about an hour after the live ended, so the live sits between the
  last two parts: 103期6月度 (2023-06-29 10:50 UTC) after 第8話 PART 6, before PART 7 (12:00); 104期 OPENING after
  104期 第1話 PART 18; Bloom Garden Party after 105期 第12話 PART 9. 103期10月度's 第1部 and 第2部, and the play-off and
  its exhibition, have a part between them (opened 11:10 / 11:00 UTC, mid-stream). 103期4月度 (2023-05-01 09:50 UTC)
  comes after 第7話 (May) PART 2: the final masterdata opens 第1話–第6話 at 2023-03-31 15:00 and May's first two
  parts at 2023-04-30 15:00 (00:00 JST, May 1), before that evening's live. That's the data as it is (all six April chapters
  share one open time, April 1 00:00 JST, so the final masterdata may not keep the first month's day-by-day schedule).
- **Left out.** 102期 Shades of Stars (102001: released 2025-07 to 2025-11, listed first by the game) and the two
  special chapters (opened 2026-04-30 and 06-01, after the last live) take no lives. With×MEETS (`liveType` 2, 300+, often
  weekly) aren't placed: nothing in the data ties one to a part. The six 2023 Fes×LIVEs before October and the three
  The monthly row and a chapter's part line have paging arrows over their edges for a mouse (`src/components/EdgeArrows.tsx`:
  only on a hover-capable fine pointer, only on a side with more to scroll, 44 px; the user, 2026-12-21: "need an arrow").
  Fes×ReC：LIVE streams aren't in the 3D viewer. Where a live has an archive upload on YouTube (`public/data/live_youtube.json`,
  links the user supplied on 2026-12-21: 103期4月度–9月度, June's and August's with the offset where the live starts in a
  longer stream) its card and stop in the menu, Up next and the script's foot open that video in a new tab ("YouTube" with
  an external mark); the three Fes×ReC：LIVE have none (the user, 2026-12-21: they have no archive to link): Up next passes
  them over, named as below, and the menu shows them locked, "Not in the 3D viewer".
- **In the menu** (`StorySelector`): a live is a tile of its own in the monthly carousel after the chapter it fell in
  (just its archive thumbnail, which has its date in a red frame, with a play, YouTube or lock mark in its corner; the
  user, 2026-12-27: no box with blank space around it), and a stop on that chapter's line
  between the parts (the thumbnail in the parts' row, a square play node, its date), each a link to
  `live.html?live=<id>` (or its YouTube upload). The front page's Story tab is the same component inline. The monthly
  row and a chapter's part line have paging arrows over their edges for a mouse (`src/components/EdgeArrows.tsx`: only
  on a hover-capable fine pointer, only on a side with more to scroll, 44 px; the user, 2026-12-21: "need an arrow").
- **Up next** (`src/components/UpNext.tsx`): in a part's last three lines (about the live viewer's last 20 s at the
  reader's pace), what follows in the timeline: the next part, the next chapter's first part, or the live streamed in
  between when the viewer has it (one it doesn't have is passed over, and the card says the next part comes "After 103期6月度Fes×LIVE
  (not in the 3D viewer)"). A part counts only if the reader's catalog has it (what the reader opens from; the index's
  `available` can disagree). When a live is next, the card also has a small "Or read on: ED" link to the part after it,
  so the reader can still step on. Its look is the MV player's card: the thumbnail
  (a part's 828 × 238 strip, a live's 16:9), "Up next", the title, an X that hides it for this part. Over the picture under
  its buttons everywhere, a phone included and in full screen (with the safe areas), as the MV player shows its next song
  (the user, 2026-12-20: "show over the viewer itself"). On a short stage outside full screen (a phone either way up:
  `(max-width: 639px), (max-height: 500px)`) the card is one compact row (a small thumbnail, "Up next · title", ↗ for
  YouTube, the X; about 36 px instead of 75), under the buttons' tap areas and the loading pill. A part that ends with a
  closing (its last line's `postEvents`: the nine novel parts, 102-ep501-part1..8 and 105-ep5-part7, and no dialogue part
  on 2026-12-29) offers it only once the closing has run ("Novel mode" above; the sum of its waits, 1–3.2 s, when its
  picture is black: 102-ep501-part1's has no `ノベルテキスト削除`, so its page stays until `ノベル終了` at 2 s), not in its last three lines: a novel
  page starts at the picture's top left too, and those parts' last pages are 1–4 lines, so the card covered the story's
  last lines (105-ep5-part7's 色づいて見えたんだ。 entirely, on a laptop and a phone; the user's pick, 2026-12-29). Its date, the "after …
  (not in the 3D viewer)" note and "Or read on" are at the script's foot, which has the next part beside the live (the
  user, 2026-12-21). A part opens in place (as the chapter menu opens one: a part left mid-way at its saved line); a live
  opens the viewer. The script's foot follows the same timeline: "Next Part →", with "Fes×LIVE →" beside it when a live
  comes first (the catalog's next part where the timeline has none). Its files load with the part and, after a failure,
  again with the next part or near the end.
- **Cleista** (checked 2026-12-20 in headless Chrome; screenshots in `.inspect-tmp/story-timeline/cleista/`): no card
  before the end. Next past the last line plays the episode's ending (fade to black, the game's exit effects), then goes
  back to the episode list with the next episode highlighted and scrolled to (`#/event-story/<id>/episode-list?highlight=<id>`),
  or, with its "Automatically load the next episode" setting on, straight into the next one (auto mode kept)
  (`reader/exit-effects.js`, `reader/episode-nav.js`: next episode within the same story only, nothing across events).
  Its episode list is a column of cards (EPISODE n, title, cast icons, a thumbnail, a chevron), and an event's
  "After Show" live is a ticket-shaped banner after the last episode: the precedent for a live among the parts. Taken:
  the live in the list after the episode it followed, the thumbnail on what comes next, and (2026-12-20) the
  auto-continue setting as Read on, below. Not taken: leaving the part for the list on its own.
  Cleista's setting is `pjsk-read-all` in localStorage, on only when it's "1", so off by default (`reader/state.js`), with
  the hint "Automatically load the next episode."; at an event's last episode there's no next (`episode-nav.js` steps
  within the event's episodes), so it goes back to the episode list, where the After Show live is: it never opens a live
  on its own.
- **Read on** (2026-12-20, the user asked for Cleista's auto-continue): a checkbox "Read on to the next part" in the
  reading settings panel (the sliders button), off by default as Cleista's, remembered in the browser
  (`localStorage["hasu-reader.read-on"]`; the reader's other settings last the visit). When it's on, Next on a part's last
  line (the button is enabled there then), a tap or key past it, or Auto mode after its usual pause opens the next part of
  the timeline in place, the next chapter's first part after a chapter's last, through the same path as the chapter menu
  (its opening plays; Auto comes back on in it if it was on, as Cleista keeps auto mode). It doesn't move on when:
  - a Fes×LIVE comes next: the reader stops at the end and Up next offers the live and "Or read on" (Cleista never opens
    its After Show live by itself, above);
  - Up next was hidden with its X for this part (the X says "not onward from here");
  - it has already moved on from this part (`continuedFromRef`), or another part is loading (the part on screen isn't
    the active one): a quick second tap or Auto's next tick can't skip a part. A part read again to its end reads on
    again.
- **Back to the story from a live** (2026-12-20): the live viewer's Up next (its last 20 s, `src/live/LiveViewer.tsx`)
  also offers the story part that came right after the live, when the live is in the timeline (`partAfterLive` in
  `src/storyTimeline.ts`, over `story_lives.json` and `story_index.json`): the part's 828 × 238 thumbnail, "Up next", the
  term, month and part label and the chapter's title, linking to `?story=<slug>` (`&resume=1` for a part left mid-way).
  It shows only when the next thing in the timeline is a part: 103期10月度 第1部 points at ED1 (opened between the two
  parts) under the viewer's own "Up next 第2部"; 第2部 at ED2; AUTUMN LINKED CARNIVAL 第1部 nothing new (第2部 comes
  first). A part the index doesn't list as compiled is passed over (the viewer has no reader catalog). With×MEETS,
  Fes×ReC：LIVE and 102期 get nothing: they aren't in the timeline.

## Bookmarks and reading progress (`src/readerLibrary.ts`)

Line bookmarks (with a note) and the last line read in each part live in the browser only:
`localStorage["hasu-reader.library.v1"]` (`{ v: 1, bookmarks, progress }`), with JSON export /
import in the Bookmarks panel (`src/components/BookmarksPanel.tsx`). Import merges, newer
`updatedAt` wins. The bare site address is the front page (`src/Home.tsx`). Its Continue reading card
(`?resume=1`) opens the reader on the part left mid-way, at its saved line; its Story card (`?menu=1`) does the
same with the chapter menu over it. The chapter menu (and, since 2026-12-20, the Story tab's copy of it and Up next)
also opens a part left mid-way at its saved line (the Story tab's links say `?story=<slug>&resume=1`, which the reader
resolves from the saved progress like Continue reading, not a raw `&line=`). Lines are stored by
`lineNumber` **and** `textJp`, because a scenario rebuild can renumber lines: `resolveLine` looks for
the stored Japanese text nearest the stored number. Cleista has no equivalent; its only "bookmark"
is the URL (`?line=N`), and its favorites are per-story and need an account (`/api/favorites`).

## Inspecting the reference reader (Cleista, `pjsk.cleista.cc`)

Cleista (`https://pjsk.cleista.cc`) is the reference web story reader for UI/UX behaviour (stage
loading gates, fullscreen layout, pause-on-hide/scroll, line-list scrolling, controls).

### Local mirror & safe inspection rules

- **Local mirror in `/tmp/cleista/`** (`/tmp` is wiped on reboot; it was gone on 2026-12-12, so
  re-mirror the few files you need with the `curl` below):
  - `/tmp/cleista/src/`: ~900 unbundled ES modules mirroring `https://pjsk.cleista.cc/v/<hash>/js/…`.
  - `/tmp/cleista/index.html`: entry HTML with the `#stage*` DOM skeleton and `<link rel="stylesheet">` URLs.
  - `/tmp/cleista/css/`: stylesheets (`reader-layout.css`, `reader-stage-hud.css`, `reader-controls.css`, `base.css`).
- **How to examine Cleista without hanging**:
  1. **Use the local copy in `/tmp/cleista/` first; never crawl or download in a loop.**
  2. **If a missing file must be fetched from `pjsk.cleista.cc`**, run a single `curl` with a
     browser User-Agent and a hard timeout:
     `curl -s --max-time 20 -A "Mozilla/5.0 Chrome/158" <url>`
     (Python's default `urllib` User-Agent gets an HTTP 403 from Cloudflare, and unbounded network
     fetches can hang background agents).
  3. **Grep first, then read targeted line ranges.** `reader/index.js` is ~3,900 lines; find the
     function or event listener with `grep -rn` across `/tmp/cleista/src/reader/` and read only the
     80–150 lines around the match.

### Cleista module map

| Area | Cleista files (`/tmp/cleista/src/` & `css/`) | Key symbols & behaviour |
| --- | --- | --- |
| Stage DOM skeleton | `reader/stage-template.js`, `index.html` | `.reader-stage` (`container-type: size; container-name: reader-stage`), `#stageFullcolor` (initial black cover, 1.0 s opacity fade), `#stageLoader` (centered spinner), `#stageJpLoading` (top-center loading pill; ours sits in the button row's gap on a stage 720 px or wider, shrinking to fit, and under the row on a narrower one, since 2026-12-25: centred over the buttons it covered them), `#stagePrev` / `#stageNext` (`.stage-nav-btn`, fullscreen-only), `#stageSettingsPanel` (on-stage settings popover), `#dialogueOverlay` |
| Initial load & per-line asset gate | `reader/step-assets.js`, `reader/crash-guard.js`, `reader/index.js` | `warmStepAssets()` holds `runBeat()` (voice, typewriter, timed events) until stage assets settle (`FIRST_PAINT_WARM_TIMEOUT_MS = 15000`, `WARM_GATE_TIMEOUT_MS = 5000`). `#stageJpLoading` uses an 80 ms show grace timer and 200 ms hide debounce. While `storyLoading`, transport controls and keyboard/stage advance are blocked (`syncLineChrome()`), and `#dialogueOverlay` is hidden before first paint or while seeking to an unready line. |
| Script list & transport chrome | `reader/line-chrome.js` | `syncLineChrome()` sets `prevBtn.disabled` / `nextBtn.disabled` / `stagePrev.disabled` / `stageNext.disabled` from `storyLoading` + line index bounds, and scrolls `.line-list` minimally so the active `.line-item` stays in view without scrolling `window`. |
| Fullscreen & subtitle scaling | `reader/dialogue-layout.js`, `reader/index.js`, `css/reader-stage-hud.css`, `css/reader-layout.css` | Fullscreens `.reader-stage` via `requestFullscreen()` / `webkitRequestFullscreen()`, falling back to `.is-fake-fullscreen` (`position: fixed; inset: 0; width: 100vw; height: 100dvh; z-index: 1000`). Subtitles stay anchored at the bottom (`inset: auto 0 0 0; padding: 2.5rem 7% 5%`) with no max-width cap (`width: 100%; max-width: none; grid-template-columns: 1fr 1fr; gap: 4.2cqmin`) and scale proportionally via `cqmin` (`font-size: clamp(..., 3cqmin, 42px)`). |
| Phone layout (seen in Chrome on an Android emulator, 2026-12-13) | (live site) | Over the stage only back, play, settings and full screen; under it one row: ‹, a large ›, Auto, Voice and the settings sliders (which open inline under the progress bar). Subtitles stay small (about 12 px) at the stage's bottom left, speaker name over a short underline, English then Japanese, only as tall as the line. Portrait full screen letterboxes the 16:9 picture and puts larger subtitles in the band under it, with ‹ › on the picture's edges. Ours copies this (`src/index.css` `@container reader-stage (max-height: 320px)` / `(max-aspect-ratio: 1 / 1)`, the letterbox wrapper round `StageCanvas` in `App.tsx`). Outside full screen Cleista's portrait stage is a 4:3 box (`reader.css`: `height: calc((100vw - 36px) * 3 / 4)` under 720 px) that its picture fills, the background cropped at the sides, with the subtitles over its lower part and no bars (re-checked 2026-12-17, #194). Ours keeps the game's 16:9 stage there, the subtitles over the picture: from 2026-12-14 to 2026-12-17 it was a 4:3 box with our 16:9 picture at its top and the subtitles in the band under it, which read as a black bar (#194). A line too tall for the room under the buttons shrinks to 85% (each scale measured: the text re-wraps), then drops its furigana and shrinks as far as it needs (`App.tsx` `subFit`); the languages picked always stay (a long English line used to drop the Japanese one). Measured 2026-12-17 over 103 Ep1 Pt1 and 105 Ep6 Pt1: the smallest line scale was 86% at 390 px, 76% at 360 px, 62% at 320 px. The speaker names are blocks there, not in a line box of the page's 16 px text, which had made each name 27 px tall round 10 px of text. Mute (the stage's button from `sm` up, the stage settings' on phones, and M) mutes everything; the header's volume slider keeps its level. Our phone row is six since #195 (back, cast, bookmark, play, settings, full screen; `docs/ui.md`); since 2026-12-27 the ones on the right fold behind a menu button, as Project SEKAI's story menu (`docs/ui.md`). The stage's cog opens Cleista's on-stage settings popover in and out of full screen (`#stageSettingsPanel`; its languages and translation rows only in full screen, as Cleista's `stage-settings-fs-only` rows: outside it they're in the inline panel); the sliders under the progress bar open the inline panel. |
| Pause when hidden / scrolled away | `reader/index.js`, `live2d.js`, `global-audio.js`, `reader/effect-clock.js`, `reader/auto-advance.js`, `reader/auto-resume.js`, `reader/freeze-probe.js` | `visibilitychange` (gated by `pauseWhenHidden`), overlay open state, and an `IntersectionObserver` (`threshold: [0, 0.05, 0.25]`) on the stage container pause audio, stop the 3D/Live2D `requestAnimationFrame` loop, freeze the virtual effect clock, pause CSS/WAAPI fade animations and mid-line timers, and discard the paused delta on wake so animations resume without a `dt` catch-up jump. |
| UI strings | `i18n/catalog/en.js` (and other locales) | `stageLoadingStory` (`"Loading {0}…"`), `stageLoadingLineAsset` (`"Loading line {0}/{1} · {2}…"`), button tooltips and aria labels. |

## Known gaps

The build prints referenced assets that aren't in the store. Currently unavailable or wrong:
- all 475 `3d_costume_*` prefabs (the 356 the story scripts use and the rest) are exported with
  `scripts/export_costume.py` and in the bucket, and every material uses a shader the reader
  converts, except one: Tsukasa's `3d_costume_2007900801` has a third Eye submesh (12 triangles)
  with `Universal Render Pipeline/Lit`'s `Default_Material`. The reader hides meshes with unknown
  shaders (`prepareGameCostume`), so it isn't drawn; what the game draws there is unverified.
  `scripts/audit_costumes.py` (`--props` for the props too) reads every prefab for renderers the exporters can't take as they are
  (empty or missing material slots, unconverted shaders, another character's materials, bones outside the
  prefab, face parts off the face rig). On 2026-12-10 the only visible ones, of 475 costumes and 1,125 props,
  were that Eye submesh and Tsuzuri's `3005102203` template face meshes under her body's head (every bone
  null, two with every slot empty). Both exporters leave renderers with no bones or no materials out;
  exported, those floated by her head, the empty ones in three's default material (a black blob in 103
  Episode 8 Part 7).
- cloth: 1 of the 356 story costumes has no `live/cloth/` file (Tsukasa's `2007900801`), so her hair and
  skirt hang still. Sachi's six and Hiromi's one were exported on 2026-12-19 when they became live cast picks
  (Sachi's UTJ springs, Hiromi's MagicaCloth). `export_live_cloth.py --ids` can export them (it needs Unity for
  the MagicaCloth ones; see "Costume cloth" in `docs/live-viewer.md`).
- Sachi's mini icon (`charamini_icon_face_sd_1011_01`): the game has none (`icon_face_sd_*`
  exists only for 1021–1052), so it needs a reader fallback
- props and backgrounds are exported from the raw data (`export_costume.py <ppadvId> --out
  public/assets/3d/ppadv`, which also generates Unity's built-in Quad for picture boards;
  `scripts/export_backgrounds.py`). The last 10 props from hamproductions' files
  (`ppadv002/004/014/026/027/028/061/101/141/201`: main GLB + extra GLBs + texture map, no Unity
  material data) were re-exported on 2026-12-15, and the build no longer reads their index for props.
  Without material data they were drawn double-sided with guessed textures: a wall of Kaho's room hid
  her (103 Episode 1 Part 4 line 97) and the club room's whiteboard was pink (103 Episode 1 Part 5).
  Their old extra GLBs and textures are still in the bucket, unreferenced. Not exportable as meshes:
  particle-only props (rain, confetti, cherry blossoms) and parts on Unity's other built-in
  meshes (e.g. drink straws on the Cylinder). A background exported without its
  `data_cache/background_sizes.json` entry is drawn at the standard 19.4 x 11.0 m (the build
  warns); re-run `export_backgrounds.py` for it
