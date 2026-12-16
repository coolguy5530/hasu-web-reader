/** A keyboard key drawn as a key cap, as in the keyboard shortcuts dialog. */
export function Keycap({ k, className = "" }: { k: string; className?: string }) {
  return (
    <kbd className={`inline-block min-w-[1.6rem] rounded-md border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-center font-mono text-[11px] leading-4 text-slate-100 shadow-[0_1px_0_#475569] ${className}`}>
      {k}
    </kbd>
  );
}
