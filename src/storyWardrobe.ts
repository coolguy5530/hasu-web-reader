import { getCastState, type Outfit } from "./castSwapStore";
import { characterOf, faceOf, rigKey } from "./live/wardrobe";
import { assetUrl } from "./remoteAssets";
import type { CharacterState, ManifestCharacterAsset } from "./types/scenario";

/**
 * A story character in the outfit the cast editor gave her (castSwapStore.ts `wardrobe`): the script's state with
 * the worn costume's model, and the face's character's emotion data and tears when the face is another character's.
 * Story motions retarget onto any costume (retargetMotionClips) and the costumes are the choreo viewer's (one
 * pipeline, export_costume.py), so the outfit is only what gets loaded. `costumeId` becomes the rig key
 * (`outfit+head`, wardrobe.ts), so a change of either reloads her.
 */

/** Each member's Tecotec.EmotionData (`3d/emotions/emotion_<name>.json`, the script's キャラ表示 names). */
const EMOTION_DATA: Record<number, string> = {
  1021: "emotion_kozue",
  1022: "emotion_tuzuri",
  1023: "emotion_megumi",
  1031: "emotion_kaho",
  1032: "emotion_sayaka",
  1033: "emotion_rurino",
  1041: "emotion_ginko",
  1042: "emotion_kosuzu",
  1043: "emotion_hime",
  1051: "emotion_izumi",
  1052: "emotion_ceras",
  9012: "emotion_maika",
  9013: "emotion_aoi",
};

/** The members with a tears prefab of their own (`3d/tears/3d_tears_<id>`, scripts/export_tears.py; 2026-12-17). */
const TEARS = new Set([1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1052]);

export const costumeGlb = (id: string) => assetUrl(`/assets/3d/costume/${id}/${id}.glb`);

/** A member's emotion data (EMOTION_DATA), or null for a character without one here. */
export const emotionDataUrl = (characterId: number) =>
  EMOTION_DATA[characterId] ? assetUrl(`/assets/3d/emotions/${EMOTION_DATA[characterId]}.json`) : null;

/** The costume whose face a story character shows with this outfit: the grafted head's, else the outfit's. */
export function faceCostume(cState: Pick<CharacterState, "costumeId">, o: Outfit | undefined): string {
  return o?.head ?? o?.costume ?? cState.costumeId;
}

/** What wearing an outfit changes in a character's state (or a manifest entry, with its slot's character id). */
type Worn = Pick<CharacterState, "characterId" | "costumeId" | "glbUrl" | "eyeHighlightUrl" | "emotionDataUrl"> &
  Partial<Pick<CharacterState, "emotionController" | "tears">>;

/** `cState` as worn with outfit `o` (unchanged without one). */
export function wornState<T extends Worn>(cState: T, o: Outfit | undefined): T {
  if (!o || (!o.costume && !o.head)) return cState;
  const outfit = o.costume ?? cState.costumeId;
  const face = characterOf(faceCostume(cState, o));
  const ownFace = face === cState.characterId;
  const emotion = EMOTION_DATA[face];
  // another member's face: her own tears prefab, or none (the scripted one is shaped for the scripted face)
  const tears = !cState.tears || ownFace ? cState.tears : TEARS.has(face) ? { ...cState.tears, id: `3d_tears_${face}` } : false;
  return {
    ...cState,
    costumeId: rigKey(outfit, o.head),
    glbUrl: o.costume ? costumeGlb(o.costume) : cState.glbUrl,
    // only old GLBs need it; re-exported costumes embed their eye highlight
    eyeHighlightUrl: o.costume ? null : cState.eyeHighlightUrl,
    // her own face keeps the script's emotion data (Kozue's scenes name `emotion_kozue_n` too)
    ...(!ownFace && emotion && {
      emotionDataUrl: emotionDataUrl(face)!,
      emotionController: emotion,
    }),
    tears,
  };
}

/**
 * A manifest entry as worn (for warming the cache ahead): a member's costume id names her character, which is
 * what the cast is keyed by.
 */
export function wornAsset(c: ManifestCharacterAsset, wardrobe: Record<string, Outfit>): ManifestCharacterAsset {
  const characterId = characterOf(c.costumeId);
  const o = wardrobe[String(characterId)];
  if (!o) return c;
  const { costumeId, glbUrl, eyeHighlightUrl, emotionDataUrl } = wornState({ ...c, characterId }, o);
  return { ...c, costumeId, glbUrl, eyeHighlightUrl, emotionDataUrl };
}

/** The costume whose head and hair a worn rig key grafts on (`outfit+head`, wardrobe.ts rigKey), or null. */
export const headOf = (key: string) => (key.includes("+") ? faceOf(key) : null);

/**
 * The cache key a worn costume's model loads under (StageCanvas loadCostumeGltfCached): a costume the cast put on her is
 * her own copy, keyed by her name. A loaded costume scene is one object, so two characters in the same costume (Kozue's
 * on Kaho while Kozue is on stage too) can't share it; the script never dresses two characters alike. A grafted head
 * changes the copy (StageCanvas graftHeadOnce), so a copy with one is keyed by the head too (`Kaho+3d_costume_…`).
 */
export function costumeInstance(scripted: { name: string; costumeId: string }, worn: { costumeId: string }): string {
  if (worn.costumeId === scripted.costumeId) return "";
  const head = headOf(worn.costumeId);
  return head ? `${scripted.name}+${head}` : scripted.name;
}

/** A character's state as the cast dresses her now, and the instance her model loads as. */
export function dressed(scripted: CharacterState): { state: CharacterState; instance: string } {
  const state = wornState(scripted, getCastState().wardrobe[String(scripted.characterId)]);
  return { state, instance: costumeInstance(scripted, state) };
}

/**
 * Her state as worn (`worn`, wornState) but with her outfit's own face's data (EmotionData, tears): a head that
 * couldn't be grafted (StageCanvas graftHeadOnce) leaves the outfit's face on her.
 */
export function outfitFace(scripted: CharacterState, worn: CharacterState): CharacterState {
  const o = getCastState().wardrobe[String(scripted.characterId)];
  const own = wornState(scripted, o?.costume ? { costume: o.costume } : undefined);
  return { ...worn, emotionDataUrl: own.emotionDataUrl, emotionController: own.emotionController, tears: own.tears };
}
