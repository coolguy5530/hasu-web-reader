/**
 * The player character's controls, over the stage: idol-live-house-simulator.ai.studio's HUD (`le` in
 * the site's index.pretty.js) in the viewer's style. An action grid (clap, high clap, ai-ai, 横転,
 * penlight, UO, 跳びポ, hands up, 光害), the hand pads and jump, the player views, settings (BPM and tap
 * tempo, penlight colour, sound) and the site's keyboard controls, moved where they'd take the viewer's
 * playback keys: Space, ← → and R stay play/pause, seek and record, so jump is J (the site's Space), the
 * arms Q / E (its J / L), rolling X (its R or X), and the view only turns with ↑ ↓ (its ← → Q E are
 * taken). The site's other letters (C H A B P U T V, and K for 光害) take the viewer's loop points, captions,
 * hide UI, practice mode, 3D stage, fan cam and lyrics keys while the player is on.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  ArrowUp, ChevronDown, ChevronUp, ChevronsUp, CircleHelp, Flame, Hand, Move3d, MoveHorizontal, RotateCw, Settings, Sparkles,
  SunMedium, X, Zap,
} from "lucide-react";
import type { LivePlayer } from "./player";
import { PENLIGHT_COLORS } from "./rig";
import { BPM_MAX, BPM_MIN, BPM_PRESETS, PLAYER_CAMERAS, type PlayerCamera, type PlayerHudState } from "./state";

/** Device-wide player settings (not per live). */
const STORAGE_KEY = "live-viewer:player";
type Saved = { bpm: number; penlight: number; sfx: boolean; collapsed: boolean };
const loadSaved = (): Partial<Saved> => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
};

const CAMERA_LABELS: Record<PlayerCamera, { short: string; title: string }> = {
  first: { short: "1st", title: "First person (1人称視点)" },
  third: { short: "3rd", title: "Third person (3人称視点)" },
  wide: { short: "Wide", title: "Pulled back (引き視点)" },
  side: { short: "Side", title: "From the side (横視点)" },
  stage: { short: "Stage", title: "From the stage, looking at you (ステージ視点)" },
};
/** Swipe this far up on a hand pad for straight up (the site's 64 px). */
const SWIPE_PX = 64;
const hexCss = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;
/**
 * A HUD button's pointerdown: not a camera drag, and no focus (a focused button would take Space, which
 * stays the viewer's play/pause). The click still comes.
 */
const noFocus = (e: ReactPointerEvent) => {
  e.stopPropagation();
  e.preventDefault();
};

export interface PlayerHudProps {
  player: LivePlayer;
  /** This live's members, for penlight colours in theirs. */
  members: { name: string; color: string }[];
  /**
   * What to draw: "all" over the stage; on a phone's stacked layout, where the controls would cover the whole
   * stage, "stage" (the 光害 wash and the death screen, over the stage) and "controls" (in the page, below
   * the transport). The keyboard goes with the controls.
   */
  part: "all" | "stage" | "controls";
  /**
   * A short screen (a landscape phone, in full screen): over the stage the usual stack is taller than the
   * screen, so the actions become one row of icons beside a view button, above a lower hand / jump row.
   */
  compact?: boolean;
  /** Classes placing the controls over the stage (clear of the transport in full screen). */
  bottomClass?: string;
  /** Another dialog or the archive browser has the keyboard. */
  keysBlocked: () => boolean;
}

