import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CURRENCIES, MOST_USED_CURRENCIES } from '@/lib/currencies';

import { SearchableChoiceSheet } from './SearchableChoiceSheet';
import { currencyChoiceGroups } from './searchableChoices';

/**
 * A choice from a long list, found by typing: a 48px search field with no magnifier, the rows in
 * groups with printed headings (the currency pickers) or in one flat list (the tag-merge target),
 * 52px rows, the picked row checked. Synthetic words only.
 */

function renderCurrency(current = 'USD', over: { onPick?: (v: string) => void } = {}) {
    const onPick = over.onPick ?? vi.fn();
    render(
        <SearchableChoiceSheet
            title="Currency"
            groups={currencyChoiceGroups(current)}
            value={current}
            onPick={onPick}
            onClose={() => {}}
        />,
    );
    return { onPick, dialog: screen.getByRole('dialog', { name: 'Currency' }) };
}

const rowsOf = (scope: HTMLElement) =>
    within(scope).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') !== null);

describe('SearchableChoiceSheet over the currency list', () => {
    it('opens on "Most used" with the desktop\'s codes in the desktop\'s order, then "All currencies" with every other code', () => {
        const { dialog } = renderCurrency();

        const headings = within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
        expect(headings).toEqual(['Most used', 'All currencies']);

        const codes = rowsOf(dialog).map((r) => (r.textContent ?? '').slice(0, 3));
        // The whole list, once each, the most used first and in their own order.
        expect(codes).toEqual([...CURRENCIES]);
        expect(codes.slice(0, MOST_USED_CURRENCIES.length)).toEqual([...MOST_USED_CURRENCIES]);
        expect(new Set(codes).size).toBe(codes.length);
    });

    it('reads each row as its code and its name', () => {
        renderCurrency();

        expect(screen.getByRole('button', { name: /^EUR · Euro/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /^JPY · / })).toBeTruthy();
    });

    it('draws 52px rows, the picked one checked and on the soft accent, the others not', () => {
        const { dialog } = renderCurrency('EUR');

        for (const row of rowsOf(dialog)) expect(row).toHaveClass('min-h-fixed-52px');
        const picked = rowsOf(dialog).filter((r) => r.getAttribute('aria-pressed') === 'true');
        expect(picked).toHaveLength(1);
        expect(picked[0]).toHaveTextContent(/^EUR · Euro/);
        expect(picked[0]).toHaveTextContent('✓');
        expect(picked[0]).toHaveClass('bg-accent-soft');
        expect(within(dialog).getAllByText('✓')).toHaveLength(1);
    });

    it('narrows both groups by what is typed, headings kept over the groups that still hold a row', async () => {
        const { dialog } = renderCurrency();

        await userEvent.type(within(dialog).getByRole('searchbox'), 'eu');

        const headings = within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
        expect(headings).toEqual(['Most used', 'All currencies']);
        const mostUsed = within(dialog).getByRole('heading', { name: 'Most used' }).closest('section')!;
        expect(rowsOf(mostUsed).map((r) => r.textContent)).toEqual(['EUR · Euro']);
        const all = within(dialog).getByRole('heading', { name: 'All currencies' }).closest('section')!;
        const allCodes = rowsOf(all).map((r) => (r.textContent ?? '').slice(0, 3));
        expect(allCodes).toContain('MDL');
        expect(allCodes).toContain('RON');
        expect(allCodes).not.toContain('USD');
    });

    it('matches the code as well as the name, whatever the case', async () => {
        const { dialog } = renderCurrency();

        await userEvent.type(within(dialog).getByRole('searchbox'), 'jp');

        expect(rowsOf(dialog).map((r) => (r.textContent ?? '').slice(0, 3))).toContain('JPY');
    });

    it('drops a heading whose group has no row left', async () => {
        const { dialog } = renderCurrency();

        await userEvent.type(within(dialog).getByRole('searchbox'), 'usd');

        expect(within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Most used']);
    });

    it('says nothing matches, with no heading and no row, for a search that finds nothing', async () => {
        const { dialog } = renderCurrency();

        await userEvent.type(within(dialog).getByRole('searchbox'), 'zzzz');

        expect(within(dialog).getByText('Nothing matches “zzzz”')).toBeTruthy();
        expect(within(dialog).queryByRole('heading', { level: 3 })).toBeNull();
        expect(within(dialog).queryAllByRole('button').filter((b) => b.getAttribute('aria-pressed') !== null)).toHaveLength(0);
    });

    it('hands the code to onPick on a tap and leaves closing to the caller', async () => {
        const onPick = vi.fn();
        renderCurrency('USD', { onPick });

        await userEvent.click(screen.getByRole('button', { name: /^GBP · / }));

        expect(onPick).toHaveBeenCalledWith('GBP');
        expect(screen.getByRole('dialog', { name: 'Currency' })).toBeTruthy();
    });

    it('offers a stored code the list no longer holds first, so the picker can still show it', () => {
        const { dialog } = renderCurrency('XXX');

        const first = rowsOf(dialog)[0]!;
        expect(first).toHaveTextContent(/^XXX/);
        expect(first).toHaveAttribute('aria-pressed', 'true');
    });
});

describe('SearchableChoiceSheet as a flat list', () => {
    const TAGS = [
        { value: 't-1', label: 'household' },
        { value: 't-2', label: 'weekly' },
        { value: 't-3', label: 'household travel' },
    ];

    it('draws one list with no headings, and keeps the search field 48px with no magnifier', () => {
        render(<SearchableChoiceSheet title="Merge into" options={TAGS} value={null} onPick={() => {}} onClose={() => {}} />);

        const dialog = screen.getByRole('dialog', { name: 'Merge into' });
        expect(rowsOf(dialog).map((r) => r.textContent)).toEqual(['household', 'weekly', 'household travel']);
        expect(within(dialog).queryByRole('heading', { level: 3 })).toBeNull();
        const search = within(dialog).getByRole('searchbox', { name: 'Search Merge into' });
        expect(search).toHaveClass('h-control-48px', 'text-base');
        // No magnifier: the search field is the only thing in its row.
        expect(search.parentElement!.querySelector('svg')).toBeNull();
        // Nothing is picked when no value is given.
        expect(rowsOf(dialog).every((r) => r.getAttribute('aria-pressed') === 'false')).toBe(true);
    });

    it('matches on the label and never on the value', async () => {
        render(<SearchableChoiceSheet title="Merge into" options={TAGS} value="t-2" onPick={() => {}} onClose={() => {}} />);
        const dialog = screen.getByRole('dialog', { name: 'Merge into' });

        await userEvent.type(within(dialog).getByRole('searchbox'), 'house');
        expect(rowsOf(dialog).map((r) => r.textContent)).toEqual(['household', 'household travel']);

        await userEvent.clear(within(dialog).getByRole('searchbox'));
        await userEvent.type(within(dialog).getByRole('searchbox'), 't-2');
        expect(within(dialog).getByText('Nothing matches “t-2”')).toBeTruthy();
    });

    it('prints the caller\'s words for an empty result', async () => {
        render(
            <SearchableChoiceSheet
                title="Merge into"
                options={TAGS}
                value={null}
                emptyText={(q) => `No tag called ${q}`}
                onPick={() => {}}
                onClose={() => {}}
            />,
        );

        await userEvent.type(screen.getByRole('searchbox'), 'zzz');

        expect(screen.getByText('No tag called zzz')).toBeTruthy();
    });
});
