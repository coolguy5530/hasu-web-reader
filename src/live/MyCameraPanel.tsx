/**
 * My camera's controls (docs/live-viewer.md, "My camera"; #187): a panel listing the actions in time order, each row
 * an instruction in plain words ("0:20:53.0  Push in on Kaho, Full → Face, 4 s"); a tap on a row jumps there, Edit
 * opens its fields (its time too), Delete removes it. Add key saves the view on screen at the playhead; Add shot puts
 * a push, orbit or switch there. A recording is a group of keys, one row that opens. On the seek bar, MyCameraMarks
 * draws the same actions: keys as diamonds, shots as spans, what overlaps at its width merged into a count.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Circle, Diamond, Download, Ellipsis, Pencil, Plus, RotateCcw, RotateCw, Square, Trash2, Upload, Video, X, ZoomIn, ZoomOut } from "lucide-react";
import { TAP_MIN_44 } from "../components/tapArea";
import { parseTimeInput } from "./format";
import { MemberBadge } from "../components/MemberBadge";
import {
  INTERPS, SHOTS, barFrac, clipEnd, editClip, insertClip, isPoint, moveGroup,
  type BarRange, type Interp, type KeyClip, type KeyPose, type MoveClip, type MyClip, type Shot,
} from "./myCamera";

const SHOT_LABEL: Record<Shot, string> = { face: "Face", bust: "Bust", full: "Full", wide: "Wide" };
const INTERP_LABEL: Record<Interp, string> = { linear: "Linear", ease: "Ease", hold: "Hold" };
const isPush = (c: { from: Shot; to: Shot }) => SHOTS.indexOf(c.to) < SHOTS.indexOf(c.from);

/** "0:20:49.0": hours, minutes, seconds with tenths. */
export function clockTime(t: number): string {
  const d = Math.round(Math.max(0, t) * 10);
  const h = Math.floor(d / 36000);
  const m = Math.floor(d / 600) % 60;
  const s = (d % 600) / 10;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
}

/** Seconds from "1249.5", "20:49.5" or "0:20:49.5" (format.ts parseTimeInput); null if it's none of them. */
function parseTime(text: string): number | null {
  const t = parseTimeInput(text);
  return Number.isFinite(t) ? Math.round(t * 1000) / 1000 : null;
}

const btn = `relative flex shrink-0 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium ${TAP_MIN_44}`;
const chip = (on: boolean) => `relative min-h-9 rounded-md px-2.5 text-xs ${TAP_MIN_44} ${on ? "bg-action text-ink" : "bg-slate-800 text-slate-200 hover:bg-slate-700"}`;
const iconBtn = "flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white";

interface Names {
  name: (cid: number) => string;
  camera: (id: string) => string;
}

/** An action in plain words, and its icon. */
function describe(c: MyClip, n: Names): { icon: ReactNode; label: string } {
  if (c.kind === "key") return { icon: <Diamond size={13} />, label: `Key · ${c.interp}` };
  if (c.kind === "switch") return { icon: <Video size={13} />, label: `Switch to ${n.camera(c.camera)}` };
  const d = `${Math.round(c.duration * 10) / 10} s`;
  if (c.kind === "push") {
    const push = isPush(c);
    return {
      icon: push ? <ZoomIn size={13} /> : <ZoomOut size={13} />,
      label: `${push ? "Push in on" : "Pull back from"} ${n.name(c.member)}, ${SHOT_LABEL[c.from]} → ${SHOT_LABEL[c.to]}, ${d}`,
    };
  }
  return {
    icon: c.degrees < 0 ? <RotateCcw size={13} /> : <RotateCw size={13} />,
    label: `Orbit ${n.name(c.member)} ${Math.abs(c.degrees)}° ${c.degrees < 0 ? "↺" : "↻"}, ${SHOT_LABEL[c.shot]}, ${d}`,
  };
}

