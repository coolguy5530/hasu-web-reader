import { Lock } from "lucide-react";

/**
 * View's "Where she stands" for one member or several: Back to centre (the chosen one), Line up (everyone in a row,
 * with others on the stage) and Lock places (drags, keys and the handles leave everyone where she is). The buttons
 * are the View window's own grey ones; Lock places a checkbox like the floor grid's.
 */
export function GroupPlaces({ many, locked, dancing, onResetPlace, onLineUp, onLock }: {
  /** Others on the stage. */
  many: boolean;
  locked: boolean;
  /** Several dance a live: its formation places them (Line up waits). */
  dancing: boolean;
  onResetPlace: () => void;
  onLineUp: () => void;
  onLock: (on: boolean) => void;
}) {
  const btn = "min-h-[44px] w-full rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale disabled:opacity-50 disabled:hover:bg-[#f0f2f5]";
  return (
    <>
      <h3 className="mb-1.5 text-xs font-semibold">{many ? "Where they stand" : "Where she stands"}</h3>
      <div className={many ? "grid grid-cols-2 gap-2" : ""}>
        <button onClick={onResetPlace} disabled={locked} className={btn}>
          Back to centre
        </button>
        {many && (
          <button onClick={onLineUp} disabled={locked || dancing} title={dancing ? "The live places them" : "Everyone in a row, facing front"} className={btn}>
            Line up
          </button>
        )}
      </div>
      <label className="flex min-h-[44px] items-center gap-3 text-sm">
        <input type="checkbox" checked={locked} onChange={(e) => onLock(e.target.checked)} className="h-5 w-5 accent-game-accent" />
        <span className="flex items-center gap-1.5">
          Lock places
          <Lock size={14} aria-hidden className="text-[#5b6474]" />
        </span>
      </label>
    </>
  );
}
