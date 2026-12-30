import { dataUrl } from "../remoteAssets";

/**
 * One card's page data (public/data/cards/<series>.json, scripts/card_details.py; docs/card-viewer.md): its training
 * stages with their levels and stats, the skills of both game modes at every level, its voice lines and movies, and
 * how it was given out besides the gacha.
 */

export interface CardStage {
  /** EvolveTimes: 0 before training, 1–4 after each */
  e: number;
  /** the stage's level range as the game interpolates over it (GetLevelBoundaries): the previous stage's top level to
   * its own (1 for a card's first stage; 0 for an LR's, from its Evolution0_MaxLevel) */
  lv: [number, number];
  /** スマイル, ピュア, クール, メンタル at the bottom of the range and at the top */
  s0: number[];
  s1: number[];
  /** School Idol Stage: スペシャルアピール, スキル, 特性 (skill keys) */
  sis: (string | null)[];
  /** rhythm game: センタースキル, スキル, センター特性 */
  rg: (string | null)[];
}

export interface CardSkill {
  /** name */
  n: string;
  /** icon (icon_skill_<i>, School Idol Stage skills only) */
  i?: number;
  /** text at each level (one entry when every level reads the same); numbers between $…$ */
  t: string[];
  /** AP: one value, or one per level */
  ap?: number | number[];
  /** an EX スペシャルアピール */
  ex?: 1;
}

/** Compact timed subtitle entry for one phrase of a card voice line (scripts/align_card_voices.py):
 * - Single-phrase cue: `[start, end]` or `[start, end, speakerCid]` (uses full `voiceText[cue]` / `voiceEn[cue]`)
 * - Multi-phrase cue:  `[start, end, ja, en]` or `[start, end, ja, en, speakerCid]` */
export type VoiceSubEntry =
  | [number, number]
  | [number, number, number]
  | [number, number, string, string]
  | [number, number, string, string, number];

export interface VoiceSubCue {
  s: number;
  e: number;
  ja: string;
  en: string;
  c: number | null;
}

export interface CardDetail {
  style: number;
  mood: number;
  stages: CardStage[];
  skills: Record<string, CardSkill>;
  /** voice cues in the card's bank, with stylevoices' name where it has one, and 1 where the file is the gacha's */
  voices?: [string, string | null, 1?][];
  voiceLen?: Record<string, number>;
  /** Japanese voice line transcriptions keyed by cue (irodori-drop.com / wikiwiki.jp/llll_wiki) */
  voiceText?: Record<string, string>;
  /** English translations of card voice lines keyed by cue (LLLLVoices ginkle.top human TLs + AI fills) */
  voiceEn?: Record<string, string>;
  /** cues in `voiceEn` sourced from LLLLVoices (human fan translation) rather than AI */
  voiceEnHuman?: string[];
  /** Forced-aligned subtitle timings per voice cue (scripts/align_card_voices.py) */
  voiceSubs?: Record<string, VoiceSubEntry[]>;
  /** has a training movie (picture_ur_training) */
  training?: 1;
  movies?: string[];
  gp?: { cost: number; from: string }[];
  tickets?: { name: string; en?: string; from: string; to?: string }[];
  firstGacha?: string;
  /** English card title and skill templates ({n} = the game's n-th number at the chosen level) for both game modes.
   * `src` lists the translation sources used on this card's skills: "s" the site's own (School Idol Stage, scripts/translate_stage_text.py),
   * "k" kachagain, "l" linkura-master-translation, "e" site fill. A skill whose higher levels add a clause has a template per run of
   * levels: [from level, template][]. `a` marks English written with AI ("s" and "e"), which the page labels. */
  en?: { name: string; skills: Record<string, { n: string; t: string | [number, string][]; a?: 1 }>; src?: string[] };
}

const cache = new Map<number, Promise<CardDetail>>();
export function loadCardDetail(series: number): Promise<CardDetail> {
  let p = cache.get(series);
  if (!p) {
    p = fetch(dataUrl(`cards/${series}.json`)).then((r) => {
      if (!r.ok) throw new Error(`cards/${series}.json: HTTP ${r.status}`);
      return r.json() as Promise<CardDetail>;
    });
    p.catch(() => cache.delete(series));
    cache.set(series, p);
  }
  return p;
}

/**
 * A stat at a level, as the game computes it (UserOwnCard.CalculateParam, 5.1.0 RVA 0x46F5A30): from the stage's
 * initial value, the rest of the way to its top value in proportion to the level within the stage's range
 * (GetLevelBoundaries, 0x46F5B64), rounded up; a stage whose range is empty keeps its initial value.
 */
