/**
 * The stage lists in the game's own pictures (docs/school-idol-stage.md, "The page"): Quest Live's areas as the area select's seasonal
 * tickets and each area as its map with the stages on it (QuestSelectPanel / AreaMapPanel / AreaMapQuestIcon; scripts/export_stage_maps.py),
 * Daily Live's cells, Grade Live's season tickets, the Live Grand Prix's logos, Learning Live's jackets.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { assetUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import type { StageGroup, StageRef } from "../library";
import { menuPicture } from "./ModeMenu";

const pad4 = (n: number) => String(n).padStart(4, "0");
/** a Quest Live area's season, its pictures' set: StandardQuestAreas.ImageType, the same as its id's season digits for all 60 (2026-12-28) */
export const seasonOf = (areaId: number) => Number(String(areaId).slice(3, 5));
const stars = (s: StageRef, love: bigint) => s.scores.filter((x) => love >= BigInt(x)).length;

/** The area select's ticket for an area (image_quest_live_area_button_normal/select_<season>): its number in the ticket's circle, the
 *  stars reached of all its stages under the route */
export function AreaTicket({ group, chosen, got, of, onClick }: { group: StageGroup; chosen: boolean; got: number; of: number; onClick: () => void }) {
  const season = seasonOf(group.id);
  return (
    <button type="button" onClick={onClick} aria-current={chosen || undefined} aria-label={`Area ${group.id % 100}, ${got} of ${of} stars`}
      className={`relative block aspect-[585/230] w-full select-none rounded-xl transition-transform active:scale-[0.98] ${FOCUS}`}>
      <img src={menuPicture(`image_quest_live_area_button_${chosen ? "select" : "normal"}_${pad4(season)}`)} alt="" className="absolute inset-0 h-full w-full" draggable={false} loading="lazy" />
      <span aria-hidden className="absolute flex items-center justify-center font-extrabold leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,.35)]"
        style={{ left: "71%", top: "33%", width: "14%", height: "30%", fontSize: "min(7vw, 2rem)" }}>{group.id % 100}</span>
      <span aria-hidden className="absolute right-[12%] top-[7%] flex items-center gap-0.5 text-[11px] font-bold tabular-nums text-[#4a4a4a]">
        <img src={menuPicture("ui_stageselect_star_on")} alt="" className="h-3 w-3" />{got}/{of}
      </span>
    </button>
  );
}
export const areaStars = (g: StageGroup, best: (id: number) => bigint) => g.stages.reduce((n, s) => n + stars(s, best(s.id)), 0);

type Maps = Record<string, { image: number; stages: [number, number][] }>;
let maps: Promise<Maps> | null = null;
const loadMaps = () => {
  maps ??= fetch(assetUrl("/assets/live/idol-stage/map/maps.json")).then((r) => {
    if (!r.ok) throw new Error(`no area maps: ${r.status}`);
    return r.json() as Promise<Maps>;
  });
  maps.catch(() => (maps = null));
  return maps;
};
/** the map's design size (export_stage_maps.py SIZE): stage positions are from its middle, y up */
const [MW, MH] = [1080, 3840];

/**
 * An area as the game showed it: its map, each stage's heart (image_quest_live_stage_icon_on_<season>, 104 × 80 at its position) with its
 * level, its stars earned and its name under it (AreaMapQuestIcon's layout), and the pin 90 above the stage to play next
 * (QuestSelectPanel.SetMapPin). Scrolled to the pin as it opens. `fallback` shows if the map's data can't be had.
 */
