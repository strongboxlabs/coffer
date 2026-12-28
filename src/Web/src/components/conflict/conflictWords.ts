// The words every version-conflict dialog shares, a transaction's and every other thing's
// (FU-100, ADR-0126), so the two frames say the same things and cannot drift.

/** The column headings of the table of differing fields. */
export const CONFLICT_COLUMNS = { field: 'Field', mine: 'Your edit', current: 'Current' } as const;

/** The three buttons' labels. */
export const CONFLICT_CHOICE_LABELS = {
    cancel: 'Cancel',
    current: 'Use current',
    mine: 'Keep mine',
} as const;
