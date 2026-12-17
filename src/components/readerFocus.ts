/**
 * The reader's keyboard focus ring, in its own accent (the reader keeps its look: docs/ui.md). The inset one is for
 * cards and parts in scrolling rows, which would clip a ring drawn outside them.
 */
export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9db8ff]";
export const FOCUS_INSET = "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#9db8ff]";

/**
 * A tap area 44 px across round a 36 px button with a 1 px border, on touch screens (the ::after is placed from inside
 * the border, so 5 px out reaches 4 px past the drawn edge).
 */
export const TAP_44 = "relative touch:after:absolute touch:after:-inset-[5px] touch:after:content-['']";

/** The same for a 24 px borderless button (the dialogs' close buttons): 10 px out each side. */
export const TAP_44_SMALL = "relative touch:after:absolute touch:after:-inset-2.5 touch:after:content-['']";