/** The list's rows: an action, or a group of keys (a recording) shown as one. */
type Row = { type: "one"; index: number } | { type: "group"; group: string; indexes: number[] };
function rows(clips: MyClip[]): Row[] {
  const out: Row[] = [];
  clips.forEach((c, i) => {
    const last = out[out.length - 1];
    if (c.kind === "key" && c.group) {
      if (last?.type === "group" && last.group === c.group) last.indexes.push(i);
      else out.push({ type: "group", group: c.group, indexes: [i] });
    } else out.push({ type: "one", index: i });
  });
  return out;
}

type Editing = { index: number } | { group: string } | { shot: true } | null;

export function MyCameraPanel(props: {
  clips: MyClip[];
  onChange: (clips: MyClip[]) => void;
  time: number;
  duration: number;
  seek: (t: number) => void;
  members: { characterId: number; name: string }[];
  /** Members the game's cameras could focus on now, nearest the centre first (asked when a shot is added). */
  focusable: () => number[];
  cameras: { id: string; label: string }[];
  /** The view on screen as a key's values (Add key, Use this view). */
  currentPose: () => KeyPose | null;
  /** The view is the visitor's (paused and dragged), not the work's. */
  free: boolean;
  recording: { start: number; duration: number } | null;
  onRecord: () => void;
  onStop: () => void;
  onSave: () => void;
  onLoad: (file: File) => void;
  onClear: () => void;
  /** The first-use line is due. */
  hint: boolean;
  onHintDone: () => void;
  note: string | null;
  /** Over the picture in full screen: a close button. */
  onClose?: () => void;
}) {
  const { clips, onChange, time } = props;
  const [editing, setEditing] = useState<Editing>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const names: Names = {
    name: (cid) => props.members.find((m) => m.characterId === cid)?.name ?? `#${cid}`,
    camera: (id) => props.cameras.find((c) => c.id === id)?.label ?? id,
  };

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && setMenuOpen(false);
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menuOpen]);

  const addKey = () => {
    const pose = props.currentPose();
    if (!pose) return;
    const c: KeyClip = { kind: "key", start: Math.round(Math.max(0, time) * 100) / 100, duration: 0, pose, interp: "linear" };
    onChange(insertClip(clips, c));
    setEditing(null);
    props.onHintDone();
  };
  /** The row under the playhead: a key or switch at it, a shot or group spanning it. */
  const current = (i: number) => {
    const c = clips[i];
    return isPoint(c) ? Math.abs(c.start - time) < 0.05 : time >= c.start && time < clipEnd(c);
  };
  const remove = (indexes: number[]) => {
    onChange(clips.filter((_, k) => !indexes.includes(k)));
    setEditing(null);
  };

  const row = (i: number, indent = false) => {
    const c = clips[i];
    const v = describe(c, names);
    const editingThis = editing && "index" in editing && editing.index === i;
    return (
      <li key={`${c.kind}-${c.start}-${i}`} className={`border-t border-slate-800 ${current(i) ? "bg-action/10" : ""}`}>
        <div className={`flex items-center ${indent ? "pl-5" : ""}`}>
          <button onClick={() => props.seek(c.start)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-1 text-left" aria-label={`Go to ${clockTime(c.start)}: ${v.label}`}>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">{clockTime(c.start)}</span>
            <span className="shrink-0 text-action">{v.icon}</span>
            <span className="min-w-0 break-words py-1 text-[13px] leading-snug text-slate-100">{v.label}</span>
          </button>
          <button onClick={() => setEditing(editingThis ? null : { index: i })} className={iconBtn} aria-label={`Edit ${v.label}`} aria-expanded={!!editingThis}>
            <Pencil size={15} />
          </button>
          <button onClick={() => remove([i])} className={iconBtn} aria-label={`Delete ${v.label}`}>
            <Trash2 size={15} />
          </button>
        </div>
        {editingThis &&
          (c.kind === "key" ? (
            <KeyEditor clip={c} time={time} currentPose={props.currentPose} onCancel={() => setEditing(null)} onSave={(e) => {
              onChange(editClip(clips, i, e, props.duration));
              setEditing(null);
            }} />
          ) : (
            <ShotEditor clip={c} time={time} members={props.members} focusable={props.focusable} cameras={props.cameras} onCancel={() => setEditing(null)} onSave={(e) => {
              onChange(editClip(clips, i, e, props.duration));
              setEditing(null);
            }} />
          ))}
      </li>
    );
  };

  return (
    <section aria-label="My camera" className="space-y-2 text-xs text-slate-300">
      <div className="flex items-center gap-1">
        <h2 className="mr-auto text-sm font-semibold text-slate-100">My camera</h2>
        <div ref={menuRef} className="relative">
          <button onClick={() => setMenuOpen((v) => !v)} className={iconBtn} aria-label="Save, load or clear" aria-expanded={menuOpen}>
            <Ellipsis size={16} />
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-44 rounded-lg bg-slate-900 p-1 shadow-2xl ring-1 ring-slate-700">
              {[
                { icon: <Download size={13} />, label: "Save file", run: props.onSave, off: !clips.length },
                { icon: <Upload size={13} />, label: "Load file", run: () => fileRef.current?.click(), off: false },
                { icon: <Trash2 size={13} />, label: "Clear all", run: props.onClear, off: !clips.length },
              ].map((m) => (
                <button key={m.label} role="menuitem" disabled={m.off || !!props.recording} onClick={() => { setMenuOpen(false); m.run(); }}
                  className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-40">
                  {m.icon}
                  {m.label}
                </button>
              ))}
            </div>
          )}
          <input ref={fileRef} type="file" accept=".csv,.txt,.json,text/csv,application/json" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) props.onLoad(f);
          }} />
        </div>
        {props.onClose && (
          <button onClick={props.onClose} className={iconBtn} aria-label="Close My camera">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="flex gap-2">
        <button onClick={addKey} disabled={!!props.recording} className={`${btn} flex-1 bg-action text-ink hover:brightness-110 disabled:opacity-40`}>
          <Diamond size={14} />
          Add key
        </button>
        <button onClick={() => setEditing(editing && "shot" in editing ? null : { shot: true })} disabled={!!props.recording || (!props.members.length && !props.cameras.length)}
          className={`${btn} flex-1 bg-slate-800 text-slate-100 hover:bg-slate-700 disabled:opacity-40`} aria-expanded={!!(editing && "shot" in editing)}>
          <Plus size={14} />
          Add shot
        </button>
      </div>
      {props.hint && (
        <div className="flex items-start gap-1 rounded-md bg-slate-800/70 py-1 pl-2 text-slate-200">
          <p className="py-1.5">Pause, frame the shot, Add key. Add another later and it moves between them.</p>
          <button onClick={props.onHintDone} className={iconBtn} aria-label="Got it">
            <X size={14} />
          </button>
        </div>
      )}
      {props.free && !props.recording && <p className="text-action">Your view. Add key here, or press play to see your camera.</p>}
      {props.recording ? (
        <button onClick={props.onStop} className={`${btn} w-full bg-rose-600 text-white hover:bg-rose-500`}>
          <Square size={12} fill="currentColor" />
          Stop recording · {props.recording.duration.toFixed(1)} s
        </button>
      ) : (
        <button onClick={props.onRecord} className="relative flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-left text-slate-300 hover:bg-slate-800">
          <Circle size={11} fill="currentColor" className="shrink-0 text-rose-500" />
          <span><span className="font-medium text-slate-100">Record</span>: fly the camera while it plays</span>
        </button>
      )}
      {props.note && <p role="status" className="text-slate-200">{props.note}</p>}
      {editing && "shot" in editing && (
        <ShotEditor clip={null} time={time} members={props.members} focusable={props.focusable} cameras={props.cameras} onCancel={() => setEditing(null)} onSave={(c) => {
          onChange(insertClip(clips, c));
          setEditing(null);
        }} />
      )}
      {clips.length ? (
        <ol>
          {rows(clips).map((r) => {
            if (r.type === "one") return row(r.index);
            const first = clips[r.indexes[0]];
            const last = clips[r.indexes[r.indexes.length - 1]];
            const isOpen = open.has(r.group);
            const label = `Recorded, ${r.indexes.length} keys, ${clockTime(first.start)}–${clockTime(last.start)}`;
            const editingThis = editing && "group" in editing && editing.group === r.group;
            const here = time >= first.start && time <= last.start;
            return (
              <li key={`g-${r.group}-${r.indexes[0]}`} className={`border-t border-slate-800 ${here ? "bg-action/10" : ""}`}>
                <div className="flex items-center">
                  <button onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(r.group)) n.delete(r.group); else n.add(r.group); return n; })}
                    className="flex h-11 w-7 shrink-0 items-center justify-center text-slate-400" aria-label={isOpen ? "Hide its keys" : "Show its keys"} aria-expanded={isOpen}>
                    {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  <button onClick={() => props.seek(first.start)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" aria-label={`Go to ${label}`}>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">{clockTime(first.start)}</span>
                    <span className="shrink-0 text-rose-400"><Circle size={11} fill="currentColor" /></span>
                    <span className="min-w-0 break-words py-1 text-[13px] leading-snug text-slate-100">{label}</span>
                  </button>
                  <button onClick={() => setEditing(editingThis ? null : { group: r.group })} className={iconBtn} aria-label={`Edit ${label}`} aria-expanded={!!editingThis}>
                    <Pencil size={15} />
                  </button>
                  <button onClick={() => remove(r.indexes)} className={iconBtn} aria-label={`Delete ${label}`}>
                    <Trash2 size={15} />
                  </button>
                </div>
                {editingThis && (
                  <GroupEditor keys={r.indexes.map((i) => clips[i] as KeyClip)} time={time} onCancel={() => setEditing(null)} onSave={(start, interp) => {
                    let next = interp ? clips.map((c) => (c.kind === "key" && c.group === r.group ? { ...c, interp } : c)) : clips;
                    if (start !== first.start) next = moveGroup(next, r.group, start);
                    onChange(next);
                    setEditing(null);
                  }} />
                )}
                {isOpen && <ol>{r.indexes.map((i) => row(i, true))}</ol>}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-slate-400">No keys or shots yet.</p>
      )}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1 font-medium text-slate-400">{label}</div>
      <div className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}

/** A time field in seconds (h:mm:ss too), with Move to here. */
function TimeField({ value, time, onChange }: { value: number; time: number; onChange: (t: number) => void }) {
  const [text, setText] = useState(String(Math.round(value * 1000) / 1000));
  useEffect(() => setText(String(Math.round(value * 1000) / 1000)), [value]);
  const bad = parseTime(text) === null;
  return (
    <Field label="Time (seconds)">
      <input
        type="text"
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const t = parseTime(e.target.value);
          if (t !== null) onChange(t);
        }}
        className={`h-9 w-24 rounded-md border bg-slate-950 px-2 font-mono text-sm text-slate-100 ${bad ? "border-amber-400" : "border-slate-700"}`}
        aria-label="Time in seconds"
      />
      <span className="font-mono text-[11px] text-slate-400">{clockTime(value)}</span>
      <button onClick={() => onChange(Math.round(Math.max(0, time) * 100) / 100)} className={chip(false)}>
        Move to here
      </button>
    </Field>
  );
}

function EditorBox({ children, onCancel, onSave, saveLabel = "Save" }: { children: ReactNode; onCancel: () => void; onSave: () => void; saveLabel?: string }) {
  return (
    <div className="my-1 space-y-3 rounded-lg bg-slate-900 p-3 ring-1 ring-slate-700">
      {children}
      <div className="flex justify-end gap-1.5">
        <button onClick={onCancel} className={`${btn} text-slate-300 hover:bg-slate-800`}>
          Cancel
        </button>
        <button onClick={onSave} className={`${btn} bg-action text-ink hover:brightness-110`}>
          {saveLabel}
        </button>
      </div>
    </div>
  );
}

function KeyEditor({ clip, time, currentPose, onSave, onCancel }: { clip: KeyClip; time: number; currentPose: () => KeyPose | null; onSave: (c: KeyClip) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(clip);
  const [took, setTook] = useState(false);
  return (
    <EditorBox onCancel={onCancel} onSave={() => onSave(draft)}>
      <TimeField value={draft.start} time={time} onChange={(start) => setDraft({ ...draft, start })} />
      <Field label="To the next key">
        {INTERPS.map((m) => (
          <button key={m} onClick={() => setDraft({ ...draft, interp: m })} className={chip(draft.interp === m)} aria-pressed={draft.interp === m}>
            {INTERP_LABEL[m]}
          </button>
        ))}
      </Field>
      <Field label="View">
        <button onClick={() => {
          const pose = currentPose();
          if (pose) {
            setDraft({ ...draft, pose });
            setTook(true);
          }
        }} className={chip(took)}>
          {took ? "Took this view" : "Use this view"}
        </button>
      </Field>
    </EditorBox>
  );
}

function GroupEditor({ keys, time, onSave, onCancel }: { keys: KeyClip[]; time: number; onSave: (start: number, interp: Interp | null) => void; onCancel: () => void }) {
  const [start, setStart] = useState(keys[0].start);
  const [interp, setInterp] = useState<Interp | null>(null);
  return (
    <EditorBox onCancel={onCancel} onSave={() => onSave(start, interp)}>
      <TimeField value={start} time={time} onChange={setStart} />
      <Field label="All its keys">
        {INTERPS.map((m) => (
          <button key={m} onClick={() => setInterp(m)} className={chip(interp === m)} aria-pressed={interp === m}>
            {INTERP_LABEL[m]}
          </button>
        ))}
      </Field>
    </EditorBox>
  );
}

/** A push, orbit or switch: a new one at the playhead (clip null), or one being edited. */
function ShotEditor(props: {
  clip: MoveClip | null;
  time: number;
  members: { characterId: number; name: string }[];
  focusable: () => number[];
  cameras: { id: string; label: string }[];
  onSave: (c: MoveClip) => void;
  onCancel: () => void;
}) {
  const { clip, members, cameras } = props;
  const [focusable] = useState(props.focusable);
  const firstMember = focusable[0] ?? members[0]?.characterId ?? 0;
  const [draft, setDraft] = useState<MoveClip>(() => {
    if (clip) return clip;
    const start = Math.round(Math.max(0, props.time) * 100) / 100;
    // a stream with nobody in 3D (an avatar-less With×MEETS) has only switches to offer
    return members.length || !cameras.length
      ? { kind: "push", start, duration: 4, member: firstMember, from: "full", to: "face" }
      : { kind: "switch", start, duration: 0, camera: cameras[0].id };
  });
  const member = draft.kind === "push" || draft.kind === "orbit" ? draft.member : firstMember;
  const start = draft.start;
  const len = draft.kind === "switch" ? 4 : draft.duration;
  const kinds: { id: string; label: string; on: boolean; make: () => MoveClip; off?: boolean }[] = [
    { id: "push", label: "Push in", on: draft.kind === "push" && isPush(draft), make: () => ({ kind: "push", start, duration: len, member, from: "full", to: "face" }), off: !members.length },
    { id: "pull", label: "Pull back", on: draft.kind === "push" && !isPush(draft), make: () => ({ kind: "push", start, duration: len, member, from: "face", to: "wide" }), off: !members.length },
    { id: "orbit", label: "Orbit", on: draft.kind === "orbit", make: () => ({ kind: "orbit", start, duration: len, member, degrees: 90, shot: "bust" }), off: !members.length },
    { id: "switch", label: "Switch", on: draft.kind === "switch", make: () => ({ kind: "switch", start, duration: 0, camera: cameras[0]?.id ?? "arena" }), off: !cameras.length },
  ];
  const set = (patch: Partial<MoveClip>) => setDraft((d) => ({ ...d, ...patch }) as MoveClip);
  const shots = (value: Shot, pick: (s: Shot) => void) =>
    SHOTS.map((s) => (
      <button key={s} onClick={() => pick(s)} className={chip(value === s)} aria-pressed={value === s}>
        {SHOT_LABEL[s]}
      </button>
    ));
  return (
    <EditorBox onCancel={props.onCancel} onSave={() => props.onSave(draft)} saveLabel={clip ? "Save" : "Add"}>
      <div className="grid grid-cols-4 gap-1">
        {kinds.map((k) => (
          <button key={k.id} disabled={k.off} onClick={() => setDraft(k.make())} className={`${chip(k.on)} px-1 disabled:opacity-40`} aria-pressed={k.on}>
            {k.label}
          </button>
        ))}
      </div>
      <TimeField value={draft.start} time={props.time} onChange={(t) => set({ start: t })} />
      {(draft.kind === "push" || draft.kind === "orbit") && (
        <Field label="Who">
          {members.map((m) => (
            <button key={m.characterId} onClick={() => set({ member: m.characterId })}
              className={`relative flex h-9 w-9 items-center justify-center rounded-full ${TAP_MIN_44} ${member === m.characterId ? "ring-2 ring-action" : focusable.includes(m.characterId) ? "" : "opacity-50"}`}
              aria-label={m.name} aria-pressed={member === m.characterId} title={m.name}>
              <MemberBadge characterId={m.characterId} size={28} decorative />
            </button>
          ))}
        </Field>
      )}
      {draft.kind === "push" && (
        <>
          <Field label="From">{shots(draft.from, (s) => set({ from: s }))}</Field>
          <Field label="To">{shots(draft.to, (s) => set({ to: s }))}</Field>
        </>
      )}
      {draft.kind === "orbit" && (
        <>
          <Field label="Shot">{shots(draft.shot, (s) => set({ shot: s }))}</Field>
          <Field label="Turn">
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
          </Field>
        </>
      )}
      {draft.kind === "switch" && (
        <Field label="Camera">
          {cameras.map((c) => (
            <button key={c.id} onClick={() => set({ camera: c.id })} className={chip(draft.camera === c.id)} aria-pressed={draft.camera === c.id}>
              {c.label}
            </button>
          ))}
        </Field>
      )}
      {draft.kind !== "switch" && (
        <Field label="Length">
          <button onClick={() => set({ duration: Math.max(0.5, draft.duration - 0.5) })} className={chip(false)} aria-label="Shorter">
            −
          </button>
          <span className="w-12 text-center font-mono text-sm text-slate-100">{draft.duration.toFixed(1)} s</span>
          <button onClick={() => set({ duration: Math.min(60, draft.duration + 0.5) })} className={chip(false)} aria-label="Longer">
            +
          </button>
        </Field>
      )}
    </EditorBox>
  );
}

/**
 * The actions on the seek bar: keys as diamonds and switches as squares, pushes and orbits as spans (at least 3 px
 * wide), so they line up with the live's time (the bar's range: a song when zoomed). Marks closer than 9 px at the
 * bar's width merge into one with a count.
 */
export function MyCameraMarks({ clips, range, width }: { clips: MyClip[]; range: BarRange; width: number }) {
  if (range.end <= range.start || !width || !clips.length) return null;
  const x = (t: number) => barFrac(range, t) * width;
  const inside = (c: MyClip) => c.start + c.duration >= range.start && c.start <= range.end;
  const clusters: { x: number; n: number; kinds: Set<string> }[] = [];
  for (const c of clips) {
    if (!isPoint(c) || !inside(c)) continue;
    const px = x(c.start);
    const last = clusters[clusters.length - 1];
    if (last && px - last.x < 9) {
      last.n++;
      last.kinds.add(c.kind);
    } else clusters.push({ x: px, n: 1, kinds: new Set([c.kind]) });
  }
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 h-3" aria-hidden>
      {clips.map((c, i) =>
        isPoint(c) || !inside(c) ? null : (
          <div key={i} className="absolute top-[3px] h-1.5 rounded-sm bg-action" style={{ left: x(c.start), width: Math.max(3, x(clipEnd(c)) - x(c.start)) }} />
        ),
      )}
      {clusters.map((k, i) => (
        <div key={i} className="absolute top-0 -translate-x-1/2" style={{ left: k.x }}>
          <div className={`h-2.5 w-2.5 border border-ink ${k.kinds.size === 1 && k.kinds.has("switch") ? "bg-action" : "rotate-45 bg-white"}`} />
          {k.n > 1 && <span className="absolute left-2.5 -top-1 font-mono text-[9px] font-semibold leading-none text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.9)]">{k.n}</span>}
        </div>
      ))}
    </div>
  );
}
