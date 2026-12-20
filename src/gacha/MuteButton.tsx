import { Volume2, VolumeX } from "lucide-react";
import { gachaSound, useSoundOn } from "./sound";
import type { Strings } from "./strings";

/**
 * The sound on / off, in the top-left corner of the pull and the result (the top screens have it in their header), so
 * the music can be turned off from anywhere. A tap on it isn't a tap on the pull (it stops the pointer event).
 */
export function MuteButton({ t }: { t: Strings }) {
  const on = useSoundOn();
  const label = on ? t.soundOff : t.soundOn;
  return (
    <button
      type="button"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        gachaSound.setOn(!on);
      }}
      aria-label={label}
      aria-pressed={!on}
      title={label}
      className="pointer-events-auto absolute z-40 flex h-10 w-10 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-sm transition hover:bg-black/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      style={{ left: "calc(env(safe-area-inset-left) + 12px)", top: "calc(env(safe-area-inset-top) + 12px)" }}
    >
      {on ? <Volume2 size={18} /> : <VolumeX size={18} />}
    </button>
  );
}
