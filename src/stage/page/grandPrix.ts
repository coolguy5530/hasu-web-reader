/**
 * The Live Grand Prix as the page knows it (gp/api.ts): the season the service runs, who's signed in, and their plays and clears in it.
 * One store for the list and a stage's screen, read with useGrandPrix().
 */
import { useSyncExternalStore } from "react";
import { type Player, type PlayerSeason, type SeasonInfo, type SeasonStatus, finishSignIn, me, season, sendKept, signIn, signedIn } from "../gp/api";
import { type Queued, createQueue } from "../gp/queue";

export interface GpState {
  loaded: boolean;
  /** the service didn't answer */
  down: boolean;
  status: SeasonStatus | null;
  season: SeasonInfo | null;
  player: Player | null;
  mine: PlayerSeason | null;
  /** what went wrong signing in, said once */
  signInError: string | null;
  /** the player's runs kept while the service didn't answer, not sent yet (#672) */
  waiting: number;
}

const kept = createQueue(localStorage);
let state: GpState = { loaded: false, down: false, status: null, season: null, player: signedIn(), mine: null, signInError: null, waiting: kept.waiting(signedIn()?.id ?? "") };
const listeners = new Set<() => void>();
const set = (s: Partial<GpState>) => {
  state = { ...state, ...s };
  for (const f of listeners) f();
};

let started = false;
/** The season, and the player's part in it; again after a run */
export async function refresh(): Promise<void> {
  try {
    const [s, m] = await Promise.all([season(), signedIn() ? me().catch(() => null) : Promise.resolve(null)]);
    set({ loaded: true, down: false, status: s.status, season: s.season, player: m?.user ?? signedIn(), mine: m && m.season === s.season?.key ? m.player : null });
    void sendKeptRuns();
  } catch {
    set({ loaded: true, down: true });
  }
}
async function begin() {
  if (started) return;
  started = true;
  // (the season shows meanwhile: an app's waiting sign-in can take minutes)
  void finishSignIn().then(
    (p) => p && (set({ player: p, signInError: null }), void refresh()),
    (e) => set({ signInError: e instanceof Error ? e.message : String(e) }),
  );
  // (back online: kept runs go)
  addEventListener("online", () => void refresh());
  await refresh();
}
export const signedOut = () => set({ player: null, mine: null, waiting: 0 });

/** A run the service didn't answer for, kept to send later (gp/queue.ts) */
export function keepRun(kind: Queued["kind"], body: Queued["body"]): void {
  const p = state.player;
  if (!p) return;
  kept.add({ kind, user: p.id, body });
  set({ waiting: kept.waiting(p.id) });
}
/** The player's kept runs sent, once the service answers again; the season read again if any went in */
async function sendKeptRuns(): Promise<void> {
  const p = state.player;
  if (!p || !kept.waiting(p.id)) return;
  const r = await kept.flush(p.id, sendKept);
  set({ waiting: r.left });
  if (r.sent) await refresh();
}
/** The sign-in buttons: off to Discord (a tab leaves; an installed app waits for its window, then shows the player) */
export async function startSignIn(): Promise<void> {
  set({ signInError: null });
  try {
    const p = await signIn();
    if (p) {
      set({ player: p });
      await refresh();
    }
  } catch (e) {
    set({ signInError: e instanceof Error ? e.message : String(e) });
  }
}
export const clearSignInError = () => set({ signInError: null });

export function useGrandPrix(): GpState {
  void begin();
  return useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), () => state);
}

/** the plays a player has left today on a series (null: no limit) */
export function playsLeft(s: GpState, series: { id: number; plays: number }): number | null {
  if (!series.plays) return null;
  const used = (s.season?.today && s.mine?.plays[s.season.today]?.[series.id]) || 0;
  return Math.max(0, series.plays - used);
}
/** whether runs on this Grand Prix go to the service: it's the season's, and it's on */
export const isLive = (s: GpState, gpId: number | undefined) => !!gpId && s.status === "open" && s.season?.id === gpId;
