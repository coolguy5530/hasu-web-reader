import { useRef, useState, type MouseEvent } from "react";
import { ChevronRight } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { ClipVideo } from "./clips";

/**
 * The 3D Viewer tab's demo: a screen recording of the character viewer (scripts/render_viewer_demo.mjs) with the scene's
 * link sampled against the video's clock (public/data/home_viewer_demo.json), so a tap opens the scene on screen at that
 * moment, as a tap on the Lives montage opens the live at the clip's second. docs/ui.md, "Tabs".
 */
export interface ViewerDemo {
  /** bucket paths */
  video: string;
  poster: string;
  /** the poster's moment (s): its scene is what a tap opens while the video hasn't played */
  posterTime: number;
  duration: number;
  /** where each step starts (s) and what it shows */
  steps: [number, string][];
  /** the viewer's link (its query, what Copy link writes) from each time (s) on, in order */
  links: [number, string][];
}

const BASE = import.meta.env.BASE_URL;

/** The last of `list` (sorted by time) at or before `t`. */
function at<T>(list: [number, T][], t: number): T | undefined {
  let lo = 0;
  let hi = list.length - 1;
  let found: T | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][0] <= t) {
      found = list[mid][1];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found ?? list[0]?.[1];
}

export const viewerLink = (demo: ViewerDemo, t: number) => `${BASE}characters.html${at(demo.links, t) ?? ""}`;

export function ViewerDemoStage({ demo }: { demo: ViewerDemo }) {
  const video = useRef<HTMLVideoElement>(null);
  // the video's clock, null until it has played (the poster's scene till then)
  const [now, setNow] = useState<number | null>(null);
  const clock = () => {
    const v = video.current;
    return v && (v.played.length > 0 || v.currentTime > 0) ? v.currentTime : demo.posterTime;
  };
  const t = now ?? demo.posterTime;
  const step = at(demo.steps, t);
  const href = viewerLink(demo, t);
  // the link of the frame on screen when tapped (timeupdate comes about four times a second)
  const exact = (e: MouseEvent<HTMLAnchorElement>) => {
    e.currentTarget.href = viewerLink(demo, clock());
  };
  const seek = (s: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = s;
    setNow(s);
  };
  return (
    <section aria-label="The 3D viewer" className="grid gap-x-12 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(0,240px)] md:items-start">
      <ClipVideo
        media={{ id: "viewer-demo", src: assetUrl(`/assets/${demo.video}`), poster: assetUrl(`/assets/${demo.poster}`), posterNotFirst: true }}
        loop
        videoRef={video}
        onTimeUpdate={setNow}
        className="-mx-5 aspect-video md:mx-0 md:rounded-lg"
      >
        <a
          href={href}
          onClick={exact}
          className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action"
        >
          <span className="sr-only">Open this scene in the 3D viewer</span>
        </a>
      </ClipVideo>
      <div>
        <a href={href} onClick={exact} className="inline-flex min-h-11 items-center gap-1 font-medium hover:underline hover:underline-offset-4">
          Open this scene
          <ChevronRight size={16} aria-hidden />
        </a>
        <p className="text-sm text-muted">Any member, outfit, motion and background, in 3D.</p>
        {/* what the demo shows, the part playing lit; a step plays the demo from there */}
        <ol className="mt-2 flex flex-wrap gap-1.5 md:flex-col md:items-start">
          {demo.steps.map(([s, label]) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => seek(s)}
                aria-current={label === step ? "step" : undefined}
                className={`min-h-8 rounded-full border px-3 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${label === step ? "border-transparent bg-surface text-fg" : "border-line text-muted hover:text-fg"}`}
              >
                {label}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
