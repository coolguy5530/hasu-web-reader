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
import { logoUrl } from "./GrandPrixPanel";
import { Sheet } from "./parts";
import { en } from "../english";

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
export function AreaMap({ group, title, best, onStage, fallback }: {
  group: StageGroup; title: React.ReactNode; best: (id: number) => bigint; onStage: (id: number) => void; fallback: React.ReactNode;
}) {
  const [data, setData] = useState<Maps | "failed" | null>(null);
  useEffect(() => void loadMaps().then(setData, () => setData("failed")), []);
  const season = seasonOf(group.id);
  const at = data && data !== "failed" ? data[group.id]?.stages : undefined;
  const next = useMemo(() => group.stages.findIndex((s) => stars(s, best(s.id)) === 0), [group, best]);
  const pin = useRef<HTMLSpanElement>(null);
  // (braced: Chrome's scrollIntoView returns a promise now, which React would take for the effect's cleanup and call)
  useEffect(() => {
    pin.current?.scrollIntoView({ block: "center" });
  }, [at, group.id]);
  if (data === "failed" || (data && !at)) return <>{fallback}</>;
  const pos = (x: number, y: number) => ({ left: `${((MW / 2 + x) / MW) * 100}%`, top: `${((MH / 2 - y) / MH) * 100}%` });
  const u = (v: number) => `${(v / MW) * 100}cqw`;
  return (
    <div className="relative mx-auto aspect-[810/2880] w-full max-w-[540px] overflow-hidden rounded-lg bg-[#9ccf8a] [container-type:inline-size]">
      <img src={assetUrl(`/assets/live/idol-stage/map/${group.id}.webp`)} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
      {/* the area's name in the game's title tab over the map's top (SelectLiveTitlePanel's ui_sukusute_obi_title) */}
      <h2 className="absolute left-0 top-[1.2%] z-10 flex items-center whitespace-nowrap pl-[5%] pr-[11%] font-extrabold text-white"
        style={{ height: u(92), fontSize: u(42), ...TITLE, borderStyle: "solid", borderColor: "transparent", borderWidth: 0,
          borderImage: `url(${menuPicture("ui_sukusute_obi_title")}) 0 90 0 10 fill / 0 ${u(70)} 0 ${u(8)} stretch` }}>{title}</h2>
      {at && group.stages.map((s, i) => {
        if (!at[i]) return null;
        const n = stars(s, best(s.id));
        return (
          <button key={s.id} type="button" onClick={() => onStage(s.id)} aria-label={`Stage ${s.name}, level ${s.level ?? ""}, ${n} of ${s.scores.length} stars`}
            className={`absolute -translate-x-1/2 -translate-y-1/2 select-none rounded-full transition-transform active:scale-95 ${FOCUS}`}
            style={{ ...pos(at[i][0], at[i][1]), width: u(104), height: u(80) }}>
            <img src={menuPicture(`image_quest_live_stage_icon_on_${pad4(season)}`)} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
            <span aria-hidden className="absolute inset-x-0 flex justify-center" style={{ top: `calc(50% - ${u(10)} - ${u(DIGIT / 2)})`, height: u(DIGIT) }}>
              {String(levelOf(s)).split("").map((d, k) => (
                <span key={k} style={{ width: u(DIGIT), height: u(DIGIT), backgroundImage: `url(${menuPicture(`quest_live_num_stage_lv_on_${pad4(season)}`)})`,
                  backgroundSize: "1000% 100%", backgroundPosition: `${(Number(d) / 9) * 100}% 0` }} />
              ))}
            </span>
            {n > 0 && (
              <span aria-hidden className="absolute left-1/2 flex -translate-x-1/2" style={{ top: `calc(50% + ${u(32)} - ${u(14)})`, height: u(28) }}>
                {Array.from({ length: n }, (_, k) => <img key={k} src={menuPicture("ui_stageselect_star_on")} alt="" style={{ width: u(28), height: u(28) }} />)}
              </span>
            )}
            <span aria-hidden className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap leading-none text-white"
              style={{ ...POP, top: `calc(50% + ${u(83)} - ${u(18)})`, fontSize: u(34), WebkitTextStroke: `${u(7)} #563500`, filter: "drop-shadow(0 0 1px rgba(0,0,0,.5))" }}>{s.name}</span>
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
/** the title's text as TitlePanels' TextStage draws it: FOT-RODINPRO-EB SDF (Noto Sans JP 800 stands in: the game's font isn't free;
 *  docs/data-not-from-the-dump.md), white with a blue outline (_OutlineColor 0.384 0.604 0.706, width 0.186) and the same blue as an
 *  underlay a little down and right */
const TITLE: React.CSSProperties = { fontFamily: "'Noto Sans JP', sans-serif", fontWeight: 800, paintOrder: "stroke fill", WebkitTextStroke: "0.24em #629ab4", textShadow: "0.04em 0.1em 0 #629ab4" };
/** AreaMapQuestIcon's QuestName: MochiyPopPOne SDF, white with a brown outline (_OutlineColor 0.337 0.208 0, width 0.22) and a half-black
 *  underlay; the outline drawn behind the face, as an SDF outline sits */
const POP: React.CSSProperties = { fontFamily: "'Mochiy Pop P One', sans-serif", paintOrder: "stroke fill" };
/** the level's digits: the season's sprite sheet (quest_live_num_stage_lv_on_<season>, ten 40 × 40 glyphs 0–9) at the level text's size
 *  (levelOn's TMP size 21; a sprite glyph drawn a little over the size, as TMP sizes sprites to the line) */
const DIGIT = 28;
/** a Quest Live stage's QuestLevel (StandardQuestStages; the library keeps a Grand Prix stage's as `level`, a standard one's not yet) */
const levelOf = (s: StageRef) => (s.level === undefined ? "" : String(s.level));

type Dream = { w: number; series: { id: number; h: number; members: Record<string, [x: number, y: number, w: number, h: number]> }[] };
let dream: Promise<Dream> | null = null;
/** the pages once they're here, so coming back to them doesn't wait a frame */
let dreamHere: Dream | null = null;
/** the series last picked, and the member open when it was: kept while a stage is open (the list isn't there then) */
let pickedSeries: { series: number; group: number } | null = null;
const loadDream = () => {
  dream ??= fetch(assetUrl("/assets/live/idol-stage/dream/dream.json")).then((r) => {
    if (!r.ok) throw new Error(`no Dream Live pages: ${r.status}`);
    return r.json() as Promise<Dream>;
  }).then((d) => (dreamHere = d));
  dream.catch(() => (dream = null));
  return dream;
};
export const dreamPicture = (name: string) => assetUrl(`/assets/live/idol-stage/dream/${name}.webp`);
/** a member's card as the series page shows it, by the stages cleared in this browser: not got before the first clear, then got with a
 *  limit break for each clear after it (DreamLiveStageSelectMemberCell.Initialize 0x4B8640C: image_card_get_<series>_<LimitBreakTimes>,
 *  else image_card_noget_<series>; DreamLiveStageSelectMemberData's ctor 0x4B871F4: the card is ready at the first clear, and a limit break
 *  at each clear after it) */
export const dreamCard = (g: StageGroup, best: (id: number) => bigint) => {
  const cleared = g.stages.filter((s) => best(s.id) >= BigInt(s.scores[0])).length;
  return dreamPicture(cleared ? `card_get_${g.id}_${Math.min(cleared - 1, 4)}` : `card_noget_${g.id}`);
};

/**
 * Dream Live as the game showed it: a series' page (its picture, the panel's title and background: scripts/export_stage_dream.py) with each
 * member's card where the page puts it, and the series button (RightTitlePanels' DreamLiveSeriesPanel: its tab and button) that opens the
 * series' banners (TPopupDreamLiveSeasonList). It opens on the chosen member's series, else the last (DreamLiveStageSelectPanel.Setup).
 * `fallback` shows if the pages can't be had.
 */
export function DreamSeries({ groups, group, best, onGroup, fallback }: {
  groups: StageGroup[]; group: StageGroup | null; best: (id: number) => bigint; onGroup: (id: number) => void; fallback: React.ReactNode;
}) {
  const [data, setData] = useState<Dream | "failed" | null>(dreamHere);
  useEffect(() => void loadDream().then(setData, () => setData("failed")), []);
  const [picked, setPicked] = useState(pickedSeries);
  const [choosing, setChoosing] = useState(false);
  if (data === "failed") return <>{fallback}</>;
  if (!data) return <div className="mx-auto aspect-[1080/1920] w-full max-w-[540px] rounded-lg bg-surface" />;
  const byId = new Map(groups.map((g) => [String(g.id), g]));
  // the series picked, unless another member (of another series) has been opened since; else the open member's; else the last
  const mine = group && data.series.find((s) => String(group.id) in s.members);
  const chosen = picked && data.series.find((s) => s.id === picked.series);
  const series = (chosen && (!group || picked!.group === group.id || String(group.id) in chosen.members) ? chosen : mine) ?? data.series[data.series.length - 1];
  const pick = (id: number) => setPicked((pickedSeries = { series: id, group: group?.id ?? 0 }));
  const u = (v: number) => `${(v / data.w) * 100}cqw`;
  return (
    <>
      <div className="relative mx-auto w-full max-w-[540px] overflow-hidden rounded-lg [container-type:inline-size]" style={{ aspectRatio: `${data.w} / ${series.h}` }}>
        <img src={dreamPicture(`page_${series.id}`)} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
        {Object.entries(series.members).map(([id, [x, y, w, h]]) => {
          const g = byId.get(id);
          if (!g) return null;
          return (
            <button key={id} type="button" onClick={() => onGroup(g.id)} aria-current={group?.id === g.id || undefined} aria-label={en(g.stages[0]?.name ?? g.name)}
              className={`absolute select-none transition-transform active:scale-95 ${FOCUS}`} style={{ left: u(x), top: u(y), width: u(w), height: u(h) }}>
              <img src={dreamCard(g, best)} alt="" className="h-full w-full" draggable={false} loading="lazy" />
            </button>
          );
        })}
        {/* the series button on its tab, top right (the tab 312 × 156, sliced 90 / 10; the button 234 × 58 with its right edge 282 in) */}
        {data.series.length > 1 && (
          <div className="absolute right-0 top-0" style={{ width: u(312), height: u(156), borderStyle: "solid", borderColor: "transparent", borderWidth: 0,
            borderImage: `url(${dreamPicture("ui_sukusute_obi_title_re")}) 0 10 0 90 fill / 0 ${u(10)} 0 ${u(90)} stretch` }}>
            <button type="button" onClick={() => setChoosing(true)} className={`absolute flex items-center justify-center whitespace-nowrap leading-none text-white ${FOCUS}`}
              style={{ left: u(282 - 234), top: `calc(50% - ${u(29)})`, width: u(234), height: u(58), fontSize: u(30), ...SERIES_TEXT,
                borderStyle: "solid", borderColor: "transparent", borderWidth: 0,
                borderImage: `url(${dreamPicture("ui_sukusute_btn_01_on")}) 0 30 0 30 fill / 0 ${u(30)} 0 ${u(30)} stretch` }}>Series</button>
          </div>
        )}
      </div>
      {choosing && (
        <Sheet title="Series" onClose={() => setChoosing(false)}>
          <div className="mx-auto max-w-md space-y-3 px-4 py-4">
            {data.series.map((s) => (
              <button key={s.id} type="button" onClick={() => (pick(s.id), setChoosing(false))} aria-current={s.id === series.id || undefined}
                className={`block aspect-[740/200] w-full select-none rounded-lg transition-transform active:scale-[0.98] ${s.id === series.id ? "outline outline-2 outline-offset-2 outline-action" : ""} ${FOCUS}`}>
                <img src={dreamPicture(`banner_${s.id}`)} alt={seriesName(s, byId)} className="h-full w-full" draggable={false} />
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}
/** a series' name, as its stages' names start ("[Prism Echo]乙宗 梢") */
const seriesName = (s: Dream["series"][number], byId: Map<string, StageGroup>) =>
  Object.keys(s.members).map((id) => byId.get(id)?.stages[0]?.name.match(/^\[(.+?)\]/)?.[1]).find(Boolean) ?? "";
/** the series button's text: FOT-RODINPRO-EB SDF (Noto Sans JP 800 stands in), white with a gold outline (_OutlineColor 0.761 0.584 0,
 *  width 0.3) */
const SERIES_TEXT: React.CSSProperties = { fontFamily: "'Noto Sans JP', sans-serif", fontWeight: 800, paintOrder: "stroke fill", WebkitTextStroke: "0.2em #c29500" };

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

const MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];
/** a masterdata time (UTC) as its game day in JST (a day from 04:00: docs/grand-prix.md, R8) */
const jstDay = (utc: string) => new Date(Date.parse(`${utc.replace(" ", "T")}Z`) + 5 * 3600_000);

/**
 * The Live Grand Prix as each term's school year (April to March, as the game's 期 ran) in months, each Grand Prix's logo in the month it
 * began, with its days; `badge` marks the one the site runs now or next
 */
export function GrandPrixCalendar({ groups, group, terms, badge, onGroup }: {
  groups: StageGroup[]; group: StageGroup | null; terms: Record<number, string>; badge: (g: StageGroup) => string | null; onGroup: (id: number) => void;
}) {
  const byTerm = [...new Set(groups.map((g) => g.term!))].sort((a, b) => b - a);
  return (
    <>
      {byTerm.map((term) => {
        const gs = groups.filter((g) => g.term === term).map((g) => ({ g, from: jstDay(g.grandPrix!.times[0]), to: jstDay(g.grandPrix!.times[1]) }));
        // its school year: from the April before its first Grand Prix
        const first = gs.reduce((m, x) => (x.from < m ? x.from : m), gs[0].from);
        const year = first.getUTCMonth() >= 3 ? first.getUTCFullYear() : first.getUTCFullYear() - 1;
        const slot = (d: Date) => (d.getUTCFullYear() - year) * 12 + d.getUTCMonth() - 3;
        return (
          <section key={term} className="pt-4">
            <h2 className="pb-2 text-sm font-medium text-muted">{terms[term] ? `${terms[term]} term` : "After the 105th term"} <span className="font-normal">· Apr {year} – Mar {year + 1}</span></h2>
            <ol className="grid grid-cols-3 gap-1.5 lg:grid-cols-4">
              {MONTHS.map((m, i) => {
                const here = gs.filter((x) => slot(x.from) === i);
                // (a term of a few: only its months)
                if (!here.length && gs.length < 4) return null;
                return (
                  <li key={m} className={`flex min-h-[5.5rem] flex-col rounded-md p-1.5 ${here.length ? "bg-surface" : "border border-dashed border-line"}`}>
                    <span className={`text-[11px] font-medium ${here.length ? "text-fg" : "text-muted"}`}>{m}</span>
                    {here.map(({ g, from, to }) => {
                      const b = badge(g);
                      return (
                        <button key={g.id} type="button" onClick={() => onGroup(g.id)} aria-current={group?.id === g.id || undefined} aria-label={`${g.name}, ${from.getUTCDate()}–${to.getUTCDate()} ${m}`}
                          className={`relative mt-0.5 block w-full rounded ${group?.id === g.id ? "outline outline-2 outline-offset-1 outline-action" : ""} ${FOCUS}`}>
                          <img src={logoUrl(g.id)} alt="" loading="lazy" className="aspect-[782/316] w-full object-contain" />
                          <span className="block text-center text-[10px] tabular-nums text-muted">{from.getUTCDate()}–{to.getUTCDate()}</span>
                          {b && <span className="absolute -right-1 -top-1 rounded bg-action-gradient px-1 text-[9px] font-semibold leading-4 text-white">{b}</span>}
                        </button>
                      );
                    })}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </>
  );
}
