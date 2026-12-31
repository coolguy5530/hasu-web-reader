import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Users } from "lucide-react";
import { KeyCap } from "./KeyCap";
import { SignNames, type SignSource } from "./SignNames";
import { faceIconUrl, type CampusNpc } from "../npcs";
import { MEMBER_COLORS } from "../../live/memberColors";
import type { CampusStatus, KeyHandler, WalkState } from "../walkState";

/** What E (or the prompt's button) does here, in the words on the button (walkState.ts `here`). */
export interface HudPrompt {
  label: string;
  press: () => void;
}
/** A line two members say to each other near her (CampusLiving's overheard chip), and Q's watch where it can be watched. */
export interface HudOverheard {
  speakerJa: string;
  ja: string;
  en: string | null;
  /** What Q (or a tap on the chip) does now: "Watch" the chat through the story's cameras, "Stop watching", or nothing. */
  watch: "Watch" | "Stop watching" | null;
  toggleWatch: () => void;
}

interface Props {
  status: CampusStatus;
  /** The walk's state (walkState.ts): Walk as opens its `menu` layer, which then has the keys. */
  walk: WalkState;
  /** Something has the walk busy (walkState.ts `busy`): no Walk as, and the HUD's keys wait. */
  busy: boolean;
  /** Loading, moving or walking as someone else (walkState.ts `loading`): the loading chip. */
  loading: boolean;
  /** No keys to press (a touch screen): no key caps. */
  touch: boolean;
  /** A short note in the middle of the screen (a switch that didn't load), or null. */
  note: string | null;
  /** Something's open over the walk (a talk: its window has the keys and the foot of the screen). */
  talking: boolean;
  prompt: HudPrompt | null;
  /** The school day's clock chip (K): its words and its picker; null where the walk has no clock. */
  clock: { text: string; open: () => void } | null;
  /** The crowd's toggle (B); null where there's no crowd to show. */
  crowd: { on: boolean; toggle: () => void } | null;
  overheard: HudOverheard | null;
  /** Door names over the walk; null where the place has none. */
  signs: SignSource | null;
  /** Who can be walked as (The Buds' eight), who she is now, and the switch. */
  members: readonly CampusNpc[];
  playing: number | undefined;
  walkAs: (cid: number) => void;
  /** Where the HUD's keys go while the walk has them (CampusStage.hudKeys, after moving and E; null: none). */
  setWalkKeys: (keys: KeyHandler | null) => void;
  /** The page's own buttons after the HUD's in the top-right corner (Home). */
  corner: ReactNode;
}

const KEY_CAP = 30;

/**
 * What's drawn over the campus walk (CampusHud.cs, its parts outside a show): the prompt (E), the clock (K), the crowd
 * (B), the overheard chat (Q), the door names, Walk as (C) and the loading and failure chip. Every key has a tap: each
 * is a button with its key cap first (none on touch screens). The keys come through walkState.ts's layers: E is the
 * stage's, C, K, B and Q the walk's after it, and the open Walk as its own `menu` layer. The minimap and the talk's
 * window are their own parts.
 */
