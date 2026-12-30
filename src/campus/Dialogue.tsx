import { useEffect, useRef, useState, type CSSProperties } from "react";
import { loadStoryFont } from "../characters/storyLine";
import type { CampusData, CampusNpc, CampusTalk } from "./npcs";
import { readerLink } from "./npcs";
import type { KeyHandler, KeyLike } from "./walkState";

/** What a minigame's host offers on her last line (CampusHud.Offer, M10e): the Start pill's words and what it does. */
export interface TalkOffer {
  label: string;
  accept: () => void;
}

/** A length in the game's canvas units (1920 × 1080, Expand: `.game-subtitle-overlay`'s --game-u). */
const u = (n: number) => `calc(var(--game-u) * ${n})`;
/**
 * The window's layout (CampusHud.BuildTalkWindow, on the story's 1920 × 1080 canvas): a column across the foot, 80 over
 * and 34 under, 48 at the sides, 6 between; the name 40, the line 52 with −26 line spacing, the English 28, at most 1500
 * wide; the foot 78 tall, 12 over its pills (66 tall, 26 words, 18 apart) or its hint (24). The Japanese keeps the game's
 * size everywhere (as the reader's game look, the user's call on 2026-12-29); the English, which the game hasn't, and
 * the hint stay readable on a phone (12 px at least: 28 units are 5.7 px on an upright one).
 */
const WINDOW = { top: 80, bottom: 34, side: 48, gap: 6, name: 40, message: 52, english: 28, width: 1500, foot: 78, footTop: 12 };
const PILL = { height: 66, words: 26, gap: 18, side: 36 };
/** The pills keep the site's touch size where the game's would be smaller (an upright phone: 66 units are 13 px). */
const pill = (gradient: boolean): CSSProperties => ({
  minHeight: `max(${u(PILL.height)}, 44px)`,
  padding: `0 max(${u(PILL.side)}, 16px)`,
  fontSize: `max(${u(PILL.words)}, 14px)`,
  ...(gradient ? {} : { color: "#10131b" }),
});

/**
 * A talk with a member, in the story's message window on the game's units (`.game-subtitle-*`, as the reader's game
 * look: storyLine.ts, StoryUIWindow): no box, white Klee One SemiBold with its black outline, the reader's English under
 * the Japanese, over a shade up from the foot (CampusHud's). Its speaker's name in brackets goes over the line, as the
 * Unity walk has it (the game puts it under: docs/data-not-from-the-dump.md). A tap, Space or Enter shows the next line
 * (onLine: the stage plays it, its voice too, so it's called from the tap or key itself). After the last: the scene in
 * the reader and Bye; or, a host's (`offer`), her Start pill (Enter or E) and Not now (Esc). Space only reads on, so it
 * never starts anything, and the E that opened the talk isn't its Start. The keys come through the talk's layer
 * (walkState.ts): `setKeys` hands them over while it's up.
 */
