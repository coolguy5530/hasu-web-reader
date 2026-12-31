import type { CampusLine, CampusNpc, CampusTalk } from "./npcs";

/**
 * The minigames' hosts (port plan item 31, hasu-campus M10e; a port of the Unity walk's MinigameHosts.cs, composed there:
 * docs/data-not-from-the-dump.md): a member by each minigame's way in asks you along. Kozue in the club room for the
 * tea, Kaho beside her door in the dorm corridor for the boxes, Rurino and Kosuzu by the lake for the fishing and the
 * rafting. Walking as the host, another takes her place (Sayaka, Hime, Sayaka; Kozue has none). Talking to her (E) plays
 * her lines in the story's message window with her expressions, unvoiced; the last line offers the minigame (Start) or
 * Not now. The first talk with a host in a walk has her three lines, later ones her one-line invitation (HostVisits).
 * Out of the minigame she's offered, you come back out 1.4 m in front of her, facing her. No three.js here, so it's
 * tested on its own (hosts.test.mjs).
 *
 * The lines are the Unity walk's (the game has no such scenes), in Japanese and English; the expressions are her
 * EmotionData's own. Each host stands in her standing motion from data/campus/npcs.json (Kozue, who isn't in it, in the
 * usual standing one).
 */

/** One line: her expression (an EmotionData emotion's name), the Japanese and the English. */
export interface Say {
  e: string;
  ja: string;
  en: string;
}

/** Who hosts: her character id, names (English, and as the message window writes it), standing motion and lines. */
export interface Cast {
  cid: number;
  name: string;
  ja: string;
  idle: string;
  first: Say[];
  again: Say[];
}

/**
 * Where a host stands: `out` m from one of her place's doors towards the place's own spawn (where you come in), then on
 * the open floor nearest that; or a point in the place's space (the campus's: glTF's, the Unity walk's with x negated).
 */
export type HostAt = { door: string; out: number } | { x: number; y: number; z: number };

/** A minigame's host: the minigame (its place id), the place she stands in, where, who, and the offer's words. */
export interface Host {
  place: string;
  parent: string;
  at: HostAt;
  primary: Cast;
  backup?: Cast;
  /** The Start pill's words and the prompt's second half ("Go fishing"). */
  offer: string;
}

/** How far in front of her host she comes back out of a minigame (m). */
export const HOST_FRONT = 1.4;

const EGAO = "NORMAL_EGAO", NIKKORI = "NORMAL_NIKKORI", HOHOEMI = "NORMAL_HOHOEMI", TUUJO = "NORMAL_TUUJO";
const YARUKI = "ADV_YARUKI", KOMARI = "ADV_KOMARIEGAO", AWATERU = "ADV_AWATERU";
const say = (e: string, ja: string, en: string): Say => ({ e, ja, en });

// (the hosts' names as the roster has them: data/campus/npcs.json; Kozue as Tea's cast has her)
const kaho = (first: Say[], again: Say[]): Cast => ({ cid: 1031, name: "Kaho", ja: "花帆", idle: "mot_00_01600", first, again });
const sayaka = (first: Say[], again: Say[]): Cast => ({ cid: 1032, name: "Sayaka", ja: "さやか", idle: "mot_00_00010", first, again });
const rurino = (first: Say[], again: Say[]): Cast => ({ cid: 1033, name: "Rurino", ja: "瑠璃乃", idle: "mot_00_00240", first, again });
const kosuzu = (first: Say[], again: Say[]): Cast => ({ cid: 1042, name: "Kosuzu", ja: "小鈴", idle: "mot_00_01621", first, again });
const hime = (first: Say[], again: Say[]): Cast => ({ cid: 1043, name: "Hime", ja: "姫芽", idle: "mot_00_30032", first, again });
const kozue = (first: Say[], again: Say[]): Cast => ({ cid: 1021, name: "Kozue", ja: "梢", idle: "mot_00_00010", first, again });

