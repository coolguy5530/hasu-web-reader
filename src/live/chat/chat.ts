/**
 * The game's live chat for the choreo viewer (#1042, docs/live-viewer.md, "The game's chat"): the records, the log the
 * panel shows, and the emoji in a message.
 *
 * The records are live/chat/<live id>.json (scripts/export_chat.py): the chat the game's archive kept, each record the
 * archive details' own fields with `t`, seconds on the archive video's clock. The game's archive asked its server for
 * the chat up to the play position as the video played (FesConnectPollingModel), kept the last 20 (ChatLogModel
 * logMaxCount) and cleared them on a seek (ArchiveChatLogPresenter); `ChatLog` does the same on the viewer's clock.
 */

export type ChatRecord = {
  t: number;
  type: "comment" | "gift";
  timeline_id: string;
  user_name: string;
  /** "#RRGGBBAA" */
  name_color: string;
  text_color: string;
  background_color: string;
  animation?: { gift_box_falling?: boolean; icon_normal_twinkle?: boolean; icon_strong_twinkle?: boolean };
  body?: string;
  item_id?: number;
  amount?: number;
  gift_pt?: number;
  display_user_icon?: boolean;
  /** The player's icon: live/chat/icon/<icon>.webp (export_chat.py's icons set). */
  icon?: string;
};

export type ChatFile = { v: 1; records: ChatRecord[] };

/** Whether the viewer shows the chat panel ("1" / "0"), device-wide. */
export const CHAT_OPEN_STORAGE_KEY = "live-viewer:chat-open";

/** ChatLogModel's logMaxCount in FesLiveModelsFactory / FesConnectModelsFactory (5.1.0: `mov w1, #0x14`). */
export const LOG_MAX = 20;

const chatCache = new Map<string, Promise<ChatRecord[]>>();

/** A live's kept chat, sorted by time; none (an empty list) where the live has no file. */
export function loadChat(base: string, liveId: string): Promise<ChatRecord[]> {
  let p = chatCache.get(liveId);
  if (!p) {
    p = fetch(`${base}/chat/${liveId}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<ChatFile>) : { v: 1 as const, records: [] }))
      .then((f) => [...f.records].sort((a, b) => a.t - b.t));
    p.catch(() => chatCache.delete(liveId));
    chatCache.set(liveId, p);
  }
  return p;
}

/**
 * The log on the viewer's clock: records are added as the clock passes them, at most LOG_MAX kept; a seek (the viewer
 * says so; or the clock going back) clears it, and it fills again from the new position (the game's archive polled from
 * there: no records from before it). Playing on, however far the clock got since the last update (a stalled frame, a
 * tab in the background), adds what it passed.
 */
export class ChatLog {
  private next = 0;
  private last = -Infinity;
  log: ChatRecord[] = [];

  constructor(private readonly records: ChatRecord[]) {}

  /** Moves to `time` (`seeked`: the viewer sought there); true when the log changed. */
  update(time: number, seeked = false): boolean {
    const jumped = seeked || time < this.last || this.last === -Infinity;
    let changed = false;
    if (jumped) {
      changed = this.log.length > 0;
      this.log = [];
      this.next = lowerBound(this.records, time);
    }
    const start = this.next;
    while (this.next < this.records.length && this.records[this.next].t <= time) this.next++;
    if (this.next > start) {
      this.log = [...this.log, ...this.records.slice(start, this.next)].slice(-LOG_MAX);
      changed = true;
    }
    this.last = time;
    return changed;
  }
}

function lowerBound(records: ChatRecord[], t: number): number {
  let lo = 0;
  let hi = records.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (records[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A message's text and emoji (`:name:`, a name in the sheet; anything else stays text). */
export type BodyPart = { text: string } | { emoji: number };

export function parseBody(body: string, emojiIndex: ReadonlyMap<string, number>): BodyPart[] {
  const parts: BodyPart[] = [];
  let text = "";
  let i = 0;
  while (i < body.length) {
    if (body[i] === ":") {
      const end = body.indexOf(":", i + 1);
      const idx = end > i + 1 ? emojiIndex.get(body.slice(i + 1, end)) : undefined;
      if (idx !== undefined) {
        if (text) parts.push({ text });
        text = "";
        parts.push({ emoji: idx });
        i = end + 1;
        continue;
      }
    }
    text += body[i++];
  }
  if (text) parts.push({ text });
  return parts;
}

export type EmojiSheet = { url: string; cell: number; cols: number; rows: number; index: Map<string, number> };

let emojiPromise: Promise<EmojiSheet> | null = null;

/** live/chat/emoji.json and the sheet's address (export_chat.py: the names in emojis.tsv's order, `cols` across). */
export function loadEmoji(base: string): Promise<EmojiSheet> {
  if (!emojiPromise) {
    emojiPromise = fetch(`${base}/chat/emoji.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`emoji.json: HTTP ${r.status}`);
        return r.json() as Promise<{ cell: number; cols: number; names: string[] }>;
      })
      .then((j) => ({
        url: `${base}/chat/emoji.webp`,
        cell: j.cell,
        cols: j.cols,
        rows: Math.ceil(j.names.length / j.cols),
        index: new Map(j.names.map((n, i) => [n, i])),
      }));
    emojiPromise.catch(() => {
      emojiPromise = null;
    });
  }
  return emojiPromise;
}

/** "#RRGGBBAA" as CSS (it already is, but the game's alpha-0 black means none). */
export function cssColor(c: string | undefined): string | undefined {
  if (!c || /^#[0-9a-f]{6}00$/i.test(c)) return undefined;
  return c;
}
