import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FaceFlush } from "../engine/faceFlush";
import { StoryTears, type TearsJson } from "../engine/storyTears";
import { prepareGameCostume } from "../engine/gameToonMaterial";
import { tagGltfOrigNames } from "../engine/cloth";
import { releaseGlbBinary } from "../engine/storyItems";
import { assetUrl } from "../remoteAssets";
import type { CampusMember } from "./member";
import type { CampusCue } from "./npcs";

/** How long a talk's tears may run out after it before they go (s; TalkStaging.TearsLinger). */
const TEARS_LINGER = 10;

const loader = new GLTFLoader();
const prefabs = new Map<number, Promise<StoryTears | null>>();

/**
 * A character's tears prefab (3d_tears_<cid>: `3d/tears/<id>/<id>.glb` + `.json`, scripts/export_tears.py), prepared once
 * with the game's toon materials, as the reader's StageCanvas loads it. One per character: the campus has her once.
 */
function loadTears(cid: number): Promise<StoryTears | null> {
  let p = prefabs.get(cid);
  if (!p) {
    const id = `3d_tears_${cid}`;
    const base = `/assets/3d/tears/${id}/${id}`;
    p = Promise.all([
      loader.loadAsync(assetUrl(`${base}.glb`)),
      fetch(assetUrl(`${base}.json`)).then((r) => (r.ok ? (r.json() as Promise<TearsJson>) : Promise.reject(new Error(`${r.status} ${base}.json`)))),
    ]).then(async ([gltf, json]) => {
      tagGltfOrigNames(gltf);
      await prepareGameCostume(gltf.scene, (index) => gltf.parser.getDependency("texture", index));
      releaseGlbBinary(gltf);
      return new StoryTears(json, gltf.scene);
    }).catch((e) => {
      // (kept: not asked for again each talk she cries in)
      console.warn(`[campus] 3d_tears_${cid} didn't load: she cries without tears`, e);
      return null;
    });
    prefabs.set(cid, p);
  }
  return p;
}

interface Levels {
  store: number;
  flow: number;
  emotions: string[];
}

/**
 * A talk's blush and tears (hasu-campus #128, the Unity walk's TalkStaging.Cry and its tears), in talks with you (the
 * members' chats don't cry):
 * - **Blush** (FaceFlush, the game's FlushingController): `_SecondaryColor.a` on the face material, which the game's
 *   shaders don't draw, so nothing shows, as in the game.
 * - **Tears** (StoryTears: TearsHandler's levels on the prefab's own Animator, told her expressions and blinks by her
 *   story face). Her prefab loads as the talk starts and comes on where it's in, at the line on now's levels.
 * The talk's first line applies a line's at once (its tears restarted at the line's levels, as the reader's jump does);
 * a later one, read in order, as the game's commands would (a blush fades in, the tears' levels change). When the talk
 * ends her tears stop (StopCry: the holds fade over 0.5 s and the flows run out) and go after TEARS_LINGER s, and her
 * blush goes back to the material's own (composed, with the rest of the talk's end: docs/data-not-from-the-dump.md).
 */
export class TalkTears {
  /** The tears' particles, in world space: in the stage's scene. */
  readonly fx = new THREE.Group();
  /** The tears on (this talk's, or one's running out after it, with how long it has left), and those this talk wants. */
  private on = new Map<CampusMember, { tears: StoryTears; left: number }>();
  private want = new Set<CampusMember>();
  /** The line on now's levels for each (applied as hers come in), her blush and its level, the expression she's at. */
  private latest = new Map<CampusMember, Levels>();
  private flushes = new Map<CampusMember, { flush: FaceFlush; was: number }>();
  private blushOf = new Map<CampusMember, number>();
  private emotionOf = new Map<CampusMember, string>();
  /** Bumped by each talk: a prefab that loads after its talk is over isn't put on. */
  private token = 0;

  /** A talk starts: the tears of whoever in it cries start loading (one still running out from the last is taken up). */
  begin(cast: Map<number, CampusMember>, lines: readonly (Record<string, CampusCue> | undefined)[]) {
    const token = ++this.token;
    const criers = new Set<number>();
    for (const cues of lines)
      for (const [k, cue] of Object.entries(cues ?? {}))
        if ((cue.tr && cue.tr[0] > 0) || cue.ev?.some((e) => e[1] === "tr")) criers.add(Number(k));
    for (const cid of criers) {
      const m = cast.get(cid);
      if (!m) continue;
      this.want.add(m);
      // (her prefab is one per character: on whom she was before a switch or a rebuild, running out, it comes to her)
      this.handOver(m);
      const held = this.on.get(m);
      if (held) {
        held.left = Infinity;
        this.link(m);
        continue;
      }
      void loadTears(cid).then((tears) => {
        if (!tears || token !== this.token || !this.want.has(m) || this.on.has(m)) return;
        this.handOver(m);
        tears.attach(m.stand, m.model);
        this.fx.add(tears.fx);
        this.on.set(m, { tears, left: Infinity });
        this.link(m);
        const l = this.latest.get(m);
        if (l && l.store > 0) tears.restart(l, l.emotions);
        // (else the expression her face is at, which its transitions told no tears yet)
        else {
          const e = this.emotionOf.get(m);
          if (e) tears.setExpression(e, 1);
        }
      });
    }
  }

