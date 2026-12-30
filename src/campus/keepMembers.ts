/**
 * Which members to build near you and which to free (the Unity walk's CampusBootstrap.KeepMembers), twice a second:
 * those past FAR freed (not the one you're talking to), those within NEAR built, nearest first, up to BUILDS_AT_ONCE
 * at a time. Distances are from where each one is now (her spot, which the living campus moves as she walks; built,
 * where her body is), not where she started.
 *
 * A build that fails is tried again RETRY_S later, TRIES times in all (a costume's fetch now and then fails on a patchy
 * link); then she's left out for this walk.
 */

/**
 * Members built within NEAR (m) of where they are and freed past FAR: the campus's parts are 40-150 m apart, so two or
 * three are in memory at once (a costume is 5-30 MB). Closer on phones.
 */
export const NEAR = { phone: 32, desktop: 48 };
export const FAR = { phone: 48, desktop: 70 };
/**
 * Builds at once (CampusBootstrap.BuildingAtOnce in the web player): one at a time left those nearby missing for a
 * minute or more while each costume came in (M12w, 2026-12-28).
 */
export const BUILDS_AT_ONCE = 3;
/** A failed build is tried again this many seconds later, this many times in all. */
export const RETRY_S = 20;
export const TRIES = 3;

/** A member's build state (campusStage.ts Npc carries these). */
export interface Kept {
  building: boolean;
  /** Her failed builds, when she may be tried again (s, the stage's clock), and whether she's given up on. */
  tries: number;
  retryAt: number;
  failed: boolean;
}

/** Where a member is now on the ground (null: nowhere to stand on the campus), and whether she's built. */
export interface Placing<T> {
  where(m: T): { x: number; z: number } | null;
  built(m: T): boolean;
}

const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Those to free: built, past FAR from you, and not the one you're talking to. */
export function toFree<T extends Kept>(members: T[], at: Placing<T>, you: { x: number; z: number }, far: number, talking: T | null): T[] {
  return members.filter((m) => {
    const p = at.where(m);
    return at.built(m) && m !== talking && p !== null && flat(p, you) > far;
  });
}

/**
 * Those to build now: within NEAR, not built, building, given up on or waiting to retry, nearest first, as many as
 * there's room for beside the `underWay` builds (counted by the caller: a build goes on for someone no longer met).
 */
export function toBuild<T extends Kept>(members: T[], at: Placing<T>, you: { x: number; z: number }, near: number, now: number, underWay: number): T[] {
  const room = BUILDS_AT_ONCE - underWay;
  if (room <= 0) return [];
  return members
    .map((m) => ({ m, p: at.where(m) }))
    .filter(({ m, p }) => p !== null && !at.built(m) && !m.building && !m.failed && now >= m.retryAt && flat(p, you) < near)
    .sort((a, b) => flat(a.p!, you) - flat(b.p!, you))
    .slice(0, room)
    .map(({ m }) => m);
}

/** A build failed: she's tried again RETRY_S later, or given up on after TRIES. Returns whether she'll be tried again. */
export function buildFailed(m: Kept, now: number): boolean {
  if (++m.tries < TRIES) {
    m.retryAt = now + RETRY_S;
    return true;
  }
  m.failed = true;
  return false;
}

/** A build came in: her tries start over. */
export function buildDone(m: Kept) {
  m.tries = 0;
  m.retryAt = 0;
}