export default function PlayerHud({ player, members, part, compact: compactProp = false, bottomClass = "bottom-2", keysBlocked }: PlayerHudProps) {
  const compact = compactProp && part === "all";
  const overStage = part !== "controls";
  const controls = part !== "stage";
  const [hud, setHud] = useState<PlayerHudState>(() => player.state.hud());
  const [panel, setPanel] = useState<"settings" | "help" | null>(null);
  const [saved, setSaved] = useState<Partial<Saved>>(loadSaved);
  const save = (s: Partial<Saved>) => {
    const next = { ...saved, ...s };
    setSaved(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };
  const collapsed = !!saved.collapsed;

  useEffect(() => player.subscribe(setHud), [player]);
  // restore the saved settings onto a new player; read again, since a phone's other HUD (the controls under the
  // stage) may have changed them after this one mounted
  useEffect(() => {
    if (!controls) return;
    const fresh = loadSaved();
    setSaved(fresh);
    if (fresh.bpm) player.state.setBpm(fresh.bpm);
    if (fresh.penlight !== undefined) player.setPenlightColor(fresh.penlight);
    player.sfx.enabled = !!fresh.sfx;
    // only when the player changes: later changes go through the controls
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, controls]);

  const s = player.state;
  // the site's keys (handleKeyDown / handleKeyUp, moved as in the header), ahead of the viewer's shortcuts
  const blockedRef = useRef(keysBlocked);
  blockedRef.current = keysBlocked;
  useEffect(() => {
    if (!controls) return;
    const look = (code: string): [number, number] | null => (code === "ArrowUp" ? [0, 1] : code === "ArrowDown" ? [0, -1] : null);
    const held = new Set<string>();
    const syncLook = () => {
      let yaw = 0, pitch = 0;
      for (const c of held) {
        const l = look(c);
        if (l) {
          yaw += l[0];
          pitch += l[1];
        }
      }
      s.yawInput = Math.sign(yaw);
      s.pitchInput = Math.sign(pitch);
    };
    const ours = (e: KeyboardEvent): boolean => {
      if (e.metaKey || e.ctrlKey || e.altKey || blockedRef.current()) return false;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return false;
      // looking up and down only while a player view has the camera
      if (look(e.code)) return s.cameraMode !== null;
      return /^Key[CHABXPUTJKVQE]$/.test(e.code);
    };
    const down = (e: KeyboardEvent) => {
      if (!ours(e)) return;
      e.preventDefault();
      e.stopPropagation(); // the viewer's shortcuts on the same keys (C, A, B, P, T, K, V)
      if (e.repeat) return;
      const c = e.code;
      if (look(c)) {
        held.add(c);
        syncLook();
      } else if (c === "KeyJ") s.startJump();
      else if (c === "KeyX") s.toggleRolling();
      else if (c === "KeyC") s.startClap();
      else if (c === "KeyH") s.toggleSubAction("highClap");
      else if (c === "KeyA") s.toggleSubAction("aiai");
      else if (c === "KeyB") s.toggleSubAction("handsUp");
      else if (c === "KeyP") s.togglePenlight();
      else if (c === "KeyU") s.cycleUo();
      else if (c === "KeyT") s.toggleTobipo();
      else if (c === "KeyK") s.toggleKougai();
      else if (c === "KeyQ") s.setHand("left", true, e.shiftKey ? 1 : 0);
      else if (c === "KeyE") s.setHand("right", true, e.shiftKey ? 1 : 0);
      else if (c === "KeyV") s.cycleCamera();
    };
    const up = (e: KeyboardEvent) => {
      const c = e.code;
      if (held.delete(c)) syncLook();
      if (c === "KeyJ") s.endJump();
      else if (c === "KeyC") s.endClap();
      else if (c === "KeyQ") s.setHand("left", false);
      else if (c === "KeyE") s.setHand("right", false);
    };
    const blur = () => {
      held.clear();
      syncLook();
      s.endJump();
      s.endClap();
      s.setHand("left", false);
      s.setHand("right", false);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      blur();
    };
  }, [s, controls]);

  const tadou = hud.playMode === "tadou";
  const action = (
    key: string, label: string, ja: string, keyHint: string, icon: ReactNode, active: boolean, activeClass: string,
    onDown: () => void, onUp?: () => void, disabled = !tadou,
  ) => (
    <button
      key={key}
      disabled={disabled}
      tabIndex={-1}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault(); // no focus: a focused button would take Space
        if (onUp) e.currentTarget.setPointerCapture(e.pointerId);
        onDown();
      }}
      onPointerUp={onUp ? () => onUp() : undefined}
      onPointerCancel={onUp ? () => onUp() : undefined}
      onContextMenu={(e) => e.preventDefault()}
      title={`${label} (${ja}) · ${keyHint}`}
      className={`flex min-w-0 select-none flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] leading-tight transition-colors disabled:opacity-40 ${
        compact ? "h-9 w-9 shrink-0" : "px-1 py-1 touch:py-1.5"
      } ${active ? activeClass : "border-white/15 bg-[#0c0d14]/85 text-slate-200 hover:bg-[#1a1c28]/90"}`}
    >
      {icon}
      <span className={compact ? "sr-only" : "max-w-full truncate"}>{ja}</span>
    </button>
  );
  const sub = hud.activeSubAction;
  const actions = [
    action("clap", "Clap", "クラップ", "C: tap once, hold to keep clapping", <Sparkles size={15} />, sub === "clap",
      "border-pink-400/70 bg-pink-500/30 text-pink-100", () => s.startClap(), () => s.endClap()),
    action("highClap", "High clap", "ハイクラップ", "H", <ArrowUp size={15} />, sub === "highClap",
      "border-amber-400/70 bg-amber-500/30 text-amber-100", () => s.toggleSubAction("highClap")),
    action("aiai", "Ai-ai (both arms up, swaying)", "アイアイ", "A", <MoveHorizontal size={15} />, sub === "aiai",
      "border-violet-400/70 bg-violet-500/30 text-violet-100", () => s.toggleSubAction("aiai")),
    action("roll", "Lie down and flail (works with everything)", "横転", "X", <RotateCw size={15} />, hud.isRolling,
      "border-rose-400/70 bg-rose-500/30 text-rose-100", () => s.toggleRolling()),
    action("penlight", "Penlight", "サイリウム", "P", <Zap size={15} />, hud.hasPenlight,
      "border-fuchsia-400/70 bg-fuchsia-500/30 text-fuchsia-100", () => s.togglePenlight()),
    action("uo", "UO: hold an orange penlight, then spin two (works with everything)", hud.uoMode === "spin" ? "UOグルグル" : "UO", "U",
      <Flame size={15} />, hud.uoMode !== "none",
      hud.uoMode === "spin" ? "border-orange-400/80 bg-orange-500/35 text-orange-100" : "border-amber-400/70 bg-amber-500/30 text-amber-100",
      () => s.cycleUo()),
    action("tobipo", "Tobipo: crouch and leap (jump mid-air to keep going)", "跳びポ", "T", <ChevronsUp size={15} />, hud.isTobipo,
      "border-cyan-400/70 bg-cyan-500/30 text-cyan-100", () => s.toggleTobipo()),
    action("handsUp", "Both hands up", "両手上げ", "B", <Hand size={15} />, sub === "handsUp",
      "border-emerald-400/70 bg-emerald-500/30 text-emerald-100", () => s.toggleSubAction("handsUp")),
    action("kougai", "Light pollution: a fan of 13 penlights held high", "光害", "K", <SunMedium size={15} />, !tadou,
      "border-yellow-300/80 bg-yellow-400/30 text-yellow-50", () => s.toggleKougai(), undefined, false),
  ];

  return (
    <>
      {overStage && hud.kougaiGlow > 0.01 && (
        // 光害: the site raises its exposure and floods the hall with the penlight's light
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(ellipse at 50% 70%, ${hexCss(hud.penlightHex)} 0%, transparent 75%)`,
            opacity: 0.38 * hud.kougaiGlow,
            mixBlendMode: "screen",
          }}
        />
      )}
      {overStage && hud.isCeilingDead && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 p-4">
          <div className="max-w-sm space-y-3 rounded-xl border border-white/15 bg-[#12131c]/95 p-5 text-center shadow-2xl">
            <div className="text-base font-bold text-white">
              {hud.inSky ? "跳びポで空の彼方へ飛んでいった" : "跳びポで天井に突き刺さって死亡"}
            </div>
            <div className="text-xs text-slate-400">
              {hud.inSky ? "Tobipo'd clean off into the sky." : "Tobipo'd straight into the ceiling."}
            </div>
            <button
              tabIndex={-1}
              onPointerDown={noFocus}
              onClick={() => s.respawn()}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-black hover:bg-cyan-400"
            >
              Back to the front row (最前列に戻る)
            </button>
          </div>
        </div>
      )}
      {controls && (
        <div
          className={
            part === "controls"
              ? "flex flex-col items-stretch gap-1.5 border-t border-slate-800 px-3 py-2"
              : `pointer-events-none absolute left-1/2 z-10 flex w-[min(430px,calc(100%-1rem))] -translate-x-1/2 flex-col items-stretch gap-1.5 ${compact ? "w-[min(600px,calc(100%-1rem))]" : ""} ${bottomClass}`
          }
        >
          {panel === "settings" && (
            <SettingsPanel hud={hud} player={player} members={members} saved={saved} save={save} onClose={() => setPanel(null)} />
          )}
          {panel === "help" && <HelpPanel onClose={() => setPanel(null)} />}
          {compact ? (
            <div className="pointer-events-auto flex items-center justify-center gap-1">
              <button
                tabIndex={-1}
                onPointerDown={noFocus}
                onClick={() => (hud.cameraMode === "stage" ? s.setCameraMode(null) : s.cycleCamera())}
                title="Player view: tap for the next (1st, 3rd, wide, side, stage, the viewer's cameras)"
                className="flex h-9 shrink-0 items-center gap-1 rounded-lg border border-cyan-400/50 bg-[#0c0d14]/85 px-2 text-[11px] text-cyan-200"
              >
                <Move3d size={13} />
                {hud.cameraMode ? CAMERA_LABELS[hud.cameraMode].short : "Viewer"}
              </button>
              {!collapsed && actions}
              <button
                tabIndex={-1}
                onPointerDown={noFocus}
                onClick={() => setPanel(panel === "settings" ? null : "settings")}
                title="BPM, penlight colour, sound"
                aria-label="Player settings"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 ${panel === "settings" ? "bg-white/20 text-white" : "bg-[#0c0d14]/85 text-slate-300"}`}
              >
                <Settings size={14} />
              </button>
              <button
                tabIndex={-1}
                onPointerDown={noFocus}
                onClick={() => save({ collapsed: !collapsed })}
                title={collapsed ? "Show the actions" : "Hide the actions (the hands and jump stay)"}
                aria-label={collapsed ? "Show the actions" : "Hide the actions"}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-[#0c0d14]/85 text-slate-300"
              >
                {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            </div>
          ) : (
            <>
              <div className="pointer-events-auto flex items-center gap-1 self-center rounded-lg border border-white/15 bg-[#0c0d14]/85 p-0.5 text-[11px]">
                <span className="px-1 text-slate-400" title="Player view (V cycles them)"><Move3d size={13} /></span>
                <button
                  tabIndex={-1}
                  onPointerDown={noFocus}
                  onClick={() => s.setCameraMode(null)}
                  title="The viewer's own cameras (the presets above)"
                  className={`rounded px-1.5 py-0.5 touch:py-1.5 ${hud.cameraMode === null ? "bg-cyan-500/90 text-black" : "text-slate-300 hover:bg-white/10"}`}
                >
                  Viewer
                </button>
                {PLAYER_CAMERAS.map((c) => (
                  <button
                    key={c}
                    tabIndex={-1}
                    onPointerDown={noFocus}
                    onClick={() => s.setCameraMode(c)}
                    title={`${CAMERA_LABELS[c].title} · V`}
                    className={`rounded px-1.5 py-0.5 touch:py-1.5 ${hud.cameraMode === c ? "bg-cyan-500/90 text-black" : "text-slate-300 hover:bg-white/10"}`}
                  >
                    {CAMERA_LABELS[c].short}
                  </button>
                ))}
                <span className="mx-0.5 h-4 w-px bg-white/15" />
                <button
                  tabIndex={-1}
                  onPointerDown={noFocus}
                  onClick={() => setPanel(panel === "settings" ? null : "settings")}
                  title="BPM, penlight colour, sound"
                  aria-label="Player settings"
                  className={`rounded p-1 touch:p-1.5 ${panel === "settings" ? "bg-white/20 text-white" : "text-slate-300 hover:bg-white/10"}`}
                >
                  <Settings size={13} />
                </button>
                <button
                  tabIndex={-1}
                  onPointerDown={noFocus}
                  onClick={() => setPanel(panel === "help" ? null : "help")}
                  title="How to play"
                  aria-label="How to play"
                  className={`rounded p-1 touch:hidden ${panel === "help" ? "bg-white/20 text-white" : "text-slate-300 hover:bg-white/10"}`}
                >
                  <CircleHelp size={13} />
                </button>
                <button
                  tabIndex={-1}
                  onPointerDown={noFocus}
                  onClick={() => save({ collapsed: !collapsed })}
                  title={collapsed ? "Show the actions" : "Hide the actions (the hands and jump stay)"}
                  aria-label={collapsed ? "Show the actions" : "Hide the actions"}
                  className="rounded p-1 text-slate-300 hover:bg-white/10 touch:p-1.5"
                >
                  {collapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              </div>
              {!collapsed && <div className="pointer-events-auto grid grid-cols-5 gap-1">{actions}</div>}
            </>
          )}
          <div className="pointer-events-auto grid grid-cols-3 gap-1.5">
            <HandPad side="left" active={hud.leftHandActive} up={hud.leftHandUp} player={player} disabled={!tadou} compact={compact} />
            <button
              disabled={!tadou}
              tabIndex={-1}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                s.startJump();
              }}
              onPointerUp={() => s.endJump()}
              onPointerCancel={() => s.endJump()}
              onContextMenu={(e) => e.preventDefault()}
              title="Jump: tap for a hop, hold to go higher (J)"
              className={`flex select-none flex-col items-center justify-center rounded-lg border text-xs font-semibold disabled:opacity-40 ${compact ? "h-10" : "h-12 touch:h-14"} ${
                hud.isAirborne ? "border-cyan-300/80 bg-cyan-500/35 text-cyan-50" : "border-white/15 bg-[#0c0d14]/85 text-slate-100"
              }`}
            >
              ジャンプ
              {!compact && <span className="text-[9px] font-normal text-slate-400">hold to go higher</span>}
            </button>
            <HandPad side="right" active={hud.rightHandActive} up={hud.rightHandUp} player={player} disabled={!tadou} compact={compact} />
          </div>
        </div>
      )}
    </>
  );
}

