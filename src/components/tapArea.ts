/**
 * On touch screens, a tap area at least 44 × 44 px centred on a smaller control, without changing what's drawn: an
 * `::after` as big as the control or 44 px, whichever is more. The control has to be positioned (add `relative` to a
 * static one; an `absolute` one already is) and mustn't clip its overflow. Neighbours' areas overlap where they sit
 * closer than 44 px apart; the later one takes those taps.
 */
export const TAP_MIN_44 =
  "touch:after:absolute touch:after:left-1/2 touch:after:top-1/2 touch:after:h-full touch:after:w-full touch:after:min-h-11 touch:after:min-w-11 touch:after:-translate-x-1/2 touch:after:-translate-y-1/2 touch:after:content-['']";
