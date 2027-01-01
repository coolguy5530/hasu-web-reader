/**
 * Dream Live's member popup as the game's (TPopupDreamLiveDetail: scripts/export_stage_ui.py dreamdetail): the card's rarity and name,
 * its full art as CardFullFocusView frames it (its CardCoordinates row for the card-get screen, eCardCoordSceneType 4), the limit-break
 * notes this browser's clears have lit, the zoom button (the card's details), the quest's release conditions and the button to the
 * stage. The conditions' words are the server's (DreamLiveCondition.ConditionText in the game's API, not its masterdata), so they're
 * marked as not archived rather than made up.
 */
import { X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { FOCUS } from "../../components/readerFocus";
import { assetUrl } from "../../remoteAssets";
import { en } from "../english";
import type { Library, StageGroup } from "../library";
import { CardDetail } from "./CardPicker";
import { type Standby, ScreenFailed, Sprite, W, Words, at, u, useGameScreen } from "./Standby";
import { Sheet, rarityName } from "./parts";

const BASE = "TPopupDreamLiveDetail/Root/Base";
const H = 1920;
const TOP = 340;
const BOTTOM = 1820;
/** the five notes' row (LimitBreakGauge: a HorizontalLayoutGroup against its right, no spacing): note k counts from the right */
const NOTE = { w: 52, h: 64 };

export function DreamDetail(p: { lib: Library; group: StageGroup; limitBreaks: number | null; onQuest: () => void; onClose: () => void }) {
  const [s, retry] = useGameScreen("dreamdetail");
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("[data-sheet]") && p.onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [p.onClose]);
  return (
    <div className="fixed inset-0 z-[55] flex items-center justify-center overflow-y-auto bg-black/70 p-2" onClick={(e) => e.target === e.currentTarget && p.onClose()}>
      {s === "failed" ? <ScreenFailed text="This card didn’t load." onRetry={retry} className="text-white" /> : s ? <Popup s={s} {...p} /> : <p role="status" className="text-sm text-white">Loading…</p>}
    </div>
  );
}

