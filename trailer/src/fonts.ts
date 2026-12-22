// Inter from @fontsource (OFL), bundled, so a render never depends on the network. Rendering waits until it's loaded.
import { continueRender, delayRender } from "remotion";
import inter600 from "@fontsource/inter/files/inter-latin-600-normal.woff2";
import inter700 from "@fontsource/inter/files/inter-latin-700-normal.woff2";
import inter800 from "@fontsource/inter/files/inter-latin-800-normal.woff2";
import inter900 from "@fontsource/inter/files/inter-latin-900-normal.woff2";
import inter800i from "@fontsource/inter/files/inter-latin-800-italic.woff2";
import inter900i from "@fontsource/inter/files/inter-latin-900-italic.woff2";

const faces: [string, string, string][] = [
  [inter600, "600", "normal"],
  [inter700, "700", "normal"],
  [inter800, "800", "normal"],
  [inter900, "900", "normal"],
  [inter800i, "800", "italic"],
  [inter900i, "900", "italic"],
];

let started = false;
export function loadFonts() {
  if (started || typeof document === "undefined") return;
  started = true;
  const handle = delayRender("Inter");
  Promise.all(
    faces.map(([url, weight, style]) => {
      const f = new FontFace("Inter", `url(${url}) format("woff2")`, { weight, style });
      document.fonts.add(f);
      return f.load();
    }),
  )
    .then(() => continueRender(handle))
    .catch((e) => {
      console.error("font load failed", e);
      continueRender(handle);
    });
}
