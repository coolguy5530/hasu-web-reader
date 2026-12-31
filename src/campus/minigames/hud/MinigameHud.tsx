import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isTouch } from "../../../live/touch";
import type { MinigameKeys } from "../frameParts";
import { C, Digits, HudText, KeyCap, Pill, Prompt, RANK_COLOURS, Sprite, SpritesProvider, u, useHudSprites, useSprites } from "./hudKit";
import { FLASH_TIME, number, type HudState, type HudStore } from "./hudStore";

/**
 * What every minigame's HUD has (a port of the Unity walk's MinigameHud.cs), in the game's rhythm-game look (hudKit.tsx):
 * the score top left in the game's digits with the combo beside it and a line under it, a pill top right (the clock)
 * with [Esc] Leave under it, the game's judgement word in the middle with its points and a cause, a callout in the
 * game's speech bubble, the prompt at the foot (key caps first, each a tap), a one-time tip over it, and the round's
 * result card after the game's result screen (RESULT in its letters, the rank on its hexagon, a light panel, rows, two
 * buttons). Each game adds its own parts as children (`play`) and the store's state drives the rest.
 *
 * Its scale: the Unity HUD's 1920 × 1080 reference scaled to fit (Unity's ScaleWithScreenSize, Expand), but never under
 * 0.44, where its smallest words (27) are 12 CSS px: a phone's portrait screen is 0.2 by Unity's rule. On a narrow screen
 * (under 1300 reference px across) the result card fits the width and a game's top-middle parts, the judgement and the
 * callout go down by `--hud-top`; under 2100 (16:9 and narrower) the combo goes under the score. On a touch screen
 * (no keys) the prompts' keys are buttons with their words, at least 44 px, and the result's buttons have no caps.
 * `--hud-top` is how far down a game's own top-middle parts go (Tea's order): under the score block where it's narrow.
 */

const MIN_SCALE = 0.44;

export function useHudScale(host: React.RefObject<HTMLElement | null>): { scale: number; narrow: boolean; stack: boolean; short: boolean } {
  const [s, setS] = useState({ scale: 0.6, narrow: false, stack: true, short: false });
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      const scale = Math.max(MIN_SCALE, Math.min(w / 1920, h / 1080));
      // (the combo beside the score reaches a game's top-middle part, Tea's order, on a 16:9 screen: under it there)
      // (and a phone held sideways is too short for the result card's full height: its compact spacing)
      setS({ scale, narrow: w / scale < 1300, stack: w / scale < 2100, short: h / scale < 1000 });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [host]);
  return s;
}

export interface MinigameHudProps {
  store: HudStore;
  /** The game's keys: the prompt's and the result's key caps press them. */
  keys: MinigameKeys | null;
  /** [Esc] Leave and the result's Back. */
  onBack: () => void;
  /** The result's Again. */
  onAgain: () => void;
  /** The game's own parts, drawn while it plays (not over the result). */
  children?: ReactNode;
  /** A game's own part in the clock's place, top right (the boxes' lives), drawn while it plays. */
  corner?: ReactNode;
}

export default function MinigameHud(props: MinigameHudProps) {
  const sprites = useHudSprites();
  const host = useRef<HTMLDivElement>(null);
  const { scale, narrow, stack, short } = useHudScale(host);
  const s = useSyncExternalStore(props.store.subscribe, props.store.get);
  const touch = isTouch();
  return (
    <SpritesProvider value={sprites}>
      <div ref={host} className="pointer-events-none absolute inset-0 select-none overflow-hidden"
        style={{
          ["--u" as string]: String(scale), ["--hud-tap" as string]: touch ? "44px" : "0px",
          // (how far down a game's own top-middle parts go: under the score block where it's narrow and stacks)
          ["--hud-top" as string]: narrow ? `calc(${scale} * 260px)` : "0px",
        } as React.CSSProperties}>
        <style>{"@keyframes hud-pulse{from{transform:scale(1)}to{transform:scale(1.14)}}@keyframes hud-pop{0%{transform:scale(1.3)}7.5%{transform:scale(1)}81%{opacity:1}100%{opacity:0}}"}</style>
        {s.result ? <Result s={s} narrow={narrow} short={short} touch={touch} {...props} /> : <Play s={s} narrow={stack} touch={touch} {...props} />}
      </div>
    </SpritesProvider>
  );
}

