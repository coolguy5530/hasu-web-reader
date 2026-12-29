import { useEffect } from "react";
import { assetUrl } from "./remoteAssets";

/**
 * What a phone's lock screen and the system's media controls show while a page plays (the Media Session API's
 * metadata): without it, iOS shows the site's address over an empty square. `artwork` is a bucket path under
 * `/assets/`: the story part's, the live's or the card's picture, as the site shows it.
 */
export type NowPlaying = { title: string; artist?: string; artwork?: string };

const SITE = "Hasunosora Archive";

/** Show `info` as what's playing while the calling page is up (null: nothing to show yet). */
export function useNowPlaying(info: NowPlaying | null): void {
  const { title, artist, artwork } = info ?? {};
  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!session || typeof MediaMetadata === "undefined" || !title) return;
    session.metadata = new MediaMetadata({ title, artist: artist ?? SITE, album: SITE, artwork: artwork ? [{ src: assetUrl(artwork) }] : [] });
    return () => {
      session.metadata = null;
    };
  }, [title, artist, artwork]);
}
