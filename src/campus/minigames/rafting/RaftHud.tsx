import { useSyncExternalStore } from "react";
import { Bar, C, HudText, u } from "../hud/hudKit";
import { STAMINA, TILT, type RaftParty } from "./raftParty";

const BAR_HEIGHT = 330;

/**
 * Rafting's own HUD parts (a port of the Unity walk's RaftHud.cs), under MinigameHud's (which has the time in the score's
 * place, TIME 1:03.2, and the way left to the far shore in the clock's): right, the rhythm HUD's bars for her stamina
 * (the cyan gradient; Tired under it, outlined in orange, below 20%), the raft's tilt (orange: it capsizes at the top)
 * and the branch's wear.
 */
export default function RaftHud({ party }: { party: RaftParty }) {
  const v = useSyncExternalStore(party.view.subscribe, party.view.get);
  if (!v) return null;
  const column = (bar: React.ReactNode, label: string, outline: string = C.shadow) => (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: u(105) }}>
      {bar}
      <HudText text={label} size={24} outline={outline} style={{ marginTop: u(12) }} />
    </div>
  );
  return (
    <div style={{ position: "absolute", right: `max(${u(48)}, env(safe-area-inset-right))`, top: `calc(${u(270)} + var(--hud-top) * 0.5)`, display: "flex" }}>
      {column(<Bar width={39} height={BAR_HEIGHT} fill={v.stamina} fillFrom={STAMINA.from} fillTo={STAMINA.to} />, v.tired ? "Tired" : "Stamina", v.tired ? C.orange : C.shadow)}
      {column(<Bar width={39} height={BAR_HEIGHT} fill={v.tilt} fillFrom={TILT.from} fillTo={TILT.to} cap={C.orange} />, "Tilt")}
      {column(<Bar width={39} height={BAR_HEIGHT} fill={v.branch} />, "Branch")}
    </div>
  );
}
