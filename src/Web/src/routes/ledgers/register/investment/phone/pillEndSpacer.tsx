/**
 * The list's end spacer for a page that shows the New transaction pill: the pill's height (the
 * 48px button and its 12px margin) plus the bottom inset, so the last card and the "Oldest
 * transaction" marker can scroll clear of it. A module constant, so the list's foot is not
 * re-mounted on each render.
 */
export const PILL_END_SPACER = <div aria-hidden data-end-spacer className="box-content h-fixed-60px pb-safe" />;
