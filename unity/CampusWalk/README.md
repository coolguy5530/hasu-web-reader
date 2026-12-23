# Campus walk in Unity (M12)

The campus walk (`docs/campus.md`, `docs/campus-roadmap.md` M12) as a Unity 2022.3.62f2 project. It loads the game's
own iOS asset bundles at run time from the local dump: no game data is in this folder or in git.

## Setting up

1. Unity **2022.3.62f2** (the version that loads the game's bundles; `.inspect-tmp/unity-2022.3.62f2/` has one).
2. **MagicaCloth 2** (Asset Store, paid; the game's cloth): import your own copy so it lands in `Assets/MagicaCloth2/`
   (git-ignored, never commit it). Without it the costumes load with their cloth as missing scripts.
3. From the repo root, with the main checkout's dump (`data-inspect/ios-full`) and bundle index (`.inspect-tmp/ios_index.jsonl`):
   - `uv run unity/CampusWalk/tools/make_manifest.py`: which bundles to load → `campus_manifest.json`
   - `uv run --with numpy --with brotli python -I unity/CampusWalk/tools/make_collision.py`: the campus's collision
     mesh from our stage 38 export → `Local/campus_collision.bin` (the game's own meshes are unreadable to scripts)
4. Open `unity/CampusWalk` in Unity, open `Assets/Campus/Campus.unity` (or menu **Campus ▸ Make the scene**), press Play.

**Controls**: WASD or the arrow keys (keys run, Shift walks), drag with a mouse button to turn the view, the wheel zooms.

## What's in it (2026-12-22)

- Stage 38 as the game ships it (its own shaders, including `Shader Graphs/RS_SkyDomeRepeat_MultiTex` on `Sky_Moon/sky`), on a collision mesh made from our export, two-sided.
- Kaho (`playerCostume` on the Campus object) walking and running on one stride each of the story's walk-out and
  run-out motions, looped (`CampusMember`): the clips bake their travel into the body, so each stride's hips travel is
  sampled once, taken back out every frame and used as her speed (0.70 m/s walking, 1.53 m/s running on Kaho), the
  hips within 0.06–0.11 m of her; the game's MagicaCloth on her uniform; a CharacterController (0.3 m steps) and a
  follow camera.
- The Buds' other members standing in their uniforms and standing motions at the browser's spots
  (`public/data/campus/npcs.json`), each on the nearest open floor.

Not yet: faces and blink, the helper bones and face bones (the game's scripts, missing here: to port from the
browser), talking, the minimap, building members near you only, the show's lighting (its timeline's own tracks don't
load).

## Renderer settings (matching the game's URP)

Decoded from the 5.1.0 APK's `assets/bin/Data/data.unity3d`:

- **Game's default URP asset** (`UniversalRP-HighQuality`, `globalgamemanagers.assets` pid 8463, used by `GraphicsSettings`
  and `QualitySettings` Ultra) with `ForwardRenderer` (pid 8461) and `UniversalRenderPipelineGlobalSettings` (pid 8464):
  HDR on (`m_SupportsHDR: 1`), MSAA 2×, `m_ShEvalMode: Auto` (which resolves to `PerVertex` / `EVALUATE_SH_VERTEX` on
  iOS), main light per-pixel with 2048 shadows (2 cascades, distance 50 m, split 0.25, border 0.1, soft shadows on,
  `m_ConservativeEnclosingSphere: 0`), additional lights per-pixel (limit 4) with 512 shadows (tiers 128/256/512), light
  cookies on, mixed lighting on, SRP batcher on, light layers off, depth/opaque textures off; `ForwardRenderer` uses
  Forward rendering, no depth priming, `m_CopyDepthMode: AfterOpaques` (0), and a custom `RenderObjects` pass for
  `Outline` / `UniversalForward` / `SRPDefaultUnlit`. Global settings define 8 rendering layers (`Light Layer default`,
  `Light Layer 1`–`7`, `m_ValidRenderingLayers: 255`) with debug/unused/LOD-crossfade/screen-coord-override stripping on.
- **Game's Fes×LIVE URP asset** (`InspixLiveURPAsset`, `resources.assets` pid 100552) with `FesLiveURPData` (pid 100551):
  keeps HDR on, MSAA 2×, `m_ShEvalMode: Auto`, main light shadows on, light cookies on, `m_ConservativeEnclosingSphere: 0`,
  `m_CopyDepthMode: AfterOpaques`, and enables `m_RequireDepthTexture: 1` and `m_RequireOpaqueTexture: 1` (with 3 shadow
  cascades at 20 m, soft/additional-light shadows off, per-vertex additional lights limit 2, and Fes×LIVE stencil /
  low-res beam & decal features).
- **Compiled variants in the iOS bundles**: every Lit and character shader on stage 38 and the uniforms
  (`Universal Render Pipeline/Lit`, `Shader Graphs/RS_LightBake_Ref`, `RS_LightBake_Ref_NmlUV1`,
  `MELPOT/Toon/UberToonShader`, `Character/ToonShader_CharacterEye`, `ToonShader_CharacterHighlight`) ships variants for
  `UniversalRP-HighQuality`'s lighting/shadow keywords (`_MAIN_LIGHT_SHADOWS` / `_MAIN_LIGHT_SHADOWS_CASCADE`,
  `_ADDITIONAL_LIGHTS`, `_ADDITIONAL_LIGHT_SHADOWS`, `_SHADOWS_SOFT`, `_LIGHT_COOKIES`, `EVALUATE_SH_VERTEX`).
  `Shader Graphs/RS_SkyDomeRepeat_MultiTex` (`Sky_Moon/sky`, material `Sc_bg036_sky`) is an Unlit Shader Graph whose
  only compiled pass-0 variant in the material bundle has empty keyword list `[]` (`3d_stage_38_svc` also includes
  `_SAMPLE_GI`); it previously fell back to `Hidden/Shader Graph/FallbackError` when an uncached Metal compile hit
  `monolithic_metal.pcm: Operation not permitted` inside a sandboxed run.
