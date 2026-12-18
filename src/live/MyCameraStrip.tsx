/**
 * My camera's controls (docs/live-viewer.md, "My camera"; #187): over the seek bar while the View menu's My camera
 * is on, one row of Record, + Move, the clips around the playhead and a menu (save, load, clear). The strip shows a
 * window of the timeline centred on the playhead (a whole live is hours: a few seconds' clip would be a sliver on the
 * seek bar): tap a clip to select it, tap it again to edit, drag a selected clip to move it, drag elsewhere to scrub.
 * A move opens a small sheet to fill in at the current time. Works the same by touch and with a mouse.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Circle, Download, Ellipsis, Plus, RotateCcw, RotateCw, Route, Square, Trash2, Upload, Video, X, ZoomIn, ZoomOut } from "lucide-react";
import { fmt } from "./format";
import { TAP_MIN_44 } from "../components/tapArea";
import { MemberBadge } from "../components/MemberBadge";
import { SHOTS, editClip, insertClip, moveClip, type MoveClip, type MyClip, type Shot } from "./myCamera";

/** The sheet open: a new move (index null) or clip `index`. */
export interface SheetState {
  index: number | null;
}

const SHOT_LABEL: Record<Shot, string> = { face: "Face", bust: "Bust", full: "Full", wide: "Wide" };
const isPush = (c: { from: Shot; to: Shot }) => SHOTS.indexOf(c.to) < SHOTS.indexOf(c.from);

const btn = `relative flex shrink-0 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium ${TAP_MIN_44}`;
const chip = (on: boolean) =>
  `relative min-h-9 rounded-md px-2.5 text-xs ${TAP_MIN_44} ${on ? "bg-action text-ink" : "bg-slate-800 text-slate-200 hover:bg-slate-700"}`;

function clipView(c: MyClip, name: (cid: number) => string, camera: (id: string) => string): { icon: ReactNode; label: string } {
  if (c.kind === "zoom") return { icon: isPush(c) ? <ZoomIn size={12} /> : <ZoomOut size={12} />, label: name(c.member) };
  if (c.kind === "orbit") return { icon: c.degrees < 0 ? <RotateCcw size={12} /> : <RotateCw size={12} />, label: `${Math.abs(c.degrees)}° ${name(c.member)}` };
  if (c.kind === "cut") return { icon: <Video size={12} />, label: camera(c.camera) };
  return { icon: <Route size={12} />, label: "Recorded" };
}

