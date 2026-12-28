import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ModalPlacement } from '@/components/ui/Modal';

/**
 * The confirmation a select-all Accept asks first, for both layouts: its rows are not all
 * on screen, so the count is named before anything is written. One component so the two
 * layouts cannot word it differently.
 */
export function BulkAcceptConfirm({
    open,
    count,
    pending,
    onConfirm,
    onCancel,
    placement,
}: {
    open: boolean;
    /** How many rows the selection holds. */
    count: number;
    /** The accept request is in flight. */
    pending: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    /** Where the dialog sits (ConfirmDialog's); the phone's is a sheet. */
    placement?: ModalPlacement;
}) {
    return (
        <ConfirmDialog
            open={open}
            placement={placement}
            title={`Accept ${count} transaction${count === 1 ? '' : 's'}?`}
            body="Each leaves the review queue if its editor would accept it. Any that are not ready stay, and are listed."
            confirmLabel="Accept"
            isConfirming={pending}
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    );
}
