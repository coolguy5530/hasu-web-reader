/**
 * The stage's setup as the game's LIVE準備 window (QuestLiveStandbyPanel, Standby.tsx): the venue with its two rows of dots and its
 * name, the section effects' icons, the details button, the song, the deck's name and list, the deck itself in the carousel's place
 * with ‹ › either side, the マイデッキ / BEST LOVE時 tabs, LIVE開始 and the settings. The page's own text where the game's is a legacy
 * Text the export doesn't carry. The song's box is its mood graph, from the song's chart (MoodGraphView.UpdateView).
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { StageSet } from "../engine/data";
import { ChartKey } from "../engine/actions";
import { FOCUS } from "../../components/readerFocus";
import { assetUrl } from "../../remoteAssets";
import { en } from "../english";
import { type Box, MIN_H, type Standby, ScreenFailed, Sprite, W, Words, at, u, useGameScreen } from "./Standby";
import { SheetPicture, useCardSheet } from "./parts";

export interface SetupWindowProps {
  venue: { name: string; bg: number; voltageStep: number; mentalStep: number };
  /** the section effects' icons, in the order they play (GetSectionEffectList: the fever's in the song's fever section) */
  sectionIcons: number[];
  /** the song: its chart (while it comes, the graph's empty), its fever section (1-based) and length in ms */
  song: { jacket: string; title: ReactNode; fixed: boolean; chart: StageSet["chart"] | null; fever: number; playTime: number };
  onSong?: () => void;
  onHint: () => void;
  deckName: ReactNode;
  /** which deck of how many, as the list button says it */
  deckCount: string;
  onRename?: () => void;
  onDeckList: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  /** the deck itself, in the carousel's place (it scrolls there, as the game's grid does) */
  deck: ReactNode;
  tab: "mine" | "best";
  onTab: (t: "mine" | "best") => void;
  /** no BEST LOVE deck yet: the tab is greyed (TmpTempBestLoveDisable) */
  noBest: boolean;
  onStart: () => void;
  startDisabled: boolean;
  onSettings: () => void;
}

const PANEL = "QuestLiveStandbyPanel/Base";
const PAGE = `${PANEL}/LiveStandByPage`;
const BASE2 = `${PAGE}/Base (2)`;

export function SetupWindow(p: SetupWindowProps) {
  const [s, retry] = useGameScreen("standby");
  if (s === "failed") return <ScreenFailed text="The setup didn’t load." onRetry={retry} className="text-muted" />;
  if (!s) return <p role="status" className="py-16 text-center text-sm text-muted">Loading…</p>;
  return <Window s={s} {...p} />;
}

/** the canvas's height for a box `wide` × `tall` px: as tall as fits, never shorter than the game's 1920 */
const heightFor = (wide: number, tall: number, crop: number) => Math.max(MIN_H, Math.round(crop + (tall * W) / Math.max(1, wide)));

