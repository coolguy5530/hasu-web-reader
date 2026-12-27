/**
 * Whether WebGL here takes ASTC textures (astcSupport.ts), on its own without three.js: the front page's downloads
 * (src/downloads/downloads.ts) pick a costume's files by it.
 */
export const ASTC = "WEBGL_compressed_texture_astc";
let supported: boolean | null = null;

/** Whether WebGL here takes ASTC textures (probed once). `?astc=0` turns it off to compare. */
export function astcSupported(): boolean {
  if (supported !== null) return supported;
  if (new URLSearchParams(location.search).get("astc") === "0") return (supported = false);
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    supported = !!gl?.getExtension(ASTC);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    supported = false;
  }
  return supported;
}
