import { useEffect, useSyncExternalStore } from "react";
import { dataUrl } from "../remoteAssets";

/**
 * A translation file in public/data/ fetched once, the first time a page asks (src/i18n/liveNames.ts, storyTerms.ts).
 * A failed fetch resolves to `empty` and is tried again on the next ask, so a page opened offline gets the English once
 * it's back online.
 */
export function lazyJson<T>(file: string, empty: T) {
  let value: T | null = null;
  let loading: Promise<T> | null = null;
  const listeners = new Set<() => void>();
  const subscribe = (f: () => void) => {
    listeners.add(f);
    return () => void listeners.delete(f);
  };
  const get = () => value;
  const load = (): Promise<T> => {
    if (value) return Promise.resolve(value);
    loading ??= fetch(dataUrl(file))
      .then((r) => {
        if (!r.ok) throw new Error(`${file}: ${r.status}`);
        return r.json() as Promise<T>;
      })
      .then((v) => {
        value = v;
        listeners.forEach((f) => f());
        return v;
      })
      .catch(() => {
        loading = null;
        return empty;
      });
    return loading;
  };
  return {
    get,
    load,
    /** the file for a component, fetched on its first render while `want`; it draws again once the file is in */
    use(want = true): T | null {
      const v = useSyncExternalStore(subscribe, get);
      useEffect(() => {
        if (want) void load();
      }, [want]);
      return v;
    },
  };
}
