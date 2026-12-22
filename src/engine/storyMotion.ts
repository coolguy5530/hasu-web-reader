import * as THREE from "three";
import { motionHasSe, motionSeEvents, type MotionSeDispatcher, type MotionSeEvent } from "./motionSe";

/**
 * Story motions, played the way the game plays them (CLAUDE.md, "Story motions", read from the
 * game's code: Tecotec.CharaMotionCommand, Tecotec.MotionHandler).
 *
 * Every motion bundle (`mot_00_NNNNN`) carries its own controller, and all 144 that episode 1 uses
 * have the same base layer:
 *   in (@i) -> action (@a) -> loop (@l, repeats) -> out (@o, on an "out" trigger)
 * Each transition is 0 s long and fires when its clip ends (exit time 1). The clips are authored
 * to join frame to frame, so one clip plays at a time and the next picks up the leftover time.
 *
 * `[キャラモーション再生 <char> <mot> <playType> [breathing]]`:
 *  - playType picks the state the motion starts in: 0 in, 1 loop, 2 action. Scripts nearly always
 *    pass 2, so story motions start at @a.
 *  - The game crossfades into the new motion over 0.5 s. We blend from the pose on screen, frozen
 *    at the switch (the game keeps the old motion playing during those 0.5 s; for the mostly
 *    still held poses the difference is small, and freezing keeps interruptions safe). Only one
 *    clip plays on the base layer, so there are no competing weights to keep in balance.
 *  - With playType 0 the old motion first plays its @o until 0.5 s before its end, then the new
 *    one blends in. That's the only time @o plays.
 *  - The 4th argument is the weight of the additive breathing layer (`m_breathing@l`); 0.2 when
 *    it's omitted.
 * `[キャラモーション即時再生 <char> <mot> <playType> <t>]`: jump to normalized time t within the
 * start state, with no blend.
 * A skip to a line never plays the command: the game seeks the motion to the line's message instead
 * (OnSkipAnimationCorrector), `elapsedSec` here.
 *
 * Sound: 45 motions' clips carry PlaySe events (claps, footsteps; motionSe.ts). They fire as each clip's time passes
 * them, the old motion's too while the new one blends in (the game keeps it playing for those 0.5 s, its pose aside),
 * none that a skip or a jump passes over.
 *
 * Not reproduced: the hand-grip layers (weight 0 in every controller).
 */

/** The game's crossfade between story motions (ModelHandler.Play transitionDuration). */
export const MOTION_SWITCH_BLEND_SEC = 0.5;
/** Breathing-layer weight when the command doesn't give one (CharaMotionCommand). */
export const DEFAULT_BREATHING_WEIGHT = 0.2;

export type MotionStartState = "in" | "action" | "loop";

/** MotionHandler.MotionPlayType -> the state the motion starts in. */
export const playTypeToState = (playType?: number | null): MotionStartState =>
  playType === 0 ? "in" : playType === 1 ? "loop" : "action";

export interface StoryMotionStart {
  state: MotionStartState;
  /** blend in from the pose on screen; false = cut straight in (即時再生, a character appearing) */
  blend: boolean;
  /** 即時再生: normalized time within the start state to jump to */
  normalizedTime?: number;
  /** weight of the additive breathing layer */
  breathing?: number;
  /** a jump or skip into a motion already running: seconds since its command (a part's opening, before line 1) */
  elapsedSec?: number;
  /** restore another line immediately, discarding the old transition (its sounds start clean) */
  jump?: boolean;
}

interface FrozenPose {
  nodes: THREE.Object3D[];
  quaternions: (THREE.Quaternion | null)[];
  positions: (THREE.Vector3 | null)[];
  /** What the mixer last applied, before we blended over it (null until the first blended frame) */
  liveQuaternions: (THREE.Quaternion | null)[] | null;
  livePositions: (THREE.Vector3 | null)[] | null;
  start: number;
  duration: number;
}

interface PendingMotion {
  clips: THREE.AnimationClip[];
  motionId: string;
  start: StoryMotionStart;
  /** start it once the @o step reaches this time */
  atStepTime: number;
}

