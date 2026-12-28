// What a register prints for a selection, written once so the desktop's bulk footer and the
// phone's selection title bar say it the same way (the phone reuses the desktop's cues unless the
// device gives a reason). Sizes and the target's box stay with each side.

/** The count: "15 selected", with " · 3 read-only" when some of them are. */
export function selectionCountLabel(selectedCount: number, readOnlyCount = 0): string {
    return readOnlyCount > 0
        ? `${selectedCount} selected · ${readOnlyCount} read-only`
        : `${selectedCount} selected`;
}

/** The count's face: mono with aligned digits, muted. */
export const SELECTION_COUNT_CLASS = 'font-mono tabular-nums text-text-muted';

/** The mark that clears the selection, beside the count. */
export const CLEAR_SELECTION_MARK = '✕';

/** The clear mark's button: subtle, going to the text colour on hover. */
export const CLEAR_SELECTION_CLASS =
    'rounded px-1 leading-none text-text-subtle transition-colors hover:bg-surface-hover hover:text-text';
