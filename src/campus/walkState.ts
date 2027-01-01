/**
 * The campus walk's states, what E does and who has the keys (port plan item 18, docs/campus.md "States, E and the
 * keys"): the Unity walk's `CampusBootstrap.State`, `Busy`, `Here`/`Interact`, `CantGo`/`StartAt` and the order its
 * `Update` hands the keys out in. No three.js or DOM here, so it's tested on its own (walkState.test.mjs).
 */

export type CampusStatus = "loading" | "ready" | "failed";

/**
 * What keeps the walk busy besides its first load (`CampusBootstrap.Busy`: switching who you walk as, moving between
 * places or changing clothes, a show playing). Each is held by the code doing it and let go when it's done.
 */
export type BusyReason = "moving" | "switching" | "performing";

/**
 * What E (or the prompt's button) does where she is, first to last (`CampusBootstrap.Act` and `Here`'s order): talk to
 * the member near her, a story quest's scene where she's arrived at its place (M8), start the performance of a venue in
 * reach, the field stage's curtain, a door into a room or hall, the way back out, her wardrobe in her own room.
 */
export const ACTS = ["talk", "scene", "perform", "curtain", "door", "exit", "wardrobe"] as const;
export type Act = (typeof ACTS)[number];

/** One act's part: its button's words here (null: not here) and what it does (true: it did something). */
export interface ActHandler {
  prompt(): string | null;
  run(): boolean;
  /**
   * Acts later in the order that win over this one where both are here: a talk gives way to a door in its reach
   * (hasu-campus #196: a minigame's host 0.5 m from the club room's way out took E from it).
   */
  yields?: readonly Act[];
}

/**
 * Who has the keys, first to last (`CampusBootstrap.Update`): a show (its Esc, its songs), a list (places, the wardrobe,
 * the month), the map, a minigame, a talk (its next line and Esc), then the walk (moving, E). Only the first one open
 * gets them; the walk only when nothing else is open.
 */
export const LAYERS = ["show", "menu", "map", "minigame", "talk", "walk"] as const;
export type Layer = (typeof LAYERS)[number];

/** The part of a key event the layers read (a DOM KeyboardEvent is one). */
export interface KeyLike {
  code: string;
  repeat?: boolean;
}

/** A layer's keys: true if it used the key (the page's default for it is then stopped). */
export type KeyHandler = (e: KeyLike) => boolean;

export class WalkState {
  private _status: CampusStatus = "loading";
  private holds = new Map<BusyReason, number>();
  private acts = new Map<Act, ActHandler>();
  /**
   * The layers open now, each with its keys (null: it takes them and does nothing with them, e.g. a React overlay's own;
   * the entry itself tells one opening from the next).
   */
  private open = new Map<Layer, { keys: KeyHandler | null }>();
  /** Called when the status, a hold or a layer changes. */
  onChange?: () => void;
  /** Called when a layer above the walk opens: what it was holding (keys, a push) let go, so she doesn't walk on. */
  onLeaveWalk?: () => void;

  get status(): CampusStatus {
    return this._status;
  }

  setStatus(s: CampusStatus) {
    if (s === this._status) return;
    this._status = s;
    this.onChange?.();
  }

  /** Loading, or held busy by a move, a switch or a show (`CampusBootstrap.Busy`). */
  get busy(): boolean {
    return this._status === "loading" || this.holds.size > 0;
  }

  isHeld(reason: BusyReason): boolean {
    return this.holds.has(reason);
  }

  /**
   * Whether the loading chip shows (`CampusHud`): loading, moving or switching; a show has its own bar instead, so
   * "performing" doesn't count.
   */
  get loading(): boolean {
    return this._status === "loading" || this.holds.has("moving") || this.holds.has("switching");
  }

