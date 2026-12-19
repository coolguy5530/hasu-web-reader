import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Activity, ArrowDownWideNarrow, ArrowUpNarrowWide, CircleHelp, Film, Filter, Lock, Play, TriangleAlert, X } from "lucide-react";
import { assetUrl, dataUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { MEMBER_NAMES_EN } from "./memberColors";
import { MemberBadge } from "../components/MemberBadge";
import { jstDate } from "./format";

/**
 * Fes×LIVE browser modelled on the game's archive list (スクールアイドルコネクト → アーカイブ;
 * `Tecotec.SchoolConnectArchiveListPresenter` / `View` / `ViewModel` in the 5.1.0 dump):
 *  - a header row at the top of the scrolling list (`archiveHeaderNode`, row 0 of the LoopListView2)
 *    with the filter button (its icon shows whether a filter is set), the sort button (labelled with
 *    the sort field) and the ascending/descending toggle
 *  - the archives two to a row (`LiveArchiveRowItem`: left + right `LiveArchiveItem`); each cell shows
 *    the server's thumbnail (the date is part of the image: `SetRecordDay` blanks the day text), the
 *    name, which scrolls when too long (`TextAutoScroll`), and the playing time as hh:mm:ss / mm:ss
 *    (`SchoolText.ToTimeSpanString`). Tapping a cell enters the live.
 *  - the filter popup (`ArchiveFilterPopup`): live type, the With×MEETS AFTER (only selectable with
 *    With×MEETS chosen, as `UpdateAfterFilterInteractables` does) and, per member,
 *    unspecified / appearing / not appearing, with cancel / reset / OK, kept (`SaveDataStorage`).
 *    Ours on top: data rows (3D viewer, motion recording, video: 指定なし / あり / なし). The popup
 *    keeps the prefab's look (a gradient header, pill section labels, radio rings with a gradient dot);
 *    the list around it has the site's (docs/ui.md).
 *    The game's sort popup (`ArchiveSortPopup`) isn't reproduced: of the server's two fields only
 *    the date applies here (the other is the player's own With Stars), so the button just shows it.
 *  - type tabs above the list (ours): the game shows Fes×LIVE and With×MEETS together under its
 *    ARCHIVES tab, with nothing on a cell to tell them apart, and splits them only in the popup's
 *    LIVE種類 row. The tabs set that same value.
 * The UI isn't in the asset bundles; it ships in the APK's data.unity3d: the screen is scene level28
 * (`SchoolIdolMeetUI`, sprites in sharedassets28), the popups are prefabs in resources.assets.
 * Data: public/data/live_index.json (scripts/build_live_index.py). Archives without an export in
 * the viewer are listed locked, the way the story selector shows parts the reader doesn't have.
 */

type Casting = 0 | 1 | 2; // FilterCharacterCasting: None, Casting, NotCasting
type LiveType = 0 | 1 | 2; // FilterLiveType: None, FesLive, WithMeets
type AfterExist = 0 | 1 | 2; // FilterAfterExist: None, AfterExist, AfterNothing
type Have = 0 | 1 | 2; // the data filters, laid out like FilterAfterExist: any, has it, lacks it
type DataNote = "unlit" | "partlyLit" | "motionGaps" | "noAvatars";

export interface LiveIndexEntry {
  archiveId: string | null;
  name: string;
  liveStart: string | null;
  playingTime: number;
  /** path under /assets/ */
  thumbnail: string | null;
  characters: number[];
  recording: "alst" | "mrs" | null;
  /** 1 Fes×LIVE, 2 With×MEETS (indexes built before With×MEETS were listed have Fes×LIVE only) */
  liveType?: 1 | 2;
  /** a With×MEETS with an AFTER (has_extra) */
  hasAfter?: boolean;
  /** the stream video is in our bucket's archive/hls/ (absent when the build couldn't list it) */
  video?: boolean;
  stage?: number;
  venue?: string;
  /** notes: what the viewer's copy is missing from the game data (build_live_index.py `data_notes`) */
  viewer?: { id: string; songs: number; members: number; notes?: DataNote[] };
  /** One Fes×LIVE held as several lives that evening (枠, 第N部): every slot's archiveId, in start order */
  slots?: string[];
}

interface LiveIndexFile {
  filterableCharacters: { characterId: number; label: string }[];
  sortableFields: { key: string; label: string }[];
  lives: LiveIndexEntry[];
}

interface FilterState {
  liveType: LiveType;
  /** With×MEETS only (the game's other AFTER row, admission, is per player) */
  after: AfterExist;
  characters: Record<number, Casting>;
  /** ours (not in the game): what survives of an archive, each 指定なし / あり / なし like the AFTER row */
  viewer: Have;
  motion: Have;
  video: Have;
}

const STORAGE_KEY = "live-browser:list";

/** UI language, flipped with the header's EN / 日本語 button (archive names stay as the game wrote them). */
type Lang = "ja" | "en";
const LANG_KEY = "live-browser:lang";

const STRINGS = {
  ja: {
    archive: "アーカイブ",
    viewerCount: (n: number, total: number) => `${total}件中${n}件が3Dビューア対応`,
    count: (n: number) => `${n}件`,
    filter: "絞り込み",
    byDate: "日付順",
    newestFirst: "降順（新しい順）",
    oldestFirst: "昇順（古い順）",
    empty: "該当するアーカイブはありません。",
    clearFilter: "絞り込みを解除",
    loading: "読み込み中…",
    loadError: (e: string) => `アーカイブ一覧を読み込めませんでした: ${e}`,
    retry: "再読み込み",
    close: "閉じる",
    closeTip: "閉じる (Esc)",
    nowViewing: "視聴中",
    reset: "リセット",
    cancel: "キャンセル",
    ok: "OK",
    liveType: "LIVE種類",
    type: "種類",
    tabAll: "すべて",
    any: "指定なし",
    afterRow: "AFTER",
    afterYes: "あり",
    afterNo: "なし",
    afterTip: "With×MEETSを選ぶと絞り込めます",
    afterBadgeTip: "With×MEETS AFTERあり（3Dビューアでは録画に含まれています）",
    members: "出演メンバー",
    appears: "出演",
    absent: "非出演",
    dataSection: "データ",
    have: "あり",
    haveNot: "なし",
    dataViewer: "3Dビューア",
    dataMotion: "モーション",
    dataVideo: "映像",
    dataViewerTip: "3Dビューアで見られるか",
    dataMotionTip: "モーション記録（ALST・MRS）が残っているか。3Dビューア対応のものはすべてあり",
    dataVideoTip: "配信の映像が残っているか（不明なものはどちらにも入りません）",
    stage: (venue: string) => `ステージ: ${venue}`,
    badge: { viewer: "3D", motion: "モーションあり", video: "映像のみ", none: "視聴不可", unknown: "状況不明" },
    tipViewer: (songs: number, members: number) =>
      members === 0 ? "3Dビューア対応（3Dの出演なし・部屋と音声のみ）" : songs ? `3Dビューア対応（${songs}曲・${members}人）` : `3Dビューア対応（${members}人）`,
    tipMotion: (kind: string, video?: boolean) =>
      `3Dビューア未対応（${kind}のモーション記録あり${video ? "・映像あり" : ""}）`,
    tipVideo: "映像のみ（モーション記録なし）",
    tipNone: "視聴不可（モーション記録・映像なし）",
    tipUnknown: "3Dビューア未対応（モーション記録なし・映像の有無は不明）",
    // noAvatars: tipViewer already says so
    noteTip: { unlit: "ライブの照明データなし", partlyLit: "一部の照明は別ステージのもの", motionGaps: "モーション記録の一部が欠落", noAvatars: "" },
    dialog: "アーカイブ",
    switchLang: "EN",
    switchLangTip: "Switch to English",
    memberName: (_id: number, label: string) => label,
  },
  en: {
    archive: "Archive",
    viewerCount: (n: number, total: number) => `${n} of ${total} in the 3D choreo viewer`,
    count: (n: number) => `${n} ${n === 1 ? "live" : "lives"}`,
    filter: "Filter",
    byDate: "By date",
    newestFirst: "Newest first",
    oldestFirst: "Oldest first",
    empty: "No archives match.",
    clearFilter: "Clear the filter",
    loading: "Loading…",
    loadError: (e: string) => `Couldn't load the live list: ${e}`,
    retry: "Try again",
    close: "Close",
    closeTip: "Close (Esc)",
    nowViewing: "Now viewing",
    reset: "Reset",
    cancel: "Cancel",
    ok: "OK",
    liveType: "Live type",
    type: "Type",
    tabAll: "All",
    any: "Any",
    afterRow: "AFTER",
    afterYes: "Has one",
    afterNo: "None",
    afterTip: "Choose With×MEETS to filter by its AFTER",
    afterBadgeTip: "Has a With×MEETS AFTER (in the 3D viewer it's part of the recording)",
    members: "Members",
    appears: "Appears",
    absent: "Doesn't",
    dataSection: "Data",
    have: "Yes",
    haveNot: "No",
    dataViewer: "3D viewer",
    dataMotion: "Motion",
    dataVideo: "Video",
    dataViewerTip: "Whether it's in the 3D viewer",
    dataMotionTip: "Whether a motion recording (ALST or MRS) survives; everything in the 3D viewer has one",
    dataVideoTip: "Whether the stream video survives (lives where that isn't known match neither)",
    stage: (venue: string) => `Stage: ${venue}`,
    badge: { viewer: "3D", motion: "Motion", video: "Video only", none: "Not available", unknown: "Status unknown" },
    tipViewer: (songs: number, members: number) =>
      members === 0 ? "In the 3D viewer: nobody on screen in 3D, the room and sound only"
        : songs ? `${songs} songs · ${members} members in the 3D viewer` : `${members} members in the 3D viewer`,
    tipMotion: (kind: string, video?: boolean) =>
      `Not in the viewer yet (there's an ${kind} motion recording to export${video ? "; the stream video survives too" : ""})`,
    tipVideo: "Video only: the stream video survives, but no motion recording",
    tipNone: "Not available: no motion recording or video",
    tipUnknown: "Not in the viewer (no motion recording; whether the video survives isn't known)",
    noteTip: {
      unlit: "No song lighting in the game data",
      partlyLit: "Some lighting comes from another stage",
      motionGaps: "Parts of the motion recording are missing",
      noAvatars: "",
    },
    dialog: "Live archive",
    switchLang: "日本語",
    switchLangTip: "日本語に切り替え",
    memberName: (id: number, label: string) => MEMBER_NAMES_EN[id] ?? label,
  },
};
type Strings = (typeof STRINGS)["ja"];

function loadLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "ja";
  } catch {
    return "ja";
  }
}
const EMPTY_FILTER: FilterState = { liveType: 0, after: 0, characters: {}, viewer: 0, motion: 0, video: 0 };