/** 左手 / 右手: press to push the arm forward, keep pressing and swipe up for straight up (the site's pads). */
function HandPad({ side, active, up, player, disabled, compact }: {
  side: "left" | "right"; active: boolean; up: number; player: LivePlayer; disabled: boolean; compact: boolean;
}) {
  const start = useRef<{ id: number; y: number } | null>(null);
  const move = (e: ReactPointerEvent) => {
    const st = start.current;
    if (!st || e.pointerId !== st.id) return;
    player.state.setHand(side, true, Math.min(1, Math.max(0, (st.y - e.clientY) / SWIPE_PX)));
  };
  const end = (e: ReactPointerEvent) => {
    if (start.current?.id !== e.pointerId) return;
    start.current = null;
    player.state.setHand(side, false);
  };
  const straight = active && up > 0.45;
  return (
    <button
      disabled={disabled}
      tabIndex={-1}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { id: e.pointerId, y: e.clientY };
        player.state.setHand(side, true, 0);
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onContextMenu={(e) => e.preventDefault()}
      title={`${side === "left" ? "Left" : "Right"} hand: press to thrust it forward, keep pressing and swipe up for straight up (${side === "left" ? "Q" : "E"}, Shift+${side === "left" ? "Q" : "E"} for straight up)`}
      className={`flex touch-none select-none flex-col items-center justify-center rounded-lg border text-xs font-semibold disabled:opacity-40 ${compact ? "h-10" : "h-12 touch:h-14"} ${
        straight ? "border-emerald-300/80 bg-emerald-500/35 text-emerald-50"
          : active ? "border-sky-300/80 bg-sky-500/35 text-sky-50" : "border-white/15 bg-[#0c0d14]/85 text-slate-100"
      }`}
    >
      <span className="flex items-center gap-1">
        <Hand size={13} className={side === "left" ? "-scale-x-100" : ""} />
        {side === "left" ? "左手" : "右手"}
      </span>
      {!compact && <span className="text-[9px] font-normal text-slate-400">{straight ? "真上 straight up" : active ? "↑ swipe up" : "前へ / 上"}</span>}
    </button>
  );
}

