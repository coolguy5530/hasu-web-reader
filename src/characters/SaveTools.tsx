import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clapperboard, Loader2, MessageSquareQuote, PersonStanding, X } from "lucide-react";
import type { CharacterStage } from "./characterStage";
import type { CastMember } from "./cast";
import { frameCrop, savePicture, type ShotRegion } from "../live/screenshot";
import { drawStoryLine, loadStoryFont, loadStoryLines, type StoryLineText, type StoryLines } from "./storyLine";
import { saveTurnaround } from "./turnaround";
import { LIVE_SECONDS, TURN_SECONDS, clipSupport, recordClip, type ClipFormat, type ClipKind } from "./recordClip";

/**
 * The Save window's extras (docs/live-viewer.md, "Character viewer"): a story line over the saved picture, the
 * turnaround sheet, and clips (MP4 or GIF). CharacterViewer's SavePanel lays them out.
 */

const SOFT_TEXT = "text-[#5b6474]";
const GREY_BTN = "flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#f0f2f5] text-sm hover:bg-game-pale disabled:opacity-60";

function Seg<T extends string | number>({ options, value, onChange, label }: {
  options: { id: T; label: React.ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="grid gap-1 rounded-lg bg-game-strip p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={String(o.id)}
          onClick={() => onChange(o.id)}
          aria-pressed={value === o.id}
          className={`min-h-[44px] rounded-md px-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent ${value === o.id ? "bg-game-slate font-semibold text-white" : "bg-white text-game-accent hover:bg-game-pale"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- a story line over the picture

export interface LineState extends StoryLineText {
  on: boolean;
  /** The language picked lines come in. */
  lang: "ja" | "en";
}

/** Kept while the page is open (the Save window comes and goes). */
let lastLine: LineState | null = null;

/** The line's state, starting with her name. */
export function useLineState(member: CastMember | null): [LineState, (l: LineState) => void] {
  const [line, setLine] = useState<LineState>(() => lastLine ?? { on: false, name: member?.motionName ?? "", text: "", lang: "ja" });
  const set = (l: LineState) => {
    lastLine = l;
    setLine(l);
  };
  return [line, set];
}

/** A name as the story writes it: her short name (motions' and scenarios' 花帆), or her given name in English. */
const nameOf = (m: CastMember | null, lang: "ja" | "en") => (m ? (lang === "ja" ? m.motionName : m.en.split(" ")[0]) : "");

/** The line as Save draws it, or null when it's off or empty. */
export const lineToDraw = (l: LineState): StoryLineText | null => (l.on && (l.text.trim() || l.name.trim()) ? { name: l.name, text: l.text } : null);

/** For captureStagePng's `decorate`: the line drawn over the finished picture, the story's font loaded first. */
export function decorateWithLine(l: LineState) {
  const line = lineToDraw(l);
  if (!line) return undefined;
  return async (pen: CanvasRenderingContext2D, width: number, height: number) => drawStoryLine(pen, width, height, line, await loadStoryFont());
}

export function LineOptions({ member, line, onLine, wide, onWide }: {
  member: CastMember | null;
  line: LineState;
  onLine: (l: LineState) => void;
  /** The picture is 16:9, the story's shape (null: don't ask), and a way to make it so. */
  wide: boolean | null;
  onWide: () => void;
}) {
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (line.on) void loadStoryFont();
  }, [line.on]);
  // another member chosen: her name, where the line had the last one's
  const prev = useRef(member);
  useEffect(() => {
    const was = prev.current;
    prev.current = member;
    if (was !== member && line.name === nameOf(was, line.lang)) onLine({ ...line, name: nameOf(member, line.lang) });
  }, [member]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = "w-full rounded-lg border border-[#c9d0db] px-2 font-jp text-sm";
  return (
    <div>
      <label className="flex min-h-[44px] items-center gap-3 text-sm">
        <input type="checkbox" checked={line.on} onChange={(e) => onLine({ ...line, on: e.target.checked })} className="h-5 w-5 accent-game-accent" />
        With a line
      </label>
      {line.on && (
        <div className="space-y-2">
          <input
            value={line.name}
            onChange={(e) => onLine({ ...line, name: e.target.value })}
            aria-label="Name"
            placeholder="Name"
            maxLength={40}
            className={`${field} min-h-[44px]`}
          />
          <textarea
            value={line.text}
            onChange={(e) => onLine({ ...line, text: e.target.value })}
            aria-label="Line"
            placeholder="Her line"
            rows={2}
            maxLength={200}
            className={`${field} py-2`}
          />
          {wide !== null && !wide && (
            <button onClick={onWide} className="min-h-[44px] w-full text-left text-xs text-game-accent hover:underline">
              The story's pictures are 16:9: use 16:9
            </button>
          )}
          <button onClick={() => setPicking((p) => !p)} disabled={!member} aria-expanded={picking} className={`${GREY_BTN} w-full`}>
            <MessageSquareQuote size={16} /> {picking ? "Close her lines" : "Her lines from the story"}
          </button>
          {picking && member && (
            <LinePicker
              member={member}
              lang={line.lang}
              onLang={(lang) => onLine({ ...line, lang, name: line.name === nameOf(member, line.lang) ? nameOf(member, lang) : line.name })}
              onPick={(text, lang) => {
                onLine({ ...line, text, name: nameOf(member, lang) });
                setPicking(false);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

const SHOWN = 40;

function LinePicker({ member, lang, onLang, onPick }: { member: CastMember; lang: "ja" | "en"; onLang: (l: "ja" | "en") => void; onPick: (text: string, lang: "ja" | "en") => void }) {
  const [data, setData] = useState<StoryLines | null | "loading" | "failed">("loading");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(SHOWN);
  useEffect(() => {
    let live = true;
    setData("loading");
    loadStoryLines(member.cid).then((d) => live && setData(d), () => live && setData("failed"));
    return () => {
      live = false;
    };
  }, [member.cid]);
  const matches = useMemo(() => {
    if (!data || typeof data === "string") return [];
    const q = query.trim().toLowerCase();
    return q ? data.lines.filter(([, ja, en]) => ja.includes(q) || (en ?? "").toLowerCase().includes(q)) : data.lines;
  }, [data, query]);
  useEffect(() => setShown(SHOWN), [query]);
  if (data === "loading") return <p className={`flex items-center gap-2 text-sm ${SOFT_TEXT}`}><Loader2 size={14} className="animate-spin motion-reduce:animate-none" /> Her lines…</p>;
  if (data === "failed") return <p className={`text-sm ${SOFT_TEXT}`}>Couldn&apos;t load her lines</p>;
  if (!data) return <p className={`text-sm ${SOFT_TEXT}`}>She has no lines in the story</p>;
  return (
    <div className="space-y-2">
      <Seg label="Language" options={[{ id: "ja" as const, label: "日本語" }, { id: "en" as const, label: "English" }]} value={lang} onChange={onLang} />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search her lines"
        placeholder={`Search ${data.lines.length} lines`}
        className="min-h-[44px] w-full rounded-lg border border-[#c9d0db] px-2 font-jp text-sm"
      />
      <ul className="max-h-[40vh] space-y-1 overflow-y-auto">
        {matches.slice(0, shown).map(([part, ja, en], i) => {
          const text = lang === "en" && en ? en : ja;
          return (
            <li key={i}>
              <button onClick={() => onPick(text, lang === "en" && en ? "en" : "ja")} className="w-full rounded-lg p-2 text-left hover:bg-game-pale">
                <span className="block font-jp text-sm">{ja}</span>
                {en && <span className={`block text-xs ${SOFT_TEXT}`}>{en}</span>}
                <span className={`block text-[11px] ${SOFT_TEXT}`}>{data.parts[part]?.[1]}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {matches.length > shown && (
        <button onClick={() => setShown((n) => n + SHOWN * 2)} className={`${GREY_BTN} w-full`}>
          More ({matches.length - shown})
        </button>
      )}
      {!matches.length && <p className={`text-sm ${SOFT_TEXT}`}>No lines match</p>}
    </div>
  );
}

/**
 * A small picture of the saved picture with its line, in the window: on a phone the window covers the stage's foot,
 * where the line goes. A still of the stage as it was when the line last changed.
 */
export function LineThumb({ stage, box, ratio, line }: { stage: CharacterStage; box: React.RefObject<HTMLDivElement | null>; ratio: number; line: StoryLineText | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [family, setFamily] = useState<string | null>(null);
  const on = !!line;
  useEffect(() => {
    if (on) loadStoryFont().then(setFamily, () => undefined);
  }, [on]);
  const name = line?.name ?? "";
  const text = line?.text ?? "";
  useEffect(() => {
    const c = canvas.current;
    const el = box.current;
    if (!c || !el || !family || !on) return;
    const id = setTimeout(() => {
      const region = frameCrop(el.clientWidth, el.clientHeight, ratio);
      stage.renderOnce();
      const src = stage.renderer.domElement;
      const k = src.width / (el.clientWidth || 1);
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(Math.min(280, (220 * region.w) / region.h) * dpr);
      c.width = w;
      c.height = Math.round((w * region.h) / region.w);
      c.style.width = `${w / dpr}px`;
      const pen = c.getContext("2d")!;
      pen.drawImage(src, region.x * k, region.y * k, region.w * k, region.h * k, 0, 0, c.width, c.height);
      drawStoryLine(pen, c.width, c.height, { name, text }, family);
    }, 250);
    return () => clearTimeout(id);
  }, [stage, box, ratio, family, name, text, on]);
  if (!on) return null;
  return <canvas ref={canvas} aria-hidden className="mx-auto block rounded-md md:hidden" />;
}

/** The line over the stage, where the picture will be (its shape), while the Save window is open. */
export function LinePreview({ box, ratio, line }: { box: React.RefObject<HTMLDivElement | null>; ratio: number; line: StoryLineText | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [crop, setCrop] = useState<ShotRegion | null>(null);
  const [family, setFamily] = useState<string | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setCrop(frameCrop(el.clientWidth, el.clientHeight, ratio));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [box, ratio]);
  const on = !!line;
  useEffect(() => {
    if (on) loadStoryFont().then(setFamily, () => undefined);
  }, [on]);
  const name = line?.name ?? "";
  const text = line?.text ?? "";
  useEffect(() => {
    const c = canvas.current;
    if (!c || !crop || !family) return;
    const k = window.devicePixelRatio || 1;
    c.width = Math.round(crop.w * k);
    c.height = Math.round(crop.h * k);
    const pen = c.getContext("2d")!;
    pen.clearRect(0, 0, c.width, c.height);
    drawStoryLine(pen, c.width, c.height, { name, text }, family);
  }, [crop, family, name, text, on]);
  if (!line || !crop || !box.current) return null;
  return createPortal(
    <canvas ref={canvas} aria-hidden className="pointer-events-none absolute" style={{ left: crop.x, top: crop.y, width: crop.w, height: crop.h }} />,
    box.current,
  );
}

// ---------------------------------------------------------------- the turnaround and clips

export function MoreSaves({ stage, box, ratio, scale, transparent, live, fileName, onStatus }: {
  stage: CharacterStage;
  box: React.RefObject<HTMLDivElement | null>;
  ratio: number;
  scale: number;
  transparent: boolean;
  /** A performance is on (its clip is a stretch of the song, with its sound). */
  live: boolean;
  fileName: () => string;
  onStatus: (msg: string) => void;
}) {
  const [busy, setBusy] = useState<"sheet" | "clip" | null>(null);
  const [kind, setKind] = useState<ClipKind>("motion");
  const [format, setFormat] = useState<ClipFormat>("mp4");
  const [seconds, setSeconds] = useState(LIVE_SECONDS[1]);
  const [progress, setProgress] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const sheet = async () => {
    if (busy) return;
    setBusy("sheet");
    try {
      await saveTurnaround(stage, { scale, transparent, fileName: fileName(), onStatus });
    } finally {
      setBusy(null);
    }
  };

  const record = async () => {
    if (busy) return;
    const el = box.current;
    if (!el) return;
    if (!clipSupport(format)) {
      onStatus("This browser can't make videos: try GIF");
      return;
    }
    const ac = new AbortController();
    abort.current = ac;
    setBusy("clip");
    setProgress(0);
    try {
      const res = await recordClip(stage, {
        kind, format, seconds,
        region: frameCrop(el.clientWidth, el.clientHeight, ratio),
        signal: ac.signal,
        onProgress: (p) => setProgress(p.done / p.total),
      });
      if (!res) {
        onStatus("Nothing to record yet");
        return;
      }
      const name = `${fileName()}-${kind === "turn" ? "turn" : live ? `${seconds}s` : "loop"}-${res.width}x${res.height}.${format}`;
      const saved = await savePicture(res.blob, name);
      const mb = (res.blob.size / 1e6).toFixed(1);
      onStatus(saved === "cancelled" ? "Not saved." : `${saved === "shared" ? "Shared" : "Saved"} a ${res.seconds.toFixed(1)} s ${format.toUpperCase()} (${mb} MB)`);
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") onStatus("Stopped");
      else onStatus(`Couldn't record: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      abort.current = null;
      setBusy(null);
      setProgress(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="mb-1.5 text-xs font-semibold">Turnaround</h3>
        <button onClick={() => void sheet()} disabled={!!busy} className={`${GREY_BTN} w-full`}>
          {busy === "sheet" ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" /> : <PersonStanding size={16} />} Save turnaround
        </button>
        <p className={`mt-1 text-xs ${SOFT_TEXT}`}>Front, ¾, side, ¾ back and back{transparent ? ", see-through" : ""}.</p>
      </div>
      <div className="space-y-2">
        <h3 className="text-xs font-semibold">Video</h3>
        <Seg label="What" options={[{ id: "motion" as const, label: live ? "The song" : "Her motion" }, { id: "turn" as const, label: "A turn" }]} value={kind} onChange={setKind} />
        {live && kind === "motion" && (
          <Seg label="Length" options={LIVE_SECONDS.map((s) => ({ id: s, label: `${s} s` }))} value={seconds} onChange={setSeconds} />
        )}
        <Seg label="Format" options={[{ id: "mp4" as const, label: "MP4" }, { id: "gif" as const, label: "GIF" }]} value={format} onChange={setFormat} />
        {busy === "clip" ? (
          <div className="flex items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#f0f2f5]" role="progressbar" aria-label="Recording" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((progress ?? 0) * 100)}>
              <div className="h-full bg-game-grad" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
            <button onClick={() => abort.current?.abort()} className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-game-pale" aria-label="Stop recording" title="Stop">
              <X size={16} />
            </button>
          </div>
        ) : (
          <button onClick={() => void record()} disabled={!!busy} className={`${GREY_BTN} w-full`}>
            <Clapperboard size={16} /> Record
          </button>
        )}
        <p className={`text-xs ${SOFT_TEXT}`}>
          {kind === "turn" ? `One turn round her, ${TURN_SECONDS} s` : live ? `From the playhead${format === "mp4" ? ", with the song" : ""}` : "Her motion's loop"}
          {format === "mp4" ? ", under 20 MB" : ""}.
        </p>
      </div>
    </div>
  );
}
