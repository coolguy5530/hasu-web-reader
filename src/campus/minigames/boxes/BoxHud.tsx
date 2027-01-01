import { useSyncExternalStore } from "react";
import { Bar, C, HudText, Pill, u } from "../hud/hudKit";
import { LIVES } from "../boxRules";
import type { BoxParty } from "./boxParty";

const BAR_HEIGHT = 330;

/**
 * The boxes' own HUD parts (a port of the Unity walk's BoxHud.cs), under MinigameHud's: the box in hand top middle on
 * the plum pill (single or double, and the stack it goes on, as the screen has it), and each stack's wobble right as the
 * rhythm HUD's bars, the orange cap at the top where it topples (left to right as the stacks stand on the screen). The
 * lives are BoxLives, in the clock's place. On a narrow screen the pill goes under the score block (`--hud-top`).
 */
export default function BoxHud({ party }: { party: BoxParty }) {
  const v = useSyncExternalStore(party.view.subscribe, party.view.get);
  if (!v) return null;
  return (
    <>
      <div style={{ position: "absolute", left: 0, right: 0, top: `calc(max(${u(21)}, env(safe-area-inset-top)) + var(--hud-top))`, display: "flex", justifyContent: "center" }}>
        <Pill height={96} style={{ paddingLeft: u(42), paddingRight: u(42), maxWidth: "calc(100% - 24px)" }}>
          <HudText text={v.doubled ? "Double box" : "Single box"} size={36} outline={C.shadow} />
          <HudText text={`${v.side} stack`} size={27} outline={C.shadow} ink="#ffd6ea" style={{ marginLeft: u(24) }} />
        </Pill>
      </div>
      <div style={{ position: "absolute", right: `max(${u(60)}, env(safe-area-inset-right))`, top: `calc(${u(300)} + var(--hud-top) * 0.5)`, display: "flex", flexDirection: "column", alignItems: "center" }}>
        <HudText text="Wobble" size={27} outline={C.shadow} />
        <div style={{ display: "flex", marginTop: u(15) }}>
          {v.wobble.map((w, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", margin: `0 ${u(15)}` }}>
              <Bar width={39} height={BAR_HEIGHT} fill={w} cap={C.orange} />
              <HudText text={i === 0 ? "L" : "R"} size={27} outline={C.shadow} style={{ marginTop: u(12) }} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/** The lives, where the other games have their clock: LIFE and a pip each, pink while it's left. */
export function BoxLives({ party }: { party: BoxParty }) {
  const v = useSyncExternalStore(party.view.subscribe, party.view.get);
  if (!v) return null;
  return (
    <Pill fill="rgb(0 0 0 / 0.3)" ring={C.cyan} height={75} style={{ paddingLeft: u(27), paddingRight: u(27) }}>
      <HudText text="LIFE" size={27} outline={C.blue} />
      {Array.from({ length: LIVES }, (_, i) => (
        <div key={i} style={{
          width: u(27), height: u(27), marginLeft: u(i === 0 ? 18 : 9), borderRadius: "50%", boxSizing: "border-box",
          background: i < v.lives ? C.pink : C.trackIn, border: `${u(3)} solid ${i < v.lives ? "#fff" : C.trackOut}`,
        }} />
      ))}
    </Pill>
  );
}