export const HOSTS: readonly Host[] = [
  // the lake's two by the outfield track's far end, where the Unity walk's discs stood, 5.7 m apart (more than two talk
  // ranges), facing back towards the campus (its points with x negated: the campus's glTF space)
  {
    place: "fishing", parent: "campus", at: { x: -165.0, y: -16.6, z: -34.5 }, offer: "Go fishing",
    primary: rurino([
      say(EGAO, "あっ、ちょうどいいところに！　今ね、蓮ノ湖の桟橋まで釣りに行こうとしてたんだー。",
        "Oh, perfect timing! I was just about to head down to the Lake Hasu pier to do some fishing."),
      say(YARUKI, "けっこう大きな魚も釣れるらしいんだよ？　アタリが来たらタイミングよく引き上げるのがコツなんだって！",
        "Word is there are some pretty big fish out there, too! The trick is timing your pull right when you get a bite."),
      say(NIKKORI, "ねぇねぇ、よかったらるりと一緒に釣り勝負しない？",
        "Hey, wanna come fishing with me and see how much we can catch?"),
    ], [
      say(EGAO, "もう一回、蓮ノ湖で釣りしよっか！　次はもっと大物狙っちゃうよ〜！",
        "Ready for another round of fishing at Lake Hasu? Let's go for an even bigger catch this time!"),
    ]),
    backup: hime([
      say(EGAO, "おっ、おつかれっす！　ちょうど蓮ノ湖の桟橋で釣りしようと思ってたんすよ。",
        "Oh, hey! I was just thinking of heading down to the Lake Hasu pier for a bit of fishing."),
      say(YARUKI, "糸の張り具合を見ながら大物を釣り上げるのって、ちょっとゲームみたいでアツいんすよね！",
        "Watching the line tension while reeling in a big catch feels kinda like a game—it gets pretty intense!"),
      say(NIKKORI, "よかったら一緒にどうっすか？　ハイスコア目指してガンガン釣るっすよ！",
        "Wanna come along? Let's aim for a high score and reel 'em in!"),
    ], [
      say(YARUKI, "また蓮ノ湖で釣りするっすか？　次はレアな大物を狙うっすよ！",
        "Going back for more fishing at Lake Hasu? Let's aim for a rare big one this time!"),
    ]),
  },
  {
    place: "rafting", parent: "campus", at: { x: -159.5, y: -16.6, z: -33.0 }, offer: "Raft across the lake",
    primary: kosuzu([
      say(YARUKI, "あっ、いいところに来てくださいました！　今から、このいかだで蓮ノ湖の対岸まで渡ろうとしているんです！",
        "Oh, you came at just the right time! I'm about to cross all the way to the far shore of Lake Hasu on this raft!"),
      say(KOMARI, "でも、枝のオールでバランスを取りながら漕ぐのが思ったより大変で……うっかりするとひっくり返りそうなんです。",
        "Paddling with a tree branch while keeping balance is tougher than I expected, though... one wrong move and it feels like I'll capsize."),
      say(EGAO, "もしよろしければ、私と一緒に蓮ノ湖を渡るのを手伝っていただけませんか？　ちぇすとー！",
        "If you don't mind, could you help me raft across Lake Hasu? Chesto!"),
    ], [
      say(YARUKI, "もう一度いかだで蓮ノ湖に挑戦ですね！　今度こそ対岸まで一気に渡りきりましょう！",
        "Taking on Lake Hasu by raft again? Let's make it all the way to the far shore this time!"),
    ]),
    backup: sayaka([
      say(HOHOEMI, "お疲れ様です。小鈴さんが用意したいかだで、蓮ノ湖の対岸を目指すところだったんです。",
        "Hello there. I was just about to head for the far shore of Lake Hasu on the raft Kosuzu put together."),
      say(TUUJO, "左右のバランスを崩さないように落ち着いて漕ぐのが大切ですね。無茶をすると枝も折れてしまいますし。",
        "The key is to stay steady and keep your balance from side to side—push too hard and the branch will snap."),
      say(EGAO, "よろしければ、一緒に湖を渡ってみませんか？",
        "Would you like to try crossing the lake together?"),
    ], [
      say(HOHOEMI, "もう一度いかだで渡りますか？　今度はさらにいいタイムを目指しましょう。",
        "Ready to cross by raft again? Let's aim for an even better time."),
    ]),
  },
  // the reference's club room (D1): 2.8 m in from its door to the 2F hallway, on the free floor before its tables, clear
  // of the door's reach (hasu-campus #196: the Unity walk's Kozue stood 0.5 m from the club room's way out)
  {
    place: "tea", parent: "clubroom_default", at: { door: "L11", out: 2.8 }, offer: "Make tea",
    primary: kozue([
      say(HOHOEMI, "あら、ちょうどよかったわ。もうすぐみんなが部室に集まるから、お茶の支度をしていたところなの。",
        "Oh, what good timing. Everyone will be gathering in the club room soon, so I was just getting the tea ready."),
      say(EGAO, "それぞれ好みの量があるから、こぼさないように気を付けながら丁寧に注いであげてね。",
        "Everyone likes a slightly different amount in their cup, so be sure to pour carefully without letting it overflow."),
      say(HOHOEMI, "よければ、みんなにお茶を淹れるのを手伝ってくれるかしら？",
        "Would you lend me a hand brewing tea for everyone?"),
    ], [
      say(EGAO, "またお茶を淹れてくれるのね。さあ、みんなの分を美味しく準備しましょうか。",
        "Ready to brew another round of tea? Let's prepare a lovely cup for everyone."),
    ]),
  },
  // the reference's dorm corridor: beside Kaho's door (23), 1.6 m out from it towards the corridor's middle and its
  // entrance, clear of its reach and of the next door's
  {
    place: "boxes", parent: "dorm_corridor_day", at: { door: "door23", out: 1.6 }, offer: "Help Kaho move in",
    primary: kaho([
      say(AWATERU, "うぅ〜、引っ越しの段ボールがこんなに届いちゃったよ……！　ひとりじゃとても運びきれない〜！",
        "Uwah, so many moving boxes showed up...! There's no way I can carry all of these on my own!"),
      say(EGAO, "小さい箱と大きい箱を分けて、崩れないようにうまく積んでいきたいんだよね。",
        "I want to sort the small boxes and the big double ones into separate stacks so nothing topples over."),
      say(NIKKORI, "ねぇ、よかったら私の部屋まで箱を運ぶの手伝ってくれる？",
        "Hey, would you help me carry my boxes into my room?"),
    ], [
      say(EGAO, "まだ段ボール残ってるんだー！　もう一回、一緒に運んでくれる？",
        "There are still boxes left! Ready to help me carry another batch?"),
    ]),
    backup: sayaka([
      say(HOHOEMI, "あ、お疲れ様です。花帆さんの引っ越し荷物が廊下まで山積みになっていて、ちょうど片付けようとしていたところなんです。",
        "Oh, hello. Kaho's moving boxes have piled up out here in the corridor, and I was just about to start bringing them in."),
      say(TUUJO, "普通の箱と二段の箱をきちんと分けて積まないと、せっかく運んでも崩れてしまいますからね。",
        "We'll need to keep the single boxes and double boxes sorted neatly, or the stacks will topple over."),
      say(EGAO, "もしお時間があれば、お部屋に運ぶのを手伝っていただけませんか？",
        "If you have a moment, could you help me carry them into her room?"),
    ], [
      say(HOHOEMI, "まだ荷物がありますね。もう一度、一緒に運び入れましょうか。",
        "There are still more boxes to move. Shall we bring in another round together?"),
    ]),
  },
];

