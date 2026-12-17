/**
 * A touch screen (phone or tablet): lighter defaults (LiveViewer) and lowMemory. Its own module so the costume picker
 * (CastEditor.tsx, also in the story reader) doesn't pull LiveStage into the reader's bundle.
 */
export const isTouch = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
