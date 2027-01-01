import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { setToonLighting, toonGlobals } from "../engine/gameToonMaterial";
import { LIGHT_GLOBALS } from "../live/memberToon";
import type { LiveVenue } from "../live/liveVenue";
import { CampusBlossom } from "./blossom";
import type { Occluders } from "./occluders";
import { Hides } from "./hides";
import { RECEIVE, receiveInLightbake } from "./referenceShade";
import type { Ground } from "./ground";
import {
  DAY_GLSL, DAY_INTENSITY, LIGHTS, RECOLOR, dayColour, percentile90, recolorOf, relit, shade, sunLight,
  type Dressing, type Mood,
} from "./daylightLook";

/**
 * The campus by day and through the year (the port's item 29; the Unity walk's `CampusDaylight`;
 * docs/data-not-from-the-dump.md, "The campus by day" and "The months on the campus"). Stage 38 is the game's December
 * night (学校前2512) and the game has no other campus outdoors, so the day is stage 38 relit with its own shaders: the
 * light follows the school day's clock (schedule.ts: Morning, Lunch and After school are 蓮を散歩's morning, day and
 * dusk, daylightLook.ts; Night is the game's own, untouched), and the month (season.ts) dresses it: December and
 * February keep the game's snow; the other months take it away and green the trees and lawns. A show on the campus plays
 * on the game's own night (`look` while one plays).
 *
 * The lightbake shader (stageLighting.ts) is unlit: base × _BaseColor × _BaseColor_intensity × the baked map, whose
 * night lamps are its light. By day the venue's lighting tracks (The Buds' house lights, which set the same colours) are
 * held (LiveVenue.lightingPaused), and each relit renderer's own copy of its material gets its baked map evened out (its
 * shading kept, its lamps' pools flattened), its colour tinted by the hour's light and its texture recoloured, both in
 * the shader (DAY_GLSL), so no texture is copied; what the night alone has (the lamps' glow, the moon and its starry
 * dome, the drifting clouds, the pale-light motes) is hidden, and the members are lit by the sun.
 *
 * Sorted as the Unity walk's `Find` sorts the scene's renderers, by name and material (the venue's GLB keeps both;
 * GLTFLoader's node names drop dots, so the Unity names are compared sanitized the same way).
 */

/** What the day hides, changes or recolours on stage 38, by scene path (from its root's children) and material. */
interface Sorted {
  relit: THREE.Mesh[];
  snow: THREE.Mesh[];
  glow: THREE.Mesh[];
  nightSky: THREE.Mesh[];
}

const name = (s: string) => THREE.PropertyBinding.sanitizeNodeName(s);
const CAMPUS_ROOT = name("Sc_bg038_Gakuen_all_00");
const MOON_ROOT = name("Sky_Moon");

/** The material a venue mesh draws with (its Unity name; a multi-material mesh: none of stage 38's relit ones). */
const materialOf = (m: THREE.Mesh): THREE.Material | null => (Array.isArray(m.material) ? null : m.material);

/**
 * A venue mesh's scene path, its names from the stage's root's children down: a static-batched renderer's from its
 * export (`extras.renderer`, Unity's names), the others' from the nodes (sanitized names).
 */
export function scenePath(mesh: THREE.Object3D, root: THREE.Object3D): string[] {
  const out: string[] = [];
  for (let o: THREE.Object3D | null = mesh; o && o !== root; o = o.parent) {
    // (a multi-primitive node's meshes sit under it)
    const renderer = o.userData.renderer as string | undefined;
    if (renderer) return renderer.split("/").map(name);
    out.unshift(o.name);
  }
  // (the GLB's scene and its one root node, the stage's id, aren't in Unity's paths)
  return out.slice(1);
}