- **What this project sets** (`Assets/ProbeURP.asset`, `Assets/ProbeRenderer.asset`,
  `Assets/UniversalRenderPipelineGlobalSettings.asset`): matches `UniversalRP-HighQuality` plus `InspixLiveURPAsset`'s
  depth/opaque textures (`m_RequireDepthTexture: 1`, `m_RequireOpaqueTexture: 1`), `m_SupportsHDR: 1`,
  `m_AdditionalLightShadowsSupported: 1` (512; 128/256/512), `m_SoftShadowsSupported: 1`, `m_ShadowCascadeCount: 2`
  (border 0.1), `m_ConservativeEnclosingSphere: 0`, `m_CopyDepthMode: 0` (`AfterOpaques`), 8 rendering layer names, and
  explicit `m_ShEvalMode: 1` (`PerVertex`) because `Auto` resolves to per-pixel SH on macOS desktop instead of iOS's
  `EVALUATE_SH_VERTEX`. `CampusBootstrap`'s `StandInSky` swap was removed: `Sky_Moon/sky` renders with the game's
  `RS_SkyDomeRepeat_MultiTex` (`_RepeatTex1 = (4, 1, 1, 1)` tiling, 0 `FallbackError` / `MarkVariantAsUnsupported` hits
  in `CampusWalkTest`).

## Checking it

`Assets/Campus/Tests/CampusWalkTest.cs` drives her with a scripted stick and writes pictures to `out/`. Run Unity
through `tools/run_unity.mjs`: it waits for the Mac's heavy lock (`scripts/heavy_lock.mjs`: one heavy job at a time,
Unity or headless Chrome, across every session and agent), then runs this project in batch mode:

    node unity/CampusWalk/tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
      -testResults unity/CampusWalk/out/results.xml -logFile unity/CampusWalk/out/unity.log

A Unity project opens in one process at a time: working in another worktree, give it its own copy (its `Library/`
can be copied from here with `rsync -a` to skip the first import, and `Assets/MagicaCloth2/` copied too).

It prints `CAMPUS` lines: how far she went, the gaits' speeds, how far her hips get ahead of her, where the hedge
stopped her. Renders from a Claude session need the Metal shader cache warmed once (memory `unity-oracle`).