/** The list's type tabs, in the popup's order (LiveTypeFilterItem: 指定なし, With×MEETS, Fes×LIVE). */
const LIVE_TYPE_TABS: LiveType[] = [0, 2, 1];
const LIVE_TYPE_NAMES = ["", "Fes×LIVE", "With×MEETS"];

/** The AFTER row only applies to With×MEETS (UpdateAfterFilterInteractables), so other types clear it. */
function withLiveType(f: FilterState, liveType: LiveType): FilterState {
  return { ...f, liveType, after: liveType === 2 ? f.after : 0 };
}

type Stored = { filter: FilterState; descending: boolean };
/** The saved choice, field by field over the defaults, so an older or hand-edited value can't break the page. */
function loadStored(): Stored {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
    const f = typeof s.filter === "object" && s.filter ? s.filter : {};
    const characters = typeof f.characters === "object" && f.characters ? f.characters : {};
    const tri = (v: unknown) => ([0, 1, 2].includes(v as number) ? (v as 0 | 1 | 2) : 0);
    return {
      filter: {
        liveType: tri(f.liveType),
        after: tri(f.after),
        characters,
        // `viewerOnly: true` is how the 3D viewer filter was saved before the data rows
        viewer: f.viewerOnly === true ? 1 : tri(f.viewer),
        motion: tri(f.motion),
        video: tri(f.video),
      },
      descending: s.descending !== false,
    };
  } catch {
    return { filter: EMPTY_FILTER, descending: true };
  }
}

