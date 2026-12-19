/**
 * Venues whose scene holds two dressings of the stage, both active in the prefab, which the game's show
 * timelines switch with ActivationTracks (Inspix.Timeline.TimelineBinding.TimelineBinder binds a track to
 * its object by scene path). Drawn together they overlap everywhere (coplanar floors flicker).
 *
 * 3d_stage_30 (the dome, 決勝大会プレーオフ and its エキシビション) has Sc_bg030_AkibaDome, the show's stage,
 * and Sc_bg030_AkibaDome_AfterMC, the same dome dressed for the post-show talk (bare truss, metal stairs,
 * flight cases, a plain floor). No dump has a stage-30 timeline, so which set a segment shows is taken from
 * the archive video (an exception to "behaviour comes from the dump", approved by the user 2026-12-14): the
 * show set in every song, MC and the results of both lives; the After set in the エキシビション's
 * "Fes×LIVE AFTER 開場" segment (3d_timeline_0031039304, 2420 s). Animation_gimmick (the show set's lifts,
 * gondolas and roof) sits where After pieces are and goes with the show set; whether the game hid it or
 * lowered it out of sight isn't in the data, but the video shows a plain floor there. OffScreen_2501, the show set's
 * LED screens (screens.json "venue", venueScreens.ts), isn't in the GLB: LiveStage asks shows() for it.
 */
import type * as THREE from "three";

interface VenueSets {
  /** Each set's top-level objects under the venue root, by name. */
  sets: Record<string, string[]>;
  /** The set shown outside the listed timelines. */
  initial: string;
  /** Timelines (index.json timelines[].timeline) that show another set, for as long as they play. */
  byTimeline: Record<string, string>;
}

const VENUE_SETS: Record<string, VenueSets> = {
  "3d_stage_30": {
    sets: { show: ["Sc_bg030_AkibaDome", "Animation_gimmick", "OffScreen_2501"], after: ["Sc_bg030_AkibaDome_AfterMC"] },
    initial: "show",
    byTimeline: { "3d_timeline_0031039304": "after" },
  },
};

export class VenueSetSwitch {
  private shown: string;

  private constructor(
    private spec: VenueSets,
    private members: Map<string, THREE.Object3D[]>,
    private timelines: { start: number; timeline: string }[],
  ) {
    this.shown = spec.initial;
    this.apply();
  }

  /**
   * The switch for `stage`, or null if its scene has one set; it shows the initial set at once. `venue` is
   * the loaded GLB scene: a set's objects are its group nodes and the static-batched renderers
   * (export_live_stage.py "(batched)" nodes) whose extras.renderer path starts inside one. Objects already
   * hidden (renderers the game starts disabled) are left alone.
   */
  static create(stage: string, venue: THREE.Object3D, timelines: { start: number; timeline: string }[]): VenueSetSwitch | null {
    const spec = VENUE_SETS[stage];
    const root = venue.children[0];
    if (!spec || !root) return null;
    const members = new Map(Object.keys(spec.sets).map((k) => [k, [] as THREE.Object3D[]]));
    for (const o of root.children) {
      if (!o.visible) continue;
      const name = (o.userData.name as string | undefined) ?? o.name;
      const renderer = (o.userData.renderer as string | undefined) ?? "";
      for (const [set, groups] of Object.entries(spec.sets)) {
        if (groups.some((g) => name === g || renderer.startsWith(`${g}/`))) members.get(set)!.push(o);
      }
    }
    return new VenueSetSwitch(spec, members, timelines);
  }

  /** Run `f` with every set shown (batchVenue leaves hidden renderers out of its batches), then hide again. */
  withAllShown(f: () => void) {
    for (const objects of this.members.values()) for (const o of objects) o.visible = true;
    try {
      f();
    } finally {
      this.apply();
    }
  }

  /** Show the set of the timeline playing at t (index.json timelines are in start order). True if it changed. */
  update(t: number): boolean {
    let current: string | undefined;
    for (const seg of this.timelines) if (seg.start <= t) current = seg.timeline;
    const set = (current && this.spec.byTimeline[current]) || this.spec.initial;
    if (set === this.shown) return false;
    this.shown = set;
    this.apply();
    return true;
  }

  /** Whether a top-level venue object of this name is shown: in the shown set, or in none. */
  shows(name: string): boolean {
    const set = Object.entries(this.spec.sets).find(([, names]) => names.includes(name))?.[0];
    return set === undefined || set === this.shown;
  }

  private apply() {
    for (const [k, objects] of this.members) for (const o of objects) o.visible = k === this.shown;
  }
}