function Popup({ s, lib, group, limitBreaks, onQuest, onClose }: { s: Standby; lib: Library; group: StageGroup; limitBreaks: number | null; onQuest: () => void; onClose: () => void }) {
  const [reading, setReading] = useState(false);
  const b = s.boxes(H);
  const n = (path: string) => s.find(path);
  const sp = (path: string, children?: ReactNode) => <Sprite key={path} s={s} i={n(path)} box={b[n(path)]}>{children}</Sprite>;
  const words = (path: string, text: ReactNode) => <Words key={path} s={s} i={n(path)} box={b[n(path)]} text={text} />;
  // the card: the series' first card is its art (DreamLiveStageSelectMemberData's ctor), the stage's own card its name and details
  const series = group.card ? Math.floor(group.card / 10) : 0;
  const card = lib.cards.cards.find((c) => c.series === series);
  const view = b[n(`${BASE}/CardFullFocusView`)];
  const notes = b[n(`${BASE}/LimitBreakGauge`)];
  const lit = limitBreaks === null ? 0 : limitBreaks + 1;
  return (
    <div role="dialog" aria-modal="true" aria-label={card ? en(card.name) : en(group.name)} className="relative w-full max-w-[560px] select-none"
      style={{ containerType: "inline-size", height: u(BOTTOM - TOP), ["--u" as string]: `calc(100cqw / ${W})` }}>
      <div className="absolute inset-x-0" style={{ top: u(-TOP), height: u(H) }}>
        {sp(BASE)}
        {/* the rarity and the name */}
        {sp(`${BASE}/CardName/RarityBase`)}
        {/* its picture: Initialize renders the CardRarityLabel as rarity 8, never trained (ui_schoolidolstage_rarity_8_0); its symbol
            shows only for rarities 91–99 (Render 0x4A6563C) */}
        <img src={assetUrl("/assets/live/idol-stage/menu/ui_schoolidolstage_rarity_8_0.webp")} alt={card ? rarityName(card) : "DR"} draggable={false}
          className="pointer-events-none absolute" style={at(b[n(`${BASE}/CardName/RarityBase/rarityIcon/rarityIcon`)])} />
        {card && (
          <div className="absolute flex items-center truncate" style={{ ...at(b[n(`${BASE}/CardName/CardNameTxt`)]), fontFamily: "'Noto Sans JP', sans-serif", fontWeight: 800, fontSize: u(40), color: "#4c2e21" }}>
            {en(card.name)}
          </div>
        )}
        {/* the limit breaks got: note 0 once the card is, one more for each limit break (Initialize: LimitBreakTimes + 1), from the right */}
        {Array.from({ length: lit }, (_, k) => (
          <img key={k} src={s.picture("ui_sukusute_icon_onpu") ?? ""} alt="" draggable={false} className="pointer-events-none absolute"
            style={at({ left: notes.left + notes.w - (lit - k) * NOTE.w, top: notes.top + (notes.h - NOTE.h) / 2, w: NOTE.w, h: NOTE.h })} />
        ))}
        {sp(`${BASE}/GlassButton`)}
        {card && <button type="button" aria-label="Card details" onClick={() => setReading(true)} className={`absolute rounded-full ${FOCUS}`} style={at(b[n(`${BASE}/GlassButton`)])} />}
        {/* the art, framed as the result's is (CardFullFocusView: covering its window, moved and scaled by its focus) */}
        <div className="absolute overflow-hidden bg-white" style={at(view)}>
          {group.card && <FocusedArt card={group.card} focus={group.focus} w={view.w} h={view.h} />}
        </div>
        {/* the quest's conditions: the server's words, not archived */}
        {sp(`${BASE}/Missions/belt`)}
        <div className="pointer-events-none absolute flex items-center whitespace-nowrap text-white" style={{ ...at(b[n(`${BASE}/Missions/belt`)]), paddingLeft: u(22), fontFamily: "'Noto Sans JP', sans-serif", fontWeight: 800, fontSize: u(25) }}>
          {en("クエスト解放条件")}
        </div>
        <div className="absolute flex items-center justify-center text-center" style={{ ...at({ left: 97, top: 1110, w: 894, h: 400 }), color: "#8a7a70", fontSize: u(32) }}>
          Not archived: the game’s server set these.
        </div>
        {sp(`${BASE}/Missions/Line`)}
        {/* the button to the stage: ドリームスタイル / 入手クエスト */}
        <Sprite s={s} i={n(`${BASE}/Missions/QuestButton`)} box={b[n(`${BASE}/Missions/QuestButton`)]} />
        {words(`${BASE}/Missions/QuestButton/ButtonTxt1`, en("ドリームスタイル"))}
        {words(`${BASE}/Missions/QuestButton/ButtonTxt2`, en("入手クエスト"))}
        <button type="button" onClick={onQuest} aria-label={en("入手クエスト")} className={`absolute rounded-[calc(var(--u)*40)] ${FOCUS}`} style={at(b[n(`${BASE}/Missions/QuestButton`)])} />
        <button type="button" autoFocus onClick={onClose} aria-label="Close" className={`absolute flex items-center justify-center rounded-full bg-black/50 text-white ${FOCUS}`}
          style={at({ left: b[n(BASE)].left + b[n(BASE)].w - 70, top: b[n(BASE)].top - 30, w: 64, h: 64 })}><X size="60%" aria-hidden /></button>
      </div>
      {reading && card && (
        <Sheet title={en(card.name)} onClose={() => setReading(false)}>
          <div className="p-4"><CardDetail lib={lib} card={card} /></div>
        </Sheet>
      )}
    </div>
  );
}

/** a card's full art (the card pages' copy) covering a w × h window, moved and scaled by its focus (CardFullFocusView.Resize, SetFocus) */
function FocusedArt({ card, focus, w, h }: { card: number; focus?: [number, number, number]; w: number; h: number }) {
  const [x, y, scale] = focus ?? [0, 0, 0];
  // image_card_full is 1728 × 1120: only its shape matters
  const aspect = 1728 / 1120;
  const [tw, th] = aspect < w / h ? [w, w / aspect] : [h * aspect, h];
  const k = (scale / 10_000 + 100) / 100;
  // Unity's y runs up: a positive focus moves the art up
  return (
    <img src={assetUrl(`/assets/gacha/card-full/${card}.webp`)} alt="" draggable={false} className="pointer-events-none absolute max-w-none"
      style={{ width: u(tw), height: u(th), left: `calc(50% - ${u(tw / 2)} + ${u((x / 1_000_000) * tw)})`, top: `calc(50% - ${u(th / 2)} - ${u((y / 1_000_000) * th)})`, transform: `scale(${k})` }} />
  );
}
