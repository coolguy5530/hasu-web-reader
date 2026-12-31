import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MEMBER_COLORS } from "../../live/memberColors";
import { KeyCap } from "../hud/KeyCap";
import { faceIconUrl } from "../npcs";
import type { KeyLike, WalkState } from "../walkState";
import { CAMPUS } from "../places";
import { isTouch } from "../../live/touch";
import { EdgeArrows, useEdgeEnds } from "../../components/EdgeArrows";
import { KIND_COLOURS, cardHint, fitSheet, listTitle, nameOnMap, panTo, placeLabels, spread, startSheet, toward, type AtlasNode, type AtlasSheet, type Placed } from "./atlas";

/**
 * Places (M, or a tap on the minimap; a port of the Unity walk's CampusAtlas.cs, its drawing): the map of the sheet she's
 * on, fitted to what's left of the screen beside the side panel (above it on a phone held upright, where it fills that
 * space's height and pans sideways: fitSheet, with paging arrows for a mouse), with its nodes (a
 * member's room her face, a building a rounded square, a place a dot, in its door's colour with a white edge; the place
 * she's in edged in the accent), their names placed clear of each other, a line back to a node's spot where it was pushed
 * aside, her arrow, and on the campus the members' faces where they are. The side panel: the place picked (its card's
 * picture, its names, what a pick does), then every place on the sheet in a list with its sections.
 *
 * Open, it's the walk's `map` layer: W/S or the arrows up and down move through the list, A/D or left and right to the
 * next node that way on the map, Enter goes (or opens a building's sheet), Esc backs out to the campus, then closes; M
 * closes, T the month. A node or row is picked by the pointer and goes on a click.
 */

/** The accent (docs/ui.md, `--c-action`): the place she's in, what a pick does. */
const ACCENT = "rgb(var(--c-action))";
/** The names' font on the map (their boxes are measured with it). */
const LABEL_FONT = "500 13px Poppins, 'Noto Sans JP', sans-serif";

let measurer: CanvasRenderingContext2D | null = null;
function labelSize(text: string): [number, number] {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return [text.length * 7.5 + 20, 24];
  measurer.font = LABEL_FONT;
  return [measurer.measureText(text).width + 20, 24];
}

