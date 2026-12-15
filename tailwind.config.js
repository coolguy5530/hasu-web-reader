/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      screens: {
        // the choreo viewer's side-by-side layout; narrower or shorter screens (phones, either way
        // up) stack the stage, the transport and the settings like a video app
        wide: { raw: "(min-width: 768px) and (min-height: 520px)" },
        // landscape phones: too short to pin the stage while the settings scroll under it
        short: { raw: "(max-height: 519px)" },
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
        // the front page's entrance: the wallpaper full screen, drifting out, its title rising in over it, then settling
        // into the hero at the top (no end keyframe: it ends at the header's own height); then the rest rises in
        "hero-settle": {
          "0%, 62%": { height: "100vh" },
        },
        // the same on a phone, whose hero has a minimum height (its text can make it taller)
        "hero-settle-min": {
          "0%, 62%": { minHeight: "100vh" },
        },
        "hero-zoom": {
          "0%": { transform: "scale(1.15)" },
          "100%": { transform: "scale(1)" },
        },
        "intro-rise": {
          "0%": { transform: "translateY(28px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
      },
      animation: {
        "seek-pop": "seek-pop 0.15s ease-out",
        "skip-pop": "skip-pop 0.25s ease-out",
        "look-swipe": "look-swipe 1.8s ease-in-out infinite",
        "hint-fade": "hint-fade 2.5s ease-in-out forwards",
        "hero-settle": "hero-settle 2.6s cubic-bezier(0.65, 0, 0.35, 1)",
        "hero-settle-min": "hero-settle-min 2.6s cubic-bezier(0.65, 0, 0.35, 1)",
        "hero-zoom": "hero-zoom 1.4s cubic-bezier(0.16, 1, 0.3, 1)",
        "intro-rise": "intro-rise 0.55s cubic-bezier(0.16, 1, 0.3, 1) backwards",
      },
      fontFamily: {
        sans: ["Inter", "Noto Sans JP", "system-ui", "sans-serif"],
        jp: ["Noto Sans JP", "Hiragino Sans", "Meiryo", "sans-serif"],
      },
    },
  },
  plugins: [],
};
