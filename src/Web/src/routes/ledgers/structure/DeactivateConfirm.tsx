import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ModalPlacement } from '@/components/ui/Modal';

/**
 * Asks before an account or a category is deactivated. Reactivating needs no question, since
 * it loses nothing; deactivating changes where the row can be chosen, so it is said first.
 * The error, if the server refuses, is shown in the dialog and the dialog stays.
 *
 * `placement` is where the question sits (Modal's): the desktop's centred dialog by default, a
 * bottom sheet on the phone (ADR-0135, sheet placement). The words are the same in both.
 */
export function DeactivateConfirm({
    kind,
    name,
    isConfirming,
    error,
    onConfirm,
    onCancel,
    placement = 'centred',
}: {
    kind: 'account' | 'category';
    name: string;
    isConfirming: boolean;
    error: string | null;
    onConfirm: () => void;
    onCancel: () => void;
    placement?: ModalPlacement;
}) {
    return (
        <ConfirmDialog
            open
            placement={placement}
            variant="danger"
            title={`Deactivate “${name}”?`}
            confirmLabel="Deactivate"
            isConfirming={isConfirming}
            body={
                <>
                    {kind === 'account' ? (
                        <>
                            The account stays in your data and keeps its transactions, but it leaves the
                            pickers and the sidebar until you reactivate it.
                        </>
                    ) : (
                        <>
                            The category stays in your data and keeps its transactions, but it can no
                            longer be chosen for a new transaction until you reactivate it.
                        </>
                    )}{' '}
                    Turn on Show inactive to find it again.
                    {error !== null ? <p role="alert" className="mt-2 text-state-danger">{error}</p> : null}
                </>
            }
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    );
}