function Play({ s, narrow, touch, keys, onBack, children, corner }: { s: HudState; narrow: boolean; touch: boolean } & MinigameHudProps) {
  const sprites = useSprites();
  const top = `max(${u(33)}, env(safe-area-inset-top))`, side = `max(${u(36)}, env(safe-area-inset-left))`;
  const comboShown = "value" in s.score && s.score.combo >= 2;
  const combo = comboShown && "value" in s.score && (
    <div style={{ display: "flex", alignItems: "flex-end", marginLeft: narrow ? 0 : u(30), marginTop: narrow ? u(9) : 0 }}>
      <Digits kind="combo" value={String(s.score.combo)} height={66} />
      <div style={{ marginLeft: u(9), marginBottom: u(6) }}>
        {sprites.ui_sc2_ingame_combo ? <Sprite name="ui_sc2_ingame_combo" height={33} /> : <HudText text="COMBO" size={27} outline={C.teal} heavy />}
      </div>
    </div>
  );
  return (
    <>
      {children}
      {/* the score, top left: SCORE in pink and the game's score digits on the plum pill, the combo beside it (under it,
          narrow), and the line under them */}
      <div style={{ position: "absolute", left: side, top, display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <Pill height={87} style={{ minWidth: u(narrow ? 380 : 495), paddingLeft: u(33) }}>
            <HudText text={"label" in s.score ? s.score.label : "SCORE"} size={27} outline={C.pink} />
            <div style={{ marginLeft: u(30) }}>
              {"value" in s.score ? <Digits kind="score" value={number(s.score.value)} height={45} /> : <HudText text={s.score.text} size={42} outline={C.pink} />}
            </div>
          </Pill>
          {!narrow && combo}
        </div>
        {narrow && combo}
        {s.counter && <HudText text={s.counter} size={27} outline={C.shadow} style={{ marginLeft: u(30), marginTop: u(12) }} />}
      </div>
      {/* the clock, top right (the cool-time pill's icon), and the way out under it */}
      <div style={{ position: "absolute", right: `max(${u(36)}, env(safe-area-inset-right))`, top, display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
        {corner}
        {s.clock && (
          <Pill fill="rgb(0 0 0 / 0.3)" ring={C.cyan} height={75} style={{ paddingLeft: u(24), paddingRight: u(30) }}>
            {s.clock.icon && <Sprite name="ui_sc2_ingame_cooltime_icon" height={39} style={{ marginRight: u(15) }} />}
            <HudText text={s.clock.text} size={36} outline={C.blue} />
          </Pill>
        )}
        <div style={{ marginTop: u(15), marginRight: u(12) }}>
          <Prompt parts={[{ key: "Esc" }, { words: "Leave" }]} size={27} tap={{ Esc: onBack }} touch={touch} />
        </div>
      </div>
      {/* the judgement, the middle: the game's word (or ours in its style), the points, the cause */}
      {s.flash && (
        <div key={s.flash.n} style={{ position: "absolute", left: 0, right: 0, top: `calc(${u(270)} + var(--hud-top))`, display: "flex", flexDirection: "column", alignItems: "center", animation: `hud-pop ${FLASH_TIME}s linear forwards` }}>
          {s.flash.hantei && sprites[`ui_sc2_ingame_hantei_${s.flash.hantei}`]
            ? <Sprite name={`ui_sc2_ingame_hantei_${s.flash.hantei}`} height={117} />
            : <HudText text={s.flash.word} size={90} outline={s.flash.outline ?? C.pink} heavy />}
          {s.flash.points > 0 && <HudText text={`+${number(s.flash.points)}`} size={60} outline={C.pink} />}
          {s.flash.cause && <HudText text={s.flash.cause} size={33} outline={C.shadow} style={{ marginTop: u(6) }} />}
        </div>
      )}
      {/* a callout: the game's speech bubble with the word on it (a blue pill without it) */}
      {s.callout && (
        <div style={{ position: "absolute", left: 0, right: 0, top: `calc(${u(210)} + var(--hud-top))`, display: "flex", justifyContent: "center" }}>
          {sprites.bubble
            ? <Sprite name="bubble" height={120}><HudText text={s.callout.word} size={66} outline={C.blue} heavy style={{ marginBottom: u(12) }} /></Sprite>
            : <div style={{ height: u(120), minWidth: u(343), borderRadius: u(50), background: C.blue, display: "flex", alignItems: "center", justifyContent: "center" }}><HudText text={s.callout.word} size={66} outline={C.blue} heavy /></div>}
        </div>
      )}
      {/* the tip, then the prompt, at the foot: words on the scene with their outline, as the game's own in-play words are */}
      {s.tip && (
        <div style={{ position: "absolute", left: 0, right: 0, bottom: `calc(${u(120)} + var(--hud-tap) * 0.5 + env(safe-area-inset-bottom))`, display: "flex", justifyContent: "center" }}>
          <HudText text={s.tip.text} size={27} outline={C.shadow} />
        </div>
      )}
      {s.hint && (
        <div style={{ position: "absolute", left: 0, right: 0, bottom: `max(${u(48)}, env(safe-area-inset-bottom))`, display: "flex", justifyContent: "center" }}>
          <Prompt parts={s.hint} size={33} keys={keys} touch={touch} />
        </div>
      )}
    </>
  );
}

function Result({ s, narrow, short, touch, onAgain, onBack }: { s: HudState; narrow: boolean; short: boolean; touch: boolean } & MinigameHudProps) {
  const sprites = useSprites();
  const r = s.result!;
  const rankColour = r.grade ? (RANK_COLOURS[r.grade] ?? RANK_COLOURS.C) : "";
  // (S's colour runs violet to cyan in the game: its cyan end as the letter's edge)
  const rankEdge = r.grade === "S" ? "#60e4de" : `color-mix(in srgb, ${rankColour} 75%, black)`;
  const letters = "RESULT".split("");
  return (
    <div className="absolute inset-0 flex flex-col items-center" style={{ background: "rgb(0 0 0 / 0.43)", paddingTop: u(short ? 24 : narrow ? 60 : 96), gap: u(short ? 14 : narrow ? 30 : 45) }}>
      {/* RESULT in the game's letters */}
      <div style={{ display: "flex" }}>
        {letters.every((ch) => sprites[`Fx_ResultGradeLiveClear_${ch}`])
          ? letters.map((ch, i) => <Sprite key={i} name={`Fx_ResultGradeLiveClear_${ch}`} height={short ? 72 : 105} style={{ margin: `0 ${u(-4)}` }} />)
          : <HudText text="RESULT" size={96} outline={C.pink} heavy />}
      </div>
      <div style={{
        width: u(930), maxWidth: "calc(100% - 24px)", boxSizing: "border-box", display: "flex", flexDirection: narrow ? "column" : "row",
        alignItems: narrow ? "center" : "flex-start", padding: short ? `${u(24)} ${u(48)} ${u(18)} ${u(42)}` : `${u(54)} ${u(60)} ${u(42)} ${u(54)}`, background: C.panelLight,
        borderRadius: u(15), borderTop: `${u(12)} solid ${C.pink}`,
      }}>
        {r.grade && (
          <div style={{ marginRight: narrow ? 0 : u(54), marginBottom: narrow ? u(24) : 0 }}>
            {sprites.ui_sc2_button_rank
              ? <Sprite name="ui_sc2_button_rank" height={225} tint={rankColour}><HudText text={r.grade} size={138} outline={rankEdge} heavy /></Sprite>
              : <div style={{ width: u(200), height: u(225), background: rankColour, clipPath: "polygon(50% 0, 100% 25%, 100% 75%, 50% 100%, 0 75%, 0 25%)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <HudText text={r.grade} size={138} outline={rankEdge} heavy />
                </div>}
          </div>
        )}
        <div style={{ flexGrow: 1, alignSelf: "stretch" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <Pill fill={C.pink} ring={C.pink} height={51} style={{ minWidth: u(180), justifyContent: "center" }}>
              <HudText text={r.label} size={30} />
            </Pill>
            <HudText text={r.score} size={69} ink={C.grey} style={{ marginLeft: u(30) }} />
          </div>
          <div style={{ marginTop: u(short ? 8 : 21), marginBottom: u(short ? 4 : 12), minHeight: u(40) }}>
            <HudText text={r.note} size={33} heavy ink={r.noteColour} />
          </div>
          {r.rows.map((row, i) => {
            const sprite = "hantei" in row ? `ui_sc2_ingame_hantei_${row.hantei}` : null;
            return (
              <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: u(short ? 54 : 72), borderBottom: `${u(1.5)} solid ${C.rule}` }}>
                {sprite && sprites[sprite] ? <Sprite name={sprite} height={48} /> : <HudText text={"label" in row ? row.label : row.hantei.toUpperCase()} size={33} heavy ink={C.lilac} />}
                <HudText text={row.value} size={45} ink={C.grey} />
              </div>
            );
          })}
        </div>
      </div>
      {/* [Space] Again and [Esc] Back: white pills, each one tap */}
      <div style={{ display: "flex", gap: u(44), marginTop: "auto", marginBottom: `max(${u(short ? 24 : 96)}, calc(env(safe-area-inset-bottom) + 12px))` }}>
        {([["Space", "Again", onAgain], ["Esc", "Back", onBack]] as const).map(([k, word, act]) => (
          <button key={k} type="button" className="pointer-events-auto" onPointerDown={(e) => e.stopPropagation()} onClick={act}
            style={{ display: "flex", alignItems: "center", minWidth: u(300), minHeight: "max(var(--hud-tap), 0px)", height: u(90), padding: `0 ${u(36)} 0 ${u(27)}`, background: "#fff", border: `${u(3)} solid ${C.rule}`, borderRadius: u(45) }}>
            {!touch && <KeyCap k={k} height={48} />}
            <HudText text={word} size={33} ink={C.grey} style={{ marginLeft: touch ? "auto" : u(18), marginRight: touch ? "auto" : 0 }} />
          </button>
        ))}
      </div>
    </div>
  );
}
