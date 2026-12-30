import { assetUrl } from "../remoteAssets";

/**
 * Which story motions can be played standing (the Unity walk's TalkStaging.Standing): not one the game's motion list
 * describes as seated, walking, running or lying (3d/metadata/motions.json's descriptions). On the walk everyone stands,
 * and a seated motion sits her on air: a talk leaves such a motion out and she stays in the one she's in (composed:
 * docs/data-not-from-the-dump.md).
 *
 * Seated is 着座, 座る, 座り (体育座り, 女の子座り) or に座って (座席に座って), not 座っている人に… (someone else seated: she
 * stands); walking is 歩, but not a step or two taken in place (一歩, 二歩: a hug, a hand-over); running 走; lying 寝. The
 * user's change of 2026-12-30 to the Unity walk's words (着座, 歩, 走, 座る, 寝, as hasu-campus's make_campus_npcs.py
 * NOT_STANDING), which missed three seated poses and left out 25 standing gestures with a step.
 */
const NOT_STANDING_WORDS = /着座|座る|座り|に座って|(?<![一二])歩|走|寝/;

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
