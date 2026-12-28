// The register's small visual cues, written once so the desktop's controls and the phone's
// sheets cannot drift apart (the owner rule: the phone reuses the desktop's cues unless the
// device gives a real reason). What is here is what both draw the same: the picked row of a
// menu, its count and mark, the filter chip, Clear all, the match count and the date rail's pill
// and active mark. Sizes, padding and arrangement stay with each side.

/** A menu row that is the picked one: medium weight in the accent. */
export const MENU_ROW_PICKED_CLASS = 'font-medium text-accent';

/** A menu row that is not picked. */
export const MENU_ROW_CLASS = 'text-text';

/** The count beside a menu row: subtle, in the sans face, its digits aligned. */
export const MENU_COUNT_CLASS = 'tabular-nums text-text-subtle';

/** The mark at a picked row's end: the ✓ of the Show menu, or the Sort menu's direction arrow. */
export const MENU_MARK_CLASS = 'text-accent';

/** The picked row's ✓. Decoration: the row's state is `aria-selected` / `aria-pressed` / `aria-checked`. */
export function PickedMark() {
    return <span aria-hidden className={MENU_MARK_CLASS}>✓</span>;
}

/** An active-filter chip: accent text and rule on the soft accent. */
export const FILTER_CHIP_CLASS = 'rounded border border-accent bg-accent-soft text-accent';

/** The "Clear all" of the active-filter row: subtle and underlined. */
export const CLEAR_ALL_CLASS = 'text-text-subtle underline';

/** The active-filter row's match count: subtle. */
export const MATCH_COUNT_CLASS = 'text-text-subtle';

/** The date rail's pill that names the month under the pointer: medium weight, on an opaque
 *  surface with a rule and a shadow, since it can overlap the data. Size and padding are the
 *  caller's. */
export const SCROLL_PILL_CLASS =
    'whitespace-nowrap rounded border border-border bg-surface font-medium tabular-nums text-text shadow-md';

/** The date rail's mark of where the list is now: the accent. */
export const SCROLL_ACTIVE_MARK_CLASS = 'bg-accent';

/** The bulk bar's Delete: the danger colour at rest and on hover, over the ghost button's own. */
export const BULK_DELETE_TONE_CLASS = 'text-state-danger hover:text-state-danger';
