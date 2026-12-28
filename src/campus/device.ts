import { isTouch } from "../live/touch";

/**
 * Whether this device plays the full campus (campus-full.html, the Unity WebGL build; docs/campus.md, "The full
 * campus"): a computer. Touch screens and phones get the three.js walk (campus.html) instead: the build needs a
 * computer's memory, and its textures are ASTC. (An iPad's Safari says it's a Mac, hence the touch check.) The two
 * pages send each other's visitors across on this one test, so they can't bounce.
 */
export const playsFullCampus = () => !isTouch() && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
