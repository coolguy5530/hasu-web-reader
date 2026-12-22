import { useEffect, useMemo, useState } from "react";
import { Loader2, RotateCcw, Search, Square, Volume2 } from "lucide-react";
import { LIGHTS, type LightId } from "./lightPresets";
import { JOINTS, jointLabel, type Pose } from "./poseEdit";
import { loadStoryLines, type StoryLines } from "./storyLine";

/**
 * The character viewer's light presets (View → Light), her voice lines (Face → Voice) and Edit pose's window, kept
 * out of CharacterViewer.tsx. They wear the viewer's game buttons (docs/live-viewer.md, "Character viewer": the
 * settings toggle strip, the blue pills).
 */

const SOFT_TEXT = "text-[#5b6474]";
const RULE = "border-[#e3e6ec]";

/** View → Light: the game's lights she can be drawn in (lightPresets.ts), Unshaded the default. */
export function LightPicker({ value, onChange }: { value: LightId; onChange: (id: LightId) => void }) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold">Light</h3>
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-game-strip p-1">
        {LIGHTS.map((l) => (
          <button
            key={l.id}
            onClick={() => onChange(l.id)}
            aria-pressed={value === l.id}
            className={`min-h-[44px] rounded-md px-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent ${value === l.id ? "bg-game-slate font-semibold text-white" : "bg-white text-game-accent hover:bg-game-pale"}`}
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The rows shown at first and added by "More" (Kaho has 6609 lines). */
const LINES_SHOWN = 80;

/**
 * Face → Voice: her story lines with their voices, in the story's order, the Japanese and the reader's English, a
 * search over both (and the part's name); a tap plays one (her mouth moves with it), another tap stops it.
 */
export function VoiceList({ cid, playing, loading, onPlay, onStop }: {
  cid: number | null;
  /** The line playing (its index in her lines), and the one loading. */
  playing: number | null;
  loading: number | null;
  onPlay: (index: number, line: StoryLines["lines"][number]) => void;
  onStop: () => void;
}) {
  const [lines, setLines] = useState<StoryLines | null | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(LINES_SHOWN);
  useEffect(() => {
    if (cid === null) return;
    let live = true;
    setLines(undefined);
    loadStoryLines(cid).then((l) => live && setLines(l), () => live && setLines(null));
    return () => {
      live = false;
    };
  }, [cid]);
  useEffect(() => setShown(LINES_SHOWN), [query, cid]);
  const voiced = useMemo(() => {
    if (!lines) return [];
    const q = query.trim().toLowerCase();
    const out: number[] = [];
    lines.lines.forEach((l, i) => {
      if (!l[3]) return;
      if (q && !l[1].toLowerCase().includes(q) && !(l[2] ?? "").toLowerCase().includes(q) && !lines.parts[l[0]][1].toLowerCase().includes(q)) return;
      out.push(i);
    });
    return out;
  }, [lines, query]);
  if (lines === undefined) return <p className={`text-sm ${SOFT_TEXT}`}>Loading…</p>;
  if (!lines || !lines.lines.some((l) => l[3])) return <p className={`text-sm ${SOFT_TEXT}`}>She has no voiced story lines.</p>;
  return (
    <div>
      <label className="relative mb-2 block">
        <Search size={15} className={`pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 ${SOFT_TEXT}`} aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search her lines"
          aria-label="Search her lines"
          className="min-h-[44px] w-full rounded-lg border border-[#c9d0db] bg-white pl-8 pr-2 text-sm"
        />
      </label>
      <p className={`mb-1 text-xs ${SOFT_TEXT}`}>{voiced.length.toLocaleString()} lines from the story</p>
      <ul className={`divide-y ${RULE}`}>
        {voiced.slice(0, shown).map((i) => {
          const l = lines.lines[i];
          const on = playing === i;
          return (
            <li key={i}>
              <button
                onClick={() => (on ? onStop() : onPlay(i, l))}
                aria-pressed={on}
                className={`flex w-full items-start gap-2.5 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent ${on ? "bg-game-pale" : "hover:bg-[#f5f7fa]"}`}
              >
                <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${on ? "bg-game-accent text-white" : "bg-game-pale text-game-accent"}`} aria-hidden>
                  {loading === i ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" /> : on ? <Square size={13} fill="currentColor" /> : <Volume2 size={15} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-jp text-sm leading-snug">{l[1]}</span>
                  {l[2] && <span className={`block text-xs leading-snug ${SOFT_TEXT}`}>{l[2]}</span>}
                  <span className={`block truncate font-jp text-[11px] ${SOFT_TEXT}`}>{lines.parts[l[0]][1]}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {voiced.length > shown && (
        <button onClick={() => setShown((n) => n + LINES_SHOWN * 2)} className="mt-2 min-h-[44px] w-full rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale">
          More
        </button>
      )}
    </div>
  );
}

const AXES = [
  { label: "X", colour: "#e5484d" },
  { label: "Y", colour: "#30a46c" },
  { label: "Z", colour: "#3e63dd" },
];

/**
 * Edit pose's window: the joints in groups (her right arm and leg first: on her right as she faces the camera), the
 * picked one's turn about its own X, Y and Z (the gizmo's red, green and blue rings), and resets.
 */
export function PosePanel({ pose, joint, available, recorded, onJoint, onPose }: {
  pose: Pose;
  joint: string | null;
  /** The joints her avatar has (humanoid names). */
  available: Set<string>;
  /** A performance plays: the bends go on over the recording. */
  recorded: boolean;
  onJoint: (human: string) => void;
  onPose: (pose: Pose) => void;
}) {
  const groups = useMemo(() => {
    const out: { group: string; joints: typeof JOINTS }[] = [];
    for (const j of JOINTS) {
      if (!available.has(j.human)) continue;
      const last = out[out.length - 1];
      if (last?.group === j.group) last.joints.push(j);
      else out.push({ group: j.group, joints: [j] });
    }
    return out;
  }, [available]);
  const bent = Object.keys(pose).length;
  const rot = joint ? pose[joint] ?? [0, 0, 0] : null;
  return (
    <div className="space-y-4">
      <p className={`text-xs ${SOFT_TEXT}`}>
        Tap a dot on her to pick a joint, then turn the rings.{recorded ? " The bends go on over the dance." : ""}
      </p>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
        {groups.map((g) => (
          <div key={g.group} className={g.group === "Head" || g.group === "Body" ? "col-span-2" : ""}>
            <h4 className={`mb-1 text-xs ${SOFT_TEXT}`}>{g.group}</h4>
            <div className="flex flex-wrap gap-1">
              {g.joints.map((j) => {
                const on = joint === j.human;
                return (
                  <button
                    key={j.human}
                    onClick={() => onJoint(j.human)}
                    aria-pressed={on}
                    className={`relative min-h-[40px] rounded-full px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-accent ${on ? "bg-game-accent font-semibold text-white" : "bg-game-pale text-game-accent hover:bg-[#e3f0ff]"}`}
                  >
                    {j.label}
                    {pose[j.human] && <span className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${on ? "bg-white" : "bg-game-accent"}`} aria-label="(bent)" />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {joint && rot && (
        <div>
          <h3 className="mb-1 text-xs font-semibold">{jointLabel(joint)}</h3>
          {AXES.map((a, i) => (
            <label key={a.label} className="flex items-center gap-2">
              <span className="w-4 text-sm font-semibold" style={{ color: a.colour }}>{a.label}</span>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={Math.round(rot[i])}
                aria-label={`${jointLabel(joint)} ${a.label}`}
                onChange={(e) => {
                  const next = [...rot] as [number, number, number];
                  next[i] = Number(e.target.value);
                  onPose({ ...pose, [joint]: next });
                }}
                className="h-11 min-w-0 flex-1"
                style={{ accentColor: a.colour }}
              />
              <span className={`w-11 text-right text-xs tabular-nums ${SOFT_TEXT}`}>{Math.round(rot[i])}°</span>
            </label>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => {
            if (!joint) return;
            const next = { ...pose };
            delete next[joint];
            onPose(next);
          }}
          disabled={!joint || !pose[joint]}
          className="min-h-[44px] rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale disabled:opacity-50 disabled:hover:bg-[#f0f2f5]"
        >
          Reset joint
        </button>
        <button
          onClick={() => onPose({})}
          disabled={!bent}
          className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale disabled:opacity-50 disabled:hover:bg-[#f0f2f5]"
        >
          <RotateCcw size={14} aria-hidden /> Reset pose
        </button>
      </div>
    </div>
  );
}