/** A panel's title row, with its close button at the top right. */
function PanelHeader({ title, onClose }: { title: ReactNode; onClose: () => void }) {
  return (
    <div className="-mr-1 -mt-1 flex items-center justify-between gap-2">
      <span className="font-semibold">{title}</span>
      <button
        tabIndex={-1}
        onPointerDown={noFocus}
        onClick={onClose}
        title="Close"
        aria-label="Close"
        className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white touch:p-1.5"
      >
        <X size={14} />
      </button>
    </div>
  );
}

function SettingsPanel({ hud, player, members, saved, save, onClose }: {
  hud: PlayerHudState; player: LivePlayer; members: { name: string; color: string }[];
  saved: Partial<Saved>; save: (s: Partial<Saved>) => void; onClose: () => void;
}) {
  const s = player.state;
  const setBpm = (bpm: number) => {
    s.setBpm(bpm);
    save({ bpm: s.bpm });
  };
  const setColor = (hex: number) => {
    player.setPenlightColor(hex);
    save({ penlight: hex });
  };
  const swatch = (hex: number, title: string) => (
    <button
      key={`${title}-${hex}`}
      onClick={() => setColor(hex)}
      title={title}
      aria-label={`Penlight colour: ${title}`}
      className={`h-6 w-6 rounded-full ring-offset-2 ring-offset-[#0c0d14] ${hud.penlightHex === hex ? "ring-2 ring-white" : "ring-1 ring-white/25"}`}
      style={{ background: hexCss(hex) }}
    />
  );
  return (
    <div
      className="pointer-events-auto max-h-[50vh] space-y-3 overflow-y-auto rounded-xl border border-white/15 bg-[#0c0d14]/95 p-3 text-xs text-slate-200 shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <PanelHeader title={<>Player settings <span className="font-normal text-slate-400">(ライブ設定)</span></>} onClose={onClose} />
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="font-semibold">BPM <span className="font-normal text-slate-400">(clap and swing speed)</span></span>
          <span className="font-mono text-sm text-pink-300">{hud.bpm}</span>
        </div>
        <input
          type="range"
          min={BPM_MIN}
          max={BPM_MAX}
          step={2}
          value={hud.bpm}
          onChange={(e) => setBpm(Number(e.target.value))}
          className="w-full accent-pink-400"
        />
        <div className="mt-1 flex flex-wrap gap-1">
          {BPM_PRESETS.map((b) => (
            <button
              key={b}
              onClick={() => setBpm(b)}
              className={`rounded px-2 py-0.5 ${hud.bpm === b ? "bg-pink-500/80 text-white" : "bg-white/10 hover:bg-white/20"}`}
            >
              {b}
            </button>
          ))}
          <button
            onPointerDown={() => {
              s.tap(performance.now() / 1000);
              save({ bpm: s.bpm });
            }}
            title="Tap along with the song: the BPM from your taps, on the beat from the last one"
            className="ml-auto rounded bg-pink-500/25 px-2.5 py-0.5 font-semibold text-pink-100 hover:bg-pink-500/40 active:bg-pink-500/60"
          >
            Tap
          </button>
        </div>
      </div>
      <div>
        <div className="mb-1.5 font-semibold">Penlight colour <span className="font-normal text-slate-400">(自分のサイリウム色)</span></div>
        <div className="flex flex-wrap gap-2">{PENLIGHT_COLORS.map((c) => swatch(c.hex, `${c.en} (${c.label})`))}</div>
        {members.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {members.map((m) => swatch(parseInt(m.color.slice(1), 16), m.name))}
          </div>
        )}
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!!saved.sfx}
          onChange={(e) => {
            player.sfx.enabled = e.target.checked;
            save({ sfx: e.target.checked });
          }}
          className="accent-pink-400"
        />
        Sound effects (jumps, landing, rolling)
      </label>
    </div>
  );
}

