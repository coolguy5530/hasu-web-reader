import { useEffect, useState } from "react";
import { dataUrl } from "../remoteAssets";

/**
 * A data file of the front page: null until it arrives, "failed" if it doesn't (the page shows what it has, and says
 * what's missing). Fetched once `wanted` first turns true (the tab that shows it is opened), then kept: a shared
 * `?tab=sekai` link on a phone doesn't download the story's and the lives' indexes it never shows.
 */
export function useData<T>(file: string, wanted = true): T | null | "failed" {
  const [data, setData] = useState<T | null | "failed">(null);
  const [asked, setAsked] = useState(wanted);
  if (wanted && !asked) setAsked(true);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    fetch(dataUrl(file))
      .then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => live && setData(d))
      .catch((e) => {
        console.warn(`${file}:`, e);
        if (live) setData("failed");
      });
    return () => {
      live = false;
    };
  }, [file, asked]);
  return data;
}

export const loaded = <T,>(d: T | null | "failed"): T | null => (d === "failed" ? null : d);