/**
 * Where a motion is in its clips, for its sound events: the current motion's, and the old one's while the new one blends
 * in. It steps through the clips by the same rules as the steps (updateStoryMotion), in lockstep with them.
 */
interface Timeline {
  motionId: string;
  clips: THREE.AnimationClip[];
  loops: boolean[];
  index: number;
  time: number;
  /** the clip has just started from its beginning: an event at 0 is due (Unity fires it as the state starts) */
  fresh: boolean;
}

interface PlaybackState {
  /** in/action/loop actions of the current motion (only the current one is playing) */
  steps: THREE.AnimationAction[];
  index: number;
  /** Time into the current step. Kept here because a finished LoopOnce action clamps its own
   * time at the clip's end, losing the leftover that the next step must start from. */
  stepTime: number;
  clock: number;
  blend: FrozenPose | null;
  /** the current motion's @o clip, for a following playType 0 command */
  outClip: THREE.AnimationClip | null;
  /** a playType 0 motion waiting for the current @o to play out */
  pending: PendingMotion | null;
  breathing: THREE.AnimationAction | null;
  /** the motion the steps belong to (the @o step's: the one it ends) */
  motionId: string | null;
  /** its sound-event timeline (null: it has none, or silenced until the next motion) */
  cursor: Timeline | null;
  /** the old motion during the switch blend, still firing its sound events (MotionHandler.DoBlend) */
  outgoing: Timeline | null;
  /** seconds of that blend left (0: none) */
  outgoingLeft: number;
}

export interface MotionHost {
  mixer: THREE.AnimationMixer;
  storyMotion?: PlaybackState;
  /** plays the motions' sound events (absent: silent) */
  motionSe?: MotionSeDispatcher;
}

export interface StoryMotionClips {
  in: THREE.AnimationClip | null;
  action: THREE.AnimationClip | null;
  loop: THREE.AnimationClip | null;
  out: THREE.AnimationClip | null;
  breathing: THREE.AnimationClip | null;
}

const LAYER_CLIP = /^m_(breathing|left_gripsize_\d|right_gripsize_\d)@/;

export function pickStoryMotionClips(clips: THREE.AnimationClip[], motionId: string): StoryMotionClips {
  const base = motionId.replace(/^mot_/, "m_");
  const byName = (name: string) => clips.find((c) => c.name === name) ?? null;
  const loop =
    byName(base + "@l") ??
    clips.find((c) => c.name.endsWith("@l") && !LAYER_CLIP.test(c.name)) ??
    clips[0] ??
    null;
  // The other clips share the loop's stem, which can carry a variant (`m_00_00040@r@l` -> `@r@i`).
  const stem = loop?.name.endsWith("@l") ? loop.name.slice(0, -2) : null;
  return {
    in: stem ? byName(stem + "@i") : null,
    action: stem ? byName(stem + "@a") : null,
    loop,
    out: stem ? byName(stem + "@o") : null,
    breathing: byName("m_breathing@l"),
  };
}

/** The clips a story motion can use, e.g. to retarget only those. */
export function storyMotionClipList(clips: THREE.AnimationClip[], motionId: string): THREE.AnimationClip[] {
  const c = pickStoryMotionClips(clips, motionId);
  return [c.in, c.action, c.loop, c.out, c.breathing].filter((x): x is THREE.AnimationClip => x !== null);
}

/** Nodes by name under a model root, built once per root. */
const nodesByRoot = new WeakMap<THREE.Object3D, Map<string, THREE.Object3D>>();
function nodeNamed(root: THREE.Object3D, name: string): THREE.Object3D | undefined {
  let byName = nodesByRoot.get(root);
  if (!byName) {
    const map = new Map<string, THREE.Object3D>();
    root.traverse((o) => {
      if (o.name && !map.has(o.name)) map.set(o.name, o);
    });
    nodesByRoot.set(root, (byName = map));
  }
  return byName.get(name);
}

