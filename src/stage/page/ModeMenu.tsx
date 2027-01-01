/**
 * School Idol Stage's mode menu in the game's own pictures (docs/school-idol-stage.md, "The page"): the スクールアイドルステージ top's six
 * mode buttons (StandardLiveQuestSelectSceneView, level32: ui_sukusute_btn_top_<mode>_on/off with its icon), and Grade Live's Grade Quest /
 * Grade Challenge cards (GradeLiveTopSceneView, level49). The pictures: scripts/export_stage_menu.py → live/idol-stage/menu/.
 */
import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { assetUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import type { Mode } from "./load";

export const menuPicture = (name: string) => assetUrl(`/assets/live/idol-stage/menu/${name}.webp`);

/** The top's buttons in its order (SelectLiveView: Quest, Daily, Grade, Learning, Dream, Live Grand Prix) and the site's modes behind them */
type Banner = "questlive" | "dailylive" | "gradelive" | "learninglive" | "dreamlive" | "livegrandprix";
export const MENU: { banner: Banner; label: string; modes: Mode[] }[] = [
  { banner: "questlive", label: "Quest Live", modes: ["standard"] },
  { banner: "dailylive", label: "Daily Live", modes: ["daily"] },
  { banner: "gradelive", label: "Grade Live", modes: ["grade", "challenge"] },
  { banner: "learninglive", label: "Learning Live", modes: ["learning"] },
  { banner: "dreamlive", label: "Dream Live", modes: ["dream"] },
  { banner: "livegrandprix", label: "Live Grand Prix", modes: ["grandprix"] },
];
export const bannerOf = (mode: Mode) => MENU.find((m) => m.modes.includes(mode))!;
/** each button's colour, from its picture: the accent of its mode's pages */
export const MODE_COLOURS: Record<Banner, string> = {
  questlive: "#f36aa6", dailylive: "#f3a369", gradelive: "#b26af3", learninglive: "#75cfef", dreamlive: "#82cd82", livegrandprix: "#69a5f3",
};
export const modeColour = (mode: Mode) => MODE_COLOURS[bannerOf(mode).banner];
/** where each icon sits on its button (its RectTransform under the button's "on", in % of the button's 963 × 147) */
const ICONS: Record<Banner, [left: number, top: number, width: number, height: number]> = {
  questlive: [2.39, -8.16, 13.5, 86.39], dailylive: [2.96, -4.42, 12.36, 78.91], gradelive: [2.96, -7.48, 12.36, 85.03],
  learninglive: [2.37, 15.1, 13.6, 55.78], dreamlive: [2.65, -0.68, 12.98, 71.43], livegrandprix: [2.39, -6.46, 13.5, 82.99],
};

/** A mode's button as the game draws it: its picture (`on` in colour, else grey) with its icon */
export function ModeBanner({ banner, label, on = true, onClick, className = "" }: { banner: Banner; label: string; on?: boolean; onClick?: () => void; className?: string }) {
  const [l, t, w, h] = ICONS[banner];
  const body = (
    <>
      <img src={menuPicture(`ui_sukusute_btn_top_${banner}_${on ? "on" : "off"}`)} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
      <img src={menuPicture(`ui_sukusute_icon_top_${banner}`)} alt="" className="absolute" style={{ left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${h}%` }} draggable={false} />
    </>
  );
  const box = `relative block aspect-[963/147] w-full select-none ${className}`;
  return onClick ? <button type="button" onClick={onClick} aria-label={label} className={`${box} rounded-md transition-transform active:scale-[0.98] ${FOCUS}`}>{body}</button>
    : <div role="img" aria-label={label} className={box}>{body}</div>;
}

/** The menu: the six buttons; Grade Live opens its two cards */
export function ModeMenu({ onMode }: { onMode: (m: Mode) => void }) {
  const [grade, setGrade] = useState(false);
  if (grade) {
    return (
      <div className="mx-auto max-w-md">
        <button type="button" onClick={() => setGrade(false)} className={`-ml-2 mb-2 flex h-11 items-center gap-1 rounded-md px-2 text-sm text-muted hover:text-fg ${FOCUS}`}><ChevronLeft size={16} aria-hidden /> All modes</button>
        <ModeBanner banner="gradelive" label="Grade Live" className="mb-5" />
        {([["grade", "grade_quest", "Grade Quest"], ["challenge", "grade_challenge", "Grade Challenge"]] as const).map(([mode, pic, label]) => (
          <button key={mode} type="button" onClick={() => onMode(mode)} aria-label={label}
            className={`mb-3 block aspect-[868/294] w-full select-none rounded-lg transition-transform active:scale-[0.98] ${FOCUS}`}>
            <img src={menuPicture(pic)} alt="" className="h-full w-full" draggable={false} />
          </button>
        ))}
      </div>
    );
  }
  return (
    <nav aria-label="Modes" className="mx-auto max-w-md space-y-2.5 pt-2">
      {MENU.map((m) => <ModeBanner key={m.banner} banner={m.banner} label={m.label} onClick={() => (m.modes.length > 1 ? setGrade(true) : onMode(m.modes[0]))} />)}
    </nav>
  );
}

/** A mode's stars and lock, the game's (ui_stageselect_star_on/off, ui_sukusute_icon_lock_s) */
export function GameStars({ scores, love }: { scores: number[]; love: bigint }) {
  const n = scores.filter((s) => love >= BigInt(s)).length;
  return (
    <span className="flex shrink-0 gap-0.5" role="img" aria-label={`${n} of ${scores.length} targets reached`}>
      {scores.map((s, i) => <img key={s} src={menuPicture(i < n ? "ui_stageselect_star_on" : "ui_stageselect_star_off")} alt="" width={16} height={16} className="h-4 w-4" />)}
    </span>
  );
}
export const GameLock = () => <img src={menuPicture("ui_sukusute_icon_lock_s")} alt="" width={12} height={16} className="h-4 w-3 shrink-0" />;
