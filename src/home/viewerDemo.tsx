import { useEffect, useRef, useState, type MouseEvent } from "react";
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
  const play = useRef<(() => void) | null>(null);
  // whether the picture is the video's own frame: from its first played or sought frame, until it fails (the poster,
  // the finished scene, till then)
  const ownFrame = useRef(false);
  /** The moment on screen: the video's clock while its frame shows, else the poster's. */
  const shown = () => (ownFrame.current && video.current ? video.current.currentTime : demo.posterTime);
  const viewAt = (t: number) => ({ step: at(demo.steps, t), href: viewerLink(demo, t) });
  // the step lit and the link, set only when they change (the clock itself isn't state: timeupdate comes ~4 times a second)
  const [view, setView] = useState(() => viewAt(demo.posterTime));
  const follow = () => {
    const next = viewAt(shown());
    setView((v) => (v.step === next.step && v.href === next.href ? v : next));
  };
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const own = () => {
      ownFrame.current = true;
      follow();
    };
    const failed = () => {
      ownFrame.current = false;
      follow();
    };
    v.addEventListener("playing", own);
    v.addEventListener("seeked", own);
    v.addEventListener("timeupdate", follow);
    v.addEventListener("error", failed);
    return () => {
      v.removeEventListener("playing", own);
      v.removeEventListener("seeked", own);
      v.removeEventListener("timeupdate", follow);
      v.removeEventListener("error", failed);
    };
    // the demo (and so the video) is the same for the stage's life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // the link of the frame on screen when tapped
  const exact = (e: MouseEvent<HTMLAnchorElement>) => {
    e.currentTarget.href = viewerLink(demo, shown());
  };
  /**
   * A step: the demo from there. Not playing (reduced motion, a refused autoplay), the tap asks it to play; the step and
   * link follow the picture (the seek or the playing frame), so with a refusal or a failed video they stay on the poster's.
   */
  const seek = (s: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = s;
    if (v.paused) play.current?.();
  };
  return (
    <section aria-label="The 3D viewer" className="grid gap-x-12 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(0,240px)] md:items-start xl:grid-cols-[minmax(0,1fr)_minmax(0,320px)] 2xl:grid-cols-1">
      <ClipVideo
        media={{ id: "viewer-demo", src: assetUrl(`/assets/${demo.video}`), poster: assetUrl(`/assets/${demo.poster}`), posterNotFirst: true }}
        loop
        videoRef={video}
        playRef={play}
        className="-mx-5 aspect-video md:mx-0 md:rounded-lg"
      >
        <a
          href={view.href}
          onClick={exact}
          className="absolute inset-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action"
        >
          <span className="sr-only">Open this scene in the 3D viewer</span>
        </a>
      </ClipVideo>
      <div>
        <a href={view.href} onClick={exact} className="inline-flex min-h-11 items-center gap-1 font-medium hover:underline hover:underline-offset-4">
          Open this scene
          <ChevronRight size={16} aria-hidden />
        </a>
        <p className="text-sm text-muted">Any member, outfit, motion and background, in 3D.</p>
        {/* what the demo shows, the part playing lit; a step plays the demo from there */}
        <ol className="mt-2 flex flex-wrap gap-1.5 md:flex-col md:items-start 2xl:flex-row">
          {demo.steps.map(([s, label]) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => seek(s)}
                aria-current={label === view.step ? "step" : undefined}
                className={`min-h-8 rounded-full border px-3 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${label === view.step ? "border-transparent bg-surface text-fg" : "border-line text-muted hover:text-fg"}`}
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