export function AreaMap({ group, best, onStage, fallback }: { group: StageGroup; best: (id: number) => bigint; onStage: (id: number) => void; fallback: React.ReactNode }) {
  const [data, setData] = useState<Maps | "failed" | null>(null);
  useEffect(() => void loadMaps().then(setData, () => setData("failed")), []);
  const season = seasonOf(group.id);
  const at = data && data !== "failed" ? data[group.id]?.stages : undefined;
  const next = useMemo(() => group.stages.findIndex((s) => stars(s, best(s.id)) === 0), [group, best]);
  const pin = useRef<HTMLSpanElement>(null);
  useEffect(() => pin.current?.scrollIntoView({ block: "center" }), [at, group.id]);
  if (data === "failed" || (data && !at)) return <>{fallback}</>;
  const pos = (x: number, y: number) => ({ left: `${((MW / 2 + x) / MW) * 100}%`, top: `${((MH / 2 - y) / MH) * 100}%` });
  const u = (v: number) => `${(v / MW) * 100}cqw`;
  return (
    <div className="relative mx-auto aspect-[810/2880] w-full max-w-[540px] overflow-hidden rounded-lg bg-[#9ccf8a] [container-type:inline-size]">
      <img src={assetUrl(`/assets/live/idol-stage/map/${group.id}.webp`)} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
      {at && group.stages.map((s, i) => {
        if (!at[i]) return null;
        const n = stars(s, best(s.id));
        return (
          <button key={s.id} type="button" onClick={() => onStage(s.id)} aria-label={`Stage ${s.name}, level ${s.level ?? ""}, ${n} of ${s.scores.length} stars`}
            className={`absolute -translate-x-1/2 -translate-y-1/2 select-none rounded-full transition-transform active:scale-95 ${FOCUS}`}
            style={{ ...pos(at[i][0], at[i][1]), width: u(104), height: u(80) }}>
            <img src={menuPicture(`image_quest_live_stage_icon_on_${pad4(season)}`)} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
            <span aria-hidden className="absolute inset-x-0 text-center font-black leading-none text-white [text-shadow:0_1px_0_rgba(0,60,120,.6),0_0_2px_rgba(0,60,120,.6)]"
              style={{ top: `calc(50% - ${u(10)} - ${u(13)})`, fontSize: u(30) }}>{levelOf(s)}</span>
            {n > 0 && (
              <span aria-hidden className="absolute left-1/2 flex -translate-x-1/2" style={{ top: `calc(50% + ${u(32)} - ${u(14)})`, height: u(28) }}>
                {Array.from({ length: n }, (_, k) => <img key={k} src={menuPicture("ui_stageselect_star_on")} alt="" style={{ width: u(28), height: u(28) }} />)}
              </span>
            )}
            <span aria-hidden className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-extrabold leading-none text-white [text-shadow:0_0_3px_#2b2b2b,0_1px_2px_#2b2b2b]"
              style={{ top: `calc(50% + ${u(83)} - ${u(16)})`, fontSize: u(30) }}>{s.name}</span>
            {i === next && (
              <span ref={pin} aria-hidden className="absolute left-1/2 -translate-x-1/2"
                style={{ width: u(86), height: u(112), top: `calc(50% - ${u(90)} - ${u(56)})` }}>
                <img src={menuPicture(`image_quest_live_stage_select_${pad4(season)}`)} alt="" className="h-full w-full" draggable={false} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
/** a Quest Live stage's QuestLevel (StandardQuestStages; the library keeps a Grand Prix stage's as `level`, a standard one's not yet) */
const levelOf = (s: StageRef) => s.level ?? "";

/** Daily Live's cell for a quest (image_daily_quest_area_select_<id>_1): its name and rewards are in the picture */
export function DailyCard({ group, chosen, onClick }: { group: StageGroup; chosen: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-current={chosen || undefined} aria-label={group.name}
      className={`relative block aspect-[844/222] w-full select-none rounded-lg transition-transform active:scale-[0.98] ${chosen ? "outline outline-2 outline-offset-2 outline-action" : ""} ${FOCUS}`}>
      <img src={menuPicture(`image_daily_quest_area_select_${group.id}_1`)} alt="" className="h-full w-full" draggable={false} loading="lazy" />
    </button>
  );
}

/** Grade Live's ticket for a season (image_grade_live_area_<season 1–4>) */
export const GradeTicket = ({ season }: { season: number }) => (
  <img src={menuPicture(`image_grade_live_area_${season}`)} alt="" className="block aspect-[585/228] w-full max-w-[20rem] select-none" draggable={false} loading="lazy" />
);
