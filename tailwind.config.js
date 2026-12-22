import defaultTheme from "tailwindcss/defaultTheme";

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./*.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    // phones from 375 px up, roomier than a 320 px one; first, so its rules come before sm/md/lg in the CSS (an extended
    // screen would come after them and win over sm:). Arbitrary min-[…] variants don't compile with the raw screens below
    screens: { xs: "375px", ...defaultTheme.screens },
    // the game's UI weights only, Regular and Medium (docs/ui.md "Type"): no font-semibold or font-bold to reach for, which
    // would render as a synthesized bold (no heavier Poppins face is loaded)
    fontWeight: { normal: "400", medium: "500" },
    extend: {
      screens: {
        // the choreo viewer's side-by-side layout; narrower or shorter screens (phones, either way
        // up) stack the stage, the transport and the settings like a video app
        wide: { raw: "(min-width: 768px) and (min-height: 520px)" },
        // landscape phones: too short to pin the stage while the settings scroll under it
        short: { raw: "(max-height: 519px)" },
        // a phone on its side, not just a short screen (a small phone upright can be under 520 px in a browser)
        sideways: { raw: "(max-height: 519px) and (orientation: landscape)" },
        // touch screens: bigger targets, touch gestures instead of keyboard shortcuts
        touch: { raw: "(pointer: coarse)" },
        // below md (the raw screens above turn off Tailwind's max-* variants)
        phone: { max: "767px" },
      },
      keyframes: {
        // the choreo viewer's "‹ −5" skip flash popping in (it fades out with a transition, so no
        // fill mode: the animation mustn't hold the opacity)
        "seek-pop": {
          "0%": { opacity: "0", transform: "scale(0.85)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        // its skip buttons when Shift changes their step: a quick bounce
        "skip-pop": {
          "0%": { transform: "scale(1)" },
          "40%": { transform: "scale(1.3)" },
          "100%": { transform: "scale(1)" },
        },
        // the choreo viewer's "swipe to look around" tip (LookTip.tsx): the hand swinging along its arc
        "look-swipe": {
          "0%, 100%": { transform: "translate(-22px, -2px) rotate(-12deg)" },
          "50%": { transform: "translate(22px, -2px) rotate(12deg)" },
        },
        // the choreo viewer's "tap to show the controls" note after Hide UI: in, a moment on screen, out
        "hint-fade": {
          "0%, 100%": { opacity: "0" },
          "10%, 75%": { opacity: "1" },
        },
        "intro-rise": {
          "0%": { transform: "translateY(28px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        // the character viewer's motion thumbnails: a strip of frames slid one frame a step (steps(--frames), its
        // duration the motion's own, --loop; both set inline)
        "motion-strip": {
          "100%": { transform: "translateX(-100%)" },
        },
      },
      animation: {
        "seek-pop": "seek-pop 0.15s ease-out",
        "skip-pop": "skip-pop 0.25s ease-out",
        "look-swipe": "look-swipe 1.8s ease-in-out infinite",
        "hint-fade": "hint-fade 2.5s ease-in-out forwards",
        "intro-rise": "intro-rise 0.55s cubic-bezier(0.16, 1, 0.3, 1) backwards",
        "motion-strip": "motion-strip var(--loop, 2s) steps(var(--frames, 8)) infinite",
      },
      // the site's colours (docs/ui.md): the page, raised surfaces (menus, dialogs), dividers, text, secondary text,
      // and the one colour for actions and selection. CSS variables (rgb channels, so `bg-ink/90` still works), set in
      // src/index.css: today's dark values by default, and the front page's light ones under [data-theme="light"]
      // (src/home/theme.ts; docs/ui.md "Light mode")
      colors: {
        ink: "rgb(var(--c-ink) / <alpha-value>)",
        surface: "rgb(var(--c-surface) / <alpha-value>)",
        line: "rgb(var(--c-line) / <alpha-value>)",
        fg: "rgb(var(--c-fg) / <alpha-value>)",
        muted: "rgb(var(--c-muted) / <alpha-value>)",
        // the one accent across the site for text, outlines and selection (the user, 2026-12-17); the reader's periwinkle
        // from the start: no UI object in the game's 5.1.0 data.unity3d uses it (its flat accent is #73a1ff, docs/ui.md)
        action: "rgb(var(--c-action) / <alpha-value>)",
        // the game's own buttons (its 5.1.0 UI, read from the APK's prefabs and sprites, 2026-12-18), which the
        // character viewer's controls take: the accent (selected pills and labels, ui_common_btn_blue_on), the tab
        // underline (ui_common_tab_base_on), the pale fill (ui_common_btn_blue_off), the settings toggle's dark
        // (quality_setting_tab_on), its strip, and the gradient's two ends (bgImage game-grad)
        game: {
          accent: "#73a1ff",
          tab: "#7cb5fd",
          pale: "#f0f8ff",
          slate: "#5d6c75",
          strip: "#f7f8f8",
          from: "#65defc",
          to: "#938aff",
          // the 活動記録 screen's year band (ActivityRecordYearScroll's Image) and the unchosen tab icons' grey (the
          // ui_idolmeet_tab_icon_*_gray twins), for the front page's light mode
          band: "#bccffc",
          gray: "#9cacb4",
        },
      },
      // the game's own fill for buttons, toggles and bars: 230 of the 395 GradientColors in its UI (data.unity3d, 5.1.0) run
      // left #65defc to right #938aff, with white text on them (docs/ui.md); game-grad is the character viewer's name for it
      backgroundImage: {
        "action-gradient": "linear-gradient(to right, #65defc, #938aff)",
        "game-grad": "linear-gradient(90deg, #65defc, #938aff)",
      },
      fontFamily: {
        // Poppins: the game's Latin face (its UI TMP fonts are Poppins-Regular/Medium/Light; Japanese is Noto Sans JP Medium,
        // which the browser falls through to for kana and kanji). The user asked for it site-wide, 2026-12-18; docs/ui.md
        // "Poppins Fallback": Arial sized like Poppins until it loads (src/index.css)
        sans: ["Poppins", "Poppins Fallback", "Noto Sans JP", "system-ui", "sans-serif"],
        jp: ["Noto Sans JP", "Hiragino Sans", "Meiryo", "sans-serif"],
        // the 活動記録 row's Latin text (src/home/story.tsx), where the game sets Poppins Regular: the same face as `sans`,
        // without its Japanese fallback
        poppins: ["Poppins", "Poppins Fallback", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [
    // `light:`: the front page's light mode (data-theme="light" on its <html>, src/home/theme.ts), for what the colour
    // tokens alone can't carry (a game colour that fails contrast as text, a picture made for the dark page). Not inside a
    // data-theme="dark" island (the entrance), and in :where() so it adds no specificity: it beats the plain utility it
    // overrides (it comes after it) but not hover:, focus: and the like (one pseudo-class more)
    ({ addVariant }) =>
      addVariant("light", ':where([data-theme="light"]) &:not(:where([data-theme="dark"], [data-theme="dark"] *))'),
  ],
};