export function PlacesMap({ sheets, walk, seasonWords, onSeason, onTravel, onClose }: {
  sheets: AtlasSheet[];
  walk: WalkState;
  /** The month on its button ("Season / Date: Dec"). */
  seasonWords: string;
  onSeason: () => void;
  /** Go to a place (its id). */
  onTravel: (id: string) => void;
  onClose: () => void;
}) {
  const [sheetId, setSheetId] = useState(() => startSheet(sheets, CAMPUS)?.id ?? CAMPUS);
  const sheet = sheets.find((s) => s.id === sheetId) ?? sheets[0];
  const [selected, setSelected] = useState(() => Math.max(0, sheet?.nodes.findIndex((n) => n.here) ?? 0));
  const frame = useRef<HTMLDivElement>(null);
  const [frameSize, setFrameSize] = useState<[number, number]>([0, 0]);
  const rows = useRef<(HTMLElement | null)[]>([]);
  const [, tick] = useState(0);
  /** A pick by the keys scrolls its row into view; one by the pointer doesn't (the rows would move under it). */
  const byKeys = useRef(true);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => setFrameSize([el.clientWidth, el.clientHeight]);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // her arrow and the members' faces moved ten times a second, on a sheet that has them
  const moving = !!(sheet?.picture && (sheet.me || sheet.members));
  useEffect(() => {
    if (!moving) return;
    const t = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, [moving]);

  // the map fitted to its frame, and its nodes and names laid out on it
  const aspect = sheet?.picture ? sheet.picture.width / sheet.picture.height : 16 / 9;
  const { w: cw, h: ch, pans } = fitSheet(frameSize, aspect);
  /** The map's view: the whole map, or the frame's width of a panning one. */
  const vw = Math.min(cw, frameSize[0]);
  const placed = useMemo<Placed[]>(() => {
    if (!sheet?.picture || !(cw > 0)) return [];
    const p = spread(sheet.nodes, sheet, [cw, ch]);
    placeLabels(p, [cw, ch], (i) => labelSize(nameOnMap(sheet.nodes[i])));
    return p;
  }, [sheet, cw, ch]);
  const [view, setView] = useState<HTMLDivElement | null>(null);
  const { ends, page } = useEdgeEnds(pans ? view : null);

  /** A sheet was opened or a place picked (else the floors' sheets, arriving after it opened, open on the one she's on). */
  const chosen = useRef(false);
  const pick = (i: number, keys: boolean) => {
    chosen.current = true;
    byKeys.current = keys;
    setSelected(i);
  };
  const show = (id: string) => {
    const s = sheets.find((x) => x.id === id);
    if (!s) return;
    chosen.current = true;
    setSheetId(id);
    setSelected(Math.max(0, s.nodes.findIndex((n) => n.here)));
  };
  useEffect(() => {
    if (chosen.current) return;
    const s = startSheet(sheets, CAMPUS);
    if (!s) return;
    setSheetId(s.id);
    setSelected(Math.max(0, s.nodes.findIndex((n) => n.here)));
    // (only when sheets come or go, not as each redraw makes them anew)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheets.length]);
  const activate = (i: number) => {
    const n = sheet?.nodes[i];
    if (!n) return;
    setSelected(i);
    if (n.area) show(n.id);
    else if (n.here) onClose();
    else if (!n.closed) onTravel(n.id);
  };

  // its keys, while it's open
  const live = useRef({ sheet, selected, placed, activate, show, onClose, onSeason, pick });
  live.current = { sheet, selected, placed, activate, show, onClose, onSeason, pick };
  useEffect(() => {
    const keys = (e: KeyLike) => {
      const { sheet, selected, placed, activate, show, onClose, onSeason, pick } = live.current;
      if (e.repeat && !/^(Arrow|Key[WASD])/.test(e.code)) return true;
      const count = sheet?.nodes.length ?? 0;
      switch (e.code) {
        case "Escape":
        case "Backspace":
          if (sheet && sheet.id !== CAMPUS) show(CAMPUS);
          else onClose();
          return true;
        case "KeyM":
        case "KeyP":
          onClose();
          return true;
        case "KeyT":
          onSeason();
          return true;
        case "ArrowDown":
        case "KeyS":
          if (count) pick(Math.min(count - 1, selected + 1), true);
          return true;
        case "ArrowUp":
        case "KeyW":
          if (count) pick(Math.max(0, selected - 1), true);
          return true;
        case "ArrowRight":
        case "KeyD":
        case "ArrowLeft":
        case "KeyA": {
          const to = toward(placed, selected, e.code === "ArrowRight" || e.code === "KeyD" ? 1 : -1);
          if (to !== null) pick(to, true);
          return true;
        }
        case "Enter":
        case "NumpadEnter":
          activate(selected);
          return true;
      }
      return false;
    };
    return walk.openLayer("map", keys);
  }, [walk]);
  // (in braces: Chrome's scrollIntoView returns a promise now, which React would take for a cleanup)
  useLayoutEffect(() => {
    if (byKeys.current) rows.current[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected, sheetId]);
  // a panning map opens on her arrow where she's on it, else on the place picked; a pick by the keys brings its node into view
  // (only when the sheet, its size or the pick changes: not on every redraw, which would pull the map back from a drag; a
  // new size keeps what was in the middle of the view there)
  const panned = useRef({ sheet: "", cw: 0, vw: 0, pick: -1 });
  useLayoutEffect(() => {
    if (!pans) panned.current.sheet = "";
    if (!view || !pans || !placed.length) return;
    const was = panned.current;
    const node = placed.find((p) => p.i === selected)?.px[0];
    if (was.sheet !== sheetId) {
      const her = sheet?.me?.();
      const x = her ? sheet!.toUv(her.x, her.z)[0] * cw : node;
      if (x !== undefined) view.scrollLeft = panTo(x, null, vw, cw);
    } else if (was.cw !== cw || was.vw !== vw) {
      view.scrollLeft = panTo(((view.scrollLeft + was.vw / 2) * cw) / was.cw, null, vw, cw);
    } else if (was.pick !== selected && byKeys.current && node !== undefined) {
      const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      view.scrollTo({ left: panTo(node, view.scrollLeft, vw, cw), behavior });
    }
    panned.current = { sheet: sheetId, cw, vw, pick: selected };
  }, [view, pans, sheetId, sheet, cw, vw, placed, selected]);

  if (!sheet) return null;
  // (no key caps on touch screens, which have no keys: the walk's HUD draws none there either)
  const cap = (k: string) => (isTouch() ? null : <KeyCap k={k} height={22} />);
  const picked = sheet.nodes[selected] as AtlasNode | undefined;
  const here = sheet.picture ? (sheet.me?.() ?? null) : null;
  const me = here ? sheet.toUv(here.x, here.z) : null;
  const members = sheet.picture ? (sheet.members?.() ?? []) : [];

  return (
    <div className="pointer-events-auto absolute inset-0 z-30 flex flex-col bg-[rgb(5_8_18/0.9)] text-white" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Places">
      {/* the header: back to the campus (on a building's sheet), its names, the month, Close */}
      <div className="flex shrink-0 items-center gap-3 px-[max(1rem,env(safe-area-inset-left))] pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {sheet.id !== CAMPUS && (
          <button type="button" onClick={() => show(CAMPUS)} className="flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 text-sm text-ink">
            {cap("Esc")} ‹ Campus
          </button>
        )}
        <h2 className="min-w-0 truncate text-lg font-medium">{sheet.title}</h2>
        {sheet.ja && <span className="hidden min-w-0 flex-1 truncate font-jp text-sm text-white/75 sm:block">{sheet.ja}</span>}
        <div className="ml-auto flex shrink-0 gap-2">
          <button type="button" onClick={onSeason} className="flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 text-sm text-ink">
            {cap("T")} {seasonWords}
          </button>
          <button type="button" onClick={onClose} className="flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 text-sm text-ink">
            {cap("M")} Close
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-[max(1rem,env(safe-area-inset-left))] pb-[max(1rem,env(safe-area-inset-bottom))] md:flex-row">
        {/* the map, fitted to what's left */}
        <div ref={frame} className="relative min-h-[40%] flex-1">
          {sheet.picture ? (
            <div className="absolute" style={{ left: (frameSize[0] - vw) / 2, top: (frameSize[1] - ch) / 2, width: vw, height: ch }}>
              <div ref={setView} className="absolute inset-0 overflow-y-hidden overscroll-contain rounded-3xl bg-[#0d1424] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ overflowX: pans ? "auto" : "hidden" }}>
                <div className="relative overflow-hidden" style={{ width: cw, height: ch }}>
                  <img src={sheet.picture.url} alt="" draggable={false} className="absolute inset-0 h-full w-full" style={{ filter: sheet.picture.filter }} />
                  <svg className="pointer-events-none absolute inset-0 h-full w-full">
                    {placed.filter((p) => Math.hypot(p.px[0] - p.spot[0], p.px[1] - p.spot[1]) >= 4).map((p) => (
                      <g key={p.i}>
                        <line x1={p.spot[0]} y1={p.spot[1]} x2={p.px[0]} y2={p.px[1]} stroke="rgb(255 255 255 / 0.85)" strokeWidth={2} />
                        <circle cx={p.spot[0]} cy={p.spot[1]} r={4} fill="#fff" />
                      </g>
                    ))}
                  </svg>
                  {members.map((m) => {
                    const [u, v] = sheet.toUv(m.x, m.z);
                    return (
                      <img key={m.cid} src={faceIconUrl(m.cid)} alt="" className="pointer-events-none absolute h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-white"
                        style={{ left: u * cw, top: v * ch, borderColor: MEMBER_COLORS[m.cid] ?? "#fff" }} />
                    );
                  })}
                  {placed.map((p) => {
                    const n = sheet.nodes[p.i];
                    const hi = p.i === selected;
                    const ring = n.here ? `5px solid ${ACCENT}` : `${n.area ? 4 : 3}px solid #fff`;
                    return (
                      <button key={p.i} type="button" aria-label={n.label} onPointerEnter={(e) => e.pointerType === "mouse" && pick(p.i, false)} onClick={() => activate(p.i)}
                        className="absolute flex items-center justify-center overflow-hidden transition-transform"
                        style={{
                          left: p.px[0] - p.r, top: p.px[1] - p.r, width: 2 * p.r, height: 2 * p.r, zIndex: hi ? 2 : 1,
                          transform: hi ? "scale(1.3)" : undefined, borderRadius: n.area ? 12 : "50%", border: ring,
                          background: n.cid ? "#fff" : KIND_COLOURS[n.kind],
                        }}>
                        {n.cid ? <img src={faceIconUrl(n.cid)} alt="" className="h-full w-full" /> : null}
                      </button>
                    );
                  })}
                  {placed.map((p) => p.label && (
                    <span key={`l${p.i}`} className="pointer-events-none absolute whitespace-nowrap rounded-xl border border-white/35 px-2.5 py-0.5"
                      style={{ left: p.label.x, top: p.label.y, font: LABEL_FONT, zIndex: p.i === selected ? 3 : 1,
                        background: p.i === selected ? "#fff" : "rgb(15 15 26 / 0.82)", color: p.i === selected ? "#1b2230" : "#fff" }}>
                      {nameOnMap(sheet.nodes[p.i])}
                    </span>
                  ))}
                  {me && (
                    <svg viewBox="-10 -10 20 20" className="pointer-events-none absolute h-10 w-10" style={{ left: me[0] * cw - 20, top: me[1] * ch - 20, transform: `rotate(${sheet.arrowTurn(here!.yaw)}rad)`, zIndex: 4 }}>
                      <path d="M0 8 L6 -6 L0 -3 L-6 -6 Z" fill="#ea6a9e" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
                    </svg>
                  )}
                </div>
              </div>
              {/* (its edge over the view, not on the map that pans under it) */}
              <div className="pointer-events-none absolute inset-0 z-[5] rounded-3xl border-[3px] border-white/80" />
              {pans && <EdgeArrows ends={ends} page={page} labels={["Pan left", "Pan right"]} />}
            </div>
          ) : (
            <p className="absolute inset-x-0 top-[45%] text-center text-sm text-white/75">This place's map isn't here yet. Its places are in the list.</p>
          )}
        </div>
        {/* the side panel: the place picked, then the list */}
        <div className="flex max-h-[45%] min-h-0 shrink-0 flex-col rounded-[28px] bg-black/45 p-4 md:max-h-none md:w-[min(380px,34vw)]">
          {picked && (
            <div className="mb-3 flex shrink-0 gap-3 md:block">
              <div className="aspect-video w-32 shrink-0 overflow-hidden rounded-xl bg-[#1c2230] md:w-full">
                {picked.picture && <img src={picked.picture} alt="" className="h-full w-full object-cover" />}
              </div>
              <div className="min-w-0 md:mt-3">
                <div className="truncate text-base">{picked.label}</div>
                {picked.sub && <div className="truncate font-jp text-xs text-white/75">{picked.sub}</div>}
                <div className="mt-1 truncate text-xs" style={{ color: ACCENT }}>{cardHint(picked)}</div>
              </div>
            </div>
          )}
          <div className="mb-2 shrink-0 truncate text-xs text-[#8a909c]">{listTitle(sheet, CAMPUS)}</div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {!sheet.nodes.length && <p className="text-sm text-white/60">None yet.</p>}
            {sheet.nodes.map((n, i) => (
              <div key={`${n.id}-${i}`}>
                {n.section && <div className="mb-1.5 mt-3 truncate text-xs text-[#8a909c]">{n.section}</div>}
                <button type="button" ref={(el) => void (rows.current[i] = el)} onPointerEnter={(e) => e.pointerType === "mouse" && pick(i, false)} onClick={() => activate(i)}
                  className={`mb-1.5 flex w-full items-center gap-3 rounded-2xl px-3 py-1.5 text-left ${i === selected ? "bg-game-grad" : n.here ? "bg-white/15" : ""}`}>
                  {n.cid ? (
                    <img src={faceIconUrl(n.cid)} alt="" className="h-7 w-7 shrink-0 rounded-full border-2 bg-white" style={{ borderColor: MEMBER_COLORS[n.cid] ?? "#fff" }} />
                  ) : (
                    <span className="mx-1.5 h-[18px] w-[18px] shrink-0 border-2 border-white" style={{ background: KIND_COLOURS[n.kind], borderRadius: n.area ? 5 : 9 }} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{n.here ? "✓  " : ""}{n.label}{n.area ? "  ›" : ""}</span>
                    {n.sub && <span className="block truncate font-jp text-[11px] text-white/75">{n.sub}</span>}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