/** Capture the current local pose of every node the clips animate. */
function freezePose(root: THREE.Object3D, clips: THREE.AnimationClip[], start: number, duration: number): FrozenPose {
  const props = new Map<THREE.Object3D, { q: boolean; p: boolean }>();
  const seen = new Set<string>();
  for (const clip of clips) {
    for (const track of clip.tracks) {
      if (seen.has(track.name)) continue;
      seen.add(track.name);
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      const node = nodeName ? nodeNamed(root, nodeName) : undefined;
      if (!node) continue;
      const entry = props.get(node) ?? { q: false, p: false };
      if (propertyName === "quaternion") entry.q = true;
      else if (propertyName === "position") entry.p = true;
      props.set(node, entry);
    }
  }
  const pose: FrozenPose = {
    nodes: [], quaternions: [], positions: [], liveQuaternions: null, livePositions: null, start, duration,
  };
  for (const [node, { q, p }] of props) {
    pose.nodes.push(node);
    pose.quaternions.push(q ? node.quaternion.clone() : null);
    pose.positions.push(p ? node.position.clone() : null);
  }
  return pose;
}

/**
 * Put back what the mixer last applied. The mixer only writes a property when its animated value
 * changes (a held pose stops being written after one frame), so the scene must hold the mixer's
 * own output before each update, or a blended value would stick.
 */
function unblend(pose: FrozenPose): void {
  if (!pose.liveQuaternions || !pose.livePositions) return;
  for (let i = 0; i < pose.nodes.length; i++) {
    const q = pose.liveQuaternions[i];
    const p = pose.livePositions[i];
    if (q) pose.nodes[i].quaternion.copy(q);
    if (p) pose.nodes[i].position.copy(p);
  }
}

function startStep(action: THREE.AnimationAction, isLoop: boolean, time = 0): void {
  action.reset();
  action.setLoop(isLoop ? THREE.LoopRepeat : THREE.LoopOnce, isLoop ? Infinity : 1);
  action.clampWhenFinished = !isLoop;
  action.setEffectiveWeight(1);
  action.play();
  action.time = time;
}

/** Additive copies of breathing clips (relative to their first frame, as Unity's additive layers). */
const additiveClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>();
function additive(clip: THREE.AnimationClip): THREE.AnimationClip {
  let a = additiveClips.get(clip);
  if (!a) {
    a = THREE.AnimationUtils.makeClipAdditive(clip.clone());
    additiveClips.set(clip, a);
  }
  return a;
}

function setBreathing(host: MotionHost, state: PlaybackState, clip: THREE.AnimationClip | null, weight: number) {
  const prev = state.breathing;
  if (!clip || weight <= 0) {
    prev?.stop();
    state.breathing = null;
    return;
  }
  const action = host.mixer.clipAction(additive(clip));
  if (action !== prev) {
    action.reset();
    action.blendMode = THREE.AdditiveAnimationBlendMode;
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.play();
    // keep the breathing phase across motions (every motion carries the same breathing clip)
    if (prev) action.time = prev.time % action.getClip().duration;
    prev?.stop();
    state.breathing = action;
  }
  action.setEffectiveWeight(weight);
}

/** A sound-event timeline over the steps as they are now set (null: the motion has no sound events). */
function makeCursor(state: PlaybackState, motionId: string, fresh: boolean): Timeline | null {
  if (!motionHasSe(motionId) || !state.steps.length) return null;
  return {
    motionId,
    clips: state.steps.map((a) => a.getClip()),
    loops: state.steps.map((a) => a.loop === THREE.LoopRepeat),
    index: state.index,
    time: state.stepTime,
    fresh,
  };
}

/** Stop a character's motion sounds: the dispatcher starts clean, the old motion's blend timeline goes, and with
 * `silence` the current motion's too until the next one starts (a member not on stage yet: under a part's opening). */
export function resetMotionSe(host: MotionHost, silence = false): void {
  host.motionSe?.reset();
  const state = host.storyMotion;
  if (!state) return;
  state.outgoing = null;
  state.outgoingLeft = 0;
  if (silence) state.cursor = null;
}

/**
 * Advance a timeline by `dt` and fire the sound events its clips pass, in (time, time + dt]: through the clips that play
 * once (each ending at its duration, the next starting from the time left over), round a loop as often as it wraps, and
 * once to the end of a last clip that doesn't loop (@o).
 */
