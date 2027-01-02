import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChatLog, cssColor, parseBody, type ChatRecord, type EmojiSheet } from "./chat";

/**
 * The game's chat panel (#1042, docs/live-viewer.md, "The game's chat"): sharedassets14.assets' ChatView in the live's
 * menu, drawn in the game's canvas units. `--u` is CSS pixels per unit: the canvas is 1920 × 1080, scaled to fit
 * (CanvasScaler Expand), so over a landscape picture it's min(width / 1920, height / 1080), and under the picture on an
 * upright phone (1080 × 1920) width / 1080.
 *
 * - side: the landscape menu, a column 711 wide on the picture's right (MenuSize), #222222 at 80% with its left
 *   corners rounded 40 (MenuBackground);
 * - bottom: an upright live's, over the bottom 1050 of its 1080 × 1920 picture (MenuSize), the same background with
 *   its top corners rounded;
 * - below: an upright phone's, the width of the screen under the picture (TImelineMenuArea), no background of its own.
 *
 * Its header is the menu's two tab rows (CategoryTab 90, the chat's ChatTab 75 on #646464); then the log: rows 20
 * apart from 20 down (ChatLogListViewHandler.AlignNodes), each tab its own log of the last 20 (ChatLogModel).
 */

const UI = (base: string, name: string) => `${base}/chat/ui/${name}.webp`;
const u = (n: number) => `calc(var(--u) * ${n})`;

type Tab = "timeline" | "comment" | "gift";
// the chat category's tabs (ChatTab); メッセージカード is left out: the archive kept no message cards
const TABS: [Tab, string][] = [
  ["timeline", "タイムライン"],
  ["comment", "コメント"],
  ["gift", "ギフト"],
];

// TMP's sizes for the chat's Noto Sans JP (point size 40, line height 57.92, ascent 46.4) at 26: a line 57.92 × 26 / 40
// plus ChatCommentNodeView's lineSpacing 44 (hundredths of an em); an emoji glyph (120 high, advance 132, bearing 90,
// glyph scale 1.5) drawn as high as the font's ascent × 1.5, as TMP scales a sprite asset without face info
const FONT = 26;
const LINE = (57.92 * FONT) / 40 + 0.44 * FONT;
const EMOJI_H = ((46.4 * FONT) / 40) * 1.5;
// a baked icon's picture: (580 + 2 × 92) / 580 of the 70-unit icon (export_chat.py ICON_SPAN)
const ICON_SIZE = (70 * 764) / 580;

