import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TagDto } from '@/lib/types';
import { TAG_MAX_LENGTH, useTagPicker, type UseTagPickerArgs } from './useTagPicker';

/** The state and rules of a tag picker, apart from how it is drawn. Every name is synthetic. */

const tag = (name: string, color: string | null = null): TagDto => ({
    id: `id-${name}`, name, color, version: 1, usageCount: 0, transactionCount: 0,
});

const DICTIONARY = [tag('travel'), tag('Bills'), tag('alpha'), tag('Zeta')];

function setup(over: Partial<UseTagPickerArgs> = {}) {
    const onChange = vi.fn();
    const args: UseTagPickerArgs = { tags: [], allTags: DICTIONARY, onChange, ...over };
    const hook = renderHook((props: UseTagPickerArgs) => useTagPicker(props), { initialProps: args });
    return { onChange, ...hook };
}

describe('useTagPicker', () => {
    it('lists the dictionary sorted by name, case and accents set aside', () => {
        const { result } = setup();

        expect(result.current.pool.map((t) => t.name)).toEqual(['alpha', 'Bills', 'travel', 'Zeta']);
        expect(result.current.matches).toEqual(result.current.pool);
    });

    it('narrows the list by a case-blind substring of the name', () => {
        const { result } = setup();

        act(() => result.current.setFilter('  L '));
        expect(result.current.matches.map((t) => t.name)).toEqual(['alpha', 'Bills', 'travel']);

        act(() => result.current.setFilter('zzz'));
        expect(result.current.matches).toEqual([]);
        expect(result.current.pool).toHaveLength(4);
    });

    it('applies a tag by adding it to the set, and removes one that is applied, case-blind', () => {
        const { result, onChange } = setup({ tags: ['alpha', 'Zeta'] });

        act(() => result.current.toggle('Bills'));
        expect(onChange).toHaveBeenLastCalledWith(['alpha', 'Zeta', 'Bills']);

        act(() => result.current.toggle('ALPHA'));
        expect(onChange).toHaveBeenLastCalledWith(['Zeta']);
        expect(result.current.isApplied('zeta')).toBe(true);
        expect(result.current.isApplied('travel')).toBe(false);
    });

    it('stops adding at the limit but still removes', () => {
        const { result, onChange } = setup({ tags: ['alpha', 'Zeta'], maxCount: 2 });

        expect(result.current.atLimit).toBe(true);
        expect(result.current.isBlocked('Bills')).toBe(true);
        expect(result.current.isBlocked('alpha')).toBe(false);

        act(() => result.current.toggle('Bills'));
        expect(onChange).not.toHaveBeenCalled();

        act(() => result.current.toggle('alpha'));
        expect(onChange).toHaveBeenCalledWith(['Zeta']);
    });

    it('lets a set already over its limit be trimmed, not grown', () => {
        const { result, onChange } = setup({ tags: ['alpha', 'Zeta', 'Bills'], maxCount: 3 });

        expect(result.current.atLimit).toBe(true);
        act(() => result.current.toggle('Bills'));
        expect(onChange).toHaveBeenCalledWith(['alpha', 'Zeta']);
    });

    it('offers to create only a new name that fits: not empty, not too long, not in the dictionary, room left', () => {
        const { result } = setup({ maxCount: 5 });

        expect(result.current.canCreate).toBe(false);

        act(() => result.current.setFilter('  fresh  '));
        expect(result.current.createName).toBe('fresh');
        expect(result.current.canCreate).toBe(true);

        act(() => result.current.setFilter('ALPHA'));
        expect(result.current.canCreate).toBe(false);

        act(() => result.current.setFilter('x'.repeat(TAG_MAX_LENGTH)));
        expect(result.current.canCreate).toBe(true);
        act(() => result.current.setFilter('x'.repeat(TAG_MAX_LENGTH + 1)));
        expect(result.current.canCreate).toBe(false);
    });

    it('offers no create row once the set is full', () => {
        const { result } = setup({ tags: ['alpha'], maxCount: 1 });

        act(() => result.current.setFilter('fresh'));
        expect(result.current.canCreate).toBe(false);
    });

    it('creates the typed name after the applied ones, and clears the filter', () => {
        const { result, onChange } = setup({ tags: ['alpha'] });

        act(() => result.current.setFilter(' fresh '));
        act(() => result.current.create());

        expect(onChange).toHaveBeenCalledWith(['alpha', 'fresh']);
        expect(result.current.filter).toBe('');
    });

    it('creates nothing when the name is not allowed', () => {
        const { result, onChange } = setup();

        act(() => result.current.setFilter('Bills'));
        act(() => result.current.create());

        expect(onChange).not.toHaveBeenCalled();
        expect(result.current.filter).toBe('Bills');
    });

    describe('while this side inherits the other side\'s tags', () => {
        const inherited = ['Bills', 'travel'];

        it('edits the inherited set: the first change keeps the rest of what was shown', () => {
            const { result, onChange } = setup({ tags: [], placeholderTags: inherited });

            expect(result.current.inheriting).toBe(true);
            expect(result.current.effective).toEqual(inherited);
            expect(result.current.isApplied('bills')).toBe(true);

            act(() => result.current.toggle('alpha'));
            expect(onChange).toHaveBeenLastCalledWith(['Bills', 'travel', 'alpha']);

            act(() => result.current.toggle('Bills'));
            expect(onChange).toHaveBeenLastCalledWith(['travel']);
        });

        it('creates onto the inherited set', () => {
            const { result, onChange } = setup({ tags: [], placeholderTags: inherited });

            act(() => result.current.setFilter('fresh'));
            act(() => result.current.create());

            expect(onChange).toHaveBeenCalledWith(['Bills', 'travel', 'fresh']);
        });

        it('counts the inherited set against the limit', () => {
            const { result } = setup({ tags: [], placeholderTags: inherited, maxCount: 2 });

            expect(result.current.atLimit).toBe(true);
            expect(result.current.isBlocked('alpha')).toBe(true);
        });

        it('stops inheriting once the side has tags of its own, or the other side has none', () => {
            const own = setup({ tags: ['alpha'], placeholderTags: inherited });
            expect(own.result.current.inheriting).toBe(false);
            expect(own.result.current.effective).toEqual(['alpha']);

            const none = setup({ tags: [], placeholderTags: [] });
            expect(none.result.current.inheriting).toBe(false);
            expect(none.result.current.effective).toEqual([]);
        });
    });

    it('follows the tags it is given on a later render', () => {
        const { result, rerender, onChange } = setup({ tags: [] });

        rerender({ tags: ['Zeta'], allTags: DICTIONARY, onChange });

        expect(result.current.effective).toEqual(['Zeta']);
        expect(result.current.isApplied('zeta')).toBe(true);
    });
});