function scanTimeline(tl: Timeline, dt: number, fire: (ev: MotionSeEvent) => void): void {
  let left = dt;
  while (left > 0) {
    const clip = tl.clips[tl.index];
    const dur = clip.duration;
    const events = motionSeEvents(tl.motionId, clip.name, dur);
    const last = tl.index === tl.clips.length - 1;
    const start = tl.time;
    // (an event at 0 is due when the clip has just started from its beginning)
    const after = tl.fresh && start === 0 ? -1 : start;
    tl.fresh = false;
    if (last && tl.loops[tl.index] && dur > 0) {
      const to = start + left;
      if (events.length) {
        const due: [number, MotionSeEvent][] = [];
        for (const ev of events) {
          for (let k = Math.max(0, Math.floor((after - ev.t) / dur) + 1); ev.t + k * dur <= to; k++) due.push([ev.t + k * dur, ev]);
        }
        due.sort((a, b) => a[0] - b[0]);
        for (const [, ev] of due) fire(ev);
      }
      tl.time = to;
      return;
    }
    const to = last ? start + left : Math.min(dur, start + left);
    for (const ev of events) if (ev.t > after && ev.t <= to) fire(ev);
    if (last || start + left < dur) {
      tl.time = start + left;
      return;
    }
    left -= dur - start;
    tl.index += 1;
    tl.time = 0;
    tl.fresh = true;
  }
}

/**
 * Start a story motion on a character. Pass the same clip objects for the same motion each time,
 * so the mixer reuses its actions.
 */
export function playStoryMotion(
  host: MotionHost,
  clips: THREE.AnimationClip[],
  motionId: string,
  start: StoryMotionStart,
  /** (internal) the playType 0 motion starting after the @o it waited for: its motion change came with its command */
  afterOut = false
): void {
  const c = pickStoryMotionClips(clips, motionId);
  if (!c.loop) return;
  const state = (host.storyMotion ??= {
    steps: [], index: 0, stepTime: 0, clock: 0, blend: null, outClip: null, pending: null, breathing: null,
    motionId: null, cursor: null, outgoing: null, outgoingLeft: 0,
  });
  const root = host.mixer.getRoot() as THREE.Object3D;
  state.pending = null;
  const seek = Math.max(0, start.elapsedSec ?? 0);

  // playType 0 after a motion with an @o: play that out first (MotionHandler.Blend). (A skip seeks the new motion
  // alone: the game's skip never plays the command.)
  if (!start.jump && start.state === "in" && start.blend && state.outClip && state.steps.length && !seek) {
    host.motionSe?.changeStart(); // (MotionHandler.Blend; the crossfade comes after the @o)
    state.outgoing = null;
    state.outgoingLeft = 0;
    const outClip = state.outClip;
    const outAction = host.mixer.clipAction(outClip);
    const previous = state.steps;
    state.steps = [outAction];
    state.index = 0;
    state.stepTime = 0;
    startStep(outAction, false);
    for (const action of previous) if (action !== outAction) action.stop();
    state.outClip = null;
    state.cursor = state.motionId ? makeCursor(state, state.motionId, true) : null;
    state.pending = {
      clips,
      motionId,
      start,
      atStepTime: Math.max(0, outClip.duration - MOTION_SWITCH_BLEND_SEC),
    };
    return;
  }

  const chain =
    start.state === "in" ? [c.in, c.action, c.loop] : start.state === "action" ? [c.action, c.loop] : [c.loop];
  const toPlay = chain.filter((x): x is THREE.AnimationClip => x !== null);
  const firstLength = toPlay[0].duration;
  let startTime = start.normalizedTime !== undefined ? Math.min(1, Math.max(0, start.normalizedTime)) * firstLength : 0;
  let index = 0;
  if (seek) {
    // The game's skip seeks from the start of the start state, its normalized time aside: through the clips that
    // play once, then round the loop (OnSkipAnimationCorrector.GetMotionState, AdvCharaMotionBaseLayer.CurrentState).
    startTime = seek;
    while (index < toPlay.length - 1 && startTime >= toPlay[index].duration) startTime -= toPlay[index++].duration;
    const last = toPlay[index].duration;
    if (index === toPlay.length - 1 && last > 0) startTime %= last;
  }

  // Blend from whatever is on screen, unless nothing was playing yet (the game cuts straight in
  // then) or the command cuts in (即時再生). Freeze first (it's the pose on screen), then hand the
  // scene back to the mixer's own output. (A seek lands that far into the blend.)
  const frozen =
    !start.jump && start.blend && state.steps.length && seek < MOTION_SWITCH_BLEND_SEC
      ? freezePose(root, toPlay, state.clock - seek, MOTION_SWITCH_BLEND_SEC)
      : null;
  if (state.blend) unblend(state.blend);
  state.blend = frozen;

  // Sound events. A jump starts them clean; a skip (a seek) or 即時再生 jumps the motion with no motion change
  // (SetMotionImmediately: the blend under way stops without its end, so its ban stays); a played command is the game's
  // Blend: MotionChangeStart, then, from a motion that was playing, the crossfade with the old one firing on.
  if (start.jump) host.motionSe?.reset();
  state.outgoing = null;
  state.outgoingLeft = 0;
  if (!start.jump && !seek && start.blend) {
    if (!afterOut) host.motionSe?.changeStart();
    if (state.steps.length && host.motionSe) {
      host.motionSe.blendStart();
      state.outgoing = state.cursor;
      state.outgoingLeft = MOTION_SWITCH_BLEND_SEC;
    }
  }

  const previous = state.steps;
  state.steps = toPlay.map((clip) => host.mixer.clipAction(clip));
  state.index = index;
  state.stepTime = startTime;
  // Start the new clip before stopping the old ones: they share bindings, and a binding nobody
  // uses snaps back to the rest pose, which a second switch in the same frame would then freeze.
  startStep(state.steps[index], index === state.steps.length - 1, startTime);
  for (const action of previous) if (action !== state.steps[index]) action.stop();
  state.outClip = c.out;
  state.motionId = motionId;
  state.cursor = makeCursor(state, motionId, startTime === 0);
  setBreathing(host, state, c.breathing, start.breathing ?? DEFAULT_BREATHING_WEIGHT);
}

