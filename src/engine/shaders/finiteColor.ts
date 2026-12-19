/**
 * `finiteColor`, for post passes that read a half-float scene target: unlike the 8-bit canvas it keeps NaN and Inf
 * (and the MSAA resolve turns a pixel with one bad sample into a bad pixel), and a blur or bloom would spread one such
 * texel over its whole footprint. It works like URP's Stop NaN pass (StopNaN.shader, URP 14.0.12): a texel with a NaN
 * or ±Inf channel turns black. The bit test is Common.hlsl's IsNaN / IsInf, which fast maths can't fold away.
 * Negative channels become 0, as an 8-bit or R11G11B10 target stores them (an sRGB decode's pow would make them NaN).
 * Used by the story's depth of field and post (storyDof.ts, storyPost.ts) and the live viewer's bloom (bloom.ts).
 */
export const FINITE_COLOR = /* glsl */ `
vec3 finiteColor(vec3 c) {
  return any(greaterThanEqual(floatBitsToUint(c) & 0x7FFFFFFFu, uvec3(0x7F800000u))) ? vec3(0.0) : max(c, 0.0);
}
`;