function Window({ s, ...p }: { s: Standby } & SetupWindowProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([390, 700]);
  useEffect(() => {
    const el = box.current!;
    // the layout viewport, not innerHeight: a phone's address bar coming and going while it scrolls doesn't move it
    const fit = () => setSize([el.clientWidth, Math.max(480, document.documentElement.clientHeight - el.getBoundingClientRect().top - scrollY - 8)]);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    addEventListener("resize", fit);
    return () => (watch.disconnect(), removeEventListener("resize", fit));
  }, []);
  const frame = s.find(`${PANEL}/Base (1)`);
  // what's above and below the window's frame at the game's height: the page crops it to the frame, so the canvas grows by that much
  const at1920 = s.boxes(MIN_H);
  const margin = at1920[frame].top + (MIN_H - at1920[frame].top - at1920[frame].h);
  const H = heightFor(size[0], size[1], margin - 16);
  const b = s.boxes(H);
  const top = b[frame].top - 8;
  const bottom = b[frame].top + b[frame].h + 8;
  const n = (path: string) => s.find(path);
  const sp = (path: string, children?: ReactNode, cls = "") => {
    const i = n(path);
    return <Sprite key={path} s={s} i={i} box={b[i]} className={cls}>{children}</Sprite>;
  };
  const words = (path: string, text: ReactNode, cls = "") => {
    const i = n(path);
    return <Words key={path} s={s} i={i} box={b[i]} text={text} className={cls} />;
  };
  /** a legacy Text's label (not exported): white, bold, as tall as fits its box */
  const label = (path: string, text: string) => {
    const i = n(path);
    const x = b[i];
    return <div key={path} className="pointer-events-none flex items-center truncate leading-none text-white" style={{ ...at(x), fontFamily: "'Noto Sans JP', sans-serif", fontWeight: 800, fontSize: u(x.h * 0.68) }}>{en(text)}</div>;
  };
  /** a transparent button over a node's box */
  const tap = (path: string, label: string, on: (() => void) | undefined, cls = "") => {
    const i = n(path);
    return on ? <button key={`tap ${path}`} type="button" aria-label={label} onClick={on} className={`absolute ${FOCUS} ${cls}`} style={at(b[i])} /> : null;
  };
  const dots = (row: string, lit: number) => [1, 2, 3].map((k) => sp(`${BASE2}/${row}/ToggleParam${k}/${k <= lit ? "ImageOn" : "ImageOff"}`));
  const venue = n(`${PAGE}/LiveStage/LiveStageImage`);
  const cards = useCardSheet();
  // SelectionIf's five Images, where the icons go (DrawIconSection)
  const selection = n(`${BASE2}/SelectionIf`);
  const slots = s.json.nodes.flatMap((x, i) => (x.p === selection && x.n === "Image" ? [i] : []));
  const deck = n(`${BASE2}/MyDeckView/CarouselView`);
  const tabMine = p.tab === "mine";
  return (
    <div ref={box} className="relative mx-auto w-full max-w-[560px] overflow-hidden select-none" style={{ containerType: "inline-size", height: u(bottom - top), ["--u" as string]: `calc(100cqw / ${W})` }}>
      <div className="absolute inset-x-0" style={{ top: u(-top), height: u(H) }}>
        {sp(`${PANEL}/Base (1)`)}
        {/* the venue's picture in the masked box, faded at its foot */}
        {sp(`${PAGE}/LiveStage`, null, "overflow-hidden")}
        <div className="absolute overflow-hidden rounded-[calc(var(--u)*24)]" style={at(b[n(`${PAGE}/LiveStage`)])}>
          <img src={assetUrl(`/assets/live/idol-stage/bg/${p.venue.bg}/live_stage_image_${p.venue.bg}.webp`)} alt="" draggable={false}
            className="absolute max-w-none object-cover" style={{ left: u(b[venue].left - b[n(`${PAGE}/LiveStage`)].left), top: u(b[venue].top - b[n(`${PAGE}/LiveStage`)].top), width: u(b[venue].w), height: u(b[venue].h) }} />
        </div>
        {sp(`${PAGE}/LiveStage/CoverGradation`)}
        {sp(`${BASE2}/VoltageStepIf`)}{label(`${BASE2}/VoltageStepIf/TxtTemp`, "盛り上がりやすさ")}{dots("VoltageStepIf", p.venue.voltageStep)}
        {sp(`${BASE2}/MentalStepIf`)}{label(`${BASE2}/MentalStepIf/TxtTemp`, "疲れやすさ")}{dots("MentalStepIf", p.venue.mentalStep)}
        {sp(`${BASE2}/StageIf/Label`)}{label(`${BASE2}/StageIf/Label/TxtTemp`, "LIVE会場")}
        {words(`${BASE2}/StageIf/LiveStageNameText`, en(p.venue.name))}
        {sp(`${BASE2}/SelectionIf/Label`)}{label(`${BASE2}/SelectionIf/Label/TxtTemp`, "セクション効果")}
        {cards && p.sectionIcons.slice(0, slots.length).map((icon, k) => (
          <div key={k} className="absolute" style={at(b[slots[k]])}>
            <SheetPicture sheet={cards} name={`icon_section_${String(icon).padStart(8, "0")}`} box={[0, 0, 1, 1]} />
          </div>
        ))}
        {sp(`${BASE2}/HintButton`)}{words(`${BASE2}/HintButton/TmpTemp`, en("詳細・ヒント"))}{tap(`${BASE2}/HintButton`, en("詳細・ヒント"), p.onHint, "rounded-[calc(var(--u)*40)]")}
        {/* the song: its jacket in the frame (the arrow points at it to change it) and its box */}
        {sp(`${BASE2}/MusicIf/Label`)}{label(`${BASE2}/MusicIf/Label/TxtTemp`, "楽曲")}
        {sp(`${BASE2}/MusicIf/Thumbnail`)}
        <img src={p.song.jacket} alt="" draggable={false} className="absolute object-cover" style={at(b[n(`${BASE2}/MusicIf/Thumbnail/ImageThumbnail`)])} />
        {p.song.fixed && <>{sp(`${BASE2}/MusicIf/Thumbnail/AssignedMusicPlate`)}{label(`${BASE2}/MusicIf/Thumbnail/AssignedMusicPlate/TxtTemp`, "課題曲")}</>}
        {tap(`${BASE2}/MusicIf/Thumbnail`, "Change song", p.onSong)}
        {p.onSong && sp(`${BASE2}/MusicIf/Arrow`)}
        {/* its box: the mood graph (the game names the song nowhere here; the page says it to a screen reader) */}
        {sp(`${BASE2}/MusicIf/ImageAnalizerBack`, <span className="sr-only">{p.song.title}</span>)}
        <MoodGraph s={s} b={b} song={p.song} />
        {/* the deck: its name (tap to rename), the list button, the deck in the carousel's place, ‹ › either side */}
        {sp(`${BASE2}/TopLineImage`)}{sp(`${BASE2}/MiddleLineImage`)}{sp(`${BASE2}/BottomLineImage`)}
        {sp(`${BASE2}/MyDeckView/DeckInfo/DeckName`)}{words(`${BASE2}/MyDeckView/DeckInfo/DeckName/DeckNameText`, p.deckName, "truncate")}
        {p.onRename && sp(`${BASE2}/MyDeckView/DeckInfo/DeckName/Image`)}
        {tap(`${BASE2}/MyDeckView/DeckInfo/DeckName`, "Rename the deck", p.onRename)}
        {sp(`${BASE2}/MyDeckView/DeckInfo/DeckListButton`)}{sp(`${BASE2}/MyDeckView/DeckInfo/DeckListButton/Image`)}
        {words(`${BASE2}/MyDeckView/DeckInfo/DeckListButton/TmpTempDeckListText`, p.deckCount)}
        {tap(`${BASE2}/MyDeckView/DeckInfo/DeckListButton`, "Decks", p.onDeckList, "rounded-[calc(var(--u)*30)]")}
        <div className="absolute overflow-y-auto overscroll-contain" style={at(b[deck])}>{p.deck}</div>
        {p.onPrev && <>{sp(`${PAGE}/PrevButton/PrevArrowImage`)}{tap(`${PAGE}/PrevButton`, "Previous deck", p.onPrev)}</>}
        {p.onNext && <>{sp(`${PAGE}/NextButton/NextArrowImage`)}{tap(`${PAGE}/NextButton`, "Next deck", p.onNext)}</>}
        {/* the tabs, LIVE開始 and the settings */}
        {sp(`${PANEL}/Tab`)}
        {sp(`${PANEL}/Tab/${tabMine ? "MyDeck" : "BestLove"}/On`)}
        {words(`${PANEL}/Tab/TmpTempMyDeckBase`, en("マイデッキ"), tabMine ? "" : "opacity-60")}
        {words(`${PANEL}/Tab/TmpTempBestLoveBase`, en("BEST LOVE時"), p.noBest ? "opacity-30" : tabMine ? "opacity-60" : "")}
        {tap(`${PANEL}/Tab/MyDeck`, en("マイデッキ"), () => p.onTab("mine"))}
        {!p.noBest && tap(`${PANEL}/Tab/BestLove`, en("BEST LOVE時"), () => p.onTab("best"))}
        <div className={p.startDisabled ? "opacity-50 grayscale" : ""}>{sp(`${PANEL}/LiveStartButton`)}{words(`${PANEL}/LiveStartButton/EnableLabel`, en("LIVE開始"))}</div>
        <button type="button" disabled={p.startDisabled} aria-label={en("LIVE開始")} onClick={p.onStart} className={`absolute rounded-[calc(var(--u)*40)] ${FOCUS}`} style={at(b[n(`${PANEL}/LiveStartButton`)])} />
        {sp(`${PANEL}/QuestLiveSettingsButton`)}{tap(`${PANEL}/QuestLiveSettingsButton`, "Settings", p.onSettings, "rounded-full")}
      </div>
    </div>
  );
}

