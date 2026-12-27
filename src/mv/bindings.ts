/**
 * Which model plays which Character track, where, and whether it's drawn: an MV's insert copies and its
 * CharacterOverrideTracks (docs/pjsk-mv.md, "Insert copies"), from the game's code (7.2.0):
 *
 * - CharacterNode.SetupAndBindCharacter makes one model per MusicVideoData character entry. Model i plays the tracks
 *   named Character<i>, or Character<i − main count>_insert for an insert copy (isInsertCharacter), and is drawn unless
 *   isLoadInActive.
 * - Every frame, each CharacterOverrideTrack Unity plays (not muted, with clips) hides the model in its formation slot.
 *   While one of its clips plays (the first in the list whose span holds the time) it binds its Character<n> /
 *   Character<n>_insert tracks to the clip's model, moves that model to the clip's world position and draws it unless
 *   hideCharacter; with none it binds the formation's own model back (CharacterOverrideMixerBehaviour.ProcessFrame,
 *   GetClip, Initialize).
 *
 * - A CharacterMeshOffTrack hides its dancer only as a clip starts or ends (CharacterMeshOffMixerBehaviour's Enable /
 *   DisableProcess -> CharacterModel.UpdateMeshViewTimeline, which acts on a change of state only), while the overrides
 *   set every frame (UpdateMeshView), so a model the overrides control is drawn as they say: 0277's copies have MeshOff
 *   clips over the whole song and dance wherever an override shows them, as the official video has them.
 *
 * The copies dance in other places of the stage, tens to hundreds of metres from the main one (0681's house fronts at
 * x −35 to −200 m), and the camera goes there: without them those shots are empty.
 */
import type { MvJson, MvTrack } from "./format.ts";

/** A Character track's key: "n" for Character<n>, "n_insert" for Character<n>_insert (mv.json meshOff's keys too). */
export type TrackKey = string;

export const trackKey = (n: number, insert: boolean): TrackKey => (insert ? `${n}_insert` : `${n}`);

/** What model i does at a time: the track it plays (null: none, its track went to another model), where, and drawn. */
export interface ModelState {
  key: TrackKey | null;
  /** the world position a CharacterOverrideClip put it at (glTF axes), or null for where it was made (the origin) */
  offset: [number, number, number] | null;
  /** drawn by the MV (the viewer's hiding and the MeshOff tracks aside) */
  visible: boolean;
  /** the overrides set its visibility every frame now, so its MeshOff track doesn't hide it */
  controlled: boolean;
}

export class MvBindings {
  /** the main (not insert) entries: an insert copy i plays Character<i − mainCount>_insert */
  readonly mainCount: number;
  /** each model's own track */
  readonly defaultKey: TrackKey[];
  /** for an insert copy of a character a main position already has: that position (it wears her costume), else null */
  readonly copyOf: (number | null)[];
  /** the spans each model is drawn ([start, end), seconds) */
  readonly spans: [number, number][][];
  /** the spans a position's costume is on screen: its own and its copies' (loading it before it's needed) */
  readonly dressSpans: [number, number][][];
  private readonly overrides: NonNullable<MvJson["overrides"]>;
  /** from when the overrides hide a model that no clip shows: 0 for a formation's own model, else its first clip's start */
  private readonly hiddenFrom: number[];
  private readonly motionKeys: Set<TrackKey>;
  private readonly meta: MvJson;