/** The hosts standing in a place, of the minigames there are (`can`: the walk's registered ones). */
export const hostsIn = (place: string, can: (minigame: string) => boolean) => HOSTS.filter((h) => h.parent === place && can(h.place));

/** Who hosts for you: her, unless you're walking as her (then her backup, where she has one). */
export const hostFor = (h: Host, playerCid: number | undefined): Cast => (playerCid === h.primary.cid && h.backup ? h.backup : h.primary);

/** The prompt by her: who and what ("Talk to Rurino · Go fishing"). */
export const hostPrompt = (h: Host, c: Cast) => `Talk to ${c.name} · ${h.offer}`;

/**
 * Her talk: her first lines, or (`again`) her one-line invitation; each line hers, with her expression as its cue and no
 * voice, motion or shot. Not from a story: no part (`p` -1) or line for the reader.
 */
export function hostTalk(c: Cast, again: boolean): CampusTalk {
  const lines = (again ? c.again : c.first).map((s): CampusLine => [s.ja, s.en, null, c.cid, { [c.cid]: { e: s.e } }, null]);
  return { p: -1, l: 0, lines };
}

/** Her as a member to meet (the message window's speaker and the build's costume): no talks of her own. */
export const hostMember = (c: Cast, at: { x: number; y: number; z: number }, yaw: number): CampusNpc =>
  ({ cid: c.cid, name: c.name, ja: c.ja, zone: "", at: [at.x, at.y, at.z], yaw: (yaw * 180) / Math.PI, idle: c.idle, talks: [] });

/** Which hosts you've talked to in this walk (a minigame and who hosted it): the next talk with one is her invitation. */
export class HostVisits {
  private met = new Set<string>();
  has(h: Host, c: Cast) {
    return this.met.has(`${h.place}:${c.cid}`);
  }
  meet(h: Host, c: Cast) {
    this.met.add(`${h.place}:${c.cid}`);
  }
}

type Flat = { x: number; y: number; z: number };

/** The walk's facing (rad, 0 faces +z) from one point towards another. */
const toward = (from: Flat, to: Flat) => Math.atan2(to.x - from.x, to.z - from.z);

/**
 * Where a host stands and faces, and where you come back out of her minigame (HOST_FRONT in front of her, facing her),
 * in her place's space: from her door (`doors`, the place's, with their reach) towards `spawn` (where you come in), or
 * her point; each on the open floor `openSpot` finds nearest. She faces `spawn` (as the Unity walk's hosts faced where you
 * come in), or her door where she'd be on top of the spawn. Null where her door isn't in the place.
 */
export function hostSpot(at: HostAt, doors: readonly { id: string; at: Flat; radius: number }[], spawn: Flat, openSpot: (p: Flat) => Flat):
  { spot: Flat; yaw: number; front: Flat; frontYaw: number } | null {
  let want: Flat;
  let door: Flat | null = null;
  if ("door" in at) {
    const d = doors.find((x) => x.id === at.door);
    if (!d) return null;
    door = d.at;
    const dx = spawn.x - d.at.x, dz = spawn.z - d.at.z, l = Math.hypot(dx, dz) || 1;
    want = { x: d.at.x + (dx / l) * at.out, y: d.at.y, z: d.at.z + (dz / l) * at.out };
  } else want = at;
  const spot = openSpot(want);
  const yaw = Math.hypot(spawn.x - spot.x, spawn.z - spot.z) > 0.3 || !door ? toward(spot, spawn) : toward(spot, door);
  const front = openSpot({ x: spot.x + Math.sin(yaw) * HOST_FRONT, y: spot.y, z: spot.z + Math.cos(yaw) * HOST_FRONT });
  return { spot, yaw, front, frontYaw: toward(front, spot) };
}
