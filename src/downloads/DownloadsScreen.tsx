import { Pause, Play, RotateCw, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ConfirmPopup } from "../components/GamePopup";
import { assetUrl } from "../remoteAssets";
import { ProgressRing, downloadState, useRecords } from "./DownloadButton";
import { downloadHref, downloadsSpace, formatMB, formatSize, planDownload, removeAllDownloads, removeDownload, type DownloadRecord } from "./downloads";
import { EXPIRE_MS, type DownloadKind } from "./format";
import { cancelJob, enqueue, pauseJob, resumeJob, useQueue, type Blocked, type Job } from "./queue";
import { hasQualityChoice, knowsConnectionType, setDownloadSettings, useDownloadSettings } from "./settings";

/**
 * The Downloads screen (docs/asset-server.md, "Downloads"), as a phone's video app has it: the storage bar, what's
 * downloading (with Pause, Resume and Cancel), what's on this device with its picture (a tap plays it; story parts under
 * their episode), the settings (Smart Downloads, Wi-Fi only, quality: src/downloads/settings.ts) and Remove all (the
 * game's cache clear, TitleMenuPopup.OnClickCacheClear). Downloads go after 14 days unopened, as the game's did.
 * The front page's Downloads tab and the Settings sheet's Downloads both show it.
 */
export function DownloadsScreen({ onBrowse }: { onBrowse?: (tab: "story" | "lives") => void }) {
  const recs = useRecords();
  const { jobs, progress, blocked } = useQueue();
  const [space, setSpace] = useState<{ bytes: number; usage: number | null; quota: number | null } | null>(null);
  const [clearing, setClearing] = useState(false);
  useEffect(() => void downloadsSpace().then(setSpace), [recs]);

  const done = (recs ?? []).filter((r) => r.complete);
  const queuedIds = new Set(jobs.map((j) => j.id));
  // downloading: the queue, then unfinished records it doesn't hold (stopped before the queue, or the app closed on
  // one paused)
  const downloading: (Job | DownloadRecord)[] = [...jobs, ...(recs ?? []).filter((r) => !r.complete && !queuedIds.has(r.id))];
  const story = done.filter((r) => r.kind === "story");
  const lives = done.filter((r) => r.kind === "live").sort((a, b) => b.savedAt - a.savedAt);
  // story parts under their episode, the episode last added first, its parts in order
  const groups = new Map<string, DownloadRecord[]>();
  for (const r of [...story].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))) {
    const g = r.group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  const ordered = [...groups].sort(([, a], [, b]) => Math.max(...b.map((r) => r.savedAt)) - Math.max(...a.map((r) => r.savedAt)));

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
      {ordered.map(([group, list]) => (
        <Section key={group || "story"} title={group || "Story"}>
          {list.map((r) => (
            <DoneRow key={r.id} rec={r} title={group && r.title.startsWith(`${group} · `) ? r.title.slice(group.length + 3) : r.title} />
          ))}
        </Section>
      ))}
      {lives.length > 0 && (
        <Section title="Lives">
          {lives.map((r) => (
            <DoneRow key={r.id} rec={r} title={r.title} />
          ))}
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

function Thumb({ path, kind }: { path?: string; kind: DownloadKind }) {
  const [broken, setBroken] = useState(false);
  // in its own shape: a part's picture is 828 x 238 (the game's 活動記録 banner), a live's 16:9
  return (
    <span className={`relative block shrink-0 overflow-hidden rounded-md bg-ink ${kind === "story" ? "h-8 w-28" : "h-12 w-[5.33rem]"}`}>
      {path && !broken && <img src={assetUrl(`/assets/${path}`)} alt="" loading="lazy" onError={() => setBroken(true)} className="h-full w-full object-cover" />}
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
      <a href={downloadHref(rec.kind, key)} className="flex min-w-0 flex-1 items-center gap-3 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action">
        <Thumb path={rec.thumb} kind={rec.kind} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-fg">{title}</span>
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
  const resume = () => {
    if (inQueue) resumeJob(item.id);
    else void planDownload(kind, key, item.title, { thumb: item.thumb, group: item.group }).then((p) => enqueue([p]));
  };
  const status =
    st.s === "running" ? `${st.pct}%` : st.s === "queued" ? (blocked ? "Waiting" : "Up next") : st.s === "failed" ? "Stopped: tap to try again" : "Paused";
  return (
    <li className="flex items-center gap-3 py-1">
      <Thumb path={item.thumb} kind={kind} />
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
