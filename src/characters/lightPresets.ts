import * as THREE from "three";
import { setToonLighting } from "../engine/gameToonMaterial";
import { STORY_AMBIENT_PROBE } from "../engine/storyPropLighting";
import { LIVE_LIGHTING } from "../live/memberToon";

/**
 * The character viewer's lights (View → Light): the members unshaded, as the viewer has drawn them since 2026-12-18
 * (the user's pick, the default), or lit the way the game lights them, through the toon shader's own shadow steps
 * and the light the game gives it. Nothing here is a look of ours: each preset is a light the game uses.
 *
 * The viewer's world is the live viewer's (useLiveLighting: Unity's world mirrored in x), where she faces Unity's +z
 * and the front camera looks back along -z, as the concert's audience does. The story's camera looks along +z at
 * characters facing it (`StoryScene.directionalLight` at (0, 0, 0) shines "the way the story camera looks", from the
 * camera's side: docs/story-reader.md, "Materials"), so a story light's rotation turns by 180° about y to light her
 * from the same side here (`storyLight`).
 *
 * - **Unshaded**: the shadow steps below what the light reaches (shading "none"), under ChLight.
 * - **Story**: the story scene's light (level9, `StoryScene.directionalLight`): white, intensity 1, rotation (0, 0, 0),
 *   the default and the scripts' most common `[ライト回転]` (850 of the 2131 in the compiled scenarios, read
 *   2026-12-21), with the story scene's ambient probe (StageCanvas's STORY_LIGHTING).
 * - **Side light**: `[ライト回転]` to (0, 90, 0), the commonest side light in the scripts (41; (0, 270, 0) 35).
 * - **Backlit**: `[ライト回転]` to (0, 180, 0), the scripts' second most common rotation (229).
 * - **Concert**: a venue's `ChLight` (directional, white, intensity 1, world rotation (45, 180, 0): from the audience
 *   side, 45° up; no ambient: LIVE_LIGHTING in memberToon.ts), with the faces as every concert timeline in the dump
 *   sets them (ShadowFather_Face: the face's own shadow step off; `concertFaceShadow`), the toon shading everywhere
 *   else.
 * - **Room**: a With×MEETS room's light on its members: the same ChLight (the live viewer lights members in a room so,
 *   docs/live-viewer.md "Rooms"), and the toon shading everywhere, faces included: a room has no timelines, so no
 *   ShadowFather_Face track takes the face's step away (memberToon.ts, concertFaceShadow: "Not for With×MEETS rooms").
 *
 * The light is global to the toon shaders (toonGlobals), so the story sets around her (room.ts, lit through
 * storyPropLighting by the same light) follow it, as they follow `[ライト回転]` in the story reader.
 */
export type LightId = "unshaded" | "story" | "side" | "back" | "concert" | "room";

interface LightPreset {
  id: LightId;
  label: string;
  /** The light in the viewer's (live) world: Unity euler degrees, colour, the ambient's constant term. */
  light: { lightEulerUnity: [number, number, number]; color: [number, number, number]; ambientSH: [number, number, number] };
  /** How the members' toon materials draw their shadow steps. */
  shading: "none" | "game" | "concert";
}

/** The story scene's ambient for the toon shader: the probe's L0 - L2(m=0) per channel (StageCanvas's STORY_LIGHTING). */
const STORY_AMBIENT = [0, 1, 2].map((c) => STORY_AMBIENT_PROBE[c * 9] - STORY_AMBIENT_PROBE[c * 9 + 6]) as [number, number, number];

/** A story `[ライト回転]` (Unity euler degrees, the story's world) as the same light on her here. */
function storyLight(euler: [number, number, number]): LightPreset["light"] {
  return { lightEulerUnity: [euler[0], euler[1] + 180, euler[2]], color: [1, 1, 1], ambientSH: STORY_AMBIENT };
}

export const LIGHTS: LightPreset[] = [
  { id: "unshaded", label: "Unshaded", light: LIVE_LIGHTING, shading: "none" },
  { id: "story", label: "Story", light: storyLight([0, 0, 0]), shading: "game" },
  { id: "side", label: "Side light", light: storyLight([0, 90, 0]), shading: "game" },
  { id: "back", label: "Backlit", light: storyLight([0, 180, 0]), shading: "game" },
  { id: "concert", label: "Concert", light: LIVE_LIGHTING, shading: "concert" },
  { id: "room", label: "Room", light: LIVE_LIGHTING, shading: "game" },
];

export const DEFAULT_LIGHT: LightId = "unshaded";

export function lightPreset(id: string | null | undefined): LightPreset {
  return LIGHTS.find((l) => l.id === id) ?? LIGHTS[0];
}

/** Puts the preset's light on the toon shaders (all of the page's materials share it). */
export function applyLight(id: LightId) {
  setToonLighting(lightPreset(id).light);
}

/** A toon material's own shadow-step values, kept the first time a preset touches it. */
interface Steps {
  s1: number;
  f1: number | null;
  s2: number | null;
  f2: number | null;
}

/**
 * Draws a member's materials for a preset: the shadow steps off ("none", `unshaded`'s values: both steps −1, their
 * ShadowFathers 0), as the material has them ("game"), or as the material has them but the face's own step off
 * ("concert": `_1stShadowStep` −1 and both ShadowFathers 0 on Face slots, as concertFaceShadow). `faces` are the
 * model's Face-slot materials (CharacterMeshCategory 0).
 */
export function shadeMaterials(root: THREE.Object3D, shading: LightPreset["shading"], faces: ReadonlySet<THREE.Material>) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const u = (m as THREE.ShaderMaterial).uniforms;
      if (!u?._1stShadowStep) continue;
      const kept: Steps = (m.userData.shadowSteps ??= {
        s1: u._1stShadowStep.value,
        f1: u._1stShadowFather?.value ?? null,
        s2: u._2ndShadowStep?.value ?? null,
        f2: u._2ndShadowFather?.value ?? null,
      });
      const off = shading === "none";
      const faceOff = shading === "concert" && faces.has(m);
      u._1stShadowStep.value = off || faceOff ? -1 : kept.s1;
      if (u._1stShadowFather && kept.f1 !== null) u._1stShadowFather.value = off || faceOff ? 0 : kept.f1;
      if (u._2ndShadowStep && kept.s2 !== null) u._2ndShadowStep.value = off ? -1 : kept.s2;
      if (u._2ndShadowFather && kept.f2 !== null) u._2ndShadowFather.value = off || faceOff ? 0 : kept.f2;
    }
  });
}
