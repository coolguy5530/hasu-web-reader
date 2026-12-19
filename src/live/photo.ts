/** Picture shapes and the lens scale, shared by Photo Studio and the character viewer. */

/** Picture shapes: width / height (0 = the whole view). */
export const RATIOS = [
  { value: 0, label: "Full view" },
  { value: 1, label: "1:1 · Avatar" },
  { value: 0.8, label: "4:5 · Post" },
  { value: 9 / 16, label: "9:16 · Phone" },
  { value: 16 / 9, label: "16:9 · Desktop" },
];

/** Approximate 35 mm equivalent focal length from vertical FOV (24 mm sensor height). */
export const fovToMm = (fovDeg: number) => 12 / Math.tan(((fovDeg * Math.PI) / 180) / 2);
export const mmToFov = (mm: number) => (2 * Math.atan(12 / mm) * 180) / Math.PI;
/** One decimal below 10 mm, where a slider step is under 0.1 mm; whole mm above. */
export const formatMm = (mm: number) => (mm < 9.95 ? mm.toFixed(1) : String(Math.round(mm)));

/** Lens slider: log scale, so each doubling of focal length gets the same width of track. */
const LENS_MM_MIN = 8;
const LENS_MM_MAX = 400;
export const LENS_STEPS = 500;
const LENS_LOG_RANGE = Math.log(LENS_MM_MAX / LENS_MM_MIN);
export const mmToLensStep = (mm: number) => {
  const clamped = Math.min(LENS_MM_MAX, Math.max(LENS_MM_MIN, mm));
  return Math.round((Math.log(clamped / LENS_MM_MIN) / LENS_LOG_RANGE) * LENS_STEPS);
};
export const lensStepToMm = (step: number) => LENS_MM_MIN * Math.exp((step / LENS_STEPS) * LENS_LOG_RANGE);
