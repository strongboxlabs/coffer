import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types/account';
import type { BulkEditValue } from '@/lib/types';

import { BulkEditDialog, type BulkEditDialogProps } from './BulkEditDialog';

/**
 * ADR-0134 C11 / F2: in the sheet placement (the phone's) the bulk Edit's Category and Tags are
 * picker rows that open the phone's own sheets, never the desktop's popovers inside a sheet, and
 * the sheet carries the grab bar every other partial-height sheet has. The centred placement is
 * the desktop dialog and keeps its combobox and popover (BulkEditDialog.test.tsx).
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
    account({ id: 'a-bank', name: 'Checking A' }),
    account({ id: 'c-food', name: 'Food', accountType: 'category', categoryKind: 'expense' }),
    account({ id: 'c-groc', name: 'Groceries', accountType: 'category', categoryKind: 'expense', parentId: 'c-food' }),
    account({ id: 'c-rent', name: 'Rent', accountType: 'category', categoryKind: 'expense', parentId: null }),
    account({ id: 'c-old', name: 'Retired', accountType: 'category', categoryKind: 'expense', isActive: false }),
];

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/tags$/, [
            { id: 't-1', name: 'Tag One', color: null },
            { id: 't-2', name: 'Tag Two', color: null },
        ])
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] });
});
afterEach(() => vi.unstubAllGlobals());

function mount(over: Partial<BulkEditDialogProps> = {}) {
    const onApply = vi.fn<(value: BulkEditValue) => void>();
    const onCancel = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const props: BulkEditDialogProps = {
        ledgerId: 'led-1',
        field: 'category',
        accounts: ACCOUNTS,
        count: 2,
        allMode: false,
        pending: false,
        error: null,
        result: null,
        onApply,
        onCancel,
        placement: 'sheet',
        ...over,
    };
    render(<BulkEditDialog {...props} />, { wrapper: wrap });
    return { onApply, onCancel };
}

/** The sheet's grab bar: the decorative bar every partial-height sheet draws at its top edge. */
const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

describe('bulk edit as a phone sheet', () => {
    it.each(['payee', 'memo', 'date', 'category', 'tags'] as const)(
        'draws the grab bar above its heading for %s',
        async (field) => {
            mount({ field });
            const dialog = await screen.findByRole('dialog');
            const bar = grabBarOf(dialog);
            expect(bar).not.toBeNull();
            expect(bar!.compareDocumentPosition(within(dialog).getByRole('heading')) & Node.DOCUMENT_POSITION_FOLLOWING)
                .toBeTruthy();
        },
    );

    it('draws no grab bar on the desktop dialog', async () => {
        mount({ field: 'payee', placement: 'centred' });
        expect(grabBarOf(await screen.findByRole('dialog'))).toBeNull();
    });

    it('draws Category as a picker row that opens a dialog, not a combobox', async () => {
        mount({ field: 'category' });
        const dialog = await screen.findByRole('dialog');

        const row = within(dialog).getByRole('button', { name: /Category/ });
        expect(row).toHaveAttribute('aria-haspopup', 'dialog');
        expect(within(dialog).queryByRole('combobox')).toBeNull();
        // The 48px row of the phone's fields.
        expect(row).toHaveClass('h-control-48px');
    });

    it('draws Tags as a picker row that opens a dialog, not the desktop popover button', async () => {
        mount({ field: 'tags' });
        const dialog = await screen.findByRole('dialog');

        const row = within(dialog).getByRole('button', { name: /Tags/ });
        expect(row).toHaveAttribute('aria-haspopup', 'dialog');
        expect(within(dialog).queryByRole('combobox')).toBeNull();
        expect(within(dialog).queryByRole('button', { name: 'Edit Tags for the selection' })).toBeNull();
        expect(row).toHaveClass('h-control-48px');
    });

    it('picks a category in the phone\'s account and category sheet, prints its full path, and applies it', async () => {
        const { onApply } = mount({ field: 'category' });
        const dialog = await screen.findByRole('dialog', { name: /Set category/ });

        const apply = within(dialog).getByRole('button', { name: 'Apply' }) as HTMLButtonElement;
        expect(apply.disabled).toBe(true);

        await userEvent.click(within(dialog).getByRole('button', { name: /Category/ }));
        const picker = await screen.findByRole('dialog', { name: 'Category' });
        // Only active, non-system categories are offered, as the desktop picker offers them.
        const offered = within(picker).getAllByRole('button', { pressed: false }).map((b) => b.getAttribute('title'));
        expect(offered).toEqual(expect.arrayContaining(['Food', 'Food/Groceries', 'Rent']));
        expect(offered).not.toContain('Retired');
        expect(offered).not.toContain('Checking A');

        await userEvent.click(within(picker).getByTitle('Food/Groceries'));

        // The picker closes, the row prints the full path, and Apply is live.
        expect(screen.queryByRole('dialog', { name: 'Category' })).toBeNull();
        expect(within(dialog).getByRole('button', { name: /Food\/Groceries/ })).toBeTruthy();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'category', categoryId: 'c-groc' });
    });

    it('picks tags in the phone\'s tags sheet and applies the set', async () => {
        const { onApply } = mount({ field: 'tags' });
        const dialog = await screen.findByRole('dialog', { name: /Set tags/ });

        await userEvent.click(within(dialog).getByRole('button', { name: /Tags/ }));
        const picker = await screen.findByRole('dialog', { name: 'Tags' });
        await userEvent.click(await within(picker).findByRole('checkbox', { name: /Tag Two/ }));
        await userEvent.click(within(picker).getByRole('button', { name: 'Close' }));

        expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull();
        // The row shows the picked tag; the set is replaced on Apply.
        expect(within(dialog).getByRole('button', { name: /Tags/ })).toHaveTextContent('Tag Two');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'tags', tags: ['Tag Two'] });
        expect(stub.unrouted).toEqual([]);
    });

    it.each([
        ['tags', 'Replaces each transaction\'s tags. Leave it empty to clear them.'],
        ['memo', 'Leave it blank to clear it.'],
    ] as const)('prints the blank-clears note for %s and the error line at the phone\'s 13 px note size', async (field, noteText) => {
        mount({ field, error: 'The edit could not be saved.' });
        const dialog = await screen.findByRole('dialog');

        const note = within(dialog).getByText(noteText);
        const error = within(dialog).getByRole('alert');
        for (const el of [note, error]) {
            expect(el).toHaveClass('text-[0.8125rem]');
            expect(el).not.toHaveClass('text-xs', 'text-sm');
        }
    });

    it('keeps the desktop dialog\'s note at 12 px and its error line at 14 px', async () => {
        mount({ field: 'memo', placement: 'centred', error: 'The edit could not be saved.' });
        const dialog = await screen.findByRole('dialog');

        expect(within(dialog).getByText('Leave it blank to clear it.')).toHaveClass('text-xs');
        expect(within(dialog).getByRole('alert')).toHaveClass('text-sm');
        expect(within(dialog).getByRole('alert')).not.toHaveClass('text-[0.8125rem]');
    });

    it('still lets a blank tag set through, which clears the tags, and says so', async () => {
        const { onApply } = mount({ field: 'tags' });
        const dialog = await screen.findByRole('dialog', { name: /Set tags/ });

        expect(within(dialog).getByText('Replaces each transaction\'s tags. Leave it empty to clear them.')).toBeTruthy();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));

        expect(onApply).toHaveBeenCalledWith({ field: 'tags', tags: [] });
    });
});
