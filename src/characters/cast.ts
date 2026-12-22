import { BACKGROUND_NUMBERS } from "./backgrounds";

/**
 * The cast as the game lists them: units from the masterdata's units.tsv and unitcharacters.tsv (101-103 and 105;
 * 100, 104 and 201 are the whole club), full names from characters.tsv. Maika and Aoi (masterdata 1054 and 1055,
 * their costumes filed under 9012 and 9013) are in no unit; the 106th term is theirs.
 *
 * Their pictures are the game's own sprites (live/ui/chara/): the member select card `image_chara_face_<id><term>`
 * (the 105th term's, 050: the game's last roster; for the 102nd term, who graduated, the 104th term's, 040, their
 * uniform art as the official site shows them, rather than their graduation art), the name plate
 * `learning_member_name_<id>` (none for Maika and Aoi) and the unit logos `image_unit_logo_<unit>`.
 *
 * `motionName` is how the story motions' metadata (3d/metadata/motions.json `characters`) writes each of them.
 * `pose` is the standing pose the viewer opens on: her own `<name>汎用` story motion the scripts use most (motions.json
 * counts, 2026-12-17: Kaho's 30011 in 748 lines), or for Izumi, Ceras, Maika and Aoi, who have none, the shared
 * `立ち汎用` pose the costume picker gives them.
 */
export interface CastMember {
  cid: number;
  ja: string;
  en: string;
  motionName: string;
  /** The member select card's sprite id. */
  card: string;
  /** The game has her name plate. */
  plate: boolean;
  /** Her standing pose, mot_00_<pose>. */
  pose: number;
}

export const UNITS: { ja: string; en: string; logo: string | null; members: CastMember[] }[] = [
  {
    ja: "スリーズブーケ", en: "Cerise Bouquet", logo: "101", members: [
      { cid: 1021, ja: "乙宗 梢", en: "Kozue Otomune", motionName: "梢", card: "1021040", plate: true, pose: 30030 },
      { cid: 1031, ja: "日野下 花帆", en: "Kaho Hinoshita", motionName: "花帆", card: "1031050", plate: true, pose: 30011 },
      { cid: 1041, ja: "百生 吟子", en: "Ginko Momose", motionName: "吟子", card: "1041050", plate: true, pose: 30081 },
    ],
  },
  {
    ja: "DOLLCHESTRA", en: "DOLLCHESTRA", logo: "102", members: [
      { cid: 1022, ja: "夕霧 綴理", en: "Tsuzuri Yugiri", motionName: "綴理", card: "1022040", plate: true, pose: 30040 },
      { cid: 1032, ja: "村野 さやか", en: "Sayaka Murano", motionName: "さやか", card: "1032050", plate: true, pose: 30022 },
      { cid: 1042, ja: "徒町 小鈴", en: "Kosuzu Kachimachi", motionName: "小鈴", card: "1042050", plate: true, pose: 30090 },
    ],
  },
  {
    ja: "みらくらぱーく！", en: "Mira-Cra Park!", logo: "103", members: [
      { cid: 1023, ja: "藤島 慈", en: "Megumi Fujishima", motionName: "慈", card: "1023040", plate: true, pose: 30063 },
      { cid: 1033, ja: "大沢 瑠璃乃", en: "Rurino Osawa", motionName: "瑠璃乃", card: "1033050", plate: true, pose: 30051 },
      { cid: 1043, ja: "安養寺 姫芽", en: "Hime Anyoji", motionName: "姫芽", card: "1043050", plate: true, pose: 30103 },
    ],
  },
  {
    ja: "Edel Note", en: "Edel Note", logo: "105", members: [
      { cid: 1051, ja: "桂城 泉", en: "Izumi Katsuragi", motionName: "泉", card: "1051050", plate: true, pose: 30111 },
      { cid: 1052, ja: "セラス 柳田 リリエンフェルト", en: "Ceras Yanagida Lilienfeld", motionName: "セラス", card: "1052050", plate: true, pose: 30120 },
    ],
  },
  {
    ja: "106期", en: "106th term", logo: null, members: [
      { cid: 9012, ja: "錦上 マイカ", en: "Maika Kinjo", motionName: "マイカ", card: "1054050", plate: false, pose: 30111 },
      { cid: 9013, ja: "令沢 葵", en: "Aoi Reisawa", motionName: "葵", card: "1055050", plate: false, pose: 30111 },
    ],
  },
];

export const CAST: CastMember[] = UNITS.flatMap((u) => u.members);
export const castMember = (cid: number): CastMember | undefined => CAST.find((m) => m.cid === cid);
export const unitOf = (cid: number) => UNITS.find((u) => u.members.some((m) => m.cid === cid));

/** Her standing pose by its motion's name (intro: it opens with its @a, the move into the pose). */
export function signatureOf(cid: number): { id: string; intro: boolean } {
  return { id: `mot_00_${castMember(cid)?.pose ?? 30111}`, intro: true };
}

const CHARA_UI = "/assets/live/ui/chara";
export const cardUrl = (m: CastMember) => `${CHARA_UI}/image_chara_face_${m.card}.webp`;
export const plateUrl = (m: CastMember) => (m.plate ? `${CHARA_UI}/learning_member_name_${m.cid}.webp` : null);
/** A unit's logo; "gacha": its white version from the gacha banners (exported for DOLLCHESTRA, for dark pages). */
export const unitLogoUrl = (logo: string, kind: "unit" | "gacha" = "unit") => `${CHARA_UI}/image_${kind === "gacha" ? "gacha_" : ""}unit_logo_${logo}.webp`;

/**
 * Story backgrounds to pick from: all of them, the ones the story scripts show most first (backgrounds.ts, counted over
 * public/data/scenarios' bgId; 015, the club room's door, in 7188 lines). The picker shows the first TOP_BACKGROUNDS
 * until asked for all. The viewer opens on 015.
 */
export const BACKGROUNDS = BACKGROUND_NUMBERS.map((n) => `story_bg_image_${n}`);
export const TOP_BACKGROUNDS = 24;
export const DEFAULT_BACKGROUND = BACKGROUNDS[0];
/** No background at all (View → Background): the stage shows a checkerboard, and Save PNG is see-through. */
export const TRANSPARENT_BACKGROUND = "transparent";