export function MyCameraStrip(props: {
  clips: MyClip[];
  onChange: (clips: MyClip[]) => void;
  time: number;
  duration: number;
  seek: (t: number) => void;
  members: { characterId: number; name: string }[];
  /** Members the game's cameras could focus on now, nearest the centre first (LiveStage.focusableMembers; asked when a sheet opens). */
  focusable: () => number[];
  cameras: { id: string; label: string }[];
  recording: { start: number; duration: number } | null;
  onRecord: () => void;
  onStop: () => void;
  onSave: () => void;
  onLoad: (file: File) => void;
  onClear: () => void;
  selected: number | null;
  onSelect: (i: number | null) => void;
  sheet: SheetState | null;
  onSheet: (s: SheetState | null) => void;
  /** Where the sheet and menu open next to the strip (as the gear panel does). */
  panelClass: string;
  /** On an upright phone's page: the sheet and menu dock at the screen's bottom instead, full width. */
  docked?: boolean;
  /** Seconds the strip shows. */
  window: number;
}) {
  const { clips, onChange, time, duration, selected, onSelect, recording } = props;
  const panel = props.docked
    ? "fixed inset-x-0 bottom-0 z-50 max-h-[75dvh] overflow-y-auto rounded-t-xl bg-slate-900 pb-[env(safe-area-inset-bottom)] shadow-2xl ring-1 ring-slate-700"
    : `${props.panelClass} right-0`;
  const stripRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; index: number; start0: number; t0: number; moved: boolean; wasSelected: boolean } | null>(null);
  const W = props.window;
  const from = time - W / 2;
  const pct = (t: number) => `${((t - from) / W) * 100}%`;
  const name = (cid: number) => props.members.find((m) => m.characterId === cid)?.name ?? `#${cid}`;
  const camera = (id: string) => props.cameras.find((c) => c.id === id)?.label ?? id;

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && setMenuOpen(false);
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menuOpen]);

  const secondsPerPx = () => W / Math.max(1, stripRef.current?.clientWidth ?? 1);

  return (
    <div className="relative flex items-center gap-1 pb-1">
      {recording ? (
        <button onClick={props.onStop} className={`${btn} bg-rose-600 text-white hover:bg-rose-500`} aria-label="Stop recording">
          <Square size={12} fill="currentColor" />
          <span>Stop</span>
        </button>
      ) : (
        <button onClick={props.onRecord} className={`${btn} bg-black/60 text-slate-100 hover:bg-black/80`} title="Record a camera move: drag the view while it plays" aria-label="Record a camera move">
          <Circle size={12} fill="currentColor" className="text-rose-500" />
          <span>Record</span>
        </button>
      )}
      <button
        onClick={() => props.onSheet({ index: null })}
        disabled={!!recording || (!props.members.length && !props.cameras.length)}
        className={`${btn} bg-black/60 text-slate-100 hover:bg-black/80 disabled:opacity-40`}
        aria-label="Add a move here"
      >
        <Plus size={13} />
        <span>Move</span>
      </button>
      <div
        ref={stripRef}
        role="group"
        aria-label="Your camera clips around the playhead"
        className="relative h-8 min-w-0 flex-1 cursor-grab touch-none overflow-hidden rounded-md bg-black/55 ring-1 ring-white/15"
        onPointerDown={(e) => {
          const el = (e.target as HTMLElement).closest<HTMLElement>("[data-clip]");
          const index = el ? Number(el.dataset.clip) : -1;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, index, start0: index >= 0 ? clips[index].start : 0, t0: time, moved: false, wasSelected: index >= 0 && index === selected };
          if (index >= 0 && index !== selected) onSelect(index);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (!d.moved && Math.abs(dx) < 6) return;
          d.moved = true;
          const dt = dx * secondsPerPx();
          // a clip follows the finger; elsewhere the timeline does (the playhead stays in the middle)
          if (d.index >= 0) onChange(moveClip(clips, d.index, d.start0 + dt, duration));
          else props.seek(Math.min(duration, Math.max(0, d.t0 - dt)));
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.moved) return;
          if (d.index < 0) onSelect(null);
          else if (d.wasSelected) props.onSheet({ index: d.index });
        }}
        onPointerCancel={() => (drag.current = null)}
      >
        {clips.map((c, i) => {
          if (c.start + c.duration < from || c.start > from + W) return null;
          const v = clipView(c, name, camera);
          const on = i === selected;
          return (
            <button
              key={i}
              data-clip={i}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelect(i);
                  props.onSheet({ index: i });
                }
              }}
              className={`absolute bottom-1 top-1 flex min-w-1 items-center gap-1 overflow-hidden whitespace-nowrap rounded px-1 text-[11px] leading-none ${
                on ? "z-10 bg-action text-ink" : "bg-action/25 text-slate-100 ring-1 ring-inset ring-action/60"
              }`}
              style={{ left: pct(c.start), width: `${(c.duration / W) * 100}%` }}
              aria-label={`${v.label} at ${fmt(c.start)}, ${c.duration.toFixed(1)} s${on ? ", selected: tap again to edit" : ""}`}
              aria-pressed={on}
            >
              {v.icon}
              <span className="truncate">{v.label}</span>
            </button>
          );
        })}
        {recording && (
          <div
            className="pointer-events-none absolute bottom-1 top-1 rounded bg-rose-500/45 ring-1 ring-inset ring-rose-400"
            style={{ left: pct(recording.start), width: `${(recording.duration / W) * 100}%` }}
          />
        )}
        {/* the playhead, in the middle */}
        <div className="pointer-events-none absolute inset-y-0 left-1/2 z-20 w-0.5 -translate-x-1/2 bg-white" />
      </div>
      <div ref={menuRef} className="relative">
        <button onClick={() => setMenuOpen((v) => !v)} className={`${btn} bg-black/60 text-slate-100 hover:bg-black/80`} aria-label="Save, load or clear your camera work" aria-expanded={menuOpen}>
          <Ellipsis size={14} />
        </button>
        {menuOpen && (
          <div role="menu" className={`${panel} ${props.docked ? "" : "w-44"} p-1`}>
            {[
              { icon: <Download size={13} />, label: "Save file", run: props.onSave, off: !clips.length },
              { icon: <Upload size={13} />, label: "Load file", run: () => fileRef.current?.click(), off: false },
              { icon: <Trash2 size={13} />, label: "Clear all", run: props.onClear, off: !clips.length },
            ].map((m) => (
              <button
                key={m.label}
                role="menuitem"
                disabled={m.off || !!recording}
                onClick={() => {
                  setMenuOpen(false);
                  m.run();
                }}
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-40"
              >
                {m.icon}
                {m.label}
              </button>
            ))}
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) props.onLoad(f);
          }}
        />
      </div>
      {props.sheet && (
        <MoveSheet
          key={props.sheet.index ?? "new"}
          clip={props.sheet.index === null ? null : (clips[props.sheet.index] ?? null)}
          time={time}
          members={props.members}
          focusable={props.focusable}
          cameras={props.cameras}
          panelClass={panel}
          wide={!props.docked}
          onCancel={() => props.onSheet(null)}
          onSave={(c) => {
            const i = props.sheet!.index;
            const next = i === null ? insertClip(clips, c) : editClip(clips, i, c, duration);
            onChange(next);
            const at = next.findIndex((x) => x.start === c.start && x.kind === c.kind);
            onSelect(at >= 0 ? at : null);
            props.onSheet(null);
          }}
          onDelete={() => {
            const i = props.sheet!.index!;
            onChange(clips.filter((_, k) => k !== i));
            onSelect(null);
            props.onSheet(null);
          }}
        />
      )}
    </div>
  );
}

