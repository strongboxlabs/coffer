import { useEffect, useState } from 'react';

import type { RegisterFilterArgs } from '@/lib/api/register';

/** How long the box waits after the last keystroke before the filter takes its text. */
export const SEARCH_DEBOUNCE_MS = 300;

export interface DebouncedSearch {
    /** What the box shows. */
    searchText: string;
    setSearchText: (text: string) => void;
    /** Apply the box's text to the filter now (Enter), without waiting out the pause. */
    applySearch: () => void;
}

/**
 * The register search box's text, debounced into the filter. Search is held locally so
 * each keystroke does not re-seed the window; it reaches the filter after a pause, or at
 * once on Enter (`applySearch`). The rest of the filter applies immediately (it changes
 * less often).
 *
 * The box follows the filter when it changes from elsewhere (a chip, Clear all), but not
 * when the filter has only taken the box's own text trimmed: a pause after a space would
 * otherwise eat the space and run the next word on.
 *
 * `onChange` must be a stable reference (a state setter, not an inline arrow): the pause
 * restarts whenever it changes, so an unstable one would never let a pause finish.
 */
export function useDebouncedSearch(
    filter: RegisterFilterArgs,
    onChange: (next: RegisterFilterArgs) => void,
): DebouncedSearch {
    const [searchText, setSearchText] = useState(filter.search ?? '');
    useEffect(() => {
        setSearchText((typed) => (typed.trim() === (filter.search ?? '') ? typed : filter.search ?? ''));
    }, [filter.search]);
    const applySearch = () => {
        const trimmed = searchText.trim();
        if (trimmed !== (filter.search ?? '')) onChange({ ...filter, search: trimmed || undefined });
    };
    useEffect(() => {
        const trimmed = searchText.trim();
        const current = filter.search ?? '';
        if (trimmed === current) return;
        const t = setTimeout(() => onChange({ ...filter, search: trimmed || undefined }), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(t);
    }, [searchText, filter, onChange]);
    return { searchText, setSearchText, applySearch };
}
