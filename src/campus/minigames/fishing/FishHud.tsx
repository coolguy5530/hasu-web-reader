import { useSyncExternalStore } from "react";
import { Bar, C, HudText, RingGauge, u } from "../hud/hudKit";
import type { FishParty } from "./fishParty";

const BAR_HEIGHT = 450;

/**
 * Fishing's own HUD parts (a port of the Unity walk's FishHud.cs), under MinigameHud's: in the fight, the line right as
 * the rhythm HUD's bar (its safe zone in the score gradient, the line's tension the white marker, the orange cap where
 * it snaps) and beside it the catch and the escape as the game's two rings (the blue AP ring, the orange voltage one).
 * The bite is MinigameHud's callout in the speech bubble.
 */
export default function FishHud({ party }: { party: FishParty }) {
  const v = useSyncExternalStore(party.view.subscribe, party.view.get);
  if (!v?.fighting) return null;
  const caption = (s: string) => <HudText text={s} size={24} outline={C.shadow} style={{ marginTop: u(12) }} />;
  return (
    <div style={{ position: "absolute", right: `max(${u(54)}, env(safe-area-inset-right))`, top: `calc(${u(255)} + var(--hud-top) * 0.5)`, display: "flex", alignItems: "flex-start" }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: u(60), marginRight: u(42) }}>
        <RingGauge size={96} fraction={v.progress} ring="ui_sc2_ingame_gage_ap" />
        {caption("Catch")}
        <div style={{ marginTop: u(39) }}>
          <RingGauge size={96} fraction={v.escape} ring="ui_sc2_ingame_gage_voltage" />
        </div>
        {caption("Escape")}
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
        <Bar width={39} height={BAR_HEIGHT} zoneCentre={v.safeCentre} zoneWidth={v.safeWidth} marker={v.tension} cap={C.orange} />
        {caption("Line")}
      </div>
    </div>
  );
}
