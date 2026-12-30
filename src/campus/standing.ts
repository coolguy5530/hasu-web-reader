import { assetUrl } from "../remoteAssets";

/**
 * Which story motions can be played standing (the Unity walk's TalkStaging.Standing): not one the game's motion list
 * describes as seated, walking, running or lying (着座, 歩, 走, 座る, 寝 in 3d/metadata/motions.json's descriptions, as
 * hasu-campus's make_campus_npcs.py NOT_STANDING). On the walk everyone stands, and a seated motion sits her on air: a
 * talk leaves such a motion out and she stays in the one she's in (composed: docs/data-not-from-the-dump.md).
 */
const NOT_STANDING_WORDS = /着座|歩|走|座る|寝/;

let notStanding: Set<string> | null = null;
let loading: Promise<void> | null = null;

/** Fetch the motion list once (the walk asks as it starts, so it's in before the first talk, and each talk asks again if it failed). */
export function loadStandingRule(): Promise<void> {
  loading ??= fetch(assetUrl("/assets/3d/metadata/motions.json"))
    .then((r) => {
      if (!r.ok) throw new Error(`motions.json: HTTP ${r.status}`);
      return r.json() as Promise<{ id: string; description?: string }[]>;
    })
    .then((list) => {
      notStanding = new Set(list.filter((m) => NOT_STANDING_WORDS.test(m.description ?? "")).map((m) => m.id));
    })
    .catch((e) => {
      // (without it every motion plays, as the Unity walk does; asked again as the next talk starts)
      console.warn("[campus] the motions' list didn't load: seated motions will play on the walk", e);
      loading = null;
    });
  return loading;
}

/** Whether a story motion can be played standing (every one, until the list is in). */
export function standing(motion: string): boolean {
  return !notStanding?.has(motion);
}
