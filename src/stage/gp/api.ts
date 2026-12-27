/**
 * The page's side of the Live Grand Prix service (services/gp/, docs/grand-prix.md): signing in with Discord, the season, a player's
 * plays and clears, counted runs and rehearsals, the rankings. Sign-in is Discord's authorization code with PKCE (scope identify; signIn
 * below), which ends in the service's own token, kept in this browser or app.
 */
import type { PointBonus } from "./points";
import type { Ranked } from "./ranking";
import type { RunLog } from "../replay";
import type { Deck } from "../library";
import type { Rules } from "../engine/rules";
import { runsInstalled } from "../../app/pwa";
import type { Queued, Sent } from "./queue";

export const GP_URL = String(import.meta.env.VITE_GP_URL ?? "https://hasu-gp-396219585185.us-central1.run.app").replace(/\/+$/, "");
/** the Discord application (docs/grand-prix.md, "Discord") */
const DISCORD_CLIENT = "1586668121438158973";
const TOKEN = "stage-gp-token";
const USER = "stage-gp-user";
const PENDING = "stage-gp-signin";

export interface Player { id: string; name: string }
export interface SeasonInfo {
  key: string; id: number; name: string; term: number; preview: boolean;
  info: [number, number]; times: [number, number]; days: string[]; today: string | null;
  series: { id: number; name: string; plays: number }[];
  /** a preview's clock moved for testing, in ms (the admin site's Grand Prix tab); 0 when it runs on the real time */
  shifted: number;
  /** the client whose scoring it has (engine/rules.ts) */
  rules?: Rules;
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

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const randomText = (n: number) => b64url(crypto.getRandomValues(new Uint8Array(n)));
/** a sign-in waiting for its claim: its id and verifier, kept in this site's (or app's) own storage, which an installed app keeps too */
interface Pending { id: string; verifier: string; at: number }
const PENDING_MS = 10 * 60_000;
const pending = (): Pending | null => {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING) ?? "null") as Pending | null;
    return p && Date.now() - p.at < PENDING_MS ? p : null;
  } catch {
    return null;
  }
};

/**
 * Off to Discord to sign in, by the authorization code with PKCE (docs/grand-prix.md, "Discord"): a secret verifier stays here, Discord gets
 * only its hash and sends its one-time code to the Grand Prix service, and the code is claimed with the verifier. A browser tab goes to
 * Discord and is sent back to the page it was on; an installed app (src/app/pwa.ts) opens Discord in a window and waits, as an iPhone may
 * open that window in Safari: resolves to the player once the claim goes through (or on the app's next start: finishSignIn).
 */
export async function signIn(): Promise<Player | null> {
  const installed = runsInstalled();
  // (opened before any await, or a browser blocks it as not from the tap)
  const win = installed ? window.open("", "_blank") : null;
  const id = randomText(18);
  const verifier = randomText(32);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  localStorage.setItem(PENDING, JSON.stringify({ id, verifier, at: Date.now() } satisfies Pending));
  const state = installed ? id : `${id}.${b64url(new TextEncoder().encode(location.href))}`;
  const q = new URLSearchParams({
    client_id: DISCORD_CLIENT, response_type: "code", redirect_uri: `${GP_URL}/auth/discord/callback`, scope: "identify", state,
    code_challenge: challenge, code_challenge_method: "S256",
  });
  const url = `https://discord.com/oauth2/authorize?${q}`;
  if (!installed) return location.assign(url), null;
  if (win) win.location.href = url;
  else location.assign(url);
  return claim(Date.now() + PENDING_MS);
}

/** The waiting sign-in claimed with its verifier, asking again every 2 s until `until` while the service says it's still waiting */
async function claim(until: number): Promise<Player | null> {
  for (;;) {
    const p = pending();
    if (!p) return signedIn();
    const res = await fetch(`${GP_URL}/auth/discord/claim`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, verifier: p.verifier }), signal: AbortSignal.timeout(20_000),
    });
    const got = (await res.json().catch(() => null)) as { token?: string; user?: Player; error?: string } | null;
    if (res.status === 200 && got?.token && got.user) {
      localStorage.removeItem(PENDING);
      localStorage.setItem(TOKEN, got.token);
      localStorage.setItem(USER, JSON.stringify(got.user));
      return got.user;
    }
    if (res.status !== 202) {
      localStorage.removeItem(PENDING);
      throw new GpError(res.status, got?.error ?? `HTTP ${res.status}`);
    }
    if (Date.now() > until) return null;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** A return from Discord (?gp_signin=), taken off the address as this loads, so the page reads its place from the address it was at
 *  (App reads it on its first render) */
const returned = (() => {
  const url = new URL(location.href);
  const id = url.searchParams.get("gp_signin");
  if (!id) return null;
  url.searchParams.delete("gp_signin");
  history.replaceState(history.state, "", url.href);
  return id;
})();

/**
 * Back from Discord in a tab, or an installed app started while a sign-in was waiting (its window may have ended in Safari): the code
 * claimed for the service's token. Null if no sign-in is waiting.
 */
export async function finishSignIn(): Promise<Player | null> {
  const p = pending();
  if (returned && p?.id !== returned) throw new Error("that sign-in was started in another browser");
  // (a tab that left a sign-in unfinished doesn't wait for it: only a return, or an app whose window may still be open)
  if (!p || (!returned && !runsInstalled())) return null;
  // (a tab back from Discord: the code is there already, but give it a few tries; an app: its window may still be open)
  return claim(Date.now() + (returned ? 6000 : PENDING_MS));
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

/** Whether an error is the service not answering (no connection, a timeout, the service down), not its refusal: such a run is kept
 *  and sent later (gp/queue.ts, #672) */
export const noAnswer = (e: unknown): boolean => !(e instanceof GpError) || e.status >= 500;
/** A kept run sent: in, refused for good (the Grand Prix is over, the run already in, its 3 hours past), or no answer again */
export async function sendKept(q: Queued): Promise<Sent> {
  try {
    await call("POST", q.kind === "finish" ? "/run/finish" : "/run/rehearsal", q.body, 45_000);
    return "sent";
  } catch (e) {
    // (signed out, or too many at once: kept for later too)
    return noAnswer(e) || (e as GpError).status === 401 || (e as GpError).status === 429 ? "offline" : "refused";
  }
}
