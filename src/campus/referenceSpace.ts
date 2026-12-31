/**
 * The reference's outdoor space against the walk's (docs/campus.md "The reference's buildings"). Its viewer draws stage 38
 * as glTF (x as ours, not mirrored), but 1.28 m higher and 6.30 m further −z than our export, the walk's space: its own
 * copies of stage 38's meshes (`campus_05_syokudo`, `campus_Ground_outfield_bukatutou`) have our `3d_stage_38.glb`'s
 * bounds to the millimetre less this (measured 2026-12-30, referenceSpace.test.mjs; its outfield grass's top and extent
 * too, while its track is raised 0.68 m more and its 2nd music hall moved, its own changes). Everything of the
 * reference's outdoors (its doors, its buildings) comes into the walk by it. No three.js here, so doors.ts's tests read it.
 */
export const REF_TO_WALK = { x: 0, y: -1.28, z: 6.3 } as const;

/** A point of the reference's outdoor space in the walk's. */
export const toWalk = (x: number, y: number, z: number) => ({ x: x + REF_TO_WALK.x, y: y + REF_TO_WALK.y, z: z + REF_TO_WALK.z });
