/**
 * Calls for the Fes×LIVE karaoke songs (mix.ts): every songId in a karaoke.json has a state here, so a song without
 * calls is a decision (no-call, offbeat claps only) or a known gap (unknown), never a silent absence.
 *
 * From fan guides written for real lives (MIX_SOURCES), copied with their wording; a chant the guides disagree on is a
 * `slot` with alternatives. Tiers: mainstream = what call guides that skip MIX keep; established = the standard MIX and
 * 口上 forms a guide places; hardcore = joke MIX (train lines, food, puns) and calls a guide says not to do, kept here but
 * in neither view (Calls, Calls + MIX) since 2026-12-19 (ド！ド！ド！'s ラスサビ2 可変3連MIX excepted: established, the user's
 * call, 2026-12-27). A placement's layer picks the view: `call` (during the singing)
 * shows in both, `mix` (the chants in the gaps) only in Calls + MIX.
 * Vulgar chants and lines naming real people are left out entirely (not even here): where a guide has
 * one, a comment marks the spot. Lyric cues are a few words only, never whole lines. ○○ in 口上 is the unit's short name
 * where the guide leaves it blank.
 */
import type { MixData, MixDef, MixRow, SongMix } from "./mix";

export const MIX_SOURCES: Record<string, { name: string; url: string }> = {
  "hasumix-db": { name: "hasu_mix: Dream Believers", url: "https://note.com/hasu_mix/n/n56718a3c732a" },
  "hasumix-dododo": { name: "hasu_mix: ド！ド！ド！", url: "https://note.com/hasu_mix/n/n9cf7c22b2653" },
  "hasumix-kyun": { name: "hasu_mix: 全方位キュン♡", url: "https://note.com/hasu_mix/n/neaa436e93642" },
  kousotsu: { name: "高卒: 蓮ノ空 mix一覧", url: "https://note.com/nataketake1228/n/n4acf743168a8" },
  onshitsu: { name: "音質派: 蓮ノ空 MIX", url: "https://xn--nzwp98desh.com/post/2025/02/15/11553/" },
  lovelivecall: { name: "ラブライブ！コール", url: "https://lovelivecall.hatenablog.com/" },
  connect: { name: "ハスソラコネクト", url: "https://note.com/hasusoraconnect/n/n333d51b1b7d0" },
};

/** Credited for the codex shape (paired kana/romaji rows) and the counted MIX's beats (its rhythm.json); nothing else is copied. */
export const MIXDEX = { name: "MIXDEX", url: "https://hamproductions.github.io/vibe-code-creations/mixdex/" };

/** The chants' English names and romaji (Taigā, Jinzō, Myōhontusuke…) follow it, where it has the chant (the user, 2026-12-19). */
export const WOTA_DATABASE = { name: "Wota Database (Midnight Aerie, Ashes, Dracil)", url: "https://tinyurl.com/WotaDatabase" };

const r = (ja: string, romaji: string): MixRow => ({ ja, romaji });

const b = (row: MixRow, beats: NonNullable<MixRow["beats"]>, rest?: number): MixRow => ({ ...row, beats, ...(rest ? { rest } : {}) });

// counted in beats (the user, 2026-12-19): うりゃおい×4 two bars, five claps a bar, しゃー行くぞ a bar, then the MIX's 16
// beats, ending as the next verse starts. Its words fall on beats 2 and 4 (a beat's rest first), and the last one starts
// on the last bar's 2nd beat with its second half held to the verse (ジャー|ジャー, 化|繊). Within that, each syllable
// and clap is on MIXDEX's beat for it (rhythm.json, measured from recordings; the user, 2026-12-27): a part per
// syllable, the gaps as rests (0.1 beat or less folded into the word), so タイ|ガー swings (ガー on the beat's last quarter)
// and アイヌ語's ミョーホントゥスケ takes the whole last bar.
/** A MIX word: said on its beat, then a beat's rest. */
const ON = [1, -1];

// the claps on 1, 2, 2&, 3, 4; しゃー held from 1, 行くぞ from 3
const CLAPS = [0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, -0.5];
const URYAOI = b(r("うりゃおい×4 👏👏👏👏👏 しゃー 行くぞ", "Uryaoi×4 👏👏👏👏👏 Shā! Ikuzo!"), [8, CLAPS, 2, [0.5, 0.5, 1]]);
const MOE = b(r("萌え萌えキュン×3 しゃー 行くぞ", "Moemoe-kyun×3 Shā! Ikuzo!"), [12, 2, [0.5, 0.5, 1]]);

const STANDARD_ROWS = [
  b(r("タイガー ファイヤー サイバー ファイバー", "Taigā! Faiyā! Saibā! Faibā!"), [[0.75, 0.66, -0.59], [0.75, 0.58, -0.67], [0.75, 0.58, -0.67], [0.75, 0.58, -0.67]], 1),
  b(r("ダイバー バイバー ジャージャー", "Daibā! Baibā! Jyā-Jyā!"), [[0.75, 0.66, -0.59], [0.75, 0.66, -0.59], [1, 2]]),
];
const JAPANESE_ROWS = [
  b(r("虎 火 人造 繊維", "Tora! Hi! Jinzō! Seni!"), [[0.5, 0.7, -0.8], [0.7, -1.3], [0.75, 0.7, -0.55], [0.5, 0.7, -0.8]], 1),
  b(r("海女 振動 化繊", "Ama! Shindou! Kasen!"), [[0.5, 0.7, -0.8], [0.75, 0.7, -0.55], [0.7, -0.3, 2]]),
];
// 混沌MIX in bars of four (the user, 2026-12-19), counted back from the end of its window: 諸行 木暮 時雨 神楽 a beat each
// on beats 2 and 4; 金剛山 翔襲叉 from the
// next bar's 2nd beat, a beat a syllable (しゃ two, MIXDEX's second a rest); 黒雲 無常 世界混沌 the last two bars, 世界混沌's せ a half-beat pickup
// into the last (かい, こん a beat each, とん two). Before all that, four bars: わ！×6 two beats each on the downbeats,
// then ワールドカオス the 4th bar. The syllables within on MIXDEX's beats, as above: こ|ぐ|れ a quarter beat apart.
const CHAOS_ROWS = [
  b(r("わ！ わ！ わ！ わ！ わ！ わ！ ワールドカオス", "Wā! Wā! Wā! Wā! Wā! Wā! Wārudokaosu!"), [
    [0.7, -1.3],
    [0.7, -1.3],
    [0.7, -1.3],
    [0.7, -1.3],
    [0.7, -1.3],
    [0.7, -1.3],
    [1, 0.7, -0.3, 1, 0.7, -0.3],
  ]),
  b(r("諸行 木暮 時雨 神楽", "Shogyou! Kogure! Shigure! Kagura!"), [[0.5, 0.7, -0.8], [0.25, 0.25, 0.7, -0.8], [0.25, 0.25, 0.7, -0.8], [0.25, 0.25, 0.5]], 1),
  b(r("金剛山 翔襲叉", "Kongousan! Shoushuusha!"), [[1, 0.7, -0.3, 0.7, -0.3], [0.7, -0.3, 0.7, -0.3, 0.7, -1.3]], 1),
];
const CHAOS_END = b(r("黒雲 無常 世界混沌", "Kokūn! Mujō! Sekai-konton!"), [[0.5, 0.7, -0.8], [0.5, 1], [0.5, 1, 1, 2]]);