export function statAt(stage: CardStage, i: number, level: number): number {
  const [lo, hi] = stage.lv;
  const a = stage.s0[i];
  const b = stage.s1[i];
  if (hi === lo) return a;
  return a + Math.ceil(((b - a) / (hi - lo)) * (level - lo));
}

export const skillLevels = (s: CardSkill) => Math.max(s.t.length, Array.isArray(s.ap) ? s.ap.length : 1);
export const textAt = (s: CardSkill, level: number) => s.t[Math.min(level, s.t.length) - 1];
export function apAt(s: CardSkill, level: number): number | undefined {
  if (s.ap === undefined) return undefined;
  return Array.isArray(s.ap) ? s.ap[Math.min(level, s.ap.length) - 1] : s.ap;
}

/** A text's pieces: plain text, and the game's numbers ($…$, drawn highlighted). */
export function textParts(text: string): { text: string; num: boolean }[] {
  return text.split("$").map((t, i) => ({ text: t, num: i % 2 === 1 })).filter((p) => p.text);
}

/** A skill's English at a level (the site's own for School Idol Stage, linkura's for the rhythm game): its template with the game's numbers at that level (just the number:
 * the template has its own "%" or "pt"), or null where there's no English for it. */
export function englishAt(detail: CardDetail, key: string, level: number): { name: string; parts: { text: string; num: boolean }[] } | null {
  const en = detail.en?.skills[key];
  const skill = detail.skills[key];
  if (!en || !skill) return null;
  // full-width digits made ASCII, as scripts/translate_stage_text.py reads them; five digits or more get thousands
  // separators, as its grouped() gives the numbers in the template
  const nums = (textAt(skill, level).normalize("NFKC").match(/\$[^$]*\$/g) ?? [])
    .map((n) => n.match(/\d+(?:\.\d+)?/)?.[0] ?? n.slice(1, -1))
    .map((n) => (/^\d{5,}$/.test(n) ? Number(n).toLocaleString("en-US") : n));
  let t = typeof en.t === "string" ? en.t : en.t[0][1];
  if (typeof en.t !== "string") for (const [from, run] of en.t) if (level >= from) t = run;
  const parts: { text: string; num: boolean }[] = [];
  let last = 0;
  const re = /\{(\d+)\}|\{\{|\}\}/g;
  let m: RegExpExecArray | null;
  let plain = "";
  while ((m = re.exec(t))) {
    plain += t.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[1] === undefined) {
      plain += m[0][0];
      continue;
    }
    if (plain) parts.push({ text: plain, num: false });
    plain = "";
    parts.push({ text: nums[Number(m[1])] ?? "?", num: true });
  }
  plain += t.slice(last);
  if (plain) parts.push({ text: plain, num: false });
  return { name: en.n, parts };
}

export const skillIcon = (id: number) => `/assets/gacha/icon/skill/${id}.webp`;
export const styleIcon = (n: number) => `/assets/gacha/icon/style/${n}.webp`;
export const moodIcon = (n: number) => `/assets/gacha/icon/mood/${n}.webp`;
export const memberSymbol = (chara: number) => `/assets/gacha/icon/member/${chara}.webp`;
export const trainingMovie = (series: number, part: "in" | "loop") => `/assets/gacha/ur-training/${series}_${part}.mp4`;
/** A voice line: the gacha's two lines of a card that was in a gacha are the gacha's own files (export_gacha_sound.py),
 * the rest are scripts/export_card_voices.py's. */
export const voiceUrl = (series: number, [cue, , gacha]: [string, string | null, 1?]) =>
  gacha ? `/assets/gacha/voice/${series}_${cue.slice(-1)}.webm` : `/assets/gacha/card-voice/${series}/${cue}.webm`;

/** Expand a card cue's compact `voiceSubs` entries into timed subtitle cues, falling back to a single full-clip cue. */
export function voiceCuesFor(detail: CardDetail | null, cue: string, defaultCid: number | null): VoiceSubCue[] {
  if (!detail) return [];
  const fullJa = detail.voiceText?.[cue] ?? "";
  const fullEn = detail.voiceEn?.[cue] ?? "";
  if (!fullJa && !fullEn) return [];
  const raw = detail.voiceSubs?.[cue];
  if (!raw?.length) {
    const dur = detail.voiceLen?.[cue] ?? 10;
    return [{ s: 0, e: dur, ja: fullJa, en: fullEn, c: defaultCid }];
  }
  return raw.map((row) => {
    if (typeof row[2] === "string") {
      return {
        s: row[0],
        e: row[1],
        ja: row[2],
        en: (row[3] as string) ?? "",
        c: typeof row[4] === "number" ? row[4] : defaultCid,
      };
    }
    return {
      s: row[0],
      e: row[1],
      ja: fullJa,
      en: fullEn,
      c: typeof row[2] === "number" ? row[2] : defaultCid,
    };
  });
}