let indexPromise: Promise<LiveIndexFile> | null = null;
export function loadLiveIndex(): Promise<LiveIndexFile> {
  if (!indexPromise) {
    indexPromise = fetch(dataUrl("live_index.json")).then((r) => {
      if (!r.ok) throw new Error(`live_index.json: HTTP ${r.status}`);
      return r.json() as Promise<LiveIndexFile>;
    });
    indexPromise.catch(() => {
      indexPromise = null;
    });
  }
  return indexPromise;
}

/** SchoolText.ToTimeSpanString: "hh:mm:ss" from an hour on, else "mm:ss". */
function timeSpan(seconds: number): string {
  const s = Math.floor(seconds);
  const p = (n: number) => String(n).padStart(2, "0");
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  return hh >= 1 ? `${p(hh)}:${p(mm)}:${p(s % 60)}` : `${p(mm)}:${p(s % 60)}`;
}

function isFiltering(f: FilterState): boolean {
  return f.liveType !== 0 || f.viewer !== 0 || f.motion !== 0 || f.video !== 0 || Object.values(f.characters).some((c) => c !== 0);
}

/** 1 = must have it, 2 = must lack it; `has` undefined (not known) fails both. */
function haveMatches(want: Have, has: boolean | undefined): boolean {
  return want === 0 || (has !== undefined && has === (want === 1));
}

function matches(live: LiveIndexEntry, f: FilterState): boolean {
  if (!haveMatches(f.viewer, !!live.viewer)) return false;
  if (!haveMatches(f.motion, !!live.recording || !!live.viewer)) return false;
  if (!haveMatches(f.video, live.video)) return false;
  if (f.liveType !== 0 && (live.liveType ?? 1) !== f.liveType) return false;
  if (f.liveType === 2 && !haveMatches(f.after, !!live.hasAfter)) return false;
  for (const [cid, casting] of Object.entries(f.characters)) {
    const appears = live.characters.includes(Number(cid));
    if ((casting === 1 && !appears) || (casting === 2 && appears)) return false;
  }
  return true;
}

