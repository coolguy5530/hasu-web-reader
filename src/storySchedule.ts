import type { DialogueTurn, ScenarioData } from "./types/scenario";

/**
 * When the reader's auto mode moves from line to line. App.tsx runs these rules live (on voice-ended
 * events and timers); computeStorySchedule applies them ahead of time for an offline render
 * (src/render/), so a rendered video keeps the reader's pacing.
 */

/** Unvoiced lines (or a voice that fails to play) stay up for a reading time based on their length. */
export function readingSec(textJp: string): number {
  const jpChars = textJp.replace(/\s/g, "").length;
  return Math.min(9000, 1400 + jpChars * 90) / 1000;
}

/** After a line finishes, auto mode waits at least `delaySec`, and until the script's own time for
 * the line (its waits) has passed since the line started. */
export function autoAdvanceWaitSec(durationSec: number, elapsedSec: number, delaySec: number): number {
  return Math.max(delaySec, durationSec - elapsedSec);
}

/** The next line plays on in the same recording (one voice file split across lines). */
export function sharesVoiceWithNext(turns: DialogueTurn[], turn: DialogueTurn): boolean {
  if (!turn.voiceId || turn.voiceEndSec === null) return false;
  const next = turns[turn.index + 1];
  return Boolean(next && next.voiceId === turn.voiceId);
}

export interface ScheduledLine {
  turnIndex: number;
  /** seconds from the start of the part */
  start: number;
  end: number;
  /** the line's voice segment, relative to the part (null when unvoiced) */
  voice: { start: number; end: number } | null;
}

/**
 * Auto mode's timeline for a whole part. `voiceDurationSec(url)` is the decoded length of a voice
 * file (null if it failed to decode: the line then gets its reading time, as in the reader). The last
 * line is held as long as auto mode would have before advancing.
 */
export function computeStorySchedule(
  scenario: ScenarioData,
  voiceDurationSec: (url: string) => number | null,
  delaySec = 0.8
): ScheduledLine[] {
  const lines: ScheduledLine[] = [];
  let t = 0;
  for (const turn of scenario.turns) {
    const dur = turn.voiceUrl ? voiceDurationSec(turn.voiceUrl) : null;
    let finish: number;
    let voice: ScheduledLine["voice"] = null;
    if (turn.voiceUrl && dur !== null) {
      const from = turn.voiceStartSec || 0;
      const to = Math.min(turn.voiceEndSec ?? dur, dur);
      finish = Math.max(0, to - from);
      voice = { start: t, end: t + finish };
    } else {
      finish = readingSec(turn.textJp);
    }
    // a shared recording keeps playing into the next line, which starts right at the split
    const gap = sharesVoiceWithNext(scenario.turns, turn) && voice ? 0 : autoAdvanceWaitSec(turn.durationSec, finish, delaySec);
    lines.push({ turnIndex: turn.index, start: t, end: t + finish + gap, voice });
    t += finish + gap;
  }
  return lines;
}
