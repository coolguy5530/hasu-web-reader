import React from "react";
import type { DialogueTurn, ScenarioData } from "../types/scenario";
import { JapaneseLookupText } from "./JapaneseLookupText";

/**
 * The frameless bilingual subtitles on the stage (exact pjsk.cleista.cc container-query scaling):
 * the translation on the left, the Japanese (with furigana) on the right when `dual`, each under the
 * speaker's name and colour bar, typed out to `revealedChars`. Sits inside a `.cleista-stage`
 * container. src/render/ captures it for rendered videos; App.tsx shows the same DialogueGrid in its
 * own overlay (fitted to a phone's stage).
 */
export function DialogueOverlay({
  hidden = false,
  onClick,
  ...grid
}: DialogueGridProps & {
  hidden?: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      style={{ visibility: hidden ? "hidden" : "visible" }}
      className="cleista-dialogue-overlay z-20 bg-gradient-to-t from-slate-950/75 via-slate-950/35 to-transparent cursor-pointer"
    >
      <DialogueGrid {...grid} />
    </div>
  );
}

interface DialogueGridProps {
  turn: DialogueTurn;
  scenario: ScenarioData;
  translation: { speaker: string; text: string };
  revealedChars: number;
  /** show the Japanese column too */
  dual: boolean;
  sideBySide: boolean;
  showFurigana: boolean;
}

/** The subtitles themselves (speaker names, the line typed out to `revealedChars`), without the
 * overlay around them: App.tsx draws them in its own overlay, fitted to a phone's stage. */
export function DialogueGrid({
  turn,
  scenario,
  translation,
  revealedChars,
  dual,
  sideBySide,
  showFurigana,
}: DialogueGridProps) {
  return (
    <div className={`cleista-dialogue-grid ${dual && sideBySide ? "is-dual" : ""}`}>
      {/* Left: Primary Language (Translation) with Speaker Underline Accent */}
      <div>
        {(translation.speaker || turn.speakerEn) && (
          <div>
            <span className="cleista-speaker-text inline-block font-bold text-white cleista-speaker-stroke">
              {translation.speaker || turn.speakerEn}
            </span>
            <div
              className="cleista-speaker-underline shadow-sm"
              style={{
                backgroundColor: turn.characterColor || "#94a3b8",
              }}
            />
          </div>
        )}
        <p className="cleista-line-text font-semibold text-white whitespace-pre-wrap cleista-stroke">
          {translation.text.slice(0, revealedChars)}
        </p>
      </div>

      {/* Right: Second Language (Japanese) with Ruby Furigana & Interactive Word Lookup */}
      {dual && (
        <div className="font-jp">
          {turn.speakerJp && (
            <div>
              <span className="cleista-speaker-text inline-block font-bold text-white cleista-speaker-stroke">
                {turn.speakerJp}
              </span>
              <div
                className="cleista-speaker-underline shadow-sm"
                style={{
                  backgroundColor: turn.characterColor || "#94a3b8",
                }}
              />
            </div>
          )}
          <JapaneseLookupText
            tokens={turn.tokensJp}
            text={turn.textJp}
            lexicon={scenario.lexicon ?? {}}
            tags={scenario.lexTags ?? {}}
            showFurigana={showFurigana}
            maxChars={revealedChars}
            className="cleista-line-text block font-semibold text-white cleista-stroke"
          />
        </div>
      )}
    </div>
  );
}

/** App.tsx's typewriter: from the line's start, `textSpeed` more characters every 26 ms (speed 5+:
 * the whole line at once), until past 400. The reveal count `sec` seconds into a line. */
export const TYPEWRITER_TICK_SEC = 0.026;
export function revealedCharsAt(sec: number, textSpeed: number): number {
  if (textSpeed >= 5) return 9999;
  const c = Math.floor(sec / TYPEWRITER_TICK_SEC + 1e-9) * textSpeed;
  return c > 400 ? 9999 : c;
}
