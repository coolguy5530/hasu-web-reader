import { isTouch } from "../live/touch";
import { isIOS } from "../app/pwa";

/**
 * Whether this device can run the campus walk's Unity version (campus-full.html, the Unity WebGL build; docs/campus.md,
 * "The Unity version"): a computer. The three.js walk (campus.html) is everyone's campus since 2026-12-31; on a computer
 * it links to the Unity version, kept for a while to compare. A touch screen or a phone doesn't get the link, and the
 * Unity page sends it to the three.js walk: the build needs a computer's memory, and its textures are ASTC. (An iPad's
 * Safari says it's a Mac: isIOS tells it by its touch points, which a keyboard's trackpad doesn't hide, as
 * `pointer: coarse` can.)
 */
export const runsUnityCampus = () => !isTouch() && !isIOS() && !/Android/i.test(navigator.userAgent);
