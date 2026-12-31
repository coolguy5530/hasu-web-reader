import { useEffect } from "react";
import { assetUrl } from "./remoteAssets";

/**
 * What a phone's lock screen and the system's media controls show while a page plays (the Media Session API's
 * metadata): without it, iOS shows the site's address over an empty square. `artwork` is a bucket path under
 * `/assets/`: the story part's, the live's or the card's picture, as the site shows it.
 */
export type NowPlaying = { title: string; artist?: string; artwork?: string };

const SITE = "Hasunosora Archive";

/** the picture shown, as a data: URL: fetched by the page (signed, from the site's copies: remoteAssets.ts), since the
 *  system fetches artwork on its own, maybe without the Origin or Referer the signer asks for */
let shownArt: { path: string; url: string } | null = null;

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Show `info` as what's playing while the calling page is up (null: nothing to show yet). */
export function useNowPlaying(info: NowPlaying | null): void {
  const { title, artist, artwork } = info ?? {};
  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!session || typeof MediaMetadata === "undefined" || !title) return;
    const show = (art: string | undefined) =>
      (session.metadata = new MediaMetadata({ title, artist: artist ?? SITE, album: SITE, artwork: art ? [{ src: art }] : [] }));
    // (a new name over the same picture keeps it; a new picture follows once it's in)
    const kept = artwork && shownArt?.path === artwork ? shownArt.url : undefined;
    show(kept);
    if (!artwork || kept) return;
    let live = true;
    fetch(assetUrl(artwork))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`${r.status}`))))
      .then(asDataUrl)
      .then((url) => {
        if (!live) return;
        shownArt = { path: artwork, url };
        show(url);
      })
      .catch(() => {}); // no picture: the name alone
    return () => {
      live = false;
    };
  }, [title, artist, artwork]);
  // cleared as the page goes, not between names (which would take the player off the lock screen and back)
  useEffect(
    () => () => {
      if (typeof navigator !== "undefined" && navigator.mediaSession) navigator.mediaSession.metadata = null;
      shownArt = null;
    },
    []
  );
}
