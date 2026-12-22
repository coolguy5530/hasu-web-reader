import { useEffect } from "react";
import { buildLink, type LinkState } from "./link";
import type { Floor, Place } from "./characterStage";
import type { Pose } from "./poseEdit";
import type { LightId } from "./lightPresets";

/**
 * Undo and redo for the character viewer's stage: a list of scene states, not of operations. A state is what the link
 * says about the stage (link.ts, LinkState: each member's outfit, motion, expression, blink, place and bent joints,
 * the background, room, floor and light, a performance), with the stage's id for each member so a member put back by an undo is the one that
 * was there. The page takes a state whenever the stage has been still a moment (CharacterViewer's poll); undo puts an
 * earlier one back as it was. The clock, the speed and the view aren't part of it (a view moves on every drag; the
 * motions play on), nor is which member is chosen (choosing isn't an edit).
 */

/** One member as a state keeps her. */
export interface SceneMember {
  id: string;
  worn: string;
  motion: { id: string; intro: boolean } | null;
  expression: string | null;
  blink: boolean;
  place: Place;
  /** The part she dances in the state's live (a performer's character id), if she dances. */
  by: number | null;
  /** Her joints bent by hand (Edit pose). */
  pose: Pose;
}

export interface SceneState {
  /** The state as a string, to compare two by (the link's query of it). */
  key: string;
  /** In the order of the bar of faces. */
  members: SceneMember[];
  /** Who was chosen the last time this state was on (an undo chooses her again). */
  sel: string;
  /** The live and song on the stage (each dancer's part is her `by`). */
  live: LinkState["live"];
  background: string | null;
  room: string | null;
  floor: Floor;
  light: LightId;
}

/** The most states kept: each is a few hundred bytes. */
const MAX_STATES = 100;

/**
 * The state of a link state whose members have these stage ids (`ids`, in the bar's order, the chosen one at
 * `state.selIndex`); null while the chosen one has no outfit yet.
 */
export function sceneState(state: LinkState, ids: string[], sel: string): SceneState | null {
  if (!state.worn || ids.length !== state.others.length + 1) return null;
  const origin: Place = { x: 0, z: 0, yaw: 0, y: 0 };
  const members: SceneMember[] = [];
  let other = 0;
  ids.forEach((id, i) => {
    if (i === state.selIndex) {
      members.push({ id, worn: state.worn!, motion: state.motion, expression: state.expression, blink: state.blink, place: state.place ?? origin, by: state.performance?.by ?? null, pose: state.pose });
    } else {
      const o = state.others[other++];
      members.push({ id, worn: o.worn, motion: o.motion, expression: o.expression, blink: o.blink, place: o.place, by: o.by, pose: o.pose });
    }
  });
  // the key: every member written as the link writes another member (w), so which one is chosen doesn't count
  const all = members.map((m) => ({ ...m, time: null }));
  const key = new URL(buildLink({
    ...state, worn: null, motion: null, expression: null, place: null, blink: true, pose: {}, others: all, selIndex: 0,
    time: null, paused: false, speed: 1, repeat: true, shot: null, view: null, fanCam: false,
  }, true)).search;
  const live = state.live ?? (state.performance ? { live: state.performance.live, song: state.performance.song } : null);
  return { key, members, sel, live, background: state.background, room: state.room, floor: { ...state.floor }, light: state.light };
}

/** The states, and where the stage is among them. */
export class SceneHistory {
  private states: SceneState[] = [];
  private at = -1;

  get current(): SceneState | null {
    return this.states[this.at] ?? null;
  }
  get canUndo(): boolean {
    return this.at > 0;
  }
  get canRedo(): boolean {
    return this.at < this.states.length - 1;
  }

  /** The stage as it is now: a new state if it differs from the current one (the ones redo would bring back go). */
  take(s: SceneState): boolean {
    const cur = this.current;
    if (cur && cur.key === s.key) {
      cur.sel = s.sel;
      return false;
    }
    this.states = [...this.states.slice(0, this.at + 1), s].slice(-MAX_STATES);
    this.at = this.states.length - 1;
    return true;
  }

  undo(): SceneState | null {
    if (!this.canUndo) return null;
    return this.states[--this.at];
  }

  redo(): SceneState | null {
    if (!this.canRedo) return null;
    return this.states[++this.at];
  }

  /** A member put back on the stage has a new stage id: the states say so too. */
  rename(from: string, to: string) {
    for (const s of this.states) {
      for (const m of s.members) if (m.id === from) m.id = to;
      if (s.sel === from) s.sel = to;
    }
  }

  clear() {
    this.states = [];
    this.at = -1;
  }
}

/** Ctrl/Cmd+Z undoes, Shift+Ctrl/Cmd+Z (and Ctrl+Y) redoes, except in a text field (its own undo). */
export function useUndoKeys(onUndo: () => void, onRedo: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const el = e.target instanceof Element ? e.target : document.body;
      if (el.closest("input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable=true]")) return;
      const k = e.key.toLowerCase();
      if (k === "z") {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
      } else if (k === "y" && e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        onRedo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onUndo, onRedo, enabled]);
}
