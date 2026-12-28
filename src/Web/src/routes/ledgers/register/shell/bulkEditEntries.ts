import type { BulkEditField } from '@/lib/types';

// The fields a register's bulk Edit offers, in its order and words. One list so every
// surface that offers the menu (the desktop bar's, the phone's sheet) says the same.
// Pure module (no React).

export interface BulkEditEntry {
    field: BulkEditField;
    label: string;
}

/**
 * The Edit menu's entries. Category is for banking registers: an investment register's
 * rows take their categories from the legs their action derives, so it passes
 * `includeCategory: false`.
 */
export function bulkEditEntries(includeCategory: boolean): BulkEditEntry[] {
    return [
        { field: 'payee', label: 'Payee…' },
        { field: 'memo', label: 'Memo…' },
        { field: 'date', label: 'Date…' },
        ...(includeCategory ? [{ field: 'category' as const, label: 'Category…' }] : []),
        { field: 'tags', label: 'Tags…' },
    ];
}
