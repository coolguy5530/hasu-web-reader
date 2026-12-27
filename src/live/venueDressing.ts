/**
 * Venue objects the final bundle has inactive (export_live_stage.py --keep-inactive keeps them, extras.active = false)
 * that a stream's broadcast shows: the dressing the room had then. Nothing in the game switches them on, so which
 * streams show them is read off the archive video (approved by the user 2026-12-24; docs/data-not-from-the-dump.md).
 *
 * 3d_stage_11 (Kozue's room): Shelf_Objects, the flowers, cookie package and ribbon on the shelf above the curtain, in
 * both With×MEETS held there (2024-11-14, 2025-02-15).
 */
const SHOWN_BY_ARCHIVE: Record<string, readonly string[]> = {
  "wm-20241114": ["Shelf_Objects"],
  "wm-20250215": ["Shelf_Objects"],
};

/**
 * Props a stream's broadcast shows that its recording never spawns: the room's dressing then, which the final data moved
 * into a prop. Drawn at the prefab's own pose for the whole stream (approved by the user 2026-12-24, checked by eye
 * against the archive video; docs/data-not-from-the-dump.md).
 *
 * 3d_stage_09 (Sayaka's room): in 2024 the shelves' contents were part of the room. The final bundle has them only as
 * props 082 (with dolls) and 083 (with the avocado and eggplant plushes), which every Sayaka-room stream from 2025-05
 * spawns; the two 2024 ones spawn neither, and their broadcasts show 083's contents, but its avocado and eggplant
 * plushes without the cardigans 083 puts on them (a submesh of their own, material Sc_bg006_Ownroom_SayB_cloth).
 */
export interface ArchiveProp {
  prop: number;
  /** Submeshes left out, by material name. Only the room-bg-shader materials keep their name through prepareProp (its
   * URP Unlit / built-in Unlit conversion doesn't copy it). */
  hideMaterials?: readonly string[];
}
const SAYAKA_2024_SHELVES: ArchiveProp = { prop: 83, hideMaterials: ["Sc_bg006_Ownroom_SayB_cloth"] };
const PROPS_BY_ARCHIVE: Record<string, readonly ArchiveProp[]> = {
  "wm-20241102": [SAYAKA_2024_SHELVES],
  "wm-20241121": [SAYAKA_2024_SHELVES],
};

/** The props `live`'s broadcast shows beyond its recording's (PROPS_BY_ARCHIVE). */
export const propsByArchive = (live: string | null): readonly ArchiveProp[] => (live && PROPS_BY_ARCHIVE[live]) || [];

/** Whether an inactive venue object `name` is shown in `live` (its folder name, e.g. wm-20241114). */
export const showsInactive = (live: string | null, name: string) => !!live && !!SHOWN_BY_ARCHIVE[live]?.includes(name);

/**
 * Room dressing the broadcast shows that no dump has, rebuilt from the archive video (approved by the user 2026-12-24;
 * docs/data-not-from-the-dump.md): live/recon/<name>.glb, placed in Unity world space by the file itself.
 *
 * recon_ema_clubroom: an ema hanging on the club room's back pillar (3d_stage_03) from 2024-12-30 to 2025-02-06. Its
 * place is where rays from the fixed cameras through its pixels meet the pillar's face (z -1.25, 1.40-1.61 m up); its
 * picture is the per-pixel median of 302 frames of five streams warped onto that quad, cut out to the plaque and its
 * string. Shown where the archive has it on the pillar; wm-20250116, -0118 and -0120 cover the spot (left out), and it
 * is gone by 2025-02-20.
 */
const RECON_BY_ARCHIVE: Record<string, readonly string[]> = {
  "wm-20241230": ["recon_ema_clubroom"],
  "wm-20250113": ["recon_ema_clubroom"],
  "wm-20250124": ["recon_ema_clubroom"],
  "wm-20250129": ["recon_ema_clubroom"],
  "wm-20250206": ["recon_ema_clubroom"],
};

/**
 * Venue materials a stream's broadcast shows lit where the game's own scene draws them dark, drawn as the plain lightbake
 * output instead (base × vertex colour × _Default_LightMap, as the hall's walls are: no URP Lit, no light layers;
 * createLightbakeMaterial's `unlit`). Approved by the user 2026-12-25, #535; docs/data-not-from-the-dump.md.
 *
 * wm-20241128 (3d_stage_31, the hall's With×MEETS copy): the stage floor (RS_LightBake_Ref) shows only its probe's
 * reflection, near-black, in Unity as in the viewer; no timeline lights it in this stream, and the broadcast shows lit
 * wood. Drawn this way it's about 1.7× brighter and yellower than the broadcast, kept as is (the user's pick).
 */
const PLAIN_BY_ARCHIVE: Record<string, readonly string[]> = {
  "wm-20241128": ["Sc_bg026_stage_floor"],
};

/** Whether the venue material `material` is drawn as the plain lightbake output in `live` (PLAIN_BY_ARCHIVE). */
export const plainByArchive = (live: string | null, material: string) => !!live && !!PLAIN_BY_ARCHIVE[live]?.includes(material);

/** The rebuilt pieces of dressing `live`'s broadcast shows (RECON_BY_ARCHIVE), by file name under live/recon/. */
export const reconByArchive = (live: string | null): readonly string[] => (live && RECON_BY_ARCHIVE[live]) || [];