/** Sorted as `CampusDaylight.Find`. Exported for the test. */
export function sortCampus(meshes: readonly THREE.Mesh[], root: THREE.Object3D): Sorted {
  const out: Sorted = { relit: [], snow: [], glow: [], nightSky: [] };
  for (const mesh of meshes) {
    const m = materialOf(mesh);
    if (!m || !m.visible) continue; // (left out of the venue: an unported or additive shader)
    const path = scenePath(mesh, root);
    const leaf = path[path.length - 1] ?? "";
    const material = m.name;
    if (path.includes(MOON_ROOT)) out.nightSky.push(mesh);
    else if (!path.includes(CAMPUS_ROOT)) continue;
    else if (material === "Sc_bg038_moon") out.nightSky.push(mesh);
    else if (material.startsWith("Sc_bg038_gakuen_snow") || leaf === "Ground_main_Snow") out.snow.push(mesh);
    else if (material === "Sc_bg038_gakuen_light_bc" || leaf === "ground_light_plane") out.glow.push(mesh);
    else if (m.userData.lightbake || material === "Sc_bg038_gakuen_ground_outfield" || material === "Sc_bg038_gakuen_enkei") out.relit.push(mesh);
  }
  return out;
}

/** The venue's own particles the day hides: the drifting clouds and the pale-light motes; outside winter, the snowfall. */
const dayHidden = (path: string) => path.includes("FX_Cloud") || path.includes("pale_light");
const snowfall = (material: string) => material.toLowerCase().includes("snow");

/** Whether a venue mesh is kept out of the batches: the outfield's renderers, each coloured by its name by day. */
export const keepApartByDay = (mesh: THREE.Mesh): boolean => materialOf(mesh)?.name === "Sc_bg038_gakuen_ground_outfield";

/** A relit material's own colour and intensity the day changes, to give back. */
interface Saved {
  color: THREE.Vector4 | THREE.Color;
  intensity: number;
}

/** The day's uniforms on a relit material (`prepare`). */
interface DayUniforms {
  uDayEven: THREE.IUniform<number>;
  uDayRecolor: THREE.IUniform<number>;
}

/** Whether a relit lightbake material has a baked map of its own (`_Default_LightMap`; unassigned, the shader's white). */
const baked = (m: THREE.Material): boolean =>
  !!(m as THREE.ShaderMaterial).isShaderMaterial && (m.userData.unity?.textures ?? {})._Default_LightMap !== undefined;

/** The baked maps' 90th percentiles, by texture name, kept for the walk's next visit (they're the game's). */
const P90 = new Map<string, number>();

/** A box round all of the campus. */
const EVERYWHERE = new THREE.Box3(new THREE.Vector3(-Infinity, -Infinity, -Infinity), new THREE.Vector3(Infinity, Infinity, Infinity));

export class CampusDaylight {
  /** The look on show now; Night and Winter is the game's own (nothing changed). */
  look: { mood: Mood; dressing: Dressing } = { mood: "Night", dressing: "Winter" };
  private sorted: Sorted;
  /** The relit materials the look has touched (their day uniforms), and the colours it changed (by day). */
  private touched = new Set<THREE.Material>();
  private saved = new Map<THREE.Material, Saved>();
  /** What the look hides (hides.ts: the story ground may hide some of the same). */
  private hides = new Hides();
  /** The members' light as the night has it, while the day has changed it. */
  private light: THREE.Vector4[] | null = null;
  /** Each relit material's day uniforms (`prepare`; not on its userData, which a venue's per-renderer copies share). */
  private days = new WeakMap<THREE.Material, DayUniforms>();
  /** Each relit renderer's last name (the outfield's day colour goes by it). */
  private leaves = new Map<THREE.Mesh, string>();
  /** The day's sky (`loadSky`), and where the night's dome is (its bounds, measured once). */
  private dome: THREE.Mesh | null = null;
  private nightDome: THREE.Box3 | null = null;
  /** Spring's cherry trees and petals (`loadBlossom`), once planted. */
  private blossom: CampusBlossom | null = null;
  /** The story ground laid on the campus (storyGround.ts): whether its courtyard brings its own sky, its cherries' areas. */
  private ownSky = false;
  private theirCherries: THREE.Box3[] = [];
  /** Whether the reference's campus stands (referenceOutdoor.ts), whose own cherry trees stand in for ours everywhere. */
  private referenceStands = false;

