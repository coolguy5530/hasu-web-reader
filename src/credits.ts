/**
 * Everyone the site draws on: the credits page (src/CreditsPage.tsx) shows CREDITS in full, and the reader's
 * Credits panel (src/components/CreditsPanel.tsx) lists the same entries as APP_CREDITS, bar the translations: it
 * credits those per episode from the scenario data.
 */

export interface CreditItem {
  name: string;
  detail?: string;
  url?: string;
  license?: { label: string; url: string };
}

export interface CreditSection {
  title: string;
  items: CreditItem[];
}

/** One row on the credits page. */
export interface Credit {
  name: string;
  /** Who made it, by the handle they use, when the name isn't already theirs. */
  by?: string;
  /** What it gave this site, in a line or two. */
  contribution: string;
  url?: string;
  license?: { label: string; url: string };
}

export interface CreditGroup {
  title: string;
  /** One line under the group's title. */
  blurb: string;
  items: Credit[];
}

const CC_BY_SA = (url: string) => ({ label: "CC BY-SA 4.0", url });

export const CREDITS: CreditGroup[] = [
  {
    title: "Original work",
    blurb: "Everything here belongs to it.",
    items: [
      {
        name: "Link! Like! Love Live! — Hasunosora Girls' High School Idol Club",
        contribution:
          "Story, characters, voice acting, music, 3D models and the streamed lives. ©プロジェクトラブライブ！蓮ノ空女学院スクールアイドルクラブ",
        url: "https://www.lovelive-anime.jp/hasunosora/",
      },
    ],
  },
  {
    title: "Game data",
    blurb: "The game's servers are gone; these are why its data survived and how we can read it.",
    items: [
      {
        name: "The asset server and archive backup",
        by: "the community",
        contribution:
          "A copy of the game's asset server (~50 GB) and its Fes×LIVE / With×MEETS archives, with the resource catalog and app builds. Every model, motion, sound and stream on this site comes out of it.",
      },
      {
        name: "link-like-lovelive",
        by: "gam0454",
        contribution:
          "A server release with the game's masterdata and its archive database: which lives exist, their timelines, costumes and venues.",
        url: "https://github.com/gam0454/link-like-lovelive",
      },
      {
        name: "Localify and linkura-cli",
        by: "ChocoLZS",
        contribution:
          "The write-up of the live-stream motion format (ALST) that showed the streams are motion data, not video, and the tools around it.",
        url: "https://chocolzs.github.io/en/blog/acgn/linklike/motion-capture-als/struct-analyze",
      },
      {
        name: "chocoie's archive",
        by: "chocoie",
        contribution: "Mirrors of the ALST and MRS motion recordings and the archive list, which put the older concerts back in 3D.",
        url: "https://assets.chocoie.com/",
      },
      {
        name: "MRS recordings of the 2023–2025 lives",
        by: "yyflll and case",
        contribution: "Their captures of the lives before 2025-05 are the only motion that exists for most of those concerts.",
      },
      {
        name: "hasu-link (alfa)",
        contribution: "The patched 5.1.0 client, whose code and built-in data tell us how the game plays things back.",
      },
      {
        name: "リンク！ライク！ラブライブ！ エクスプローラー",
        by: "hamproductions",
        contribution:
          "The first 3D models, motions and sounds the reader used were exported from the data this explorer publishes, and its asset index still maps story ids to files.",
        url: "https://hamproductions.github.io/llll/",
      },
    ],
  },
  {
    title: "Translations",
    blurb: "The English beside the Japanese, credited on each part too.",
    items: [
      {
        name: "Hasu-KO",
        contribution: "English for every part of the story it covers.",
        url: "https://hasu-ko.vercel.app/en/",
      },
      {
        name: "Idol Story",
        by: "the Idol Story wiki translators",
        contribution: "English for the 103rd term.",
        url: "https://idol.st/",
      },
      {
        name: "Riimuda's transcripts",
        by: "Riimuda",
        contribution: "English for 103 Episode 9 to the end of the 105th term, and the bonus chapters.",
        url: "https://pastebin.com/u/kahokozusaikou",
      },
      {
        name: "LLLL Voices",
        by: "Afi, Penggu, Alex, Riimuda, Toad, Luna",
        contribution: "English fan translations of card acquisition, idolization, and cross voice lines.",
        url: "https://ginkle.top/",
      },
      {
        name: "Irodori (いろどり)",
        contribution: "Japanese transcripts of card voice lines.",
        url: "https://irodori-drop.com/others/lovelive/hasunosora/linklikecard-portal/",
      },
      {
        name: "Link! Like! Love Live! Wiki*",
        contribution: "Japanese transcripts for card voice lines missing elsewhere.",
        url: "https://wikiwiki.jp/llll_wiki/",
      },
      {
        name: "Machine translation",
        by: "Claude",
        contribution:
          "English where no person's translation exists: 102期 Shades of Stars, the lives' names, the story's places and BGM titles, the venues, the character viewer's motion names. Not checked by a person.",
      },
    ],
  },
  {
    title: "Transcripts",
    blurb: "The words of lines the game only voiced.",
    items: [
      {
        name: "いろどり (Irodori)",
        contribution: "Japanese transcripts of the cards' voice lines, the subtitles on the card pages.",
        url: "https://irodori-drop.com/others/lovelive/hasunosora/linklikecard-portal/",
      },
      {
        name: "Link! Like! Love Live! Wiki*",
        contribution: "The card voice lines Irodori doesn't have.",
        url: "https://wikiwiki.jp/llll_wiki/",
      },
    ],
  },
  {
    title: "Inspiration",
    blurb: "Things we looked at, borrowed from, or tried to live up to.",
    items: [
      {
        name: "pjsk.cleista.cc",
        contribution: "The Project SEKAI bilingual story reader whose layout and behaviour the reader is modelled on.",
        url: "https://pjsk.cleista.cc/",
      },
      {
        name: "IntroToHasu",
        contribution: "The watch order and the index of fan translations.",
        url: "https://introtohasu.carrd.co/",
      },
      {
        name: "idol-live-house-simulator",
        by: "sofran_YR15",
        contribution:
          "The live viewer's player (otaku mode) is a port of it: its fan, actions (penlights, claps, jumps, UO, 横転, 跳びポ, 光害) and controls.",
        url: "https://x.com/sofran_YR15/status/2130621981020295626",
      },
      {
        name: "Project SEKAI",
        contribution: "Its costume screen and code, the reference for the live viewer's costume picker.",
        url: "https://pjsekai.sega.jp/",
      },
      {
        name: "YouTube",
        contribution: "The player controls: tap to show them, double tap to skip, the play bar in one row.",
        url: "https://www.youtube.com/",
      },
    ],
  },
  {
    title: "Tools",
    blurb: "Open-source software the site and its exporters are built with.",
    items: [
      { name: "three.js", contribution: "Draws every 3D scene.", url: "https://threejs.org/" },
      { name: "React", contribution: "The pages.", url: "https://react.dev/" },
      { name: "Vite", contribution: "Builds the site.", url: "https://vite.dev/" },
      { name: "Tailwind CSS", contribution: "The styling.", url: "https://tailwindcss.com/" },
      { name: "Lucide", contribution: "The icons.", url: "https://lucide.dev/" },
      { name: "Mediabunny", contribution: "Writes the clips you share from the live viewer.", url: "https://mediabunny.dev/" },
      { name: "UnityPy", contribution: "Reads the game's Unity bundles in the exporters.", url: "https://github.com/K0lb3/UnityPy" },
      { name: "vgmstream", contribution: "Decodes the game's voice, music and sound banks.", url: "https://vgmstream.org/" },
      { name: "Playwright", contribution: "Checks every change in a real browser.", url: "https://playwright.dev/" },
      {
        name: "JMdict",
        by: "EDRDG",
        contribution: "The Japanese dictionary behind the reader's word lookup (JSON edition by scriptin/jmdict-simplified).",
        url: "https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project",
        license: CC_BY_SA("https://www.edrdg.org/edrdg/licence.html"),
      },
      {
        name: "wordfreq",
        by: "Robyn Speer",
        contribution: "Word frequencies that pick the likeliest way to split a line into words.",
        url: "https://github.com/rspeer/wordfreq",
        license: CC_BY_SA("https://github.com/rspeer/wordfreq#license"),
      },
    ],
  },
];

/** The same entries in the reader's Credits panel shape. */
export const APP_CREDITS: CreditSection[] = CREDITS.filter((g) => g.title !== "Translations").map((g) => ({
  title: g.title,
  items: g.items.map((c) => ({
    name: c.by ? `${c.name} — ${c.by}` : c.name,
    detail: c.contribution,
    url: c.url,
    license: c.license,
  })),
}));

export const FAN_DISCLAIMER =
  "Unofficial fan project, not affiliated with or endorsed by the rights holders. All copyrights belong to their respective owners.";