/** One observer for every scrolling name in the list (there are hundreds), each entry in order (the last one wins). */
let marqueeObserver: IntersectionObserver | null = null;
const marqueeWatchers = new Map<Element, (visible: boolean) => void>();
function watchVisible(el: Element, onChange: (visible: boolean) => void): () => void {
  marqueeObserver ??= new IntersectionObserver((entries) => {
    for (const e of entries) marqueeWatchers.get(e.target)?.(e.isIntersecting);
  });
  marqueeWatchers.set(el, onChange);
  marqueeObserver.observe(el);
  return () => {
    marqueeWatchers.delete(el);
    marqueeObserver?.unobserve(el);
  };
}

/**
 * The game's TextAutoScroll: when the name is wider than its box, hold for initWaitTime (3 s), then
 * scroll it left by its width plus `space` (50 px) over scrollSeconds (10 s) and loop, with a
 * second copy following so the text wraps round. (The prefab may override those defaults.)
 * `textClassName` goes on the text itself (an underline set on the box doesn't reach into the flex track).
 */
function MarqueeText({ text, className, textClassName = "" }: { text: string; className?: string; textClassName?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const span = textRef.current;
    if (!box || !span) return;
    const measure = () => setOverflow(span.scrollWidth > box.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    // the JP web font changes the width once it arrives
    let live = true;
    document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [text]);
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    let live = true;
    document.fonts?.ready.then(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);
  // only names on screen scroll: hundreds of With×MEETS titles are too long for their cells, and that many
  // endless animations made scrolling the list stutter on phones
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !overflow) return;
    return watchVisible(box, setVisible);
  }, [overflow]);
  useEffect(() => {
    const track = trackRef.current;
    const span = textRef.current;
    if (!overflow || !visible || !track || !span || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const SPACE = 50;
    const WAIT = 3;
    const SCROLL = 10;
    const width = span.scrollWidth + SPACE;
    const anim = track.animate(
      [
        { transform: "translateX(0)", offset: 0 },
        { transform: "translateX(0)", offset: WAIT / (WAIT + SCROLL) },
        { transform: `translateX(${-width}px)`, offset: 1 },
      ],
      { duration: (WAIT + SCROLL) * 1000, iterations: Infinity, easing: "linear" },
    );
    return () => anim.cancel();
  }, [overflow, visible, text, fontsReady]);
  return (
    <div ref={boxRef} className={`overflow-hidden whitespace-nowrap ${className ?? ""}`} title={text}>
      <div ref={trackRef} className="inline-flex">
        <span ref={textRef} className={textClassName}>
          {text}
        </span>
        {overflow && (
          <span aria-hidden="true" className={textClassName} style={{ marginLeft: 50 }}>
            {text}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * What we have of an archive, best first: exported to the 3D viewer; a motion recording (ALST/MRS)
 * not exported yet; only the stream video; nothing. "unknown" when the index has no `video` field
 * (the build couldn't list the bucket), so no claim is made about the video either way.
 */
type LiveStatus = "viewer" | "motion" | "video" | "none" | "unknown";

function liveStatus(live: LiveIndexEntry): LiveStatus {
  if (live.viewer) return "viewer";
  if (live.recording) return "motion";
  if (live.video === undefined) return "unknown";
  return live.video ? "video" : "none";
}

const STATUS_ICON: Record<LiveStatus, typeof Play> = { viewer: Play, motion: Activity, video: Film, none: Lock, unknown: CircleHelp };

/**
 * A flat label under the name: what we have of the live, or 視聴中 / Now viewing for the live on screen, with a
 * warning when the viewer's copy has gaps.
 */
function StatusLabel({ status, current, notes, t }: { status: LiveStatus; current: boolean; notes?: DataNote[]; t: Strings }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className={`inline-flex items-center gap-1 font-jp font-semibold ${current ? "text-action" : status === "viewer" ? "text-fg" : "text-muted"}`}>
      {!current && <Icon className="h-3 w-3 shrink-0" aria-hidden />}
      {current ? t.nowViewing : t.badge[status]}
      {status === "viewer" && !!notes?.length && <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden />}
    </span>
  );
}

/** The site's focus ring (docs/ui.md: `action`). */
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
/** The list's buttons: small radius, 44 px on touch screens. */
const CONTROL = `inline-flex h-9 items-center gap-1.5 rounded-md border px-3 font-jp text-xs transition-colors touch:h-11 disabled:opacity-40 ${FOCUS} focus-visible:outline-offset-2`;
const ICON_BUTTON = `flex h-10 w-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-fg touch:h-11 touch:w-11 ${FOCUS}`;

function statusTip(live: LiveIndexEntry, status: LiveStatus, t: Strings): string {
  switch (status) {
    case "viewer":
      return [t.tipViewer(live.viewer!.songs, live.viewer!.members), ...(live.viewer!.notes ?? []).map((n) => t.noteTip[n])]
        .filter(Boolean)
        .join("\n");
    case "motion":
      return t.tipMotion(live.recording === "alst" ? "ALST" : "MRS", live.video);
    case "video":
      return t.tipVideo;
    case "none":
      return t.tipNone;
    case "unknown":
      return t.tipUnknown;
  }
}

/** onReturn: clicking the live already on screen just closes the browser instead of reloading it. */
function ArchiveCell({ live, current, onReturn, t }: { live: LiveIndexEntry; current: boolean; onReturn?: () => void; t: Strings }) {
  const status = liveStatus(live);
  const available = status === "viewer";
  const tip = [
    live.name,
    jstDate(live.liveStart),
    live.venue && t.stage(live.venue),
    live.hasAfter && t.afterBadgeTip,
    statusTip(live, status, t),
  ]
    .filter(Boolean)
    .join("\n");
  // cells off screen skip layout and paint (369 of them, most With×MEETS); the size is a phone's cell until measured
  const lazy = "[contain-intrinsic-size:auto_9rem] [content-visibility:auto]";
  const body = (
    <>
      {/* the game's thumbnail, the date drawn into it; the live on screen outlined */}
      <div className="relative overflow-hidden rounded-lg bg-surface" style={{ aspectRatio: "480 / 270" }}>
        {live.thumbnail ? (
          <img
            src={assetUrl(`/assets/${live.thumbnail}`)}
            alt=""
            loading="lazy"
            decoding="async"
            className={`absolute inset-0 h-full w-full object-cover ${available ? "" : "opacity-50 grayscale"}`}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-xs tabular-nums text-muted">{jstDate(live.liveStart)}</div>
        )}
        {/* inside the picture (an `action` line with a gap of the page): the cell's paint containment (`lazy`) would
            clip an outline drawn outside it */}
        {current && <span aria-hidden className="absolute inset-0 rounded-lg shadow-[inset_0_0_0_2px_theme(colors.action),inset_0_0_0_4px_theme(colors.ink)]" />}
      </div>
      <MarqueeText
        text={live.name}
        // pb: room for the hover underline inside the clipping box
        className={`mt-2 pb-0.5 font-jp text-[13px] font-semibold leading-snug sm:text-sm ${available ? "text-fg" : "text-muted"}`}
        textClassName={available ? "underline-offset-2 group-hover:underline" : ""}
      />
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted">
        <StatusLabel status={status} current={current} notes={live.viewer?.notes} t={t} />
        <span className="font-mono tabular-nums">{timeSpan(live.playingTime)}</span>
        {live.hasAfter && (
          // the cell's アフター icon (LiveArchiveItemModel.GetAfterType; the game's watch/no-watch split is
          // the player's own admission, so only "has one" is shown)
          <span title={t.afterBadgeTip} className="ml-auto rounded-sm border border-line px-1 text-[10px] font-semibold leading-[14px] tracking-wide">
            AFTER
          </span>
        )}
      </div>
    </>
  );
  if (!available) {
    return (
      <div aria-disabled="true" title={tip} className={`cursor-not-allowed ${lazy}`}>
        {body}
      </div>
    );
  }
  return (
    <a
      href={`?live=${encodeURIComponent(live.viewer!.id)}`}
      title={tip}
      aria-current={current ? "page" : undefined}
      data-live={live.viewer!.id}
      onClick={
        current && onReturn
          ? (e) => {
              e.preventDefault();
              onReturn();
            }
          : undefined
      }
      className={`group block rounded-lg ${FOCUS} focus-visible:outline-offset-4 ${lazy}`}
    >
      {body}
    </a>
  );
}

/**
 * Every GradientColor in the game's archive list and its popups runs left #65defc to right #938aff.
 * Here only the filter popup has it (header, OK button, the radio buttons' dot: the user kept the popup's
 * game look); the list around it uses the site's periwinkle `action`. The players fill their controls with it too.
 */
const GAME_GRADIENT = "bg-action-gradient";

/** The popup's section labels (スクコネ, 出演者): a #73a1ff pill with white text. */
function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="mb-1.5 mt-3 inline-block rounded-full bg-[#73a1ff] px-3 py-0.5 font-jp text-[11px] font-bold text-white first:mt-1">{children}</div>;
}

/**
 * CommonRadioButton row: label + options, each a ring holding a gradient dot when on (the game's ring is
 * #e7e9ea on white; slate here on the dark theme). Equal columns from sm up; on narrow phones an option
 * that doesn't fit (With×MEETS) wraps to a second line rather than squeezing its neighbours.
 */
function RadioRow<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: ReactNode;
  value: T;
  options: { value: T; label: string; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex items-center gap-2 py-1">
      <div id={labelId} className="w-16 shrink-0 font-jp text-xs text-slate-300 sm:w-20">
        {label}
      </div>
      <div className="flex flex-1 flex-wrap gap-x-1" role="radiogroup" aria-labelledby={labelId}>
        {options.map((o) => {
          const on = value === o.value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={o.disabled}
              title={o.title}
              onClick={() => onChange(o.value)}
              className={`group/radio flex flex-1 basis-auto items-center gap-1.5 whitespace-nowrap rounded-full px-1 py-1 text-left font-jp text-[11px] transition sm:basis-0 disabled:cursor-not-allowed disabled:opacity-35 ${
                on ? "text-white" : "text-slate-300 enabled:hover:text-white"
              }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition ${
                  on ? "border-slate-200" : "border-slate-600 group-enabled/radio:group-hover/radio:border-slate-400"
                }`}
              >
                {on && <span className={`h-2 w-2 rounded-full ${GAME_GRADIENT}`} />}
              </span>
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Popup({
  title,
  children,
  onOk,
  onReset,
  onCancel,
  t,
}: {
  title: string;
  children: ReactNode;
  onOk: () => void;
  onReset: () => void;
  onCancel: () => void;
  t: Strings;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return (
    // the game's ArchiveFilterPopup, look and all (kept when the rest of the list was redone: docs/ui.md)
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-3" onClick={onCancel}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#111723] shadow-2xl outline-none"
      >
        {/* HeaderArea: the gradient, with title_deco_01's faint white diamonds on the left */}
        <div className={`relative flex items-center justify-center overflow-hidden py-2.5 ${GAME_GRADIENT}`}>
          <span aria-hidden className="absolute -left-4 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span aria-hidden className="absolute left-5 top-1/2 h-12 w-12 -translate-y-1/2 rotate-45 bg-white/10" />
          <span aria-hidden className="absolute left-14 -top-7 h-12 w-12 rotate-45 bg-white/[0.07]" />
          <span className="relative font-jp text-sm font-bold text-white drop-shadow-sm">{title}</span>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-2">{children}</div>
        <div className="grid grid-cols-3 gap-2 border-t border-slate-800 px-4 py-2.5 font-jp text-xs">
          {/* ButtonArea, in the game's order */}
          <button type="button" onClick={onCancel} className="rounded-full border border-slate-600 py-1.5 text-slate-200 hover:bg-slate-800">
            {t.cancel}
          </button>
          <button type="button" onClick={onReset} className="rounded-full border border-slate-600 py-1.5 text-slate-200 hover:bg-slate-800">
            {t.reset}
          </button>
          <button type="button" onClick={onOk} className={`rounded-full py-1.5 font-bold text-white shadow hover:brightness-110 ${GAME_GRADIENT}`}>
            {t.ok}
          </button>
        </div>
      </div>
    </div>
  );
}

interface LiveBrowserProps {
  open: boolean;
  /** the live on screen, marked and scrolled to */
  currentLiveId: string | null;
  /** omitted when the browser is the whole page (no live chosen yet) */
  onClose?: () => void;
}

export default function LiveBrowser({ open, currentLiveId, onClose }: LiveBrowserProps) {
  const [index, setIndex] = useState<LiveIndexFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stored, setStored] = useState<Stored>(loadStored);
  const [popup, setPopup] = useState<"filter" | null>(null);
  const [draftFilter, setDraftFilter] = useState<FilterState>(EMPTY_FILTER);
  const { filter, descending } = stored;
  const [lang, setLang] = useState<Lang>(loadLang);
  const t = STRINGS[lang];
  const toggleLang = useCallback(() => {
    const next: Lang = lang === "ja" ? "en" : "ja";
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      // storage blocked or full: the choice just lasts for this page
    }
    setLang(next);
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // storage blocked or full: the filter and sort just last for this page
    }
  }, [stored]);

  // `attempt`: the error's Try again loads it once more (a failed load isn't cached: loadLiveIndex)
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || index) return;
    setError(null);
    loadLiveIndex().then(setIndex, (e) => setError(String(e)));
  }, [open, index, attempt]);

  // Japanese: the server's own label for the field; English: ours
  const sortLabel =
    lang === "ja" ? (index?.sortableFields.find((f) => f.key === "live_start_time")?.label ?? t.byDate) : t.byDate;
  const shown = useMemo(() => {
    if (!index) return [];
    const list = index.lives.filter((l) => matches(l, filter));
    // the only usable sort field is live_start_time (star_count is the player's own With Stars)
    const startMs = (l: LiveIndexEntry) => (l.liveStart ? Date.parse(l.liveStart) : 0);
    list.sort((a, b) => (descending ? startMs(b) - startMs(a) : startMs(a) - startMs(b)));
    return list;
  }, [index, filter, descending]);
  // each type tab's count under the rest of the filter
  const typeCounts = useMemo(
    () =>
      LIVE_TYPE_TABS.map((liveType) => (index ? index.lives.filter((l) => matches(l, { ...filter, liveType })).length : 0)),
    [index, filter],
  );
  const viewerCount = index?.lives.filter((l) => l.viewer).length ?? 0;

  // Focus moves into the browser while it's open and goes back to the opener when it closes.
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) {
      openerRef.current = document.activeElement as HTMLElement | null;
      dialogRef.current?.focus({ preventScroll: true });
      return;
    }
    setPopup(null);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
  }, [open]);

  // Scroll the live on screen into view once the list is there.
  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !index || !currentLiveId) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-live="${CSS.escape(currentLiveId)}"]`);
    el?.scrollIntoView({ block: "center" });
  }, [open, index, currentLiveId]);

  // Esc closes the popup, then the browser; Tab stays inside the dialog. (The viewer behind it turns
  // its own shortcuts off while the browser is open.)
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const popupRef = useRef(popup);
  popupRef.current = popup;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (popupRef.current) setPopup(null);
        else onCloseRef.current?.();
        e.preventDefault();
      } else if (e.key === "Tab" && dialogRef.current) {
        const root = dialogRef.current.querySelector<HTMLElement>('[role="dialog"]') ?? dialogRef.current; // the popup, if open
        const items = [...root.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const inside = root.contains(document.activeElement);
        if (e.shiftKey && (!inside || document.activeElement === first || document.activeElement === root)) {
          last.focus();
          e.preventDefault();
        } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
          first.focus();
          e.preventDefault();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // A new filter is a different list: start it from the top, not at the old scroll offset.
  const applyFilter = useCallback((f: FilterState) => {
    setStored((s) => ({ ...s, filter: f }));
    listRef.current?.scrollTo({ top: 0 });
  }, []);

  const openFilter = useCallback(() => {
    setDraftFilter(filter);
    setPopup("filter");
  }, [filter]);

  if (!open) return null;

  const filtering = isFiltering(filter);
  const standalone = !onClose;
  const Title = standalone ? "h1" : "h2";

  return (
    // no blur behind the panel: it's opaque, and the dimmed live around it needs none
    <div className={`fixed inset-0 z-50 flex justify-center ${standalone ? "bg-ink" : "bg-black/70"}`} onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t.dialog}
        lang={lang}
        onClick={(e) => e.stopPropagation()}
        // the whole page is wider (more columns); over a live it leaves the live showing on either side
        className={`relative flex h-full w-full flex-col bg-ink text-fg outline-none ${standalone ? "max-w-6xl" : "max-w-4xl md:border-x md:border-line"}`}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-1.5 py-1 sm:px-2.5">
          {standalone && <HomeLink size={18} className={ICON_BUTTON} />}
          {/* the tabs below name both types, so the title stands alone; the page's heading only when it is the page */}
          <Title className={`font-jp text-base font-bold ${standalone ? "" : "pl-2.5"}`}>{t.archive}</Title>
          <span className="hidden min-w-0 truncate font-jp text-xs text-muted sm:inline">{index && t.viewerCount(viewerCount, index.lives.length)}</span>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={toggleLang}
              className={`h-10 min-w-10 rounded-md px-3 font-jp text-xs touch:min-w-11 text-muted transition-colors hover:bg-surface hover:text-fg touch:h-11 ${FOCUS}`}
              lang={lang === "ja" ? "en" : "ja"}
              title={t.switchLangTip}
              aria-label={t.switchLangTip}
            >
              {t.switchLang}
            </button>
            {onClose && (
              <button type="button" onClick={onClose} className={ICON_BUTTON} aria-label={t.close} title={t.closeTip}>
                <X size={20} />
              </button>
            )}
          </div>
        </header>

        {/* scroll-pt: focus and scrollIntoView keep cells clear of the pinned type tabs */}
        <div ref={listRef} className="flex-1 scroll-pt-14 overflow-y-auto overscroll-contain px-3 pb-8 sm:px-4">
          {/* The viewer's own: the game lists both types together and splits them only in the filter
              popup's LIVE種類. These tabs set that same value, the chosen one underlined. */}
          <div role="radiogroup" aria-label={t.liveType} className="sticky top-0 z-10 -mx-3 flex border-b border-line bg-ink px-3 sm:-mx-4 sm:px-4">
            {LIVE_TYPE_TABS.map((liveType, i) => {
              const active = filter.liveType === liveType;
              return (
                <button
                  key={liveType}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => applyFilter(withLiveType(filter, liveType))}
                  // sized by their labels (With×MEETS is the longest), so the three fit a 320 px phone on one line
                  className={`relative flex h-12 flex-auto items-center justify-center gap-1 whitespace-nowrap px-1 font-jp text-sm transition-colors sm:gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action sm:flex-none sm:px-4 ${
                    active ? "font-semibold text-fg" : "text-muted hover:text-fg"
                  }`}
                >
                  {LIVE_TYPE_NAMES[liveType] || t.tabAll}
                  {index && <span className="text-xs font-normal tabular-nums text-muted">{typeCounts[i]}</span>}
                  {active && <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-action" />}
                </button>
              );
            })}
          </div>
          {/* archiveHeaderNode: the list's first row */}
          <div className="flex items-center gap-2 py-3">
            <span className="font-jp text-xs tabular-nums text-muted">{index ? t.count(shown.length) : ""}</span>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={openFilter}
                disabled={!index}
                // the game swaps the button's background while a filter is set (FilterBackgroundImage); here the outline
                // and the icon fill in `action`
                className={`${CONTROL} ${filtering ? "border-action font-semibold text-action" : "border-line text-fg enabled:hover:border-muted"}`}
              >
                <Filter size={14} fill={filtering ? "currentColor" : "none"} aria-hidden />
                {t.filter}
              </button>
              {/* the sort field (the only one that applies) and its direction, one button */}
              <button
                type="button"
                onClick={() => setStored((s) => ({ ...s, descending: !s.descending }))}
                aria-pressed={descending}
                className={`${CONTROL} border-line text-fg hover:border-muted`}
                title={descending ? t.newestFirst : t.oldestFirst}
              >
                {descending ? <ArrowDownWideNarrow size={14} aria-hidden /> : <ArrowUpNarrowWide size={14} aria-hidden />}
                {sortLabel}
                <span className="sr-only">, {t.newestFirst}</span>
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="my-6 border-l-2 border-action pl-3 font-jp text-sm text-fg">
              {t.loadError(error)}{" "}
              <button
                type="button"
                onClick={() => {
                  // the button goes with the error: keep focus in the list
                  dialogRef.current?.focus({ preventScroll: true });
                  setAttempt((a) => a + 1);
                }}
                className={`font-medium underline decoration-muted underline-offset-4 hover:decoration-fg ${FOCUS}`}>
                {t.retry}
              </button>
            </div>
          )}
          {!index && !error && (
            <div role="status" className="py-6 font-jp text-sm text-muted">
              {t.loading}
            </div>
          )}
          {index && shown.length === 0 && (
            <div className="py-12 text-center font-jp text-sm text-muted">
              {t.empty}
              {filtering && (
                <div className="mt-4">
                  <button type="button" onClick={() => applyFilter(EMPTY_FILTER)} className={`${CONTROL} border-line text-fg hover:border-muted`}>
                    {t.clearFilter}
                  </button>
                </div>
              )}
            </div>
          )}
          {/* as many columns as fit a 184 px thumbnail, and always at least two (a 320 px phone's cells are narrower) */}
          <div
            className="grid gap-x-2 gap-y-5 sm:gap-x-3"
            style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(184px, calc(50% - 6px)), 1fr))" }}
          >
            {shown.map((l) => (
              <ArchiveCell
                key={l.archiveId ?? l.viewer?.id ?? l.name}
                live={l}
                current={!!currentLiveId && l.viewer?.id === currentLiveId}
                onReturn={onClose}
                t={t}
              />
            ))}
          </div>
        </div>

        {popup === "filter" && index && (
          <Popup
            title={t.filter}
            t={t}
            onCancel={() => setPopup(null)}
            onReset={() => setDraftFilter(EMPTY_FILTER)}
            onOk={() => {
              applyFilter(draftFilter);
              setPopup(null);
            }}
          >
            <SectionLabel>{t.liveType}</SectionLabel>
            <RadioRow
              label={t.type}
              value={draftFilter.liveType}
              onChange={(v) => setDraftFilter((f) => withLiveType(f, v))}
              options={LIVE_TYPE_TABS.map((value) => ({ value, label: LIVE_TYPE_NAMES[value] || t.any }))}
            />
            <RadioRow
              label={t.afterRow}
              value={draftFilter.after}
              onChange={(v) => setDraftFilter((f) => ({ ...f, after: v }))}
              options={([[0, t.any], [1, t.afterYes], [2, t.afterNo]] as [AfterExist, string][]).map(([value, label]) => ({
                value, label, disabled: draftFilter.liveType !== 2, title: draftFilter.liveType !== 2 ? t.afterTip : undefined,
              }))}
            />
            <SectionLabel>{t.dataSection}</SectionLabel>
            {(
              [
                ["viewer", t.dataViewer, t.dataViewerTip],
                ["motion", t.dataMotion, t.dataMotionTip],
                ["video", t.dataVideo, t.dataVideoTip],
              ] as const
            ).map(([key, label, tip]) => (
              <RadioRow
                key={key}
                label={<span title={tip}>{label}</span>}
                value={draftFilter[key]}
                onChange={(v) => setDraftFilter((f) => ({ ...f, [key]: v }))}
                options={([[0, t.any], [1, t.have], [2, t.haveNot]] as [Have, string][]).map(([value, label]) => ({ value, label, title: tip }))}
              />
            ))}
            <SectionLabel>{t.members}</SectionLabel>
            {index.filterableCharacters.map((c) => (
              <RadioRow
                key={c.characterId}
                label={
                  <span className="flex items-center gap-1.5">
                    <MemberBadge characterId={c.characterId} decorative />
                    {t.memberName(c.characterId, c.label)}
                  </span>
                }
                value={draftFilter.characters[c.characterId] ?? 0}
                onChange={(v) => setDraftFilter((f) => ({ ...f, characters: { ...f.characters, [c.characterId]: v } }))}
                options={[
                  { value: 0 as Casting, label: t.any },
                  { value: 1 as Casting, label: t.appears },
                  { value: 2 as Casting, label: t.absent },
                ]}
              />
            ))}
          </Popup>
        )}

      </div>
    </div>
  );
}
