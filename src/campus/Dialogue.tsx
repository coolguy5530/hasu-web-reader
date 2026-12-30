import { useEffect, useRef, useState } from "react";
import { loadStoryFont } from "../characters/storyLine";
import type { CampusData, CampusNpc, CampusTalk } from "./npcs";
import { readerLink } from "./npcs";

/**
 * A talk with a member, in the story's message window (storyLine.ts, StoryUIWindow): no box behind it, each line's
 * speaker in brackets over the line, white Klee One SemiBold with a thin black outline, at the foot of the screen; the
 * reader's English under the Japanese. A tap goes to the next line (onLine: the stage plays it, its voice too, so it's
 * called from the tap itself); after the last, the way to the scene in the reader and the way out.
 */
export function Dialogue({ data, npc, talk, onLine, onClose }: {
  data: CampusData;
  npc: CampusNpc;
  talk: CampusTalk;
  onLine: (i: number) => void;
  onClose: () => void;
}) {
  const [i, setI] = useState(0);
  // (the line shown, for a key repeat that comes before React has drawn the last one: each line plays once)
  const shown = useRef(0);
  shown.current = i;
  const [font, setFont] = useState<string | undefined>(undefined);
  useEffect(() => {
    void loadStoryFont().then(setFont);
  }, []);
  useEffect(() => setI(0), [talk]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code === "Escape") onClose();
      // (on a focused button or link, Enter and Space are that control's)
      else if ((e.code === "Space" || e.code === "Enter") && !(e.target instanceof HTMLElement && e.target.closest("a,button"))) {
        e.preventDefault();
        const n = shown.current;
        if (n < talk.lines.length - 1) {
          shown.current = n + 1;
          setI(n + 1);
          onLine(n + 1);
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [talk, onLine, onClose]);
  const line = talk.lines[i];
  const last = i === talk.lines.length - 1;
  const part = data.parts[talk.p];
  const speakerCid = line[3] ?? npc.cid;
  // her, someone on the campus, or you (the file's own player, who may not be standing anywhere on it)
  const speaker = speakerCid === npc.cid ? npc.ja
    : data.npcs.find((n) => n.cid === speakerCid)?.ja ?? (speakerCid === data.as ? data.asJa : undefined) ?? "";
  // the game's outline: 0.05 em of black round the white glyphs (storyLine.ts OUTLINE_EM)
  const outline = "0 0 0.05em #000, 0 0 0.05em #000, 0 0 0.05em #000, 0 0 0.05em #000";
  return (
    <div
      className="absolute inset-x-0 bottom-0 flex cursor-pointer flex-col items-center px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10 text-center"
      style={{ background: "linear-gradient(to top, rgba(0,0,0,0.55), rgba(0,0,0,0))" }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        const n = shown.current;
        if (n >= talk.lines.length - 1) return;
        shown.current = n + 1;
        setI(n + 1);
        onLine(n + 1);
      }}
    >
      <p className="text-[clamp(1rem,3.6vw,1.6rem)] font-semibold text-white" style={{ fontFamily: font, textShadow: outline }}>
        [{speaker}]
      </p>
      <p
        className="mt-1 max-w-3xl whitespace-pre-line text-[clamp(1.15rem,4.4vw,2.05rem)] font-semibold leading-snug text-white"
        style={{ fontFamily: font, textShadow: outline }}
        lang="ja"
      >
        {line[0]}
      </p>
      {line[1] && <p className="mt-1 max-w-3xl text-sm text-white/85" style={{ textShadow: outline }}>{line[1]}</p>}
      <div className="mt-3 flex items-center gap-3 text-sm">
        {last ? (
          <>
            <a
              href={readerLink(data, talk)}
              target="_blank"
              rel="noopener"
              className="inline-flex min-h-11 items-center rounded-full bg-game-grad px-5 text-white shadow"
              onClick={(e) => e.stopPropagation()}
              title={part?.[1]}
            >
              Read this scene
            </a>
            <button className="min-h-11 rounded-full bg-white px-5 text-ink shadow" onClick={(e) => (e.stopPropagation(), onClose())}>
              Bye
            </button>
          </>
        ) : (
          <span className="text-white/60">{i + 1} / {talk.lines.length} · tap</span>
        )}
      </div>
    </div>
  );
}
