import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { RegisterBulkActionBar } from './RegisterBulkActionBar';

/**
 * FU-027: the bulk bar's Edit menu holds Payee, Memo, Date, Category and Tags; Category is
 * left off an investment register; a selection with a read-only row refuses the menu,
 * naming why; a viewer's bar carries no Edit at all.
 */

function bar(
    overrides: Partial<Parameters<typeof RegisterBulkActionBar>[0]> = {},
    edit: { includeCategory?: boolean; disabled?: boolean } = {},
) {
    const onOpen = vi.fn();
    render(
        <RegisterBulkActionBar
            selectedCount={3}
            readOnlyCount={0}
            selectedSum={null}
            summaryError={null}
            currency="USD"
            loading={false}
            bulkDeleteDisabled={false}
            bulkDeleteDisabledTitle=""
            onBulkSetReconStatus={vi.fn()}
            onRequestBulkDelete={vi.fn()}
            onClearSelection={vi.fn()}
            statusFilter="all"
            onBulkApprove={vi.fn()}
            bulkApprovePending={false}
            approveDisabled={false}
            approveDisabledTitle=""
            allMode={false}
            onBulkUnhide={vi.fn()}
            bulkUnhidePending={false}
            unhideDisabled={false}
            unhideDisabledTitle=""
            onOpenMoveDialog={vi.fn()}
            moveDisabled={false}
            moveDisabledTitle=""
            bulkEdit={{
                onOpen,
                includeCategory: edit.includeCategory ?? true,
                disabled: edit.disabled ?? false,
                disabledTitle: 'Selection includes a row owned elsewhere.',
            }}
            {...overrides}
        />,
    );
    return { onOpen };
}

const itemNames = () => screen.getAllByRole('menuitem').map((i) => i.textContent);

describe('the bulk bar\'s Edit menu', () => {
    it('lists the five fields and opens the one chosen', () => {
        const { onOpen } = bar();

        fireEvent.click(screen.getByRole('button', { name: 'Edit ▾' }));
        expect(itemNames()).toEqual(['Payee…', 'Memo…', 'Date…', 'Category…', 'Tags…']);

        fireEvent.click(screen.getByRole('menuitem', { name: 'Date…' }));
        expect(onOpen).toHaveBeenCalledWith('date');
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('leaves Category off an investment register', () => {
        bar({}, { includeCategory: false });

        fireEvent.click(screen.getByRole('button', { name: 'Edit ▾' }));

        expect(itemNames()).toEqual(['Payee…', 'Memo…', 'Date…', 'Tags…']);
    });

    it('refuses a selection with a read-only row, naming why', () => {
        bar({}, { disabled: true });

        const edit = screen.getByRole('button', { name: 'Edit ▾' }) as HTMLButtonElement;
        expect(edit.disabled).toBe(true);
        expect(edit.title).toBe('Selection includes a row owned elsewhere.');
        fireEvent.click(edit);
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('is not on a viewer\'s bar, nor on a bar that offers none', () => {
        bar({ readOnly: true });
        expect(screen.getByText(/3 selected/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Edit ▾' })).toBeNull();
    });

    it('keeps the existing actions beside it', () => {
        bar();
        for (const name of ['Approve', '✓ Cleared', 'Delete', 'Move to account…']) {
            expect(screen.getByRole('button', { name })).toBeTruthy();
        }
    });
});
