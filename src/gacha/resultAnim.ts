import { useEffect, useMemo, useRef, useState } from "react";
import { assetUrl } from "../remoteAssets";
import { evalCurve, type Key } from "./anim/timeline";

/**
 * The result screen's entrances and exits (#156, docs/gacha.md "The result's animations"): GachaResultNewUI's Animator
 * (controller GachaResultAnime) plays one clip per phase (GachaResultNewUI.SetPhase, 0x4BC32A0), exported as Unity keys
 * by scripts/export_gacha_result_anim.py to gacha/ui/result_anim.json. A property the playing clip doesn't animate
 * keeps the layout's value; a finished clip holds its last frame.
 */

export type ResultClipName =
  | "GachaResult_In" | "GachaResult_Out" | "GachaBonus_In" | "GachaBonus_Out"
  | "OneShotGachaResult_In" | "OneShotGachaResult_Out" | "OneShotGachaBonus_In" | "OneShotGachaBonus_Out";

interface ResultClip {
  length: number;
  curves: { path: string; prop: string; keys: Key[] }[];
}

interface ResultAnimJson {
  clips: Record<ResultClipName, ResultClip>;
}

let animPromise: Promise<ResultAnimJson | null> | null = null;
/** the clips (null if they can't load: the screen then shows without its animations) */
export function loadResultAnim(): Promise<ResultAnimJson | null> {
  animPromise ??= fetch(assetUrl("/assets/gacha/ui/result_anim.json")).then(
    (r) => (r.ok ? (r.json() as Promise<ResultAnimJson>) : null),
    () => null,
  );
  return animPromise;
}

/** A property's value at the clip's current time, or `fallback` where the clip doesn't animate it. */
export type Sample = (path: string, prop: string, fallback: number) => number;

const still: Sample = (_p, _q, fallback) => fallback;

/**
 * Play `name` from its start whenever it changes, once `playing` (until then it holds its first frame; null: nothing
 * plays). `onEnd` fires once when it has played through. With reduced motion, or without the clips, a clip is at its
 * end at once.
 */
export function useResultClip(name: ResultClipName | null, playing: boolean, onEnd?: () => void): Sample {
  const [anim, setAnim] = useState<ResultAnimJson | null | undefined>(undefined);
  // the time into the clip it was taken for: a new clip starts at 0 on its first render, not at the last one's time
  const [time, setTime] = useState<{ name: ResultClipName | null; t: number }>({ name, t: 0 });
  const t = time.name === name ? time.t : 0;
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    let live = true;
    void loadResultAnim().then((a) => live && setAnim(a));
    return () => {
      live = false;
    };
  }, []);
  const clip = name && anim ? anim.clips[name] : null;
  useEffect(() => {
    setTime({ name, t: 0 });
    if (!name || anim === undefined || !playing) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const length = clip?.length ?? 0;
    if (!clip || reduce) {
      setTime({ name, t: length });
      end.current?.();
      return;
    }
    const t0 = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      const s = (now - t0) / 1000;
      setTime({ name, t: Math.min(s, length) });
      if (s >= length) end.current?.();
      else raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [name, anim, clip, playing]);
  const curves = useMemo(() => new Map(clip?.curves.map((c) => [`${c.path}|${c.prop}`, c.keys])), [clip]);
  if (!clip) return still;
  return (path, prop, fallback) => {
    const keys = curves.get(`${path}|${prop}`);
    return keys ? evalCurve(keys, t) : fallback;
  };
}
