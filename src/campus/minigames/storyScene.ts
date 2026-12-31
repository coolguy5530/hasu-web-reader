import type {
  BackgroundState, CameraState, CharacterItemState, CharacterState, IntraEvent, LightingState, PropState, ScenarioData, StageSnapshot,
} from "../../types/scenario";

/**
 * A story part's staging for a minigame's place (a port of the Unity walk's StoryScene.cs), read from the site's
 * compiled scenario (public/data/scenarios/<slug>.json): its props, the cast's places, the items in their hands, the
 * camera, the light and the background, so a place built from a scene takes the game's own numbers instead of copies of
 * them.
 *
 * A moment is a turn and seconds into it: the turn's `stateBefore` (the stage at its message, after its preEvents) with
 * the turn's intraEvents up to then applied. Those carry the part of the stage they leave (`props`, `characterState`,
 * `camera`, `lighting`, `background`), at its end where they animate; the few that carry none (a turn, a motion, a
 * character shown or hidden) are applied here. The script's coordinates are Unity's, as the snapshots have them
 * (docs/story-reader.md, "Story scripts"): the place turns them into the page's frame.
 */
export class StoryScene {
  readonly slug: string;
  private turns: ScenarioData["turns"];

  constructor(data: ScenarioData) {
    this.slug = data.slug ?? data.scriptId;
    this.turns = data.turns;
  }

  get turnCount() {
    return this.turns.length;
  }

  /** A turn's events, its lead-in then during its line, with their offsets into it (s). */
  private events(turn: number): IntraEvent[] {
    const t = this.turns[turn];
    return t ? [...(t.preEvents ?? []), ...t.intraEvents] : [];
  }

  /** The stage at a moment (turn, s into it); null past the part's turns. */
  stateAt(turn: number, offset: number): StageSnapshot | null {
    const t = this.turns[turn];
    if (!t) return null;
    const s: StageSnapshot = { ...t.stateBefore, characters: { ...t.stateBefore.characters } };
    // (the lead-in's are in stateBefore already)
    for (const e of t.intraEvents) {
      if ((e.turnOffsetSec ?? 0) > offset) continue;
      if (e.props) s.props = e.props as Record<string, PropState>;
      if (e.camera) s.camera = e.camera as CameraState;
      if (e.lighting) s.lighting = e.lighting as LightingState;
      if (e.background) s.background = e.background as BackgroundState;
      const name = e.character as string | undefined;
      if (!name) continue;
      if (e.characterState) s.characters[name] = e.characterState as CharacterState;
      const c = s.characters[name];
      if (!c) continue;
      if (e.type === "char_rotate" && Array.isArray(e.rotation)) s.characters[name] = { ...c, rotation: e.rotation as CharacterState["rotation"] };
      else if (e.type === "char_visibility") s.characters[name] = { ...c, visible: !!e.visible };
      else if (e.type === "char_hide") s.characters[name] = { ...c, visible: false };
      else if (e.type === "char_motion") s.characters[name] = { ...c, motionId: e.motionId as string };
    }
    return s;
  }

  /** The props standing at a moment (the visible ones, by alias). */
  props(turn: number, offset: number): PropState[] {
    return Object.values(this.stateAt(turn, offset)?.props ?? {}).filter((p) => p.visible);
  }

  /** A prop shown by alias in a turn (its first show), e.g. the cup put on the table. */
  shown(turn: number, alias: string): PropState | null {
    const e = this.events(turn).find((x) => x.type === "prop_show" && x.alias === alias);
    return (e?.props as Record<string, PropState> | undefined)?.[alias] ?? null;
  }

  /** The hand prop a character (by her name in the script, 花帆) first takes under a key, anywhere in the part. */
  itemOf(character: string, key: string): CharacterItemState | null {
    for (let i = 0; i < this.turns.length; i++) {
      for (const e of this.events(i)) {
        if (e.type !== "char_item" || e.character !== character || e.key !== key || e.id == null) continue;
        const it = (e.characterState as CharacterState | undefined)?.items?.[key];
        if (it) return it;
      }
    }
    return null;
  }

  /**
   * The hand prop a character holds under a key at a moment, from her state then (a prop the script shows on her through
   * a socket or a later command is in her state's items even where no item command names it).
   */
  heldAt(character: string, key: string, turn: number, offset: number): CharacterItemState | null {
    return this.stateAt(turn, offset)?.characters[character]?.items?.[key] ?? null;
  }

  /** Where a character stands and faces at a moment (Unity position and euler angles), null if the part hasn't her. */
  placeOf(character: string, turn: number, offset: number): { position: [number, number, number]; rotation: [number, number, number] } | null {
    const c = this.stateAt(turn, offset)?.characters[character];
    return c ? { position: c.position, rotation: c.rotation } : null;
  }

  /** The story camera at a moment: position, rotation and vertical field of view. */
  cameraAt(turn: number, offset: number): CameraState | null {
    return this.stateAt(turn, offset)?.camera ?? null;
  }

  /** The story light at a moment (ライト回転, ライト光源色変更): its rotation and colour. */
  lightAt(turn: number, offset: number): LightingState | null {
    return this.stateAt(turn, offset)?.lighting ?? null;
  }

  /** The background picture shown at a moment: its id, where it stands and its size (m). */
  backgroundAt(turn: number, offset: number): BackgroundState | null {
    const b = this.stateAt(turn, offset)?.background;
    return b?.bgId ? b : null;
  }

  /**
   * When (s into the turn) a character starts a motion in it, or null. `leadIn`: in the turn's lead-in instead, on its
   * own clock (only the time between two of its cues means anything: 104-ep4-part1 sets a box down in its first turn's).
   */
  motionAt(turn: number, character: string, motion: string, leadIn = false): number | null {
    return this.offsetOf(turn, (e) => e.type === "char_motion" && e.character === character && e.motionId === motion, leadIn);
  }

  /** When (s into the turn) a character's hand prop under a key changes to an id, or null. */
  itemAt(turn: number, character: string, key: string, id: string): number | null {
    return this.offsetOf(turn, (e) => e.type === "char_item" && e.character === character && e.key === key && e.id === id);
  }

  /** When (s into the turn) a sound effect starts, or null; `leadIn` as motionAt's. */
  soundAt(turn: number, se: string, leadIn = false): number | null {
    return this.offsetOf(turn, (e) => e.type === "se_play" && e.seId === se, leadIn);
  }

  /** (a lead-in's offsets are on its own clock, before the message: only the line's events have seconds into it) */
  private offsetOf(turn: number, match: (e: IntraEvent) => boolean, leadIn = false): number | null {
    const t = this.turns[turn];
    const e = (leadIn ? t?.preEvents : t?.intraEvents)?.find(match);
    return e ? ((e.turnOffsetSec as number | undefined) ?? 0) : null;
  }
}