/**
 * Advance a character's animation by `dt` seconds; call it every frame instead of
 * `mixer.update(dt)`. Steps through in -> action -> loop and applies the switch blend.
 */
export function updateStoryMotion(host: MotionHost, dt: number): void {
  const state = host.storyMotion;
  if (state?.blend) unblend(state.blend);
  host.mixer.update(dt);
  if (!state) return;
  state.clock += dt;

  // the sound events this frame passes, before the steps below move on (the old motion's first, during the blend)
  const se = host.motionSe;
  if (se && dt > 0) {
    const fire = (ev: MotionSeEvent) => se.dispatch(ev);
    if (state.outgoingLeft > 0) {
      if (state.outgoing) scanTimeline(state.outgoing, dt, fire);
      state.outgoingLeft -= dt;
      if (state.outgoingLeft <= 0) {
        state.outgoing = null;
        se.blendEnd(); // (EndBlend)
      }
    }
    if (state.cursor) scanTimeline(state.cursor, dt, fire);
  }

  if (state.steps.length) {
    state.stepTime += dt;
    // A playType 0 motion waiting for @o: start it 0.5 s before @o ends.
    const pending = state.pending;
    if (pending && state.stepTime >= pending.atStepTime) {
      state.pending = null;
      playStoryMotion(host, pending.clips, pending.motionId, { ...pending.start, state: "in" }, true);
      // playStoryMotion skips the @o path now (outClip was cleared); pose this frame from it
      host.mixer.update(0);
    } else {
      // 0 s transitions at the end of each clip, carrying the leftover time into the next one.
      let switched = false;
      while (state.index < state.steps.length - 1) {
        const current = state.steps[state.index];
        const duration = current.getClip().duration;
        if (state.stepTime < duration) break;
        state.stepTime -= duration;
        state.index += 1;
        const next = state.steps[state.index];
        startStep(next, state.index === state.steps.length - 1, state.stepTime);
        current.stop();
        switched = true;
      }
      if (switched) host.mixer.update(0); // pose this frame from the clip we switched to
    }
  }

  // Blend from the frozen pose into what the mixer just applied (kept, to undo next frame).
  const blend = state.blend;
  if (blend) {
    const t = blend.duration > 0 ? (state.clock - blend.start) / blend.duration : 1;
    if (t >= 1) {
      state.blend = null; // the scene already holds the mixer's output
    } else {
      blend.liveQuaternions ??= blend.quaternions.map((q) => (q ? new THREE.Quaternion() : null));
      blend.livePositions ??= blend.positions.map((p) => (p ? new THREE.Vector3() : null));
      for (let i = 0; i < blend.nodes.length; i++) {
        const node = blend.nodes[i];
        const q = blend.quaternions[i];
        const p = blend.positions[i];
        const liveQ = blend.liveQuaternions[i];
        const liveP = blend.livePositions[i];
        if (q && liveQ) node.quaternion.slerpQuaternions(q, liveQ.copy(node.quaternion), t);
        if (p && liveP) node.position.lerpVectors(p, liveP.copy(node.position), t);
      }
    }
  }
}

