import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RegisterFilterArgs } from '@/lib/api/register';

import { SEARCH_DEBOUNCE_MS, useDebouncedSearch } from './useDebouncedSearch';

/**
 * The register search box's debounce, apart from the control that shows it. Sends no
 * request: the hook only hands the filter up, and the text is synthetic.
 */

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

function setup(initial: RegisterFilterArgs = {}) {
    const onChange = vi.fn();
    const view = renderHook(({ filter }: { filter: RegisterFilterArgs }) => useDebouncedSearch(filter, onChange), {
        initialProps: { filter: initial },
    });
    return { ...view, onChange };
}

describe('useDebouncedSearch', () => {
    it('hands the text up trimmed, after the pause and not before', () => {
        const { result, onChange } = setup({ dateFrom: '2026-01-01' });

        act(() => result.current.setSearchText('  payee one '));
        act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1); });
        expect(onChange).not.toHaveBeenCalled();

        act(() => { vi.advanceTimersByTime(1); });
        // The rest of the filter rides along untouched.
        expect(onChange).toHaveBeenCalledWith({ dateFrom: '2026-01-01', search: 'payee one' });
    });

    it('restarts the pause on every keystroke', () => {
        const { result, onChange } = setup();

        act(() => result.current.setSearchText('pay'));
        act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50); });
        act(() => result.current.setSearchText('payee'));
        act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 50); });
        expect(onChange).not.toHaveBeenCalled();

        act(() => { vi.advanceTimersByTime(50); });
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith({ search: 'payee' });
    });

    it('applies at once on Enter, and the pause then has nothing left to apply', () => {
        const { result, onChange, rerender } = setup();

        act(() => result.current.setSearchText('payee'));
        act(() => result.current.applySearch());
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith({ search: 'payee' });

        // The page hands the new filter back; nothing is pending.
        rerender({ filter: { search: 'payee' } });
        act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS * 2); });
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('clears the filter\'s search when the box is emptied, leaving no empty string behind', () => {
        const { result, onChange } = setup({ search: 'payee' });

        act(() => result.current.setSearchText('   '));
        act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS); });

        expect(onChange).toHaveBeenCalledWith({ search: undefined });
    });

    it('follows a change made elsewhere (a chip, Clear all)', () => {
        const { result, rerender } = setup({ search: 'payee' });
        expect(result.current.searchText).toBe('payee');

        rerender({ filter: {} });

        expect(result.current.searchText).toBe('');
    });

    it('keeps a trailing space when the filter has only taken the text trimmed', () => {
        const { result, rerender } = setup();

        act(() => result.current.setSearchText('payee '));
        act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS); });
        rerender({ filter: { search: 'payee' } });

        // Eating the space would run the next word on to this one.
        expect(result.current.searchText).toBe('payee ');
    });
});
