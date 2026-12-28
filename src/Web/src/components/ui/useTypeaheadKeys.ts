import { useCallback, useEffect, useState } from 'react';

/**
 * The highlight and key rules of a suggestion list, shared by the desktop Typeahead and
 * the phone's Payee field so that Enter and Tab mean the same on both.
 *
 *   - Whenever the rows change, the first row is highlighted (or the creation row, when
 *     it is the only one), so Enter with a list on screen takes a suggestion without an
 *     arrow key. With nothing to pick there is no highlight and Enter passes through to
 *     the form.
 *   - Arrow keys step through the rows (and the creation row after them), wrapping.
 *   - `taken` is what Enter or Tab would pick right now: only while the list is open.
 */
export type TypeaheadPick<T> =
    | { kind: 'row'; item: T }
    | { kind: 'creation' };

export function useTypeaheadKeys<T>({
    rows,
    creationRow,
    open,
}: {
    /** The rows on screen, in order. */
    rows: readonly T[];
    /** Whether a creation row follows them. */
    creationRow: boolean;
    /** Whether the list is open: the user has focused or typed in the field. */
    open: boolean;
}) {
    const [highlightIndex, setHighlightIndex] = useState(-1);
    const totalSelectable = rows.length + (creationRow ? 1 : 0);
    const creationRowIndex = creationRow ? rows.length : -1;

    // First row wins; if there are none but a creation row is visible, that one.
    useEffect(() => {
        setHighlightIndex(rows.length > 0 || creationRow ? 0 : -1);
    }, [rows, creationRow]);

    const step = useCallback((direction: 1 | -1) => {
        setHighlightIndex((prev) => (
            totalSelectable === 0 ? -1 : (prev + direction + totalSelectable) % totalSelectable
        ));
    }, [totalSelectable]);

    let taken: TypeaheadPick<T> | null = null;
    if (open) {
        if (creationRow && highlightIndex === creationRowIndex) {
            taken = { kind: 'creation' };
        } else if (highlightIndex >= 0 && rows[highlightIndex] !== undefined) {
            taken = { kind: 'row', item: rows[highlightIndex]! };
        }
    }

    return { highlightIndex, setHighlightIndex, creationRowIndex, totalSelectable, step, taken };
}
