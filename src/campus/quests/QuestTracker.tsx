import type { PointerEvent } from "react";
import { KeyCap } from "../hud/KeyCap";
import type { QuestPart, QuestStep } from "./model";
import type { QuestWay } from "./useQuestWaypoint";
import { readerStepLink, stepActionState, stepObjectiveText, stepPlaceSubLabel } from "./questUi";

interface Props {
  part: QuestPart | null;
  step: QuestStep | null;
  loading: boolean;
  error: string | null;
  touch: boolean;
  /** Whether the outdoor minimap + clock chip are shown above the tracker (default: true). */
  onCampus?: boolean;
  /** The way on to a 3D step's place (useQuestWaypoint), or null. */
  way?: QuestWay;
  /** Straight there, as the Places list goes (a place no door leads to from here). */
  onGo?: () => void;
  /** Where she's arrived and the step's scene can play in the walk (sceneStage.ts): start it. */
  onStartScene?: () => void;
  onPlay2D: () => void;
  onAdvance: () => void;
  onOpenList: () => void;
}

/**
 * Compact HUD tracker card for the active M8 story quest (matches `CampusHud.tsx`'s dark pill/card look).
 * Positioned below the clock chip on the left while outdoors (and top-left inside rooms) so it stays clear
 * of the minimap, top-right pills, touch joystick, and bottom-right E prompt on both desktop and 390 px phones.
 */
export function QuestTracker({
  part,
  step,
  loading,
  error,
  touch,
  onCampus = true,
  way = null,
  onGo,
  onStartScene,
  onPlay2D,
  onAdvance,
  onOpenList,
}: Props) {
  if (!part && !loading && !error) return null;

  const stop = (e: PointerEvent) => e.stopPropagation();
  const action = step ? stepActionState(step) : null;
  const subPlace = step ? stepPlaceSubLabel(step) : null;
  const isLastStep = !!(part && step && step.index >= part.steps.length - 1);
  const topClass = onCampus
    ? "top-[calc(max(0.75rem,env(safe-area-inset-top))+194px)]"
    : "top-[calc(max(0.75rem,env(safe-area-inset-top))+60px)] md:top-[max(0.75rem,env(safe-area-inset-top))]";

  return (
    <aside
      aria-label="Active quest"
      onPointerDown={stop}
      className={`pointer-events-auto absolute left-[max(0.75rem,env(safe-area-inset-left))] ${topClass} flex w-[min(288px,calc(100vw-1.5rem))] flex-col gap-1.5 rounded-2xl border border-white/25 bg-[#0d1424]/80 px-3.5 py-2.5 text-white shadow backdrop-blur-sm`}
    >
      {loading && !step ? (
        <p className="text-sm text-white/80">Loading quest…</p>
      ) : error && !step ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-rose-200">{error}</p>
          <button
            type="button"
            onClick={onOpenList}
            className="flex min-h-9 shrink-0 items-center rounded-full bg-white/15 px-3 text-xs text-white"
          >
            Quests
          </button>
        </div>
      ) : part && step && action ? (
        <>
          <div className="flex items-center justify-between gap-2 text-xs text-white/75">
            <span className="min-w-0 truncate font-jp" lang="ja">
              {part.partTitleJp || part.partTitleEn}
            </span>
            <span className="shrink-0 tabular-nums">
              Step {step.index + 1} / {part.steps.length}
            </span>
          </div>

          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">
              {stepObjectiveText(step, way?.kind === "here")}
            </p>
            {subPlace && <p className="truncate font-jp text-xs text-white/70" lang="ja">{subPlace}</p>}
            {way?.kind === "here" && <p className="text-xs font-medium text-[#ffb3d1]">You're here</p>}
            {way?.kind === "door" && <p className="truncate text-xs text-white/70">Next: {way.door.name}</p>}
          </div>

          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {action.kind === "play2d" ? (
              <button
                type="button"
                onClick={onPlay2D}
                className="flex min-h-10 items-center rounded-full bg-game-grad px-3.5 text-xs font-medium text-white shadow"
              >
                {action.buttonLabel}
              </button>
            ) : (
              <>
                {way?.kind === "list" && onGo && (
                  <button
                    type="button"
                    onClick={onGo}
                    className="flex min-h-10 items-center rounded-full bg-white px-3.5 text-xs font-medium text-ink shadow"
                  >
                    Go there
                  </button>
                )}
                {onStartScene ? (
                  <button
                    type="button"
                    onClick={onStartScene}
                    className="flex min-h-10 items-center gap-1.5 rounded-full bg-game-grad px-3.5 text-xs font-medium text-white shadow"
                  >
                    {!touch && <KeyCap k="E" height={20} />}
                    Start scene
                  </button>
                ) : (
                  <a
                    href={readerStepLink(part.slug, step.startTurn, { startLine: step.startLine })}
                    target="_blank"
                    rel="noopener"
                    className="flex min-h-10 items-center rounded-full bg-game-grad px-3.5 text-xs font-medium text-white shadow"
                  >
                    Read scene
                  </a>
                )}
                <button
                  type="button"
                  onClick={onAdvance}
                  className="flex min-h-10 items-center rounded-full bg-white/15 px-3 text-xs text-white hover:bg-white/25"
                >
                  {isLastStep ? "Complete" : "Next step"}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onOpenList}
              aria-label="Open quests"
              className="ml-auto flex min-h-10 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs text-white/90 hover:bg-white/20"
            >
              {!touch && <KeyCap k="J" height={20} />}
              <span>Steps</span>
            </button>
          </div>
        </>
      ) : null}
    </aside>
  );
}
