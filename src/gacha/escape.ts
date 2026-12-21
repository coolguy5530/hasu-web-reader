import { useEffect, useRef } from "react";

/**
 * Escape, the game's Back (`backable`), for every gacha popup and screen: one listener and a stack, so a press closes
 * only the top one. The top one is the most recently opened (activated); `base` entries (the page's own "close the
 * dialog") come below every popup, whichever was opened first, as React runs a child's effects before its parent's.
 */
interface Entry {
  back: { current: () => void };
  base: boolean;
}
const stack: Entry[] = [];

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.isComposing) return;
  // a dialog outside the app's root on top (the beta's feedback form, its own React root) takes its own Escape
  const dialogs = document.querySelectorAll('[role="dialog"]');
  const last = dialogs[dialogs.length - 1];
  if (last && !last.closest("#root")) return;
  const top = [...stack].reverse().find((x) => !x.base) ?? stack[stack.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopPropagation();
  top.back.current();
}

/** Close this popup or screen on Escape while `active`, unless one opened after it is still open. */
export function useEscape(onBack: () => void, active = true, { base = false }: { base?: boolean } = {}) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!active) return;
    const entry = { back, base };
    stack.push(entry);
    if (stack.length === 1) addEventListener("keydown", onKey, true);
    return () => {
      stack.splice(stack.indexOf(entry), 1);
      if (!stack.length) removeEventListener("keydown", onKey, true);
    };
  }, [active, base]);
}
