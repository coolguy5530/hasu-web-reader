import { ChevronLeft, ChevronRight, Pause, Play, RotateCw, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { INSTALL_HINT, promptInstall, useInstallKind } from "../app/install";
import { runsInstalled } from "../app/pwa";
import { ConfirmPopup } from "../components/GamePopup";
import { useTermLabel } from "../i18n/terms";
import { assetUrl } from "../remoteAssets";
import { cachedStoryIndex, loadStoryIndex } from "../storyTimeline";
import type { StoryIndex, StoryIndexSeries } from "../types/storyIndex";
import { ProgressRing, downloadState, useRecords } from "./DownloadButton";
import { downloadHref, downloadsSpace, formatMB, formatSize, removeAllDownloads, removeDownload, type DownloadRecord } from "./downloads";
import { EXPIRE_MS } from "./format";
import { cancelJob, enqueue, pauseJob, resumeJob, useQueue, type Blocked, type Job } from "./queue";
import { hasQualityChoice, knowsConnectionType, setDownloadSettings, useDownloadSettings } from "./settings";

/**
 * The Downloads screen (docs/asset-server.md, "Downloads"), as a phone's video app has it: the storage bar, what's
 * downloading (with Pause, Resume and Cancel), what's on this device, the settings (Smart Downloads, Wi-Fi only, quality:
 * src/downloads/settings.ts) and Remove all (the game's cache clear, TitleMenuPopup.OnClickCacheClear). Downloads go after
 * 14 days unopened, as the game's did.
 * What's on this device is a list as a video app's is, the last added first: a story episode is one row (its card, how
 * many parts) that opens a page of its parts, as a series opens to its episodes; a live is a row of its own that plays,
 * as a film does. Every picture is 16:9, cropped from the game's (a part's 828 x 238 banner, an episode's card).
 * The front page's Downloads tab and the Settings sheet's Downloads both show it. An episode's page is the screen's own
 * state, not a history entry: the front page switches tabs with replaceState and has no popstate, so an entry pushed here
 * would leave Back out of step with the tab on screen.
 */
export function DownloadsScreen({ onBrowse }: { onBrowse?: (tab: "story" | "lives") => void }) {
  const recs = useRecords();
  const { jobs, progress, blocked } = useQueue();
  const [space, setSpace] = useState<{ bytes: number; usage: number | null; quota: number | null } | null>(null);
  const [clearing, setClearing] = useState(false);
  const [index, setIndex] = useState<StoryIndex | null>(cachedStoryIndex);
  // the open episode's page, by the parts it had when opened (an episode's key changes when the index arrives)
  const [openIds, setOpenIds] = useState<string[] | null>(null);
  useEffect(() => void downloadsSpace().then(setSpace), [recs]);
  // which episode a part is in, and its card (story_index.json, kept for offline with data/'s other indexes: sw/sw.ts)
  useEffect(() => {
    if (!index) loadStoryIndex().then(setIndex, () => {});
  }, [index]);

  const done = useMemo(() => (recs ?? []).filter((r) => r.complete), [recs]);
  const queuedIds = new Set(jobs.map((j) => j.id));
  // downloading: the queue, then unfinished records it doesn't hold (stopped before the queue, or the app closed on one
  // paused)
  const downloading: (Job | DownloadRecord)[] = [...jobs, ...(recs ?? []).filter((r) => !r.complete && !queuedIds.has(r.id))];
  // (not again on every progress tick of a download)
  const shelf = useMemo(() => shelve(done, index), [done, index]);
  const open = openIds ? shelf.find((e): e is SeriesEntry => e.type === "series" && e.parts.some((r) => openIds.includes(r.id))) : undefined;
  // an episode's last part removed: back to the list
  useEffect(() => {
    if (openIds && recs && !open) setOpenIds(null);
  }, [openIds, recs, open]);

  if (open) return <SeriesPage entry={open} onBack={() => setOpenIds(null)} />;

  return (
    <div className="flex flex-col gap-5">
      <StorageBar space={space} />
      {recs && !done.length && !downloading.length && (
        <div className="rounded-xl border border-line px-4 py-6 text-center text-sm text-muted">
          <p>Nothing downloaded yet. Download a story part or a live to watch it without a connection.</p>
          {onBrowse && (
            <div className="mt-3 flex justify-center gap-2">
              <button type="button" onClick={() => onBrowse("story")} className="rounded-full border border-line px-3 py-1 text-fg hover:bg-ink">
                Find a story
              </button>
              <button type="button" onClick={() => onBrowse("lives")} className="rounded-full border border-line px-3 py-1 text-fg hover:bg-ink">
                Find a live
              </button>
            </div>
          )}
        </div>
      )}
      {downloading.length > 0 && (
        <Section title="Downloading">
          {blocked && <p className="mb-1 text-xs text-muted">{BLOCKED[blocked]}</p>}
          {downloading.map((d) => (
            <QueueRow key={d.id} item={d} jobs={jobs} progress={progress} recs={recs} blocked={blocked} />
          ))}
        </Section>
      )}
      {shelf.length > 0 && (
        <Section title="Downloaded">
          {shelf.map((e) =>
            e.type === "series" ? <SeriesRow key={e.key} entry={e} onOpen={() => setOpenIds(e.parts.map((r) => r.id))} /> : <DoneRow key={e.rec.id} rec={e.rec} title={e.rec.title} />,
          )}
        </Section>
      )}
      <SettingsBlock />
      {(done.length > 0 || downloading.length > 0) && (
        <button type="button" onClick={() => setClearing(true)} className="self-start rounded-full border border-line px-3 py-1 text-xs text-fg hover:bg-ink">
          Remove all downloads
        </button>
      )}
      {clearing && (
        <ConfirmPopup
          title="Remove all"
          labels={{ cancel: "Cancel", ok: "Remove all" }}
          onCancel={() => setClearing(false)}
          onOk={() => {
            setClearing(false);
            void Promise.all(jobs.map((j) => cancelJob(j.id))).then(removeAllDownloads);
          }}
        >
          Remove every download from this device? You can download them again later.
        </ConfirmPopup>
      )}
    </div>
  );
}

/** An episode with parts downloaded: its index entry where story_index.json has it (else just the record's episode name) */
type SeriesEntry = { type: "series"; key: string; title: string; series?: StoryIndexSeries; parts: DownloadRecord[]; savedAt: number };
type ShelfEntry = SeriesEntry | { type: "live"; rec: DownloadRecord; savedAt: number };

/** The downloaded list: a live a row, a story episode one row for all its parts (in order); the last added first. */
function shelve(done: DownloadRecord[], index: StoryIndex | null): ShelfEntry[] {
  const bySlug = new Map<string, StoryIndexSeries>();
  for (const s of index?.series ?? []) for (const p of s.parts) bySlug.set(p.slug, s);
  const series = new Map<string, SeriesEntry>();
  const out: ShelfEntry[] = [];
  for (const r of done) {
    if (r.kind === "live") {
      out.push({ type: "live", rec: r, savedAt: r.savedAt });
      continue;
    }
    const s = bySlug.get(r.id.slice("story:".length));
    const key = s ? String(s.id) : `group:${r.group ?? ""}`;
    const e = series.get(key) ?? { type: "series" as const, key, title: (s && (s.titleEn ?? s.title)) || r.group || "Story", series: s, parts: [], savedAt: 0 };
    e.parts.push(r);
    e.savedAt = Math.max(e.savedAt, r.savedAt);
    series.set(key, e);
  }
  for (const e of series.values()) {
    e.parts.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    out.push(e);
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

/** A part's name under its episode: "PART 4" as "Part 4", a named part (102期's) as it is. */
function partTitle(rec: DownloadRecord): string {
  const g = rec.group;
  const t = g && rec.title.startsWith(`${g} · `) ? rec.title.slice(g.length + 3) : rec.title;
  return t.replace(/^PART\s*(\d+)$/i, "Part $1");
}

/** An episode's card (where the index has it; offline, Thumb falls back to its first part's downloaded picture) */
const seriesCard = (e: SeriesEntry) => e.series?.card?.replace(/^\/assets\//, "");
const seriesSub = (e: SeriesEntry, termLabel: (jp: string) => string) =>
  [e.series && termLabel(e.series.yearText), `${e.parts.length} part${e.parts.length === 1 ? "" : "s"}`, formatMB(e.parts.reduce((n, r) => n + r.bytes, 0))]
    .filter(Boolean)
    .join(" · ");

function SeriesRow({ entry, onOpen }: { entry: SeriesEntry; onOpen: () => void }) {
  const termLabel = useTermLabel();
  return (
    <li>
      <button type="button" onClick={onOpen} className={`flex w-full items-center gap-3 rounded-lg py-1 text-left hover:bg-ink ${FOCUS}`}>
        {/* a monthly card is a portrait render: its top third, where the face is */}
        <Thumb path={seriesCard(entry)} fallback={entry.parts[0].thumb} portrait={entry.series?.cardShape === "portrait"} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm text-fg">{entry.title}</span>
          <span className="block text-xs text-muted">{seriesSub(entry, termLabel)}</span>
        </span>
        <ChevronRight size={18} aria-hidden className="mr-2 shrink-0 text-muted" />
      </button>
    </li>
  );
}

/** An episode's page: its parts, each played by a tap, removed by its bin. */
function SeriesPage({ entry, onBack }: { entry: SeriesEntry; onBack: () => void }) {
  const termLabel = useTermLabel();
  const top = useRef<HTMLDivElement>(null);
  // opened from far down the list: its header into view, in whatever scrolls it (the page, or the Settings sheet)
  useLayoutEffect(() => {
    top.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={top} className="flex scroll-mt-20 flex-col gap-3">
      <div className="flex items-start gap-1">
        <button type="button" onClick={onBack} aria-label="Back to downloads" className={`-ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg ${FOCUS}`}>
          <ChevronLeft size={22} aria-hidden />
        </button>
        <div className="min-w-0 pt-1.5">
          <h3 className="text-base font-medium text-fg">{entry.title}</h3>
          <p className="text-xs text-muted">{seriesSub(entry, termLabel)}</p>
        </div>
      </div>
      <ul className="flex flex-col gap-1">
        {entry.parts.map((r) => (
          <DoneRow key={r.id} rec={r} title={partTitle(r)} />
        ))}
      </ul>
    </div>
  );
}

/** The Downloads tab in a browser (the phone bar has it everywhere): downloads are in the app, and how to install it here. */
export function DownloadsInApp() {
  const install = useInstallKind();
  // the installed app without its worker yet (it registers after load), or a browser that can't install sites
  const note = runsInstalled()
    ? "Downloads aren't ready yet. Close the app and open it again."
    : install
      ? "Downloads are in the app: install Hasu Archive to watch stories and lives without a connection."
      : "Downloads are in the app, which this browser can't install. Open the site in Chrome, or Safari on an iPhone, to install it.";
  return (
    <div className="text-sm text-muted">
      <p>{note}</p>
      {install === "prompt" ? (
        <button type="button" onClick={promptInstall} className="mt-3 rounded-full border border-line px-3 py-1 text-fg hover:bg-ink">
          Install app
        </button>
      ) : (
        install && <p className="mt-2 font-medium text-fg">{INSTALL_HINT[install]}</p>
      )}
    </div>
  );
}

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

const BLOCKED: Record<NonNullable<Blocked>, string> = {
  offline: "Waiting for a connection.",
  wifi: "Waiting for Wi-Fi (Wi-Fi only is on).",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">{title}</h3>
      <ul className="flex flex-col gap-1">{children}</ul>
    </section>
  );
}

/**
 * A row's picture, 16:9 whatever the game's shape: a part's banner by its middle, a portrait card by its top; `fallback`
 * where `path` fails (an episode's card offline: it isn't downloaded, its first part's picture is).
 */
function Thumb({ path, fallback, portrait = false }: { path?: string; fallback?: string; portrait?: boolean }) {
  const [failed, setFailed] = useState(0);
  const src = [path, fallback].filter(Boolean)[failed];
  const card = portrait && failed === 0 && !!path;
  return (
    <span className="relative block aspect-video w-28 shrink-0 overflow-hidden rounded-md bg-ink">
      {src && (
        <img
          key={src}
          src={assetUrl(`/assets/${src}`)}
          alt=""
          loading="lazy"
          onError={() => setFailed((n) => n + 1)}
          className={`h-full w-full object-cover ${card ? "object-[50%_22%]" : ""}`}
        />
      )}
    </span>
  );
}

/** "Removed in 2 days" when a download's 14 days unopened run out within three days. */
function expiryNote(rec: DownloadRecord): string | null {
  const left = Math.ceil((rec.usedAt + EXPIRE_MS - Date.now()) / 86400_000);
  return left <= 3 ? `Removed in ${Math.max(left, 0)} day${left === 1 ? "" : "s"} unless opened` : null;
}

function DoneRow({ rec, title }: { rec: DownloadRecord; title: string }) {
  const key = rec.id.slice(rec.kind.length + 1);
  const note = expiryNote(rec);
  return (
    <li className="flex items-center gap-3 rounded-lg hover:bg-ink">
      <a href={downloadHref(rec.kind, key)} className={`flex min-w-0 flex-1 items-center gap-3 py-1 ${FOCUS}`}>
        <Thumb path={rec.thumb} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm text-fg">{title}</span>
          <span className="block text-xs text-muted">
            {formatMB(rec.bytes)}
            {note && ` · ${note}`}
          </span>
        </span>
        <Play size={16} aria-hidden className="shrink-0 text-muted" />
      </a>
      <button type="button" onClick={() => void removeDownload(rec.id)} aria-label={`Remove ${title}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg">
        <Trash2 size={18} aria-hidden />
      </button>
    </li>
  );
}

function QueueRow({
  item,
  jobs,
  progress,
  recs,
  blocked,
}: {
  item: Job | DownloadRecord;
  jobs: Job[];
  progress: Record<string, { done: number; total: number }>;
  recs: DownloadRecord[] | null;
  blocked: Blocked;
}) {
  const st = downloadState(item.id, jobs, progress, recs);
  const inQueue = jobs.some((j) => j.id === item.id);
  const kind = item.kind;
  const key = item.id.slice(kind.length + 1);
  const resume = () => (inQueue ? resumeJob(item.id) : enqueue([{ kind, key, title: item.title, thumb: item.thumb, group: item.group }]));
  const status =
    st.s === "running" ? `${st.pct}%` : st.s === "queued" ? (blocked ? "Waiting" : "Up next") : st.s === "failed" ? "Stopped: tap to try again" : "Paused";
  return (
    <li className="flex items-center gap-3 py-1">
      <Thumb path={item.thumb} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-fg">{item.title}</span>
        <span className="block text-xs text-muted">{status}</span>
      </span>
      {st.s === "running" || st.s === "queued" ? (
        <button type="button" onClick={() => pauseJob(item.id)} aria-label={`Pause ${item.title}`} className="relative flex h-10 w-10 shrink-0 items-center justify-center text-fg">
          <span className="relative flex h-8 w-8 items-center justify-center">
            <ProgressRing pct={st.s === "running" ? st.pct : 0} />
            <Pause size={14} aria-hidden />
          </span>
        </button>
      ) : (
        <button type="button" onClick={resume} aria-label={`Resume ${item.title}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-fg">
          <RotateCw size={18} aria-hidden />
        </button>
      )}
      <button type="button" onClick={() => void cancelJob(item.id)} aria-label={`Cancel ${item.title}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg">
        <X size={18} aria-hidden />
      </button>
    </li>
  );
}

/** The space the downloads take, the rest the site uses, and what's free of what the browser allows it. */
function StorageBar({ space }: { space: { bytes: number; usage: number | null; quota: number | null } | null }) {
  if (!space) return <div className="h-12" />;
  const { bytes, usage, quota } = space;
  const other = Math.max((usage ?? bytes) - bytes, 0);
  const free = quota != null ? Math.max(quota - (usage ?? bytes), 0) : null;
  const pct = (n: number) => (quota ? `${Math.min(100, (100 * n) / quota)}%` : "0%");
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-ink" aria-hidden>
        <span className="bg-action" style={{ width: pct(bytes) }} />
        <span className="bg-muted/50" style={{ width: pct(other) }} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-muted">
        <span>
          <span aria-hidden className="mr-1 inline-block h-2 w-2 rounded-full bg-action" />
          Downloads {formatSize(bytes)}
        </span>
        {other > 0 && (
          <span>
            <span aria-hidden className="mr-1 inline-block h-2 w-2 rounded-full bg-muted/50" />
            Kept while browsing {formatSize(other)}
          </span>
        )}
        {free != null && <span>Free {formatSize(free)}</span>}
      </div>
    </div>
  );
}

function Toggle({ label, note, on, onChange }: { label: string; note: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-2">
      <span>
        <span className="block text-sm text-fg">{label}</span>
        <span className="block text-xs text-muted">{note}</span>
      </span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-action" />
    </label>
  );
}

function SettingsBlock() {
  const s = useDownloadSettings();
  return (
    <Section title="Download settings">
      <li>
        <Toggle
          label="Smart Downloads"
          note="Read a downloaded part to the end, and it's removed once the next part has downloaded."
          on={s.smart}
          onChange={(smart) => setDownloadSettings({ smart })}
        />
      </li>
      {knowsConnectionType() && (
        <li>
          <Toggle label="Wi-Fi only" note="Downloads wait while you're on mobile data." on={s.wifiOnly} onChange={(wifiOnly) => setDownloadSettings({ wifiOnly })} />
        </li>
      )}
      {hasQualityChoice() && (
        <li className="py-2">
          <span className="block text-sm text-fg">Quality</span>
          <span className="block text-xs text-muted">For new downloads. Standard takes about half the space for a story part (a little less for a live), with softer outfits up close.</span>
          <div role="radiogroup" aria-label="Quality" className="mt-2 flex gap-2">
            {(["standard", "high"] as const).map((q) => (
              <button
                key={q}
                type="button"
                role="radio"
                aria-checked={s.quality === q}
                onClick={() => setDownloadSettings({ quality: q })}
                className={`rounded-full border px-3 py-1 text-xs ${s.quality === q ? "border-action text-fg" : "border-line text-muted hover:text-fg"}`}
              >
                {q === "standard" ? "Standard" : "High"}
              </button>
            ))}
          </div>
        </li>
      )}
    </Section>
  );
}
