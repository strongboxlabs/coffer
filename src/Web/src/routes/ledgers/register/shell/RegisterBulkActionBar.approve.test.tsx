import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { RegisterBulkActionBar } from './RegisterBulkActionBar';

/**
 * FU-030: the bulk bar's Accept. A hand-picked selection accepts at once; a select-all,
 * whose rows are not all on screen, asks first; a selection with a read-only row refuses
 * it, naming why; a viewer's bar carries no action that writes.
 */

function bar(overrides: Partial<Parameters<typeof RegisterBulkActionBar>[0]> = {}) {
    const onBulkApprove = vi.fn();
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
            statusFilter="needs_review"
            onBulkApprove={onBulkApprove}
            bulkApprovePending={false}
            approveDisabled={false}
            approveDisabledTitle="Selection includes a row owned elsewhere."
            allMode={false}
            onBulkUnhide={vi.fn()}
            bulkUnhidePending={false}
            unhideDisabled={false}
            unhideDisabledTitle=""
            onOpenMoveDialog={vi.fn()}
            moveDisabled={false}
            moveDisabledTitle=""
            {...overrides}
        />,
    );
    return { onBulkApprove };
}

describe('the bulk bar\'s Accept', () => {
    it('approves a hand-picked selection at once', () => {
        const { onBulkApprove } = bar();

        fireEvent.click(screen.getByRole('button', { name: 'Accept' }));

        expect(onBulkApprove).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('asks first for a select-all, and approves only when confirmed', () => {
        const { onBulkApprove } = bar({ allMode: true, selectedCount: 412 });

        fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
        expect(onBulkApprove).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog')).toHaveTextContent('Accept 412 transactions?');
        expect(screen.getByRole('dialog')).toHaveTextContent('Each leaves the review queue if its editor would accept it.');

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onBulkApprove).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Accept' }));
        expect(onBulkApprove).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is refused for a selection with a read-only row, with the reason on hover', () => {
        const { onBulkApprove } = bar({ approveDisabled: true });

        const approve = screen.getByRole('button', { name: 'Accept' });
        expect(approve).toBeDisabled();
        expect(approve).toHaveAttribute('title', 'Selection includes a row owned elsewhere.');
        fireEvent.click(approve);
        expect(onBulkApprove).not.toHaveBeenCalled();
    });

    it('is absent from a viewer\'s bar', () => {
        bar({ readOnly: true });

        // The bar is there (its count and Clear), with no Approve in it.
        expect(screen.getByText('3 selected')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    });
});
