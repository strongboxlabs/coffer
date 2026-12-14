import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as apiModule from '@/lib/api';
import type { AccountSummary } from '@/lib/types/account';
import type { BulkEditResponse } from '@/lib/types';

import { BulkEditDialog, type BulkEditDialogProps } from './BulkEditDialog';

/**
 * FU-027: the bulk edit dialog asks for one field's value, applies it to the selection, and
 * says what the server said: a refusal names the rows and why; a select-all that had to
 * leave rows out counts them by reason; a select-all asks once more, stating the count.
 */

function account(over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary {
    return {
        accountType: 'bank',
        categoryKind: null,
        parentId: null,
        isActive: true,
        isSystem: false,
        currencyCode: 'USD',
        ...over,
    } as AccountSummary;
}

const ACCOUNTS: AccountSummary[] = [
    account({ id: 'a-bank', name: 'Checking' }),
    account({ id: 'c-food', name: 'Food', accountType: 'category', categoryKind: 'expense' }),
    account({ id: 'c-fuel', name: 'Fuel', accountType: 'category', categoryKind: 'expense' }),
    account({ id: 'c-old', name: 'Retired', accountType: 'category', categoryKind: 'expense', isActive: false }),
];

function mount(over: Partial<BulkEditDialogProps> = {}) {
    const onApply = vi.fn();
    const onCancel = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const props: BulkEditDialogProps = {
        ledgerId: 'led-1',
        field: 'payee',
        accounts: ACCOUNTS,
        count: 3,
        allMode: false,
        pending: false,
        error: null,
        result: null,
        onApply,
        onCancel,
        ...over,
    };
    const view = render(<BulkEditDialog {...props} />, { wrapper: wrap });
    return { onApply, onCancel, view, props, wrap };
}

describe('the bulk edit dialog', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('renders nothing while no field is chosen', () => {
        const { view, props } = mount({ field: null });
        expect(screen.queryByRole('dialog')).toBeNull();

        view.rerender(<BulkEditDialog {...props} field="memo" />);
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('sets a payee on a picked selection at once, and says how many rows it covers', () => {
        const { onApply } = mount({ field: 'payee' });

        expect(screen.getByRole('heading', { name: 'Set payee on 3 transactions' })).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Payee'), { target: { value: 'Corner Shop' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'payee', payee: 'Corner Shop' });
    });

    it('lets a blank memo through, which clears it, and says so', () => {
        const { onApply } = mount({ field: 'memo', count: 1 });

        expect(screen.getByText('Leave it blank to clear it.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'memo', memo: '' });
    });

    it('will not apply a date that was emptied', () => {
        const { onApply } = mount({ field: 'date' });
        const input = screen.getByLabelText('Date') as HTMLInputElement;

        fireEvent.change(input, { target: { value: '2026-02-15' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
        expect(onApply).toHaveBeenCalledWith({ field: 'date', date: '2026-02-15' });

        onApply.mockClear();
        fireEvent.change(input, { target: { value: '' } });
        const apply = screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement;
        expect(apply.disabled).toBe(true);
        fireEvent.click(apply);
        expect(onApply).not.toHaveBeenCalled();
    });

    it('offers only active categories, and applies the one picked', () => {
        const { onApply } = mount({ field: 'category' });
        const apply = screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement;
        expect(apply.disabled).toBe(true);

        fireEvent.focus(screen.getByRole('combobox'));
        const offered = screen.getAllByRole('option').map((o) => o.textContent ?? '');
        expect(offered.some((o) => o.includes('Food'))).toBe(true);
        expect(offered.some((o) => o.includes('Fuel'))).toBe(true);
        expect(offered.some((o) => o.includes('Checking'))).toBe(false);
        expect(offered.some((o) => o.includes('Retired'))).toBe(false);

        fireEvent.mouseDown(screen.getAllByRole('option').find((o) => (o.textContent ?? '').includes('Fuel'))!);
        expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'category', categoryId: 'c-fuel' });
    });

    it('applies the tags picked from the ledger\'s tags, replacing the rows\' own', async () => {
        vi.spyOn(apiModule, 'fetchTags').mockResolvedValue([
            { id: 't-1', name: 'Tag One', color: null },
            { id: 't-2', name: 'Tag Two', color: null },
        ] as never);
        const { onApply } = mount({ field: 'tags' });

        expect(screen.getByText(/Replaces each transaction's tags/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Edit Tags for the selection' }));
        fireEvent.click(await screen.findByRole('checkbox', { name: /Tag Two/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'tags', tags: ['Tag Two'] });
    });

    it('asks once more for a select-all, stating the count, and applies only when confirmed', () => {
        const { onApply } = mount({ field: 'payee', allMode: true, count: 412 });

        fireEvent.change(screen.getByLabelText('Payee'), { target: { value: 'Corner Shop' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

        expect(onApply).not.toHaveBeenCalled();
        expect(screen.getByText(/all 412 transactions in this view/)).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(screen.getByLabelText('Payee')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        fireEvent.click(screen.getByRole('button', { name: 'Change 412' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'payee', payee: 'Corner Shop' });
    });

    it('shows a refusal that names the rows and why, and keeps the value to edit the selection', () => {
        mount({
            field: 'payee',
            error: '2 of the selected rows cannot take this payee edit, so nothing was changed. 2026-01-12 merchant-split: a split; 2026-01-13 move: a transfer.',
        });

        const alert = screen.getByRole('alert');
        expect(alert.textContent).toContain('2026-01-12 merchant-split: a split');
        expect(alert.textContent).toContain('nothing was changed');
        expect(screen.getByRole('button', { name: 'Apply' })).toBeTruthy();
    });

    it('says what a select-all left out and why, and closes on Done', () => {
        const result: BulkEditResponse = {
            changed: 410,
            unchanged: 0,
            excluded: 5,
            excludedBy: [{ reason: 'split', count: 3 }, { reason: 'transfer', count: 2 }],
        };
        const { onCancel } = mount({ field: 'category', allMode: true, count: 0, result });

        const status = screen.getAllByRole('status').map((s) => s.textContent).join(' ');
        expect(status).toContain('Changed 410 transactions.');
        expect(status).toContain('Left out 5');
        expect(status).toContain('3 splits, 2 transfers');
        fireEvent.click(screen.getByRole('button', { name: 'Done' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Apply' })).toBeNull();
    });

    it('cancels without applying', () => {
        const { onApply, onCancel } = mount({ field: 'memo' });
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onApply).not.toHaveBeenCalled();
    });
});
