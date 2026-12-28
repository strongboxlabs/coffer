import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SortSheet } from './ViewSheets';

/**
 * The Sort sheet over any column list (the securities catalog, a security's tables, a report's
 * Transactions): the register's own columns stay the default (FilterSheet.parameters.test.tsx
 * holds those, unedited). Synthetic columns only.
 */

type Column = 'amount' | 'name' | 'symbol';
const COLUMNS: readonly Column[] = ['amount', 'name', 'symbol'];
const LABELS: Record<Column, string> = { amount: 'Amount', name: 'Security name', symbol: 'Symbol' };
const labelOf = (c: Column) => LABELS[c];

const labels = () => screen.getAllByRole('radio').map((r) => r.textContent?.replace(/[↑↓]/g, '').trim());

describe('SortSheet over a column list of its own', () => {
    it('offers exactly the columns given, in their order and words, and none of the register\'s', () => {
        render(
            <SortSheet
                sort={{ column: 'amount', dir: 'desc' }}
                columns={COLUMNS}
                labelOf={labelOf}
                onPick={() => {}}
                onClose={() => {}}
            />,
        );

        expect(screen.getByRole('dialog', { name: 'Sort' })).toBeTruthy();
        expect(screen.getByRole('radiogroup', { name: 'Sort' })).toBeTruthy();
        expect(labels()).toEqual(['Amount', 'Security name', 'Symbol']);
    });

    it('checks the chosen column and shows its direction, and no other', () => {
        render(
            <SortSheet
                sort={{ column: 'name', dir: 'asc' }}
                columns={COLUMNS}
                labelOf={labelOf}
                onPick={() => {}}
                onClose={() => {}}
            />,
        );

        expect(screen.getByRole('radio', { name: /Security name/ })).toBeChecked();
        expect(screen.getByRole('radio', { name: /Security name/ })).toHaveTextContent('↑');
        expect(screen.getByRole('radio', { name: 'Amount' })).not.toBeChecked();
        expect(screen.getAllByText(/^[↑↓]$/)).toHaveLength(1);
    });

    it('checks nothing and shows no arrow while no sort is in force', () => {
        render(<SortSheet sort={null} columns={COLUMNS} labelOf={labelOf} onPick={() => {}} onClose={() => {}} />);

        // Anchored on the settled rows first.
        expect(labels()).toEqual(['Amount', 'Security name', 'Symbol']);
        expect(screen.queryAllByRole('radio', { checked: true })).toHaveLength(0);
        expect(screen.queryByText(/^[↑↓]$/)).toBeNull();
    });

    it('flips the chosen column and starts any other in the direction its kind reads first', async () => {
        const onPick = vi.fn();
        render(
            <SortSheet
                sort={{ column: 'amount', dir: 'desc' }}
                columns={COLUMNS}
                labelOf={labelOf}
                firstDir={(c) => (c === 'amount' ? 'desc' : 'asc')}
                onPick={onPick}
                onClose={() => {}}
            />,
        );

        await userEvent.click(screen.getByRole('radio', { name: /Amount/ }));
        expect(onPick).toHaveBeenLastCalledWith({ column: 'amount', dir: 'asc' });
        await userEvent.click(screen.getByRole('radio', { name: 'Symbol' }));
        expect(onPick).toHaveBeenLastCalledWith({ column: 'symbol', dir: 'asc' });
    });

    it('starts a column in the direction given for it, descending for a figure', async () => {
        const onPick = vi.fn();
        render(
            <SortSheet
                sort={{ column: 'name', dir: 'asc' }}
                columns={COLUMNS}
                labelOf={labelOf}
                firstDir={(c) => (c === 'amount' ? 'desc' : 'asc')}
                onPick={onPick}
                onClose={() => {}}
            />,
        );

        await userEvent.click(screen.getByRole('radio', { name: 'Amount' }));

        expect(onPick).toHaveBeenLastCalledWith({ column: 'amount', dir: 'desc' });
    });

    it('starts a column ascending when no first direction is given, and from no sort at all', async () => {
        const onPick = vi.fn();
        render(<SortSheet sort={null} columns={COLUMNS} labelOf={labelOf} onPick={onPick} onClose={() => {}} />);

        await userEvent.click(screen.getByRole('radio', { name: 'Symbol' }));

        expect(onPick).toHaveBeenLastCalledWith({ column: 'symbol', dir: 'asc' });
    });
});
