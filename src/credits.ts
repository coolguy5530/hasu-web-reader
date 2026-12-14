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

/** One card on the credits page. */
export interface Credit {
  name: string;
  /** Who made it, by the handle they use, when the name isn't already theirs. */
  by?: string;
  /** What it gave this site, in a line or two. */
  contribution: string;
  url?: string;
  license?: { label: string; url: string };
  /** A lucide icon name (CreditsPage's ICONS); without one the card shows the name's initials. */
  icon?: string;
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
        icon: "heart",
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
        icon: "hard-drive",
      },
      {
        name: "link-like-lovelive",
        by: "gam0454",
        contribution:
          "A server release with the game's masterdata and its archive database: which lives exist, their timelines, costumes and venues.",
        url: "https://github.com/gam0454/link-like-lovelive",
        icon: "database",
      },
      {
        name: "Localify and linkura-cli",
        by: "ChocoLZS",
        contribution:
          "The write-up of the live-stream motion format (ALST) that showed the streams are motion data, not video, and the tools around it.",
        url: "https://chocolzs.github.io/en/blog/acgn/linklike/motion-capture-als/struct-analyze",
        icon: "binary",
      },
      {
        name: "chocoie's archive",
        by: "chocoie",
        contribution: "Mirrors of the ALST and MRS motion recordings and the archive list, which put the older concerts back in 3D.",
        url: "https://assets.chocoie.com/",
        icon: "archive",
      },
      {
        name: "MRS recordings of the 2023–2025 lives",
        by: "yyflll and case",
        contribution: "Their captures of the lives before 2025-05 are the only motion that exists for most of those concerts.",
        icon: "radio",
      },
      {
        name: "hasu-link (alfa)",
        contribution: "The patched 5.1.0 client, whose code and built-in data tell us how the game plays things back.",
        icon: "server",
      },
      {
        name: "リンク！ライク！ラブライブ！ エクスプローラー",
        by: "hamproductions",
        contribution:
          "The first 3D models, motions and sounds the reader used were exported from the data this explorer publishes, and its asset index still maps story ids to files.",
        url: "https://hamproductions.github.io/llll/",
        icon: "file-search",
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
        icon: "languages",
      },
      {
        name: "Idol Story",
        by: "the Idol Story wiki translators",
        contribution: "English for the 103rd term.",
        url: "https://idol.st/",
        icon: "book-open",
      },
      {
        name: "Riimuda's transcripts",
        by: "Riimuda",
        contribution: "English for 103 Episode 9 to the end of the 105th term, and the bonus chapters.",
        url: "https://pastebin.com/u/kahokozusaikou",
        icon: "scroll-text",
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
        icon: "layout-template",
      },
      {
        name: "IntroToHasu",
        contribution: "The watch order and the index of fan translations.",
        url: "https://introtohasu.carrd.co/",
        icon: "library",
      },
      {
        name: "idol-live-house-simulator",
        by: "sofran_YR15",
        contribution: "The idea of being in the audience at a live, which the live viewer's player mode follows.",
        url: "https://x.com/sofran_YR15/status/2130621981020295626",
        icon: "users",
      },
      {
        name: "Project SEKAI",
        contribution: "Its costume screen and code, the reference for the live viewer's costume picker.",
        url: "https://pjsekai.sega.jp/",
        icon: "shirt",
      },
      {
        name: "YouTube",
        contribution: "The player controls: tap to show them, double tap to skip, the play bar in one row.",
        url: "https://www.youtube.com/",
        icon: "youtube",
      },
    ],
  },
  {
    title: "Tools",
    blurb: "Open-source software the site and its exporters are built with.",
    items: [
      { name: "three.js", contribution: "Draws every 3D scene.", url: "https://threejs.org/", icon: "box" },
      { name: "React", contribution: "The pages.", url: "https://react.dev/", icon: "atom" },
      { name: "Vite", contribution: "Builds the site.", url: "https://vite.dev/", icon: "zap" },
      { name: "Tailwind CSS", contribution: "The styling.", url: "https://tailwindcss.com/", icon: "palette" },
      { name: "Lucide", contribution: "The icons.", url: "https://lucide.dev/", icon: "sparkles" },
      { name: "Mediabunny", contribution: "Writes the clips you share from the live viewer.", url: "https://mediabunny.dev/", icon: "film" },
      { name: "UnityPy", contribution: "Reads the game's Unity bundles in the exporters.", url: "https://github.com/K0lb3/UnityPy", icon: "package" },
      { name: "vgmstream", contribution: "Decodes the game's voice, music and sound banks.", url: "https://vgmstream.org/", icon: "audio-waveform" },
      { name: "Playwright", contribution: "Checks every change in a real browser.", url: "https://playwright.dev/", icon: "square-terminal" },
      {
        name: "JMdict",
        by: "EDRDG",
        contribution: "The Japanese dictionary behind the reader's word lookup (JSON edition by scriptin/jmdict-simplified).",
        url: "https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project",
        license: CC_BY_SA("https://www.edrdg.org/edrdg/licence.html"),
        icon: "book-a",
      },
      {
        name: "wordfreq",
        by: "Robyn Speer",
        contribution: "Word frequencies that pick the likeliest way to split a line into words.",
        url: "https://github.com/rspeer/wordfreq",
        license: CC_BY_SA("https://github.com/rspeer/wordfreq#license"),
        icon: "layers",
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
