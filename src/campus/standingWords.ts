/**
 * The words a motion's description (3d/metadata/motions.json) leaves it out of the campus walk's talks by (standing.ts).
 *
 * Seated: 着座, 座る, 座り (体育座り), 座ったまま, に座って, but not に座っている人 (someone else sits; she stands). Walking:
 * 歩, but not 一歩 or 二歩 (a step or two: she stays standing, maybe a step off her spot). Running: 走, 駆け. Lying: 寝,
 * 仰向け, うつぶせ; falling or lying down (hasu-campus #208, the user's OK 2026-12-30): 倒れ込, 倒れこ, 倒れる, ゴロゴロ, 膝枕
 * (her head on someone's lap); seated with something on her lap: 膝上 (not 膝に手を当ててかがむ, a crouch she stands in). Then
 * (the user, 2026-12-30): falls, 転倒, 転ぶ, 転ん (not 転びそうになる, she only nearly falls); spread-eagle on the floor, 大の字,
 * 上半身を起こ (sitting up from it); seated against the next one, 肩に頭を乗せ; kneeling, 膝立ち, 膝をつ. But Kosuzu's
 * 小鈴アイドルステップから転ぶ (90180, 90181) plays, with Sayaka's さやかアイドルステップから支える catching her (the user,
 * 2026-12-30: both play): CAUGHT. (No lookbehind: Safari before 16.4 can't parse one, and the walk is for phones.)
 */
const NOT_STANDING_WORDS = /着座|座る|座り|座ったまま|に座って(?!いる人|る人)|(?:^|[^一二])歩|走|駆け|寝|仰向け|うつ伏せ|うつぶせ|倒れ込|倒れこ|倒れる|ゴロゴロ|膝枕|膝上|転倒|転ぶ|転ん|大の字|上半身を起こ|肩に頭を乗せ|膝立ち|膝をつ/;

/** A fall that's played: Kosuzu's idol step, Sayaka catching her (90180–90183). */
const CAUGHT = /アイドルステップから転ぶ/;

/** Whether a motion's description says she isn't standing in it. */
export const describesNotStanding = (description: string) => NOT_STANDING_WORDS.test(description) && !CAUGHT.test(description);
