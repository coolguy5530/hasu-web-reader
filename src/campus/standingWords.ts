/**
 * The words a motion's description (3d/metadata/motions.json) leaves it out of the campus walk's talks by (standing.ts).
 *
 * Seated: 着座, 座る, 座り (体育座り), 座ったまま, に座って, but not に座っている人 (someone else sits; she stands). Walking:
 * 歩, but not 一歩 or 二歩 (a step or two: she stays standing, maybe a step off her spot). Running: 走, 駆け. Lying: 寝,
 * 仰向け, うつぶせ; falling or lying down (hasu-campus #208, the user's OK 2026-12-30): 倒れ込, 倒れこ, 倒れる, ゴロゴロ, 膝枕
 * (her head on someone's lap); seated with something on her lap: 膝上 (not 膝に手を当ててかがむ, a crouch she stands in). Then
 * (the user, 2026-12-30): falls, 転倒, 転ぶ, 転ん (not 転びそうになる, she only nearly falls); spread-eagle on the floor, 大の字,
 * 上半身を起こ (sitting up from it); seated against the next one, 肩に頭を乗せ; kneeling, 膝立ち, 膝をつ. (No lookbehind:
 * Safari before 16.4 can't parse one, and the walk is for phones.) Some motions the words catch play anyway: PLAYED_ANYWAY.
 */
const NOT_STANDING_WORDS = /着座|座る|座り|座ったまま|に座って(?!いる人|る人)|(?:^|[^一二])歩|走|駆け|寝|仰向け|うつ伏せ|うつぶせ|倒れ込|倒れこ|倒れる|ゴロゴロ|膝枕|膝上|転倒|転ぶ|転ん|大の字|上半身を起こ|肩に頭を乗せ|膝立ち|膝をつ/;

/** Whether a motion's description says she isn't standing in it. */
export const describesNotStanding = (description: string) => NOT_STANDING_WORDS.test(description);

/**
 * Motions the words catch that play anyway, by id: Kosuzu's 小鈴アイドルステップから転ぶ (mot_00_90180, 90181), which Sayaka's
 * さやかアイドルステップから支える (90182, 90183, never caught) catches in their talk (the user, 2026-12-30: both play).
 */
export const PLAYED_ANYWAY: ReadonlySet<string> = new Set(["mot_00_90180", "mot_00_90181"]);

/** The motions of the game's list left out of talks and chats: described as not standing, less PLAYED_ANYWAY. */
export function notStandingIds(list: readonly { id: string; description?: string }[]): Set<string> {
  return new Set(list.filter((m) => describesNotStanding(m.description ?? "") && !PLAYED_ANYWAY.has(m.id)).map((m) => m.id));
}
