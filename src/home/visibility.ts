import { useEffect, useState, type RefObject } from "react";

/** The user's reduced-motion setting, followed while the page is open (the front page's montage and Story row). */
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
export function useReducedMotion(): boolean {
  const [on, setOn] = useState(() => matchMedia(REDUCED_MOTION).matches);
  useEffect(() => {
    const mq = matchMedia(REDUCED_MOTION);
    const change = () => setOn(mq.matches);
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, []);
  return on;
}

/** Whether at least a quarter of the element is on screen and the tab is visible: what something that moves waits for. */
export function useOnScreenAndVisible(ref: RefObject<Element | null>): boolean {
  const [onScreen, setOnScreen] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.25 });
    if (ref.current) io.observe(ref.current);
    const vis = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", vis);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", vis);
    };
  }, [ref]);
  return onScreen && visible;
}

/** `:focus-visible` where the browser knows it (Safari before 15.4 throws on the selector). */
export function isFocusVisible(el: Element): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return false;
  }
}