  /** Hold the walk busy for `reason` until the returned function is called (once; a second call does nothing). */
  hold(reason: BusyReason): () => void {
    this.holds.set(reason, (this.holds.get(reason) ?? 0) + 1);
    this.onChange?.();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const n = (this.holds.get(reason) ?? 1) - 1;
      if (n > 0) this.holds.set(reason, n);
      else this.holds.delete(reason);
      this.onChange?.();
    };
  }

  // ------------------------------------------------------------------ the keys

  /** The layer that has the keys now (the walk when nothing else is open). */
  get top(): Layer {
    for (const l of LAYERS) if (l !== "walk" && this.open.has(l)) return l;
    return "walk";
  }

  isOpen(layer: Exclude<Layer, "walk">): boolean {
    return this.open.has(layer);
  }

  /**
   * Open a layer over the walk with its keys (null: it takes them, its own listeners use them); the returned function
   * closes it (once; a second call, or one after the layer was opened again by someone else, does nothing).
   */
  openLayer(layer: Exclude<Layer, "walk">, keys: KeyHandler | null = null): () => void {
    const wasWalk = this.top === "walk";
    const entry = { keys };
    this.open.set(layer, entry);
    if (wasWalk) this.onLeaveWalk?.();
    this.onChange?.();
    return () => {
      if (this.open.get(layer) !== entry) return;
      this.open.delete(layer);
      this.onChange?.();
    };
  }

  /** The walk's own keys (set by the stage: moving, E). */
  walkKeys: KeyHandler | null = null;

  /** A key pressed: to the layer on top. True if it used it. */
  key(e: KeyLike): boolean {
    const top = this.top;
    if (top === "walk") return this.walkKeys?.(e) ?? false;
    return this.open.get(top)?.keys?.(e) ?? false;
  }

  // ------------------------------------------------------------------ E

  /** Set what an act does (null: there's no such act now, e.g. the code for it is gone). */
  setAct(act: Act, handler: ActHandler | null) {
    if (handler) this.acts.set(act, handler);
    else this.acts.delete(act);
  }

  /**
   * Something has the walk (`CampusBootstrap.Taken`): it isn't ready, it's busy, or a layer is open over it (a talk, a
   * list, the map, a minigame, a show). E does nothing then.
   */
  get taken(): boolean {
    return this._status !== "ready" || this.busy || this.top !== "walk";
  }

  /**
   * What E does here and its button's words, the first act that's here (`CampusBootstrap.Here`, `Prompt`), or the act it
   * gives way to where that's here too (its `yields`), or null.
   */
  here(): { act: Act; prompt: string } | null {
    if (this.taken) return null;
    for (const act of ACTS) {
      const h = this.acts.get(act);
      const prompt = h?.prompt() ?? null;
      if (prompt == null) continue;
      // (giving way: E is the act it gives way to, not whatever comes next in the order)
      for (const y of h!.yields ?? []) {
        const over = this.acts.get(y)?.prompt() ?? null;
        if (over != null) return { act: y, prompt: over };
      }
      return { act, prompt };
    }
    return null;
  }

  /** Do what E does here (`CampusBootstrap.Interact`; call it from the key or tap, so a voice it starts may play). */
  interact(): boolean {
    const h = this.here();
    return h ? this.acts.get(h.act)!.run() : false;
  }
}

// ------------------------------------------------------------------ the start-at-place link

/** The link's parameter for a place to start at: `campus.html?place=<id>` (Unity's `-campus-start <id>`). */
export const START_PARAM = "place";

/** The place a link asks to start at, or null (none, or empty). */
export function startPlaceOf(search: string): string | null {
  const id = new URLSearchParams(search).get(START_PARAM)?.trim();
  return id ? id : null;
}

/**
 * Why the walk wouldn't go to place `id` now, or null if it would (`CampusBootstrap.CantGo`). `known` says whether the
 * place table has it; `here` is where she is (or says whether going to an id would load what's loaded now).
 */
export function cantGo(walk: WalkState, id: string | null, known: (id: string) => boolean, here: string | ((id: string) => boolean)): string | null {
  if (walk.status === "failed") return "the walk didn't load";
  if (walk.busy || walk.status !== "ready") return "the walk is busy";
  if (!id) return "no place given";
  if (!known(id)) return "no such place";
  if (typeof here === "string" ? id === here : here(id)) return "she's there";
  return null;
}
