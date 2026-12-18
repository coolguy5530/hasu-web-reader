/**
 * The reader's keyboard focus ring, in the site's one accent `action` (docs/ui.md). The inset one is for cards and
 * parts in scrolling rows, which would clip a ring drawn outside them.
 */
export const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action";
export const FOCUS_INSET = "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action";

/**
 * A tap area 44 px across round a 36 px button with a 1 px border, on touch screens (the ::after is placed from inside
 * the border, so 5 px out reaches 4 px past the drawn edge).
 */
export const TAP_44 = "relative touch:after:absolute touch:after:-inset-[5px] touch:after:content-['']";

/**
 * The same for a 36 px borderless button in a row 8 px apart (the buttons over the story's picture): 4 px out each side,
 * so neighbours' areas meet in the gap without overlapping (tapArea.ts's TAP_MIN_44 keeps the width, for tighter rows).
 */
export const TAP_44_BARE = "relative touch:after:absolute touch:after:-inset-1 touch:after:content-['']";

/** The same for a 24 px borderless button (the dialogs' close buttons): 10 px out each side. */
export const TAP_44_SMALL = "relative touch:after:absolute touch:after:-inset-2.5 touch:after:content-['']";