function MoveSheet(props: {
  /** The clip being edited, or null for a new move at `time`. */
  clip: MyClip | null;
  time: number;
  members: { characterId: number; name: string }[];
  /** Members the game's cameras could focus on now, nearest the centre first (LiveStage.focusableMembers). */
  focusable: () => number[];
  cameras: { id: string; label: string }[];
  panelClass: string;
  /** A popover (its own width), not a sheet docked full width. */
  wide: boolean;
  onSave: (c: MyClip) => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const { clip, members, cameras } = props;
  const [focusable] = useState(props.focusable);
  const firstMember = focusable[0] ?? members[0]?.characterId ?? 0;
  const [draft, setDraft] = useState<MyClip>(() => {
    if (clip) return clip;
    const start = Math.round(Math.max(0, props.time) * 100) / 100;
    // a stream with nobody in 3D (an avatar-less With×MEETS) has only cuts to offer
    return members.length || !cameras.length
      ? { kind: "zoom", start, duration: 4, member: firstMember, from: "full", to: "face" }
      : { kind: "cut", start, duration: 4, camera: cameras[0].id };
  });
  const member = draft.kind === "zoom" || draft.kind === "orbit" ? draft.member : firstMember;
  const base = { start: draft.start, duration: draft.duration };
  const kinds: { id: string; label: string; on: boolean; make: () => MoveClip; off?: boolean }[] = [
    { id: "push", label: "Push in", on: draft.kind === "zoom" && isPush(draft), make: () => ({ kind: "zoom", ...base, member, from: "full", to: "face" }), off: !members.length },
    { id: "pull", label: "Pull back", on: draft.kind === "zoom" && !isPush(draft), make: () => ({ kind: "zoom", ...base, member, from: "face", to: "wide" }), off: !members.length },
    { id: "orbit", label: "Orbit", on: draft.kind === "orbit", make: () => ({ kind: "orbit", ...base, member, degrees: 90, shot: "bust" }), off: !members.length },
    { id: "cut", label: "Cut", on: draft.kind === "cut", make: () => ({ kind: "cut", ...base, camera: cameras[0]?.id ?? "arena" }), off: !cameras.length },
  ];
  const set = (patch: Partial<MoveClip>) => setDraft((d) => ({ ...d, ...patch }) as MyClip);
  const row = (label: string, body: ReactNode) => (
    <div>
      <div className="mb-1 font-medium text-slate-400">{label}</div>
      <div className="flex flex-wrap gap-1">{body}</div>
    </div>
  );
  const shots = (value: Shot, pick: (s: Shot) => void) =>
    SHOTS.map((s) => (
      <button key={s} onClick={() => pick(s)} className={chip(value === s)} aria-pressed={value === s}>
        {SHOT_LABEL[s]}
      </button>
    ));

  return (
    <div role="dialog" aria-label={clip ? "Edit move" : "New move"} className={`${props.panelClass} ${props.wide ? "w-[min(22rem,calc(100vw-1.5rem))]" : ""} space-y-3 p-3 text-xs text-slate-300`}>
      <div className="flex items-center gap-2">
        <span className="font-semibold text-slate-100">{clip ? (clip.kind === "path" ? "Recorded move" : "Edit move") : "New move"}</span>
        <span className="font-mono text-action">{fmt(draft.start)}</span>
        {clip && (
          <button onClick={() => set({ start: Math.round(Math.max(0, props.time) * 100) / 100 })} className={chip(false)} title="Start it at the playhead">
            Move here
          </button>
        )}
        <button onClick={props.onCancel} className={`relative ml-auto p-1 text-slate-400 hover:text-white ${TAP_MIN_44}`} aria-label="Close">
          <X size={14} />
        </button>
      </div>
      {draft.kind !== "path" && (
        <>
          <div className="grid grid-cols-4 gap-1">
            {kinds.map((k) => (
              <button key={k.id} disabled={k.off} onClick={() => setDraft(k.make())} className={`${chip(k.on)} px-1 disabled:opacity-40`} aria-pressed={k.on}>
                {k.label}
              </button>
            ))}
          </div>
          {(draft.kind === "zoom" || draft.kind === "orbit") &&
            row(
              "Who",
              members.map((m) => (
                <button
                  key={m.characterId}
                  onClick={() => set({ member: m.characterId })}
                  className={`relative flex h-9 w-9 items-center justify-center rounded-full ${TAP_MIN_44} ${member === m.characterId ? "ring-2 ring-action" : focusable.includes(m.characterId) ? "" : "opacity-50"}`}
                  aria-label={m.name}
                  aria-pressed={member === m.characterId}
                  title={m.name}
                >
                  <MemberBadge characterId={m.characterId} size={28} decorative />
                </button>
              )),
            )}
          {draft.kind === "zoom" && (
            <>
              {row("From", shots(draft.from, (s) => set({ from: s })))}
              {row("To", shots(draft.to, (s) => set({ to: s })))}
            </>
          )}
          {draft.kind === "orbit" && (
            <>
              {row("Shot", shots(draft.shot, (s) => set({ shot: s })))}
              {row(
                "Turn",
                <>
                  {[-1, 1].map((dir) => (
                    <button key={dir} onClick={() => set({ degrees: dir * Math.abs(draft.degrees) })} className={chip(Math.sign(draft.degrees) === dir)} aria-label={dir < 0 ? "Anticlockwise" : "Clockwise"} aria-pressed={Math.sign(draft.degrees) === dir}>
                      {dir < 0 ? <RotateCcw size={13} /> : <RotateCw size={13} />}
                    </button>
                  ))}
                  {[45, 90, 180, 360].map((a) => (
                    <button key={a} onClick={() => set({ degrees: Math.sign(draft.degrees || 1) * a })} className={chip(Math.abs(draft.degrees) === a)} aria-pressed={Math.abs(draft.degrees) === a}>
                      {a}°
                    </button>
                  ))}
                </>,
              )}
            </>
          )}
          {draft.kind === "cut" &&
            row(
              "Camera",
              cameras.map((c) => (
                <button key={c.id} onClick={() => set({ camera: c.id })} className={chip(draft.camera === c.id)} aria-pressed={draft.camera === c.id}>
                  {c.label}
                </button>
              )),
            )}
          {row(
            "Length",
            <div className="flex items-center gap-1">
              <button onClick={() => set({ duration: Math.max(0.5, draft.duration - 0.5) })} className={chip(false)} aria-label="Shorter">
                −
              </button>
              <span className="w-12 text-center font-mono text-sm text-slate-100">{draft.duration.toFixed(1)} s</span>
              <button onClick={() => set({ duration: Math.min(60, draft.duration + 0.5) })} className={chip(false)} aria-label="Longer">
                +
              </button>
            </div>,
          )}
        </>
      )}
      {draft.kind === "path" && <p>{draft.duration.toFixed(1)} s of free camera. Record again over it to redo a part.</p>}
      <div className="flex items-center gap-1.5 pt-1">
        {clip && (
          <button onClick={props.onDelete} className={`${btn} text-rose-300 hover:bg-slate-800`}>
            <Trash2 size={13} />
            Delete
          </button>
        )}
        <button onClick={props.onCancel} className={`${btn} ml-auto text-slate-300 hover:bg-slate-800`}>
          Cancel
        </button>
        <button onClick={() => props.onSave(draft)} className={`${btn} bg-action px-3 text-ink hover:brightness-110`}>
          {clip ? "Save" : "Add"}
        </button>
      </div>
    </div>
  );
}
