import { useEffect, useState, type RefObject } from "react";

/**
 * Full screen for the card page's movies (#412): the picture itself where the browser puts any element full screen
 * (the Fullscreen API; Safari before 16.4 prefixed), else, on an iPhone, whose Safari puts only a <video> full screen,
 * the movie in the system's player (webkitEnterFullscreen).
 */

type WebkitDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => void };
export type WebkitVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitDisplayingFullscreen?: boolean };

/** whether this browser puts any element full screen (no on an iPhone) */
export const elementFullscreen = () => {
  const d = document as WebkitDocument;
  return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
};

/** whether a movie can go full screen here at all, one way or the other */
export const canFullscreen = () => typeof document !== "undefined" && (elementFullscreen() || "webkitEnterFullscreen" in HTMLVideoElement.prototype);

export const fullscreenElement = () => {
  const d = document as WebkitDocument;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
};

export function enterFullscreen(el: HTMLElement): void {
  const e = el as WebkitElement;
  if (e.requestFullscreen) void e.requestFullscreen().catch(() => {});
  else e.webkitRequestFullscreen?.();
}

export function exitFullscreen(): void {
  const d = document as WebkitDocument;
  if (d.exitFullscreen) void d.exitFullscreen().catch(() => {});
  else d.webkitExitFullscreen?.();
}

/** whether `ref`'s element is the one full screen */
export function useIsFullscreen(ref: RefObject<HTMLElement>): boolean {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const sync = () => setFull(!!ref.current && fullscreenElement() === ref.current);
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, [ref]);
  return full;
}
