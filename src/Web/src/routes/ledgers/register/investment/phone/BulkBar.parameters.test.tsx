import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ToastContext } from '@/components/ui/toastContext';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatSignedAmount, roundToMinorUnits } from '@/lib/money';

import { bulkEditEntries } from '../../shell/bulkEditEntries';
import { BANK_BULK_REFUSALS, INVESTMENT_BULK_REFUSALS } from '../../shell/bulkRefusals';
import { PhoneBulkBar } from './BulkBar';

/**
 * The docked bar's parameters (prerequisite 4 of the bank phone): the refusal sentences per action,
 * Move's own refusal, Move's label and the Edit sheet's entries. With none passed the bar is the
 * investment register's (InvestmentRegisterPhone.bulkStrip.test.tsx, .write.test.tsx).
 * Synthetic figures only.
 */

type Props = Partial<Parameters<typeof PhoneBulkBar>[0]>;

function renderBar(over: Props = {}) {
    const show = vi.fn();
    const calls = {
        onSetStatus: vi.fn(), onAccept: vi.fn(), onUnhide: vi.fn(), onMove: vi.fn(),
        onDelete: vi.fn(), onEdit: vi.fn(), onNoRate: vi.fn(),
    };
    const wrap = ({ children }: { children: ReactNode }) => (
        <ToastContext.Provider value={{ show, dismiss: () => {} }}>{children}</ToastContext.Provider>
    );
    render(
        <PhoneBulkBar
            canEdit
            selectedCount={2}
            selectedSum={-123.45}
            sumRateUnavailable={[]}
            summaryError={null}
            currency="USD"
            loading={false}
            statusFilter="all"
            allMode={false}
            refused={false}
            statusPending={false}
            acceptPending={false}
            unhidePending={false}
            {...calls}
            {...over}
        />,
        { wrapper: wrap },
    );
    const bar = screen.getByRole('region', { name: 'Bulk actions' });
    const button = (name: string) => within(bar).getByRole('button', { name });
    return { show, calls, bar, button };
}

describe('PhoneBulkBar with no parameters (the investment register)', () => {
    it('refuses Accept, Delete, Move and Edit with the investment sentences when a read-only row is selected', async () => {
        const { show, calls, button } = renderBar({ refused: true, statusFilter: 'hidden' });

        for (const [name, action] of [
            ['Accept', 'accept'], ['Delete', 'delete'], ['Unhide', 'unhide'],
            ['Move to account…', 'move'], ['Edit ▾', 'edit'],
        ] as const) {
            expect(button(name)).toHaveAttribute('aria-disabled', 'true');
            await userEvent.click(button(name));
            expect(show).toHaveBeenLastCalledWith(INVESTMENT_BULK_REFUSALS[action]);
        }
        expect(calls.onAccept).not.toHaveBeenCalled();
        expect(calls.onMove).not.toHaveBeenCalled();
    });

    it('offers Payee, Memo, Date and Tags in its Edit sheet, and no Category', async () => {
        const { button } = renderBar();

        await userEvent.click(button('Edit ▾'));
        const list = await screen.findByRole('dialog', { name: 'Edit the selection' });
        expect(within(list).getAllByRole('button').filter((b) => b.textContent !== '').map((b) => b.textContent))
            .toEqual(['Payee…', 'Memo…', 'Date…', 'Tags…']);
    });
});