function HelpPanel({ onClose }: { onClose: () => void }) {
  const row = (what: string, how: string) => (
    <div className="flex gap-2" key={what}>
      <span className="w-20 shrink-0 text-slate-400">{what}</span>
      <span>{how}</span>
    </div>
  );
  return (
    <div className="pointer-events-auto space-y-1 rounded-xl border border-white/15 bg-[#0c0d14]/95 p-3 text-[11px] leading-snug text-slate-200 shadow-xl">
      <PanelHeader title="How to play (操作方法)" onClose={onClose} />
      {row("View", "drag the stage (↑ ↓ look up and down in a player view); V cycles 1st, 3rd, wide, side, stage")}
      {row("Jump", "J: tap for a hop, hold to go higher")}
      {row("Hands", "Q / E push an arm forward, with Shift straight up (on touch: press a pad, swipe up)")}
      {row("Actions", "C clap (tap once, hold to keep clapping) · H high clap · A ai-ai · B both hands up · P penlight · U UO, then spin, then off · X roll · T tobipo (J mid-air to keep going) · K 光害")}
      {row("Playback", "Space, ← → and R stay play/pause, seek and record; O turns the player off")}
      <div className="pt-1 text-slate-400">
        Ported from{" "}
        <a href="https://x.com/sofran_YR15/status/2130621981020295626" target="_blank" rel="noreferrer" className="text-amber-300 hover:underline">
          Idol Live House Simulator by @sofran_YR15
        </a>
        .
      </div>
    </div>
  );
}
