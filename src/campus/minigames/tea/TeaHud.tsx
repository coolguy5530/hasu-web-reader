import { useSyncExternalStore } from "react";
import { faceIconUrl } from "../../npcs";
import { Bar, C, HudText, Pill, RingGauge, u } from "../hud/hudKit";
import { CAP, GOOD_WITHIN, PERFECT_WITHIN } from "../teaRules";
import type { TeaParty } from "./teaParty";

/** The tea's colour in its cup gauge. */
const TEA = "rgb(200 122 58 / 0.92)";
const BAR_HEIGHT = 450;

/**
 * Tea's own HUD parts (a port of the Unity walk's TeaHud.cs), under MinigameHud's: the order top middle on the plum pill
 * (her face, her name in Japanese and English, the cup and how much, her patience as the game's ring, blue turning to
 * the orange voltage ring as it runs low), and the cup right as the rhythm HUD's bar stood up: the tea rising in its own
 * colour over the order's band (within 20 ml in the score gradient, within 50 ml dimmed), the ml under it while the
 * readout's on. On a narrow screen the order goes under the score block (`--hud-top`).
 */
export default function TeaHud({ party }: { party: TeaParty }) {
  const v = useSyncExternalStore(party.view.subscribe, party.view.get);
  if (!v) return null;
  return (
    <>
      <div style={{ position: "absolute", left: 0, right: 0, top: `calc(max(${u(21)}, env(safe-area-inset-top)) + var(--hud-top))`, display: "flex", justifyContent: "center" }}>
        <Pill fill="rgb(77 49 63 / 0.78)" height={135} style={{ width: u(600), maxWidth: "calc(100% - 24px)", borderRadius: u(39), paddingLeft: u(21), paddingRight: u(24) }}>
          <img src={faceIconUrl(v.cid)} alt="" draggable={false}
            style={{ width: u(105), height: u(105), flexShrink: 0, objectFit: "contain" }} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
          <div style={{ flexGrow: 1, minWidth: 0, marginLeft: u(21), display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", alignItems: "flex-end", gap: u(18) }}>
              {v.nameJa && <HudText text={v.nameJa} size={39} outline={C.shadow} />}
              <HudText text={v.nameEn} size={30} outline={C.shadow} style={{ marginBottom: u(3) }} />
            </div>
            <HudText text={v.numbers ? `${v.tier} cup · ${v.target} ml` : `${v.tier} cup`} size={27} outline={C.shadow} ink="#ffd6ea" style={{ marginTop: u(9) }} />
          </div>
          <RingGauge size={84} fraction={v.patience} ring={v.patience > 0.3 ? "ui_sc2_ingame_gage_ap" : "ui_sc2_ingame_gage_voltage"} />
        </Pill>
      </div>
      <div style={{ position: "absolute", right: `max(${u(72)}, env(safe-area-inset-right))`, top: `calc(${u(300)} + var(--hud-top) * 0.5)`, display: "flex", flexDirection: "column", alignItems: "center" }}>
        <Bar width={39} height={BAR_HEIGHT} zoneCentre={v.target / CAP} zoneWidth={(2 * PERFECT_WITHIN) / CAP} bandCentre={v.target / CAP}
          bandWidth={(2 * GOOD_WITHIN) / CAP} fill={Math.min(v.volume, CAP) / CAP} fadeAbove={v.fade ? 0.5 : -1} fillColour={TEA} />
        {v.numbers && <HudText text={`${Math.round(v.volume)} ml`} size={27} outline={C.shadow} style={{ marginTop: u(15) }} />}
      </div>
    </>
  );
}