const GRAPH = `${BASE2}/MusicIf/ImageAnalizerBack/MoodGraphView/GraphArea`;
/** GameDefine's line colours and MoodLineGraph's lineWidth, as the live's graph (view/ui/graph.ts) */
const MOOD_LINE = "rgb(242 242 242)";
const SECTION_LINE = "rgb(222 61 233)";
const LINE = 5;

/**
 * The song's mood graph as the LIVE準備 window draws it (QuestLiveStandbyPanel.UpdateMusicParts → MoodGraphView.UpdateView 0x433C2E4:
 * the chart (QuestLiveMusicScore.LoadCsv), its mood line (MoodGraphModel), a section line at the start and at every section change
 * with no icons (SetupSectionViews with no sections: the stage's icons are SelectionIf's), START and GOAL at the line's ends
 * (SetupStartEndObject) and the fever section's highlight (SetupFeverObject)), over GraphArea's three lines.
 */
function MoodGraph({ s, b, song }: { s: Standby; b: Box[]; song: SetupWindowProps["song"] }) {
  const n = (path: string) => s.find(path);
  const sp = (path: string, box?: Box) => <Sprite key={path} s={s} i={n(path)} box={box ?? b[n(path)]} />;
  const area = b[n(GRAPH)];
  const lines = ["TopLine", "CenterLine", "BottomLine"].map((k) => sp(`${GRAPH}/${k}`));
  const { chart } = song;
  if (!chart) return <>{lines}</>;
  const end = chart.find((k) => k[1] === ChartKey.MusicEnd)?.[0] ?? song.playTime;
  const changes = chart.filter((k) => k[1] === ChartKey.SectionChange).map((k) => k[0] / end);
  // MoodGraphModel.GetGraphPoints: each level held until the next change, from the start to the end; -100..100 bottom to top
  const level = (v: number) => (v + 100) / 200;
  const points: [number, number][] = [];
  for (const k of chart.filter((k) => k[1] === ChartKey.Mood)) {
    const [x, y] = [k[0] / end, level(k[2])];
    if (points.length) points.push([x, points[points.length - 1][1]]);
    else if (x > 0) points.push([0, y]);
    points.push([x, y]);
  }
  if (!points.length) points.push([0, 0.5]);
  points.push([1, points[points.length - 1][1]]);
  // START and GOAL sit at the line's ends: their children moved up from the area's foot by the level
  const moved = (path: string, y: number) => s.json.nodes.flatMap((x, i) => (x.p === n(path) ? [i] : [])).map((i) => (
    <Sprite key={`${path} ${i}`} s={s} i={i} box={{ ...b[i], top: b[i].top - y * area.h }} />
  ));
  const times = [0, ...changes, 1];
  const [fa, fb] = [times[song.fever - 1] ?? 0, times[song.fever] ?? 0];
  const xy = ([x, y]: [number, number]) => `${x * area.w},${(1 - y) * area.h}`;
  return (
    <>
      {lines}
      <svg className="pointer-events-none absolute overflow-visible" style={at(area)} viewBox={`0 0 ${area.w} ${area.h}`} aria-hidden>
        {[0, ...changes].map((x, i) => <line key={i} x1={x * area.w} x2={x * area.w} y1={0} y2={area.h} stroke={SECTION_LINE} strokeWidth={LINE} strokeLinecap="square" />)}
        <polyline points={points.map(xy).join(" ")} fill="none" stroke={MOOD_LINE} strokeWidth={LINE} strokeLinecap="square" strokeLinejoin="miter" />
      </svg>
      {moved(`${GRAPH}/Start`, points[0][1])}
      {moved(`${GRAPH}/End`, points[points.length - 1][1])}
      {fb > fa && sp(`${GRAPH}/Fever`, { left: area.left + fa * area.w, top: area.top, w: (fb - fa) * area.w, h: area.h })}
    </>
  );
}
