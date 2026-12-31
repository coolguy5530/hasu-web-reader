import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { AudioMixer } from "../../AudioMixerSingleton";
import { loadStoryFont } from "../../characters/storyLine";
import { assetUrl } from "../../remoteAssets";
import type { ScenarioData } from "../../types/scenario";
import type { KeyLike, WalkState } from "../walkState";
import { isOffScreenPosition, type QuestPart, type QuestStep } from "./model";
import {
  readerStepLink,
  turnBackgroundAssetPath,
  turnEnglishText,
  turnVoiceAssetPath,
} from "./questUi";

/** Match `Dialogue.tsx`'s game canvas units (1920 × 1080, Expand: `.game-subtitle-overlay`'s `--game-u`). */
const u = (n: number) => `calc(var(--game-u) * ${n})`;
const WINDOW = { top: 80, bottom: 34, side: 48, gap: 6, name: 40, message: 52, english: 28, width: 1500, foot: 78, footTop: 12, hint: 24 };
const PILL = { height: 66, words: 26, gap: 18, side: 36 };
const PILL_SIZE: CSSProperties = {
  minHeight: `max(${u(PILL.height)}, 44px)`,
  padding: `0 max(${u(PILL.side)}, 16px)`,
  fontSize: `max(${u(PILL.words)}, 14px)`,
};

interface Props {
  part: QuestPart;
  scenario: ScenarioData;
  step: QuestStep;
  walk: WalkState;
  touch: boolean;
  /**
   * A 3D step's scene, played in the walk (sceneStage.ts): no picture behind the window, the voices the staging's, nothing
   * shown until its cast is in (`ready`), and each line after the first told (`onLine`, from the tap or key). `picture`: a
   * scene placed where the story has a 2D picture (scenePlace.ts), whose lines that show no one show that picture, as the
   * story does.
   */
  scene3d?: { ready: boolean; onLine: (index: number) => void; picture?: boolean };
  onComplete: () => void;
  onClose: () => void;
}

/**
 * A quest step's message window (the game's `.game-subtitle-*`, matching `Dialogue.tsx`) through
 * `step.startTurn..step.endTurn`, with "Read in Story Reader" and "Continue" on the last line to complete the step. A 2D
 * step (`mode === "2d"`) shows the story's own background picture behind it and plays each line's voice via
 * `AudioMixer`; a 3D step's scene (`scene3d`) plays in the walk behind it.
 */