  constructor(meta: MvJson) {
    this.meta = meta;
    const pos = meta.positions;
    this.mainCount = pos.filter((p) => !p.insert).length;
    this.defaultKey = pos.map((p, i) => (p.insert ? trackKey(i - this.mainCount, true) : trackKey(i, false)));
    this.overrides = meta.overrides ?? [];
    this.motionKeys = new Set([
      ...meta.tracks.filter((t) => t.kind !== "face").map((t) => trackKey(t.position, false)),
      ...(meta.insertTracks ?? []).filter((t) => t.kind !== "face").map((t) => trackKey(t.position, true)),
    ]);
    this.hiddenFrom = pos.map(() => Infinity);
    for (const o of this.overrides) {
      if (o.formation < pos.length) this.hiddenFrom[o.formation] = 0;
      for (const c of o.clips) if (c.model < pos.length) this.hiddenFrom[c.model] = Math.min(this.hiddenFrom[c.model], c.start);
    }
    this.spans = pos.map((p, i) => {
      const own: [number, number][] = [];
      if (!p.loadInactive && this.hiddenFrom[i] > 0) own.push([0, this.hiddenFrom[i]]);
      for (const o of this.overrides) for (const c of o.clips) if (c.model === i && !c.hide) own.push([c.start, c.end]);
      return own.sort((a, b) => a[0] - b[0]);
    });
    // a copy wears the costume of an earlier entry of her character that's cast itself (dances, isn't a copy)
    this.copyOf = pos.map(() => null);
    pos.forEach((p, i) => {
      if (!p.insert) return;
      const main = pos.findIndex((q, j) => j < i && q.id === p.id && this.copyOf[j] === null && this.dances(j));
      this.copyOf[i] = main >= 0 ? main : null;
    });
    this.dressSpans = pos.map((_, i) => this.spans
      .flatMap((own, j) => (j === i || this.copyOf[j] === i ? own : []))
      .sort((a, b) => a[0] - b[0]));
  }

  /** Each model's track, place and visibility at t. */
  at(t: number): ModelState[] {
    const out: ModelState[] = this.defaultKey.map((key, i) => ({
      key, offset: null,
      visible: t < this.hiddenFrom[i] && !this.meta.positions[i].loadInactive,
      controlled: t >= this.hiddenFrom[i],
    }));
    const taken = new Set<TrackKey>();
    const set = new Set<number>();
    // in track order, as Unity runs the mixers: a later track's clip wins a model
    for (const o of this.overrides) {
      const c = o.clips.find((x) => x.start <= t && t < x.end);
      if (!c || !out[c.model]) continue;
      const key = trackKey(o.track, o.insert);
      out[c.model] = { key, offset: c.position, visible: !c.hide, controlled: true };
      taken.add(key);
      set.add(c.model);
    }
    // a model whose track went to another one doesn't play it
    for (let i = 0; i < out.length; i++) if (!set.has(i) && out[i].key && taken.has(out[i].key!)) out[i].key = null;
    return out;
  }

  /** Whether model i ever dances on screen (a motion track while drawn): the others stay empty. */
  dances(i: number): boolean {
    if (!this.meta.positions[i].loadInactive && this.hiddenFrom[i] > 0 && this.motionKeys.has(this.defaultKey[i])) return true;
    return this.overrides.some((o) => o.clips.some((c) => c.model === i && !c.hide) && this.motionKeys.has(trackKey(o.track, o.insert)));
  }

  /** The next span from t on in which position i's costume is on screen (on her or a copy: [start, end)), or null. */
  nextSpan(i: number, t: number): [number, number] | null {
    return this.dressSpans[i].find(([, b]) => b > t) ?? null;
  }

  /** The model in formation slot f at t (the camera adjustment's targets go through it). */
  formationModel(f: number, t: number): number {
    for (let k = this.overrides.length - 1; k >= 0; k--) {
      const o = this.overrides[k];
      if (o.formation !== f) continue;
      const c = o.clips.find((x) => x.start <= t && t < x.end);
      if (c) return c.model;
    }
    return f;
  }

  /** The tracks for key: Character<n> from mv.json's tracks, Character<n>_insert from its insertTracks. */
  tracksOf(key: TrackKey): MvTrack[] {
    const insert = key.endsWith("_insert");
    const n = parseInt(key, 10);
    return (insert ? this.meta.insertTracks ?? [] : this.meta.tracks).filter((t) => t.position === n);
  }
}