  /** Another of her (the same character, freed or before a switch) lets go of her prefab. */
  private handOver(m: CampusMember) {
    for (const other of [...this.on.keys()]) if (other !== m && other.cid === m.cid) this.drop(other);
  }

  /** Her story face hears of her tears (its transitions and blinks drive them): when either comes in. */
  link(m: CampusMember) {
    const t = this.on.get(m);
    const face = m.storyFace;
    if (face && t && this.want.has(m)) face.tears = t.tears;
  }

  /** The expression a line or command gives her (her tears' hold for it, where they're on later). */
  expressed(m: CampusMember, emotion: string) {
    this.emotionOf.set(m, emotion);
  }

  /** A line's blush and tears on her (one the line shows): at once on the talk's first line, else in order. */
  line(m: CampusMember, cue: CampusCue, jump: boolean) {
    const [level, fade] = cue.bl ?? [0, 0];
    if (level !== (this.blushOf.get(m) ?? 0)) {
      const f = this.flush(m);
      if (jump) f.set(level);
      else f.play(level, fade);
      this.blushOf.set(m, level);
    }
    const [store, flow, emotions] = cue.tr ?? [0, 0, []];
    const l = { store, flow, emotions };
    this.latest.set(m, l);
    const t = this.want.has(m) ? this.on.get(m)?.tears : undefined;
    if (!t) return;
    if (!jump) t.setLevels(l);
    else if (!t.hasLevels(l)) t.restart(l, emotions);
  }

  /** A [顔紅潮操作] during a line: FaceFlushPlay(level, fade). */
  blush(m: CampusMember, level: number, fade: number) {
    this.blushOf.set(m, level);
    this.flush(m).play(level, fade);
  }

  /** A [涙再生] / [全涙停止] / [流涙停止] during a line: TearsHandler's levels, as the command sets them. */
  command(m: CampusMember, store: number, flow: number) {
    const was = this.latest.get(m);
    this.latest.set(m, { store, flow, emotions: was?.emotions ?? [] });
    if (this.want.has(m)) this.on.get(m)?.tears.command({ store, flow });
  }

  /** The talk's over: her tears stop and run out, her blush goes back. */
  end() {
    this.token++;
    for (const m of this.want) {
      const t = this.on.get(m);
      if (!t) continue;
      t.tears.stopCry();
      t.left = TEARS_LINGER;
      if (m.storyFace?.tears === t.tears) m.storyFace.tears = null;
    }
    for (const [, { flush, was }] of this.flushes) flush.set(was);
    this.flushes.clear();
    this.blushOf.clear();
    this.want.clear();
    this.latest.clear();
    this.emotionOf.clear();
  }

  /** A frame, after the members are posed (the prefab copies her chest, neck and head). */
  update(dt: number) {
    for (const { flush } of this.flushes.values()) flush.update(dt);
    for (const [m, t] of this.on) {
      const shown = m.stand.visible && m.model.visible && !!m.stand.parent;
      const scene = t.tears.root.parent ?? t.tears.root;
      scene.visible = shown;
      t.tears.update(dt, shown);
      if (this.want.has(m) || (t.left -= dt) > 0) continue;
      this.drop(m);
    }
  }

  /** The particles for this camera (after its matrices are final). */
  draw(camera: THREE.Camera) {
    for (const { tears } of this.on.values()) tears.draw(camera);
  }

  /** Her tears off now (she's freed, or they've run out). */
  drop(m: CampusMember) {
    const t = this.on.get(m);
    if (!t) return;
    this.on.delete(m);
    if (m.storyFace?.tears === t.tears) m.storyFace.tears = null;
    t.tears.detach();
    this.fx.remove(t.tears.fx);
  }

  dispose() {
    this.end();
    for (const m of [...this.on.keys()]) this.drop(m);
  }

  /** Her face's blush (found once a talk first gives her one; it writes nothing where her costume has no face material for it). */
  private flush(m: CampusMember): FaceFlush {
    const had = this.flushes.get(m);
    if (had) return had.flush;
    const flush = new FaceFlush(m.model);
    this.flushes.set(m, { flush, was: flush.alpha });
    return flush;
  }
}
