/**
 * On touch screens, a tap area at least 44 px tall centred on a smaller control, without changing what's drawn: an
 * `::after` as tall as the control or 44 px, whichever is more, and exactly as wide (wider would reach over a
 * neighbour in a tight row, and the later button would take its taps). The control has to be positioned (add
 * `relative` to a static one) and mustn't clip its overflow.
 */
export const TAP_MIN_44 =
  "touch:after:absolute touch:after:inset-x-0 touch:after:top-1/2 touch:after:h-full touch:after:min-h-11 touch:after:-translate-y-1/2 touch:after:content-['']";