export function CampusHud(p: Props) {
  const [menu, setMenu] = useState(false);
  const ready = p.status === "ready";
  const canMenu = ready && !p.busy && !p.talking;
  const watching = p.overheard?.watch === "Stop watching";
  // (watching a chat through the story's cameras: only its chip)
  const overlay = p.talking || menu || watching;
  useEffect(() => {
    if (!canMenu) setMenu(false);
  }, [canMenu]);
  // open, Walk as has the keys (C or Esc close it) and the walk under it stops
  const { walk, setWalkKeys } = p;
  useEffect(() => {
    if (!menu) return;
    return walk.openLayer("menu", (e) => {
      if (e.repeat || (e.code !== "KeyC" && e.code !== "Escape")) return false;
      setMenu(false);
      return true;
    });
  }, [menu, walk]);

  /** What one of the HUD's keys does now, if anything (otherwise it's left to the page). */
  const keyAct = (code: string): (() => void) | null => {
    if (code === "KeyC") return canMenu ? () => setMenu(true) : null;
    if (code === "Escape") return watching && p.overheard ? p.overheard.toggleWatch : null;
    // (Q again, as Esc, stops watching: TalkCamera's)
    if (code === "KeyQ") return p.overheard?.watch && (watching || !p.busy) ? p.overheard.toggleWatch : null;
    if (watching || p.busy) return null;
    if (code === "KeyK") return p.clock?.open ?? null;
    if (code === "KeyB") return p.crowd?.toggle ?? null;
    return null;
  };
  const keyActNow = useRef(keyAct);
  keyActNow.current = keyAct;
  useEffect(() => {
    setWalkKeys((e) => {
      const act = e.repeat ? null : keyActNow.current(e.code);
      act?.();
      return !!act;
    });
    return () => setWalkKeys(null);
  }, [setWalkKeys]);

  const cap = (k: string) => (p.touch ? null : <KeyCap k={k} height={KEY_CAP} />);
  // (taps on the HUD aren't drags of the camera)
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  const chip = p.status === "failed" ? null : p.status === "loading" || p.loading ? "Loading…" : p.note;
  const promptShown = ready && !!p.prompt && !overlay && !p.busy;

  return (
    <>
      {ready && p.signs && <SignNames source={p.signs} active={!overlay && !p.busy} />}

      {ready && p.clock && !overlay && (
        <button
          className="absolute left-[max(0.75rem,env(safe-area-inset-left))] top-[calc(max(0.75rem,env(safe-area-inset-top))+140px)] flex min-h-11 items-center gap-2 rounded-full border border-white/55 bg-[#0d1424]/80 px-4 text-sm text-white"
          onPointerDown={stop}
          onClick={p.clock.open}
        >
          {cap("K")}
          {p.clock.text}
        </button>
      )}

      {ready && p.overheard && (!overlay || watching) && (
        // (over the prompt's row while it shows, not under it)
        <div className={`pointer-events-none absolute inset-x-0 flex justify-center px-4 ${promptShown ? "bottom-[calc(max(2rem,env(safe-area-inset-bottom))+4rem)]" : "bottom-[max(2.5rem,env(safe-area-inset-bottom))]"}`}>
          <button
            className="pointer-events-auto flex max-w-2xl flex-col items-center rounded-2xl border border-white/25 bg-[#0d1424]/75 px-5 py-2 text-center text-white disabled:pointer-events-none"
            disabled={!p.overheard.watch}
            onPointerDown={stop}
            onClick={p.overheard.toggleWatch}
          >
            <span className="font-jp text-base" lang="ja">[{p.overheard.speakerJa}] {p.overheard.ja}</span>
            {p.overheard.en && <span className="mt-0.5 text-sm text-white/80">{p.overheard.en}</span>}
            {p.overheard.watch && (
              <span className="mt-1.5 flex items-center gap-2 text-sm">
                {cap("Q")}
                {p.overheard.watch}
              </span>
            )}
          </button>
        </div>
      )}

      <div className="absolute right-[max(0.75rem,env(safe-area-inset-right))] top-[max(0.75rem,env(safe-area-inset-top))] flex max-w-[calc(100vw-164px)] flex-wrap items-center justify-end gap-2 sm:max-w-none sm:flex-nowrap">
        {ready && p.crowd && !overlay && (
          <button
            className={`flex min-h-11 items-center gap-2 rounded-full px-4 text-sm shadow ${p.crowd.on ? "bg-game-grad text-white" : "bg-white text-ink"}`}
            aria-pressed={p.crowd.on}
            onPointerDown={stop}
            onClick={p.crowd.toggle}
          >
            {cap("B")}
            {/* (a phone's row beside the minimap: the word, and a check while it's on, besides its colour) */}
            {p.touch ? <>Crowd{p.crowd.on && <Check size={16} aria-hidden />}</> : p.crowd.on ? "Crowd: On" : "Crowd: Off"}
          </button>
        )}
        {canMenu && (
          <button
            className="flex min-h-11 items-center gap-2 rounded-full bg-white px-4 text-sm text-ink shadow"
            aria-label="Characters"
            onPointerDown={stop}
            onClick={() => setMenu(true)}
          >
            {cap("C")}
            <Users size={18} aria-hidden className={p.touch ? "" : "hidden"} />
            {/* (phones: the icon alone, so the row fits beside the minimap at 390 px with the crowd's pill) */}
            <span className={p.touch ? "hidden sm:inline" : ""}>Characters</span>
          </button>
        )}
        {p.corner}
      </div>

      {promptShown && p.prompt && (
        <button
          className="absolute bottom-[max(2rem,env(safe-area-inset-bottom))] right-[max(1.5rem,env(safe-area-inset-right))] flex min-h-12 items-center gap-3 rounded-full bg-game-grad px-6 text-base text-white shadow-lg"
          onPointerDown={stop}
          onClick={p.prompt.press}
        >
          {cap("E")}
          {p.prompt.label}
        </button>
      )}

      {menu && (
        <div
          className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/60 p-4"
          onPointerDown={stop}
          onClick={() => setMenu(false)}
        >
          <p className="mb-4 text-xl text-white">Walk as</p>
          <div className="grid w-full max-w-2xl grid-cols-4 gap-2 sm:gap-4">
            {p.members.map((m) => {
              const me = m.cid === p.playing;
              return (
                <button
                  key={m.cid}
                  className={`flex flex-col items-center rounded-xl px-1 py-3 text-white ${me ? "bg-white/20 ring-2" : "bg-white/10"}`}
                  style={me ? { ["--tw-ring-color" as string]: MEMBER_COLORS[m.cid] ?? "#fff" } : undefined}
                  aria-current={me || undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenu(false);
                    if (!me) p.walkAs(m.cid);
                  }}
                >
                  <img
                    src={faceIconUrl(m.cid)}
                    alt=""
                    className="size-12 rounded-full border-[3px] bg-white sm:size-20 sm:border-4"
                    style={{ borderColor: MEMBER_COLORS[m.cid] ?? "#fff" }}
                  />
                  <span className="mt-2 text-sm sm:text-base">{m.name}</span>
                  <span className="font-jp text-xs text-white/75 sm:text-sm" lang="ja">{m.ja}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {(chip || p.status === "failed") && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
          {chip ? (
            <p className="rounded-full bg-black/50 px-4 py-2 text-sm">{chip}</p>
          ) : (
            <div className="pointer-events-auto flex flex-col items-center gap-3 rounded-2xl bg-black/50 px-5 py-4 text-sm">
              <p>Couldn't load the campus.</p>
              <button className="min-h-11 rounded-full bg-game-grad px-5 text-white" onClick={() => location.reload()}>
                Reload
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