describe('PhoneBulkBar as the bank register draws it', () => {
    it('raises the bank sentence of each action a read-only row refuses', async () => {
        const { show, calls, button } = renderBar({
            refused: true, moveRefused: false, refusals: BANK_BULK_REFUSALS, statusFilter: 'hidden',
        });

        for (const [name, action] of [
            ['Accept', 'accept'], ['Delete', 'delete'], ['Unhide', 'unhide'], ['Edit ▾', 'edit'],
        ] as const) {
            await userEvent.click(button(name));
            expect(show).toHaveBeenLastCalledWith(BANK_BULK_REFUSALS[action]);
        }
        expect(show).toHaveBeenCalledTimes(4);
        expect(calls.onAccept).not.toHaveBeenCalled();
        expect(calls.onDelete).not.toHaveBeenCalled();
        expect(calls.onUnhide).not.toHaveBeenCalled();
    });

    it('lets Move through a read-only split line alone, which does not refuse it', async () => {
        const { show, calls, button } = renderBar({
            refused: true, moveRefused: false, refusals: BANK_BULK_REFUSALS, moveLabel: 'Move to account…',
        });

        expect(button('Move to account…')).not.toHaveAttribute('aria-disabled');
        await userEvent.click(button('Move to account…'));

        expect(calls.onMove).toHaveBeenCalledTimes(1);
        expect(show).not.toHaveBeenCalled();
    });

    it('refuses Move on its own, with its own sentence, while Accept and Delete still run', async () => {
        const { show, calls, button } = renderBar({
            refused: false, moveRefused: true, refusals: BANK_BULK_REFUSALS,
        });

        expect(button('Move to account…')).toHaveAttribute('aria-disabled', 'true');
        expect(button('Accept')).not.toHaveAttribute('aria-disabled');
        expect(button('Delete')).not.toHaveAttribute('aria-disabled');
        await userEvent.click(button('Move to account…'));
        expect(show).toHaveBeenCalledExactlyOnceWith(BANK_BULK_REFUSALS.move);
        expect(calls.onMove).not.toHaveBeenCalled();

        await userEvent.click(button('Accept'));
        expect(calls.onAccept).toHaveBeenCalledTimes(1);
        await userEvent.click(button('Delete'));
        expect(calls.onDelete).toHaveBeenCalledTimes(1);
    });

    it('reads "Move to category…" on a category register', () => {
        const { button } = renderBar({ moveLabel: 'Move to category…' });

        expect(button('Move to category…')).toBeTruthy();
        expect(within(screen.getByRole('region', { name: 'Bulk actions' })).queryByRole('button', { name: 'Move to account…' })).toBeNull();
    });

    it('offers Category in its Edit sheet, in the desktop menu\'s order, and hands the field on', async () => {
        const { calls, button } = renderBar({ editEntries: bulkEditEntries(true) });

        await userEvent.click(button('Edit ▾'));
        const list = await screen.findByRole('dialog', { name: 'Edit the selection' });
        expect(within(list).getAllByRole('button').filter((b) => b.textContent !== '').map((b) => b.textContent))
            .toEqual(['Payee…', 'Memo…', 'Date…', 'Category…', 'Tags…']);

        await userEvent.click(within(list).getByRole('button', { name: 'Category…' }));
        expect(calls.onEdit).toHaveBeenCalledExactlyOnceWith('category');
        // The sheet closes as it hands the field on.
        expect(screen.queryByRole('dialog', { name: 'Edit the selection' })).toBeNull();
    });

    it('offers a category register\'s Edit sheet no Category', async () => {
        const { button } = renderBar({ editEntries: bulkEditEntries(false), moveLabel: 'Move to category…' });

        await userEvent.click(button('Edit ▾'));
        const list = await screen.findByRole('dialog', { name: 'Edit the selection' });
        expect(within(list).queryByRole('button', { name: 'Category…' })).toBeNull();
    });

    it('gives a viewer the count and the Σ and no strip', () => {
        renderBar({ canEdit: false, refusals: BANK_BULK_REFUSALS });

        const bar = screen.getByRole('region', { name: 'Bulk actions' });
        expect(within(bar).queryAllByRole('button')).toHaveLength(0);
        expect(bar).toHaveTextContent('Σ');
    });

    const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
    const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

    it.each(MATRIX)('prints the Σ at the currency\'s places, a debit signed: %s', (_, p, currency) => {
        const sum = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        renderBar({ selectedSum: sum, currency, refusals: BANK_BULK_REFUSALS });

        const figure = screen.getByText('Σ').nextElementSibling as HTMLElement;
        expect(figure.textContent).toBe(formatSignedAmount(sum, currency));
        expect(figure.textContent).toContain('-');
    });

    it('prints a Σ that is the inexact float sum of two amounts at the cent, not the float', () => {
        // The sum of two tenths-scale doubles is inexact in its last places: the host rounds, and the bar prints what it is given.
        const sum = roundToMinorUnits(0.1 + 0.2, 'USD');
        renderBar({ selectedSum: sum, currency: 'USD' });

        expect((screen.getByText('Σ').nextElementSibling as HTMLElement).textContent).toBe('$0.30');
    });
});