export function ChatPanel({ records, emoji, time, seekCount, lift = 0, base, layout, onClose }: {
  records: ChatRecord[];
  emoji: EmojiSheet | null;
  /** The viewer's clock, seconds on the archive video's. */
  time: number;
  /** Bumped on every seek: the logs start over from there. */
  seekCount: number;
  /** Pixels to keep clear at the bottom (full screen's and a phone's play bar over the picture). */
  lift?: number;
  /** The live assets' base (ASSET_BASE). */
  base: string;
  layout: "side" | "bottom" | "below";
  onClose?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("timeline");
  const logs = useMemo(
    () => ({
      timeline: new ChatLog(records),
      comment: new ChatLog(records.filter((r) => r.type === "comment")),
      gift: new ChatLog(records.filter((r) => r.type === "gift")),
    }),
    [records],
  );
  const [, bump] = useState(0);
  const seenSeek = useRef(seekCount);
  useEffect(() => {
    // every tab's log follows the clock, so a tab shows its own last 20 when picked
    const seeked = seekCount !== seenSeek.current;
    seenSeek.current = seekCount;
    let changed = false;
    for (const l of Object.values(logs)) changed = l.update(time, seeked) || changed;
    if (changed) bump((n) => n + 1);
  }, [logs, time, seekCount]);
  const log = logs[tab].log;

  // the newest stays in view unless you've scrolled up; then the round button (ScrollToEndButton) brings you back
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && atEnd) el.scrollTop = el.scrollHeight;
  }, [log, atEnd, tab]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight < 4);
  };

  const side = layout === "side";
  const bottom = layout === "bottom";
  return (
    <div
      className={
        side
          ? "pointer-events-auto absolute inset-y-0 right-0 flex flex-col overflow-hidden"
          : bottom
            ? "pointer-events-auto absolute inset-x-0 bottom-0 flex flex-col overflow-hidden"
            : "flex h-full flex-col"
      }
      style={{
        width: side ? u(711) : undefined,
        height: bottom ? u(1050) : undefined,
        background: side || bottom ? "rgb(34 34 34 / 0.8)" : undefined,
        borderTopLeftRadius: side || bottom ? u(40) : undefined,
        borderBottomLeftRadius: side ? u(40) : undefined,
        borderTopRightRadius: bottom ? u(40) : undefined,
        paddingBottom: side || bottom ? lift : undefined,
      }}
    >
      {/* CategoryTab: padding 56 / 30, top 10; only the chat's category here, and the menu's close button */}
      <div className="flex shrink-0 items-center" style={{ height: u(90), paddingLeft: u(56), paddingRight: u(30), paddingTop: u(10) }}>
        <img src={UI(base, "ic_chat")} alt="" style={{ width: u(80), height: u(80) }} />
        <span className="flex-1" />
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close chat" className="shrink-0">
            <img src={UI(base, "ic_close")} alt="" style={{ width: u(80), height: u(80) }} />
          </button>
        )}
      </div>
      {/* ChatTab: on #646464, padding 30, 30 apart; each tab 14 either side of its label; a 5 high white underline */}
      <div className="flex shrink-0 items-stretch" style={{ height: u(75), background: "#646464", paddingLeft: u(30), paddingRight: u(30), gap: u(30) }}>
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              setAtEnd(true);
            }}
            className="relative font-jp font-medium text-white"
            style={{ fontSize: u(26), paddingLeft: u(14), paddingRight: u(14) }}
          >
            {label}
            {tab === key && <span className="absolute inset-x-0 bottom-0 bg-white" style={{ height: u(5) }} />}
          </button>
        ))}
      </div>
      <SparkleKeyframes base={base} />
      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="absolute inset-0 overflow-y-auto overscroll-contain [scrollbar-width:none]"
          style={{ paddingLeft: u(10), paddingRight: u(10), paddingTop: u(20), paddingBottom: u(20) }}
        >
          <div className="flex flex-col" style={{ gap: u(20) }}>
            {log.map((r) =>
              r.type === "gift" ? (
                <GiftRow key={r.timeline_id} record={r} base={base} />
              ) : (
                <CommentRow key={r.timeline_id} record={r} emoji={emoji} />
              ),
            )}
          </div>
        </div>
        {!atEnd && (
          <button
            type="button"
            onClick={() => setAtEnd(true)}
            aria-label="Newest"
            className="absolute flex items-center justify-center rounded-full"
            style={{ right: u(60), bottom: u(60), width: u(60), height: u(60), background: "#646464" }}
          >
            <img src={UI(base, "jump_02")} alt="" style={{ width: u(60), height: u(60) }} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * ChatCommentNodeView: the name (Medium) and the body (Regular) run on in one text, 26, white unless the record's
 * colours say; the row as high as its text plus 10 (`padding`), on a rounded (35) background 15 in from either side;
 * the text 30 in from the left, 48 from the right.
 */
const CommentRow = memo(function CommentRow({ record, emoji }: { record: ChatRecord; emoji: EmojiSheet | null }) {
  const bg = cssColor(record.background_color);
  const parts = useMemo(() => (emoji ? parseBody(record.body ?? "", emoji.index) : [{ text: record.body ?? "" }]), [record, emoji]);
  return (
    <div className="relative" style={{ paddingBottom: u(10), marginLeft: u(15), marginRight: u(15) }}>
      {bg && <div className="absolute inset-0" style={{ background: bg, borderRadius: u(35) }} />}
      <p
        className="relative break-words font-jp"
        style={{ fontSize: u(FONT), lineHeight: u(LINE), paddingLeft: u(15), paddingRight: u(33), color: cssColor(record.text_color) ?? "#fff" }}
      >
        <span className="font-medium" style={{ color: cssColor(record.name_color) ?? "#fff" }}>
          {record.user_name}：
        </span>
        {parts.map((p, i) => ("emoji" in p && emoji ? <Emoji key={i} sheet={emoji} index={p.emoji} /> : <span key={i}>{"text" in p ? p.text : ""}</span>))}
      </p>
    </div>
  );
});

/** An emoji in a line: TMP's sprite glyph, EMOJI_H high, its advance 132/120 of that, 30/120 of it under the baseline. */
function Emoji({ sheet, index }: { sheet: EmojiSheet; index: number }) {
  const col = index % sheet.cols;
  const row = Math.floor(index / sheet.cols);
  const style: CSSProperties = {
    width: u(EMOJI_H),
    height: u(EMOJI_H),
    marginRight: u((EMOJI_H * 12) / 120),
    verticalAlign: u((-EMOJI_H * 30) / 120),
    backgroundImage: `url(${sheet.url})`,
    backgroundSize: `${sheet.cols * 100}% ${sheet.rows * 100}%`,
    backgroundPosition: `${(col / (sheet.cols - 1)) * 100}% ${(row / (sheet.rows - 1)) * 100}%`,
  };
  return <span className="inline-block" style={style} />;
}

/**
 * ChatGiftNodeView: 100 high, a rounded (20) background 30 in from either side in the record's colour (#382195 at 90%
 * by default), the player's icon (70, centred 81 in and 50 down; export_chat.py bakes it) or none (the text then 35 in instead of 116), the
 * name (Medium 24) over the points (Poppins 25 "13,000" and "pt" 20), and at the right the gift's item icon (90,
 * centred 69 from the edge) in its rarity frame, its count on a #ff7733 → #ff4d56 pill, and the sparkle.
 */
const GiftRow = memo(function GiftRow({ record, base }: { record: ChatRecord; base: string }) {
  const icon = record.display_user_icon !== false && !!record.icon;
  const text = cssColor(record.text_color) ?? "#fff";
  const strong = record.animation?.icon_strong_twinkle;
  const twinkle = strong || record.animation?.icon_normal_twinkle;
  return (
    <div className="relative" style={{ height: u(100) }}>
      <div
        className="absolute inset-y-0"
        style={{ left: u(30), right: u(30), borderRadius: u(20), background: cssColor(record.background_color) ?? "rgb(56 33 149 / 0.9)" }}
      />
      {icon && (
        // the player's icon as ProfileCustomPreset draws it, baked by export_chat.py: the picture spans the 580-unit
        // canvas and the 92 an icon frame reaches past it, the canvas drawn 70 across centred 81 in and 50 down
        <img
          src={`${base}/chat/icon/${record.icon}.webp`}
          alt=""
          className="absolute max-w-none"
          style={{ left: u(81 - ICON_SIZE / 2), top: u(50 - ICON_SIZE / 2), width: u(ICON_SIZE), height: u(ICON_SIZE) }}
        />
      )}
      <div className="absolute" style={{ left: u(icon ? 132 : 51), top: u(8), right: u(190) }}>
        <div className="truncate font-jp font-medium" style={{ fontSize: u(24), lineHeight: u(35), color: cssColor(record.name_color) ?? "#fff" }}>
          {record.user_name}
        </div>
        <div className="flex items-baseline font-poppins" style={{ color: text, marginTop: u(2) }}>
          <span style={{ fontSize: u(25), lineHeight: u(35) }} className="font-medium">
            {(record.gift_pt ?? 0).toLocaleString("en-US")}
          </span>
          <span style={{ fontSize: u(20), marginLeft: u(5) }}>pt</span>
        </div>
      </div>
      {record.item_id !== undefined && (
        <GiftIcon base={base} item={record.item_id} amount={record.amount ?? 1} twinkle={twinkle ? (strong ? "strong" : "normal") : null} />
      )}
    </div>
  );
});

// The sparkle (SparklingAnimation): GIftPointAnimatedClipNormal / Strong (sharedassets14.assets) swap its sprite at these
// times (a PPtr curve, frames 0–9) and loop at 1.0167 s; the idle clip hides it
const SPARKLE_LOOP = 1.0167;
const SPARKLE_KEYS = {
  normal: [0, 0.1167, 0.2333, 0.35, 0.4667, 0.5833, 0.7, 0.8, 0.9, 1.0],
  strong: [0, 0.1167, 0.2167, 0.3333, 0.45, 0.55, 0.6667, 0.7833, 0.8833, 1.0],
};

/** Each sparkle's frames as keyframes that hold until the next (steps(1, end)). */
const SparkleKeyframes = memo(function SparkleKeyframes({ base }: { base: string }) {
  const css = (Object.keys(SPARKLE_KEYS) as (keyof typeof SPARKLE_KEYS)[])
    .map((kind) => {
      const steps = SPARKLE_KEYS[kind].map(
        (t, i) => `${((t / SPARKLE_LOOP) * 100).toFixed(3)}%{background-image:url(${UI(base, `purmoe_school_gift_log_highpoint_${kind}_${i}`)});animation-timing-function:steps(1,end)}`,
      );
      return `@keyframes chat-sparkle-${kind}{${steps.join("")}}`;
    })
    .join("");
  return <style>{css}</style>;
});

let giftRarity: Promise<Record<string, number>> | null = null;

function GiftIcon({ base, item, amount, twinkle }: { base: string; item: number; amount: number; twinkle: "normal" | "strong" | null }) {
  const [rarity, setRarity] = useState<number | null>(null);
  useEffect(() => {
    if (!giftRarity) {
      giftRarity = fetch(`${base}/chat/gift/gift.json`).then((r) => {
        if (!r.ok) throw new Error(`gift.json: HTTP ${r.status}`);
        return r.json() as Promise<Record<string, number>>;
      });
      giftRarity.catch(() => {
        giftRarity = null; // the next row asks again
      });
    }
    let live = true;
    giftRarity.then((m) => live && setRarity(m[String(item)] ?? null)).catch(() => {});
    return () => {
      live = false;
    };
  }, [base, item]);
  return (
    <div className="absolute" style={{ right: u(69 - 45 + 30), top: u(5), width: u(90), height: u(90) }}>
      {twinkle && (
        <span
          className="pointer-events-none absolute bg-contain"
          style={{ left: u(-75), top: u(-75), width: u(240), height: u(240), animation: `chat-sparkle-${twinkle} ${SPARKLE_LOOP}s infinite` }}
        />
      )}
      {rarity !== null && <img src={`${base}/chat/gift/frame_${rarity}.webp`} alt="" className="absolute inset-0 h-full w-full" />}
      {/* ItemIconBase's Item: anchored 0.1–0.9 of the icon */}
      <img src={`${base}/chat/gift/${item}.webp`} alt="" className="absolute left-[10%] top-[10%] h-[80%] w-[80%]" />
      <div
        className="absolute flex items-center justify-between text-white"
        style={{
          right: u(-10),
          bottom: u(-5),
          width: u(64),
          height: u(22),
          borderRadius: u(20),
          paddingLeft: u(8),
          paddingRight: u(6),
          background: "linear-gradient(to right, #ff7733, #ff4d56)",
        }}
      >
        <span className="font-jp font-medium" style={{ fontSize: u(12) }}>x</span>
        <span className="font-poppins" style={{ fontSize: u(20), lineHeight: 1 }}>{amount}</span>
      </div>
    </div>
  );
}