/** A story motion on a clock the caller sets (storyMotionClock). */
export interface StoryMotionClock {
  /** Length of the @a part of the clock (0 when it starts in its @l). */
  intro: number;
  /** Length of one pass of the @l. */
  loop: number;
  /**
   * How long the clock's repeating part is shown as after the @a: one breath (a held pose's @l is a fraction of a
   * second, 0.3 s in the standing poses; the game keeps the pose alive with the breathing layer, 2.47 s), or the @l
   * when it's longer. Pose at the clock unwrapped: the two lengths don't divide each other, so folding t back into
   * this window would jump one of them.
   */
  cycle: number;
  /** Pose the model at clock time t and apply it (mixer.update(0)). */
  pose(t: number): void;
}

/**
 * A story motion posed at any time the caller picks, forwards or back (the character viewer's play bar): played as
 * playStoryMotion plays a playType 2 command, its @a once and then its @l on repeat with the breathing layer, but on
 * a clock where [0, intro) is the @a and from there the @l goes round and round. `intro` false starts in the @l (a
 * pose whose @a is a whole scene). Its actions are paused and their time set from the clock. null without an @l.
 */
export function storyMotionClock(
  mixer: THREE.AnimationMixer,
  clips: THREE.AnimationClip[],
  motionId: string,
  opts: { intro?: boolean; breathing?: number } = {},
): StoryMotionClock | null {
  const c = pickStoryMotionClips(clips, motionId);
  if (!c.loop) return null;
  mixer.stopAllAction();
  const act = (clip: THREE.AnimationClip, blendMode: THREE.AnimationBlendMode = THREE.NormalAnimationBlendMode) => {
    const a = mixer.clipAction(clip);
    a.reset();
    a.blendMode = blendMode;
    a.setLoop(THREE.LoopRepeat, Infinity);
    a.play();
    a.paused = true;
    return a;
  };
  const action = opts.intro !== false && c.action ? act(c.action) : null;
  const loopAction = act(c.loop);
  const weight = opts.breathing ?? DEFAULT_BREATHING_WEIGHT;
  const breathing = c.breathing && weight > 0 ? act(additive(c.breathing), THREE.AdditiveAnimationBlendMode) : null;
  breathing?.setEffectiveWeight(weight);
  const intro = action ? action.getClip().duration : 0;
  const loop = c.loop.duration || 1;
  return {
    intro,
    loop,
    cycle: Math.max(loop, breathing?.getClip().duration ?? 0),
    pose(t: number) {
      const inIntro = action !== null && t < intro;
      if (action) {
        action.setEffectiveWeight(inIntro ? 1 : 0);
        action.time = Math.min(Math.max(0, t), intro - 1e-4);
      }
      loopAction.setEffectiveWeight(inIntro ? 0 : 1);
      loopAction.time = Math.max(0, t - intro) % loop;
      if (breathing) breathing.time = Math.max(0, t) % breathing.getClip().duration;
      mixer.update(0);
    },
  };
}
