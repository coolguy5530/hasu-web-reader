/**
 * The page's side of the Live Grand Prix service (services/gp/, docs/grand-prix.md): signing in with Discord, the season, a player's
 * plays and clears, counted runs and rehearsals, the rankings. Sign-in is Discord's implicit grant (scope identify): Discord sends the
 * page back with an access token in its address's fragment, which goes to the service once and is swapped for the service's own token,
 * kept in this browser.
 */
import type { PointBonus } from "./points";
import type { Ranked } from "./ranking";
import type { RunLog } from "../replay";
import type { Deck } from "../library";

export const GP_URL = String(import.meta.env.VITE_GP_URL ?? "https://hasu-gp-396219585185.us-central1.run.app").replace(/\/+$/, "");
/** the Discord application (docs/grand-prix.md, "Discord") */
const DISCORD_CLIENT = "1586668121438158973";
const TOKEN = "stage-gp-token";
const USER = "stage-gp-user";
const STATE = "stage-gp-state";

export interface Player { id: string; name: string }
export interface SeasonInfo {
  key: string; id: number; name: string; term: number; preview: boolean;
  info: [number, number]; times: [number, number]; days: string[]; today: string | null;
  series: { id: number; name: string; plays: number }[];
  /** a preview's clock moved for testing, in ms (the admin site's Grand Prix tab); 0 when it runs on the real time */
  shifted: number;
}
export type SeasonStatus = "notice" | "open" | "results" | "next";
export interface PlayerSeason {
  clears: number[];
  plays: Record<string, Record<string, number>>;
  best: Record<string, Record<string, { pt: string; love: string; stage: number; song: number }>>;
}
/** a run as the service judged it: `best` is the day's best Pt. on its series before it (a rehearsal's is 0) */
export interface RunResult { love: string; pt: string; stars: number; rows: PointBonus[]; best: string; isBest: boolean; counted: boolean }
export interface Ranking { board: string; day: string | null; players: number; top: Ranked[]; me: Ranked | null }
export interface RunAsk { season: string; stage: number; song: number; deck: Deck; support: number }

export const signedIn = (): Player | null => {
  try {
    return localStorage.getItem(TOKEN) ? (JSON.parse(localStorage.getItem(USER) ?? "null") as Player | null) : null;
  } catch {
    return null;
  }
};
export function signOut(): void {
  localStorage.removeItem(TOKEN);
  localStorage.removeItem(USER);
}

/** where Discord sends the page back: this page, at its own address (the beta has two) */
const back = () => new URL("stage.html", new URL(import.meta.env.BASE_URL, location.origin)).href;

/** Off to Discord to sign in; it comes back to this page, and the address it was at is kept to return to */
export function signIn(): void {
  const state = crypto.getRandomValues(new Uint32Array(2)).join("-");
  sessionStorage.setItem(STATE, JSON.stringify({ state, then: location.href }));
  const q = new URLSearchParams({ client_id: DISCORD_CLIENT, response_type: "token", redirect_uri: back(), scope: "identify", state });
  location.assign(`https://discord.com/oauth2/authorize?${q}`);
}

/** A return from Discord, taken off the address as this loads, so the page reads its place from the address it was at (App reads it
 *  on its first render) */
const returned = (() => {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (!hash.has("access_token") && !hash.has("error")) return null;
  const kept = JSON.parse(sessionStorage.getItem(STATE) ?? "null") as { state: string; then: string } | null;
  sessionStorage.removeItem(STATE);
  history.replaceState(history.state, "", kept?.then ?? location.pathname + location.search);
  return { hash, kept };
})();

/** Back from Discord: its token for the service's. Null if this isn't a return from Discord. */
export async function finishSignIn(): Promise<Player | null> {
  if (!returned) return null;
  const { hash, kept } = returned;
  if (!kept || hash.get("state") !== kept.state || !hash.get("access_token")) throw new Error(hash.get("error_description") ?? "sign-in didn't finish");
  const got = await call<{ token: string; user: Player }>("POST", "/auth/discord", { accessToken: hash.get("access_token") });
  localStorage.setItem(TOKEN, got.token);
  localStorage.setItem(USER, JSON.stringify(got.user));
  return got.user;
}

export class GpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
/** `wait`: how long before it's given up (a run's record goes up from a phone on a slow link, and the result waits for it) */
async function call<T>(method: string, path: string, body?: unknown, wait = 20_000): Promise<T> {
  const token = localStorage.getItem(TOKEN);
  const res = await fetch(GP_URL + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(wait),
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.status === 401 && token) signOut();
  if (!res.ok || !json) throw new GpError(res.status, json?.error ?? `HTTP ${res.status}`);
  return json;
}

export const season = () => call<{ now: number; status: SeasonStatus | null; season: SeasonInfo | null }>("GET", "/season");
export const me = () => call<{ user: Player; season: string | null; player: PlayerSeason | null }>("GET", "/me");
export const forgetMe = () => call<{ deleted: true }>("DELETE", "/me").then(() => signOut());
export const startRun = (ask: RunAsk) => call<{ run: string; seed: number }>("POST", "/run/start", ask);
export const finishRun = (seasonKey: string, run: string, log: RunLog, love: bigint) =>
  call<RunResult>("POST", "/run/finish", { season: seasonKey, run, log, love: String(love) }, 45_000);
export const rehearse = (ask: RunAsk, log: RunLog) => call<RunResult>("POST", "/run/rehearsal", { ...ask, log }, 45_000);
export const ranking = (seasonKey: string, board: string, day?: string) =>
  call<Ranking>("GET", `/ranking?${new URLSearchParams({ season: seasonKey, board, ...(day ? { day } : {}) })}`);