/** 言いたいことがあるんだよ…: `name` for the guide's ○○, `you` for its second ○○ (some guides say お前). */
function gachikoi(name: [string, string], you: [string, string] = name, tail = true): MixRow[] {
  return [
    r("言いたいことが あるんだよ", "Iitai-koto-ga arundayo!"),
    r(`やっぱり ${name[0]}は かわいいよ`, `Yappari ${name[1]}-wa kawaii-yo!`),
    r("好き好き 大好き やっぱ好き", "Sukisuki daisuki yappa-suki!"),
    r("やっと見つけた お姫様", "Yatto-mitsuketa ohime-sama!"),
    r("俺が 生まれてきた 理由", "Ore-ga umaretekita riyū!"),
    r(`それは ${you[0]}に 出会うため`, `Sore-wa ${you[1]}-ni deau-tame!`),
    r("俺と一緒に 人生 歩もう", "Ore-to-isshoni jinsei ayumou!"),
    r("世界で一番 愛してる", "Sekai-de-ichiban aishiteru!"),
    ...(tail ? [r("あーいーしーてーるー", "A-I-SHI-TE-RU!")] : []),
  ];
}

const MIRAPA: [string, string] = ["みらぱ", "Mirapa"];

export const MIX_DEFS: Record<string, MixDef> = {
  standard: { nameJa: "スタンダードMIX", nameEn: "Standard MIX", leadIn: URYAOI, rows: STANDARD_ROWS },
  "standard-fw": {
    nameJa: "スタンダードMIX",
    nameEn: "Standard MIX (Extended)",
    leadIn: URYAOI,
    // ファイボ ワイパー adds a bar: 20 beats (MIXDEX's one recording of it adds two, ジャージャー held: no room in
    // 全方位キュン♡'s gap)
    rows: [
      STANDARD_ROWS[0],
      b(r("ダイバー バイバー ジャージャー", "Daibā! Baibā! Jyā-Jyā!"), [[0.75, 0.66, -0.59], [0.75, 0.66, -0.59], ON]),
      b(r("ファイボ ワイパー", "Faibō! Waipā!"), [ON, [1, 2]]),
    ],
  },
  japanese: { nameJa: "日本語MIX", nameEn: "Japanese MIX", leadIn: URYAOI, rows: JAPANESE_ROWS },
  "ainu-zenkyou": {
    nameJa: "アイヌ語MIX ゼンキョウ",
    nameEn: "Ainu MIX (Short Version)",
    leadIn: URYAOI,
    rows: [
      b(r("チャペ アペ カラ キナ", "Chape! Ape! Kara! Kina!"), [[0.5, 0.7, -0.8], [0.5, 0.7, -0.8], [0.5, 0.7, -0.8], [0.5, 0.7, -0.8]], 1),
      b(r("ララ トゥスケ ミョーホントゥスケ", "Rara! Tusuke! Myōhontusuke!"), [[0.5, 0.7, -0.8], [0.75, 0.25], [1, 1, 1, 1]]),
    ],
  },
  "myohon-square": {
    nameJa: "ミョーホントゥスケ広場",
    nameEn: "Variable MIX (Myōhontusuke Plaza)",
    rows: [r("ミョーホントゥスケ 化繊飛除去", "Myōhontusuke! Kasen-tobi-jokyo!"), r("ジャージャー ファイボ ワイパー", "Jyā-Jyā! Faibō! Waipā!")],
  },
  "world-chaos": { nameJa: "混沌MIX", nameEn: "World Chaos MIX", rows: [...CHAOS_ROWS, CHAOS_END] },
  "world-chaos-short": { nameJa: "混沌MIX", nameEn: "World Chaos MIX", rows: CHAOS_ROWS },
  "world-chaos-reverse": {
    nameJa: "混沌MIX→逆混沌",
    nameEn: "World Chaos MIX → Reverse World Chaos MIX",
    rows: [
      ...CHAOS_ROWS,
      r("しょ！ しょ！ しょ！ しょ！ しょ！ しょ！ 翔襲叉", "Sho! Sho! Sho! Sho! Sho! Sho! Shoushuusha!"),
      r("金剛山 神楽 時雨 木暮", "Kongousan! Kagura! Shigure! Kogure!"),
      r("諸行 ワールドカオス", "Shogyou! Wārudokaosu!"),
      CHAOS_END,
    ],
  },
  "bismarck-short": {
    nameJa: "ビスマルク口上",
    nameEn: "Bismarck Koujou",
    rows: [
      r("高まるよ 高まるよ", "Takamaru-yo! Takamaru-yo!"),
      r("高まる 低まる ビスマルク", "Takamaru Hikumaru Bisumaruku!"),
      r("シジマール アルシンド", "Shijimaaru! Arushindo!"),
      r("カズダンス ニーハイ オーハイ", "Kazudansu! Nii-hai! O-hai!"),
      r("缶チューハイ ウーロンハイ", "Kan-chuuhai! Ūronhai!"),
      r("ナチュラルハイ アイキャンフライ（跳ぶ）", "Nachuraru-hai! Ai-kyan-furai!(jump)"),
    ],
  },
  "bismarck-full": {
    nameJa: "ビスマルク口上 フル",
    nameEn: "Bismarck Koujou (Full)",
    rows: [
      r("完！ 全！ 聖！ 域！", "Kan! Zen! Sei! Iki!"),
      r("絶対領域 ニーハイ オーハイ", "Zettai-ryōiki! Nii-hai! O-hai!"),
      r("缶チューハイ ウーロンハイ", "Kan-chuuhai! Ūronhai!"),
      r("ナチュラルハイ アップルパイ", "Nachuraru-hai! Appuru-pai!"),
      r("三角チョコパイ エンゼルパイ", "Sankaku-choko-pai! Enzeru-pai!"),
      r("タオパイパイ ファールフライ", "Tao-pai-pai! Fāru-furai!"),
      r("ピッチャーフライ キャッチャーフライ", "Picchā-furai! Kyacchā-furai!"),
      r("センターフライ アイキャンフライ（跳ぶ）", "Sentā-furai! Ai-kyan-furai!(jump)"),
    ],
  },
  // 16 bars, every hit on MIXDEX's beat for it (rhythm.json, measured from ten recordings; the user, 2026-12-27): a part
  // per syllable it times, the gaps it leaves between words as rests (under 0.1 beat folded into the word)
  "kahen-3ren": {
    nameJa: "可変3連MIX",
    nameEn: "Triple Variable MIX",
    rows: [
      b(r("人造 ファイヤ ファイボ ワイパー", "Jinzō faiyā faibō waipā!"), [[1, 0.5, -0.5], [1, 0.5], [1, 0.5], [1, 0.75, -1.25]]),
      b(r("タイガー タイガー タタタタ タイガー", "Taigā taigā tatatata taigā!"), [[1, 1], [1, 1], [0.5, 0.5, 0.5, 0.5], [1, 1]]),
      b(r("チャペアペカラキナ チャペアペカラキナ", "Chape-ape-kara-kina! Chape-ape-kara-kina!"), [
        [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
      ]),
      b(r("ミョーホントゥスケ 👏 ワイパー", "Myōhontusuke 👏 Waipā!"), [[1, 1, 1, 0.45, -0.55], [0.5, -0.5], [1, 0.45, -1.55]]),
      b(r("ファイヤー ファイヤー 虎虎 カラキナ", "Faiyā faiyā tora-tora kara-kina!"), [[0.5, -0.5, 0.67, -0.33], [0.5, -0.5, 0.5, -0.5], [0.5, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]),
      b(r("チャペアペ ファーマー 海女海女 ジャスパー", "Chape-ape fāmā! Ama-ama jasupā!"), [[0.5, 0.5, 0.5, 0.5], [1, 0.58, -0.42], [0.5, 0.5, 0.5, 0.5], [1, 0.45, -0.55]]),
      b(r("虎タイガー 虎タイガー", "Tora-taigā! Tora-taigā!"), [[0.5, 0.5, 1, 1, -1], [0.5, 0.5, 1, 2]]),
      b(r("人造繊維 イェッタイガー", "Jinzō-seni iettaiga!"), [[1, 0.58, -0.42, 1, 1], [1, 1, 1.75, -0.25]]),
    ],
  },
  aiai: {
    nameJa: "アイアイ",
    nameEn: "Ai-ai",
    rows: [r("はいせーの", "Hai-sēno!"), r("あいあいあいあいあい もう一回", "Aiaiaiaiai mō-ikkai!"), r("あいあいあいあい あいあいあいあい", "Aiaiaiai aiaiaiai!")],
  },
  epion: {
    nameJa: "ガンダムエピオン部",
    nameEn: "Gundam Epyon",
    rows: [r("はいせーの", "Hai-sēno!"), r("ガンダムエピオン ガンダムエピオン", "Gandamu-epion! Gandamu-epion!"), r("ガンダムエピオン ガンダムエピオン", "Gandamu-epion! Gandamu-epion!")],
  },
  wao: { nameJa: "ワオ部", nameEn: "Wao", rows: [r("ワオ！", "Wao!")] },
  oremo: { nameJa: "オレモー", nameEn: "Ore mo", rows: [r("オレモー！", "Oremō!")] },
  ietora: { nameJa: "イエッタイガー", nameEn: "Iettaiga", rows: [r("イェッ イェッ イエッタイガー", "Ye! Ye! Iettaiga!")] },
};

const S = (titleJa: string, state: SongMix["state"]): SongMix => ({ titleJa, state });

export const MIX_SONGS: Record<number, SongMix> = {
  502: {
    titleJa: "Dream Believers",
    state: "placements",
    // chart 105101; the 104期 / SAKURA / BGP charts' heart scores space the same
    bpm: 162,
    placements: [
      // the verses' bar line is a bar before 舞 / 出 (むね|に… held across it, by ear: the user, 2026-12-19); the alignment of
      // the syllables before 舞 wanders by up to a bar, 舞's doesn't (1in to 2in is 232 beats in all seven performances)
      { section: "1in", anchor: { gapAfter: "一緒に見たい", barLine: { word: "舞", beats: -4 } }, mix: "standard", layer: "mix", tier: "established", sources: ["hasumix-db", "kousotsu", "onshitsu"] },
      {
        section: "1A",
        anchor: { at: { line: "もっと追いかけ", edge: "end" } },
        dur: 1.2,
        mix: "oremo",
        layer: "call",
        tier: "hardcore",
        sources: ["onshitsu"],
      },
      {
        section: "1B",
        anchor: { from: { line: "Skymysky" }, to: { line: "ミライの太陽", edge: "end" } },
        rows: [r("オー オイッ オイッ オイッ オイッ", "Ō! Oi! Oi! Oi! Oi!")],
        nameJa: "オーイング",
        nameEn: "Ō-ing",
        layer: "call",
        tier: "hardcore",
        sources: ["hasumix-db"],
      },
      { section: "2in", anchor: { gapAfter: "DreamBelieversIbelieve", barLine: { word: "出会", beats: -4 } }, mix: "japanese", layer: "mix", tier: "established", sources: ["hasumix-db", "kousotsu", "onshitsu"] },
      {
        section: "2A",
        anchor: { from: { line: "ここで出会えた" }, to: { line: "思いっきり飛ぶ", nth: 2, edge: "end" } },
        mix: "bismarck-full",
        layer: "mix",
        tier: "hardcore",
        sources: ["kousotsu", "onshitsu"],
      },
      {
        section: "間奏",
        slot: "interlude",
        anchor: { gapAfter: "Wowwow" },
        rows: [r("👏 👏 👏 👏", "👏 👏 👏 👏")],
        nameJa: "裏打ち",
        nameEn: "Offbeat claps",
        layer: "call",
        tier: "mainstream",
        sources: ["lovelivecall"],
      },
      // hasu_mix's パンmix without its 松たか子 row (a real person) and its vulgar tail; 菅叶和mix (高卒, 音質派) is
      // left out: a real person, and a crude tail
      {
        section: "間奏",
        slot: "interlude",
        anchor: { gapAfter: "Wowwow" },
        rows: [r("パンパンパンパン ポケモンパン", "Pan-pan-pan-pan Pokemon-pan―!"), r("フレッシュブレッド 伊藤パン", "Furesshu-bureddo Itou-pan―!"), r("山崎 春の パン祭り", "Yamazaki haru-no pan-matsuri―!")],
        nameJa: "パンMIX",
        nameEn: "Pan MIX",
        layer: "mix",
        tier: "hardcore",
        sources: ["hasumix-db"],
      },
      {
        section: "落ちサビ",
        anchor: { from: { line: "Wowwow", edge: "next" }, to: { line: "いつでも夢見" } },
        mix: "world-chaos",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-db", "kousotsu", "onshitsu"],
      },
      {
        section: "Ending",
        slot: "ending",
        anchor: { outro: true, after: "いつでも夢見" },
        // the la-la outro, about 25 s (a song's end can run on into the MC)
        dur: 24,
        rows: [r("ラララ〜 （振りコピ）", "La-la-la~ (dance-along)")],
        nameJa: "ラララ",
        nameEn: "La-la-la",
        layer: "call",
        tier: "mainstream",
        sources: ["hasumix-db", "lovelivecall"],
      },
      {
        section: "Ending",
        slot: "ending",
        anchor: { outro: true, after: "いつでも夢見" },
        dur: 14,
        rows: [
          r("カールハインツシュナイダー", "Kāruhaintsushunaidā!"),
          r("ヘルマンカルツ レン ヴァイナハテン ゲッティン", "Herumankarutsu! Ren! Vainahaten! Gettin!"),
          r("ゼーユングファー バザィティガン フィリーゲン ヒェーミーファーザー", "Zēyungufā! Bazaitigan! Firīgen! Hyēmīfāzā!"),
          r("シュビングング タゥツァー フィーバー クゥンスト", "Shubingungu! Tautsā! Fībā! Kunsuto!"),
          r("フォイエル ティーガァ ゲーエンヴィアー", "Fuoieru! Tīgā! Gēenviā!"),
          r("ティーガァ フォイエル クゥンスト フィーバー", "Tīgā! Fuoieru! Kunsuto! Fībā!"),
          r("タゥツァー シュビングング アヴェーモス", "Tautsā! Shubingungu! Avēmosu!"),
          r("ティグリス イグニス アーティフィシャル フィブラ", "Tigurisu! Igunisu! Ātifisharu! Fibura!"),
          r("ウーリナトレ ヴィブラティオニス サッキャルム", "Ūrinatore! Viburatioonisu! Sakkyarumu!"),
          r("ヴォラ エリモティオネ", "Vora! Erimotione!"),
        ],
        nameJa: "裏ドイツラテ",
        nameEn: "Reverse German → Latin MIX",
        layer: "mix",
        tier: "hardcore",
        sources: ["onshitsu"],
      },
    ],
  },
  506: {
    titleJa: "ド！ド！ド！",
    state: "placements",
    // the 104期 Ver. chart 204111; 203106's heart scores space the same
    bpm: 197,
    placements: [
      { section: "0in", anchor: { intro: true }, mix: "myohon-square", layer: "mix", tier: "established", sources: ["hasumix-dododo", "kousotsu", "onshitsu"] },
      { section: "1in", slot: "1in", anchor: { intro: true }, mix: "standard", layer: "mix", tier: "established", sources: ["hasumix-dododo", "kousotsu", "onshitsu"] },
      {
        section: "1in",
        slot: "1in",
        anchor: { intro: true },
        leadIn: r("うりゃおい×4 あー！ しゃー富士急！", "Uryaoi×4 Ā! Shā-Fujikyū!"),
        rows: [r("FUJIYAMA！ 高飛車！ ええじゃないか！ ZOKKON！", "FUJIYAMA! Takabisha! Eejanaika! ZOKKON!"), r("営業終了！ ド・ドドンパァ！", "Eigyō-shūryō! Do-dodonpā!")],
        nameJa: "富士急MIX",
        nameEn: "Fuji-Q MIX",
        layer: "mix",
        tier: "hardcore",
        sources: ["onshitsu"],
      },
      {
        section: "1B",
        anchor: { from: { line: "充電がフル" }, to: { line: "ずっと競争", edge: "end" } },
        rows: [
          r("マルフォイ マルフォイ マルフォイ マルフォイ", "Marufoi! Marufoi! Marufoi! Marufoi!"),
          r("あー 👏 グリフィンドール", "Ahhh! 👏 Gurifindōru!"),
          r("アクシオ レダクト ルーモス", "Akushio! Redakuto! Rūmosu!"),
          r("ウィンガーディアム レヴィオーサー", "Wingādiamu Rebiōsā!"),
          r("貴方のは レヴィオサー", "Anata-no-wa? Rebiōsā!"),
          r("エクスペクト パトローナム", "Ekusupekuto patorōnamu!"),
          r("トムリドル トムリドル", "Tomuridoru! Tomuridoru!"),
          r("ヴォルデモートって 知ってる？", "Borudemōto-tte shitteru?"),
          r("ハーマイオニー グレンジャー", "Hāmaionī gurenjā"),
        ],
        nameJa: "ホグワーツMIX",
        nameEn: "Hogwarts MIX",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-dododo", "onshitsu"],
      },
      // 1サビ前 / 2サビ前 / 落ちサビ前 (高卒, 音質派): vulgar, left out
      {
        section: "1サビ",
        anchor: { from: { line: "ハンデ有り", edge: "end" }, to: { line: "いまいまいま", edge: "end" } },
        mix: "aiai",
        layer: "call",
        tier: "established",
        sources: ["hasumix-dododo", "kousotsu", "onshitsu"],
      },
      {
        section: "1サビ",
        anchor: { from: { line: "気合い入れて", edge: "end" }, to: { line: "ほらほらほら", edge: "end" } },
        mix: "aiai",
        layer: "call",
        tier: "established",
        sources: ["hasumix-dododo", "kousotsu", "onshitsu"],
      },
      { section: "1サビ終わり", anchor: { gapAfter: "突破じゃい" }, dur: 1.2, mix: "wao", layer: "call", tier: "established", sources: ["hasumix-dododo", "kousotsu", "onshitsu"] },
      { section: "2in", anchor: { gapAfter: "突破じゃい" }, mix: "japanese", layer: "mix", tier: "established", sources: ["hasumix-dododo", "onshitsu"] },
      {
        section: "2B",
        slot: "2B",
        anchor: { from: { line: "世界中巻き込み" }, to: { line: "昔ばなし", edge: "end" } },
        rows: gachikoi(MIRAPA),
        nameJa: "ガチ恋口上",
        nameEn: "Gachikoi Koujou",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-dododo"],
      },
      {
        section: "2B",
        slot: "2B",
        anchor: { from: { line: "世界中巻き込み" }, to: { line: "昔ばなし", edge: "end" } },
        rows: [
          r("繋がりたい 繋がりたい", "Tsunagaritai! Tsunagaritai!"),
          r("やっぱり みらぱと 繋がりたい", "Yappari Mirapa-to tsunagaritai!"),
          r("繋がりたい 繋がりたい", "Tsunagaritai! Tsunagaritai!"),
          r("繋がりたいから 繋がりタイガー", "Tsunagaritai-kara Tsunagari-taigā!"),
          r("ファイヤー サイバー ファイバー ダイバー", "Faiyā! Saibā! Faibā! Daibā!"),
          r("バイバー ジャージャー ファイボ", "Baibā! Jyā-Jyā! Faibō!"),
          r("インジョ ジャスパー ビブラル 化繊", "Injo! Jasupā! Biburaru! Kasen!"),
          r("イェッ ナルダ ファボリアスター", "Ye! Naruda! Faboriasutā!"),
        ],
        nameJa: "繋がりタイガー",
        nameEn: "Tsunagari Tiger",
        layer: "mix",
        tier: "hardcore",
        sources: ["onshitsu"],
      },
      {
        section: "2サビ",
        slot: "2サビa",
        anchor: { from: { line: "無敵になる", edge: "end" }, to: { line: "きたきたきた", edge: "end" } },
        mix: "aiai",
        layer: "call",
        tier: "established",
        sources: ["hasumix-dododo"],
      },
      {
        section: "2サビ",
        slot: "2サビa",
        anchor: { from: { line: "無敵になる", edge: "end" }, to: { line: "きたきたきた", edge: "end" } },
        mix: "epion",
        layer: "call",
        tier: "hardcore",
        sources: ["onshitsu", "kousotsu"],
      },
      {
        section: "2サビ",
        slot: "2サビb",
        anchor: { from: { line: "笑顔見せて", edge: "end" }, to: { line: "まだまだまだ", edge: "end" } },
        mix: "aiai",
        layer: "call",
        tier: "established",
        sources: ["hasumix-dododo"],
      },
      {
        section: "2サビ",
        slot: "2サビb",
        anchor: { from: { line: "笑顔見せて", edge: "end" }, to: { line: "まだまだまだ", edge: "end" } },
        mix: "epion",
        layer: "call",
        tier: "hardcore",
        sources: ["onshitsu", "kousotsu"],
      },
      { section: "2サビ終わり", anchor: { at: { line: "気にしません", edge: "end" } }, dur: 1.2, mix: "wao", layer: "call", tier: "established", sources: ["onshitsu"] },
      {
        section: "落ちサビ",
        anchor: { from: { line: "ハンデ有り", nth: 2 }, to: { line: "気合い入れて", nth: 2 } },
        mix: "world-chaos-short",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-dododo", "kousotsu", "onshitsu"],
      },
      {
        section: "ラスサビ",
        anchor: { from: { line: "気合い入れて", nth: 2, edge: "end" }, to: { line: "ほらほらほら", nth: 2, edge: "end" } },
        mix: "aiai",
        layer: "call",
        tier: "established",
        sources: ["hasumix-dododo"],
      },
      // 音質派: "not a place for calls" (though many do); shown in Calls + MIX all the same (the user, 2026-12-27)
      {
        section: "ラスサビ2",
        // counted back from 突破じゃい over the 16 bars before it (フレフレ comes in about two beats after the first)
        anchor: { from: { line: "フレフレ私たちへ" }, to: { line: "突破じゃい", nth: 2 } },
        mix: "kahen-3ren",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-dododo", "onshitsu"],
      },
      { section: "Ending", anchor: { at: { line: "止まらん", edge: "end" } }, dur: 1.4, mix: "wao", layer: "call", tier: "established", sources: ["hasumix-dododo", "kousotsu", "onshitsu"] },
    ],
  },
  735: {
    titleJa: "全方位キュン♡",
    state: "placements",
    // 104114's heart scores (one heart every 4 beats, as in every charted song)
    bpm: 190,
    placements: [
      { section: "1in", anchor: { gapAfter: "全方位キミ" }, mix: "standard-fw", leadIn: MOE, layer: "mix", tier: "established", sources: ["hasumix-kyun", "kousotsu"] },
      {
        section: "1サビ前",
        anchor: { from: { line: "ビーム", edge: "last" }, to: { line: "ビーム", edge: "next" } },
        mix: "ietora",
        layer: "call",
        tier: "established",
        sources: ["hasumix-kyun", "kousotsu"],
      },
      { section: "サビ", anchor: { word: "ズッキュン" }, rows: [r("ズッキュン！", "Zukkyun!")], nameJa: "ズッキュン", nameEn: "Zukkyun", layer: "call", tier: "mainstream", sources: ["hasumix-kyun", "lovelivecall"] },
      { section: "サビ", anchor: { word: "バッキュン" }, rows: [r("バッキュン！", "Bakkyun!")], nameJa: "バッキュン", nameEn: "Bakkyun", layer: "call", tier: "mainstream", sources: ["hasumix-kyun", "lovelivecall"] },
      { section: "1サビ", anchor: { from: { line: "よそ見する" }, to: { line: "よそ見する", edge: "end" } }, mix: "aiai", layer: "call", tier: "established", sources: ["hasumix-kyun"] },
      { section: "2in", anchor: { gapAfter: "全方位キミ", nth: 2 }, mix: "japanese", leadIn: MOE, layer: "mix", tier: "established", sources: ["hasumix-kyun", "kousotsu"] },
      {
        section: "2A",
        anchor: { from: { line: "踊れない", edge: "end" }, to: { line: "レベチ", edge: "end" } },
        mix: "bismarck-short",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-kyun", "kousotsu"],
      },
      {
        section: "2サビ前",
        anchor: { from: { line: "投げKiss", edge: "last" }, to: { line: "投げKiss", edge: "next" } },
        mix: "ietora",
        layer: "call",
        tier: "established",
        sources: ["hasumix-kyun"],
      },
      { section: "2サビ", anchor: { from: { line: "ガチ恋こじらせ" }, to: { line: "ガチ恋こじらせ", edge: "end" } }, mix: "aiai", layer: "call", tier: "established", sources: ["hasumix-kyun"] },
      {
        section: "間奏",
        anchor: { from: { line: "人生は一度", edge: "end" }, to: { line: "みんなみんな最高", edge: "end" } },
        rows: gachikoi(MIRAPA),
        nameJa: "ガチ恋口上",
        nameEn: "Gachikoi Koujou",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-kyun"],
      },
      // 落ちサビ: hasu_mix's opening line is vulgar, left out
      {
        section: "落ちサビ",
        anchor: { from: { line: "ずっと心が" }, to: { line: "独り占め", edge: "end" } },
        mix: "world-chaos-reverse",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-kyun", "kousotsu"],
      },
      { section: "ラスサビ", anchor: { from: { line: "よそ見する", nth: 2 }, to: { line: "よそ見する", nth: 2, edge: "end" } }, mix: "aiai", layer: "call", tier: "established", sources: ["hasumix-kyun"] },
      { section: "Ending", anchor: { from: { line: "Iloveyou" }, to: { line: "Iloveyou", edge: "end" } }, rows: [r("I love you!", "I love you!")], nameJa: "I love you", nameEn: "I love you", layer: "call", tier: "mainstream", sources: ["lovelivecall"] },
      {
        section: "Ending",
        anchor: { outro: true },
        // about 8 bars after the last line, not the whole tail up to the song's end
        dur: 14,
        leadIn: MOE,
        rows: [
          r("パイースデラス", "Paísesdelas!"),
          r("マラビージャス セニシエンタ", "Maravillas! Cenicienta!"),
          r("エスパンシオン ディオサ", "Expansión! Diosa!"),
          r("ナビダ レノ アンヘル", "Navida! Reno! Ángel!"),
          r("ブゾ ビブラル シーレナ", "Buzo! Biburaru! Sirena!"),
          r("ティグレ フェゴ シベル フィブラ", "Tigre! Fuego! Shiberu! Fibra!"),
          r("バーモス", "Vamos!"),
        ],
        nameJa: "裏スペイン語MIX",
        nameEn: "Reverse Spanish MIX",
        layer: "mix",
        tier: "established",
        sources: ["hasumix-kyun"],
      },
    ],
  },
  613: {
    titleJa: "アイデンティティ",
    state: "placements",
    // chart 204101, 104期NEW Ver. (the 103期 original is 156)
    bpm: 202,
    // the guides are for 104期NEW Ver.; the 103期 version has claps only (lovelivecall)
    version: "104期NEW",
    placements: [
      { section: "0in", anchor: { intro: true }, mix: "myohon-square", layer: "mix", tier: "established", sources: ["kousotsu"] },
      { section: "1in", anchor: { intro: true }, mix: "standard", layer: "mix", tier: "established", sources: ["kousotsu"] },
      { section: "1サビ前", anchor: { at: { line: "だだだだだ", edge: "end" } }, dur: 1.2, mix: "ietora", layer: "call", tier: "hardcore", sources: ["onshitsu"] },
      {
        section: "2A",
        anchor: { from: { line: "もう1回あと1回" }, to: { line: "抱きしめてあげる", edge: "end" } },
        mix: "bismarck-short",
        layer: "mix",
        tier: "established",
        sources: ["kousotsu", "onshitsu"],
      },
      { section: "2サビ前", anchor: { at: { line: "だだだだだ", nth: 2, edge: "end" } }, dur: 1.2, mix: "ietora", layer: "call", tier: "hardcore", sources: ["onshitsu"] },
      {
        section: "間奏",
        slot: "interlude",
        anchor: { gapAfter: "いたいのほんの" },
        rows: [
          r("超カワイイ 超カワイイ やっぱり みらぱ 超カワイイ", "Chō-kawaii! Chō-kawaii! Yappari Mirapa chō-kawaii!"),
          r("超カワイイ 超カワイイ やっぱり みらぱ 超カワイイ", "Chō-kawaii! Chō-kawaii! Yappari Mirapa chō-kawaii!"),
          ...gachikoi(MIRAPA, ["お前", "omae"], false),
        ],
        nameJa: "超カワイイ→ガチ恋口上",
        nameEn: "Chō Kawaii → Gachikoi Koujou",
        layer: "mix",
        tier: "established",
        sources: ["kousotsu"],
      },
      {
        section: "間奏",
        slot: "interlude",
        anchor: { gapAfter: "いたいのほんの" },
        rows: [
          r("バーミヤン", "Bāmiyan!"),
          r("C3PO! R2D2!", "C3PO! R2D2!"),
          r("DTKC どんぐりたっけっしぃ～", "DTKC! Donguritakkesshii~!"),
          r("ぐーちょきぱー ぐーちょきぱー", "Gūchokipā! Gūchokipā!"),
          r("何作ろう 何作ろう", "Nani-tsukurou? Nani-tsukurou?"),
          r("右手はパーで 左手もパーで", "Migite-wa-pā-de hidarite-mo-pā-de"),
          r("ミョーホントゥスケ 👏 ワイパー", "Myōhontusuke 👏 Waipā!"),
          r("ワイパー ワイパー", "Waipā! Waipā!"),
          r("いやいやいやいや ワイパー", "Iyaiyaiyaiya Waipā!"),
          r("ワイパー ワイパー", "Waipā! Waipā!"),
          r("人造繊維 イェッワイパー", "Jinzō-seni Ie-waipā!"),
        ],
        nameJa: "どんぐりたけし→勘定奉行",
        nameEn: "Donguri Takeshi MIX → Nursery Rhymes MIX",
        layer: "mix",
        tier: "hardcore",
        sources: ["onshitsu"],
      },
      // 落ちサビ前 (高卒): vulgar, left out
      {
        section: "落ちサビ",
        anchor: { from: { line: "注意して誰か" }, to: { line: "全身全力", nth: 2 } },
        mix: "world-chaos-short",
        layer: "mix",
        tier: "established",
        sources: ["onshitsu"],
      },
      { section: "Ending", anchor: { outro: true }, dur: 12, mix: "ainu-zenkyou", layer: "mix", tier: "established", sources: ["kousotsu"] },
    ],
  },
  684: {
    titleJa: "ファンファーレ！！！",
    state: "placements",
    placements: [
      {
        section: "1in",
        anchor: { gapAfter: "全力盛り上げ" },
        rows: [r("タイガーファイヤー サイバーファイバー ダイバーバイバー ジャージャー", "Taigāfaiyā! Saibāfaibā! Daibābaibā! Jyā-Jyā!")],
        nameJa: "倍速スタンダードMIX",
        nameEn: "Double-time Standard MIX",
        layer: "mix",
        tier: "established",
        sources: ["kousotsu", "onshitsu"],
      },
      {
        section: "1in",
        anchor: { gapAfter: "全部を楽しみ" },
        rows: [r("虎火 人造繊維 海女振動 化繊", "Torahi! Jinzōseni! Amashindou! Kasen!")],
        nameJa: "倍速日本語MIX",
        nameEn: "Double-time Japanese MIX",
        layer: "mix",
        tier: "established",
        sources: ["kousotsu", "onshitsu"],
      },
      ...([1, 2] as const).flatMap((nth) => [
        {
          section: nth === 1 ? "1サビ" : "ラスサビ",
          anchor: { at: { line: "最強の応援団", nth, word: "応援団", edge: "end" as const } },
          dur: 1.3,
          rows: [r("イェッタイガー！", "Iettaiga!")],
          nameJa: "イエッタイガー",
          nameEn: "Iettaiga",
          layer: "call" as const,
          tier: "established" as const,
          sources: ["kousotsu", "onshitsu"],
        },
        {
          section: nth === 1 ? "1サビ" : "ラスサビ",
          anchor: { at: { line: "最強の応援団", nth, edge: "end" as const } },
          dur: 1.6,
          rows: [r("人造ファイヤ ファイボワイパー！", "Jinzō-faiyā Faibō-waipā!")],
          nameJa: "人造ファイヤファイボワイパー",
          nameEn: "Jinzō Faiyā Faibō Waipā",
          layer: "call" as const,
          tier: "established" as const,
          sources: ["kousotsu", "onshitsu"],
        },
        {
          section: nth === 1 ? "1サビ" : "ラスサビ",
          anchor: { at: { line: "届いてるかな", nth, edge: "end" as const } },
          dur: 1.4,
          rows: [r("て！ て！ 転調するぞ！", "Te! Te! Tenchō-suru-zo!")],
          nameJa: "転調コール",
          nameEn: "Key change!",
          layer: "call" as const,
          tier: "established" as const,
          sources: ["kousotsu", "onshitsu"],
        },
      ]),
      {
        section: "2in",
        anchor: { gapAfter: "トロフィーだから優勝" },
        rows: [r("虎虎虎虎 虎虎虎虎", "Tora-tora-tora-tora Tora-tora-tora-tora"), r("虎虎虎虎 虎 火！", "Tora-tora-tora-tora Tora! Hi!"), r("人造 繊維 海女 振動", "Jinzō! Seni! Ama! Shindou!"), r("化繊 飛 除去", "Kasen! Tobi! Jokyo!")],
        nameJa: "虎火始動日本語MIX",
        nameEn: "Japanese Derivative MIX",
        layer: "mix",
        tier: "established",
        sources: ["kousotsu", "onshitsu"],
      },
      {
        section: "Ending",
        anchor: { gapAfter: "聞こえてくる" },
        leadIn: r("うりゃおい×4 👏👏👏👏👏", "Uryaoi×4 👏👏👏👏👏"),
        rows: [
          r("バーモス", "Vamos!"),
          r("ティグレ フェゴ シベル フィブラ", "Tigre! Fuego! Shiberu! Fibra!"),
          r("ブゾ ビブラル シーレナ", "Buzo! Biburaru! Sirena!"),
          r("ディオサ ナビダ レノ アンヘル", "Diosa! Navida! Reno! Ángel!"),
          r("セニシエンタ エスパンシオン", "Cenicienta! Expansión!"),
          r("パイースデラス マラビージャス", "Paísesdelas! Maravillas!"),
        ],
        nameJa: "裏スペイン語MIX",
        nameEn: "Reverse Spanish MIX",
        layer: "mix",
        tier: "established",
        sources: ["kousotsu", "onshitsu"],
      },
      {
        section: "Ending",
        anchor: { outro: true },
        dur: 4,
        rows: [r("若気の至りと 言わんばかりの 元気良さ アーイ", "Wakage-no-itari-to Iwan-bakari-no genki-yosa Āi!")],
        nameJa: "若気の至り",
        nameEn: "Wakage no itari",
        layer: "call",
        tier: "established",
        sources: ["kousotsu", "onshitsu"],
      },
    ],
  },
  650: {
    titleJa: "ハッピー至上主義！",
    state: "placements",
    // chart 103119
    bpm: 173,
    placements: [
      { section: "0a", anchor: { at: { line: "楽しいこと大好き", edge: "end" } }, dur: 1, mix: "oremo", layer: "call", tier: "established", sources: ["kousotsu", "onshitsu"] },
      { section: "0a", anchor: { at: { line: "可愛いも大好き", edge: "end" } }, dur: 1, mix: "oremo", layer: "call", tier: "established", sources: ["kousotsu", "onshitsu"] },
      { section: "0a", anchor: { gapAfter: "霊長類" }, dur: 1.2, mix: "wao", layer: "call", tier: "established", sources: ["kousotsu", "onshitsu"] },
      {
        section: "1in",
        anchor: { gapAfter: "霊長類" },
        leadIn: r("うりゃ！おい！×4 👏👏👏👏👏 しゃー行くぞ！", "Urya!Oi!×4 👏👏👏👏👏 Shā-ikuzo!"),
        rows: [r("千葉 稲毛 津田沼 船橋", "Chiba! Inage! Tsudanuma! Funabashi!"), r("市川 新小岩 錦糸町", "Ichikawa! Shin-Koiwa! Kinshichō!")],
        nameJa: "総武快速MIX",
        nameEn: "Sōbu Rapid MIX",
        layer: "mix",
        tier: "hardcore",
        sources: ["kousotsu", "onshitsu"],
      },
      {
        section: "1サビ頭",
        anchor: { word: "腕を掲げて", nth: 1 },
        dur: 2,
        rows: [r("錦糸町で！ 運転報！ 掲げて！", "Kinshichō-de! Untenpō! Kakagete!")],
        nameJa: "錦糸町コール",
        nameEn: "Kinshichō call",
        layer: "call",
        tier: "hardcore",
        sources: ["kousotsu", "onshitsu"],
      },
      { section: "2in", anchor: { gapAfter: "エイエイオー" }, mix: "japanese", layer: "mix", tier: "established", sources: ["kousotsu", "onshitsu"] },
      {
        section: "間奏",
        anchor: { gapAfter: "この道の" },
        rows: [
          r("はんはんはんはん 半蔵門！", "Han-han-han-han Hanzōmon!"),
          r("九段下 神保 大手町！", "Kudanshita! Jinbō! Ōtemachi!"),
          r("三越前！ 水天宮！", "Mitsukoshimae! Suitengū!"),
          r("清澄 住吉 錦糸町！", "Kiyosumi! Sumiyoshi! Kinshichō!"),
        ],
        nameJa: "半蔵門線MIX",
        nameEn: "Hanzōmon Line MIX",
        layer: "mix",
        tier: "hardcore",
        sources: ["kousotsu", "onshitsu"],
      },
      { section: "Ending", anchor: { gapAfter: "エイエイオー", nth: 2 }, dur: 1.2, mix: "wao", layer: "call", tier: "established", sources: ["onshitsu"] },
      { section: "Ending", anchor: { gapAfter: "エイエイオー", nth: 2 }, mix: "ainu-zenkyou", layer: "mix", tier: "established", sources: ["kousotsu", "onshitsu"] },
      { section: "Ending", anchor: { outro: true }, dur: 1.4, mix: "wao", layer: "call", tier: "established", sources: ["kousotsu", "onshitsu"] },
    ],
  },

  // offbeat claps only (ハスソラコネクト's 裏打ちのみ; Holiday∞Holiday also has two chorus claps, lovelivecall)
  619: S("KNOT", "ura-only"),
  541: S("Reflection in the mirror", "ura-only"),
  670: S("365 Days", "ura-only"),
  593: S("Legato", "ura-only"),
  648: S("Special Thanks", "ura-only"),
  611: S("Take It Over", "ura-only"),
  665: S("アオクハルカ", "ura-only"),
  697: S("ジョーショーキリュー", "ura-only"),
  552: S("Holiday∞Holiday", "ura-only"),

  // no calls (ハスソラコネクト's コールなし; 千変万華's only guide call is vulgar)
  617: S("Trick & Cute", "no-call"),
  626: S("ツバサ・ラ・リベルテ", "no-call"),
  675: S("月夜見海月", "no-call"),
  652: S("Colorfulness", "no-call"),
  651: S("Pleasure Feather", "no-call"),
  677: S("Proof", "no-call"),
  616: S("Runway", "no-call"),
  553: S("Tragic Drops", "no-call"),
  700: S("バアドケージ", "no-call"),
  647: S("ミルク", "no-call"),
  662: S("抱きしめる花びら", "no-call"),
  612: S("素顔のピクセル", "no-call"),
  646: S("青とシャボン", "no-call"),
  620: S("千変万華", "no-call"),

  // guides exist but aren't in yet (one source only, or call tables as images: docs/followups.md)
  618: S("ノンフィクションヒーローショー", "unknown"),
  705: S("ハナムスビ", "unknown"),
  667: S("みらくりえーしょん", "unknown"),
  787: S("アイドゥーミー！", "unknown"),
  781: S("BLAST!!", "unknown"),
  777: S("37.5℃のファンタジー", "unknown"),
  807: S("ブルウモーメント", "unknown"),
  804: S("Very! Very! COCO夏っ", "unknown"),
  844: S("ガランドFlash", "unknown"),
  830: S("バイタルサイン", "unknown"),
  588: S("夏めきペイン", "unknown"),
  720: S("AURORA FLOWER", "unknown"),
  503: S("On your mark", "unknown"),
  632: S("Link to the FUTURE", "unknown"),
  507: S("永遠のEuphoria", "unknown"),
  587: S("Yup! Yup! Yup!", "unknown"),
  544: S("Sparkly Spot", "unknown"),
  666: S("レディバグ", "unknown"),

  // no guide found
  756: S("Retrofuture", "unknown"),
  753: S("アンペア", "unknown"),
  743: S("COMPASS", "unknown"),
  752: S("Celebration!", "unknown"),
  719: S("Edelied", "unknown"),
  882: S("EdelinieN", "unknown"),
  715: S("KEY of Like!", "unknown"),
  695: S("Now or Never", "unknown"),
  754: S("WAWO!", "unknown"),
  747: S("いつでも、いつまでも", "unknown"),
  835: S("はじまりの羽音", "unknown"),
  881: S("アイシイ", "unknown"),
  778: S("アイマイメーデー", "unknown"),
  854: S("シアター生き様", "unknown"),
  879: S("トモダチになれる場所", "unknown"),
  811: S("フュージョンクラスト", "unknown"),
  739: S("ユメワズライ", "unknown"),
  880: S("不思議と君とライブラリー", "unknown"),
  827: S("乙女詞華集", "unknown"),
  883: S("今、過去、未来の三原色", "unknown"),
  782: S("十六夜セレーネ", "unknown"),
  806: S("可惜夜花火", "unknown"),
  859: S("雪舞う空と二秒の永遠", "unknown"),
};

export const MIX_DATA: MixData = { defs: MIX_DEFS, songs: MIX_SONGS };
