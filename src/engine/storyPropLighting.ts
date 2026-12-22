import * as THREE from "three";
import { toonGlobals } from "./gameToonMaterial";
import type { StoryPropLighting } from "../live/stageLighting";

/**
 * The story scene's (level9) RenderSettings ambient probe, m_AmbientProbe (Skybox ambient at intensity 1): a
 * SphericalHarmonicsL2, 9 coefficients per channel (scripts/export_story_reflection.py prints it).
 */
export const STORY_AMBIENT_PROBE = [
  0.11336, 0.006004, -0.009842, 0.0000016, 0.0000006, -0.001514, 0.011977, -0.0000051, 0.016729,
  0.118218, 0.036989, -0.017446, 0.0000026, 0.0000012, -0.00327, 0.014232, -0.0000069, 0.018795,
  0.104856, 0.063683, -0.024111, 0.000004, 0.000002, -0.00674, 0.012021, -0.0000035, 0.01286,
];

/**
 * What the story scene (level9) gives the sets' URP Lit materials (RS_LightBake_Ref; propLightbakeMaterial): its
 * ambient probe and generated skybox reflection (m_GeneratedSkyboxReflection, no probes in the scene: 128² ETC2
 * faces, double-LDR so × 2, m_ReflectionIntensity 1; scripts/export_story_reflection.py), and the story light
 * (toonGlobals, which setToonLighting keeps current; its culling mask has every layer). Without the reflection's
 * faces the sets reflect black; a failed load is tried again with the next set. Mips are filtered from the faces,
 * as the venues' probes. Shared by the story reader (StageCanvas) and the character viewer's story sets (room.ts).
 */
let storyPropLighting: Promise<StoryPropLighting> | null = null;
export function loadStoryPropLighting(): Promise<StoryPropLighting> {
  storyPropLighting ??= new THREE.CubeTextureLoader()
    .loadAsync([0, 1, 2, 3, 4, 5].map((i) => `/assets/story/scene/skybox_reflection_${i}.png`))
    .then((cube) => {
      cube.colorSpace = THREE.NoColorSpace; // gamma-space project: sampled as stored
      return cube as THREE.Texture;
    })
    .catch(() => {
      storyPropLighting = null;
      return null;
    })
    .then((cube) => ({
      reflection: { name: "skybox", intensity: 2 * 1, cube, flip: 1, users: new Set<THREE.ShaderMaterial>() },
      lightDir: toonGlobals._MainLightPosition,
      lightColor: toonGlobals._MainLightColor,
      ambientProbe: STORY_AMBIENT_PROBE,
    }));
  return storyPropLighting;
}