export function QuestSceneWindow({ part, scenario, step, walk, touch, scene3d, onComplete, onClose }: Props) {
  const turns = useMemo(
    () => scenario.turns.slice(step.startTurn, step.endTurn + 1),
    [scenario.turns, step.startTurn, step.endTurn],
  );
  const [i, setI] = useState(0);
  const [bgFailed, setBgFailed] = useState<string | null>(null);
  const shown = useRef(0);
  shown.current = i;

  useEffect(() => {
    void loadStoryFont();
  }, []);

  useEffect(() => {
    setI(0);
    setBgFailed(null);
  }, [part.slug, step.index, step.startTurn, step.endTurn]);

  const n = turns.length;
  const scene = useRef(scene3d);
  scene.current = scene3d;
  const playTurnVoice = (index: number) => {
    // (a 3D scene's voices are its staging's)
    if (scene.current) return;
    const t = turns[index];
    if (!t) {
      AudioMixer.stopVoice();
      return;
    }
    const voicePath = turnVoiceAssetPath(t);
    if (voicePath) {
      AudioMixer.playVoice(assetUrl(voicePath), {
        startSec: t.voiceStartSec ?? 0,
        endSec: t.voiceEndSec ?? null,
      });
    } else {
      AudioMixer.stopVoice();
    }
    // Prefetch the next two turns' clips so taps start immediately.
    for (let k = index + 1; k <= Math.min(index + 2, n - 1); k++) {
      const nextPath = turnVoiceAssetPath(turns[k]);
      if (!nextPath) continue;
      const url = assetUrl(nextPath);
      if (!AudioMixer.prefetchClip(url)) {
        void fetch(url, { cache: "force-cache" })
          .then((r) => r.arrayBuffer())
          .catch(() => {});
      }
    }
  };

  // Play the initial turn's voice when the overlay opens/resets, and stop voice on unmount.
  const playTurnVoiceRef = useRef(playTurnVoice);
  playTurnVoiceRef.current = playTurnVoice;
  useEffect(() => {
    playTurnVoiceRef.current(0);
    return () => {
      if (!scene.current) AudioMixer.stopVoice();
    };
  }, [part.slug, step.index, step.startTurn, step.endTurn]);

  const next = () => {
    const at = shown.current;
    if (at >= n - 1 || (scene.current && !scene.current.ready)) return false;
    const nextIdx = at + 1;
    shown.current = nextIdx;
    setI(nextIdx);
    playTurnVoiceRef.current(nextIdx);
    scene.current?.onLine(nextIdx);
    return true;
  };
  const nextNow = useRef(next);
  nextNow.current = next;

  const actionsNow = useRef({ onComplete, onClose, n });
  actionsNow.current = { onComplete, onClose, n };

  // Hold the walk's `talk` layer while open so WASD / camera / HUD keys pause cleanly.
  useEffect(() => {
    return walk.openLayer("talk", (e: KeyLike) => {
      const target = (e as Partial<KeyboardEvent>).target;
      const onControl = target instanceof HTMLElement && !!target.closest("a,button");
      const enter = e.code === "Enter" || e.code === "NumpadEnter";
      if (e.code === "Space") {
        nextNow.current();
        return true;
      }
      if (enter && onControl) return false;
      if (enter && e.repeat) {
        nextNow.current();
        return true;
      }
      if (e.repeat) return false;
      if (e.code === "Escape") {
        AudioMixer.stopVoice();
        actionsNow.current.onClose();
        return true;
      }
      if (enter) {
        // (nothing's shown while a 3D scene's cast loads: Enter can't complete it then)
        if (scene.current && !scene.current.ready) return true;
        if (shown.current >= actionsNow.current.n - 1) {
          AudioMixer.stopVoice();
          actionsNow.current.onComplete();
        } else {
          nextNow.current();
        }
        return true;
      }
      return false;
    });
  }, [walk]);

  const turn = turns[Math.min(i, Math.max(0, n - 1))];
  if (!turn) return null;
  const loading = !!scene3d && !scene3d.ready;

  const last = i >= n - 1;
  // (a placed scene's line the story shows no one on: its picture)
  const nobody = !Object.values(turn.stateBefore?.characters ?? {}).some((ch) => ch?.visible && !isOffScreenPosition(ch.position));
  const bgPath = scene3d && !(scene3d.picture && scene3d.ready && nobody) ? null : turnBackgroundAssetPath(turn, step.background);
  const bgSrc = bgPath ? assetUrl(bgPath) : null;
  const showBg = bgSrc && bgFailed !== bgSrc;
  const enText = turnEnglishText(turn);
  const stepTitle = `${part.partTitleJp || part.partTitleEn}  ·  Step ${step.index + 1} / ${part.steps.length}`;
  const textBox: CSSProperties = { maxWidth: u(WINDOW.width) };

  return (
    <div
      className={`fixed inset-0 z-20 ${scene3d ? "" : "bg-ink"} [container-type:size] ${last ? "" : "cursor-pointer"}`}
      role="dialog"
      aria-label={stepTitle}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => next()}
    >
      {showBg && (
        <img
          src={bgSrc}
          alt=""
          onError={() => setBgFailed(bgSrc)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-3 bg-gradient-to-b from-black/60 to-transparent px-[max(0.75rem,env(safe-area-inset-left))] py-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))]">
        <div className="min-w-0 truncate rounded-full bg-black/55 px-3.5 py-1.5 text-xs text-white/90 backdrop-blur-sm">
          <span className="font-jp" lang="ja">
            {stepTitle}
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            AudioMixer.stopVoice();
            onClose();
          }}
          className="pointer-events-auto flex min-h-11 shrink-0 items-center rounded-full bg-black/65 px-4 text-sm text-white shadow backdrop-blur-sm"
        >
          Close
        </button>
      </div>

      <div className="game-subtitle-overlay">
        <div
          className="pointer-events-auto absolute inset-x-0 bottom-0 flex flex-col items-center text-center"
          style={{
            padding: `${u(WINDOW.top)} ${u(WINDOW.side)} calc(${u(WINDOW.bottom)} + env(safe-area-inset-bottom))`,
            gap: u(WINDOW.gap),
            background: "linear-gradient(to top, rgba(0,0,0,0.65), rgba(0,0,0,0))",
          }}
        >
          {loading ? (
            <p className="game-subtitle-stroke font-sans font-normal" style={{ ...textBox, fontSize: `max(${u(WINDOW.english)}, 12px)` }}>
              Loading the scene…
            </p>
          ) : (
            <>
              {turn.speakerJp && (
                <p className="game-subtitle-stroke" style={{ ...textBox, fontSize: u(WINDOW.name), lineHeight: 1.448 }} lang="ja">
                  [{turn.speakerJp}]
                </p>
              )}
              <p
                className="game-subtitle-stroke whitespace-pre-line"
                style={{ ...textBox, fontSize: u(WINDOW.message), lineHeight: 1.188 }}
                lang="ja"
              >
                {turn.textJp}
              </p>
              {enText && (
                <p
                  className="game-subtitle-stroke font-sans font-normal"
                  style={{ ...textBox, fontSize: `max(${u(WINDOW.english)}, 12px)`, lineHeight: 1.3, color: "rgba(255,255,255,0.85)" }}
                >
                  {enText}
                </p>
              )}
            </>
          )}
          <div
            className="flex flex-wrap items-center justify-center font-sans font-medium"
            style={{ minHeight: u(WINDOW.foot), paddingTop: u(WINDOW.footTop), gap: u(PILL.gap) }}
          >
            {loading ? null : !last ? (
              <span className="font-normal text-white/60" style={{ fontSize: `max(${u(WINDOW.hint)}, 12px)` }}>
                {i + 1} / {n} · {touch ? "tap" : "click"}
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className="flex items-center rounded-full bg-game-grad text-white shadow"
                  style={PILL_SIZE}
                  onClick={(e) => {
                    e.stopPropagation();
                    AudioMixer.stopVoice();
                    onComplete();
                  }}
                >
                  Continue
                </button>
                <a
                  href={readerStepLink(part.slug, step.startTurn, { startLine: step.startLine })}
                  target="_blank"
                  rel="noopener"
                  className="flex items-center rounded-full bg-black/65 text-white shadow"
                  style={PILL_SIZE}
                  onClick={(e) => e.stopPropagation()}
                >
                  Read in Story Reader
                </a>
                <button
                  type="button"
                  className="flex items-center rounded-full bg-white text-ink shadow"
                  style={PILL_SIZE}
                  onClick={(e) => {
                    e.stopPropagation();
                    AudioMixer.stopVoice();
                    onClose();
                  }}
                >
                  Close
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
