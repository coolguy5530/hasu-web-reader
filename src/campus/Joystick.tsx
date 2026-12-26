import { useRef, useState } from "react";

/** The pad's radius and the knob's (CSS px). */
const PAD = 56;
const KNOB = 26;

/**
 * A thumbstick in the bottom-left corner: press anywhere in its corner and drag; it reports the push (x right, y up the
 * screen, length 0-1) until let go. The pad rests in the corner and jumps to where the thumb goes down. Its presses
 * don't reach the canvas, so they don't turn the view.
 */
export function Joystick({ onChange }: { onChange: (x: number, y: number) => void }) {
  /** The press: its pointer, and where it went down in the corner's box (px). */
  const press = useRef<{ id: number; x: number; y: number; cx: number; cy: number } | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const update = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    let dx = e.clientX - p.cx, dy = e.clientY - p.cy;
    const l = Math.hypot(dx, dy);
    if (l > PAD) {
      dx *= PAD / l;
      dy *= PAD / l;
    }
    setKnob({ x: dx, y: dy });
    onChange(dx / PAD, -dy / PAD);
  };
  const end = (e: React.PointerEvent) => {
    if (press.current?.id !== e.pointerId) return;
    press.current = null;
    setAt(null);
    setKnob({ x: 0, y: 0 });
    onChange(0, 0);
  };

  return (
    <div
      className="absolute bottom-0 left-0 h-[45%] w-1/2 touch-none"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const r = e.currentTarget.getBoundingClientRect();
        press.current = { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top, cx: e.clientX, cy: e.clientY };
        setAt({ x: e.clientX - r.left, y: e.clientY - r.top });
      }}
      onPointerMove={update}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div
        className="pointer-events-none absolute rounded-full border-2 border-white/60 bg-black/25"
        style={at
          ? { width: PAD * 2, height: PAD * 2, left: at.x - PAD, top: at.y - PAD }
          : { width: PAD * 2, height: PAD * 2, left: "max(1.5rem, env(safe-area-inset-left))", bottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
      >
        <div
          className="absolute rounded-full bg-white/85 shadow"
          style={{ width: KNOB * 2, height: KNOB * 2, left: PAD - KNOB + knob.x, top: PAD - KNOB + knob.y }}
        />
      </div>
    </div>
  );
}
