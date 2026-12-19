import type { CSSProperties, InputHTMLAttributes } from "react";

/**
 * A range input drawn as the game's slider: its filled part in `action-gradient` (the game's Slider `Fill Area/Fill`
 * carries the #65defc→#938aff GradientColor; docs/ui.md, Tokens), a white round thumb. `accent-color` takes one colour,
 * so the track is drawn by `.game-range` in index.css, which needs how far to fill: `--f`, 0..1, from the value.
 */
export function GameRange({ className = "", style, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const min = Number(props.min ?? 0);
  const max = Number(props.max ?? 100);
  const value = Number(props.value ?? props.defaultValue ?? min);
  const f = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  return <input type="range" {...props} className={`game-range ${className}`} style={{ ...style, "--f": f } as CSSProperties} />;
}
