import type { HTMLAttributes } from "react";

/**
 * A keyboard key drawn as a key cap, as in the keyboard shortcuts dialog. In running text, pass `-my-1` so its
 * padding doesn't make that line taller than the others.
 */
export function Keycap({ k, className = "", ...rest }: { k: string } & HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      {...rest}
      className={`inline-block min-w-[1.6rem] rounded-md border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-center font-mono text-[11px] leading-4 text-slate-100 shadow-[0_1px_0_#475569] ${className}`}
    >
      {k}
    </kbd>
  );
}