export function Dialogue({ data, npc, talk, offer, touch, onLine, onClose, setKeys }: {
  data: CampusData;
  npc: CampusNpc;
  talk: CampusTalk;
  offer?: TalkOffer | null;
  touch: boolean;
  onLine: (i: number) => void;
  onClose: () => void;
  setKeys: (keys: KeyHandler | null) => void;
}) {
  const [i, setI] = useState(0);
  // (the line shown, for a key repeat that comes before React has drawn the last one: each line plays once)
  const shown = useRef(0);
  shown.current = i;
  // (when the talk came up: a key event from before it, the E that opened it, isn't its Start)
  const opened = useRef(performance.now());
  useEffect(() => {
    void loadStoryFont();
  }, []);
  useEffect(() => {
    setI(0);
    opened.current = performance.now();
  }, [talk]);
  const n = talk.lines.length;
  const next = () => {
    const at = shown.current;
    if (at >= n - 1) return false;
    shown.current = at + 1;
    setI(at + 1);
    onLine(at + 1);
    return true;
  };
  const nextNow = useRef(next);
  nextNow.current = next;
  useEffect(() => {
    setKeys((e: KeyLike) => {
      if (e.repeat) return false;
      const ev = e as Partial<KeyboardEvent>;
      // (on a focused button or link, Enter and Space are that control's)
      const onControl = ev.target instanceof HTMLElement && !!ev.target.closest("a,button");
      const offering = !!offer && shown.current === n - 1;
      const fresh = (ev.timeStamp ?? Infinity) > opened.current;
      if (e.code === "Escape") {
        onClose();
        return true;
      }
      if (offering && fresh && (e.code === "Enter" || e.code === "NumpadEnter" || e.code === "KeyE") && !onControl) {
        offer.accept();
        return true;
      }
      if ((e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter") && !onControl) {
        nextNow.current();
        return true;
      }
      return false;
    });
    return () => setKeys(null);
  }, [setKeys, offer, n, onClose]);

  const line = talk.lines[i];
  const last = i === n - 1;
  const part = data.parts[talk.p];
  const speakerCid = line[3] ?? npc.cid;
  // her, someone on the campus, or you (the file's own player, who may not be standing anywhere on it)
  const speaker = speakerCid === npc.cid ? npc.ja
    : data.npcs.find((m) => m.cid === speakerCid)?.ja ?? (speakerCid === data.as ? data.asJa : undefined) ?? "";
  const textBox: CSSProperties = { maxWidth: u(WINDOW.width) };
  return (
    <div className="pointer-events-none absolute inset-0 [container-type:size]">
      <div className="game-subtitle-overlay">
        <div
          className="pointer-events-auto absolute inset-x-0 bottom-0 flex cursor-pointer flex-col items-center text-center"
          style={{
            padding: `${u(WINDOW.top)} ${u(WINDOW.side)} calc(${u(WINDOW.bottom)} + env(safe-area-inset-bottom))`,
            gap: u(WINDOW.gap),
            background: "linear-gradient(to top, rgba(0,0,0,0.55), rgba(0,0,0,0))",
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => next()}
        >
          <p className="game-subtitle-stroke" style={{ ...textBox, fontSize: u(WINDOW.name), lineHeight: 1.448 }} lang="ja">
            [{speaker}]
          </p>
          <p
            className="game-subtitle-stroke whitespace-pre-line"
            style={{ ...textBox, fontSize: u(WINDOW.message), lineHeight: 1.188 }}
            lang="ja"
          >
            {line[0]}
          </p>
          {line[1] && (
            <p className="game-subtitle-stroke font-sans font-normal text-white/85" style={{ ...textBox, fontSize: `max(${u(WINDOW.english)}, 12px)`, lineHeight: 1.3 }}>
              {line[1]}
            </p>
          )}
          <div
            className="flex items-center justify-center font-sans font-medium"
            style={{ minHeight: u(WINDOW.foot), paddingTop: u(WINDOW.footTop), gap: u(PILL.gap) }}
          >
            {!last ? (
              <span className="font-normal text-white/60" style={{ fontSize: `max(${u(24)}, 12px)` }}>
                {i + 1} / {n} · {touch ? "tap" : "click"}
              </span>
            ) : offer ? (
              <>
                <button className="flex items-center rounded-full bg-game-grad text-white shadow" style={pill(true)} onClick={(e) => (e.stopPropagation(), offer.accept())}>
                  {offer.label}
                </button>
                <button className="flex items-center rounded-full bg-white shadow" style={pill(false)} onClick={(e) => (e.stopPropagation(), onClose())}>
                  Not now
                </button>
              </>
            ) : (
              <>
                <a
                  href={readerLink(data, talk)}
                  target="_blank"
                  rel="noopener"
                  className="flex items-center rounded-full bg-game-grad text-white shadow"
                  style={pill(true)}
                  onClick={(e) => e.stopPropagation()}
                  title={part?.[1]}
                >
                  Read this scene
                </a>
                <button className="flex items-center rounded-full bg-white shadow" style={pill(false)} onClick={(e) => (e.stopPropagation(), onClose())}>
                  Bye
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