  /**
   * Sort the venue's renderers (the model is in) and give the relit ones' materials the day's shader code (warm the venue
   * up again after, so their programs compile while the campus loads).
   */
  constructor(private renderer: THREE.WebGLRenderer, private venue: LiveVenue) {
    const root = venue.object!;
    this.sorted = sortCampus(venue.meshes, root);
    for (const mesh of this.sorted.relit) {
      const m = materialOf(mesh)!;
      this.prepare(m);
      this.leaves.set(mesh, scenePath(mesh, root).pop() ?? "");
      // (the baked maps' brightness read now, while the campus loads, not in the frame the day first comes)
      if (baked(m)) this.p90((m as THREE.ShaderMaterial).uniforms.uDlm.value as THREE.Texture);
    }
    const s = this.sorted;
    const sky = s.nightSky.find((m) => materialOf(m)?.name.startsWith("Sc_bg036_sky"));
    if (sky) {
      root.updateMatrixWorld(true);
      this.nightDome = new THREE.Box3().setFromObject(sky);
    }
    console.info(`[campus] daylight: ${s.relit.length} renderers to relight, ${s.snow.length} snow, ${s.glow.length} lamps' glow, ${s.nightSky.length} night sky`);
  }

  /**
   * The day's sky (`CampusDaylight.Dome`): the story's school yard set's dome (ppadv159_schoolyard, as Hana Sakeba's day
   * has it; scripts/make_campus_day.py copies it out of our export), where stage 38's night dome is and as large (its
   * bounds: the centre across, the bottom), its texture unlit × the hour's colour. Its own shader, Unity's built-in
   * Unlit/Texture, takes no colour: URP's Unlit, as the Unity walk draws it, is three's basic material.
   */
  async loadSky(loader: GLTFLoader, url: string) {
    const gltf = await loader.loadAsync(url);
    const src = gltf.scene.getObjectByProperty("isMesh", true) as THREE.Mesh | undefined;
    const map = (src?.material as THREE.MeshStandardMaterial | undefined)?.map ?? null;
    if (!src || !map || !this.venue.object) {
      if (!src || !map) console.warn("[campus] daylight: no sky dome in", url);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const mat = mesh.material as THREE.MeshStandardMaterial;
        mat.map?.dispose();
        mat.dispose();
      });
      return;
    }
    (src.material as THREE.Material).dispose();
    src.material = new THREE.MeshBasicMaterial({ name: "day sky (campus)", map, fog: false });
    src.name = "Day sky";
    src.removeFromParent();
    src.visible = false;
    const night = this.nightDome;
    if (night) {
      src.geometry.computeBoundingBox();
      const own = src.geometry.boundingBox!;
      const k = (night.max.x - night.min.x) / Math.max(own.max.x - own.min.x, 1e-3);
      src.scale.setScalar(k);
      src.position.set((night.min.x + night.max.x) / 2 - ((own.min.x + own.max.x) / 2) * k, night.min.y - own.min.y * k,
        (night.min.z + night.max.z) / 2 - ((own.min.z + own.max.z) / 2) * k);
    }
    this.venue.object.add(src); // (freed with the venue)
    this.dome = src;
    this.showSky();
  }

  /** Spring's cherry trees as they stand, for the story's cameras (null: none up). */
  get blossomOccluders(): Occluders | null {
    return this.blossom?.occluders ?? null;
  }

  /** Spring's cherry trees and their petals (blossom.ts), planted on the walk's ground, under the venue. */
  async loadBlossom(loader: GLTFLoader, ground: Ground, assetBase: string, invalidate: () => void) {
    const blossom = new CampusBlossom();
    try {
      await blossom.load(loader, ground, assetBase, invalidate);
    } catch (e) {
      blossom.dispose();
      throw e;
    }
    if (!this.venue.object) return blossom.dispose();
    this.venue.object.add(blossom.group);
    this.blossom = blossom;
    blossom.take(this.cherryAreas());
    blossom.shown = this.look.dressing === "Spring";
  }

  /**
   * The story ground as laid now (storyGround.ts), or none: whether its courtyard's own sky is up (the day's dome steps
   * aside), and where its own cherries stand (no trees of ours there).
   */
  storyGround(ownSky: boolean, cherries: THREE.Box3[]) {
    this.ownSky = ownSky;
    this.theirCherries = cherries;
    this.showSky();
    this.blossom?.take(this.cherryAreas());
  }

  /**
   * The reference's campus standing or stepped aside (referenceOutdoor.ts): while it stands, its own cherry trees (131, 29
   * of them where ours stand: blossomLook.ts takes its spots) stand in for ours, none of ours nor their petals left, as
   * where the story ground's own cherries stand.
   */
  referenceCampus(stands: boolean) {
    if (stands === this.referenceStands) return;
    this.referenceStands = stands;
    this.blossom?.take(this.cherryAreas());
  }

  /** Where ours step aside: everywhere while the reference's campus stands, else where the story ground's cherries stand. */
  private cherryAreas(): THREE.Box3[] {
    return this.referenceStands ? [EVERYWHERE] : this.theirCherries;
  }

  /** Each frame once the camera has moved: the petals (while the blossom shows). `t`: the walk's time (s). */
  frame(t: number, camera: THREE.Camera) {
    this.blossom?.frame(t, camera);
  }

  /** The dome by day, in the hour's colour: 蓮を散歩's middle band of the sky against noon's (`CampusDaylight.Tint`). */
  private showSky() {
    const dome = this.dome;
    if (!dome) return;
    const mood = this.look.mood;
    // (only where no story set laid on the campus brings its own day or evening sky)
    dome.visible = mood !== "Night" && !this.ownSky;
    if (mood === "Night" || !dome.visible) return;
    const mid = LIGHTS[mood].mid, noon = LIGHTS.Day.mid;
    (dome.material as THREE.MeshBasicMaterial).color.setRGB(
      Math.min(1, mid[0] / noon[0]), Math.min(1, mid[1] / noon[1]), Math.min(1, mid[2] / noon[2]), THREE.SRGBColorSpace);
  }

  /**
   * A relit renderer's material made ready for the day: DAY_GLSL in its shader, its uniforms at the night's values; a
   * lightbake one also takes the reference's buildings' shadows by day (referenceShade.ts).
   */
  private prepare(m: THREE.Material) {
    if (this.days.has(m)) return;
    const day: DayUniforms = { uDayEven: { value: 0 }, uDayRecolor: { value: RECOLOR.none } };
    this.days.set(m, day);
    const sm = m as THREE.ShaderMaterial;
    if (sm.isShaderMaterial) {
      Object.assign(sm.uniforms, day, RECEIVE);
      sm.fragmentShader = receiveInLightbake(patchLightbake(sm.fragmentShader));
      sm.needsUpdate = true;
      return;
    }
    // URP Unlit drawn as three's basic material (the far hills): its map, decoded from sRGB, recoloured as stored
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, day);
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${DAY_GLSL}\nvoid main() {`)
        .replace("#include <map_fragment>", MAP_FRAGMENT);
    };
    m.customProgramCacheKey = () => "campus-day";
    m.needsUpdate = true;
  }

  /** Put the game's campus back, then dress and light it as asked (`CampusDaylight.Apply`). */
  apply(mood: Mood, dressing: Dressing) {
    this.restore();
    this.look = { mood, dressing };
    const day = mood !== "Night";
    const s = this.sorted;
    if (dressing !== "Winter") this.hide(s.snow);
    if (day) {
      this.hide(s.glow);
      this.hide(s.nightSky);
      // the house lights' tracks held: the materials and probes as the scene keeps them, which the day then sets
      this.venue.lightingPaused = true;
    }
    this.venue.hideVenueFx("daylight", day || dressing !== "Winter"
      ? (path, material) => (day && dayHidden(path)) || (dressing !== "Winter" && snowfall(material))
      : null);
    if (day || dressing !== "Winter") for (const mesh of s.relit) this.relight(mesh, mood, dressing);
    if (day) this.sun(mood);
    this.showSky();
    if (this.blossom) this.blossom.shown = dressing === "Spring";
  }

  /** The look the walk wants (the clock's and the month's, or the game's own during a show), applied if it changed. */
  update(mood: Mood, dressing: Dressing) {
    if (mood !== this.look.mood || dressing !== this.look.dressing) this.apply(mood, dressing);
    // (the members' light is the page's: something else may have set it meanwhile, a minigame's own on its way out)
    else if (mood !== "Night") this.sun(mood);
  }

  private hide(meshes: THREE.Mesh[]) {
    this.hides.hide(meshes);
  }

  /** A renderer's day (`CampusDaylight.Relight`): its evened-out map, its colour in the hour's light, its texture recoloured. */
  private relight(mesh: THREE.Mesh, mood: Mood, dressing: Dressing) {
    const m = materialOf(mesh)!;
    if (this.touched.has(m) || !relit(m.name, mood, dressing)) return;
    this.touched.add(m);
    const day = this.days.get(m)!;
    day.uDayRecolor.value = recolorOf(m.name, mood, dressing);
    // (at night only the trees' and lawns' textures: their colours stay the house lights')
    if (mood === "Night") return;
    const sm = m as THREE.ShaderMaterial;
    const basic = m as THREE.MeshBasicMaterial;
    this.saved.set(m, sm.isShaderMaterial
      ? { color: (sm.uniforms.uBaseColor.value as THREE.Vector4).clone(), intensity: sm.uniforms.uBaseIntensity.value as number }
      : { color: basic.color.clone(), intensity: 1 });
    const { tint, bright } = shade(LIGHTS[mood]);
    const leaf = this.leaves.get(mesh) ?? "";
    if (sm.isShaderMaterial) {
      const u = sm.uniforms;
      const dlm = u.uDlm.value as THREE.Texture;
      const hasMap = baked(m);
      day.uDayEven.value = hasMap ? this.p90(dlm) : 0;
      const night = u.uBaseColor.value as THREE.Vector4;
      const c = dayColour(leaf, m.name, night.toArray());
      night.set(c[0] * tint[0], c[1] * tint[1], c[2] * tint[2], c[3]);
      u.uBaseIntensity.value = (u.uBaseIntensity.value as number) * bright * (hasMap ? DAY_INTENSITY : 1);
    } else {
      // (URP Unlit reads no intensity: the colour alone)
      const c = dayColour(leaf, m.name, [...basic.color.clone().convertLinearToSRGB().toArray(), 1]);
      basic.color.setRGB(c[0] * tint[0], c[1] * tint[1], c[2] * tint[2], THREE.SRGBColorSpace);
    }
  }

  /** The members' light in the sun's direction and colour (`CampusDaylight.Sun`; ChLight reaches only their layer). */
  private sun(mood: Exclude<Mood, "Night">) {
    this.light ??= LIGHT_GLOBALS.map((k) => (toonGlobals[k].value as THREE.Vector4).clone());
    const ambient = [2, 3, 4].map((i) => this.light![i].w) as [number, number, number];
    setToonLighting({ ...sunLight(LIGHTS[mood]), ambientSH: ambient });
  }

  /** The game's campus: every material, renderer, track and light as it was. */
  restore() {
    for (const [m, s] of this.saved) {
      const sm = m as THREE.ShaderMaterial;
      if (sm.isShaderMaterial) {
        (sm.uniforms.uBaseColor.value as THREE.Vector4).copy(s.color as THREE.Vector4);
        sm.uniforms.uBaseIntensity.value = s.intensity;
      } else (m as THREE.MeshBasicMaterial).color.copy(s.color as THREE.Color);
    }
    this.saved.clear();
    for (const m of this.touched) {
      const day = this.days.get(m)!;
      day.uDayEven.value = 0;
      day.uDayRecolor.value = RECOLOR.none;
    }
    this.touched.clear();
    this.hides.release();
    if (this.light) LIGHT_GLOBALS.forEach((k, i) => (toonGlobals[k].value as THREE.Vector4).copy(this.light![i]));
    this.light = null;
    this.venue.hideVenueFx("daylight", null);
    this.venue.lightingPaused = false;
    this.look = { mood: "Night", dressing: "Winter" };
    if (this.dome) this.dome.visible = false;
    if (this.blossom) this.blossom.shown = false;
  }

  /**
   * A baked map's 90th percentile (daylightLook.ts percentile90), read once from the GPU at its own size (stage 38's are
   * 512 or 1024 px) and kept by its name.
   */
  private p90(t: THREE.Texture): number {
    const key = `${t.name || t.source.uuid}:${(t.image as { width?: number } | null)?.width ?? 0}`;
    const known = P90.get(key);
    if (known !== undefined) return known;
    const img = t.image as { width?: number; height?: number } | null;
    const w = Math.min(img?.width ?? 512, 1024), h = Math.min(img?.height ?? 512, 1024);
    const target = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { map: { value: t } },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: "uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = texture2D(map, vUv); }",
      depthTest: false, depthWrite: false,
    }));
    quad.frustumCulled = false;
    const r = this.renderer, before = r.getRenderTarget();
    let p = 1;
    try {
      r.setRenderTarget(target);
      r.render(quad, new THREE.Camera());
      const px = new Uint8Array(w * h * 4);
      r.readRenderTargetPixels(target, 0, 0, w, h, px);
      p = percentile90(px);
    } finally {
      r.setRenderTarget(before);
      target.dispose();
      quad.geometry.dispose();
      quad.material.dispose();
    }
    // (nothing read, an image not in yet: not kept, so the next look reads it again)
    if (p < 1) P90.set(key, p);
    return p;
  }

  dispose() {
    this.restore();
    this.blossom?.dispose();
    this.blossom = null;
  }
}

/** The lightbake shader with DAY_GLSL: its base recoloured (its row from Unity's bottom), its baked map evened. */
export function patchLightbake(frag: string): string {
  const base = "vec4 base = texture2D(uBase, vUv0 * uRepeat.xy + uRepeat.zw);";
  const dlm = "vec3 dlm = texture2D(uDlm, vUv1).rgb;";
  if (!frag.includes(base) || !frag.includes(dlm) || !frag.includes("void main() {")) {
    throw new Error("daylight: the lightbake shader changed (stageLighting.ts FRAG); patchLightbake needs its lines");
  }
  return frag
    .replace("void main() {", `${DAY_GLSL}\nvoid main() {`)
    .replace(base, `${base}\n  base.rgb = dayRecolor(base.rgb, fract(1.0 - (vUv0.y * uRepeat.y + uRepeat.w)));`)
    .replace(dlm, `${dlm}\n  dlm = dayEven(dlm);`);
}

/** three's map_fragment with the day's recolouring on the texture as stored (sRGB). */
const MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  if ( uDayRecolor != 0 ) {
    vec3 stored = sRGBTransferOETF( sampledDiffuseColor ).rgb;
    sampledDiffuseColor.rgb = sRGBTransferEOTF( vec4( dayRecolor( stored, fract( 1.0 - vMapUv.y ) ), 1.0 ) ).rgb;
  }
  diffuseColor *= sampledDiffuseColor;
#endif
`;
